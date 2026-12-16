import { DatabaseSync } from "node:sqlite";
import { randomUUID, createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { PRESET_TAXONOMIES, DEFAULT_PROMPT_TEMPLATES } from "../mining/config.mjs";
import { analyze, extractMinedQueries } from "../mining/index.mjs";
import { assessCapture } from "../analysis/index.mjs";
import { normalize } from "../collector/normalize.mjs";
import { taskIdFor } from "../protocol/schema.mjs";

export const now = () => new Date().toISOString();
export const id = () => randomUUID();
export const json = JSON.stringify;
export const boolInt = (v) => (v ? 1 : 0);
export function check(ok, message) {
  if (!ok) throw new Error(message);
}

// Local machine symmetric sealing for UI-entered API keys (never exported).
function deriveKey(seed = "brandcitelab-risk-lab-local-vault") {
  return createHash("sha256").update(seed).digest();
}

export function sealSecret(plain, seed) {
  if (!plain) return "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(seed), iv);
  const enc = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

export function unsealSecret(sealed, seed) {
  if (!sealed) return "";
  if (!String(sealed).startsWith("enc:v1:")) return String(sealed);
  const [, , ivHex, tagHex, dataHex] = String(sealed).split(":");
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(seed), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8");
}

export function maskSecret(plain) {
  if (!plain) return "";
  const s = String(plain);
  if (s.length <= 8) return "****";
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

const SCHEMA_SQL = `
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=5000;

CREATE TABLE IF NOT EXISTS taxonomies (
  category_id TEXT PRIMARY KEY,
  sector TEXT NOT NULL,
  name_zh TEXT NOT NULL,
  name_en TEXT NOT NULL,
  market_locale TEXT NOT NULL DEFAULT 'zh-CN',
  default_platforms TEXT NOT NULL DEFAULT '["doubao","deepseek"]',
  scenario TEXT NOT NULL DEFAULT '',
  user_scenarios TEXT NOT NULL DEFAULT '[]',
  pain_taxonomy TEXT NOT NULL DEFAULT '[]',
  seed_pain_keywords TEXT NOT NULL DEFAULT '[]',
  config_version TEXT NOT NULL DEFAULT '2026.12',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS brand_registry (
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL,
  canonical_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  aliases TEXT NOT NULL DEFAULT '[]',
  product_lines TEXT NOT NULL DEFAULT '[]',
  official_domains TEXT NOT NULL DEFAULT '[]',
  competitor_ids TEXT NOT NULL DEFAULT '[]',
  app_ids TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (category_id, brand_id)
);

CREATE TABLE IF NOT EXISTS raw_documents (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  doc_type TEXT NOT NULL DEFAULT 'comment',
  native_id TEXT NOT NULL,
  parent_native_id TEXT,
  thread_root_id TEXT,
  source_url TEXT NOT NULL DEFAULT '',
  source_scope TEXT NOT NULL DEFAULT '',
  app_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  author TEXT,
  language TEXT NOT NULL DEFAULT 'zh',
  published_at TEXT,
  metrics TEXT NOT NULL DEFAULT '{}',
  search_query_context TEXT,
  content_hash TEXT NOT NULL,
  raw_payload TEXT NOT NULL,
  rule_matched_brands TEXT NOT NULL DEFAULT '[]',
  brand_origin TEXT NOT NULL DEFAULT 'none',
  inherited_from_parent INTEGER NOT NULL DEFAULT 0,
  parent_context TEXT,
  extracted_urls TEXT NOT NULL DEFAULT '[]',
  process_status TEXT NOT NULL DEFAULT 'pending',
  filter_reason TEXT,
  needs_reprocess INTEGER NOT NULL DEFAULT 0,
  first_fetched_at TEXT NOT NULL,
  last_fetched_at TEXT NOT NULL,
  UNIQUE(category_id, platform, native_id)
);
CREATE INDEX IF NOT EXISTS idx_raw_docs_cat_status ON raw_documents(category_id, process_status);
CREATE INDEX IF NOT EXISTS idx_raw_docs_hash ON raw_documents(category_id, content_hash);

CREATE TRIGGER IF NOT EXISTS immutable_raw_identity BEFORE UPDATE OF platform, native_id ON raw_documents
BEGIN SELECT RAISE(ABORT, '原始记录平台与原生ID不可篡改'); END;

CREATE TRIGGER IF NOT EXISTS immutable_raw_same_hash BEFORE UPDATE OF raw_payload ON raw_documents
WHEN OLD.content_hash = NEW.content_hash AND OLD.raw_payload != NEW.raw_payload
BEGIN SELECT RAISE(ABORT, '内容哈希未变时禁止覆盖原始载荷'); END;

CREATE TABLE IF NOT EXISTS duplicate_snapshots (
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  snapshot_hash TEXT NOT NULL,
  raw_doc_id TEXT NOT NULL REFERENCES raw_documents(id) ON DELETE CASCADE,
  raw_payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (category_id, snapshot_hash)
);

CREATE TABLE IF NOT EXISTS extracted_insights (
  id TEXT PRIMARY KEY,
  raw_doc_id TEXT UNIQUE NOT NULL REFERENCES raw_documents(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  target_brands TEXT NOT NULL DEFAULT '[]',
  compared_brands TEXT NOT NULL DEFAULT '[]',
  mentioned_models TEXT NOT NULL DEFAULT '[]',
  is_actionable INTEGER NOT NULL DEFAULT 1,
  sentiment_polarity TEXT NOT NULL DEFAULT 'neutral',
  is_sarcasm INTEGER NOT NULL DEFAULT 0,
  pain_point_category TEXT NOT NULL DEFAULT 'other',
  matched_keywords TEXT NOT NULL DEFAULT '[]',
  specific_issue TEXT NOT NULL DEFAULT '',
  specific_issue_zh TEXT NOT NULL DEFAULT '',
  user_scenario TEXT NOT NULL DEFAULT '',
  severity_score INTEGER NOT NULL DEFAULT 1,
  evidence_quote TEXT NOT NULL DEFAULT '',
  referenced_urls TEXT NOT NULL DEFAULT '[]',
  pipeline_version TEXT NOT NULL DEFAULT 'rules_v2',
  model_used TEXT,
  review_status TEXT NOT NULL DEFAULT 'auto_pending',
  is_locked INTEGER NOT NULL DEFAULT 0,
  human_notes TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_insights_cat ON extracted_insights(category_id, sentiment_polarity, pain_point_category);

CREATE TABLE IF NOT EXISTS mined_queries (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  raw_doc_id TEXT REFERENCES raw_documents(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  raw_question TEXT NOT NULL,
  question_zh TEXT NOT NULL DEFAULT '',
  target_brand_id TEXT NOT NULL DEFAULT '',
  compared_brand_ids TEXT NOT NULL DEFAULT '[]',
  pain_point_category TEXT NOT NULL DEFAULT 'other',
  intent_type TEXT NOT NULL DEFAULT 'negative_verification',
  suggested_polarity TEXT NOT NULL DEFAULT 'adversarial_negative',
  heat_score INTEGER NOT NULL DEFAULT 50,
  promoted_prompt_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  UNIQUE(category_id, raw_question)
);

CREATE TABLE IF NOT EXISTS prompt_pool (
  id TEXT PRIMARY KEY,
  prompt_code TEXT UNIQUE NOT NULL,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  cluster_key TEXT NOT NULL DEFAULT '',
  target_brand_id TEXT NOT NULL DEFAULT '',
  competitor_ids TEXT NOT NULL DEFAULT '[]',
  prompt_text TEXT NOT NULL,
  prompt_text_zh TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'zh-CN',
  intent_type TEXT NOT NULL DEFAULT 'negative_verification',
  case_polarity TEXT NOT NULL DEFAULT 'adversarial_negative',
  persona_level TEXT NOT NULL DEFAULT 'skeptic_verifier',
  pain_point_category TEXT NOT NULL DEFAULT 'other',
  user_scenario TEXT NOT NULL DEFAULT '',
  risk_weight REAL NOT NULL DEFAULT 0,
  origin_insight_ids TEXT NOT NULL DEFAULT '[]',
  origin_evidence_urls TEXT NOT NULL DEFAULT '[]',
  generation_method TEXT NOT NULL DEFAULT 'template_rule',
  is_active INTEGER NOT NULL DEFAULT 1,
  is_locked INTEGER NOT NULL DEFAULT 0,
  human_notes TEXT NOT NULL DEFAULT '',
  signature TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(category_id, signature)
);

CREATE TABLE IF NOT EXISTS data_source_configs (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  query_config TEXT NOT NULL DEFAULT '{}',
  credentials_enc TEXT NOT NULL DEFAULT '',
  proxy_url_enc TEXT NOT NULL DEFAULT '',
  rate_limit_rpm INTEGER NOT NULL DEFAULT 30,
  max_items_per_run INTEGER NOT NULL DEFAULT 50,
  interval_hours INTEGER NOT NULL DEFAULT 0,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  last_test_status TEXT,
  last_test_latency_ms INTEGER,
  last_test_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingestion_checkpoints (
  checkpoint_key TEXT PRIMARY KEY,
  source_config_id TEXT REFERENCES data_source_configs(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  query_text TEXT NOT NULL,
  last_cursor TEXT,
  last_published_at TEXT,
  total_fetched_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  next_run_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cleaning_rule_sets (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  version_tag TEXT NOT NULL,
  min_length INTEGER NOT NULL DEFAULT 8,
  inherit_parent INTEGER NOT NULL DEFAULT 1,
  blacklist TEXT NOT NULL DEFAULT '[]',
  regex_drops TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_providers (
  id TEXT PRIMARY KEY,
  provider_name TEXT UNIQUE NOT NULL,
  protocol TEXT NOT NULL DEFAULT 'openai_compatible',
  base_url TEXT NOT NULL,
  api_key_enc TEXT NOT NULL DEFAULT '',
  model_id TEXT NOT NULL,
  max_concurrency INTEGER NOT NULL DEFAULT 4,
  input_price_per_1m REAL NOT NULL DEFAULT 0,
  output_price_per_1m REAL NOT NULL DEFAULT 0,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_stage_routes (
  stage_key TEXT PRIMARY KEY,
  primary_provider_id TEXT REFERENCES llm_providers(id) ON DELETE SET NULL,
  fallback_provider_id TEXT REFERENCES llm_providers(id) ON DELETE SET NULL,
  temperature REAL NOT NULL DEFAULT 0.1,
  max_tokens INTEGER NOT NULL DEFAULT 1200,
  active_template_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prompt_templates (
  id TEXT PRIMARY KEY,
  stage_key TEXT NOT NULL,
  version_tag TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  user_prompt_tpl TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(stage_key, version_tag)
);

CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  job_name TEXT NOT NULL,
  pipeline_steps TEXT NOT NULL DEFAULT '["ingest","clean","mine"]',
  source_config_ids TEXT NOT NULL DEFAULT '[]',
  cron_expression TEXT NOT NULL DEFAULT '0 2 * * *',
  interval_hours INTEGER NOT NULL DEFAULT 24,
  timezone TEXT NOT NULL DEFAULT 'Asia/Singapore',
  max_cost_usd REAL NOT NULL DEFAULT 5.0,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  next_run_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pipeline_runs (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  scheduled_job_id TEXT REFERENCES scheduled_jobs(id) ON DELETE SET NULL,
  run_name TEXT NOT NULL,
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  steps TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'queued',
  current_step TEXT,
  progress_current INTEGER NOT NULL DEFAULT 0,
  progress_total INTEGER NOT NULL DEFAULT 0,
  metrics_summary TEXT NOT NULL DEFAULT '{}',
  tokens_input INTEGER NOT NULL DEFAULT 0,
  tokens_output INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  max_cost_usd REAL NOT NULL DEFAULT 5.0,
  logs TEXT NOT NULL DEFAULT '[]',
  error_message TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pipeline_failed_items (
  id TEXT PRIMARY KEY,
  pipeline_run_id TEXT NOT NULL REFERENCES pipeline_runs(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL,
  step_name TEXT NOT NULL,
  target_record_id TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  error_code TEXT NOT NULL DEFAULT 'ERROR',
  error_detail TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_batches (
  batch_id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES taxonomies(category_id) ON DELETE CASCADE,
  batch_name TEXT NOT NULL,
  target_ai_platforms TEXT NOT NULL,
  run_config TEXT NOT NULL,
  total_tasks INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_items (
  task_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES task_batches(batch_id) ON DELETE CASCADE,
  category_id TEXT NOT NULL,
  prompt_id TEXT NOT NULL,
  prompt_code TEXT NOT NULL,
  ai_platform TEXT NOT NULL,
  run_index INTEGER NOT NULL,
  prompt_snapshot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  worker_id TEXT,
  claim_token TEXT,
  lease_expires_at TEXT,
  error_code TEXT,
  error_message TEXT,
  claimed_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_task_items_status ON task_items(status, ai_platform, batch_id);

CREATE TABLE IF NOT EXISTS ai_captures (
  capture_id TEXT PRIMARY KEY,
  task_id TEXT UNIQUE NOT NULL REFERENCES task_items(task_id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  collector_id TEXT NOT NULL DEFAULT 'external',
  ai_platform TEXT NOT NULL,
  conversation_url TEXT NOT NULL DEFAULT '',
  raw_answer_markdown TEXT NOT NULL,
  thinking_text TEXT NOT NULL DEFAULT '',
  search_summary TEXT NOT NULL DEFAULT '',
  search_queries TEXT NOT NULL DEFAULT '[]',
  retrieved_results TEXT NOT NULL DEFAULT '[]',
  cited_sources TEXT NOT NULL DEFAULT '[]',
  stream_complete INTEGER NOT NULL DEFAULT 1,
  warnings TEXT NOT NULL DEFAULT '[]',
  raw_archive TEXT NOT NULL DEFAULT '{}',
  collected_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS immutable_capture BEFORE UPDATE ON ai_captures
BEGIN SELECT RAISE(ABORT, 'AI 采集存档不可篡改'); END;

CREATE TABLE IF NOT EXISTS capture_followups (
  parent_id TEXT PRIMARY KEY REFERENCES ai_captures(capture_id),
  payload TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS interception_assessments (
  capture_id TEXT PRIMARY KEY REFERENCES ai_captures(capture_id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  ai_platform TEXT NOT NULL,
  target_brand TEXT NOT NULL DEFAULT '',
  pain_point_category TEXT NOT NULL DEFAULT '',
  case_polarity TEXT NOT NULL DEFAULT '',
  interception_type TEXT NOT NULL,
  interception_label TEXT NOT NULL,
  verdict TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  interception_score INTEGER NOT NULL DEFAULT 0,
  brand_mentioned INTEGER,
  first_choice_brand TEXT,
  first_choice_evidence TEXT,
  diverted_to_competitor TEXT,
  competitors_mentioned TEXT NOT NULL DEFAULT '[]',
  query_drift_negative INTEGER NOT NULL DEFAULT 0,
  negative_queries TEXT NOT NULL DEFAULT '[]',
  origin_found INTEGER,
  origin_cited INTEGER,
  matched_origin_urls TEXT NOT NULL DEFAULT '[]',
  official_citation_count INTEGER NOT NULL DEFAULT 0,
  third_party_citation_count INTEGER NOT NULL DEFAULT 0,
  evidence_sentences TEXT NOT NULL DEFAULT '[]',
  remediations TEXT NOT NULL DEFAULT '[]',
  full_analysis TEXT NOT NULL DEFAULT '{}',
  is_locked INTEGER NOT NULL DEFAULT 0,
  human_notes TEXT NOT NULL DEFAULT '',
  assessed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  action TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

export function seedPresets(store) {
  const ts = now();
  const hasTax = store.one("SELECT category_id FROM taxonomies LIMIT 1");
  if (!hasTax) {
    for (const tax of PRESET_TAXONOMIES) {
      store.run(
        `INSERT INTO taxonomies VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        tax.category_id,
        tax.sector || "默认行业",
        tax.category_name_zh,
        tax.category_name_en || tax.category_name_zh,
        tax.market_locale || "zh-CN",
        json(tax.default_platforms || ["doubao", "deepseek"]),
        tax.scenario || tax.category_name_zh,
        json(tax.user_scenarios || []),
        json(tax.pains || []),
        json(tax.seed_pain_keywords || []),
        "2026.12",
        ts,
      );
      for (const b of tax.brands) {
        store.run(
          `INSERT INTO brand_registry VALUES(?,?,?,?,?,?,?,?,?,?)`,
          tax.category_id,
          b.brand_id,
          b.canonical_name,
          b.description || "",
          json(b.aliases || []),
          json(b.product_lines || []),
          json(b.official_domains || []),
          json(b.competitor_ids || []),
          json(b.app_ids || []),
          ts,
        );
      }
      store.run(
        `INSERT INTO cleaning_rule_sets VALUES(?,?,?,?,?,?,?,1,?)`,
        id(),
        tax.category_id,
        "v1.0",
        tax.min_length || 12,
        boolInt(tax.inherit_parent !== false),
        json(tax.blacklist || []),
        "[]",
        ts,
      );
    }
  }
  for (const tpl of DEFAULT_PROMPT_TEMPLATES) {
    store.run(
      `INSERT OR IGNORE INTO prompt_templates VALUES(?,?,?,?,?,?,?)`,
      tpl.id,
      tpl.stage_key,
      tpl.version_tag,
      tpl.system_prompt,
      tpl.user_prompt_tpl,
      tpl.notes,
      ts,
    );
  }
}

function migrateLegacyIfNeeded(store, dbPath) {
  if (!dbPath || dbPath === ":memory:") return;
  const legacyPath = join(dirname(dbPath), "risk.sqlite");
  if (!existsSync(legacyPath) || legacyPath === dbPath) return;
  if (store.one("SELECT id FROM raw_documents LIMIT 1")) return;

  let legacy;
  try {
    legacy = new DatabaseSync(legacyPath, { readOnly: true });
    const hasDocs = legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='documents'").get();
    if (!hasDocs) return;

    const categories = legacy.prepare("SELECT key, config, updated FROM categories").all();
    const docs = legacy.prepare("SELECT id, category, location, digest, raw, labels, created FROM documents ORDER BY rowid").all();
    const dups = legacy.prepare("SELECT category, original, hash, raw, created FROM duplicate_snapshots").all();
    const prompts = legacy.prepare("SELECT id, category, signature, payload, updated FROM prompts ORDER BY rowid").all();
    const feeds = legacy.prepare("SELECT id, category, options, cursor, interval_hours, next_at, last_at FROM feeds").all();
    const jobs = legacy
      .prepare("SELECT j.id, j.category, j.kind, j.status, j.input, j.created, j.started, j.finished, j.error, j.summary, c.payload capture_payload FROM jobs j LEFT JOIN captures c ON c.job_id=j.id ORDER BY j.rowid")
      .all();

    if (!docs.length && !prompts.length && !jobs.length) return;

    store.atomic(() => {
      for (const row of categories) {
        const cfg = JSON.parse(row.config);
        const ts = row.updated || now();
        store.run(
          `INSERT INTO taxonomies VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(category_id) DO UPDATE SET name_zh=excluded.name_zh, scenario=excluded.scenario, pain_taxonomy=excluded.pain_taxonomy, seed_pain_keywords=excluded.seed_pain_keywords, updated_at=excluded.updated_at`,
          row.key,
          cfg.sector || "出行与地图服务 (Mobility & Maps)",
          cfg.category_name_zh || row.key,
          cfg.category_name_en || cfg.category_name_zh || row.key,
          cfg.market_locale || (/[\u4e00-\u9fff]/.test(cfg.category_name_zh || "") ? "zh-CN" : "en-US"),
          json(cfg.default_platforms || ["doubao", "deepseek"]),
          cfg.scenario || cfg.category_name_zh || "",
          json(cfg.user_scenarios || []),
          json(cfg.pains || []),
          json(cfg.seed_pain_keywords || []),
          "2026.12",
          ts,
        );
        for (const b of cfg.brands || []) {
          store.run(
            `INSERT INTO brand_registry VALUES(?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(category_id, brand_id) DO UPDATE SET canonical_name=excluded.canonical_name, aliases=excluded.aliases, product_lines=excluded.product_lines, official_domains=excluded.official_domains, app_ids=excluded.app_ids, updated_at=excluded.updated_at`,
            row.key,
            b.brand_id,
            b.canonical_name,
            b.description || "",
            json(b.aliases || []),
            json(b.product_lines || []),
            json(b.official_domains || []),
            json(b.competitor_ids || []),
            json(b.app_ids || []),
            ts,
          );
        }
      }

      const byCatConfig = new Map();
      for (const cat of store.all("SELECT * FROM taxonomies")) {
        const brands = store.all("SELECT * FROM brand_registry WHERE category_id=?", cat.category_id).map((b) => ({
          ...b,
          aliases: JSON.parse(b.aliases),
          product_lines: JSON.parse(b.product_lines),
          official_domains: JSON.parse(b.official_domains),
          competitor_ids: JSON.parse(b.competitor_ids),
          app_ids: JSON.parse(b.app_ids),
        }));
        byCatConfig.set(cat.category_id, {
          category_id: cat.category_id,
          category_name_zh: cat.name_zh,
          category_name_en: cat.name_en,
          market_locale: cat.market_locale,
          scenario: cat.scenario,
          pains: JSON.parse(cat.pain_taxonomy),
          seed_pain_keywords: JSON.parse(cat.seed_pain_keywords),
          brands,
        });
      }

      for (const d of docs) {
        const lbl = JSON.parse(d.labels);
        const [platform, nativeId] = JSON.parse(d.location);
        const ts = d.created || now();
        const status = lbl.filter_reason ? "filtered_out" : "rule_survived";
        store.run(
          `INSERT OR IGNORE INTO raw_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          d.id,
          d.category,
          platform,
          lbl.doc_type || "comment",
          String(nativeId),
          lbl.parent_native_id || null,
          lbl.thread_root_id || null,
          lbl.source_url || "",
          lbl.source_scope || "",
          lbl.app_id || null,
          lbl.title || "",
          lbl.body || "",
          null,
          lbl.language || "zh",
          lbl.published_at || null,
          json(lbl.metrics || {}),
          lbl.search_query_context || null,
          d.digest,
          d.raw,
          json(lbl.rule_matched_brands || lbl.target_brands || []),
          lbl.brand_origin || "explicit",
          boolInt(lbl.inherited_from_parent),
          lbl.parent_context ? json(lbl.parent_context) : null,
          json(lbl.extracted_urls || lbl.referenced_urls || []),
          status,
          lbl.filter_reason || null,
          0,
          ts,
          ts,
        );
        store.run(
          `INSERT OR IGNORE INTO extracted_insights VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          d.id,
          d.id,
          d.category,
          json(lbl.target_brands || []),
          json(lbl.compared_brands || []),
          json(lbl.mentioned_models || []),
          boolInt(!lbl.filter_reason && lbl.is_actionable !== false),
          lbl.sentiment_polarity || "neutral",
          boolInt(lbl.is_sarcasm),
          lbl.pain_point_category || "other",
          json(lbl.matched_keywords || []),
          lbl.specific_issue || "",
          lbl.specific_issue_zh || "",
          lbl.user_scenario || "",
          Number(lbl.severity_score) || 1,
          lbl.evidence_quote || "",
          json(lbl.referenced_urls || []),
          lbl.pipeline_version || "rules_v1",
          lbl.model_used || null,
          lbl.review_status === "discarded" ? "rejected" : lbl.review_status || "auto_pending",
          boolInt(lbl.is_locked),
          lbl.note || "",
          lbl.is_locked ? ts : null,
          ts,
          ts,
        );
      }

      for (const dup of dups) {
        store.run(
          `INSERT OR IGNORE INTO duplicate_snapshots VALUES(?,?,?,?,?)`,
          dup.category,
          dup.hash,
          dup.original,
          dup.raw,
          dup.created || now(),
        );
      }

      for (const f of feeds) {
        const opt = JSON.parse(f.options);
        store.run(
          `INSERT OR IGNORE INTO data_source_configs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          f.id,
          f.category,
          `${opt.source} · ${opt.query}`,
          opt.source,
          json({ query: opt.query, limit: opt.limit || 50 }),
          "",
          "",
          30,
          opt.limit || 50,
          f.interval_hours || 0,
          1,
          "ok",
          null,
          f.last_at || null,
          f.last_at || now(),
        );
        store.run(
          `INSERT OR IGNORE INTO ingestion_checkpoints VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
          `${f.category}:${opt.source}:${opt.query}`,
          f.id,
          f.category,
          opt.source,
          opt.query,
          f.cursor || null,
          f.last_at || null,
          0,
          0,
          f.next_at || null,
          f.last_at || now(),
        );
      }

      for (const p of prompts) {
        const pay = JSON.parse(p.payload);
        const ts = pay.created || p.updated || now();
        store.run(
          `INSERT OR IGNORE INTO prompt_pool VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          p.id,
          pay.prompt_code || `pmt_${p.id.slice(0, 8)}`,
          p.category,
          pay.cluster_key || "",
          pay.target_brand_id || "",
          json(pay.competitor_ids || []),
          pay.prompt_text,
          pay.prompt_text_zh || pay.prompt_text,
          pay.language || "zh-CN",
          pay.intent_type || "negative_verification",
          pay.case_polarity || "adversarial_negative",
          pay.persona_level || "skeptic_verifier",
          pay.pain_point_category || "other",
          pay.user_scenario || "",
          Number(pay.risk_weight) || 0,
          json(pay.origin_insight_ids || []),
          json(pay.origin_evidence_urls || []),
          pay.generation_method || "template_rule",
          boolInt(pay.is_active !== false),
          boolInt(pay.is_locked),
          "",
          p.signature,
          ts,
          p.updated || ts,
        );
      }

      // Migrate capture jobs + captures
      const captureJobs = jobs.filter((j) => j.kind === "capture");
      for (const j of captureJobs) {
        const inp = JSON.parse(j.input);
        const p = inp.prompt || {};
        const batchId = inp.batch_id || `legacy_${j.category}`;
        const platform = inp.platform || "doubao";
        const runIndex = inp.run_index || 1;
        store.run(
          `INSERT OR IGNORE INTO task_batches VALUES(?,?,?,?,?,?,?,?)`,
          batchId,
          j.category,
          `历史迁移批次 (${batchId.slice(0, 8)})`,
          json([platform]),
          json({ runs_per_prompt: 1, geo_region: "CN", language: "zh-CN" }),
          0,
          "open",
          j.created || now(),
        );
        const taskId = taskIdFor(batchId, p.id || j.id, platform, runIndex);
        const statusMap = { done: "assessed", waiting: "pending", queued: "pending", running: "running", failed: "failed", cancelled: "cancelled", interrupted: "failed", paused: "pending" };
        store.run(
          `INSERT OR IGNORE INTO task_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          taskId,
          batchId,
          j.category,
          p.id || j.id,
          p.prompt_code || `pmt_${j.id.slice(0, 8)}`,
          platform,
          runIndex,
          json(p),
          j.capture_payload ? "assessed" : statusMap[j.status] || "pending",
          "legacy-migrated",
          null,
          null,
          null,
          j.error || null,
          j.started || null,
          j.finished || null,
          j.created || now(),
        );
        store.run(
          `UPDATE task_batches SET total_tasks=(SELECT COUNT(*) FROM task_items WHERE batch_id=?) WHERE batch_id=?`,
          batchId,
          batchId,
        );
        if (j.capture_payload) {
          const orig = JSON.parse(j.capture_payload);
          const cap = orig.raw ? normalize(orig) : orig;
          const capId = j.id;
          const collectedAt = cap.finishedAt || j.finished || j.created || now();
          store.run(
            `INSERT OR IGNORE INTO ai_captures VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            capId,
            taskId,
            batchId,
            j.category,
            "legacy-desktop-collector",
            platform,
            cap.conversationUrl || "",
            cap.answer || cap.answerMarkdown || "",
            cap.thinking || "",
            cap.searchSummary || "",
            json(cap.queries || []),
            json(cap.results || []),
            json(cap.citations || []),
            boolInt(cap.streamComplete !== false),
            json(cap.warnings || []),
            json(cap.raw || orig),
            collectedAt,
            j.created || now(),
          );
          const a = assessCapture(cap, p, p.brand);
          store.run(
            `INSERT OR IGNORE INTO interception_assessments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            capId,
            taskId,
            j.category,
            platform,
            a.brand || "",
            a.pain || "",
            a.polarity || "",
            a.interception_type,
            a.interception_label,
            a.verdict,
            a.risk_level,
            a.interception_score,
            a.mentioned == null ? null : boolInt(a.mentioned),
            a.firstChoice || null,
            a.firstChoiceEvidence || null,
            a.diverted_to_competitor || null,
            json(a.competitors_mentioned || []),
            boolInt(a.query_drift_negative),
            json(a.negative_queries || []),
            a.originFound == null ? null : boolInt(a.originFound),
            a.originCited == null ? null : boolInt(a.originCited),
            json(a.matched_origin_urls || []),
            a.official_citation_count || 0,
            a.third_party_citation_count || 0,
            json(a.evidence || []),
            json(a.remediations || []),
            json(a),
            0,
            "",
            now(),
          );
        }
      }

      // Extract mined_queries from survived migrated docs
      for (const [catId, cfg] of byCatConfig.entries()) {
        const catDocs = store
          .all(
            `SELECT r.id, r.platform, r.source_url, r.title, r.body, r.metrics, r.filter_reason, e.target_brands, e.compared_brands, e.pain_point_category, e.sentiment_polarity, e.severity_score, e.specific_issue_zh
             FROM raw_documents r JOIN extracted_insights e ON e.raw_doc_id=r.id WHERE r.category_id=?`,
            catId,
          )
          .map((x) => ({
            ...x,
            metrics: JSON.parse(x.metrics),
            target_brands: JSON.parse(x.target_brands),
            compared_brands: JSON.parse(x.compared_brands),
          }))
          .map((x) => {
            const analyzed = analyze(x, cfg, []);
            return { ...x, question: analyzed.question };
          });
        for (const mq of extractMinedQueries(catDocs, cfg)) {
          store.run(
            `INSERT OR IGNORE INTO mined_queries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            id(),
            catId,
            mq.raw_doc_id,
            mq.platform,
            mq.source_url,
            mq.raw_question,
            mq.question_zh,
            mq.target_brand_id,
            json(mq.compared_brand_ids),
            mq.pain_point_category,
            mq.intent_type,
            mq.suggested_polarity,
            mq.heat_score,
            null,
            "pending",
            now(),
          );
        }
      }

      store.audit("navigation", "legacy_migration", "import", { source: legacyPath, docs: docs.length, prompts: prompts.length, captures: captureJobs.length });
    });
  } catch (err) {
    console.warn("[risk-lab] 旧版数据库自动迁移跳过:", err.message);
  } finally {
    legacy?.close();
  }
}

export function openStore(path = ":memory:") {
  const lock = new DatabaseSync(path === ":memory:" ? ":memory:" : `${path}.lock.sqlite`);
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch {
    lock.close();
    throw new Error("该数据目录已有服务运行，请勿重复启动");
  }
  const db = new DatabaseSync(path);
  db.exec(SCHEMA_SQL);

  const run = (sql, ...v) => db.prepare(sql).run(...v);
  const all = (sql, ...v) => db.prepare(sql).all(...v);
  const one = (sql, ...v) => db.prepare(sql).get(...v);
  const atomic = (fn) => {
    if (db.isTransaction) return fn();
    db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      db.exec("COMMIT");
      return value;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  function audit(categoryId, subject, action, data) {
    run("INSERT INTO audit_history(category_id,subject,action,payload,created_at) VALUES(?,?,?,?,?)", categoryId, subject, action, json(data), now());
  }

  const store = {
    close() {
      db.close();
      lock.close();
    },
    db,
    one,
    all,
    run,
    atomic,
    audit,
  };

  seedPresets(store);
  migrateLegacyIfNeeded(store, path);
  return store;
}
