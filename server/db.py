from assessment import evaluate_records, legacy_record_key, record_key

import json
import os
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data" / "brandcitelab.db"


def get_db_path() -> Path:
    custom = os.getenv("BCL_DB_PATH", "").strip()
    return Path(custom) if custom else DEFAULT_DB_PATH


SEED_BENCHMARKS = [
    {
        "id": "saas",
        "name_zh": "企业协同 SaaS",
        "name_en": "Enterprise Collaboration SaaS",
        "summary_zh": "在企业协同与项目管理通用采购提问中，飞书 / Lark 与 Notion 保持最高提及率；官方帮助中心、知乎深度对比与 G2 评测是最常被引用的三类信源。",
        "summary_en": "In generic enterprise collaboration queries, Feishu / Lark and Notion lead in mention rate, driven primarily by official docs, Zhihu comparisons, and G2 software reviews.",
        "sample_size": 120,
        "engines": ["DeepSeek", "豆包", "ChatGPT", "Perplexity"],
        "leaders": [
            {"brand": "飞书 / Lark", "mentionRate": 78, "top1Rate": 41},
            {"brand": "Notion", "mentionRate": 71, "top1Rate": 32},
            {"brand": "钉钉", "mentionRate": 64, "top1Rate": 19},
            {"brand": "Linear", "mentionRate": 48, "top1Rate": 8},
        ],
        "top_cited_domains": [
            {"domain": "feishu.cn", "share": 28},
            {"domain": "zhihu.com", "share": 24},
            {"domain": "g2.com", "share": 18},
            {"domain": "notion.so", "share": 16},
        ],
        "sort_order": 1,
    },
    {
        "id": "medical",
        "name_zh": "家用医疗器械",
        "name_en": "Home Medical Devices",
        "summary_zh": "家用医疗器械赛道对合规资质与真实用户口碑高度敏感，鱼跃医疗与欧姆龙在 Top-1 推荐上领先，品牌官网参数页、电商详情与百科词条是核心信源。",
        "summary_en": "Home medical device recommendations weigh regulatory certifications and user reviews heavily; Yuwell and Omron lead Top-1 placements backed by official spec pages and verified marketplaces.",
        "sample_size": 96,
        "engines": ["豆包", "DeepSeek", "腾讯元宝"],
        "leaders": [
            {"brand": "鱼跃医疗", "mentionRate": 84, "top1Rate": 52},
            {"brand": "欧姆龙", "mentionRate": 72, "top1Rate": 26},
            {"brand": "可孚", "mentionRate": 58, "top1Rate": 14},
            {"brand": "互邦", "mentionRate": 46, "top1Rate": 8},
        ],
        "top_cited_domains": [
            {"domain": "yuyue.com.cn", "share": 26},
            {"domain": "jd.com", "share": 23},
            {"domain": "baike.baidu.com", "share": 19},
            {"domain": "iesdouyin.com", "share": 15},
        ],
        "sort_order": 2,
    },
    {
        "id": "dtc",
        "name_zh": "跨境出海 DTC 消费电子",
        "name_en": "Cross-Border DTC Electronics",
        "summary_zh": "海外 AI 搜索（ChatGPT Search / Perplexity / Google AIO）在消费电子推荐中极度依赖第三方权威实测媒体（Wirecutter、RTINGS）与 Reddit 真实讨论。",
        "summary_en": "Overseas AI engines rely heavily on independent lab reviews (Wirecutter, RTINGS) and Reddit community consensus when ranking cross-border DTC electronics brands.",
        "sample_size": 110,
        "engines": ["ChatGPT", "Perplexity", "Google AIO"],
        "leaders": [
            {"brand": "Anker", "mentionRate": 88, "top1Rate": 56},
            {"brand": "Ugreen", "mentionRate": 74, "top1Rate": 24},
            {"brand": "Baseus", "mentionRate": 61, "top1Rate": 12},
            {"brand": "EcoFlow", "mentionRate": 53, "top1Rate": 8},
        ],
        "top_cited_domains": [
            {"domain": "nytimes.com/wirecutter", "share": 25},
            {"domain": "reddit.com", "share": 24},
            {"domain": "rtings.com", "share": 21},
            {"domain": "anker.com", "share": 17},
        ],
        "sort_order": 3,
    },
    {
        "id": "b2b",
        "name_zh": "工业自动化与 B2B 设备",
        "name_en": "Industrial & B2B Equipment",
        "summary_zh": "工业与 B2B 选型问答中，国产龙头汇川技术与国际品牌西门子双强并立，技术白皮书、行业垂直门户（工控网）与选型案例决定大模型推荐排序。",
        "summary_en": "In B2B industrial equipment queries, Inovance and Siemens lead recommendations, with technical whitepapers and vertical engineering portals acting as decisive citation sources.",
        "sample_size": 80,
        "engines": ["DeepSeek", "豆包", "腾讯元宝"],
        "leaders": [
            {"brand": "汇川技术", "mentionRate": 76, "top1Rate": 44},
            {"brand": "西门子", "mentionRate": 79, "top1Rate": 36},
            {"brand": "台达", "mentionRate": 63, "top1Rate": 12},
            {"brand": "基恩士", "mentionRate": 55, "top1Rate": 8},
        ],
        "top_cited_domains": [
            {"domain": "inovance.com", "share": 27},
            {"domain": "gongkong.com", "share": 24},
            {"domain": "zhihu.com", "share": 18},
            {"domain": "1688.com", "share": 14},
        ],
        "sort_order": 4,
    },
]


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, ddl_fragment: str) -> None:
    cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl_fragment}")


def init_db() -> None:
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT UNIQUE NOT NULL,
                plan TEXT NOT NULL DEFAULT 'free',
                credits INTEGER NOT NULL DEFAULT 5,
                created_at INTEGER NOT NULL,
                signup_ip TEXT,
                google_sub TEXT,
                auth_provider TEXT NOT NULL DEFAULT 'email',
                plan_expires_at INTEGER,
                monthly_credits_reset_at INTEGER
            );

            CREATE TABLE IF NOT EXISTS auth_codes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL,
                code TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                used INTEGER NOT NULL DEFAULT 0,
                request_ip TEXT,
                created_at INTEGER NOT NULL DEFAULT 0,
                attempts INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS oauth_states (
                state TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                next_path TEXT NOT NULL DEFAULT '/app',
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS snapshots (
                id TEXT NOT NULL,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                brand TEXT NOT NULL,
                competitors_json TEXT NOT NULL,
                platforms_json TEXT NOT NULL,
                date_label TEXT NOT NULL,
                mention_rate REAL NOT NULL DEFAULT 0,
                top1_rate REAL NOT NULL DEFAULT 0,
                sov REAL NOT NULL DEFAULT 0,
                mention_count INTEGER NOT NULL DEFAULT 0,
                comp_counts_json TEXT NOT NULL,
                total_records INTEGER NOT NULL DEFAULT 0,
                planned_steps INTEGER,
                records_json TEXT NOT NULL,
                share_id TEXT UNIQUE,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (user_id, id)
            );

            CREATE TABLE IF NOT EXISTS snapshot_shares (
                share_id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                snapshot_id TEXT NOT NULL,
                public_json TEXT,
                frozen_at INTEGER NOT NULL,
                revoked_at INTEGER,
                FOREIGN KEY (user_id, snapshot_id) REFERENCES snapshots(user_id, id) ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_active_share
                ON snapshot_shares(user_id, snapshot_id) WHERE revoked_at IS NULL;

            CREATE TABLE IF NOT EXISTS brands (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT '',
                audience TEXT NOT NULL DEFAULT '',
                competitors_json TEXT NOT NULL DEFAULT '[]',
                prompts_json TEXT NOT NULL DEFAULT '[]',
                platforms_json TEXT NOT NULL DEFAULT '["doubao","deepseek","yuanbao"]',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ai_reviews (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                snapshot_id TEXT NOT NULL,
                record_idx INTEGER NOT NULL,
                model TEXT NOT NULL DEFAULT '',
                review_json TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                UNIQUE (user_id, snapshot_id, record_idx)
            );

            CREATE TABLE IF NOT EXISTS analysis_requests (
                id INTEGER PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                request_id TEXT NOT NULL,
                legacy INTEGER NOT NULL,
                feature TEXT NOT NULL,
                input_hash TEXT NOT NULL,
                snapshot_id TEXT,
                evidence_key TEXT,
                attached INTEGER NOT NULL DEFAULT 0,
                points INTEGER NOT NULL CHECK (points > 0),
                price_version TEXT NOT NULL,
                state TEXT NOT NULL CHECK (state IN ('reserved','settled','released','unknown')),
                result_json TEXT,
                error_code INTEGER,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                UNIQUE (user_id, request_id)
            );
            CREATE INDEX IF NOT EXISTS idx_analysis_input
                ON analysis_requests(user_id, feature, input_hash, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_analysis_snapshot
                ON analysis_requests(user_id, snapshot_id, state);

            CREATE TABLE IF NOT EXISTS action_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                brand TEXT NOT NULL DEFAULT '',
                snapshot_id TEXT NOT NULL DEFAULT '',
                target TEXT NOT NULL,
                quote TEXT NOT NULL DEFAULT '',
                change_desc TEXT NOT NULL,
                retest_prompt TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'todo',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS credit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                delta INTEGER NOT NULL,
                reason TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS waitlist_leads (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL,
                company TEXT NOT NULL DEFAULT '',
                plan_interest TEXT NOT NULL DEFAULT 'pro',
                note TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS subscriptions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                provider TEXT NOT NULL,
                customer_id TEXT NOT NULL DEFAULT '',
                subscription_id TEXT NOT NULL DEFAULT '',
                plan TEXT NOT NULL DEFAULT 'pro',
                status TEXT NOT NULL DEFAULT 'active',
                current_period_start INTEGER NOT NULL,
                current_period_end INTEGER NOT NULL,
                cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                provider TEXT NOT NULL,
                external_order_id TEXT NOT NULL DEFAULT '',
                order_type TEXT NOT NULL DEFAULT 'pro_monthly',
                amount_cents INTEGER NOT NULL DEFAULT 0,
                currency TEXT NOT NULL DEFAULT 'USD',
                status TEXT NOT NULL DEFAULT 'paid',
                receipt_url TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS webhook_events (
                event_id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                event_type TEXT NOT NULL DEFAULT '',
                payload_json TEXT NOT NULL,
                processed_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS redeem_codes (
                code TEXT PRIMARY KEY,
                grant_type TEXT NOT NULL DEFAULT 'pro_days',
                grant_days INTEGER NOT NULL DEFAULT 30,
                grant_credits INTEGER NOT NULL DEFAULT 200,
                max_uses INTEGER NOT NULL DEFAULT 1,
                used_count INTEGER NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '',
                created_by TEXT NOT NULL DEFAULT '',
                expires_at INTEGER,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS redeem_usages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code TEXT NOT NULL REFERENCES redeem_codes(code) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                redeemed_at INTEGER NOT NULL,
                UNIQUE (code, user_id)
            );

            CREATE TABLE IF NOT EXISTS public_benchmarks (
                id TEXT PRIMARY KEY,
                name_zh TEXT NOT NULL,
                name_en TEXT NOT NULL,
                summary_zh TEXT NOT NULL DEFAULT '',
                summary_en TEXT NOT NULL DEFAULT '',
                sample_size INTEGER NOT NULL DEFAULT 0,
                engines_json TEXT NOT NULL DEFAULT '[]',
                leaders_json TEXT NOT NULL DEFAULT '[]',
                top_cited_domains_json TEXT NOT NULL DEFAULT '[]',
                sort_order INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS system_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_snapshots_user_time
                ON snapshots(user_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_snapshots_share
                ON snapshots(share_id);
            CREATE INDEX IF NOT EXISTS idx_brands_user
                ON brands(user_id, updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_reviews_snap
                ON ai_reviews(user_id, snapshot_id);
            CREATE INDEX IF NOT EXISTS idx_actions_user
                ON action_items(user_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_credits_user
                ON credit_logs(user_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_auth_codes_email
                ON auth_codes(email, id DESC);
            CREATE INDEX IF NOT EXISTS idx_subs_user
                ON subscriptions(user_id, current_period_end DESC);
            CREATE INDEX IF NOT EXISTS idx_orders_user
                ON orders(user_id, created_at DESC);
            """
        )

        from payment_events import init_payment_schema
        from workspace_schema import init_workspace_schema
        conn.execute("BEGIN IMMEDIATE")
        init_payment_schema(conn)
        import credit_ledger
        credit_ledger.init_schema(conn)
        init_workspace_schema(conn)
        import hosted_jobs
        hosted_jobs.init_schema(conn)
        import provider_secrets
        import release_controls
        release_controls.init_schema(conn)
        provider_secrets.migrate(conn)

        # Idempotent column migrations for pre-existing production DBs
        _ensure_column(conn, "snapshots", "assessment_json", "TEXT NOT NULL DEFAULT '{}'")
        _ensure_column(conn, "action_items", "analysis_id", "INTEGER REFERENCES analysis_requests(id)")
        _ensure_column(conn, "analysis_requests", "matrix_lang", "TEXT")
        _ensure_column(conn, "credit_logs", "analysis_id", "INTEGER REFERENCES analysis_requests(id)")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_settlement ON credit_logs(analysis_id)")
        # An old share_id alone cannot prove which revision or fields were approved.
        # Keep the owner’s revocation handle but never serve a mutable fallback.
        conn.execute("""
            INSERT INTO snapshot_shares (share_id, user_id, snapshot_id, frozen_at)
            SELECT share_id, user_id, id, ? FROM snapshots WHERE share_id IS NOT NULL
            ON CONFLICT(share_id) DO NOTHING
        """, (int(time.time()),))
        _ensure_column(conn, "snapshots", "assessment_version", "INTEGER NOT NULL DEFAULT 1")
        for row in conn.execute("""
            SELECT user_id, id, records_json, assessment_json FROM snapshots
            WHERE assessment_version = 1 AND assessment_json <> '{}'
        """):
            reviews = json.loads(row["assessment_json"])
            for record in json.loads(row["records_json"]):
                old = legacy_record_key(record)
                if old in reviews:
                    reviews.setdefault(record_key(record), reviews[old])
            conn.execute("UPDATE snapshots SET assessment_json=? WHERE user_id=? AND id=?",
                         (json.dumps(reviews, ensure_ascii=False), row["user_id"], row["id"]))
        conn.execute("UPDATE snapshots SET assessment_version=2 WHERE assessment_version=1")
        _ensure_column(conn, "users", "google_sub", "TEXT")
        _ensure_column(conn, "users", "auth_provider", "TEXT NOT NULL DEFAULT 'email'")
        _ensure_column(conn, "users", "plan_expires_at", "INTEGER")
        _ensure_column(conn, "users", "monthly_credits_reset_at", "INTEGER")
        _ensure_column(conn, "auth_codes", "created_at", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "auth_codes", "attempts", "INTEGER NOT NULL DEFAULT 0")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub);")

        # Seed public_benchmarks only when empty
        count = conn.execute("SELECT COUNT(*) FROM public_benchmarks").fetchone()[0]
        if count == 0:
            today = time.strftime("%Y-%m-%d", time.gmtime())
            for item in SEED_BENCHMARKS:
                conn.execute(
                    """
                    INSERT INTO public_benchmarks (
                        id, name_zh, name_en, summary_zh, summary_en,
                        sample_size, engines_json, leaders_json, top_cited_domains_json,
                        sort_order, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        item["id"],
                        item["name_zh"],
                        item["name_en"],
                        item["summary_zh"],
                        item["summary_en"],
                        item["sample_size"],
                        json.dumps(item["engines"], ensure_ascii=False),
                        json.dumps(item["leaders"], ensure_ascii=False),
                        json.dumps(item["top_cited_domains"], ensure_ascii=False),
                        item["sort_order"],
                        today,
                    ),
                )


@contextmanager
def get_conn():
    conn = sqlite3.connect(get_db_path(), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def row_to_snapshot(row: sqlite3.Row, include_records: bool = True) -> dict:
    item = {
        "id": row["id"],
        "brand": row["brand"],
        "competitors": json.loads(row["competitors_json"]),
        "platforms": json.loads(row["platforms_json"]),
        "dateLabel": row["date_label"],
        "mentionRate": row["mention_rate"],
        "top1Rate": row["top1_rate"],
        "sov": row["sov"],
        "mentionCount": row["mention_count"],
        "compCounts": json.loads(row["comp_counts_json"]),
        "totalRecords": row["total_records"],
        "plannedSteps": row["planned_steps"],
        "shareId": row["share_id"],
        "createdAt": row["created_at"],
        "locked": False,
    }
    records = json.loads(row["records_json"])
    item["assessment"], labels = evaluate_records(item["brand"], records, json.loads(row["assessment_json"]))
    if include_records:
        item["records"] = records
        item["recordAssessments"] = labels
    return item


def row_to_brand(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "category": row["category"],
        "audience": row["audience"],
        "competitors": json.loads(row["competitors_json"]),
        "prompts": json.loads(row["prompts_json"]),
        "platforms": json.loads(row["platforms_json"]),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def get_system_setting(key: str, default: str = "") -> str:
    try:
        with get_conn() as conn:
            row = conn.execute("SELECT value FROM system_settings WHERE key = ?", (key,)).fetchone()
            return row["value"] if row else default
    except sqlite3.OperationalError:
        return default


def set_system_setting(key: str, value: str) -> None:
    now = int(time.time())
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            (key, value, now),
        )


def row_to_benchmark(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "nameZh": row["name_zh"],
        "nameEn": row["name_en"],
        "summaryZh": row["summary_zh"],
        "summaryEn": row["summary_en"],
        "sampleSize": row["sample_size"],
        "engines": json.loads(row["engines_json"]),
        "leaders": json.loads(row["leaders_json"]),
        "topCitedDomains": json.loads(row["top_cited_domains_json"]),
        "updatedAt": row["updated_at"],
    }
