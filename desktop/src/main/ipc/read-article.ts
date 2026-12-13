import electron from 'electron'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { VaultDatabase } from '../db/database'

const maxBytes = 2 * 1024 * 1024
const blocked = new BlockList()
for (const block of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20'
]) {
  const [address, size] = block.split('/')
  blocked.addSubnet(address, Number(size), address.includes(':') ? 'ipv6' : 'ipv4')
}

// Accept global unicast IPv6 only. In particular this excludes IPv4-mapped,
// NAT64, loopback, link-local, unique local and multicast addresses.
export function isPublicAddress(address: string) {
  if (isIP(address) === 4) return !blocked.check(address)
  return isIP(address) === 6 && /^[23][0-9a-f]{3}:/i.test(address) && !address.includes('%') && !blocked.check(address, 'ipv6')
}

class ReaderError extends Error {}
const denied = () => new ReaderError('仅支持公开网页，不支持内网地址、带凭据的链接或跨站跳转。')

function publicUrl(raw: string, from?: URL) {
  if (raw.length > 4096 || /[\x00-\x20\\]/.test(raw)) throw denied()
  let url: URL
  try { url = new URL(raw, from) } catch { throw denied() }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port || !host) throw denied()
  if ([...url.searchParams.keys()].some(key => /^(?:api[_-]?key|access[_-]?token|token|auth|signature|x-amz-signature)$/i.test(key))) throw denied()
  if (isIP(host) ? !isPublicAddress(host) : !host.includes('.') || /\.(local|localhost|internal|home\.arpa)$/i.test(host)) throw denied()
  if (from && (from.hostname !== url.hostname || (from.protocol === 'https:' && url.protocol !== 'https:'))) throw denied()
  return url
}

const entities: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ',
  mdash: '—', ndash: '–', middot: '·', hellip: '…', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’'
}
function decodeText(text: string) {
  return text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,10});/gi, (raw, name: string) => {
    if (!name.startsWith('#')) return Object.hasOwn(entities, name) ? entities[name] : raw
    const n = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : ''
  }).replace(/[\x00-\x08\x0b-\x1f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
}

// Scan excluded regions once, including malformed pages with many open tags
// but no closing tag. No network content is rendered or evaluated.
function visibleHtml(html: string) {
  const opening = /<!--|<(script|style|noscript|svg|template|iframe|nav|footer|aside|form)\b[^<>]*>/gi
  const pieces: string[] = []
  let cursor = 0, tag
  while ((tag = opening.exec(html))) {
    pieces.push(html.slice(cursor, tag.index))
    const close = tag[1] ? new RegExp('</' + tag[1] + '\\s*>', 'gi') : /-->/g
    close.lastIndex = opening.lastIndex
    if (!close.exec(html)) return pieces.join(' ')
    opening.lastIndex = cursor = close.lastIndex
  }
  pieces.push(html.slice(cursor))
  return pieces.join(' ')
}

function section(source: string, name: string) {
  const open = new RegExp('<' + name + '\\b[^<>]*>', 'i').exec(source)
  if (!open) return ''
  const start = open.index + open[0].length
  const close = new RegExp('</' + name + '\\s*>', 'gi')
  close.lastIndex = start
  return source.slice(start, close.exec(source)?.index)
}

export function articleText(bytes: Buffer, contentType: string) {
  const plain = /^text\/plain\b/i.test(contentType)
  const charset = /charset\s*=\s*["']?([\w-]+)/i
  const label = contentType.match(charset)?.[1] ||
    (!plain && bytes.toString('latin1', 0, 4096).match(/<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i)?.[1]) || 'utf-8'
  let raw: string
  try { raw = new TextDecoder(label).decode(bytes) } catch { throw new ReaderError('原网页使用了不支持的字符编码。') }
  let title = '', text = raw.trim()
  if (!plain) {
    const source = visibleHtml(raw)
    title = (section(source, 'title') || section(source, 'h1')).replace(/<[^<>]*>/g, '')
    title = decodeText(title).replace(/\s+/g, ' ').trim().slice(0, 160)
    const body = section(source, 'article') || section(source, 'main') ||
      section(source, 'body') || source.slice(/<\/head\s*>/i.exec(source)?.index ?? 0)
    text = decodeText(body.replace(/\s+/g, ' ')
      .replace(/<\/?(?:p|div|li|section|h[1-6]|br|tr|blockquote|figure)\b[^<>]*>/gi, '\n')
      .replace(/<\/?(?:td|th)\b[^<>]*>/gi, ' ')
      .replace(/<[^<>]*>/g, ''))
      .split('\n').map(line => line.trim()).filter(Boolean).join('\n')
  }
  if (text.length < 50) throw new ReaderError('未识别到足够的公开正文，页面可能需要登录或动态加载。')
  return { title, text: text.slice(0, 24000) }
}

async function fetchPage(url: URL, signal: AbortSignal, hops = 0): Promise<{url:string;title:string;text:string}> {
  const addresses = await dns.lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true })
  if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) throw denied()
  signal.throwIfAborted()
  const pin = addresses.find(a => a.family === 4) || addresses[0]
  const transport = url.protocol === 'https:' ? https : http
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    // No Electron session, auth, cookies, referrer or pooled socket. Keep
    // hostname for TLS certificate verification but pin the checked address.
    transport.get(url, {
      signal, agent: false, family: pin.family, maxHeaderSize: 16384,
      lookup: (_host, _options, cb) => cb(null, pin.address, pin.family)
    }, resolve).once('error', reject)
  })
  try {
    const status = response.statusCode || 0
    const { location } = response.headers
    if ([301, 302, 303, 307, 308].includes(status) && location) {
      if (hops >= 2) throw denied()
      return fetchPage(publicUrl(location, url), signal, hops + 1)
    }
    if (status !== 200) throw new ReaderError('网页未返回公开正文（HTTP ' + status + '）。')
    const type = response.headers['content-type'] || ''
    if (!/^(?:text\/(?:plain|html)|application\/xhtml\+xml)\s*(?:;|$)/i.test(type) ||
      (response.headers['content-encoding'] || 'identity') !== 'identity') throw new ReaderError('仅支持直接返回文字或 HTML 的网页。')
    const tooLarge = new ReaderError('网页大小超过 2 MB。')
    let length = 0
    if (Number(response.headers['content-length']) > maxBytes) throw tooLarge
    const parts: Buffer[] = []
    for await (const chunk of response) {
      length += chunk.length
      if (length > maxBytes) throw tooLarge
      parts.push(chunk)
    }
    return { url: url.href, ...articleText(Buffer.concat(parts), type) }
  } finally { response.destroy() }
}

export async function readArticle(db: VaultDatabase, projectId: string, url: string) {
  if (typeof projectId !== 'string' || typeof url !== 'string' || !projectId || url.length > 4096) throw denied()
  const source = db.db.prepare("SELECT title FROM citations WHERE project_id = ? AND cite_type = 'cited' AND url = ? LIMIT 1")
    .get(projectId, url) as {title: string} | undefined
  if (!source) throw new ReaderError('该链接不在当前项目的正文引用中。')
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new ReaderError('读取超时，请稍后重试。'))
        controller.abort()
      }, 10000)
    })
    const page = await Promise.race([fetchPage(publicUrl(url), controller.signal), timeout])
    return {...page, title: page.title || source.title?.slice(0, 160) || ''}
  } catch (error) {
    if (error instanceof ReaderError) throw error
    throw new ReaderError('暂时无法读取该网站的公开正文。')
  } finally { clearTimeout(timer) }
}

export function registerArticleReader(db: VaultDatabase) {
  electron.ipcMain.handle('studio:readArticle', (_e, projectId: string, url: string) => readArticle(db, projectId, url))
}
