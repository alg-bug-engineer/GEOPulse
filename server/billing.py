import base64
import hashlib
import hmac
import json
import os
import secrets
import time

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from fastapi import HTTPException

from db import get_conn

PRO_MONTHLY_CREDITS = 200
CREDIT_PACK_100 = 100


def _normalize_pem(raw: str, header_type: str) -> bytes:
    cleaned = (raw or "").strip().strip('"').strip("'").replace("\\r\\n", "\n").replace("\\n", "\n").strip()
    if "-----BEGIN" in cleaned:
        return (cleaned + "\n").encode("utf-8")
    compact = "".join(cleaned.split())
    wrapped = "\n".join(compact[i : i + 64] for i in range(0, len(compact), 64))
    return f"-----BEGIN {header_type}-----\n{wrapped}\n-----END {header_type}-----\n".encode("utf-8")


def _sign_waffo_request(method: str, path: str, body_str: str, private_key_raw: str) -> tuple[str, str]:
    pk = serialization.load_pem_private_key(_normalize_pem(private_key_raw, "PRIVATE KEY"), password=None)
    ts = str(int(time.time()))
    body_hash = base64.b64encode(hashlib.sha256(body_str.encode("utf-8")).digest()).decode("utf-8")
    canonical = f"{method.upper()}\n{path}\n{ts}\n{body_hash}"
    sig = base64.b64encode(pk.sign(canonical.encode("utf-8"), padding.PKCS1v15(), hashes.SHA256())).decode("utf-8")
    return ts, sig


def verify_waffo_rsa_signature(
    raw_body: bytes,
    signature_header: str | None,
    public_key_raw: str,
    max_age_seconds: int = 2700,
) -> bool:
    if not signature_header or not public_key_raw:
        return False
    parts: dict[str, str] = {}
    for seg in signature_header.split(","):
        if "=" not in seg:
            continue
        k, v = seg.split("=", 1)
        parts[k.strip()] = v.strip()
    t_str = parts.get("t", "")
    v1_str = parts.get("v1", "")
    if not t_str or not v1_str:
        return False
    try:
        t_val = int(t_str)
    except ValueError:
        return False
    # Waffo Pancake docs specify t in milliseconds, tolerance up to 45 min (retries up to ~31 min).
    t_sec = t_val / 1000.0 if t_val > 10**12 else float(t_val)
    if abs(time.time() - t_sec) > max_age_seconds:
        return False
    try:
        pub_key = serialization.load_pem_public_key(_normalize_pem(public_key_raw, "PUBLIC KEY"))
        signed_payload = f"{t_str}.".encode("utf-8") + raw_body
        pub_key.verify(base64.b64decode(v1_str), signed_payload, padding.PKCS1v15(), hashes.SHA256())
        return True
    except Exception:
        return False


def _parse_amount_cents(obj: dict) -> int:
    if obj.get("amount_cents") is not None:
        try:
            return int(obj["amount_cents"])
        except (TypeError, ValueError):
            pass
    for key in ("chargedAmount", "total", "amount"):
        val = obj.get(key)
        if val is None or val == "":
            continue
        try:
            if isinstance(val, int) and key == "amount" and val >= 1000:
                return val
            return int(round(float(str(val)) * 100))
        except (TypeError, ValueError):
            continue
    return 0


def _infer_waffo_plan_code(meta: dict, product_id: str) -> str:
    explicit = str((meta or {}).get("plan_code") or "").strip()
    if explicit:
        return explicit
    pid = (product_id or "").strip()
    if pid:
        if pid == os.getenv("WAFFO_CREDIT_PACK_ID", "").strip():
            return "credit_pack_100"
        if pid == os.getenv("WAFFO_PASS_90D_ID", "").strip():
            return "pro_pass_90d"
        if pid == os.getenv("WAFFO_PASS_30D_ID", "").strip():
            return "pro_pass_30d"
        if pid == os.getenv("WAFFO_PRO_MONTHLY_ID", "").strip():
            return "pro_monthly"
    return "pro_monthly"


def get_payment_provider_status() -> dict:
    waffo_creds = bool(
        (os.getenv("WAFFO_MERCHANT_ID", "").strip() and os.getenv("WAFFO_PRIVATE_KEY", "").strip())
        or os.getenv("WAFFO_API_KEY", "").strip()
    )
    waffo_products = bool(
        os.getenv("WAFFO_PRO_MONTHLY_ID", "").strip()
        or os.getenv("WAFFO_PASS_30D_ID", "").strip()
        or os.getenv("WAFFO_PASS_90D_ID", "").strip()
        or os.getenv("WAFFO_CREDIT_PACK_ID", "").strip()
    )
    waffo_ready = waffo_creds and waffo_products
    creem_ready = bool(os.getenv("CREEM_API_KEY", "").strip() and os.getenv("CREEM_PRO_PRODUCT_ID", "").strip())
    ls_ready = bool(
        os.getenv("LEMONSQUEEZY_API_KEY", "").strip()
        and os.getenv("LEMONSQUEEZY_STORE_ID", "").strip()
        and os.getenv("LEMONSQUEEZY_PRO_VARIANT_ID", "").strip()
    )
    preferred = os.getenv("PAYMENT_PROVIDER", "waffo").strip().lower()
    return {
        "preferred": preferred,
        "waffo": waffo_ready,
        "creem": creem_ready,
        "lemonsqueezy": ls_ready,
        "redeem": True,
    }


def sync_user_plan_state(conn, user_id: int, now: int | None = None) -> tuple[str, int | None]:
    now = now or int(time.time())
    conn.execute(
        "UPDATE subscriptions SET status = 'expired', updated_at = ? "
        "WHERE user_id = ? AND status = 'active' AND current_period_end < ?",
        (now, user_id, now),
    )
    active = conn.execute(
        """
        SELECT MAX(current_period_end) AS max_end
        FROM subscriptions
        WHERE user_id = ?
          AND current_period_end >= ?
          AND (status IN ('active', 'trialing') OR (status = 'canceled' AND cancel_at_period_end = 1))
        """,
        (user_id, now),
    ).fetchone()
    max_end = active["max_end"] if active and active["max_end"] else None
    user_row = conn.execute("SELECT plan, plan_expires_at FROM users WHERE id = ?", (user_id,)).fetchone()
    if not user_row:
        return "free", None

    if max_end:
        if user_row["plan"] != "pro" or user_row["plan_expires_at"] != max_end:
            conn.execute(
                "UPDATE users SET plan = 'pro', plan_expires_at = ? WHERE id = ?",
                (max_end, user_id),
            )
        return "pro", max_end

    # If subscription records exist and none are active, downgrade immediately;
    # otherwise honor manual future plan_expires_at if present.
    has_sub_record = conn.execute("SELECT 1 FROM subscriptions WHERE user_id = ? LIMIT 1", (user_id,)).fetchone()
    if user_row["plan"] == "pro":
        if not has_sub_record and user_row["plan_expires_at"] and user_row["plan_expires_at"] >= now:
            return "pro", user_row["plan_expires_at"]
        conn.execute("UPDATE users SET plan = 'free', plan_expires_at = NULL WHERE id = ?", (user_id,))
    return "free", None


def activate_pro_subscription(
    conn,
    user_id: int,
    provider: str,
    period_days: int = 30,
    credits: int = PRO_MONTHLY_CREDITS,
    customer_id: str = "",
    subscription_id: str = "",
    external_order_id: str = "",
    amount_cents: int = 0,
    currency: str = "USD",
    reason: str = "Pro subscription activated",
    now: int | None = None,
) -> dict:
    now = now or int(time.time())
    existing_sub = None
    if subscription_id:
        existing_sub = conn.execute(
            "SELECT * FROM subscriptions WHERE user_id = ? AND provider = ? AND subscription_id = ?",
            (user_id, provider, subscription_id),
        ).fetchone()

    current_row = conn.execute(
        "SELECT MAX(current_period_end) AS max_end FROM subscriptions WHERE user_id = ? AND current_period_end > ?",
        (user_id, now),
    ).fetchone()
    base_ts = current_row["max_end"] if current_row and current_row["max_end"] else now
    period_end = base_ts + max(1, period_days) * 86400

    if existing_sub:
        conn.execute(
            """
            UPDATE subscriptions
            SET status = 'active', customer_id = ?, current_period_start = ?, current_period_end = ?,
                cancel_at_period_end = 0, updated_at = ?
            WHERE id = ?
            """,
            (customer_id or existing_sub["customer_id"], now, period_end, now, existing_sub["id"]),
        )
    else:
        conn.execute(
            """
            INSERT INTO subscriptions (
                user_id, provider, customer_id, subscription_id, plan, status,
                current_period_start, current_period_end, cancel_at_period_end, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'pro', 'active', ?, ?, 0, ?, ?)
            """,
            (user_id, provider, customer_id, subscription_id, now, period_end, now, now),
        )

    conn.execute(
        """
        UPDATE users
        SET plan = 'pro',
            plan_expires_at = ?,
            monthly_credits_reset_at = ?,
            credits = credits + ?
        WHERE id = ?
        """,
        (period_end, now, credits, user_id),
    )
    if credits > 0:
        conn.execute(
            "INSERT INTO credit_logs (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)",
            (user_id, credits, reason, now),
        )
    if external_order_id or amount_cents > 0 or provider != "redeem":
        conn.execute(
            """
            INSERT INTO orders (user_id, provider, external_order_id, order_type, amount_cents, currency, status, created_at)
            VALUES (?, ?, ?, 'pro_monthly', ?, ?, 'paid', ?)
            """,
            (user_id, provider, external_order_id, amount_cents, currency, now),
        )
    user = conn.execute("SELECT plan, credits, plan_expires_at FROM users WHERE id = ?", (user_id,)).fetchone()
    return {
        "plan": user["plan"],
        "credits": user["credits"],
        "planExpiresAt": user["plan_expires_at"],
    }


def grant_credit_pack(
    conn,
    user_id: int,
    credits: int,
    provider: str,
    external_order_id: str = "",
    amount_cents: int = 0,
    currency: str = "USD",
    reason: str = "Cloud AI credit pack",
    now: int | None = None,
) -> int:
    now = now or int(time.time())
    conn.execute("UPDATE users SET credits = credits + ? WHERE id = ?", (credits, user_id))
    conn.execute(
        "INSERT INTO credit_logs (user_id, delta, reason, created_at) VALUES (?, ?, ?, ?)",
        (user_id, credits, reason, now),
    )
    if external_order_id or amount_cents > 0 or provider != "redeem":
        conn.execute(
            """
            INSERT INTO orders (user_id, provider, external_order_id, order_type, amount_cents, currency, status, created_at)
            VALUES (?, ?, ?, 'credit_pack', ?, ?, 'paid', ?)
            """,
            (user_id, provider, external_order_id, amount_cents, currency, now),
        )
    row = conn.execute("SELECT credits FROM users WHERE id = ?", (user_id,)).fetchone()
    return row["credits"] if row else 0


async def create_checkout_session(user: dict, provider: str | None = None, plan_code: str = "pro_monthly") -> dict:
    status = get_payment_provider_status()
    chosen = (provider or status["preferred"] or "waffo").strip().lower()
    site_base = os.getenv("SITE_BASE_URL", "https://brandcitelab.com").rstrip("/")

    if chosen == "waffo":
        merchant_id = os.getenv("WAFFO_MERCHANT_ID", "").strip()
        private_key = os.getenv("WAFFO_PRIVATE_KEY", "").strip()
        api_base = os.getenv("WAFFO_API_BASE", "https://api.waffo.ai").rstrip("/")
        sku_map = {
            "pro_pass_30d": (os.getenv("WAFFO_PASS_30D_ID", "").strip(), "CNY"),
            "pro_pass_90d": (os.getenv("WAFFO_PASS_90D_ID", "").strip(), "CNY"),
            "credit_pack_100": (os.getenv("WAFFO_CREDIT_PACK_ID", "").strip(), "CNY"),
            "pro_monthly": (os.getenv("WAFFO_PRO_MONTHLY_ID", "").strip(), "USD"),
        }
        product_id, currency = sku_map.get(plan_code, ("", "USD"))
        if not product_id:
            for fallback_pid, fallback_cur in (sku_map["pro_pass_30d"], sku_map["pro_monthly"]):
                if fallback_pid:
                    product_id, currency = fallback_pid, fallback_cur
                    break
        if not merchant_id or not private_key or not product_id:
            raise HTTPException(
                status_code=503,
                detail="Waffo Pancake checkout is not configured yet. Please use a Redeem Code.",
            )
        action_path = "/v1/actions/checkout/create-session"
        payload = {
            "productId": product_id,
            "currency": currency,
            "buyerEmail": user["email"].strip().lower()[:64],
            "successUrl": f"{site_base}/app?billing=success",
            "metadata": {"user_id": str(user["id"]), "plan_code": plan_code},
            "orderMerchantExternalId": f"bcl-{user['id']}-{int(time.time())}",
        }
        body_str = json.dumps(payload, separators=(",", ":"))
        try:
            ts, sig = _sign_waffo_request("POST", action_path, body_str, private_key)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Waffo private key error: {exc}") from exc
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{api_base}{action_path}",
                headers={
                    "Content-Type": "application/json",
                    "X-Merchant-Id": merchant_id,
                    "X-Timestamp": ts,
                    "X-Signature": sig,
                },
                content=body_str.encode("utf-8"),
            )
        if resp.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"Waffo checkout failed ({resp.status_code}): {resp.text[:240]}")
        data = resp.json()
        nested = data.get("data") if isinstance(data.get("data"), dict) else {}
        checkout_url = data.get("checkoutUrl") or nested.get("checkoutUrl") or data.get("checkout_url") or data.get("url")
        if not checkout_url:
            raise HTTPException(status_code=502, detail="Waffo response missing checkoutUrl")
        session_id = data.get("sessionId") or nested.get("sessionId") or ""
        return {"provider": "waffo", "checkoutUrl": checkout_url, "sessionId": session_id}

    if chosen == "creem":
        api_key = os.getenv("CREEM_API_KEY", "").strip()
        product_id = os.getenv("CREEM_PRO_PRODUCT_ID", "").strip()
        if not api_key or not product_id:
            raise HTTPException(
                status_code=503,
                detail="Creem online checkout is not configured yet. Please use a Redeem Code or apply via waitlist.",
            )
        payload = {
            "product_id": product_id,
            "success_url": f"{site_base}/app?billing=success",
            "customer": {"email": user["email"]},
            "metadata": {"user_id": str(user["id"]), "plan_code": plan_code},
        }
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                "https://api.creem.io/v1/checkouts",
                headers={"x-api-key": api_key, "Content-Type": "application/json"},
                json=payload,
            )
        if resp.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"Creem checkout failed ({resp.status_code})")
        data = resp.json()
        checkout_url = data.get("checkout_url") or data.get("url")
        if not checkout_url:
            raise HTTPException(status_code=502, detail="Creem response missing checkout_url")
        return {"provider": "creem", "checkoutUrl": checkout_url}

    if chosen == "lemonsqueezy":
        api_key = os.getenv("LEMONSQUEEZY_API_KEY", "").strip()
        store_id = os.getenv("LEMONSQUEEZY_STORE_ID", "").strip()
        variant_id = os.getenv("LEMONSQUEEZY_PRO_VARIANT_ID", "").strip()
        if not api_key or not store_id or not variant_id:
            raise HTTPException(
                status_code=503,
                detail="Lemon Squeezy checkout is not configured yet. Please use a Redeem Code.",
            )
        payload = {
            "data": {
                "type": "checkouts",
                "attributes": {
                    "checkout_data": {
                        "email": user["email"],
                        "custom": {"user_id": str(user["id"]), "plan_code": plan_code},
                    },
                    "product_options": {"redirect_url": f"{site_base}/app?billing=success"},
                },
                "relationships": {
                    "store": {"data": {"type": "stores", "id": store_id}},
                    "variant": {"data": {"type": "variants", "id": variant_id}},
                },
            }
        }
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                "https://api.lemonsqueezy.com/v1/checkouts",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Accept": "application/vnd.api+json",
                    "Content-Type": "application/vnd.api+json",
                },
                json=payload,
            )
        if resp.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"Lemon Squeezy checkout failed ({resp.status_code})")
        data = resp.json()
        checkout_url = ((data.get("data") or {}).get("attributes") or {}).get("url")
        if not checkout_url:
            raise HTTPException(status_code=502, detail="Lemon Squeezy response missing checkout url")
        return {"provider": "lemonsqueezy", "checkoutUrl": checkout_url}

    raise HTTPException(status_code=400, detail=f"Unsupported payment provider: {chosen}")


def verify_hmac_sha256(raw_body: bytes, signature: str | None, secret: str) -> bool:
    if not signature or not secret:
        return False
    provided = signature.strip()
    if provided.startswith("sha256="):
        provided = provided.removeprefix("sha256=")
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, provided.lower())


def _resolve_webhook_user_id(conn, custom_user_id, customer_email: str | None) -> int | None:
    if custom_user_id is not None and str(custom_user_id).isdigit():
        row = conn.execute("SELECT id FROM users WHERE id = ?", (int(custom_user_id),)).fetchone()
        if row:
            return row["id"]
    if customer_email:
        row = conn.execute("SELECT id FROM users WHERE email = ?", (customer_email.strip().lower(),)).fetchone()
        if row:
            return row["id"]
    return None


def process_waffo_webhook(raw_body: bytes, signature: str | None) -> dict:
    pub_key = os.getenv("WAFFO_WEBHOOK_PUBLIC_KEY", "").strip()
    secret = os.getenv("WAFFO_WEBHOOK_SECRET", "").strip()
    if pub_key:
        if not verify_waffo_rsa_signature(raw_body, signature, pub_key):
            raise HTTPException(status_code=401, detail="Invalid Waffo webhook RSA signature")
    elif secret:
        if not verify_hmac_sha256(raw_body, signature, secret):
            raise HTTPException(status_code=401, detail="Invalid Waffo webhook signature")
    else:
        raise HTTPException(status_code=503, detail="WAFFO_WEBHOOK_PUBLIC_KEY is not configured")

    payload = json.loads(raw_body.decode("utf-8"))
    expected_store = os.getenv("WAFFO_STORE_ID", "").strip()
    if expected_store and payload.get("storeId") and payload.get("storeId") != expected_store:
        return {"ok": True, "ignored": "store_mismatch"}
    expected_mode = os.getenv("WAFFO_EXPECTED_MODE", "").strip().lower()
    if expected_mode and payload.get("mode") and str(payload.get("mode")).lower() != expected_mode:
        return {"ok": True, "ignored": "mode_mismatch"}

    event_type = str(payload.get("eventType") or payload.get("event_type") or payload.get("type") or "")
    raw_event_id = str(payload.get("eventId") or payload.get("id") or hashlib.sha256(raw_body).hexdigest())
    dedup_id = f"{event_type}:{raw_event_id}" if event_type else raw_event_id

    obj = payload.get("data") or payload.get("object") or {}
    meta = obj.get("orderMetadata") or obj.get("metadata") or payload.get("metadata") or {}
    customer = obj.get("customer") or {}
    customer_email = obj.get("buyerEmail") or obj.get("customer_email") or (
        customer.get("email") if isinstance(customer, dict) else None
    )
    customer_id = customer.get("id", "") if isinstance(customer, dict) else str(customer or "")
    subscription_id = str(
        obj.get("subscriptionId") or obj.get("subscription_id") or (obj.get("subscription") or {}).get("id") or ""
    )
    order_id = str(obj.get("orderId") or obj.get("order_id") or obj.get("id") or "")
    payment_id = str(obj.get("paymentId") or "")
    product_id = str(obj.get("productId") or "")
    plan_code = _infer_waffo_plan_code(meta if isinstance(meta, dict) else {}, product_id)
    amount_cents = _parse_amount_cents(obj)
    currency = str(obj.get("currency") or "USD").upper()

    activation_events = (
        "order.completed",
        "subscription.activated",
        "subscription.payment_succeeded",
        "payment.succeeded",
        "checkout.completed",
        "subscription.paid",
        "subscription.active",
        "order.paid",
    )
    revoke_events = (
        "subscription.canceled",
        "subscription.cancelled",
        "subscription.expired",
        "order.refunded",
        "refund.completed",
        "chargeback.filed",
    )

    now = int(time.time())
    with get_conn() as conn:
        seen = conn.execute("SELECT event_id FROM webhook_events WHERE event_id = ?", (dedup_id,)).fetchone()
        if seen:
            return {"ok": True, "duplicate": True, "eventId": dedup_id}

        user_id = _resolve_webhook_user_id(
            conn, meta.get("user_id") if isinstance(meta, dict) else None, customer_email
        )
        conn.execute(
            "INSERT INTO webhook_events (event_id, provider, event_type, payload_json, processed_at) VALUES (?, 'waffo', ?, ?, ?)",
            (dedup_id, event_type, raw_body.decode("utf-8"), now),
        )
        if not user_id:
            return {"ok": True, "ignored": "user_not_found", "eventId": dedup_id}

        if event_type in activation_events:
            ext_order_id = payment_id if (event_type == "subscription.payment_succeeded" and payment_id) else order_id
            if order_id and event_type != "subscription.payment_succeeded":
                already_order = conn.execute(
                    "SELECT 1 FROM orders WHERE provider = 'waffo' AND external_order_id = ? AND status = 'paid' LIMIT 1",
                    (order_id,),
                ).fetchone()
                if already_order:
                    return {"ok": True, "alreadyGrantedForOrder": order_id, "eventId": dedup_id}
            if ext_order_id and event_type == "subscription.payment_succeeded":
                already_pay = conn.execute(
                    "SELECT 1 FROM orders WHERE provider = 'waffo' AND external_order_id = ? AND status = 'paid' LIMIT 1",
                    (ext_order_id,),
                ).fetchone()
                if already_pay:
                    return {"ok": True, "alreadyGrantedForOrder": ext_order_id, "eventId": dedup_id}

            if plan_code == "credit_pack_100":
                grant_credit_pack(
                    conn,
                    user_id=user_id,
                    credits=CREDIT_PACK_100,
                    provider="waffo",
                    external_order_id=ext_order_id,
                    amount_cents=amount_cents,
                    currency=currency,
                    reason="Waffo credit pack (+100 credits)",
                    now=now,
                )
            else:
                days, credits = (90, 600) if plan_code == "pro_pass_90d" else (30, PRO_MONTHLY_CREDITS)
                activate_pro_subscription(
                    conn,
                    user_id=user_id,
                    provider="waffo",
                    period_days=days,
                    credits=credits,
                    customer_id=customer_id,
                    subscription_id=subscription_id,
                    external_order_id=ext_order_id,
                    amount_cents=amount_cents,
                    currency=currency,
                    reason=f"Waffo {plan_code} ({event_type})",
                    now=now,
                )
        elif event_type in revoke_events:
            conn.execute(
                "UPDATE subscriptions SET status = 'expired', current_period_end = ?, updated_at = ? "
                "WHERE user_id = ? AND provider = 'waffo' AND (subscription_id = ? OR ? = '')",
                (now - 1, now, user_id, subscription_id, subscription_id),
            )
            sync_user_plan_state(conn, user_id, now=now)

    return {"ok": True, "eventId": dedup_id, "eventType": event_type}


def process_creem_webhook(raw_body: bytes, signature: str | None) -> dict:
    secret = os.getenv("CREEM_WEBHOOK_SECRET", "").strip()
    if not secret:
        raise HTTPException(status_code=503, detail="CREEM_WEBHOOK_SECRET is not configured")
    if not verify_hmac_sha256(raw_body, signature, secret):
        raise HTTPException(status_code=401, detail="Invalid Creem webhook signature")

    payload = json.loads(raw_body.decode("utf-8"))
    event_id = str(payload.get("id") or hashlib.sha256(raw_body).hexdigest())
    event_type = str(payload.get("eventType") or payload.get("type") or "")
    obj = payload.get("object") or payload.get("data") or {}
    meta = obj.get("metadata") or payload.get("metadata") or {}
    customer = obj.get("customer") or {}
    customer_email = customer.get("email") if isinstance(customer, dict) else None
    customer_id = customer.get("id", "") if isinstance(customer, dict) else str(customer or "")
    sub_obj = obj.get("subscription") or {}
    subscription_id = sub_obj.get("id", "") if isinstance(sub_obj, dict) else str(obj.get("id") or "")
    order_obj = obj.get("order") or {}
    order_id = order_obj.get("id", "") if isinstance(order_obj, dict) else str(obj.get("id") or "")
    amount_cents = int(order_obj.get("amount", 0) or obj.get("amount", 0) or 2900)
    currency = str(order_obj.get("currency") or obj.get("currency") or "USD").upper()

    now = int(time.time())
    with get_conn() as conn:
        seen = conn.execute("SELECT event_id FROM webhook_events WHERE event_id = ?", (event_id,)).fetchone()
        if seen:
            return {"ok": True, "duplicate": True, "eventId": event_id}

        user_id = _resolve_webhook_user_id(conn, meta.get("user_id"), customer_email)
        conn.execute(
            "INSERT INTO webhook_events (event_id, provider, event_type, payload_json, processed_at) VALUES (?, 'creem', ?, ?, ?)",
            (event_id, event_type, raw_body.decode("utf-8"), now),
        )
        if not user_id:
            return {"ok": True, "ignored": "user_not_found", "eventId": event_id}

        if event_type in ("checkout.completed", "subscription.paid", "subscription.active"):
            activate_pro_subscription(
                conn,
                user_id=user_id,
                provider="creem",
                period_days=30,
                credits=PRO_MONTHLY_CREDITS,
                customer_id=customer_id,
                subscription_id=subscription_id,
                external_order_id=order_id,
                amount_cents=amount_cents,
                currency=currency,
                reason=f"Creem Pro ({event_type})",
                now=now,
            )
        elif event_type in ("subscription.canceled", "subscription.expired"):
            conn.execute(
                "UPDATE subscriptions SET status = 'expired', current_period_end = ?, updated_at = ? "
                "WHERE user_id = ? AND provider = 'creem' AND (subscription_id = ? OR ? = '')",
                (now - 1, now, user_id, subscription_id, subscription_id),
            )
            sync_user_plan_state(conn, user_id, now=now)

    return {"ok": True, "eventId": event_id, "eventType": event_type}


def process_lemonsqueezy_webhook(raw_body: bytes, signature: str | None) -> dict:
    secret = os.getenv("LEMONSQUEEZY_WEBHOOK_SECRET", "").strip()
    if not secret:
        raise HTTPException(status_code=503, detail="LEMONSQUEEZY_WEBHOOK_SECRET is not configured")
    if not verify_hmac_sha256(raw_body, signature, secret):
        raise HTTPException(status_code=401, detail="Invalid Lemon Squeezy webhook signature")

    payload = json.loads(raw_body.decode("utf-8"))
    meta = payload.get("meta") or {}
    event_type = str(meta.get("event_name") or "")
    custom = meta.get("custom_data") or {}
    data_obj = payload.get("data") or {}
    attrs = data_obj.get("attributes") or {}
    event_id = str(meta.get("webhook_id") or f"ls_{event_type}_{data_obj.get('id', '')}_{hashlib.sha256(raw_body).hexdigest()[:12]}")

    now = int(time.time())
    with get_conn() as conn:
        seen = conn.execute("SELECT event_id FROM webhook_events WHERE event_id = ?", (event_id,)).fetchone()
        if seen:
            return {"ok": True, "duplicate": True, "eventId": event_id}

        user_id = _resolve_webhook_user_id(conn, custom.get("user_id"), attrs.get("user_email"))
        conn.execute(
            "INSERT INTO webhook_events (event_id, provider, event_type, payload_json, processed_at) VALUES (?, 'lemonsqueezy', ?, ?, ?)",
            (event_id, event_type, raw_body.decode("utf-8"), now),
        )
        if not user_id:
            return {"ok": True, "ignored": "user_not_found", "eventId": event_id}

        sub_id = str(attrs.get("subscription_id") or data_obj.get("id") or "")
        if event_type in ("order_created", "subscription_created", "subscription_payment_success"):
            activate_pro_subscription(
                conn,
                user_id=user_id,
                provider="lemonsqueezy",
                period_days=30,
                credits=PRO_MONTHLY_CREDITS,
                customer_id=str(attrs.get("customer_id") or ""),
                subscription_id=sub_id,
                external_order_id=str(attrs.get("order_id") or data_obj.get("id") or ""),
                amount_cents=int(attrs.get("total") or attrs.get("subtotal") or 2900),
                currency=str(attrs.get("currency") or "USD").upper(),
                reason=f"Lemon Squeezy Pro ({event_type})",
                now=now,
            )
        elif event_type in ("subscription_cancelled", "subscription_expired"):
            conn.execute(
                "UPDATE subscriptions SET status = 'expired', current_period_end = ?, updated_at = ? "
                "WHERE user_id = ? AND provider = 'lemonsqueezy' AND (subscription_id = ? OR ? = '')",
                (now - 1, now, user_id, sub_id, sub_id),
            )
            sync_user_plan_state(conn, user_id, now=now)

    return {"ok": True, "eventId": event_id, "eventType": event_type}


def create_redeem_codes(
    grant_type: str = "pro_days",
    grant_days: int = 30,
    grant_credits: int = PRO_MONTHLY_CREDITS,
    count: int = 1,
    max_uses: int = 1,
    note: str = "",
    created_by: str = "",
) -> list[dict]:
    if grant_type not in ("pro_days", "credits"):
        raise HTTPException(status_code=400, detail="grant_type must be 'pro_days' or 'credits'")
    if count < 1 or count > 50:
        raise HTTPException(status_code=400, detail="count must be between 1 and 50")
    now = int(time.time())
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    created = []
    with get_conn() as conn:
        for _ in range(count):
            part1 = "".join(secrets.choice(alphabet) for _ in range(4))
            part2 = "".join(secrets.choice(alphabet) for _ in range(4))
            code = f"BCL-{part1}-{part2}"
            conn.execute(
                """
                INSERT INTO redeem_codes (
                    code, grant_type, grant_days, grant_credits, max_uses, used_count, note, created_by, created_at
                ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
                """,
                (code, grant_type, grant_days, grant_credits, max_uses, note.strip(), created_by, now),
            )
            created.append(
                {
                    "code": code,
                    "grantType": grant_type,
                    "grantDays": grant_days,
                    "grantCredits": grant_credits,
                    "maxUses": max_uses,
                    "usedCount": 0,
                    "note": note.strip(),
                    "createdAt": now,
                }
            )
    return created


def list_redeem_codes(limit: int = 50) -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM redeem_codes ORDER BY created_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [dict(r) for r in rows]


def redeem_code_for_user(user_id: int, raw_code: str) -> dict:
    code = (raw_code or "").strip().upper()
    if not code:
        raise HTTPException(status_code=400, detail="Redeem code is required")
    now = int(time.time())
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM redeem_codes WHERE code = ?", (code,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Invalid redeem code")
        if row["expires_at"] and row["expires_at"] < now:
            raise HTTPException(status_code=400, detail="Redeem code has expired")
        if row["used_count"] >= row["max_uses"]:
            raise HTTPException(status_code=400, detail="Redeem code has reached its usage limit")

        already = conn.execute(
            "SELECT id FROM redeem_usages WHERE code = ? AND user_id = ?",
            (code, user_id),
        ).fetchone()
        if already:
            raise HTTPException(status_code=400, detail="You have already redeemed this code")

        conn.execute(
            "INSERT INTO redeem_usages (code, user_id, redeemed_at) VALUES (?, ?, ?)",
            (code, user_id, now),
        )
        conn.execute("UPDATE redeem_codes SET used_count = used_count + 1 WHERE code = ?", (code,))

        if row["grant_type"] == "pro_days":
            res = activate_pro_subscription(
                conn,
                user_id=user_id,
                provider="redeem",
                period_days=int(row["grant_days"] or 30),
                credits=int(row["grant_credits"] or PRO_MONTHLY_CREDITS),
                external_order_id=code,
                amount_cents=0,
                currency="CNY",
                reason=f"Redeem code {code} ({row['grant_days']}d Pro + {row['grant_credits']} credits)",
                now=now,
            )
            return {"ok": True, **res, "grantedType": "pro_days"}

        new_credits = grant_credit_pack(
            conn,
            user_id=user_id,
            credits=int(row["grant_credits"] or CREDIT_PACK_100),
            provider="redeem",
            external_order_id=code,
            amount_cents=0,
            currency="CNY",
            reason=f"Redeem code {code} (+{row['grant_credits']} credits)",
            now=now,
        )
        user_row = conn.execute("SELECT plan, plan_expires_at FROM users WHERE id = ?", (user_id,)).fetchone()
        return {
            "ok": True,
            "plan": user_row["plan"],
            "credits": new_credits,
            "planExpiresAt": user_row["plan_expires_at"],
            "grantedType": "credits",
        }


def get_billing_status(user_id: int) -> dict:
    now = int(time.time())
    with get_conn() as conn:
        plan, expires_at = sync_user_plan_state(conn, user_id, now=now)
        user = conn.execute("SELECT credits FROM users WHERE id = ?", (user_id,)).fetchone()
        sub = conn.execute(
            "SELECT provider, status, current_period_start, current_period_end, cancel_at_period_end "
            "FROM subscriptions WHERE user_id = ? ORDER BY current_period_end DESC LIMIT 1",
            (user_id,),
        ).fetchone()
        orders = conn.execute(
            "SELECT id, provider, external_order_id, order_type, amount_cents, currency, status, created_at "
            "FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20",
            (user_id,),
        ).fetchall()
    return {
        "plan": plan,
        "credits": user["credits"] if user else 0,
        "planExpiresAt": expires_at,
        "subscription": dict(sub) if sub else None,
        "orders": [dict(o) for o in orders],
        "providers": get_payment_provider_status(),
    }


def get_admin_users_overview(plan_filter: str = "all", query: str = "", limit: int = 100) -> dict:
    limit = max(1, min(300, int(limit)))
    pf = (plan_filter or "all").strip().lower()
    q = (query or "").strip().lower()
    now = int(time.time())
    cutoff_7d = now - 7 * 86400

    with get_conn() as conn:
        total_users = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        pro_users = conn.execute(
            "SELECT COUNT(*) FROM users WHERE plan = 'pro' AND (plan_expires_at IS NULL OR plan_expires_at >= ?)",
            (now,),
        ).fetchone()[0]
        free_users = max(0, total_users - pro_users)
        new_7d = conn.execute("SELECT COUNT(*) FROM users WHERE created_at >= ?", (cutoff_7d,)).fetchone()[0]
        total_brands = conn.execute("SELECT COUNT(*) FROM brands").fetchone()[0]
        total_snapshots = conn.execute("SELECT COUNT(*) FROM snapshots").fetchone()[0]
        waitlist_count = conn.execute("SELECT COUNT(*) FROM waitlist_leads").fetchone()[0]

        paid_orders_count = conn.execute(
            "SELECT COUNT(*) FROM orders WHERE status = 'paid' AND amount_cents > 0"
        ).fetchone()[0]
        rev_rows = conn.execute(
            "SELECT UPPER(currency) AS currency, COALESCE(SUM(amount_cents), 0) AS cents "
            "FROM orders WHERE status = 'paid' AND amount_cents > 0 GROUP BY UPPER(currency)"
        ).fetchall()
        rev_by_currency = {r["currency"]: round((r["cents"] or 0) / 100.0, 2) for r in rev_rows}

        where_clauses = []
        params: list = []
        if pf == "pro":
            where_clauses.append("(u.plan = 'pro' AND (u.plan_expires_at IS NULL OR u.plan_expires_at >= ?))")
            params.append(now)
        elif pf == "free":
            where_clauses.append("(u.plan != 'pro' OR (u.plan_expires_at IS NOT NULL AND u.plan_expires_at < ?))")
            params.append(now)
        if q:
            where_clauses.append("LOWER(u.email) LIKE ?")
            params.append(f"%{q}%")
        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

        user_rows = conn.execute(
            f"""
            SELECT u.id, u.email, u.plan, u.credits, u.auth_provider, u.plan_expires_at, u.created_at,
                   COALESCE(b.cnt, 0) AS brand_count,
                   COALESCE(s.cnt, 0) AS snapshot_count,
                   s.last_ts AS last_snapshot_at,
                   (SELECT sub.provider FROM subscriptions sub WHERE sub.user_id = u.id ORDER BY sub.updated_at DESC, sub.id DESC LIMIT 1) AS sub_provider
            FROM users u
            LEFT JOIN (SELECT user_id, COUNT(*) AS cnt FROM brands GROUP BY user_id) b ON b.user_id = u.id
            LEFT JOIN (SELECT user_id, COUNT(*) AS cnt, MAX(created_at) AS last_ts FROM snapshots GROUP BY user_id) s ON s.user_id = u.id
            {where_sql}
            ORDER BY u.created_at DESC, u.id DESC
            LIMIT ?
            """,
            (*params, limit),
        ).fetchall()

        users = []
        for r in user_rows:
            eff_plan = "pro" if (r["plan"] == "pro" and (r["plan_expires_at"] is None or r["plan_expires_at"] >= now)) else "free"
            users.append(
                {
                    "id": r["id"],
                    "email": r["email"],
                    "plan": eff_plan,
                    "credits": r["credits"],
                    "authProvider": r["auth_provider"] or "email",
                    "planExpiresAt": r["plan_expires_at"],
                    "createdAt": r["created_at"],
                    "brandCount": r["brand_count"],
                    "snapshotCount": r["snapshot_count"],
                    "lastSnapshotAt": r["last_snapshot_at"],
                    "subProvider": r["sub_provider"] or "",
                }
            )

        order_rows = conn.execute(
            """
            SELECT o.id, o.user_id, COALESCE(u.email, '-') AS user_email, o.provider,
                   o.external_order_id, o.order_type, o.amount_cents, o.currency, o.status, o.created_at
            FROM orders o
            LEFT JOIN users u ON u.id = o.user_id
            ORDER BY o.created_at DESC, o.id DESC
            LIMIT 30
            """
        ).fetchall()

        webhook_rows = conn.execute(
            """
            SELECT event_id, provider, event_type, processed_at
            FROM webhook_events
            ORDER BY processed_at DESC
            LIMIT 20
            """
        ).fetchall()

    return {
        "totals": {
            "totalUsers": total_users,
            "proUsers": pro_users,
            "freeUsers": free_users,
            "newUsers7d": new_7d,
            "paidConversionPct": round((pro_users / total_users) * 100.0, 1) if total_users > 0 else 0.0,
            "totalBrands": total_brands,
            "totalSnapshots": total_snapshots,
            "waitlistCount": waitlist_count,
            "paidOrdersCount": paid_orders_count,
            "revenueByCurrency": rev_by_currency,
        },
        "users": users,
        "orders": [dict(o) for o in order_rows],
        "webhooks": [dict(w) for w in webhook_rows],
    }


def admin_update_user_entitlement(
    user_id: int,
    action: str,
    days: int = 30,
    credits: int = 200,
    note: str = "",
    actor: str = "",
) -> dict:
    now = int(time.time())
    act = (action or "").strip().lower()
    with get_conn() as conn:
        u = conn.execute("SELECT id, email FROM users WHERE id = ?", (user_id,)).fetchone()
        if not u:
            raise HTTPException(status_code=404, detail="User not found")

        if act == "grant_pro":
            d = max(1, min(3650, int(days)))
            c = max(0, min(50000, int(credits)))
            activate_pro_subscription(
                conn,
                user_id=user_id,
                provider="admin",
                period_days=d,
                credits=c,
                subscription_id=f"admin_{user_id}_{now}",
                external_order_id=f"admin_pro_{now}",
                amount_cents=0,
                currency="CNY",
                reason=(note.strip() or f"Admin grant Pro ({d}d +{c} credits) by {actor or 'admin'}"),
                now=now,
            )
        elif act == "add_credits":
            c = max(1, min(50000, int(credits)))
            grant_credit_pack(
                conn,
                user_id=user_id,
                credits=c,
                provider="admin",
                external_order_id="",
                amount_cents=0,
                currency="CNY",
                reason=(note.strip() or f"Admin grant +{c} credits by {actor or 'admin'}"),
                now=now,
            )
        elif act == "set_free":
            conn.execute(
                "UPDATE subscriptions SET status = 'expired', current_period_end = ?, updated_at = ? "
                "WHERE user_id = ? AND (status IN ('active', 'trialing') OR current_period_end >= ?)",
                (now - 1, now, user_id, now),
            )
            conn.execute("UPDATE users SET plan = 'free', plan_expires_at = NULL WHERE id = ?", (user_id,))
            sync_user_plan_state(conn, user_id, now=now)
        else:
            raise HTTPException(status_code=400, detail="action must be grant_pro, add_credits, or set_free")

        row = conn.execute("SELECT id, email, plan, credits, plan_expires_at FROM users WHERE id = ?", (user_id,)).fetchone()
    return {
        "ok": True,
        "user": {
            "id": row["id"],
            "email": row["email"],
            "plan": row["plan"],
            "credits": row["credits"],
            "planExpiresAt": row["plan_expires_at"],
        },
    }
