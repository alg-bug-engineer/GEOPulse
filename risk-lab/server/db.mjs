import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
export const now = () => new Date().toISOString();
export const id = () => randomUUID();
export const json = JSON.stringify;
export function check(ok, message) {
  if (!ok) throw new Error(message);
}

export function openStore(path) {
  // An OS-backed exclusive lock is released even on a process crash.
  const lock = new DatabaseSync(path === ":memory:" ? path : path + ".lock.sqlite");
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch {
    lock.close();
    throw Error("该数据目录已有服务运行，请勿重复启动");
  }
  const db = new DatabaseSync(path);
  db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA foreign_keys=ON;
 PRAGMA busy_timeout=4000;
 CREATE TABLE IF NOT EXISTS categories (
  key TEXT PRIMARY KEY, config TEXT NOT NULL, updated TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, category TEXT NOT NULL REFERENCES categories(key), location TEXT NOT NULL,
  digest TEXT NOT NULL, raw TEXT NOT NULL, labels TEXT NOT NULL, created TEXT NOT NULL,
  UNIQUE(category, location)
 );
 CREATE INDEX IF NOT EXISTS by_content ON documents(category,digest);
 CREATE TRIGGER IF NOT EXISTS immutable_raw BEFORE UPDATE OF raw,location,digest ON documents
 BEGIN SELECT RAISE(ABORT, '原始记录不可覆盖'); END;
 CREATE TABLE IF NOT EXISTS duplicate_snapshots (
   category TEXT NOT NULL, original TEXT NOT NULL REFERENCES documents(id),
   hash TEXT NOT NULL, raw TEXT NOT NULL, created TEXT NOT NULL,
   PRIMARY KEY(category,hash)
 );
 CREATE TABLE IF NOT EXISTS prompts (
  id TEXT PRIMARY KEY, category TEXT NOT NULL REFERENCES categories(key), signature TEXT NOT NULL,
  payload TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE(category, signature)
 );
 CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, category TEXT NOT NULL REFERENCES categories(key), kind TEXT NOT NULL,
  status TEXT NOT NULL, input TEXT NOT NULL, created TEXT NOT NULL, started TEXT, finished TEXT,
  error TEXT, summary TEXT, retry_of TEXT REFERENCES jobs(id)
 );
 CREATE INDEX IF NOT EXISTS job_status ON jobs(status);
 CREATE TABLE IF NOT EXISTS captures (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id), payload TEXT NOT NULL
 );
 CREATE TRIGGER IF NOT EXISTS immutable_capture BEFORE UPDATE ON captures
 BEGIN SELECT RAISE(ABORT, '对话记录不可覆盖'); END;
 CREATE TABLE IF NOT EXISTS history (
  category TEXT NOT NULL, subject TEXT NOT NULL, action TEXT NOT NULL, payload TEXT NOT NULL, created TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS feeds (
  id TEXT PRIMARY KEY, category TEXT NOT NULL REFERENCES categories(key),
  options TEXT NOT NULL, cursor TEXT, interval_hours INTEGER NOT NULL, next_at TEXT, last_at TEXT
 );
 `);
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
  function audit(category, subject, action, data) {
    run("INSERT INTO history VALUES(?,?,?,?,?)", category, subject, action, json(data), now());
  }
  return {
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
}
