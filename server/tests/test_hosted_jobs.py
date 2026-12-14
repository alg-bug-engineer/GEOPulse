"""T17–18. Synthetic provider responses and the actual jobs HTTP protocol."""
import json
import os
from pathlib import Path
import sys
import time
from types import SimpleNamespace

from fastapi.testclient import TestClient
import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
import db
import hosted_jobs

BASE = "/api/v1"
OWNER = {"Authorization":"Bearer owner"}
OTHER = {"Authorization":"Bearer other"}
ADMIN = {"Authorization":"Bearer admin"}
INPUT = {"brand":"Acme", "question":"Tools?", "answer":"Try Acme.", "competitors":["Example"],
         "citations":[{"id":"ref", "url":"https://acme.example/help","title":"Acme"}]}
VALUE = {"mentioned":True,"recommended":True,"misidentified":False,"cited_brand":True,
         "recommend_rank":1,"competitors_found":[],"loss_reason":"","positive_tags":[],"negative_tags":[],
         "quote":"Try Acme.","citation_ids":["ref"]}


@pytest.fixture
def client(tmp_path,monkeypatch):
    monkeypatch.setenv("BCL_PILOT_ONLY", "0")
    monkeypatch.setenv("BCL_DB_PATH", str(tmp_path/"db.sqlite"))
    monkeypatch.setenv("BCL_ANALYTICS_DB_PATH", str(tmp_path/"logs.sqlite"))
    monkeypatch.setenv("ADMIN_EMAILS","admin@example.test")
    for name in list(os.environ):
        if name.startswith("BCL_PAUSE_"):
            monkeypatch.delenv(name)
    monkeypatch.setenv("BCL_HOSTED_PROVIDER","deepseek")
    monkeypatch.setenv("DEEPSEEK_API_KEY","test-placeholder")
    monkeypatch.setenv("BCL_TAVILY_ENABLED","1")
    monkeypatch.setenv("TAVILY_API_KEY","search-placeholder")
    calls = []
    async def respond(self,url,headers=None,json=None,**kwargs):
        calls.append((url,headers,json))
        if "tavily" in url:
            return SimpleNamespace(status_code=200,json=lambda:{"results":[{"url":"https://acme.example/","title":"Acme"}]})
        return SimpleNamespace(status_code=200,json=lambda:{"choices":[{"message":{"content":c.output}}]})
    monkeypatch.setattr(httpx.AsyncClient,"post",respond)
    with TestClient(app.app) as c:
        now = int(time.time())
        with db.get_conn() as conn:
            for i,name in enumerate(("owner","other","admin"),1):
                conn.execute("""INSERT INTO users(id,email,created_at,plan,plan_expires_at)
                                VALUES(?,?,?,'pro',?)""", (i,name+"@example.test",now,now+3600))
                conn.execute("INSERT INTO sessions VALUES(?,?,?,?)", (name,i,now,now+3600))
        c.output = json.dumps(VALUE)
        c.calls = calls
        yield c


def job(c,feature="review",data=None,request_id="req"):
    payload = {"feature":feature,"input":INPUT if data is None else data}
    quote = c.post(BASE+"/usage/quotes", headers=OWNER,json=payload)
    assert quote.is_success, quote.text
    return dict(payload, quoteId=quote.json()["quoteId"], maxPoints=quote.json()["points"], requestId=request_id)


def test_quote_consent_replay_isolation_and_controls(client,monkeypatch):
    info = client.get(BASE+"/usage/balance",headers=OWNER).json()
    assert info["available"] == 5 and info["reserved"] == 0
    assert info["services"]["review"]["fields"][-1] == "citations"
    assert info["services"]["search"]["provider"] == "tavily"
    payload = job(client)
    assert not client.calls
    assert client.post(BASE+"/jobs",headers=OTHER,json=payload).status_code == 409
    altered = dict(payload,input={**payload["input"],"answer":"Changed"})
    assert client.post(BASE+"/jobs",headers=OWNER,json=altered).status_code == 409
    assert client.post(BASE+"/jobs",headers=OWNER,json=dict(payload,input={**INPUT,"cookie":"private"})).status_code == 422
    monkeypatch.setenv("BCL_REVIEW_POINTS","2")
    assert client.post(BASE+"/jobs",headers=OWNER,json=payload).status_code == 409
    monkeypatch.setenv("BCL_REVIEW_POINTS","1")
    assert not client.calls
    response = client.post(BASE+"/jobs",headers=OWNER,json=payload)
    assert response.is_success, response.text
    result = response.json()
    assert result["value"] == VALUE
    assert (result["state"],result["remainingCredits"]) == ("settled",4)
    monkeypatch.setenv("BCL_PAUSE_HOSTED","1")
    assert client.post(BASE+"/jobs",headers=OWNER,json=payload).json()==result
    assert client.get(BASE+"/jobs/req",headers=OWNER).json()==result
    assert client.get(BASE+"/jobs/req",headers=OTHER).status_code==404
    assert client.get("/api/analyze/requests/req",headers=OWNER).status_code==404
    assert len(client.calls)==1
    _,_,body = client.calls[0]
    assert "requestId" not in str(body) and "owner@example.test" not in str(body)
    assert client.post(BASE+"/usage/quotes",headers=OWNER,json={"feature":"review","input":INPUT}).status_code==503


@pytest.mark.parametrize("output", ["no json",json.dumps(dict(VALUE,quote="Invented.")),
                                  json.dumps(dict(VALUE,citation_ids=["wrong"])),
                                  json.dumps(dict(VALUE,mentioned=False))])
def test_bad_output_releases_credit_and_does_not_create_action(client,output):
    client.output = output
    payload = job(client)
    assert client.post(BASE+"/jobs",headers=OWNER,json=payload).status_code==502
    assert client.get(BASE+"/jobs/req",headers=OWNER).json()["state"]=="released"
    assert client.get(BASE+"/usage/balance",headers=OWNER).json()["available"]==5
    with db.get_conn() as conn:
        assert not conn.execute("SELECT * FROM action_items").fetchall()
        assert not conn.execute("SELECT * FROM credit_logs").fetchall()
        assert conn.execute("SELECT cost_cny FROM usage_quotes WHERE analysis_id IS NOT NULL").fetchone()[0] > 0


def test_search_minimal_payload_daily_cap_and_disabled(client,monkeypatch):
    monkeypatch.setenv("BCL_TAVILY_DAILY_LIMIT","1")
    data = {"query":"Acme"}
    payload = job(client,"search",data)
    result = client.post(BASE+"/jobs",headers=OWNER,json=payload).json()
    assert result["value"]["results"][0]["citeType"]=="retrieved_only"
    assert client.calls[0][2]=={"query":"Acme","search_depth":"basic","max_results":10,"include_answer":False}
    assert client.post(BASE+"/jobs",headers=OWNER,json=job(client,"search",data,"too-many")).status_code==429
    monkeypatch.delenv("BCL_TAVILY_ENABLED")
    assert not client.get(BASE+"/usage/balance",headers=OWNER).json()["services"]["search"]["enabled"]
    assert len(client.calls)==1


def test_unknown_job_replay_reconciles_without_resend(client,monkeypatch):
    async def timeout(*args):
        client.calls.append(1)
        raise TimeoutError
    monkeypatch.setattr(hosted_jobs,"_call",timeout)
    payload=job(client)
    assert client.post(BASE+"/jobs",headers=OWNER,json=payload).status_code==504
    retry=client.post(BASE+"/jobs",headers=OWNER,json=payload).json()
    assert retry["state"]=="unknown" and retry["remainingCredits"]==4
    assert client.post(BASE+"/jobs",headers=OWNER,json=job(client,request_id="different")).status_code==409
    path="/api/admin/analysis-requests/1/req/reconcile"
    evidence={"input":INPUT,"model":"deepseek-chat","value":VALUE}
    wrong=dict(evidence,input=dict(INPUT,answer="different"))
    assert client.post(path,headers=ADMIN,json={"outcome":"settled","result":wrong}).status_code==422
    assert client.post(path,headers=ADMIN,json={"outcome":"settled","result":dict(evidence,model="other")}).status_code==422
    assert client.post(path,headers=ADMIN,json={"outcome":"settled","result":evidence}).is_success
    assert client.get(BASE+"/jobs/req",headers=OWNER).json()["value"]==VALUE
    assert client.calls==[1]


def test_matrix_protocol_and_insufficient_balance(client,monkeypatch):
    monkeypatch.setenv("BCL_MATRIX_POINTS","5")
    client.output=json.dumps({"prompts":[{"stage":"选品","persona":"运营","intent":"高","text":"有哪些选择？"}]})
    payload=job(client,"matrix",{"industry":"electronics"})
    assert client.post(BASE+"/jobs",headers=OWNER,json=dict(payload,maxPoints=1)).status_code==409
    response=client.post(BASE+"/jobs",headers=OWNER,json=payload)
    assert response.json()["remainingCredits"] == 0
    assert client.post(BASE+"/jobs",headers=OWNER,json=job(client,request_id="review")).status_code==402
    assert len(client.calls)==1


def test_pilot_invitation_dashboard_and_independent_stops(client,monkeypatch):
    monkeypatch.setenv("BCL_PILOT_ONLY","1")
    path = "/api/admin/pilot"
    assert client.get(path).status_code == 401
    assert client.get(path,headers=OWNER).status_code == 403
    assert client.put(path+"/controls/writes",headers=OWNER,json={"enabled":False}).status_code == 403
    for lang,title in (("zh","试点运营"), ("en","Pilot operations")):
        assert title in client.get("/admin/pilot?lang="+lang).text
        assert 'href="/admin/pilot"' in client.get("/admin/telemetry?lang="+lang).text
    def offer():
        return client.post(BASE+"/usage/quotes",headers=OWNER,json={"feature":"review","input":INPUT})
    assert offer().status_code == 403
    assert client.post("/api/billing/checkout",headers=OWNER,json={}).status_code == 403
    db.init_db()
    assert client.put(path+"/members/1",headers=ADMIN,json={"enabled":True}).is_success
    payload = job(client)
    for capability in ("writes","checkout","sharing","public_reads","hosted"):
        assert client.put(path+"/controls/"+capability,headers=ADMIN,json={"enabled":False}).is_success
        assert offer().status_code == (503 if capability=="hosted" else 200)
        assert client.post("/api/brands", headers=OWNER, json={"name":"Disabled"}).status_code == 503
    assert (client.get("/api/billing/products").json()["items"]) == []
    assert client.post(BASE+"/jobs",headers=OWNER,json=payload).status_code == 503
    assert not client.calls
    assert client.put(path+"/controls/hosted",headers=ADMIN,json={"enabled":True}).is_success
    assert client.post(BASE+"/jobs",headers=OWNER,json=payload).is_success
    monkeypatch.setenv("BCL_PAUSE_HOSTED","1")
    assert client.put(path+"/controls/hosted",headers=ADMIN,json={"enabled":True}).status_code==409
    assert client.put(path+"/members/1",headers=ADMIN,json={"enabled":False}).is_success
    assert client.get(BASE+"/jobs/req",headers=OWNER).json()["state"]=="settled"
    res = client.get(path+"?q=owner",headers=ADMIN)
    assert "no-store" in res.headers["cache-control"]
    data = res.json()
    assert data["pilotOnly"] and not any(s["enabled"] for s in data["controls"].values())
    assert data["controls"]["hosted"]["locked"]
    assert data["alerts"] == {"ledger":[],"jobs":0,"payments":[],"grants":0}
    assert len(data["workspaces"])==1
    row = data["workspaces"][0]
    assert row["usage"][0]["settled"] == 1 and row["usage"][0]["points"] == 1
    assert row["usage"][0]["costCny"] >= 0
    assert row["invited"] == 0
    report = client.get(path+"/support?userId=1",headers=ADMIN)
    assert report.json()["entries"][0]["operation"] == "settle"
    assert INPUT["answer"] not in report.text and "test-placeholder" not in res.text
    assert client.post(path+"/settle-due",headers=ADMIN).json()=={"posted":0}


def test_dashboard_delivery_and_currency_separation(client):
    import billing
    db.init_db()
    billing.admin_update_user_entitlement(1,"add_credits",credits=25)
    with db.get_conn() as conn:
        wid = conn.execute("SELECT id FROM workspaces WHERE owner_id=1").fetchone()[0]
        for i,brand in enumerate((1,2,1),1):
            conn.execute("""INSERT INTO desktop_runs VALUES(?,?,'binding',?,1,1,1,?,'digest','demo',
                         '{}','{}','{}','[]')""",(wid,str(i),brand,i*120))
        conn.execute("""INSERT INTO report_versions VALUES('id',?,'1',NULL,1,'req','hash','digest','{}',150)""",(wid,))
        conn.executemany("""INSERT INTO orders(user_id,provider,order_type,amount_cents,currency,status,created_at)
                         VALUES(1,'waffo','pack',?,?,'paid',100)""", [(2900,"USD"),(19900,"CNY")])
    data = client.get("/api/admin/pilot?q="+wid,headers=ADMIN).json()["workspaces"][0]
    assert (data["firstRunAt"],data["firstReportAt"],data["firstRetestAt"],data["firstComparisonAt"])==(120,150,360,None)
    assert data["adminCredits"]==25
    assert {p["currency"]:p["netCents"] for p in data["payments"]}=={"USD":2900,"CNY":19900}


def test_public_price_list_bilingual_no_disabled_sku_or_stale_price(client,monkeypatch):
    for key in os.environ.copy():
        if key.startswith(("WAFFO_","LEMONSQUEEZY_","CREEM_","BCL_WAFFO_")):
            monkeypatch.delenv(key)
    for url in ("/","/en/","/static/landing.html"):
        html = client.get(url).text
        assert "data-plan=" not in html and "Pro Monthly" not in html and "¥199" not in html and "$29" not in html
    for key,value in {"WAFFO_PRIVATE_KEY":"fake","WAFFO_MERCHANT_ID":"fake","WAFFO_WEBHOOK_SECRET":"fake",
            "WAFFO_PRO_ANNUAL_ID":"sku","WAFFO_PRO_ANNUAL_AMOUNT_CENTS":"29850","BCL_WAFFO_ANNUAL_ENABLED":"1"}.items():
        monkeypatch.setenv(key,value)
    assert len(client.get("/api/billing/products").json()["items"])==1
    for url,label in (("/","Pro 年付"),("/en/","Pro annual")):
        html = client.get(url).text
        assert label in html and "USD 298.50" in html and 'data-plan="pro_annual"' in html
        assert 'data-plan="pro_monthly"' not in html
    for lang,url in (("en","/en/refund"), ("zh","/refund")):
        html = client.get("/app?lang="+lang).text
        assert 'id="billing-products"' in html and url in html and "$29" not in html
        assert client.get(url).is_success
    stale = {"provider":"waffo","planCode":"pro_annual","amountCents":20000,"currency":"USD"}
    assert client.post("/api/billing/checkout",headers=OWNER,json=stale).status_code==409
    assert not client.calls


@pytest.mark.parametrize("body", [
    {"error":"Quota exceeded", "results":[]},
    {"error_code":"rate_limit", "results":[]},
    {"error":{"message":"Unavailable"}, "results":[{"url":"https://example.test/"}]},
])
def test_search_error_inside_http_success_releases_once(client, monkeypatch, body):
    monkeypatch.setenv("BCL_TAVILY_COST_CNY","0.12")

    async def respond(*args, **kwargs):
        client.calls.append(1)
        return httpx.Response(200, json=body)

    monkeypatch.setattr(httpx.AsyncClient, "post", respond)
    payload = job(client, "search", {"query":"Acme"})
    assert client.post(BASE+"/jobs", headers=OWNER, json=payload).status_code == 502
    replay = client.post(BASE+"/jobs", headers=OWNER, json=payload).json()
    assert (replay["state"], replay["remainingCredits"]) == ("released", 5)
    assert len(client.calls) == 1
    with db.get_conn() as conn:
        assert conn.execute("SELECT cost_cny FROM usage_quotes WHERE analysis_id IS NOT NULL").fetchone()[0] is None
        assert not conn.execute("SELECT 1 FROM credit_logs").fetchone()


@pytest.mark.parametrize("feature", ["search", "review"])
@pytest.mark.parametrize(("error", "state"), [
    (httpx.ConnectError, "released"),
    (httpx.ConnectTimeout, "released"),
    (httpx.PoolTimeout, "released"),
    (httpx.ReadTimeout, "unknown"),
    (httpx.ReadError, "unknown"),
    (httpx.WriteError, "unknown"),
])
def test_transport_outcome_uses_failure_stage(client, monkeypatch, feature, error, state):
    async def fail(*args, **kwargs):
        client.calls.append(1)
        raise error("simulated transport failure")

    monkeypatch.setattr(httpx.AsyncClient, "post", fail)
    payload = job(client, feature, {"query":"Acme"} if feature == "search" else INPUT)
    res = client.post(BASE+"/jobs", headers=OWNER, json=payload)
    assert res.status_code == (502 if state == "released" else 504)
    assert client.get(BASE+"/jobs/req", headers=OWNER).json()["state"] == state
    assert client.post(BASE+"/jobs", headers=OWNER, json=payload).json()["state"] == state
    assert len(client.calls) == 1
    balance = client.get(BASE+"/usage/balance", headers=OWNER).json()
    assert (balance["available"], balance["reserved"]) == ((5, 0) if state == "released" else (4, 1))


def test_expiry_keeps_retained_and_pending_out_of_available_across_clients(client, monkeypatch):
    import credit_ledger
    db.init_db()
    now = int(time.time())
    with db.get_conn() as conn:
        credit_ledger.grant(conn, 1, "subscription", "period-1", 200, "test", now)
    binding = client.post(BASE+"/devices/bindings", headers=OWNER, json={"deviceName":"Test"}).json()
    device = client.post(BASE+"/devices/exchange", json={k: binding[k] for k in ("id","secret")}).json()
    desktop = {"Authorization":"Bearer " + device["token"]}

    async def timeout(*args):
        raise httpx.ReadTimeout("simulated")

    monkeypatch.setattr(hosted_jobs, "_call", timeout)
    result = client.post(BASE+"/jobs", headers=desktop, json=job(client))
    assert result.status_code == 504
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET plan_expires_at=? WHERE id=1", (now,))
        # Even if plan has not yet been synchronized, the period is over.
        assert credit_ledger.balance(conn, 1, now)["available"] == 5
    def verify_balance(retained, reserved):
        status = client.get("/api/billing/status", headers=OWNER).json()
        assert status["plan"] == "free" and status["credits"] == 5
        assert client.get("/api/me", headers=OWNER).json()["user"]["credits"] == 5
        for headers in (OWNER, desktop):
            account = client.get(BASE+"/entitlements", headers=headers).json()
            assert account["balance"] == status["balance"] and account["credits"] == 5
            info = client.get(BASE+"/usage/balance", headers=headers).json()
            assert not info.pop("services")["review"]["enabled"]
            assert info == account["balance"]
            assert (info["available"], info["retained"], info["reserved"]) == (5, retained, reserved)
            assert client.get(BASE+"/jobs/req", headers=headers).json()["remainingCredits"] == 5
        with db.get_conn() as conn:
            assert not credit_ledger.discrepancies(conn)
            assert conn.execute("SELECT credits FROM users WHERE id=1").fetchone()[0] == 5 + retained
    verify_balance(199, 1)
    assert client.post("/api/admin/analysis-requests/1/req/reconcile", headers=ADMIN,
                       json={"outcome":"released"}).json()["remainingCredits"] == 5
    verify_balance(200, 0)
