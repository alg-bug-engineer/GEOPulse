import { dialog, ipcMain, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import type { VaultDatabase } from '../db/database'
import type { SystemService } from '../system/system-service'
import type { LlmRouter } from '../llm/llm-router'
import type { PatrolEngine } from '../capture/patrol-engine'
import type { ReportExporter } from '../export/report-exporter'
import type {
  ExportHtmlOptions,
  PlatformKey,
  Project,
  PromptItem,
  ReportSettings,
  StartBatchOptions,
  WorkItem
} from '../../shared-types'

export function registerIpcHandlers(deps: {
  db: VaultDatabase
  systemService: SystemService
  llmRouter: LlmRouter
  patrolEngine: PatrolEngine
  reportExporter: ReportExporter
}): void {
  const { db, systemService, llmRouter, patrolEngine, reportExporter } = deps

  // ==================== projects ====================
  ipcMain.handle('projects:list', () => db.listProjects())
  ipcMain.handle('projects:upsert', (_e, proj: Partial<Project> & { name: string }) => db.upsertProject(proj))
  ipcMain.handle('projects:delete', (_e, id: string) => db.deleteProject(id))
  ipcMain.handle('projects:clearHistory', (_e, id: string) => db.clearProjectHistory(id))
  ipcMain.handle('projects:exportBundle', async (_e, id: string) => {
    const bundle = db.exportProjectBundle(id)
    if (!bundle) throw new Error('未找到项目')
    const saveRes = await dialog.showSaveDialog({
      title: '导出项目数据包 (.geopulse.json)',
      defaultPath: `${(bundle.project as Project).name}.geopulse.json`,
      filters: [{ name: 'GEOPulse 项目包', extensions: ['json', 'geopulse'] }]
    })
    if (saveRes.canceled || !saveRes.filePath) return { ok: false, canceled: true }
    fs.writeFileSync(saveRes.filePath, JSON.stringify(bundle, null, 2), 'utf8')
    return { ok: true, filePath: saveRes.filePath }
  })
  ipcMain.handle('projects:importBundle', async () => {
    const openRes = await dialog.showOpenDialog({
      title: '导入项目数据包',
      properties: ['openFile'],
      filters: [{ name: 'GEOPulse 项目包', extensions: ['json', 'geopulse'] }]
    })
    if (openRes.canceled || !openRes.filePaths[0]) return { ok: false, canceled: true }
    const raw = fs.readFileSync(openRes.filePaths[0], 'utf8')
    const project = db.importProjectBundle(JSON.parse(raw))
    return { ok: true, project }
  })

  // ==================== prompts ====================
  ipcMain.handle('prompts:list', (_e, projectId: string) => db.listPrompts(projectId))
  ipcMain.handle('prompts:bulkUpsert', (_e, projectId: string, items: Array<Partial<PromptItem> & { text: string }>) =>
    db.bulkUpsertPrompts(projectId, items)
  )
  ipcMain.handle('prompts:delete', (_e, promptId: string) => db.deletePrompt(promptId))
  ipcMain.handle(
    'prompts:generateMatrix',
    async (_e, ctx: { projectId: string; industry: string; persona: string; sellingPoints: string }) => {
      const project = db.getProject(ctx.projectId)
      if (!project) throw new Error('未找到项目')
      return llmRouter.generatePromptMatrix({
        project,
        industry: ctx.industry,
        persona: ctx.persona,
        sellingPoints: ctx.sellingPoints
      })
    }
  )

  // ==================== accounts ====================
  ipcMain.handle('accounts:list', () => db.listAccounts())
  ipcMain.handle('accounts:initDefaults', () => patrolEngine.initDefaultAccounts())
  ipcMain.handle(
    'accounts:create',
    (_e, acc: { platform: PlatformKey; displayName: string; proxyUrl?: string; minDelayMs?: number; maxDelayMs?: number }) =>
      db.createAccount(acc)
  )
  ipcMain.handle('accounts:openLoginWindow', (_e, accountId: string) => patrolEngine.openLoginWindow(accountId))
  ipcMain.handle('accounts:checkSessions', (_e, ids?: string[]) => patrolEngine.checkSessions(ids))
  ipcMain.handle(
    'accounts:updateProxy',
    (_e, id: string, cfg: { displayName?: string; proxyUrl?: string; minDelayMs?: number; maxDelayMs?: number }) =>
      db.updateAccountProxy(id, cfg)
  )
  ipcMain.handle('accounts:delete', (_e, id: string) => db.deleteAccount(id))

  // ==================== patrol ====================
  ipcMain.handle('patrol:startBatch', (_e, opts: StartBatchOptions) => patrolEngine.startBatch(opts))
  ipcMain.handle('patrol:pause', () => patrolEngine.pause())
  ipcMain.handle('patrol:resume', () => patrolEngine.resume())
  ipcMain.handle('patrol:stop', () => patrolEngine.stop())
  ipcMain.handle('patrol:retryMissing', () => patrolEngine.retryMissing())
  ipcMain.handle('patrol:openCaptchaWindow', (_e, accountId: string) => patrolEngine.openCaptchaWindow(accountId))
  ipcMain.handle('patrol:confirmCaptchaSolved', (_e, accountId: string) => patrolEngine.confirmCaptchaSolved(accountId))
  ipcMain.handle('patrol:getProgress', () => patrolEngine.getLatestProgress())

  // ==================== vault ====================
  ipcMain.handle('vault:query', (_e, filter) => db.queryConversations(filter))
  ipcMain.handle('vault:searchFts', (_e, projectId: string, kw: string) => db.searchFts(projectId, kw))
  ipcMain.handle('vault:getDetail', (_e, convId: string) => db.getConversationDetail(convId))
  ipcMain.handle('vault:saveHumanAudit', (_e, convId: string, patch) => db.saveHumanAudit(convId, patch))
  ipcMain.handle('vault:delete', (_e, convId: string) => db.deleteConversation(convId))
  ipcMain.handle('vault:reEvaluate', async (_e, convId: string) => {
    const conv = db.getConversationDetail(convId)
    if (!conv) throw new Error('未找到问答记录')
    const project = db.getProject(conv.projectId)
    if (!project) throw new Error('未找到项目')
    const res = await llmRouter.evaluateConversation(
      conv.answerMarkdown,
      conv.promptText,
      project,
      conv.citations || []
    )
    const updated = db.saveConversationResult(
      {
        ...conv,
        mentioned: res.mentioned,
        recommended: res.recommended,
        misidentified: res.misidentified,
        citedBrand: res.citedBrand,
        recommendRank: res.recommendRank,
        competitorsFound: res.competitorsFound,
        lossReason: res.lossReason,
        entityTags: res.entityTags,
        humanAudited: false
      },
      (conv.citations || []).map(({ id: _ignored, ...rest }) => rest)
    )
    return { conversation: updated, evaluatedBy: res.evaluatedBy }
  })

  // ==================== analytics ====================
  ipcMain.handle('analytics:getOverview', (_e, projectId: string, batchId?: string) => db.getOverview(projectId, batchId))
  ipcMain.handle('analytics:getSourceGaps', (_e, projectId: string, platform?: string) =>
    db.getSourceGaps(projectId, platform || 'ALL')
  )
  ipcMain.handle('analytics:getEntityMatrix', (_e, projectId: string) => db.getEntityMatrix(projectId))
  ipcMain.handle('analytics:getFanoutGaps', (_e, projectId: string) => db.getFanoutGaps(projectId))
  ipcMain.handle('analytics:listBatches', (_e, projectId: string) => db.listBatches(projectId))

  // ==================== studio ====================
  ipcMain.handle('studio:listWorkItems', (_e, projectId: string) => db.listWorkItems(projectId))
  ipcMain.handle(
    'studio:createWorkItem',
    (_e, item: Partial<WorkItem> & { projectId: string; title: string; why: string }) => db.upsertWorkItem(item)
  )
  ipcMain.handle('studio:deleteWorkItem', (_e, workId: string) => db.deleteWorkItem(workId))
  ipcMain.handle('studio:generateFromBatch', async (_e, projectId: string, batchId?: string) => {
    const project = db.getProject(projectId)
    if (!project) throw new Error('未找到项目')
    const gaps = db.getSourceGaps(projectId, 'ALL')
    const topChannel = gaps.channels.find((c) => c.gapLevel === '覆盖空白') || gaps.channels[0]
    const convs = db.queryConversations({ projectId, batchId }).filter((c) => c.status === 'success')
    const misConv = convs.find((c) => c.misidentified)
    if (convs.length === 0) {
      throw new Error('当前项目尚无有效采集记录，无法基于缺口自动生成建议')
    }

    const title = misConv
      ? `消除 ${misConv.platform} 品牌实体混淆，补充官网与第三方权威说明`
      : `补充「${topChannel?.rawChannel || '重点渠道'}」高质量实测内容，补齐核心场景推荐位`
    const why = misConv
      ? misConv.lossReason
      : topChannel?.note || '本轮检测发现第三方高权重渠道覆盖存在明显空白'

    const workItem = db.upsertWorkItem({
      projectId,
      batchId: batchId || null,
      priority: 'P0',
      tag: misConv ? `实体消歧 · ${misConv.platform}` : `${topChannel?.rawChannel || '渠道'}补全`,
      title,
      why,
      targetChannels: topChannel?.rawChannel || '抖音 / 知乎 / 今日头条'
    })

    if (llmRouter.getConfig().hasAnyKey) {
      const drafts = await llmRouter.generateDrafts(project, workItem, project.realSellingPoints)
      return db.updateWorkItem(workItem.id, {
        draftDouyin: drafts.douyin,
        draftArticle: drafts.article,
        draftFaq: drafts.faq,
        draftBrief: drafts.brief
      })
    }
    return workItem
  })
  ipcMain.handle('studio:regenDraft', async (_e, workId: string, sellingPoints: string) => {
    const existing = db.updateWorkItem(workId, {})
    if (!existing) throw new Error('未找到优化建议条目')
    const project = db.getProject(existing.projectId)
    if (!project) throw new Error('未找到项目')
    if (sellingPoints.trim()) {
      db.upsertProject({ ...project, realSellingPoints: sellingPoints.trim() })
    }
    const drafts = await llmRouter.generateDrafts(project, existing, sellingPoints)
    return db.updateWorkItem(workId, {
      draftDouyin: drafts.douyin,
      draftArticle: drafts.article,
      draftFaq: drafts.faq,
      draftBrief: drafts.brief
    })
  })
  ipcMain.handle('studio:updateWorkItem', (_e, workId: string, patch: Partial<WorkItem>) =>
    db.updateWorkItem(workId, patch)
  )

  // ==================== llm ====================
  ipcMain.handle('llm:getConfig', () => llmRouter.getConfig())
  ipcMain.handle('llm:selectProvider', (_e, providerId: string) => llmRouter.selectProvider(providerId))
  ipcMain.handle(
    'llm:saveProvider',
    (_e, providerId: string, rawKey: string | undefined, model?: string, baseUrl?: string) =>
      llmRouter.saveProvider(providerId, rawKey, model, baseUrl)
  )
  ipcMain.handle('llm:clearProviderKey', (_e, providerId: string) => llmRouter.clearProviderKey(providerId))
  ipcMain.handle(
    'llm:testProvider',
    (_e, providerId: string, rawKey?: string, baseUrl?: string, model?: string) =>
      llmRouter.testProvider(providerId, rawKey, baseUrl, model)
  )
  ipcMain.handle('llm:fetchModels', (_e, providerId: string, rawKey?: string, baseUrl?: string) =>
    llmRouter.fetchModels(providerId, rawKey, baseUrl)
  )

  // ==================== system ====================
  ipcMain.handle('system:getStatus', () => systemService.getStatus())
  ipcMain.handle('system:saveReportSettings', (_e, patch: Partial<ReportSettings>) =>
    systemService.saveReportSettings(patch)
  )
  ipcMain.handle('system:importAdapterRules', async () => {
    const openRes = await dialog.showOpenDialog({
      title: '导入平台采集规则 JSON',
      properties: ['openFile'],
      filters: [{ name: 'JSON 规则文件', extensions: ['json'] }]
    })
    if (openRes.canceled || !openRes.filePaths[0]) return { ok: false, canceled: true }
    const raw = fs.readFileSync(openRes.filePaths[0], 'utf8')
    const meta = systemService.importAdapterRules(raw)
    return { ok: true, meta }
  })
  ipcMain.handle('system:resetAdapterRules', () => systemService.resetAdapterRules())
  ipcMain.handle('system:openDataDir', () => {
    shell.openPath(path.dirname(db.dbPath))
    return { ok: true }
  })
  ipcMain.handle('system:purgeLegacySeed', () => db.purgeLegacySeedData())

  // ==================== export & app ====================
  ipcMain.handle('export:generateWhiteLabelHtml', (_e, opts: ExportHtmlOptions) =>
    reportExporter.generateWhiteLabelHtml(opts)
  )
  ipcMain.handle('export:exportCsv', (_e, projectId: string) => reportExporter.exportCsv(projectId))
  ipcMain.handle('export:backupDb', async () => {
    const res = await db.backupDb()
    shell.showItemInFolder(res.backupPath)
    return res
  })
  ipcMain.handle('app:openExternal', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      return shell.openExternal(url)
    }
    return false
  })
}
