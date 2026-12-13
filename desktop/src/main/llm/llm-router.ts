import {messageText} from '../../../../shared/prompts/normalize-draft.js'
import {compose} from '../../../../shared/prompts/writing-flow.js'
import {formats} from '../../../../shared/prompts/copy.js'

import {buildWritingInsights} from '../../../../shared/metrics/writing-insights.js'
import {draftSources} from '../../../../shared/metrics/draft-sources.js'
import { tracedRequest } from '../traced-request'
import type { Trace } from '../db/archive'
import { app, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'
import type { VaultDatabase } from '../db/database'
import { heuristicEvaluateAnswer, identityConflict } from '../../../../shared/metrics/four-dim-scorer.js'
import { buildEvalPrompt, buildMatrixPrompt } from '../../../../shared/prompts/prompts.js'
import type { CitationItem, LlmConfigView, Project, WorkItem } from '../../shared-types'

import {adviceInput,adviceSystem,parseAdvice} from '../../../../shared/prompts/advice.js'
import type {AdviceRequest,AdviceResult,SourceGapsData} from '../../shared-types'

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
  listedAt?: number
}

interface StoredLlmConfig {
  selectedProviderId: string
  providers: StoredProvider[]
  envBootstrapped?: boolean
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
    priceHint: '批量打标与分析性价比高',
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
    priceHint: '支持输入接入点 ID (ep-...)，适合中文参考稿生成',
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
    models: ['gpt-5.4-mini', 'gpt-5.4', 'gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini', 'gpt-4o'],
    selectedModel: 'gpt-4o-mini',
    encryptedKeyB64: '',
    plainFallbackKey: '',
    priceHint: '支持拉取账号下全部实时模型（如 gpt-5.4 / gpt-4.1 / gpt-4o）',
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
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容端点',
    vendor: '自建 / 聚合网关',
    baseUrl: 'https://api.example.com/v1',
    models: ['gpt-4o-mini'],
    selectedModel: 'gpt-4o-mini',
    encryptedKeyB64: '',
    plainFallbackKey: '',
    priceHint: '兼容任意 OpenAI Chat Completions 协议网关',
    connected: false,
    latency: '—'
  }
]

function isReasoningModel(model: string): boolean {
  return /^(gpt-[56]|o1|o3|o4)/i.test(String(model || '').trim())
}

function readLocalEnvKey(varName: string): string {
  const fromProc = process.env[varName]?.trim()
  if (fromProc) return fromProc

  const candidates: string[] = []
  try {
    candidates.push(path.join(app.getPath('userData'), '.env.local'))
  } catch {
    // Headless unit test without Electron app ready
  }
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, '.env.local'))
  }
  if (typeof __dirname !== 'undefined') {
    candidates.push(path.resolve(__dirname, '../../.env.local'))
  }
  candidates.push(path.join(process.cwd(), '.env.local'))

  for (const file of candidates) {
    try {
      if (!file || !fs.existsSync(file)) continue
      const content = fs.readFileSync(file, 'utf8')
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line || line.startsWith('#')) continue
        const eqIdx = line.indexOf('=')
        if (eqIdx <= 0) continue
        const k = line.slice(0, eqIdx).trim()
        if (k !== varName) continue
        const v = line.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '')
        if (v) return v
      }
    } catch {
      // ignore unreadable candidate path
    }
  }
  return ''
}

// Reading configuration for display must not prompt for Keychain access.
function hasStoredKey(p: StoredProvider): boolean {
  return Boolean(p.encryptedKeyB64 || p.plainFallbackKey)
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

async function requestModel(db: VaultDatabase, meta: Trace, url: string, init: RequestInit) {
  const signal = init.signal || AbortSignal.timeout(120000)
  try {
    return await tracedRequest(db, meta, url, { ...init, signal })
  } catch {
    throw new Error(signal.aborted ? '模型请求超时，请稍后重试或选择更快的模型' :
      '无法连接模型服务，请检查网络、系统代理和接口地址，再测试生成')
  }
}

export class LlmRouter {
  private readonly db: VaultDatabase

  constructor(db: VaultDatabase) {
    this.db = db
    this.ensureConfig()
  }

  private ensureConfig(): StoredLlmConfig {
    let cfg = this.db.getKv<StoredLlmConfig | null>('llm_config', null)
    let dirty = false
    if (!cfg || !Array.isArray(cfg.providers) || cfg.providers.length === 0) {
      cfg = {
        selectedProviderId: 'deepseek',
        providers: DEFAULT_PROVIDERS.map((p) => ({ ...p, models: [...p.models] }))
      }
      dirty = true
    } else {
      // Sync preset providers & newly added model presets, and retire deprecated gpt-5/gpt-5-mini
      for (const def of DEFAULT_PROVIDERS) {
        const existingProv = cfg.providers.find((p) => p.id === def.id)
        if (!existingProv) {
          cfg.providers.push({ ...def, models: [...def.models] })
          dirty = true
        } else {
          if (def.id === 'openai') {
            const retired = new Set(['gpt-5', 'gpt-5-mini'])
            if (existingProv.models.some((m) => retired.has(m))) {
              existingProv.models = existingProv.models.filter((m) => !retired.has(m))
              dirty = true
            }
            if (retired.has(existingProv.selectedModel)) {
              existingProv.selectedModel = 'gpt-5.4-mini'
              dirty = true
            }
          }
          for (const m of def.models) {
            if (!existingProv.models.includes(m)) {
              existingProv.models = [...existingProv.models, m]
              dirty = true
            }
          }
        }
      }
    }

    if (!cfg.envBootstrapped) {
      const openaiProv = cfg.providers.find((p) => p.id === 'openai')
      const localOpenAiKey = readLocalEnvKey('OPENAI_API_KEY')
      if (openaiProv && localOpenAiKey && !hasStoredKey(openaiProv)) {
        const enc = this.encryptSecret(localOpenAiKey)
        openaiProv.encryptedKeyB64 = enc.encryptedKeyB64
        openaiProv.plainFallbackKey = enc.plainFallbackKey
        openaiProv.connected = false
        const hasOtherKey = cfg.providers.some((p) => p.id !== 'openai' && hasStoredKey(p))
        if (!hasOtherKey) {
          cfg.selectedProviderId = 'openai'
        }
      }
      cfg.envBootstrapped = true
      dirty = true
    }

    if (dirty) {
      this.db.setKv('llm_config', cfg)
    }
    return cfg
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
      // Headless unit test environment without Keychain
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
    const providers = cfg.providers.map((p) => {
      const hasKey = hasStoredKey(p)
      return {
        id: p.id,
        name: p.name,
        vendor: p.vendor,
        baseUrl: p.baseUrl,
        models: p.models,
        selectedModel: p.selectedModel,
        maskedKey: hasKey ? '••••••••' : '',
        hasKey,
        priceHint: p.priceHint,
        connected: p.connected,
        listedAt: p.listedAt,
        latency: p.latency
      }
    })
    return {
      selectedProviderId: cfg.selectedProviderId,
      hasAnyKey: providers.some((p) => p.hasKey),
      providers,
      usageSummary: this.db.getLlmUsageSummary(),
      recentLogs: this.db.listLlmUsageLogs(20)
    }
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

    if ((rawKey?.trim() && !rawKey.includes('••••')) ||
        (model?.trim() && model.trim() !== prov.selectedModel) ||
        (baseUrl?.trim() && baseUrl.trim().replace(/\/+$/, '') !== prov.baseUrl)) {
      if (rawKey?.trim() || (baseUrl && baseUrl !== prov.baseUrl)) prov.listedAt = undefined
      prov.latency = '—'
      prov.connected = false
    }
    if (typeof rawKey === 'string' && rawKey.trim().length > 0 && !rawKey.includes('••••')) {
      const enc = this.encryptSecret(rawKey)
      prov.encryptedKeyB64 = enc.encryptedKeyB64
      prov.plainFallbackKey = enc.plainFallbackKey
      prov.connected = false
    }
    if (model && model.trim()) {
      prov.selectedModel = model.trim()
      if (!prov.models.includes(prov.selectedModel)) {
        prov.models = [prov.selectedModel, ...prov.models]
      }
    }
    if (baseUrl && baseUrl.trim()) {
      prov.baseUrl = baseUrl.trim().replace(/\/+$/, '')
    }

    this.db.setKv('llm_config', cfg)
    return this.getConfig()
  }

  clearProviderKey(providerId: string): LlmConfigView {
    const cfg = this.ensureConfig()
    const prov = cfg.providers.find((p) => p.id === providerId)
    if (!prov) throw new Error('未知模型提供商')
    prov.listedAt = undefined
    prov.encryptedKeyB64 = ''
    prov.plainFallbackKey = ''
    prov.connected = false
    prov.latency = '—'
    this.db.setKv('llm_config', cfg)
    return this.getConfig()
  }

  private recordStatus(provider: StoredProvider, latency: string) {
    const cfg = this.ensureConfig()
    const current = cfg.providers.find(p => p.id === provider.id)
    if (!current || current.baseUrl !== provider.baseUrl || current.selectedModel !== provider.selectedModel ||
        current.encryptedKeyB64 !== provider.encryptedKeyB64 || current.plainFallbackKey !== provider.plainFallbackKey) return
    current.latency = latency
    current.connected = latency.endsWith('ms')
    this.db.setKv('llm_config', cfg)
  }

  async testProvider(
    providerId: string,
    overrideKey?: string,
    overrideBaseUrl?: string,
    overrideModel?: string
  ): Promise<{
    ok: boolean
    latencyMs: number
    error?: string
    config: LlmConfigView
  }> {
    const cfg = this.ensureConfig()
    const prov = cfg.providers.find((p) => p.id === providerId)
    if (!prov) throw new Error('未知模型提供商')

    if (overrideKey !== undefined && !overrideKey.includes('••••')) {
      this.saveProvider(providerId, overrideKey, overrideModel, overrideBaseUrl)
    } else if (overrideModel || overrideBaseUrl) {
      this.saveProvider(providerId, undefined, overrideModel, overrideBaseUrl)
    }

    const updatedCfg = this.ensureConfig()
    const target = updatedCfg.providers.find((p) => p.id === providerId)!
    const apiKey = this.decryptSecret(target)
    if (!apiKey) {
      throw new Error(`请先输入 ${target.name} 的 API Key`)
    }

    const start = Date.now()
    const url = `${target.baseUrl.replace(/\/+$/, '')}/chat/completions`
    const payload: Record<string, unknown> = {
      model: target.selectedModel,
      messages: [{ role: 'user', content: 'Reply with OK only.' }]
    }
    if (isReasoningModel(target.selectedModel)) {
      payload.max_completion_tokens = 128
      if (/^gpt-6/i.test(target.selectedModel)) payload.reasoning_effort = 'none'
    } else {
      payload.max_tokens = 4
    }
    const res = await requestModel(this.db, {provider:target.id,kind:'检测模型'}, url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      signal: AbortSignal.timeout(35000),
      body: JSON.stringify(payload)
    }).catch(error => {
      this.recordStatus(target, '失败')
      throw error
    })
    const latencyMs = Date.now() - start
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      let parsedMsg = ''
      try {
        const errJson = JSON.parse(txt) as { error?: { message?: string } }
        parsedMsg = errJson?.error?.message || ''
      } catch {
        // ignore non-json error body
      }
      this.recordStatus(target, '失败')
      return {
        ok: false,
        latencyMs,
        error: `HTTP ${res.status}: ${(parsedMsg || txt).slice(0, 180)}`,
        config: this.getConfig()
      }
    }

    const data = (await res.json().catch(() => ({}))) as {
      choices?: Array<{message?: {content?: unknown}}>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    if (!messageText(data.choices?.[0]?.message?.content).trim()) {
      this.recordStatus(target, '失败')
      return {ok: false, latencyMs, error: '模型未返回文字，请切换支持对话的模型再试', config: this.getConfig()}
    }
    this.recordStatus(target, `${latencyMs}ms`)
    this.db.recordLlmUsage({
      providerId: target.id,
      model: target.selectedModel,
      taskType: 'connectivity_test',
      promptTokens: data.usage?.prompt_tokens || 0,
      completionTokens: data.usage?.completion_tokens || 0,
      latencyMs
    })
    return { ok: true, latencyMs, config: this.getConfig() }
  }

  async fetchModels(
    providerId: string,
    overrideKey?: string,
    overrideBaseUrl?: string
  ): Promise<{
    ok: boolean
    models: string[]
    error?: string
    config: LlmConfigView
  }> {
    const cfg = this.ensureConfig()
    const prov = cfg.providers.find((p) => p.id === providerId)
    if (!prov) throw new Error('未知模型提供商')

    if (typeof overrideKey === 'string' && overrideKey.trim().length > 0 && !overrideKey.includes('••••')) {
      this.saveProvider(providerId, overrideKey, undefined, overrideBaseUrl)
    } else if (overrideBaseUrl && overrideBaseUrl.trim()) {
      this.saveProvider(providerId, undefined, undefined, overrideBaseUrl)
    }

    const updatedCfg = this.ensureConfig()
    const target = updatedCfg.providers.find((p) => p.id === providerId)!
    const apiKey = this.decryptSecret(target)
    if (!apiKey) {
      return {
        ok: false,
        models: target.models,
        error: `请先输入 ${target.name} 的 API Key 后再拉取模型列表`,
        config: this.getConfig()
      }
    }

    const url = `${target.baseUrl.replace(/\/+$/, '')}/models`
    try {
      const res = await requestModel(this.db, {provider:target.id,kind:'查询模型'}, url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`
        },
        signal: AbortSignal.timeout(12000)
      })
      if (!res.ok) {
        const txt = await res.text().catch(() => '')
        let parsedMsg = ''
        try {
          const errJson = JSON.parse(txt) as { error?: { message?: string } }
          parsedMsg = errJson?.error?.message || ''
        } catch {
          // ignore
        }
        return {
          ok: false,
          models: target.models,
          error: `拉取模型列表失败 (HTTP ${res.status})：${(parsedMsg || txt).slice(0, 160)}`,
          config: this.getConfig()
        }
      }

      const json = (await res.json().catch(() => ({}))) as {
        data?: Array<{ id?: string }>
        models?: Array<{ id?: string; name?: string }>
      }
      const rawIds: string[] = []
      if (Array.isArray(json.data)) {
        for (const item of json.data) {
          if (item?.id) rawIds.push(String(item.id).trim())
        }
      } else if (Array.isArray(json.models)) {
        for (const item of json.models) {
          const id = item?.id || item?.name
          if (id) rawIds.push(String(id).trim().replace(/^models\//, ''))
        }
      }

      const nonChatPattern =
        /(whisper|tts|transcribe|audio|realtime|embedding|moderation|dall-e|sora|babbage|davinci|diarize|image|search-api|computer-use)/i
      const filtered = Array.from(new Set(rawIds.filter((id) => id && !nonChatPattern.test(id))))
      const finalModels = filtered.length > 0 ? filtered : Array.from(new Set(rawIds.filter(Boolean)))

      if (finalModels.length === 0) {
        return {
          ok: false,
          models: target.models,
          error: '接口未返回可用的对话模型 ID，您可切换「手填模型 ID」手动指定',
          config: this.getConfig()
        }
      }

      const priorityRank = (id: string): number => {
        const order = [
          'gpt-5.4-mini',
          'gpt-5.4',
          'gpt-5.2',
          'gpt-5.1',
          'gpt-4.1-mini',
          'gpt-4.1',
          'gpt-4o-mini',
          'gpt-4o',
          'o4-mini',
          'o3',
          'deepseek-chat',
          'deepseek-reasoner',
          'qwen-plus',
          'qwen-max',
          'kimi-latest',
          'moonshot-v1-32k',
          'gemini-2.5-flash',
          'gemini-2.5-pro'
        ]
        const idx = order.indexOf(id)
        return idx >= 0 ? idx : 999
      }

      finalModels.sort((a, b) => {
        const ra = priorityRank(a)
        const rb = priorityRank(b)
        if (ra !== rb) return ra - rb
        return a.localeCompare(b)
      })

      target.listedAt = Date.now()
      target.models = finalModels
      if (!finalModels.includes(target.selectedModel)) {
        target.selectedModel = finalModels[0]
        target.connected = false
        target.latency = '—'
      }
      this.db.setKv('llm_config', updatedCfg)
      return { ok: true, models: finalModels, config: this.getConfig() }
    } catch (err: any) {
      return {
        ok: false,
        models: target.models,
        error: err?.message || '拉取模型列表超时或网络不可达',
        config: this.getConfig()
      }
    }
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

  private async callChatCompletion(
    taskType: string,
    system: string,
    user: string,
    expectJson = true,
    project?: string,
    conversation?: string,
    expected?: Pick<AdviceRequest,'provider'|'model'>,
    onRequest?:()=>void
  ): Promise<string> {
    const active = this.getUsableKeyedProvider()
    if (expected && (active?.provider.id!==expected.provider || active.provider.selectedModel!==expected.model)) {
      throw new Error('默认模型已变化或密钥不可用，请检查模型与 API')
    }
    if (!active) {
      throw new Error('请先在「模型与 API」中填写并保存至少一个商业云端 API Key')
    }

    const url = `${active.provider.baseUrl.replace(/\/+$/, '')}/chat/completions`
    const body: Record<string, unknown> = {
      model: active.provider.selectedModel,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ]
    }
    if (!isReasoningModel(active.provider.selectedModel)) {
      body.temperature = expectJson ? 0.2 : 0.7
    }
    if (!taskType.startsWith('draft_') && /^gpt-6/i.test(active.provider.selectedModel)) body.reasoning_effort = 'none'
    if (expectJson) body.response_format = { type: 'json_object' }

    const start = Date.now()
    onRequest?.()
    const res = await requestModel(this.db, {provider:active.provider.id,kind:taskType,project,conversation}, url, {
      signal: taskType.startsWith('draft_') ? AbortSignal.timeout(300000) : undefined,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${active.apiKey}`
      },
      body: JSON.stringify(body)
    }).catch(error => {
      this.recordStatus(active.provider, '失败')
      throw error
    })
    const latencyMs = Date.now() - start

    if (!res.ok) {
      this.recordStatus(active.provider, '失败')
      const errText = await res.text().catch(() => '')
      throw new Error(`模型接口返回 HTTP ${res.status}：${errText.slice(0, 120)}`)
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown };finish_reason?:string }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    this.db.recordLlmUsage({
      providerId: active.provider.id,
      model: active.provider.selectedModel,
      taskType,
      promptTokens: json.usage?.prompt_tokens || 0,
      completionTokens: json.usage?.completion_tokens || 0,
      latencyMs
    })

    if(taskType.startsWith('draft_') && json.choices?.[0]?.finish_reason==='length')
      throw Error('模型达到输出上限，内容被截断。请缩短篇幅或更换模型。')
    const content = messageText(json?.choices?.[0]?.message?.content)
    if (!content) throw new Error('模型未返回有效文本内容')
    this.recordStatus(active.provider, `${latencyMs}ms`)
    return content
  }

  async evaluateConversation(
    answerMarkdown: string,
    promptText: string,
    project: Project,
    citations: Array<Partial<CitationItem>>,
    conversation?: string
  ) {
    const base = heuristicEvaluateAnswer(answerMarkdown, project, citations)
    const active = this.getUsableKeyedProvider()
    if (!active || identityConflict(answerMarkdown, project)) {
      return base
    }
    try {
      const { system, user } = buildEvalPrompt(answerMarkdown, promptText, project, citations)
      const raw = await this.callChatCompletion('eval_answer', system, user, true, project.id, conversation)
      const parsed = safeParseJson<Record<string, unknown>>(raw)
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
        },
        evaluatedBy: 'llm'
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

    const raw = await this.callChatCompletion('prompt_matrix', system, user, true, ctx.project.id)
    const parsed = safeParseJson<{
      prompts?: Array<{ stage: string; persona: string; intent: string; text: string }>
    }>(raw)
    if (!parsed || !Array.isArray(parsed.prompts) || parsed.prompts.length === 0) {
      throw new Error('模型返回的 JSON 格式无效，请重试')
    }
    return parsed.prompts
  }

  async advice(project: Project, rows: SourceGapsData['evidence'], request: AdviceRequest): Promise<AdviceResult> {
    const {ids,data} = adviceInput(project,rows)
    const raw = await this.callChatCompletion('action_advice',adviceSystem,JSON.stringify(data),true,project.id,undefined,request)
    return parseAdvice(safeParseJson(raw),ids)
  }

  async writeCopy(project:Project,work:WorkItem,input:import('../../shared-types').CopyRequest,
    progress:(status:import('../../shared-types').CopyProgress)=>void=()=>{}){
    const field=formats[input.format].field as import('../../shared-types').DraftKey
    const rows=this.db.getSourceGaps(project.id,'ALL',work.batchId||undefined).evidence
    const context={project,focus:input.focus,sellingPoints:input.sellingPoints,style:input.style,channel:input.channel,direction:input.direction,task:work}
    const refs=draftSources(rows,{...work,...context,title:input.topic}).filter(r=>input.urls.includes(r.url))
    const insights=buildWritingInsights(rows,refs,project,input.topic,input.focus,context)
    const expected=input.provider&&input.model?{provider:input.provider,model:input.model}:undefined
    let sent=0
    const result=await compose({input,project,work,refs,insights,previous:work[field],
      generate:({kind,label,step,total,system,user}:{kind:string;label:string;step:number;total:number;system:string;user:string})=>{
        return this.callChatCompletion(kind,system,user,false,project.id,undefined,expected,()=>{
          progress({step,total,label,workId:work.id})
          sent++
        })
      }})
    return {field,insights,references:refs.map(({title,url})=>({title,url})),...result,used:sent}
  }
}
