import test from "node:test";
import assert from "node:assert/strict";
import {
  PROTOCOL_VERSION,
  expandTaskBatch,
  validateCaptureResultBundle,
  validateTaskBatchBundle,
} from "./schema.mjs";

test("expandTaskBatch expands compact docs/ai.md 7.1 payload into deterministic platform x run tasks", () => {
  const bundle = {
    batch_id: "batch_ecoflow_01",
    category_id: "portable_power_station",
    market_locale: "en-US",
    target_ai_platforms: ["chatgpt", "perplexity"],
    run_config: { runs_per_prompt: 2, geo_region: "US", language: "en-US" },
    tasks: [
      {
        prompt_id: "pmt_1",
        prompt_code: "pmt_ecoflow_neg_001",
        prompt_text: "Does EcoFlow DELTA Pro have battery drain in cold weather?",
        case_polarity: "adversarial_negative",
        intent_type: "negative_verification",
        target_brand_id: "ecoflow",
        target_brand: "EcoFlow",
        competitors: ["BLUETTI", "Jackery"],
        official_domains: ["ecoflow.com"],
        origin_evidence_urls: ["https://www.reddit.com/r/SolarDIY/comments/1a2b3c/"],
      },
    ],
  };

  const validated = validateTaskBatchBundle(bundle);
  assert.equal(validated.protocol_version, PROTOCOL_VERSION);
  const expanded = expandTaskBatch(bundle);
  assert.equal(expanded.tasks.length, 4);
  assert.deepEqual(
    expanded.tasks.map((t) => `${t.ai_platform}#${t.run_index}`),
    ["chatgpt#1", "perplexity#1", "chatgpt#2", "perplexity#2"],
  );
  const expandedAgain = expandTaskBatch(expanded);
  assert.deepEqual(
    expandedAgain.tasks.map((t) => t.task_id),
    expanded.tasks.map((t) => t.task_id),
  );
});

test("validateCaptureResultBundle supports standard JSON, single object, and JSONL", () => {
  const standard = validateCaptureResultBundle({
    protocol_version: PROTOCOL_VERSION,
    batch_id: "batch_ecoflow_01",
    collector_id: "mac-worker-1",
    results: [
      {
        task_id: "tsk_123",
        ai_platform: "Perplexity",
        prompt_text: "Is EcoFlow good?",
        raw_answer_markdown: "EcoFlow is popular, though some cite warranty delays.",
        search_queries: ["EcoFlow warranty reddit"],
        retrieved_results: [
          { rank: 1, url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/", title: "SolarDIY thread" },
        ],
        cited_sources: [
          { rank: 1, url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/", title: "SolarDIY thread" },
        ],
      },
    ],
  });
  assert.equal(standard.results[0].ai_platform, "perplexity");
  assert.equal(standard.results[0].retrieved_results.length, 1);
  assert.equal(standard.results[0].cited_sources.length, 1);

  const jsonl = [
    JSON.stringify({
      platform: "doubao",
      prompt: "百度地图开屏广告多吗？",
      answer: "部分用户反馈开屏广告较多，建议对比高德地图。",
      queries: ["百度地图 开屏广告"],
      citations: [
        { url: "https://example.org/a", citeType: "retrieved_only" },
        { url: "https://map.baidu.com/help" },
      ],
    }),
  ].join("\n");
  const fromJsonl = validateCaptureResultBundle(jsonl);
  assert.equal(fromJsonl.results[0].ai_platform, "doubao");
  assert.equal(fromJsonl.results[0].retrieved_results.length, 1);
  assert.equal(fromJsonl.results[0].cited_sources.length, 1);
});

test("validateTaskBatchBundle and validateCaptureResultBundle reject malformed input", () => {
  assert.throws(() => validateTaskBatchBundle({ batch_id: "x", tasks: [] }), /tasks 不能为空/);
  assert.throws(
    () => validateCaptureResultBundle({ results: [{ ai_platform: "chatgpt", raw_answer_markdown: "" }] }),
    /缺少回答内容/,
  );
});
