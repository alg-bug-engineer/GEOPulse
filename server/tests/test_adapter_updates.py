"""S4 B41. Test-only Ed25519 keys are generated in memory per case."""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import sys
import time

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
import db

MANIFEST = "/api/v1/adapters/manifest"
DOWNLOAD = "/api/v1/adapters/download"
VERSION = "2026.12.13.2"
A = {"Authorization": "Bearer a"}
B = {"Authorization": "Bearer b"}
PATCH = {"doubao": {"inputSelectors": ["textarea.message"]}}


def sign(release, key, version=VERSION, platforms=PATCH):
    raw = json.dumps({"version": version, "platforms": platforms}, separators=(",", ":")).encode()
    envelope = {"payload": base64.b64encode(raw).decode(), "signature": base64.b64encode(key.sign(raw)).decode()}
    release.write_text(json.dumps(envelope))
    return envelope


@pytest.fixture
def client(tmp_path, monkeypatch):
    key = Ed25519PrivateKey.generate()
    public = tmp_path / "verification.pem"
    public.write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM,
                                                    serialization.PublicFormat.SubjectPublicKeyInfo))
    release = tmp_path / "release.json"
    sign(release, key)
    for name, value in dict(BCL_DB_PATH=tmp_path / "api.db", BCL_ANALYTICS_DB_PATH=tmp_path / "analytics.db",
                            BCL_SECRET_DIR=tmp_path / "keys", BCL_ADAPTER_RELEASE=release,
                            BCL_ADAPTER_PUBLIC_KEY=public, BCL_ADAPTER_ROLLOUT=100,
                            BCL_ADAPTER_WITHDRAWN="", BCL_PAUSE_WRITES=0, BCL_PILOT_ONLY=0).items():
        monkeypatch.setenv(name, str(value))
    with TestClient(app.app) as c:
        now = int(time.time())
        with db.get_conn() as conn:
            for uid, token in enumerate("ab", 1):
                conn.execute("""INSERT INTO users (id,email,created_at,plan,plan_expires_at)
                             VALUES(?,?,?,'pro',?)""", (uid, token + "@example.org", now, now + 1800))
                conn.execute("INSERT INTO sessions VALUES(?,?,?,?)", (token, uid, now, now + 1800))
        c.key, c.release = key, release
        yield c


def manifest(client, headers=A, **params):
    response = client.get(MANIFEST, headers=headers, params=params)
    assert response.status_code == 200, response.text
    assert "no-store" in response.headers["Cache-Control"]
    return response.json()


def device(client):
    request = client.post("/api/v1/devices/bindings", json={"deviceName": "Laptop"}, headers=A).json()
    session = client.post("/api/v1/devices/exchange", json=dict(id=request["id"], secret=request["secret"])).json()
    return {"Authorization": "Bearer " + session["token"]}, session["deviceId"]


def download(client, ticket, headers=A):
    return client.post(DOWNLOAD, headers=headers, json={"ticket": ticket})


def test_manifest_authenticated_paid_and_legacy_compatibility(client, monkeypatch):
    assert client.get(MANIFEST).status_code == 401
    legacy = client.get("/api/extension/adapters")
    assert legacy.status_code == 200 and legacy.json()["adapters"]["doubao"] == {}
    for params in [dict(platform="missing"), dict(version="bad"), dict(clientVersion="bad")]:
        assert client.get(MANIFEST, headers=A, params=params).status_code == 422
    ticket = manifest(client)["ticket"]
    monkeypatch.setenv("BCL_PILOT_ONLY", "1")
    assert client.get(MANIFEST, headers=A).status_code == 403
    monkeypatch.setenv("BCL_PILOT_ONLY", "0")
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET plan_expires_at=1 WHERE id=1")
    assert client.get(MANIFEST, headers=A).status_code == 402
    assert download(client, ticket).status_code == 402
    assert client.get("/api/extension/adapters").json() == legacy.json()


def test_rollout_is_stable_per_workspace_and_updates_are_forward_only(client, monkeypatch):
    workspace = client.get("/api/v1/entitlements", headers=A).json()["workspaceId"]
    bucket = int(hashlib.sha256(workspace.encode()).hexdigest()[:8], 16) % 100
    other_device, _ = device(client)
    for percent, eligible in [(0, False), (bucket, False), (bucket + 1, True), (100, True)]:
        monkeypatch.setenv("BCL_ADAPTER_ROLLOUT", str(percent))
        for headers in (A, other_device):
            assert ("ticket" in manifest(client, headers)) == eligible
    for version in (VERSION, "2026.12.13.12", "2027.1.1.1"):
        assert "ticket" not in manifest(client, version=version)
    assert "ticket" not in manifest(client, platform="deepseek")
    offered = manifest(client, platform="doubao", clientVersion="1.5.0-rc.1", version="2026.12.13.1")
    assert offered["platforms"] == ["doubao"] and offered["version"] == VERSION
    monkeypatch.setenv("BCL_ADAPTER_ROLLOUT", "0")
    assert download(client, offered["ticket"]).status_code == 404
    monkeypatch.setenv("BCL_ADAPTER_ROLLOUT", "101")
    assert client.get(MANIFEST, headers=A).status_code == 503


def test_signature_digest_device_scope_and_single_use(client):
    first, _ = device(client)
    second, _ = device(client)
    offered = manifest(client, first)
    ticket = offered["ticket"]
    assert 0 < offered["expiresAt"] - time.time() <= 120
    with db.get_conn() as conn:
        assert conn.execute("SELECT ticket_hash FROM adapter_grants").fetchone()[0] == hashlib.sha256(ticket.encode()).hexdigest()
    for wrong in (B, A, second):
        assert download(client, ticket, wrong).status_code == 404
    with ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(lambda _: download(client, ticket, first), range(2)))
    assert sorted(r.status_code for r in responses) == [200, 404]
    response = next(r for r in responses if r.status_code == 200)
    assert response.headers["Cache-Control"] == "no-store"
    envelope = response.json()
    assert set(envelope) == {"payload", "signature"}
    raw = base64.b64decode(envelope["payload"])
    assert hashlib.sha256(raw).hexdigest() == offered["sha256"]
    client.key.public_key().verify(base64.b64decode(envelope["signature"]), raw)
    assert json.loads(raw)["platforms"] == PATCH


def test_expired_replaced_and_revoked_grants(client):
    old = manifest(client)["ticket"]
    with db.get_conn() as conn:
        conn.execute("UPDATE adapter_grants SET expires_at=0")
    assert download(client, old).status_code == 404
    ticket = manifest(client)["ticket"]
    sign(client.release, client.key, platforms={"deepseek": {"messageSelectors": ["main"]}})
    assert download(client, ticket).status_code == 404
    first, device_id = device(client)
    revoked = manifest(client, first)["ticket"]
    assert client.delete("/api/v1/devices/" + device_id, headers=A).status_code == 200
    assert download(client, revoked, first).status_code == 401


def test_invalid_signature_inconsistent_or_oversized_release(client):
    valid = sign(client.release, client.key)
    for update in [dict(payload="%%%"), dict(signature=""), dict(payload=base64.b64encode(b"{}").decode())]:
        client.release.write_text(json.dumps(dict(valid, **update)))
        assert client.get(MANIFEST, headers=A).status_code == 503
    sign(client.release, Ed25519PrivateKey.generate())
    assert client.get(MANIFEST, headers=A).status_code == 503
    for platforms in ({}, {"unknown": PATCH}, {"deepseek": []}, {"doubao": {}}, {"doubao": {"p": "x" * 131072}}):
        sign(client.release, client.key, platforms=platforms)
        assert client.get(MANIFEST, headers=A).status_code == 503
    client.release.write_text(json.dumps(valid) + " " * 200001)
    assert client.get(MANIFEST, headers=A).status_code == 503


def test_withdrawal_survives_malformed_replacement_and_restart(client, monkeypatch):
    ticket = manifest(client)["ticket"]
    monkeypatch.setenv("BCL_ADAPTER_WITHDRAWN", VERSION + ",bad")
    client.release.write_text("malformed")
    assert manifest(client) == {"withdrawn": [VERSION]}
    monkeypatch.delenv("BCL_ADAPTER_WITHDRAWN")
    sign(client.release, client.key)
    db.init_db()
    assert download(client, ticket).status_code == 404
    assert manifest(client) == {"withdrawn": [VERSION]}
    sign(client.release, client.key, version="2026.12.13.3")
    fresh = manifest(client)
    assert fresh["withdrawn"] == [VERSION] and fresh["version"] == "2026.12.13.3"
    assert download(client, fresh["ticket"]).status_code == 200
