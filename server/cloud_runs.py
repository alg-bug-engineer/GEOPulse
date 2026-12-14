"""Versioned desktop uploads. Staging, committed runs and Chrome snapshots are disjoint."""
import base64
from ipaddress import ip_address
import json
import re
import time
from typing import Annotated, Literal
from urllib.parse import parse_qsl, unquote, urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AfterValidator, Field, TypeAdapter, ValidationError

from assessment import _facts, monitoring_metrics
from db import get_conn, row_to_snapshot
from snapshot_access import SnapshotAccess
from workspaces import (Digest, Id, Label, Payload, Positive, Timestamp, encode,
                        mutation, owned_brand, require_cloud_user, require_desktop_user, sha)

router = APIRouter(prefix="/api/v1/runs")
MAX_CHUNK = 2 * 1024 * 1024
MAX_RUN = 32 * 1024 * 1024
CHAT_HOSTS = ("doubao.com", "deepseek.com", "yuanbao.tencent.com", "kimi.com", "moonshot.cn",
              "chatgpt.com", "chat.openai.com", "perplexity.ai")


def check_url(value: str):
    parsed = urlsplit(value)
    if (parsed.scheme not in ("https", "http") or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or re.search(r"[\s\\\x00-\x1f\x7f]", value)):
        raise ValueError("A public HTTP(S) link is required")
    host = parsed.hostname.rstrip(".")
    try:
        address = ip_address(host)
        private = not address.is_global or address.is_multicast
    except ValueError:
        private = "." not in host or host.endswith((".localhost", ".local"))
    if private or (any(host == h or host.endswith("." + h) for h in CHAT_HOSTS)
                   and re.match(r"^/(?:a/chat|chat|c|conversation|search|thread)(?:/|$)", unquote(parsed.path), re.I)):
        raise ValueError("Private or conversation URL is not a source")
    # Never accept signed downloads or credentials in URL parameters.
    if any(re.search(r"token|secret|password|signature|^sig$|session|authorization|api.?key|^key$", k, re.I)
           for k, _ in parse_qsl(parsed.query)):
        raise ValueError("Private URL parameters are forbidden")
    parsed.port  # validate its syntax and range
    return value


Url = Annotated[str, Field(max_length=4096), AfterValidator(check_url)]
Short = Annotated[str, Field(max_length=200)]


class Citation(Payload):
    url: Url
    title: str = Field(default="", max_length=2000)
    citeType: Literal["cited", "retrieved_only"]


class Evidence(Payload):
    recordId: Id
    taskSlot: int = Field(ge=0, le=1000000)
    sampleIndex: int = Field(ge=0, le=1000000)
    promptId: Short = ""
    promptText: str = Field(default="", max_length=16000)
    platformKey: Label
    platform: Short = ""
    stage: Short = ""
    status: Literal["success", "failed", "timeout", "pending", "captcha", "uncertain"]
    errorCode: Short | None = None
    capturedAt: Timestamp | None = None
    answerMarkdown: str | None = Field(default=None, max_length=500000)
    citations: list[Citation] | None = Field(default=None, max_length=200)
    mentioned: bool | None = None
    recommended: bool | None = None
    misidentified: bool | None = None
    citedBrand: bool | None = None
    humanAudited: bool | None = None
    needsReview: bool | None = None
    assessmentSource: Short | None = None
    assessmentVersion: Short | None = None
    evidenceRevision: int | None = Field(default=None, ge=0, le=2**53 - 1)


RECORDS = TypeAdapter(Annotated[list[Evidence], Field(max_length=10000)])


class Publication(Payload):
    url: Url
    publishedAt: Timestamp


class Search(Payload):
    at: Timestamp
    engine: Label
    urls: list[Url] = Field(max_length=100)


class Brand(Payload):
    name: Label
    aliases: list[Label] = Field(default_factory=list, max_length=100)
    ownedDomains: list[Label] = Field(default_factory=list, max_length=100)
    competitors: list[Label] = Field(default_factory=list, max_length=100)


class Upload(Payload):
    schemaVersion: Literal[1]
    bindingId: Id
    bindingVersion: Positive
    revision: Positive
    baseVersion: int = Field(ge=0, le=2**53 - 1)
    chunkCount: int = Field(ge=1, le=100)


class Chunk(Upload):
    digest: Digest
    data: str = Field(max_length=MAX_CHUNK)


class Commit(Upload):
    chunkDigests: list[Digest] = Field(min_length=1, max_length=100)
    plannedSteps: int = Field(ge=0, le=10000)
    startedAt: Timestamp
    completedAt: Timestamp
    promptVersion: Short | Positive
    brandVersion: Short | Positive
    conditions: str = Field(max_length=2048)
    brand: Brand | None = None
    publications: list[Publication] | None = Field(default=None, max_length=200)
    searches: list[Search] | None = Field(default=None, max_length=500)


def _prepare(conn, user, run_id, body):
    workspace = user["workspaceId"]
    if conn.execute("SELECT 1 FROM run_tombstones WHERE workspace_id=? AND run_id=?",
                    (workspace, run_id)).fetchone():
        raise HTTPException(410, "This run was deleted")
    binding = conn.execute("SELECT * FROM project_bindings WHERE id=? AND workspace_id=?",
                           (body.bindingId, workspace)).fetchone()
    if not binding or not owned_brand(conn, user, binding["brand_id"]):
        raise HTTPException(404, "Binding not found")
    if binding["revoked_at"] or binding["version"] != body.bindingVersion:
        raise HTTPException(409, "Project authorization changed")
    receipt = conn.execute("""SELECT * FROM run_receipts WHERE workspace_id=? AND run_id=? AND revision=?""",
                           (workspace, run_id, body.revision)).fetchone()
    if not receipt:
        current = conn.execute("""SELECT r.version,r.revision,r.brand_id,b.local_id FROM desktop_runs r
            JOIN project_bindings b ON r.binding_id=b.id WHERE r.workspace_id=? AND r.run_id=?""",
                               (workspace, run_id)).fetchone()
        if (body.baseVersion != (current["version"] if current else 0)
                or current and (current["revision"] >= body.revision
                                or current["brand_id"] != binding["brand_id"]
                                or current["local_id"] != binding["local_id"])):
            raise HTTPException(409, "Run version changed. Refresh before uploading")
    return binding, receipt


def _same_upload(row, body):
    return (row["base_version"] == body.baseVersion and row["binding_id"] == body.bindingId
            and row["chunk_count"] == body.chunkCount)


@router.put("/{run_id}/chunks/{n}")
def put_chunk(run_id: Id, n: int, body: Chunk, user: dict = Depends(require_desktop_user)):
    if not 0 <= n < body.chunkCount or len(body.data.encode()) > MAX_CHUNK or sha(body.data) != body.digest:
        raise HTTPException(422, "Invalid chunk index, size or digest")
    try:
        records = RECORDS.validate_json(body.data, strict=True)
    except (ValidationError, ValueError):
        raise HTTPException(422, "Invalid record or field outside the upload contract") from None
    key = user["workspaceId"], run_id, body.revision
    ack = dict(runId=run_id, revision=body.revision, index=n, digest=body.digest, accepted=len(records))
    with mutation(user, "writes") as conn:
        binding, receipt = _prepare(conn, user, run_id, body)
        if receipt:
            manifest = json.loads(receipt["manifest_json"])
            if (manifest["upload"] != body.model_dump(exclude={"digest", "data"})
                    or manifest["digests"][n] != body.digest):
                raise HTTPException(409, "Committed chunk cannot be replaced")
            return ack
        profile = json.loads(binding["profile_json"])
        if any((r.answerMarkdown and not profile["includeAnswers"])
               or (r.citations and not profile["includeCitations"]) for r in records):
            raise HTTPException(403, "Answer or source upload not authorized")
        existing = conn.execute("""SELECT idx,digest,binding_id,base_version,chunk_count,
            length(CAST(records_json AS BLOB)) AS size FROM run_chunks
            WHERE workspace_id=? AND run_id=? AND revision=?""", key).fetchall()
        for row in existing:
            if not _same_upload(row, body) or row["idx"] == n and row["digest"] != body.digest:
                raise HTTPException(409, "Chunk conflicts with the staged revision")
            if row["idx"] == n:
                return ack
        # Persist only validated fields, never the original JSON string.
        data = encode([r.model_dump(exclude_unset=True, exclude_none=True) for r in records])
        if sum(row["size"] for row in existing) + len(data.encode()) > MAX_RUN:
            raise HTTPException(413, "Run exceeds 32 MiB")
        conn.execute("""INSERT INTO run_chunks(workspace_id,run_id,revision,idx,binding_id,base_version,
            chunk_count,digest,records_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)""",
                     (*key, n, body.bindingId, body.baseVersion, body.chunkCount, body.digest, data, int(time.time())))
    return ack


def _aggregate(brand, records, planned):
    metrics = monitoring_metrics(brand, records, planned)
    metrics["unexecuted"] += sum(r["status"] == "pending" for r in records)
    missing = sum(r["status"] == "success" and
                  (not r.get("promptText", "").strip() or not r.get("answerMarkdown", "").strip()) for r in records)
    if missing:
        metrics["completionRate"] = None
    metrics["citationUnverified"] = sum(
        _facts(r, [brand["name"].casefold()])[0] and "citations" not in r for r in records
    )
    metrics["citationTotal"] = metrics["total"] - metrics["citationUnverified"]
    if not metrics["citationTotal"]:
        for name in ("citedBrand", "official", "retrievedOfficial", "titleMatches"):
            metrics[name] = None
    return dict(metrics, unverifiable=missing)


@router.post("/{run_id}/commit")
def commit_run(run_id: Id, body: Commit, user: dict = Depends(require_desktop_user)):
    if len(body.chunkDigests) != body.chunkCount or body.completedAt < body.startedAt:
        raise HTTPException(422, "Invalid chunk manifest or time window")
    key = user["workspaceId"], run_id, body.revision
    digest = sha(encode(body.model_dump()))
    with mutation(user, "writes") as conn:
        binding, receipt = _prepare(conn, user, run_id, body)
        if receipt:
            prior = json.loads(receipt["receipt_json"])
            if prior["digest"] != digest:
                raise HTTPException(409, "The committed revision has a different manifest")
            return prior
        if ((body.publications and not binding["include_publications"])
                or (body.searches and not binding["include_search"])):
            raise HTTPException(403, "Search or publication upload not authorized")
        chunks = conn.execute("""SELECT * FROM run_chunks WHERE workspace_id=? AND run_id=? AND revision=?
            ORDER BY idx""", key).fetchall()
        if len(chunks) != body.chunkCount or any(
            not _same_upload(row, body) or row["idx"] != i or row["digest"] != body.chunkDigests[i]
            for i, row in enumerate(chunks)
        ):
            raise HTTPException(409, "Incomplete or conflicting chunk manifest")
        records = [r for chunk in chunks for r in json.loads(chunk["records_json"])]
        if (len(records) > body.plannedSteps or len({r["recordId"] for r in records}) != len(records)
                or len({(r["platformKey"], r["taskSlot"], r["sampleIndex"]) for r in records}) != len(records)):
            raise HTTPException(422, "Duplicate task, duplicate record or plan mismatch")
        profile = json.loads(binding["profile_json"])
        brand = body.brand.model_dump() if body.brand else {k: profile[k] for k in Brand.model_fields}
        metrics = _aggregate(brand, records, body.plannedSteps)
        metadata = body.model_dump(exclude={"chunkDigests", "brand"}, exclude_none=True)
        version = body.baseVersion + 1
        saved = conn.execute("""INSERT INTO desktop_runs(workspace_id,run_id,binding_id,brand_id,revision,version,
            started_at,completed_at,digest,brand,metrics_json,profile_json,metadata_json,records_json)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace_id,run_id) DO UPDATE SET
            binding_id=excluded.binding_id, revision=excluded.revision, version=excluded.version,
            started_at=excluded.started_at, completed_at=excluded.completed_at, digest=excluded.digest,
            brand=excluded.brand, metrics_json=excluded.metrics_json, profile_json=excluded.profile_json,
            metadata_json=excluded.metadata_json, records_json=excluded.records_json
            WHERE desktop_runs.version=?""",
            (key[0], run_id, body.bindingId, binding["brand_id"], body.revision, version, body.startedAt,
             body.completedAt, digest, brand["name"], encode(metrics), encode(brand), encode(metadata),
             encode(records), body.baseVersion)).rowcount
        if not saved:
            raise HTTPException(409, "Concurrent update")
        ack = dict(runId=run_id, version=version, revision=body.revision, accepted=len(records), digest=digest)
        manifest = {"digests": body.chunkDigests, "upload": body.model_dump(include=set(Upload.model_fields))}
        conn.execute("""INSERT INTO run_receipts(workspace_id,run_id,revision,manifest_json,receipt_json)
            VALUES(?,?,?,?,?)""", (*key, encode(manifest), encode(ack)))
        conn.execute("DELETE FROM run_chunks WHERE workspace_id=? AND run_id=? AND base_version<?",
                     (*key[:2], version))
        return ack


def fetch_run(conn, workspace, run_id):
    row = conn.execute("SELECT * FROM desktop_runs WHERE workspace_id=? AND run_id=?", (workspace, run_id)).fetchone()
    if row is None:
        raise HTTPException(404, "Run not found")
    return row


def _desktop_summary(conn, row):
    meta = json.loads(row["metadata_json"])
    metrics = json.loads(row["metrics_json"])
    published = conn.execute("""SELECT count(*) FROM report_versions v JOIN report_links l ON l.report_id=v.id
        WHERE v.workspace_id=? AND (v.run_id=? OR v.compare_run_id=?) AND l.revoked_at IS NULL AND l.expires_at>?""",
        (row["workspace_id"], row["run_id"], row["run_id"], int(time.time()))).fetchone()[0]
    return dict(runId=row["run_id"], source="desktop", version=row["version"], revision=row["revision"],
                brand=row["brand"], brandId=row["brand_id"], startedAt=row["started_at"], completedAt=row["completed_at"],
                digest=row["digest"], metricVersion=metrics["metricVersion"], metrics=metrics,
                plannedSteps=meta["plannedSteps"], promptVersion=meta["promptVersion"], brandVersion=meta["brandVersion"],
                unverifiable=metrics["unverifiable"], publishedCount=published)


def _chrome_summary(row):
    snapshot = row_to_snapshot(row, include_records=False)
    return dict(runId=row["id"], source="chrome", version=None, revision=None, brandId=None, brand=row["brand"],
                startedAt=row["created_at"], completedAt=row["created_at"], digest=None, metricVersion="chrome-legacy",
                metrics=snapshot["assessment"], plannedSteps=row["planned_steps"], promptVersion=None, brandVersion=None,
                unverifiable=None, publishedCount=int(bool(row["share_id"])))


@router.get("")
def list_runs(source: Literal["desktop", "chrome"] = "desktop", brandId: int | None = None, brand: str | None = None,
              start: int | None = None, end: int | None = None, cursor: str | None = Query(None, max_length=1024),
              limit: int = Query(20, ge=1, le=100), user: dict = Depends(require_cloud_user)):
    desktop = source == "desktop"
    date, identity = ("started_at", "run_id") if desktop else ("created_at", "id")
    with get_conn() as conn:
        if desktop:
            query = """SELECT workspace_id,run_id,revision,version,brand_id,brand,metrics_json,metadata_json,
                       digest,started_at,completed_at FROM desktop_runs WHERE workspace_id=?"""
            values = [user["workspaceId"]]
            if brandId is not None:
                query += " AND brand_id=?"
                values.append(brandId)
        else:
            access = SnapshotAccess(conn, user)
            query, values = "SELECT * FROM snapshots WHERE user_id=?", [user["id"]]
            if not access.pro:
                query += " AND id IN (" + ",".join("?" for _ in access.ids) + ")"
                values.extend(access.ids)
            if brandId is not None:
                query += " AND brand IN (SELECT name FROM brands WHERE id=? AND user_id=?)"
                values.extend([brandId, user["id"]])
        for column, value in [("brand=", brand), (date + ">=", start), (date + "<=", end)]:
            if value is not None:
                query += " AND " + column + "?"
                values.append(value)
        if cursor:
            try:
                stamp, identifier = json.loads(base64.urlsafe_b64decode(cursor))
                if not isinstance(stamp, int) or not isinstance(identifier, str) or not 0 <= stamp < 2**63:
                    raise ValueError
            except (TypeError, ValueError):
                raise HTTPException(422, "Invalid cursor") from None
            query += f" AND ({date},{identity}) < (?,?)"
            values.extend([stamp, identifier])
        rows = conn.execute(query + f" ORDER BY {date} DESC,{identity} DESC LIMIT ?", (*values, limit + 1)).fetchall()
        page = rows[:limit]
        token = None
        if len(rows) > limit:
            token = base64.urlsafe_b64encode(encode([page[-1][date], page[-1][identity]]).encode()).decode()
        return dict(items=[_desktop_summary(conn, row) if desktop else _chrome_summary(row) for row in page],
                    nextCursor=token)


@router.get("/{run_id}")
def get_run(run_id: Id, user: dict = Depends(require_cloud_user)):
    with get_conn() as conn:
        row = fetch_run(conn, user["workspaceId"], run_id)
        meta = json.loads(row["metadata_json"])
        return dict(_desktop_summary(conn, row), records=json.loads(row["records_json"]),
                    profile=json.loads(row["profile_json"]), conditions=meta["conditions"],
                    publications=meta.get("publications", []), searches=meta.get("searches", []))


@router.delete("/{run_id}")
def delete_run(run_id: Id, confirm: bool = False, user: dict = Depends(require_cloud_user)):
    if not confirm:
        raise HTTPException(409, "Confirm deletion and revocation of all linked reports")
    key = user["workspaceId"], run_id
    with mutation(user) as conn:
        if conn.execute("SELECT 1 FROM run_tombstones WHERE workspace_id=? AND run_id=?", key).fetchone():
            return {"ok": True, "revoked": 0}
        now = int(time.time())
        committed = conn.execute("DELETE FROM desktop_runs WHERE workspace_id=? AND run_id=?", key).rowcount
        staged = conn.execute("DELETE FROM run_chunks WHERE workspace_id=? AND run_id=?", key).rowcount
        if not committed and not staged:
            raise HTTPException(404, "Run not found")
        conn.execute("DELETE FROM run_receipts WHERE workspace_id=? AND run_id=?", key)
        conn.execute("INSERT INTO run_tombstones(workspace_id,run_id,deleted_at) VALUES(?,?,?)", (*key, now))
        revoked = conn.execute("""UPDATE report_links SET revoked_at=? WHERE revoked_at IS NULL AND report_id IN
            (SELECT id FROM report_versions WHERE workspace_id=? AND (run_id=? OR compare_run_id=?))""",
                               (now, *key, run_id)).rowcount
        return {"ok": True, "revoked": revoked}
