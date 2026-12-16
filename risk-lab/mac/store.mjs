import { DatabaseSync } from "node:sqlite";
import { BUILTIN_PLATFORMS } from "../protocol/schema.mjs";

export const now = () => new Date().toISOString();

const COLLECTOR_SCHEMA = `
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=5000;

CREATE TABLE IF NOT EXISTS script_replays (
  task_id TEXT PRIMARY KEY, finished_at TEXT NOT NULL, record TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  platform TEXT NOT NULL,
  profile TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unknown',
  checked_at TEXT,
  error TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (platform, profile)
);

CREATE TABLE IF NOT EXISTS local_tasks (
  task_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  batch_name TEXT NOT NULL DEFAULT '',
  source_mode TEXT NOT NULL DEFAULT 'gateway',
  ai_platform TEXT NOT NULL,
  profile TEXT NOT NULL DEFAULT 'isolated',
  run_index INTEGER NOT NULL DEFAULT 1,
  prompt_snapshot TEXT NOT NULL,
  claim_token TEXT,
  status TEXT NOT NULL DEFAULT 'ready',
  submitted INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  duration_ms INTEGER
);

CREATE TABLE IF NOT EXISTS local_captures (
  task_id TEXT PRIMARY KEY REFERENCES local_tasks(task_id) ON DELETE CASCADE,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  level TEXT NOT NULL,
  scope TEXT NOT NULL,
  task_id TEXT,
  platform TEXT,
  message TEXT NOT NULL
);
`;

function ensureColumn(db, table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

export function openCollectorStore(dbPath = ":memory:") {
  const lock = new DatabaseSync(dbPath === ":memory:" ? ":memory:" : `${dbPath}.lock.sqlite`);
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch {
    lock.close();
    throw new Error("已有采集器实例正在使用该本地库");
  }

  const db = new DatabaseSync(dbPath);
  db.exec(COLLECTOR_SCHEMA);

  // Safe idempotent migrations for existing collector-agent.sqlite databases
  ensureColumn(db, "accounts", "enabled", "enabled INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "local_tasks", "started_at", "started_at TEXT");
  ensureColumn(db, "local_tasks", "finished_at", "finished_at TEXT");
  ensureColumn(db, "local_tasks", "duration_ms", "duration_ms INTEGER");

  const run = (sql, ...v) => db.prepare(sql).run(...v);
  const all = (sql, ...v) => db.prepare(sql).all(...v);
  const one = (sql, ...v) => db.prepare(sql).get(...v);

  const defaults = {
    gateway_url: process.env.RISK_GATEWAY_URL || "http://127.0.0.1:5196",
    gateway_token: process.env.RISK_GATEWAY_TOKEN || "",
    profile: "isolated",
    auto_submit: "1",
    worker_id: "mac-collector-01",
    delay_ms: "2000",
    show_window: "0",
    queue_paused: "0",
  };
  for (const [k, v] of Object.entries(defaults)) {
    run("INSERT OR IGNORE INTO settings VALUES(?,?)", k, v);
  }
  for (const platform of BUILTIN_PLATFORMS) {
    for (const profile of ["isolated", "desktop"]) {
      run(
        "INSERT OR IGNORE INTO accounts(platform, profile, status, checked_at, error, enabled) VALUES(?,?, 'unknown', NULL, NULL, 1)",
        platform,
        profile,
      );
    }
  }

  function appendLog({ level = "info", scope = "system", task_id = null, platform = null, message }) {
    if (!message) return;
    run(
      "INSERT INTO activity_logs(ts, level, scope, task_id, platform, message) VALUES(?,?,?,?,?,?)",
      now(),
      String(level || "info"),
      String(scope || "system"),
      task_id ?? null,
      platform ?? null,
      String(message),
    );
    const total = one("SELECT COUNT(*) AS n FROM activity_logs")?.n ?? 0;
    if (total > 350) {
      run("DELETE FROM activity_logs WHERE id <= (SELECT MAX(id) - 300 FROM activity_logs)");
    }
  }

  return {
    db,
    run,
    all,
    one,
    appendLog,
    getSetting(k) {
      return one("SELECT value FROM settings WHERE key=?", k)?.value ?? "";
    },
    setSetting(k, v) {
      run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", k, String(v ?? ""));
    },
    close() {
      db.close();
      lock.close();
    },
  };
}
