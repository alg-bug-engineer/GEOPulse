import type { CollectorTask } from "./types";

export const PLATFORM_NAMES: Record<string, string> = {
  doubao: "豆包 Doubao",
  deepseek: "DeepSeek",
  kimi: "Kimi",
  yuanbao: "腾讯元宝",
  chatgpt: "ChatGPT",
  perplexity: "Perplexity",
};

export const PLATFORM_COLORS: Record<string, string> = {
  doubao: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-900",
  deepseek: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-900",
  kimi: "bg-zinc-100 text-zinc-800 border-zinc-300 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700",
  yuanbao: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900",
  chatgpt: "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-900",
  perplexity: "bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-900",
};

export const TASK_STATUS_META: Record<
  string,
  { label: string; tone: "slate" | "blue" | "red" | "amber" | "green" | "violet" }
> = {
  ready: { label: "待启动", tone: "slate" },
  queued: { label: "排队中", tone: "amber" },
  running: { label: "采集中", tone: "blue" },
  paused: { label: "需干预/暂停", tone: "amber" },
  done: { label: "已完成", tone: "green" },
  failed: { label: "采集失败", tone: "red" },
  interrupted: { label: "重启中断", tone: "red" },
  cancelled: { label: "已取消", tone: "slate" },
};

export const ACCOUNT_STATUS_META: Record<
  string,
  { label: string; tone: "slate" | "blue" | "red" | "amber" | "green" }
> = {
  ready: { label: "会话就绪", tone: "green" },
  composer: { label: "输入框就绪", tone: "green" },
  login_required: { label: "需人工登录", tone: "amber" },
  login: { label: "需登录", tone: "amber" },
  guest: { label: "访客态(需登录)", tone: "amber" },
  captcha_required: { label: "触发人机验证", tone: "red" },
  error: { label: "检测异常", tone: "red" },
  unknown: { label: "未巡检", tone: "slate" },
};

export const POLARITY_LABELS: Record<string, string> = {
  adversarial_negative: "排雷反例探针",
  neutral_selection: "中性选品盲测",
  positive_baseline: "正面基准对照",
};

export function platformLabel(key: string): string {
  return PLATFORM_NAMES[key] || key;
}

export function formatTime(iso?: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return iso;
  }
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleString("zh-CN", {
      hour12: false,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function formatDuration(ms?: number | null): string {
  if (!ms || ms <= 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function countOriginHits(task: CollectorTask): number {
  return (task.capture?.cited_sources || []).filter((c) => c.matches_origin_evidence).length;
}

export function countOfficialHits(task: CollectorTask): number {
  return (task.capture?.cited_sources || []).filter((c) => c.is_official_domain).length;
}

export interface BatchPreviewResult {
  valid: boolean;
  error?: string;
  protocol_version?: string;
  batch_id?: string;
  batch_name?: string;
  category_id?: string;
  target_ai_platforms: string[];
  runs_per_prompt: number;
  prompt_count: number;
  expanded_count: number;
  sample_prompts: string[];
}

export function previewBatchJson(text: string): BatchPreviewResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { valid: false, error: "请先粘贴 JSON 内容或选择任务包文件", target_ai_platforms: [], runs_per_prompt: 1, prompt_count: 0, expanded_count: 0, sample_prompts: [] };
  }
  try {
    const raw = JSON.parse(trimmed);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { valid: false, error: "任务包根节点必须是 JSON 对象", target_ai_platforms: [], runs_per_prompt: 1, prompt_count: 0, expanded_count: 0, sample_prompts: [] };
    }
    const ver = raw.protocol_version || "geo.interception.v1";
    if (ver !== "geo.interception.v1") {
      return { valid: false, error: `不支持的协议版本: ${ver}`, target_ai_platforms: [], runs_per_prompt: 1, prompt_count: 0, expanded_count: 0, sample_prompts: [] };
    }
    if (!raw.batch_id || typeof raw.batch_id !== "string") {
      return { valid: false, error: "任务包缺少有效的 batch_id", target_ai_platforms: [], runs_per_prompt: 1, prompt_count: 0, expanded_count: 0, sample_prompts: [] };
    }
    if (!Array.isArray(raw.tasks) || !raw.tasks.length) {
      return { valid: false, error: "tasks 数组不能为空", target_ai_platforms: [], runs_per_prompt: 1, prompt_count: 0, expanded_count: 0, sample_prompts: [] };
    }
    const platforms = Array.isArray(raw.target_ai_platforms) && raw.target_ai_platforms.length
      ? raw.target_ai_platforms.map((p: unknown) => String(p).toLowerCase())
      : Array.from(new Set(raw.tasks.map((t: Record<string, unknown>) => String(t.ai_platform || t.platform || "").toLowerCase()).filter(Boolean)));
    if (!platforms.length) {
      return { valid: false, error: "缺少 target_ai_platforms 或任务级 ai_platform", target_ai_platforms: [], runs_per_prompt: 1, prompt_count: 0, expanded_count: 0, sample_prompts: [] };
    }
    const runs = Number.isInteger(raw.run_config?.runs_per_prompt) ? raw.run_config.runs_per_prompt : 1;
    const explicitCount = raw.tasks.filter((t: Record<string, unknown>) => Boolean(t.ai_platform || t.platform)).length;
    const expandedCount =
      explicitCount === raw.tasks.length
        ? raw.tasks.length
        : explicitCount + (raw.tasks.length - explicitCount) * platforms.length * runs;

    return {
      valid: true,
      protocol_version: ver,
      batch_id: raw.batch_id,
      batch_name: raw.batch_name || raw.batch_id,
      category_id: raw.category_id || "default",
      target_ai_platforms: platforms,
      runs_per_prompt: runs,
      prompt_count: raw.tasks.length,
      expanded_count: expandedCount,
      sample_prompts: raw.tasks
        .slice(0, 3)
        .map((t: Record<string, unknown>) => String(t.prompt_text || t.promptText || "")),
    };
  } catch (e) {
    return {
      valid: false,
      error: "JSON 语法错误: " + (e instanceof Error ? e.message : String(e)),
      target_ai_platforms: [],
      runs_per_prompt: 1,
      prompt_count: 0,
      expanded_count: 0,
      sample_prompts: [],
    };
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
