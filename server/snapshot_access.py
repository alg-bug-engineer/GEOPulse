"""Ownership, retention and evidence boundaries of the Chrome snapshot API."""
import hashlib
import json
import re
import time

from fastapi import HTTPException

from assessment import canonical_citations, record_key
from db import row_to_snapshot

FREE_HISTORY_DAYS = 7
FREE_HISTORY_LIMIT = 20
FREE_BRAND_LIMIT = 1


class SnapshotAccess:
    def __init__(self, conn, user):
        self.conn = conn
        self.user_id = user["id"]
        self.pro = user["plan"] == "pro"
        self.brand = None
        if self.pro:
            return
        profile = conn.execute(
            "SELECT name FROM brands WHERE user_id=? ORDER BY updated_at DESC, id DESC LIMIT 1",
            (self.user_id,),
        ).fetchone()
        rows = conn.execute("""
            SELECT id, brand FROM snapshots WHERE user_id=? AND created_at>=?
            ORDER BY created_at DESC, rowid DESC LIMIT ?
        """, (self.user_id, int(time.time()) - FREE_HISTORY_DAYS * 86400, FREE_HISTORY_LIMIT)).fetchall()
        # Existing extensions have no profile ID. Pin the latest profile, or the
        # first synced brand in the history window when no profile exists.
        if profile or rows:
            self.brand = (profile["name"] if profile else rows[0]["brand"]).strip().casefold()
        self.ids = {r["id"] for r in rows if self.accepts_brand(r["brand"])}

    def accepts_brand(self, name):
        return self.brand is None or name.strip().casefold() == self.brand

    def allows(self, snapshot_id):
        return self.pro or snapshot_id in self.ids

    def get(self, snapshot_id):
        row = self.conn.execute(
            "SELECT * FROM snapshots WHERE user_id=? AND id=?", (self.user_id, snapshot_id)
        ).fetchone()
        if not row:
            raise HTTPException(404, "Snapshot not found")
        if not self.allows(snapshot_id):
            raise HTTPException(402, "Free history is limited to one brand and the latest 20 runs in 7 days.")
        return row

    def actions(self, *, count_todo=False):
        sql = """
            FROM action_items a
            LEFT JOIN analysis_requests r ON a.analysis_id=r.id AND a.user_id=r.user_id
            WHERE a.user_id=? AND (a.analysis_id IS NULL OR r.attached=1)
        """
        args = [self.user_id]
        if not self.pro:
            if not self.ids:
                return 0 if count_todo else []
            sql += " AND a.snapshot_id IN (" + ",".join("?" for _ in self.ids) + ")"
            args.extend(self.ids)
        if count_todo:
            return self.conn.execute("SELECT COUNT(*) " + sql + " AND a.status='todo'", args).fetchone()[0]
        rows = self.conn.execute(
            "SELECT a.* " + sql + " ORDER BY (a.status='todo') DESC, a.created_at DESC, a.id DESC LIMIT 100",
            args,
        )
        return [dict(r, verifiedEvidence=r["analysis_id"] is not None) for r in rows]


def evidence_key(brand, competitors, record):
    fields = [brand, sorted(set(competitors) - {brand, ""}), record_key(record)]
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False).encode()).hexdigest()


def check_review(row, payload):
    records = json.loads(row["records_json"])
    index = payload.recordIdx
    if not 0 <= index < len(records):
        raise HTTPException(409, "Record changed. Refresh the snapshot.")
    record = records[index]
    competitors = json.loads(row["competitors_json"])
    if (row["brand"] != payload.target
            or set(competitors) - {row["brand"], ""} != set(payload.competitors) - {payload.target, ""}
            or record.get("prompt") != payload.question
            or record.get("platform") != payload.platform
            or record.get("answer") != payload.answer
            or canonical_citations(record.get("citations")) != canonical_citations(payload.citations)):
        raise HTTPException(409, "Evidence changed. Refresh the snapshot.")
    return evidence_key(row["brand"], competitors, record)


def attach_evidence(conn, user_id, snapshot_id, brand, competitors, records):
    requests = conn.execute("""
        SELECT id, evidence_key, attached FROM analysis_requests
        WHERE user_id=? AND snapshot_id=?
    """, (user_id, snapshot_id)).fetchall()
    if not requests:
        return
    keys = {evidence_key(brand, competitors, record) for record in records}
    conn.executemany("UPDATE analysis_requests SET attached=? WHERE id=?", [
        (r["evidence_key"] in keys, r["id"]) for r in requests
        if r["attached"] != (r["evidence_key"] in keys)
    ])


def load_reviews(conn, user_id, snap):
    # The old ai_reviews table has only an array offset. Keep it for the owner
    # to audit, but never infer the answer that used to occupy that offset.
    snap["unverifiedReviewCount"] = conn.execute("""
        SELECT COUNT(*) FROM ai_reviews WHERE user_id=? AND snapshot_id=?
    """, (user_id, snap["id"])).fetchone()[0]
    reviews = {}
    for row in conn.execute("""
        SELECT evidence_key, result_json, updated_at FROM analysis_requests
        WHERE user_id=? AND snapshot_id=? AND state='settled' AND attached=1 ORDER BY id
    """, (user_id, snap["id"])):
        reviews[row["evidence_key"]] = dict(json.loads(row["result_json"]), createdAt=row["updated_at"])
    snap["reviews"] = {}
    if reviews:
        for idx, record in enumerate(snap["records"]):
            key = evidence_key(snap["brand"], snap["competitors"], record)
            if key in reviews:
                snap["reviews"][str(idx)] = reviews[key]


def _first_index(text, name):
    aliases = (s.strip().casefold() for s in re.split(r"[/|｜]", name))
    return min((text.index(a) for a in aliases if a and a in text), default=len(text))


def _rate(n, d):
    return (200 * n + d) // (2 * d) if d else None


def public_summary(row, frozen_at):
    """Explicit scalar allowlists. No raw answer, citation URL or model output."""
    snap = row_to_snapshot(row)
    counts = snap["assessment"]
    # Old share management clients also display first appearance and voice share.
    # Recompute rather than trusting the rates submitted by the extension.
    mentions = first = competitor_hits = 0
    for record, label in zip(snap["records"], snap["recordAssessments"]):
        if not label["valid"]:
            continue
        answer = record.get("answer", record.get("answerMarkdown", "")).casefold()
        index = _first_index(answer, snap["brand"])
        rivals = [_first_index(answer, name) for name in set(snap["competitors"])]
        competitor_hits += sum(i < len(answer) for i in rivals)
        if index < len(answer) and label["identity"] != "confused":
            mentions += 1
            first += all(i >= index for i in rivals)
    allowed = ("blind", "natural", "recommended", "recommendationPending",
               "named", "confused", "identityPending", "cited", "supported", "unsupported", "total")
    return {
        "brand": snap["brand"], "dateLabel": snap["dateLabel"], "platforms": snap["platforms"],
        "assessment": {k: counts[k] for k in allowed},
        "totalRecords": counts["total"], "plannedSteps": snap["plannedSteps"],
        "mentionRate": _rate(mentions, counts["total"]), "top1Rate": _rate(first, counts["total"]),
        "sov": _rate(mentions, mentions + competitor_hits),
        "frozenAt": frozen_at, "metricVersion": "chrome-review-v1",
    }
