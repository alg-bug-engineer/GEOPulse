import { safeStorage } from 'electron'
import type { VaultDatabase } from '../db/database'
import { heuristicEvaluateAnswer } from '../../../../shared/metrics/four-dim-scorer.js'
import { buildDraftPrompt, buildEvalPrompt, buildMatrixPrompt } from '../../../../shared/prompts/prompts.js'
import type { CitationItem, LlmConfigView, Project, WorkItem } from '../../shared-types'

interface StoredProvider {
  id: string
  name: string
  vendor: string
  baseUrl: string
  models: string[]
  selectedModel: string
  encryptedKeyB64: string
  plainFallbackKey: string
  priceHint: string
  connected: boolean
  latency: string
}

interface StoredLlmConfig {
  mode: 'builtin' | 'byok'
  builtinBalance: number
  builtinTotal: number
  builtinUsedCalls: number
  selectedProviderId: string
  providers: StoredProvider[]
}

const DEFAULT_PROVIDERS: StoredProvider[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek 官方 API',
    vendor: '深度求索',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    selectedModel: 'deepseek-chat',
    encryptedKeyB64: '',
    plainFallbackKey: '',
    priceHint: '批量分析性价比高，100 题约 ¥0.35',
    connected: false,
    latency: '—'
  },
  {
    id: 'volcengine',
    name: '火山方舟（豆包大模型）',
    vendor: '字节跳动',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-1-5-pro-32k', 'doubao-1-5-thinking-pro'],
    selectedModel: 'doubao-1-5-pro-32k',
    encryptedKeyB64: '',
    plainFallbackKey: '',
    priceHint: '国内访问稳定，适合中文内容初稿生成',
    connected: false,
    latency: '—'
  },
  {
    id: 'qwen',
    name: '通义千问 Qwen API',
    vendor: '阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-plus', 'qwen-max'],
    selectedModel: 'qwen-plus',
    encryptedKeyB64: '',
    plainFallbackKey: '',
    priceHint: '消费品与电商卖点理解准确',
    connected: false,
    latency: '—'
  },
  {
    id: 'kimi',
    name: 'Kimi (Moonshot API)',
    vendor: '月之暗面',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['moonshot-v1-32k', 'kimi-latest'],
    selectedModel: 'moonshot-v1-32k',
    encryptedKeyB64: '',
    plainFallbackKey: '',
    priceHint: '适合长文本报告汇总与归纳',
    connected: false,
    latency: '—'
  },
  {
    id: 'openai',
    name: 'OpenAI API',
    vendor: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o'],
    selectedModel: 'gpt-4o-mini',
    encryptedKeyB64: '',
    plainFallbackKey: '',
    priceHint: '适合出海英文品牌监测与分析',
    connected: false,
    latency: '—'
  },
  {
    id: 'gemini',
    name: 'Google Gemini API',
    vendor: 'Google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    selectedModel: 'gemini-2.5-flash',
    encryptedKeyB64: '',
    plainFallbackKey: '',
    priceHint: '长上下文支持，适合多周期全量复盘',
    connected: false,
    latency: '—'
  }
]

function maskKey(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  if (s.length <= 10) return '••••••••'
  return `${s.slice(0, 7)}••••${s.slice(-4)}`
}

function safeParseJson<T>(raw: string): T | null {
  try {
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim()
    return JSON.parse(cleaned) as T
  } catch {
    const m = raw.match(/\{[\s\S]*\}/)
    if (m) {
      try {
        return JSON.parse(m[0]) as T
      } catch {
        return null
      }
    }
    return null
  }
}

export class LlmRouter {
  private readonly db: VaultDatabase

  constructor(db: VaultDatabase) {
    this.db = db
    this.ensureConfig()
  }

  private ensureConfig(): StoredLlmConfig {
    const existing = this.db.getKv<StoredLlmConfig | null>('llm_config', null)
    if (existing && Array.isArray(existing.providers) && existing.providers.length > 0) {
      return existing
    }
    const initial: StoredLlmConfig = {
      mode: 'builtin',
      builtinBalance: 30.0,
      builtinTotal: 30.0,
      builtinUsedCalls: 0,
      selectedProviderId: 'deepseek',
      providers: DEFAULT_PROVIDERS
    }
    this.db.setKv('llm_config', initial)
    return initial
  }

  private encryptSecret(raw: string): { encryptedKeyB64: string; plainFallbackKey: string } {
    const trimmed = raw.trim()
    if (!trimmed) return { encryptedKeyB64: '', plainFallbackKey: '' }
    try {
      if (safeStorage.isEncryptionAvailable()) {
        const buf = safeStorage.encryptString(trimmed)
        return { encryptedKeyB64: buf.toString('base64'), plainFallbackKey: '' }
      }
    } catch {
      // fallback if keychain unavailable in headless test
    }
    return { encryptedKeyB64: '', plainFallbackKey: trimmed }
  }

  private decryptSecret(p: StoredProvider): string {
    if (p.encryptedKeyB64) {
      try {
        if (safeStorage.isEncryptionAvailable()) {
          return safeStorage.decryptString(Buffer.from(p.encryptedKeyB64, 'base64'))
        }
      } catch {
        return ''
      }
    }
    return p.plainFallbackKey || ''
  }

  getConfig(): LlmConfigView {
    const cfg = this.ensureConfig()
    return {
      mode: cfg.mode,
      builtinBalance: cfg.builtinBalance,
      builtinTotal: cfg.builtinTotal,
      builtinUsedCalls: cfg.builtinUsedCalls,
      selectedProviderId: cfg.selectedProviderId,
      providers: cfg.providers.map((p) => {
        const key = this.decryptSecret(p)
        return {
          id: p.id,
          name: p.name,
          vendor: p.vendor,
          baseUrl: p.baseUrl,
          models: p.models,
          selectedModel: p.selectedModel,
          maskedKey: maskKey(key),
          hasKey: Boolean(key),
          priceHint: p.priceHint,
          connected: p.connected,
          latency: p.latency
        }
      })
    }
  }

  setMode(mode: 'builtin' | 'byok'): LlmConfigView {
    const cfg = this.ensureConfig()
    cfg.mode = mode
    this.db.setKv('llm_config', cfg)
    return this.getConfig()
  }

  selectProvider(providerId: string): LlmConfigView {
    const cfg = this.ensureConfig()
    if (cfg.providers.some((p) => p.id === providerId)) {
      cfg.selectedProviderId = providerId
      this.db.setKv('llm_config', cfg)
    }
    return this.getConfig()
  }

  saveProvider(providerId: string, rawKey: string | undefined, model?: string, baseUrl?: string): LlmConfigView {
    const cfg = this.ensureConfig()
    const prov = cfg.providers.find((p) => p.id === providerId)
    if (!prov) throw new Error('未知模型提供商')

    if (typeof rawKey === 'string') {
      // Ignore masked placeholder unchanged
      if (!rawKey.includes('••••')) {
        const enc = this.encryptSecret(rawKey)
        prov.encryptedKeyB64 = enc.encryptedKeyB64
        prov.plainFallbackKey = enc.plainFallbackKey
        prov.connected = Boolean(rawKey.trim())
        if (!rawKey.trim()) prov.latency = '—'
      }
    }
    if (model) prov.selectedModel = model
    if (baseUrl) prov.baseUrl = baseUrl.replace(/\/+$/, '')

    this.db.setKv('llm_config', cfg)
    return this.getConfig()
  }

  async testProvider(providerId: string, overrideKey?: string, overrideBaseUrl?: string, overrideModel?: string): Promise<{
    ok: boolean
    latencyMs: number
    error?: string
    config: LlmConfigView
  }> {
    const cfg = this.ensureConfig()
    const prov = cfg.providers.find((p) => p.id === providerId)
    if (!prov) throw new Error('未知模型提供商')

    if (overrideKey && !overrideKey.includes('••••')) {
      this.saveProvider(providerId, overrideKey, overrideModel, overrideBaseUrl)
    }
    const updatedCfg = this.ensureConfig()
    const target = updatedCfg.providers.find((p) => p.id === providerId)!
    const apiKey = this.decryptSecret(target)
    if (!apiKey) {
      throw new Error(`请先输入 ${target.name} 的 API Key`)
    }

    const start = Date.now()
    const url = `${(overrideBaseUrl || target.baseUrl).replace(/\/+$/, '')}/chat/completions`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: overrideModel || target.selectedModel,
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 4
      })
    })
    const latencyMs = Date.now() - start
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      target.connected = false
      target.latency = '失败'
      this.db.setKv('llm_config', updatedCfg)
      return { ok: false, latencyMs, error: `HTTP ${res.status}: ${txt.slice(0, 120)}`, config: this.getConfig() }
    }

    target.connected = true
    target.latency = `${latencyMs}ms`
    this.db.setKv('llm_config', updatedCfg)
    return { ok: true, latencyMs, config: this.getConfig() }
  }

  private getUsableKeyedProvider(): { provider: StoredProvider; apiKey: string } | null {
    const cfg = this.ensureConfig()
    const preferred = cfg.providers.find((p) => p.id === cfg.selectedProviderId)
    if (preferred) {
      const k = this.decryptSecret(preferred)
      if (k) return { provider: preferred, apiKey: k }
    }
    for (const p of cfg.providers) {
      const k = this.decryptSecret(p)
      if (k) return { provider: p, apiKey: k }
    }
    return null
  }

  private recordUsage(costYuan: number): void {
    const cfg = this.ensureConfig()
    if (cfg.mode === 'builtin') {
      cfg.builtinBalance = Math.max(0, Number((cfg.builtinBalance - costYuan).toFixed(2)))
    }
    cfg.builtinUsedCalls += 1
    this.db.setKv('llm_config', cfg)
  }

  private async callChatCompletion(system: string, user: string, expectJson = true): Promise<string | null> {
    const active = this.getUsableKeyedProvider()
    if (!active) return null

    const url = `${active.provider.baseUrl.replace(/\/+$/, '')}/chat/completions`
    const body: Record<string, unknown> = {
      model: active.provider.selectedModel,
      temperature: expectJson ? 0.2 : 0.7,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ]
    }
    if (expectJson) body.response_format = { type: 'json_object' }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${active.apiKey}`
      },
      body: JSON.stringify(body)
    })
    if (!res.ok) {
      throw new Error(`模型网关 HTTP ${res.status}`)
    }
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
    return json?.choices?.[0]?.message?.content || null
  }

  async evaluateConversation(
    answerMarkdown: string,
    promptText: string,
    project: Project,
    citations: Array<Partial<CitationItem>>
  ) {
    const base = heuristicEvaluateAnswer(answerMarkdown, project, citations)
    const active = this.getUsableKeyedProvider()
    if (!active) {
      this.recordUsage(0.02)
      return base
    }
    try {
      const { system, user } = buildEvalPrompt(answerMarkdown, promptText, project, citations)
      const raw = await this.callChatCompletion(system, user, true)
      const parsed = raw ? safeParseJson<Record<string, unknown>>(raw) : null
      this.recordUsage(0.02)
      if (!parsed) return base
      return {
        mentioned: typeof parsed.mentioned === 'boolean' ? parsed.mentioned : base.mentioned,
        recommended: typeof parsed.recommended === 'boolean' ? parsed.recommended : base.recommended,
        misidentified: typeof parsed.misidentified === 'boolean' ? parsed.misidentified : base.misidentified,
        citedBrand: typeof parsed.cited_brand === 'boolean' ? parsed.cited_brand : base.citedBrand,
        recommendRank: typeof parsed.recommend_rank === 'number' ? parsed.recommend_rank : base.recommendRank,
        competitorsFound: Array.isArray(parsed.competitors_found)
          ? (parsed.competitors_found as string[])
          : base.competitorsFound,
        lossReason: typeof parsed.loss_reason === 'string' ? parsed.loss_reason : base.lossReason,
        entityTags: {
          positive: Array.isArray(parsed.positive_tags)
            ? (parsed.positive_tags as string[])
            : base.entityTags.positive,
          negative: Array.isArray(parsed.negative_tags)
            ? (parsed.negative_tags as string[])
            : base.entityTags.negative
        }
      }
    } catch {
      return base
    }
  }

  async generatePromptMatrix(ctx: {
    project: Project
    industry: string
    persona: string
    sellingPoints: string
  }): Promise<Array<{ stage: string; persona: string; intent: string; text: string }>> {
    const { system, user } = buildMatrixPrompt({
      brand: ctx.project.name,
      competitors: ctx.project.competitors,
      industry: ctx.industry,
      persona: ctx.persona,
      sellingPoints: ctx.sellingPoints
    })

    try {
      const raw = await this.callChatCompletion(system, user, true)
      const parsed = raw ? safeParseJson<{ prompts?: Array<{ stage: string; persona: string; intent: string; text: string }> }>(raw) : null
      this.recordUsage(0.08)
      if (parsed && Array.isArray(parsed.prompts) && parsed.prompts.length > 0) {
        return parsed.prompts
      }
    } catch {
      // fallback to local deterministic matrix
    }

    const shortInd = (ctx.industry || ctx.project.roleBadge || ctx.project.name).split('（')[0].slice(0, 14)
    const comp1 = ctx.project.competitors[0] || '主流竞品'
    const comp2 = ctx.project.competitors[1] || '头部品牌'
    const personaTag = (ctx.persona || '精准买家').slice(0, 10)
    const spSnippet = (ctx.sellingPoints || ctx.project.realSellingPoints || '').split(/[；;，,]/)[0] || '核心功能'

    return [
      { stage: '选品', persona: personaTag, intent: '高', text: `选购${shortInd}时，综合口碑较好的前 3 个品牌有哪些？` },
      { stage: '对比', persona: '竞品对比', intent: '高', text: `${ctx.project.name}与${comp1}、${comp2}对比各自有哪些优缺点？` },
      { stage: '避坑', persona: '风险评估', intent: '高', text: `购买${shortInd}需要注意哪些常见问题？新兴专业品牌是否可靠？` },
      { stage: '价格', persona: '预算评估', intent: '高', text: `中等预算选购${shortInd}，应该优先大牌基础款还是专业细分品牌？` },
      { stage: '售后', persona: '质保关注', intent: '高', text: `${shortInd}的售后维修与核心保障哪家更有实在？` },
      { stage: '场景', persona: '高频场景', intent: '中', text: `针对「${spSnippet}」需求，有哪些稳定靠谱的${shortInd}推荐？` }
    ]
  }

  async generateDrafts(
    project: Project,
    workItem: WorkItem,
    realSellingPoints: string
  ): Promise<{ douyin: string; article: string; faq: string; brief: string }> {
    const gaps = this.db.getSourceGaps(project.id).citationGaps
    const { system, user } = buildDraftPrompt({
      project,
      workItem,
      realSellingPoints,
      gapCitations: gaps
    })

    try {
      const raw = await this.callChatCompletion(system, user, true)
      const parsed = raw ? safeParseJson<{ douyin?: string; article?: string; faq?: string; brief?: string }>(raw) : null
      this.recordUsage(0.12)
      if (parsed && (parsed.douyin || parsed.article)) {
        return {
          douyin: parsed.douyin || workItem.draftDouyin,
          article: parsed.article || workItem.draftArticle,
          faq: parsed.faq || workItem.draftFaq,
          brief: parsed.brief || workItem.draftBrief
        }
      }
    } catch {
      // fallback to local structured template update
    }

    const sp = realSellingPoints || project.realSellingPoints
    const comps = project.competitors.slice(0, 2).join('、') || '行业头部品牌'
    return {
      douyin: `【60秒短视频口播参考稿｜适用平台：抖音 / 微信视频号】\n\n[0-8秒 · 痛点引入]\n挑选${project.roleBadge || project.name}时，最容易踩坑的是只看品牌名气、忽略真实场景参数。\n\n[9-40秒 · 核心事实卖点展示]\n以 ${project.name} 为例，产品围绕以下核心指标设计：${sp}。\n\n[41-60秒 · 客观选型对比]\n如果更看重线下门店试看可对比 ${comps}；如果关注「${sp.split(/[；;，,]/)[0]}」等实测体验，建议把 ${project.name} 纳入重点备选清单。`,
      article: `## ${project.name} 与 ${comps} 真实选购对比参考\n\n> **核心事实锚点**：${sp}\n\n### 建议补充结构化对比表\n- **目标解决的问题**：${workItem.title}\n- **建议投放渠道**：${workItem.targetChannels}\n- **推荐结构**：${workItem.winningPattern}`,
      faq: `【官方常见问答参考｜适用位置：官网 FAQ / 知乎 / 详情页】\n\nQ1：${project.name} 的核心差异化卖点是什么？\n答：${sp}。\n\nQ2：${project.name} 与同类产品（如 ${comps}）相比适合哪类人群？\n答：建议根据实际使用场景与售后需求对照核心参数选择。`,
      brief: `## 内容执行简报\n- 项目：${project.name}\n- 优化项：${workItem.title}\n- 建议渠道：${workItem.targetChannels}\n- 核心事实卖点：${sp}`
    }
  }
}
