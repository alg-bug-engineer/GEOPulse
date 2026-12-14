import type { AppUpdateStatus } from '../../update-types'
import { downloadUpdate, isReleaseCurrent, verifyDownloaded } from './update-download'
import type { DownloadOptions, DownloadedUpdate } from './update-download'

type Settings = Pick<DownloadOptions, 'origin' | 'publicKey' | 'cacheDir' | 'native' | 'fetch'>
interface Dependencies {
  currentVersion: string
  settings?: Settings
  disabledReason?: string
  notify: (status: AppUpdateStatus) => void
  busy: () => boolean
  openInstaller: (file: string) => Promise<string>
  stage: (update: DownloadedUpdate, signal: AbortSignal) => Promise<void>
  restart: () => void
}
const waiting = '请先完成或结束巡检、写作和正在提交的任务，再安装更新。'
const failure: Record<string, string> = {
  UPDATE_UNSIGNED: '当前版本只接受通过 Apple 签名的新版，请联系发布人。',
  UPDATE_CACHE: '无法安全读写更新缓存，请检查目录权限。',
  UPDATE_KEY: '无法读取更新公钥，请联系发布人。',
  UPDATE_ORIGIN: '更新服务地址异常，已停止下载。',
  UPDATE_VERSION: '本机版本号无效，请联系发布人。',
  UPDATE_BUSY: '此安装包正在下载，请稍后重试。',
  UPDATE_SIGNATURE: '更新清单签名不符，请联系发布人核对团队版本。',
  UPDATE_AUTH: '当前安装包与更新通道不匹配，请联系发布人。',
  UPDATE_INTEGRITY: '安装包校验未通过，请重新检查更新。',
  UPDATE_MANIFEST: '更新清单不符合要求，请联系发布人。',
  UPDATE_DISK: '无法保存安装包，请检查可用空间和目录权限。',
  UPDATE_TIMEOUT: '检查或下载超时，联网后可重试。',
  UPDATE_ROUTE: '团队更新接口未就绪（404），请联系发布人检查服务部署。当前版本可继续使用。',
  UPDATE_NETWORK: '暂时无法连接更新服务，联网后可重试。'
}
function friendly(error: unknown) {
  const code = (error as { code?: string })?.code
  return code && Object.hasOwn(failure, code) ? failure[code] : '无法完成更新，请检查网络和可用磁盘空间后重试。'
}

// One per process, independent of browser windows, projects and cloud login.
export class DesktopUpdates {
  private state: AppUpdateStatus
  private readonly lifetime = new AbortController()
  private pending?: Promise<AppUpdateStatus>
  private ready?: DownloadedUpdate
  private staged = false
  constructor(private deps: Dependencies) {
    this.state = {
      revision: 0,
      phase: deps.settings ? 'idle' : 'disabled',
      currentVersion: deps.currentVersion,
      mode: deps.settings ? (deps.settings.native ? 'native' : 'dmg') : undefined,
      message: deps.disabledReason
    }
  }
  status() {
    return { ...this.state }
  }
  private set(next: Pick<AppUpdateStatus, 'phase'> & Partial<AppUpdateStatus>) {
    if (this.lifetime.signal.aborted) return
    this.state = { ...this.state, message: undefined, ...next, revision: this.state.revision + 1 }
    this.deps.notify(this.status())
  }
  private once(fn: () => Promise<void>): Promise<AppUpdateStatus> {
    if (!this.deps.settings || this.lifetime.signal.aborted) return Promise.resolve(this.status())
    if (this.pending) return this.pending
    this.pending = Promise.resolve()
      .then(fn)
      .catch((error) => {
        this.set({ phase: 'failed', message: friendly(error) })
      })
      .then(() => this.status())
      .finally(() => {
        this.pending = undefined
      })
    return this.pending
  }
  private options(): DownloadOptions {
    return {
      ...this.deps.settings!,
      currentVersion: this.deps.currentVersion,
      signal: this.lifetime.signal,
      onProgress: (p) => {
        if (
          this.state.phase === 'downloading' &&
          p.received !== p.size &&
          this.state.size === p.size &&
          Math.floor(((this.state.received || 0) * 100) / p.size) === Math.floor((p.received * 100) / p.size)
        )
          return
        this.set({ phase: 'downloading', version: p.version, notes: p.notes, received: p.received, size: p.size })
      }
    }
  }
  check(): Promise<AppUpdateStatus> {
    return this.once(async () => {
      // Squirrel owns a staged update until the next launch. Do not stage a
      // second release or claim we can remove the first one from macOS.
      if (this.staged && this.ready) {
        this.set({ phase: 'checking', checkedAt: Date.now() })
        if (await this.stillPublished(this.ready))
          this.set({ phase: 'ready', message: '系统已准备好更新，退出后将应用新版。' })
        return
      }
      this.ready = undefined
      this.set({
        phase: 'checking',
        version: undefined,
        notes: undefined,
        received: undefined,
        size: undefined,
        checkedAt: Date.now()
      })
      const file = await downloadUpdate(this.options())
      if (this.lifetime.signal.aborted) return
      if (!file) {
        this.set({ phase: 'current' })
        return
      }
      this.ready = file
      this.set({ phase: 'ready', version: file.version, notes: file.notes, received: file.size, size: file.size })
    })
  }
  private async stillPublished(file: DownloadedUpdate) {
    if (await isReleaseCurrent(this.options(), file)) return true
    if (!this.staged) this.ready = undefined
    this.set({
      phase: 'failed',
      message: this.staged
        ? '此版本已暂停或被替换，已停止主动重启。更新已交给系统，退出时仍可能安装，请联系发布人。'
        : '此版本已暂停或被替换，请重新检查更新。'
    })
    return false
  }
  install(version: string): Promise<AppUpdateStatus> {
    if (!this.ready || this.ready.version !== version || !['ready', 'opened'].includes(this.state.phase))
      return Promise.resolve(this.status())
    return this.once(async () => {
      const file = this.ready!
      if (this.deps.busy()) {
        this.set({ phase: 'ready', message: waiting })
        return
      }
      this.set({ phase: 'installing' })
      // Never execute a path supplied by a web page. Recheck cached bytes and
      // the active release pointer, including withdrawals since the initial GET.
      if (!this.staged && !(await verifyDownloaded(file))) {
        this.ready = undefined
        this.set({ phase: 'failed', message: failure.UPDATE_INTEGRITY })
        return
      }
      if (!(await this.stillPublished(file))) return
      if (this.lifetime.signal.aborted) return
      if (this.deps.busy()) {
        this.set({ phase: 'ready', message: waiting })
        return
      }
      try {
        if (file.format === 'dmg') {
          if (await this.deps.openInstaller(file.path)) throw Error('open')
          this.set({
            phase: 'opened',
            message: '安装包已打开。请保存工作并退出 BrandCiteLab，将新版本拖入「应用程序」替换旧版，再重新打开。'
          })
          return
        }
        if (!this.staged) {
          await this.deps.stage(file, this.lifetime.signal)
          this.staged = true
        }
        if (this.lifetime.signal.aborted) return
        if (this.deps.busy()) {
          this.set({ phase: 'ready', message: waiting })
          return
        }
        this.deps.restart()
      } catch {
        this.set({
          phase: 'ready',
          message:
            file.format === 'dmg'
              ? '无法打开安装包，请重新检查更新。'
              : '系统未能完成安装。请确认应用位于「应用程序」并检查签名后重试。'
        })
      }
    })
  }
  close() {
    this.lifetime.abort()
  }
}
