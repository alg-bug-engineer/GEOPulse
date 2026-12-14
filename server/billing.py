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

import credit_ledger
import subscription_grants
from release_controls import check_enabled, is_enabled, check_pilot, pilot_allowed
from db import get_conn
from payment_events import Notice, creem_notice, lemon_notice, products, waffo_notice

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


def get_payment_provider_status() -> dict:
    waffo_ready = bool(
        os.getenv("WAFFO_MERCHANT_ID", "").strip()
        and os.getenv("WAFFO_PRIVATE_KEY", "").strip()
        and (os.getenv("WAFFO_WEBHOOK_PUBLIC_KEY", "").strip() or os.getenv("WAFFO_WEBHOOK_SECRET", "").strip())
        and products("waffo")
    )
    creem_ready = bool(
        os.getenv("CREEM_API_KEY", "").strip()
        and os.getenv("CREEM_WEBHOOK_SECRET", "").strip()
        and products("creem")
    )
    ls_ready = bool(
        os.getenv("LEMONSQUEEZY_API_KEY", "").strip()
        and os.getenv("LEMONSQUEEZY_STORE_ID", "").strip()
        and os.getenv("LEMONSQUEEZY_WEBHOOK_SECRET", "").strip()
        and products("lemonsqueezy")
    )
    preferred = os.getenv("PAYMENT_PROVIDER", "waffo").strip().lower()
    if not is_enabled("checkout"):
        waffo_ready = creem_ready = ls_ready = False
    return {
        "preferred": preferred,
        "waffo": waffo_ready,
        "creem": creem_ready,
        "lemonsqueezy": ls_ready,
        "redeem": True,
    }


def available_products():
    status = get_payment_provider_status()
    items = [dict(provider=provider,planCode=p.plan,currency=p.currency,amountCents=p.cents,
                  creditsPerPeriod={"credit_pack_100":100,"pro_pass_90d":600}.get(p.plan,PRO_MONTHLY_CREDITS),
                  periods=12 if p.plan=="pro_annual" else 1)
             for provider in ("waffo","creem","lemonsqueezy") if status[provider] for p in products(provider)]
    return {"preferred":status["preferred"],"items":items}


def sync_user_plan_state(conn, user_id: int, now: int | None = None) -> tuple[str, int | None]:
    now = now or int(time.time())
    conn.execute(
        "UPDATE subscriptions SET status = 'expired', updated_at = ? "
        "WHERE user_id = ? AND status IN ('active','trialing','canceled') AND current_period_end <= ?",
        (now, user_id, now),
    )
    subscription_grants.post_due(conn, now, user_id)
    active = conn.execute(
        """
        SELECT MAX(current_period_end) AS max_end
        FROM subscriptions
        WHERE user_id = ?
          AND current_period_end > ?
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
        if not has_sub_record and user_row["plan_expires_at"] and user_row["plan_expires_at"] > now:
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
    order_type: str = "pro_monthly",
    credit_source: str = "",
    period_start: int | None = None,
    period_end: int | None = None,
    now: int | None = None,
) -> dict:
    now = now or int(time.time())
    # The first subscription switches a legacy account from users.plan_expires_at
    # to the subscriptions ledger. Carry over only its unexpired fixed term,
    # without generating a second order, credit grant or renewal.
    conn.execute("""
        INSERT INTO subscriptions (user_id, provider, plan, status, current_period_start,
                                   current_period_end, cancel_at_period_end, created_at, updated_at)
        SELECT u.id, 'legacy', 'pro', 'active', ?, u.plan_expires_at, 1, ?, ?
        FROM users u
        WHERE u.id=? AND u.plan='pro' AND typeof(u.plan_expires_at)='integer' AND u.plan_expires_at>?
          AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id=u.id)
    """, (now, now, now, user_id, now))
    existing_sub = None
    if subscription_id:
        existing_sub = conn.execute(
            "SELECT * FROM subscriptions WHERE user_id = ? AND provider = ? AND subscription_id = ?",
            (user_id, provider, subscription_id),
        ).fetchone()

    # Only non-recurring grants extend the existing term. Subscriptions
    # already have a paid period, independent of webhook delivery time.
    if period_end is None:
        current_row = conn.execute(
            "SELECT MAX(current_period_end) AS max_end FROM subscriptions WHERE user_id = ? AND current_period_end > ? "
            "AND (status IN ('active','trialing') OR (status='canceled' AND cancel_at_period_end=1))",
            (user_id, now),
        ).fetchone()
        period_end = (current_row["max_end"] or now) + max(1, period_days) * 86400
    period_start = period_start or now

    if existing_sub:
        conn.execute(
            """
            UPDATE subscriptions
            SET status = 'active', customer_id = ?, current_period_start = ?, current_period_end = ?,
                cancel_at_period_end = 0, updated_at = ?
            WHERE id = ?
            """,
            (customer_id or existing_sub["customer_id"], period_start, period_end, now, existing_sub["id"]),
        )
    else:
        conn.execute(
            """
            INSERT INTO subscriptions (
                user_id, provider, customer_id, subscription_id, plan, status,
                current_period_start, current_period_end, cancel_at_period_end, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'pro', 'active', ?, ?, 0, ?, ?)
            """,
            (user_id, provider, customer_id, subscription_id, period_start, period_end, now, now),
        )

    conn.execute("UPDATE users SET monthly_credits_reset_at=? WHERE id=?", (now, user_id))
    if credits > 0:
        kind = provider if provider in ("admin", "redeem") else "subscription"
        source = credit_source or f"{provider}:{external_order_id or secrets.token_hex(16)}"
        if not credit_ledger.grant(conn, user_id, kind, source, credits, reason, now):
            raise HTTPException(409, "Subscription grant already applied.")
    if external_order_id or amount_cents > 0 or provider != "redeem":
        conn.execute(
            """
            INSERT INTO orders (user_id, provider, external_order_id, order_type, amount_cents, currency, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'paid', ?)
            """,
            (user_id, provider, external_order_id, order_type, amount_cents, currency, now),
        )
    sync_user_plan_state(conn, user_id, now=now)
    user = conn.execute("SELECT plan, plan_expires_at FROM users WHERE id = ?", (user_id,)).fetchone()
    return {
        "plan": user["plan"],
        "credits": credit_ledger.balance(conn, user_id, now)["available"],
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
    kind = provider if provider in ("admin", "redeem") else "purchase"
    source = f"{provider}:{external_order_id or secrets.token_hex(16)}"
    if not credit_ledger.grant(conn, user_id, kind, source, credits, reason, now):
        raise HTTPException(409, "Credit grant already applied.")
    if external_order_id or amount_cents > 0 or provider != "redeem":
        conn.execute(
            """
            INSERT INTO orders (user_id, provider, external_order_id, order_type, amount_cents, currency, status, created_at)
            VALUES (?, ?, ?, 'credit_pack', ?, ?, 'paid', ?)
            """,
            (user_id, provider, external_order_id, amount_cents, currency, now),
        )
    return credit_ledger.balance(conn, user_id, now)["available"]


async def create_checkout_session(user: dict, provider: str | None = None, plan_code: str = "pro_monthly") -> dict:
    check_enabled("checkout")
    with get_conn() as conn:
        check_pilot(conn, user["id"], desktop=False)
    status = get_payment_provider_status()
    chosen = (provider or status["preferred"] or "waffo").strip().lower()
    site_base = os.getenv("SITE_BASE_URL", "https://brandcitelab.com").rstrip("/")

    if chosen not in ("waffo", "creem", "lemonsqueezy"):
        raise HTTPException(status_code=400, detail="Unsupported payment provider")
    product = next((p for p in products(chosen) if p.plan == plan_code), None)
    if not product:
        raise HTTPException(status_code=503, detail="Requested product is not configured for this provider")
    if not status[chosen]:
        raise HTTPException(status_code=503, detail="Checkout and payment verification must both be configured")
    product_id = product.product_id

    if chosen == "waffo":
        merchant_id = os.getenv("WAFFO_MERCHANT_ID", "").strip()
        private_key = os.getenv("WAFFO_PRIVATE_KEY", "").strip()
        api_base = os.getenv("WAFFO_API_BASE", "https://api.waffo.ai").rstrip("/")
        if not merchant_id or not private_key:
            raise HTTPException(
                status_code=503,
                detail="Waffo Pancake checkout is not configured yet. Please use a Redeem Code.",
            )
        action_path = "/v1/actions/checkout/create-session"
        payload = {
            "productId": product_id,
            "currency": product.currency,
            "buyerEmail": user["email"].strip().lower(),
            "successUrl": f"{site_base}/app?billing=success",
            "metadata": {"user_id": str(user["id"]), "plan_code": plan_code},
            "orderMerchantExternalId": f"bcl-{user['id']}-{secrets.token_hex(12)}",
        }
        body_str = json.dumps(payload, separators=(",", ":"))
        try:
            ts, sig = _sign_waffo_request("POST", action_path, body_str, private_key)
        except Exception as exc:
            raise HTTPException(status_code=500, detail="Waffo request signing failed") from exc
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
            raise HTTPException(status_code=502, detail=f"Waffo checkout failed ({resp.status_code})")
        data = resp.json()
        nested = data.get("data") if isinstance(data.get("data"), dict) else {}
        checkout_url = data.get("checkoutUrl") or nested.get("checkoutUrl") or data.get("checkout_url") or data.get("url")
        if not checkout_url:
            raise HTTPException(status_code=502, detail="Waffo response missing checkoutUrl")
        session_id = data.get("sessionId") or nested.get("sessionId") or ""
        return {"provider": "waffo", "checkoutUrl": checkout_url, "sessionId": session_id}

    if chosen == "creem":
        api_key = os.getenv("CREEM_API_KEY", "").strip()
        if not api_key:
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
        if not api_key or not store_id:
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
                    "variant": {"data": {"type": "variants", "id": product_id}},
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
    return provided.isascii() and hmac.compare_digest(expected, provided.lower())


def _webhook_payload(raw_body: bytes) -> dict:
    try:
        data = json.loads(raw_body.decode("utf-8"))
    except (UnicodeError, ValueError):
        data = None
    if not isinstance(data, dict):
        raise HTTPException(status_code=400, detail="Invalid payment payload")
    return data


def _resolve_webhook_user_id(conn, notice: Notice) -> int | None:
    user_id = notice.meta.get("user_id")
    email = notice.email.lower()
    if user_id is not None:
        value = str(user_id)
        if not value.isascii() or not value.isdigit() or len(value) > 18:
            return None
        row = conn.execute("SELECT id, email FROM users WHERE id = ?", (int(value),)).fetchone()
        if row and (not email or row["email"].lower() == email):
            return row["id"]
    elif email:
        row = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if row:
            return row["id"]
    return None


_CANCEL = {"subscription.canceled", "subscription.cancelled", "subscription_cancelled"}
_EXPIRE = {"subscription.expired", "subscription_expired"}


def _process_notice(provider: str, raw_body: bytes, notice: Notice) -> dict:
    """Serialize receipt checks, order insertion and entitlement changes in one transaction."""
    now = int(time.time())
    raw_id = notice.event_id or hashlib.sha256(raw_body).hexdigest()
    event_id = f"{provider}:{raw_id}"
    legacy_id = f"{notice.kind}:{raw_id}" if provider == "waffo" else raw_id
    response = {"ok": True, "eventId": raw_id, "eventType": notice.kind}
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        seen = conn.execute(
            "SELECT outcome, reason FROM webhook_events WHERE provider = ? AND event_id IN (?, ?)",
            (provider, event_id, legacy_id),
        ).fetchone()
        if seen:
            return {**response, "duplicate": True, "outcome": seen["outcome"], "reason": seen["reason"]}

        user_id = _resolve_webhook_user_id(conn, notice)
        conn.execute("""
            INSERT INTO webhook_events(event_id, provider, event_type, payload_json, processed_at, outcome,
                user_id, subscription_id, period_end, customer_id, order_id, payment_id)
            VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
        """, (event_id, provider, notice.kind, raw_body.decode("utf-8"), now, user_id, notice.subscription,
              notice.end, notice.customer, notice.order, notice.payment))

        def finish(outcome: str, reason: str = "", **extra) -> dict:
            conn.execute("UPDATE webhook_events SET outcome = ?, reason = ? WHERE event_id = ?",
                         (outcome, reason, event_id))
            return {**response, "outcome": outcome, "reason": reason, **extra}

        if notice.problem:
            return finish("pending", notice.problem)
        # Even if a reversal lacks an email, quarantine a matching payment that
        # arrives later. A human must reconcile the two before any grant.
        if any(word in notice.kind for word in ("refund", "chargeback", "dispute")):
            if provider == "waffo":
                outcome, reason = subscription_grants.reverse(conn,user_id,event_id,notice,now)
                if reason in ("refund","chargeback","spent_or_held_credits"):
                    sync_user_plan_state(conn,user_id,now)
                return finish(outcome,reason)
            return finish("pending", "reversal_requires_review")
        if not user_id:
            return finish("pending", "user_unverified")

        sub = None
        if notice.subscription:
            rows = conn.execute(
                "SELECT * FROM subscriptions WHERE provider = ? AND subscription_id = ?",
                (provider, notice.subscription),
            ).fetchall()
            if len(rows) > 1 or (rows and rows[0]["user_id"] != user_id):
                return finish("pending", "subscription_owner_mismatch")
            if rows:
                sub = rows[0]
                if notice.customer and sub["customer_id"] and notice.customer != sub["customer_id"]:
                    return finish("pending", "customer_mismatch")

        if notice.kind in _CANCEL | _EXPIRE:
            if not notice.end:
                # An undated retry may belong to an older cycle. The local
                # paid-through date still governs natural expiry.
                if sub and now >= sub["current_period_end"]:
                    sync_user_plan_state(conn, user_id, now=now)
                return finish("pending", "missing_period")
            if (notice.kind in _CANCEL and notice.subscription and notice.end > now
                    and (not sub or notice.end > sub["current_period_end"])):
                return finish("pending", "cancellation_before_payment")
            if not sub:
                return finish("pending", "unknown_subscription")
            end = sub["current_period_end"]
            if notice.end != end or (notice.start and notice.start != sub["current_period_start"]):
                return finish("pending", "period_mismatch")
            if notice.kind in _EXPIRE and now < end:
                return finish("pending", "early_expiration")
            if notice.kind in _CANCEL and now < end:
                conn.execute("UPDATE subscriptions SET status='canceled', cancel_at_period_end=1, "
                             "updated_at=? WHERE id=?", (now, sub["id"]))
            sync_user_plan_state(conn, user_id, now=now)
            return finish("applied")

        # Check both references. Legacy orders held one ID (either payment
        # or order), so check those in addition to the new receipt table.
        for column, value in (("order_id", notice.order), ("payment_id", notice.payment)):
            if not value:
                continue
            prior = conn.execute(
                f"SELECT user_id FROM payment_receipts WHERE provider=? AND {column}=? "
                "UNION ALL SELECT user_id FROM orders WHERE provider=? AND external_order_id=? AND status='paid'",
                (provider, value, provider, value),
            ).fetchall()
            if prior:
                if any(row["user_id"] != user_id for row in prior):
                    return finish("pending", "transaction_owner_mismatch")
                return finish("duplicate", "already_paid", alreadyGrantedForOrder=value)

        if not notice.paid:
            return finish("pending", "unverified_payment")
        product = next((p for p in products(provider) if p.product_id == notice.product_id), None)
        if not product or notice.meta.get("plan_code", product.plan) != product.plan:
            return finish("pending", "product_mismatch")
        if notice.cents != product.cents or notice.currency != product.currency:
            return finish("pending", "price_mismatch")
        if not notice.order and not notice.payment:
            return finish("pending", "missing_transaction")
        if conn.execute("""
            SELECT 1 FROM webhook_events WHERE provider=? AND outcome='pending' AND reason='reversal_requires_review'
            AND ((order_id<>'' AND order_id=?) OR (payment_id<>'' AND payment_id=?))
        """, (provider, notice.order, notice.payment)).fetchone():
            return finish("pending", "reversal_before_payment")

        annual = product.plan == "pro_annual"
        recurring = annual or product.plan == "pro_monthly"
        if recurring:
            if not notice.subscription or not notice.start or not notice.end:
                return finish("pending", "missing_period")
            duration = notice.end - notice.start
            if not (notice.start <= now < notice.end and
                    (364*86400 <= duration <= 367*86400 if annual else duration <= 32*86400)):
                return finish("pending", "invalid_period")
            if conn.execute(
                "SELECT 1 FROM payment_receipts WHERE provider=? AND subscription_id=? "
                "AND (period_start=? OR period_end=?)",
                (provider, notice.subscription, notice.start, notice.end),
            ).fetchone():
                return finish("duplicate", "period_already_paid")
            if sub and notice.start < sub["current_period_end"]:
                return finish("pending", "overlapping_period")
        elif not notice.order or notice.subscription:
            # A pass or credit pack has no subscription period to match
            # across event types. Use only the stable order as the anchor.
            return finish("pending", "ambiguous_order")

        conn.execute(
            "INSERT INTO payment_receipts(event_id, provider, user_id, product_id, plan_code, order_id, "
            "payment_id, subscription_id, period_start, period_end) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (event_id, provider, user_id, product.product_id, product.plan, notice.order, notice.payment,
             notice.subscription, notice.start if recurring else None, notice.end if recurring else None),
        )
        payment = dict(provider=provider, external_order_id=notice.order or notice.payment,
                       amount_cents=notice.cents, currency=notice.currency, now=now,
                       reason=f"{provider} {product.plan} ({notice.kind})")
        if product.plan == "credit_pack_100":
            grant_credit_pack(conn, user_id, credits=CREDIT_PACK_100, **payment)
        else:
            long_pass = product.plan == "pro_pass_90d"
            if recurring:
                subscription_grants.schedule(conn,event_id,notice.start,12 if annual else 1,PRO_MONTHLY_CREDITS)
            activate_pro_subscription(
                conn, user_id, order_type=product.plan, customer_id=notice.customer,
                subscription_id=notice.subscription, period_days=90 if long_pass else 30,
                credits=0 if recurring else (600 if long_pass else PRO_MONTHLY_CREDITS),
                period_start=notice.start if recurring else None, period_end=notice.end if recurring else None,
                **payment,
            )
            if recurring:
                # A cancellation can arrive before the paid notice. Carry it
                # forward only for the exact customer, subscription and end.
                canceled = conn.execute("""
                    UPDATE webhook_events SET outcome='applied', reason='matched_payment'
                    WHERE provider=? AND user_id=? AND subscription_id=? AND period_end=?
                      AND (customer_id='' OR customer_id=?)
                      AND outcome='pending' AND reason='cancellation_before_payment'
                """, (provider, user_id, notice.subscription, notice.end, notice.customer))
                if canceled.rowcount:
                    conn.execute("""
                        UPDATE subscriptions SET status='canceled', cancel_at_period_end=1
                        WHERE provider=? AND user_id=? AND subscription_id=? AND current_period_end=?
                    """, (provider, user_id, notice.subscription, notice.end))
        return finish("applied")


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

    return _process_notice("waffo", raw_body, waffo_notice(_webhook_payload(raw_body)))


def process_creem_webhook(raw_body: bytes, signature: str | None) -> dict:
    secret = os.getenv("CREEM_WEBHOOK_SECRET", "").strip()
    if not secret:
        raise HTTPException(status_code=503, detail="CREEM_WEBHOOK_SECRET is not configured")
    if not verify_hmac_sha256(raw_body, signature, secret):
        raise HTTPException(status_code=401, detail="Invalid Creem webhook signature")

    return _process_notice("creem", raw_body, creem_notice(_webhook_payload(raw_body)))


def process_lemonsqueezy_webhook(raw_body: bytes, signature: str | None) -> dict:
    secret = os.getenv("LEMONSQUEEZY_WEBHOOK_SECRET", "").strip()
    if not secret:
        raise HTTPException(status_code=503, detail="LEMONSQUEEZY_WEBHOOK_SECRET is not configured")
    if not verify_hmac_sha256(raw_body, signature, secret):
        raise HTTPException(status_code=401, detail="Invalid Lemon Squeezy webhook signature")

    return _process_notice("lemonsqueezy", raw_body, lemon_notice(_webhook_payload(raw_body)))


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
        conn.execute("BEGIN IMMEDIATE")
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
        sub = conn.execute(
            "SELECT provider, status, current_period_start, current_period_end, cancel_at_period_end "
            "FROM subscriptions WHERE user_id = ? ORDER BY current_period_end DESC LIMIT 1",
            (user_id,),
        ).fetchone()
        orders = conn.execute(
            "SELECT id, provider, external_order_id, order_type, amount_cents, currency, status, created_at, "
            "COALESCE((SELECT SUM(amount_cents) FROM payment_reversals WHERE order_row=o.id),0) AS reversed_cents "
            "FROM orders o WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 20",
            (user_id,),
        ).fetchall()
        allowed = pilot_allowed(conn, user_id, desktop=False)
        buckets = credit_ledger.balance(conn, user_id, now)
        next_grant = conn.execute("""SELECT g.grant_at,g.points FROM subscription_grants g
            JOIN payment_receipts p ON p.event_id=g.receipt_id WHERE p.user_id=? AND g.posted_at IS NULL
            AND g.stopped_at IS NULL ORDER BY g.grant_at LIMIT 1""",(user_id,)).fetchone()
    return {
        "plan": plan,
        "canPurchase":allowed,
        "balance":buckets,
        "nextGrant":dict(next_grant) if next_grant else None,
        "credits": buckets["available"],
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
            "SELECT COUNT(*) FROM users WHERE plan = 'pro' AND (plan_expires_at IS NULL OR plan_expires_at > ?)",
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
            "SELECT UPPER(currency) AS currency, SUM(amount_cents - COALESCE((SELECT SUM(r.amount_cents) "
            "FROM payment_reversals r WHERE r.order_row=o.id),0)) AS cents FROM orders o "
            "WHERE status='paid' AND amount_cents>0 GROUP BY UPPER(currency)"
        ).fetchall()
        rev_by_currency = {r["currency"]: round((r["cents"] or 0) / 100.0, 2) for r in rev_rows}

        where_clauses = []
        params: list = []
        if pf == "pro":
            where_clauses.append("(u.plan = 'pro' AND (u.plan_expires_at IS NULL OR u.plan_expires_at > ?))")
            params.append(now)
        elif pf == "free":
            where_clauses.append("(u.plan != 'pro' OR (u.plan_expires_at IS NOT NULL AND u.plan_expires_at <= ?))")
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
            eff_plan = "pro" if (r["plan"] == "pro" and (r["plan_expires_at"] is None or r["plan_expires_at"] > now)) else "free"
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
            SELECT event_id, provider, event_type, processed_at, outcome, reason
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
                subscription_id=f"admin_{user_id}_{secrets.token_hex(12)}",
                external_order_id=f"admin_pro_{secrets.token_hex(12)}",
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
            conn.execute("""UPDATE subscription_grants SET stopped_at=?
                            WHERE posted_at IS NULL AND stopped_at IS NULL AND receipt_id IN
                            (SELECT event_id FROM payment_receipts WHERE user_id=?)""", (now,user_id))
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
