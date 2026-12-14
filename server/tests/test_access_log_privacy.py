"""Synthetic local-only report traffic through the shipped proxy and service options."""
import contextlib
import http.client
import json
import os
from pathlib import Path
import shlex
import shutil
import socket
import sqlite3
import subprocess
import sys
import time

import pytest


SERVER = Path(__file__).resolve().parents[1]
PROXY = (SERVER / "Caddyfile").read_text()
SERVICE = (SERVER / "brandcitelab.service").read_text()
OPTIONS = shlex.split(next(line.split("=", 1)[1] for line in SERVICE.splitlines() if line.startswith("ExecStart=")))


def test_proxy_and_service_privacy_rules_are_installed():
    assert "--no-access-log" in OPTIONS
    assert "request>uri delete" in PROXY  # runtime errors
    assert "request>uri regexp" in PROXY and "request>headers>Referer delete" in PROXY
    assert PROXY.count("resp_headers delete") == 2  # e.g. Location on redirects


def _port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@contextlib.contextmanager
def _serve(args, port, cwd, env, log):
    with log.open("w") as output, subprocess.Popen(args, cwd=cwd, env=env,
                                                    stdout=output, stderr=subprocess.STDOUT) as process:
        try:
            deadline = time.monotonic() + 15
            while True:
                assert process.poll() is None and time.monotonic() < deadline, log.read_text()
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                        break
                except OSError:
                    time.sleep(0.05)
            yield process
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=10)


def test_local_access_and_proxy_error_logs_omit_report_tokens_and_queries(tmp_path):
    caddy = os.getenv("CADDY_BIN") or shutil.which("caddy")
    if not caddy:
        pytest.skip("Set CADDY_BIN to a verified local Caddy executable for proxy integration")
    access, runtime, app = (tmp_path / name for name in ("access.json", "runtime.log", "uvicorn.log"))
    env = {"HOME": str(tmp_path), "PATH": os.environ["PATH"], "PYTHONDONTWRITEBYTECODE": "1",
           "BCL_DB_PATH": str(tmp_path / "main.db"), "BCL_ANALYTICS_DB_PATH": str(tmp_path / "analytics.db"),
           "XDG_CONFIG_HOME": str(tmp_path), "XDG_DATA_HOME": str(tmp_path)}
    backend = _port()
    args = OPTIONS[1:]
    args[args.index("--port") + 1] = str(backend)
    with _serve([sys.executable, "-B", "-m", "uvicorn", *args], backend, SERVER, env, app) as uvicorn:
        port = _port()
        # Preserve both logging blocks, omit the www redirect, disable TLS and
        # bind only to a loopback port. Never load the production hostname.
        global_options, site = PROXY.split("www.brandcitelab.com {", 1)
        global_options = global_options.replace("{", "{\n\tadmin off\n\tauto_https off", 1)
        site = site.split("\nbrandcitelab.com {", 1)[1].replace("127.0.0.1:8000", f"127.0.0.1:{backend}")
        site = site.replace("/var/log/caddy/brandcitelab-access.json", '"' + str(access) + '"')
        config = tmp_path / "Caddyfile"
        config.write_text(global_options + f"http://127.0.0.1:{port} {{" + site)
        subprocess.run([caddy, "validate", "--config", config], cwd=tmp_path, env=env, check=True, timeout=15)
        with _serve([caddy, "run", "--config", config], port, tmp_path, env, runtime):
            def visit(path):
                with contextlib.closing(http.client.HTTPConnection("127.0.0.1", port, timeout=5)) as conn:
                    conn.request("GET", path + "?q=PRIVATE_QUERY&token=PRIVATE_PARAM", headers={
                        "User-Agent": "Googlebot/2.1",
                        "Referer": "https://example.invalid/r/v1/PRIVATE_REFERRER",
                        "Authorization": "Bearer PRIVATE_BEARER", "Cookie": "session=PRIVATE_COOKIE"})
                    res = conn.getresponse()
                    res.read()
                    return res.status

            assert visit("/robots.txt") == 200
            assert visit("/r/v1/PRIVATE_DESKTOP") == 404
            assert visit("/r/v1/PRIVATE_REDIRECT/") == 307
            assert visit("/api/v1/public/reports/PRIVATE_JSON") == 404
            assert visit("/api/share/PRIVATE_LEGACY_JSON") == 404
            assert visit("/r/PRIVATE_LEGACY") == 200
            assert visit("/%72/v1/PRIVATE_ESCAPED") == 404
            uvicorn.terminate()
            uvicorn.wait(timeout=10)
            assert visit("/r/v1/PRIVATE_OUTAGE") == 502
    for log in (app, access, runtime):
        assert log.stat().st_size > 0 and "PRIVATE_" not in log.read_text(), log.name
    rows = [json.loads(line) for line in access.read_text().splitlines()]
    assert len(rows) == 8 and rows[0]["request"]["uri"].startswith("/robots.txt")
    assert rows[-1]["status"] == 502
    with contextlib.closing(sqlite3.connect(env["BCL_ANALYTICS_DB_PATH"])) as analytics:
        assert analytics.execute("SELECT path FROM crawler_hits").fetchall() == [("/robots.txt",)]
