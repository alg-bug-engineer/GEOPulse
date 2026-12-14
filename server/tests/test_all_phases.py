import base64
import hashlib
import hmac
import json
import os
import re
import sys
import time
import xml.etree.ElementTree as ET
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from zipfile import ZipFile

import httpx
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from fastapi.testclient import TestClient

SERVER_DIR = Path(__file__).resolve().parent.parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

import app as app_module  # noqa: E402
import auth as auth_module  # noqa: E402
import billing as billing_module  # noqa: E402
import db as db_module  # noqa: E402
import telemetry as telemetry_module  # noqa: E402


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("BCL_PILOT_ONLY", "0")
    monkeypatch.setenv("BCL_PAUSE_PUBLIC_READS", "0")
    monkeypatch.setenv("BCL_DB_PATH", str(tmp_path / "test_bcl.db"))
    monkeypatch.setenv("BCL_ANALYTICS_DB_PATH", str(tmp_path / "test_analytics.db"))
    monkeypatch.setenv("ALLOW_DEV_CODE", "0")
    monkeypatch.setenv("ADMIN_EMAILS", "zhangqilai682@gmail.com")
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("CREEM_WEBHOOK_SECRET", raising=False)
    monkeypatch.delenv("LEMONSQUEEZY_WEBHOOK_SECRET", raising=False)
    monkeypatch.delenv("INDEXNOW_KEY", raising=False)

    with TestClient(app_module.app) as test_client:
        yield test_client


def _dev_login(client: TestClient, monkeypatch, email: str) -> str:
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.setenv("ALLOW_DEV_CODE", "1")
    req = client.post("/api/auth/request-code", json={"email": email})
    assert req.status_code == 200, req.text
    code = req.json()["devCode"]
    ver = client.post("/api/auth/verify", json={"email": email, "code": code})
    assert ver.status_code == 200, ver.text
    return ver.json()["token"]


def test_auth_production_guard_resend_cooldown_bruteforce_and_logout(client, monkeypatch):
    # 1. With ALLOW_DEV_CODE=0 and no RESEND_API_KEY, request-code must fail cleanly (503)
    res_fail = client.post("/api/auth/request-code", json={"email": "founder@example.com"})
    assert res_fail.status_code == 503

    # 2. Configure RESEND_API_KEY and mock httpx.AsyncClient.post
    sent_payloads = []

    class FakeResp:
        status_code = 200

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, headers=None, json=None):
            sent_payloads.append({"url": url, "headers": headers, "json": json})
            return FakeResp()

    monkeypatch.setenv("RESEND_API_KEY", "re_test_123")
    monkeypatch.setattr(auth_module.httpx, "AsyncClient", FakeAsyncClient)

    res_ok = client.post("/api/auth/request-code", json={"email": "user1@example.com"})
    assert res_ok.status_code == 200
    body = res_ok.json()
    assert body["sent"] is True
    assert body["provider"] == "resend"
    assert "devCode" not in body
    assert len(sent_payloads) == 1
    assert sent_payloads[0]["url"] == "https://api.resend.com/emails"

    # Extract actual code from DB for brute-force test
    with db_module.get_conn() as conn:
        actual_code = conn.execute(
            "SELECT code FROM auth_codes WHERE email = 'user1@example.com' ORDER BY id DESC LIMIT 1"
        ).fetchone()["code"]

    # 3. Same email cooldown (60s) blocks immediate second send
    res_cool = client.post("/api/auth/request-code", json={"email": "user1@example.com"})
    assert res_cool.status_code == 429

    # 4. 5 wrong attempts invalidate the code
    for _ in range(5):
        bad = client.post("/api/auth/verify", json={"email": "user1@example.com", "code": "000000"})
        assert bad.status_code == 400
    after_lock = client.post("/api/auth/verify", json={"email": "user1@example.com", "code": actual_code})
    assert after_lock.status_code == 400

    # 5. Logout revokes Bearer token
    token = _dev_login(client, monkeypatch, "user2@example.com")
    me_ok = client.get("/api/me", headers={"Authorization": f"Bearer {token}"})
    assert me_ok.status_code == 200
    assert me_ok.json()["user"]["isAdmin"] is False

    out = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"})
    assert out.status_code == 200
    me_after = client.get("/api/me", headers={"Authorization": f"Bearer {token}"})
    assert me_after.status_code == 401


def test_google_oauth_flow(client, monkeypatch):
    assert client.get("/api/auth/providers").json()["google"] is False

    monkeypatch.setenv("GOOGLE_CLIENT_ID", "gid_123")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "gsec_456")
    assert client.get("/api/auth/providers").json()["google"] is True

    login_redir = client.get("/api/auth/google/login?next=/auth/extension", follow_redirects=False)
    assert login_redir.status_code == 302
    loc = login_redir.headers["location"]
    assert "accounts.google.com/o/oauth2/v2/auth" in loc
    with db_module.get_conn() as conn:
        state_val = conn.execute("SELECT state FROM oauth_states LIMIT 1").fetchone()["state"]

    class FakeResp:
        def __init__(self, status_code, data):
            self.status_code = status_code
            self._data = data

        def json(self):
            return self._data

    class FakeOAuthClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None):
            return FakeResp(200, {"access_token": "ya29.fake"})

        async def get(self, url, headers=None):
            return FakeResp(200, {"sub": "google-sub-999", "email": "zhangqilai682@gmail.com", "email_verified": True})

    monkeypatch.setattr(auth_module.httpx, "AsyncClient", FakeOAuthClient)
    cb = client.get(f"/api/auth/google/callback?code=authcode&state={state_val}")
    assert cb.status_code == 200
    assert "localStorage.setItem('bcl_token'" in cb.text
    assert '"/auth/extension"' in cb.text

    with db_module.get_conn() as conn:
        u = conn.execute("SELECT * FROM users WHERE email = 'zhangqilai682@gmail.com'").fetchone()
        assert u is not None
        assert u["auth_provider"] == "google"
        assert u["google_sub"] == "google-sub-999"


def test_geo_ssr_protocols_and_noindex_reports(client, monkeypatch):
    # Protocols
    robots = client.get("/robots.txt")
    assert robots.status_code == 200
    assert "OAI-SearchBot" in robots.text
    assert "PerplexityBot" in robots.text
    assert "Disallow: /r/" in robots.text

    sitemap = client.get("/sitemap.xml")
    assert sitemap.status_code == 200
    root = ET.fromstring(sitemap.text)
    assert root.tag.endswith("urlset")
    assert "/benchmark/saas" in sitemap.text
    assert "/en/benchmark/saas" in sitemap.text
    assert 'hreflang="en"' in sitemap.text

    llms = client.get("/llms.txt")
    assert llms.status_code == 200
    assert "BrandCiteLab" in llms.text
    assert "/en/benchmark/dtc" in llms.text

    llms_full = client.get("/llms-full.txt")
    assert llms_full.status_code == 200
    assert "Wirecutter" in llms_full.text

    # IndexNow key route
    monkeypatch.setenv("INDEXNOW_KEY", "abc123key")
    assert client.get("/abc123key.txt").text == "abc123key"
    assert client.get("/wrongkey.txt").status_code == 404

    # SSR pages render actual data without JS
    for path, needle in [
        ("/en/", "Quantify How AI Search Engines Cite"),
        ("/benchmark", "飞书 / Lark"),
        ("/benchmark/dtc", "Anker"),
        ("/en/benchmark/dtc", "Wirecutter"),
        ("/docs", "Chrome 插件安装与云端同步指南"),
        ("/en/docs", "One-Click Cloud Workspace Binding"),
        ("/privacy", "双轨物理隔离"),
        ("/en/privacy", "Two-Track Physical Data Isolation"),
        ("/terms", "服务条款"),
        ("/refund", "退款与订阅取消政策"),
    ]:
        resp = client.get(path)
        assert resp.status_code == 200, path
        assert needle in resp.text, path
        assert 'rel="canonical"' in resp.text, path

    # Shared report page carries noindex
    rpt = client.get("/r/sample123")
    assert rpt.status_code == 200
    assert "noindex, nofollow" in rpt.headers.get("x-robots-tag", "")
    assert 'content="noindex, nofollow"' in rpt.text


def test_telemetry_middleware_and_caddy_log_ingestion(client, monkeypatch, tmp_path):
    # Trigger middleware hits
    r1 = client.get("/benchmark/dtc", headers={"User-Agent": "Mozilla/5.0 (compatible; OAI-SearchBot/1.0)"})
    assert r1.status_code == 200
    r2 = client.get("/en/", headers={"User-Agent": "Mozilla/5.0 AppleWebKit/537.36", "Referer": "https://chatgpt.com/"})
    assert r2.status_code == 200

    # Non-admin denied
    user_tok = _dev_login(client, monkeypatch, "normal@example.com")
    assert client.get("/api/admin/telemetry/summary", headers={"Authorization": f"Bearer {user_tok}"}).status_code == 403

    # Admin allowed
    admin_tok = _dev_login(client, monkeypatch, "zhangqilai682@gmail.com")
    summary = client.get("/api/admin/telemetry/summary", headers={"Authorization": f"Bearer {admin_tok}"})
    assert summary.status_code == 200
    data = summary.json()
    assert data["totals"]["aiSearch"] >= 1
    assert data["totals"]["aiReferrals"] >= 1

    # Incremental Caddy log ingestion
    caddy_log = tmp_path / "access.json"
    entries = [
        {
            "ts": time.time(),
            "status": 200,
            "duration": 0.025,
            "request": {
                "uri": "/llms.txt",
                "remote_ip": "1.2.3.4",
                "headers": {"User-Agent": ["PerplexityBot/1.0"]},
            },
        },
        {
            "ts": time.time(),
            "status": 404,
            "duration": 0.01,
            "request": {
                "uri": "/missing-page",
                "remote_ip": "5.6.7.8",
                "headers": {"User-Agent": ["GPTBot/1.0"]},
            },
        },
    ]
    caddy_log.write_text("\n".join(json.dumps(e) for e in entries) + "\n", encoding="utf-8")
    monkeypatch.setenv("CADDY_LOG_PATH", str(caddy_log))

    ing1 = client.post("/api/admin/telemetry/ingest", headers={"Authorization": f"Bearer {admin_tok}"})
    assert ing1.status_code == 200
    assert ing1.json()["lines"] == 2
    assert ing1.json()["recorded"] == 2

    # Second run without new lines reads 0 lines (offset persisted)
    ing2 = client.post("/api/admin/telemetry/ingest", headers={"Authorization": f"Bearer {admin_tok}"})
    assert ing2.status_code == 200
    assert ing2.json()["lines"] == 0

    after = client.get("/api/admin/telemetry/summary", headers={"Authorization": f"Bearer {admin_tok}"}).json()
    assert after["totals"]["aiTraining"] >= 1
    assert len(after["errorPaths"]) >= 1


def test_billing_redeem_webhooks_and_pro_credit_consumption(client, monkeypatch):
    admin_tok = _dev_login(client, monkeypatch, "zhangqilai682@gmail.com")
    user_tok = _dev_login(client, monkeypatch, "buyer@example.com")

    # 1. Admin creates a Pro 30-day redeem code
    gen = client.post(
        "/api/admin/redeem-codes",
        headers={"Authorization": f"Bearer {admin_tok}"},
        json={"grantType": "pro_days", "grantDays": 30, "grantCredits": 200, "count": 1, "note": "wechat-pay"},
    )
    assert gen.status_code == 200
    code = gen.json()["items"][0]["code"]

    # 2. User redeems code -> Pro + 200 credits (5 + 200 = 205)
    red = client.post("/api/billing/redeem", headers={"Authorization": f"Bearer {user_tok}"}, json={"code": code})
    assert red.status_code == 200
    assert red.json()["plan"] == "pro"
    assert red.json()["credits"] == 205

    # Re-redeeming same code fails
    red_dup = client.post("/api/billing/redeem", headers={"Authorization": f"Bearer {user_tok}"}, json={"code": code})
    assert red_dup.status_code == 400

    # 3. Pro user consumes 1 credit on /api/analyze/matrix (not unlimited bypass)
    async def fake_llm(instruction, payload):
        return {"value": {"questions": [{"stage": "Discovery", "prompt": "Best CRM?"}]}, "model": "mock-model"}

    monkeypatch.setattr(app_module, "call_cloud_llm", fake_llm)
    mat = client.post(
        "/api/analyze/matrix",
        headers={"Authorization": f"Bearer {user_tok}"},
        json={"category": "SaaS CRM", "lang": "en"},
    )
    assert mat.status_code == 200
    assert mat.json()["remainingCredits"] == 204

    # 4. Creem webhook verification + idempotency + expiration downgrade
    monkeypatch.setenv("CREEM_WEBHOOK_SECRET", "creem_secret_xyz")
    monkeypatch.setenv("CREEM_PRO_PRODUCT_ID", "creem_monthly")
    start = int(time.time())
    end = start + 30 * 86400
    creem_payload = json.dumps(
        {
            "id": "evt_creem_1",
            "eventType": "checkout.completed",
            "object": {
                "id": "checkout_1",
                "order": {"id": "ord_1", "amount": 2900, "currency": "USD", "status": "paid"},
                "product": {"id": "creem_monthly"},
                "customer": {"id": "cus_1", "email": "buyer@example.com"},
                "subscription": {"id": "sub_creem_1", "current_period_start": start, "current_period_end": end},
            },
        }
    ).encode("utf-8")

    bad_sig = client.post("/api/webhooks/creem", content=creem_payload, headers={"creem-signature": "bad"})
    assert bad_sig.status_code == 401

    good_sig = hmac.new(b"creem_secret_xyz", creem_payload, hashlib.sha256).hexdigest()
    ok_hook = client.post("/api/webhooks/creem", content=creem_payload, headers={"creem-signature": good_sig})
    assert ok_hook.status_code == 200
    assert ok_hook.json().get("duplicate") is None

    # Replay same event -> duplicate=True, credits stay 404 (204 + 200)
    dup_hook = client.post("/api/webhooks/creem", content=creem_payload, headers={"creem-signature": good_sig})
    assert dup_hook.status_code == 200
    assert dup_hook.json()["duplicate"] is True

    me = client.get("/api/me", headers={"Authorization": f"Bearer {user_tok}"}).json()
    assert me["user"]["credits"] == 404

    # Lemon Squeezy webhook on another user
    ls_tok = _dev_login(client, monkeypatch, "lsuser@example.com")
    monkeypatch.setenv("LEMONSQUEEZY_WEBHOOK_SECRET", "ls_secret_abc")
    monkeypatch.setenv("LEMONSQUEEZY_PRO_VARIANT_ID", "ls_monthly")
    ls_payload = json.dumps(
        {
            "meta": {
                "event_name": "order_created",
                "webhook_id": "wh_ls_1",
                "custom_data": {},
            },
            "data": {
                "id": "991",
                "attributes": {
                    "user_email": "lsuser@example.com",
                    "order_id": "ord_ls_991",
                    "variant_id": "ls_monthly",
                    "status": "paid",
                    "current_period_start": start,
                    "current_period_end": end,
                    "subscription_id": "sub_ls_1",
                    "total": 2900,
                    "currency": "USD",
                },
            },
        }
    ).encode("utf-8")
    ls_sig = hmac.new(b"ls_secret_abc", ls_payload, hashlib.sha256).hexdigest()
    ls_res = client.post("/api/webhooks/lemonsqueezy", content=ls_payload, headers={"x-signature": ls_sig})
    assert ls_res.status_code == 200
    ls_me = client.get("/api/me", headers={"Authorization": f"Bearer {ls_tok}"}).json()
    assert ls_me["user"]["plan"] == "pro"
    assert ls_me["user"]["credits"] == 205

    # Expiration webhook downgrades back to free at the paid boundary.
    monkeypatch.setattr(billing_module, "time", SimpleNamespace(time=lambda: end))
    exp_payload = json.dumps(
        {
            "meta": {"event_name": "subscription_expired", "webhook_id": "wh_ls_exp"},
            "data": {"id": "sub_ls_1", "attributes": {"user_email": "lsuser@example.com", "subscription_id": "sub_ls_1"}},
        }
    ).encode("utf-8")
    exp_sig = hmac.new(b"ls_secret_abc", exp_payload, hashlib.sha256).hexdigest()
    exp_res = client.post("/api/webhooks/lemonsqueezy", content=exp_payload, headers={"x-signature": exp_sig})
    assert exp_res.status_code == 200
    ls_me_after = client.get("/api/me", headers={"Authorization": f"Bearer {ls_tok}"}).json()
    assert ls_me_after["user"]["plan"] == "free"


def test_v22_unified_ssr_self_geo_content_admin_and_waffo_webhooks(client, monkeypatch):
    # 1. Unified SSR homepage (zh & en) without abstract 3D cube, rendering benchmark data directly in HTML
    for path, expected_phrase in [
        ("/", "BrandCiteLab"),
        ("/en/", "Quantify How AI Search Engines Cite"),
    ]:
        res = client.get(path)
        assert res.status_code == 200
        assert "hero-visual.png" not in res.text
        assert "Anker" in res.text
        assert "og-cover.png" in res.text
        assert "/faq" in res.text

    # 2. Self-GEO content channels (FAQ, Reports, Insights, Videos, Events, About)
    checks = [
        ("/faq", "FAQPage"),
        ("/en/faq", "FAQPage"),
        ("/reports", "2026 Q4"),
        ("/en/reports", "2026 Q4"),
        ("/insights", "白帽 GEO"),
        ("/en/insights", "White-Hat GEO"),
        ("/events", "闭门分享会"),
        ("/en/events", "Open Session"),
        ("/about", "双轨物理隔离"),
        ("/en/about", "Two-Track Data Isolation"),
        ("/reports/2026-q4-ai-citation-benchmark", '"@type": "Report"'),
        ("/en/reports/2026-q4-ai-citation-benchmark", '"@type": "Report"'),
        ("/insights/white-hat-geo-playbook", '"@type": "Article"'),
        ("/events/2026-white-hat-geo-open-session", '"@type": "Event"'),
    ]
    for url, label in (("/", "示例数据"), ("/en/", "Sample data")):
        page_text = client.get(url).text
        assert label in page_text
        for stale in ("LIVE BENCHMARK", "TODO", "零封控", "Zero proxy farm bans"):
            assert stale not in page_text
    for prefix in ("", "/en"):
        for page in ("/", "/docs", "/faq", "/about"):
            checks.append((prefix + page, "BrandCiteLab Desktop"))
    for url, marker in checks:
        resp = client.get(url)
        assert resp.status_code == 200, url
        assert marker in resp.text, f"{marker} missing in {url}"

    assert 'id="m08"' in client.get('/insights/white-hat-geo-playbook').text
    assert 'id="p12"' in client.get('/reports/2026-q4-ai-citation-benchmark').text
    assert '白帽 GEO 实战手册' in client.get('/insights').text

    # 3. Dynamic sitemap.xml & llms.txt include all new content channels and slugs
    sitemap = client.get("/sitemap.xml").text
    for slug in [
        "/faq",
        "/en/faq",
        "/reports/2026-q4-ai-citation-benchmark",
        "/en/insights/white-hat-geo-playbook",
        "/events/2026-white-hat-geo-open-session",
    ]:
        assert slug in sitemap, slug

    llms = client.get("/llms.txt").text
    assert "/en/reports/2026-q4-ai-citation-benchmark" in llms

    # 4. Extension adapters endpoint & Admin benchmark/content endpoints
    adapters = client.get("/api/extension/adapters")
    assert adapters.status_code == 200
    assert adapters.json()["version"] == "4.8.0"
    assert "chatgpt" in adapters.json()["adapters"]

    admin_tok = _dev_login(client, monkeypatch, "zhangqilai682@gmail.com")
    reload_res = client.post(
        "/api/admin/content/reload",
        headers={"Authorization": f"Bearer {admin_tok}"},
        json={"pushIndexNow": False},
    )
    assert reload_res.status_code == 200
    assert reload_res.json()["stats"]["faqGroups"] >= 4

    upd = client.put(
        "/api/admin/benchmarks/saas",
        headers={"Authorization": f"Bearer {admin_tok}"},
        json={"sampleSize": 150},
    )
    assert upd.status_code == 200
    assert upd.json()["item"]["sampleSize"] == 150

    # 5. Waffo Pancake HMAC webhook (one-time 30d pass + credit pack + idempotency)
    waffo_tok = _dev_login(client, monkeypatch, "waffouser@example.com")
    monkeypatch.setenv("WAFFO_WEBHOOK_SECRET", "waffo_sec_test")
    monkeypatch.setenv("WAFFO_PASS_30D_ID", "pass_30")
    monkeypatch.setenv("WAFFO_CREDIT_PACK_ID", "pack_100")

    pass_payload = json.dumps(
        {
            "id": "evt_waffo_pass_1",
            "event_type": "payment.succeeded",
            "data": {
                "order_id": "wf_ord_1",
                "productId": "pass_30",
                "amount_cents": 19900,
                "currency": "CNY",
                "customer_email": "waffouser@example.com",
                "metadata": {"plan_code": "pro_pass_30d"},
            },
        }
    ).encode("utf-8")
    assert client.post("/api/webhooks/waffo", content=pass_payload, headers={"x-waffo-signature": "bad"}).status_code == 401

    sig1 = hmac.new(b"waffo_sec_test", pass_payload, hashlib.sha256).hexdigest()
    res1 = client.post("/api/webhooks/waffo", content=pass_payload, headers={"x-waffo-signature": sig1})
    assert res1.status_code == 200
    assert res1.json().get("duplicate") is None

    # Replay is idempotent
    res_dup = client.post("/api/webhooks/waffo", content=pass_payload, headers={"x-waffo-signature": sig1})
    assert res_dup.json()["duplicate"] is True

    pack_payload = json.dumps(
        {
            "id": "evt_waffo_pack_1",
            "event_type": "payment.succeeded",
            "data": {
                "order_id": "wf_ord_2",
                "productId": "pack_100",
                "amount_cents": 4900,
                "currency": "CNY",
                "customer_email": "waffouser@example.com",
                "metadata": {"plan_code": "credit_pack_100"},
            },
        }
    ).encode("utf-8")
    sig2 = hmac.new(b"waffo_sec_test", pack_payload, hashlib.sha256).hexdigest()
    assert client.post("/api/webhooks/waffo", content=pack_payload, headers={"x-waffo-signature": sig2}).status_code == 200

    me_waffo = client.get("/api/me", headers={"Authorization": f"Bearer {waffo_tok}"}).json()
    assert me_waffo["user"]["plan"] == "pro"
    assert me_waffo["user"]["credits"] == 305  # 5 + 200 + 100


def test_waffo_pancake_rsa_checkout_and_webhook(client, monkeypatch):
    # Ephemeral RSA-2048 keypairs for merchant request signing & platform webhook signing
    merch_priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    merch_pub = merch_priv.public_key()
    merch_priv_pem = merch_priv.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")

    plat_priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    plat_pub_pem = plat_priv.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")

    monkeypatch.setenv("PAYMENT_PROVIDER", "waffo")
    monkeypatch.setenv("WAFFO_API_BASE", "https://api.waffo.ai")
    monkeypatch.setenv("WAFFO_MERCHANT_ID", "MER_test_123")
    monkeypatch.setenv("WAFFO_STORE_ID", "STO_test_456")
    monkeypatch.setenv("WAFFO_EXPECTED_MODE", "test")
    monkeypatch.setenv("WAFFO_PASS_30D_ID", "PROD_pass_30d")
    monkeypatch.setenv("WAFFO_PRO_MONTHLY_ID", "PROD_sub_monthly")
    monkeypatch.setenv("WAFFO_PRIVATE_KEY", merch_priv_pem)
    monkeypatch.setenv("WAFFO_WEBHOOK_PUBLIC_KEY", plat_pub_pem)

    captured = {}

    class FakeResp:
        status_code = 200
        text = "{}"

        def json(self):
            return {
                "sessionId": "CHK_test_999",
                "checkoutUrl": "https://pancake.waffo.ai/store/brandcitelab/checkout/CHK_test_999",
            }

    async def fake_post(self, url, headers=None, content=None, **kwargs):
        captured["url"] = url
        captured["headers"] = headers or {}
        captured["content"] = content or b""
        return FakeResp()

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    buyer_tok = _dev_login(client, monkeypatch, "rsa_buyer@example.com")
    chk = client.post(
        "/api/billing/checkout",
        headers={"Authorization": f"Bearer {buyer_tok}"},
        json={"provider": "waffo", "planCode": "pro_pass_30d"},
    )
    assert chk.status_code == 200, chk.text
    assert chk.json()["checkoutUrl"].endswith("/CHK_test_999")
    assert captured["url"] == "https://api.waffo.ai/v1/actions/checkout/create-session"
    assert captured["headers"]["X-Merchant-Id"] == "MER_test_123"

    # Verify canonical RSA-SHA256 request signature generated by billing.py
    ts_hdr = captured["headers"]["X-Timestamp"]
    sig_hdr = base64.b64decode(captured["headers"]["X-Signature"])
    body_hash = base64.b64encode(hashlib.sha256(captured["content"]).digest()).decode("utf-8")
    canonical = f"POST\n/v1/actions/checkout/create-session\n{ts_hdr}\n{body_hash}".encode("utf-8")
    merch_pub.verify(sig_hdr, canonical, padding.PKCS1v15(), hashes.SHA256())

    sent_payload = json.loads(captured["content"].decode("utf-8"))
    assert sent_payload["productId"] == "PROD_pass_30d"
    assert sent_payload["currency"] == "CNY"
    assert sent_payload["buyerEmail"] == "rsa_buyer@example.com"

    # Verify X-Waffo-Signature RSA verification (valid, bad, expired, dedup, order double-grant guard)
    def sign_webhook(body_bytes: bytes, ts_ms: int) -> str:
        msg = f"{ts_ms}.".encode("utf-8") + body_bytes
        s = base64.b64encode(plat_priv.sign(msg, padding.PKCS1v15(), hashes.SHA256())).decode("utf-8")
        return f"t={ts_ms},v1={s}"

    order_evt = json.dumps(
        {
            "id": "PAY_rsa_1",
            "eventId": "PAY_rsa_1",
            "eventType": "order.completed",
            "storeId": "STO_test_456",
            "mode": "test",
            "data": {
                "orderId": "ORD_rsa_1",
                "paymentId": "PAY_rsa_1",
                "buyerEmail": "rsa_buyer@example.com",
                "currency": "CNY",
                "chargedAmount": "199.00",
                "productId": "PROD_pass_30d",
                "orderMetadata": {"plan_code": "pro_pass_30d"},
            },
        }
    ).encode("utf-8")

    now_ms = int(time.time() * 1000)
    assert client.post("/api/webhooks/waffo", content=order_evt, headers={"x-waffo-signature": f"t={now_ms},v1=ZmFrZQ=="}).status_code == 401
    old_ms = int((time.time() - 3600) * 1000)
    assert client.post("/api/webhooks/waffo", content=order_evt, headers={"x-waffo-signature": sign_webhook(order_evt, old_ms)}).status_code == 401

    ok_res = client.post("/api/webhooks/waffo", content=order_evt, headers={"x-waffo-signature": sign_webhook(order_evt, now_ms)})
    assert ok_res.status_code == 200, ok_res.text
    assert ok_res.json().get("duplicate") is None

    # Replay same event -> duplicate=True
    dup_res = client.post("/api/webhooks/waffo", content=order_evt, headers={"x-waffo-signature": sign_webhook(order_evt, now_ms)})
    assert dup_res.status_code == 200
    assert dup_res.json()["duplicate"] is True

    # Follow-up subscription.activated for the same orderId -> guarded against double grant
    sub_evt = json.dumps(
        {
            "id": "SUB_rsa_1",
            "eventId": "SUB_rsa_1",
            "eventType": "subscription.activated",
            "storeId": "STO_test_456",
            "mode": "test",
            "data": {
                "orderId": "ORD_rsa_1",
                "subscriptionId": "SUB_rsa_1",
                "buyerEmail": "rsa_buyer@example.com",
                "currency": "CNY",
                "chargedAmount": "199.00",
                "orderMetadata": {"plan_code": "pro_pass_30d"},
            },
        }
    ).encode("utf-8")
    sub_res = client.post("/api/webhooks/waffo", content=sub_evt, headers={"x-waffo-signature": sign_webhook(sub_evt, now_ms)})
    assert sub_res.status_code == 200
    assert sub_res.json().get("alreadyGrantedForOrder") == "ORD_rsa_1"

    me = client.get("/api/me", headers={"Authorization": f"Bearer {buyer_tok}"}).json()
    assert me["user"]["plan"] == "pro"
    assert me["user"]["credits"] == 205  # 5 + 200 once only
    bill = client.get("/api/billing/status", headers={"Authorization": f"Bearer {buyer_tok}"}).json()
    assert bill["providers"]["waffo"] is True
    assert bill["orders"][0]["amount_cents"] == 19900


def test_scanner_noise_filter_and_llm_admin_accounting(client, monkeypatch):
    admin_tok = _dev_login(client, monkeypatch, "zhangqilai682@gmail.com")
    user_tok = _dev_login(client, monkeypatch, "ordinary@example.com")

    # 1. Non-admin forbidden on LLM admin endpoints
    assert client.get("/api/admin/llm/usage", headers={"Authorization": f"Bearer {user_tok}"}).status_code == 403
    assert client.get("/api/admin/llm/config", headers={"Authorization": f"Bearer {user_tok}"}).status_code == 403
    assert client.post("/api/admin/telemetry/purge-noise", headers={"Authorization": f"Bearer {user_tok}"}).status_code == 403

    # 2. Scanner probe paths are filtered while genuine GEO paths are recorded
    assert telemetry_module.record_request("/.env.test", 404, 2.0, "Googlebot/2.1") is False
    assert telemetry_module.record_request("/wp-config.php.bak", 404, 2.0, "ChatGPT-User/1.0") is False
    assert telemetry_module.record_request("/.git/config", 404, 2.0, "Googlebot/2.1") is False
    assert telemetry_module.record_request("/llms.txt", 200, 4.0, "ChatGPT-User/1.0") is True

    # Historical dirty scanner row purged cleanly via admin endpoint
    with telemetry_module.get_analytics_conn() as conn:
        conn.execute(
            "INSERT INTO crawler_hits (ts, day, bot_name, bot_category, path, status, duration_ms) "
            "VALUES (?, ?, 'ChatGPT-User', 'ai_search', '/.env.local', 404, 1.5)",
            (int(time.time()), time.strftime("%Y-%m-%d", time.gmtime())),
        )
    purge = client.post("/api/admin/telemetry/purge-noise", headers={"Authorization": f"Bearer {admin_tok}"})
    assert purge.status_code == 200
    assert purge.json()["deleted"] == 1
    summary = client.get("/api/admin/telemetry/summary", headers={"Authorization": f"Bearer {admin_tok}"}).json()
    assert summary["totals"]["aiSearch"] == 1  # only /llms.txt remains

    # 3. LLM config masking + DB override + real usage/cost tracking
    monkeypatch.setenv("ARK_API_KEY", "ark-secret-123456")
    cfg1 = client.get("/api/admin/llm/config", headers={"Authorization": f"Bearer {admin_tok}"}).json()
    assert cfg1["effectiveProvider"] == "ark"
    assert cfg1["providers"]["ark"]["keyMasked"] == "ark-****3456"
    assert "ark-secret-123456" not in json.dumps(cfg1)

    upd = client.put(
        "/api/admin/llm/config",
        headers={"Authorization": f"Bearer {admin_tok}"},
        json={
            "activeProvider": "deepseek",
            "providers": {"deepseek": {"model": "deepseek-chat", "apiKey": "sk-deepseek-987654"}},
        },
    )
    assert upd.status_code == 200
    assert upd.json()["effectiveProvider"] == "deepseek"
    assert upd.json()["providers"]["deepseek"]["keyMasked"] == "sk-d****7654"
    assert upd.json()["providers"]["deepseek"]["keySource"] == "file"
    with db_module.get_conn() as conn:
        assert not conn.execute("SELECT 1 FROM system_settings WHERE value LIKE '%sk-deepseek-987654%'").fetchone()
        assert db_module.get_system_setting("llm_deepseek_key_ref")
    assert "sk-deepseek-987654" not in json.dumps(upd.json())

    # 4. Run real call_cloud_llm via /api/analyze/matrix with mocked HTTP response returning usage tokens
    class FakeLlmResp:
        status_code = 200

        def json(self):
            return {
                "choices": [{"message": {"content": '{"questions":[{"stage":"Discovery","prompt":"Best GEO tool?"}]}'}}],
                "usage": {"prompt_tokens": 1000, "completion_tokens": 500, "total_tokens": 1500},
            }

    async def fake_llm_post(self, url, headers=None, json=None, **kwargs):
        assert "api.deepseek.com" in url
        assert json["model"] == "deepseek-chat"
        return FakeLlmResp()

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_llm_post)
    mat = client.post(
        "/api/analyze/matrix",
        headers={"Authorization": f"Bearer {user_tok}"},
        json={"category": "GEO Analytics", "lang": "en"},
    )
    assert mat.status_code == 200, mat.text
    assert mat.json()["model"] == "deepseek-chat"

    usage = client.get("/api/admin/llm/usage?days=30", headers={"Authorization": f"Bearer {admin_tok}"}).json()
    assert usage["totals"]["calls"] == 1
    assert usage["totals"]["okCalls"] == 1
    assert usage["totals"]["promptTokens"] == 1000
    assert usage["totals"]["completionTokens"] == 500
    assert usage["totals"]["totalTokens"] == 1500
    assert usage["totals"]["costCny"] > 0
    assert usage["byUser"][0]["user_email"] == "ordinary@example.com"

    # 5. Verify OpenAI and OpenRouter config + OpenRouter headers
    or_upd = client.put(
        "/api/admin/llm/config",
        headers={"Authorization": f"Bearer {admin_tok}"},
        json={
            "activeProvider": "openrouter",
            "providers": {
                "openai": {"model": "gpt-4o-mini", "apiKey": "sk-proj-openai99"},
                "openrouter": {"model": "openai/gpt-4o-mini", "apiKey": "sk-or-v1-abc88"},
            },
        },
    )
    assert or_upd.status_code == 200
    assert or_upd.json()["effectiveProvider"] == "openrouter"
    assert or_upd.json()["providers"]["openai"]["keyMasked"] == "sk-p****ai99"
    assert or_upd.json()["providers"]["openrouter"]["keyMasked"] == "sk-o****bc88"

    async def fake_or_post(self, url, headers=None, json=None, **kwargs):
        assert "openrouter.ai" in url
        assert headers.get("HTTP-Referer") == "https://brandcitelab.com"
        assert json["model"] == "openai/gpt-4o-mini"
        return FakeLlmResp()

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_or_post)
    mat_or = client.post(
        "/api/analyze/matrix",
        headers={"Authorization": f"Bearer {admin_tok}"},
        json={"category": "AI Search", "lang": "en"},
    )
    assert mat_or.status_code == 200, mat_or.text
    assert mat_or.json()["model"] == "openai/gpt-4o-mini"


def test_admin_users_overview_and_entitlement_grants(client, monkeypatch):
    admin_tok = _dev_login(client, monkeypatch, "zhangqilai682@gmail.com")
    free_tok = _dev_login(client, monkeypatch, "freeuser@example.com")
    pro_tok = _dev_login(client, monkeypatch, "vip@example.com")

    # Non-admin blocked
    assert client.get("/api/admin/users", headers={"Authorization": f"Bearer {free_tok}"}).status_code == 403
    assert client.post("/api/admin/users/1/grant", headers={"Authorization": f"Bearer {free_tok}"}, json={"action": "add_credits"}).status_code == 403

    # Create a brand on free user so asset counts show up
    b = client.post(
        "/api/brands",
        headers={"Authorization": f"Bearer {free_tok}"},
        json={"name": "DemoCo", "category": "SaaS", "prompts": ["Best SaaS?"]},
    )
    assert b.status_code == 200

    # Fetch overview (all users)
    ov = client.get("/api/admin/users", headers={"Authorization": f"Bearer {admin_tok}"})
    assert ov.status_code == 200, ov.text
    data = ov.json()
    assert data["totals"]["totalUsers"] == 3
    assert data["totals"]["freeUsers"] == 3
    assert data["totals"]["proUsers"] == 0
    assert data["totals"]["totalBrands"] == 1

    vip_row = [u for u in data["users"] if u["email"] == "vip@example.com"][0]
    vip_id = vip_row["id"]

    # Grant Pro +30d & 200 credits
    g1 = client.post(
        f"/api/admin/users/{vip_id}/grant",
        headers={"Authorization": f"Bearer {admin_tok}"},
        json={"action": "grant_pro", "days": 30, "credits": 200},
    )
    assert g1.status_code == 200
    assert g1.json()["user"]["plan"] == "pro"
    assert g1.json()["user"]["credits"] == 205

    # Add +100 credits
    g2 = client.post(
        f"/api/admin/users/{vip_id}/grant",
        headers={"Authorization": f"Bearer {admin_tok}"},
        json={"action": "add_credits", "credits": 100},
    )
    assert g2.status_code == 200
    assert g2.json()["user"]["credits"] == 305

    # Verify plan filter=pro & email search
    pro_list = client.get("/api/admin/users?plan=pro&q=vip", headers={"Authorization": f"Bearer {admin_tok}"}).json()
    assert pro_list["totals"]["proUsers"] == 1
    assert len(pro_list["users"]) == 1
    assert pro_list["users"][0]["email"] == "vip@example.com"

    # Set back to free
    g3 = client.post(
        f"/api/admin/users/{vip_id}/grant",
        headers={"Authorization": f"Bearer {admin_tok}"},
        json={"action": "set_free"},
    )
    assert g3.status_code == 200
    assert g3.json()["user"]["plan"] == "free"
    vip_me = client.get("/api/me", headers={"Authorization": f"Bearer {pro_tok}"}).json()
    assert vip_me["user"]["plan"] == "free"





def _assert_extension_version(client, expected: str | None):
    response = client.get("/api/extension/version")
    assert response.headers["cache-control"] == "no-store"
    if expected is None:
        assert response.status_code == 503
        assert "version" not in response.json()
    else:
        assert response.status_code == 200
        assert response.json() == {"version": expected}


def test_download_labels_match_served_zip(client):
    path = "/downloads/brandcitelab-chrome.zip"
    response = client.get(path)
    assert response.status_code == 200
    with ZipFile(BytesIO(response.content)) as package:
        version = json.loads(package.read("manifest.json"))["version"]
    _assert_extension_version(client, version)
    for url in (
        "/", "/en/", "/docs", "/en/docs", "/app?lang=zh", "/app?lang=en",
        "/static/app.html", "/static/en/app.html", "/static/landing.html", "/static/docs.html",
    ):
        page = client.get(url)
        assert page.status_code == 200, url
        links = re.findall(r'<a\b[^>]*href="' + re.escape(path) + r'"[^>]*>(.*?)</a>', page.text, re.S)
        assert len(links) >= (1 if url == "/static/docs.html" else 2), url
        assert all(f" v{version}" in label for label in links), (url, links)
        assert "{{ extension_" not in page.text


def test_download_version_follows_replacement_without_restart(client, tmp_path, monkeypatch):
    monkeypatch.setattr(app_module, "DOWNLOADS_DIR", tmp_path)
    target = tmp_path / "brandcitelab-chrome.zip"
    for version in ("5.1.2", "5.1.3", "5.1.3.4"):
        staged = tmp_path / "staged.zip"
        with ZipFile(staged, "w") as package:
            package.writestr("manifest.json", json.dumps({"version": version}))
        # Two releases can have the same file length and modification timestamp.
        os.utime(staged, (1700000000, 1700000000))
        staged.replace(target)
        _assert_extension_version(client, version)
        home = client.get("/").text
        assert f"下载 Chrome 插件 v{version}" in home
        assert f'"softwareVersion": "{version}"' in home
        assert f"Download Extension v{version}" in client.get("/en/docs").text
        assert f"Download extension v{version}" in client.get("/app?lang=en").text

    for bad_manifest in (None, "invalid JSON", "{}", '{"version": "<bad>"}', "[]",
                         '{"version": "5.02"}', '{"version": "65536"}', '{"version": "5.1.2.3.4"}'):
        with ZipFile(target, "w") as package:
            if bad_manifest is not None:
                package.writestr("manifest.json", bad_manifest)
        _assert_extension_version(client, None)
        assert "下载 Chrome 插件 v" not in client.get("/").text
    target.write_bytes(b"broken archive")
    _assert_extension_version(client, None)
    assert " v5.1.3" not in client.get("/docs").text
    target.unlink()
    _assert_extension_version(client, None)
    assert client.get("/downloads/brandcitelab-chrome.zip").status_code == 404
    assert "下载 Chrome 插件" in client.get("/").text
    assert "softwareVersion" not in client.get("/").text


def test_workspace_language_switch_and_preferences(client):
    pages = ["/app", "/login", "/auth/extension", "/r/demo", "/admin/telemetry"]
    for language, tag in [("en", "en"), ("zh", "zh-CN")]:
        client.get("/app", params={"lang": language})
        for path in pages:
            response = client.get(path)
            assert response.status_code == 200
            assert f'<html lang="{tag}">' in response.text
            assert "no-store" in response.headers["cache-control"]
        assert client.get("/r/demo").headers["x-robots-tag"] == "noindex, nofollow"
    english = client.get("/app?lang=en").text
    assert "Brand visibility over time" in english
    assert 'href="/en/docs"' in english
    assert "/static/en/assets/app.js" in english


def test_snapshot_evidence_counts_and_replay_identity(client, monkeypatch):
    headers = {"Authorization": "Bearer " + _dev_login(client, monkeypatch, "reviewer@example.com")}
    snap = {"id": "check-review", "brand": "Example", "dateLabel": "test", "records": [
        {"platform": "A", "prompt": "Which tools?", "answer": "Try Example.", "citations": []},
        {"platform": "B", "prompt": "Is Example useful?", "answer": "Here is another brand.",
         "citations": [{"url": "https://example.org/article"}]}]}
    path = "/api/snapshots/check-review"
    assert client.post("/api/sync/snapshot", headers=headers, json=snap).is_success
    initial = client.get(path, headers=headers).json()
    assert initial["assessment"]["natural"] == 1
    assert initial["assessment"]["recommended"] == 0
    assert initial["assessment"]["recommendationPending"] == 1
    for idx, review in enumerate([
        {"recommendation": "yes", "quote": "Try Example."},
        {"identity": "confused", "evidence": "unsupported", "source": "https://example.org/article", "quote": "another brand"}
    ]):
        review["key"] = initial["recordAssessments"][idx]["key"]
        assert client.put(f"{path}/assessments/{idx}", headers=headers, json=review).is_success
    scored = client.get(path, headers=headers).json()["assessment"]
    assert [scored[k] for k in ("recommended", "confused", "unsupported", "natural")] == [1, 1, 1, 1]
    review["source"] = "https://different.example/"
    assert client.put(path + "/assessments/1", headers=headers, json=review).status_code == 422
    snap["records"][1]["answer"] = "Changed original"
    assert client.post("/api/sync/snapshot", headers=headers, json=snap).is_success
    assert client.get(path, headers=headers).json()["assessment"]["confused"] == 0
    assert client.put(path + "/assessments/1", headers=headers, json=review).status_code == 409


def test_unpublished_walkthrough_is_not_public(client):
    slug = "chrome-extension-geo-walkthrough"
    for prefix in ("", "/en"):
        assert client.get(f"{prefix}/videos/{slug}").status_code == 404
        for path in ("/", "/insights", "/videos"):
            page = client.get(prefix + path)
            assert page.status_code == 200
            assert slug not in page.text
    for path in ("/sitemap.xml", "/llms.txt"):
        assert slug not in client.get(path).text


def test_structured_data_gsc_requirements(client):
    from content_engine import _format_iso_datetime
    from geo import build_dataset_jsonld, load_public_benchmarks

    assert _format_iso_datetime("2026-12-10") == "2026-12-10T00:00:00+08:00"
    assert _format_iso_datetime("2026-12-10T14:30:00") == "2026-12-10T14:30:00+08:00"
    assert _format_iso_datetime("2026-12-10T14:30:00Z") == "2026-12-10T14:30:00Z"
    assert _format_iso_datetime("2026-12-10T14:30:00+08:00") == "2026-12-10T14:30:00+08:00"

    from content_engine import build_content_jsonld

    video = build_content_jsonld({
        "channel": "videos", "channelLabel": "Videos", "url": "/videos/example",
        "title": "Example", "summary": "Example", "publishedAt": "2026-12-10",
        "videoUrl": "https://example.org/demo.mp4", "rawBody": "Example transcript",
    })
    assert '"@type": "VideoObject"' in video
    assert '"uploadDate": "2026-12-10T00:00:00+08:00"' in video

    sectors = load_public_benchmarks()
    assert sectors
    sector_id = sectors[0]["id"]
    ds_json = build_dataset_jsonld(sectors[0], "zh")
    assert '"license": "https://creativecommons.org/licenses/by/4.0/"' in ds_json
    bench_resp = client.get(f"/benchmark/{sector_id}")
    assert bench_resp.status_code == 200
    assert '"license": "https://creativecommons.org/licenses/by/4.0/"' in bench_resp.text


def test_regional_trends_cache(client, monkeypatch):
    import trends
    monkeypatch.setattr(trends, "_attempted", {})
    calls = []

    def feed(url, **kwargs):
        calls.append(kwargs["params"])
        return httpx.Response(200, request=httpx.Request("GET", url), content=(
            b"<rss><channel><item><title>coffee</title></item>"
            b"<item><title>coffee</title></item></channel></rss>"
        ))

    monkeypatch.setattr(trends.httpx, "get", feed)
    assert client.get("/api/trends?geo=TW&days=1").json()["terms"] == ["coffee"]
    assert client.get("/api/trends?geo=TW&days=7").json()["terms"] == ["coffee"]
    assert calls == [{"geo": "TW"}]
    assert client.get("/api/trends?geo=TW&days=5").status_code == 422
    with db_module.get_conn() as conn:
        conn.execute("UPDATE regional_queries SET seen=seen-172800")
    assert client.get("/api/trends?geo=TW&days=1").status_code == 503
    assert client.get("/api/trends?geo=TW&days=7").json()["terms"] == ["coffee"]
