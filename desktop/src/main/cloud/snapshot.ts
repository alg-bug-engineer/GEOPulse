import { createHash } from 'node:crypto'
import { BlockList, isIP } from 'node:net'
import { isProgressOnly, monitoringMetrics } from '../../../../shared/metrics/four-dim-scorer.js'
import type { CloudScope } from '../../cloud-types'
import type { Conversation, Project } from '../../shared-types'
import { scrub } from '../db/archive'
import type { VaultDatabase } from '../db/database'
import type { OutboxRow } from './store'

export const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const seconds = (date: string) => Math.floor(Date.parse(date) / 1000)

export function checkedScope(input: CloudScope, consent?: CloudScope): CloudScope {
  const scope = { answers: false, citations: false, publications: false, searches: false }
  for (const key of Object.keys(scope) as (keyof CloudScope)[]) {
    if (typeof input?.[key] !== 'boolean' || (input[key] && consent && !consent[key]))
      throw Error('同步范围无效或超出本项目的授权')
    scope[key] = input[key]
  }
  return scope
}

export function profile(project: Project) {
  const labels = (values: string[]) =>
    values.filter((v) => typeof v === 'string' && v.trim()).map((v) => scrub(v.trim()))
  return {
    name: scrub(project.name),
    aliases: labels(project.aliases),
    ownedDomains: labels(project.ownedDomains),
    competitors: labels(project.competitors)
  }
}

const privateAddresses = new BlockList()
for (const cidr of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.2.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3',
  '::/127',
  'fe80::/10',
  'fc00::/7',
  'ff00::/8',
  '2001:db8::/32'
]) {
  const [ip, prefix] = cidr.split('/')
  privateAddresses.addSubnet(ip, Number(prefix), ip.includes(':') ? 'ipv6' : 'ipv4')
}
const chatHost =
  /(?:^|\.)(?:doubao\.com|deepseek\.com|yuanbao\.tencent\.com|kimi\.com|moonshot\.cn|chatgpt\.com|chat\.openai\.com|perplexity\.ai)$/

// A signed link can grant access to a private page. Strip tracking information
// and reject links that carry any credentials, even if the title is public.
export function publicLink(raw: string) {
  try {
    const u = new URL(raw)
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return ''
    const host = u.hostname.replace(/^\[|\]$|\.$/g, '')
    if ((!isIP(host) && !host.includes('.')) || /(?:^|\.)(?:localhost|local)$/.test(host)) return ''
    if (isIP(host) && privateAddresses.check(host, host.includes(':') ? 'ipv6' : 'ipv4')) return ''
    if (
      chatHost.test(host) &&
      /^\/(?:chat|c|a\/chat|conversation|search|thread)(?:\/|$)/i.test(decodeURIComponent(u.pathname))
    )
      return ''
    u.hash = ''
    for (const key of [...u.searchParams.keys()]) {
      if (/(?:token|secret|password|signature|^sig$|session|authorization|api.?key|^key$)/i.test(key))
        return ''
      if (/^(utm_|spm|gclid$|fbclid$|flow_extra$|f_link_type$)/i.test(key)) u.searchParams.delete(key)
    }
    u.searchParams.sort()
    return u.href.length <= 4096 ? u.href : ''
  } catch {
    return ''
  }
}

function searchWindow(vault: VaultDatabase, project: string) {
  const ids = vault.db
    .prepare(
      `SELECT id FROM activity WHERE project=? AND kind='搜索结论'
     AND provider NOT IN ('local','wiki') AND output IS NOT NULL ORDER BY id DESC LIMIT 20`
    )
    .pluck()
    .all(project) as number[]
  return ids.flatMap((id) => {
    const r = vault.archive.searchRun(id)
    if (
      !r ||
      !['tavily', 'deepseek', 'baidu', 'volcano'].includes(r.engine) ||
      r.error ||
      !Number.isFinite(seconds(r.at)) ||
      !Array.isArray(r.hits)
    )
      return []
    return [
      {
        at: seconds(r.at),
        engine: r.engine,
        urls: r.hits
          .map((h) => publicLink(h.url))
          .filter(Boolean)
          .slice(0, 100)
      }
    ]
  })
}

function publications(vault: VaultDatabase, project: string) {
  return vault.listWorkItems(project).flatMap((item) => {
    const url = publicLink(item.publishedUrl || '')
    const at = seconds(item.publishedAt || '')
    return url && Number.isFinite(at) ? [{ url, publishedAt: at }] : []
  })
}

interface Planned {
  taskSlot: number
  promptId: string
  promptText: string
  stage: string
  platform: string
  platformKey: string
  errorCode?: string
  status?: string
}

// Build an allowlist from the effective task, never spread a Conversation,
// task definition, project or raw activity into the upload.
function record(plan: Planned, c: Conversation | undefined, scope: CloudScope, selected: boolean) {
  const { taskSlot, promptText, platformKey } = plan
  const status =
    c?.status === 'captcha_aborted'
      ? 'captcha'
      : (c?.status ?? (plan.status === 'done' ? 'failed' : plan.status || 'pending'))
  const error = c?.errorCode || plan.errorCode
  const valid = c?.status === 'success'
  const answer = valid && selected && scope.answers
  const sources = valid && selected && scope.citations
  return {
    recordId: sha(JSON.stringify([taskSlot, platformKey, 1])),
    taskSlot,
    sampleIndex: 1,
    promptId: plan.promptId,
    promptText: scrub(promptText),
    platformKey,
    platform: plan.platform,
    stage: plan.stage,
    status,
    errorCode: error && /^[A-Z_0-9]{1,80}$/.test(error) ? error : undefined,
    capturedAt: c && Number.isFinite(seconds(c.capturedAt)) ? seconds(c.capturedAt) : undefined,
    answerMarkdown: answer ? scrub(c.answerMarkdown) : undefined,
    citations: sources
      ? (c.citations || []).flatMap((item) => {
          const url = publicLink(item.url)
          return url ? [{ url, title: scrub(item.title), citeType: item.citeType }] : []
        })
      : undefined,
    ...(valid
      ? {
          mentioned: c.mentioned,
          recommended: c.recommended,
          misidentified: c.misidentified,
          citedBrand: c.citedBrand,
          humanAudited: c.humanAudited,
          needsReview: Boolean(c.needsReview),
          assessmentSource: c.assessmentSource,
          assessmentVersion: c.assessmentVersion ? scrub(c.assessmentVersion) : undefined,
          evidenceRevision: c.evidenceRevision
        }
      : {})
  }
}

function collect(vault: VaultDatabase, row: OutboxRow) {
  const projectId = row.project_id,
    batchId = row.batch_id
  const batch = vault.listBatches(projectId).find((b) => b.id === batchId)
  const frozen = vault.patrol.load(batchId)
  const project = frozen?.project ?? vault.getProject(projectId)
  if (
    !batch ||
    !project ||
    project.id !== projectId ||
    !['completed', 'partial'].includes(batch.status) ||
    batch.ambiguousLegacy
  )
    throw Error('本轮未完成或题位不明')
  const brand = profile(project)
  const scope = checkedScope(JSON.parse(row.scope))
  const selected = row.selection ? new Set<string>(JSON.parse(row.selection)) : null
  const rows = vault.queryConversations({ projectId, batchId })
  const matches = new Map(rows.map((c) => [JSON.stringify([c.taskSlot, c.platformKey]), c]))
  const chosen = (c?: Conversation) => Boolean(c && (!selected || selected.has(c.id)))
  const records = frozen
    ? frozen.tasks.map((t, i) => {
        const taskSlot = t.slot ?? i
        const c = matches.get(JSON.stringify([taskSlot, t.platformKey]))
        return record(
          {
            taskSlot,
            promptId: t.prompt.id,
            promptText: t.prompt.text,
            stage: t.prompt.stage,
            platform: t.platformLabel,
            platformKey: t.platformKey,
            status: t.status,
            errorCode: t.errorCode
          },
          c,
          scope,
          chosen(c)
        )
      })
    : rows
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((c, taskSlot) =>
          record(
            {
              taskSlot,
              promptId: c.promptId || sha(c.promptText),
              promptText: c.promptText,
              platformKey: c.platformKey,
              platform: c.platform,
              stage: c.stage
            },
            c,
            scope,
            chosen(c)
          )
        )
  if (!records.length || records.length > batch.totalTasks) throw Error('计划数和可同步任务不一致')
  const prompts = Array.from(
    new Set(records.map((r) => JSON.stringify([r.taskSlot, r.promptId, r.promptText, r.stage])))
  ).sort()
  const platformRules =
    frozen &&
    [...new Set(records.map((r) => r.platformKey))]
      .sort()
      .map((k) => [k, sha(JSON.stringify(frozen.rules[k] || {}))])
  const conditions = frozen
    ? JSON.stringify({ newChat: frozen.options.useNewChat !== false, rules: platformRules })
    : 'legacy-' + row.run_id
  const metadata = {
    brand,
    plannedSteps: batch.totalTasks,
    startedAt: seconds(batch.startedAt),
    completedAt: seconds(batch.finishedAt || batch.startedAt),
    brandVersion: sha(JSON.stringify(brand)),
    promptVersion: sha(JSON.stringify(prompts)),
    conditions,
    publications: scope.publications ? publications(vault, projectId) : undefined,
    searches: scope.searches ? searchWindow(vault, projectId) : undefined
  }
  // Store these local diagnostics separately. Server metrics are recomputed
  // from the authorized records and never trust client-side percentages.
  const metrics = monitoringMetrics(brand, records, batch.totalTasks)
  metrics.unexecuted += records.filter((r) => r.status === 'pending').length
  const verified = records.filter((r) => r.status === 'success' && r.answerMarkdown && r.citations)
  const sourceMetrics = monitoringMetrics(brand, verified, verified.length)
  return { metadata, records, scope, metrics, sourceMetrics }
}
type Data = ReturnType<typeof collect>

function pageKey(url: string) {
  const page = new URL(url)
  page.pathname = page.pathname.replace(/\/+$/, '') || '/'
  return page.href
}

// Count a hit once per response and only inside the correct time window.
// The previous sample must itself have been consented to by this workspace.
function pair(earlier: Data, current: Data, publication: { url: string; publishedAt: number }) {
  const page = pageKey(publication.url)
  const eligible = (at: number, after: boolean) => at >= publication.publishedAt === after
  function keyed(data: Data, after: boolean) {
    return new Map(
      data.records.map((r) => [
        JSON.stringify([
          r.platformKey,
          r.taskSlot,
          r.sampleIndex,
          r.promptId,
          r.promptText,
          data.metadata.promptVersion,
          data.metadata.conditions
        ]),
        r.status === 'success' &&
        r.answerMarkdown?.trim() &&
        !isProgressOnly(r.answerMarkdown) &&
        r.errorCode !== 'INCOMPLETE_ANSWER' &&
        r.promptText.trim() &&
        r.capturedAt !== undefined &&
        eligible(r.capturedAt, after)
          ? r
          : undefined
      ])
    )
  }
  const before = keyed(earlier, false),
    after = keyed(current, true)
  const keys = [...new Set([...before.keys(), ...after.keys()])]
  const pairs = keys.filter((k) => before.get(k) && after.get(k))
  const known = pairs.filter((k) => before.get(k)?.citations && after.get(k)?.citations)
  function count({ metadata }: Data, map: typeof before, side: boolean) {
    const cited = (kind: string) =>
      known.filter((k) => map.get(k)?.citations?.some((c) => c.citeType === kind && pageKey(c.url) === page))
        .length
    const windows = metadata.searches?.filter(
      (r) => r.at >= metadata.startedAt && r.at <= metadata.completedAt && eligible(r.at, side)
    )
    return {
      direct: known.length ? cited('cited') : null,
      retrieved: known.length ? cited('retrieved_only') : null,
      citationTotal: known.length,
      search: windows?.length
        ? windows.filter((r) => r.urls.some((url) => pageKey(url) === page)).length
        : null,
      searchTotal: windows?.length ?? null
    }
  }
  return {
    ...publication,
    paired: pairs.length,
    missingBefore: keys.filter((k) => !before.get(k)).length,
    missingAfter: keys.filter((k) => !after.get(k)).length,
    before: count(earlier, before, false),
    after: count(current, after, true)
  }
}

export function snapshot(vault: VaultDatabase, row: OutboxRow) {
  const data = collect(vault, row)
  const previous =
    data.metadata.publications?.length &&
    (vault.db
      .prepare(
        `SELECT v.snapshot, v.version, b.cycle_number AS cycle FROM cloud_versions v
    JOIN sync_outbox o ON o.run_id=v.run_id AND o.version=v.version
    JOIN batches b ON o.batch_id=b.id
    WHERE o.binding_id=? AND b.cycle_number<(SELECT cycle_number FROM batches WHERE id=?)
    ORDER BY b.cycle_number DESC LIMIT 1`
      )
      .get(row.binding_id, row.batch_id) as {snapshot: string; version: number; cycle: number} | undefined)
  return compareSnapshots(data, previous ? JSON.parse(previous.snapshot) : undefined, previous || undefined)
}

// Recompute only the local comparison. Do not read today's project or change
// the approved records, the upload revision, or either cached snapshot.
export function compareSnapshots(data: Data, prior?: Data, baseline?: {cycle: number; version: number}) {
  const comparisons = prior
    ? data.metadata.publications?.map((publication) => pair(prior, data, publication))
    : undefined
  return {
    ...data, comparisons, previousStartedAt: prior?.metadata.startedAt,
    previousCycle: baseline?.cycle, previousVersion: baseline?.version
  }
}
export type Snapshot = ReturnType<typeof snapshot>

export function chunks(snapshot: Snapshot) {
  const result: string[] = []
  let current: string[] = [],
    size = 2,
    total = 0
  const max = 2 * 1024 * 1024
  for (const record of snapshot.records) {
    const data = JSON.stringify(record),
      bytes = Buffer.byteLength(data)
    if (bytes + 2 > max) throw Error('单条证据超出上传限制')
    if (size + bytes + Number(current.length > 0) > max) {
      result.push('[' + current.join(',') + ']')
      total += size
      current = []
      size = 2
    }
    size += bytes + Number(current.length > 0)
    current.push(data)
  }
  if (current.length) result.push('[' + current.join(',') + ']')
  if (result.length > 100 || total + size > 32 * 1024 * 1024) throw Error('批次超出上传限制')
  return result.map((data) => ({ digest: sha(data), data }))
}
