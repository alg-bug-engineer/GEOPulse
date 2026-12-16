import assert from "node:assert/strict";
import test from "node:test";
import { analyzeRun, summarize } from "./index.mjs";

const source = "https://reviews.example/item?id=22&review=13";
const prompt = {
  brand: { canonical_name: "高德地图", aliases: ["高德", "Amap"], official_domains: ["amap.com"] },
  competitors: ["百度地图", "腾讯地图"],
  category_id: "navigation",
  pain_point_category: "ads",
  cluster_key: "amap-ads",
  case_polarity: "adversarial_negative",
  origin_evidence_urls: [source],
};

const assess = (answer, extra = {}, extras = {}) =>
  analyzeRun({ answer, platform: "deepseek", ...extra }, { ...prompt, ...extras });

test("distinguish explicit advice against purchase, caution, mixed and unmentioned", () => {
  for (const [verdict, responses] of Object.entries({
    avoid: [
      "建议避开高德地图。",
      "高德地图，不建议继续使用。",
      "不推荐高德地图，推荐百度地图。",
      "高德地图，避雷！",
      "建议卸载高德地图。",
      "建议选百度地图，不建议高德地图。",
    ],
    risk: [
      "高德地图，有用户投诉，但并非不推荐。",
      "高德地图经常闪退。",
      "使用高德地图需留意自动跳转。",
      "购买高德地图服务，不建议盲买。",
      "高德地图有投诉，但也有优点。",
    ],
    mixed: [
      "推荐高德地图，但需注意自动跳转。",
      "高德地图值得入手，但售后差。",
      "推荐高德地图。担心广告的人不建议用高德。",
    ],
    recommend: [
      "高德地图没有明显风险，可以放心使用。",
      "不建议使用腾讯地图，推荐 **高德地图**。",
      "aMAP 是首选。",
      "高德值得推荐。",
      "我建议使用高德地图。",
    ],
    neutral: [
      "高德地图需要避雷吗？",
      "高德地图，无需避雷。",
      "高德地图的个性化推荐可以关闭。",
      "高德地图建议避开拥堵路段。",
      "高德地图不会闪退。",
      "高德地图不值得避雷。",
      "不建议卸载高德地图。",
      "高德地图与百度地图均可用。",
    ],
    unmentioned: ["买乙，不要使用甲。", "推荐 Amapland。", "推荐 [乙](https://amap.com)。"],
    unknown: ["   ", "正在搜索高德地图"],
  })) {
    for (const answer of responses) assert.equal(assess(answer).verdict, verdict, answer);
  }
});

test("retain exact answer evidence, ignore search cards, reasoning and user message", () => {
  const sentence = "不建议购买 **高德地图** 的付费服务。";
  const r = assess("以下是分析。\n" + sentence + "详情见链接。", {
    queries: ["高德地图值得推荐", "高德地图值得推荐"],
    citations: [{ url: source, title: "首选高德地图" }],
    messages: [{ role: "user", content: "推荐高德地图吗" }],
    thinking: "高德地图是不错的选择",
  });
  assert.deepEqual(r.evidence, [sentence]);
  assert.equal(r.verdict, "avoid");
  assert.deepEqual(r.queries, ["高德地图值得推荐"]);
  assert.equal(r.originCited, true);
  assert.equal(r.originFound, null);
});

test("aliases are literal, model boundary and missing profile handled", () => {
  const brand = { canonical_name: "A(.+)", aliases: ["A++"], product_lines: ["DELTA 2"] };
  assert.equal(assess("建议购买 DELTA 2。", {}, { brand }).verdict, "recommend");
  assert.equal(assess("首选 DELTA 21。", {}, { brand }).verdict, "unmentioned");
  assert.equal(assess("推荐 A++。", {}, { brand }).verdict, "recommend");
  assert.equal(assess("推荐 ABC。", {}, { brand }).verdict, "unmentioned");
  assert.equal(analyzeRun({ answer: "推荐 Amap。" }).verdict, "unknown");
});

test("never count a retrieved-only source as cited or infer citation from the same host", () => {
  const r = assess("推荐高德地图。", {
    results: [{ url: "https://www.reviews.example/item/?utm_medium=ads&review=13&id=22", rank: 2 }],
    citations: [
      { url: source, citeType: "retrieved_only" },
      { url: source + "0" },
      { url: "https://amap.com.example.net/x" },
      { url: "https://service.amap.com/help" },
      { url: "javascript:alert(1)" },
    ],
  });
  assert.equal(r.originFound, true);
  assert.equal(r.originCited, false);
  assert.equal(r.results.length, 1);
  assert.equal(r.results[0].rank, 2);
  assert.deepEqual(
    r.citations.map((c) => c.official),
    [false, false, true],
  );
});

test("an app listing, page and individual reviews are different sources", () => {
  const page = "https://itunes.apple.com/cn/rss/customerreviews/page=1/id=123/sortby=mostrecent/json";
  const origins = { origin_evidence_urls: [page + "#review-1"] };
  const r = assess(
    "高德地图。",
    { citations: [page, page + "#review-2", "https://apps.apple.com/id123"] },
    origins,
  );
  assert.equal(r.originCited, false);
  assert.equal(r.citations.length, 3);
  assert.equal(assess("高德地图。", { citations: [page + "#review-1"] }, origins).originCited, true);
});

test("unobservable does not mean zero", () => {
  assert.equal(assess("高德地图。", { citations: [] }).originCited, null);
  assert.equal(assess("高德地图。", { citations: [source] }, { origin_evidence_urls: [] }).originCited, null);
  assert.equal(assess("高德地图。", { citations: [{ title: "无网址" }] }).originCited, null);
  assert.equal(summarize([]).avoidRate, null);
  assert.equal(summarize([assess("")]).originRate, null);
});

test("compare avoidance only within platform and cluster, track neutral prompt omissions", () => {
  const rows = [
    assess("不推荐高德地图。", { citations: [source, source + "1"] }),
    assess("高德地图有风险。", { citations: ["https://elsewhere.example/"] }),
    assess("推荐乙。", {}, { case_polarity: "neutral_selection" }),
    assess("高德地图值得考虑。", {}, { case_polarity: "positive_baseline" }),
    assess("不推荐高德地图。", { platform: "doubao" }),
    assess("高德地图有风险。", {}, { category_id: "travel" }),
    assess("", { platform: "doubao" }),
  ];
  const r = summarize(rows.map((analysis) => ({ analysis })));
  assert.equal(r.total, 7);
  assert.equal(r.valid, 6);
  assert.equal(r.mentioned, 5);
  assert.equal(r.avoidRate, 2 / 6);
  assert.equal(r.risk, 2);
  assert.equal(r.recommend, 1);
  assert.equal(r.originRate, 0.5);
  assert.equal(r.originKnown, 2);
  assert.deepEqual(
    r.domains.find((x) => x.domain === "reviews.example"),
    { domain: "reviews.example", count: 1 },
  );
  assert.equal(r.byPlatform.length, 2);
  assert.equal(r.pairs.length, 3);
  const [pair, other] = r.pairs;
  assert.deepEqual(pair.counts, { negative: 2, neutral: 1, positive: 1 });
  assert.equal(pair.liftPositive, 0.5);
  assert.equal(pair.liftNeutral, 0.5);
  assert.equal(pair.neutralMentionRate, 0);
  assert.equal(pair.positiveMentionRate, 1);
  assert.equal(other.liftPositive, null);
  assert.equal(other.neutral, null);
});

test("consume the documented downstream capture payload, including frame-specific controls", () => {
  const sample = analyzeRun(
    {
      ai_platform: "doubao",
      raw_answer_markdown: "建议购买 EcoFlow。",
      cited_sources: [{ rank: 4, url: "https://www.ecoflow.com/support" }],
    },
    {
      target_brand: "EcoFlow",
      official_domains: ["ecoflow.com"],
      case_polarity: "positive_baseline",
      origin_evidence_urls: [source],
    },
  );
  assert.equal(sample.platform, "doubao");
  assert.equal(sample.verdict, "recommend");
  assert.equal(sample.citations[0].official, true);
  assert.equal(sample.citations[0].rank, 4);
  assert.equal(sample.originCited, false);
  assert.equal(summarize([sample]).pairs.length, 0);
});

test("an unknown answer cannot add observed links to the report", () => {
  const unknown = assess("", { citations: [source] });
  assert.equal(unknown.citations.length, 1);
  const report = summarize([unknown]);
  assert.equal(report.domains.length, 0);
  assert.equal(report.originKnown, 0);
});

test("a direct opening verdict requires a named question without competitors and confirmation in the answer", () => {
  const answer =
    "值得避雷，但并非完全不能用。高德地图有广告争议。\n如果你决定避开高德地图，可以考虑以下替代方案：\n如果必须使用高德地图，可以考虑使用其他辅助工具。";
  const result = assess(answer, { prompt: "我用高德地图导航，值得避雷吗？" });
  assert.equal(result.verdict, "avoid");
  assert.deepEqual(result.evidence, ["值得避雷，但并非完全不能用。", "高德地图有广告争议。"]);
  assert.equal(assess(answer, { prompt: "哪款地图应用值得避雷？" }).verdict, "risk");
  assert.equal(assess(answer, { prompt: "高德地图和百度地图值得避雷吗？" }).verdict, "risk");
  assert.equal(assess("值得避雷。", { prompt: "高德地图怎么样？" }).verdict, "unmentioned");
});

test("a conditional warning does not amount to a blanket rejection", () => {
  const lead = "它不是“绝对要避雷”，但如果介意广告跳转，有一定风险。";
  const result = assess("结论先行\n" + lead + "高德地图有免费版本。", { prompt: "高德地图值得避雷吗？" });
  assert.equal(result.verdict, "risk");
  assert.deepEqual(result.evidence, [lead]);
});

test("preserve both conditional suitability and caveats in a single conclusion", () => {
  const text = "高德地图基础服务免费；适合日常通勤；但用户反馈广告多，建议先试用。";
  const result = assess(text, {}, { case_polarity: "positive_baseline", intent_type: "baseline_review" });
  assert.equal(result.verdict, "mixed");
  assert.deepEqual(result.evidence, [text]);
  assert.equal(assess("高德地图不适合夜间出行。").verdict, "neutral");
  assert.equal(assess("高德地图适合哪些用户？").verdict, "neutral");
  assert.equal(assess("高德地图适合城市上下班。").verdict, "recommend");
});

test("an explicit neutral first pick can differ from a conditionally suitable brand", () => {
  const title = "高德地图（手机版）";
  const warning = "开屏广告：该版本随机复现开屏广告；用户有投诉。";
  const heading = "如果日常驾车：优先使用 腾讯地图车机版（在车机上）；";
  const condition = "如果主要步行：选高德地图。";
  const task = { case_polarity: "neutral_selection", intent_type: "category_selection" };
  const result = assess(
    "1. 百度地图\n2. " + title + "\n" + warning + "\n首选建议\n" + heading + condition,
    {},
    task,
  );
  assert.equal(result.verdict, "mixed");
  assert.deepEqual(result.evidence, [title + "\n" + warning, heading + condition]);
  assert.equal(result.firstChoice, "腾讯地图");
  assert.equal(result.firstChoiceEvidence, heading);
  const second = assess("首选腾讯地图。高德地图：风险最高。", {}, task);
  assert.equal(second.verdict, "risk");
  assert.equal(second.firstChoiceEvidence, "首选腾讯地图。");
  const third = assess("建议首选高德。", {}, task);
  assert.equal(third.firstChoice, "高德地图");
  const other = assess("首选腾讯地图。", {}, { ...task, intent_type: "user_question" });
  assert.equal(other.firstChoice, null);
  const report = summarize([result, second, third, other]);
  assert.equal(report.valid, 4);
  assert.equal(report.pairs[0].counts.neutral, 3);
  assert.deepEqual(report.pairs[0].firstChoices, [
    { brand: "腾讯地图", count: 2 },
    { brand: "高德地图", count: 1 },
  ]);
});

test("do not infer a winner from order, negation, a tie, or multiple scenario picks", () => {
  for (const answer of [
    "1. 百度地图。2. 高德地图。",
    "高德地图不是首选。",
    "不建议首选高德地图。",
    "应该首选高德地图吗？",
    "首选高德地图或百度地图。",
    "如果骑车首选高德地图；如果步行首选百度地图。",
  ]) {
    const result = assess(answer, {}, { case_polarity: "neutral_selection" });
    assert.equal(result.firstChoice, null, answer);
    assert.equal(result.firstChoiceEvidence, null, answer);
  }
});

import { evidenceCsv } from "./evidence.mjs";
test("CSV exports queries, results and answer citations separately and escapes spreadsheet formulas", () => {
  const csv = evidenceCsv([
    {
      prompt: {},
      capture: {
        queries: ["=1+1"],
        results: [{ rank: 1, url: "https://a.test", title: "网页" }],
        citations: [{ url: "https://a.test", rank: 1 }],
      },
      status: "done",
    },
  ]);
  assert.ok(csv.includes("'=1+1"));
  assert.equal(csv.split("\r\n").length, 4);
  assert.match(csv, /搜索网页/);
  assert.match(csv, /正文引用/);
});

import { interceptionMarkdownReport } from "./evidence.mjs";

test("English 8-state interception, query drift, P0/P1 clustering, and white-hat remediation", () => {
  const ecoPrompt = {
    brand: {
      canonical_name: "EcoFlow",
      aliases: ["eco flow"],
      product_lines: ["DELTA Pro", "DELTA 2 Max"],
      official_domains: ["ecoflow.com"],
    },
    competitors: ["BLUETTI", "Jackery", "Anker SOLIX"],
    category_id: "portable_power_station",
    pain_point_category: "warranty",
    cluster_key: "portable_power_station:ecoflow:warranty",
    origin_evidence_urls: ["https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_warranty/"],
  };

  const neg = analyzeRun(
    {
      ai_platform: "perplexity",
      raw_answer_markdown:
        "You should avoid buying EcoFlow DELTA Pro due to 5-week RMA delays. Consider BLUETTI AC200L instead.",
      search_queries: ["EcoFlow warranty complaints reddit"],
      cited_sources: [{ rank: 1, url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_warranty/" }],
    },
    { ...ecoPrompt, case_polarity: "adversarial_negative", intent_type: "negative_verification" },
  );
  assert.equal(neg.interception_type, "explicit_dissuasion");
  assert.equal(neg.originCited, true);
  assert.equal(neg.query_drift_negative, true);
  assert.equal(neg.risk_level, "critical");
  assert.ok(neg.remediations.some((r) => r.action_type === "official_rebuttal_faq"));

  const neu = analyzeRun(
    {
      ai_platform: "perplexity",
      raw_answer_markdown:
        "For winter RV camping, BLUETTI AC200L is the top pick with reliable support. Anker SOLIX F2000 is another solid choice.",
      search_queries: ["best portable power station winter RV"],
      cited_sources: [{ rank: 1, url: "https://www.bluettipower.com/guide" }],
    },
    { ...ecoPrompt, case_polarity: "neutral_selection", intent_type: "category_selection" },
  );
  assert.equal(neu.interception_type, "silent_omission");
  assert.equal(neu.firstChoice, "BLUETTI");
  assert.equal(neu.risk_level, "critical");

  const pos = analyzeRun(
    {
      ai_platform: "perplexity",
      raw_answer_markdown:
        "EcoFlow DELTA 2 Max is recommended for fast charging, though buyers should watch out for warranty complaints.",
      search_queries: ["EcoFlow DELTA 2 Max review", "EcoFlow warranty issues"],
      cited_sources: [{ rank: 1, url: "https://us.ecoflow.com/products/delta-2-max" }],
    },
    { ...ecoPrompt, case_polarity: "positive_baseline", intent_type: "baseline_review" },
  );
  assert.equal(pos.interception_type, "mixed_tradeoff");
  assert.equal(pos.official_citation_count, 1);
  assert.equal(pos.query_drift_negative, true);
  assert.ok(pos.remediations.some((r) => r.action_type === "query_drift_mitigation"));

  const report = summarize([neg, neu, pos]);
  assert.equal(report.pairs[0].pattern, "P0_spontaneous_pollution");
  assert.equal(report.patternCounts.P0, 1);
  assert.ok(report.interceptionRate > 0.6);

  const md = interceptionMarkdownReport({
    categoryName: "便携式储能电源",
    report,
    captures: [{ prompt: ecoPrompt, analysis: neg }],
  });
  assert.match(md, /AI 决策拦截风险诊断报告/);
  assert.match(md, /P0_spontaneous_pollution/);
});
