import { app, dialog, net, powerMonitor, safeStorage, shell } from 'electron'
import fs from 'node:fs'
import type { CloudCommand, CloudScope, CloudState } from '../../cloud-types'
import type { VaultDatabase } from '../db/database'
import { CloudStore, type Account, type OutboxRow } from './store'
import { checkedScope, chunks, compareSnapshots, profile, sha, snapshot, type Snapshot } from './snapshot'
import { frozenHtml } from './report'

const production = 'https://brandcitelab.com'
const api = '/api/v1'
const now = () => Math.floor(Date.now() / 1000)
const positive = (x: number) => Number.isSafeInteger(x) && x > 0
function creditSummary(value: unknown): Account['balance'] {
  if (!value || typeof value !== 'object') return
  const { available, retained, reserved } = value as NonNullable<Account['balance']>
  if ([available, retained, reserved].every((n) => Number.isSafeInteger(n) && n >= 0))
    return { available, retained, reserved }
}
const validId = (s: string) =>
  typeof s === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(s) && !['.', '..'].includes(s)
// The service hashes the complete v1 commit model with sorted object keys.
// Optional sections are null when they were outside the authorized scope.
function manifestDigest(body: object) {
  return sha(
    JSON.stringify({ searches: null, publications: null, ...body }, (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, value[key]])
          )
        : value
    )
  )
}
function origin() {
  const local = process.env.GEOPULSE_API_ORIGIN || ''
  if (
    !app.isPackaged &&
    /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(local) &&
    Number(local.split(':')[2]) < 65536
  )
    return new URL(local).origin
  return production
}

type RequestOptions = { method?: string; body?: unknown }
interface Ticket {
  id: string
  secret: string
  code: string
  expiresAt: number
}
interface Device {
  deviceId: string
  workspaceId: string
  token: string
}
interface Session extends Device {
  owner: string
  account: Account
  brands: CloudState['brands']
}
interface RemoteBinding {
  bindingId: string
  bindingVersion: number
  brandId: number
  name: string
  workspaceId: string
  localProjectId: string
  includeAnswers: boolean
  includeCitations: boolean
  includePublications: boolean
  includeSearch: boolean
}
interface Entitlements extends Omit<Account, 'id' | 'expiresAt'> {
  userId: number
  deviceId: string
  planExpiresAt: number | null
  bindings: RemoteBinding[]
  brands: CloudState['brands']
}
interface Receipt {
  runId: string
  revision: number
  digest: string
  accepted: number
  index?: number
  version?: number
}

class CloudError extends Error {
  constructor(
    public status: number,
    message?: string
  ) {
    const messages: Record<number, string> = {
      0: '暂时无法连接云端，联网后会重试待发批次',
      400: '请检查验证码和请求内容',
      401: '登录已过期或设备已撤销，请重新登录',
      402: '同步权益不可用，恢复后请确认范围并重试',
      403: '无权执行此操作，请核对授权范围',
      404: '云端记录或授权不存在',
      409: '云端版本或授权已变化，请先核对',
      410: '云端已删除',
      413: '单批资料超出上传限制',
      422: '资料格式或长度不符合云端要求',
      429: '请求过于频繁，请稍后重试',
      503: '云端功能暂不可用，请稍后重试'
    }
    super(message || messages[status] || '云端服务异常，请稍后重试')
  }
  get retryable() {
    return this.status === 0 || this.status === 429 || this.status >= 500
  }
}
const stale = () => Error('登录身份或同步授权已变更')
function secureStorage() {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')
  )
    throw Error('系统钥匙串不可用，云登录已暂停。仍可使用本地功能。')
}
function allowed(binding: RemoteBinding): CloudScope {
  return checkedScope({
    answers: binding.includeAnswers,
    citations: binding.includeCitations,
    searches: binding.includeSearch,
    publications: binding.includePublications
  })
}

export class DesktopCloud {
  private readonly base = origin()
  private store: CloudStore
  private session?: Session
  private ticket?: Ticket
  private lifetime = new AbortController()
  private timer: ReturnType<typeof setInterval>
  private message = ''
  private offline = false
  private closed = false
  private worker?: Promise<void>
  private retryAt = 0
  private refreshAt = 0
  private failures = 0
  private identity = 0
  private bindingChange = 0

  constructor(private vault: VaultDatabase) {
    this.store = new CloudStore(vault)
    this.sql.prepare("UPDATE sync_outbox SET state='pending' WHERE state='sending'").run()
    const cached = this.sql.prepare('SELECT * FROM cloud_session WHERE id=1').get() as
      | { origin: string; owner: string; device: string; token: Buffer; summary: string; brands: string }
      | undefined
    if (cached) {
      try {
        secureStorage()
        const account = JSON.parse(cached.summary) as Account
        const token = safeStorage.decryptString(cached.token)
        if (!token || cached.origin !== this.base || cached.owner !== this.owner(account)) throw stale()
        this.session = {
          token,
          owner: cached.owner,
          account,
          workspaceId: account.workspaceId,
          deviceId: cached.device,
          brands: JSON.parse(cached.brands)
        }
        this.offline = true
      } catch {
        this.sql.prepare('DELETE FROM cloud_session').run()
        this.message = '无法恢复设备授权，请重新登录'
      }
    }
    this.timer = setInterval(() => this.tick(), 15_000)
    this.timer.unref()
    powerMonitor.on('resume', this.onWake)
    if (this.session) queueMicrotask(() => this.tick())
  }
  get syncing() {
    return Boolean(this.worker)
  }
  private get sql() {
    return this.vault.db
  }
  private owner(account: Account) {
    return JSON.stringify([this.base, account.id, account.workspaceId])
  }
  private tick() {
    if (this.closed || !this.session || this.worker || now() < this.retryAt) return
    const owner = this.session.owner
    if (
      this.refreshAt <= now() ||
      this.store.pending(owner).length ||
      this.sql.prepare('SELECT 1 FROM cloud_revocations WHERE owner=?').get(owner)
    )
      void this.drain().catch(() => {})
  }
  private onWake = () => {
    this.retryAt = 0
    this.refreshAt = 0
    this.tick()
  }
  close() {
    if (this.closed) return
    this.closed = true
    powerMonitor.off('resume', this.onWake)
    clearInterval(this.timer)
    this.identity++
    this.session = undefined
    this.ticket = undefined
    this.lifetime.abort()
    try {
      if (this.sql.open) this.sql.prepare("UPDATE sync_outbox SET state='pending' WHERE state='sending'").run()
    } catch {
      // Shutdown can interrupt a query or find the disk unwritable. The constructor
      // requeues any remaining 'sending' rows with the same frozen revision.
    }
  }

  private reset(message = '') {
    this.lifetime.abort()
    this.lifetime = new AbortController()
    this.identity++
    this.session = undefined
    this.ticket = undefined
    this.worker = undefined
    this.message = message
    this.offline = false
    this.retryAt = this.refreshAt = this.failures = 0
    this.sql.transaction(() => {
      this.sql.prepare('DELETE FROM cloud_session').run()
      this.sql.prepare("UPDATE sync_outbox SET state='pending' WHERE state='sending'").run()
    })()
  }

  private async request<T>(
    path: string,
    opts: RequestOptions = {},
    token?: string,
    signal = this.lifetime.signal
  ): Promise<T> {
    const url = new URL(path, this.base)
    if (
      url.origin !== this.base ||
      !url.pathname.startsWith('/api/') ||
      url.username ||
      url.password ||
      url.hash
    )
      throw Error('云端接口地址无效')
    try {
      const response = await net.fetch(url.href, {
        method: opts.method || 'GET',
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
      })
      if (!response.ok) throw new CloudError(response.status)
      return (response.status === 204 ? undefined : await response.json()) as T
    } catch (e) {
      if (signal.aborted) throw stale()
      throw e instanceof CloudError ? e : new CloudError(0)
    }
  }

  // Main-process integrations only. The preload never receives a token,
  // arbitrary target URL or arbitrary request options.
  async authenticated<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const s = this.requireSession()
    try {
      const result = await this.request<T>(path, options, s.token)
      if (s !== this.session) throw stale()
      // The hosted view refreshes its balance after every batch. Keep the
      // workspace and its offline summary in step without caching provider data.
      if (path === api + '/usage/balance') {
        const balance = creditSummary(result)
        if (balance) {
          const account = { ...s.account, credits: balance.available, balance }
          this.sql.prepare('UPDATE cloud_session SET summary=? WHERE owner=?').run(JSON.stringify(account), s.owner)
          s.account = account
        }
      }
      return result
    } catch (e) {
      if (s !== this.session) throw stale()
      if (e instanceof CloudError && e.status === 401) this.reset(e.message)
      throw e
    }
  }
  private requireSession() {
    if (!this.session || this.closed) throw Error('请先登录云空间')
    return this.session
  }

  private saveSession(device: Device, data: Entitlements) {
    if (
      !validId(device.deviceId) ||
      !validId(device.workspaceId) ||
      !positive(data.userId) ||
      !device.token ||
      data.workspaceId !== device.workspaceId ||
      data.deviceId !== device.deviceId ||
      !Array.isArray(data.bindings) ||
      !Array.isArray(data.brands) ||
      typeof data.email !== 'string'
    )
      throw stale()
    const balance = creditSummary(data.balance)
    const account: Account = {
      id: data.userId,
      email: data.email,
      workspaceId: data.workspaceId,
      plan: data.plan,
      expiresAt: data.planExpiresAt,
      credits: balance?.available ?? data.credits,
      balance,
      canSync: data.canSync === true && (!data.planExpiresAt || data.planExpiresAt > now()),
      cancelAtPeriodEnd: data.cancelAtPeriodEnd === true
    }
    const owner = this.owner(account)
    if (this.session && this.session.owner !== owner) throw stale()
    const brands = data.brands
      .filter((b) => positive(b.id) && typeof b.name === 'string')
      .map((b) => ({ id: b.id, name: b.name }))
    secureStorage()
    const encrypted = safeStorage.encryptString(device.token)
    if (safeStorage.decryptString(encrypted) !== device.token) throw Error('设备凭据加密失败')
    this.sql.transaction(() => {
      this.sql
        .prepare('INSERT OR REPLACE INTO cloud_session VALUES(1,?,?,?,?,?,?)')
        .run(owner, this.base, device.deviceId, encrypted, JSON.stringify(account), JSON.stringify(brands))
      const local = this.sql.prepare('SELECT * FROM cloud_projects WHERE owner=?').all(owner) as {
        project_id: string
        binding_id: string
        binding_version: number
        brand_id: number
        scope: string
      }[]
      for (const row of local) {
        const remote = data.bindings.find((b) => b.bindingId === row.binding_id)
        if (
          !remote ||
          remote.bindingVersion !== row.binding_version ||
          remote.localProjectId !== row.project_id ||
          remote.brandId !== row.brand_id ||
          remote.workspaceId !== account.workspaceId ||
          JSON.stringify(allowed(remote)) !== row.scope
        ) {
          this.sql
            .prepare('DELETE FROM cloud_projects WHERE owner=? AND binding_id=?')
            .run(owner, row.binding_id)
        }
      }
      if (!account.canSync)
        this.sql
          .prepare(
            `UPDATE sync_outbox SET state='error',message=?
        WHERE state IN ('pending','sending') AND binding_id IN (SELECT binding_id FROM cloud_projects WHERE owner=?)`
          )
          .run(new CloudError(402).message, owner)
    })()
    if (this.session) Object.assign(this.session, { account, brands })
    else
      this.session = {
        deviceId: device.deviceId,
        token: device.token,
        workspaceId: device.workspaceId,
        account,
        owner,
        brands
      }
    this.refreshAt = now() + 300
    this.offline = false
    this.message = ''
  }

  private async login(cmd: CloudCommand) {
    if (this.session) throw Error('请先退出当前账号')
    secureStorage()
    const id = ++this.identity
    const check = () => {
      if (this.closed || id !== this.identity) throw stale()
    }
    if (cmd.type === 'code') {
      await this.request('/api/auth/request-code', { method: 'POST', body: { email: cmd.email } })
      check()
      return
    }
    if (cmd.type === 'browser' || cmd.type === 'login') {
      this.ticket = undefined
      const verified =
        cmd.type === 'login'
          ? await this.request<{ token: string }>('/api/auth/verify', {
              method: 'POST',
              body: { email: cmd.email, code: cmd.code }
            })
          : undefined
      check()
      if (verified && !verified.token) throw Error('登录验证失败')
      try {
        const ticket = await this.request<Ticket>(
          api + '/devices/bindings',
          { method: 'POST', body: { deviceName: 'BrandCiteLab Desktop' } },
          verified?.token
        )
        check()
        if (!validId(ticket.id) || !ticket.secret || !/^[0-9A-F]{6}$/.test(ticket.code))
          throw Error('无效的设备授权')
        this.ticket = ticket
      } finally {
        if (verified)
          void this.request('/api/auth/logout', { method: 'POST' }, verified.token).catch(() => {})
      }
      if (cmd.type === 'browser') {
        await shell.openExternal(this.base + '/device?id=' + encodeURIComponent(this.ticket.id))
        return
      }
    }
    const ticket = this.ticket
    if (!ticket || ticket.expiresAt <= now()) throw Error('设备授权已过期，请重新登录')
    const device = await this.request<Device & { pending?: boolean }>(api + '/devices/exchange', {
      method: 'POST',
      body: { id: ticket.id, secret: ticket.secret }
    })
    check()
    if (device.pending) {
      this.message = '请在浏览器确认设备授权'
      return
    }
    this.ticket = undefined
    const data = await this.request<Entitlements>(api + '/entitlements', {}, device.token)
    check()
    this.saveSession(device, data)
    await this.drain(false)
  }

  private async revoke(s: Session) {
    const pending = this.sql
      .prepare('SELECT binding_id FROM cloud_revocations WHERE owner=?')
      .pluck()
      .all(s.owner) as string[]
    for (const id of pending) {
      if (this.session !== s) throw stale()
      try {
        await this.authenticated(api + '/projects/bindings/' + encodeURIComponent(id), { method: 'DELETE' })
      } catch (e) {
        if (!(e instanceof CloudError && e.status === 404)) throw e
      }
      if (this.session !== s) throw stale()
      this.sql.prepare('DELETE FROM cloud_revocations WHERE owner=? AND binding_id=?').run(s.owner, id)
    }
  }

  private async bind(projectId: string, scope: CloudScope, brandId?: number) {
    const s = this.requireSession()
    const project = this.vault.getProject(projectId)
    if (!project || this.store.binding(s.owner, projectId)) throw Error('请先选择未授权的项目')
    if (
      !s.account.canSync ||
      (brandId !== undefined && (!positive(brandId) || !s.brands.some((b) => b.id === brandId)))
    )
      throw Error('请核对云端权益和品牌')
    const change = ++this.bindingChange
    const fields = checkedScope(scope)
    await this.revoke(s)
    if (s !== this.session || change !== this.bindingChange) throw stale()
    const body = {
      localProjectId: projectId,
      brandId,
      ...profile(project),
      includeAnswers: fields.answers,
      includeCitations: fields.citations,
      includePublications: fields.publications,
      includeSearch: fields.searches
    }
    const b = await this.authenticated<RemoteBinding>(api + '/projects/bind', { method: 'POST', body })
    if (
      s !== this.session ||
      change !== this.bindingChange ||
      !this.vault.getProject(projectId) ||
      b.localProjectId !== projectId ||
      b.workspaceId !== s.workspaceId ||
      !validId(b.bindingId) ||
      !positive(b.bindingVersion) ||
      !positive(b.brandId) ||
      (brandId !== undefined && b.brandId !== brandId) ||
      JSON.stringify(allowed(b)) !== JSON.stringify(fields)
    )
      throw stale()
    const name = s.brands.find((brand) => brand.id === b.brandId)?.name || b.name
    this.sql
      .prepare('INSERT INTO cloud_projects VALUES (?,?,?,?,?,?,?)')
      .run(b.bindingId, b.bindingVersion, s.owner, projectId, b.brandId, name, JSON.stringify(fields))
    if (!s.brands.some((brand) => brand.id === b.brandId)) s.brands.push({ id: b.brandId, name })
    this.message = ''
    this.offline = false
  }

  private async send(s: Session, row: OutboxRow) {
    const { snapshot: data, revision } = this.store.freeze(row, () => snapshot(this.vault, row))
    const parts = chunks(data)
    const common = {
      schemaVersion: 1,
      bindingId: row.binding_id,
      bindingVersion: row.binding_version,
      baseVersion: row.version,
      revision,
      chunkCount: parts.length
    }
    const path = api + '/runs/' + row.run_id
    const alive = () =>
      s === this.session &&
      Boolean(
        this.sql
          .prepare(
            `SELECT 1 FROM sync_outbox WHERE
      run_id=? AND revision=? AND state='sending' AND frozen IS NOT NULL`
          )
          .get(row.run_id, revision)
      )
    const mismatch = () => new CloudError(409, '回执与当前修订不一致，请核对云端版本')
    for (const [index, part] of parts.entries()) {
      if (!alive()) return
      const ack = await this.authenticated<Receipt>(path + '/chunks/' + index, {
        method: 'PUT',
        body: { ...common, ...part }
      })
      if (
        ack.runId !== row.run_id ||
        ack.revision !== revision ||
        ack.index !== index ||
        ack.digest !== part.digest ||
        ack.accepted !== JSON.parse(part.data).length
      )
        throw mismatch()
    }
    if (!alive()) return
    const manifest = { ...common, ...data.metadata, chunkDigests: parts.map((p) => p.digest) }
    const ack = await this.authenticated<Receipt>(path + '/commit', {
      method: 'POST',
      body: manifest
    })
    if (!alive()) return
    if (
      ack.runId !== row.run_id ||
      ack.revision !== revision ||
      ack.version !== row.version + 1 ||
      ack.accepted !== data.records.length ||
      ack.digest !== manifestDigest(manifest)
    )
      throw mismatch()
    this.store.confirm(row, revision, ack.version, ack.digest)
  }

  private async process(s: Session, refresh: boolean) {
    try {
      await this.revoke(s)
      if (s !== this.session) return
      if (refresh) {
        const change = this.bindingChange
        const data = await this.authenticated<Entitlements>(api + '/entitlements')
        if (s !== this.session || change !== this.bindingChange) return
        this.saveSession(s, data)
      }
      if (!s.account.canSync) return
      for (const runId of this.store.pending(s.owner)) {
        if (s !== this.session) return
        const row = this.store.find(s.owner, runId)
        if (!row || row.state !== 'pending') continue
        try {
          await this.send(s, row)
        } catch (error) {
          if (s !== this.session) return
          const e = error instanceof CloudError ? error : new CloudError(422)
          if (e.status === 410) {
            this.store.deleted(row)
            continue
          }
          const state = e.retryable ? 'pending' : e.status === 409 ? 'conflict' : 'error'
          this.sql
            .prepare(
              `UPDATE sync_outbox SET state=?,message=? WHERE run_id=? AND state IN ('sending','pending')`
            )
            .run(state, e.message, runId)
          if (e.retryable || e.status === 402) throw e
        }
      }
      this.retryAt = this.failures = 0
    } catch (e) {
      if (s !== this.session) return
      if (!(e instanceof CloudError)) {
        this.message = '无法刷新设备授权，请重新登录'
        return
      }
      this.message = e.message
      this.offline = e.status === 0
      this.retryAt = now() + Math.min(300, 15 * 2 ** Math.min(this.failures++, 5))
    }
  }

  private drain(refresh = true): Promise<void> {
    if (this.worker) return this.worker
    const s = this.requireSession()
    const work = this.process(s, refresh).finally(() => {
      if (this.worker === work) this.worker = undefined
    })
    this.worker = work
    return work
  }

  private async resolve(s: Session, row: OutboxRow) {
    if (row.state !== 'conflict') throw Error('本轮无待处理冲突')
    const remote = await this.authenticated<Receipt>(api + '/runs/' + row.run_id)
    if (
      s !== this.session ||
      remote.runId !== row.run_id ||
      !remote.version ||
      !positive(remote.version) ||
      !positive(remote.revision) ||
      remote.version < row.version
    )
      throw stale()
    // Preserve the operator-approved frozen data. Only the revision and
    // expected previous server version change during an explicit rebase.
    const result = this.sql
      .prepare(
        `UPDATE sync_outbox SET revision=max(revision,?)+1,version=?,state='pending',message=''
      WHERE run_id=? AND revision=? AND state='conflict'`
      )
      .run(remote.revision, remote.version, row.run_id, row.revision)
    if (!result.changes) throw stale()
    await this.drain()
  }

  private async export(s: Session, row: OutboxRow, cmd: Extract<CloudCommand, { type: 'exportFrozen' }>) {
    const { version = row.version, baseline } = cmd
    if (!positive(version)) throw Error('请先选择已同步版本')
    if (baseline && (!validId(baseline.batchId) || !positive(baseline.version) || baseline.batchId === row.batch_id))
      throw Error('请选择较早轮次的已同步版本')
    const dest = await dialog.showSaveDialog({
      title: baseline ? '导出本机对照副本' : '导出私有同步版本',
      defaultPath: (baseline ? 'BrandCiteLab-comparison-v' : 'BrandCiteLab-v') + version + '.html',
      filters: [{ name: 'HTML 离线报告', extensions: ['html'] }]
    })
    if (dest.canceled || !dest.filePath) return
    if (this.session !== s) throw stale()
    const read = (batchId: string, revision: number) => {
      const current = this.store.byBatch(s.owner, row.project_id, batchId)
      if (current.binding_id !== row.binding_id || current.state === 'deleted') throw stale()
      const saved = this.sql
        .prepare(`SELECT v.snapshot, v.digest, b.cycle_number AS cycle FROM cloud_versions v
          JOIN batches b ON b.id=? AND b.project_id=? WHERE v.run_id=? AND v.version=?`)
        .get(batchId, row.project_id, current.run_id, revision) as
        { snapshot: string; digest: string; cycle: number } | undefined
      if (!saved) throw Error('未找到本机冻结的版本')
      return { ...saved, data: JSON.parse(saved.snapshot) as Snapshot }
    }
    const saved = read(row.batch_id, version)
    let report = saved.data
    let comparison
    if (baseline) {
      const prior = read(baseline.batchId, baseline.version)
      if (prior.cycle >= saved.cycle) throw Error('请选择较早轮次的已同步版本')
      if (!report.metadata.publications?.length) throw Error('本轮版本没有已授权的发布登记，无法对照')
      report = compareSnapshots(report, prior.data, { cycle: prior.cycle, version: baseline.version })
      comparison = { cycle: saved.cycle, digest: prior.digest }
    }
    fs.writeFileSync(
      dest.filePath,
      frozenHtml(report, version, saved.digest, comparison),
      { encoding: 'utf8', mode: 0o600 }
    )
  }

  private state(projectId: string): CloudState {
    if (this.ticket && this.ticket.expiresAt <= now()) this.ticket = undefined
    const s = this.session
    const binding = s && projectId ? this.store.binding(s.owner, projectId) : undefined
    return {
      account: s
        ? {
            ...s.account,
            canSync: s.account.canSync && (!s.account.expiresAt || s.account.expiresAt > now())
          }
        : undefined,
      offline: this.offline,
      browserPending: Boolean(this.ticket),
      browserCode: this.ticket?.code,
      message: this.message,
      brands: s?.brands.map((b) => ({ ...b })) || [],
      binding: binding
        ? { brandId: binding.brand_id, name: binding.name, scope: JSON.parse(binding.scope) }
        : undefined,
      runs: s && binding ? this.store.list(s.owner, projectId) : []
    }
  }

  async invoke(cmd: CloudCommand): Promise<CloudState> {
    if (this.closed) throw stale()
    const projectId = cmd.projectId || ''
    if (typeof projectId !== 'string') throw Error('项目无效')
    switch (cmd.type) {
      case 'state':
        break
      case 'code':
      case 'login':
      case 'browser':
      case 'exchange':
        await this.login(cmd)
        break
      case 'logout': {
        const device = this.session
        this.reset()
        if (device) {
          try {
            await this.request(
              api + '/devices/' + encodeURIComponent(device.deviceId),
              { method: 'DELETE' },
              device.token
            )
          } catch (e) {
            if (!this.session && !(e instanceof CloudError && e.status === 401))
              this.message = '本机已退出，暂时无法通知云端。可在网页端撤销该设备。'
          }
        }
        break
      }
      case 'refresh':
        await this.drain()
        break
      case 'workspace': {
        const s = this.requireSession()
        const row = cmd.batchId ? this.store.byBatch(s.owner, projectId, cmd.batchId) : undefined
        if (row && (!row.version || row.state === 'deleted')) throw Error('云端尚无可查看的版本')
        await shell.openExternal(
          this.base + '/app/desktop' + (row ? '?run=' + encodeURIComponent(row.run_id) : '')
        )
        break
      }
      case 'bind':
        await this.bind(projectId, cmd.scope, cmd.brandId)
        break
      case 'unbind': {
        const s = this.requireSession()
        this.bindingChange++
        const binding = this.store.binding(s.owner, projectId)
        if (binding) this.store.unbind(binding.binding_id)
        try {
          await this.revoke(s)
          if (s === this.session) this.message = ''
        } catch (e) {
          if (s !== this.session) break
          this.offline = e instanceof CloudError && e.status === 0
          this.message = '本机已停止发送，联网后将继续撤销云端绑定'
        }
        break
      }
      case 'retry':
      case 'upload': {
        const s = this.requireSession()
        const binding = this.store.binding(s.owner, projectId)
        if (!binding) throw Error('请先授权同步本项目')
        if (cmd.type === 'retry') {
          this.sql
            .prepare(
              "UPDATE sync_outbox SET state='pending', message='' WHERE binding_id=? AND state='error'"
            )
            .run(binding.binding_id)
        } else if (cmd.type === 'upload') {
          const consent = checkedScope(JSON.parse(binding.scope))
          const scope = checkedScope(cmd.scope || consent, consent)
          this.sql.transaction(() => {
            this.store.enqueue(binding, cmd.batchIds, scope, cmd.evidenceIds)
            // Freeze selective uploads before the first await. Later edits
            // cannot expand the list or replace an approved evidence revision.
            for (const id of new Set(cmd.batchIds)) {
              const row = this.store.byBatch(s.owner, projectId, id)
              const data = snapshot(this.vault, row)
              this.sql
                .prepare(
                  `UPDATE sync_outbox SET frozen=?,frozen_generation=generation,
                revision=revision+1 WHERE run_id=?`
                )
                .run(JSON.stringify(data), row.run_id)
            }
          })()
        }
        await this.drain()
        break
      }
      case 'exportFrozen':
      case 'discard':
      case 'resolve':
      case 'deleteRun': {
        const s = this.requireSession()
        const row = this.store.byBatch(s.owner, projectId, cmd.batchId)
        if (cmd.type === 'exportFrozen') await this.export(s, row, cmd)
        else if (cmd.type === 'resolve') await this.resolve(s, row)
        else if (cmd.type === 'discard') {
          if (!['conflict', 'pending', 'error'].includes(row.state)) throw Error('当前修订无法放弃')
          // Keep the run ID across an abandoned first revision. The server may
          // already have committed it even though the receipt never arrived.
          this.sql
            .prepare(
              `UPDATE sync_outbox SET frozen=NULL,selection='[]',message='',
            state=CASE WHEN version=0 THEN 'discarded' ELSE 'synced' END WHERE run_id=?`
            )
            .run(row.run_id)
        } else {
          if (row.state === 'sending') throw Error('请等待本次上传结束')
          await this.authenticated(api + '/runs/' + row.run_id + '?confirm=true', { method: 'DELETE' })
          if (this.session === s) this.store.deleted(row)
        }
        break
      }
      default:
        throw Error('无效的云端操作')
    }
    return this.state(projectId)
  }
}
