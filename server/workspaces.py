"""Personal workspace access, independent desktop sessions and project consent."""
import hashlib
import json
import secrets
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field

import credit_ledger
from auth import SESSION_TTL_SECONDS, require_user
from billing import sync_user_plan_state
from db import get_conn
from release_controls import check_enabled, check_pilot, is_enabled, pilot_allowed
from workspace_schema import ensure_workspace

router = APIRouter()
api = APIRouter(prefix="/api/v1")
Id = Annotated[str, Field(min_length=1, max_length=160, pattern=r"^[A-Za-z0-9_.:-]+$")]
Label = Annotated[str, Field(min_length=1, max_length=200, pattern=r"\S")]
Positive = Annotated[int, Field(ge=1, le=2**53 - 1)]
Timestamp = Annotated[int, Field(ge=0, le=253402300799)]
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


def encode(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def sha(value: str):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def require_cloud_user(authorization: str | None = Header(default=None)) -> dict:
    """Desktop credentials deliberately do not grant access to legacy/admin APIs."""
    now = int(time.time())
    if not (authorization or "").startswith("Bearer bcl_device_"):
        user = require_user(authorization)
        with get_conn() as conn:
            workspace = ensure_workspace(conn, user["id"], now)
        return dict(user, workspaceId=workspace, deviceId=None)

    with get_conn() as conn:
        row = conn.execute("""
            SELECT u.id,u.email,u.credits,u.created_at,u.auth_provider,
                   d.id AS deviceId,w.id AS workspaceId
            FROM desktop_devices d JOIN workspaces w ON d.workspace_id=w.id
            JOIN users u ON u.id=w.owner_id
            WHERE d.token_hash=? AND d.expires_at>? AND d.revoked_at IS NULL
        """, (sha(authorization.removeprefix("Bearer ").strip()), now)).fetchone()
        if not row:
            raise HTTPException(401, "Device expired or revoked")
        plan, expires = sync_user_plan_state(conn, row["id"], now=now)
        balance = credit_ledger.balance(conn, row["id"], now)
        return dict(row, plan=plan, plan_expires_at=expires, credits=balance["available"],
                    balance=balance, is_admin=False)


def require_desktop_user(user: dict = Depends(require_cloud_user)) -> dict:
    if not user["deviceId"]:
        raise HTTPException(403, "Only a linked desktop device can write evidence")
    return user


@contextmanager
def mutation(user, capability=None):
    # Check revoked devices and paid rights again under the same lock as the write.
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        now = int(time.time())
        if user["deviceId"] and not conn.execute("""
            SELECT 1 FROM desktop_devices WHERE id=? AND workspace_id=?
            AND revoked_at IS NULL AND expires_at>?
        """, (user["deviceId"], user["workspaceId"], now)).fetchone():
            raise HTTPException(401, "Device expired or revoked")
        if capability:
            check_enabled(capability)
            check_pilot(conn, user["id"])
            if sync_user_plan_state(conn, user["id"], now=now)[0] != "pro":
                raise HTTPException(402, "Active subscription required")
        yield conn


class DeviceRequest(Payload):
    deviceName: Label


class DeviceExchange(Payload):
    id: Id
    secret: Annotated[str, Field(min_length=1, max_length=128)]


@router.get("/device")
def device_confirmation():
    return FileResponse(Path(__file__).parent / "templates" / "device.html", headers={
        "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    })


@api.post("/devices/bindings")
def request_device(body: DeviceRequest, authorization: str | None = Header(default=None)):
    # Email verification provides a short hand-off via an existing web session.
    # Anonymous requests require explicit confirmation in a signed-in browser.
    user = require_user(authorization) if authorization is not None else None
    now = int(time.time())
    ticket, secret, code = secrets.token_urlsafe(24), secrets.token_urlsafe(32), secrets.token_hex(3).upper()
    with get_conn() as conn:
        conn.execute("DELETE FROM device_bindings WHERE expires_at<=?", (now,))
        conn.execute("""INSERT INTO device_bindings(id,name,secret_hash,confirmation_code,owner_id,expires_at)
            VALUES(?,?,?,?,?,?)""", (ticket, body.deviceName, sha(secret), code, user and user["id"], now + 600))
    return dict(id=ticket, secret=secret, code=code, verificationUrl="/device?id=" + ticket, expiresAt=now + 600)


@api.get("/devices/bindings/{ticket}")
def inspect_device(ticket: Id, user: dict = Depends(require_user)):
    with get_conn() as conn:
        row = conn.execute("""SELECT name,confirmation_code,expires_at FROM device_bindings
            WHERE id=? AND expires_at>? AND owner_id IS NULL AND used_at IS NULL""",
                           (ticket, int(time.time()))).fetchone()
    if not row:
        raise HTTPException(404, "Invalid or expired ticket")
    return dict(deviceName=row["name"], email=user["email"], code=row["confirmation_code"], expiresAt=row["expires_at"])


@api.post("/devices/bindings/{ticket}/confirm")
def confirm_device(ticket: Id, user: dict = Depends(require_user)):
    with get_conn() as conn:
        updated = conn.execute("""UPDATE device_bindings SET owner_id=?
            WHERE id=? AND expires_at>? AND owner_id IS NULL AND used_at IS NULL""",
                               (user["id"], ticket, int(time.time()))).rowcount
        if not updated:
            raise HTTPException(409, "Invalid, expired or already confirmed ticket")
    return {"ok": True}


@api.post("/devices/exchange")
def exchange_device(body: DeviceExchange):
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        now = int(time.time())
        row = conn.execute("""SELECT * FROM device_bindings
            WHERE id=? AND secret_hash=? AND expires_at>? AND used_at IS NULL""",
                           (body.id, sha(body.secret), now)).fetchone()
        if not row:
            raise HTTPException(401, "Invalid, expired or redeemed ticket")
        if not row["owner_id"]:
            return JSONResponse({"pending": True}, status_code=202)
        workspace = ensure_workspace(conn, row["owner_id"], now)
        token, device = "bcl_device_" + secrets.token_urlsafe(32), secrets.token_hex(16)
        conn.execute("UPDATE device_bindings SET used_at=? WHERE id=?", (now, body.id))
        conn.execute("""INSERT INTO desktop_devices(id,workspace_id,name,token_hash,created_at,expires_at)
            VALUES(?,?,?,?,?,?)""", (device, workspace, row["name"], sha(token), now, now + SESSION_TTL_SECONDS))
    return dict(deviceId=device, token=token, workspaceId=workspace)


@api.delete("/devices/{device}")
def revoke_device(device: Id, user: dict = Depends(require_cloud_user)):
    if user["deviceId"] and device != user["deviceId"]:
        raise HTTPException(403, "Use a web session to revoke another device")
    with mutation(user) as conn:
        if not conn.execute("""UPDATE desktop_devices SET revoked_at=coalesce(revoked_at,?)
                WHERE id=? AND workspace_id=?""", (int(time.time()), device, user["workspaceId"])).rowcount:
            raise HTTPException(404, "Device not found")
    return {"ok": True}


class BindProject(Payload):
    localProjectId: Id
    brandId: Positive | None = None
    name: Label
    aliases: list[Label] = Field(default_factory=list, max_length=100)
    ownedDomains: list[Label] = Field(default_factory=list, max_length=100)
    competitors: list[Label] = Field(default_factory=list, max_length=100)
    includeAnswers: bool = False
    includeCitations: bool = False
    includeSearch: bool = False
    includePublications: bool = False


def binding_details(row):
    profile = json.loads(row["profile_json"])
    return dict(bindingId=row["id"], bindingVersion=row["version"], brandId=row["brand_id"],
                workspaceId=row["workspace_id"], localProjectId=row["local_id"], name=profile["name"],
                includeSearch=bool(row["include_search"]), includePublications=bool(row["include_publications"]),
                includeAnswers=profile["includeAnswers"], includeCitations=profile["includeCitations"])


def owned_brand(conn, user, brand_id):
    # Existing profiles are available only by an explicit ID. A new desktop
    # project must never replace the extension's default profile or free history.
    result = conn.execute("SELECT * FROM desktop_brands WHERE id=? AND workspace_id=?",
                          (brand_id, user["workspaceId"])).fetchone()
    if result:
        return result
    return conn.execute("SELECT * FROM brands WHERE id=? AND user_id=?", (brand_id, user["id"])).fetchone()


@api.get("/entitlements")
def entitlements(user: dict = Depends(require_cloud_user)):
    workspace = user["workspaceId"]
    with get_conn() as conn:
        brands = [dict(row) for row in conn.execute("""SELECT id,name FROM (
            SELECT id,name,updated_at AS stamp FROM brands WHERE user_id=?
            UNION ALL SELECT id,name,created_at FROM desktop_brands WHERE workspace_id=?
            ) ORDER BY stamp DESC,id DESC""", (user["id"], workspace))]
        devices = [dict(row) for row in conn.execute("""SELECT id,name,created_at AS createdAt,expires_at AS expiresAt
            FROM desktop_devices WHERE workspace_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC""",
                                                   (workspace, int(time.time())))]
        bindings = [binding_details(row) for row in conn.execute(
            "SELECT * FROM project_bindings WHERE workspace_id=? AND revoked_at IS NULL", (workspace,))]
        # sync_user_plan_state already selected the effective paid period. A
        # canceled older subscription must not label a renewal as canceled.
        subscription = conn.execute("""SELECT cancel_at_period_end FROM subscriptions
            WHERE user_id=? AND current_period_end=? AND status IN ('active','trialing','canceled')
            LIMIT 1""", (user["id"], user["plan_expires_at"])).fetchone()
        paid = user["plan"] == "pro" and pilot_allowed(conn, user["id"])
    return dict(workspaceId=workspace, userId=user["id"], deviceId=user["deviceId"], email=user["email"],
                plan=user["plan"], planExpiresAt=user["plan_expires_at"], credits=user["credits"],
                balance=user["balance"],
                cancelAtPeriodEnd=bool(subscription and subscription["cancel_at_period_end"]),
                canSync=paid and is_enabled("writes"), canPublish=paid and is_enabled("sharing"),
                devices=devices, bindings=bindings, brands=brands)


@api.post("/projects/bind")
def bind_project(body: BindProject, user: dict = Depends(require_desktop_user)):
    workspace = user["workspaceId"]
    with mutation(user, "writes") as conn:
        last = conn.execute("""SELECT * FROM project_bindings WHERE workspace_id=? AND local_id=?
            ORDER BY version DESC LIMIT 1""", (workspace, body.localProjectId)).fetchone()
        profile = encode(body.model_dump(exclude={"localProjectId", "brandId"}))
        if last and not last["revoked_at"]:
            if last["profile_json"] == profile and (not body.brandId or body.brandId == last["brand_id"]):
                return binding_details(last)
            raise HTTPException(409, "Unbind this project before changing its cloud brand or upload scope")
        now = int(time.time())
        brand = body.brandId
        if brand is not None:
            if not owned_brand(conn, user, brand):
                raise HTTPException(404, "Brand not found")
        else:
            # Use the high range of JavaScript-safe integers, disjoint from
            # SQLite's sequential Chrome profile ids. Never merge by name.
            brand = conn.execute("""SELECT max(4503599627370495,coalesce(max(id),0))+1
                FROM desktop_brands""").fetchone()[0]
            conn.execute("INSERT INTO desktop_brands(id,workspace_id,name,created_at) VALUES(?,?,?,?)",
                         (brand, workspace, body.name, now))
        binding = secrets.token_hex(16)
        conn.execute("""INSERT INTO project_bindings(id,workspace_id,local_id,brand_id,version,profile_json,
            include_search,include_publications,created_at) VALUES(?,?,?,?,?,?,?,?,?)""",
                     (binding, workspace, body.localProjectId, brand, 1 + (last["version"] if last else 0),
                      profile, body.includeSearch, body.includePublications, now))
        return binding_details(conn.execute("SELECT * FROM project_bindings WHERE id=?", (binding,)).fetchone())


@api.delete("/projects/bindings/{binding}")
def unbind_project(binding: Id, user: dict = Depends(require_cloud_user)):
    with mutation(user) as conn:
        if not conn.execute("""UPDATE project_bindings SET revoked_at=coalesce(revoked_at,?)
                WHERE workspace_id=? AND id=?""", (int(time.time()), user["workspaceId"], binding)).rowcount:
            raise HTTPException(404, "Binding not found")
        conn.execute("DELETE FROM run_chunks WHERE workspace_id=? AND binding_id=?", (user["workspaceId"], binding))
    return {"ok": True}


router.include_router(api)
