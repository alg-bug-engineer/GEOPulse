import { createHash, verify } from 'node:crypto'
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import defaults from '../../../../shared/adapters/default-rules.json'
import type { VaultDatabase } from '../db/database'
import type { AdapterRuleMeta } from '../../shared-types'
import type { PageAdapterRule } from '../capture/page-scripts'

type Rule = PageAdapterRule & { sseUrlPatterns: string[]; version: string; strategy: string }
type Rules = Record<string, Rule>
interface Pack {
  version: string
  platforms: Rules
  source: 'manual' | 'remote' | 'builtin'
}
interface Patch {
  version: string
  platforms: Record<string, Record<string, unknown>>
  source: 'manual' | 'remote'
}
interface Manifest {
  version?: string
  sha256?: string
  ticket?: string
  withdrawn: string[]
}
const base = Object.fromEntries(
  Object.entries(defaults.platforms).map(([k, v]) => [k, { ...v, version: defaults.version, strategy: k + '-v1' }])
) as Rules
const builtin: Pack = { version: defaults.version, platforms: base, source: 'builtin' }
const fields = [
  'inputSelectors',
  'sendSelectors',
  'messageSelectors',
  'stopBtnSelectors',
  'sseUrlPatterns',
  'captchaPatterns'
]
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const validVersion = (v: unknown): v is string => typeof v === 'string' && /^\d{4}(?:\.\d{1,6}){3}$/.test(v)
const newer = (v: string, prior: string) => v.localeCompare(prior, 'en', { numeric: true }) > 0
function validate(raw: unknown, prior: Pack, source: Pack['source'], cache = false): Pack {
  if (
    !object(raw) ||
    !validVersion(raw.version) ||
    !object(raw.platforms) ||
    !Object.keys(raw.platforms).length ||
    Object.keys(raw).some((k) => !['version', 'platforms'].includes(k) && !(cache && k === 'source'))
  )
    throw Error('规则包格式或版本无效')
  const platforms = { ...prior.platforms }
  for (const [k, patch] of Object.entries(raw.platforms)) {
    if (!Object.hasOwn(base, k) || !object(patch) || !Object.keys(patch).length) throw Error('未知平台或空规则')
    const next = { ...platforms[k], version: raw.version }
    for (const [name, value] of Object.entries(patch)) {
      if (cache && name === 'version' && validVersion(value)) {
        next.version = value
        continue
      }
      // Installed defaults may use CSS combinators beyond the remote subset.
      if (fields.includes(name) && JSON.stringify(value) === JSON.stringify(Reflect.get(base[k], name))) {
        Reflect.set(next, name, value)
        continue
      }
      if (!fields.includes(name)) {
        // Origins, redirects and parser strategies are pinned by the installed app.
        if (!Object.hasOwn(base[k], name) || JSON.stringify(value) !== JSON.stringify(Reflect.get(base[k], name)))
          throw Error('不支持的规则字段、域名或解析策略')
        continue
      }
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > 32 ||
        value.some(
          (s) =>
            typeof s !== 'string' ||
            !s.trim() ||
            s.length > 240 ||
            /[\u0000-\u001f{};<>]|=>|javascript:|https?:|(?:function|eval|alert|fetch|require|import|url)\s*\(/i.test(
              s
            ) ||
            (name === 'sseUrlPatterns' && !/^\/?[\w/-]{4,120}$/.test(s)) ||
            (name.endsWith('Selectors') && (!/^[.#\w\[\u4e00-\u9fff]/.test(s) || !balanced(s)))
        )
      )
        throw Error('规则内容无效，请检查选择器及匹配条件')
      Reflect.set(next, name, value)
    }
    platforms[k] = next
  }
  return { version: raw.version, platforms, source }
}
// Keep the actual fields each update supplied. A later change to a send button
// must not implicitly reinstall a withdrawn input selector from the same site.
function replay(history: Patch[]) {
  return history.reduce((pack, { version, platforms, source }) => {
    if (source !== 'manual' && source !== 'remote') throw Error('规则来源无效')
    return validate({ version, platforms }, pack, source)
  }, builtin)
}
function compact(history: Patch[]) {
  // Bound local storage per field, so frequent changes on one platform cannot
  // evict another platform's last usable selectors.
  const counts = new Map<string, number>()
  return history.slice().reverse().filter(({ platforms }) => {
    let keep = false
    for (const [site, patch] of Object.entries(platforms)) {
      for (const field of Object.keys(patch)) {
        const key = site + '.' + field
        const count = counts.get(key) || 0
        if (count < 4) keep = true
        counts.set(key, count + 1)
      }
    }
    return keep
  }).reverse()
}

// Earlier clients only stored the active and previous merged snapshots.
function fromSnapshot(pack: Pack, prior = builtin): Patch[] {
  if (pack.source === 'builtin') return []
  const edits: Patch[] = []
  for (const [site, rule] of Object.entries(pack.platforms)) {
    if (rule.version === defaults.version) continue
    const before = prior.platforms[site]
    const values = Object.entries(rule).filter(([name]) => fields.includes(name))
    const changed = values.filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(Reflect.get(before, name)))
    if (rule.version === before.version && !changed.length) continue
    edits.push({
      version: rule.version,
      source: pack.source,
      platforms: { [site]: Object.fromEntries(changed.length ? changed : values) }
    })
  }
  return edits.sort((a, b) => a.version.localeCompare(b.version, 'en', { numeric: true }))
}
function balanced(value: string) {
  let quote = '',
    stack = ''
  for (const ch of value) {
    if (quote) {
      if (quote === ch) quote = ''
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '[' || ch === '(') stack += ch
    if (ch === ']' || ch === ')') {
      if (!stack || stack.at(-1) !== (ch === ']' ? '[' : '(')) return false
      stack = stack.slice(0, -1)
    }
  }
  return !stack && !quote
}
function keyPem() {
  const file = path.join(app.getAppPath(), 'resources', 'adapter-public.pem')
  if (!fs.existsSync(file)) throw Error('当前客户端未配置规则验签公钥，已保留现有规则')
  return fs.readFileSync(file, 'utf8')
}
export class Adapters {
  constructor(private db: VaultDatabase) {}
  private current(key = 'adapter_rules'): Pack {
    const raw = this.db.getKv<Pack | null>(key, null)
    if (!raw) return builtin
    try {
      return validate(
        raw,
        builtin,
        raw.source === 'remote' ? 'remote' : raw.source === 'builtin' ? 'builtin' : 'manual',
        true
      )
    } catch {
      return builtin
    }
  }
  rules() {
    return this.current().platforms
  }
  meta(): AdapterRuleMeta {
    const pack = this.current()
    return {
      version: pack.version,
      source: pack.source,
      isCustom: pack.source !== 'builtin',
      platformCount: Object.keys(pack.platforms).length,
      previous: this.db.getKv<Pack | null>('adapter_prev', null)?.version,
      platforms: Object.values(pack.platforms).map((p) => ({ name: p.name, version: p.version })),
      message:
        this.db.getKv('adapter_message', '') ||
        (pack === builtin && this.db.getKv('adapter_rules', null) ? '旧包不符合规则约束，已使用内置版本' : '')
    }
  }
  private history(key: 'adapter_rules' | 'adapter_prev'): Patch[] {
    const pack = this.current(key)
    if (pack.source === 'builtin') return []
    const cached = this.db.getKv<Patch[]>(key + '_history', [])
    try {
      if (JSON.stringify(replay(cached)) === JSON.stringify(pack)) return cached
    } catch {
      // Fall back to validated snapshots if the local history is invalid.
    }
    const prior = key === 'adapter_rules' ? this.current('adapter_prev') : builtin
    return [...fromSnapshot(prior), ...fromSnapshot(pack, prior)]
  }
  private store(next: Pack, patch?: Patch) {
    this.db.db.transaction(() => {
      const history = this.history('adapter_rules')
      this.db.setKv('adapter_prev', this.current())
      this.db.setKv('adapter_prev_history', history)
      this.db.setKv('adapter_rules', next)
      this.db.setKv('adapter_rules_history', patch ? compact([...history, patch]) : [])
      this.db.setKv('adapter_message', '')
      if (patch?.source === 'remote') this.db.setKv('adapter_highest', next.version)
    })()
    return this.meta()
  }
  manual(raw: string) {
    if (Buffer.byteLength(raw) > 131072) throw Error('规则包过大')
    const patch = JSON.parse(raw)
    const next = validate(patch, this.current(), 'manual')
    if (this.db.getKv<string[]>('adapter_withdrawn', []).includes(next.version)) throw Error('此版本已撤回')
    return this.store(next, { ...patch, source: 'manual' })
  }
  reset() {
    return this.store(builtin)
  }
  rollback() {
    if (!this.db.getKv('adapter_prev', null)) throw Error('没有可回退的版本')
    const withdrawn = this.db.getKv<string[]>('adapter_withdrawn', [])
    const prior = this.history('adapter_prev').filter((p) => !withdrawn.includes(p.version))
    this.db.db.transaction(() => {
      this.db.setKv('adapter_rules', replay(prior))
      this.db.setKv('adapter_rules_history', prior)
      this.clearPrevious()
      this.db.setKv('adapter_message', '')
    })()
    return this.meta()
  }
  private clearPrevious() {
    this.db.db.prepare("DELETE FROM app_kv WHERE key IN ('adapter_prev','adapter_prev_history')").run()
  }
  private withdraw(versions: string[]) {
    return this.db.db.transaction(() => {
      this.db.setKv('adapter_withdrawn', versions)
      let changed = false
      // Recover the current lineage before editing the legacy previous snapshot.
      for (const key of ['adapter_rules', 'adapter_prev'] as const) {
        const history = this.history(key)
        const kept = history.filter((p) => !versions.includes(p.version))
        if (kept.length === history.length) continue
        this.db.setKv(key, replay(kept))
        this.db.setKv(key + '_history', kept)
        if (key === 'adapter_rules') changed = true
      }
      if (JSON.stringify(this.current()) === JSON.stringify(this.current('adapter_prev'))) this.clearPrevious()
      if (changed) this.db.setKv('adapter_message', '部分规则已撤回，已恢复受影响的平台规则')
      return changed
    })()
  }
  async check(
    get: <T>(path: string, options?: { method: string; body: unknown }) => Promise<T>,
    publicKey?: string
  ) {
    const current = this.current()
    try {
      const manifest = await get<Manifest>(
        '/api/v1/adapters/manifest?platform=all&version=' +
          current.version +
          '&clientVersion=' +
          encodeURIComponent(app.getVersion())
      )
      if (!Array.isArray(manifest.withdrawn) || !manifest.withdrawn.every(validVersion))
        throw Error('规则清单无效')
      const withdrawn = [...new Set([...this.db.getKv<string[]>('adapter_withdrawn', []), ...manifest.withdrawn])]
      if (withdrawn.length && this.withdraw(withdrawn)) return this.meta()
      if (!manifest.ticket) {
        this.db.setKv('adapter_message', '暂无新规则')
        return this.meta()
      }
      if (
        !/^[\w-]{16,128}$/.test(manifest.ticket) ||
        !validVersion(manifest.version) ||
        withdrawn.includes(manifest.version)
      )
        throw Error('规则清单无效')
      const highest = this.db.getKv('adapter_highest', defaults.version)
      if (!newer(manifest.version, highest) || !newer(manifest.version, current.version)) {
        this.db.setKv('adapter_message', '已保留当前版本，未重复安装旧包')
        return this.meta()
      }
      const signed = await get<{ payload: string; signature: string }>('/api/v1/adapters/download', {
        method: 'POST',
        body: { ticket: manifest.ticket }
      })
      if (typeof signed.payload !== 'string' || signed.payload.length > 180000) throw Error('规则包容量超限')
      const buf = Buffer.from(signed.payload, 'base64')
      if (createHash('sha256').update(buf).digest('hex') !== manifest.sha256) throw Error('规则包摘要不匹配')
      if (!verify(null, buf, publicKey || keyPem(), Buffer.from(signed.signature, 'base64')))
        throw Error('规则包签名无效')
      const patch = JSON.parse(buf.toString())
      const next = validate(patch, current, 'remote')
      if (
        next.version !== manifest.version ||
        this.db.getKv<string[]>('adapter_withdrawn', []).includes(next.version) ||
        !newer(next.version, this.db.getKv('adapter_highest', defaults.version)) ||
        JSON.stringify(this.current()) !== JSON.stringify(current)
      )
        throw Error('规则版本已变化，请重新检查')
      return this.store(next, { ...patch, source: 'remote' })
    } catch (err) {
      if (!this.db.db.open) return
      const msg =
        err instanceof Error && /^(规则|不支持|当前客户端|未知平台)/.test(err.message)
          ? err.message
          : '未能检查规则，请检查网络和订阅状态。仍可使用已缓存规则。'
      this.db.setKv('adapter_message', msg)
      return this.meta()
    }
  }
}
