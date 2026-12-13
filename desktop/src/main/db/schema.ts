export const DB_SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS projects (
    id                  TEXT PRIMARY KEY,
    name                TEXT NOT NULL,
    role_badge          TEXT DEFAULT '',
    aliases_json        TEXT DEFAULT '[]',
    mis_aliases_json    TEXT DEFAULT '[]',
    competitors_json    TEXT DEFAULT '[]',
    top_competitor      TEXT DEFAULT '',
    owned_domains_json  TEXT DEFAULT '[]',
    real_selling_points TEXT DEFAULT '',
    prompt_gen_ctx_json TEXT DEFAULT '{}',
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prompts (
    id                  TEXT PRIMARY KEY,
    project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    stage               TEXT NOT NULL,
    persona             TEXT DEFAULT '',
    intent_level        TEXT DEFAULT '高',
    text                TEXT NOT NULL,
    enabled             INTEGER NOT NULL DEFAULT 1,
    sort_order          INTEGER DEFAULT 0,
    created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
    id                  TEXT PRIMARY KEY,
    platform            TEXT NOT NULL,
    display_name        TEXT NOT NULL,
    partition_id        TEXT UNIQUE NOT NULL,
    proxy_url           TEXT DEFAULT '',
    min_delay_ms        INTEGER DEFAULT 10000,
    max_delay_ms        INTEGER DEFAULT 18000,
    status              TEXT DEFAULT 'need_login',
    sse_rate            TEXT DEFAULT '—',
    last_checked_at     TEXT,
    created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batches (
    id                  TEXT PRIMARY KEY,
    project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    cycle_number        INTEGER NOT NULL,
    status              TEXT NOT NULL,
    total_tasks         INTEGER NOT NULL,
    completed_tasks     INTEGER NOT NULL DEFAULT 0,
    failed_tasks        INTEGER NOT NULL DEFAULT 0,
    auto_analyze        INTEGER NOT NULL DEFAULT 1,
    started_at          TEXT NOT NULL,
    finished_at         TEXT
);

CREATE TABLE IF NOT EXISTS conversations (
    id                  TEXT PRIMARY KEY,
    project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    batch_id            TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    prompt_id           TEXT REFERENCES prompts(id) ON DELETE SET NULL,
    account_id          TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    platform            TEXT NOT NULL,
    platform_key        TEXT DEFAULT '',
    stage               TEXT NOT NULL,
    prompt_text         TEXT NOT NULL,
    status              TEXT NOT NULL,
    error_code          TEXT,
    capture_method      TEXT,
    conversation_url    TEXT,
    answer_markdown     TEXT DEFAULT '',
    thinking_text       TEXT DEFAULT '',
    fanout_queries_json TEXT DEFAULT '[]',
    raw_sse_excerpt     TEXT DEFAULT '',
    mentioned           INTEGER NOT NULL DEFAULT 0,
    recommended         INTEGER NOT NULL DEFAULT 0,
    misidentified       INTEGER NOT NULL DEFAULT 0,
    cited_brand         INTEGER NOT NULL DEFAULT 0,
    recommend_rank      INTEGER DEFAULT 0,
    competitors_json    TEXT DEFAULT '[]',
    loss_reason         TEXT DEFAULT '',
    entity_tags_json    TEXT DEFAULT '{}',
    human_audited       INTEGER NOT NULL DEFAULT 0,
    audit_note          TEXT DEFAULT '',
    captured_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS citations (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id     TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    project_id          TEXT NOT NULL,
    platform            TEXT NOT NULL,
    cite_type           TEXT NOT NULL,
    title               TEXT DEFAULT '',
    url                 TEXT NOT NULL,
    domain              TEXT NOT NULL,
    channel_category    TEXT NOT NULL,
    content_format      TEXT NOT NULL,
    mentions_brand      INTEGER DEFAULT 0,
    mentions_comp_json  TEXT DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS work_items (
    id                  TEXT PRIMARY KEY,
    project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    batch_id            TEXT REFERENCES batches(id) ON DELETE SET NULL,
    priority            TEXT NOT NULL,
    tag                 TEXT NOT NULL,
    title               TEXT NOT NULL,
    why                 TEXT NOT NULL,
    impact_desc         TEXT,
    effort_desc         TEXT,
    target_channels     TEXT,
    winning_pattern     TEXT,
    status              TEXT NOT NULL DEFAULT '待执行',
    draft_douyin        TEXT DEFAULT '',
    draft_article       TEXT DEFAULT '',
    draft_faq           TEXT DEFAULT '',
    draft_brief         TEXT DEFAULT '',
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_kv (
    key                 TEXT PRIMARY KEY,
    value_json          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_usage_logs (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id         TEXT NOT NULL,
    model               TEXT NOT NULL,
    task_type           TEXT NOT NULL,
    prompt_tokens       INTEGER NOT NULL DEFAULT 0,
    completion_tokens   INTEGER NOT NULL DEFAULT 0,
    latency_ms          INTEGER NOT NULL DEFAULT 0,
    created_at          TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS conversations_fts USING fts5(
    conversation_id UNINDEXED,
    project_id UNINDEXED,
    platform,
    prompt_text,
    answer_markdown,
    domains_text,
    tokenize = 'trigram'
);

CREATE INDEX IF NOT EXISTS idx_conv_proj_batch ON conversations(project_id, batch_id, platform);
CREATE INDEX IF NOT EXISTS idx_cite_proj_plat_ch ON citations(project_id, platform, channel_category, content_format);
CREATE INDEX IF NOT EXISTS idx_prompts_proj ON prompts(project_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_llm_usage_created ON llm_usage_logs(created_at DESC);
`;
