const NAMES: Record<string, string> = {
  doubao: "豆包",
  deepseek: "DeepSeek",
  kimi: "Kimi",
  yuanbao: "腾讯元宝",
  chatgpt: "ChatGPT",
  perplexity: "Perplexity",
  appstore: "App Store",
  apify: "Apify 数据集",
  github: "GitHub Issues",
  reddit: "Reddit",
  youtube: "YouTube",
  usaspending:"美国联邦采购",
  google_organic: "Google 搜索摘要",
  google_paa: "Google PAA",
  manual: "手动导入",
  adversarial_negative: "避雷反例",
  neutral_selection: "中性选品",
  positive_baseline: "正向基准",
  negative: "负面",
  mixed: "混合",
  positive: "正面",
  neutral: "中性",
  auto_pending: "待复核",
  human_verified: "已确认",
  human_edited: "已修正",
  rejected: "已废弃",
  discarded: "已废弃",
  too_short: "过短过滤",
  deleted: "已删除/无效",
  blacklist: "黑名单命中",
  no_signal: "无痛点信号",
  unmapped_app: "未映射应用",
  no_brand_match: "未命中品牌",
  human_discarded: "人工废弃",
  negative_verification: "痛点核验",
  category_selection: "品类盲测",
  baseline_review: "基准评测",
  issue_verification: "具体诉求核查",
  head_to_head: "竞品对决",
  user_question: "买前原问",
  queued: "排队中",
  running: "运行中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  cancelled: "已停止",
  interrupted: "中断",
};

export const label = (k?: string | null) => (k ? NAMES[k] || k : "—");
export const pct = (n: number | null | undefined) => (n == null ? "—" : (n * 100).toFixed(1) + "%");
export const timeFmt = (s?: string | null) => (s ? new Date(s).toLocaleString("zh-CN", { hour12: false }) : "—");
export const shortTime = (s?: string | null) => (s ? timeFmt(s).slice(0, -3) : "—");

export function downloadFile(filename: string, content: unknown, mime = "text/plain;charset=utf-8") {
  const text = typeof content === "string" ? content : JSON.stringify(content, null, 2);
  const a = document.createElement("a");
  a.download = filename;
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2500);
}

export async function req<T = unknown>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data as T;
}
