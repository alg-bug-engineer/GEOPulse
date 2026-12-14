import { createHash, randomUUID } from 'node:crypto'
import type { DesktopCloud } from '../cloud/client'
import type { VaultDatabase } from '../db/database'
import type {
  Balance,
  HostedCommand,
  HostedPreview,
  HostedResult,
  Receipt,
  Selection,
  Service
} from '../../hosted-types'
import { scrub } from '../db/archive'
import { publicLink } from '../cloud/snapshot'
import { parseHits } from '../search'

type Target = { feature: 'review'; id: string } | Exclude<Selection, { feature: 'review' }>
type Pending = {
  workspace: string
  project: string
  target: Target
  digest: string
  service: Service
  expires: number
}
type Row = Receipt & {
  conversation: string | null
  evidence: number | null
  query: string
  digest: string
  expires: number
}
type Quote = Service & { quoteId: string; expiresAt: number; remainingCredits: number }
type Verdict = {
  mentioned: boolean
  recommended: boolean
  misidentified: boolean
  cited_brand: boolean
  recommend_rank: number
  competitors_found: string[]
  loss_reason: string
  positive_tags: string[]
  negative_tags: string[]
  quote: string
  citation_ids: (number | string)[]
}
type Response = {
  requestId: string
  state: 'reserved' | 'released' | 'unknown' | 'settled'
  points: number
  model?: string
  value?: unknown
}
const api = '/api/v1/'
const hash = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex')
const stale = () => Error('项目、登录身份或证据已变化，请重新预览')
const fields = 'requestId,feature,provider,model,points,created,state'
function clean(x: unknown, max: number, optional = false) {
  if (typeof x !== 'string' || (!optional && !x.trim()) || Array.from(x).length > max)
    throw Error('请检查内容是否为空或超出托管长度限制')
  return x.trim()
}
function checkNames(...groups: string[][]) {
  for (const group of groups) {
    if (!Array.isArray(group) || group.length > 50) throw Error('每组品牌资料最多可发送 50 项')
    group.forEach((name) => clean(name, 250))
  }
}
function targetList(s: Selection): Target[] {
  if (s?.feature === 'matrix')
    return [
      {
        feature: 'matrix',
        industry: clean(s.industry, 250),
        persona: clean(s.persona, 1500, true),
        sellingPoints: clean(s.sellingPoints, 5000, true)
      }
    ]
  if (s?.feature === 'search') return [{ feature: 'search', query: clean(s.query, 400) }]
  if (s?.feature === 'review' && Array.isArray(s.ids) && s.ids.length && s.ids.length <= 100)
    return [...new Set(s.ids)].map((id) => ({ feature: 'review', id: clean(id, 160) }))
  throw Error('请选择 1–100 条有效原文')
}
function errorStatus(e: unknown) {
  return Number((e as { status?: number })?.status || 0)
}

export class HostedJobs {
  private drafts = new Map<string, Pending>()
  constructor(
    private db: VaultDatabase,
    private cloud: DesktopCloud
  ) {}
  private project(id: string) {
    const project = this.db.getProject(id)
    if (!project) throw stale()
    return project
  }
  private input(project: string, target: Target): Record<string, unknown> {
    const p = this.project(project)
    if (target.feature === 'search') return { query: target.query }
    if (target.feature === 'matrix') {
      clean(p.name, 250)
      checkNames(p.competitors)
      return {
        brand: p.name,
        competitors: p.competitors,
        industry: target.industry,
        persona: target.persona,
        sellingPoints: target.sellingPoints
      }
    }
    const c = this.db.getConversationDetail(target.id)
    if (!c?.evidenceId || c.projectId !== project || c.status !== 'success' || c.historicalAttempt) throw stale()
    const frozen = this.db.assessmentProject(c)
    if (!frozen) throw stale()
    clean(frozen.name, 250)
    checkNames(frozen.aliases, frozen.misAliases, frozen.competitors, frozen.ownedDomains)
    clean(c.promptText, 4000)
    clean(c.answerMarkdown, 40000)
    const citations = (c.citations || [])
      .filter((v) => v.citeType === 'cited')
      .map(({ id, url, title }) => {
        const link = publicLink(url)
        if (!id || !link) throw Error('直接引用网址无效或含敏感参数，请核对证据')
        clean(link, 3000)
        clean(title, 500, true)
        return { id, url: link, title }
      })
    if (citations.length > 60) throw Error('单条回答的直接引用超过 60 条，暂不支持托管判读')
    return {
      brand: frozen.name,
      aliases: frozen.aliases,
      misAliases: frozen.misAliases,
      competitors: frozen.competitors,
      ownedDomains: frozen.ownedDomains,
      question: c.promptText,
      answer: c.answerMarkdown,
      citations
    }
  }
  private row(workspace: string, project: string, requestId: string): Row {
    const row = this.db.db
      .prepare('SELECT * FROM hosted_requests WHERE workspace=? AND project=? AND requestId=?')
      .get(workspace, project, requestId) as Row | undefined
    if (!row) throw stale()
    return row
  }
  private receipt(id: string): Receipt {
    return this.db.db.prepare('SELECT ' + fields + ' FROM hosted_requests WHERE requestId=?').get(id) as Receipt
  }
  private save(workspace: string, project: string, key: string, result: Response): HostedResult {
    return this.db.db.transaction(() => {
      const r = this.row(workspace, project, key)
      if (
        result.requestId !== key ||
        result.points !== r.points ||
        !['settled', 'reserved', 'unknown', 'released'].includes(result.state)
      )
        throw Error('回执与原请求不一致，请核对订单')
      const out: HostedResult = this.receipt(key)
      if (r.state === 'settled' && result.state !== 'settled') return out
      if (result.state === 'settled') {
        if (!result.value || result.model !== r.model) throw Error('返回结果与已确认的模型不一致')
        if (r.feature === 'matrix') {
          const { prompts } = result.value as Pick<HostedResult, 'prompts'>
          if (
            !Array.isArray(prompts) ||
            !prompts.length ||
            !prompts.every((p) => typeof p.text === 'string' && p.text.trim())
          )
            throw Error('托管题库返回格式有误')
          out.prompts = prompts
        } else if (r.feature === 'search') {
          const hits = parseHits('tavily', result.value, this.project(project))
          out.run = { at: r.created, engine: 'tavily', query: r.query, hits }
          if (r.state !== 'settled')
            this.db.archive.begin(
              { project, provider: 'tavily', kind: '搜索结论' },
              { query: r.query, requestId: key, channel: 'hosted' }
            )('成功', out.run)
        } else if (r.state !== 'settled') {
          const c = this.db.getConversationDetail(r.conversation!)
          if (
            !c ||
            c.evidenceId !== r.evidence ||
            c.historicalAttempt ||
            hash(this.input(project, { feature: 'review', id: c.id })) !== r.digest
          ) {
            out.message = '已结算，证据已变化，未写入判读'
          } else {
            const v = result.value as Verdict
            const direct = new Set(c.citations?.filter((x) => x.citeType === 'cited').map((x) => x.id))
            if (
              ![v.mentioned, v.recommended, v.misidentified, v.cited_brand].every((b) => typeof b === 'boolean') ||
              typeof v.quote !== 'string' ||
              !c.answerMarkdown.includes(v.quote) ||
              ((v.mentioned || v.misidentified) && !v.quote.trim()) ||
              !Array.isArray(v.citation_ids) ||
              v.cited_brand !== Boolean(v.citation_ids.length) ||
              !v.citation_ids.every((id) => typeof id === 'number' && direct.has(id))
            )
              throw Error('归因与原文不一致，未写入判读')
            this.db.saveMachineAssessment(
              c.id,
              {
                mentioned: v.mentioned,
                recommended: v.recommended,
                misidentified: v.misidentified,
                citedBrand: v.cited_brand,
                recommendRank: v.recommend_rank,
                competitorsFound: v.competitors_found,
                lossReason: v.loss_reason,
                entityTags: { positive: v.positive_tags, negative: v.negative_tags },
                assessmentSource: 'model',
                assessmentVersion: r.provider + '/' + r.model
              },
              c.evidenceId
            )
            out.message = c.humanAudited ? '已记录模型判读，保留人工结论' : '已更新模型判读'
          }
        }
      }
      out.state = result.state
      this.db.db.prepare('UPDATE hosted_requests SET state=? WHERE requestId=?').run(result.state, key)
      return out
    })()
  }
  private async lookup(workspace: string, project: string, key: string) {
    const row = this.row(workspace, project, key)
    try {
      const result = await this.cloud.authenticated<Response>(api + 'jobs/' + encodeURIComponent(key))
      if ((await this.cloud.invoke({ type: 'state' })).account?.workspaceId !== workspace) throw stale()
      return this.save(workspace, project, key, result)
    } catch (e) {
      if (errorStatus(e) !== 404 || row.state !== 'unknown') throw e
      this.row(workspace, project, key)
      if (row.expires * 1000 <= Date.now()) {
        this.db.db
          .prepare("UPDATE hosted_requests SET state='expired' WHERE requestId=? AND state='unknown'")
          .run(key)
      }
      return this.receipt(key)
    }
  }
  async invoke(cmd: HostedCommand): Promise<Balance | Receipt[] | HostedPreview | HostedResult> {
    const account = (await this.cloud.invoke({ type: 'state' })).account
    if (!account) throw Error('请先登录云空间，托管调用无需绑定项目')
    const workspace = account.workspaceId,
      project = clean(cmd.projectId, 160)
    this.project(project)
    switch (cmd.type) {
      case 'history':
        return this.db.db
          .prepare(
            'SELECT ' +
              fields +
              " FROM hosted_requests WHERE workspace=? AND project=? ORDER BY state IN ('reserved','unknown') DESC, created DESC LIMIT 100"
          )
          .all(workspace, project) as Receipt[]
      case 'lookup':
        return this.lookup(workspace, project, clean(cmd.requestId, 64))
      case 'balance':
        return this.cloud.authenticated<Balance>(api + 'usage/balance')
      case 'preview': {
        const targets = targetList(cmd.selection)
        const feature = targets[0].feature
        const { services } = await this.cloud.authenticated<Balance>(api + 'usage/balance')
        const service = services[feature]
        if (
          !service?.enabled ||
          !service.provider ||
          !service.model ||
          !Number.isSafeInteger(service.points) ||
          service.points < 1
        )
          throw Error('本账号尚未开放该服务，仍可使用本地或自备密钥')
        this.drafts.clear()
        const items = targets.map((target) => {
          const input = this.input(project, target)
          const encoded = JSON.stringify(input)
          if (scrub(encoded) !== encoded) throw Error('所选资料可能含凭据或授权链接，请移除敏感内容后重试')
          const token = randomUUID()
          this.drafts.set(token, {
            workspace,
            project,
            target,
            digest: hash(input),
            service,
            expires: Date.now() + 600000
          })
          return { token, input }
        })
        return { feature, service, email: account.email, items }
      }
      case 'confirm': {
        const draft = this.drafts.get(cmd.token)
        this.drafts.delete(cmd.token)
        if (!draft || draft.project !== project || draft.workspace !== workspace || draft.expires < Date.now())
          throw stale()
        const { target, service, digest } = draft
        const feature = target.feature,
          input = this.input(project, target)
        if (hash(input) !== digest || cmd.maxPoints !== service.points) throw stale()
        const busy = () =>
          this.db.db
            .prepare(
              "SELECT 1 FROM hosted_requests WHERE workspace=? AND digest=? AND state IN ('unknown','reserved')"
            )
            .get(workspace, digest)
        if (busy()) throw Error('相同请求尚未完成，请从记录查询原单')
        const quote = await this.cloud.authenticated<Quote>(api + 'usage/quotes', {
          method: 'POST',
          body: { feature, input }
        })
        if (
          !quote.enabled ||
          quote.provider !== service.provider ||
          quote.model !== service.model ||
          quote.points !== cmd.maxPoints ||
          quote.priceVersion !== service.priceVersion ||
          !quote.quoteId ||
          !(quote.expiresAt * 1000 > Date.now())
        )
          throw Error('报价或供应商已变化，请重新预览')
        if (!(quote.remainingCredits >= quote.points)) throw Error('可用点数不足，已停止托管，原文仍可查看')
        if ((await this.cloud.invoke({ type: 'state' })).account?.workspaceId !== workspace) throw stale()
        if (busy() || hash(this.input(project, target)) !== digest) throw stale()
        const id = randomUUID(),
          conv = target.feature === 'review' ? this.db.getConversationDetail(target.id) : null
        this.db.db
          .prepare(
            "INSERT INTO hosted_requests(requestId,workspace,project,conversation,evidence,query,digest,feature,provider,model,points,expires,state,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'unknown',?)"
          )
          .run(
            id,
            workspace,
            project,
            conv?.id ?? null,
            conv?.evidenceId ?? null,
            target.feature === 'search' ? target.query : null,
            digest,
            feature,
            service.provider,
            service.model,
            service.points,
            quote.expiresAt,
            new Date().toISOString()
          )
        let result: Response
        try {
          result = await this.cloud.authenticated<Response>(api + 'jobs', {
            method: 'POST',
            body: { feature, input, quoteId: quote.quoteId, requestId: id, maxPoints: cmd.maxPoints }
          })
        } catch (e) {
          const status = errorStatus(e)
          if (status >= 400 && status < 500 && status !== 408) {
            this.db.db
              .prepare("UPDATE hosted_requests SET state='rejected' WHERE requestId=? AND state='unknown'")
              .run(id)
            if (status === 402) throw Error('权益或额度不足，已停止托管，原文仍可查看')
            throw e
          }
          // No resubmission on transport failure, including after process restart.
          if ((await this.cloud.invoke({ type: 'state' })).account?.workspaceId !== workspace) throw stale()
          return this.lookup(workspace, project, id)
        }
        if ((await this.cloud.invoke({ type: 'state' })).account?.workspaceId !== workspace) throw stale()
        return this.save(workspace, project, id, result)
      }
      default:
        throw Error('未知的托管操作')
    }
  }
}
