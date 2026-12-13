export type ViewId =
  | 'overview'
  | 'diagnosis'
  | 'studio'
  | 'prompts'
  | 'vault'
  | 'missions'
  | 'platforms'
  | 'llm'
  | 'settings'

export interface PromptGenContext {
  industry: string
  persona: string
  sellingPoints: string
}

export interface ProjectTrendSeries {
  labels: string[]
  mention: { brand: number[]; comp: number[] }
  recommend: { brand: number[]; comp: number[] }
  cite: { brand: number[]; comp: number[] }
}

export interface Project {
  id: string
  name: string
  roleBadge: string
  aliases: string[]
  misAliases: string[]
  competitors: string[]
  topCompetitor: string
  ownedDomains: string[]
  realSellingPoints: string
  promptGenCtx: PromptGenContext
  createdAt: string
  updatedAt: string
}

export type PromptStage = '选品' | '对比' | '避坑' | '价格' | '售后' | '场景'

export interface PromptItem {
  id: string
  projectId: string
  stage: PromptStage | string
  persona: string
  intentLevel: '高' | '中' | '低' | string
  text: string
  enabled: boolean
  sortOrder: number
  createdAt: string
}

export type PlatformKey = 'doubao' | 'deepseek' | 'yuanbao' | 'kimi' | 'chatgpt' | 'perplexity'
export type AccountStatus = 'ready' | 'need_login' | 'captcha_required' | 'rate_limited' | 'unknown'

export interface Account {
  id: string
  platform: PlatformKey
  platformLabel: string
  displayName: string
  partitionId: string
  proxyUrl: string
  minDelayMs: number
  maxDelayMs: number
  status: AccountStatus
  sseRate: string
  lastCheckedAt: string | null
  createdAt: string
}

export interface CitationItem {
  id?: number
  conversationId: string
  projectId: string
  platform: string
  citeType: 'cited' | 'retrieved_only'
  title: string
  url: string
  domain: string
  channelCategory: string
  contentFormat: string
  mentionsBrand: boolean
  mentionsComp: string[]
}

export interface Conversation {
  id: string
  projectId: string
  batchId: string
  promptId: string | null
  accountId: string | null
  accountName: string
  platform: string
  platformKey: string
  stage: string
  promptText: string
  status: 'success' | 'failed' | 'captcha_aborted' | 'timeout'
  errorCode: string | null
  captureMethod: string
  conversationUrl: string
  answerMarkdown: string
  thinkingText: string
  fanoutQueries: string[]
  rawSseExcerpt: string
  mentioned: boolean
  recommended: boolean
  misidentified: boolean
  citedBrand: boolean
  recommendRank: number
  competitorsFound: string[]
  lossReason: string
  entityTags: { positive: string[]; negative: string[] }
  humanAudited: boolean
  auditNote: string
  capturedAt: string
  citations?: CitationItem[]
}

export interface BatchPlatformStat {
  platform: string
  platformKey: string
  total: number
  success: number
  failed: number
}

export interface Batch {
  id: string
  projectId: string
  cycleNumber: number
  status: 'running' | 'paused' | 'completed' | 'partial' | 'aborted'
  totalTasks: number
  completedTasks: number
  failedTasks: number
  autoAnalyze: boolean
  startedAt: string
  finishedAt: string | null
  platformStats?: BatchPlatformStat[]
}

export type WorkItemStatus = '待执行' | '已交付内容团队' | '已发布待复测' | '复测已生效'

export interface WorkItem {
  id: string
  projectId: string
  batchId: string | null
  priority: 'P0' | 'P1' | 'P2' | string
  tag: string
  title: string
  why: string
  impactDesc: string
  effortDesc: string
  targetChannels: string
  winningPattern: string
  status: WorkItemStatus | string
  draftDouyin: string
  draftArticle: string
  draftFaq: string
  draftBrief: string
  createdAt: string
  updatedAt: string
}

export interface OverviewData {
  metrics: {
    total: number
    failedCount: number
    mentionedCount: number
    recommendedCount: number
    misidCount: number
    citedCount: number
    lossCount: number
    mentionRate: string
    recommendRate: string
    misidRate: string
    citeRate: string
  }
  deltas: {
    mentionPp: number | null
    recommendPp: number | null
    citePp: number | null
  }
  topCompetitorStats: { mention: string; recommend: string; cite: string }
  headlineSummary: string
  trends: ProjectTrendSeries
  platforms: string[]
  stages: string[]
}

export interface SourceChannelRow {
  channel: string
  rawChannel: string
  formatHint: string
  totalShare: number
  brandShare: number
  gapLevel: string
  note: string
}

export interface FormatStatRow {
  format: string
  examples: string
  aiShare: number
  myShare: number
  status: string
  insight: string
}

export interface CitationGapRow {
  domain: string
  title: string
  url: string
  platforms: string[]
  competitorsPresent: string[]
  brandStatus: string
  gapType: string
}

export interface SourceGapsData {
  availablePlatforms: string[]
  channels: SourceChannelRow[]
  formats: FormatStatRow[]
  citationGaps: CitationGapRow[]
}

export interface EntityMatrixData {
  positive: string[]
  negative: string[]
  table: string[][]
  competitors: string[]
}

export interface FanoutGapRow {
  platform: string
  userPrompt: string
  internalQuery: string
  recalledBrand: boolean
  citedBrand: boolean
  gap: string
}

export interface LlmProviderView {
  id: string
  name: string
  vendor: string
  baseUrl: string
  models: string[]
  selectedModel: string
  maskedKey: string
  hasKey: boolean
  priceHint: string
  connected: boolean
  latency: string
}

export interface LlmUsageLogItem {
  id: number
  providerId: string
  model: string
  taskType: string
  promptTokens: number
  completionTokens: number
  latencyMs: number
  createdAt: string
}

export interface LlmConfigView {
  selectedProviderId: string
  hasAnyKey: boolean
  providers: LlmProviderView[]
  usageSummary: {
    totalCalls: number
    totalPromptTokens: number
    totalCompletionTokens: number
  }
  recentLogs: LlmUsageLogItem[]
}

export interface ReportSettings {
  defaultOrgName: string
  defaultHideWatermark: boolean
}

export interface AdapterRuleMeta {
  version: string
  isCustom: boolean
  platformCount: number
}

export interface SystemStatusView {
  appVersion: string
  osDesc: string
  arch: string
  machineId: string
  deviceName: string
  dbPath: string
  dbSizeMb: string
  reportSettings: ReportSettings
  adapterRules: AdapterRuleMeta
  hasLegacySeedData?: boolean
}

export interface PatrolProgressEvent {
  batchId: string
  projectId: string
  status: 'running' | 'paused' | 'completed' | 'partial' | 'aborted'
  totalTasks: number
  completedTasks: number
  failedTasks: number
  missingCount: number
  platformProgress: Record<
    string,
    { platform: string; done: number; failed: number; total: number; state: string; detail: string }
  >
  captchaAccountId: string | null
  captchaPlatform: string | null
  log?: { time: string; level: 'info' | 'ok' | 'err' | 'warn'; msg: string }
}

export interface StartBatchOptions {
  projectId: string
  platforms: PlatformKey[]
  promptScope: 'all_enabled' | 'only_unrecommended'
  autoAnalyze: boolean
  useNewChat?: boolean
}

export interface ExportHtmlOptions {
  projectId: string
  title: string
  orgName: string
  hideWatermark: boolean
  includeOverview: boolean
  includeDiagnosis: boolean
  includeStudio: boolean
  includeVault: boolean
}
