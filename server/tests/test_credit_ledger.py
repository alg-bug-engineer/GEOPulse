"""T16 migration and posting invariants in a disposable account."""
import sqlite3
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import analysis_requests
import billing
import credit_ledger as ledger
import db


@pytest.fixture
def account(tmp_path, monkeypatch):
    monkeypatch.setenv("BCL_DB_PATH", str(tmp_path / "ledger.sqlite"))
    db.init_db()
    with db.get_conn() as conn:
        conn.execute("INSERT INTO users(email,credits,created_at) VALUES('owner@example.test',7,1)")
        conn.execute("INSERT INTO credit_logs(user_id,delta,reason,created_at) VALUES(1,9,'historical',1)")
        for key in ("old-1", "old-2"):
            conn.execute("""INSERT INTO analysis_requests(user_id,request_id,legacy,feature,input_hash,
                points,price_version,state,created_at,updated_at) VALUES(1,?,0,'matrix','test',1,'v1','unknown',1,1)""",
                         (key,))


def test_opening_recovers_reservations_once_and_rolls_back_on_failure(account):
    with pytest.raises(RuntimeError), db.get_conn() as conn:
        ledger.ensure_opening(conn, 1)
        assert ledger.balance(conn, 1)["reserved"] == 2
        raise RuntimeError("simulated migration interruption")
    with db.get_conn() as conn:
        assert not conn.execute("SELECT * FROM credit_lots").fetchall()
    db.init_db()
    db.init_db()
    with db.get_conn() as conn:
        assert ledger.balance(conn, 1) == {"available":7, "reserved":2, "retained":0,
            "buckets":[{"kind":"legacy","available":7,"reserved":2,"retained":0}]}
        assert not ledger.discrepancies(conn)
        assert conn.execute("SELECT COUNT(*) FROM credit_logs").fetchone()[0] == 1
    analysis_requests.reconcile(1, "old-1", "released", None)
    analysis_requests.reconcile(1, "old-2", "settled", {"model":"fake",
       "value":{"questions":[{"stage":"Discovery","prompt":"What?"}]}})
    db.init_db()
    with db.get_conn() as conn:
        assert ledger.balance(conn, 1)["available"] == 8
        assert ledger.balance(conn, 1)["reserved"] == 0
        assert not ledger.discrepancies(conn)
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("UPDATE users SET credits=999")
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("DELETE FROM credit_entries")


def test_mixed_grants_and_lot_specific_release(account):
    db.init_db()
    billing.admin_update_user_entitlement(1, "add_credits", credits=3)
    code = billing.create_redeem_codes("credits", grant_credits=4)[0]["code"]
    billing.redeem_code_for_user(1, code)
    with db.get_conn() as conn:
        assert ledger.grant(conn, 1, "subscription", "monthly", 2, "paid", 3)
        assert not ledger.grant(conn, 1, "subscription", "monthly", 2, "paid", 3)
        assert ledger.grant(conn, 1, "purchase", "pack", 10, "pack", 4)
        before = ledger.balance(conn, 1)
        assert (before["available"], before["retained"], before["reserved"]) == (24, 2, 2)
        assert conn.execute("SELECT credits FROM users WHERE id=1").fetchone()[0] == 26
        assert {r["kind"] for r in before["buckets"]} == {"legacy","admin","redeem","subscription","purchase"}
        ledger.reserve(conn, 1, "mix", 3, 5)
        assert ledger.balance(conn, 1)["reserved"] == 5
        ledger.finish(conn, {"request_id":"mix","user_id":1,"points":3}, "released", 6)
        assert ledger.balance(conn, 1) == before
        assert not ledger.reverse(conn, 1, "pack", "refund", 11, 7)
        assert ledger.reverse(conn, 1, "pack", "refund", 10, 7)
        after = ledger.balance(conn, 1)
        assert after["available"] == 14 and after["retained"] == 2
        assert conn.execute("SELECT credits FROM users WHERE id=1").fetchone()[0] == 16
        assert not ledger.discrepancies(conn)
