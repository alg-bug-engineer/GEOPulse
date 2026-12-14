import json
import os
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_ANALYTICS_DB_PATH = Path(__file__).resolve().parent / "data" / "analytics.db"
DEFAULT_CADDY_LOG_PATH = Path("/var/log/caddy/brandcitelab-access.json")

BOT_RULES: list[tuple[str, str, str]] = [
    # AI live search / user-triggered retrieval crawlers
    ("oai-searchbot", "OAI-SearchBot", "ai_search"),
    ("chatgpt-user", "ChatGPT-User", "ai_search"),
    ("perplexity-user", "Perplexity-User", "ai_search"),
    ("perplexitybot", "PerplexityBot", "ai_search"),
    ("claude-searchbot", "Claude-SearchBot", "ai_search"),
    ("claude-user", "Claude-User", "ai_search"),
    ("duckassistbot", "DuckAssistBot", "ai_search"),
    ("youbot", "YouBot", "ai_search"),
    # AI training / corpus crawlers
    ("gptbot", "GPTBot", "ai_training"),
    ("claudebot", "ClaudeBot", "ai_training"),
    ("google-extended", "Google-Extended", "ai_training"),
    ("bytespider", "Bytespider", "ai_training"),
    ("applebot-extended", "Applebot-Extended", "ai_training"),
    ("meta-externalagent", "Meta-ExternalAgent", "ai_training"),
    ("ccbot", "CCBot", "ai_training"),
    ("cohere-ai", "cohere-ai", "ai_training"),
    # Traditional / hybrid search engines
    ("googlebot", "Googlebot", "search_engine"),
    ("bingbot", "Bingbot", "search_engine"),
    ("baiduspider", "Baiduspider", "search_engine"),
    ("applebot", "Applebot", "search_engine"),
    ("yandexbot", "YandexBot", "search_engine"),
]

AI_REFERER_RULES: list[tuple[str, str]] = [
    ("chatgpt.com", "ChatGPT"),
    ("chat.openai.com", "ChatGPT"),
    ("perplexity.ai", "Perplexity"),
    ("claude.ai", "Claude"),
    ("gemini.google.com", "Gemini"),
    ("copilot.microsoft.com", "Copilot"),
    ("deepseek.com", "DeepSeek"),
    ("doubao.com", "豆包"),
    ("moonshot.cn", "Kimi"),
    ("yuanbao.tencent.com", "腾讯元宝"),
    ("tongyi.aliyun.com", "通义千问"),
    ("yiyan.baidu.com", "文心一言"),
    ("metaso.cn", "秘塔AI"),
]


def get_analytics_db_path() -> Path:
    custom = os.getenv("BCL_ANALYTICS_DB_PATH", "").strip()
    return Path(custom) if custom else DEFAULT_ANALYTICS_DB_PATH


def init_analytics_db() -> None:
    db_path = get_analytics_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path) as conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS crawler_hits (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts INTEGER NOT NULL,
                day TEXT NOT NULL,
                bot_name TEXT NOT NULL,
                bot_category TEXT NOT NULL,
                path TEXT NOT NULL,
                status INTEGER NOT NULL,
                duration_ms REAL NOT NULL DEFAULT 0,
                client_ip TEXT NOT NULL DEFAULT '',
                user_agent TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS ai_referrals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts INTEGER NOT NULL,
                day TEXT NOT NULL,
                source_name TEXT NOT NULL,
                referer_host TEXT NOT NULL,
                landing_path TEXT NOT NULL,
                status INTEGER NOT NULL,
                client_ip TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS ingest_offsets (
                log_path TEXT PRIMARY KEY,
                inode INTEGER NOT NULL DEFAULT 0,
                offset INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS llm_usage_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts INTEGER NOT NULL,
                day TEXT NOT NULL,
                user_id INTEGER,
                request_id TEXT,
                user_email TEXT NOT NULL DEFAULT '',
                feature TEXT NOT NULL DEFAULT 'unknown',
                provider TEXT NOT NULL,
                model TEXT NOT NULL,
                prompt_tokens INTEGER NOT NULL DEFAULT 0,
                completion_tokens INTEGER NOT NULL DEFAULT 0,
                total_tokens INTEGER NOT NULL DEFAULT 0,
                cost_cny REAL NOT NULL DEFAULT 0,
                cost_usd REAL NOT NULL DEFAULT 0,
                latency_ms REAL NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'ok',
                error_msg TEXT NOT NULL DEFAULT ''
            );

            CREATE INDEX IF NOT EXISTS idx_crawler_day ON crawler_hits(day, bot_category);
            CREATE INDEX IF NOT EXISTS idx_crawler_ts ON crawler_hits(ts DESC);
            CREATE INDEX IF NOT EXISTS idx_ref_day ON ai_referrals(day, source_name);
            CREATE INDEX IF NOT EXISTS idx_llm_day ON llm_usage_logs(day, provider);
            CREATE INDEX IF NOT EXISTS idx_llm_ts ON llm_usage_logs(ts DESC);
            CREATE INDEX IF NOT EXISTS idx_llm_user ON llm_usage_logs(user_id, ts DESC);
            """
        )
        # Old calls have no durable request ID. Preserve them without guessing
        # which credit entry they matched.
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_llm_request'").fetchone():
            conn.execute("BEGIN IMMEDIATE")
            if "request_id" not in {row[1] for row in conn.execute("PRAGMA table_info(llm_usage_logs)")}:
                conn.execute("ALTER TABLE llm_usage_logs ADD COLUMN request_id TEXT")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_llm_request ON llm_usage_logs(user_id, request_id)")


@contextmanager
def get_analytics_conn():
    db_path = get_analytics_db_path()
    if not db_path.exists():
        init_analytics_db()
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def classify_bot(user_agent: str) -> tuple[str, str] | None:
    ua = (user_agent or "").lower()
    if not ua:
        return None
    for needle, label, category in BOT_RULES:
        if needle in ua:
            return label, category
    return None


def classify_ai_referer(referer: str) -> tuple[str, str] | None:
    ref = (referer or "").strip()
    if not ref:
        return None
    try:
        host = (urlparse(ref).hostname or "").lower()
    except Exception:
        return None
    if not host:
        return None
    for domain, label in AI_REFERER_RULES:
        if host == domain or host.endswith("." + domain):
            return label, host
    return None


SCANNER_PREFIXES = (
    "/.env",
    "/.git",
    "/.aws",
    "/wp-config",
    "/wp-admin",
    "/wp-login",
    "/wp-includes",
    "/wp-content",
    "/xmlrpc.php",
    "/config.yaml",
    "/config.yml",
    "/config.json",
    "/phpmyadmin",
    "/.ds_store",
    "/etc/passwd",
    "/secrets",
    "/.ssh",
)
SCANNER_SUFFIXES = (".php", ".bak", ".sql", ".ini", ".env")


def is_scanner_probe_path(path: str) -> bool:
    p = (path or "/").split("?")[0].strip().lower()
    if any(p.startswith(prefix) for prefix in SCANNER_PREFIXES):
        return True
    if any(p.endswith(suffix) for suffix in SCANNER_SUFFIXES):
        return True
    return False


def _should_skip_path(path: str) -> bool:
    return (
        path.startswith("/static/")
        or path.startswith(("/api/admin/", "/api/share/", "/r/", "/api/analyze/requests/",
                            "/api/v1/public/reports/", "/api/v1/devices/bindings/"))
        or path.startswith("/favicon")
        or is_scanner_probe_path(path)
    )


def purge_scanner_noise() -> int:
    init_analytics_db()
    deleted = 0
    with get_analytics_conn() as conn:
        rows = conn.execute("SELECT id, path FROM crawler_hits").fetchall()
        ids = [r["id"] for r in rows if is_scanner_probe_path(r["path"])]
        if ids:
            placeholders = ",".join("?" for _ in ids)
            conn.execute(f"DELETE FROM crawler_hits WHERE id IN ({placeholders})", ids)
            deleted = len(ids)
    return deleted


def record_request(
    path: str,
    status: int,
    duration_ms: float,
    user_agent: str,
    referer: str = "",
    client_ip: str = "",
    ts: int | None = None,
) -> bool:
    clean_path = (path or "/").split("?")[0][:300]
    if _should_skip_path(clean_path):
        return False

    bot = classify_bot(user_agent)
    ai_ref = None if bot else classify_ai_referer(referer)
    if not bot and not ai_ref:
        return False

    ts_val = int(ts or time.time())
    day_str = time.strftime("%Y-%m-%d", time.gmtime(ts_val))

    with get_analytics_conn() as conn:
        if bot:
            bot_name, bot_category = bot
            conn.execute(
                """
                INSERT INTO crawler_hits (ts, day, bot_name, bot_category, path, status, duration_ms, client_ip, user_agent)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (ts_val, day_str, bot_name, bot_category, clean_path, int(status), round(float(duration_ms), 2), client_ip[:64], user_agent[:300]),
            )
        elif ai_ref:
            source_name, ref_host = ai_ref
            conn.execute(
                """
                INSERT INTO ai_referrals (ts, day, source_name, referer_host, landing_path, status, client_ip)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (ts_val, day_str, source_name, ref_host[:120], clean_path, int(status), client_ip[:64]),
            )
    return True


def _header_value(headers: dict, key: str) -> str:
    if not isinstance(headers, dict):
        return ""
    for k, v in headers.items():
        if k.lower() == key.lower():
            if isinstance(v, list):
                return str(v[0] or "") if v else ""
            return str(v or "")
    return ""


def ingest_caddy_log_file(log_path: Path | str | None = None) -> dict:
    target = Path(log_path) if log_path else Path(os.getenv("CADDY_LOG_PATH", str(DEFAULT_CADDY_LOG_PATH)))
    if not target.exists():
        return {"ok": True, "lines": 0, "recorded": 0, "missing": True}

    init_analytics_db()
    stat = target.stat()
    inode = int(getattr(stat, "st_ino", 0))
    size = int(stat.st_size)
    key = str(target)

    with get_analytics_conn() as conn:
        row = conn.execute("SELECT inode, offset FROM ingest_offsets WHERE log_path = ?", (key,)).fetchone()
        prev_offset = int(row["offset"]) if row and int(row["inode"]) == inode and int(row["offset"]) <= size else 0

    lines_read = 0
    recorded = 0
    new_offset = prev_offset

    with target.open("rb") as f:
        f.seek(prev_offset)
        while True:
            raw_line = f.readline()
            if not raw_line:
                break
            if not raw_line.endswith(b"\n"):
                break
            new_offset = f.tell()
            lines_read += 1
            try:
                entry = json.loads(raw_line.decode("utf-8", errors="ignore"))
            except json.JSONDecodeError:
                continue

            req = entry.get("request") or {}
            headers = req.get("headers") or {}
            uri = str(req.get("uri") or "")
            if not uri.startswith("/"):
                # A redacted private route is never a homepage visit.
                continue
            uri = uri.removesuffix("[redacted]")
            status = int(entry.get("status") or 200)
            duration_ms = float(entry.get("duration") or 0) * 1000.0
            ts_val = int(float(entry.get("ts") or time.time()))
            ua = _header_value(headers, "User-Agent")
            ref = _header_value(headers, "Referer")
            ip = _header_value(headers, "Cf-Connecting-Ip") or str(req.get("client_ip") or req.get("remote_ip") or "")

            if record_request(uri, status, duration_ms, ua, ref, ip, ts=ts_val):
                recorded += 1

    with get_analytics_conn() as conn:
        conn.execute(
            """
            INSERT INTO ingest_offsets (log_path, inode, offset, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(log_path) DO UPDATE SET inode = excluded.inode, offset = excluded.offset, updated_at = excluded.updated_at
            """,
            (key, inode, new_offset, int(time.time())),
        )

    return {"ok": True, "lines": lines_read, "recorded": recorded, "offset": new_offset}


def get_telemetry_summary(days: int = 30) -> dict:
    days = max(1, min(90, int(days)))
    cutoff = int(time.time()) - days * 86400
    init_analytics_db()
    with get_analytics_conn() as conn:
        cat_rows = conn.execute(
            "SELECT bot_category, COUNT(*) AS cnt FROM crawler_hits WHERE ts >= ? GROUP BY bot_category",
            (cutoff,),
        ).fetchall()
        cat_map = {r["bot_category"]: r["cnt"] for r in cat_rows}

        ref_total = conn.execute(
            "SELECT COUNT(*) FROM ai_referrals WHERE ts >= ?", (cutoff,)
        ).fetchone()[0]

        daily_rows = conn.execute(
            """
            SELECT day,
                   SUM(CASE WHEN bot_category='ai_search' THEN 1 ELSE 0 END) AS ai_search,
                   SUM(CASE WHEN bot_category='ai_training' THEN 1 ELSE 0 END) AS ai_training,
                   SUM(CASE WHEN bot_category='search_engine' THEN 1 ELSE 0 END) AS search_engine
            FROM crawler_hits
            WHERE ts >= ?
            GROUP BY day
            ORDER BY day ASC
            """,
            (cutoff,),
        ).fetchall()

        bots = conn.execute(
            """
            SELECT bot_name, bot_category, COUNT(*) AS hits,
                   ROUND(AVG(duration_ms), 1) AS avg_ms,
                   SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors,
                   MAX(ts) AS last_seen
            FROM crawler_hits
            WHERE ts >= ?
            GROUP BY bot_name, bot_category
            ORDER BY hits DESC
            LIMIT 25
            """,
            (cutoff,),
        ).fetchall()

        top_paths = conn.execute(
            """
            SELECT path, COUNT(*) AS hits,
                   SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS errors,
                   ROUND(AVG(duration_ms), 1) AS avg_ms
            FROM crawler_hits
            WHERE ts >= ?
            GROUP BY path
            ORDER BY hits DESC
            LIMIT 20
            """,
            (cutoff,),
        ).fetchall()

        error_paths = conn.execute(
            """
            SELECT path, status, bot_name, COUNT(*) AS hits, MAX(ts) AS last_seen
            FROM crawler_hits
            WHERE ts >= ? AND status >= 400
            GROUP BY path, status, bot_name
            ORDER BY hits DESC, last_seen DESC
            LIMIT 20
            """,
            (cutoff,),
        ).fetchall()

        referrers = conn.execute(
            """
            SELECT source_name, COUNT(*) AS visits, MAX(ts) AS last_seen
            FROM ai_referrals
            WHERE ts >= ?
            GROUP BY source_name
            ORDER BY visits DESC
            LIMIT 20
            """,
            (cutoff,),
        ).fetchall()

        recent_hits = conn.execute(
            """
            SELECT ts, bot_name, bot_category, path, status, duration_ms
            FROM crawler_hits
            ORDER BY ts DESC, id DESC
            LIMIT 25
            """
        ).fetchall()

    return {
        "days": days,
        "totals": {
            "aiSearch": cat_map.get("ai_search", 0),
            "aiTraining": cat_map.get("ai_training", 0),
            "searchEngine": cat_map.get("search_engine", 0),
            "aiReferrals": ref_total,
        },
        "dailySeries": [dict(r) for r in daily_rows],
        "bots": [dict(r) for r in bots],
        "topPaths": [dict(r) for r in top_paths],
        "errorPaths": [dict(r) for r in error_paths],
        "referrers": [dict(r) for r in referrers],
        "recentHits": [dict(r) for r in recent_hits],
    }


def record_llm_usage(
    provider: str,
    model: str,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    total_tokens: int = 0,
    cost_cny: float = 0.0,
    cost_usd: float = 0.0,
    latency_ms: float = 0.0,
    status: str = "ok",
    error_msg: str = "",
    feature: str = "unknown",
    user_id: int | None = None,
    user_email: str = "",
    ts: int | None = None,
    request_id: str | None = None,
) -> None:
    init_analytics_db()
    ts_val = int(ts or time.time())
    day_str = time.strftime("%Y-%m-%d", time.gmtime(ts_val))
    with get_analytics_conn() as conn:
        conn.execute(
            """
            INSERT INTO llm_usage_logs (
                ts, day, user_id, request_id, user_email, feature, provider, model,
                prompt_tokens, completion_tokens, total_tokens,
                cost_cny, cost_usd, latency_ms, status, error_msg
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                ts_val,
                day_str,
                user_id,
                request_id,
                (user_email or "")[:120],
                (feature or "unknown")[:40],
                (provider or "")[:40],
                (model or "")[:80],
                int(prompt_tokens or 0),
                int(completion_tokens or 0),
                int(total_tokens or (int(prompt_tokens or 0) + int(completion_tokens or 0))),
                round(float(cost_cny or 0.0), 6),
                round(float(cost_usd or 0.0), 6),
                round(float(latency_ms or 0.0), 1),
                (status or "ok")[:20],
                (error_msg or "")[:200],
            ),
        )


def get_llm_usage_summary(days: int = 30) -> dict:
    days = max(1, min(90, int(days)))
    cutoff = int(time.time()) - days * 86400
    init_analytics_db()
    with get_analytics_conn() as conn:
        agg = conn.execute(
            """
            SELECT COUNT(*) AS calls,
                   SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) AS ok_calls,
                   SUM(CASE WHEN status != 'ok' THEN 1 ELSE 0 END) AS err_calls,
                   COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                   COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
                   COALESCE(SUM(total_tokens), 0) AS total_tokens,
                   COALESCE(SUM(cost_cny), 0) AS cost_cny,
                   COALESCE(SUM(cost_usd), 0) AS cost_usd,
                   COALESCE(ROUND(AVG(latency_ms), 1), 0) AS avg_latency_ms
            FROM llm_usage_logs
            WHERE ts >= ?
            """,
            (cutoff,),
        ).fetchone()

        ok_calls = int(agg["ok_calls"] or 0)
        total_cost_cny = float(agg["cost_cny"] or 0.0)
        avg_cost_cny = round(total_cost_cny / ok_calls, 6) if ok_calls > 0 else 0.0

        by_model = conn.execute(
            """
            SELECT provider, model, feature, COUNT(*) AS calls,
                   SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) AS ok_calls,
                   COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                   COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
                   COALESCE(SUM(total_tokens), 0) AS total_tokens,
                   ROUND(COALESCE(SUM(cost_cny), 0), 4) AS cost_cny,
                   ROUND(COALESCE(AVG(latency_ms), 0), 1) AS avg_ms
            FROM llm_usage_logs
            WHERE ts >= ?
            GROUP BY provider, model, feature
            ORDER BY calls DESC, total_tokens DESC
            LIMIT 25
            """,
            (cutoff,),
        ).fetchall()

        by_user = conn.execute(
            """
            SELECT COALESCE(NULLIF(user_email, ''), 'unknown') AS user_email,
                   COUNT(*) AS calls,
                   COALESCE(SUM(total_tokens), 0) AS total_tokens,
                   ROUND(COALESCE(SUM(cost_cny), 0), 4) AS cost_cny,
                   MAX(ts) AS last_seen
            FROM llm_usage_logs
            WHERE ts >= ?
            GROUP BY user_email
            ORDER BY cost_cny DESC, calls DESC
            LIMIT 20
            """,
            (cutoff,),
        ).fetchall()

        recent = conn.execute(
            """
            SELECT ts, user_id, request_id, user_email, feature, provider, model,
                   prompt_tokens, completion_tokens, total_tokens,
                   cost_cny, latency_ms, status, error_msg
            FROM llm_usage_logs
            ORDER BY ts DESC, id DESC
            LIMIT 20
            """
        ).fetchall()

    return {
        "days": days,
        "totals": {
            "calls": int(agg["calls"] or 0),
            "okCalls": ok_calls,
            "errorCalls": int(agg["err_calls"] or 0),
            "promptTokens": int(agg["prompt_tokens"] or 0),
            "completionTokens": int(agg["completion_tokens"] or 0),
            "totalTokens": int(agg["total_tokens"] or 0),
            "costCny": round(total_cost_cny, 4),
            "costUsd": round(float(agg["cost_usd"] or 0.0), 4),
            "avgLatencyMs": float(agg["avg_latency_ms"] or 0.0),
            "avgCostCnyPerCall": round(avg_cost_cny, 4),
            "est200CreditsCny": round(avg_cost_cny * 200, 2),
        },
        "byModel": [dict(r) for r in by_model],
        "byUser": [dict(r) for r in by_user],
        "recent": [dict(r) for r in recent],
    }
