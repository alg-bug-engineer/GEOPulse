import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import { DB_SCHEMA_SQL } from './schema'
import { computeOverviewMetrics } from '../../../../shared/metrics/four-dim-scorer.js'
import {
  aggregateSourceChannels,
  aggregateFormatStats,
  aggregateCitationGaps,
  aggregateEntityMatrix,
  aggregateFanoutGaps
} from '../../../../shared/metrics/gap-aggregator.js'
import type {
  Account,
  Batch,
  BatchPlatformStat,
  CitationItem,
  Conversation,
  EntityMatrixData,
  FanoutGapRow,
  LlmUsageLogItem,
  OverviewData,
  PlatformKey,
  Project,
  PromptItem,
  SourceGapsData,
  WorkItem
} from '../../shared-types'

const PLATFORM_LABELS: Record<string, string> = {
  doubao: '豆包',
  deepseek: 'DeepSeek',
  yuanbao: '元宝',
  kimi: 'Kimi',
  chatgpt: 'ChatGPT',
  perplexity: 'Perplexity'
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export class VaultDatabase {
  public readonly db: Database.Database
  public readonly dbPath: string

  constructor(dbPath: string) {
    this.dbPath = dbPath
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    this.db = new Database(dbPath)
    this.db.exec(DB_SCHEMA_SQL)
    this.migrateFtsIfNeeded()
  }

  private migrateFtsIfNeeded(): void {
    try {
      const row = this.db
        .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='conversations_fts'")
        .get() as { sql?: string } | undefined
      if (row?.sql && !row.sql.toLowerCase().includes('trigram')) {
        this.db.exec(`
          DROP TABLE IF EXISTS conversations_fts;
          CREATE VIRTUAL TABLE conversations_fts USING fts5(
            conversation_id UNINDEXED,
            project_id UNINDEXED,
            platform,
            prompt_text,
            answer_markdown,
            domains_text,
            tokenize = 'trigram'
          );
        `)
        const convs = this.db
          .prepare('SELECT id, project_id, platform, prompt_text, answer_markdown FROM conversations')
          .all() as Array<{
          id: string
          project_id: string
          platform: string
          prompt_text: string
          answer_markdown: string
        }>
        const ins = this.db.prepare(
          'INSERT INTO conversations_fts (conversation_id, project_id, platform, prompt_text, answer_markdown, domains_text) VALUES (?, ?, ?, ?, ?, ?)'
        )
        const getDomains = this.db.prepare('SELECT domain FROM citations WHERE conversation_id = ?')
        const tx = this.db.transaction(() => {
          for (const c of convs) {
            const doms = (getDomains.all(c.id) as Array<{ domain: string }>).map((d) => d.domain).join(' ')
            ins.run(c.id, c.project_id, c.platform, c.prompt_text, c.answer_markdown, doms)
          }
        })
        tx()
      }
    } catch {
      // ignore migration edge errors on brand new DB
    }
  }

  close(): void {
    try {
      this.db.close()
    } catch {
      // ignore
    }
  }

  getDbStats(): { dbPath: string; dbSizeMb: string } {
    let bytes = 0
    try {
      bytes = fs.statSync(this.dbPath).size
    } catch {
      bytes = 0
    }
    return {
      dbPath: this.dbPath,
      dbSizeMb: `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    }
  }

  async backupDb(): Promise<{ ok: boolean; backupPath: string }> {
    const dir = path.join(path.dirname(this.dbPath), 'backups')
    fs.mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const dest = path.join(dir, `vault-backup-${stamp}.sqlite`)
    await this.db.backup(dest)
    return { ok: true, backupPath: dest }
  }

  // ==================== KV Store ====================
  getKv<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value_json FROM app_kv WHERE key = ?').get(key) as
      | { value_json: string }
      | undefined
    return row ? safeJsonParse<T>(row.value_json, fallback) : fallback
  }

  setKv(key: string, value: unknown): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO app_kv (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), now)
  }

  // ==================== LLM Usage Logs ====================
  recordLlmUsage(entry: {
    providerId: string
    model: string
    taskType: string
    promptTokens: number
    completionTokens: number
    latencyMs: number
  }): void {
    this.db
      .prepare(
        `INSERT INTO llm_usage_logs (provider_id, model, task_type, prompt_tokens, completion_tokens, latency_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.providerId,
        entry.model,
        entry.taskType,
        entry.promptTokens || 0,
        entry.completionTokens || 0,
        entry.latencyMs || 0,
        new Date().toISOString()
      )
  }

  getLlmUsageSummary(): { totalCalls: number; totalPromptTokens: number; totalCompletionTokens: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total_calls,
                COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                COALESCE(SUM(completion_tokens), 0) AS completion_tokens
         FROM llm_usage_logs`
      )
      .get() as { total_calls: number; prompt_tokens: number; completion_tokens: number }
    return {
      totalCalls: Number(row?.total_calls || 0),
      totalPromptTokens: Number(row?.prompt_tokens || 0),
      totalCompletionTokens: Number(row?.completion_tokens || 0)
    }
  }

  listLlmUsageLogs(limit = 20): LlmUsageLogItem[] {
    const rows = this.db
      .prepare('SELECT * FROM llm_usage_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[]
    return rows.map((r) => ({
      id: Number(r.id),
      providerId: String(r.provider_id),
      model: String(r.model),
      taskType: String(r.task_type),
      promptTokens: Number(r.prompt_tokens || 0),
      completionTokens: Number(r.completion_tokens || 0),
      latencyMs: Number(r.latency_ms || 0),
      createdAt: String(r.created_at)
    }))
  }

  // ==================== Projects ====================
  listProjects(): Project[] {
    const rows = this.db.prepare('SELECT * FROM projects ORDER BY created_at ASC').all() as Record<string, unknown>[]
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      roleBadge: String(r.role_badge || ''),
      aliases: safeJsonParse<string[]>(r.aliases_json, []),
      misAliases: safeJsonParse<string[]>(r.mis_aliases_json, []),
      competitors: safeJsonParse<string[]>(r.competitors_json, []),
      topCompetitor: String(r.top_competitor || ''),
      ownedDomains: safeJsonParse<string[]>(r.owned_domains_json, []),
      realSellingPoints: String(r.real_selling_points || ''),
      promptGenCtx: safeJsonParse(r.prompt_gen_ctx_json, {
        industry: '',
        persona: '',
        sellingPoints: ''
      }),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }))
  }

  getProject(id: string): Project | null {
    return this.listProjects().find((p) => p.id === id) || null
  }

  upsertProject(proj: Partial<Project> & { name: string }): Project {
    const now = new Date().toISOString()
    const id = proj.id || `proj_${Date.now()}`
    const existing = this.getProject(id)
    const merged: Project = {
      id,
      name: proj.name.trim(),
      roleBadge: proj.roleBadge ?? existing?.roleBadge ?? '品牌监测项目',
      aliases: proj.aliases ?? existing?.aliases ?? [],
      misAliases: proj.misAliases ?? existing?.misAliases ?? [],
      competitors: proj.competitors ?? existing?.competitors ?? [],
      topCompetitor: proj.topCompetitor ?? existing?.topCompetitor ?? (proj.competitors?.[0] || ''),
      ownedDomains: proj.ownedDomains ?? existing?.ownedDomains ?? [],
      realSellingPoints: proj.realSellingPoints ?? existing?.realSellingPoints ?? '',
      promptGenCtx: proj.promptGenCtx ?? existing?.promptGenCtx ?? {
        industry: proj.roleBadge || '',
        persona: '',
        sellingPoints: proj.realSellingPoints || ''
      },
      createdAt: existing?.createdAt || now,
      updatedAt: now
    }

    this.db
      .prepare(
        `INSERT INTO projects (id, name, role_badge, aliases_json, mis_aliases_json, competitors_json, top_competitor, owned_domains_json, real_selling_points, prompt_gen_ctx_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           role_badge = excluded.role_badge,
           aliases_json = excluded.aliases_json,
           mis_aliases_json = excluded.mis_aliases_json,
           competitors_json = excluded.competitors_json,
           top_competitor = excluded.top_competitor,
           owned_domains_json = excluded.owned_domains_json,
           real_selling_points = excluded.real_selling_points,
           prompt_gen_ctx_json = excluded.prompt_gen_ctx_json,
           updated_at = excluded.updated_at`
      )
      .run(
        merged.id,
        merged.name,
        merged.roleBadge,
        JSON.stringify(merged.aliases),
        JSON.stringify(merged.misAliases),
        JSON.stringify(merged.competitors),
        merged.topCompetitor,
        JSON.stringify(merged.ownedDomains),
        merged.realSellingPoints,
        JSON.stringify(merged.promptGenCtx),
        merged.createdAt,
        merged.updatedAt
      )

    return merged
  }

  deleteProject(id: string): { ok: boolean } {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM conversations_fts WHERE project_id = ?').run(id)
      this.db.prepare('DELETE FROM citations WHERE project_id = ?').run(id)
      this.db.prepare('DELETE FROM projects WHERE id = ?').run(id)
    })
    tx()
    return { ok: true }
  }

  clearProjectHistory(projectId: string): { ok: boolean } {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM conversations_fts WHERE project_id = ?').run(projectId)
      this.db.prepare('DELETE FROM citations WHERE project_id = ?').run(projectId)
      this.db.prepare('DELETE FROM conversations WHERE project_id = ?').run(projectId)
      this.db.prepare('DELETE FROM batches WHERE project_id = ?').run(projectId)
    })
    tx()
    return { ok: true }
  }

  hasLegacySeedData(): boolean {
    const projRow = this.db
      .prepare("SELECT COUNT(*) AS c FROM projects WHERE id IN ('proj_shutu', 'proj_bcl')")
      .get() as { c: number }
    const accRow = this.db
      .prepare("SELECT COUNT(*) AS c FROM accounts WHERE id = 'acc_doubao_2'")
      .get() as { c: number }
    return (projRow?.c || 0) > 0 || (accRow?.c || 0) > 0
  }

  purgeLegacySeedData(): { removedProjects: number; removedAccounts: number } {
    let removedProjects = 0
    let removedAccounts = 0
    const tx = this.db.transaction(() => {
      for (const pid of ['proj_shutu', 'proj_bcl']) {
        const exists = this.getProject(pid)
        if (exists) {
          this.deleteProject(pid)
          removedProjects++
        }
      }
      const resAcc = this.db.prepare("DELETE FROM accounts WHERE id = 'acc_doubao_2'").run()
      removedAccounts = resAcc.changes || 0
    })
    tx()
    return { removedProjects, removedAccounts }
  }

  exportProjectBundle(id: string): Record<string, unknown> | null {
    const project = this.getProject(id)
    if (!project) return null
    return {
      format: 'geopulse-project-bundle-v1',
      exportedAt: new Date().toISOString(),
      project,
      prompts: this.listPrompts(id),
      batches: this.listBatches(id),
      conversations: this.queryConversations({ projectId: id }),
      workItems: this.listWorkItems(id)
    }
  }

  importProjectBundle(bundle: Record<string, unknown>): Project {
    const projRaw = bundle.project as Project
    if (!projRaw || !projRaw.name) {
      throw new Error('无效的项目包格式')
    }
    const newProjId = this.getProject(projRaw.id) ? `${projRaw.id}_${Date.now()}` : projRaw.id
    const saved = this.upsertProject({ ...projRaw, id: newProjId })

    const promptIdMap = new Map<string, string>()
    const prompts = Array.isArray(bundle.prompts) ? (bundle.prompts as PromptItem[]) : []
    if (prompts.length) {
      const mapped = prompts.map((p, i) => {
        const nid = `${saved.id}_p_${i}_${Date.now()}`
        if (p.id) promptIdMap.set(p.id, nid)
        return { ...p, id: nid, projectId: saved.id }
      })
      this.bulkUpsertPrompts(saved.id, mapped)
    }

    const batchIdMap = new Map<string, string>()
    const batches = Array.isArray(bundle.batches) ? (bundle.batches as Batch[]) : []
    const insBatch = this.db.prepare(`
      INSERT INTO batches (id, project_id, cycle_number, status, total_tasks, completed_tasks, failed_tasks, auto_analyze, started_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const tx = this.db.transaction(() => {
      batches.forEach((b, idx) => {
        const nbid = `${saved.id}_b_${idx}_${Date.now()}`
        if (b.id) batchIdMap.set(b.id, nbid)
        insBatch.run(
          nbid,
          saved.id,
          b.cycleNumber || idx + 1,
          b.status || 'completed',
          b.totalTasks || 0,
          b.completedTasks || 0,
          b.failedTasks || 0,
          b.autoAnalyze ? 1 : 0,
          b.startedAt || new Date().toISOString(),
          b.finishedAt || null
        )
      })

      const convs = Array.isArray(bundle.conversations) ? (bundle.conversations as Conversation[]) : []
      for (let i = 0; i < convs.length; i++) {
        const c = convs[i]
        const ncid = `${saved.id}_c_${i}_${Date.now()}`
        const mappedBatchId =
          (c.batchId && batchIdMap.get(c.batchId)) ||
          [...batchIdMap.values()][0] ||
          this.createBatch(saved.id, 1, false).id
        const mappedPromptId = c.promptId ? promptIdMap.get(c.promptId) || null : null
        const citeItems = (c.citations || []).map((ct) => ({
          conversationId: ncid,
          projectId: saved.id,
          platform: c.platform,
          citeType: ct.citeType,
          title: ct.title,
          url: ct.url,
          domain: ct.domain,
          channelCategory: ct.channelCategory,
          contentFormat: ct.contentFormat,
          mentionsBrand: ct.mentionsBrand,
          mentionsComp: ct.mentionsComp || []
        }))
        this.saveConversationResult(
          {
            ...c,
            id: ncid,
            projectId: saved.id,
            batchId: mappedBatchId,
            promptId: mappedPromptId,
            accountId: null
          },
          citeItems
        )
      }

      const workItems = Array.isArray(bundle.workItems) ? (bundle.workItems as WorkItem[]) : []
      for (const w of workItems) {
        this.upsertWorkItem({
          ...w,
          id: `${saved.id}_w_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          projectId: saved.id,
          batchId: w.batchId ? batchIdMap.get(w.batchId) || null : null
        })
      }
    })
    tx()

    return saved
  }

  // ==================== Prompts ====================
  listPrompts(projectId: string): PromptItem[] {
    const rows = this.db
      .prepare('SELECT * FROM prompts WHERE project_id = ? ORDER BY sort_order ASC, created_at DESC')
      .all(projectId) as Record<string, unknown>[]
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      stage: String(r.stage),
      persona: String(r.persona || ''),
      intentLevel: String(r.intent_level || '高'),
      text: String(r.text),
      enabled: Boolean(r.enabled),
      sortOrder: Number(r.sort_order || 0),
      createdAt: String(r.created_at)
    }))
  }

  bulkUpsertPrompts(projectId: string, items: Array<Partial<PromptItem> & { text: string }>): PromptItem[] {
    const now = new Date().toISOString()
    const stmt = this.db.prepare(`
      INSERT INTO prompts (id, project_id, stage, persona, intent_level, text, enabled, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        stage = excluded.stage,
        persona = excluded.persona,
        intent_level = excluded.intent_level,
        text = excluded.text,
        enabled = excluded.enabled,
        sort_order = excluded.sort_order
    `)
    const tx = this.db.transaction(() => {
      items.forEach((item, idx) => {
        const id = item.id || `pr_${Date.now()}_${idx}`
        stmt.run(
          id,
          projectId,
          item.stage || '选品',
          item.persona || '',
          item.intentLevel || '高',
          item.text.trim(),
          item.enabled === false ? 0 : 1,
          item.sortOrder ?? idx,
          item.createdAt || now
        )
      })
    })
    tx()
    return this.listPrompts(projectId)
  }

  deletePrompt(promptId: string): { ok: boolean } {
    this.db.prepare('DELETE FROM prompts WHERE id = ?').run(promptId)
    return { ok: true }
  }

  // ==================== Accounts ====================
  listAccounts(): Account[] {
    const rows = this.db.prepare('SELECT * FROM accounts ORDER BY created_at ASC').all() as Record<string, unknown>[]
    const statRows = this.db
      .prepare(
        `SELECT account_id,
                COUNT(*) AS total,
                SUM(CASE WHEN capture_method IN ('sse+dom_merged', 'cdp_sse') THEN 1 ELSE 0 END) AS sse_cnt
         FROM conversations
         WHERE account_id IS NOT NULL AND status = 'success'
         GROUP BY account_id`
      )
      .all() as Array<{ account_id: string; total: number; sse_cnt: number }>
    const sseMap = new Map(
      statRows.map((s) => [s.account_id, s.total > 0 ? `${Math.round((s.sse_cnt / s.total) * 100)}%` : '—'])
    )

    return rows.map((r) => ({
      id: String(r.id),
      platform: String(r.platform) as PlatformKey,
      platformLabel: PLATFORM_LABELS[String(r.platform)] || String(r.platform),
      displayName: String(r.display_name),
      partitionId: String(r.partition_id),
      proxyUrl: String(r.proxy_url || ''),
      minDelayMs: Number(r.min_delay_ms || 10000),
      maxDelayMs: Number(r.max_delay_ms || 18000),
      status: String(r.status || 'need_login') as Account['status'],
      sseRate: sseMap.get(String(r.id)) || '—',
      lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
      createdAt: String(r.created_at)
    }))
  }

  getAccount(id: string): Account | null {
    return this.listAccounts().find((a) => a.id === id) || null
  }

  createAccount(input: {
    platform: PlatformKey
    displayName: string
    proxyUrl?: string
    minDelayMs?: number
    maxDelayMs?: number
  }): Account {
    const now = new Date().toISOString()
    const id = `acc_${input.platform}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`
    const partitionId = `persist:${input.platform}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`
    this.db
      .prepare(
        `INSERT INTO accounts (id, platform, display_name, partition_id, proxy_url, min_delay_ms, max_delay_ms, status, sse_rate, last_checked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'need_login', '—', NULL, ?)`
      )
      .run(
        id,
        input.platform,
        input.displayName.trim(),
        partitionId,
        (input.proxyUrl || '').trim(),
        input.minDelayMs ?? 10000,
        input.maxDelayMs ?? 18000,
        now
      )
    return this.getAccount(id)!
  }

  updateAccountStatus(id: string, status: Account['status']): void {
    const now = new Date().toISOString()
    this.db.prepare('UPDATE accounts SET status = ?, last_checked_at = ? WHERE id = ?').run(status, now, id)
  }

  updateAccountProxy(
    id: string,
    cfg: { displayName?: string; proxyUrl?: string; minDelayMs?: number; maxDelayMs?: number }
  ): Account | null {
    const existing = this.getAccount(id)
    if (!existing) return null
    this.db
      .prepare('UPDATE accounts SET display_name = ?, proxy_url = ?, min_delay_ms = ?, max_delay_ms = ? WHERE id = ?')
      .run(
        cfg.displayName?.trim() || existing.displayName,
        cfg.proxyUrl ?? existing.proxyUrl,
        cfg.minDelayMs ?? existing.minDelayMs,
        cfg.maxDelayMs ?? existing.maxDelayMs,
        id
      )
    return this.getAccount(id)
  }

  deleteAccount(id: string): { ok: boolean } {
    this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id)
    return { ok: true }
  }

  // ==================== Batches ====================
  listBatches(projectId: string): Batch[] {
    const rows = this.db
      .prepare('SELECT * FROM batches WHERE project_id = ? ORDER BY cycle_number DESC, started_at DESC')
      .all(projectId) as Record<string, unknown>[]

    const statStmt = this.db.prepare(`
      SELECT platform, platform_key,
             COUNT(*) AS total,
             SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success_cnt,
             SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) AS fail_cnt
      FROM conversations
      WHERE batch_id = ?
      GROUP BY platform, platform_key
    `)

    return rows.map((r) => {
      const pRows = statStmt.all(String(r.id)) as Array<{
        platform: string
        platform_key: string
        total: number
        success_cnt: number
        fail_cnt: number
      }>
      const platformStats: BatchPlatformStat[] = pRows.map((pr) => ({
        platform: pr.platform,
        platformKey: pr.platform_key,
        total: Number(pr.total),
        success: Number(pr.success_cnt),
        failed: Number(pr.fail_cnt)
      }))

      return {
        id: String(r.id),
        projectId: String(r.project_id),
        cycleNumber: Number(r.cycle_number),
        status: String(r.status) as Batch['status'],
        totalTasks: Number(r.total_tasks),
        completedTasks: Number(r.completed_tasks),
        failedTasks: Number(r.failed_tasks),
        autoAnalyze: Boolean(r.auto_analyze),
        startedAt: String(r.started_at),
        finishedAt: r.finished_at ? String(r.finished_at) : null,
        platformStats
      }
    })
  }

  createBatch(projectId: string, totalTasks: number, autoAnalyze: boolean): Batch {
    const existing = this.listBatches(projectId)
    const cycleNumber = existing.length ? Math.max(...existing.map((b) => b.cycleNumber)) + 1 : 1
    const id = `batch_${projectId}_${Date.now()}`
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO batches (id, project_id, cycle_number, status, total_tasks, completed_tasks, failed_tasks, auto_analyze, started_at, finished_at)
         VALUES (?, ?, ?, 'running', ?, 0, 0, ?, ?, NULL)`
      )
      .run(id, projectId, cycleNumber, totalTasks, autoAnalyze ? 1 : 0, now)
    return this.listBatches(projectId).find((b) => b.id === id)!
  }

  updateBatch(
    batchId: string,
    patch: Partial<Pick<Batch, 'status' | 'completedTasks' | 'failedTasks' | 'finishedAt'>>
  ): void {
    const row = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId) as Record<string, unknown> | undefined
    if (!row) return
    this.db
      .prepare('UPDATE batches SET status = ?, completed_tasks = ?, failed_tasks = ?, finished_at = ? WHERE id = ?')
      .run(
        patch.status ?? row.status,
        patch.completedTasks ?? row.completed_tasks,
        patch.failedTasks ?? row.failed_tasks,
        patch.finishedAt !== undefined ? patch.finishedAt : row.finished_at,
        batchId
      )
  }

  // ==================== Conversations & Citations ====================
  private mapConversation(r: Record<string, unknown>, includeCitations = false): Conversation {
    const conv: Conversation = {
      id: String(r.id),
      projectId: String(r.project_id),
      batchId: String(r.batch_id),
      promptId: r.prompt_id ? String(r.prompt_id) : null,
      accountId: r.account_id ? String(r.account_id) : null,
      accountName: String(r.account_name || '已删除账号'),
      platform: String(r.platform),
      platformKey: String(r.platform_key || ''),
      stage: String(r.stage),
      promptText: String(r.prompt_text),
      status: String(r.status) as Conversation['status'],
      errorCode: r.error_code ? String(r.error_code) : null,
      captureMethod: String(r.capture_method || 'dom_markdown'),
      conversationUrl: String(r.conversation_url || ''),
      answerMarkdown: String(r.answer_markdown || ''),
      thinkingText: String(r.thinking_text || ''),
      fanoutQueries: safeJsonParse<string[]>(r.fanout_queries_json, []),
      rawSseExcerpt: String(r.raw_sse_excerpt || ''),
      mentioned: Boolean(r.mentioned),
      recommended: Boolean(r.recommended),
      misidentified: Boolean(r.misidentified),
      citedBrand: Boolean(r.cited_brand),
      recommendRank: Number(r.recommend_rank || 0),
      competitorsFound: safeJsonParse<string[]>(r.competitors_json, []),
      lossReason: String(r.loss_reason || ''),
      entityTags: safeJsonParse(r.entity_tags_json, { positive: [], negative: [] }),
      humanAudited: Boolean(r.human_audited),
      auditNote: String(r.audit_note || ''),
      capturedAt: String(r.captured_at)
    }
    if (includeCitations) {
      conv.citations = this.listCitationsByConversation(conv.id)
    }
    return conv
  }

  listCitationsByConversation(conversationId: string): CitationItem[] {
    const rows = this.db
      .prepare('SELECT * FROM citations WHERE conversation_id = ? ORDER BY id ASC')
      .all(conversationId) as Record<string, unknown>[]
    return rows.map((r) => ({
      id: Number(r.id),
      conversationId: String(r.conversation_id),
      projectId: String(r.project_id),
      platform: String(r.platform),
      citeType: String(r.cite_type) as 'cited' | 'retrieved_only',
      title: String(r.title || ''),
      url: String(r.url),
      domain: String(r.domain),
      channelCategory: String(r.channel_category),
      contentFormat: String(r.content_format),
      mentionsBrand: Boolean(r.mentions_brand),
      mentionsComp: safeJsonParse<string[]>(r.mentions_comp_json, [])
    }))
  }

  listCitationsByProject(projectId: string): CitationItem[] {
    const rows = this.db
      .prepare('SELECT * FROM citations WHERE project_id = ? ORDER BY id ASC')
      .all(projectId) as Record<string, unknown>[]
    return rows.map((r) => ({
      id: Number(r.id),
      conversationId: String(r.conversation_id),
      projectId: String(r.project_id),
      platform: String(r.platform),
      citeType: String(r.cite_type) as 'cited' | 'retrieved_only',
      title: String(r.title || ''),
      url: String(r.url),
      domain: String(r.domain),
      channelCategory: String(r.channel_category),
      contentFormat: String(r.content_format),
      mentionsBrand: Boolean(r.mentions_brand),
      mentionsComp: safeJsonParse<string[]>(r.mentions_comp_json, [])
    }))
  }

  queryConversations(filter: {
    projectId: string
    batchId?: string
    platform?: string
    status?: string
    search?: string
  }): Conversation[] {
    const rows = this.db
      .prepare(
        `SELECT c.*, a.display_name AS account_name
         FROM conversations c
         LEFT JOIN accounts a ON c.account_id = a.id
         WHERE c.project_id = ?
         ORDER BY c.captured_at DESC`
      )
      .all(filter.projectId) as Record<string, unknown>[]

    const convs = rows.map((r) => this.mapConversation(r, true))
    const kw = (filter.search || '').trim().toLowerCase()

    return convs.filter((c) => {
      if (filter.batchId && c.batchId !== filter.batchId) return false
      if (filter.platform && filter.platform.toLowerCase() !== 'all' && c.platform !== filter.platform) return false
      const st = (filter.status || '').toLowerCase()
      if (st && st !== 'all') {
        if (st === 'failed' && c.status === 'success') return false
        if (st === 'recommended' && (c.status !== 'success' || !c.recommended || c.misidentified)) return false
        if (st === 'mentioned' && (c.status !== 'success' || !c.mentioned || c.misidentified)) return false
        if (st === 'misidentified' && (c.status !== 'success' || !c.misidentified)) return false
        if (st === 'missed' && (c.status !== 'success' || c.mentioned)) return false
      }
      if (kw) {
        const domains = (c.citations || []).map((s) => `${s.domain} ${s.title}`).join(' ')
        const hay = `${c.promptText} ${c.answerMarkdown} ${c.platform} ${domains}`.toLowerCase()
        if (!hay.includes(kw)) return false
      }
      return true
    })
  }

  searchFts(projectId: string, keyword: string): Conversation[] {
    const kw = keyword.trim()
    if (!kw) return this.queryConversations({ projectId }).slice(0, 12)

    // FTS5 trigram 要求查询词长度 >= 3
    if (kw.length >= 3) {
      try {
        const tokens = kw
          .split(/\s+/)
          .filter((t) => t.length >= 3)
          .map((t) => `"${t.replace(/"/g, '')}"`)
        if (tokens.length > 0) {
          const ids = this.db
            .prepare(
              'SELECT conversation_id FROM conversations_fts WHERE project_id = ? AND conversations_fts MATCH ? LIMIT 25'
            )
            .all(projectId, tokens.join(' ')) as Array<{ conversation_id: string }>
          if (ids.length > 0) {
            const idSet = new Set(ids.map((r) => r.conversation_id))
            return this.queryConversations({ projectId }).filter((c) => idSet.has(c.id))
          }
        }
      } catch {
        // Fallback to substring search
      }
    }
    return this.queryConversations({ projectId, search: kw }).slice(0, 25)
  }

  getConversationDetail(convId: string): Conversation | null {
    const row = this.db
      .prepare(
        `SELECT c.*, a.display_name AS account_name
         FROM conversations c
         LEFT JOIN accounts a ON c.account_id = a.id
         WHERE c.id = ?`
      )
      .get(convId) as Record<string, unknown> | undefined
    return row ? this.mapConversation(row, true) : null
  }

  saveConversationResult(
    conv: Omit<Conversation, 'accountName' | 'citations'>,
    citations: Omit<CitationItem, 'id'>[]
  ): Conversation {
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO conversations (id, project_id, batch_id, prompt_id, account_id, platform, platform_key, stage, prompt_text, status, error_code, capture_method, conversation_url, answer_markdown, thinking_text, fanout_queries_json, raw_sse_excerpt, mentioned, recommended, misidentified, cited_brand, recommend_rank, competitors_json, loss_reason, entity_tags_json, human_audited, audit_note, captured_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             status = excluded.status,
             error_code = excluded.error_code,
             capture_method = excluded.capture_method,
             conversation_url = excluded.conversation_url,
             answer_markdown = excluded.answer_markdown,
             thinking_text = excluded.thinking_text,
             fanout_queries_json = excluded.fanout_queries_json,
             mentioned = excluded.mentioned,
             recommended = excluded.recommended,
             misidentified = excluded.misidentified,
             cited_brand = excluded.cited_brand,
             recommend_rank = excluded.recommend_rank,
             competitors_json = excluded.competitors_json,
             loss_reason = excluded.loss_reason,
             entity_tags_json = excluded.entity_tags_json,
             captured_at = excluded.captured_at`
        )
        .run(
          conv.id,
          conv.projectId,
          conv.batchId,
          conv.promptId,
          conv.accountId,
          conv.platform,
          conv.platformKey,
          conv.stage,
          conv.promptText,
          conv.status,
          conv.errorCode,
          conv.captureMethod,
          conv.conversationUrl,
          conv.answerMarkdown,
          conv.thinkingText,
          JSON.stringify(conv.fanoutQueries || []),
          conv.rawSseExcerpt || '',
          conv.mentioned ? 1 : 0,
          conv.recommended ? 1 : 0,
          conv.misidentified ? 1 : 0,
          conv.citedBrand ? 1 : 0,
          conv.recommendRank || 0,
          JSON.stringify(conv.competitorsFound || []),
          conv.lossReason || '',
          JSON.stringify(conv.entityTags || { positive: [], negative: [] }),
          conv.humanAudited ? 1 : 0,
          conv.auditNote || '',
          conv.capturedAt
        )

      this.db.prepare('DELETE FROM citations WHERE conversation_id = ?').run(conv.id)
      const insCite = this.db.prepare(`
        INSERT INTO citations (conversation_id, project_id, platform, cite_type, title, url, domain, channel_category, content_format, mentions_brand, mentions_comp_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const domains: string[] = []
      for (const ct of citations) {
        insCite.run(
          conv.id,
          conv.projectId,
          conv.platform,
          ct.citeType,
          ct.title,
          ct.url,
          ct.domain,
          ct.channelCategory,
          ct.contentFormat,
          ct.mentionsBrand ? 1 : 0,
          JSON.stringify(ct.mentionsComp || [])
        )
        domains.push(ct.domain)
      }

      this.db.prepare('DELETE FROM conversations_fts WHERE conversation_id = ?').run(conv.id)
      this.db
        .prepare(
          `INSERT INTO conversations_fts (conversation_id, project_id, platform, prompt_text, answer_markdown, domains_text)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(conv.id, conv.projectId, conv.platform, conv.promptText, conv.answerMarkdown, domains.join(' '))
    })
    tx()
    return this.getConversationDetail(conv.id)!
  }

  saveHumanAudit(
    convId: string,
    patch: { mode?: 'recommended' | 'mentioned' | 'misidentified' | 'missed'; auditNote?: string }
  ): Conversation | null {
    const existing = this.getConversationDetail(convId)
    if (!existing) return null
    let mentioned = existing.mentioned
    let recommended = existing.recommended
    let misidentified = existing.misidentified
    let recommendRank = existing.recommendRank

    if (patch.mode === 'recommended') {
      mentioned = true
      recommended = true
      misidentified = false
      recommendRank = recommendRank || 1
    } else if (patch.mode === 'mentioned') {
      mentioned = true
      recommended = false
      misidentified = false
    } else if (patch.mode === 'misidentified') {
      mentioned = true
      recommended = false
      misidentified = true
      recommendRank = 0
    } else if (patch.mode === 'missed') {
      mentioned = false
      recommended = false
      misidentified = false
      recommendRank = 0
    }

    this.db
      .prepare(
        `UPDATE conversations
         SET mentioned = ?, recommended = ?, misidentified = ?, recommend_rank = ?, human_audited = 1, audit_note = ?
         WHERE id = ?`
      )
      .run(
        mentioned ? 1 : 0,
        recommended ? 1 : 0,
        misidentified ? 1 : 0,
        recommendRank,
        patch.auditNote !== undefined ? patch.auditNote : existing.auditNote,
        convId
      )
    return this.getConversationDetail(convId)
  }

  deleteConversation(convId: string): { ok: boolean } {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM conversations_fts WHERE conversation_id = ?').run(convId)
      this.db.prepare('DELETE FROM conversations WHERE id = ?').run(convId)
    })
    tx()
    return { ok: true }
  }

  // ==================== Work Items ====================
  listWorkItems(projectId: string): WorkItem[] {
    const rows = this.db
      .prepare('SELECT * FROM work_items WHERE project_id = ? ORDER BY priority ASC, created_at DESC')
      .all(projectId) as Record<string, unknown>[]
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      batchId: r.batch_id ? String(r.batch_id) : null,
      priority: String(r.priority),
      tag: String(r.tag),
      title: String(r.title),
      why: String(r.why),
      impactDesc: String(r.impact_desc || ''),
      effortDesc: String(r.effort_desc || ''),
      targetChannels: String(r.target_channels || ''),
      winningPattern: String(r.winning_pattern || ''),
      status: String(r.status || '待执行'),
      draftDouyin: String(r.draft_douyin || ''),
      draftArticle: String(r.draft_article || ''),
      draftFaq: String(r.draft_faq || ''),
      draftBrief: String(r.draft_brief || ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }))
  }

  upsertWorkItem(item: Partial<WorkItem> & { projectId: string; title: string; why: string }): WorkItem {
    const now = new Date().toISOString()
    const id = item.id || `wk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const existing = this.listWorkItems(item.projectId).find((w) => w.id === id)
    const merged: WorkItem = {
      id,
      projectId: item.projectId,
      batchId: item.batchId ?? existing?.batchId ?? null,
      priority: item.priority ?? existing?.priority ?? 'P0',
      tag: item.tag ?? existing?.tag ?? '渠道补全',
      title: item.title,
      why: item.why,
      impactDesc: item.impactDesc ?? existing?.impactDesc ?? '待复测评估',
      effortDesc: item.effortDesc ?? existing?.effortDesc ?? '待评估',
      targetChannels: item.targetChannels ?? existing?.targetChannels ?? '知乎 / 抖音 / 官网',
      winningPattern: item.winningPattern ?? existing?.winningPattern ?? '结构化参数对比 + 真实卖点背书',
      status: item.status ?? existing?.status ?? '待执行',
      draftDouyin: item.draftDouyin ?? existing?.draftDouyin ?? '',
      draftArticle: item.draftArticle ?? existing?.draftArticle ?? '',
      draftFaq: item.draftFaq ?? existing?.draftFaq ?? '',
      draftBrief: item.draftBrief ?? existing?.draftBrief ?? '',
      createdAt: existing?.createdAt || now,
      updatedAt: now
    }
    this.db
      .prepare(
        `INSERT INTO work_items (id, project_id, batch_id, priority, tag, title, why, impact_desc, effort_desc, target_channels, winning_pattern, status, draft_douyin, draft_article, draft_faq, draft_brief, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           priority = excluded.priority,
           tag = excluded.tag,
           title = excluded.title,
           why = excluded.why,
           impact_desc = excluded.impact_desc,
           effort_desc = excluded.effort_desc,
           target_channels = excluded.target_channels,
           winning_pattern = excluded.winning_pattern,
           status = excluded.status,
           draft_douyin = excluded.draft_douyin,
           draft_article = excluded.draft_article,
           draft_faq = excluded.draft_faq,
           draft_brief = excluded.draft_brief,
           updated_at = excluded.updated_at`
      )
      .run(
        merged.id,
        merged.projectId,
        merged.batchId,
        merged.priority,
        merged.tag,
        merged.title,
        merged.why,
        merged.impactDesc,
        merged.effortDesc,
        merged.targetChannels,
        merged.winningPattern,
        merged.status,
        merged.draftDouyin,
        merged.draftArticle,
        merged.draftFaq,
        merged.draftBrief,
        merged.createdAt,
        merged.updatedAt
      )
    return merged
  }

  updateWorkItem(workId: string, patch: Partial<WorkItem>): WorkItem | null {
    const row = this.db.prepare('SELECT project_id FROM work_items WHERE id = ?').get(workId) as
      | { project_id: string }
      | undefined
    if (!row) return null
    const current = this.listWorkItems(row.project_id).find((w) => w.id === workId)
    if (!current) return null
    return this.upsertWorkItem({ ...current, ...patch, id: workId, projectId: row.project_id })
  }

  deleteWorkItem(workId: string): { ok: boolean } {
    this.db.prepare('DELETE FROM work_items WHERE id = ?').run(workId)
    return { ok: true }
  }

  // ==================== Real Analytics ====================
  private computeCompetitorRates(
    convs: Conversation[],
    cites: CitationItem[],
    topComp: string
  ): { mentionNum: number | null; recommendNum: number | null; citeNum: number | null } {
    const valid = convs.filter((c) => c.status === 'success')
    if (!topComp || valid.length === 0) {
      return { mentionNum: null, recommendNum: null, citeNum: null }
    }
    const low = topComp.toLowerCase()
    const total = valid.length
    const compMentionConvs = valid.filter((c) =>
      (c.competitorsFound || []).some((x) => String(x).toLowerCase() === low)
    )
    const compLeadConvs = compMentionConvs.filter((c) => !c.recommended)
    const validConvIds = new Set(valid.map((c) => c.id))
    const compCiteConvs = new Set(
      cites
        .filter(
          (ct) =>
            validConvIds.has(ct.conversationId) &&
            ct.citeType === 'cited' &&
            (ct.mentionsComp || []).some((x) => String(x).toLowerCase() === low)
        )
        .map((ct) => ct.conversationId)
    )

    return {
      mentionNum: Number(((compMentionConvs.length / total) * 100).toFixed(1)),
      recommendNum: Number(((compLeadConvs.length / total) * 100).toFixed(1)),
      citeNum: Number(((compCiteConvs.size / total) * 100).toFixed(1))
    }
  }

  getOverview(projectId: string, batchId?: string): OverviewData {
    const project = this.getProject(projectId)
    const allConvs = this.queryConversations({ projectId, batchId })
    const allCites = this.listCitationsByProject(projectId)
    const metrics = computeOverviewMetrics(allConvs)
    const validConvs = allConvs.filter((c) => c.status === 'success')

    const platforms = [...new Set(validConvs.map((c) => c.platform))]
    const stages = ['选品', '对比', '避坑', '价格', '售后']
    for (const c of validConvs) {
      if (c.stage && !stages.includes(c.stage)) stages.push(c.stage)
    }

    const topComp = project?.topCompetitor || project?.competitors?.[0] || ''
    const compRates = this.computeCompetitorRates(validConvs, allCites, topComp)

    // 真实多周期趋势：仅按实际存在的 batches 聚合
    const batches = this.listBatches(projectId).slice().reverse()
    const labels: string[] = []
    const mBrand: number[] = []
    const mComp: number[] = []
    const rBrand: number[] = []
    const rComp: number[] = []
    const cBrand: number[] = []
    const cComp: number[] = []

    for (const b of batches) {
      const bConvs = allConvs.filter((c) => c.batchId === b.id && c.status === 'success')
      if (bConvs.length === 0) continue
      const bMetrics = computeOverviewMetrics(bConvs)
      const bComp = this.computeCompetitorRates(bConvs, allCites, topComp)
      labels.push(`第${b.cycleNumber}轮`)
      mBrand.push(Math.round(parseFloat(bMetrics.mentionRate) || 0))
      rBrand.push(Math.round(parseFloat(bMetrics.recommendRate) || 0))
      cBrand.push(Math.round(parseFloat(bMetrics.citeRate) || 0))
      mComp.push(bComp.mentionNum !== null ? Math.round(bComp.mentionNum) : 0)
      rComp.push(bComp.recommendNum !== null ? Math.round(bComp.recommendNum) : 0)
      cComp.push(bComp.citeNum !== null ? Math.round(bComp.citeNum) : 0)
    }

    const calcDelta = (series: number[]) =>
      series.length >= 2 ? Number((series[series.length - 1] - series[series.length - 2]).toFixed(1)) : null

    const deltas = {
      mentionPp: calcDelta(mBrand),
      recommendPp: calcDelta(rBrand),
      citePp: calcDelta(cBrand)
    }

    const headlineSummary =
      metrics.total === 0
        ? `项目「${project?.name || ''}」暂无有效采集记录。请先在「测试问题库」添加问题并在「平台账号」完成登录后启动检测。`
        : `基于实际采集的 ${metrics.total} 条有效问答（覆盖 ${platforms.length} 个平台）：${
            project?.name || '本品牌'
          } 自然提及率 ${metrics.mentionRate}，实际推荐率 ${metrics.recommendRate}，信源引用率 ${metrics.citeRate}${
            topComp && compRates.mentionNum !== null
              ? `；核心竞品「${topComp}」提及率 ${compRates.mentionNum.toFixed(1)}%`
              : ''
          }。${
            metrics.misidCount > 0
              ? `检测到 ${metrics.misidCount} 条存在品牌实体混淆，建议优先处理消歧。`
              : metrics.lossCount > 0
              ? `共有 ${metrics.lossCount} 题未获核心推荐，可前往「差距与来源分析」查看信源短板。`
              : '当前测试问题均已获正面推荐。'
          }`

    return {
      metrics,
      deltas,
      topCompetitorStats: {
        mention: compRates.mentionNum !== null ? `${compRates.mentionNum.toFixed(1)}%` : '—',
        recommend: compRates.recommendNum !== null ? `${compRates.recommendNum.toFixed(1)}%` : '—',
        cite: compRates.citeNum !== null ? `${compRates.citeNum.toFixed(1)}%` : '—'
      },
      headlineSummary,
      trends: {
        labels,
        mention: { brand: mBrand, comp: mComp },
        recommend: { brand: rBrand, comp: rComp },
        cite: { brand: cBrand, comp: cComp }
      },
      platforms,
      stages
    }
  }

  getSourceGaps(projectId: string, platform = 'ALL'): SourceGapsData {
    const project = this.getProject(projectId) || { competitors: [] }
    const convs = this.queryConversations({ projectId }).filter((c) => c.status === 'success')
    const cites = this.listCitationsByProject(projectId)
    const availablePlatforms = ['ALL', ...new Set(cites.filter((c) => c.citeType === 'cited').map((c) => c.platform))]

    return {
      availablePlatforms,
      channels: aggregateSourceChannels(convs, cites, platform),
      formats: aggregateFormatStats(cites),
      citationGaps: aggregateCitationGaps(convs, cites, project)
    }
  }

  getEntityMatrix(projectId: string): EntityMatrixData {
    const project = this.getProject(projectId) || { competitors: [], realSellingPoints: '' }
    const convs = this.queryConversations({ projectId }).filter((c) => c.status === 'success')
    const cites = this.listCitationsByProject(projectId)
    return aggregateEntityMatrix(convs, cites, project)
  }

  getFanoutGaps(projectId: string): FanoutGapRow[] {
    const convs = this.queryConversations({ projectId }).filter((c) => c.status === 'success')
    const cites = this.listCitationsByProject(projectId)
    return aggregateFanoutGaps(convs, cites)
  }
}
