"""T07/T08. Synthetic Chrome data, isolated SQLite and no upstream traffic."""
import asyncio
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
import db
import llm
import telemetry
from assessment import legacy_record_key


OWNER = {"Authorization": "Bearer owner-token"}
OTHER = {"Authorization": "Bearer other-token"}
ADMIN = {"Authorization": "Bearer admin-token"}
SYNC = "/api/sync/snapshot"
DETAIL = "/api/snapshots/run"
SHARE = DETAIL + "/share"
REVIEW = "/api/analyze/review"
MATRIX = "/api/analyze/matrix"
OUTPUT = {
    "value": {
        "entities": [{"name": "Acme", "label": "Recommended", "quote": "Use Acme"}],
        "actions": [{"target": "Docs", "quote": "Use Acme", "change": "Review docs", "retest": "Tools?"}],
    },
    "model": "synthetic",
}
QUESTIONS = {"value": {"questions": [{"stage": "需求发现", "prompt": "有哪些工具？"}]}, "model": "test"}
EN_QUESTIONS = {"value": {"questions": [{"stage": "Discovery", "prompt": "Tools?"}]}, "model": "test"}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("BCL_PILOT_ONLY", "0")
    monkeypatch.setenv("BCL_DB_PATH", str(tmp_path / "main.db"))
    monkeypatch.setenv("BCL_ANALYTICS_DB_PATH", str(tmp_path / "analytics.db"))
    monkeypatch.setenv("ADMIN_EMAILS", "admin@example.org")
    calls = []

    async def mock_llm(instruction, payload):
        assert not {"requestId", "snapshotId", "recordIdx"}.intersection(payload)
        calls.append(payload)
        return OUTPUT if "answer" in payload else QUESTIONS

    monkeypatch.setattr(app, "call_cloud_llm", mock_llm)
    with TestClient(app.app) as c:
        now = int(time.time())
        with db.get_conn() as conn:
            for uid, name in enumerate(("owner", "other", "admin"), 1):
                conn.execute("INSERT INTO users(id,email,created_at) VALUES (?,?,?)", (uid, name+"@example.org", now))
                conn.execute("INSERT INTO sessions VALUES (?,?,?,?)", (name+"-token", uid, now, now+3600))
        c.calls = calls
        yield c


def pro(enabled=True):
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET plan=?, plan_expires_at=? WHERE id=1",
                     ("pro", int(time.time())+3600) if enabled else ("free", None))


def snapshot():
    return {
        "id": "run", "brand": "Acme", "dateLabel": "01-01 10:00", "platforms": ["A", "B"],
        "plannedSteps": 2, "totalRecords": 500, "mentionRate": 99, "sov": 99, "top1Rate": 99,
        "records": [
            {"platform": "A", "promptIndex": 1, "prompt": "Tools?", "answer": "Use Acme.", "cookie": "secret",
             "conversationUrl": "https://example.org/private", "reasoning": "private", "notes": "private",
             "citations": [{"url": "https://example.org/a"}, {"url": "https://example.org/b"}]},
            {"platform": "B", "promptIndex": 1, "prompt": "Tools?", "answer": "See docs.", "citations": []},
        ],
    }


def review(snap, idx=0):
    record = snap["records"][idx]
    return {"snapshotId": snap["id"], "recordIdx": idx, "target": snap["brand"], "lang": "en",
            "question": record["prompt"], "answer": record["answer"], "platform": record["platform"],
            "citations": record["citations"]}


def test_free_history_is_the_same_for_reads_writes_reviews_and_shares(client):
    snap = snapshot()
    assert client.post(SYNC, headers=OWNER, json=snap).json() == {"ok": True, "id": "run"}
    assert client.post(SHARE, headers=OWNER).status_code == 402
    assert client.post(SYNC, headers=OWNER, json={**snap, "brand": "Second", "id": "b"}).status_code == 402
    assert client.get(DETAIL, headers=OTHER).status_code == 404
    assert client.post(REVIEW, headers=OTHER, json=review(snap)).status_code == 404
    assert client.post(SHARE, headers=OTHER).status_code == 404
    assert client.delete(SHARE, headers=OTHER).status_code == 404
    key = client.get(DETAIL, headers=OWNER).json()["recordAssessments"][0]["key"]
    for i in range(20):
        assert client.post(SYNC, headers=OWNER, json={**snap, "id": str(i)}).is_success
    # Tie-breaker must be deterministic even if a complete upload fits in a second.
    with db.get_conn() as conn:
        conn.execute("UPDATE snapshots SET created_at=?", (int(time.time()),))
    items = client.get("/api/snapshots", headers=OWNER).json()["items"]
    assert len(items) == 21 and items[-1]["id"] == "run" and items[-1]["locked"]
    assert sum(s["locked"] for s in items) == 1
    assert client.get("/api/snapshots/0", headers=OWNER).is_success
    for age in (0, 9):
        if age:
            with db.get_conn() as conn:
                conn.execute("DELETE FROM snapshots WHERE id<>'run'")
                conn.execute("UPDATE snapshots SET created_at=created_at-?", (age*86400,))
        assert client.get(DETAIL, headers=OWNER).status_code == 402
        assert client.put(DETAIL+"/assessments/0", headers=OWNER, json={"key": key}).status_code == 402
        assert client.post(REVIEW, headers=OWNER, json=review(snap)).status_code == 402
        assert client.post(SHARE, headers=OWNER).status_code == 402
        assert client.post(SYNC, headers=OWNER, json=snap).status_code == 402
    assert not client.calls


def test_chrome_sync_reorder_replace_and_frozen_summary(client):
    pro()
    snap = snapshot()
    # End-of-run, manual sync, pre-review sync. The extension expects this shape.
    for _ in range(3):
        assert client.post(SYNC, headers=OWNER, json=snap).json() == {"ok": True, "id": "run"}
    assert len(client.get("/api/snapshots", headers=OWNER).json()["items"]) == 1
    assert client.post(REVIEW, headers=OWNER, json=review(snap)).is_success
    key = client.get(DETAIL, headers=OWNER).json()["recordAssessments"][0]["key"]
    assert client.put(DETAIL+"/assessments/0", headers=OWNER, json={
        "key": key, "quote": "Use Acme", "recommendation": "yes"
    }).is_success
    link = client.post(SHARE, headers=OWNER).json()
    api = "/api/share/" + link["shareId"]
    public = client.get(api)
    assert public.headers["cache-control"] == "no-store"
    data = public.json()
    assert set(data) == {
        "brand", "platforms", "dateLabel", "assessment", "totalRecords", "plannedSteps",
        "mentionRate", "top1Rate", "sov", "frozenAt", "metricVersion"
    }
    assert data["totalRecords"] == 2 and data["mentionRate"] == data["top1Rate"] == 50
    assert data["assessment"]["recommended"] == 1
    assert "private" not in public.text and "secret" not in public.text and "Use Acme" not in public.text
    assert client.get(link["shareUrl"]).status_code == 200

    snap["records"].reverse()
    snap["records"][1]["citations"].reverse()
    assert client.post(SYNC, headers=OWNER, json=snap).is_success
    moved = client.get(DETAIL, headers=OWNER).json()
    assert list(moved["reviews"]) == ["1"] and moved["recordAssessments"][1]["key"] == key
    assert moved["assessment"]["recommended"] == 1
    assert client.post(REVIEW, headers=OWNER, json=review(snap, 1)).is_success
    assert len(client.calls) == 1
    for change in ({"answer": "New answer."}, {"citations": [{"url": "https://changed.example/"}]}):
        snap["records"][1] = {**snapshot()["records"][0], **change}
        assert client.post(SYNC, headers=OWNER, json=snap).is_success
        detail = client.get(DETAIL, headers=OWNER).json()
        assert not detail["reviews"] and not detail["assessment"]["recommended"]
        assert not client.get("/api/actions", headers=OWNER).json()["items"]
        assert client.post(SHARE, headers=OWNER).json() == link
        assert client.get(api).json() == data
    db.init_db()
    assert client.get(api).json() == data
    assert client.get("/api/shares", headers=OWNER).json()["items"][0]["assessment"] == data["assessment"]
    pro(False)
    assert client.delete(SHARE, headers=OWNER).is_success
    assert client.get(api).status_code == client.get(link["shareUrl"]).status_code == 404
    pro()
    assert client.post(SHARE, headers=OWNER).json()["shareId"] != link["shareId"]
    assert client.get(api).status_code == 404


def test_old_mutable_links_and_positional_reviews_are_isolated(client):
    pro()
    snap = snapshot()
    client.post(SYNC, headers=OWNER, json=snap)
    old = {legacy_record_key(snap["records"][0]): {"recommendation": "yes", "quote": "Use Acme"}}
    with db.get_conn() as conn:
        conn.execute("""UPDATE snapshots SET share_id='legacy', assessment_version=1, assessment_json=?""",
                     (json.dumps(old),))
        conn.execute("""INSERT INTO ai_reviews(user_id,snapshot_id,record_idx,review_json,created_at)
                        VALUES (1,'run',0,'{}',1)""")
    db.init_db()
    db.init_db()
    item = client.get(DETAIL, headers=OWNER).json()
    assert item["assessment"]["recommended"] == 1
    assert item["unverifiedReviewCount"] == 1 and not item["reviews"]
    assert item["shareNeedsReview"] and not item["shareId"]
    assert client.get("/api/share/legacy").status_code == client.get("/r/legacy").status_code == 404
    assert client.post(SHARE, headers=OWNER).status_code == 409
    shares = client.get("/api/shares", headers=OWNER).json()["items"]
    assert len(shares) == 1 and shares[0]["needsReview"] and not shares[0]["shareUrl"]
    assert client.delete(SHARE, headers=OWNER).is_success
    assert client.post(SHARE, headers=OWNER).json()["shareId"] != "legacy"
    assert client.get("/api/share/legacy").status_code == 404


def test_one_point_five_concurrent_requests(client, monkeypatch):
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET credits=1 WHERE id=1")

    async def delayed(instruction, payload):
        client.calls.append(payload)
        await asyncio.sleep(0.1)
        return QUESTIONS

    monkeypatch.setattr(app, "call_cloud_llm", delayed)

    def send(n):
        return client.post(MATRIX, headers=OWNER, json={"requestId": str(n), "category": f"Test {n}"}).status_code

    with ThreadPoolExecutor(5) as pool:
        assert sorted(pool.map(send, range(5))) == [200, 402, 402, 402, 402]
    assert len(client.calls) == 1
    with db.get_conn() as conn:
        assert conn.execute("SELECT credits FROM users WHERE id=1").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM credit_logs WHERE delta=-1").fetchone()[0] == 1


@pytest.mark.parametrize("request_id", [None, "explicit"])
def test_same_request_has_one_result_one_charge_one_action(client, request_id):
    snap = snapshot()
    client.post(SYNC, headers=OWNER, json=snap)
    payload = {**review(snap), "requestId": request_id}
    for wrong in ({"target": "Else"}, {"answer": "Other"}, {"recordIdx": 1}, {"citations": []}):
        assert client.post(REVIEW, headers=OWNER, json={**payload, **wrong}).status_code == 409
    assert not client.calls
    result = client.post(REVIEW, headers=OWNER, json=payload).json()
    assert result["state"] == "settled" and result["remainingCredits"] == 4
    assert client.post(REVIEW, headers=OWNER, json=payload).json() == result
    assert len(client.calls) == len(client.get("/api/actions", headers=OWNER).json()["items"]) == 1
    status = "/api/analyze/requests/" + result["requestId"]
    assert client.get(status, headers=OWNER).json() == result
    assert client.get(status, headers=OTHER).status_code == 404
    assert client.post(MATRIX, headers=OWNER, json={"requestId": result["requestId"], "category": "x"}).status_code == 409
    with db.get_conn() as conn:
        assert conn.execute("SELECT COUNT(*) FROM action_items").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM credit_logs").fetchone()[0] == 1
    assert client.post(REVIEW, headers={**OWNER, "Idempotency-Key": "redo"}, json=review(snap)).is_success
    assert len(client.calls) == 2


def test_replacement_while_provider_running_does_not_attach_old_evidence(client, monkeypatch):
    started, proceed = Event(), Event()

    async def delayed(instruction, payload):
        started.set()
        assert await asyncio.to_thread(proceed.wait, 5)
        return OUTPUT

    monkeypatch.setattr(app, "call_cloud_llm", delayed)
    snap = snapshot()
    client.post(SYNC, headers=OWNER, json=snap)
    with ThreadPoolExecutor(1) as pool:
        response = pool.submit(client.post, REVIEW, headers=OWNER, json=review(snap))
        assert started.wait(5)
        assert client.post(REVIEW, headers=OWNER, json=review(snap)).status_code == 409
        snap["records"][0]["answer"] = "Changed."
        assert client.post(SYNC, headers=OWNER, json=snap).is_success
        proceed.set()
        assert response.result(timeout=5).is_success
    assert not client.get(DETAIL, headers=OWNER).json()["reviews"]
    assert not client.get("/api/actions", headers=OWNER).json()["items"]


def test_bad_output_releases_reservation_without_task(client, monkeypatch):
    async def bad_result(instruction, payload):
        return {"model": "fake", "value": {**OUTPUT["value"], "actions": [
            {**OUTPUT["value"]["actions"][0], "quote": "not in source"}
        ]}}

    snap = snapshot()
    client.post(SYNC, headers=OWNER, json=snap)
    monkeypatch.setattr(app, "call_cloud_llm", bad_result)
    response = client.post(REVIEW, headers=OWNER, json=review(snap))
    assert response.status_code == 502
    status = client.get("/api/analyze/requests/" + response.headers["x-request-id"], headers=OWNER).json()
    assert status["state"] == "released" and status["remainingCredits"] == 5
    assert not client.get("/api/actions", headers=OWNER).json()["items"]
    assert not client.get(DETAIL, headers=OWNER).json()["reviews"]


@pytest.mark.parametrize("lang,invalid", [
    ("zh", EN_QUESTIONS),
    ("en", QUESTIONS),
    ("zh", {"value": {"questions": [{"stage": "新阶段", "prompt": "有哪些工具？"}]}, "model": "test"}),
])
def test_reject_unusable_matrix_stages_before_charging(client, monkeypatch, lang, invalid):
    async def wrong_stage(instruction, payload):
        return invalid

    monkeypatch.setattr(app, "call_cloud_llm", wrong_stage)
    response = client.post(MATRIX, headers=OWNER, json={"category": "CRM", "lang": lang})
    assert response.status_code == 502
    with db.get_conn() as conn:
        assert conn.execute("SELECT state FROM analysis_requests").fetchone()[0] == "released"
        assert conn.execute("SELECT credits FROM users WHERE id=1").fetchone()[0] == 5
        assert not conn.execute("SELECT 1 FROM credit_logs").fetchone()


@pytest.mark.parametrize("error,expected", [
    (httpx.ConnectTimeout, "released"), (httpx.PoolTimeout, "released"), (httpx.ConnectError, "released"),
    (httpx.ReadTimeout, "unknown"), (httpx.ReadError, "unknown"), (httpx.WriteTimeout, "unknown"),
    (httpx.WriteError, "unknown"), (httpx.RemoteProtocolError, "unknown"),
])
def test_legacy_transport_outcome_matches_hosted_jobs(client, monkeypatch, error, expected):
    monkeypatch.setattr(app, "call_cloud_llm", llm.call_cloud_llm)
    monkeypatch.setattr(llm, "_get_provider_config", lambda: ("test", "https://example.invalid", "test", "mock"))

    async def fail(*args, **kwargs):
        client.calls.append("attempt")
        raise error("simulated")

    monkeypatch.setattr(httpx.AsyncClient, "post", fail)
    body = {"category": "CRM", "requestId": "legacy"}
    res = client.post(MATRIX, headers=OWNER, json=body)
    assert res.status_code == (502 if expected == "released" else 504)
    assert res.headers["X-Analysis-State"] == expected
    status = client.get("/api/analyze/requests/legacy", headers=OWNER).json()
    assert (status["state"], status["remainingCredits"]) == (expected, 5 if expected == "released" else 4)
    assert client.post(MATRIX, headers=OWNER, json=body).status_code == 409
    assert len(client.calls) == 1
    retry = client.post(MATRIX, headers=OWNER, json=dict(body, requestId="retry"))
    assert retry.status_code == (502 if expected == "released" else 409)
    assert len(client.calls) == (2 if expected == "released" else 1)


def test_matrix_timeout_keeps_requested_language_and_joins_usage_by_request(client, monkeypatch):
    # Use the actual provider adapter, replacing only the network and credentials.
    monkeypatch.setattr(app, "call_cloud_llm", llm.call_cloud_llm)
    monkeypatch.setattr(llm, "_get_provider_config", lambda: ("test", "https://example.invalid", "test", "mock"))
    replies = iter([None, httpx.Response(200, json={
        "choices": [{"message": {"content": json.dumps(QUESTIONS["value"])}}]
    }), httpx.Response(200, json={"choices": []})])

    async def fake_post(self, url, headers, json):
        assert "matrix-" not in str(json) + str(headers)
        reply = next(replies)
        if reply is None:
            raise httpx.ReadTimeout("simulated")
        return reply

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    request = {"category": "private category", "requestId": "matrix-1", "lang": "en"}
    assert client.post(MATRIX, headers=OWNER, json=request).status_code == 504
    reconcile = "/api/admin/analysis-requests/1/matrix-1/reconcile"
    assert client.post(reconcile, headers=ADMIN, json={"outcome": "settled", "result": QUESTIONS}).status_code == 422
    assert client.post(reconcile, headers=ADMIN, json={"outcome": "settled", "result": EN_QUESTIONS}).is_success
    assert client.post(MATRIX, headers=OWNER, json=request).json()["remainingCredits"] == 4
    assert client.post(MATRIX, headers=OWNER, json={
        **request, "lang": "zh", "requestId": "matrix-2"
    }).json()["remainingCredits"] == 3
    assert client.post(MATRIX, headers=OWNER, json={**request, "requestId": "matrix-3"}).status_code == 502
    assert client.get("/api/analyze/requests/matrix-3", headers=OWNER).json()["remainingCredits"] == 3
    usage = client.get("/api/admin/llm/usage", headers=ADMIN)
    assert "private category" not in usage.text
    assert [(r["user_id"], r["request_id"], r["status"]) for r in usage.json()["recent"]] == [
        (1, "matrix-3", "bad_response"), (1, "matrix-2", "ok"), (1, "matrix-1", "timeout")
    ]


def test_log_migration_preserves_unlinked_usage(client):
    with telemetry.get_analytics_conn() as conn:
        conn.execute("DROP INDEX idx_llm_request")
        conn.execute("ALTER TABLE llm_usage_logs DROP COLUMN request_id")
        conn.execute("""INSERT INTO llm_usage_logs (user_id, ts, day, provider, model)
                        VALUES (1, 1, '1970-01-01', 'old', 'old')""")
    telemetry.init_analytics_db()
    telemetry.init_analytics_db()
    with telemetry.get_analytics_conn() as conn:
        row, = conn.execute("SELECT * FROM llm_usage_logs").fetchall()
        assert row["provider"] == "old" and row["request_id"] is None


@pytest.mark.parametrize("outcome", ["released", "settled"])
def test_timeout_keeps_hold_until_one_reconciliation(client, monkeypatch, outcome):
    async def timeout(instruction, payload):
        client.calls.append(payload)
        raise HTTPException(504, "Upstream LLM timeout")

    snap = snapshot()
    client.post(SYNC, headers=OWNER, json=snap)
    monkeypatch.setattr(app, "call_cloud_llm", timeout)
    assert client.post(REVIEW, headers=OWNER, json={**review(snap), "requestId": "timeout"}).status_code == 504
    for key in ("timeout", "new-id"):
        assert client.post(REVIEW, headers=OWNER, json={**review(snap), "requestId": key}).status_code == 409
    url = "/api/analyze/requests/timeout"
    pending = client.get(url, headers=OWNER).json()
    assert pending["state"] == "unknown" and pending["remainingCredits"] == 4
    reconcile = "/api/admin/analysis-requests/1/timeout/reconcile"
    payload = {"outcome": outcome, "result": OUTPUT if outcome == "settled" else None}
    assert client.post(reconcile, headers=OWNER, json=payload).status_code == 403
    for _ in range(2):
        assert client.post(reconcile, headers=ADMIN, json=payload).is_success
    final = client.get(url, headers=OWNER).json()
    assert final["state"] == outcome and len(client.calls) == 1
    assert final["remainingCredits"] == (4 if outcome == "settled" else 5)
    assert len(client.get("/api/actions", headers=OWNER).json()["items"]) == int(outcome == "settled")
    if outcome == "settled":
        assert final["value"] == OUTPUT["value"]


def test_interrupted_settlement_rolls_back_result_log_and_actions(client):
    snap = snapshot()
    client.post(SYNC, headers=OWNER, json=snap)
    with db.get_conn() as conn:
        conn.execute("""CREATE TRIGGER abort_actions BEFORE INSERT ON action_items
                        BEGIN SELECT RAISE(ABORT,'simulated failure'); END""")
    request = {**review(snap), "requestId": "interrupted"}
    assert client.post(REVIEW, headers=OWNER, json=request).status_code == 503
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM analysis_requests").fetchone()
        assert row["state"] == "unknown" and row["result_json"] is None
        assert conn.execute("SELECT COUNT(*) FROM action_items").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM credit_logs").fetchone()[0] == 0
        conn.execute("DROP TRIGGER abort_actions")
    assert client.post(REVIEW, headers=OWNER, json=request).status_code == 409
    queue = "/api/admin/analysis-requests"
    assert client.get(queue, headers=OWNER).status_code == 403
    pending = client.get(queue, headers=ADMIN)
    assert "Use Acme" not in pending.text
    item, = pending.json()["items"]
    assert item["requestId"] == "interrupted" and item["userId"] == 1
    assert not client.get(queue, headers=ADMIN, params={"after": item["id"]}).json()["items"]
    assert client.post(queue + "/1/interrupted/reconcile", headers=ADMIN,
                       json={"outcome": "settled", "result": OUTPUT}).is_success
    assert not client.get(queue, headers=ADMIN).json()["items"]
    assert client.post(REVIEW, headers=OWNER, json=request).json()["remainingCredits"] == 4
    assert len(client.calls) == len(client.get("/api/actions", headers=OWNER).json()["items"]) == 1


def test_timed_out_worker_is_not_retried_as_a_new_job(client):
    request = {"category": "CRM", "requestId": "lost"}
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET credits=credits-1 WHERE id=1")
        conn.execute("""
            INSERT INTO analysis_requests
            (user_id, request_id, legacy, feature, input_hash, points, price_version, state, created_at, updated_at)
            VALUES (1,'lost',0,'matrix',?,1,'cloud-v1','reserved',1,1)
        """, (app.analysis_requests._digest(["matrix", "zh", None, {"category": "CRM", "audience": "", "brand": "",
               "competitors": [], "stages": app.MATRIX_STAGES_ZH}]),))
    db.init_db()
    assert client.get("/api/analyze/requests/lost", headers=OWNER).json()["state"] == "unknown"
    assert client.post(MATRIX, headers=OWNER, json=request).status_code == 409
    assert client.post(MATRIX, headers=OWNER, json={"category": "CRM"}).status_code == 409
    assert not client.calls
    assert client.post("/api/admin/analysis-requests/1/lost/reconcile", headers=ADMIN,
                       json={"outcome": "released"}).json()["remainingCredits"] == 5
