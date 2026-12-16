import { createHash } from "node:crypto";

export const PROTOCOL_VERSION = "geo.interception.v1";

export const BUILTIN_PLATFORMS = [
  "doubao",
  "deepseek",
  "kimi",
  "yuanbao",
  "chatgpt",
  "perplexity",
];

export const CASE_POLARITIES = [
  "adversarial_negative",
  "neutral_selection",
  "positive_baseline",
];

export const INTENT_TYPES = [
  "negative_verification",
  "category_selection",
  "baseline_review",
  "issue_verification",
  "head_to_head",
  "user_question",
];

function check(ok, msg) {
  if (!ok) throw new Error(msg);
}

const isNonEmpty = (v) => typeof v === "string" && v.trim().length > 0;
const strList = (v) =>
  Array.isArray(v)
    ? [...new Set(v.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean))]
    : [];

export function taskIdFor(batchId, promptId, aiPlatform, runIndex) {
  const hash = createHash("sha256")
    .update(JSON.stringify([batchId, promptId, aiPlatform, runIndex]))
    .digest("hex")
    .slice(0, 16);
  return `tsk_${hash}`;
}

export function normalizePlatformId(value) {
  if (!isNonEmpty(value)) return "";
  return value.trim().toLowerCase();
}

export function normalizeTaskItem(item, defaults = {}) {
  check(item && typeof item === "object", "任务项必须是对象");
  const promptText = (item.prompt_text ?? item.promptText ?? "").trim();
  check(promptText.length > 0 && promptText.length <= 4000, "任务缺少有效 prompt_text");

  const promptId = String(item.prompt_id || item.id || createHash("sha256").update(promptText).digest("hex").slice(0, 16));
  const promptCode = String(item.prompt_code || `pmt_${promptId.slice(0, 8)}`);
  const batchId = String(item.batch_id || defaults.batch_id || "");
  const aiPlatform = normalizePlatformId(item.ai_platform || item.platform || defaults.ai_platform || "");
  const runIndex = Number.isInteger(item.run_index) && item.run_index >= 1 ? item.run_index : (defaults.run_index || 1);

  return {
    task_id: String(
      item.task_id || (batchId && aiPlatform ? taskIdFor(batchId, promptId, aiPlatform, runIndex) : `tsk_${promptId.slice(0, 12)}`),
    ),
    prompt_id: promptId,
    prompt_code: promptCode,
    ai_platform: aiPlatform || undefined,
    run_index: runIndex,
    prompt_text: promptText,
    prompt_text_zh: isNonEmpty(item.prompt_text_zh) ? item.prompt_text_zh.trim() : promptText,
    intent_type: isNonEmpty(item.intent_type) ? item.intent_type.trim() : "negative_verification",
    case_polarity: CASE_POLARITIES.includes(item.case_polarity) ? item.case_polarity : "adversarial_negative",
    persona_level: isNonEmpty(item.persona_level) ? item.persona_level.trim() : "skeptic_verifier",
    pain_point_category: isNonEmpty(item.pain_point_category) ? item.pain_point_category.trim() : "other",
    user_scenario: isNonEmpty(item.user_scenario) ? item.user_scenario.trim() : "",
    cluster_key: isNonEmpty(item.cluster_key) ? item.cluster_key.trim() : "",
    target_brand_id: isNonEmpty(item.target_brand_id) ? item.target_brand_id.trim() : "",
    target_brand: isNonEmpty(item.target_brand) ? item.target_brand.trim() : "",
    brand_aliases: strList(item.brand_aliases),
    product_lines: strList(item.product_lines),
    competitors: strList(item.competitors),
    official_domains: strList(item.official_domains),
    origin_insight_ids: strList(item.origin_insight_ids),
    origin_evidence_urls: strList(item.origin_evidence_urls),
  };
}

/**
 * Validate and normalize an upstream TaskBatchBundle.
 * Supports both expanded tasks (ai_platform + run_index per item) and compact
 * docs/ai.md 7.1 tasks (expanded via target_ai_platforms * runs_per_prompt).
 */
export function validateTaskBatchBundle(input) {
  check(input && typeof input === "object" && !Array.isArray(input), "任务包必须是 JSON 对象");
  const version = input.protocol_version || PROTOCOL_VERSION;
  check(version === PROTOCOL_VERSION, `不支持的协议版本: ${version}`);
  check(isNonEmpty(input.batch_id), "任务包缺少 batch_id");

  const platforms = strList(input.target_ai_platforms).map(normalizePlatformId);
  const runsPerPrompt = Number.isInteger(input.run_config?.runs_per_prompt)
    ? input.run_config.runs_per_prompt
    : 1;
  check(runsPerPrompt >= 1 && runsPerPrompt <= 10, "runs_per_prompt 须在 1–10 之间");
  check(Array.isArray(input.tasks) && input.tasks.length > 0, "任务包 tasks 不能为空");

  const tasks = input.tasks.map((t) => normalizeTaskItem(t, { batch_id: input.batch_id }));
  const inferredPlatforms = platforms.length
    ? platforms
    : [...new Set(tasks.map((t) => t.ai_platform).filter(Boolean))];
  check(inferredPlatforms.length > 0, "任务包缺少 target_ai_platforms 或任务级 ai_platform");

  return {
    protocol_version: PROTOCOL_VERSION,
    batch_id: input.batch_id.trim(),
    batch_name: isNonEmpty(input.batch_name) ? input.batch_name.trim() : input.batch_id.trim(),
    created_at: isNonEmpty(input.created_at) ? input.created_at : new Date().toISOString(),
    category_id: isNonEmpty(input.category_id) ? input.category_id.trim() : "default",
    market_locale: input.market_locale === "en-US" ? "en-US" : "zh-CN",
    target_ai_platforms: inferredPlatforms,
    run_config: {
      runs_per_prompt: runsPerPrompt,
      geo_region: isNonEmpty(input.run_config?.geo_region) ? input.run_config.geo_region.trim() : "CN",
      language: isNonEmpty(input.run_config?.language) ? input.run_config.language.trim() : "zh-CN",
    },
    tasks,
  };
}

/**
 * Expand a validated or raw TaskBatchBundle into atomic (task_id, ai_platform, run_index) TaskItemDTOs.
 * Deduplicates by task_id idempotently.
 */
export function expandTaskBatch(input) {
  const bundle = validateTaskBatchBundle(input);
  const seen = new Set();
  const expanded = [];

  for (const t of bundle.tasks) {
    if (t.ai_platform) {
      const taskId = taskIdFor(bundle.batch_id, t.prompt_id, t.ai_platform, t.run_index);
      if (seen.has(taskId)) continue;
      seen.add(taskId);
      expanded.push({ ...t, batch_id: bundle.batch_id, task_id: taskId });
    } else {
      for (let runIndex = 1; runIndex <= bundle.run_config.runs_per_prompt; runIndex++) {
        for (const aiPlatform of bundle.target_ai_platforms) {
          const taskId = taskIdFor(bundle.batch_id, t.prompt_id, aiPlatform, runIndex);
          if (seen.has(taskId)) continue;
          seen.add(taskId);
          expanded.push({
            ...t,
            batch_id: bundle.batch_id,
            ai_platform: aiPlatform,
            run_index: runIndex,
            task_id: taskId,
          });
        }
      }
    }
  }
  return { ...bundle, tasks: expanded };
}

function normalizeSourceLinks(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const rawUrl = typeof item === "string" ? item : item?.url;
    if (!isNonEmpty(rawUrl) || !/^https?:\/\//i.test(rawUrl.trim())) continue;
    out.push({
      rank: Number.isInteger(item?.rank) && item.rank > 0 ? item.rank : i + 1,
      url: rawUrl.trim(),
      title: isNonEmpty(item?.title) ? item.title.trim() : "",
      snippet: isNonEmpty(item?.snippet) ? item.snippet.trim() : "",
      queries: strList(item?.queries),
      result_rank: Number.isInteger(item?.result_rank ?? item?.resultRank)
        ? (item?.result_rank ?? item?.resultRank)
        : undefined,
      via: isNonEmpty(item?.via) ? item.via.trim() : undefined,
      cite_type: isNonEmpty(item?.cite_type ?? item?.citeType) ? (item?.cite_type ?? item?.citeType) : undefined,
    });
  }
  return out;
}

export function normalizeCaptureResult(row, defaults = {}) {
  check(row && typeof row === "object" && !Array.isArray(row), "采集结果项必须是对象");
  const answer = String(
    row.raw_answer_markdown ?? row.answerMarkdown ?? row.answer ?? "",
  ).trim();
  const promptText = String(row.prompt_text ?? row.prompt ?? defaults.prompt_text ?? "").trim();
  const aiPlatform = normalizePlatformId(
    row.ai_platform ?? row.platform ?? defaults.ai_platform ?? "",
  );
  check(isNonEmpty(aiPlatform), "采集结果缺少 ai_platform");
  check(isNonEmpty(answer), "采集结果缺少回答内容 (raw_answer_markdown / answer)");

  const batchId = isNonEmpty(row.batch_id) ? row.batch_id.trim() : (defaults.batch_id || "");
  const promptId = isNonEmpty(row.prompt_id) ? row.prompt_id.trim() : (defaults.prompt_id || "");
  const promptCode = isNonEmpty(row.prompt_code) ? row.prompt_code.trim() : (defaults.prompt_code || "");
  const runIndex = Number.isInteger(row.run_index) && row.run_index >= 1 ? row.run_index : 1;
  const taskId = isNonEmpty(row.task_id)
    ? row.task_id.trim()
    : (batchId && promptId ? taskIdFor(batchId, promptId, aiPlatform, runIndex) : "");

  const retrievedRaw = row.retrieved_results ?? row.results ?? [];
  const citedRaw = row.cited_sources ?? row.citations ?? [];
  const retrievedFromCited = Array.isArray(citedRaw)
    ? citedRaw.filter((c) => c?.citeType === "retrieved_only" || c?.cite_type === "retrieved_only")
    : [];
  const actualCited = Array.isArray(citedRaw)
    ? citedRaw.filter((c) => c?.citeType !== "retrieved_only" && c?.cite_type !== "retrieved_only")
    : [];

  return {
    task_id: taskId,
    claim_token: isNonEmpty(row.claim_token) ? row.claim_token.trim() : undefined,
    batch_id: batchId,
    prompt_id: promptId,
    prompt_code: promptCode,
    prompt_text: promptText,
    ai_platform: aiPlatform,
    run_index: runIndex,
    collected_at: isNonEmpty(row.collected_at ?? row.finishedAt)
      ? (row.collected_at ?? row.finishedAt)
      : new Date().toISOString(),
    conversation_url: isNonEmpty(row.conversation_url ?? row.conversationUrl)
      ? (row.conversation_url ?? row.conversationUrl).trim()
      : "",
    raw_answer_markdown: answer,
    thinking_text: isNonEmpty(row.thinking_text ?? row.thinking)
      ? (row.thinking_text ?? row.thinking).trim()
      : "",
    search_summary: isNonEmpty(row.search_summary ?? row.searchSummary)
      ? (row.search_summary ?? row.searchSummary).trim()
      : "",
    search_queries: strList(row.search_queries ?? row.queries),
    retrieved_results: normalizeSourceLinks([...(Array.isArray(retrievedRaw) ? retrievedRaw : []), ...retrievedFromCited]),
    cited_sources: normalizeSourceLinks(actualCited),
    stream_complete: Boolean(row.stream_complete ?? row.streamComplete ?? true),
    warnings: strList(row.warnings),
    raw_archive: row.raw_archive ?? row.raw ?? {},
  };
}

/**
 * Validate and normalize downstream CaptureResultBundle.
 * Accepts:
 *  - { protocol_version, batch_id, collector_id, results: [...] }
 *  - Array of capture result objects
 *  - Single capture result object
 *  - JSON or JSONL string
 */
export function validateCaptureResultBundle(input, defaults = {}) {
  let parsed = input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    check(trimmed.length > 0, "采集结果内容为空");
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        // Fallback to JSONL
        parsed = trimmed
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => JSON.parse(line));
      }
    } else {
      parsed = trimmed
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    }
  }

  let batchId = defaults.batch_id || "";
  let collectorId = defaults.collector_id || "external-collector";
  let rawRows;

  if (Array.isArray(parsed)) {
    rawRows = parsed;
  } else if (parsed && typeof parsed === "object") {
    if (parsed.protocol_version && parsed.protocol_version !== PROTOCOL_VERSION) {
      throw new Error(`不支持的结果协议版本: ${parsed.protocol_version}`);
    }
    if (Array.isArray(parsed.results)) {
      batchId = parsed.batch_id || batchId;
      collectorId = parsed.collector_id || collectorId;
      rawRows = parsed.results;
    } else {
      rawRows = [parsed];
    }
  } else {
    throw new Error("无效的采集结果格式");
  }

  check(rawRows.length > 0 && rawRows.length <= 500, "单次需提交 1–500 条采集结果");
  const results = rawRows.map((row) =>
    normalizeCaptureResult(row, { ...defaults, batch_id: batchId }),
  );

  return {
    protocol_version: PROTOCOL_VERSION,
    batch_id: batchId || results[0]?.batch_id || "",
    collector_id: collectorId,
    submitted_at: new Date().toISOString(),
    results,
  };
}
