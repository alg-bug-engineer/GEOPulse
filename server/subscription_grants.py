"""Paid-period grants and purchase-specific reversals. UTC month anchors never drift."""
import calendar
from datetime import datetime, timezone

import credit_ledger


def init_schema(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS subscription_grants (
        receipt_id TEXT NOT NULL REFERENCES payment_receipts(event_id),
        installment INTEGER NOT NULL, grant_at INTEGER NOT NULL,
        points INTEGER NOT NULL, posted_at INTEGER, stopped_at INTEGER,
        PRIMARY KEY(receipt_id, installment)
    )""")
    conn.execute("""CREATE INDEX IF NOT EXISTS idx_due_grants ON subscription_grants(grant_at)
                    WHERE posted_at IS NULL AND stopped_at IS NULL""")
    conn.execute("""CREATE TABLE IF NOT EXISTS payment_reversals (
        event_id TEXT PRIMARY KEY REFERENCES webhook_events(event_id),
        provider TEXT NOT NULL, reversal_id TEXT NOT NULL, receipt_id TEXT NOT NULL REFERENCES payment_receipts(event_id),
        order_row INTEGER NOT NULL REFERENCES orders(id), kind TEXT NOT NULL,
        amount_cents INTEGER NOT NULL, credits_reversed INTEGER NOT NULL, created_at INTEGER NOT NULL,
        UNIQUE(provider,reversal_id)
    )""")


def anniversary(start, offset):
    anchor = datetime.fromtimestamp(start, timezone.utc)
    year, month = divmod(anchor.year*12 + anchor.month - 1 + offset, 12)
    day = min(anchor.day, calendar.monthrange(year, month+1)[1])
    return int(anchor.replace(year=year,month=month+1,day=day).timestamp())


def schedule(conn, receipt, start, periods, points):
    conn.executemany("""INSERT INTO subscription_grants(receipt_id,installment,grant_at,points)
                        VALUES(?,?,?,?)""", [(receipt, i, anniversary(start,i), points) for i in range(periods)])


def source(receipt, installment):
    return f"installment:{receipt}:{installment}"


def post_due(conn, now, uid=None):
    rows = conn.execute("""SELECT g.*,p.user_id,p.provider,p.plan_code FROM subscription_grants g
                           JOIN payment_receipts p ON p.event_id=g.receipt_id
                           WHERE g.posted_at IS NULL AND g.stopped_at IS NULL AND g.grant_at<=?
                           AND (? IS NULL OR p.user_id=?) ORDER BY g.grant_at,g.receipt_id,g.installment""",
                        (now,uid,uid)).fetchall()
    for row in rows:
        ref = source(row["receipt_id"],row["installment"])
        if not credit_ledger.grant(conn,row["user_id"],"subscription",ref,row["points"],
                                   f"{row['provider']} {row['plan_code']} #{row['installment']+1}",now):
            raise RuntimeError("Duplicate subscription grant")
        conn.execute("UPDATE subscription_grants SET posted_at=? WHERE receipt_id=? AND installment=?",
                     (now,row["receipt_id"],row["installment"]))
    return len(rows)


def reverse(conn, uid, event, notice, now):
    """Post only explicit completed reversals. Never guess from cancellation or a dispute filing."""
    if (not uid or notice.kind not in ("order.refunded","refund.completed","chargeback.lost")
            or not notice.reversal_id or not notice.reversal_cents):
        return "pending","reversal_requires_review"
    if conn.execute("SELECT 1 FROM payment_reversals WHERE provider='waffo' AND reversal_id=?",
                    (notice.reversal_id,)).fetchone():
        return "duplicate","already_reversed"
    original = conn.execute("""SELECT p.*,o.id AS order_row,o.amount_cents,o.currency
        FROM payment_receipts p JOIN orders o ON o.provider=p.provider AND o.user_id=p.user_id
          AND o.external_order_id=COALESCE(NULLIF(p.order_id,''),p.payment_id)
        WHERE p.provider='waffo' AND p.user_id=? AND p.plan_code IN ('pro_monthly','pro_annual')
          AND ((p.order_id<>'' AND p.order_id=?) OR (p.payment_id<>'' AND p.payment_id=?))""",
        (uid, notice.order, notice.payment)).fetchall()
    if len(original)!=1:
        return "pending","reversal_requires_review"
    p = original[0]
    if (notice.currency!=p["currency"] or (notice.product_id and notice.product_id!=p["product_id"])
            or (notice.order and notice.order!=p["order_id"]) or (notice.payment and notice.payment!=p["payment_id"])
            or (notice.subscription and notice.subscription!=p["subscription_id"])):
        return "pending","reversal_requires_review"
    receipt = p["event_id"]
    refunded = conn.execute("SELECT COALESCE(SUM(amount_cents),0) FROM payment_reversals WHERE receipt_id=?",
                            (receipt,)).fetchone()[0] + notice.reversal_cents
    if refunded > p["amount_cents"]:
        return "pending","excess_reversal"
    kind = "chargeback" if notice.kind=="chargeback.lost" else "refund"
    full = refunded == p["amount_cents"]
    reclaimed = outstanding = 0
    if full:
        conn.execute("UPDATE subscription_grants SET stopped_at=? WHERE receipt_id=? AND posted_at IS NULL",
                     (now,receipt))
        grants = conn.execute("""SELECT installment,points FROM subscription_grants
                                WHERE receipt_id=? AND posted_at IS NOT NULL""", (receipt,)).fetchall()
        if not grants:
            return "pending","reversal_requires_review"
        for grant in grants:
            ref = source(receipt,grant["installment"])
            lot = conn.execute("SELECT available,id,reserved FROM credit_balances WHERE user_id=? AND source=?",
                               (uid,ref)).fetchone()
            unused = lot[0] if lot else 0
            if lot and lot["reserved"]:
                conn.execute("INSERT INTO reversed_credit_lots(lot_id,event_id) VALUES(?,?)",(lot["id"],event))
            if unused and credit_ledger.reverse(conn,uid,ref,event,unused,now):
                reclaimed += unused
            outstanding += grant["points"] - unused
        # An old refunded invoice must not revoke a newer paid period.
        conn.execute("""UPDATE subscriptions SET status='expired',current_period_end=MIN(current_period_end,?),updated_at=?
                        WHERE user_id=? AND provider='waffo' AND subscription_id=?
                          AND current_period_start=? AND current_period_end=?""",
                     (now,now,uid,p["subscription_id"],p["period_start"],p["period_end"]))
        conn.execute("UPDATE orders SET status=? WHERE id=?",
                     ("refunded" if kind=="refund" else "chargeback",p["order_row"]))
    conn.execute("""INSERT INTO payment_reversals(event_id,provider,reversal_id,receipt_id,order_row,
                     kind,amount_cents,credits_reversed,created_at) VALUES(?,'waffo',?,?,?,?,?,?,?)""",
                 (event,notice.reversal_id,receipt,p["order_row"],kind,notice.reversal_cents,reclaimed,now))
    # Partial cash adjustments are recorded exactly. No unapproved conversion
    # from a monetary fraction to days or points.
    if not full:
        return "pending","partial_refund_recorded"
    if outstanding:
        return "pending","spent_or_held_credits"
    return "applied",kind
