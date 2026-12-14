import { randomUUID } from 'node:crypto'
import type { VaultDatabase } from './database'
import type {
  Account,
  Conversation,
  PlatformKey,
  Project,
  PromptItem,
  StartBatchOptions
} from '../../shared-types'

interface PlannedTask {
  platformKey: PlatformKey
  platformLabel: string
  slot?: number
  prompt: PromptItem
  account: Account
}

interface SavedTask extends Omit<PlannedTask, 'account'> {
  taskId: string
  accountId: string
  status: 'pending' | 'failed' | 'captcha' | 'uncertain' | 'done'
  errorCode?: string
  conversationUrl?: string
}

const now = () => new Date().toISOString()
const stale = () => Error('任务已删除、中止或已由新的尝试接管')

// One batch snapshot holds the exact project and adapter definitions used by all
// attempts. Only account IDs are retained, never the account proxy or session.
export class PatrolStore {
  constructor(private vault: VaultDatabase) {}
  private get sql() {
    return this.vault.db
  }

  create(project: Project, options: StartBatchOptions, tasks: PlannedTask[], rules: Record<string, unknown>) {
    return this.sql.transaction(() => {
      if (!tasks.length || options.projectId !== project.id) throw Error('巡检任务无效')
      const batch = this.vault.createBatch(project.id, tasks.length, options.autoAnalyze)
      this.sql
        .prepare('INSERT INTO patrol_plans VALUES (?,?,?,?)')
        .run(batch.id, JSON.stringify(project), JSON.stringify(options), JSON.stringify(rules))
      const insert = this.sql.prepare(`INSERT INTO patrol_tasks
        (id,batch_id,slot,platform_key,platform,account_id,prompt_json) VALUES (?,?,?,?,?,?,?)`)
      const taskIds = tasks.map((t, i) => {
        const id = randomUUID()
        insert.run(
          id,
          batch.id,
          t.slot ?? i,
          t.platformKey,
          t.platformLabel,
          t.account.id,
          JSON.stringify(t.prompt)
        )
        return id
      })
      return { batch, taskIds }
    })()
  }

  load(batchId: string) {
    const row = this.sql.prepare('SELECT * FROM patrol_plans WHERE batch_id=?').get(batchId) as
      | Record<string, string>
      | undefined
    if (!row) return null
    const tasks = this.sql
      .prepare(
        `SELECT t.*,a.conversation_url FROM patrol_tasks t
      LEFT JOIN patrol_attempts a ON a.id=t.latest_attempt_id WHERE t.batch_id=? ORDER BY t.rowid`
      )
      .all(batchId) as Record<string, string>[]
    return {
      project: JSON.parse(row.project_json) as Project,
      options: JSON.parse(row.options_json) as StartBatchOptions,
      rules: JSON.parse(row.rules_json) as Record<string, any>,
      tasks: tasks.map(
        (t): SavedTask => ({
          taskId: t.id,
          platformKey: t.platform_key as PlatformKey,
          platformLabel: t.platform,
          slot: Number(t.slot),
          prompt: JSON.parse(t.prompt_json),
          accountId: t.account_id,
          status: t.status as SavedTask['status'],
          errorCode: t.error_code || undefined,
          conversationUrl: t.conversation_url || undefined
        })
      )
    }
  }

  begin(taskId: string, confirmUncertain = false) {
    return this.sql.transaction(() => {
      const id = randomUUID()
      const row = this.sql
        .prepare(
          `SELECT t.status, a.state FROM patrol_tasks t JOIN batches b ON b.id=t.batch_id
        LEFT JOIN patrol_attempts a ON a.id=t.latest_attempt_id WHERE t.id=? AND b.status!='aborted'`
        )
        .get(taskId) as { status: string; state?: string } | undefined
      if (!row || row.status === 'done' || ['preparing', 'submitting', 'sent'].includes(row.state || ''))
        throw stale()
      if (row.status === 'uncertain' && !confirmUncertain) throw Error('请先核对上次提交结果并确认补采')
      this.sql
        .prepare(
          `INSERT INTO patrol_attempts(id,task_id,attempt_no,state,started_at)
        SELECT ?,?,COALESCE(MAX(attempt_no),0)+1,'preparing',? FROM patrol_attempts WHERE task_id=?`
        )
        .run(id, taskId, now(), taskId)
      this.sql
        .prepare(
          "UPDATE patrol_tasks SET latest_attempt_id=?,active_attempt_id=NULL,status='pending',error_code=NULL WHERE id=?"
        )
        .run(id, taskId)
      return id
    })()
  }

  private transition(id: string, from: string[], state: string, url = '') {
    const result = this.sql
      .prepare(
        `UPDATE patrol_attempts SET state=?,conversation_url=COALESCE(NULLIF(?,''),conversation_url)
      WHERE id=? AND state IN (${from.map(() => '?').join(',')}) AND id IN
      (SELECT latest_attempt_id FROM patrol_tasks t JOIN batches b ON t.batch_id=b.id WHERE b.status!='aborted')`
      )
      .run(state, url, id, ...from)
    if (!result.changes) throw stale()
  }
  submitting(id: string) {
    this.transition(id, ['preparing'], 'submitting')
  }
  sent(id: string, url: string) {
    this.transition(id, ['submitting', 'sent'], 'sent', url)
  }

  block(id: string, code: string, uncertain = false) {
    this.sql.transaction(() => {
      const status = uncertain ? 'uncertain' : 'captcha'
      this.transition(id, ['preparing', 'submitting', 'sent'], status)
      this.sql.prepare('UPDATE patrol_attempts SET error_code=?,finished_at=? WHERE id=?').run(code, now(), id)
      this.sql
        .prepare('UPDATE patrol_tasks SET status=?,error_code=? WHERE latest_attempt_id=?')
        .run(status, code, id)
    })()
  }

  // Called inside the transaction that inserts the answer, citations and revisions.
  finish(id: string, c: Omit<Conversation, 'accountName' | 'citations'>) {
    const status = c.status === 'success' ? 'done' : 'failed'
    this.transition(id, ['preparing', 'submitting', 'sent'], status, c.conversationUrl)
    const changed = this.sql
      .prepare(
        `UPDATE patrol_tasks SET status=?,active_attempt_id=?,error_code=?
      WHERE latest_attempt_id=? AND batch_id=? AND platform_key=? AND json_extract(prompt_json,'$.text')=?
      AND batch_id IN (SELECT id FROM batches WHERE project_id=?)`
      )
      .run(status, id, c.errorCode, id, c.batchId, c.platformKey, c.promptText, c.projectId)
    if (!changed.changes) throw stale()
    this.sql
      .prepare('UPDATE patrol_attempts SET conversation_id=?,error_code=?,finished_at=? WHERE id=?')
      .run(c.id, c.errorCode, now(), id)
    this.refresh(c.batchId)
  }

  refresh(batchId: string) {
    this.sql
      .prepare(
        `UPDATE batches SET (completed_tasks,failed_tasks)=
      (SELECT SUM(status='done'), SUM(status='failed') FROM patrol_tasks WHERE batch_id=batches.id)
      WHERE id=? AND EXISTS(SELECT 1 FROM patrol_tasks WHERE batch_id=batches.id)`
      )
      .run(batchId)
  }

  cancel(batchId: string) {
    this.sql
      .prepare(
        `UPDATE patrol_attempts SET state='aborted',error_code='ABORTED',finished_at=?
      WHERE state IN ('preparing','submitting','sent') AND task_id IN
      (SELECT id FROM patrol_tasks WHERE batch_id=?)`
      )
      .run(now(), batchId)
  }

  // A running process can reconcile just one batch after every worker for
  // that batch has stopped. Startup has exclusive ownership of all batches.
  recoverAttempts(batchId: string | null) {
    this.sql.transaction(() => {
      this.sql
        .prepare(
          `UPDATE patrol_attempts SET state=CASE WHEN state='preparing' THEN 'interrupted' ELSE 'uncertain' END,
        error_code='INTERRUPTED',finished_at=? WHERE state IN ('preparing','submitting','sent')
          AND (? IS NULL OR task_id IN (SELECT id FROM patrol_tasks WHERE batch_id=?))`
        )
        .run(now(), batchId, batchId)
      this.sql
        .prepare(
          `UPDATE patrol_tasks SET status='uncertain',error_code='INTERRUPTED' WHERE status='pending'
          AND (? IS NULL OR batch_id=?)
          AND latest_attempt_id IN (SELECT id FROM patrol_attempts WHERE state='uncertain')`
        )
        .run(batchId, batchId)
      if (batchId) {
        this.sql.prepare("UPDATE activity SET status='中断' WHERE batch=? AND kind='网页问答' AND status='执行中'")
          .run(batchId)
      }
    })()
  }

  recover() {
    this.sql.transaction(() => {
      this.recoverAttempts(null)
      this.sql.exec(`
        UPDATE batches SET status=CASE WHEN completed_tasks=total_tasks THEN 'completed' ELSE 'paused' END
          WHERE status='running' AND id IN (SELECT batch_id FROM patrol_plans);
        UPDATE batches SET finished_at=(SELECT MAX(finished_at) FROM patrol_attempts a JOIN patrol_tasks t
          ON t.id=a.task_id WHERE t.batch_id=batches.id) WHERE status='completed' AND finished_at IS NULL
          AND id IN (SELECT batch_id FROM patrol_plans);`)
    })()
  }
}
