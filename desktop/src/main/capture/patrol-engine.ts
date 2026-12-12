import { BrowserWindow, Notification, session } from 'electron'
import defaultRules from '../../../../shared/adapters/default-rules.json'
import { createDoubaoSseParser } from '../../../../shared/adapters/doubao-sse-parser.js'
import { dedupeCitations } from '../../../../shared/parsers/citation-normalizer.js'
import { classifyCitation } from '../../../../shared/parsers/channel-classifier.js'
import { heuristicEvaluateAnswer } from '../../../../shared/metrics/four-dim-scorer.js'
import type { VaultDatabase } from '../db/database'
import type { LlmRouter } from '../llm/llm-router'
import type { LicenseManager } from '../license/license-manager'
import { buildPromptRunnerScript, buildSessionInspectScript, type PageAdapterRule } from './page-scripts'
import type { Account, CitationItem, PatrolProgressEvent, PlatformKey, Project, PromptItem, StartBatchOptions } from '../../shared-types'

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

export class PatrolEngine {
  private readonly db: VaultDatabase
  private readonly llmRouter: LlmRouter
  private readonly licenseManager: LicenseManager
  private readonly emitProgress: (ev: PatrolProgressEvent) => void

  private activeBatchId: string | null = null
  private activeProjectId: string | null = null
  private activeTasks: QueuedTask[] = []
  private paused = false
  private running = false
  private autoAnalyze = true

  private readonly workerWindows = new Map<string, BrowserWindow>()
  private readonly loginWindows = new Map<string, BrowserWindow>()
  private readonly accountCompletedCounts = new Map<string, number>()

  constructor(
    db: VaultDatabase,
    llmRouter: LlmRouter,
    licenseManager: LicenseManager,
    emitProgress: (ev: PatrolProgressEvent) => void
  ) {
    this.db = db
    this.llmRouter = llmRouter
    this.licenseManager = licenseManager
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

  async openLoginWindow(accountId: string): Promise<{ ok: boolean }> {
    const acc = this.db.getAccount(accountId)
    if (!acc) throw new Error('未找到账号配置')
    const rule = this.getRules()[acc.platform]
    if (!rule) throw new Error(`不支持的平台: ${acc.platform}`)

    const existing = this.loginWindows.get(accountId)
    if (existing && !existing.isDestroyed()) {
      existing.show()
      existing.focus()
      return { ok: true }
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
    win.loadURL(rule.url, { userAgent: CHROME_MAC_UA }).catch(() => {})

    win.on('closed', () => {
      this.loginWindows.delete(accountId)
      void this.checkSessions([accountId])
    })
    return { ok: true }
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
        const status = (await probeWin.webContents.executeJavaScript(buildSessionInspectScript(origin))) as string
        if (status === 'ready') {
          this.db.updateAccountStatus(acc.id, 'ready')
        } else if (status === 'login' || status === 'guest') {
          this.db.updateAccountStatus(acc.id, 'need_login')
        } else {
          // Fallback: check cookies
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

  getLatestProgress(): PatrolProgressEvent | null {
    if (!this.activeBatchId || !this.activeProjectId) return null
    return this.buildProgressEvent()
  }

  async startBatch(opts: StartBatchOptions): Promise<PatrolProgressEvent> {
    if (!this.licenseManager.isExecutionAllowed()) {
      throw new Error('当前授权校验未通过，无法新建采集任务')
    }
    if (this.running) {
      throw new Error('已有检测任务正在后台运行，请先暂停或等待完成')
    }
    const project = this.db.getProject(opts.projectId)
    if (!project) throw new Error('未找到目标项目')

    let prompts = this.db.listPrompts(opts.projectId).filter((p) => p.enabled)
    if (opts.promptScope === 'only_unrecommended') {
      const convs = this.db.queryConversations({ projectId: opts.projectId })
      const recPromptIds = new Set(convs.filter((c) => c.recommended && !c.misidentified).map((c) => c.promptId))
      const filtered = prompts.filter((p) => !recPromptIds.has(p.id))
      if (filtered.length > 0) prompts = filtered
    }
    if (prompts.length === 0) {
      throw new Error('当前项目没有已启用的测试问题，请先在「测试问题库」启用或添加问题')
    }

    const accounts = this.db.listAccounts()
    const rules = this.getRules()
    const tasks: QueuedTask[] = []

    for (const pKey of opts.platforms) {
      const platAccounts = accounts.filter((a) => a.platform === pKey)
      const rule = rules[pKey]
      if (!rule || platAccounts.length === 0) continue
      prompts.forEach((prompt, idx) => {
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

    if (tasks.length === 0) {
      throw new Error('所选平台尚未配置可用账号沙箱')
    }

    const batch = this.db.createBatch(opts.projectId, tasks.length, opts.autoAnalyze)
    this.activeBatchId = batch.id
    this.activeProjectId = opts.projectId
    this.activeTasks = tasks
    this.autoAnalyze = opts.autoAnalyze
    this.paused = false
    this.running = true

    this.emitWithLog('info', `已启动后台采集批次 #${batch.cycleNumber}（共 ${tasks.length} 个任务）`)
    void this.runQueueLoop(project)
    return this.buildProgressEvent()
  }

  pause(): PatrolProgressEvent | null {
    this.paused = true
    this.running = false
    if (this.activeBatchId) {
      this.db.updateBatch(this.activeBatchId, { status: 'paused' })
    }
    this.emitWithLog('warn', '已暂停后台采集队列，已完成结果均已本地落库')
    return this.getLatestProgress()
  }

  resume(): PatrolProgressEvent | null {
    if (!this.activeBatchId || !this.activeProjectId) return null
    const project = this.db.getProject(this.activeProjectId)
    if (!project) return null
    this.paused = false
    if (!this.running) {
      this.running = true
      this.db.updateBatch(this.activeBatchId, { status: 'running' })
      this.emitWithLog('info', '已恢复后台采集队列')
      void this.runQueueLoop(project)
    }
    return this.getLatestProgress()
  }

  retryMissing(): PatrolProgressEvent | null {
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

  private async runQueueLoop(project: Project): Promise<void> {
    const rules = this.getRules()
    try {
      for (const task of this.activeTasks) {
        if (this.paused) break
        if (task.status !== 'pending') continue

        const rule = rules[task.platformKey]
        if (!rule) {
          task.status = 'failed'
          continue
        }

        try {
          const win = await this.getOrCreateWorker(task.account)
          const cdpCapture = this.attachCdpSseCapture(win, task.platformKey, rule.sseUrlPatterns || [])

          await this.safeLoadUrl(win, rule.url, 18000)
          await this.sleep(1200)

          const execResult = (await win.webContents.executeJavaScript(
            buildPromptRunnerScript(rule, task.prompt.text)
          )) as {
            ok: boolean
            code?: string
            error?: string
            data?: { answer: string; citations: Array<{ url: string; title: string }>; conversationUrl: string }
          }

          const sseResult = await cdpCapture.collect()

          if (!execResult.ok) {
            if (execResult.code === 'CAPTCHA_REQUIRED' || execResult.code === 'LOGIN_REQUIRED') {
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
            this.emitWithLog('err', `[${task.platformLabel}] 采集失败：${execResult.error || '未知错误'}`)
            continue
          }

          const domAnswer = execResult.data?.answer || ''
          const sseAnswer = sseResult?.answerText || ''
          const finalAnswer = sseAnswer && sseAnswer.length >= domAnswer.length * 0.85 ? sseAnswer : domAnswer
          const captureMethod = sseAnswer ? 'sse+dom_merged' : 'dom_markdown'
          const convUrl = execResult.data?.conversationUrl || rule.url

          let pageHost = ''
          try {
            pageHost = new URL(convUrl).hostname
          } catch {
            pageHost = rule.host
          }

          const domCites = dedupeCitations(execResult.data?.citations || [], pageHost)
          const retrievedOnly = dedupeCitations(
            (sseResult?.retrievedUrls || []).map((u: { url: string; title: string }) => ({
              ...u,
              citeType: 'retrieved_only'
            })),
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
                citationRows
              )
            } catch {
              // Keep heuristic result on LLM error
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
              thinkingText: sseResult?.thinkingText || '',
              fanoutQueries: sseResult?.fanoutQueries || [],
              rawSseExcerpt: '',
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

          task.status = 'done'
          this.accountCompletedCounts.set(
            task.account.id,
            (this.accountCompletedCounts.get(task.account.id) || 0) + 1
          )
          this.db.updateAccountStatus(task.account.id, 'ready')

          const doneCount = this.activeTasks.filter((t) => t.status === 'done').length
          const failCount = this.activeTasks.filter((t) => t.status === 'failed').length
          this.db.updateBatch(this.activeBatchId!, {
            completedTasks: doneCount,
            failedTasks: failCount
          })
          this.emitWithLog(
            'ok',
            `[${task.platformLabel}] 完成「${task.prompt.text.slice(0, 18)}…」(${captureMethod}) · 外链 ${domCites.length} 条`
          )

          // 随机防风控间隔
          const delay =
            task.account.minDelayMs +
            Math.floor(Math.random() * Math.max(1000, task.account.maxDelayMs - task.account.minDelayMs))
          await this.sleep(Math.min(delay, 12000))
        } catch (err) {
          task.status = 'failed'
          this.emitWithLog(
            'err',
            `[${task.platformLabel}] 异常：${err instanceof Error ? err.message : String(err)}`
          )
        }
      }
    } finally {
      this.running = false
      if (this.activeBatchId) {
        const hasPending = this.activeTasks.some((t) => t.status === 'pending' || t.status === 'captcha')
        const hasFailed = this.activeTasks.some((t) => t.status === 'failed')
        const finalStatus = this.paused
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
          finishedAt: finalStatus === 'completed' || finalStatus === 'partial' ? new Date().toISOString() : null
        })
        this.emitProgress(this.buildProgressEvent())
      }
    }
  }

  private attachCdpSseCapture(
    win: BrowserWindow,
    platformKey: PlatformKey,
    sseUrlPatterns: string[]
  ): {
    collect: () => Promise<{
      answerText: string
      thinkingText: string
      fanoutQueries: string[]
      retrievedUrls: Array<{ url: string; title: string }>
    } | null>
  } {
    const dbg = win.webContents.debugger
    let attachedHere = false
    const matchedRequestIds = new Set<string>()
    const finishedBodies: string[] = []

    const onMessage = (_event: Electron.Event, method: string, params: Record<string, unknown>) => {
      if (method === 'Network.responseReceived') {
        const res = params.response as { url?: string; mimeType?: string } | undefined
        const reqId = String(params.requestId || '')
        const url = res?.url || ''
        if (reqId && sseUrlPatterns.some((pat) => url.includes(pat))) {
          matchedRequestIds.add(reqId)
        }
      } else if (method === 'Network.loadingFinished') {
        const reqId = String(params.requestId || '')
        if (matchedRequestIds.has(reqId)) {
          dbg
            .sendCommand('Network.getResponseBody', { requestId: reqId })
            .then((res: { body?: string; base64Encoded?: boolean }) => {
              if (!res?.body) return
              const raw = res.base64Encoded ? Buffer.from(res.body, 'base64').toString('utf8') : res.body
              finishedBodies.push(raw)
            })
            .catch(() => {})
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
      // Debugger attach may fail in rare dev contexts; fallback to DOM gracefully
    }

    return {
      collect: async () => {
        await this.sleep(300)
        try {
          dbg.off('message', onMessage)
          if (attachedHere && dbg.isAttached()) dbg.detach()
        } catch {
          // ignore
        }

        if (platformKey === 'doubao' && finishedBodies.length > 0) {
          const parser = createDoubaoSseParser()
          const parsed = parser.parseFullSseBody(finishedBodies[finishedBodies.length - 1])
          if (parsed && parsed.answerText) {
            return {
              answerText: parsed.answerText,
              thinkingText: parsed.thinkingText || '',
              fanoutQueries: parsed.fanoutQueries || [],
              retrievedUrls: parsed.retrievedUrls || []
            }
          }
        }
        return null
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

  private buildProgressEvent(log?: PatrolProgressEvent['log']): PatrolProgressEvent {
    const platformProgress: PatrolProgressEvent['platformProgress'] = {}
    let captchaAccountId: string | null = null
    let captchaPlatform: string | null = null

    for (const t of this.activeTasks) {
      if (!platformProgress[t.platformKey]) {
        platformProgress[t.platformKey] = {
          platform: t.platformLabel,
          done: 0,
          total: 0,
          state: '就绪',
          detail: '队列等待中'
        }
      }
      const row = platformProgress[t.platformKey]
      row.total += 1
      if (t.status === 'done') row.done += 1
      if (t.status === 'captcha') {
        captchaAccountId = t.account.id
        captchaPlatform = t.platformLabel
        row.state = '待验证'
        row.detail = '等待前台完成安全验证'
      } else if (row.done === row.total) {
        row.state = '已完成'
        row.detail = '已完成全部采集与归因分析'
      } else if (this.activeTasks.some((x) => x.platformKey === t.platformKey && x.status === 'failed')) {
        row.state = '待补采'
        row.detail = '部分题目超时或限流，支持一键补采'
      } else if (this.running) {
        row.state = '运行中'
        row.detail = `题间随机延迟 ${Math.round(t.account.minDelayMs / 1000)}–${Math.round(t.account.maxDelayMs / 1000)}s`
      }
    }

    const doneCount = this.activeTasks.filter((t) => t.status === 'done').length
    const failCount = this.activeTasks.filter((t) => t.status === 'failed').length
    const captchaCount = this.activeTasks.filter((t) => t.status === 'captcha').length
    const status = this.paused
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
