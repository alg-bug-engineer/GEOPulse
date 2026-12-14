"""Opaque references in SQLite. Back up the private directory independently."""
import os
import re
import secrets
import stat
from pathlib import Path

from db import get_db_path


def _root():
    configured = os.getenv("BCL_SECRET_DIR", "").strip()
    root = Path(configured) if configured else get_db_path().parent / ".credentials"
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = root.lstat()
    if not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) & 0o077 or info.st_uid != os.getuid():
        raise PermissionError("Expected a private provider credential directory owned by the application user")
    return root


def read(ref):
    if not re.fullmatch(r"[0-9a-f]{48}", ref):
        return ""
    try:
        with os.fdopen(os.open(_root() / ref, os.O_RDONLY | os.O_NOFOLLOW), "r") as handle:
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                return ""
            return handle.read().strip()
    except (OSError, UnicodeError):
        return ""


def store(key):
    # Write a fresh immutable file. If publication fails the previous reference
    # still works, including restores of prior backups after a key rotation.
    root = _root()
    ref = secrets.token_hex(24)
    with os.fdopen(os.open(root / ref, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as handle:
        handle.write(key)
        handle.flush()
        os.fsync(handle.fileno())
    directory = os.open(root, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    if not key or read(ref) != key:
        raise OSError("Could not verify the new credential")
    return ref


def migrate(conn):
    rows = conn.execute("SELECT * FROM system_settings WHERE key GLOB 'llm_*_api_key'").fetchall()
    if rows:
        conn.execute("PRAGMA secure_delete=ON")
    for row in rows:
        key = row["value"].strip()
        if key:
            ref = store(key)
            conn.execute("INSERT INTO system_settings(key,value,updated_at) VALUES(?,?,?)",
                         (row["key"].removesuffix("_api_key")+"_key_ref", ref, row["updated_at"]))
        conn.execute("DELETE FROM system_settings WHERE key=?", (row["key"],))
