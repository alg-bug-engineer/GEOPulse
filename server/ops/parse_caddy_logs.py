#!/usr/bin/env python3
"""Incremental Caddy JSON access log parser -> analytics.db."""

import os
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent.parent
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from telemetry import DEFAULT_CADDY_LOG_PATH, ingest_caddy_log_file, init_analytics_db  # noqa: E402


def main() -> int:
    init_analytics_db()
    log_path = Path(os.getenv("CADDY_LOG_PATH", str(DEFAULT_CADDY_LOG_PATH)))
    result = ingest_caddy_log_file(log_path)
    print(f"[telemetry] processed={result['lines']} recorded={result['recorded']} path={log_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
