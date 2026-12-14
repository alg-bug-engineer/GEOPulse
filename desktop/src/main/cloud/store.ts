import type { CloudRun, CloudScope, CloudState } from '../../cloud-types'
import type { VaultDatabase } from '../db/database'
import type { Snapshot } from './snapshot'

export type Account = NonNullable<CloudState['account']>
export interface Binding {
  binding_id: string
  binding_version: number
  project_id: string
  brand_id: number
  name: string
  scope: string
}
export interface OutboxRow extends Binding {
  run_id: string
  batch_id: string
  version: number
  revision: number
  generation: number
  frozen: string | null
  selection: string | null
  state: CloudRun['state']
  message: string
  synced_at: string | null
  synced_generation: number
}

// The project consent exists independently for each origin / workspace / user.
// Never recreate a consent from server metadata. Rebinding requires a fresh
// binding ID and only enrolls patrols created *after* the new authorization.
export const CLOUD_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cloud_session (
  id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, origin TEXT NOT NULL,
  device TEXT NOT NULL, token BLOB NOT NULL, summary TEXT NOT NULL, brands TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_projects (
  binding_id TEXT PRIMARY KEY, binding_version INTEGER NOT NULL, owner TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, brand_id INTEGER NOT NULL,
  name TEXT NOT NULL, scope TEXT NOT NULL, UNIQUE(owner,project_id)
);
CREATE TABLE IF NOT EXISTS cloud_revocations (
  owner TEXT NOT NULL, binding_id TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS sync_outbox (
  run_id TEXT PRIMARY KEY, binding_id TEXT NOT NULL REFERENCES cloud_projects(binding_id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  scope TEXT NOT NULL, selection TEXT, state TEXT NOT NULL, message TEXT NOT NULL DEFAULT '',
  generation INTEGER NOT NULL DEFAULT 1, frozen_generation INTEGER, frozen TEXT, revision INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0, synced_generation INTEGER NOT NULL DEFAULT 0, synced_at TEXT,
  UNIQUE(binding_id,batch_id)
);
CREATE INDEX IF NOT EXISTS by_sync_batch ON sync_outbox(batch_id);
CREATE TABLE IF NOT EXISTS cloud_versions (
  run_id TEXT NOT NULL REFERENCES sync_outbox(run_id) ON DELETE CASCADE,
  version INTEGER NOT NULL, snapshot TEXT NOT NULL, digest TEXT NOT NULL,
  PRIMARY KEY(run_id,version)
);

CREATE VIEW IF NOT EXISTS cloud_writable AS
 SELECT p.binding_id FROM cloud_projects p JOIN cloud_session s USING(owner)
 WHERE json_extract(s.summary,'$.canSync')=1 AND
   (json_extract(s.summary,'$.expiresAt') IS NULL OR json_extract(s.summary,'$.expiresAt')>unixepoch());

-- SQLite triggers keep the outbox and the business mutation in the same
-- transaction, including completion recovered on startup. Imported history
-- never creates a patrol plan and must be individually approved.
CREATE TRIGGER IF NOT EXISTS cloud_enroll AFTER INSERT ON patrol_plans BEGIN
  INSERT INTO sync_outbox(run_id,binding_id,batch_id,scope,state)
  SELECT lower(hex(randomblob(16))),p.binding_id,NEW.batch_id,p.scope,'collecting'
  FROM cloud_projects p JOIN cloud_session s ON p.owner=s.owner
  JOIN batches b ON b.project_id=p.project_id WHERE b.id=NEW.batch_id;
END;
CREATE TRIGGER IF NOT EXISTS cloud_complete AFTER UPDATE OF status ON batches
WHEN OLD.status<>NEW.status AND NEW.status IN ('completed','partial') BEGIN
  UPDATE sync_outbox SET generation=generation+1,
    state=CASE WHEN state IN ('conflict','error','sending') OR selection IS NOT NULL THEN state
      WHEN binding_id IN (SELECT binding_id FROM cloud_writable) THEN 'pending'
      ELSE 'error' END,
    message=CASE WHEN binding_id NOT IN (SELECT binding_id FROM cloud_writable)
      THEN '登录身份或权益已改变，请核对范围再重试' ELSE message END
    WHERE batch_id=NEW.id AND state NOT IN ('deleted','discarded');
END;
CREATE TRIGGER IF NOT EXISTS cloud_assess AFTER INSERT ON assessment_revisions
WHEN NEW.source<>'note' BEGIN
  UPDATE sync_outbox SET generation=generation+1,
    state=CASE WHEN state NOT IN ('synced','pending') OR selection IS NOT NULL THEN state
      WHEN binding_id IN (SELECT binding_id FROM cloud_writable) THEN 'pending' ELSE 'error' END,
    message=CASE WHEN state IN ('synced','pending') AND selection IS NULL
      AND binding_id NOT IN (SELECT binding_id FROM cloud_writable)
      THEN '登录身份或权益已改变，请核对范围再重试' ELSE message END
  WHERE batch_id=(SELECT c.batch_id FROM conversations c JOIN evidence_revisions e
    ON e.conversation_id=c.id WHERE e.id=NEW.evidence_id) AND state<>'deleted';
END;
CREATE TRIGGER IF NOT EXISTS cloud_forget AFTER DELETE ON conversations BEGIN
  UPDATE sync_outbox SET generation=generation+1, frozen=NULL,
    state=CASE WHEN state IN ('sending','pending') THEN 'error' ELSE state END,
    message=CASE WHEN state IN ('sending','pending') THEN '本地证据已删除，请重新核对同步范围' ELSE message END
    WHERE batch_id=OLD.batch_id AND state<>'deleted';
END;
-- A later user's search or publication cannot silently extend a former
-- user's pending upload, even if both accounts authorized this project.
CREATE TRIGGER IF NOT EXISTS cloud_owner_edit AFTER UPDATE OF generation ON sync_outbox
WHEN NEW.state='pending' AND NEW.binding_id NOT IN
  (SELECT p.binding_id FROM cloud_projects p JOIN cloud_session s USING(owner)) BEGIN
  UPDATE sync_outbox SET state='error',message='切换账号期间资料已变化，请核对范围再重试'
    WHERE run_id=NEW.run_id;
END;
CREATE TRIGGER IF NOT EXISTS cloud_publication AFTER UPDATE OF published_at,published_url ON work_items
WHEN OLD.published_at<>NEW.published_at OR OLD.published_url<>NEW.published_url BEGIN
  UPDATE sync_outbox SET generation=generation+1 WHERE json_extract(scope,'$.publications')=1
    AND binding_id IN (SELECT binding_id FROM cloud_projects WHERE project_id=NEW.project_id);
END;
CREATE TRIGGER IF NOT EXISTS cloud_publication_new AFTER INSERT ON work_items
WHEN NEW.published_at<>'' AND NEW.published_url<>'' BEGIN
  UPDATE sync_outbox SET generation=generation+1 WHERE json_extract(scope,'$.publications')=1
    AND binding_id IN (SELECT binding_id FROM cloud_projects WHERE project_id=NEW.project_id);
END;
CREATE TRIGGER IF NOT EXISTS cloud_publication_removed AFTER DELETE ON work_items
WHEN OLD.published_at<>'' AND OLD.published_url<>'' BEGIN
  UPDATE sync_outbox SET generation=generation+1 WHERE json_extract(scope,'$.publications')=1
    AND binding_id IN (SELECT binding_id FROM cloud_projects WHERE project_id=OLD.project_id);
END;
CREATE TRIGGER IF NOT EXISTS cloud_project_removed BEFORE DELETE ON projects BEGIN
  INSERT OR IGNORE INTO cloud_revocations(owner,binding_id)
    SELECT owner,binding_id FROM cloud_projects WHERE project_id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS cloud_searches AFTER UPDATE OF output ON activity
WHEN NEW.kind='搜索结论' BEGIN
  UPDATE sync_outbox SET generation=generation+1 WHERE json_extract(scope,'$.searches')=1
    AND binding_id IN (SELECT binding_id FROM cloud_projects WHERE project_id=NEW.project);
END;
`

const rows = `SELECT o.*,p.project_id,p.binding_version,p.brand_id,p.name FROM sync_outbox o
 JOIN cloud_projects p USING(binding_id) JOIN batches b ON b.id=o.batch_id AND b.project_id=p.project_id
 WHERE p.owner=? AND o.state NOT IN ('collecting','discarded')`

export class CloudStore {
  constructor(private vault: VaultDatabase) {}
  private get sql() {
    return this.vault.db
  }

  binding(owner: string, projectId: string) {
    return this.sql
      .prepare('SELECT * FROM cloud_projects WHERE owner=? AND project_id=?')
      .get(owner, projectId) as Binding | undefined
  }

  unbind(bindingId: string) {
    this.sql.transaction(() => {
      this.sql
        .prepare(
          `INSERT OR IGNORE INTO cloud_revocations(owner,binding_id)
        SELECT owner,binding_id FROM cloud_projects WHERE binding_id=?`
        )
        .run(bindingId)
      this.sql.prepare('DELETE FROM cloud_projects WHERE binding_id=?').run(bindingId)
    })()
  }

  find(owner: string, runId: string) {
    return this.sql.prepare(rows + ' AND o.run_id=?').get(owner, runId) as OutboxRow | undefined
  }

  byBatch(owner: string, projectId: string, batchId: string) {
    const row = this.sql
      .prepare(rows + ' AND p.project_id=? AND o.batch_id=?')
      .get(owner, projectId, batchId) as OutboxRow | undefined
    if (!row) throw Error('本轮没有授权同步记录')
    return row
  }

  pending(owner: string) {
    return this.sql
      .prepare(
        `SELECT o.run_id FROM sync_outbox o JOIN cloud_projects p USING(binding_id)
      JOIN batches b ON b.id=o.batch_id WHERE p.owner=? AND o.state='pending'
      AND b.status IN ('completed','partial') ORDER BY o.rowid`
      )
      .pluck()
      .all(owner) as string[]
  }

  list(owner: string, projectId: string): CloudRun[] {
    const versions = this.sql
      .prepare('SELECT version FROM cloud_versions WHERE run_id=? ORDER BY version DESC')
      .pluck()
    const summaries = this.sql
      .prepare(
        `SELECT o.run_id,o.batch_id,o.state,o.version,o.message,o.synced_at,o.scope,
      o.generation,o.synced_generation FROM sync_outbox o JOIN cloud_projects p USING(binding_id)
      WHERE p.owner=? AND p.project_id=? AND o.state NOT IN ('collecting','discarded') ORDER BY o.rowid DESC`
      )
      .all(owner, projectId) as OutboxRow[]
    return summaries.map((r) => ({
      runId: r.run_id,
      batchId: r.batch_id,
      state: r.state,
      message: r.message,
      version: r.version,
      frozenVersions: versions.all(r.run_id) as number[],
      syncedAt: r.synced_at ?? undefined,
      changed: r.version > 0 && r.state !== 'deleted' && r.generation !== r.synced_generation,
      scope: JSON.parse(r.scope)
    }))
  }

  enqueue(binding: Binding, batchIds: string[], scope: CloudScope, selection?: string[]) {
    if (!Array.isArray(batchIds) || !batchIds.length || batchIds.some((id) => typeof id !== 'string' || !id))
      throw Error('请先选择批次')
    if (
      selection !== undefined &&
      (!Array.isArray(selection) || selection.some((id) => typeof id !== 'string' || !id))
    )
      throw Error('请重新选择证据')
    const batches = this.vault.listBatches(binding.project_id)
    const insert = this.sql.prepare(`INSERT INTO sync_outbox(run_id,binding_id,batch_id,scope,selection,state)
      VALUES(lower(hex(randomblob(16))),?,?,?,?,'pending') ON CONFLICT(binding_id,batch_id)
      DO UPDATE SET scope=excluded.scope,selection=excluded.selection,state='pending',message='',generation=generation+1
      WHERE sync_outbox.state IN ('synced','pending','error','discarded') AND sync_outbox.frozen IS NULL`)
    this.sql.transaction(() => {
      for (const id of new Set(batchIds)) {
        const batch = batches.find((b) => b.id === id)
        if (!batch || !['completed', 'partial'].includes(batch.status) || batch.ambiguousLegacy)
          throw Error('仅能补传本项目已结束、题位清晰的批次')
        const active = this.sql
          .prepare(`SELECT id FROM effective_conversations WHERE batch_id=? AND project_id=?`)
          .pluck()
          .all(id, binding.project_id) as string[]
        const selected = selection && new Set(selection)
        const approved = selected ? active.filter((cid) => selected.has(cid)) : active
        const result = insert.run(binding.binding_id, id, JSON.stringify(scope), JSON.stringify(approved))
        if (!result.changes) throw Error('先处理未确认的上传、版本冲突或已删除的批次')
      }
    })()
  }

  freeze(row: OutboxRow, build: () => Snapshot) {
    return this.sql.transaction(() => {
      const data = row.frozen ?? JSON.stringify(build())
      const claimed = this.sql
        .prepare(
          `UPDATE sync_outbox SET state='sending',message='',
        revision=revision+(frozen IS NULL), frozen_generation=CASE WHEN frozen IS NULL THEN generation ELSE frozen_generation END,
        frozen=? WHERE run_id=? AND state='pending' AND generation=?`
        )
        .run(data, row.run_id, row.generation)
      if (!claimed.changes) throw Error('本轮授权或资料已变更')
      return { snapshot: JSON.parse(data) as Snapshot, revision: row.revision + Number(!row.frozen) }
    })()
  }

  confirm(row: OutboxRow, revision: number, version: number, digest: string) {
    this.sql.transaction(() => {
      const saved = this.sql
        .prepare(
          `INSERT INTO cloud_versions(run_id,version,snapshot,digest)
        SELECT run_id,?,frozen,? FROM sync_outbox WHERE run_id=? AND revision=? AND state='sending'`
        )
        .run(version, digest, row.run_id, revision)
      if (!saved.changes) return
      this.sql
        .prepare(
          `UPDATE sync_outbox SET state=CASE WHEN generation=frozen_generation OR selection IS NOT NULL THEN 'synced' ELSE 'pending' END,
        version=?,synced_generation=frozen_generation,synced_at=?,frozen=NULL,message='' WHERE run_id=?`
        )
        .run(version, new Date().toISOString(), row.run_id)
    })()
  }

  deleted(row: OutboxRow) {
    this.sql.transaction(() => {
      this.sql
        .prepare(
          "UPDATE sync_outbox SET state='deleted',message='',frozen=NULL,selection=NULL WHERE run_id=?"
        )
        .run(row.run_id)
      this.sql.prepare('DELETE FROM cloud_versions WHERE run_id=?').run(row.run_id)
    })()
  }
}
