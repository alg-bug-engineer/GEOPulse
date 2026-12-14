import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import { constants } from 'node:fs'
import fs, { type FileHandle } from 'node:fs/promises'
import path from 'node:path'

type Format = 'dmg' | 'zip'
interface Artifact {
  size: number
  sha256: string
}
interface Release extends Artifact {
  version: string
  notes: string
  format: Format
}
export interface DownloadedUpdate extends Release {
  path: string
}
export interface DownloadOptions {
  origin: string
  publicKey: string
  currentVersion: string
  expectedVersion?: string
  cacheDir: string
  native: boolean
  signal: AbortSignal
  fetch: typeof fetch
  onProgress: (value: { version: string; notes: string; received: number; size: number }) => void
}
type CheckOptions = Omit<DownloadOptions, 'cacheDir' | 'onProgress'> &
  Partial<Pick<DownloadOptions, 'cacheDir' | 'onProgress'>>

const messages = {
  UPDATE_ABORTED: '已取消下载',
  UPDATE_TIMEOUT: '更新请求超时，请稍后重试',
  UPDATE_NETWORK: '更新下载中断，请检查网络后重试',
  UPDATE_ROUTE: '更新服务未就绪，请联系发布人检查部署',
  UPDATE_AUTH: '此客户端没有团队更新权限',
  UPDATE_ORIGIN: '更新服务地址无效',
  UPDATE_KEY: '更新验签公钥无效',
  UPDATE_MANIFEST: '更新清单格式无效',
  UPDATE_SIGNATURE: '更新清单签名验证失败',
  UPDATE_UNSIGNED: '当前应用只能安装已签名的更新',
  UPDATE_VERSION: '无法识别当前应用版本',
  UPDATE_DISK: '磁盘空间不足，请清理后重试',
  UPDATE_CACHE: '无法安全读写更新缓存',
  UPDATE_BUSY: '此版本正在下载',
  UPDATE_INTEGRITY: '更新包大小或摘要不符，已停止安装'
}
class UpdateError extends Error {
  constructor(public readonly code: keyof typeof messages) {
    super(messages[code])
  }
}
const route = '/api/v1/desktop-updates/team/darwin/arm64'
const maxEnvelope = 32 * 1024
const maxSize = 1024 ** 3
const inProgress = new Set<string>()
const invalid = () => new UpdateError('UPDATE_MANIFEST')
const cancelled = () => new UpdateError('UPDATE_ABORTED')
function check(signal: AbortSignal) {
  if (signal.aborted) throw cancelled()
}

function endpoint(origin: string) {
  if (origin === 'https://brandcitelab.com') return origin + route
  if (/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) && Number(origin.split(':')[2]) <= 65535)
    return origin + route
  throw new UpdateError('UPDATE_ORIGIN')
}

function publicKey(pem: string) {
  try {
    const text = pem.trim().replaceAll('\r\n', '\n')
    if (!text.startsWith('-----BEGIN PUBLIC KEY-----\n')) throw new Error()
    const key = createPublicKey(text)
    if (
      key.asymmetricKeyType !== 'ed25519' ||
      key.export({ type: 'spki', format: 'pem' }).toString().trim() !== text
    )
      throw new Error()
    const keyId = createHash('sha256')
      .update(key.export({ type: 'spki', format: 'der' }))
      .digest('hex')
    return { key, keyId }
  } catch {
    throw new UpdateError('UPDATE_KEY')
  }
}

function object(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  )
}
function artifact(value: unknown): value is Artifact {
  return (
    object(value, ['sha256', 'size']) &&
    typeof value.sha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(value.sha256) &&
    typeof value.size === 'number' &&
    Number.isSafeInteger(value.size) &&
    value.size > 0 &&
    value.size <= maxSize
  )
}
function version(value: string) {
  return typeof value === 'string' && /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(value)
}
function newer(remote: string, local: string) {
  // Internal prereleases follow their corresponding stable version.
  const base = local.replace(/(?:-[0-9a-z-]+(?:\.[0-9a-z-]+)*)?(?:\+[0-9a-z-]+(?:\.[0-9a-z-]+)*)?$/i, '')
  if (!version(base)) throw new UpdateError('UPDATE_VERSION')
  const lhs = remote.split('.').map(Number),
    rhs = base.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (lhs[i] !== rhs[i]) return lhs[i] > rhs[i]
  return false
}
function parse(raw: Uint8Array): unknown {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw)
    // JSON.parse silently collapses duplicate keys. Count object separators
    // outside quoted strings so the signed and parsed field sets cannot differ.
    let fields = 0
    const data = JSON.parse(text, (_, value) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) fields += Object.keys(value).length
      return value
    })
    const tokens = text.replace(/"(?:\\.|[^"\\])*"/g, '')
    if ((tokens.match(/:/g)?.length ?? 0) !== fields) throw invalid()
    return data
  } catch {
    throw invalid()
  }
}
function bytes(value: unknown) {
  if (typeof value !== 'string' || !value.length) throw invalid()
  const buf = Buffer.from(value, 'base64')
  if (buf.toString('base64') !== value) throw invalid()
  return buf
}
function signedRelease(raw: Uint8Array, key: KeyObject, options: CheckOptions): Release | null {
  const envelope = parse(raw)
  if (!object(envelope, ['payload', 'signature'])) throw invalid()
  const payload = bytes(envelope.payload),
    signature = bytes(envelope.signature)
  if (signature.length !== 64 || !verify(null, payload, key, signature))
    throw new UpdateError('UPDATE_SIGNATURE')
  const data = parse(payload)
  if (
    !object(data, [
      'schema',
      'appId',
      'channel',
      'platform',
      'arch',
      'version',
      'publishedAt',
      'notes',
      'signed',
      'files'
    ]) ||
    data.schema !== 1 ||
    data.appId !== 'com.brandcitelab.geopulse.desktop' ||
    data.channel !== 'team' ||
    data.platform !== 'darwin' ||
    data.arch !== 'arm64' ||
    typeof data.version !== 'string' ||
    !version(data.version) ||
    typeof data.publishedAt !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(data.publishedAt) ||
    data.publishedAt.startsWith('0000') ||
    !Number.isFinite(Date.parse(data.publishedAt)) ||
    new Date(data.publishedAt).toISOString() !== data.publishedAt ||
    typeof data.notes !== 'string' ||
    Array.from(data.notes).length > 1000 ||
    typeof data.signed !== 'boolean' ||
    !object(data.files, ['dmg', 'zip']) ||
    !artifact(data.files.dmg) ||
    !artifact(data.files.zip)
  )
    throw invalid()
  if (
    !newer(data.version, options.currentVersion) ||
    (options.expectedVersion !== undefined && options.expectedVersion !== data.version)
  )
    return null
  if (options.native && !data.signed) throw new UpdateError('UPDATE_UNSIGNED')
  const format = options.native ? 'zip' : 'dmg'
  const file = options.native ? data.files.zip : data.files.dmg
  return { version: data.version, notes: data.notes, format, sha256: file.sha256, size: file.size }
}

function diskError(error: unknown) {
  if (error instanceof UpdateError) return error
  const code = (error as NodeJS.ErrnoException)?.code
  return new UpdateError(code === 'ENOSPC' || code === 'EDQUOT' ? 'UPDATE_DISK' : 'UPDATE_CACHE')
}

// Reset the inactivity deadline after each chunk. Large releases can take
// longer than the timeout as long as bytes keep arriving.
async function request<T>(
  options: CheckOptions,
  url: string,
  keyId: string,
  offset: number,
  manifest: boolean,
  receive: (response: Response, read: () => Promise<Uint8Array | undefined>) => Promise<T>
): Promise<T | null> {
  check(options.signal)
  const controller = new AbortController()
  const signal = AbortSignal.any([options.signal, controller.signal])
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let timer: ReturnType<typeof setTimeout>
  const reset = () => {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(), manifest ? 15_000 : 45_000)
  }
  const aborted = () => (options.signal.aborted ? cancelled() : new UpdateError('UPDATE_TIMEOUT'))
  let rejectAbort: () => void
  const cancellation = new Promise<never>((_, reject) => {
    rejectAbort = () => {
      void reader?.cancel().catch(() => {})
      reject(aborted())
    }
    signal.addEventListener('abort', rejectAbort, { once: true })
  })
  let response: Response | undefined
  reset()
  try {
    try {
      response = await Promise.race([
        options.fetch(url, {
          method: 'GET',
          redirect: 'error',
          credentials: 'omit',
          cache: 'no-store',
          signal,
          headers: {
            Authorization: 'Bearer ' + keyId,
            // The signed size and Range offsets refer to uncompressed bytes.
            'Accept-Encoding': 'identity',
            ...(offset ? { Range: 'bytes=' + offset + '-' } : {})
          }
        }),
        cancellation
      ])
    } catch {
      throw signal.aborted ? aborted() : new UpdateError('UPDATE_NETWORK')
    }
    if (
      response.redirected ||
      (response.url && response.url !== url) ||
      (response.status >= 300 && response.status < 400)
    )
      throw new UpdateError('UPDATE_ORIGIN')
    if (response.status === 204 || (!manifest && response.status === 404)) return null
    if (manifest && response.status === 404) throw new UpdateError('UPDATE_ROUTE')
    if ([401, 403].includes(response.status)) throw new UpdateError('UPDATE_AUTH')
    if (response.status === 416) throw new UpdateError('UPDATE_INTEGRITY')
    if (!response.ok || !response.body) throw new UpdateError('UPDATE_NETWORK')
    reader = response.body.getReader()
    const input = reader
    const result = await receive(response, async () => {
      if (signal.aborted) throw aborted()
      try {
        const chunk = await input.read()
        if (signal.aborted) throw aborted()
        if (chunk.done) return undefined
        if (chunk.value.length && !manifest) reset()
        return chunk.value
      } catch {
        throw signal.aborted ? aborted() : new UpdateError('UPDATE_NETWORK')
      }
    })
    if (signal.aborted) throw aborted()
    return result
  } finally {
    clearTimeout(timer!)
    signal.removeEventListener('abort', rejectAbort!)
    if (reader) void reader.cancel().catch(() => {})
    else if (response?.body) void response.body.cancel().catch(() => {})
    controller.abort()
  }
}
async function latest(options: CheckOptions) {
  check(options.signal)
  const base = endpoint(options.origin)
  const { key, keyId } = publicKey(options.publicKey)
  const info = await request(options, base + '/latest', keyId, 0, true, async (response, read) => {
    if (response.status !== 200 || Number(response.headers.get('content-length')) > maxEnvelope)
      throw invalid()
    const parts: Uint8Array[] = []
    let total = 0
    for (let part = await read(); part; part = await read()) {
      total += part.length
      if (total > maxEnvelope) throw invalid()
      if (part.length) parts.push(part)
    }
    return signedRelease(Buffer.concat(parts, total), key, options)
  })
  return info ? { base, keyId, info } : null
}

// Re-read the signed manifest before handoff. A pause, withdrawal or
// replacement of the same version invalidates an already downloaded file.
export async function isReleaseCurrent(options: CheckOptions, update: DownloadedUpdate): Promise<boolean> {
  const release = await latest(options)
  const info = release?.info
  return (
    !!info &&
    info.version === update.version &&
    info.format === update.format &&
    info.size === update.size &&
    info.sha256 === update.sha256
  )
}

async function regular(file: string) {
  try {
    const info = await fs.lstat(file)
    if (!info.isFile() || info.nlink !== 1) throw new UpdateError('UPDATE_CACHE')
    return info
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null
    throw error
  }
}

async function matches(file: string, expected: Artifact, signal?: AbortSignal): Promise<boolean> {
  if ((await regular(file))?.size !== expected.size) return false
  const fd = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const start = await fd.stat()
    if (!start.isFile() || start.nlink !== 1 || start.size !== expected.size) return false
    const hash = createHash('sha256')
    const buffer = Buffer.allocUnsafe(256 * 1024)
    let pos = 0
    while (pos < expected.size) {
      if (signal) check(signal)
      const { bytesRead } = await fd.read(buffer, 0, Math.min(buffer.length, expected.size - pos), pos)
      if (!bytesRead) return false
      hash.update(buffer.subarray(0, bytesRead))
      pos += bytesRead
    }
    const end = await regular(file)
    return (
      end?.ino === start.ino &&
      end.dev === start.dev &&
      end.mtimeMs === start.mtimeMs &&
      end.size === expected.size &&
      hash.digest('hex') === expected.sha256
    )
  } finally {
    await fd.close()
  }
}

export async function verifyDownloaded(update: DownloadedUpdate): Promise<boolean> {
  try {
    return artifact({ size: update.size, sha256: update.sha256 }) && (await matches(update.path, update))
  } catch {
    return false
  }
}

// This folder may also contain files managed by the installer. Never walk
// subdirectories or follow links, and only prune this downloader's stale files.
async function prune(dir: string) {
  const cutoff = Date.now() - 7 * 86400000
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const item of entries) {
    if (!item.isFile() || !/^(?:geopulse|brandcitelab)-team-[0-9a-f]{64}\.(?:dmg|zip)(?:\.part)?$/.test(item.name)) continue
    const name = path.join(dir, item.name)
    if (inProgress.has(name.replace(/\.part$/, ''))) continue
    const info = await regular(name).catch(() => null)
    if (info && info.mtimeMs < cutoff) await fs.unlink(name).catch(() => {})
  }
}

async function room(dir: string, bytes: number) {
  const stat = await fs.statfs(dir, { bigint: true })
  if (stat.bavail * stat.bsize < BigInt(bytes)) throw new UpdateError('UPDATE_DISK')
}

async function append(fd: FileHandle, chunk: Uint8Array, position: number) {
  for (let i = 0; i < chunk.length; ) {
    const { bytesWritten } = await fd.write(chunk, i, chunk.length - i, position + i)
    if (!bytesWritten) throw new UpdateError('UPDATE_CACHE')
    i += bytesWritten
  }
}

type Selected = NonNullable<Awaited<ReturnType<typeof latest>>>
async function transfer(options: DownloadOptions, release: Selected, part: string) {
  const { base, keyId, info } = release
  const { version, notes, size, sha256, format } = info
  const url = base + '/artifacts/' + sha256 + '.' + format
  const status = await regular(part)
  const offset = status?.size ?? 0
  if (offset === size) return true
  if (offset > size) throw new UpdateError('UPDATE_INTEGRITY')
  await room(options.cacheDir, size - offset)
  const fd = await fs.open(
    part,
    constants.O_RDWR | constants.O_NOFOLLOW | (status ? 0 : constants.O_CREAT | constants.O_EXCL),
    0o600
  )
  try {
    const opened = await fd.stat()
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.size !== offset ||
      (status && (status.ino !== opened.ino || status.dev !== opened.dev))
    )
      throw new UpdateError('UPDATE_CACHE')
    return await request(options, url, keyId, offset, false, async (response, read) => {
      const range = response.headers.get('content-range')
      const length = response.headers.get('content-length')
      const encoding = response.headers.get('content-encoding')
      if (encoding && encoding !== 'identity') throw new UpdateError('UPDATE_INTEGRITY')
      let pos = 0
      if (
        response.status === 206 &&
        offset > 0 &&
        range === 'bytes ' + offset + '-' + (size - 1) + '/' + size
      )
        pos = offset
      else if (response.status !== 200 || range !== null) throw new UpdateError('UPDATE_INTEGRITY')
      if (length !== null && length !== String(size - pos)) throw new UpdateError('UPDATE_INTEGRITY')
      if (offset && !pos) {
        // Some proxies do not implement Range. A 200 is a fresh full response.
        await fd.truncate(0)
        await room(options.cacheDir, size)
      }
      options.onProgress({ version, notes, received: pos, size })
      let last = Date.now()
      for (let chunk = await read(); chunk; chunk = await read()) {
        check(options.signal)
        if (pos + chunk.length > size) throw new UpdateError('UPDATE_INTEGRITY')
        await append(fd, chunk, pos)
        pos += chunk.length
        if (pos < size && Date.now() - last >= 100) {
          options.onProgress({ version, notes, received: pos, size })
          last = Date.now()
        }
      }
      if (pos !== size) throw new UpdateError('UPDATE_NETWORK')
      await fd.sync()
      return true
    })
  } finally {
    await fd.close()
  }
}

export async function downloadUpdate(options: DownloadOptions): Promise<DownloadedUpdate | null> {
  const release = await latest(options)
  if (!release) return null
  const { info } = release
  const { version, notes, sha256, format, size } = info
  const dir = path.resolve(options.cacheDir)
  const target = path.join(dir, 'brandcitelab-team-' + sha256 + '.' + format)
  const part = target + '.part'
  if (inProgress.has(target)) throw new UpdateError('UPDATE_BUSY')
  inProgress.add(target)
  try {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    if (!(await fs.lstat(dir)).isDirectory()) throw new UpdateError('UPDATE_CACHE')
    await prune(dir)
    check(options.signal)
    if (!(await matches(target, info, options.signal))) {
      if (await regular(target)) await fs.unlink(target)
      const ready = await transfer(options, release, part)
      if (!ready) {
        if (await regular(part)) await fs.unlink(part)
        return null
      }
      check(options.signal)
      // Verify the complete bytes from disk, including any prefix retained
      // across quit or network loss. No unverified file gets an installable name.
      if (!(await matches(part, info, options.signal))) throw new UpdateError('UPDATE_INTEGRITY')
      check(options.signal)
      await fs.rename(part, target)
    }
    check(options.signal)
    options.onProgress({ version, notes, received: size, size })
    return { ...info, path: target }
  } catch (error) {
    const safe = diskError(error)
    if (safe.code === 'UPDATE_INTEGRITY' && (await regular(part).catch(() => null)))
      await fs.unlink(part).catch(() => {})
    throw safe
  } finally {
    inProgress.delete(target)
  }
}
