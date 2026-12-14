"""Single-purpose, quoted desktop jobs. No project sync, BYOK or raw input storage."""
import asyncio
import math
import os
import secrets
import sqlite3
import time
from typing import Annotated, Literal
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, ValidationError

import analysis_requests as requests
import credit_ledger
import llm
from billing import sync_user_plan_state
from db import get_conn
from release_controls import check_enabled, is_enabled, check_pilot, pilot_allowed
from workspaces import Payload, mutation, require_cloud_user

router = APIRouter(prefix="/api/v1")
VERSION = "desktop-v1"
ID = Annotated[str, Field(min_length=1, max_length=128, pattern=r"^[a-zA-Z0-9_.:-]+$")]
Name = Annotated[str, Field(min_length=1, max_length=250, pattern=r"\S")]
Names = Annotated[list[Name], Field(max_length=50)]
Feature = Literal["matrix","review","search"]


class Matrix(Payload):
    brand: str = Field(default="", max_length=250)
    competitors: Names = []
    industry: Name
    persona: str = Field(default="", max_length=1500)
    sellingPoints: str = Field(default="", max_length=5000)


class Source(Payload):
    id: ID | int
    url: str = Field(min_length=1, max_length=3000)
    title: str = Field(default="", max_length=500)


class Review(Payload):
    brand: Name
    aliases: Names = []
    misAliases: Names = []
    competitors: Names = []
    ownedDomains: Names = []
    question: str = Field(min_length=1, max_length=4000, pattern=r"\S")
    answer: str = Field(min_length=1, max_length=40000, pattern=r"\S")
    citations: list[Source] = Field(default_factory=list, max_length=60)


class Search(Payload):
    query: str = Field(min_length=1, max_length=400, pattern=r"\S")


class Quote(Payload):
    feature: Feature
    input: dict


class Job(Quote):
    quoteId: ID
    requestId: ID
    maxPoints: int = Field(ge=1, le=100000)


class Prompt(Payload):
    stage: Literal["选品","对比","避坑","价格","售后","场景"]
    persona: str = Field(max_length=200)
    intent: Literal["高","中"]
    text: Name


class Questions(Payload):
    prompts: list[Prompt] = Field(min_length=1, max_length=60)


class Evaluation(Payload):
    mentioned: bool
    recommended: bool
    misidentified: bool
    cited_brand: bool
    recommend_rank: int = Field(ge=0, le=100)
    competitors_found: Names
    loss_reason: str = Field(max_length=2000)
    positive_tags: Names
    negative_tags: Names
    quote: str = Field(max_length=2000)
    citation_ids: list[ID | int] = Field(max_length=60)


INPUTS = {"matrix": Matrix, "review": Review, "search": Search}
INSTRUCTIONS = {
    "matrix": "生成买家真实提问，覆盖选品、对比、避坑、价格、售后、场景。仅返回"
              '{"prompts":[{"stage":"选品","persona":"买家","intent":"高","text":"问题"}]}，intent 为高或中。',
    "review": "仅依据原文判读目标品牌，靠前不等于推荐。quote 为逐字连续摘录，未提及则留空。"
              "citation_ids 只列支持品牌引用的输入来源 ID，保持 ID 的类型。仅返回"
              '{"mentioned":false,"recommended":false,"misidentified":false,"cited_brand":false,'
              '"recommend_rank":0,"competitors_found":[],"loss_reason":"","positive_tags":[],'
              '"negative_tags":[],"quote":"","citation_ids":[]}。',
}


def init_schema(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS usage_quotes (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        feature TEXT NOT NULL, input_hash TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
        points INTEGER NOT NULL, price_version TEXT NOT NULL, expires_at INTEGER NOT NULL,
        analysis_id INTEGER UNIQUE REFERENCES analysis_requests(id), cost_cny REAL
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_quotes_expiry ON usage_quotes(expires_at) WHERE analysis_id IS NULL")


def _positive(key, default):
    try:
        value = int(os.getenv(key, str(default)))
        return value if 0 < value <= 100000 else 0
    except ValueError:
        return 0


def _service(feature):
    if feature == "search":
        provider, model = "tavily", "basic"
        configured = (os.getenv("BCL_TAVILY_ENABLED") == "1" and os.getenv("TAVILY_API_KEY", "").strip()
                      and _positive("BCL_TAVILY_DAILY_LIMIT", 20))
    else:
        provider = os.getenv("BCL_HOSTED_PROVIDER", "").strip()
        entry = llm.PROVIDER_DEFS.get(provider, {})
        configured = entry and os.getenv(entry["env_key"], "").strip()
        model = (os.getenv(entry["env_model"], "").strip() or entry["default_model"]) if entry else ""
    points = _positive(f"BCL_{feature.upper()}_POINTS", 1)
    return dict(enabled=bool(is_enabled("hosted") and configured and points), provider=provider, model=model,
                points=points, fields=list(INPUTS[feature].model_fields), priceVersion=VERSION)


def _url(url):
    u = urlsplit(url)
    return u.scheme in ("http","https") and u.hostname and not u.username and not u.password


def _input(feature, raw):
    try:
        data = INPUTS[feature].model_validate(raw)
        if feature == "review":
            if len({c.id for c in data.citations}) != len(data.citations) or any(not _url(c.url) for c in data.citations):
                raise ValueError
    except (ValidationError, ValueError):
        raise HTTPException(422, "Invalid or unauthorized job fields.") from None
    return data.model_dump()


def _validate(feature, value, data):
    if feature == "matrix":
        return Questions.model_validate(value).model_dump()
    if feature == "review":
        result = Evaluation.model_validate(value)
        if ((result.recommended and (not result.mentioned or result.misidentified))
                or bool(result.citation_ids) != result.cited_brand
                or not set(result.citation_ids).issubset({c["id"] for c in data["citations"]})
                or not set(result.competitors_found).issubset(data["competitors"])
                or result.quote not in data["answer"]
                or ((result.mentioned or result.misidentified) and not result.quote.strip())):
            raise ValueError("Invalid evidence")
        return result.model_dump()
    if not isinstance(value, dict) or value.get("error") or value.get("error_code"):
        raise ValueError("Search provider reported an error")
    rows = value["results"]
    if not isinstance(rows, list) or len(rows) > 10:
        raise ValueError("Invalid search result")
    hits = []
    for row in rows:
        if not isinstance(row, dict) or not _url(row["url"]):
            raise ValueError("Invalid search URL")
        hits.append({"url":row["url"], "title":str(row.get("title") or "")[:500],
                     "content":str(row.get("content") or "")[:1500], "citeType":"retrieved_only"})
    return {"results":hits}


@router.get("/usage/balance")
def balance(user=Depends(require_cloud_user)):
    with mutation(user) as conn:
        result = credit_ledger.balance(conn, user["id"])
        services = {k:_service(k) for k in INPUTS}
        if user["plan"] != "pro" or not pilot_allowed(conn, user["id"]):
            for service in services.values():
                service["enabled"] = False
        return {**result, "services":services}


@router.post("/usage/quotes")
def quote(payload: Quote, user=Depends(require_cloud_user)):
    feature = payload.feature
    data = _input(feature, payload.input)
    service = _service(feature)
    if not service["enabled"]:
        raise HTTPException(503, "Hosted service is not configured.")
    token = secrets.token_urlsafe(24)
    now = int(time.time())
    with mutation(user, "hosted") as conn:
        conn.execute("DELETE FROM usage_quotes WHERE analysis_id IS NULL AND expires_at<=?", (now,))
        conn.execute("""INSERT INTO usage_quotes(id,workspace_id,feature,input_hash,provider,model,
                        points,price_version,expires_at) VALUES(?,?,?,?,?,?,?,?,?)""",
                     (token, user["workspaceId"], feature, requests._digest([feature,data]), service["provider"],
                      service["model"], service["points"], VERSION, now+600))
        return dict(service, quoteId=token, feature=feature, expiresAt=now+600,
                    remainingCredits=requests._balance(conn,user["id"]))


@router.get("/jobs/{request_id}")
def status(request_id: str, user=Depends(require_cloud_user)):
    with get_conn() as conn:
        row = conn.execute("""SELECT r.* FROM analysis_requests r JOIN usage_quotes q ON q.analysis_id=r.id
                              WHERE r.user_id=? AND r.request_id=? AND q.workspace_id=?""",
                           (user["id"], request_id, user["workspaceId"])).fetchone()
        if not row:
            raise HTTPException(404, "Job not found")
        return requests._status(conn,row)


def _reserve(user, job, data, service):
    uid, feature = user["id"], job.feature
    digest = requests._digest([feature,data])
    now = int(time.time())
    with mutation(user) as conn:
        q = conn.execute("SELECT * FROM usage_quotes WHERE id=? AND workspace_id=?",
                         (job.quoteId,user["workspaceId"])).fetchone()
        if not q or digest != q["input_hash"] or job.maxPoints < q["points"] or job.requestId in (".",".."):
            raise HTTPException(409, "Quote, input or spending limit changed.")
        prior = requests._find(conn,uid,job.requestId)
        if prior:
            if q["analysis_id"] != prior["id"]:
                raise HTTPException(409, "Request ID already used.")
            return requests._status(conn,prior)
        if q["analysis_id"] is not None or q["expires_at"] <= now:
            raise HTTPException(409, "Quote consumed or expired.")
        check_enabled("hosted")
        if sync_user_plan_state(conn,uid,now)[0] != "pro":
            raise HTTPException(402, "Active subscription required")
        check_pilot(conn, uid)
        if (not service["enabled"] or q["price_version"] != VERSION
                or any(q[k] != service[k] for k in ("points","provider","model"))):
            raise HTTPException(409, "Service changed. Request a new quote.")
        if conn.execute("""SELECT 1 FROM analysis_requests WHERE user_id=? AND input_hash=?
                           AND state IN ('reserved','unknown')""", (uid,digest)).fetchone():
            raise HTTPException(409, "Existing job requires reconciliation.")
        if feature == "search":
            used = conn.execute("""SELECT COUNT(*) FROM analysis_requests WHERE user_id=?
                                   AND feature='desktop_search' AND created_at>=?""", (uid,now-now%86400)).fetchone()[0]
            if used >= _positive("BCL_TAVILY_DAILY_LIMIT",20):
                raise HTTPException(429, "Daily search limit reached.")
        credit_ledger.reserve(conn,uid,job.requestId,q["points"],now)
        aid = conn.execute("""INSERT INTO analysis_requests(user_id,request_id,legacy,feature,input_hash,points,
                              price_version,state,created_at,updated_at) VALUES(?,?,0,?,?,?,?,'reserved',?,?)""",
                           (uid,job.requestId,"desktop_"+feature,digest,q["points"],VERSION,now,now)).lastrowid
        conn.execute("UPDATE usage_quotes SET analysis_id=? WHERE id=?", (aid,job.quoteId))
        return None


async def _call(service, feature, data):
    if feature != "search":
        provider = service["provider"]
        cfg = llm.PROVIDER_DEFS[provider]
        config = (provider,cfg["url"],service["model"],os.environ[cfg["env_key"]])
        return await llm.call_cloud_llm(INSTRUCTIONS[feature], data, provider_config=config)
    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.post("https://api.tavily.com/search",
            headers={"Authorization":"Bearer "+os.environ["TAVILY_API_KEY"]},
            json={"query":data["query"],"search_depth":"basic","max_results":10,"include_answer":False})
    if resp.status_code >= 400:
        raise HTTPException(504 if resp.status_code in (408,504) else 502, "Search failed")
    return {"value":resp.json(), "model":"basic"}


def _cost(value):
    try:
        amount = float(value)
        return amount if math.isfinite(amount) and amount >= 0 else None
    except (ValueError, TypeError, OverflowError):
        return None


def _finish_job(uid, job, context, state, result=None, error=None):
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = requests._find(conn,uid,job.requestId)
        conn.execute("UPDATE usage_quotes SET cost_cny=? WHERE id=? AND analysis_id=?",
                     (_cost(context.get("costCny")),job.quoteId,row["id"]))
        return requests._finish(conn,row,state,result,error=error)


@router.post("/jobs")
async def submit(job: Job, user=Depends(require_cloud_user)):
    uid, key, feature = user["id"],job.requestId,job.feature
    data = _input(feature,job.input)
    service = _service(feature)
    replay = _reserve(user,job,data,service)
    if replay is not None:
        return replay
    context = {"user_id":uid, "request_id":key, "feature":"desktop_"+feature}
    token = llm.llm_call_ctx.set(context)
    try:
        raw = await _call(service,feature,data)
        if feature != "search":
            context.setdefault("costCny",(raw.get("usage") or {}).get("costCny"))
        result = {"model":service["model"], "value":_validate(feature,raw["value"],data)}
        if feature == "search":
            context["costCny"] = os.getenv("BCL_TAVILY_COST_CNY")
    except (ValueError, TypeError, KeyError, AttributeError, HTTPException, httpx.HTTPError, TimeoutError) as exc:
        unknown = requests.outcome_unknown(exc)
        code = 504 if unknown else 502
        _finish_job(uid,job,context,"unknown" if unknown else "released",error=code)
        raise HTTPException(code,"Job pending reconciliation." if unknown else "Invalid or failed job.",
                            headers={"X-Request-ID":key}) from exc
    except (Exception, asyncio.CancelledError):
        _finish_job(uid,job,context,"unknown",error=500)
        raise
    finally:
        llm.llm_call_ctx.reset(token)
    try:
        return _finish_job(uid,job,context,"settled",result)
    except sqlite3.Error as exc:
        requests._complete(uid,key,"unknown",error=503)
        raise HTTPException(503, "Job pending reconciliation.") from exc


def reconcile_result(conn, row, result):
    """Operators must supply the exact original authorized fields to prove an unknown result."""
    feature = row["feature"].removeprefix("desktop_")
    try:
        data = _input(feature,result["input"])
        quote = conn.execute("SELECT model FROM usage_quotes WHERE analysis_id=?", (row["id"],)).fetchone()
        if (not quote or result["model"] != quote["model"]
                or requests._digest([feature,data]) != row["input_hash"]):
            raise ValueError
        return {"model":result["model"],"value":_validate(feature,result["value"],data)}
    except (ValueError, TypeError, KeyError):
        raise HTTPException(422, "Invalid reconciliation evidence.") from None
