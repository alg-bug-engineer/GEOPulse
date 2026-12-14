import os
import secrets
import smtplib
import time
from email.message import EmailMessage
from urllib.parse import urlencode

import httpx
from fastapi import Depends, Header, HTTPException

import credit_ledger
from billing import sync_user_plan_state
from db import get_conn
from workspace_schema import ensure_workspace

DISPOSABLE_DOMAINS = {
    "mailinator.com",
    "guerrillamail.com",
    "10minutemail.com",
    "temp-mail.org",
    "yopmail.com",
    "tempmail.com",
    "trashmail.com",
    "sharklasers.com",
}

SESSION_TTL_SECONDS = 30 * 24 * 3600
CODE_TTL_SECONDS = 10 * 60
EMAIL_CODE_COOLDOWN_SECONDS = 60
MAX_CODE_ATTEMPTS = 5
OAUTH_STATE_TTL_SECONDS = 10 * 60


def normalize_email(email: str) -> str:
    cleaned = (email or "").strip().lower()
    if "@" not in cleaned or "." not in cleaned.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Invalid email address")
    domain = cleaned.split("@")[-1]
    if domain in DISPOSABLE_DOMAINS:
        raise HTTPException(status_code=400, detail="Disposable email addresses are not supported")
    return cleaned


def is_admin_email(email: str) -> bool:
    raw = os.getenv("ADMIN_EMAILS", "zhangqilai682@gmail.com")
    allowed = {item.strip().lower() for item in raw.split(",") if item.strip()}
    return (email or "").strip().lower() in allowed


def is_google_oauth_configured() -> bool:
    return bool(os.getenv("GOOGLE_CLIENT_ID", "").strip() and os.getenv("GOOGLE_CLIENT_SECRET", "").strip())


def sanitize_next_path(next_path: str | None) -> str:
    candidate = (next_path or "").strip()
    if not candidate.startswith("/") or candidate.startswith("//"):
        return "/app"
    return candidate


def cleanup_expired_auth_records(conn, now: int | None = None) -> None:
    now = now or int(time.time())
    conn.execute("DELETE FROM auth_codes WHERE expires_at < ? OR (used = 1 AND expires_at < ?)", (now - 86400, now))
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
    conn.execute("DELETE FROM oauth_states WHERE expires_at < ?", (now,))


def _send_via_smtp(email: str, code: str) -> bool:
    host = os.getenv("SMTP_HOST", "").strip()
    user = os.getenv("SMTP_USER", "").strip()
    password = os.getenv("SMTP_PASS", "").strip()
    if not host or not user or not password:
        return False

    port = int(os.getenv("SMTP_PORT", "465"))
    sender = os.getenv("SMTP_FROM", user)
    msg = EmailMessage()
    msg["Subject"] = f"BrandCiteLab Verification Code: {code}"
    msg["From"] = sender
    msg["To"] = email
    msg.set_content(
        f"Your BrandCiteLab verification code is: {code}\n"
        f"It expires in 10 minutes.\n\n"
        f"您的 BrandCiteLab 登录验证码为：{code}（10 分钟内有效）。"
    )
    with smtplib.SMTP_SSL(host, port, timeout=10) as smtp:
        smtp.login(user, password)
        smtp.send_message(msg)
    return True


async def send_login_email_async(email: str, code: str) -> tuple[bool, str]:
    resend_key = os.getenv("RESEND_API_KEY", "").strip()
    if resend_key:
        sender = os.getenv("RESEND_FROM", "BrandCiteLab <noreply@brandcitelab.com>").strip()
        html = (
            "<div style='font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:10px;'>"
            "<h2 style='margin:0 0 12px;color:#111827;'>BrandCiteLab 登录验证码</h2>"
            "<p style='color:#4b5563;font-size:14px;'>请使用以下 6 位验证码登录 BrandCiteLab 云空间（10 分钟内有效）：</p>"
            f"<div style='font-size:32px;font-weight:700;letter-spacing:6px;color:#4f6bff;padding:16px;background:#f5f7ff;border-radius:8px;text-align:center;margin:16px 0;'>{code}</div>"
            f"<p style='color:#6b7280;font-size:12.5px;'>Your BrandCiteLab verification code is <b>{code}</b> (valid for 10 minutes). If you didn't request this, you can safely ignore this email.</p>"
            "</div>"
        )
        text = (
            f"您的 BrandCiteLab 登录验证码为：{code}（10 分钟内有效）。\n"
            f"Your BrandCiteLab verification code is: {code} (valid for 10 minutes)."
        )
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                resp = await client.post(
                    "https://api.resend.com/emails",
                    headers={
                        "Authorization": f"Bearer {resend_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "from": sender,
                        "to": [email],
                        "subject": f"BrandCiteLab Verification Code: {code}",
                        "html": html,
                        "text": text,
                    },
                )
            if 200 <= resp.status_code < 300:
                return True, "resend"
            return False, f"resend_{resp.status_code}"
        except httpx.HTTPError:
            return False, "resend_network_error"

    try:
        if _send_via_smtp(email, code):
            return True, "smtp"
    except Exception:
        return False, "smtp_error"
    return False, "unconfigured"


async def create_verification_code(email: str, client_ip: str) -> tuple[str, bool, str]:
    now = int(time.time())
    code = f"{secrets.randbelow(900000) + 100000}"
    with get_conn() as conn:
        cleanup_expired_auth_records(conn, now)
        latest = conn.execute(
            "SELECT created_at FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1",
            (email,),
        ).fetchone()
        if latest and latest["created_at"] and (now - latest["created_at"] < EMAIL_CODE_COOLDOWN_SECONDS):
            wait_sec = EMAIL_CODE_COOLDOWN_SECONDS - (now - latest["created_at"])
            raise HTTPException(
                status_code=429,
                detail=f"Please wait {wait_sec}s before requesting another verification code",
            )

        recent_count = conn.execute(
            "SELECT COUNT(*) FROM auth_codes WHERE request_ip = ? AND created_at > ?",
            (client_ip, now - 3600),
        ).fetchone()[0]
        if recent_count >= 25:
            raise HTTPException(status_code=429, detail="Too many code requests, please try later")

        conn.execute(
            "INSERT INTO auth_codes (email, code, expires_at, request_ip, created_at, attempts) VALUES (?, ?, ?, ?, ?, 0)",
            (email, code, now + CODE_TTL_SECONDS, client_ip, now),
        )

    sent, provider = await send_login_email_async(email, code)
    return code, sent, provider


def _issue_session_for_user(conn, user_row, now: int) -> dict:
    token = "bcl_" + secrets.token_urlsafe(32)
    conn.execute(
        "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        (token, user_row["id"], now, now + SESSION_TTL_SECONDS),
    )
    plan, expires_at = sync_user_plan_state(conn, user_row["id"], now=now)
    return {
        "token": token,
        "user": {
            "id": user_row["id"],
            "email": user_row["email"],
            "plan": plan,
            "credits": credit_ledger.balance(conn, user_row["id"], now)["available"],
            "planExpiresAt": expires_at,
            "isAdmin": is_admin_email(user_row["email"]),
            "authProvider": user_row["auth_provider"] or "email",
        },
    }


def _create_new_user(conn, email: str, client_ip: str, now: int, auth_provider: str = "email", google_sub: str | None = None):
    ip_signups = conn.execute(
        "SELECT COUNT(*) FROM users WHERE signup_ip = ? AND created_at > ?",
        (client_ip, now - 24 * 3600),
    ).fetchone()[0]
    if ip_signups >= 5:
        raise HTTPException(status_code=429, detail="Daily free registration limit reached for this IP")

    conn.execute(
        "INSERT INTO users (email, plan, credits, created_at, signup_ip, google_sub, auth_provider) "
        "VALUES (?, 'free', 0, ?, ?, ?, ?)",
        (email, now, client_ip, google_sub, auth_provider),
    )
    user = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    credit_ledger.grant(conn, user["id"], "trial", "welcome", 5, "Welcome bonus (5 free cloud AI credits)", now)
    ensure_workspace(conn, user["id"], now)
    return conn.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()


def verify_code_and_login(email: str, code: str, client_ip: str) -> dict:
    now = int(time.time())
    submitted = (code or "").strip()
    error_detail: str | None = None
    result: dict | None = None
    with get_conn() as conn:
        latest = conn.execute(
            """
            SELECT id, code, attempts
            FROM auth_codes
            WHERE email = ? AND used = 0 AND expires_at >= ?
            ORDER BY id DESC LIMIT 1
            """,
            (email, now),
        ).fetchone()
        if not latest:
            error_detail = "Invalid or expired verification code"
        elif latest["code"] != submitted:
            next_attempts = int(latest["attempts"] or 0) + 1
            if next_attempts >= MAX_CODE_ATTEMPTS:
                conn.execute(
                    "UPDATE auth_codes SET attempts = ?, used = 1 WHERE id = ?",
                    (next_attempts, latest["id"]),
                )
                error_detail = "Verification code invalidated after too many failed attempts. Please request a new code."
            else:
                conn.execute("UPDATE auth_codes SET attempts = ? WHERE id = ?", (next_attempts, latest["id"]))
                error_detail = "Invalid or expired verification code"
        else:
            conn.execute("UPDATE auth_codes SET used = 1 WHERE id = ?", (latest["id"],))
            user = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            if not user:
                user = _create_new_user(conn, email, client_ip, now, auth_provider="email")
            result = _issue_session_for_user(conn, user, now)

    if error_detail:
        raise HTTPException(status_code=400, detail=error_detail)
    return result


def build_google_auth_url(next_path: str = "/app") -> str:
    client_id = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    if not client_id:
        raise HTTPException(status_code=503, detail="Google OAuth is not configured yet")
    site_base = os.getenv("SITE_BASE_URL", "https://brandcitelab.com").rstrip("/")
    redirect_uri = f"{site_base}/api/auth/google/callback"
    state = secrets.token_urlsafe(24)
    now = int(time.time())
    safe_next = sanitize_next_path(next_path)
    with get_conn() as conn:
        cleanup_expired_auth_records(conn, now)
        conn.execute(
            "INSERT INTO oauth_states (state, provider, next_path, created_at, expires_at) VALUES (?, 'google', ?, ?, ?)",
            (state, safe_next, now, now + OAUTH_STATE_TTL_SECONDS),
        )
    params = urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "prompt": "select_account",
        }
    )
    return f"https://accounts.google.com/o/oauth2/v2/auth?{params}"


async def exchange_google_callback(code: str, state: str, client_ip: str) -> dict:
    client_id = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    client_secret = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
    if not client_id or not client_secret:
        raise HTTPException(status_code=503, detail="Google OAuth is not configured yet")

    now = int(time.time())
    with get_conn() as conn:
        row = conn.execute(
            "SELECT next_path FROM oauth_states WHERE state = ? AND provider = 'google' AND expires_at >= ?",
            (state, now),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=400, detail="Invalid or expired Google OAuth state")
        next_path = row["next_path"]
        conn.execute("DELETE FROM oauth_states WHERE state = ?", (state,))

    site_base = os.getenv("SITE_BASE_URL", "https://brandcitelab.com").rstrip("/")
    redirect_uri = f"{site_base}/api/auth/google/callback"

    async with httpx.AsyncClient(timeout=15.0) as client:
        token_resp = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        if token_resp.status_code >= 400:
            raise HTTPException(status_code=400, detail="Failed to exchange Google authorization code")
        access_token = token_resp.json().get("access_token")
        if not access_token:
            raise HTTPException(status_code=400, detail="Google response missing access_token")

        info_resp = await client.get(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if info_resp.status_code >= 400:
            raise HTTPException(status_code=400, detail="Failed to fetch Google user profile")
        profile = info_resp.json()

    if not profile.get("email") or not profile.get("email_verified"):
        raise HTTPException(status_code=400, detail="Google account email is not verified")

    email = normalize_email(profile["email"])
    google_sub = str(profile.get("sub") or "")
    with get_conn() as conn:
        user = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        if not user:
            user = _create_new_user(conn, email, client_ip, now, auth_provider="google", google_sub=google_sub)
        elif google_sub and not user["google_sub"]:
            conn.execute(
                "UPDATE users SET google_sub = ?, auth_provider = 'google' WHERE id = ?",
                (google_sub, user["id"]),
            )
            user = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        session = _issue_session_for_user(conn, user, now)
    session["nextPath"] = sanitize_next_path(next_path)
    return session


def rotate_user_token(user_id: int) -> str:
    now = int(time.time())
    new_token = "bcl_" + secrets.token_urlsafe(32)
    with get_conn() as conn:
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        conn.execute(
            "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (new_token, user_id, now, now + SESSION_TTL_SECONDS),
        )
    return new_token


def revoke_session(token: str) -> None:
    if not token:
        return
    with get_conn() as conn:
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))


def require_user(authorization: str | None = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    token = authorization.removeprefix("Bearer ").strip()
    now = int(time.time())
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT u.id, u.email, u.plan, u.credits, u.created_at, u.plan_expires_at, u.auth_provider
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ? AND s.expires_at >= ?
            """,
            (token, now),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Session expired or invalid")
        plan, expires_at = sync_user_plan_state(conn, row["id"], now=now)
        user_dict = dict(row)
        user_dict["balance"] = credit_ledger.balance(conn, row["id"], now)
        user_dict["credits"] = user_dict["balance"]["available"]
        user_dict["plan"] = plan
        user_dict["plan_expires_at"] = expires_at
        user_dict["is_admin"] = is_admin_email(row["email"])
        return user_dict


def require_admin(user: dict = Depends(require_user)) -> dict:
    if not user.get("is_admin"):
        raise HTTPException(status_code=403, detail="Admin privileges required")
    return user
