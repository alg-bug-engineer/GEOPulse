import {registerArticleReader} from './read-article'
import {editorial} from '../../../../shared/metrics/editorial.js'
import { tracedRequest } from '../traced-request'
import { registerDiscovery } from './discovery'
import { createScheduler } from '../capture/schedule'
import { DesktopCloud } from '../cloud/client'
import { HostedJobs } from '../system/hosted'
import type { HostedCommand } from '../../hosted-types'
import type { CloudCommand } from '../../cloud-types'
import { app, dialog, ipcMain, powerMonitor, shell } from 'electron'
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
}): () => boolean {
  const { db, systemService, llmRouter, patrolEngine, reportExporter } = deps
  const cloud = new DesktopCloud(db)
  const hosted = new HostedJobs(db, cloud)
  let requests = 0
  async function track<T>(job: Promise<T>) {
    requests++
    try { return await job } finally { requests-- }
  }
  ipcMain.handle('hosted:invoke', (_e, cmd: HostedCommand) => track(hosted.invoke(cmd)))
  app.prependOnceListener('before-quit', () => cloud.close())
  const allowed = new Set<CloudCommand['type']>([
    'state','refresh','code','login','browser','exchange','logout','bind','unbind',
    'upload','retry','discard','resolve','deleteRun','workspace','exportFrozen'
  ])
  ipcMain.handle('cloud:invoke', (_e, cmd: CloudCommand) => {
    if (!allowed.has(cmd?.type)) throw Error('未知的云空间操作')
    return track(cloud.invoke(cmd))
  })

  registerDiscovery(db)
  registerArticleReader(db)
  const scheduler = createScheduler(db, patrolEngine)
  powerMonitor.on('resume', scheduler.wake)
  app.once('before-quit', () => {
    powerMonitor.off('resume', scheduler.wake)
    scheduler.stop()
  })
  ipcMain.handle('schedule:resolve', (_, id, dueAt, run) => scheduler.resolve(id, dueAt, run === true))
  ipcMain.handle('schedule:get', (_, id) => scheduler.get(id))
  ipcMain.handle('schedule:set', (_, id, plan) => scheduler.set(id, plan))
  ipcMain.handle('prompts:guides', async () => {
    const response = await tracedRequest(db, {provider:'BrandCiteLab',kind:'行业指南'}, 'https://brandcitelab.com/api/question-guides', {signal: AbortSignal.timeout(5000)})
    if (!response.ok) throw Error('行业指南暂不可用')
    return response.json()
  })
  ipcMain.handle('prompts:trends', async (_, geo, days) => {
    if(geo==='CN'){
      const response=await tracedRequest(db,{provider:'百度热搜',kind:'热榜'},'https://top.baidu.com/board?tab=realtime',{signal:AbortSignal.timeout(10000)})
      const raw=(await response.text()).match(/<!--s-data:([\s\S]*?)-->/)?.[1]
      const cards=raw&&JSON.parse(raw)?.data?.cards
      const terms=cards?.[0]?.content?.map((r:{word:string})=>r.word).filter((s:unknown)=>typeof s==='string'&&s.trim()).slice(0,50)
      if(!response.ok||!terms?.length)throw Error('百度热搜暂时无法读取')
      return {terms,updated:Math.floor(Date.now()/1000)}
    }
    if (!['TW', 'HK', 'US', 'JP', 'SG'].includes(geo) || ![1, 7].includes(days)) throw Error('无效地区或周期')
    const response = await tracedRequest(db, {provider:'BrandCiteLab',kind:'热榜'}, `https://brandcitelab.com/api/trends?geo=${geo}&days=${days}`, {
      signal: AbortSignal.timeout(6000)
    })
    if (!response.ok) throw Error('热榜暂不可用')
    return response.json()
  })

  // ==================== projects ====================
  ipcMain.handle('projects:list', () => db.listProjects())
  ipcMain.handle('projects:upsert', (_e, proj: Partial<Project> & { name: string }) => db.upsertProject(proj))
  ipcMain.handle('projects:delete', (_e, id: string) => patrolEngine.deleteProject(id))
  ipcMain.handle('projects:clearHistory', (_e, id: string) => scheduler.clearHistory(id))
  ipcMain.handle('projects:exportBundle', async (_e, id: string) => {
    const bundle = db.exportProjectBundle(id)
    if (!bundle) throw new Error('未找到项目')
    const saveRes = await dialog.showSaveDialog({
      title: '导出项目数据包 (.brandcitelab.json)',
      defaultPath: `${(bundle.project as Project).name}.brandcitelab.json`,
      filters: [{ name: 'BrandCiteLab 项目包', extensions: ['json', 'geopulse'] }]
    })
    if (saveRes.canceled || !saveRes.filePath) return { ok: false, canceled: true }
    fs.writeFileSync(saveRes.filePath, JSON.stringify(bundle, null, 2), 'utf8')
    return { ok: true, filePath: saveRes.filePath }
  })
  ipcMain.handle('projects:importBundle', async () => {
    const openRes = await dialog.showOpenDialog({
      title: '导入项目数据包',
      properties: ['openFile'],
      filters: [{ name: 'BrandCiteLab 项目包', extensions: ['json', 'geopulse'] }]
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
      return track(llmRouter.generatePromptMatrix({
        project,
        industry: ctx.industry,
        persona: ctx.persona,
        sellingPoints: ctx.sellingPoints
      }))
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
  ipcMain.handle('accounts:delete', (_e, id: string) => patrolEngine.removeAccount(id))

  // ==================== patrol ====================
  ipcMain.handle('patrol:startBatch', (_e, opts: StartBatchOptions) => patrolEngine.startBatch(opts))
  ipcMain.handle('patrol:pause', () => patrolEngine.pause())
  ipcMain.handle('patrol:resume', () => patrolEngine.resume())
  ipcMain.handle('patrol:stop', () => patrolEngine.stop())
  ipcMain.handle('patrol:retryMissing', (_, batchId?: string, confirm?: boolean) => patrolEngine.retryMissing(batchId, confirm))
  ipcMain.handle('patrol:interruptions', (_, batchId: string) => patrolEngine.interruptions(batchId))
  ipcMain.handle('patrol:inspect', (_, batchId: string, taskId: string) => patrolEngine.inspect(batchId, taskId))
  ipcMain.handle('patrol:openCaptchaWindow', (_e, accountId: string) => patrolEngine.openCaptchaWindow(accountId))
  ipcMain.handle('patrol:confirmCaptchaSolved', (_e, accountId: string) => patrolEngine.confirmCaptchaSolved(accountId))
  ipcMain.handle('patrol:getProgress', () => patrolEngine.getLatestProgress())

  // ==================== vault ====================
  ipcMain.handle('vault:query', (_e, filter) => db.queryConversations(filter))
  ipcMain.handle('vault:searchFts', (_e, projectId: string, kw: string) => db.searchFts(projectId, kw))
  ipcMain.handle('vault:getDetail', (_e, convId: string) => db.getConversationDetail(convId))
  ipcMain.handle('vault:saveHumanAudit', (_e, convId: string, patch) => db.saveHumanAudit(convId, patch))
  ipcMain.handle('vault:delete', (_e, convId: string) => patrolEngine.deleteConversation(convId))
  ipcMain.handle('vault:reEvaluate', async (_e, convId: string) => {
    const conv = db.getConversationDetail(convId)
    if (!conv) throw new Error('未找到问答记录')
    if (conv.status!=='success' || conv.historicalAttempt) throw Error('请选择生效的有效回答')
    const project = db.assessmentProject(conv)
    if (!project) throw new Error('未找到项目')
    const res = await track(llmRouter.evaluateConversation(
      conv.answerMarkdown,
      conv.promptText,
      project,
      conv.citations || [], conv.id
    ))
    const updated = db.saveMachineAssessment(convId,res,conv.evidenceId)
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
  ipcMain.handle('studio:advice', (_e, request: import('../../shared-types').AdviceRequest) => {
    const project = db.getProject(request.projectId)
    if (!project || !request.batchId) throw new Error('请先选择有效的项目与轮次')
    const ids = new Set(request.ids)
    const rows = db.getSourceGaps(project.id,'ALL',request.batchId).evidence.filter(a=>ids.has(a.id))
    if (!rows.length || rows.length!==ids.size) throw new Error('检测记录已变化，请刷新后重试')
    return track(llmRouter.advice(project,rows,request))
  })
  ipcMain.handle('studio:listWorkItems', (_e, projectId: string) => db.listWorkItems(projectId))
  ipcMain.handle(
    'studio:createWorkItem',
    (_e, item: Partial<WorkItem> & { projectId: string; title: string; why: string }) => db.upsertWorkItem(item)
  )
  ipcMain.handle('studio:deleteWorkItem', (_e, workId: string) => db.deleteWorkItem(workId))
  ipcMain.handle('studio:generateFromBatch', async (_e, projectId: string, batchId?: string) => {
    const project = db.getProject(projectId)
    if (!project) throw new Error('未找到项目')
    batchId ||= db.listBatches(projectId)[0]?.id
    const gaps = db.getSourceGaps(projectId, 'ALL', batchId)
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

    return workItem
  })
  ipcMain.handle('studio:plan',async (_e,projectId:string,batchId:string,mode:string,facts:string)=>{
    const project=db.getProject(projectId)
    if(!project)throw new Error('未找到项目')
    return editorial(project,db.queryConversations({projectId,batchId:batchId||undefined}).filter(a=>a.status==='success'),mode,facts)
  })
  ipcMain.handle('studio:history',(_e,id:string,field:import('../../shared-types').DraftKey)=>db.revisions(id,field))
  ipcMain.handle('studio:restore',(_e,id:string,field:import('../../shared-types').DraftKey,version:number)=>{
    const v=db.revisions(id,field).find(r=>r.id===version)
    if(!v)throw Error('版本不存在')
    return db.updateWorkItem(id,{[field]:v.body},'采用版本 #'+version,v.basis)
  })
  const writing=new Map<string,{stop:boolean}>()
  ipcMain.handle('studio:stopWriting',(_e,workId:string)=>{
    const current=writing.get(workId)
    if(current)current.stop=true
  })
  ipcMain.handle('studio:writeCopy',async (event,workId:string,input:import('../../shared-types').CopyRequest)=>{
    if(writing.has(workId))throw Error('此任务正在写作，请等待本轮结束')
    const row=db.db.prepare('SELECT project_id FROM work_items WHERE id=?').get(workId) as {project_id:string}|undefined
    const existing=row&&db.listWorkItems(row.project_id).find(w=>w.id===workId)
    if (!existing) throw Error('未找到优化建议条目')
    const project = db.getProject(existing.projectId)
    if (!project) throw Error('未找到项目')
    const state={stop:false}
    writing.set(workId,state)
    try{
      const result=await llmRouter.writeCopy(project,existing,input,status=>{
        if(state.stop||event.sender.isDestroyed())throw Error('已停止后续调用')
        event.sender.send('studio:writing',status)
      })
      const {field,body,initial,outline,budget,insights,warnings,reviewed,report}=result
      const basis=JSON.stringify({
        主题:input.topic,渠道:input.channel,标题:input.headline,读者:input.audience,本篇主推:input.sellingPoints,配图:input.figure,
        文体:input.style,篇幅:budget.aim?budget.label+' · '+budget.min+'–'+budget.max+' 字':'',目标下限:budget.min,目标上限:budget.max,
        规范版本:result.standard.version,写作规范:result.standard.text,提纲:outline,写作要求:input.direction,参考链接:result.references.map((r:{url:string})=>r.url),参考资料:result.references,重点参考:input.anchor,摘录:input.notes,竞品资料:input.comparison,原题:input.focus,
        服务商:input.provider,模型:input.model,调用次数:result.used,相关回答:insights.evidence.questions.flatMap(q=>q.answerIds),选题线索:insights.guidance
      })
      const label=!result.complete?'分段暂存':initial===body?'AI 初稿':reviewed===budget.parts?'AI 审稿':'部分审稿'
      db.saveWritingResult(workId,field,body,initial,label+' · '+input.style,basis)
      return {warnings,count:report.count,used:result.used,complete:result.complete}
    }finally{writing.delete(workId)}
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
  const checkRules=()=>systemService.adapters.check(cloud.authenticated.bind(cloud))
  void cloud.invoke({type:'state'}).then(state=>state.account?.canSync ? checkRules() : undefined).catch(()=>{})
  ipcMain.handle('system:checkRules',checkRules)
  ipcMain.handle('system:rollbackRules',()=>systemService.adapters.rollback())
  ipcMain.handle('system:diagnostics', async ()=>{
    const dest=await dialog.showSaveDialog({title:'保存脱敏诊断',defaultPath:'BrandCiteLab-diagnostics.json'})
    if(!dest.filePath||dest.canceled)return false
    fs.writeFileSync(dest.filePath,JSON.stringify(systemService.diagnostics(),null,2),{mode:0o600})
    return true
  })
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
    if(fs.statSync(openRes.filePaths[0]).size>131072)throw Error('规则包过大')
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
    const res = await track(db.backupDb())
    shell.showItemInFolder(res.backupPath)
    return res
  })
  ipcMain.handle('app:openExternal', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      return shell.openExternal(url)
    }
    return false
  })
  return () => patrolEngine.busy || writing.size > 0 || requests > 0 || cloud.syncing
}
