import { Adapters } from '../system/adapters'
import { randomUUID } from 'node:crypto'
import { readableTitle } from '../../../../shared/metrics/coverage.js'
import { availableParallelism, totalmem } from 'node:os'
import { BrowserWindow, Notification, session } from 'electron'
import defaultRules from '../../../../shared/adapters/default-rules.json'
import { createDoubaoSseParser, doubaoSearch } from '../../../../shared/adapters/doubao-sse-parser.js'
import { dedupeCitations, normalizeCitationUrl } from '../../../../shared/parsers/citation-normalizer.js'
import { classifyCitation } from '../../../../shared/parsers/channel-classifier.js'
import { heuristicEvaluateAnswer, isProgressOnly } from '../../../../shared/metrics/four-dim-scorer.js'
import type { VaultDatabase } from '../db/database'
import type { LlmRouter } from '../llm/llm-router'
import {
  buildFetchSseObserverScript,
  buildPromptRunnerScript,
  buildSessionInspectScript,
  submitPromptScript,
  collectAnswerScript,
  type PageAdapterRule
} from './page-scripts'
import type {
  Account,
  CitationItem,
  PatrolProgressEvent,
  PatrolInterruption,
  PlatformKey,
  Project,
  PromptItem,
  StartBatchOptions
} from '../../shared-types'

const CHROME_MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const WORKER_ROTATE_LIMIT = 25
function diskFull(error: unknown) {
  const code = (error as {code?: string})?.code
  return /SQLITE_FULL|ENOSPC|disk is full|no space left/i.test(String(error) + ' ' + code)
}

type Rules = Record<string, PageAdapterRule & { sseUrlPatterns?: string[] }>
interface QueuedTask {
  taskId: string
  confirmUncertain?: boolean
  awaitingVerification?: boolean
  platformKey: PlatformKey
  platformLabel: string
  prompt: PromptItem
  account: Account
  status: 'pending' | 'done' | 'failed' | 'captcha' | 'uncertain'
  errorCode?: string
}

interface PageResult {
  ok: boolean
  code?: string
  error?: string
  data?: {
    answer?: string
    partialAnswer?: string
    citations?: Array<{ url: string; title: string }>
    conversationUrl?: string
    searchSummary?: string
    fetchSseBodies?: string[]
  }
}

// Only allow the original conversation on a known host in the account's own partition.
function inspectableUrl(platform: PlatformKey, raw = '') {
  const rule = defaultRules.platforms[platform]
  if (!rule || !('archivePermalinkRegex' in rule)) return ''
  try {
    const u = new URL(raw)
    const url = u.origin + u.pathname
    return new RegExp(rule.archivePermalinkRegex, 'i').test(url) ? url : ''
  } catch { return '' }
}

function extractUrlsFromRawSse(rawBody: string, pageHost: string): Array<{ url: string; title: string }> {
  const cleaned = String(rawBody || '').split('\\/').join('/')
  const matches = cleaned.match(/https?:\/\/[^\s"'<>\\)\]]+/g) || []
  const out: Array<{ url: string; title: string }> = []
  const seen = new Set<string>()
  for (const raw of matches) {
    const norm = normalizeCitationUrl(raw, pageHost)
    if (norm && !seen.has(norm.url)) {
      seen.add(norm.url)
      out.push({ url: norm.url, title: norm.domain })
    }
    if (out.length >= 120) break
  }
  return out
}

// Only retain bounded event data. Ignore ordinary JSON responses and sensitive lines.
export function streamExcerpt(bodies: string[]): string {
  for (const body of [...bodies].reverse()) {
    const events = body.slice(0, 256000).split(/\r?\n/)
      .filter(line => /^data:\s*[{[]/.test(line) &&
        !/authorization|bearer\s|cookie|token|password|api[_-]?key|signature|session[_-]?id|sk-[\w-]{12,}/i.test(line))
    if (events.length) return events.join('\n').slice(0, 8192)
  }
  return ''
}

export class PatrolEngine {
  private readonly db: VaultDatabase
  private readonly llmRouter: LlmRouter
  private readonly emitProgress: (ev: PatrolProgressEvent) => void

  private activeBatchId: string | null = null
  private activeProjectId: string | null = null
  private activeTasks: QueuedTask[] = []
  private paused = false
  private storageInterrupted = false
  private aborted = false
  private running = false
  private autoAnalyze = true
  private analysisTarget?: StartBatchOptions['analysisTarget']
  private useNewChat = true
  private activeRules: Rules = {}
  private activeProject: Project | null = null
  private shuttingDown = false
  private readonly reusableWorkers = new Set<string>()

  private readonly workerWindows = new Map<string, BrowserWindow>()
  private concurrency = 1
  private readonly loginWindows = new Map<string, BrowserWindow>()
  private readonly accountCompletedCounts = new Map<string, number>()

  constructor(db: VaultDatabase, llmRouter: LlmRouter, emitProgress: (ev: PatrolProgressEvent) => void) {
    this.db = db
    this.llmRouter = llmRouter
    this.emitProgress = emitProgress
  }

  private getRules(): Rules {
    return new Adapters(this.db).rules()
  }

  private removingAccounts = new Set<string>()

  async removeAccount(id: string) {
    const account=this.db.getAccount(id)
    if (!account) throw Error('账号已移除')
    if (this.removingAccounts.has(id) || (this.busy && this.activeTasks.some(t=>t.account.id===id))) {
      throw Error('该账号有任务正在执行，请先结束当前巡检')
    }
    if (!account.partitionId.startsWith('persist:') || account.partitionId.length <= 8) throw Error('账号分区无效')
    this.removingAccounts.add(id)
    try {
      this.db.updateAccountStatus(id,'need_login')
      const partition=session.fromPartition(account.partitionId)
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed() && win.webContents.session===partition) win.destroy()
      }
      this.workerWindows.delete(id)
      this.loginWindows.delete(id)
      await partition.closeAllConnections()
      await partition.clearStorageData()
      await partition.clearCache()
      await partition.clearAuthCache()
      this.accountCompletedCounts.delete(id)
      this.reusableWorkers.delete(id)
      return this.db.deleteAccount(id)
    } finally { this.removingAccounts.delete(id) }
  }

  private targetMatches() {
    const expected = this.analysisTarget
    if (!expected) return false
    const current = this.llmRouter.getConfig()
    const selected = current.providers.find(p => p.id === current.selectedProviderId)
    return current.selectedHasKey && selected?.id === expected.providerId &&
      selected.selectedModel === expected.model && selected.baseUrl === expected.baseUrl
  }

  private async configurePartitionProxy(account: Account): Promise<void> {
    const ses = session.fromPartition(account.partitionId)
    if (account.proxyUrl) {
      await ses.setProxy({ proxyRules: account.proxyUrl })
    } else {
      await ses.setProxy({ mode: 'direct' })
    }
  }

  initDefaultAccounts(): Account[] {
    const existing = this.db.listAccounts()
    const defaults: Array<{ platform: PlatformKey; displayName: string }> = [
      { platform: 'doubao', displayName: '豆包-主力账号' },
      { platform: 'deepseek', displayName: 'DeepSeek-主力账号' },
      { platform: 'yuanbao', displayName: '腾讯元宝-主力账号' },
      { platform: 'kimi', displayName: 'Kimi-主力账号' },
      { platform: 'chatgpt', displayName: 'ChatGPT-主力账号' }
    ]
    for (const def of defaults) {
      if (!existing.some((a) => a.platform === def.platform)) {
        this.db.createAccount(def)
      }
    }
    return this.db.listAccounts()
  }

  async openLoginWindow(accountId: string) {
    const acc = this.db.getAccount(accountId)
    if (!acc || this.removingAccounts.has(accountId)) throw new Error('未找到可用账号配置')
    const rule = this.getRules()[acc.platform]
    if (!rule) throw new Error(`不支持的平台: ${acc.platform}`)

    const existing = this.loginWindows.get(accountId)
    if (existing && !existing.isDestroyed()) {
      existing.show()
      existing.focus()
      return { ok: true, status: 'open' }
    }

    await this.configurePartitionProxy(acc)
    if(this.removingAccounts.has(accountId)||!this.db.getAccount(accountId))throw Error('账号已移除')
    const win = new BrowserWindow({
      width: 1080,
      height: 760,
      title: `平台登录 — ${acc.displayName}`,
      webPreferences: {
        partition: acc.partitionId,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    this.loginWindows.set(accountId, win)
    const loginUrl = acc.platform === 'chatgpt' ? 'https://chatgpt.com/auth/login' : rule.url
    win.loadURL(loginUrl, { userAgent: CHROME_MAC_UA }).catch(() => {})

    await new Promise<void>((resolve) => win.once('closed', resolve))
    this.loginWindows.delete(accountId)
    if (!this.db.db.open || this.removingAccounts.has(accountId)) return { ok: false, status: 'unknown' }
    const accounts = await this.checkSessions([accountId])
    return { ok: true, status: accounts.find(a => a.id === accountId)?.status || 'unknown' }
  }

  async checkSessions(accountIds?: string[]): Promise<Account[]> {
    const accounts = this.db.listAccounts().filter((a) => !accountIds || accountIds.includes(a.id))
    const rules = this.getRules()

    for (const acc of accounts) {
      const rule = rules[acc.platform]
      if (!rule || this.removingAccounts.has(acc.id)) continue
      let probeWin: BrowserWindow | null = null
      try {
        await this.configurePartitionProxy(acc)
        if(this.removingAccounts.has(acc.id)||!this.db.getAccount(acc.id))continue
        probeWin = new BrowserWindow({
          show: false,
          width: 1180,
          height: 800,
          webPreferences: {
            partition: acc.partitionId,
            backgroundThrottling: false,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        })
        await this.safeLoadUrl(probeWin, rule.url, 15000)
        await this.sleep(1200)
        const origin = new URL(rule.url).origin
        const inspect = buildSessionInspectScript(origin)
        let status = await probeWin.webContents.executeJavaScript(inspect)
        for (let retry = 0; retry < 3 && (status === 'unknown' || status === 'composer'); retry++) {
          await this.sleep(800)
          status = await probeWin.webContents.executeJavaScript(inspect)
        }
        if (status === 'ready') {
          this.db.updateAccountStatus(acc.id, 'ready')
        } else if (status === 'login' || status === 'guest') {
          this.db.updateAccountStatus(acc.id, 'need_login')
        } else {
          if (acc.platform === 'chatgpt') {
            this.db.updateAccountStatus(acc.id, 'unknown')
            continue
          }
          const cookies = await session.fromPartition(acc.partitionId).cookies.get({ domain: rule.host })
          const hasAuthCookie = cookies.some(
            (c) => /(session|token|uid|sid|auth|login|ticket|passport|user|jwt)/i.test(c.name) && c.value.length > 6
          )
          this.db.updateAccountStatus(acc.id, hasAuthCookie ? 'ready' : 'need_login')
        }
      } catch {
        this.db.updateAccountStatus(acc.id, 'unknown')
      } finally {
        if (probeWin && !probeWin.isDestroyed()) probeWin.destroy()
      }
    }

    return this.db.listAccounts()
  }

  deleteProject(id: string) {
    const active = this.activeProjectId === id
    if (active && (this.running || (this.paused && !this.aborted))) {
      throw Error('该项目正在检测或暂停中，请先到「采集任务」中止检测')
    }
    const result = this.db.deleteProject(id)
    if (active) {
      this.activeProjectId = null
      this.activeBatchId = null
      this.activeTasks = []
    }
    return result
  }

  getLatestProgress(): PatrolProgressEvent | null {
    if (!this.activeBatchId || !this.activeProjectId) return null
    return this.buildProgressEvent()
  }

  get busy(): boolean {
    return this.shuttingDown || this.running || (this.paused && !this.aborted)
  }

  deleteConversation(id: string) {
    const taskId = this.activeBatchId && this.db.db.prepare(`
      SELECT t.id FROM patrol_tasks t JOIN patrol_attempts a ON a.id=t.active_attempt_id
      WHERE t.batch_id=? AND a.conversation_id=?`).pluck().get(this.activeBatchId, id)
    const result = this.db.deleteConversation(id)
    // The model may still be running after the answer has been committed.
    // Keep the queue in sync so its final progress cannot undo the deletion.
    const task = this.activeTasks.find(t => t.taskId === taskId)
    if (task) {
      task.status = 'failed'
      task.errorCode = 'DELETED'
      this.emitProgress(this.buildProgressEvent())
    }
    return result
  }

  clearHistory(projectId: string) {
    if (this.activeProjectId === projectId) {
      this.stop()
      this.activeBatchId = null
      this.activeProjectId = null
      this.activeTasks = []
      this.activeProject = null
    }
    return this.db.clearProjectHistory(projectId)
  }

  async startBatch(opts: StartBatchOptions): Promise<PatrolProgressEvent> {
    if (this.busy) throw Error('已有检测任务正在后台运行，请等待当前任务结束或中止')
    return this.runPrepared(this.prepareBatch(opts, false), 'new')
  }

  // The scheduler calls this inside the same transaction as its occurrence row.
  // No browser, timer or model work starts before the transaction commits.
  prepareBatch(opts: StartBatchOptions, queued = true): string {
    const project = this.db.getProject(opts.projectId)
    if (!project) throw new Error('未找到目标项目')

    let prompts = this.db.listPrompts(opts.projectId).filter((p) => p.enabled)
    if (opts.promptScope === 'fixed') {
      if (!opts.sample?.length) throw Error('未选择固定问题')
      const enabled = new Map(prompts.map(p => [p.id,p]))
      prompts = opts.sample.map(({id,text}) => {
        const p = enabled.get(id)
        if (!p || p.text !== text) throw Error('固定问题已修改、删除或停用，请重新选择检测范围')
        return p
      })
    }
    // Query results are newest first. Never let a positive on one platform hide another.
    const previous = new Map<string, boolean>()
    if (opts.promptScope === 'only_unrecommended') {
      for (const row of this.db.queryConversations({ projectId: opts.projectId })) {
        const key = JSON.stringify([row.platformKey, row.promptId, row.promptText])
        if (!previous.has(key)) previous.set(key, row.status === 'success' && row.recommended && !row.misidentified)
      }
    }
    if (prompts.length === 0) {
      throw new Error('当前项目没有已启用的测试问题，请先在「测试问题库」启用或添加问题')
    }

    const accounts = this.db.listAccounts()
    const rules = this.getRules()
    const tasks: Array<Omit<QueuedTask, "taskId"> & { slot: number }> = []

    for (const pKey of new Set(opts.platforms)) {
      const platAccounts = accounts.filter((a) => a.platform === pKey && a.status === 'ready' && !this.removingAccounts.has(a.id))
      const rule = rules[pKey]
      if (!rule || !platAccounts.length) throw Error(`${rule?.name || pKey} 尚未登录，请在「平台账号」完成登录`)
      prompts.forEach((prompt, idx) => {
        if (previous.get(JSON.stringify([pKey, prompt.id, prompt.text]))) return
        const account = platAccounts[idx % platAccounts.length]
        tasks.push({
          slot: idx,
          platformKey: pKey,
          platformLabel: rule.name,
          prompt,
          account,
          status: 'pending'
        })
      })
    }

    if (!tasks.length && previous.size && opts.platforms.length) throw Error('所选平台的启用问题均已获推荐，无需复测')
    if (tasks.length === 0) {
      throw new Error('所选平台尚未配置可用账号沙箱，请先前往「平台账号」新增并登录账号')
    }

    return this.db.db.transaction(() => {
      const { batch } = this.db.patrol.create(project, {...opts, useNewChat: opts.useNewChat !== false}, tasks, rules)
      if (queued) this.db.updateBatch(batch.id, {status: 'queued'})
      return batch.id
    })()
  }

  runPrepared(batchId: string, mode: 'new' | 'queued' | 'retry' = 'queued', confirmUncertain = false): PatrolProgressEvent {
    if (this.busy) throw Error('请等待正在执行的巡检结束，或先中止该批次')
    const saved = this.db.patrol.load(batchId)
    if (!saved) throw Error('该批次没有可恢复的任务记录')
    const {project, options: opts, rules} = saved
    const batch = this.db.listBatches(project.id).find(b => b.id === batchId)
    const retry = mode === 'retry'
    if (!batch || (retry ? !['paused','partial'].includes(batch.status) : batch.status !== (mode === 'queued' ? 'queued' : 'running'))) {
      throw Error('批次状态已改变，请刷新后重试')
    }
    const tasks = saved.tasks.map((t): QueuedTask => {
      const account = this.db.getAccount(t.accountId)
      const willRun = t.status !== 'done' && (t.status !== 'uncertain' || confirmUncertain)
      if (willRun && (!account || this.removingAccounts.has(t.accountId) || account.platform !== t.platformKey || account.status !== 'ready')) {
        throw Error(`${t.platformLabel} 原账号未就绪，请先在「平台账号」完成登录并检测状态`)
      }
      // Finished or blocked tasks only contribute to progress, even if an account was removed.
      return {...t, account: account ?? {id:t.accountId, minDelayMs:0, maxDelayMs:0} as Account,
        status: willRun ? 'pending' : t.status, confirmUncertain: t.status === 'uncertain' && confirmUncertain}
    })
    if (!tasks.some(t => t.status === 'pending')) {
      throw Error(tasks.some(t => t.status === 'uncertain') ? '提交结果待确认，请先核对原会话' : '没有待补采任务')
    }
    this.activeBatchId = batchId
    this.activeProjectId = project.id
    this.activeProject = project
    this.activeRules = rules
    this.reusableWorkers.clear()
    this.useNewChat = opts.useNewChat !== false
    const auto = Math.max(1, Math.min(4, Math.floor(totalmem() / 2 ** 32), Math.floor(availableParallelism() / 2)))
    this.concurrency = Math.max(1, Math.min(6, Math.floor(opts.concurrency || auto), new Set(tasks.map(t => t.platformKey)).size))
    this.activeTasks = tasks
    this.autoAnalyze = opts.autoAnalyze
    this.analysisTarget = opts.analysisTarget
    this.storageInterrupted = false
    this.paused = false
    this.aborted = false
    this.running = true
    this.db.updateBatch(batchId, {status:'running', finishedAt:null})
    this.emitWithLog('info', `${retry ? '恢复' : '启动'}第 ${batch.cycleNumber} 轮巡检，待采 ${tasks.filter(t => t.status === 'pending').length} 题，同时运行至多 ${this.concurrency} 个平台`)
    void this.runQueueLoop(project)
    return this.buildProgressEvent()
  }

  interruptions(batchId: string): PatrolInterruption[] {
    return (this.db.patrol.load(batchId)?.tasks || []).filter(t => ['captcha','uncertain'].includes(t.status)).map(t => ({
      taskId:t.taskId, platform:t.platformLabel, prompt:t.prompt.text,
      code:t.status === 'uncertain' ? 'SUBMISSION_UNCONFIRMED' : t.errorCode || 'CAPTCHA_REQUIRED',
      canInspect:Boolean(inspectableUrl(t.platformKey, t.conversationUrl))
    }))
  }

  async inspect(batchId: string, taskId: string) {
    const task = this.db.patrol.load(batchId)?.tasks.find(t => t.taskId === taskId && t.status === 'uncertain')
    const url = task && inspectableUrl(task.platformKey, task.conversationUrl)
    const account = task && this.db.getAccount(task.accountId)
    if (!url || !account || account.platform !== task?.platformKey) throw Error('原账号或会话地址不可用，请在平台历史记录中核对')
    await this.configurePartitionProxy(account)
    const win = new BrowserWindow({width:1080,height:760,title:'核对原会话',
      webPreferences:{partition:account.partitionId,contextIsolation:true,nodeIntegration:false,sandbox:true}})
    await win.loadURL(url, { userAgent: CHROME_MAC_UA })
  }

  pause(): PatrolProgressEvent | null {
    if (!this.running || this.aborted) return this.getLatestProgress()
    this.paused = true
    if (this.activeBatchId) {
      this.db.updateBatch(this.activeBatchId, { status: 'paused' })
    }
    this.emitWithLog('warn', '已暂停后台采集队列，已完成结果均已本地落库')
    return this.getLatestProgress()
  }

  stop(): PatrolProgressEvent | null {
    if (!this.busy) return this.getLatestProgress()
    this.aborted = true
    this.running = false
    this.paused = true
    if (this.activeBatchId) {
      const doneCount = this.activeTasks.filter((t) => t.status === 'done').length
      const failCount = this.activeTasks.filter((t) => t.status === 'failed').length
      this.db.updateBatch(this.activeBatchId, {
        status: 'aborted',
        completedTasks: doneCount,
        failedTasks: failCount,
        finishedAt: new Date().toISOString()
      })
    }
    for (const win of this.workerWindows.values()) if (!win.isDestroyed()) win.destroy()
    this.workerWindows.clear()
    this.emitWithLog('warn', '已手动中止当前采集批次')
    return this.getLatestProgress()
  }

  private pauseForStorage(error: unknown) {
    this.storageInterrupted = true
    this.paused = true
    const message = diskFull(error)
      ? '本机磁盘空间不足，已暂停巡检。请释放空间后恢复，提交状态不明的题目会保留待核对。'
      : '保存检测结果失败，请检查本地存储后恢复'
    this.emitWithLog('err', message)
    return message
  }

  private reconcileStorage(batchId: string) {
    if (!this.storageInterrupted) return
    // Never reconcile while another platform might still commit an answer.
    // A previously confirmed resend can itself be interrupted, so its old
    // confirmation must not carry over to the new attempt.
    this.db.patrol.recoverAttempts(batchId)
    const tasks = this.db.patrol.load(batchId)?.tasks
    if (!tasks) throw Error('批次已删除')
    const saved = new Map(tasks.map(t => [t.taskId, t]))
    for (const task of this.activeTasks) {
      const row = saved.get(task.taskId)
      if (row?.status === 'uncertain' || row?.status === 'done') {
        task.status = row.status
        task.errorCode = row.errorCode
        task.confirmUncertain = false
      }
    }
    this.storageInterrupted = false
  }

  resume(): PatrolProgressEvent | null {
    if (this.aborted || !this.paused || this.activeTasks.some(t => t.awaitingVerification)) return this.getLatestProgress()
    if (!this.activeBatchId || !this.activeProjectId) return null
    const project = this.activeProject
    if (!project) return null
    if (this.running && this.storageInterrupted) throw Error('正在等待其他平台保存，请稍后再恢复')
    try {
      // Writing the interruption marker itself may have failed while full.
      // Retry it before enabling any worker or clearing the pause.
      this.reconcileStorage(this.activeBatchId)
      this.db.updateBatch(this.activeBatchId, { status: 'running' })
    } catch (error) {
      throw Error(this.pauseForStorage(error))
    }
    this.paused = false
    if (this.running) {
      this.emitWithLog('info', '已恢复检测')
      return this.getLatestProgress()
    }
    this.running = true
    this.emitWithLog('info', '已恢复后台采集队列')
    void this.runQueueLoop(project)
    return this.getLatestProgress()
  }

  retryMissing(batchId = this.activeBatchId, confirmUncertain = false): PatrolProgressEvent | null {
    if (!batchId) return null
    return this.runPrepared(batchId, 'retry', confirmUncertain === true)
  }

  openCaptchaWindow(accountId: string): { ok: boolean } {
    const win = this.workerWindows.get(accountId)
    if (win && !win.isDestroyed()) {
      win.show()
      win.center()
      win.focus()
      return { ok: true }
    }
    return { ok: false }
  }

  confirmCaptchaSolved(accountId: string): PatrolProgressEvent | null {
    if (this.aborted || !this.paused || !this.activeTasks.some(t => t.account.id === accountId && t.awaitingVerification)) {
      return this.getLatestProgress()
    }
    const win = this.workerWindows.get(accountId)
    if (win && !win.isDestroyed()) {
      win.hide()
    }
    this.db.updateAccountStatus(accountId, 'ready')
    for (const t of this.activeTasks) {
      if (t.account.id === accountId && t.awaitingVerification) {
        t.awaitingVerification = false
        if (t.status === 'captcha') t.status = 'pending'
      }
    }
    this.emitWithLog('ok', '已完成安全验证，窗口已回归后台继续采集')
    return this.resume()
  }

  destroyAllWorkers(): void {
    this.shuttingDown = true
    this.aborted = true
    this.paused = true
    this.running = false
    for (const win of this.workerWindows.values()) {
      if (!win.isDestroyed()) win.destroy()
    }
    this.workerWindows.clear()
    for (const win of this.loginWindows.values()) {
      if (!win.isDestroyed()) win.destroy()
    }
    this.loginWindows.clear()
  }

  private async getOrCreateWorker(account: Account, batchId: string): Promise<BrowserWindow> {
    const doneCount = this.accountCompletedCounts.get(account.id) || 0
    const existing = this.workerWindows.get(account.id)
    if (existing && !existing.isDestroyed()) {
      if (doneCount > 0 && doneCount % WORKER_ROTATE_LIMIT === 0) {
        existing.destroy()
        this.workerWindows.delete(account.id)
      } else {
        return existing
      }
    }

    await this.configurePartitionProxy(account)
    if (this.aborted || batchId !== this.activeBatchId) throw Error('采集已停止')
    this.reusableWorkers.delete(account.id)
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 860,
      title: `BrandCiteLab 后台采集 — ${account.displayName}`,
      webPreferences: {
        partition: account.partitionId,
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    this.workerWindows.set(account.id, win)
    return win
  }

  private persistFailedTask(project: Project, task: QueuedTask, attemptId:string, code: string, reason: string, url: string, partial = ''): string {
    const convId = `conv_fail_${task.platformKey}_${randomUUID()}`
    this.db.saveConversationResult(
      {
        id: convId,
        projectId: project.id,
        batchId: this.activeBatchId!,
        promptId: task.prompt.id,
        accountId: task.account.id,
        platform: task.platformLabel,
        platformKey: task.platformKey,
        stage: task.prompt.stage,
        promptText: task.prompt.text,
        status: code === 'RESPONSE_TIMEOUT' ? 'timeout' : 'failed',
        errorCode: code,
        captureMethod: 'failed',
        conversationUrl: url,
        answerMarkdown: partial,
        thinkingText: '',
        fanoutQueries: [],
        rawSseExcerpt: '',
        mentioned: false,
        recommended: false,
        misidentified: false,
        citedBrand: false,
        recommendRank: 0,
        competitorsFound: [],
        lossReason: reason,
        entityTags: { positive: [], negative: [] },
        humanAudited: false,
        auditNote: '',
        capturedAt: new Date().toISOString()
      },
      [], attemptId
    )
    return convId
  }

  private async runQueueLoop(project: Project): Promise<void> {
    const batchId = this.activeBatchId!
    const active = () => !this.aborted && this.activeBatchId === batchId && this.db.db.open &&
      !!this.db.db.prepare("SELECT 1 FROM batches WHERE id=? AND status IN ('running','paused')").get(batchId)
    const rules = this.activeRules
    const platforms = [...new Set(this.activeTasks.map(t => t.platformKey))]
    const runPlatform = async (key: string) => {
      const tasks = this.activeTasks.filter(t => t.platformKey === key)
      for (const [idx, task] of tasks.entries()) {
        if (this.paused || this.aborted) break
        if (task.status !== 'pending') continue

        const rule = rules[task.platformKey]
        if (!active()) break
        const attemptId = this.db.patrol.begin(task.taskId, task.confirmUncertain)
        task.errorCode = undefined
        const finish = this.db.archive.begin(
          {project:project.id, batch:this.activeBatchId!, provider:task.platformLabel, kind:'网页问答'},
          {attemptId, prompt:task.prompt, accountId:task.account.id, platform:task.platformKey, autoAnalyze:this.autoAnalyze}
        )
        let capture: {collect: () => Promise<string[]>} | undefined
        let observed: Record<string,unknown> = {}
        let submitted = false
        let detachNavigation: (() => void) | undefined
        let conversationUrl = ''
        try {
          if (!rule) throw Error('平台规则不存在')
          this.emitWithLog('info', `[${task.platformLabel}] 正在提问 · ${task.prompt.text.slice(0, 40)}`)
          const win = await this.getOrCreateWorker(task.account, batchId)
          if (!active()) break
          const ssePatterns = rule.sseUrlPatterns || []
          const newChat = this.useNewChat || !this.reusableWorkers.has(task.account.id)
          this.reusableWorkers.delete(task.account.id)
          if (newChat) {
            await this.safeLoadUrl(win, rule.url, 18000)
            await this.sleep(1000)
          }
          if (!active()) break
          const web = win.webContents
          let execResult: PageResult = await web.executeJavaScript(
            buildPromptRunnerScript(rule, task.prompt.text, newChat)
          )
          if (!active()) break
          if (execResult.ok) {
            capture = this.attachCdpSseCapture(win, ssePatterns)
            await web.executeJavaScript(buildFetchSseObserverScript(ssePatterns)).catch(() => {})
            if (!active() || this.storageInterrupted) break
            this.db.patrol.submitting(attemptId)
            submitted = true
            execResult = await web.executeJavaScript(submitPromptScript)
            if (!active()) break
            if (execResult.ok) {
              conversationUrl = inspectableUrl(task.platformKey, web.getURL())
              this.db.patrol.sent(attemptId, conversationUrl)
              const navigation = (_event: Electron.Event, url: string) => {
                const next = inspectableUrl(task.platformKey, url)
                if (active() && next && next !== conversationUrl) {
                  conversationUrl = next
                  try {
                    this.db.patrol.sent(attemptId, next)
                  } catch (error) {
                    this.pauseForStorage(error)
                  }
                }
              }
              web.on('did-navigate-in-page', navigation)
              detachNavigation = () => web.off('did-navigate-in-page', navigation)
              execResult = await web.executeJavaScript(collectAnswerScript)
              detachNavigation()
              detachNavigation = undefined
            } else {
              // The page's submit guard refused before clicking or pressing Enter.
              submitted = false
            }
          }
          const cdpBodies = capture ? await capture.collect() : []
          capture = undefined
          if (!active()) break
          observed = {page:execResult, cdpBodies}
          const allSseBodies = [...cdpBodies, ...(execResult.data?.fetchSseBodies || [])].filter(Boolean)

          const partial = execResult.data?.answer || execResult.data?.partialAnswer || ''
          if ((execResult.ok && !partial.trim()) || isProgressOnly(partial)) {
            execResult = {ok:false, code:'INCOMPLETE_ANSWER', error:'未收到最终回答，请重新检测'}
          }
          if (!execResult.ok) {
            if (execResult.code === 'CAPTCHA_REQUIRED' || execResult.code === 'LOGIN_REQUIRED') {
              this.db.patrol.block(attemptId, execResult.code, submitted)
              finish(submitted ? '提交待确认' : '待验证', observed)
              task.status = submitted ? 'uncertain' : 'captcha'
              task.errorCode = execResult.code
              this.db.updateAccountStatus(task.account.id, execResult.code === 'LOGIN_REQUIRED' ? 'need_login' : 'captcha_required')
              task.awaitingVerification = true
              this.paused = true
              this.db.updateBatch(batchId, {status:'paused'})
              this.emitWithLog('warn', submitted ? `[${task.platformLabel}] 提交后被拦截，请核对原会话` :
                `[${task.platformLabel}] ${execResult.code === 'LOGIN_REQUIRED' ? '需要登录' : '需要安全验证'}，等待前台接管`)
              if (Notification.isSupported()) {
                new Notification({
                  title: `BrandCiteLab — ${task.platformLabel} 待验证`,
                  body: `账号「${task.account.displayName}」需要人工完成安全验证后继续采集`
                }).show()
              }
              break
            }
            task.errorCode = execResult.code || 'CAPTURE_FAILED'
            const failedId = this.persistFailedTask(
              project, task, attemptId, task.errorCode, execResult.error || '采集失败',
              conversationUrl || rule.url, partial
            )
            task.status = 'failed'
            finish('失败', observed, failedId)
            this.emitWithLog('err', `[${task.platformLabel}] 采集失败：${execResult.error || '未知错误'}`)
            continue
          }

          const domAnswer = execResult.data?.answer || ''
          const convUrl = execResult.data?.conversationUrl || rule.url
          let pageHost = ''
          try {
            pageHost = new URL(convUrl).hostname
          } catch {
            pageHost = rule.host
          }

          let searchSummary = execResult.data?.searchSummary || ''
          let sseAnswer = ''
          let sseThinking = ''
          let sseFanout: string[] = []
          let sseRetrievedUrls: Array<{ url: string; title: string }> = []

          if (task.platformKey === 'doubao' && allSseBodies.length > 0) {
            for (let bi = allSseBodies.length - 1; bi >= 0; bi--) {
              const parser = createDoubaoSseParser()
              const parsed = parser.parseFullSseBody(allSseBodies[bi])
              if (parsed?.answerText) {
                sseAnswer = parsed.answerText
                sseThinking = parsed.thinkingText || ''
                sseFanout = parsed.fanoutQueries || []
                sseRetrievedUrls = parsed.retrievedUrls || []
                break
              }
            }
            const search = doubaoSearch(allSseBodies)
            searchSummary ||= search.summary
            sseFanout = [...new Set([...search.queries, ...sseFanout])]
            sseRetrievedUrls = [...search.sources, ...sseRetrievedUrls]
          } else if (allSseBodies.length > 0) {
            sseRetrievedUrls = extractUrlsFromRawSse(allSseBodies.join('\n'), pageHost)
          }

          // A stale/background fetch can be longer than this turn. Only use a stream
          // when its text agrees with the reply tied to the submitted question.
          const readable = (value: string) => value.replace(/[\s*#_`~-]/g, '')
          const finalAnswer = sseAnswer && readable(sseAnswer) === readable(domAnswer) ? sseAnswer : domAnswer
          const captureMethod = sseAnswer || sseFanout.length || sseRetrievedUrls.length ? 'sse+dom_merged' : 'dom_markdown'

          const domCites = dedupeCitations(execResult.data?.citations || [], pageHost)
          if (task.platformKey === 'doubao') {
            const titles = new Map(dedupeCitations(sseRetrievedUrls,pageHost).map(c=>[c.url,c.title]))
            for (const c of domCites) {
              const title = titles.get(c.url)
              if (!readableTitle(c.title) && readableTitle(title)) c.title = title
            }
          }
          const retrievedOnly = dedupeCitations(
            sseRetrievedUrls.map((u) => ({ ...u, citeType: 'retrieved_only' })),
            pageHost
          ).filter((r: { url: string }) => !domCites.some((d: { url: string }) => d.url === r.url))

          const allNormalized = [...domCites, ...retrievedOnly]
          const convId = `conv_${task.platformKey}_${randomUUID()}`

          const citationRows: Omit<CitationItem, 'id'>[] = allNormalized.map((item) => {
            const cls = classifyCitation(item.url, project.ownedDomains)
            const brandTerms = [project.name, ...(project.aliases || [])].filter(Boolean)
            const mentionsBrand =
              cls.isOwned ||
              brandTerms.some((b) => item.title.toLowerCase().includes(b.toLowerCase()))
            return {
              conversationId: convId,
              projectId: project.id,
              platform: task.platformLabel,
              citeType: item.citeType,
              title: item.title,
              url: item.url,
              domain: cls.domain,
              channelCategory: cls.channelCategory,
              contentFormat: cls.contentFormat,
              mentionsBrand,
              mentionsComp: (project.competitors || []).filter((cp) =>
                item.title.toLowerCase().includes(cp.toLowerCase())
              )
            }
          })

          const evalResult = heuristicEvaluateAnswer(finalAnswer, project, citationRows)
          const stored = this.db.saveConversationResult(
            {
              id: convId,
              projectId: project.id,
              batchId: this.activeBatchId!,
              promptId: task.prompt.id,
              accountId: task.account.id,
              platform: task.platformLabel,
              platformKey: task.platformKey,
              stage: task.prompt.stage,
              promptText: task.prompt.text,
              status: 'success',
              errorCode: null,
              captureMethod,
              conversationUrl: convUrl,
              answerMarkdown: finalAnswer,
              thinkingText: sseThinking,
              searchSummary,
              fanoutQueries: sseFanout,
              rawSseExcerpt: streamExcerpt(allSseBodies),
              assessmentSource: 'rule',
              mentioned: evalResult.mentioned,
              recommended: evalResult.recommended,
              misidentified: evalResult.misidentified,
              citedBrand: evalResult.citedBrand,
              recommendRank: evalResult.recommendRank,
              competitorsFound: evalResult.competitorsFound,
              lossReason: evalResult.lossReason,
              entityTags: evalResult.entityTags,
              humanAudited: false,
              auditNote: '',
              capturedAt: new Date().toISOString()
            },
            citationRows, attemptId
          )
          task.status = 'done'
          this.reusableWorkers.add(task.account.id)
          finish('成功', {...observed, finalAnswer, captureMethod, citationRows, sseFanout, evaluation:evalResult}, convId)
          this.accountCompletedCounts.set(
            task.account.id,
            (this.accountCompletedCounts.get(task.account.id) || 0) + 1
          )
          this.db.updateAccountStatus(task.account.id, 'ready')
          this.emitWithLog(
            'ok',
            `[${task.platformLabel}] 完成「${task.prompt.text.slice(0, 18)}…」(${captureMethod}) · 外链 ${domCites.length} 条`
          )

          if (this.autoAnalyze && active()) {
            const result = this.targetMatches()
              ? await this.llmRouter.evaluateConversation(
                  finalAnswer, task.prompt.text, project, stored.citations || citationRows, convId
                ).catch(() => ({...evalResult, fallbackReason:'模型判读失败，已保留本地规则结果'}))
              : {...evalResult, fallbackReason:'模型提供方、端点、型号或密钥状态已改变，已保留本地规则结果'}
            if (!active()) break
            if (task.status === 'done') {
              this.db.saveMachineAssessment(convId, {
                ...result, assessmentSource: result.evaluatedBy === 'llm' ? 'model' : 'rule'
              }, stored.evidenceId)
              this.emitWithLog('ok', `[${task.platformLabel}] ${result.fallbackReason ||
                (result.evaluatedBy === 'llm' ? '模型判读已保存' : '规则判读已保存')}`)
            }
          }

          const hasMorePending = tasks.slice(idx + 1).some((t) => t.status === 'pending')
          if (hasMorePending && !this.paused && !this.aborted) {
            const delay =
              task.account.minDelayMs +
              Math.floor(Math.random() * Math.max(1000, task.account.maxDelayMs - task.account.minDelayMs))
            await this.sleepInterruptible(Math.min(delay, 18000))
          }
        } catch (err) {
          if (!active()) break
          const msg = err instanceof Error ? err.message : String(err)
          if (diskFull(err)) {
            this.pauseForStorage(err)
            break
          }
          if (task.status === 'done') {
            this.emitWithLog('err', `[${task.platformLabel}] 原文已保存，后续处理失败：${msg}`)
          } else if (task.status === 'pending' && submitted) {
            this.db.patrol.block(attemptId, 'SUBMISSION_UNCONFIRMED', true)
            task.status = 'uncertain'
            finish('提交待确认', {...observed, error:msg})
            this.emitWithLog('warn', `[${task.platformLabel}] 提交结果未知，请核对原会话后决定是否补采`)
          } else if (task.status === 'pending') {
            const failedId = this.persistFailedTask(project, task, attemptId, 'WORKER_EXCEPTION', msg, rule?.url || '')
            task.status = 'failed'
            finish('异常', {...observed, error:msg}, failedId)
            this.emitWithLog('err', `[${task.platformLabel}] 异常：${msg}`)
          }
        } finally {
          detachNavigation?.()
          if (capture) await capture.collect().catch(() => [])
        }
      }
    }
    const worker = async () => {
      while (!this.paused && !this.aborted) {
        const key = platforms.shift()
        if (!key) return
        try {
          await runPlatform(key)
        } catch (error) {
          // begin(), activity journaling and error recording can also fail.
          if (active()) this.pauseForStorage(error)
          break
        }
      }
    }
    try {
      await Promise.allSettled(Array.from({ length: this.concurrency }, worker))
    } finally {
      if (!active()) {
        if (this.activeBatchId === batchId) this.running = false
        return
      }
      if (!this.paused && !this.aborted && this.activeTasks.some(t => t.status === 'pending')) {
        void this.runQueueLoop(project)
        return
      }
      this.running = false
      try {
        this.reconcileStorage(batchId)
        const hasPending = this.activeTasks.some((t) => t.status === 'pending' || t.status === 'captcha' || t.status === 'uncertain')
        const hasFailed = this.activeTasks.some((t) => t.status === 'failed')
        if (!hasPending) this.paused = false
        const finalStatus = this.aborted
          ? 'aborted'
          : this.paused
          ? 'paused'
          : hasPending || hasFailed
          ? 'partial'
          : 'completed'
        const doneCount = this.activeTasks.filter((t) => t.status === 'done').length
        const failCount = this.activeTasks.filter((t) => t.status === 'failed').length
        this.db.updateBatch(batchId, {
          status: finalStatus,
          completedTasks: doneCount,
          failedTasks: failCount,
          finishedAt:
            finalStatus === 'completed' || finalStatus === 'partial' || finalStatus === 'aborted'
              ? new Date().toISOString()
              : null
        })
      } catch (error) {
        this.pauseForStorage(error)
        return
      }
      this.emitProgress(this.buildProgressEvent())
    }
  }

  private attachCdpSseCapture(
    win: BrowserWindow,
    sseUrlPatterns: string[]
  ): {
    collect: () => Promise<string[]>
  } {
    const dbg = win.webContents.debugger
    let attachedHere = false
    const startedRequestIds = new Set<string>()
    const matchedRequestIds = new Set<string>()
    const finishedBodies: string[] = []
    const pendingReads: Array<Promise<void>> = []

    const onMessage = (_event: Electron.Event, method: string, params: Record<string, unknown>) => {
      if (method === 'Network.requestWillBeSent') {
        if (params.requestId) startedRequestIds.add(String(params.requestId))
      } else if (method === 'Network.responseReceived') {
        const res = params.response as { url?: string; mimeType?: string } | undefined
        const reqId = String(params.requestId || '')
        const url = res?.url || ''
        if (startedRequestIds.has(reqId) && (sseUrlPatterns.some((pat) => url.includes(pat)) || res?.mimeType?.includes('event-stream'))) {
          matchedRequestIds.add(reqId)
        }
      } else if (method === 'Network.loadingFinished') {
        const reqId = String(params.requestId || '')
        if (matchedRequestIds.has(reqId)) {
          const readPromise = dbg
            .sendCommand('Network.getResponseBody', { requestId: reqId })
            .then((res: { body?: string; base64Encoded?: boolean }) => {
              if (!res?.body) return
              const raw = res.base64Encoded ? Buffer.from(res.body, 'base64').toString('utf8') : res.body
              finishedBodies.push(raw)
            })
            .catch(() => {})
          pendingReads.push(readPromise)
        }
      }
    }

    try {
      if (!dbg.isAttached()) {
        dbg.attach('1.3')
        attachedHere = true
      }
      void dbg.sendCommand('Network.enable').catch(() => {})
      dbg.on('message', onMessage)
    } catch {
      // Fallback to fetch observer + DOM
    }

    return {
      collect: async () => {
        await this.sleep(300)
        await Promise.allSettled(pendingReads)
        try {
          dbg.off('message', onMessage)
          if (attachedHere && dbg.isAttached()) dbg.detach()
        } catch {
          // ignore
        }
        return finishedBodies
      }
    }
  }

  private safeLoadUrl(win: BrowserWindow, url: string, timeoutMs = 16000): Promise<void> {
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => {
        if (!win.isDestroyed()) win.webContents.stop()
        reject(Error('页面加载超时，未发送问题'))
      }, timeoutMs)
      win.loadURL(url, { userAgent: CHROME_MAC_UA })
        .then(() => resolve(), reject).finally(() => clearTimeout(timer))
    })
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms))
  }

  private async sleepInterruptible(totalMs: number): Promise<void> {
    const end = Date.now() + totalMs
    while (Date.now() < end && !this.paused && !this.aborted) {
      await this.sleep(Math.min(250, end - Date.now()))
    }
  }

  private buildProgressEvent(log?: PatrolProgressEvent['log']): PatrolProgressEvent {
    const platformProgress: PatrolProgressEvent['platformProgress'] = {}
    let captchaAccountId: string | null = null
    let captchaPlatform: string | null = null

    for (const t of this.activeTasks) {
      if (!platformProgress[t.platformKey]) {
        platformProgress[t.platformKey] = {
          platform: t.platformLabel,
          done: 0,
          failed: 0,
          total: 0,
          state: '就绪',
          detail: '队列等待中'
        }
      }
      const row = platformProgress[t.platformKey]
      row.total += 1
      if (t.status === 'done') row.done += 1
      if (t.status === 'failed') row.failed += 1
      if (t.awaitingVerification && !this.aborted) {
        captchaAccountId = t.account.id
        captchaPlatform = t.platformLabel
        row.state = t.errorCode === 'LOGIN_REQUIRED' ? '待登录' : '待验证'
        row.detail = `${row.state} · 等待前台接管`
      } else if (t.status === 'uncertain') {
        row.state = '提交待确认'
        row.detail = '请核对平台原会话后决定是否重发'
      } else if (['待验证','待登录','提交待确认'].includes(row.state)) {
        continue
      } else if (row.done === row.total) {
        row.state = '已完成'
        row.detail = '已完成全部采集与归因分析'
      } else if (row.failed > 0) {
        row.state = '有失败项'
        row.detail = `失败 ${row.failed} 题，支持一键补采`
      } else if (this.running) {
        row.state = '运行中'
        row.detail = `题间随机延迟 ${Math.round(t.account.minDelayMs / 1000)}–${Math.round(t.account.maxDelayMs / 1000)}s`
      }
    }

    const doneCount = this.activeTasks.filter((t) => t.status === 'done').length
    const failCount = this.activeTasks.filter((t) => t.status === 'failed').length
    const captchaCount = this.activeTasks.filter((t) => t.status === 'captcha').length
    const uncertainTasks = this.activeTasks.filter(t => t.status === 'uncertain').length
    const status = this.aborted
      ? 'aborted'
      : this.paused
      ? 'paused'
      : this.running
      ? 'running'
      : failCount + captchaCount + uncertainTasks > 0
      ? 'partial'
      : 'completed'

    return {
      batchId: this.activeBatchId || '',
      projectId: this.activeProjectId || '',
      status,
      totalTasks: this.activeTasks.length,
      completedTasks: doneCount,
      failedTasks: failCount,
      uncertainTasks,
      missingCount: this.activeTasks.length - doneCount,
      platformProgress,
      captchaAccountId,
      captchaPlatform,
      log
    }
  }

  private emitWithLog(level: 'info' | 'ok' | 'err' | 'warn', msg: string): void {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    this.emitProgress(this.buildProgressEvent({ time, level, msg }))
  }
}
