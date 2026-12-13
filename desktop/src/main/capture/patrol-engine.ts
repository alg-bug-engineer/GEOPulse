import { readableTitle } from '../../../../shared/metrics/coverage.js'
import { availableParallelism, totalmem } from 'node:os'
import { BrowserWindow, Notification, session } from 'electron'
import defaultRules from '../../../../shared/adapters/default-rules.json'
import { createDoubaoSseParser, doubaoSearch } from '../../../../shared/adapters/doubao-sse-parser.js'
import { dedupeCitations, normalizeCitationUrl } from '../../../../shared/parsers/citation-normalizer.js'
import { classifyCitation } from '../../../../shared/parsers/channel-classifier.js'
import { heuristicEvaluateAnswer } from '../../../../shared/metrics/four-dim-scorer.js'
import type { VaultDatabase } from '../db/database'
import type { LlmRouter } from '../llm/llm-router'
import {
  buildFetchSseObserverScript,
  buildPromptRunnerScript,
  buildSessionInspectScript,
  type PageAdapterRule
} from './page-scripts'
import type {
  Account,
  CitationItem,
  PatrolProgressEvent,
  PlatformKey,
  Project,
  PromptItem,
  StartBatchOptions
} from '../../shared-types'

const CHROME_MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const WORKER_ROTATE_LIMIT = 25

interface QueuedTask {
  platformKey: PlatformKey
  platformLabel: string
  prompt: PromptItem
  account: Account
  status: 'pending' | 'done' | 'failed' | 'captcha'
  errorCode?: string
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
  private aborted = false
  private running = false
  private autoAnalyze = true

  private readonly workerWindows = new Map<string, BrowserWindow>()
  private concurrency = 1
  private readonly loginWindows = new Map<string, BrowserWindow>()
  private readonly accountCompletedCounts = new Map<string, number>()

  constructor(db: VaultDatabase, llmRouter: LlmRouter, emitProgress: (ev: PatrolProgressEvent) => void) {
    this.db = db
    this.llmRouter = llmRouter
    this.emitProgress = emitProgress
  }

  private getRules(): Record<string, PageAdapterRule & { sseUrlPatterns?: string[] }> {
    const stored = this.db.getKv<{ platforms?: Record<string, PageAdapterRule & { sseUrlPatterns?: string[] }> } | null>(
      'adapter_rules',
      null
    )
    return stored?.platforms || (defaultRules.platforms as Record<string, PageAdapterRule & { sseUrlPatterns?: string[] }>)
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
    if (!acc) throw new Error('未找到账号配置')
    const rule = this.getRules()[acc.platform]
    if (!rule) throw new Error(`不支持的平台: ${acc.platform}`)

    const existing = this.loginWindows.get(accountId)
    if (existing && !existing.isDestroyed()) {
      existing.show()
      existing.focus()
      return { ok: true, status: 'open' }
    }

    await this.configurePartitionProxy(acc)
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
    if (!this.db.db.open) return { ok: false, status: 'unknown' }
    const accounts = await this.checkSessions([accountId])
    return { ok: true, status: accounts.find(a => a.id === accountId)?.status || 'unknown' }
  }

  async checkSessions(accountIds?: string[]): Promise<Account[]> {
    const accounts = this.db.listAccounts().filter((a) => !accountIds || accountIds.includes(a.id))
    const rules = this.getRules()

    for (const acc of accounts) {
      const rule = rules[acc.platform]
      if (!rule) continue
      let probeWin: BrowserWindow | null = null
      try {
        await this.configurePartitionProxy(acc)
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

  async startBatch(opts: StartBatchOptions): Promise<PatrolProgressEvent> {
    if (this.running || (this.paused && !this.aborted)) {
      throw new Error('已有检测任务正在后台运行，请等待当前任务结束或中止')
    }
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
    const tasks: QueuedTask[] = []

    for (const pKey of new Set(opts.platforms)) {
      const platAccounts = accounts.filter((a) => a.platform === pKey && a.status === 'ready')
      const rule = rules[pKey]
      if (!rule || !platAccounts.length) throw Error(`${rule?.name || pKey} 尚未登录，请在「平台账号」完成登录`)
      prompts.forEach((prompt, idx) => {
        if (previous.get(JSON.stringify([pKey, prompt.id, prompt.text]))) return
        const account = platAccounts[idx % platAccounts.length]
        tasks.push({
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

    const batch = this.db.createBatch(opts.projectId, tasks.length, opts.autoAnalyze)
    this.activeBatchId = batch.id
    this.activeProjectId = opts.projectId
    const auto = Math.max(1, Math.min(4, Math.floor(totalmem() / 2 ** 32), Math.floor(availableParallelism() / 2)))
    this.concurrency = Math.max(1, Math.min(6, Math.floor(opts.concurrency || auto), new Set(tasks.map(t => t.platformKey)).size))
    this.activeTasks = tasks
    this.autoAnalyze = opts.autoAnalyze
    this.paused = false
    this.aborted = false
    this.running = true

    this.emitWithLog('info', `已启动后台采集批次 #${batch.cycleNumber}（共 ${tasks.length} 个任务，最多同时运行 ${this.concurrency} 个平台）`)
    void this.runQueueLoop(project)
    return this.buildProgressEvent()
  }

  pause(): PatrolProgressEvent | null {
    this.paused = true
    if (this.activeBatchId) {
      this.db.updateBatch(this.activeBatchId, { status: 'paused' })
    }
    this.emitWithLog('warn', '已暂停后台采集队列，已完成结果均已本地落库')
    return this.getLatestProgress()
  }

  stop(): PatrolProgressEvent | null {
    this.aborted = true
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
    this.emitWithLog('warn', '已手动中止当前采集批次')
    return this.getLatestProgress()
  }

  resume(): PatrolProgressEvent | null {
    if (this.aborted || !this.paused || this.activeTasks.some(t => t.status === 'captcha')) return this.getLatestProgress()
    if (this.running) {
      this.paused = false
      this.db.updateBatch(this.activeBatchId!, { status: 'running' })
      this.emitWithLog('info', '已恢复检测')
      return this.getLatestProgress()
    }
    if (!this.activeBatchId || !this.activeProjectId) return null
    const project = this.db.getProject(this.activeProjectId)
    if (!project) return null
    this.paused = false
    this.aborted = false
    if (!this.running) {
      this.running = true
      this.db.updateBatch(this.activeBatchId, { status: 'running' })
      this.emitWithLog('info', '已恢复后台采集队列')
      void this.runQueueLoop(project)
    }
    return this.getLatestProgress()
  }

  retryMissing(): PatrolProgressEvent | null {
    if (this.running || this.paused) return this.getLatestProgress()
    if (!this.activeBatchId || !this.activeProjectId) return null
    const project = this.db.getProject(this.activeProjectId)
    if (!project) return null
    let resetCount = 0
    for (const t of this.activeTasks) {
      if (t.status === 'failed' || t.status === 'captcha') {
        t.status = 'pending'
        t.errorCode = undefined
        resetCount += 1
      }
    }
    if (resetCount > 0 && !this.running) {
      this.paused = false
      this.aborted = false
      this.running = true
      this.db.updateBatch(this.activeBatchId, { status: 'running' })
      this.emitWithLog('info', `开始精准补采 ${resetCount} 条缺项任务`)
      void this.runQueueLoop(project)
    }
    return this.getLatestProgress()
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
    const win = this.workerWindows.get(accountId)
    if (win && !win.isDestroyed()) {
      win.hide()
    }
    this.db.updateAccountStatus(accountId, 'ready')
    for (const t of this.activeTasks) {
      if (t.account.id === accountId && t.status === 'captcha') {
        t.status = 'pending'
      }
    }
    this.emitWithLog('ok', '已完成安全验证，窗口已回归后台继续采集')
    return this.resume()
  }

  destroyAllWorkers(): void {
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

  private async getOrCreateWorker(account: Account): Promise<BrowserWindow> {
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
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 860,
      title: `GEOPulse 后台采集 — ${account.displayName}`,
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

  private persistFailedTask(project: Project, task: QueuedTask, code: string, reason: string, url: string): string {
    const convId = `conv_fail_${task.platformKey}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`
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
        answerMarkdown: '',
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
      []
    )
    return convId
  }

  private async runQueueLoop(project: Project): Promise<void> {
    const rules = this.getRules()
    const platforms = [...new Set(this.activeTasks.map(t => t.platformKey))]
    const runPlatform = async (key: string) => {
      const tasks = this.activeTasks.filter(t => t.platformKey === key)
      for (const [idx, task] of tasks.entries()) {
        if (this.paused || this.aborted) break
        if (task.status !== 'pending') continue

        const rule = rules[task.platformKey]
        if (!rule) {
          task.status = 'failed'
          continue
        }

        const finish = this.db.archive.begin(
          {project:project.id, batch:this.activeBatchId!, provider:task.platformLabel, kind:'网页问答'},
          {prompt:task.prompt, accountId:task.account.id, platform:task.platformKey, autoAnalyze:this.autoAnalyze}
        )
        let capture: {collect: () => Promise<string[]>} | undefined
        let observed: Record<string,unknown> = {}
        try {
          this.emitWithLog('info', `[${task.platformLabel}] 正在提问 · ${task.prompt.text.slice(0, 40)}`)
          const win = await this.getOrCreateWorker(task.account)
          const ssePatterns = rule.sseUrlPatterns || []

          await this.safeLoadUrl(win, rule.url, 18000)
          await this.sleep(1000)
          capture = this.attachCdpSseCapture(win, ssePatterns)
          await win.webContents.executeJavaScript(buildFetchSseObserverScript(ssePatterns)).catch(() => {})

          const execResult = (await win.webContents.executeJavaScript(
            buildPromptRunnerScript(rule, task.prompt.text)
          )) as {
            ok: boolean
            code?: string
            error?: string
            data?: {
              answer: string
              citations: Array<{ url: string; title: string }>
              conversationUrl: string
              searchSummary?: string
              fetchSseBodies?: string[]
            }
          }

          const cdpBodies = await capture.collect()
          capture = undefined
          observed = {page:execResult, cdpBodies}
          const allSseBodies = [...cdpBodies, ...(execResult.data?.fetchSseBodies || [])].filter(Boolean)

          if (!execResult.ok) {
            if (execResult.code === 'CAPTCHA_REQUIRED' || execResult.code === 'LOGIN_REQUIRED') {
              finish('待验证', observed)
              task.status = 'captcha'
              task.errorCode = execResult.code
              this.db.updateAccountStatus(task.account.id, 'captcha_required')
              this.paused = true
              this.emitWithLog('warn', `[${task.platformLabel}] 触发安全验证/登录拦截，等待前台接管`)
              if (Notification.isSupported()) {
                new Notification({
                  title: `GEOPulse — ${task.platformLabel} 待验证`,
                  body: `账号「${task.account.displayName}」需要人工完成安全验证后继续采集`
                }).show()
              }
              break
            }
            task.status = 'failed'
            task.errorCode = execResult.code || 'CAPTURE_FAILED'
            const failedId = this.persistFailedTask(
              project,
              task,
              task.errorCode,
              execResult.error || '采集失败',
              rule.url
            )
            finish('失败', observed, failedId)
            this.updateBatchCounters()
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

          const finalAnswer = sseAnswer && sseAnswer.length >= domAnswer.length * 0.85 ? sseAnswer : domAnswer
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
          const convId = `conv_${task.platformKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`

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

          let evalResult = heuristicEvaluateAnswer(finalAnswer, project, citationRows)
          if (this.autoAnalyze) {
            try {
              evalResult = await this.llmRouter.evaluateConversation(
                finalAnswer,
                task.prompt.text,
                project,
                citationRows, convId
              )
            } catch {
              // Keep heuristic result
            }
          }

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
              status: 'success',
              errorCode: null,
              captureMethod,
              conversationUrl: convUrl,
              answerMarkdown: finalAnswer,
              thinkingText: sseThinking,
              searchSummary,
              fanoutQueries: sseFanout,
              rawSseExcerpt: streamExcerpt(allSseBodies),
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
            citationRows
          )

          finish('成功', {...observed, finalAnswer, captureMethod, citationRows, sseFanout, evaluation:evalResult}, convId)
          task.status = 'done'
          this.accountCompletedCounts.set(
            task.account.id,
            (this.accountCompletedCounts.get(task.account.id) || 0) + 1
          )
          this.db.updateAccountStatus(task.account.id, 'ready')
          this.updateBatchCounters()

          this.emitWithLog(
            'ok',
            `[${task.platformLabel}] 完成「${task.prompt.text.slice(0, 18)}…」(${captureMethod}) · 外链 ${domCites.length} 条`
          )

          const hasMorePending = tasks.slice(idx + 1).some((t) => t.status === 'pending')
          if (hasMorePending && !this.paused && !this.aborted) {
            const delay =
              task.account.minDelayMs +
              Math.floor(Math.random() * Math.max(1000, task.account.maxDelayMs - task.account.minDelayMs))
            await this.sleepInterruptible(Math.min(delay, 18000))
          }
        } catch (err) {
          task.status = 'failed'
          const msg = err instanceof Error ? err.message : String(err)
          if (capture) observed.cdpBodies = await capture.collect().catch(() => [])
          const failedId = this.persistFailedTask(project, task, 'WORKER_EXCEPTION', msg, rule.url)
          finish('异常', {...observed, error:msg}, failedId)
          this.updateBatchCounters()
          this.emitWithLog('err', `[${task.platformLabel}] 异常：${msg}`)
        }
      }
    }
    const worker = async () => {
      while (!this.paused && !this.aborted) {
        const key = platforms.shift()
        if (!key) return
        await runPlatform(key)
      }
    }
    try {
      const results = await Promise.allSettled(Array.from({ length: this.concurrency }, worker))
      if (results.some(r => r.status === 'rejected')) {
        this.paused = true
        this.emitWithLog('err', '保存检测结果失败，请检查本地存储后恢复')
      }
    } finally {
      if (!this.paused && !this.aborted && this.activeTasks.some(t => t.status === 'pending')) {
        void this.runQueueLoop(project)
        return
      }
      this.running = false
      if (this.activeBatchId) {
        const hasPending = this.activeTasks.some((t) => t.status === 'pending' || t.status === 'captcha')
        const hasFailed = this.activeTasks.some((t) => t.status === 'failed')
        const finalStatus = this.aborted
          ? 'aborted'
          : this.paused
          ? 'paused'
          : hasPending || hasFailed
          ? 'partial'
          : 'completed'
        const doneCount = this.activeTasks.filter((t) => t.status === 'done').length
        const failCount = this.activeTasks.filter((t) => t.status === 'failed').length
        this.db.updateBatch(this.activeBatchId, {
          status: finalStatus,
          completedTasks: doneCount,
          failedTasks: failCount,
          finishedAt:
            finalStatus === 'completed' || finalStatus === 'partial' || finalStatus === 'aborted'
              ? new Date().toISOString()
              : null
        })
        this.emitProgress(this.buildProgressEvent())
      }
    }
  }

  private updateBatchCounters(): void {
    if (!this.activeBatchId) return
    const doneCount = this.activeTasks.filter((t) => t.status === 'done').length
    const failCount = this.activeTasks.filter((t) => t.status === 'failed').length
    this.db.updateBatch(this.activeBatchId, {
      completedTasks: doneCount,
      failedTasks: failCount
    })
  }

  private attachCdpSseCapture(
    win: BrowserWindow,
    sseUrlPatterns: string[]
  ): {
    collect: () => Promise<string[]>
  } {
    const dbg = win.webContents.debugger
    let attachedHere = false
    const matchedRequestIds = new Set<string>()
    const finishedBodies: string[] = []
    const pendingReads: Array<Promise<void>> = []

    const onMessage = (_event: Electron.Event, method: string, params: Record<string, unknown>) => {
      if (method === 'Network.responseReceived') {
        const res = params.response as { url?: string; mimeType?: string } | undefined
        const reqId = String(params.requestId || '')
        const url = res?.url || ''
        if (reqId && (sseUrlPatterns.some((pat) => url.includes(pat)) || res?.mimeType?.includes('event-stream'))) {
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
      void dbg.sendCommand('Network.enable')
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
    return new Promise((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      win.webContents.once('did-finish-load', done)
      win.loadURL(url, { userAgent: CHROME_MAC_UA }).catch(done)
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
      if (t.status === 'captcha') {
        captchaAccountId = t.account.id
        captchaPlatform = t.platformLabel
        row.state = '待验证'
        row.detail = '等待前台完成安全验证'
      } else if (row.state === '待验证') {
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
    const status = this.aborted
      ? 'aborted'
      : this.paused
      ? 'paused'
      : this.running
      ? 'running'
      : failCount + captchaCount > 0
      ? 'partial'
      : 'completed'

    return {
      batchId: this.activeBatchId || '',
      projectId: this.activeProjectId || '',
      status,
      totalTasks: this.activeTasks.length,
      completedTasks: doneCount,
      failedTasks: failCount,
      missingCount: failCount + captchaCount,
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
