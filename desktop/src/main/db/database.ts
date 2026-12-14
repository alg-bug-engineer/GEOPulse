import type {DraftKey,Revision} from '../../shared-types'
import { readableTitle } from '../../../../shared/metrics/coverage.js'
import { doubaoSearch } from '../../../../shared/adapters/doubao-sse-parser.js'
import { dedupeCitations } from '../../../../shared/parsers/citation-normalizer.js'
import { classifyCitation } from '../../../../shared/parsers/channel-classifier.js'
import { randomUUID } from 'node:crypto'
import { Archive } from './archive'
import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import { DB_SCHEMA_SQL, PATROL_SCHEMA_SQL } from './schema'
import { PatrolStore } from './patrol'
import { CLOUD_SCHEMA_SQL } from '../cloud/store'
import { backupBeforeUpgrade, digestOf, EvidenceStore } from './evidence'
import { computeOverviewMetrics, isProgressOnly, identityConflict, heuristicEvaluateAnswer } from '../../../../shared/metrics/four-dim-scorer.js'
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

// Legacy seed.ts fixtures. Preserve the original rows for inspection only.
const sampleIds = "SELECT id FROM conversations WHERE (project_id='brandcitelab' AND batch_id='batch_bc_06' AND id GLOB 'bc_0[1-6]') OR (project_id='wheelchair' AND batch_id='batch_wc_06' AND id GLOB 'wc_0[1-6]')"

export class VaultDatabase {
  public readonly db: Database.Database
  readonly archive: Archive
  readonly patrol: PatrolStore
  private readonly evidence: EvidenceStore
  public readonly dbPath: string

  constructor(dbPath: string) {
    this.dbPath = dbPath
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    this.db = new Database(dbPath)
    this.db.function('valid_answer',{deterministic:true},(answer:unknown)=>
      Number(typeof answer==='string' && answer.trim()!=='' && !isProgressOnly(answer)))
    this.patrol = new PatrolStore(this)
    this.evidence = new EvidenceStore(this.db, c => this.assessmentProject(c))
    try {
      const version = Number(this.db.pragma('user_version',{simple:true}))
      if (version>2) throw Error('请使用较新版桌面应用打开此数据库')
      if (version<2) backupBeforeUpgrade(this.db,dbPath,version)
      this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
      this.db.exec(DB_SCHEMA_SQL)
      this.db.exec(PATROL_SCHEMA_SQL)
      this.prepareLegacySchema()
      this.archive = new Archive(this.db)
      this.db.exec(CLOUD_SCHEMA_SQL)
      this.restoreHistory()
      if (!version) {
        for (const row of this.db.prepare('SELECT id FROM conversations').all() as {id:string}[]) {
          const c=this.getConversationDetail(row.id)!
          if (!c.evidenceId) this.evidence.record(c,c,true)
        }
      }
      this.patrol.recover()
      if (version<2) this.db.pragma('user_version = 2')
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK')
      this.db.close()
      throw error
    }
  }

  private prepareLegacySchema() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS draft_history(
      id INTEGER PRIMARY KEY, work TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
      field TEXT NOT NULL, body TEXT NOT NULL, label TEXT NOT NULL, created TEXT NOT NULL, basis TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS history_work ON draft_history(work,field,id)`)
    this.migrateFtsIfNeeded()
    const columns = this.db.pragma('table_info(work_items)') as {name:string}[]
    for (const column of ['published_at','published_url']) {
      if (!columns.some(c=>c.name===column)) this.db.exec("ALTER TABLE work_items ADD COLUMN "+column+" TEXT NOT NULL DEFAULT ''")
    }
    if (!(this.db.pragma('table_info(conversations)') as {name:string}[]).some(c=>c.name==='search_summary')) {
      this.db.exec("ALTER TABLE conversations ADD COLUMN search_summary TEXT NOT NULL DEFAULT ''")
    }
  }

  private restoreHistory() {
    if (!this.getKv('archive_v1', false)) {
      this.db.transaction(() => {
        for (const project of this.listProjects()) {
          for (const c of this.queryConversations({projectId:project.id}).reverse()) {
            this.archive.begin({provider:c.platform,kind:'历史问答',project:project.id,batch:c.batchId,conversation:c.id},
              {question:c.promptText},'',c.capturedAt)(c.status,c)
          }
        }
        this.setKv('archive_v1', true)
      })()
    }
    if (!this.getKv('doubao_search_cards_v2', false)) this.restoreDoubaoSearch()
  }

  private restoreDoubaoSearch(): void {
    const records = this.db.prepare(`SELECT a.id, c.id AS cid, c.project_id AS pid, c.platform
      FROM activity a JOIN conversations c ON a.conversation=c.id AND a.project=c.project_id
      WHERE a.kind='网页问答' AND c.platform_key='doubao' AND c.status='success'`).all() as
      {id:number; cid:string; pid:string; platform:string}[]
    const insert = this.db.prepare(`INSERT INTO citations
      (conversation_id,project_id,platform,cite_type,title,url,domain,channel_category,content_format,mentions_brand,mentions_comp_json)
      VALUES (?,?,?,'retrieved_only',?,?,?,?,?,?,?)`)
    this.db.transaction(() => {
      for (const row of records) {
        const output = this.archive.detail(row.id)?.output
        const fetch = output?.page?.data?.fetchSseBodies
        const search = doubaoSearch([...(Array.isArray(output?.cdpBodies) ? output.cdpBodies : []),
          ...(Array.isArray(fetch) ? fetch : [])])
        if (!search.queries.length && !search.sources.length) continue
        const project = this.getProject(row.pid)
        const conv = this.getConversationDetail(row.cid)
        if (!project || !conv) continue
        const queries = [...new Set([...conv.fanoutQueries,...search.queries])]
        this.db.prepare('UPDATE conversations SET fanout_queries_json=?, search_summary=? WHERE id=?').run(JSON.stringify(queries),search.summary,row.cid)
        const existing = new Map((conv.citations || []).map(c=>[c.url,c]))
        const domains = (conv.citations || []).map(c=>c.domain)
        for (const {url,title} of dedupeCitations(search.sources)) {
          const prior = existing.get(url)
          if (prior) {
            if (!readableTitle(prior.title) && readableTitle(title)) {
              this.db.prepare('UPDATE citations SET title=? WHERE id=?').run(title,prior.id)
            }
            continue
          }
          const cls = classifyCitation(url,project.ownedDomains)
          const matches = (term:string) => !!term && title.toLowerCase().includes(term.toLowerCase())
          const own = cls.isOwned || [project.name,...project.aliases].some(matches)
          insert.run(row.cid,row.pid,row.platform,title,url,cls.domain,cls.channelCategory,cls.contentFormat,
            own ? 1 : 0, JSON.stringify(project.competitors.filter(matches)))
          domains.push(cls.domain)
        }
        this.db.prepare('UPDATE conversations_fts SET domains_text=? WHERE conversation_id=?').run(domains.join(' '),row.cid)
      }
      this.setKv('doubao_search_cards_v2',true)
    })()
  }

  private migrateFtsIfNeeded(): void {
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
    const id = proj.id || 'proj_'+randomUUID()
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
        industry: '',
        persona: '',
        sellingPoints: proj.realSellingPoints || ''
      },
      createdAt: existing?.createdAt || now,
      updatedAt: now
    }

    if (proj.realSellingPoints !== undefined) {
      merged.promptGenCtx = {...merged.promptGenCtx, sellingPoints:merged.realSellingPoints}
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
      this.db.prepare('DELETE FROM hosted_requests WHERE project = ?').run(projectId)
      this.db.prepare('DELETE FROM activity WHERE project = ?').run(projectId)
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
      conversations: this.queryConversations({ projectId: id }).map(c => ({
        ...c, evidenceHistory: this.evidence.history(c.id)
      })),
      workItems: this.listWorkItems(id),
      draftHistory: this.db.prepare('SELECT * FROM draft_history WHERE work IN (SELECT id FROM work_items WHERE project_id=?) ORDER BY id').all(id)
    }
  }

  importProjectBundle(bundle: Record<string, unknown>): Project {
    return this.db.transaction(()=>this.importCopy(bundle))()
  }

  private importCopy(bundle: Record<string, unknown>): Project {
    const projRaw = bundle.project as Project
    if (!projRaw || !projRaw.name) {
      throw new Error('无效的项目包格式')
    }
    const newProjId = 'proj_'+randomUUID()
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
          ['running','paused','queued'].includes(b.status) ? 'partial' : b.status || 'completed',
          b.totalTasks || 0,
          b.completedTasks || 0,
          b.failedTasks || 0,
          b.autoAnalyze ? 1 : 0,
          b.startedAt || new Date().toISOString(),
          b.finishedAt || null
        )
      })

      const convs = Array.isArray(bundle.conversations)
        ? bundle.conversations as (Conversation & { evidenceHistory?: unknown })[] : []
      for (let i = 0; i < convs.length; i++) {
        const { evidenceHistory, ...c } = convs[i]
        const ncid = `${saved.id}_c_${i}_${Date.now()}`
        const mappedBatchId =
          (c.batchId && batchIdMap.get(c.batchId)) ||
          [...batchIdMap.values()][0] ||
          this.createBatch(saved.id, 1, false).id
        const mappedPromptId = c.promptId ? promptIdMap.get(c.promptId) || null : null
        this.saveConversationResult(
          {
            ...c,
            id: ncid,
            projectId: saved.id,
            batchId: mappedBatchId,
            promptId: mappedPromptId,
            accountId: null
          },
          c.citations || [],
          undefined,
          evidenceHistory
        )
      }

      const workItems = Array.isArray(bundle.workItems) ? (bundle.workItems as WorkItem[]) : []
      const history=Array.isArray(bundle.draftHistory) ? bundle.draftHistory : []
      for (const w of workItems) {
        const copy=this.upsertWorkItem({
          ...w,
          id: `${saved.id}_w_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          projectId: saved.id,
          batchId: w.batchId ? batchIdMap.get(w.batchId) || null : null
        })
        for (const row of history.filter(row=>row.work===w.id)) {
          this.db.prepare('INSERT INTO draft_history(work,field,body,label,created,basis) VALUES (?,?,?,?,?,?)')
            .run(copy.id,row.field,row.body,row.label,row.created,row.basis)
        }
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
        const id = item.id || 'pr_' + randomUUID()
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
         FROM effective_conversations
         WHERE account_id IS NOT NULL AND status = 'success' AND valid_answer(answer_markdown)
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
      .prepare(`SELECT * FROM batches WHERE project_id = ? AND id NOT IN (SELECT batch_id FROM conversations WHERE id IN (${sampleIds})) ORDER BY cycle_number DESC, started_at DESC`)
      .all(projectId) as Record<string, unknown>[]

    const statStmt = this.db.prepare(`
      SELECT platform, platform_key,
             COUNT(*) AS total, SUM(ambiguous_legacy) AS ambiguous,
             SUM(CASE WHEN status = 'success' AND valid_answer(answer_markdown) THEN 1 ELSE 0 END) AS success_cnt,
             SUM(CASE WHEN status != 'success' OR NOT valid_answer(answer_markdown) THEN 1 ELSE 0 END) AS fail_cnt
      FROM effective_conversations
      WHERE batch_id = ?
      GROUP BY platform, platform_key
    `)

    const planned=this.db.prepare(`SELECT platform,platform_key, COUNT(*) total,
      SUM(status='done') success_cnt, SUM(status='failed') fail_cnt, SUM(status='uncertain') uncertain
      FROM patrol_tasks WHERE batch_id=? GROUP BY platform,platform_key`)
    return rows.map((r) => {
      const tasks=planned.all(r.id) as {uncertain:number}[]
      const pRows = (tasks.length ? tasks : statStmt.all(String(r.id))) as Array<{
        platform: string
        platform_key: string
        total: number
        success_cnt: number
        fail_cnt: number
        ambiguous?: number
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
        completedTasks: platformStats.reduce((sum,p)=>sum+p.success,0),
        failedTasks: platformStats.reduce((sum,p)=>sum+p.failed,0),
        recoverable: tasks.length>0 && r.status!=='aborted' && platformStats.some(p=>p.success<p.total),
        legacy: !tasks.length,
        ambiguousLegacy: pRows.some(pr => Boolean(pr.ambiguous)),
        uncertainTasks: tasks.reduce((sum,t)=>sum+t.uncertain,0),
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
    const id = `batch_${projectId}_${randomUUID()}`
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
    this.db.transaction(()=>{
      const row=this.db.prepare('SELECT * FROM batches WHERE id=?').get(batchId) as Record<string,unknown> | undefined
      if (!row || row.status==='aborted') return
      if (patch.status==='aborted') this.patrol.cancel(batchId)
      this.db.prepare('UPDATE batches SET status=?, completed_tasks=?, failed_tasks=?, finished_at=? WHERE id=?')
        .run(
          patch.status ?? row.status,
          patch.completedTasks ?? row.completed_tasks,
          patch.failedTasks ?? row.failed_tasks,
          patch.finishedAt !== undefined ? patch.finishedAt : row.finished_at,
          batchId
        )
    })()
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
      searchSummary: String(r.search_summary || ''),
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
    const brand=safeJsonParse<Project|null>(r.frozen_brand,null) || this.getProject(conv.projectId)
    if (r.task_slot!=null) conv.taskSlot=Number(r.task_slot)
    conv.historicalAttempt=!!r.historical_attempt
    this.evidence.decorate(conv,brand)
    if (r.ambiguous_legacy) {
      conv.ambiguousLegacy=true
      if (!conv.humanAudited) conv.needsReview=true
    }
    // Apply evidence checks on read, preserving the stored answer and manual reviews.
    if (conv.status === 'success') {
      if (!conv.answerMarkdown.trim() || isProgressOnly(conv.answerMarkdown)) {
        conv.status = 'failed'
        conv.errorCode = 'INCOMPLETE_ANSWER'
        conv.lossReason = '只收到搜索进度，未收到最终回答，请重新检测'
      } else if (!conv.humanAudited && conv.mentioned && identityConflict(conv.answerMarkdown, brand)) {
        conv.misidentified = true
        conv.recommended = false
        conv.recommendRank = 0
        conv.lossReason = '回答质疑品牌身份并转向相似名称，请核对原文与官网。'
        conv.entityTags = { positive: [], negative: ['疑似品牌混淆'] }
      }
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
      contentFormat: r.channel_category==='抖音' ? classifyCitation(String(r.url)).contentFormat : String(r.content_format),
      mentionsBrand: Boolean(r.mentions_brand),
      mentionsComp: safeJsonParse<string[]>(r.mentions_comp_json, [])
    }))
  }

  listCitationsByProject(projectId: string): CitationItem[] {
    const rows = this.db
      .prepare(`SELECT * FROM citations WHERE project_id = ? AND conversation_id IN (SELECT id FROM effective_conversations WHERE status='success' AND valid_answer(answer_markdown)) AND conversation_id NOT IN (${sampleIds}) ORDER BY id ASC`)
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
    includeHistory?: boolean
  }): Conversation[] {
    const rows = this.db
      .prepare(
        `SELECT c.*, a.display_name AS account_name
         FROM ${filter.includeHistory ? '(SELECT raw.*,e.task_slot,e.frozen_brand,e.ambiguous_legacy,e.id IS NULL historical_attempt FROM conversations raw LEFT JOIN effective_conversations e ON e.id=raw.id)' : 'effective_conversations'} c
         LEFT JOIN accounts a ON c.account_id = a.id
         WHERE c.project_id = ? AND c.id NOT IN (${sampleIds}) AND (? IS NULL OR c.batch_id=?)
         ORDER BY c.captured_at DESC`
      )
      .all(filter.projectId,filter.batchId || null,filter.batchId || null) as Record<string, unknown>[]

    const convs = rows.map((r) => this.mapConversation(r, true))
    const kw = (filter.search || '').trim().toLowerCase()

    return convs.filter((c) => {
      if (filter.batchId && c.batchId !== filter.batchId) return false
      if (filter.platform && filter.platform.toLowerCase() !== 'all' && c.platform !== filter.platform) return false
      const st = (filter.status || '').toLowerCase()
      if (st && st !== 'all') {
        if (st === 'pending' && (!c.needsReview || c.status!=='success')) return false
        if (st === 'legacy' && !c.ambiguousLegacy) return false
        if (st === 'natural' && (c.status!=='success' || c.namedPrompt || c.stage==='视频' || !c.mentioned || c.misidentified)) return false
        if (st === 'blind_recommended' && (c.status!=='success' || c.namedPrompt || c.stage==='视频' || !c.recommended || c.misidentified)) return false
        if (st === 'confused' && (c.status!=='success' || !c.namedPrompt || !c.misidentified)) return false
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
            return this.queryConversations({ projectId, includeHistory:true }).filter((c) => idSet.has(c.id))
          }
        }
      } catch {
        // Fallback to substring search
      }
    }
    return this.queryConversations({ projectId, search: kw, includeHistory:true }).slice(0, 25)
  }

  getConversationDetail(convId: string): Conversation | null {
    const row = this.db
      .prepare(
        `SELECT c.*,e.task_slot,e.frozen_brand,e.ambiguous_legacy,e.id IS NULL historical_attempt,a.display_name AS account_name
         FROM conversations c LEFT JOIN effective_conversations e ON e.id=c.id
         LEFT JOIN accounts a ON c.account_id = a.id
         WHERE c.id = ?`
      )
      .get(convId) as Record<string, unknown> | undefined
    if (!row) return null
    const c=this.mapConversation(row,true)
    if ((c.evidenceRevision || 0)>1) c.pastNotes=this.evidence.pastNotes(convId,c.evidenceId!)
    return c
  }

  saveConversationResult(
    conv: Omit<Conversation, 'accountName' | 'citations'>,
    citations: Omit<CitationItem, 'id'>[],
    attemptId?: string,
    importedHistory?: unknown
  ): Conversation {
    const tx = this.db.transaction(() => {
      const prior=this.getConversationDetail(conv.id)
      if (importedHistory !== undefined && (prior || attemptId)) throw Error('只能向新副本导入证据历史')
      if (prior && (attemptId || prior.batchId!==conv.batchId || prior.projectId!==conv.projectId || prior.historicalAttempt))
        throw Error('回答不属于当前任务')
      if (prior && this.evidence.latest(conv.id)?.digest===digestOf(conv,citations)) {
        this.saveMachineAssessment(conv.id,conv,prior.evidenceId)
        return
      }
      if (prior) {
        // An existing effective answer may gain a new evidence revision. A late
        // failure must never be able to replace a successful attempt.
        if (prior.status==='success' && (conv.status!=='success' || !conv.answerMarkdown.trim() || isProgressOnly(conv.answerMarkdown)))
          throw Error('不能以失败记录替换有效回答')
        if (conv.humanAudited) {
          // A full row copied from the drawer still carries the old human verdict.
          const fresh = heuristicEvaluateAnswer(conv.answerMarkdown, this.assessmentProject(prior), citations)
          conv = { ...conv, ...fresh, assessmentSource: 'rule', assessmentVersion: 'rule-v1', fallbackReason: '' }
        }
        conv={...conv,humanAudited:false,auditNote:''}
      } else if (!attemptId && this.db.prepare('SELECT 1 FROM patrol_plans WHERE batch_id=?').get(conv.batchId)) {
        throw Error('未关联巡检尝试，无法保存回答')
      }
      if (conv.status==='success' && (!conv.answerMarkdown.trim() || isProgressOnly(conv.answerMarkdown)))
        conv={...conv,status:'failed',errorCode:'INCOMPLETE_ANSWER'}
      if (attemptId) {
        if (!this.db.prepare('SELECT 1 FROM prompts WHERE id=? AND project_id=?').get(conv.promptId,conv.projectId)) conv.promptId=null
        if (!this.db.prepare('SELECT 1 FROM accounts WHERE id=?').get(conv.accountId)) conv.accountId=null
      }
      this.db
        .prepare(
          `INSERT INTO conversations (id, project_id, batch_id, prompt_id, account_id, platform, platform_key, stage, prompt_text, status, error_code, capture_method, conversation_url, answer_markdown, thinking_text, fanout_queries_json, search_summary, raw_sse_excerpt, mentioned, recommended, misidentified, cited_brand, recommend_rank, competitors_json, loss_reason, entity_tags_json, human_audited, audit_note, captured_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             search_summary = excluded.search_summary,
             prompt_text = excluded.prompt_text,
             human_audited = 0, audit_note = '',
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
          conv.searchSummary || '',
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

      const clearCites = this.db.prepare('DELETE FROM citations WHERE conversation_id = ?')
      const insCite = this.db.prepare(`
        INSERT INTO citations (conversation_id, project_id, platform, cite_type, title, url, domain, channel_category, content_format, mentions_brand, mentions_comp_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const replaceSources = (sources: Omit<CitationItem,'id'>[]) => {
        clearCites.run(conv.id)
        for (const ct of sources) {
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
        }
        return this.listCitationsByConversation(conv.id)
      }

      this.db.prepare('DELETE FROM conversations_fts WHERE conversation_id = ?').run(conv.id)
      this.db
        .prepare(
          `INSERT INTO conversations_fts (conversation_id, project_id, platform, prompt_text, answer_markdown, domains_text)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(conv.id, conv.projectId, conv.platform, conv.promptText, conv.answerMarkdown, citations.map(c=>c.domain).join(' '))
      if (attemptId) this.patrol.finish(attemptId,conv)
      // Read the new raw row, never project the previous evidence's decision onto it.
      const raw={...conv,accountName:'',citations}
      if (importedHistory !== undefined) this.evidence.restore(raw,importedHistory,replaceSources)
      else this.evidence.record({...raw,citations:replaceSources(citations)},conv)
    })
    tx()
    return this.getConversationDetail(conv.id)!
  }

  assessmentProject(c:Conversation) {
    const frozen=this.db.prepare('SELECT project_json FROM patrol_plans WHERE batch_id=?').pluck().get(c.batchId)
    return safeJsonParse<Project|null>(frozen,null) || this.getProject(c.projectId)
  }

  saveMachineAssessment(convId:string,result:Partial<Conversation>,evidenceId?:number):Conversation {
    return this.db.transaction(()=>{
      const c=this.getConversationDetail(convId)
      if (!c?.evidenceId || (evidenceId!==undefined && evidenceId!==c.evidenceId) || c.historicalAttempt)
        throw Error('证据已变化或删除，请重新打开问答')
      this.evidence.machine(c,c.evidenceId,result)
      return this.getConversationDetail(convId)!
    })()
  }

  saveHumanAudit(
    convId: string,
    patch: { mode?: 'recommended' | 'mentioned' | 'misidentified' | 'missed' | 'revoke'; auditNote?: string; evidenceId?:number }
  ): Conversation | null {
    return this.db.transaction(()=>{
      const existing = this.getConversationDetail(convId)
      if (!existing?.evidenceId) return null
      if (existing.status!=='success' && patch.mode) throw Error('请先补采有效回答')
      if (existing.historicalAttempt || (patch.evidenceId!==undefined && existing.evidenceId!==patch.evidenceId))
        throw Error('证据已变化，请重新打开问答')
      if (!patch.mode) {
        const auditNote=patch.auditNote ?? existing.auditNote
        this.db.prepare('UPDATE conversations SET audit_note=? WHERE id=?').run(auditNote,convId)
        this.evidence.append(existing.evidenceId,'note',{auditNote})
        return this.getConversationDetail(convId)
      }
      if (patch.mode==='revoke') {
        if (!existing.humanAudited) return existing
        if (!existing.machineAssessment) {
          const fallback=heuristicEvaluateAnswer(existing.answerMarkdown,this.assessmentProject(existing),existing.citations)
          this.evidence.machine(existing,existing.evidenceId,{...fallback,assessmentSource:'rule'})
        }
        this.evidence.append(existing.evidenceId,'revoke',{humanAudited:false})
        this.db.prepare("UPDATE conversations SET human_audited=0, audit_note='' WHERE id=?").run(convId)
        return this.getConversationDetail(convId)
      }
      if (!['recommended','mentioned','misidentified','missed'].includes(patch.mode)) throw Error('无效的复核结果')
      const mentioned=patch.mode!=='missed'
      const recommended=patch.mode==='recommended'
      const misidentified=patch.mode==='misidentified'
      const recommendRank=recommended ? existing.recommendRank : 0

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
      this.evidence.append(existing.evidenceId,'human',this.evidence.human({...existing,mentioned,recommended,misidentified,
        recommendRank,auditNote:patch.auditNote ?? existing.auditNote}))
      return this.getConversationDetail(convId)
    })()
  }

  deleteConversation(convId: string): { ok: boolean } {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM conversations_fts WHERE conversation_id = ?').run(convId)
      this.db.prepare('DELETE FROM activity WHERE conversation = ?').run(convId)
      const c=this.getConversationDetail(convId)
      this.db.prepare(`UPDATE patrol_tasks SET active_attempt_id=NULL,status='failed',error_code='DELETED'
        WHERE active_attempt_id IN (SELECT id FROM patrol_attempts WHERE conversation_id=?)`).run(convId)
      this.db.prepare('DELETE FROM conversations WHERE id = ?').run(convId)
      if (c) {
        this.patrol.refresh(c.batchId)
        this.db.prepare(`UPDATE batches SET status='partial' WHERE id=? AND status='completed'
          AND completed_tasks<total_tasks`).run(c.batchId)
      }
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
      publishedUrl: String(r.published_url || ''),
      publishedAt: String(r.published_at || ''),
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
      publishedUrl: item.publishedUrl ?? existing?.publishedUrl ?? '',
      publishedAt: item.publishedAt ?? existing?.publishedAt ?? '',
      draftDouyin: item.draftDouyin ?? existing?.draftDouyin ?? '',
      draftArticle: item.draftArticle ?? existing?.draftArticle ?? '',
      draftFaq: item.draftFaq ?? existing?.draftFaq ?? '',
      draftBrief: item.draftBrief ?? existing?.draftBrief ?? '',
      createdAt: existing?.createdAt || now,
      updatedAt: now
    }
    this.db
      .prepare(
        `INSERT INTO work_items (id, project_id, batch_id, priority, tag, title, why, impact_desc, effort_desc, target_channels, winning_pattern, status, draft_douyin, draft_article, draft_faq, draft_brief, created_at, updated_at, published_at, published_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
           published_at = excluded.published_at, published_url = excluded.published_url,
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
        merged.updatedAt, merged.publishedAt, merged.publishedUrl
      )
    return merged
  }

  revisions(work:string,field:DraftKey){
    return this.db.prepare('SELECT * FROM draft_history WHERE work=? AND field=? ORDER BY id DESC').all(work,field) as Revision[]
  }

  // Save both versions together. The author may have edited the live draft
  // while a model request was running, so check the current value at commit.
  saveWritingResult(workId:string,field:DraftKey,body:string,initial:string,label:string,basis:string) {
    return this.db.transaction(()=>{
      if(initial!==body)this.db.prepare('INSERT INTO draft_history(work,field,body,label,created,basis) VALUES (?,?,?,?,?,?)')
        .run(workId,field,initial,'审稿前',new Date().toISOString(),basis)
      const item=this.writeItem(workId,{[field]:body},label,basis,true)
      if(!item)throw Error('任务已删除')
      return item
    })()
  }

  updateWorkItem(workId:string, patch:Partial<WorkItem>, label='手动编辑',basis='',candidate=false):WorkItem|null {
    return this.db.transaction(()=>this.writeItem(workId,patch,label,basis,candidate))()
  }

  private writeItem(workId:string,patch:Partial<WorkItem>,label:string,basis:string,candidate:boolean):WorkItem|null {
    const row = this.db.prepare('SELECT project_id FROM work_items WHERE id = ?').get(workId) as
      | { project_id: string }
      | undefined
    if (!row) return null
    const current = this.listWorkItems(row.project_id).find((w) => w.id === workId)
    if (!current) return null
    const changes={...patch}
    const insert=this.db.prepare('INSERT INTO draft_history(work,field,body,label,created,basis) VALUES (?,?,?,?,?,?)')
    for(const field of ['draftArticle','draftDouyin','draftBrief','draftFaq'] as const){
      const value=patch[field]
      if(typeof value!=='string'||(!candidate&&value===current[field])) continue
      if(current[field]&&!this.db.prepare('SELECT 1 FROM draft_history WHERE work=? AND field=? AND body=? LIMIT 1').get(workId,field,current[field]))
        insert.run(workId,field,current[field],'原稿',current.updatedAt,'')
      insert.run(workId,field,value,label,new Date().toISOString(),basis)
      if(candidate && current[field])delete changes[field]
    }
    return this.upsertWorkItem({ ...current, ...changes, id: workId, projectId: row.project_id })
  }

  deleteWorkItem(workId: string): { ok: boolean } {
    this.db.prepare('DELETE FROM work_items WHERE id = ?').run(workId)
    return { ok: true }
  }

  // ==================== Real Analytics ====================
  // Rebuild comparison labels on query copies. Stored answers and reviews stay untouched.
  private matchCompetitors(names:string[], convs:Conversation[], cites:CitationItem[]) {
    const rules = names.filter(Boolean).map(topComp=>{
      const low = topComp.toLowerCase()
      const escaped = low.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const pattern = new RegExp((/^[a-z0-9]/.test(low) ? '(?<![a-z0-9])' : '') + escaped +
        (/[a-z0-9]$/.test(low) ? '(?![a-z0-9])' : ''), 'i')
      return {name:topComp,low,pattern}
    })
    const match = (labels:string[],text:string) => {
      const known=new Set((labels||[]).map(s=>String(s).toLowerCase()))
      return rules.filter(r=>known.has(r.low)||r.pattern.test(text)).map(r=>r.name)
    }
    for (const c of convs) c.competitorsFound=match(c.competitorsFound,c.humanAudited?'':c.answerMarkdown)
    for (const ct of cites) ct.mentionsComp=match(ct.mentionsComp,ct.title)
  }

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
    const blind=valid.filter(c=>!c.namedPrompt && c.stage!=='视频')
    const compMentionConvs = blind.filter((c) =>
      (c.competitorsFound || []).some((x) => String(x).toLowerCase() === low)
    )
    const compLeadConvs = compMentionConvs.filter(c =>
      heuristicEvaluateAnswer(c.answerMarkdown, {name: topComp}, []).recommended)
    const validConvIds = new Set(valid.map((c) => c.id))
    const compCiteConvs = new Set(
      cites
        .filter(
          (ct) =>
            validConvIds.has(ct.conversationId) &&
            ct.citeType === 'cited' &&
            ((ct.mentionsComp || []).some((x) => String(x).toLowerCase() === low))
        )
        .map((ct) => ct.conversationId)
    )

    return {
      mentionNum: blind.length ? Number(((compMentionConvs.length / blind.length) * 100).toFixed(1)) : null,
      recommendNum: blind.length ? Number(((compLeadConvs.length / blind.length) * 100).toFixed(1)) : null,
      citeNum: Number(((compCiteConvs.size / total) * 100).toFixed(1))
    }
  }

  getOverview(projectId: string, batchId?: string): OverviewData {
    const project = this.getProject(projectId)
    const allConvs = this.queryConversations({ projectId, batchId })
    const allCites = allConvs.flatMap(c=>c.status==='success' ? c.citations || [] : [])
    const batches = this.listBatches(projectId).slice().reverse()
    const planned=batches.filter(b=>!batchId || batchId===b.id).reduce((sum,b)=>sum+b.totalTasks,0)
    const metrics = computeOverviewMetrics(allConvs,project,planned)
    const held=this.db.prepare(`SELECT t.status, count(*) n FROM patrol_tasks t JOIN batches b ON b.id=t.batch_id
      WHERE b.project_id=? AND (? IS NULL OR t.batch_id=?) AND t.status IN ('captcha','uncertain') GROUP BY t.status`)
      .all(projectId,batchId || null,batchId || null) as {status:string;n:number}[]
    for (const {status,n} of held) {
      if (status==='captcha') metrics.monitoring.blocked+=n
      else metrics.monitoring.uncertain+=n
      metrics.monitoring.unexecuted=Math.max(0,metrics.monitoring.unexecuted-n)
    }
    const validConvs = allConvs.filter((c) => c.status === 'success')

    const platforms = [...new Set(validConvs.map((c) => c.platform))]
    const stages = ['选品', '对比', '避坑', '价格', '售后']
    for (const c of validConvs) {
      if (c.stage && !stages.includes(c.stage)) stages.push(c.stage)
    }

    const topComp = project?.topCompetitor || project?.competitors?.[0] || ''
    const competitors = [...new Set([topComp,...(project?.competitors || [])].filter(Boolean))]
    const known = new Set([...competitors,project?.name,...(project?.aliases || []),...(project?.misAliases || [])].map(x=>x?.toLowerCase()))
    const candidates = new Map<string,{name:string;count:number}>()
    for (const row of validConvs) {
      const seen = new Set<string>()
      for (const value of row.competitorsFound || []) {
        const name = typeof value==='string' ? value.trim() : ''
        const key = name.toLowerCase()
        if (!key || known.has(key) || seen.has(key) || !row.answerMarkdown.toLowerCase().includes(key)) continue
        seen.add(key)
        const item = candidates.get(key) || {name,count:0}
        item.count++
        candidates.set(key,item)
      }
    }
    this.matchCompetitors(competitors, validConvs, allCites)
    const rate = (n:number|null)=>n===null?'—':n.toFixed(1)+'%'
    const comparisons: OverviewData['comparisons'] = competitors.map(name=>{
      const r = this.computeCompetitorRates(validConvs, allCites, name)
      return {name,stats:{mention:rate(r.mentionNum),recommend:rate(r.recommendNum),cite:rate(r.citeNum)},
        series:{mention:[],recommend:[],cite:[]}}
    })

    // 真实多周期趋势：仅按实际存在的 batches 聚合
    const labels: string[] = []
    const mBrand: number[] = []
    const rBrand: number[] = []
    const cBrand: number[] = []

    for (const b of batches) {
      const bConvs = allConvs.filter((c) => c.batchId === b.id && c.status === 'success')
      if (bConvs.length === 0) continue
      const bMetrics = computeOverviewMetrics(bConvs,project,b.totalTasks)
      for (const item of comparisons) {
        const r = this.computeCompetitorRates(bConvs, allCites, item.name)
        item.series.mention.push(r.mentionNum ?? NaN)
        item.series.recommend.push(r.recommendNum ?? NaN)
        item.series.cite.push(r.citeNum ?? 0)
      }
      labels.push(`第${b.cycleNumber}轮`)
      mBrand.push(Math.round(parseFloat(bMetrics.mentionRate)))
      rBrand.push(Math.round(parseFloat(bMetrics.recommendRate)))
      cBrand.push(Math.round(parseFloat(bMetrics.citeRate) || 0))
    }

    const latest = batchId ? batches.find(b => b.id === batchId) : batches.at(-1)
    const current = validConvs.filter(c => c.batchId === latest?.id)
    const natural = current.filter(c => c.stage!=='视频' && !c.namedPrompt)
    const named = current.filter(c => c.namedPrompt)
    const latestSummary = latest ? [
      latest.ambiguousLegacy
        ? `第 ${latest.cycleNumber} 轮 · ${current.length} 条有效回答，旧题位待核对`
        : `第 ${latest.cycleNumber} 轮 · ${current.length}/${latest.totalTasks} 条有效回答`,
      natural.length ? `未点名时，${natural.filter(c => c.mentioned && !c.misidentified).length}/${natural.length} 条提及，${natural.filter(c => c.recommended && !c.misidentified).length}/${natural.length} 条推荐` : '暂无未点名问题',
      named.length ? `主动点名时，${named.filter(c => c.misidentified).length}/${named.length} 条疑似混淆` : '暂无点名问题'
    ].join(' · ') : ''
    const calcDelta = (series: number[]) =>
      series.length >= 2 && series.slice(-2).every(Number.isFinite) ? Number((series[series.length - 1] - series[series.length - 2]).toFixed(1)) : null

    const deltas = {
      mentionPp: calcDelta(mBrand),
      recommendPp: calcDelta(rBrand),
      citePp: calcDelta(cBrand)
    }

    const headlineSummary =
      metrics.total === 0
        ? `项目「${project?.name || ''}」暂无有效采集记录。请先在「测试问题库」添加问题并在「平台账号」完成登录后启动检测。`
        : `历史汇总基于 ${metrics.total} 条有效问答（覆盖 ${platforms.length} 个平台）：${
            project?.name || '本品牌'
          } 未点名提及率 ${metrics.mentionRate}，未点名推荐率 ${metrics.recommendRate}，信源引用率 ${metrics.citeRate}。${
            metrics.misidCount > 0
              ? `检测到 ${metrics.misidCount} 条存在品牌实体混淆，建议优先处理消歧。`
              : metrics.lossCount > 0
              ? `共有 ${metrics.lossCount} 题未获核心推荐，可前往「差距与来源分析」查看信源短板。`
              : '当前测试问题均已获正面推荐。'
          }`

    return {
      metrics,
      latestSummary,
      deltas,
      comparisons,
      suggestions: [...candidates.values()].sort((a,b)=>b.count-a.count).slice(0,10),
      topCompetitorStats: comparisons[0]?.stats ?? {mention:'—',recommend:'—',cite:'—'},
      headlineSummary,
      trends: {
        labels,
        mention: { brand: mBrand, comp: comparisons[0]?.series.mention ?? labels.map(()=>0) },
        recommend: { brand: rBrand, comp: comparisons[0]?.series.recommend ?? labels.map(()=>0) },
        cite: { brand: cBrand, comp: comparisons[0]?.series.cite ?? labels.map(()=>0) }
      },
      platforms,
      stages
    }
  }

  getSourceGaps(projectId: string, platform = 'ALL', batchId?: string): SourceGapsData {
    const project = this.getProject(projectId) || { competitors: [] }
    const convs = this.queryConversations({ projectId, batchId }).filter((c) => c.status === 'success')
    const cites = convs.flatMap(c => c.citations || [])
    this.matchCompetitors(project.competitors, convs, cites)
    const availablePlatforms = ['ALL', ...new Set(convs.map(c=>c.platform))]

    return {
      availablePlatforms,
      samples: this.db.prepare(`SELECT id FROM conversations WHERE project_id=? AND id IN (${sampleIds}) ORDER BY id`).pluck().all(projectId) as string[],
      evidence: convs.map(({id,batchId,platform,promptText,capturedAt,citations,fanoutQueries,misidentified,mentioned,recommended,stage,lossReason,competitorsFound}) =>
        ({id,batchId,platform,promptText,capturedAt,citations,fanoutQueries,misidentified,mentioned,recommended,stage,lossReason,competitorsFound})),
      channels: aggregateSourceChannels(convs, cites, platform),
      formats: aggregateFormatStats(platform==='ALL'?cites:cites.filter(c=>c.platform===platform)),
      citationGaps: aggregateCitationGaps(convs, cites, project)
    }
  }

  getEntityMatrix(projectId: string): EntityMatrixData {
    const project = this.getProject(projectId) || { competitors: [], realSellingPoints: '' }
    const convs = this.queryConversations({ projectId }).filter((c) => c.status === 'success')
    const cites = this.listCitationsByProject(projectId)
    this.matchCompetitors(project.competitors, convs, cites)
    return aggregateEntityMatrix(convs, cites, project)
  }

  getFanoutGaps(projectId: string): FanoutGapRow[] {
    const convs = this.queryConversations({ projectId }).filter((c) => c.status === 'success')
    const cites = this.listCitationsByProject(projectId)
    return aggregateFanoutGaps(convs, cites)
  }
}
