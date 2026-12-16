export type Brand = {
  brand_id: string;
  canonical_name: string;
  aliases: string[];
  product_lines: string[];
  official_domains: string[];
  app_ids: string[];
};
export type Config = {
  category_id: string;
  category_name_zh: string;
  scenario: string;
  brands: Brand[];
  pains: { key: string; label: string; keywords: string[] }[];
  min_length: number;
  inherit_parent: boolean;
  blacklist: string[];
  seed_pain_keywords: string[];
};
export type Doc = {
  id: string;
  title: string;
  body: string;
  source_url: string;
  source_scope?: string;
  platform: string;
  native_id: string;
  published_at: string;
  target_brands: string[];
  compared_brands: string[];
  mentioned_models: string[];
  pain_point_category: string;
  sentiment_polarity: string;
  severity_score: number;
  is_sarcasm: boolean;
  is_locked: boolean;
  review_status: string;
  filter_reason: string | null;
  note?: string;
  evidence_quote: string;
  specific_issue_zh: string;
  metrics: { rating?: number; upvotes?: number };
  brand_origin: string;
  matched_keywords: string[];
  parent_context?: { title: string };
  pipeline_version: string;
  question?: string;
};
export type Group = {
  key: string;
  brand: string;
  pain: string;
  ids: string[];
  negative: number;
  risk: number;
};
export type Prompt = {
  id: string;
  prompt_code: string;
  prompt_text: string;
  target_brand_id: string;
  case_polarity: string;
  pain_point_category: string;
  cluster_key: string;
  origin_insight_ids: string[];
  origin_evidence_urls: string[];
  generation_method: string;
  is_active: boolean;
  is_locked: boolean;
  intent_type: string;
  persona_level: string;
};
export type Link = {
  rank: number;
  url: string;
  title: string;
  domain: string;
  official: boolean;
  origin: boolean;
  snippet?: string;
  queries?: string[];
  via?: string;
  resultRank?: number;
};
export type Analysis = {
  firstChoice: string | null;
  firstChoiceEvidence: string | null;
  brand: string;
  pain: string;
  label: string;
  verdict: string;
  queries: string[];
  results: Link[];
  citations: Link[];
  warnings: string[];
  originCited: boolean | null;
  evidence: string[];
};
export type Job = {
  id: string;
  created: string;
  finished?: string;
  status: string;
  kind: string;
  archived: boolean;
  error?: string;
  input: {
    prompt: Prompt;
    platform: string;
    profile: string;
    query: string;
    source: string;
    batch_id: string;
    run_index: number;
  };
  summary?: {
    analysis?: Analysis;
    added?: number;
    received?: number;
    filtered?: number;
    duplicates?: number;
  };
};
export type Archive = {
  id: string;
  capture: {
    answer: string;
    messages: { role: string; content: string }[];
    conversationUrl: string;
    queries: string[];
    results: Link[];
    citations: Link[];
    warnings: string[];
    raw: unknown;
    streamComplete?: boolean;
    answerMarkdown?: string;
    thinking?: string;
  };
  prompt: Prompt;
  analysis?: Analysis;
  platform: string;
  status: string;
  evidence: unknown[];
};
type Counts = {
  valid: number;
  total: number;
  avoid: number;
  risk: number;
  recommend: number;
  mixed: number;
  mentioned: number;
  avoidRate: number | null;
  originCited: number;
  originKnown: number;
  withQueries: number;
  withResults: number;
  withCitations: number;
  mentionRate: number | null;
};
type Report = Counts & {
  warnings: string[];
  byPlatform: (Counts & { platform: string })[];
  pairs: {
    platform: string;
    groupId: string;
    brand: string;
    pain: string;
    firstChoices?: { brand: string; count: number }[];
    counts: { negative: number; neutral: number; positive: number };
    negative: number | null;
    neutral: number | null;
    positive: number | null;
    liftPositive: number | null;
    neutralMentionRate: number | null;
  }[];
  domains: { domain: string; count: number }[];
};
export type State = {
  configuredSources: Record<string, boolean>;
  categories: { key: string; name: string }[];
  config: Config;
  yaml: string;
  docs: Doc[];
  groups: Group[];
  prompts: Prompt[];
  jobs: Job[];
  report: Report;
  feeds: {
    id: string;
    source: string;
    query: string;
    limit: number;
    cursor: string | null;
    interval_hours: number;
    last_at: string;
    next_at: string;
  }[];
  model: { model: string; host: string; priceIn: number | null; priceOut: number | null } | null;
  usage: {
    created: string;
    mode: string;
    model: string;
    usage?: { total_tokens: number };
    usd: number | null;
  }[];
};
export const names: Record<string, string> = {
  doubao: "豆包",
  deepseek: "DeepSeek",
  appstore: "App Store",
  apify: "Apify 数据集",
  github: "GitHub",
  reddit: "Reddit",
  youtube: "YouTube",
  google_paa: "Google PAA",
  manual: "手动录入",
  adversarial_negative: "避雷质疑",
  neutral_selection: "中性选品",
  positive_baseline: "正向基准",
  negative: "负面",
  mixed: "混合",
  positive: "正面",
  neutral: "中性",
  auto_pending: "待复核",
  discarded: "已废弃",
  human_verified: "已确认",
  failed: "失败",
  cancelled: "已停止",
  queued: "排队中",
  paused: "已暂停",
  running: "运行中",
  done: "已完成",
  interrupted: "中断",
  login: "账号登录",
  capture: "AI 对话",
  fetch: "抓取语料",
  too_short: "过短",
  deleted: "已删除",
  blacklist: "黑名单",
  no_signal: "缺少信号",
  unmapped_app: "未映射应用",
  no_brand_match: "未匹配品牌",
  human_discarded: "人工废弃",
  head_to_head: "竞品比较",
  issue_verification: "具体诉求",
  user_question: "原始问法",
  negative_verification: "核实风险",
  baseline_review: "推荐对照",
  category_selection: "品类对照",
};
export const label = (s: string) => names[s] || s;
export const polarities = ["adversarial_negative", "neutral_selection", "positive_baseline"];
export const pct = (n: number | null) => (n == null ? "—" : (n * 100).toFixed(1) + "%");
export const time = (s?: string) => (s ? new Date(s).toLocaleString("zh-CN", { hour12: false }) : "—");
export const compactTime = (s?: string) => (s ? time(s).slice(0, -3) : "—");
export const brand = (s: State, id: string) =>
  s.config.brands.find((b) => b.brand_id === id)?.canonical_name || id || "未归属";
export const pain = (s: State, id: string) => s.config.pains.find((p) => p.key === id)?.label || id;
export const pretty = (o: unknown) => JSON.stringify(o, null, 2);
export function download(name: string, content: unknown) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(
    new Blob([typeof content === "string" ? content : pretty(content)], { type: "text/plain;charset=UTF-8" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export async function api<T = unknown>(op: string, body: object = {}): Promise<T> {
  const res = await fetch("/api/" + op, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const x = await res.json();
  if (!res.ok) throw Error(x.error);
  return x;
}
export type Page = "overview" | "corpus" | "studio" | "runs" | "sources" | "settings" | "jobs";
export type Filters = {
  brand?: string;
  pain?: string;
  tab?: string;
  query?: string;
  sentiment?: string;
  source?: string;
  status?: string;
  min?: number;
  sarcasm?: boolean;
  days?: number;
};
export type Panel =
  | { kind: "doc"; id: string; list: string[] }
  | { kind: "group"; group: Group; ids?: string[] }
  | { kind: "dispatch"; ids: string[] }
  | { kind: "archive"; id: string }
  | { kind: "edit"; p: Prompt }
  | { kind: "import" | "new" };
export type UI = {
  s: State;
  go: (page: Page, filters?: Filters) => void;
  open: (panel: Panel | null) => void;
  call: <T = unknown>(op: string, data?: object) => Promise<T>;
  toast: (m: string) => void;
};
