"""Append-only credit allocations. All writes run inside the caller's SQLite transaction."""
import time
from fastapi import HTTPException

SCHEMA = (
    """CREATE TABLE IF NOT EXISTS credit_lots (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL CHECK(kind IN ('trial','legacy','subscription','purchase','redeem','admin')),
        source TEXT NOT NULL, created_at INTEGER NOT NULL,
        UNIQUE(user_id,source)
    )""",
    """CREATE TABLE IF NOT EXISTS credit_entries (
        id INTEGER PRIMARY KEY, lot_id INTEGER NOT NULL REFERENCES credit_lots(id),
        operation TEXT NOT NULL CHECK(operation IN ('opening','grant','reserve','release','settle','reverse')),
        reference TEXT NOT NULL, available INTEGER NOT NULL, reserved INTEGER NOT NULL,
        created_at INTEGER NOT NULL, UNIQUE(lot_id,operation,reference)
    )""",
    """CREATE TABLE IF NOT EXISTS reversed_credit_lots (
        lot_id INTEGER PRIMARY KEY REFERENCES credit_lots(id),
        event_id TEXT NOT NULL REFERENCES payment_reversals(event_id) DEFERRABLE INITIALLY DEFERRED
    )""",
    """CREATE INDEX IF NOT EXISTS idx_entries_request ON credit_entries(reference,operation)""",
    """CREATE VIEW IF NOT EXISTS credit_balances AS
        SELECT l.id, l.user_id, l.kind, l.source, l.created_at,
               COALESCE(SUM(e.available),0) AS available, COALESCE(SUM(e.reserved),0) AS reserved
        FROM credit_lots l LEFT JOIN credit_entries e ON l.id=e.lot_id GROUP BY l.id""",
    """CREATE TRIGGER IF NOT EXISTS credit_append_only_update BEFORE UPDATE ON credit_entries BEGIN
        SELECT RAISE(ABORT, 'Credit ledger is append-only');
    END""",
    """CREATE TRIGGER IF NOT EXISTS credit_append_only_delete BEFORE DELETE ON credit_entries BEGIN
        SELECT RAISE(ABORT, 'Credit ledger is append-only');
    END""",
    """CREATE TRIGGER IF NOT EXISTS credit_mirror AFTER INSERT ON credit_entries BEGIN
        SELECT RAISE(ABORT,'Invalid credit allocation') FROM credit_balances
            WHERE id=NEW.lot_id AND (available<0 OR reserved<0);
        UPDATE users SET credits=(SELECT SUM(available) FROM credit_balances WHERE user_id=users.id)
            WHERE id=(SELECT user_id FROM credit_lots WHERE id=NEW.lot_id);
    END""",
    """CREATE TRIGGER IF NOT EXISTS credit_guard BEFORE UPDATE OF credits ON users
        WHEN EXISTS(SELECT 1 FROM credit_lots WHERE user_id=NEW.id)
         AND NEW.credits != (SELECT SUM(available) FROM credit_balances WHERE user_id=NEW.id)
        BEGIN SELECT RAISE(ABORT,'Write credits through the ledger'); END""",
)


def init_schema(conn):
    for statement in SCHEMA:
        conn.execute(statement)
    for row in conn.execute("""
        SELECT id FROM users u WHERE NOT EXISTS (SELECT 1 FROM credit_lots WHERE user_id=u.id)
    """).fetchall():
        ensure_opening(conn, row["id"])


def _entry(conn, lot_id, operation, ref, available, reserved, now):
    conn.execute("""INSERT INTO credit_entries(lot_id,operation,reference,available,reserved,created_at)
                    VALUES(?,?,?,?,?,?)""", (lot_id, operation, ref, available, reserved, now))


def ensure_opening(conn, uid):
    """Legacy credits are already net of reservations. Never reapply historical credit_logs."""
    if conn.execute("SELECT 1 FROM credit_lots WHERE user_id=?", (uid,)).fetchone():
        return
    now = int(time.time())
    available = conn.execute("SELECT credits FROM users WHERE id=?", (uid,)).fetchone()[0]
    pending = conn.execute("""SELECT request_id, points FROM analysis_requests
                              WHERE user_id=? AND state IN ('reserved','unknown')""", (uid,)).fetchall()
    lot = conn.execute("INSERT INTO credit_lots(user_id,kind,source,created_at) VALUES(?,'legacy','opening',?)",
                       (uid, now)).lastrowid
    _entry(conn, lot, "opening", "opening", available + sum(r["points"] for r in pending), 0, now)
    for row in pending:
        _entry(conn, lot, "reserve", row["request_id"], -row["points"], row["points"], now)
    if conn.execute("SELECT credits FROM users WHERE id=?", (uid,)).fetchone()[0] != available:
        raise RuntimeError("Credit migration imbalance")


def grant(conn, uid, kind, source, amount, reason, now):
    if amount <= 0:
        return False
    if kind != "trial":
        ensure_opening(conn, uid)
    cursor = conn.execute("""INSERT INTO credit_lots(user_id,kind,source,created_at) VALUES(?,?,?,?)
                             ON CONFLICT(user_id,source) DO NOTHING""", (uid, kind, source, now))
    if not cursor.rowcount:
        return False
    _entry(conn, cursor.lastrowid, "grant", source, amount, 0, now)
    conn.execute("INSERT INTO credit_logs(user_id,delta,reason,created_at) VALUES(?,?,?,?)",
                 (uid, amount, reason, now))
    return True


def _lots(conn, uid, now):
    """Classify the same lots for display and reservation. users.credits still
    mirrors all unreserved points, including retained subscription grants."""
    ensure_opening(conn, uid)
    # Filter before aggregating. SQLite cannot push this user predicate into
    # the grouped credit_balances view on every authenticated request.
    return conn.execute("""
        SELECT b.id,b.kind,COALESCE(SUM(e.available),0) available,COALESCE(SUM(e.reserved),0) reserved,
               (b.kind='subscription' AND
                (u.plan<>'pro' OR COALESCE(u.plan_expires_at,0)<=?)) AS retained
        FROM credit_lots b JOIN users u ON u.id=b.user_id
        LEFT JOIN credit_entries e ON e.lot_id=b.id
        WHERE b.user_id=? GROUP BY b.id
        ORDER BY CASE b.kind WHEN 'trial' THEN 0 WHEN 'subscription' THEN 1 ELSE 2 END, b.id
    """, (now, uid)).fetchall()


def reserve(conn, uid, request_id, points, now):
    left = points
    lots = [r for r in _lots(conn, uid, now) if r["available"] and not r["retained"]]
    if points <= 0 or sum(r["available"] for r in lots) < points:
        raise HTTPException(402, "Cloud AI credits exhausted.")
    for lot in lots:
        amount = min(lot["available"], left)
        _entry(conn, lot["id"], "reserve", request_id, -amount, amount, now)
        left -= amount
        if left == 0:
            return


def finish(conn, row, state, now):
    if state not in ("settled", "released"):
        return
    uid, ref = row["user_id"], row["request_id"]
    reservations = conn.execute("""
        SELECT e.lot_id,e.reserved,r.event_id FROM credit_entries e JOIN credit_lots l ON l.id=e.lot_id
        LEFT JOIN reversed_credit_lots r ON r.lot_id=e.lot_id
        WHERE user_id=? AND operation='reserve' AND reference=?
    """, (uid, ref)).fetchall()
    if sum(item["reserved"] for item in reservations) != row["points"]:
        raise RuntimeError("Unbalanced credit reservation")
    for item in reservations:
        points = item["reserved"]
        if state == "released":
            _entry(conn, item["lot_id"], "release", ref, points, -points, now)
            if item["event_id"]:
                # A refund arrived while this call was in flight. The release
                # closes the hold but cannot reactivate the refunded grant.
                reversal = item["event_id"]
                _entry(conn, item["lot_id"], "reverse", f"release:{row['id']}:{reversal}", -points, 0, now)
                conn.execute("UPDATE payment_reversals SET credits_reversed=credits_reversed+? WHERE event_id=?",
                             (points,reversal))
                conn.execute("INSERT INTO credit_logs(user_id,delta,reason,created_at) VALUES(?,?,?,?)",
                             (uid,-points,"Payment reversal after release",now))
        else:
            _entry(conn, item["lot_id"], "settle", ref, 0, -points, now)
    if state == "settled":
        label = {"matrix":"Prompt matrix", "review":"AI attribution", "search":"Hosted search"}
        feature = row["feature"].removeprefix("desktop_")
        conn.execute("""INSERT INTO credit_logs(user_id,delta,reason,created_at,analysis_id)
                        VALUES(?,?,?,?,?)""", (uid, -row["points"], label[feature], now, row["id"]))


def reverse(conn, uid, source, ref, amount, now):
    """Only reclaim unused grants of this purchase. Never debit an unrelated lot."""
    lot = conn.execute("SELECT id,available FROM credit_balances WHERE user_id=? AND source=?",
                       (uid, source)).fetchone()
    if not lot or amount < 1 or lot["available"] < amount:
        return False
    _entry(conn, lot["id"], "reverse", ref, -amount, 0, now)
    conn.execute("INSERT INTO credit_logs(user_id,delta,reason,created_at) VALUES(?,?,?,?)",
                 (uid, -amount, "Payment reversal", now))
    return True


def balance(conn, uid, now=None):
    buckets = {}
    for lot in _lots(conn, uid, int(time.time()) if now is None else now):
        kind = lot["kind"]
        bucket = buckets.setdefault(kind, dict(kind=kind, available=0, retained=0, reserved=0))
        bucket["retained" if lot["retained"] else "available"] += lot["available"]
        bucket["reserved"] += lot["reserved"]
    totals = {key: sum(b[key] for b in buckets.values()) for key in ("available", "retained", "reserved")}
    return {**totals, "buckets": [buckets[k] for k in sorted(buckets)]}


def discrepancies(conn):
    return [dict(row) for row in conn.execute("""
        WITH balances AS (SELECT user_id,SUM(available) a,SUM(reserved) r FROM credit_balances GROUP BY user_id),
        holds AS (SELECT user_id,SUM(points) p FROM analysis_requests
                    WHERE state IN ('reserved','unknown') GROUP BY user_id)
        SELECT u.id AS userId,u.credits AS cached,b.a AS available,b.r AS reserved,COALESCE(h.p,0) AS pending
        FROM users u LEFT JOIN balances b ON b.user_id=u.id LEFT JOIN holds h ON h.user_id=u.id
        WHERE b.a IS NULL OR b.a<>u.credits OR b.r<>COALESCE(h.p,0)
    """)]
