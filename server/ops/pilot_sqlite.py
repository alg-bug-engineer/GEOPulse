"""Offline, local-only controls for SQLite snapshots and scheduled credit checks.

python3 ops/pilot_sqlite.py backup data/brandcitelab.db private/backup.db.gz
python3 ops/pilot_sqlite.py restore private/backup.db.gz private/check/new.db
python3 ops/pilot_sqlite.py audit private/check/new.db
.venv/bin/python ops/pilot_sqlite.py post-due data/brandcitelab.db

Use a new destination. Restore does not replace a live file or call a provider.
"""
import argparse
import gzip
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
import time
from contextlib import closing


def _connect(path, mode="ro"):
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=" + mode, uri=True)
    db.row_factory = sqlite3.Row
    return db


def check(conn):
    if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or conn.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("Database integrity check failed")
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if "system_settings" in tables and conn.execute("""SELECT 1 FROM system_settings
            WHERE key GLOB 'llm_*_api_key' AND value<>''""").fetchone():
        raise ValueError("Migrate provider secrets before creating a database backup")
    counts = {k:conn.execute(f"SELECT COUNT(*) FROM {k}").fetchone()[0]
              for k in ("users","credit_entries","payment_receipts","orders","desktop_runs","report_versions","pilot_run_totals")
              if k in tables}
    if "credit_entries" in tables:
        counts["ledgerDifferences"] = conn.execute("""WITH balances AS (
            SELECT user_id, SUM(available) a, SUM(reserved) r FROM credit_balances GROUP BY user_id),
            holds AS (SELECT user_id,SUM(points) p FROM analysis_requests
                      WHERE state IN ('reserved','unknown') GROUP BY user_id)
            SELECT COUNT(*) FROM users u LEFT JOIN balances b ON b.user_id=u.id
            LEFT JOIN holds h ON h.user_id=u.id WHERE b.a IS NULL OR b.a<>u.credits OR b.r<>COALESCE(h.p,0)""").fetchone()[0]
        counts["pendingPayments"] = conn.execute("SELECT COUNT(*) FROM webhook_events WHERE outcome='pending'").fetchone()[0]
        counts["heldJobs"] = conn.execute("""SELECT COUNT(*) FROM analysis_requests WHERE state='unknown'
                                    OR (state='reserved' AND updated_at<?)""",(int(time.time())-600,)).fetchone()[0]
        counts["due"] = conn.execute("""SELECT COUNT(*) FROM subscription_grants WHERE grant_at<=?
                                  AND stopped_at IS NULL AND posted_at IS NULL""",(int(time.time()),)).fetchone()[0]
    return counts


def copy_checked(action, src, dest):
    if dest.exists() or any(Path(str(dest)+suffix).exists() for suffix in ("-wal","-shm","-journal")):
        raise FileExistsError("Use an unused destination")
    dest.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        db_file = Path(temp)/"snapshot.db"
        if action == "backup":
            with closing(_connect(src)) as source, closing(sqlite3.connect(db_file)) as db:
                source.backup(db)
                db.execute("PRAGMA journal_mode=DELETE")
                counts = check(db)
                # Rebuild only the backup to discard free pages from migrations.
                db.execute("VACUUM")
                after = check(db)
                if any(after[k] != v for k,v in counts.items() if k not in ("due", "heldJobs")):
                    raise ValueError("Snapshot changed")
            result = Path(temp)/"snapshot.db.gz"
            with db_file.open("rb") as raw, gzip.open(result, "wb") as archive:
                shutil.copyfileobj(raw,archive)
        else:
            with gzip.open(src, "rb") as archive, db_file.open("xb") as raw:
                shutil.copyfileobj(archive,raw)
            with closing(_connect(db_file)) as db:
                counts = check(db)
            result = db_file
        result.chmod(0o600)
        # Exclusive publication prevents a race with another snapshot or restore.
        os.link(result,dest)
        return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=["backup","restore","audit","post-due"])
    parser.add_argument("source",type=Path)
    parser.add_argument("destination",type=Path,nargs="?")
    args = parser.parse_args()
    os.umask(0o077)
    if args.action in ("backup","restore"):
        if not args.destination:
            parser.error("A new destination is required")
        result = copy_checked(args.action,args.source,args.destination)
    elif args.action == "audit":
        with closing(_connect(args.source)) as db:
            db.execute("BEGIN")
            result = check(db)
    else:
        sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
        import subscription_grants
        with closing(_connect(args.source,"rw")) as db, db:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("BEGIN IMMEDIATE")
            result = {"posted":subscription_grants.post_due(db,int(time.time()))}
    print(json.dumps(result,sort_keys=True))
    if args.action=="audit" and any(result.get(k) for k in ("ledgerDifferences","pendingPayments","heldJobs","due")):
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
