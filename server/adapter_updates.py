"""Serve pre-signed declarative adapter updates. Signing keys never reach the web process."""
import base64
import binascii
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import time

from cryptography.hazmat.primitives.serialization import load_pem_public_key
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from workspaces import mutation, require_cloud_user

router = APIRouter(prefix="/api/v1/adapters")
VERSION = re.compile(r"[0-9]{4}(?:\.[0-9]{1,6}){3}")
PLATFORMS = {"doubao", "deepseek", "yuanbao", "kimi", "chatgpt", "perplexity"}


def _sha(value):
    return hashlib.sha256(value).hexdigest()


def _schema(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS adapter_grants (
        ticket_hash TEXT PRIMARY KEY, workspace TEXT NOT NULL, device TEXT, digest TEXT NOT NULL,
        expires_at INTEGER NOT NULL)""")
    conn.execute("""CREATE TABLE IF NOT EXISTS adapter_withdrawals (
        version TEXT PRIMARY KEY, withdrawn_at INTEGER NOT NULL)""")
    now = int(time.time())
    conn.execute("DELETE FROM adapter_grants WHERE expires_at<=?", (now,))
    for v in os.getenv("BCL_ADAPTER_WITHDRAWN", "").split(","):
        if VERSION.fullmatch(v.strip()):
            conn.execute("INSERT OR IGNORE INTO adapter_withdrawals VALUES (?,?)", (v.strip(), now))
    return [r[0] for r in conn.execute("SELECT version FROM adapter_withdrawals")]


def _release(workspace):
    name = os.getenv("BCL_ADAPTER_RELEASE")
    if not name:
        return None
    try:
        percent = int(os.getenv("BCL_ADAPTER_ROLLOUT", "0"))
        if not 0 <= percent <= 100:
            raise ValueError()
        if int(_sha(workspace.encode())[:8], 16) % 100 >= percent:
            return None
        with Path(name).open("rb") as f:
            raw = f.read(200001)
        if len(raw) > 200000:
            raise ValueError()
        envelope = json.loads(raw)
        key = load_pem_public_key(Path(os.environ["BCL_ADAPTER_PUBLIC_KEY"]).read_bytes())
        if not isinstance(key, Ed25519PublicKey):
            raise ValueError()
        blob = base64.b64decode(envelope["payload"], validate=True)
        key.verify(base64.b64decode(envelope["signature"], validate=True), blob)
        data = json.loads(blob)
        if (len(blob) > 131072 or not isinstance(data, dict) or set(data) != {"version", "platforms"}
                or not VERSION.fullmatch(data["version"]) or not isinstance(data["platforms"], dict)
                or not data["platforms"] or not set(data["platforms"]) <= PLATFORMS
                or any(not isinstance(v, dict) or not v for v in data["platforms"].values())):
            raise ValueError()
        return data, _sha(blob), {k: envelope[k] for k in ("payload", "signature")}
    except (KeyError, ValueError, TypeError, binascii.Error, InvalidSignature, UnsupportedAlgorithm,
            RecursionError, OSError) as exc:
        raise HTTPException(503, "Adapter release unavailable") from exc


def _json(data):
    return JSONResponse(data, headers={"Cache-Control": "no-store"})


@router.get("/manifest")
def manifest(platform: str = "all", version: str = "", clientVersion: str = "", user=Depends(require_cloud_user)):
    if platform != "all" and platform not in PLATFORMS:
        raise HTTPException(422, "Unknown platform")
    if version and not VERSION.fullmatch(version):
        raise HTTPException(422, "Unknown adapter version")
    if clientVersion and not re.fullmatch(r"\d+\.\d+\.\d+([-+][\w.-]+)?", clientVersion):
        raise HTTPException(422, "Unknown client version")
    with mutation(user, "writes") as conn:
        withdrawn = _schema(conn)
        result = {"withdrawn": withdrawn}
        try:
            release = _release(user["workspaceId"])
        except HTTPException:
            # A malformed replacement must not keep clients on a withdrawn release.
            if withdrawn:
                return _json(result)
            raise
        if release:
            data, digest, _ = release
            # The version in a full manifest can represent a partial update.
            newer = not version or tuple(map(int, version.split("."))) < tuple(map(int, data["version"].split(".")))
            if (data["version"] not in withdrawn and newer
                    and (platform == "all" or platform in data["platforms"])):
                ticket = secrets.token_urlsafe(32)
                expires = int(time.time()) + 120
                conn.execute("INSERT INTO adapter_grants VALUES(?,?,?,?,?)",
                             (_sha(ticket.encode()), user["workspaceId"], user["deviceId"], digest, expires))
                result.update(ticket=ticket, expiresAt=expires, version=data["version"], sha256=digest,
                              platforms=sorted(data["platforms"]))
        return _json(result)


class Grant(BaseModel):
    ticket: str = Field(min_length=16, max_length=128)


@router.post("/download")
def download(body: Grant, user=Depends(require_cloud_user)):
    with mutation(user, "writes") as conn:
        withdrawn = _schema(conn)
        digest = _sha(body.ticket.encode())
        allowed = conn.execute("""SELECT digest FROM adapter_grants WHERE ticket_hash=? AND workspace=?
             AND device IS ? AND expires_at>?""", (digest, user["workspaceId"], user["deviceId"], int(time.time()))).fetchone()
        if not allowed:
            return _json_error()
        conn.execute("DELETE FROM adapter_grants WHERE ticket_hash=?", (digest,))
        try:
            release = _release(user["workspaceId"])
        except HTTPException:
            # Persist the withdrawal and burn the grant even if release files changed.
            return _json_error()
        if not release or release[1] != allowed[0] or release[0]["version"] in withdrawn:
            return _json_error()
        return _json(release[2])


def _json_error():
    return JSONResponse({"detail": "Adapter grant unavailable"}, status_code=404, headers={"Cache-Control": "no-store"})

