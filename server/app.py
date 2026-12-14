import json
import os
import re
import secrets
from typing import Literal
import analysis_requests
from assessment import direct_citations, record_key
from snapshot_access import (
    FREE_BRAND_LIMIT, FREE_HISTORY_DAYS, FREE_HISTORY_LIMIT, SnapshotAccess,
    attach_evidence, load_reviews, public_summary,
)
from trends import router as trends_router
from adapter_updates import router as adapter_router
from desktop_updates import public_installer
from desktop_updates import router as desktop_updates_router
from workspaces import router as workspaces_router
from cloud_runs import router as runs_router
from cloud_reports import router as reports_router
from hosted_jobs import router as hosted_jobs_router
from pilot_admin import router as pilot_router
from release_controls import pilot_only
from release_controls import check_enabled
import time
from contextlib import asynccontextmanager
from functools import lru_cache, partial
from pathlib import Path
from zipfile import BadZipFile, ZipFile
from zlib import error as ZlibError

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field

from auth import (
    build_google_auth_url,
    create_verification_code,
    exchange_google_callback,
    is_google_oauth_configured,
    normalize_email,
    require_admin,
    require_user,
    revoke_session,
    rotate_user_token,
    verify_code_and_login,
)
from billing import (
    available_products,
    PRO_MONTHLY_CREDITS,
    admin_update_user_entitlement,
    create_checkout_session,
    create_redeem_codes,
    get_admin_users_overview,
    get_billing_status,
    list_redeem_codes,
    process_creem_webhook,
    process_lemonsqueezy_webhook,
    process_waffo_webhook,
    redeem_code_for_user,
)
from content_engine import (
    CHANNELS as CONTENT_CHANNELS,
    build_content_jsonld,
    build_faq_jsonld,
    get_content_item,
    get_faq_groups,
    list_content,
    reload_content_cache,
)
from db import get_conn, init_db, row_to_brand, row_to_snapshot
from geo import (
    build_dataset_jsonld,
    build_org_and_app_jsonld,
    get_public_benchmark_by_id,
    get_site_base_url,
    load_public_benchmarks,
    render_llms_txt,
    render_robots_txt,
    render_sitemap_xml,
    submit_indexnow,
)
from llm import (
    MATRIX_INSTRUCTION_EN,
    MATRIX_INSTRUCTION_ZH,
    MATRIX_STAGES_EN,
    MATRIX_STAGES_ZH,
    REVIEW_INSTRUCTION_EN,
    REVIEW_INSTRUCTION_ZH,
    call_cloud_llm,
    get_llm_config_summary,
    update_llm_config,
)
from telemetry import (
    get_llm_usage_summary,
    get_telemetry_summary,
    ingest_caddy_log_file,
    init_analytics_db,
    purge_scanner_noise,
    record_request,
)

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
TEMPLATES_DIR = BASE_DIR / "templates"
DOWNLOADS_DIR = BASE_DIR / "downloads"
EXTENSION_FILENAME = "brandcitelab-chrome.zip"

templates = Jinja2Templates(directory=str(TEMPLATES_DIR))
static_templates = Jinja2Templates(directory=str(STATIC_DIR))


_PUBLIC_NAMES_EN = {
    "豆包": "Doubao", "腾讯元宝": "Tencent Yuanbao", "钉钉": "DingTalk",
    "飞书 / Lark": "Lark", "互邦": "Hubang", "可孚": "Cofoe", "欧姆龙": "OMRON",
    "鱼跃医疗": "Yuwell", "台达": "Delta", "基恩士": "KEYENCE",
    "汇川技术": "Inovance", "西门子": "Siemens",
}


def public_name(name: str, lang: str) -> str:
    return _PUBLIC_NAMES_EN.get(name, name) if lang == "en" else name


templates.env.filters["public_name"] = public_name

_ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv("ALLOWED_ORIGINS", "https://brandcitelab.com,https://www.brandcitelab.com").split(",")
    if o.strip()
]

@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    init_analytics_db()
    reload_content_cache()
    yield


app = FastAPI(title="BrandCiteLab API", version="2.2.0", docs_url=None, redoc_url=None, lifespan=lifespan)
app.include_router(trends_router)
app.include_router(adapter_router)
app.include_router(desktop_updates_router)
app.include_router(workspaces_router)
app.include_router(runs_router)
app.include_router(reports_router)
app.include_router(hosted_jobs_router)
app.include_router(pilot_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_ALLOWED_ORIGINS,
    allow_origin_regex=r"^(chrome-extension://[a-z]{32}|https?://(localhost|127\.0\.0\.1)(:\d+)?)$",
    allow_methods=["*"],
    allow_headers=["*"],
)


def _client_ip(request: Request) -> str:
    cf = request.headers.get("cf-connecting-ip", "").strip()
    if cf:
        return cf
    fwd = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    return fwd or (request.client.host if request.client else "unknown")


@app.middleware("http")
async def telemetry_middleware(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    try:
        record_request(
            path=request.url.path,
            status=response.status_code,
            duration_ms=elapsed_ms,
            user_agent=request.headers.get("user-agent", ""),
            referer=request.headers.get("referer", ""),
            client_ip=_client_ip(request),
        )
    except Exception:
        pass
    return response


class RequestCodeIn(BaseModel):
    email: str


class VerifyCodeIn(BaseModel):
    email: str
    code: str


class BrandIn(BaseModel):
    name: str
    category: str = ""
    audience: str = ""
    competitors: list[str] = Field(default_factory=list)
    prompts: list[str] = Field(default_factory=list)
    platforms: list[str] = Field(default_factory=lambda: ["doubao", "deepseek", "yuanbao"])


class SnapshotIn(BaseModel):
    id: str
    brand: str
    competitors: list[str] = Field(default_factory=list)
    platforms: list[str] = Field(default_factory=list)
    dateLabel: str
    mentionRate: float = 0
    top1Rate: float = 0
    sov: float = 0
    mentionCount: int = 0
    compCounts: dict[str, int] = Field(default_factory=dict)
    totalRecords: int = 0
    plannedSteps: int | None = None
    records: list[dict] = Field(default_factory=list)


class AnalysisIn(BaseModel):
    requestId: str | None = None


class MatrixIn(AnalysisIn):
    category: str
    audience: str = ""
    brand: str = ""
    competitors: list[str] = Field(default_factory=list)
    lang: str = "zh"


class ReviewIn(AnalysisIn):
    lang: str = "zh"
    target: str
    competitors: list[str] = Field(default_factory=list)
    question: str
    platform: str
    answer: str
    citations: list[dict] = Field(default_factory=list)
    snapshotId: str | None = None
    recordIdx: int | None = None


class ReconcileIn(BaseModel):
    outcome: Literal["released", "settled"]
    result: dict | None = None


class RecordAssessmentIn(BaseModel):
    key: str = Field(min_length=64, max_length=64)
    recommendation: Literal["yes", "no", "pending"] = "pending"
    identity: Literal["correct", "confused", "unverified", "pending"] = "pending"
    evidence: Literal["supported", "unsupported", "pending"] = "pending"
    quote: str = Field(default="", max_length=2000)
    source: str = Field(default="", max_length=8000)


class ActionPatchIn(BaseModel):
    status: str


class WaitlistIn(BaseModel):
    email: str
    company: str = ""
    planInterest: str = "pro"
    note: str = ""


class CheckoutIn(BaseModel):
    provider: str | None = None
    planCode: str = "pro_monthly"
    amountCents: int | None = None
    currency: str | None = None


class RedeemIn(BaseModel):
    code: str


class AdminUserGrantIn(BaseModel):
    action: str
    days: int = 30
    credits: int = 200
    note: str = ""


class CreateRedeemCodesIn(BaseModel):
    grantType: str = "pro_days"
    grantDays: int = 30
    grantCredits: int = PRO_MONTHLY_CREDITS
    count: int = 1
    maxUses: int = 1
    note: str = ""


class IndexNowIn(BaseModel):
    urls: list[str] | None = None


class BenchmarkUpdateIn(BaseModel):
    nameZh: str | None = None
    nameEn: str | None = None
    summaryZh: str | None = None
    summaryEn: str | None = None
    sampleSize: int | None = None
    engines: list[str] | None = None
    leaders: list[dict] | None = None
    topCitedDomains: list[dict] | None = None


class ContentReloadIn(BaseModel):
    pushIndexNow: bool = False


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "service": "BrandCiteLab", "version": "2.2.0", "time": int(time.time())}


# --- Authentication ---
@app.get("/api/auth/providers")
def api_auth_providers() -> dict:
    return {"email": True, "google": is_google_oauth_configured()}


@app.post("/api/auth/request-code")
async def api_request_code(payload: RequestCodeIn, request: Request) -> dict:
    email = normalize_email(payload.email)
    code, sent, provider = await create_verification_code(email, _client_ip(request))
    allow_dev = os.getenv("ALLOW_DEV_CODE", "0") == "1"
    if not sent and not allow_dev:
        raise HTTPException(
            status_code=503,
            detail="Email delivery service is not configured or temporarily unavailable.",
        )
    resp = {"ok": True, "sent": sent, "provider": provider}
    if not sent and allow_dev:
        resp["devCode"] = code
    return resp


@app.post("/api/auth/verify")
def api_verify_code(payload: VerifyCodeIn, request: Request) -> dict:
    email = normalize_email(payload.email)
    return verify_code_and_login(email, payload.code, _client_ip(request))


@app.post("/api/auth/logout")
def api_logout(authorization: str | None = Header(default=None)) -> dict:
    if authorization and authorization.startswith("Bearer "):
        revoke_session(authorization.removeprefix("Bearer ").strip())
    return {"ok": True}


@app.post("/api/auth/rotate-token")
def api_rotate_token(user: dict = Depends(require_user)) -> dict:
    new_token = rotate_user_token(user["id"])
    return {"ok": True, "token": new_token}


@app.get("/api/auth/google/login")
def api_google_login(next: str = "/app") -> RedirectResponse:
    url = build_google_auth_url(next_path=next)
    return RedirectResponse(url=url, status_code=302)


@app.get("/api/auth/google/callback")
async def api_google_callback(request: Request, code: str = "", state: str = "", error: str = "") -> HTMLResponse:
    if error or not code or not state:
        raise HTTPException(status_code=400, detail=f"Google OAuth failed: {error or 'missing code/state'}")
    session = await exchange_google_callback(code, state, _client_ip(request))
    token_json = json.dumps(session["token"])
    next_json = json.dumps(session.get("nextPath") or "/app")
    html = (
        "<!DOCTYPE html><html><head><meta charset='UTF-8'><title>Signing in...</title></head>"
        "<body><script>"
        f"localStorage.setItem('bcl_token', {token_json});"
        f"location.replace({next_json});"
        "</script></body></html>"
    )
    return HTMLResponse(html)


@app.get("/api/me")
def api_me(user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        total_snapshots = conn.execute(
            "SELECT COUNT(*) FROM snapshots WHERE user_id = ?", (user["id"],)
        ).fetchone()[0]
        total_brands = conn.execute(
            "SELECT COUNT(*) FROM brands WHERE user_id = ?", (user["id"],)
        ).fetchone()[0]
        todo_actions = SnapshotAccess(conn, user).actions(count_todo=True)
    return {
        "user": {
            "id": user["id"],
            "email": user["email"],
            "plan": user["plan"],
            "credits": user["credits"],
            "planExpiresAt": user.get("plan_expires_at"),
            "authProvider": user.get("auth_provider") or "email",
            "isAdmin": bool(user.get("is_admin")),
            "createdAt": user["created_at"],
        },
        "totalSnapshots": total_snapshots,
        "totalBrands": total_brands,
        "todoActions": todo_actions,
        "limits": {
            "historyDays": None if user["plan"] == "pro" else FREE_HISTORY_DAYS,
            "historyMax": None if user["plan"] == "pro" else FREE_HISTORY_LIMIT,
            "brandMax": None if user["plan"] == "pro" else FREE_BRAND_LIMIT,
        },
    }


@app.get("/api/credits/logs")
def api_credit_logs(user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, delta, reason, created_at FROM credit_logs WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50",
            (user["id"],),
        ).fetchall()
    return {"items": [dict(r) for r in rows]}


# --- Billing, Checkout, Webhooks & Redeem Codes ---
@app.get("/api/billing/products")
def api_billing_products() -> dict:
    return available_products()


@app.get("/api/billing/status")
def api_billing_status(user: dict = Depends(require_user)) -> dict:
    return get_billing_status(user["id"])


@app.post("/api/billing/checkout")
async def api_billing_checkout(payload: CheckoutIn, user: dict = Depends(require_user)) -> dict:
    if payload.amountCents is not None or payload.currency is not None:
        catalog = available_products()
        if not any(p["provider"] == (payload.provider or catalog["preferred"]) and p["planCode"] == payload.planCode
                   and p["amountCents"] == payload.amountCents and p["currency"] == payload.currency
                   for p in catalog["items"]):
            raise HTTPException(409, "Product or price changed. Refresh the catalog.")
    return await create_checkout_session(user, provider=payload.provider, plan_code=payload.planCode)


@app.post("/api/billing/redeem")
def api_billing_redeem(payload: RedeemIn, user: dict = Depends(require_user)) -> dict:
    return redeem_code_for_user(user["id"], payload.code)


@app.post("/api/webhooks/waffo")
async def api_webhook_waffo(request: Request) -> dict:
    raw_body = await request.body()
    sig = request.headers.get("x-waffo-signature") or request.headers.get("waffo-signature")
    return process_waffo_webhook(raw_body, sig)


@app.post("/api/webhooks/creem")
async def api_webhook_creem(request: Request) -> dict:
    raw_body = await request.body()
    sig = request.headers.get("creem-signature") or request.headers.get("x-creem-signature")
    return process_creem_webhook(raw_body, sig)


@app.post("/api/webhooks/lemonsqueezy")
async def api_webhook_lemonsqueezy(request: Request) -> dict:
    raw_body = await request.body()
    sig = request.headers.get("x-signature")
    return process_lemonsqueezy_webhook(raw_body, sig)


# --- Brand & Prompt Matrix Profiles ---
@app.get("/api/brands")
def api_list_brands(user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM brands WHERE user_id = ? ORDER BY updated_at DESC, id DESC",
            (user["id"],),
        ).fetchall()
    return {"items": [row_to_brand(r) for r in rows]}


@app.post("/api/brands")
def api_create_brand(payload: BrandIn, user: dict = Depends(require_user)) -> dict:
    check_enabled("writes")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Brand name is required")
    now = int(time.time())
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if user["plan"] != "pro":
            count = conn.execute("SELECT COUNT(*) FROM brands WHERE user_id = ?", (user["id"],)).fetchone()[0]
            if count >= FREE_BRAND_LIMIT:
                raise HTTPException(
                    status_code=402,
                    detail="Free plan allows up to 1 brand profile. Upgrade to Pro for multi-brand tracking.",
                )
        cur = conn.execute(
            """
            INSERT INTO brands (user_id, name, category, audience, competitors_json, prompts_json, platforms_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user["id"],
                name,
                payload.category.strip(),
                payload.audience.strip(),
                json.dumps([x.strip() for x in payload.competitors if x.strip()], ensure_ascii=False),
                json.dumps([x.strip() for x in payload.prompts if x.strip()], ensure_ascii=False),
                json.dumps(payload.platforms or ["doubao", "deepseek", "yuanbao"], ensure_ascii=False),
                now,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM brands WHERE id = ?", (cur.lastrowid,)).fetchone()
    return {"ok": True, "item": row_to_brand(row)}


@app.put("/api/brands/{brand_id}")
def api_update_brand(brand_id: int, payload: BrandIn, user: dict = Depends(require_user)) -> dict:
    check_enabled("writes")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Brand name is required")
    now = int(time.time())
    with get_conn() as conn:
        existing = conn.execute(
            "SELECT id FROM brands WHERE id = ? AND user_id = ?", (brand_id, user["id"])
        ).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Brand profile not found")
        conn.execute(
            """
            UPDATE brands
            SET name = ?, category = ?, audience = ?, competitors_json = ?, prompts_json = ?, platforms_json = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (
                name,
                payload.category.strip(),
                payload.audience.strip(),
                json.dumps([x.strip() for x in payload.competitors if x.strip()], ensure_ascii=False),
                json.dumps([x.strip() for x in payload.prompts if x.strip()], ensure_ascii=False),
                json.dumps(payload.platforms or ["doubao", "deepseek", "yuanbao"], ensure_ascii=False),
                now,
                brand_id,
                user["id"],
            ),
        )
        row = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
    return {"ok": True, "item": row_to_brand(row)}


@app.delete("/api/brands/{brand_id}")
def api_delete_brand(brand_id: int, user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM brands WHERE id = ? AND user_id = ?", (brand_id, user["id"]))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Brand profile not found")
    return {"ok": True}


@app.get("/api/extension/config")
def api_extension_config(user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM brands WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1",
            (user["id"],),
        ).fetchone()
    if not row:
        return {"hasConfig": False, "config": None}
    b = row_to_brand(row)
    return {
        "hasConfig": True,
        "config": {
            "brand": b["name"],
            "category": b["category"],
            "audience": b["audience"],
            "competitors": b["competitors"],
            "prompts": b["prompts"],
            "platforms": b["platforms"],
        },
    }


# --- Snapshots & Replays ---
@app.post("/api/sync/snapshot")
def api_sync_snapshot(payload: SnapshotIn, user: dict = Depends(require_user)) -> dict:
    check_enabled("writes")
    if not payload.id.strip() or not payload.brand.strip():
        raise HTTPException(422, "A snapshot ID and brand are required.")
    for record in payload.records:
        citations = record.get("citations", [])
        if (not isinstance(citations, list) or any(not isinstance(c, dict) for c in citations)
                or not all(isinstance(record.get(k, ""), str) for k in ("prompt", "answer", "platform"))):
            raise HTTPException(422, "Invalid record format.")
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        access = SnapshotAccess(conn, user)
        if not access.accepts_brand(payload.brand):
            raise HTTPException(402, "Free history is limited to one brand.")
        existing = conn.execute(
            "SELECT brand FROM snapshots WHERE user_id = ? AND id = ?", (user["id"], payload.id)
        ).fetchone()
        if existing:
            access.get(payload.id)
            if existing["brand"] != payload.brand:
                raise HTTPException(409, "Snapshot brand changed. Use a new snapshot ID.")
        conn.execute(
            """
            INSERT INTO snapshots (
                id, user_id, brand, competitors_json, platforms_json, date_label,
                mention_rate, top1_rate, sov, mention_count, comp_counts_json,
                total_records, planned_steps, records_json, assessment_version, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 2, ?)
            ON CONFLICT(user_id, id) DO UPDATE SET
                brand = excluded.brand,
                competitors_json = excluded.competitors_json,
                platforms_json = excluded.platforms_json,
                date_label = excluded.date_label,
                mention_rate = excluded.mention_rate,
                top1_rate = excluded.top1_rate,
                sov = excluded.sov,
                mention_count = excluded.mention_count,
                comp_counts_json = excluded.comp_counts_json,
                total_records = excluded.total_records,
                planned_steps = excluded.planned_steps,
                records_json = excluded.records_json
            """,
            (
                payload.id,
                user["id"],
                payload.brand,
                json.dumps(payload.competitors, ensure_ascii=False),
                json.dumps(payload.platforms, ensure_ascii=False),
                payload.dateLabel,
                payload.mentionRate,
                payload.top1Rate,
                payload.sov,
                payload.mentionCount,
                json.dumps(payload.compCounts, ensure_ascii=False),
                payload.totalRecords,
                payload.plannedSteps,
                json.dumps(payload.records, ensure_ascii=False),
                int(time.time()),
            ),
        )
        attach_evidence(conn, user["id"], payload.id, payload.brand, payload.competitors, payload.records)
    return {"ok": True, "id": payload.id}


@app.get("/api/snapshots")
def api_list_snapshots(user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        conn.execute("BEGIN")
        access = SnapshotAccess(conn, user)
        rows = conn.execute(
            "SELECT * FROM snapshots WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 100",
            (user["id"],),
        ).fetchall()

    items = []
    for row in rows:
        if not access.allows(row["id"]):
            items.append(
                {
                    "id": row["id"],
                    "brand": row["brand"],
                    "dateLabel": row["date_label"],
                    "platforms": json.loads(row["platforms_json"]),
                    "totalRecords": row["total_records"],
                    "locked": True,
                }
            )
        else:
            items.append(row_to_snapshot(row, include_records=False))
    return {"plan": user["plan"], "items": items}


@app.get("/api/snapshots/{snapshot_id}")
def api_get_snapshot(snapshot_id: str, user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        conn.execute("BEGIN")
        row = SnapshotAccess(conn, user).get(snapshot_id)
        snap = row_to_snapshot(row)
        load_reviews(conn, user["id"], snap)
        if snap["shareId"]:
            share = conn.execute("SELECT public_json FROM snapshot_shares WHERE user_id=? AND share_id=? AND revoked_at IS NULL",
                                 (user["id"], snap["shareId"])).fetchone()
            if not share or not share["public_json"]:
                snap.update(shareId=None, shareNeedsReview=True)
    return snap


@app.put("/api/snapshots/{snapshot_id}/assessments/{idx}")
def api_assess_record(snapshot_id: str, idx: int, payload: RecordAssessmentIn, user: dict = Depends(require_user)) -> dict:
    check_enabled("writes")
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = SnapshotAccess(conn, user).get(snapshot_id)
        records = json.loads(row["records_json"])
        if not 0 <= idx < len(records) or record_key(records[idx]) != payload.key:
            raise HTTPException(409, "Record changed. Refresh the snapshot.")
        record = records[idx]
        quote = payload.quote.strip()
        if quote and quote not in record.get("answer", ""):
            raise HTTPException(422, "Use an exact excerpt from the answer.")
        if (payload.recommendation == "yes" or payload.identity in {"correct", "confused"} or payload.evidence != "pending") and not quote:
            raise HTTPException(422, "Select an excerpt supporting this review.")
        links = {c["url"] for c in direct_citations(record)}
        if (payload.source or payload.evidence != "pending") and payload.source not in links:
            raise HTTPException(422, "Select a cited source from this answer.")
        reviews = json.loads(row["assessment_json"])
        reviews[payload.key] = dict(recommendation=payload.recommendation, identity=payload.identity,
                                    evidence=payload.evidence, quote=quote, source=payload.source)
        conn.execute("UPDATE snapshots SET assessment_json=? WHERE user_id=? AND id=?",
                     (json.dumps(reviews, ensure_ascii=False), user["id"], snapshot_id))
    return {"ok": True}


# --- Share Reports ---
@app.get("/api/shares")
def api_list_shares(user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT sh.*, s.brand, s.date_label, s.platforms_json FROM snapshot_shares sh
            JOIN snapshots s ON s.user_id=sh.user_id AND s.id=sh.snapshot_id
            WHERE sh.user_id=? AND sh.revoked_at IS NULL ORDER BY sh.frozen_at DESC
        """, (user["id"],)).fetchall()
    items = []
    for r in rows:
        summary = json.loads(r["public_json"]) if r["public_json"] else {
            "brand": r["brand"], "dateLabel": r["date_label"], "platforms": json.loads(r["platforms_json"]),
        }
        items.append({
            **summary, "snapshotId": r["snapshot_id"], "shareId": r["share_id"],
            "createdAt": r["frozen_at"], "needsReview": not r["public_json"],
            "shareUrl": f"/r/{r['share_id']}" if r["public_json"] else None,
        })
    return {"items": items}


@app.post("/api/snapshots/{snapshot_id}/share")
def api_share_snapshot(snapshot_id: str, user: dict = Depends(require_user)) -> dict:
    check_enabled("sharing")
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        access = SnapshotAccess(conn, user)
        row = access.get(snapshot_id)
        if not access.pro:
            raise HTTPException(402, "Report sharing requires Pro.")
        share_id = row["share_id"]
        if share_id:
            existing = conn.execute("""
                SELECT public_json FROM snapshot_shares
                WHERE user_id=? AND snapshot_id=? AND share_id=? AND revoked_at IS NULL
            """, (user["id"], snapshot_id, share_id)).fetchone()
            if not existing or not existing["public_json"]:
                raise HTTPException(409, "Previous report is unverified. Revoke it before sharing again.")
        else:
            now = int(time.time())
            share_id = secrets.token_urlsafe(24)
            conn.execute("""
                INSERT INTO snapshot_shares (share_id, user_id, snapshot_id, public_json, frozen_at)
                VALUES (?,?,?,?,?)
            """, (share_id, user["id"], snapshot_id, json.dumps(public_summary(row, now), ensure_ascii=False), now))
            conn.execute("UPDATE snapshots SET share_id=? WHERE user_id=? AND id=?",
                         (share_id, user["id"], snapshot_id))
    return {"ok": True, "shareId": share_id, "shareUrl": f"/r/{share_id}"}


@app.delete("/api/snapshots/{snapshot_id}/share")
def api_revoke_share(snapshot_id: str, user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        cur = conn.execute(
            "UPDATE snapshots SET share_id=NULL WHERE user_id=? AND id=?", (user["id"], snapshot_id)
        )
        if not cur.rowcount:
            raise HTTPException(404, "Snapshot not found")
        conn.execute("""
            UPDATE snapshot_shares SET revoked_at=?
            WHERE user_id=? AND snapshot_id=? AND revoked_at IS NULL
        """, (int(time.time()), user["id"], snapshot_id))
    return {"ok": True}


@app.get("/api/share/{share_id}")
def api_public_share(share_id: str, response: Response) -> dict:
    check_enabled("public_reads")
    with get_conn() as conn:
        row = conn.execute("""
            SELECT public_json FROM snapshot_shares
            WHERE share_id=? AND revoked_at IS NULL AND public_json IS NOT NULL
        """, (share_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Report not found")
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    return json.loads(row["public_json"])


# --- AI Analysis & Persistent Action Playbook ---
@app.post("/api/analyze/matrix")
async def api_analyze_matrix(payload: MatrixIn, user: dict = Depends(require_user),
                             idempotency_key: str | None = Header(default=None)) -> dict:
    if not payload.category.strip():
        raise HTTPException(400, "category is required")
    is_en = payload.lang == "en"
    instruction = MATRIX_INSTRUCTION_EN if is_en else MATRIX_INSTRUCTION_ZH
    upstream = {
        "category": payload.category.strip(), "audience": payload.audience.strip(),
        "brand": payload.brand.strip(), "competitors": payload.competitors,
        "stages": MATRIX_STAGES_EN if is_en else MATRIX_STAGES_ZH,
    }
    return await analysis_requests.run(user, "matrix", payload, idempotency_key,
                                       instruction, upstream, call_cloud_llm)


@app.post("/api/analyze/review")
async def api_analyze_review(payload: ReviewIn, user: dict = Depends(require_user),
                             idempotency_key: str | None = Header(default=None)) -> dict:
    if (payload.snapshotId is None) != (payload.recordIdx is None) or payload.snapshotId == "":
        raise HTTPException(422, "Provide both snapshotId and recordIdx or neither.")
    if not all(s.strip() for s in (payload.answer, payload.question, payload.target, payload.platform)):
        raise HTTPException(422, "Review requires a question, answer, platform and target.")
    instruction = REVIEW_INSTRUCTION_EN if payload.lang == "en" else REVIEW_INSTRUCTION_ZH
    upstream = payload.model_dump(exclude={"snapshotId", "recordIdx", "lang", "requestId"})
    return await analysis_requests.run(user, "review", payload, idempotency_key,
                                       instruction, upstream, call_cloud_llm)


@app.get("/api/analyze/requests/{request_id}")
def api_analysis_status(request_id: str, user: dict = Depends(require_user)) -> dict:
    return analysis_requests.status(user, request_id)


@app.get("/api/admin/analysis-requests")
def api_pending_reconciliation(after: int = 0, user: dict = Depends(require_admin)) -> dict:
    return analysis_requests.pending_reconciliation(after)


@app.post("/api/admin/analysis-requests/{user_id}/{request_id}/reconcile")
def api_reconcile_request(user_id: int, request_id: str, payload: ReconcileIn,
                          user: dict = Depends(require_admin)) -> dict:
    result = analysis_requests.reconcile(user_id, request_id, payload.outcome, payload.result)
    return {k: result[k] for k in ("requestId", "state", "remainingCredits", "points", "priceVersion")}


@app.get("/api/actions")
def api_list_actions(user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        conn.execute("BEGIN")
        return {"items": SnapshotAccess(conn, user).actions()}


@app.patch("/api/actions/{action_id}")
def api_patch_action(action_id: int, payload: ActionPatchIn, user: dict = Depends(require_user)) -> dict:
    check_enabled("writes")
    if payload.status not in ("todo", "done"):
        raise HTTPException(status_code=400, detail="status must be 'todo' or 'done'")
    now = int(time.time())
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        action = conn.execute("SELECT snapshot_id FROM action_items WHERE id=? AND user_id=?",
                              (action_id, user["id"])).fetchone()
        if action and action["snapshot_id"]:
            SnapshotAccess(conn, user).get(action["snapshot_id"])
        cur = conn.execute(
            "UPDATE action_items SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?",
            (payload.status, now, action_id, user["id"]),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Action item not found")
    return {"ok": True, "status": payload.status}


@app.delete("/api/actions/{action_id}")
def api_delete_action(action_id: int, user: dict = Depends(require_user)) -> dict:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM action_items WHERE id = ? AND user_id = ?", (action_id, user["id"]))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Action item not found")
    return {"ok": True}


# --- Admin Telemetry, IndexNow & Redeem Management ---
@app.get("/api/admin/telemetry/summary")
def api_admin_telemetry_summary(days: int = 30, user: dict = Depends(require_admin)) -> dict:
    return get_telemetry_summary(days=days)


@app.post("/api/admin/telemetry/ingest")
def api_admin_telemetry_ingest(user: dict = Depends(require_admin)) -> dict:
    return ingest_caddy_log_file()


@app.post("/api/admin/telemetry/purge-noise")
def api_admin_telemetry_purge(user: dict = Depends(require_admin)) -> dict:
    return {"ok": True, "deleted": purge_scanner_noise()}


@app.get("/api/admin/llm/usage")
def api_admin_llm_usage(days: int = 30, user: dict = Depends(require_admin)) -> dict:
    return get_llm_usage_summary(days=days)


@app.get("/api/admin/llm/config")
def api_admin_llm_config(user: dict = Depends(require_admin)) -> dict:
    return get_llm_config_summary()


@app.put("/api/admin/llm/config")
def api_admin_update_llm_config(payload: dict, user: dict = Depends(require_admin)) -> dict:
    return update_llm_config(payload)


@app.get("/api/admin/users")
def api_admin_users(plan: str = "all", q: str = "", limit: int = 100, user: dict = Depends(require_admin)) -> dict:
    return get_admin_users_overview(plan_filter=plan, query=q, limit=limit)


@app.post("/api/admin/users/{user_id}/grant")
def api_admin_grant_user(user_id: int, payload: AdminUserGrantIn, user: dict = Depends(require_admin)) -> dict:
    return admin_update_user_entitlement(
        user_id=user_id,
        action=payload.action,
        days=payload.days,
        credits=payload.credits,
        note=payload.note,
        actor=user["email"],
    )


@app.post("/api/admin/indexnow")
async def api_admin_indexnow(payload: IndexNowIn, user: dict = Depends(require_admin)) -> dict:
    return await submit_indexnow(payload.urls)


@app.get("/api/admin/redeem-codes")
def api_admin_list_redeem_codes(user: dict = Depends(require_admin)) -> dict:
    return {"items": list_redeem_codes()}


@app.get("/api/extension/adapters")
def api_extension_adapters() -> dict:
    return {
        "version": "4.8.0",
        "adapters": {
            "doubao": {},
            "deepseek": {},
            "yuanbao": {},
            "kimi": {},
            "chatgpt": {},
            "perplexity": {},
        },
    }


@app.post("/api/admin/content/reload")
async def api_admin_content_reload(payload: ContentReloadIn | None = None, user: dict = Depends(require_admin)) -> dict:
    stats = reload_content_cache()
    res = {"ok": True, "stats": stats}
    if payload and payload.pushIndexNow:
        res["indexnow"] = await submit_indexnow()
    return res


@app.put("/api/admin/benchmarks/{sector_id}")
def api_admin_update_benchmark(sector_id: str, payload: BenchmarkUpdateIn, user: dict = Depends(require_admin)) -> dict:
    existing = get_public_benchmark_by_id(sector_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Benchmark sector not found")
    today = time.strftime("%Y-%m-%d", time.gmtime())
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE public_benchmarks
            SET name_zh = ?, name_en = ?, summary_zh = ?, summary_en = ?,
                sample_size = ?, engines_json = ?, leaders_json = ?, top_cited_domains_json = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                payload.nameZh if payload.nameZh is not None else existing["nameZh"],
                payload.nameEn if payload.nameEn is not None else existing["nameEn"],
                payload.summaryZh if payload.summaryZh is not None else existing["summaryZh"],
                payload.summaryEn if payload.summaryEn is not None else existing["summaryEn"],
                payload.sampleSize if payload.sampleSize is not None else existing["sampleSize"],
                json.dumps(payload.engines if payload.engines is not None else existing["engines"], ensure_ascii=False),
                json.dumps(payload.leaders if payload.leaders is not None else existing["leaders"], ensure_ascii=False),
                json.dumps(
                    payload.topCitedDomains if payload.topCitedDomains is not None else existing["topCitedDomains"],
                    ensure_ascii=False,
                ),
                today,
                sector_id,
            ),
        )
    return {"ok": True, "item": get_public_benchmark_by_id(sector_id)}


@app.post("/api/admin/redeem-codes")
def api_admin_create_redeem_codes(payload: CreateRedeemCodesIn, user: dict = Depends(require_admin)) -> dict:
    items = create_redeem_codes(
        grant_type=payload.grantType,
        grant_days=payload.grantDays,
        grant_credits=payload.grantCredits,
        count=payload.count,
        max_uses=payload.maxUses,
        note=payload.note,
        created_by=user["email"],
    )
    return {"ok": True, "items": items}


# --- Public Benchmark & Waitlist & Downloads ---
@app.post("/api/public/waitlist")
def api_public_waitlist(payload: WaitlistIn) -> dict:
    email = normalize_email(payload.email)
    now = int(time.time())
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO waitlist_leads (email, company, plan_interest, note, created_at) VALUES (?, ?, ?, ?, ?)",
            (email, payload.company.strip(), payload.planInterest.strip(), payload.note.strip(), now),
        )
    return {"ok": True}


@app.get("/api/public/benchmark")
def api_public_benchmark() -> dict:
    sectors = load_public_benchmarks()
    latest = max((s.get("updatedAt") or "2026-12-10") for s in sectors) if sectors else "2026-12-10"
    return {
        "updatedAt": latest,
        "methodologyZh": "行业示例用于说明品牌提及、推荐和引用的统计方式，不代表实时排名，不包含用户私有问答。",
        "methodologyEn": "Illustrative examples of mentions, recommendations and citations. Private questions and answers are excluded.",
        "sectors": sectors,
    }


@lru_cache(maxsize=1)
def _read_extension_version(path: Path, _file_identity: tuple[int, ...]) -> str:
    with ZipFile(path) as package:
        info = package.getinfo("manifest.json")
        if info.file_size > 1024 * 1024:
            return ""
        manifest = json.loads(package.read(info))
    version = manifest.get("version") if isinstance(manifest, dict) else None
    if isinstance(version, str):
        parts = version.split(".")
        if len(parts) <= 4 and all(re.fullmatch(r"0|[1-9][0-9]{0,4}", n) and int(n) <= 65535 for n in parts):
            return version
    return ""


def _published_extension_version() -> str:
    path = DOWNLOADS_DIR / EXTENSION_FILENAME
    try:
        # A release can replace the ZIP without restarting the server, even with the same mtime.
        stat = path.stat()
        return _read_extension_version(path, (stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns))
    except (OSError, BadZipFile, KeyError, ValueError, RuntimeError, EOFError, ZlibError):
        return ""


def _extension_context() -> dict[str, str]:
    version = _published_extension_version()
    return {"extension_version": version, "extension_suffix": f" v{version}" if version else ""}


@app.get("/api/extension/version")
def api_extension_version(response: Response) -> dict[str, str]:
    version = _published_extension_version()
    headers = {"Cache-Control": "no-store"}
    if not version:
        raise HTTPException(status_code=503, detail="Extension version unavailable", headers=headers)
    response.headers.update(headers)
    return {"version": version}


@app.api_route(f"/downloads/{EXTENSION_FILENAME}", methods=["GET", "HEAD"])
def download_extension() -> FileResponse:
    zip_path = DOWNLOADS_DIR / EXTENSION_FILENAME
    if not zip_path.exists():
        raise HTTPException(status_code=404, detail="Extension package not found")
    return FileResponse(zip_path, media_type="application/zip", filename=EXTENSION_FILENAME)


# --- GEO Protocols (robots.txt, sitemap.xml, llms.txt, IndexNow key) ---
@app.api_route("/robots.txt", methods=["GET", "HEAD"])
def serve_robots_txt() -> PlainTextResponse:
    return PlainTextResponse(render_robots_txt(), media_type="text/plain; charset=utf-8")


@app.api_route("/.well-known/waffo-verify.txt", methods=["GET", "HEAD"])
def serve_waffo_domain_verify() -> PlainTextResponse:
    token = os.getenv("WAFFO_DOMAIN_VERIFY_TOKEN", "23fb69a5951e63fd41953bb6bdcbe1bf").strip()
    return PlainTextResponse(token, media_type="text/plain; charset=utf-8")


@app.api_route("/baidu_verify_codeva-glk93AKvqw.html", methods=["GET", "HEAD"])
def serve_baidu_domain_verify() -> HTMLResponse:
    return HTMLResponse("d2aa209b68ccf8174623ecb7f7623a27")


@app.api_route("/sitemap.xml", methods=["GET", "HEAD"])
def serve_sitemap_xml() -> Response:
    sectors = load_public_benchmarks()
    return Response(content=render_sitemap_xml(sectors), media_type="application/xml; charset=utf-8")


@app.api_route("/llms.txt", methods=["GET", "HEAD"])
def serve_llms_txt() -> PlainTextResponse:
    sectors = load_public_benchmarks()
    return PlainTextResponse(render_llms_txt(sectors, full=False), media_type="text/markdown; charset=utf-8")


@app.api_route("/llms-full.txt", methods=["GET", "HEAD"])
def serve_llms_full_txt() -> PlainTextResponse:
    sectors = load_public_benchmarks()
    return PlainTextResponse(render_llms_txt(sectors, full=True), media_type="text/markdown; charset=utf-8")


_DOWNLOAD_PAGES = ("app.html", "en/app.html", "landing.html", "docs.html")


def _serve_page(filename: str, request: Request) -> Response:
    target = STATIC_DIR / filename
    if not target.exists():
        filename = "landing.html"
    headers = {"Cache-Control": "no-store, max-age=0"}
    if filename == "landing.html":
        return _render_landing(request, "zh")
    if filename in _DOWNLOAD_PAGES:
        return static_templates.TemplateResponse(request, filename, _extension_context(), headers=headers)
    return FileResponse(target, headers=headers)


# Render the same labels on direct links to the static HTML files.
for _page in _DOWNLOAD_PAGES:
    app.add_api_route(f"/static/{_page}", partial(_serve_page, _page),
                      methods=["GET", "HEAD"], include_in_schema=False)
@app.get("/static/research/2026_q4_ai.html", include_in_schema=False)
def legacy_q4_report():
    return RedirectResponse("/reports/2026-q4-ai-citation-benchmark", status_code=301)


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def _geo_ctx(request: Request, lang: str, zh_path: str, en_path: str, title: str, desc: str, nav_active: str, jsonld: str = "") -> dict:
    base = get_site_base_url()
    zh_url = f"{base}{zh_path}"
    en_url = f"{base}{en_path}"
    return {
        "request": request,
        **_extension_context(),
        "lang": lang,
        "page_title": title,
        "page_desc": desc,
        "canonical_url": en_url if lang == "en" else zh_url,
        "zh_url": zh_url,
        "en_url": en_url,
        "switch_url": zh_path if lang == "en" else en_path,
        "nav_active": nav_active,
        "jsonld": jsonld,
    }


def _render_landing(request: Request, lang: str) -> HTMLResponse:
    is_en = lang == "en"
    benchmarks = load_public_benchmarks()
    featured = list_content(lang=lang)[:4]
    ctx = _geo_ctx(
        request,
        lang=lang,
        zh_path="/",
        en_path="/en/",
        title=(
            "BrandCiteLab — AI Search Citation Monitoring & White-Hat GEO Workspace"
            if is_en
            else "BrandCiteLab · AI 搜索品牌监测与引用分析"
        ),
        desc=(
            "Measure brand visibility, Top-1 recommendation rate, Share of Voice (SoV), and verifiable citations across ChatGPT Search, Perplexity, DeepSeek, Doubao, Yuanbao, and Kimi."
            if is_en
            else "通过 Chrome 插件记录豆包、DeepSeek、腾讯元宝、Kimi、ChatGPT 与 Perplexity 回答及引用外链，量化品牌提及率、Top-1 推荐率与竞品声量（SoV）。"
        ),
        nav_active="home",
    )
    ctx["products"] = available_products()["items"]
    ctx["pilot_only"] = pilot_only(desktop=False)
    ctx["jsonld"] = build_org_and_app_jsonld(lang, ctx["extension_version"], ctx["products"])
    ctx["benchmarks"] = benchmarks
    ctx["featured_content"] = featured
    return templates.TemplateResponse(request, "landing.html", ctx)


@app.api_route("/", methods=["GET", "HEAD"])
def serve_landing(request: Request) -> HTMLResponse:
    return _render_landing(request, "zh")


@app.api_route("/en", methods=["GET", "HEAD"])
@app.api_route("/en/", methods=["GET", "HEAD"])
def serve_landing_en(request: Request) -> HTMLResponse:
    return _render_landing(request, "en")


def _render_faq(request: Request, lang: str) -> HTMLResponse:
    is_en = lang == "en"
    ctx = _geo_ctx(
        request,
        lang=lang,
        zh_path="/faq",
        en_path="/en/faq",
        title="GEO FAQ · BrandCiteLab" if is_en else "常见问题（FAQ）· 白帽 GEO 与 BrandCiteLab",
        desc=(
            "Structured answers on Generative Engine Optimization, white-hat compliance, local capture, and data isolation."
            if is_en
            else "系统解答 GEO 生成式引擎优化原理、白帽合规边界、浏览器实采架构与双轨数据隔离。"
        ),
        nav_active="faq",
        jsonld=build_faq_jsonld(lang),
    )
    ctx["faq_groups"] = get_faq_groups(lang)
    return templates.TemplateResponse(request, "faq.html", ctx)


@app.get("/faq")
def serve_faq(request: Request) -> HTMLResponse:
    return _render_faq(request, "zh")


@app.get("/en/faq")
def serve_faq_en(request: Request) -> HTMLResponse:
    return _render_faq(request, "en")


def _render_about(request: Request, lang: str) -> HTMLResponse:
    is_en = lang == "en"
    ctx = _geo_ctx(
        request,
        lang=lang,
        zh_path="/about",
        en_path="/en/about",
        title="About & Methodology · BrandCiteLab" if is_en else "关于实验室与方法论 · BrandCiteLab",
        desc=(
            "Learn how BrandCiteLab collects answers and keeps private projects separate from public rankings."
            if is_en
            else "了解 BrandCiteLab 如何采集回答、核对引用，以及私有项目与公开榜单的区别。"
        ),
        nav_active="",
    )
    ctx["jsonld"] = build_org_and_app_jsonld(lang, ctx["extension_version"])
    return templates.TemplateResponse(request, "about.html", ctx)


@app.get("/about")
def serve_about(request: Request) -> HTMLResponse:
    return _render_about(request, "zh")


@app.get("/en/about")
def serve_about_en(request: Request) -> HTMLResponse:
    return _render_about(request, "en")


def _render_hub(request: Request, channel: str | None, lang: str) -> HTMLResponse:
    is_en = lang == "en"
    hub_meta = {
        None: ("/insights", "GEO Insights, Reports & Video Guides", "GEO 洞察文章、行业报告、视频逐字稿与公开活动",
               "Explore original AI citation research, white-hat GEO playbooks, video transcripts, and open sessions.",
               "汇集 BrandCiteLab 白帽 GEO 实战文章、季度行业引用报告、视频实操逐字稿与公开活动归档。"),
        "reports": ("/reports", "GEO Industry Citation Reports", "GEO 行业研究报告",
                    "Original cross-industry benchmark reports built from open buyer-intent prompt sets.",
                    "基于公开行业通用词库生成的 AI 搜索品牌引用实测报告。"),
        "videos": ("/videos", "GEO Video Walkthroughs & Transcripts", "GEO 视频教程与逐字稿",
                   "Product walkthroughs paired with structured chapters and full search-friendly transcripts.",
                   "配齐章节索引与完整文字逐字稿的 BrandCiteLab 实战演示视频。"),
        "events": ("/events", "GEO Events & Open Sessions", "GEO 公开课与行业活动",
                   "Live sessions, workshops, and archived event recaps on white-hat GEO.",
                   "白帽 GEO 专题闭门交流、直播预告与会后资料归档。"),
    }
    base_path, t_en, t_zh, d_en, d_zh = hub_meta[channel]
    ctx = _geo_ctx(
        request,
        lang=lang,
        zh_path=base_path,
        en_path=f"/en{base_path}",
        title=f"{t_en} · BrandCiteLab" if is_en else f"{t_zh} · BrandCiteLab",
        desc=d_en if is_en else d_zh,
        nav_active="insights",
    )
    ctx["hub_title"] = t_en if is_en else t_zh
    ctx["hub_desc"] = d_en if is_en else d_zh
    ctx["active_channel"] = channel or "all"
    ctx["items"] = list_content(channel=channel, lang=lang)
    return templates.TemplateResponse(request, "insights_hub.html", ctx)


@app.get("/insights")
def serve_insights_hub(request: Request) -> HTMLResponse:
    return _render_hub(request, None, "zh")


@app.get("/en/insights")
def serve_insights_hub_en(request: Request) -> HTMLResponse:
    return _render_hub(request, None, "en")


@app.get("/reports")
def serve_reports_hub(request: Request) -> HTMLResponse:
    return _render_hub(request, "reports", "zh")


@app.get("/en/reports")
def serve_reports_hub_en(request: Request) -> HTMLResponse:
    return _render_hub(request, "reports", "en")


@app.get("/videos")
def serve_videos_hub(request: Request) -> HTMLResponse:
    return _render_hub(request, "videos", "zh")


@app.get("/en/videos")
def serve_videos_hub_en(request: Request) -> HTMLResponse:
    return _render_hub(request, "videos", "en")


@app.get("/events")
def serve_events_hub(request: Request) -> HTMLResponse:
    return _render_hub(request, "events", "zh")


@app.get("/en/events")
def serve_events_hub_en(request: Request) -> HTMLResponse:
    return _render_hub(request, "events", "en")


def _render_content_detail(request: Request, channel: str, slug: str, lang: str) -> HTMLResponse:
    item = get_content_item(channel, slug, lang)
    if not item:
        raise HTTPException(status_code=404, detail="Content not found")
    ch_cfg = CONTENT_CHANNELS[channel]
    hub_url = f"{'/en' if lang == 'en' else ''}{ch_cfg['path']}"
    ctx = _geo_ctx(
        request,
        lang=lang,
        zh_path=item["zhPath"],
        en_path=item["enPath"],
        title=f"{item['title']} · BrandCiteLab",
        desc=item["summary"],
        nav_active="insights",
        jsonld=build_content_jsonld(item, lang),
    )
    ctx["item"] = item
    ctx["hub_url"] = hub_url
    ctx["related"] = [x for x in list_content(lang=lang) if not (x["channel"] == channel and x["slug"] == slug)][:4]
    if channel == "reports" and slug == "2026-q4-ai-citation-benchmark" and lang == "zh":
        return templates.TemplateResponse(request, "report_q4.html", ctx)
    if channel == "articles" and slug == "white-hat-geo-playbook" and lang == "zh":
        return templates.TemplateResponse(request, "playbook.html", ctx)
    return templates.TemplateResponse(request, "content_detail.html", ctx)


@app.get("/reports/{slug}")
def serve_report_detail(request: Request, slug: str) -> HTMLResponse:
    return _render_content_detail(request, "reports", slug, "zh")


@app.get("/en/reports/{slug}")
def serve_report_detail_en(request: Request, slug: str) -> HTMLResponse:
    return _render_content_detail(request, "reports", slug, "en")


@app.get("/insights/{slug}")
def serve_article_detail(request: Request, slug: str) -> HTMLResponse:
    return _render_content_detail(request, "articles", slug, "zh")


@app.get("/en/insights/{slug}")
def serve_article_detail_en(request: Request, slug: str) -> HTMLResponse:
    return _render_content_detail(request, "articles", slug, "en")


@app.get("/videos/{slug}")
def serve_video_detail(request: Request, slug: str) -> HTMLResponse:
    return _render_content_detail(request, "videos", slug, "zh")


@app.get("/en/videos/{slug}")
def serve_video_detail_en(request: Request, slug: str) -> HTMLResponse:
    return _render_content_detail(request, "videos", slug, "en")


@app.get("/events/{slug}")
def serve_event_detail(request: Request, slug: str) -> HTMLResponse:
    return _render_content_detail(request, "events", slug, "zh")


@app.get("/en/events/{slug}")
def serve_event_detail_en(request: Request, slug: str) -> HTMLResponse:
    return _render_content_detail(request, "events", slug, "en")


def _render_benchmark_index(request: Request, lang: str) -> HTMLResponse:
    sectors = load_public_benchmarks()
    active = sectors[0]
    is_en = lang == "en"
    ctx = _geo_ctx(
        request,
        lang=lang,
        zh_path="/benchmark",
        en_path="/en/benchmark",
        title="Public Benchmark · Open Industry AI Citation Index · BrandCiteLab" if is_en else "公开赛道榜 · AI 搜索品牌引用行业观察 · BrandCiteLab",
        desc=(
            "Explore examples of brand mentions and citations in AI search across four industries."
            if is_en
            else "通过行业示例了解如何比较品牌提及率、首位推荐率与高频引用来源。"
        ),
        nav_active="benchmark",
        jsonld=build_dataset_jsonld(active, lang),
    )
    ctx["sectors"] = sectors
    ctx["active_sector"] = active
    return templates.TemplateResponse(request, "benchmark.html", ctx)


@app.get("/benchmark")
def serve_benchmark(request: Request) -> HTMLResponse:
    return _render_benchmark_index(request, "zh")


@app.get("/en/benchmark")
def serve_benchmark_en(request: Request) -> HTMLResponse:
    return _render_benchmark_index(request, "en")


def _render_benchmark_sector(request: Request, sector_id: str, lang: str) -> HTMLResponse:
    sector = get_public_benchmark_by_id(sector_id)
    if not sector:
        raise HTTPException(status_code=404, detail="Benchmark sector not found")
    is_en = lang == "en"
    ctx = _geo_ctx(
        request,
        lang=lang,
        zh_path=f"/benchmark/{sector_id}",
        en_path=f"/en/benchmark/{sector_id}",
        title=(
            f"{sector['nameEn']} · AI Citation Benchmark · BrandCiteLab"
            if is_en
            else f"{sector['nameZh']} · AI 搜索引用赛道榜 · BrandCiteLab"
        ),
        desc=("Example: " + sector["summaryEn"]) if is_en else ("行业示例：" + sector["summaryZh"]),
        nav_active="benchmark",
        jsonld=build_dataset_jsonld(sector, lang),
    )
    ctx["sector"] = sector
    return templates.TemplateResponse(request, "benchmark_sector.html", ctx)


@app.get("/benchmark/{sector_id}")
def serve_benchmark_sector(request: Request, sector_id: str) -> HTMLResponse:
    return _render_benchmark_sector(request, sector_id, "zh")


@app.get("/en/benchmark/{sector_id}")
def serve_benchmark_sector_en(request: Request, sector_id: str) -> HTMLResponse:
    return _render_benchmark_sector(request, sector_id, "en")


@app.get("/downloads")
@app.get("/en/downloads")
def downloads_page(request: Request) -> HTMLResponse:
    en = request.url.path.endswith("/en/downloads")
    ctx = _geo_ctx(
        request, lang="en" if en else "zh", zh_path="/downloads", en_path="/en/downloads",
        title="Download the Chrome extension or Mac app · BrandCiteLab" if en else "下载 Chrome 插件与 Mac 桌面版 · BrandCiteLab",
        desc=("Compare the Chrome extension and BrandCiteLab Desktop for Apple silicon. Download and install without signing in."
              if en else "比较浏览器插件和 Mac 桌面版的巡检、复核与导出方式。免登录下载，附安装步骤和系统要求。"),
        nav_active="downloads",
    )
    installer = public_installer()
    ctx["mac"] = installer[0] if installer else None
    return templates.TemplateResponse(request, "downloads.html", ctx, headers={"Cache-Control": "no-store"})


@app.api_route("/downloads/geopulse-mac.dmg", methods=["GET", "HEAD"], include_in_schema=False)
@app.api_route("/downloads/brandcitelab-mac.dmg", methods=["GET", "HEAD"])
def download_mac(version: str | None = None) -> FileResponse:
    installer = public_installer()
    headers = {"Cache-Control": "no-store", "X-Robots-Tag": "noindex", "X-Content-Type-Options": "nosniff"}
    if not installer or (version is not None and installer[0].version != version):
        raise HTTPException(404, "Installer unavailable. Refresh the downloads page.", headers=headers)
    release, path, info = installer
    headers["ETag"] = f'"{release.files.dmg.sha256}"'
    headers["Content-Encoding"] = "identity"
    return FileResponse(path, stat_result=info, filename=f"BrandCiteLab-Desktop-{release.version}-arm64.dmg",
                        media_type="application/x-apple-diskimage", headers=headers)


def _render_docs(request: Request, lang: str) -> HTMLResponse:
    is_en = lang == "en"
    ctx = _geo_ctx(
        request,
        lang=lang,
        zh_path="/docs",
        en_path="/en/docs",
        title="Chrome Extension & White-Hat GEO Guide · BrandCiteLab" if is_en else "Chrome 插件与白帽 GEO 文档 · BrandCiteLab",
        desc=(
            "Install the BrandCiteLab Chrome extension, bind your cloud workspace in one click, and run AI citation inspections."
            if is_en
            else "安装 BrandCiteLab Chrome 插件，一键绑定云空间并启动 AI 搜索引用巡检。"
        ),
        nav_active="docs",
    )
    ctx["jsonld"] = build_org_and_app_jsonld(lang, ctx["extension_version"])
    return templates.TemplateResponse(request, "docs.html", ctx)


@app.get("/docs")
def serve_docs(request: Request) -> HTMLResponse:
    return _render_docs(request, "zh")


@app.get("/en/docs")
def serve_docs_en(request: Request) -> HTMLResponse:
    return _render_docs(request, "en")


def _render_legal(request: Request, doc_type: str, lang: str) -> HTMLResponse:
    is_en = lang == "en"
    titles = {
        "privacy": ("Privacy Policy · BrandCiteLab", "隐私政策与双轨物理隔离声明 · BrandCiteLab"),
        "terms": ("Terms of Service · BrandCiteLab", "服务条款 · BrandCiteLab"),
        "refund": ("Refund & Cancellation Policy · BrandCiteLab", "退款与取消政策 · BrandCiteLab"),
    }
    headings = {
        "privacy": ("Privacy Policy & Two-Track Isolation", "隐私政策与双轨物理隔离声明"),
        "terms": ("Terms of Service", "服务条款（Terms of Service）"),
        "refund": ("Refund & Cancellation Policy", "退款与订阅取消政策"),
    }
    kickers = {"privacy": "PRIVACY POLICY", "terms": "TERMS OF SERVICE", "refund": "REFUND POLICY"}
    title_en, title_zh = titles[doc_type]
    head_en, head_zh = headings[doc_type]
    ctx = _geo_ctx(
        request,
        lang=lang,
        zh_path=f"/{doc_type}",
        en_path=f"/en/{doc_type}",
        title=title_en if is_en else title_zh,
        desc=head_en if is_en else head_zh,
        nav_active="",
    )
    ctx["doc_type"] = doc_type
    ctx["doc_kicker"] = kickers[doc_type]
    ctx["doc_heading"] = head_en if is_en else head_zh
    return templates.TemplateResponse(request, "legal.html", ctx)


@app.get("/privacy")
def serve_privacy(request: Request) -> HTMLResponse:
    return _render_legal(request, "privacy", "zh")


@app.get("/en/privacy")
def serve_privacy_en(request: Request) -> HTMLResponse:
    return _render_legal(request, "privacy", "en")


@app.get("/terms")
def serve_terms(request: Request) -> HTMLResponse:
    return _render_legal(request, "terms", "zh")


@app.get("/en/terms")
def serve_terms_en(request: Request) -> HTMLResponse:
    return _render_legal(request, "terms", "en")


@app.get("/refund")
def serve_refund(request: Request) -> HTMLResponse:
    return _render_legal(request, "refund", "zh")


@app.get("/en/refund")
def serve_refund_en(request: Request) -> HTMLResponse:
    return _render_legal(request, "refund", "en")


def _workspace_page(request: Request, filename: str) -> Response:
    choice = request.query_params.get("lang")
    lang = choice if choice in ("en", "zh") else request.cookies.get("bcl_lang", "zh")
    response = _serve_page(f"en/{filename}" if lang == "en" else filename, request)
    response.headers["Vary"] = "Cookie"
    if choice in ("en", "zh"):
        response.set_cookie("bcl_lang", choice, max_age=31536000, samesite="lax")
    return response


@app.get("/login")
def serve_login(request: Request) -> FileResponse:
    return _workspace_page(request, "login.html")


@app.get("/auth/extension")
def serve_ext_auth(request: Request) -> FileResponse:
    return _workspace_page(request, "ext_auth.html")


@app.get("/app")
def serve_app(request: Request) -> Response:
    return _workspace_page(request, "app.html")


@app.get("/app/desktop")
def desktop_workspace(request: Request) -> Response:
    return _workspace_page(request, "desktop.html")


@app.get("/admin/pilot")
def serve_admin_pilot(request: Request) -> FileResponse:
    return _workspace_page(request, "admin_pilot.html")


@app.get("/admin/telemetry")
def serve_admin_telemetry(request: Request) -> FileResponse:
    return _workspace_page(request, "admin_telemetry.html")


@app.get("/r/{share_id}")
def serve_report(request: Request, share_id: str) -> FileResponse:
    check_enabled("public_reads")
    with get_conn() as conn:
        unavailable = conn.execute("""
            SELECT 1 FROM snapshot_shares WHERE share_id=? AND (revoked_at IS NOT NULL OR public_json IS NULL)
        """, (share_id,)).fetchone()
    if unavailable:
        raise HTTPException(404, "Report not found")
    response = _workspace_page(request, "share.html")
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    return response


@app.api_route("/{key}.txt", methods=["GET", "HEAD"])
def serve_indexnow_key(key: str) -> PlainTextResponse:
    expected = os.getenv("INDEXNOW_KEY", "").strip()
    if not expected or key != expected:
        raise HTTPException(status_code=404, detail="Not found")
    return PlainTextResponse(expected, media_type="text/plain; charset=utf-8")
