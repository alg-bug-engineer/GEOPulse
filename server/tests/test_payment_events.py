"""T09 uses fake signed notices, a temporary SQLite database and no remote checkout."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import billing
import db

START = 1_800_000_000
END = START + 31 * 86400
USER = {"id": 1, "email": "buyer@example.test"}
PROVIDERS = ("waffo", "creem", "lemonsqueezy")


@pytest.fixture(autouse=True)
def isolated_payments(tmp_path, monkeypatch):
    monkeypatch.setenv("BCL_PILOT_ONLY", "0")
    for key in list(os.environ):
        if key.startswith(("WAFFO_", "CREEM_", "LEMONSQUEEZY_")):
            monkeypatch.delenv(key)
    for provider in PROVIDERS:
        monkeypatch.setenv(f"{provider.upper()}_WEBHOOK_SECRET", "fake")
    monkeypatch.setenv("WAFFO_PRO_MONTHLY_ID", "monthly")
    monkeypatch.setenv("CREEM_PRO_PRODUCT_ID", "monthly")
    monkeypatch.setenv("LEMONSQUEEZY_PRO_VARIANT_ID", "monthly")
    monkeypatch.setenv("BCL_DB_PATH", str(tmp_path / "payments.db"))
    clock = SimpleNamespace(now=START + 86400)
    monkeypatch.setattr(billing, "time", SimpleNamespace(time=lambda: clock.now))
    db.init_db()
    with db.get_conn() as conn:
        conn.executemany("INSERT INTO users(email, created_at) VALUES (?, ?)",
                         [(USER["email"], START), ("other@example.test", START)])
    return clock


def send(provider, event):
    raw = json.dumps(event).encode()
    sig = hmac.new(b"fake", raw, hashlib.sha256).hexdigest()
    return getattr(billing, f"process_{provider}_webhook")(raw, sig)


def monthly(provider, event_id, action="pay", order="order1", payment="payment1", start=START, end=END):
    if provider == "waffo":
        kind = {"pay": "order.completed", "renew": "subscription.payment_succeeded",
                "cancel": "subscription.cancelled", "expire": "subscription.expired"}[action]
        return {"eventId": event_id, "eventType": kind, "data": {
            "subscriptionId": "sub", "orderId": order, "paymentId": payment,
            "buyerEmail": USER["email"], "productId": "monthly", "currency": "USD",
            "chargedAmount": "29.00", "currentPeriodStart": start * 1000, "currentPeriodEnd": end * 1000,
        }}
    if provider == "creem":
        kind = {"pay": "checkout.completed", "renew": "subscription.paid",
                "cancel": "subscription.canceled", "expire": "subscription.expired"}[action]
        return {"id": event_id, "eventType": kind, "object": {
            "id": "checkout" if action == "pay" else "sub",
            "subscription": {"id": "sub"} if action == "pay" else None,
            "current_period_start_date": datetime.fromtimestamp(start, timezone.utc).isoformat(),
            "current_period_end_date": datetime.fromtimestamp(end, timezone.utc).isoformat(),
            "order": {"id": order, "transaction": payment, "amount_paid": 2900,
                      "currency": "USD", "status": "paid", "product_id": "monthly"},
            "customer": {"email": USER["email"]},
        }}
    kind = {"pay": "order_created", "renew": "subscription_payment_success",
            "cancel": "subscription_cancelled", "expire": "subscription_expired"}[action]
    return {"meta": {"event_name": kind, "webhook_id": event_id},
            "data": {"id": "sub" if action in ("cancel", "expire") else payment, "attributes": {
                "user_email": USER["email"], "order_id": order, "payment_id": payment,
                "subscription_id": "sub", "total": 2900, "currency": "USD", "status": "paid",
                "variant_id": "monthly", "current_period_start": start, "current_period_end": end,
            }}}


@pytest.mark.parametrize("provider", PROVIDERS)
def test_replays_same_payment_multiple_ids_and_paid_until_canceled_period_end(provider, isolated_payments):
    event = monthly(provider, "e1")
    assert send(provider, event)["outcome"] == "applied"
    assert send(provider, event)["duplicate"]
    assert send(provider, monthly(provider, "e2", "renew", payment="other"))["outcome"] == "duplicate"
    assert send(provider, monthly(provider, "e3", "renew", order="other"))["outcome"] == "duplicate"
    assert send(provider, monthly(provider, "e4", "renew", "o2", "p2"))["reason"] == "period_already_paid"
    assert send(provider, monthly(provider, "e5", "cancel"))["outcome"] == "applied"
    assert send(provider, monthly(provider, "e6", "expire"))["reason"] == "early_expiration"
    isolated_payments.now = END - 1
    status = billing.get_billing_status(1)
    assert (status["plan"], status["planExpiresAt"], status["credits"]) == ("pro", END, 205)
    assert status["subscription"]["cancel_at_period_end"] == 1
    assert status["subscription"]["status"] == "canceled"
    assert len(status["orders"]) == 1
    isolated_payments.now = END
    assert billing.get_billing_status(1)["plan"] == "free"
    assert send(provider, monthly(provider, "e7", "expire"))["outcome"] == "applied"
    assert billing.get_billing_status(1)["subscription"]["status"] == "expired"


@pytest.mark.parametrize("provider", PROVIDERS)
def test_late_old_notifications_do_not_shorten_renewal_or_give_extra_days(provider, isolated_payments):
    assert send(provider, monthly(provider, "new", "pay"))["outcome"] == "applied"
    isolated_payments.now = END
    future = END + 28 * 86400
    renewal = monthly(provider, "next", "renew", "o2", "p2", END, future)
    assert send(provider, renewal)["outcome"] == "applied"
    for action in ("expire", "cancel", "pay"):
        late = monthly(provider, f"old-{action}", action, "o3", "p3")
        assert send(provider, late)["outcome"] == "pending"
    status = billing.get_billing_status(1)
    assert (status["planExpiresAt"], status["credits"]) == (future, 405)
    assert status["subscription"]["status"] == "active"
    assert len(status["orders"]) == 2


@pytest.mark.parametrize("provider", PROVIDERS)
def test_missing_sku_never_falls_back_to_monthly(provider, monkeypatch):
    monkeypatch.setenv("CREEM_API_KEY", "fake")
    monkeypatch.setenv("LEMONSQUEEZY_API_KEY", "fake")
    monkeypatch.setenv("LEMONSQUEEZY_STORE_ID", "fake")
    monkeypatch.setenv("WAFFO_PRIVATE_KEY", "fake")
    monkeypatch.setenv("WAFFO_MERCHANT_ID", "fake")
    monkeypatch.setattr(billing.httpx, "AsyncClient", lambda **kw: pytest.fail("unexpected request"))
    assert billing.get_payment_provider_status()[provider]
    with pytest.raises(HTTPException) as error:
        asyncio.run(billing.create_checkout_session(USER, provider, "pro_pass_30d"))
    assert error.value.status_code == 503


@pytest.mark.parametrize(("changes", "reason"), [
    ({"productId": ""}, "product_mismatch"),
    ({"productId": "unknown"}, "product_mismatch"),
    ({"metadata": {"plan_code": "credit_pack_100"}}, "product_mismatch"),
    ({"metadata": {"user_id": 2}}, "user_unverified"),
    ({"status": "failed"}, "unverified_payment"),
    ({"currency": "CNY"}, "price_mismatch"),
    ({"chargedAmount": "0.00"}, "price_mismatch"),
    ({"chargedAmount": "29.001"}, "price_mismatch"),
    ({"orderId": None, "paymentId": None}, "missing_transaction"),
    ({"currentPeriodEnd": "not a date"}, "missing_period"),
    ({"currentPeriodStart": END + 1}, "invalid_period"),
])
def test_incomplete_or_conflicting_facts_remain_visible_to_admin(changes, reason):
    event = monthly("waffo", "evt")
    event["data"].update(changes)
    response = send("waffo", event)
    assert (response["outcome"], response["reason"]) == ("pending", reason)
    status = billing.get_billing_status(1)
    assert (status["plan"], status["credits"], status["orders"]) == ("free", 5, [])
    assert billing.get_billing_status(2)["credits"] == 5
    review = billing.get_admin_users_overview()["webhooks"][0]
    assert review["outcome"] == "pending" and review["reason"] == reason
    assert "payload_json" not in review


def test_ambiguous_provider_objects_never_trigger_grants():
    checkout = monthly("creem", "old-checkout")
    del checkout["object"]["order"]
    checkout["object"].update({"amount": 2900, "currency": "USD", "product_id": "monthly", "status": "paid"})
    assert send("creem", checkout)["reason"] == "missing_transaction"
    subscription = monthly("creem", "active")
    subscription["eventType"] = "subscription.active"
    assert send("creem", subscription)["reason"] == "unverified_payment"
    ls = monthly("lemonsqueezy", "old-order")
    del ls["data"]["attributes"]["variant_id"]
    assert send("lemonsqueezy", ls)["reason"] == "product_mismatch"
    assert billing.get_billing_status(1)["credits"] == 5


def test_unmatched_cancellation_and_reversal_do_not_revoke_other_entitlements():
    assert send("waffo", monthly("waffo", "paid"))["outcome"] == "applied"
    cancellation = monthly("waffo", "no-id", "cancel")
    del cancellation["data"]["subscriptionId"]
    assert send("waffo", cancellation)["reason"] == "unknown_subscription"
    for kind in ("refund.completed", "chargeback.filed"):
        reversal = monthly("waffo", kind)
        reversal["eventType"] = kind
        assert send("waffo", reversal)["reason"] == "reversal_requires_review"
    status = billing.get_billing_status(1)
    assert status["subscription"]["status"] == "active"
    assert status["planExpiresAt"] == END


def test_concurrent_delivery_and_legacy_migration():
    with db.get_conn() as conn:
        conn.execute("INSERT INTO orders(user_id, provider, external_order_id, created_at) "
                     "VALUES(1, 'creem', 'legacy', ?)", (START,))
    db.init_db()
    legacy = monthly("creem", "old", order="legacy")
    assert send("creem", legacy)["outcome"] == "duplicate"
    events = [monthly("creem", f"evt-{i}") for i in range(6)]
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(lambda event: send("creem", event)["outcome"], events))
    assert results.count("applied") == 1
    assert results.count("duplicate") == 5
    db.init_db()
    with db.get_conn() as conn:
        assert conn.execute("SELECT COUNT(*) FROM payment_receipts").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM credit_logs").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM webhook_events").fetchone()[0] == 7
    assert billing.get_billing_status(1)["credits"] == 205


def test_interruption_rolls_back_receipt_and_credit_before_retry(monkeypatch):
    actual_activate = billing.activate_pro_subscription

    def interrupted(*args, **kwargs):
        actual_activate(*args, **kwargs)
        raise RuntimeError("interrupted before settlement")

    with monkeypatch.context() as patch:
        patch.setattr(billing, "activate_pro_subscription", interrupted)
        with pytest.raises(RuntimeError, match="interrupted"):
            send("creem", monthly("creem", "payment"))
    with db.get_conn() as conn:
        for table in ("orders", "payment_receipts", "webhook_events", "credit_logs", "subscriptions"):
            assert conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0
    assert billing.get_billing_status(1)["credits"] == 5
    assert send("creem", monthly("creem", "payment"))["outcome"] == "applied"
    assert billing.get_billing_status(1)["credits"] == 205


def test_waffo_pass_requires_price_and_unique_product_mapping(monkeypatch, isolated_payments):
    monkeypatch.setenv("WAFFO_PASS_90D_ID", "pass90")
    with pytest.raises(HTTPException) as error:
        asyncio.run(billing.create_checkout_session(USER, "waffo", "pro_pass_90d"))
    assert error.value.status_code == 503
    monkeypatch.setenv("WAFFO_PASS_90D_AMOUNT_CENTS", "43210")
    event = {"id": "pass", "eventType": "payment.succeeded", "data": {
        "orderId": "order", "productId": "pass90", "buyerEmail": USER["email"],
        "amount_cents": 43210, "currency": "CNY",
    }}
    monkeypatch.setenv("WAFFO_CREDIT_PACK_ID", "pass90")
    assert send("waffo", event)["reason"] == "product_mismatch"
    monkeypatch.delenv("WAFFO_CREDIT_PACK_ID")
    event["id"] = "pass-paid"
    assert send("waffo", event)["outcome"] == "applied"
    status = billing.get_billing_status(1)
    assert status["orders"][0]["order_type"] == "pro_pass_90d"
    assert status["credits"] == 605
    assert status["planExpiresAt"] == isolated_payments.now + 90 * 86400


@pytest.mark.parametrize("provider", PROVIDERS)
def test_cancellation_arriving_first_is_matched_only_to_the_paid_period(provider, isolated_payments):
    cancellation = monthly(provider, "cancel", "cancel")
    assert send(provider, cancellation)["reason"] == "cancellation_before_payment"
    assert billing.get_billing_status(1)["plan"] == "free"
    assert send(provider, monthly(provider, "paid"))["outcome"] == "applied"
    status = billing.get_billing_status(1)
    assert status["planExpiresAt"] == END
    assert status["subscription"]["cancel_at_period_end"] == 1
    assert status["subscription"]["status"] == "canceled"
    assert send(provider, cancellation)["outcome"] == "applied"
    isolated_payments.now = END
    assert billing.get_billing_status(1)["plan"] == "free"


def test_reversal_arriving_before_transaction_quarantines_matching_payment_only():
    reversal = monthly("waffo", "refund")
    reversal["eventType"] = "order.refunded"
    del reversal["data"]["buyerEmail"]
    assert send("waffo", reversal)["reason"] == "reversal_requires_review"
    assert send("waffo", monthly("waffo", "paid"))["reason"] == "reversal_before_payment"
    assert billing.get_billing_status(1)["credits"] == 5
    assert send("waffo", monthly("waffo", "paid2", order="o2", payment="p2"))["outcome"] == "applied"


def test_payment_identifiers_are_scoped_by_provider_and_legacy_events_survive():
    with db.get_conn() as conn:
        conn.execute("INSERT INTO webhook_events(event_id, provider, event_type, payload_json, processed_at) "
                     "VALUES('old', 'creem', 'checkout.completed', '{}', ?)", (START,))
    db.init_db()
    assert send("creem", monthly("creem", "old"))["duplicate"]
    assert billing.get_billing_status(1)["credits"] == 5
    for provider in PROVIDERS:
        assert send(provider, monthly(provider, "shared"))["outcome"] == "applied"
    status = billing.get_billing_status(1)
    assert status["credits"] == 605
    assert len(status["orders"]) == 3
    assert status["planExpiresAt"] == END


@pytest.mark.parametrize("provider", PROVIDERS)
def test_checkout_requires_configured_callback_verification(provider, monkeypatch):
    for key in ("CREEM_API_KEY", "LEMONSQUEEZY_API_KEY", "LEMONSQUEEZY_STORE_ID",
                "WAFFO_PRIVATE_KEY", "WAFFO_MERCHANT_ID"):
        monkeypatch.setenv(key, "fake")
    monkeypatch.delenv(provider.upper() + "_WEBHOOK_SECRET")
    monkeypatch.setattr(billing.httpx, "AsyncClient", lambda **kw: pytest.fail("unexpected request"))
    assert not billing.get_payment_provider_status()[provider]
    with pytest.raises(HTTPException) as error:
        asyncio.run(billing.create_checkout_session(USER, provider, "pro_monthly"))
    assert error.value.status_code == 503


@pytest.mark.parametrize("provider", PROVIDERS)
def test_undated_late_subscription_events_cannot_cancel_a_new_paid_period(provider, isolated_payments):
    assert send(provider, monthly(provider, "first"))["outcome"] == "applied"
    isolated_payments.now = END
    future = END + 28 * 86400
    assert send(provider, monthly(provider, "next", "renew", "o2", "p2", END, future))["outcome"] == "applied"
    for action in ("cancel", "expire"):
        late = monthly(provider, f"undated-{action}", action)
        if provider == "waffo":
            fields = late["data"]
        elif provider == "creem":
            fields = late["object"]
        else:
            fields = late["data"]["attributes"]
        for key in list(fields):
            if "period" in key.lower():
                del fields[key]
        response = send(provider, late)
        assert (response["outcome"], response["reason"]) == ("pending", "missing_period")
        assert send(provider, late)["duplicate"]
    status = billing.get_billing_status(1)
    assert (status["plan"], status["planExpiresAt"], status["credits"]) == ("pro", future, 405)
    assert status["subscription"]["status"] == "active"
    assert status["subscription"]["cancel_at_period_end"] == 0


@pytest.mark.parametrize("purchase", ["monthly", "pass"])
def test_first_purchase_preserves_legacy_fixed_term_once(purchase, isolated_payments, monkeypatch):
    legacy_end = isolated_payments.now + 60 * 86400
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET plan='pro', plan_expires_at=? WHERE id=1", (legacy_end,))
    assert billing.get_billing_status(1)["planExpiresAt"] == legacy_end
    if purchase == "monthly":
        event = monthly("waffo", "monthly")
        expected_end = legacy_end  # A dated paid cycle overlaps the old grant.
    else:
        monkeypatch.setenv("WAFFO_PASS_30D_ID", "pass30")
        event = {"id": "pass", "eventType": "payment.succeeded", "data": {
            "orderId": "order", "productId": "pass30", "buyerEmail": USER["email"],
            "amount_cents": 19900, "currency": "CNY",
        }}
        expected_end = legacy_end + 30 * 86400
    assert send("waffo", event)["outcome"] == "applied"
    assert send("waffo", event)["duplicate"]
    status = billing.get_billing_status(1)
    assert status["planExpiresAt"] == expected_end
    assert (status["credits"], len(status["orders"])) == (205, 1)
    with db.get_conn() as conn:
        assert conn.execute("SELECT COUNT(*) FROM credit_logs").fetchone()[0] == 1
        if purchase == "monthly":
            sub = conn.execute("SELECT current_period_end FROM subscriptions WHERE provider='waffo'").fetchone()
            assert sub["current_period_end"] == END
    isolated_payments.now = expected_end - 1
    assert billing.get_billing_status(1)["plan"] == "pro"
    isolated_payments.now = expected_end
    assert billing.get_billing_status(1)["plan"] == "free"


@pytest.mark.parametrize("old_end", [None, START])
def test_no_new_term_for_missing_or_expired_legacy_dates(old_end):
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET plan='pro', plan_expires_at=? WHERE id=1", (old_end,))
    assert send("creem", monthly("creem", "monthly"))["outcome"] == "applied"
    assert billing.get_billing_status(1)["planExpiresAt"] == END
    with db.get_conn() as conn:
        assert conn.execute("SELECT COUNT(*) FROM subscriptions").fetchone()[0] == 1


def annual(monkeypatch, clock):
    start = int(datetime(2028,1,31,15,30,tzinfo=timezone.utc).timestamp())
    end = int(datetime(2029,1,31,15,30,tzinfo=timezone.utc).timestamp())
    clock.now = start
    monkeypatch.setenv("WAFFO_MERCHANT_ID","mock")
    monkeypatch.setenv("WAFFO_PRIVATE_KEY","mock")
    monkeypatch.setenv("WAFFO_PRO_ANNUAL_ID","annual")
    monkeypatch.setenv("WAFFO_PRO_ANNUAL_AMOUNT_CENTS","29000")
    event = monthly("waffo","year",start=start,end=end)
    event["data"].update(productId="annual",chargedAmount="290.00")
    return event


def test_annual_installments_anchor_leap_day_and_catch_up(monkeypatch, isolated_payments):
    clock = isolated_payments
    event = annual(monkeypatch, clock)
    monkeypatch.delenv("BCL_WAFFO_ANNUAL_ENABLED", raising=False)
    assert all(p["periods"]==1 for p in billing.available_products()["items"])
    monkeypatch.setenv("BCL_WAFFO_ANNUAL_ENABLED","1")
    assert next(p for p in billing.available_products()["items"] if p["periods"]==12) == {
        "provider":"waffo","planCode":"pro_annual","currency":"USD","amountCents":29000,
        "creditsPerPeriod":200,"periods":12}
    assert send("waffo",event)["outcome"]=="applied"
    assert send("waffo",dict(event,eventId="again"))["outcome"]=="duplicate"
    with db.get_conn() as conn:
        due = [r[0] for r in conn.execute("SELECT grant_at FROM subscription_grants ORDER BY installment")]
    assert len(due)==12
    assert [datetime.fromtimestamp(t, timezone.utc).day for t in due] == [31,29,31,30,31,30,31,31,30,31,30,31]
    assert billing.get_billing_status(1)["credits"]==205
    clock.now = due[1]-1
    assert billing.get_billing_status(1)["credits"]==205
    clock.now = due[1]
    assert billing.get_billing_status(1)["credits"]==405
    clock.now = due[8]
    db.init_db()
    with db.get_conn() as conn:
        assert billing.subscription_grants.post_due(conn,clock.now)==7
        assert billing.subscription_grants.post_due(conn,clock.now)==0
    assert billing.get_billing_status(1)["credits"]==1805
    clock.now = event["data"]["currentPeriodEnd"]//1000
    expired = billing.get_billing_status(1)
    assert (expired["plan"], expired["credits"], expired["balance"]["retained"]) == ("free", 5, 2400)
    with db.get_conn() as conn:
        assert conn.execute("SELECT credits FROM users WHERE id=1").fetchone()[0] == 2405
        assert conn.execute("SELECT COUNT(*) FROM subscription_grants WHERE posted_at IS NOT NULL").fetchone()[0]==12


def test_partial_refund_then_full_reclaims_only_original_lot(isolated_payments):
    event = monthly("waffo","pay")
    assert send("waffo",event)["outcome"]=="applied"
    event.update(eventType="refund.completed",eventId="refund1")
    event["data"].update(refundId="a", refundAmountCents=900)
    assert send("waffo",event)["reason"]=="partial_refund_recorded"
    assert send("waffo",dict(event,eventId="retry"))["outcome"]=="duplicate"
    assert billing.get_billing_status(1)["credits"]==205
    with db.get_conn() as conn:
        import pilot_admin
        from workspace_schema import ensure_workspace
        account = {"userId":1, "workspaceId":ensure_workspace(conn,1,START)}
        assert pilot_admin._workspace(conn,account)["payments"] == [
            {"currency":"USD","grossCents":2900,"reversedCents":900,"netCents":2000}]
    event["data"].update(refundId="b",refundAmountCents=2000)
    assert send("waffo",dict(event,eventId="refund2"))["outcome"]=="applied"
    status = billing.get_billing_status(1)
    assert (status["credits"],status["plan"])==(5,"free")
    with db.get_conn() as conn:
        assert tuple(conn.execute("SELECT SUM(amount_cents),SUM(credits_reversed) FROM payment_reversals").fetchone())==(2900,200)


def test_annual_chargeback_stops_future_months(monkeypatch, isolated_payments):
    clock = isolated_payments
    event = annual(monkeypatch,clock)
    monkeypatch.setenv("BCL_WAFFO_ANNUAL_ENABLED","1")
    assert send("waffo",event)["outcome"]=="applied"
    event.update(eventType="chargeback.lost",eventId="dispute")
    event["data"].update(chargebackId="cb",chargebackAmount="290.00")
    assert send("waffo",event)["reason"]=="chargeback"
    clock.now += 320*86400
    assert billing.get_billing_status(1)["credits"]==5
    assert billing.get_billing_status(1)["plan"]=="free"
    with db.get_conn() as conn:
        assert conn.execute("SELECT COUNT(*) FROM subscription_grants WHERE stopped_at IS NOT NULL").fetchone()[0]==11


def test_chargeback_old_invoice_leaves_renewal_intact(isolated_payments):
    event = monthly("waffo","pay")
    assert send("waffo",event)["outcome"]=="applied"
    isolated_payments.now=END
    next_end = END+30*86400
    assert send("waffo",monthly("waffo","next","renew","o2","p2",END,next_end))["outcome"]=="applied"
    event.update(eventType="chargeback.lost",eventId="dispute")
    event["data"].update(chargebackId="cb",chargebackAmountCents=2900)
    assert send("waffo",event)["reason"]=="chargeback"
    status = billing.get_billing_status(1)
    assert (status["credits"],status["planExpiresAt"])==(205,next_end)


def test_refunded_hold_cannot_reappear_after_reconciliation(monkeypatch, isolated_payments):
    import analysis_requests
    import credit_ledger
    db.init_db()
    event = monthly("waffo","pay")
    monkeypatch.setenv("BCL_PAUSE_CHECKOUT","1")
    assert send("waffo",event)["outcome"]=="applied"
    with db.get_conn() as conn:
        credit_ledger.reserve(conn,1,"hold",3,START)
        conn.execute("""INSERT INTO analysis_requests(user_id,request_id,legacy,feature,input_hash,points,
            price_version,state,created_at,updated_at) VALUES(1,'hold',0,'matrix','test',3,'v1','unknown',1,1)""")
    event.update(eventType="refund.completed",eventId="refund")
    event["data"].update(refundId="ref",refundAmountCents=2900)
    assert send("waffo",event)["reason"]=="spent_or_held_credits"
    assert billing.get_billing_status(1)["balance"]["reserved"]==3
    analysis_requests.reconcile(1,"hold","released",None)
    analysis_requests.reconcile(1,"hold","released",None)
    with db.get_conn() as conn:
        assert credit_ledger.balance(conn,1)["available"]==5
        assert conn.execute("SELECT credits_reversed FROM payment_reversals").fetchone()[0]==200
        assert not credit_ledger.discrepancies(conn)


def test_expired_plan_blocks_only_subscription_consumption(isolated_payments):
    import credit_ledger
    db.init_db()
    assert send("waffo",monthly("waffo","pay"))["outcome"]=="applied"
    isolated_payments.now=END
    expired = billing.get_billing_status(1)
    assert (expired["plan"], expired["credits"]) == ("free", 5)
    assert expired["balance"] == {"available": 5, "retained": 200, "reserved": 0, "buckets": [
        {"kind": "legacy", "available": 5, "retained": 0, "reserved": 0},
        {"kind": "subscription", "available": 0, "retained": 200, "reserved": 0}]}
    with db.get_conn() as conn:
        with pytest.raises(HTTPException) as exc:
            credit_ledger.reserve(conn,1,"too-much",6,END)
        assert exc.value.status_code==402
        credit_ledger.reserve(conn,1,"legacy",5,END)
        credit_ledger.finish(conn,{"user_id":1,"request_id":"legacy","points":5},"released",END)
        assert not credit_ledger.discrepancies(conn)
    assert send("waffo", monthly("waffo", "again", "renew", "order2", "payment2",
                                 END, END+30*86400))["outcome"] == "applied"
    renewed = billing.get_billing_status(1)
    assert (renewed["credits"], renewed["balance"]["retained"]) == (405, 0)


def test_interrupted_yearly_catchup_rolls_back_and_restarts(monkeypatch, isolated_payments):
    import credit_ledger
    clock = isolated_payments
    event = annual(monkeypatch,clock)
    monkeypatch.setenv("BCL_WAFFO_ANNUAL_ENABLED","1")
    assert send("waffo",event)["outcome"]=="applied"
    clock.now = event["data"]["currentPeriodEnd"]//1000 - 1
    original = credit_ledger.grant
    def interruption(conn,uid,kind,ref,*args):
        result = original(conn,uid,kind,ref,*args)
        if ref.endswith(":6"):
            raise RuntimeError("simulated restart")
        return result
    with monkeypatch.context() as patch:
        patch.setattr(credit_ledger,"grant",interruption)
        with pytest.raises(RuntimeError), db.get_conn() as conn:
            conn.execute("BEGIN IMMEDIATE")
            billing.subscription_grants.post_due(conn,clock.now)
    with db.get_conn() as conn:
        assert credit_ledger.balance(conn,1)["available"]==205
        assert conn.execute("SELECT COUNT(*) FROM subscription_grants WHERE posted_at IS NOT NULL").fetchone()[0]==1
    db.init_db()
    assert billing.get_billing_status(1)["credits"]==2405
    with db.get_conn() as conn:
        assert billing.subscription_grants.post_due(conn,clock.now)==0
        assert not credit_ledger.discrepancies(conn)
