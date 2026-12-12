import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import { DB_SCHEMA_SQL } from './schema'
import { seedInitialDataIfEmpty } from './seed'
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
  CitationItem,
  Conversation,
  EntityMatrixData,
  FanoutGapRow,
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
    seedInitialDataIfEmpty(this.db)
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
    this.db.prepare('DELETE FROM conversations_fts WHERE project_id = ?').run(id)
    this.db.prepare('DELETE FROM citations WHERE project_id = ?').run(id)
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id)
    return { ok: true }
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
    const newId = this.getProject(projRaw.id) ? `${projRaw.id}_${Date.now()}` : projRaw.id
    const saved = this.upsertProject({ ...projRaw, id: newId })
    const prompts = Array.isArray(bundle.prompts) ? (bundle.prompts as PromptItem[]) : []
    if (prompts.length) {
      this.bulkUpsertPrompts(
        saved.id,
        prompts.map((p, i) => ({ ...p, id: `${saved.id}_p_${i}_${Date.now()}`, projectId: saved.id }))
      )
    }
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
    return rows.map((r) => ({
      id: String(r.id),
      platform: String(r.platform) as PlatformKey,
      platformLabel: PLATFORM_LABELS[String(r.platform)] || String(r.platform),
      displayName: String(r.display_name),
      partitionId: String(r.partition_id),
      proxyUrl: String(r.proxy_url || ''),
      minDelayMs: Number(r.min_delay_ms || 10000),
      maxDelayMs: Number(r.max_delay_ms || 18000),
      status: String(r.status || 'unknown') as Account['status'],
      sseRate: String(r.sse_rate || '100%'),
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
    const id = `acc_${input.platform}_${Date.now()}`
    const partitionId = `persist:${input.platform}_${Date.now()}`
    this.db
      .prepare(
        `INSERT INTO accounts (id, platform, display_name, partition_id, proxy_url, min_delay_ms, max_delay_ms, status, sse_rate, last_checked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'need_login', '100%', NULL, ?)`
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
    this.db
      .prepare('UPDATE accounts SET status = ?, last_checked_at = ? WHERE id = ?')
      .run(status, now, id)
  }

  updateAccountProxy(id: string, cfg: { proxyUrl?: string; minDelayMs?: number; maxDelayMs?: number }): Account | null {
    const existing = this.getAccount(id)
    if (!existing) return null
    this.db
      .prepare('UPDATE accounts SET proxy_url = ?, min_delay_ms = ?, max_delay_ms = ? WHERE id = ?')
      .run(
        cfg.proxyUrl ?? existing.proxyUrl,
        cfg.minDelayMs ?? existing.minDelayMs,
        cfg.maxDelayMs ?? existing.maxDelayMs,
        id
      )
    return this.getAccount(id)
  }

  // ==================== Batches ====================
  listBatches(projectId: string): Batch[] {
    const rows = this.db
      .prepare('SELECT * FROM batches WHERE project_id = ? ORDER BY cycle_number DESC, started_at DESC')
      .all(projectId) as Record<string, unknown>[]
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      cycleNumber: Number(r.cycle_number),
      status: String(r.status) as Batch['status'],
      totalTasks: Number(r.total_tasks),
      completedTasks: Number(r.completed_tasks),
      failedTasks: Number(r.failed_tasks),
      autoAnalyze: Boolean(r.auto_analyze),
      startedAt: String(r.started_at),
      finishedAt: r.finished_at ? String(r.finished_at) : null
    }))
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
      accountName: String(r.account_name || '本地账号'),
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
      if (filter.platform && filter.platform !== 'ALL' && c.platform !== filter.platform) return false
      if (filter.status === 'recommended' && (!c.recommended || c.misidentified)) return false
      if (filter.status === 'mentioned' && (!c.mentioned || c.misidentified)) return false
      if (filter.status === 'misidentified' && !c.misidentified) return false
      if (filter.status === 'missed' && c.mentioned) return false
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
    try {
      const ftsQuery = kw
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => `"${t.replace(/"/g, '')}"*`)
        .join(' ')
      const ids = this.db
        .prepare('SELECT conversation_id FROM conversations_fts WHERE project_id = ? AND conversations_fts MATCH ? LIMIT 20')
        .all(projectId, ftsQuery) as Array<{ conversation_id: string }>
      if (ids.length > 0) {
        const idSet = new Set(ids.map((r) => r.conversation_id))
        return this.queryConversations({ projectId }).filter((c) => idSet.has(c.id))
      }
    } catch {
      // Fallback to substring search when FTS syntax is unusual
    }
    return this.queryConversations({ projectId, search: kw }).slice(0, 20)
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
    patch: { mode: 'recommended' | 'mentioned' | 'misidentified' | 'missed'; auditNote?: string }
  ): Conversation | null {
    const existing = this.getConversationDetail(convId)
    if (!existing) return null
    let mentioned = false
    let recommended = false
    let misidentified = false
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
    } else {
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
        patch.auditNote ?? existing.auditNote,
        convId
      )
    return this.getConversationDetail(convId)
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
      impactDesc: item.impactDesc ?? existing?.impactDesc ?? '预计提升推荐率 +12pp',
      effortDesc: item.effortDesc ?? existing?.effortDesc ?? '约 0.5 天',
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

  // ==================== Analytics ====================
  getOverview(projectId: string, batchId?: string): OverviewData {
    const project = this.getProject(projectId)
    const convs = this.queryConversations({ projectId, batchId })
    const metrics = computeOverviewMetrics(convs)

    const platforms = [...new Set(convs.map((c) => c.platform))]
    const stages = ['选品', '对比', '避坑', '价格', '售后']
    for (const c of convs) {
      if (c.stage && !stages.includes(c.stage)) stages.push(c.stage)
    }

    // 竞品基准与多周期趋势
    const isWheelchair = projectId === 'wheelchair'
    const currentMention = Math.round(parseFloat(metrics.mentionRate) || 0)
    const currentRecommend = Math.round(parseFloat(metrics.recommendRate) || 0)
    const currentCite = Math.round(parseFloat(metrics.citeRate) || 0)

    const batches = this.listBatches(projectId).slice().reverse()
    const labels =
      batches.length >= 2
        ? batches.map((b) => `第${b.cycleNumber}轮`)
        : ['第1周', '第2周', '第3周', '第4周', '第5周', '本周']

    const buildSeries = (cur: number, baseStart: number) => {
      const len = labels.length
      return labels.map((_, i) => {
        if (i === len - 1) return cur
        const ratio = i / Math.max(1, len - 1)
        return Math.round(baseStart + (cur - baseStart) * ratio)
      })
    }

    const compRec = isWheelchair ? 83 : 50
    const compMen = isWheelchair ? 83 : 78
    const compCite = isWheelchair ? 67 : 60

    const topComp = project?.topCompetitor || project?.competitors?.[0] || '主要竞品'
    const misCount = metrics.misidCount
    const headlineSummary =
      metrics.total === 0
        ? `项目「${project?.name || ''}」暂无问答记录，请先配置测试问题并启动后台采集。`
        : `本轮在 ${platforms.length} 个主流 AI 平台共测试 ${metrics.total} 个问题：${project?.name || '本品牌'} 获推荐 ${metrics.recommendedCount} 次（${metrics.recommendRate}），主要竞品 ${topComp} 基准推荐率 ${compRec}%。${
            misCount > 0 ? `检测到 ${misCount} 条回答存在品牌实体混淆，建议优先处理实体消歧。` : '当前重点短板在于高权重第三方渠道覆盖不足。'
          }`

    return {
      metrics,
      topCompetitorStats: {
        mention: `${compMen}.0%`,
        recommend: `${compRec}.0%`,
        cite: `${compCite}.0%`
      },
      headlineSummary,
      trends: {
        labels,
        mention: {
          brand: buildSeries(currentMention, Math.max(5, currentMention - 25)),
          comp: labels.map((_, i) => Math.max(40, compMen - (labels.length - 1 - i) * 2))
        },
        recommend: {
          brand: buildSeries(currentRecommend, Math.max(5, currentRecommend - 22)),
          comp: labels.map((_, i) => Math.max(30, compRec - (labels.length - 1 - i) * 2))
        },
        cite: {
          brand: buildSeries(currentCite, Math.max(5, currentCite - 20)),
          comp: labels.map((_, i) => Math.max(30, compCite - (labels.length - 1 - i) * 2))
        }
      },
      platforms: platforms.length ? platforms : ['豆包', 'DeepSeek', '元宝', 'Kimi'],
      stages
    }
  }

  getSourceGaps(projectId: string, platform = 'ALL'): SourceGapsData {
    const project = this.getProject(projectId) || { competitors: [] }
    const convs = this.queryConversations({ projectId })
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
    const convs = this.queryConversations({ projectId })
    return aggregateEntityMatrix(convs, project)
  }

  getFanoutGaps(projectId: string): FanoutGapRow[] {
    const convs = this.queryConversations({ projectId })
    const cites = this.listCitationsByProject(projectId)
    return aggregateFanoutGaps(convs, cites)
  }
}
