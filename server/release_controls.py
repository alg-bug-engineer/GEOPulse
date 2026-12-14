"""Independent emergency stops. Private reads, revocations and reconciliation stay available."""
import os

from fastapi import HTTPException

from db import get_conn

CONTROLS = ("writes", "sharing", "public_reads", "hosted", "checkout")


def environment_enabled(name):
    if name not in CONTROLS:
        raise ValueError("Unknown release control")
    return os.getenv("BCL_PAUSE_" + name.upper(), "").strip().lower() in ("", "0", "false", "no", "off")


def is_enabled(name):
    if not environment_enabled(name):
        return False
    with get_conn() as conn:
        row = conn.execute("SELECT enabled FROM release_events WHERE capability=? ORDER BY id DESC LIMIT 1",
                           (name,)).fetchone()
    return not row or bool(row[0])


def check_enabled(name):
    if not is_enabled(name):
        if name == "public_reads":
            raise HTTPException(503, "Public reports temporarily unavailable.",
                                headers={"Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
                                         "X-Robots-Tag": "noindex, nofollow"})
        raise HTTPException(503, f"{name.capitalize()} temporarily paused.")


def init_schema(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS release_events (
        id INTEGER PRIMARY KEY, capability TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
        actor INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_release_events ON release_events(capability,id DESC)")
    conn.execute("""CREATE TABLE IF NOT EXISTS pilot_access_events (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
        enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), actor INTEGER NOT NULL REFERENCES users(id),
        created_at INTEGER NOT NULL
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pilot_access ON pilot_access_events(user_id,id DESC)")


def pilot_only(*, desktop=True):
    # An existing installation without the new flag must neither open the
    # desktop pilot nor change its legacy checkout policy.
    setting = os.getenv("BCL_PILOT_ONLY", "").strip().lower()
    return desktop if not setting else setting not in ("0", "false", "no", "off")


def pilot_allowed(conn, user_id, *, desktop=True):
    if not pilot_only(desktop=desktop):
        return True
    row = conn.execute("SELECT enabled FROM pilot_access_events WHERE user_id=? ORDER BY id DESC LIMIT 1",
                       (user_id,)).fetchone()
    return bool(row and row[0])


def check_pilot(conn, user_id, *, desktop=True):
    if not pilot_allowed(conn, user_id, desktop=desktop):
        raise HTTPException(403, "Pilot invitation required.")
