"""Normalize signed payment notices and keep evidence of each applied purchase."""

import os
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, InvalidOperation


def init_payment_schema(conn):
    # Keep historical webhook IDs and orders untouched. Existing rows cannot
    # reliably be assigned a subscription period or a second payment identifier.
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(webhook_events)")}
    for column, definition in (
        ("outcome", "TEXT NOT NULL DEFAULT 'legacy'"), ("reason", "TEXT NOT NULL DEFAULT ''"),
        ("user_id", "INTEGER"), ("subscription_id", "TEXT"), ("period_end", "INTEGER"),
        ("customer_id", "TEXT"), ("order_id", "TEXT"), ("payment_id", "TEXT"),
    ):
        if column not in columns:
            conn.execute(f"ALTER TABLE webhook_events ADD COLUMN {column} {definition}")
    conn.execute("""CREATE INDEX IF NOT EXISTS idx_pending_webhooks
                    ON webhook_events(provider, reason) WHERE outcome='pending'""")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS payment_receipts (
            event_id TEXT PRIMARY KEY REFERENCES webhook_events(event_id),
            provider TEXT NOT NULL,
            user_id INTEGER NOT NULL REFERENCES users(id),
            product_id TEXT NOT NULL,
            plan_code TEXT NOT NULL,
            order_id TEXT NOT NULL,
            payment_id TEXT NOT NULL,
            subscription_id TEXT NOT NULL,
            period_start INTEGER,
            period_end INTEGER,
            CHECK(order_id <> '' OR payment_id <> '')
        )
    """)
    for column in ("order_id", "payment_id"):
        conn.execute(f"""
            CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_{column}
            ON payment_receipts(provider, {column}) WHERE {column} <> ''
        """)
    for column in ("period_start", "period_end"):
        conn.execute(f"""
            CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_{column}
            ON payment_receipts(provider, subscription_id, {column})
            WHERE subscription_id <> '' AND {column} IS NOT NULL
        """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_orders_external ON orders(provider, external_order_id)")
    import subscription_grants
    subscription_grants.init_schema(conn)


@dataclass(frozen=True)
class Product:
    plan: str
    product_id: str
    currency: str
    cents: int


def products(provider: str) -> list[Product]:
    """Checkout and settlement must use exactly the same unambiguous SKU."""
    monthly_key = {
        "waffo": "WAFFO_PRO_MONTHLY_ID",
        "creem": "CREEM_PRO_PRODUCT_ID",
        "lemonsqueezy": "LEMONSQUEEZY_PRO_VARIANT_ID",
    }[provider]
    catalog = [Product("pro_monthly", os.getenv(monthly_key, "").strip(), "USD", 2900)]
    if provider == "waffo":
        if os.getenv("BCL_WAFFO_ANNUAL_ENABLED") == "1":
            catalog.append(Product("pro_annual", os.getenv("WAFFO_PRO_ANNUAL_ID", "").strip(), "USD",
                                   _cents(os.getenv("WAFFO_PRO_ANNUAL_AMOUNT_CENTS"))))
        catalog.extend([
            Product("pro_pass_30d", os.getenv("WAFFO_PASS_30D_ID", "").strip(), "CNY", 19900),
            Product("pro_pass_90d", os.getenv("WAFFO_PASS_90D_ID", "").strip(), "CNY",
                    _cents(os.getenv("WAFFO_PASS_90D_AMOUNT_CENTS"))),
            Product("credit_pack_100", os.getenv("WAFFO_CREDIT_PACK_ID", "").strip(), "CNY", 4900),
        ])
    ids = [p.product_id for p in catalog]
    return [p for p in catalog if p.product_id and ids.count(p.product_id) == 1 and p.cents > 0]


def _cents(value, *, decimal_units=False) -> int:
    # Reject ambiguous, rounded and non-finite amounts.
    try:
        amount = Decimal(str(value))
        if not amount.is_finite() or amount <= 0 or amount > 10**10:
            return 0
        if decimal_units:
            amount *= 100
        return int(amount) if amount == amount.to_integral_value() else 0
    except (InvalidOperation, ValueError, OverflowError):
        return 0


def _timestamp(value) -> int | None:
    try:
        if str(value).isascii() and str(value).isdigit():
            stamp = int(value)
            if stamp > 10**12:
                stamp //= 1000
        else:
            date = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
            if not date.tzinfo:
                return None
            stamp = int(date.timestamp())
        return stamp if 0 < stamp < 2**63 else None
    except (ValueError, OverflowError, OSError):
        return None


def _object(value) -> dict:
    return value if isinstance(value, dict) else {}


def _id(value) -> str:
    if isinstance(value, dict):
        value = value.get("id")
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        return ""
    return str(value).strip()


@dataclass(frozen=True, kw_only=True)
class Notice:
    event_id: str
    kind: str
    meta: dict
    email: str
    customer: str
    subscription: str
    order: str
    payment: str
    product_id: str
    cents: int
    currency: str
    paid: bool
    start: int | None
    end: int | None
    problem: str = ""
    reversal_id: str = ""
    reversal_cents: int = 0


def _period(obj: dict) -> tuple[int | None, int | None]:
    return (
        _timestamp(obj.get("current_period_start") or obj.get("currentPeriodStart")
                   or obj.get("current_period_start_date") or obj.get("period_start")),
        _timestamp(obj.get("current_period_end") or obj.get("currentPeriodEnd")
                   or obj.get("current_period_end_date") or obj.get("period_end") or obj.get("ends_at")),
    )


def _paid(status, implied=False) -> bool:
    if status is None:
        return implied
    status = str(status).strip().lower()
    return status in ("paid", "succeeded", "success") or (implied and status == "completed")


def waffo_notice(payload: dict) -> Notice:
    obj = _object(payload.get("data") or payload.get("object"))
    kind = _id(payload.get("eventType") or payload.get("event_type") or payload.get("type"))
    store = os.getenv("WAFFO_STORE_ID", "").strip()
    mode = os.getenv("WAFFO_EXPECTED_MODE", "").strip().lower()
    problem = ""
    if store and _id(payload.get("storeId")) != store:
        problem = "store_mismatch"
    elif mode and _id(payload.get("mode")).lower() != mode:
        problem = "mode_mismatch"
    cents = _cents(obj.get("chargedAmount", obj.get("total")), decimal_units=True)
    if "amount_cents" in obj:
        if "chargedAmount" in obj and cents != _cents(obj["amount_cents"]):
            problem = "price_mismatch"
        cents = _cents(obj["amount_cents"])
    paid_event = kind in ("order.completed", "order.paid", "payment.succeeded",
                          "subscription.paid", "subscription.payment_succeeded")
    status = obj.get("paymentStatus", obj.get("payment_status", obj.get("status")))
    start, end = _period({**obj, **_object(obj.get("subscription"))})
    prefix = "chargeback" if kind == "chargeback.lost" else "refund"
    reversed_cents = (_cents(obj[prefix+"AmountCents"]) if prefix+"AmountCents" in obj
                      else _cents(obj.get(prefix+"Amount"),decimal_units=True))
    if reversed_cents and str(obj.get(prefix+"Status","completed")).lower() not in ("completed","succeeded","lost"):
        problem = "unverified_reversal"
    return Notice(
        event_id=_id(payload.get("eventId") or payload.get("id")),
        kind=kind,
        meta=_object(obj.get("orderMetadata") or obj.get("metadata") or payload.get("metadata")),
        email=_id(obj.get("buyerEmail") or obj.get("customer_email") or _object(obj.get("customer")).get("email")),
        customer=_id(obj.get("customer") or obj.get("customerId")),
        subscription=_id(obj.get("subscriptionId") or obj.get("subscription_id") or obj.get("subscription")),
        order=_id(obj.get("orderId") or obj.get("order_id")),
        payment=_id(obj.get("paymentId") or obj.get("payment_id")),
        product_id=_id(obj.get("productId") or obj.get("product_id")),
        cents=cents,
        currency=_id(obj.get("currency")).upper(),
        paid=(paid_event or kind == "checkout.completed") and _paid(status, paid_event),
        reversal_id=_id(obj.get(prefix+"Id")), reversal_cents=reversed_cents,
        start=start, end=end, problem=problem,
    )


def creem_notice(payload: dict) -> Notice:
    obj = _object(payload.get("object") or payload.get("data"))
    kind = _id(payload.get("eventType") or payload.get("type"))
    order = _object(obj.get("order"))
    sub = _object(obj.get("subscription"))
    transaction = _object(obj.get("last_transaction"))
    charge = order or transaction or obj
    status = charge.get("payment_status") or charge.get("status")
    # A checkout ID does not identify a payment. A subscription's own ID
    # identifies the contract, not any particular renewal.
    sub_id = _id(obj.get("subscription") or obj.get("subscription_id")
                 or (obj.get("id") if kind.startswith("subscription.") else None))
    primary = _id(order.get("product_id") or order.get("product"))
    product = _id(obj.get("product") or obj.get("product_id") or sub.get("product"))
    problem = "product_mismatch" if primary and product and primary != product else ""
    start, end = _period({**obj, **sub})
    return Notice(
        event_id=_id(payload.get("id")),
        kind=kind,
        meta=_object(obj.get("metadata") or payload.get("metadata")),
        email=_id(_object(obj.get("customer")).get("email")),
        customer=_id(obj.get("customer")),
        subscription=sub_id,
        order=_id(obj.get("order") or obj.get("order_id") or transaction.get("order_id")),
        payment=_id(obj.get("last_transaction") or obj.get("transaction_id") or order.get("transaction")),
        product_id=primary or product,
        cents=_cents(charge.get("amount_paid", charge.get("amount"))),
        currency=_id(charge.get("currency")).upper(),
        paid=kind in ("checkout.completed", "subscription.paid") and _paid(status, kind == "subscription.paid"),
        start=start, end=end, problem=problem,
    )


def lemon_notice(payload: dict) -> Notice:
    meta = _object(payload.get("meta"))
    kind = _id(meta.get("event_name"))
    data = _object(payload.get("data"))
    attrs = _object(data.get("attributes"))
    store = os.getenv("LEMONSQUEEZY_STORE_ID", "").strip()
    problem = "store_mismatch" if store and _id(attrs.get("store_id")) != store else ""
    is_invoice = kind == "subscription_payment_success"
    is_sub = kind in ("subscription_created", "subscription_cancelled", "subscription_expired")
    start, end = _period(attrs)
    return Notice(
        event_id=_id(meta.get("webhook_id")),
        kind=kind,
        meta=_object(meta.get("custom_data")),
        email=_id(attrs.get("user_email")),
        customer=_id(attrs.get("customer_id")),
        subscription=_id(attrs.get("subscription_id") or (data.get("id") if is_sub else None)),
        order=_id(attrs.get("order_id") or (data.get("id") if kind == "order_created" else None)),
        payment=_id(attrs.get("payment_id") or (data.get("id") if is_invoice else None)),
        product_id=_id(attrs.get("variant_id") or _object(attrs.get("first_order_item")).get("variant_id")),
        cents=_cents(attrs.get("total")),
        currency=_id(attrs.get("currency")).upper(),
        paid=(is_invoice or kind == "order_created") and _paid(attrs.get("status"), is_invoice),
        start=start, end=end, problem=problem,
    )
