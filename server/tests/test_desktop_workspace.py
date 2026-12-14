"""T10–T14 use synthetic accounts, local storage and the real FastAPI request boundary."""
import hashlib
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
import auth
import db


API = "/api/v1"
A = {"Authorization": "Bearer a"}
B = {"Authorization": "Bearer b"}
PROJECT = dict(localProjectId="local-1", name="示例企业", aliases=["Example"], ownedDomains=["example.org"],
               includeAnswers=True, includeCitations=True, includeSearch=True, includePublications=True)
RECORD = dict(recordId="record-1", taskSlot=0, sampleIndex=1, promptId="p1", promptText="有哪些工具？",
              platformKey="doubao", status="success", capturedAt=180, answerMarkdown="推荐 Example。仅限内部的后半句。",
              recommended=True, humanAudited=True, evidenceRevision=1, citations=[
                  dict(title="说明", url="https://example.org/doc", citeType="cited"),
                  dict(title="检索", url="https://example.org/private", citeType="retrieved_only")])
RUN = API + "/runs/run"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("BCL_DB_PATH", str(tmp_path / "main.db"))
    monkeypatch.setenv("BCL_ANALYTICS_DB_PATH", str(tmp_path / "analytics.db"))
    monkeypatch.setenv("BCL_PILOT_ONLY", "0")
    for switch in ("WRITES", "SHARING", "PUBLIC_READS"):
        monkeypatch.delenv("BCL_PAUSE_" + switch, raising=False)
    with TestClient(app.app) as c:
        now = int(time.time())
        with db.get_conn() as conn:
            for uid, token in enumerate(("a", "b"), 1):
                conn.execute("""INSERT INTO users(id,email,created_at,plan,credits,plan_expires_at)
                    VALUES (?,?,?,'pro',37,?)""", (uid, token + "@example.org", now, now + 3600))
                conn.execute("INSERT INTO sessions VALUES (?,?,?,?)", (token, uid, now, now + 3600))
        c.devices = {}
        yield c


def desktop(client, owner=A):
    key = owner["Authorization"]
    if key not in client.devices:
        ticket = client.post(API + "/devices/bindings", headers=owner, json={"deviceName": "Test"}).json()
        exchange = dict(id=ticket["id"], secret=ticket["secret"])
        token = client.post(API + "/devices/exchange", json=exchange).json()["token"]
        client.devices[key] = {"Authorization": "Bearer " + token}
    return client.devices[key]


def bind(client, headers=None, **changes):
    headers = headers or desktop(client)
    result = client.post(API + "/projects/bind", json={**PROJECT, **changes}, headers=headers)
    assert result.status_code == 200, result.text
    return result.json()


def prepare(binding, chunks=None, revision=1, base=0, **meta):
    chunks = [[RECORD]] if chunks is None else chunks
    common = dict(bindingId=binding["bindingId"], bindingVersion=binding["bindingVersion"], schemaVersion=1,
                  revision=revision, baseVersion=base, chunkCount=len(chunks))
    pieces = []
    for records in chunks:
        data = json.dumps(records, ensure_ascii=False, separators=(",", ":"))
        pieces.append(dict(common, data=data, digest=hashlib.sha256(data.encode()).hexdigest()))
    manifest = dict(common, chunkDigests=[p["digest"] for p in pieces], plannedSteps=sum(map(len, chunks)),
                    promptVersion="2026-A", brandVersion=1, conditions="same", startedAt=100, completedAt=200)
    return pieces, {**manifest, **meta}


def upload(client, binding, path=RUN, headers=None, **options):
    headers = headers or desktop(client)
    pieces, manifest = prepare(binding, **options)
    for index, piece in enumerate(pieces):
        result = client.put(f"{path}/chunks/{index}", headers=headers, json=piece)
        assert result.status_code == 200, result.text
    response = client.post(path + "/commit", headers=headers, json=manifest)
    assert response.status_code == 200, response.text
    return response.json()


def test_b21_registration_backfill_and_rollback(client):
    with db.get_conn() as conn:
        before = conn.execute("SELECT email,credits,plan_expires_at FROM users").fetchall()
        conn.execute("INSERT INTO brands(user_id,name,created_at,updated_at) VALUES(1,'Original',1,1)")
    db.init_db()
    db.init_db()
    with db.get_conn() as conn:
        assert before == conn.execute("SELECT email,credits,plan_expires_at FROM users").fetchall()
        assert conn.execute("SELECT name FROM brands WHERE user_id=1").fetchone()[0] == "Original"
        assert conn.execute("SELECT count(*) FROM workspaces").fetchone()[0] == 2
        new = auth._create_new_user(conn, "new@example.org", "localhost", int(time.time()))
        assert conn.execute("SELECT count(*) FROM workspaces WHERE owner_id=?", (new["id"],)).fetchone()[0] == 1
        conn.rollback()
    with db.get_conn() as conn:
        assert conn.execute("SELECT count(*) FROM workspaces").fetchone()[0] == 2


def test_t10_browser_ticket_and_device_isolation(client):
    path = API + "/devices/bindings"
    ticket = client.post(path, json={"deviceName": "Notebook"}).json()
    assert ticket["secret"] not in ticket["verificationUrl"]
    assert client.get(ticket["verificationUrl"]).status_code == 200
    details = client.get(path + "/" + ticket["id"], headers=A).json()
    assert details["code"] == ticket["code"] and "secret" not in details
    secret = dict(id=ticket["id"], secret=ticket["secret"])
    exchange = API + "/devices/exchange"
    assert client.post(exchange, json=secret).status_code == 202
    assert client.post(exchange, json=dict(secret, secret="bad")).status_code == 401
    confirm = path + "/" + ticket["id"] + "/confirm"
    assert client.post(confirm, headers=A).status_code == 200
    assert client.post(confirm, headers=B).status_code == 409
    with ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(lambda _: client.post(exchange, json=secret), range(2)))
    assert sorted(r.status_code for r in responses) == [200, 401]
    device = next(r.json() for r in responses if r.status_code == 200)
    first = {"Authorization": "Bearer " + device["token"]}
    other = client.post(path, headers=A, json={"deviceName": "Home"}).json()
    second = client.post(exchange, json=dict(id=other["id"], secret=other["secret"])).json()
    assert second["workspaceId"] == device["workspaceId"]
    assert client.get("/api/me", headers=first).status_code == 401
    binding = bind(client, first)
    piece, _ = prepare(binding)
    assert client.put(RUN + "/chunks/0", headers=desktop(client, B), json=piece[0]).status_code == 404
    assert client.delete(API + "/devices/" + device["deviceId"], headers=B).status_code == 404
    assert client.delete(API + "/devices/" + device["deviceId"], headers=A).status_code == 200
    assert client.put(RUN + "/chunks/0", headers=first, json=piece[0]).status_code == 401
    upload(client, binding, headers={"Authorization": "Bearer " + second["token"]})
    assert client.get(RUN, headers=A).status_code == 200
    assert client.get(RUN, headers=B).status_code == 404
    assert client.delete(RUN + "?confirm=true", headers=B).status_code == 404
    assert client.get(API + "/runs", headers=B).json()["items"] == []


def test_t10_expired_ticket_and_explicit_brand(client):
    ticket = client.post(API + "/devices/bindings", headers=A, json={"deviceName": "A"}).json()
    with db.get_conn() as conn:
        conn.execute("UPDATE device_bindings SET expires_at=0")
    assert client.post(API + "/devices/exchange",
                       json=dict(id=ticket["id"], secret=ticket["secret"])).status_code == 401
    original = bind(client)
    same_name = bind(client, localProjectId="different")
    assert original["brandId"] != same_name["brandId"]
    assert bind(client) == original
    claimed = dict(PROJECT, brandId=original["brandId"])
    assert client.post(API + "/projects/bind", json=claimed, headers=desktop(client, B)).status_code == 404
    assert bind(client, localProjectId="existing", brandId=original["brandId"])["brandId"] == original["brandId"]


def test_t11_restart_out_of_order_missing_collision_and_delete(client):
    binding = bind(client)
    second = dict(RECORD, recordId="r2", taskSlot=1, status="timeout")
    pieces, manifest = prepare(binding, [[RECORD], [second]], plannedSteps=3)
    path = RUN + "/commit"
    for _ in range(2):
        assert client.put(RUN + "/chunks/1", headers=desktop(client), json=pieces[1]).status_code == 200
    assert client.post(path, headers=desktop(client), json=manifest).status_code == 409
    assert client.get(RUN, headers=A).status_code == 404
    db.init_db()
    assert client.put(RUN + "/chunks/0", headers=desktop(client), json=pieces[0]).status_code == 200
    assert client.put(RUN + "/chunks/1", headers=desktop(client), json=pieces[0]).status_code == 409
    assert client.post(path, headers=desktop(client), json=dict(manifest, chunkDigests=manifest["chunkDigests"][::-1])).status_code == 409
    ack = client.post(path, headers=desktop(client), json=manifest).json()
    assert ack["accepted"] == 2 and ack["version"] == 1
    db.init_db()
    assert client.put(RUN + "/chunks/1", headers=desktop(client), json=pieces[1]).status_code == 200
    assert client.post(path, headers=desktop(client), json=manifest).json() == ack
    assert client.post(path, headers=desktop(client), json=dict(manifest, plannedSteps=4)).status_code == 409
    got = client.get(RUN, headers=A).json()
    assert got["metrics"]["unexecuted"] == 1 and got["metrics"]["total"] == 1
    assert client.delete(RUN, headers=A).status_code == 409
    assert client.delete(RUN + "?confirm=true", headers=A).status_code == 200
    assert client.post(path, headers=desktop(client), json=manifest).status_code == 410
    assert client.put(RUN + "/chunks/0", headers=desktop(client), json=pieces[0]).status_code == 410


def test_t11_concurrent_revisions_and_late_commit(client):
    binding = bind(client)
    requests = [prepare(binding, revision=n) for n in (1, 2)]
    for pieces, _ in requests:
        assert client.put(RUN + "/chunks/0", headers=desktop(client), json=pieces[0]).status_code == 200
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda pair: client.post(RUN + "/commit", headers=desktop(client), json=pair[1]), requests))
    assert sorted(r.status_code for r in results) == [200, 409]
    assert client.get(RUN, headers=A).json()["version"] == 1
    pieces, manifest = prepare(binding, revision=3, base=1)
    assert client.put(RUN + "/chunks/0", headers=desktop(client), json=pieces[0]).status_code == 200
    unbind = API + "/projects/bindings/" + binding["bindingId"]
    assert client.delete(unbind, headers=B).status_code == 404
    assert client.delete(unbind, headers=A).status_code == 200
    newer = bind(client, brandId=binding["brandId"])
    assert newer["bindingVersion"] == 2 and newer["bindingId"] != binding["bindingId"]
    assert client.post(RUN + "/commit", headers=desktop(client), json=manifest).status_code == 409
    assert upload(client, newer, revision=3, base=1)["version"] == 2


def test_t12_strict_scope_and_chrome_coexistence(client):
    with db.get_conn() as conn:
        conn.execute("INSERT INTO brands(user_id,name,created_at,updated_at) VALUES(1,'Chrome',1,1)")
    previous = client.get("/api/extension/config", headers=A).json()
    assert client.post(API + "/projects/bind", headers=A, json=PROJECT).status_code == 403
    limited = bind(client, includeSearch=False, includePublications=False, includeAnswers=False, includeCitations=False)
    assert client.get("/api/extension/config", headers=A).json() == previous
    piece, _ = prepare(limited)
    assert client.put(RUN + "/chunks/0", headers=desktop(client), json=piece[0]).status_code == 403
    minimal = {k: v for k, v in RECORD.items() if k not in ("answerMarkdown", "citations")}
    for field in ("cookie", "notes", "rawStream", "reasoning", "conversationUrl", "apiKey", "proxy"):
        payload, _ = prepare(limited, [[dict(minimal, **{field: "private"})]])
        assert client.put(RUN + "/chunks/0", headers=desktop(client), json=payload[0]).status_code == 422
    safe, manifest = prepare(limited, [[minimal]])
    assert client.put(RUN + "/chunks/0", headers=A, json=safe[0]).status_code == 403
    assert client.put(RUN + "/chunks/0", headers=desktop(client), json=safe[0]).status_code == 200
    assert client.post(RUN + "/commit", headers=A, json=manifest).status_code == 403
    unauthorized = dict(manifest, publications=[dict(publishedAt=20, url="https://example.org/a")])
    assert client.post(RUN + "/commit", headers=desktop(client), json=unauthorized).status_code == 403
    assert client.post(RUN + "/commit", headers=desktop(client), json=manifest).status_code == 200
    original = client.get(RUN, headers=A).json()
    assert original["unverifiable"] == 1 and original["metrics"]["completionRate"] is None
    assert original["metrics"]["official"] is None
    old = dict(id="run", brand="Chrome", dateLabel="01-01", records=[
        dict(prompt="Question", answer="Chrome", platform="Web", promptIndex=0, citations=[])])
    for _ in range(3):
        assert client.post("/api/sync/snapshot", headers=A, json=old).status_code == 200
    assert client.get("/api/snapshots/run", headers=A).status_code == 200
    assert client.get(RUN, headers=A).json() == original
    assert len(client.get(API + "/runs?source=chrome", headers=A).json()["items"]) == 1
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET plan_expires_at=0 WHERE id=1")
    assert client.get("/api/snapshots/run", headers=A).status_code == 200


def test_t12_private_links_and_nested_secrets_are_not_staged(client):
    binding = bind(client)
    for url in ("http://127.0.0.1/private", "http://localhost", "https://example.org/?signature=private",
                "https://user:password@example.org/doc", "https://chat.deepseek.com/a/chat/s/id"):
        record = dict(RECORD, citations=[dict(url=url, citeType="cited")])
        pieces, _ = prepare(binding, [[record]])
        assert client.put(RUN + "/chunks/0", headers=desktop(client), json=pieces[0]).status_code == 422
    record = dict(RECORD, citations=[dict(RECORD["citations"][0], cookie="private")])
    pieces, _ = prepare(binding, [[record]])
    assert client.put(RUN + "/chunks/0", headers=desktop(client), json=pieces[0]).status_code == 422
    with db.get_conn() as conn:
        assert conn.execute("SELECT count(*) FROM run_chunks").fetchone()[0] == 0


def test_b62_writes_stop_and_expiry_rechecked_on_commit(client, monkeypatch):
    binding = bind(client)
    pieces, manifest = prepare(binding)
    assert client.put(RUN + "/chunks/0", headers=desktop(client), json=pieces[0]).status_code == 200
    monkeypatch.setenv("BCL_PAUSE_WRITES", "1")
    assert not client.get(API + "/entitlements", headers=A).json()["canSync"]
    assert client.post(RUN + "/commit", headers=desktop(client), json=manifest).status_code == 503
    monkeypatch.delenv("BCL_PAUSE_WRITES")
    monkeypatch.setenv("BCL_PILOT_ONLY", "1")
    assert not client.get(API + "/entitlements", headers=A).json()["canSync"]
    assert client.post(RUN + "/commit", headers=desktop(client), json=manifest).status_code == 403
    monkeypatch.setenv("BCL_PILOT_ONLY", "0")
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET plan_expires_at=1 WHERE id=1")
    assert client.post(RUN + "/commit", headers=desktop(client), json=manifest).status_code == 402
    assert client.delete(API + "/projects/bindings/" + binding["bindingId"], headers=A).status_code == 200


REPORTS = API + "/reports"
PUBLIC = API + "/public/reports/"


def selection(**options):
    return {**dict(runId="run", version=1, expiresAt=int(time.time()) + 3600, title="Monitoring",
                   whiteLabel=True, agency="Independent", signature="Agency", language="en"), **options}


def publish(client, body, request_id="publish-1"):
    result = client.post(REPORTS + "/preview", json=body, headers=A)
    assert result.status_code == 200, result.text
    preview = result.json()
    request = dict(body, previewDigest=preview["previewDigest"], requestId=request_id)
    result = client.post(REPORTS, json=request, headers=A)
    assert result.status_code == 200, result.text
    report = result.json()
    assert client.get(PUBLIC + report["token"]).json()["content"] == preview["content"]
    return request, report


def test_b22_cancel_at_period_end_preserves_paid_access_until_expiry(client):
    now = int(time.time())
    endpoint = API + "/entitlements"
    device = desktop(client)
    assert client.get(endpoint, headers=device).json()["cancelAtPeriodEnd"] is False
    with db.get_conn() as conn:
        conn.execute("""INSERT INTO subscriptions(user_id,provider,status,current_period_start,current_period_end,
            cancel_at_period_end,created_at,updated_at) VALUES(1,'synthetic','active',?,?,0,?,?)""",
                     (now - 3600, now + 1800, now, now))
    assert client.get(endpoint, headers=device).json()["cancelAtPeriodEnd"] is False
    with db.get_conn() as conn:
        conn.execute("UPDATE subscriptions SET status='canceled',cancel_at_period_end=1 WHERE user_id=1")
    billing = client.get("/api/billing/status", headers=A).json()
    assert billing["subscription"]["cancel_at_period_end"] == 1
    for headers in (device, A):
        account = client.get(endpoint, headers=headers).json()
        assert account["cancelAtPeriodEnd"] is True
        assert account["planExpiresAt"] == billing["planExpiresAt"] == now + 1800
        assert account["plan"] == "pro" and account["canSync"] and account["canPublish"]
    assert client.get(endpoint, headers=B).json()["cancelAtPeriodEnd"] is False
    binding = bind(client)
    upload(client, binding)
    _, report = publish(client, selection())
    with db.get_conn() as conn:
        conn.execute("UPDATE subscriptions SET current_period_end=? WHERE user_id=1", (now,))
    expired = client.get(endpoint, headers=device).json()
    assert expired["plan"] == "free" and expired["planExpiresAt"] is None
    assert not expired["cancelAtPeriodEnd"] and not expired["canSync"] and not expired["canPublish"]
    pieces, _ = prepare(binding, revision=2, base=1)
    assert client.put(RUN + "/chunks/0", headers=device, json=pieces[0]).status_code == 402
    assert client.post(REPORTS + "/preview", headers=A, json=selection()).status_code == 402
    assert client.delete(REPORTS + "/" + report["id"], headers=A).status_code == 200


def test_b31_stable_cursor_more_than_100_runs_and_filters(client):
    binding = bind(client)
    upload(client, binding)
    with db.get_conn() as conn:
        conn.executemany("""INSERT INTO desktop_runs SELECT workspace_id,?,binding_id,brand_id,revision,version,
            started_at,completed_at,digest,brand,metrics_json,profile_json,metadata_json,records_json
            FROM desktop_runs WHERE run_id='run'""", [(f"r{i}",) for i in range(102)])
    params = dict(source="desktop", brandId=binding["brandId"], start=100, end=100, limit=100)
    first = client.get(API + "/runs", headers=A, params=params).json()
    assert len(first["items"]) == 100 and first["nextCursor"]
    next_page = client.get(API + "/runs", headers=A, params=dict(params, cursor=first["nextCursor"])).json()
    assert len(next_page["items"]) == 3 and next_page["nextCursor"] is None
    assert len({r["runId"] for r in first["items"] + next_page["items"]}) == 103
    assert client.get(API + "/runs?end=99", headers=A).json()["items"] == []
    assert client.get(API + "/runs?brand=nobody", headers=A).json()["items"] == []
    assert client.get(API + "/runs?cursor=bad", headers=A).status_code == 422


def test_t13_previews_revalidate_brand_evidence_and_settings(client):
    with db.get_conn() as conn:
        brand = conn.execute("INSERT INTO brands(user_id,name,created_at,updated_at) VALUES(1,'Acme',1,1)").lastrowid
    binding = bind(client, brandId=brand)
    upload(client, binding)
    body = selection()
    previous = client.post(REPORTS + "/preview", json=body, headers=A).json()
    request = dict(body, previewDigest=previous["previewDigest"], requestId="publish")
    assert client.post(REPORTS, json=dict(request, title="Altered"), headers=A).status_code == 409
    assert client.post(REPORTS, json=request, headers=B).status_code == 409
    with db.get_conn() as conn:
        conn.execute("UPDATE brands SET name='New' WHERE id=?", (binding["brandId"],))
    assert client.post(REPORTS, json=request, headers=A).status_code == 409
    changed = client.post(REPORTS + "/preview", json=body, headers=A).json()
    with db.get_conn() as conn:
        conn.execute("UPDATE report_previews SET expires_at=0")
    assert client.post(REPORTS, json=dict(request, previewDigest=changed["previewDigest"]), headers=A).status_code == 409
    client.post(REPORTS + "/preview", json=body, headers=A)
    upload(client, binding, revision=2, base=1, chunks=[[dict(RECORD, answerMarkdown="New evidence")]])
    assert client.post(REPORTS, json=dict(request, previewDigest=changed["previewDigest"]), headers=A).status_code == 409


def test_t13_publish_retry_frozen_evidence_expiry_and_revocation(client, monkeypatch):
    binding = bind(client)
    upload(client, binding)
    body = selection(excerpts=[dict(recordId=RECORD["recordId"], text="推荐 Example。")],
                     citations=[dict(recordId=RECORD["recordId"], index=0)])
    request, report = publish(client, body)
    assert client.post(REPORTS, json=request, headers=A).json() == report
    assert client.post(REPORTS, json=dict(request, agency="changed"), headers=A).status_code == 409
    frozen = client.get(PUBLIC + report["token"])
    assert frozen.json()["digest"] == report["digest"] and "no-store" in frozen.headers["Cache-Control"]
    assert client.get(report["url"]).status_code == 200
    assert client.get("/r/v1/unknown").status_code == 404
    assert client.get(REPORTS, headers=B).json()["items"] == []
    assert client.delete(REPORTS + "/" + report["id"], headers=B).status_code == 404
    with db.get_conn() as conn:
        conn.execute("UPDATE desktop_brands SET name='Other identity'")
    upload(client, binding, revision=2, base=1, chunks=[[dict(RECORD, answerMarkdown="No mention", recommended=False)]],
           brand=dict(name="Updated"), brandVersion=2, searches=[dict(engine="baidu", at=173, urls=["https://new.org"])])
    _, newer = publish(client, selection(version=2, language="zh"), "publish-2")
    assert newer["id"] != report["id"] and newer["digest"] != report["digest"]
    assert client.get(PUBLIC + report["token"]).content == frozen.content
    assert len(client.get(REPORTS + "?runId=run", headers=A).json()["items"]) == 2
    assert client.get(RUN, headers=A).json()["publishedCount"] == 2
    monkeypatch.setenv("BCL_PAUSE_SHARING", "1")
    assert client.get(PUBLIC + report["token"]).content == frozen.content
    assert client.post(REPORTS + "/preview", headers=A, json=selection(version=2)).status_code == 503
    with db.get_conn() as conn:
        conn.execute("UPDATE report_links SET expires_at=0 WHERE token=?", (newer["token"],))
        conn.execute("UPDATE users SET plan_expires_at=1 WHERE id=1")
    assert client.delete(REPORTS + "/" + report["id"], headers=A).status_code == 200
    for item in (report, newer):
        assert client.get(PUBLIC + item["token"]).status_code == 404
        assert client.get(item["url"]).status_code == 404
    with db.get_conn() as conn:
        assert conn.execute("SELECT count(*) FROM report_versions").fetchone()[0] == 2


def test_t14_explicit_evidence_only_and_scope(client):
    binding = bind(client)
    upload(client, binding)
    for fields in [dict(citations=[dict(recordId=RECORD["recordId"], index=1)]),
                   dict(excerpts=[dict(recordId=RECORD["recordId"], text="Made up")]),
                   dict(records=[RECORD]), dict(citations=[dict(recordId="other", index=0)])]:
        assert client.post(REPORTS + "/preview", json=selection(**fields), headers=A).status_code == 422
    _, report = publish(client, selection())
    public = client.get(PUBLIC + report["token"]).json()
    assert public["content"]["citations"] == public["content"]["excerpts"] == []
    assert public["content"]["whiteLabel"] and public["content"]["agency"] == "Independent"
    assert public["content"]["metrics"]["official"] == 1
    _, selected = publish(client, selection(excerpts=[dict(recordId="record-1", text="推荐 Example。")],
                                            citations=[dict(recordId="record-1", index=0)]), "publish-2")
    visible = client.get(PUBLIC + selected["token"]).json()
    assert visible["content"]["excerpts"] == [dict(platformKey="doubao", text="推荐 Example。")]
    assert visible["content"]["citations"] == [dict(platformKey="doubao", title="说明", url="https://example.org/doc")]
    for field in ("promptText", "recordId", "answerMarkdown", "内部", "private", "conditions",
                  "userId", "workspaceId", "bindingId", "runId", "requestId", "retrieved_only"):
        assert field not in json.dumps(visible, ensure_ascii=False)


def test_t14_paired_retest_and_link_revocation_on_source_delete(client):
    binding = bind(client)
    page = "https://example.org/doc"
    previous = dict(RECORD, capturedAt=30, citations=[dict(url=page, citeType="retrieved_only")])
    publication = dict(url="https://EXAMPLE.ORG/doc/?utm_source=ignored#hey", publishedAt=130)
    upload(client, binding, path=API + "/runs/prev", startedAt=10, completedAt=60, chunks=[[previous]],
           searches=[dict(at=15, engine="baidu", urls=[page])])
    before_publication = dict(RECORD, recordId="r2", taskSlot=1, capturedAt=110)
    extra = dict(RECORD, recordId="r3", taskSlot=2, capturedAt=145)
    upload(client, binding, publications=[publication], chunks=[[RECORD, before_publication, extra]], searches=[
        dict(at=120, engine="baidu", urls=[page]), dict(at=150, engine="baidu", urls=[page]),
        dict(at=220, engine="bing", urls=[page])])
    comp = dict(runId="prev", version=1, **publication)
    assert client.post(REPORTS + "/preview", headers=A,
                       json=selection(comparison=dict(comp, publishedAt=90))).status_code == 422
    _, report = publish(client, selection(comparison=comp))
    pair = client.get(PUBLIC + report["token"]).json()["content"]["comparison"]
    assert pair["url"] == page and pair["paired"] == 1
    assert pair["before"]["direct"] == 0 and pair["before"]["retrieved"] == 1
    assert pair["after"]["direct"] == 1 and pair["after"]["search"] == 1
    assert pair["after"]["searchTotal"] == 1
    assert pair["missingBefore"] == 2 and pair["missingAfter"] == 1
    upload(client, binding, revision=2, base=1, publications=[publication], conditions="different")
    preview = client.post(REPORTS + "/preview", headers=A, json=selection(version=2, comparison=comp)).json()
    pair = preview["content"]["comparison"]
    assert pair["paired"] == 0 and pair["after"]["direct"] is None
    assert client.delete(API + "/runs/prev?confirm=true", headers=A).json()["revoked"] == 1
    assert client.get(PUBLIC + report["token"]).status_code == 404


@pytest.mark.parametrize("setting", [None, ""])
def test_default_desktop_invitation_does_not_restrict_legacy_checkout_or_chrome(client, monkeypatch, setting):
    if setting is None:
        monkeypatch.delenv("BCL_PILOT_ONLY")
    else:
        monkeypatch.setenv("BCL_PILOT_ONLY", setting)
    monkeypatch.setenv("ADMIN_EMAILS", "b@example.org")
    account = client.get(API + "/entitlements", headers=A).json()
    assert account["plan"] == "pro" and not account["canSync"] and not account["canPublish"]
    assert client.get("/api/billing/status", headers=A).json()["canPurchase"]
    assert client.post(API + "/projects/bind", headers=desktop(client), json=PROJECT).status_code == 403
    assert client.post(REPORTS + "/preview", headers=A, json=selection()).status_code == 403
    assert client.get(API + "/adapters/manifest", headers=A).status_code == 403
    services = client.get(API + "/usage/balance", headers=A).json()["services"]
    assert all(not service["enabled"] for service in services.values())
    legacy = dict(id="legacy", brand="Chrome", dateLabel="01-01", records=[])
    assert client.post("/api/sync/snapshot", headers=A, json=legacy).is_success
    assert client.post("/api/snapshots/legacy/share", headers=A).is_success
    dashboard = client.get("/api/admin/pilot", headers=B).json()
    assert dashboard["pilotOnly"] and not dashboard["checkoutInviteOnly"]
    assert client.put("/api/admin/pilot/members/1", headers=B, json={"enabled": True}).is_success
    upload(client, bind(client))
    assert client.get(API + "/entitlements", headers=A).json()["canPublish"]
    assert not client.get(API + "/entitlements", headers=B).json()["canSync"]


def test_emergency_public_stop_covers_both_generations_and_preserves_revocation(client, monkeypatch):
    monkeypatch.setenv("ADMIN_EMAILS", "b@example.org")
    upload(client, bind(client))
    _, report = publish(client, selection())
    legacy = dict(id="legacy", brand="Chrome", dateLabel="01-01", records=[])
    assert client.post("/api/sync/snapshot", headers=A, json=legacy).is_success
    share = client.post("/api/snapshots/legacy/share", headers=A).json()
    urls = (report["url"], PUBLIC + report["token"], share["shareUrl"], "/api/share/" + share["shareId"])
    switch = "/api/admin/pilot/controls/public_reads"
    assert client.put(switch, headers=A, json={"enabled": False}).status_code == 403
    monkeypatch.setenv("BCL_PAUSE_SHARING", "1")
    assert all(client.get(url).status_code == 200 for url in urls)
    assert client.put(switch, headers=B, json={"enabled": False}).is_success
    for url in urls:
        response = client.get(url)
        assert response.status_code == 503 and "no-store" in response.headers["Cache-Control"]
    assert client.get(RUN, headers=A).is_success
    assert client.get("/api/billing/status", headers=A).is_success
    assert client.put(switch, headers=B, json={"enabled": True}).is_success
    assert all(client.get(url).status_code == 200 for url in urls)
    monkeypatch.setenv("BCL_PAUSE_PUBLIC_READS", "1")
    assert client.put(switch, headers=B, json={"enabled": True}).status_code == 409
    assert all(client.get(url).status_code == 503 for url in urls)
    assert client.delete(REPORTS + "/" + report["id"], headers=A).is_success
    assert client.delete("/api/snapshots/legacy/share", headers=A).is_success
    monkeypatch.delenv("BCL_PAUSE_PUBLIC_READS")
    assert all(client.get(url).status_code == 404 for url in urls)


def test_pilot_history_survives_deletion_late_uploads_and_schema_upgrade(client, monkeypatch):
    monkeypatch.setenv("ADMIN_EMAILS", "b@example.org")
    binding = bind(client)
    page = dict(url="https://example.org/doc", publishedAt=130)
    upload(client, binding, publications=[page])
    upload(client, binding, path=API + "/runs/prev", startedAt=10, completedAt=60,
           chunks=[[dict(RECORD, capturedAt=30)]])
    _, report = publish(client, selection(comparison=dict(runId="prev", version=1, **page)))
    upload(client, binding, revision=2, base=1)

    def history():
        row = client.get("/api/admin/pilot?q=a@example.org", headers=B).json()["workspaces"][0]
        return tuple(row[k] for k in ("runs", "firstRunAt", "firstRetestAt", "reports", "firstReportAt", "firstComparisonAt"))

    expected = (2, 60, 200, 1, report["createdAt"], report["createdAt"])
    assert history() == expected
    # Simulate a pre-migration database with both source runs still present.
    with db.get_conn() as conn:
        conn.execute("DROP TRIGGER pilot_count_run")
        conn.execute("DROP TABLE pilot_run_totals")
    db.init_db()
    assert history() == expected
    for run in ("prev", "run"):
        assert client.delete(API + "/runs/" + run + "?confirm=true", headers=A).is_success
        assert history() == expected
    db.init_db()
    assert history() == expected
    assert client.get(PUBLIC + report["token"]).status_code == 404
    with db.get_conn() as conn:
        assert conn.execute("SELECT count(*) FROM desktop_runs").fetchone()[0] == 0
        assert conn.execute("SELECT count(*) FROM report_versions").fetchone()[0] == 1
        assert {r[1] for r in conn.execute("PRAGMA table_info(pilot_run_totals)")} == {
            "workspace_id", "brand_id", "runs", "first_run_at", "first_retest_at"}
    upload(client, binding, path=API + "/runs/late", startedAt=70, completedAt=95)
    assert history() == (3, 60, 95, *expected[3:])
