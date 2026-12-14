"""Preview and freeze an owner's explicit public projection of committed runs."""
import json
import secrets
import time
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse
from pydantic import Field

from assessment import _facts
from cloud_runs import Url, fetch_run
from db import get_conn
from release_controls import check_enabled
from workspaces import (Digest, Id, Payload, Positive, Timestamp, encode, mutation,
                        owned_brand, require_cloud_user, sha)

router = APIRouter()
api = APIRouter(prefix="/api/v1")
PREVIEW_TTL = 15 * 60
PRIVATE_HEADERS = {"Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
                   "X-Robots-Tag": "noindex, nofollow"}
PUBLIC_METRICS = (
    "metricVersion", "planned", "total", "blind", "natural", "neutral", "neutralMentions", "named", "confused",
    "official", "citedBrand", "commonQuestions", "timeouts", "progress", "recommended", "reviewedBlind",
    "confirmedRecommended", "reviewedNamed", "confirmedConfused", "pending", "ambiguous", "uncertain",
    "retrievedOfficial", "titleMatches", "blocked", "unexecuted", "completionRate", "naturalRate",
    "recommendationRate", "confusionRate", "confirmedRecommendationRate", "confirmedConfusionRate",
    "unverifiable", "citationUnverified", "citationTotal",
)


class Excerpt(Payload):
    recordId: Id
    text: str = Field(min_length=1, max_length=2000, pattern=r"\S")


class CitationSelection(Payload):
    recordId: Id
    index: int = Field(ge=0, le=199)


class Comparison(Payload):
    runId: Id
    version: Positive
    url: Url
    publishedAt: Timestamp


class Preview(Payload):
    runId: Id
    version: Positive
    title: str = Field(default="", max_length=200)
    agency: str = Field(default="", max_length=200)
    signature: str = Field(default="", max_length=200)
    whiteLabel: bool = False
    language: Literal["zh", "en"] = "zh"
    expiresAt: Timestamp
    excerpts: list[Excerpt] = Field(default_factory=list, max_length=100)
    citations: list[CitationSelection] = Field(default_factory=list, max_length=100)
    comparison: Comparison | None = None


class Publish(Preview):
    requestId: Id
    previewDigest: Digest


def _url(raw):
    """Compare only normalized page addresses, retaining meaningful query parameters."""
    parsed = urlsplit(raw)
    host = parsed.hostname.lower()
    if ":" in host:
        host = "[" + host + "]"
    if parsed.port and (parsed.scheme, parsed.port) not in (("http", 80), ("https", 443)):
        host += ":" + str(parsed.port)
    args = [(key, value) for key, value in parse_qsl(parsed.query, keep_blank_values=True)
            if not key.lower().startswith(("utm_", "spm")) and
            key.lower() not in ("flow_extra", "f_link_type", "fbclid", "gclid")]
    return urlunsplit((parsed.scheme, host, parsed.path.rstrip("/") or "/",
                       urlencode(sorted(args, key=lambda pair: pair[0])), ""))


def _verified(record, brand):
    return _facts(record, [brand.casefold()])[0]


def _version(conn, workspace, selection):
    row = fetch_run(conn, workspace, selection.runId)
    if selection.version != row["version"]:
        raise HTTPException(409, "Run changed. Refresh the preview")
    return row


def _samples(row, published_at, after):
    meta = json.loads(row["metadata_json"])
    records = json.loads(row["records_json"])
    samples = {}
    for record in records:
        # Never match by question text alone. Unknown or legacy execution
        # conditions cannot establish a pair across runs.
        key = (record["platformKey"], record["taskSlot"], record["sampleIndex"], record.get("promptId"),
               record.get("promptText"), meta["promptVersion"], meta["conditions"])
        captured_at = record.get("capturedAt")
        eligible = (bool(meta["promptVersion"] and meta["conditions"]) and _verified(record, row["brand"])
                    and captured_at is not None and (captured_at >= published_at) == after)
        samples[key] = record if eligible else None
    return samples


def _hits(row, matched, url, published_at, after):
    # A response can count once per type. Independent search runs have
    # their own time window and are not evidence of a direct citation.
    cited = retrieved = known = 0
    for record in matched:
        if "citations" not in record:
            continue
        known += 1
        types = {c["citeType"] for c in record["citations"] if _url(c["url"]) == url}
        cited += "cited" in types
        retrieved += "retrieved_only" in types
    searches = json.loads(row["metadata_json"]).get("searches")
    windows = [s for s in searches or [] if row["started_at"] <= s["at"] <= row["completed_at"]
               and (s["at"] >= published_at) == after]
    return dict(direct=cited if known else None, retrieved=retrieved if known else None, citationTotal=known,
                search=sum(any(_url(u) == url for u in s["urls"]) for s in windows) if windows else None,
                searchTotal=len(windows) if searches is not None else None)


def _comparison(earlier, current, selection):
    url = _url(selection.url)
    at = selection.publishedAt
    if earlier["brand_id"] != current["brand_id"] or earlier["run_id"] == current["run_id"]:
        raise HTTPException(422, "Select another run of the same brand")
    if not any(p["publishedAt"] == at and _url(p["url"]) == url
               for p in json.loads(current["metadata_json"]).get("publications", [])):
        raise HTTPException(422, "Select a publication registered with the current run")
    before = _samples(earlier, at, False)
    after = _samples(current, at, True)
    pairs = [key for key in before.keys() & after.keys() if before[key] and after[key]]
    # A missing source on either side cannot be evidence of a change.
    known = [k for k in pairs if "citations" in before[k] and "citations" in after[k]]
    all_keys = before.keys() | after.keys()
    return dict(url=url, publishedAt=at, paired=len(pairs),
                missingBefore=sum(not before.get(k) for k in all_keys),
                missingAfter=sum(not after.get(k) for k in all_keys),
                before=_hits(earlier, [before[k] for k in known], url, at, False),
                after=_hits(current, [after[k] for k in known], url, at, True))


def _projection(conn, user, selection):
    workspace = user["workspaceId"]
    current = _version(conn, workspace, selection)
    profile = owned_brand(conn, user, current["brand_id"])
    if not profile:
        raise HTTPException(409, "Brand no longer available")
    meta = json.loads(current["metadata_json"])
    stats = json.loads(current["metrics_json"])
    records = {r["recordId"]: r for r in json.loads(current["records_json"])}
    excerpts, citations = [], []
    for item in selection.excerpts:
        record = records.get(item.recordId)
        if not record or not _verified(record, current["brand"]) or item.text not in record["answerMarkdown"]:
            raise HTTPException(422, "Excerpt must appear in an authorized final answer")
        excerpts.append(dict(platformKey=record["platformKey"], text=item.text))
    for item in selection.citations:
        record = records.get(item.recordId)
        if not record or not _verified(record, current["brand"]) or item.index >= len(record.get("citations", [])):
            raise HTTPException(422, "Unknown citation")
        citation = record["citations"][item.index]
        if citation["citeType"] != "cited":
            raise HTTPException(422, "Search results are not direct citations")
        citations.append(dict(platformKey=record["platformKey"], url=_url(citation["url"]),
                              title=citation.get("title", "")))
    comparison = prior_digest = None
    if selection.comparison:
        earlier = _version(conn, workspace, selection.comparison)
        comparison = _comparison(earlier, current, selection.comparison)
        prior_digest = earlier["digest"]

    # Construct this separately from the private view. Do not spread any DB
    # row, record or request object into a published payload.
    content = dict(title=selection.title or current["brand"], agency=selection.agency, signature=selection.signature,
                   whiteLabel=selection.whiteLabel, language=selection.language, expiresAt=selection.expiresAt,
                   brand=current["brand"], metricVersion=stats["metricVersion"],
                   metrics={k: stats[k] for k in PUBLIC_METRICS if k in stats}, unverifiable=stats["unverifiable"],
                   startedAt=current["started_at"], completedAt=current["completed_at"],
                   plannedSteps=meta["plannedSteps"], brandVersion=meta["brandVersion"],
                   promptVersion=meta["promptVersion"], excerpts=excerpts, citations=citations, comparison=comparison)
    digest = sha(encode([workspace, selection.model_dump(include=set(Preview.model_fields)),
                         current["digest"], prior_digest, dict(profile), content]))
    return content, digest


@api.post("/reports/preview")
def preview_report(selection: Preview, user: dict = Depends(require_cloud_user)):
    now = int(time.time())
    if selection.expiresAt <= now:
        raise HTTPException(422, "Choose a future expiration")
    with mutation(user, "sharing") as conn:
        content, digest = _projection(conn, user, selection)
        conn.execute("DELETE FROM report_previews WHERE expires_at<=?", (now,))
        conn.execute("""INSERT INTO report_previews(digest,workspace_id,expires_at) VALUES(?,?,?)
            ON CONFLICT(digest) DO UPDATE SET expires_at=excluded.expires_at""",
                     (digest, user["workspaceId"], min(now + PREVIEW_TTL, selection.expiresAt)))
    return dict(content=content, previewDigest=digest)


_REPORTS = """SELECT v.*,l.token,l.expires_at,l.revoked_at FROM report_versions v
              JOIN report_links l ON l.report_id=v.id WHERE v.workspace_id=?"""


def _summary(row):
    return dict(id=row["id"], runId=row["run_id"], version=row["run_version"],
                token=row["token"], url="/r/v1/" + row["token"], createdAt=row["created_at"],
                expiresAt=row["expires_at"], revokedAt=row["revoked_at"], title=json.loads(row["content_json"])["title"],
                digest=row["digest"])


@api.post("/reports")
def publish_report(selection: Publish, user: dict = Depends(require_cloud_user)):
    workspace = user["workspaceId"]
    key = workspace, selection.requestId
    request_hash = sha(encode(selection.model_dump()))
    with mutation(user, "sharing") as conn:
        prior = conn.execute(_REPORTS + " AND v.request_id=?", key).fetchone()
        if prior:
            if request_hash != prior["request_hash"]:
                raise HTTPException(409, "Request ID already used for a different report")
            return _summary(prior)
        now = int(time.time())
        exists = conn.execute("SELECT 1 FROM report_previews WHERE workspace_id=? AND digest=? AND expires_at>?",
                              (workspace, selection.previewDigest, now)).fetchone()
        if not exists:
            raise HTTPException(409, "Preview expired or already published")
        content, digest = _projection(conn, user, selection)
        if digest != selection.previewDigest:
            raise HTTPException(409, "Preview changed. Please confirm again")
        report_id, token = secrets.token_hex(16), secrets.token_urlsafe(32)
        payload = encode(content)
        conn.execute("""INSERT INTO report_versions(id,workspace_id,run_id,compare_run_id,run_version,request_id,
            request_hash,digest,content_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)""",
                     (report_id, workspace, selection.runId, selection.comparison and selection.comparison.runId,
                      selection.version, selection.requestId, request_hash, sha(payload), payload, now))
        conn.execute("INSERT INTO report_links(token,report_id,expires_at) VALUES(?,?,?)",
                     (token, report_id, selection.expiresAt))
        conn.execute("DELETE FROM report_previews WHERE digest=?", (digest,))
        return _summary(conn.execute(_REPORTS + " AND v.request_id=?", key).fetchone())


@api.get("/reports")
def list_reports(runId: Id | None = None, limit: int = Query(50, ge=1, le=100),
                 cursor: int | None = Query(None, gt=0, lt=2**63), user: dict = Depends(require_cloud_user)):
    query, args = _REPORTS.replace("v.*,", "v.rowid AS position,v.*,"), [user["workspaceId"]]
    if runId:
        query += " AND v.run_id=?"
        args.append(runId)
    if cursor:
        query += " AND v.rowid<?"
        args.append(cursor)
    with get_conn() as conn:
        rows = conn.execute(query + " ORDER BY v.rowid DESC LIMIT ?", (*args, limit + 1)).fetchall()
    return dict(items=[_summary(row) for row in rows[:limit]],
                nextCursor=rows[limit - 1]["position"] if len(rows) > limit else None)


@api.delete("/reports/{report_id}")
def revoke_report(report_id: Id, user: dict = Depends(require_cloud_user)):
    with mutation(user) as conn:
        changed = conn.execute("""UPDATE report_links SET revoked_at=coalesce(revoked_at,?) WHERE report_id=?
            AND report_id IN (SELECT id FROM report_versions WHERE workspace_id=?)""",
                               (int(time.time()), report_id, user["workspaceId"])).rowcount
        if not changed:
            raise HTTPException(404, "Report not found")
    return {"ok": True}


def _public(token):
    check_enabled("public_reads")
    with get_conn() as conn:
        row = conn.execute("""SELECT v.content_json,v.digest,v.created_at FROM report_versions v
            JOIN report_links l ON l.report_id=v.id WHERE l.token=? AND l.revoked_at IS NULL AND l.expires_at>?""",
                           (token, int(time.time()))).fetchone()
    if not row:
        raise HTTPException(404, "Report not found", headers=PRIVATE_HEADERS)
    return row


@api.get("/public/reports/{token}")
def public_report(token: str):
    row = _public(token)
    return JSONResponse(dict(content=json.loads(row["content_json"]), digest=row["digest"], createdAt=row["created_at"]),
                        headers=PRIVATE_HEADERS)


@router.get("/r/v1/{token}")
def report_page(token: str):
    _public(token)
    return FileResponse(Path(__file__).resolve().parent / "static" / "desktop_report.html", headers=PRIVATE_HEADERS)


router.include_router(api)
