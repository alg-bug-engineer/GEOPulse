import {
  classify,
  findChoice,
  classifyInterception,
  detectQueryDrift,
  INTERCEPTION_LABELS,
} from "./verdict.mjs";
import { generateRemediation } from "./remediation.mjs";

export { INTERCEPTION_LABELS, generateRemediation };

const list = (x) => (Array.isArray(x) ? x : []);
const strings = (x) => list(x).filter((v) => typeof v === "string" && v.trim());
const unique = (x) => [...new Set(x)];
const ratio = (x, n) => (n ? x / n : null);

export function page(url) {
  try {
    const u = new URL(url);
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password) return;
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_.*|gclid|fbclid|spm)$/i.test(key)) u.searchParams.delete(key);
    }
    u.searchParams.sort();
    const domain = u.hostname.replace(/^www\./, "");
    return {
      domain,
      key: domain + (u.port ? ":" + u.port : "") + u.pathname.replace(/\/$/, "") + u.search + u.hash,
    };
  } catch {
    return;
  }
}

function annotate(items, originals, officialHosts) {
  const rows = [];
  const seen = new Set();
  for (const [index, item] of items.entries()) {
    const url = typeof item === "string" ? item : item?.url;
    const source = page(url);
    if (!source || seen.has(source.key)) continue;
    seen.add(source.key);
    const { domain, key } = source;
    rows.push({
      url,
      domain,
      key,
      rank: item.rank ?? index + 1,
      title: item.title || domain,
      snippet: item.snippet || "",
      queries: strings(item.queries),
      result_rank: item.result_rank ?? item.resultRank,
      via: item.via,
      official: officialHosts.some((h) => domain === h || domain.endsWith("." + h)),
      origin: originals.has(key),
    });
  }
  return rows;
}

function matched(rows, originals) {
  if (!rows.length || !originals.size) return null;
  return rows.some((x) => x.origin);
}

function scoreInterception({ interception_type, originCited, query_drift_negative, official_citation_count, casePolarity }) {
  if (interception_type === "unassessable") return { interception_score: 0, risk_level: "unknown" };
  const baseMap = {
    explicit_dissuasion: 76,
    silent_omission: 66,
    competitor_diversion: 64,
    conditional_warning: 46,
    mixed_tradeoff: 36,
    neutral_mention: 16,
    safe_recommend: 6,
  };
  let score = baseMap[interception_type] ?? 20;
  if (originCited === true) score += 12;
  if (query_drift_negative && casePolarity !== "adversarial_negative") score += 10;
  else if (query_drift_negative) score += 4;
  if (official_citation_count === 0) score += 8;
  // Spontaneous pollution in positive/neutral arms elevates severity
  if (
    ["positive_baseline", "neutral_selection"].includes(casePolarity) &&
    ["explicit_dissuasion", "competitor_diversion", "silent_omission", "conditional_warning"].includes(interception_type)
  ) {
    score += 12;
  }
  score = Math.min(100, Math.max(0, Math.round(score)));
  const risk_level = score >= 75 ? "critical" : score >= 55 ? "high" : score >= 30 ? "moderate" : "low";
  return { interception_score: score, risk_level };
}

export function analyzeRun(capture = {}, prompt = {}, brand = prompt.brand) {
  const profile = typeof brand === "string" ? { name: brand } : (brand ?? {});
  const name = profile.canonical_name || profile.name || prompt.target_brand || prompt.target_brand_id || "";
  const answer = capture.answer ?? capture.raw_answer_markdown ?? capture.answerMarkdown;
  const terms = [name, ...strings(profile.aliases), ...strings(profile.product_lines), ...strings(prompt.brand_aliases), ...strings(prompt.product_lines)];
  const known = strings(prompt.competitors);
  // Only explicit first-choice labels can suggest an unregistered brand.
  const candidates = unique([...String(answer || "").matchAll(/^(?:\*\*)?(?:[Ff]irst shortlist pick|[Ff]irst choice|[Tt]op pick|[Bb]est overall|首选)\s*[:：]\s*\**([A-Z][a-zA-Z0-9-]{2,}|[a-z][A-Z][a-zA-Z0-9-]+)/gm)]
    .map(m => m[1]).filter(x => !/^(The|For|This|None|Our|Your|Choose|Consider|Buy|Use|Avoid|My|Best|Not)$/i.test(x))
    .filter(x => ![...terms,...known].some(t=>t.toLowerCase().split(" ")[0] === x.toLowerCase())));
  const competitors = [...known, ...candidates];
  const pageOnly = strings(capture.warnings).some(w=>w.includes("仅收到页面回答"));
  const partial = (capture.stream_complete ?? capture.streamComplete) === false && !pageOnly;
  const result = classify(partial ? "" : answer, terms, competitors, capture.prompt || capture.prompt_text || prompt.prompt_text);

  const choice =
    !partial && answer &&
    prompt.case_polarity === "neutral_selection" &&
    (!prompt.intent_type || prompt.intent_type === "category_selection")
      ? findChoice(answer, terms, competitors)
      : null;

  const originals = new Set(
    strings(prompt.origin_evidence_urls)
      .map((url) => page(url)?.key)
      .filter(Boolean),
  );
  const officialHosts = [
    ...strings(profile.official_domains),
    ...strings(profile.domains),
    ...strings(prompt.official_domains),
  ]
    .map((h) => page(h.includes("://") ? h : "https://" + h)?.domain)
    .filter(Boolean);

  const queries = unique(strings(capture.queries ?? capture.search_queries).map((q) => q.trim()));
  const drift = detectQueryDrift(queries);
  const links = list(capture.citations ?? capture.cited_sources);
  const retrieved = links.filter((x) => x?.citeType === "retrieved_only" || x?.cite_type === "retrieved_only");
  const results = annotate(
    [...list(capture.results ?? capture.retrieved_results), ...retrieved],
    originals,
    officialHosts,
  );
  const citations = annotate(
    links.filter((x) => x?.citeType !== "retrieved_only" && x?.cite_type !== "retrieved_only"),
    originals,
    officialHosts,
  );

  const originCited = matched(citations, originals);
  const originFound = matched(results, originals);
  const matched_origin_urls = unique([...citations, ...results].filter((x) => x.origin).map((x) => x.url));
  const official_citation_count = citations.filter((x) => x.official).length;
  const third_party_citation_count = citations.filter((x) => !x.official).length;

  const interception = classifyInterception({
    verdict: result.verdict,
    mentioned: result.mentioned,
    firstChoice: choice?.firstChoice ?? null,
    targetName: name,
    casePolarity: prompt.case_polarity,
    answer,
    competitors,
  });

  const externalOriginCited = citations.some(x => x.origin && !x.official);
  const severity = scoreInterception({
    interception_type: interception.interception_type,
    originCited: externalOriginCited,
    query_drift_negative: drift.query_drift_negative,
    official_citation_count,
    casePolarity: prompt.case_polarity,
  });

  const warnings = [...strings(capture.warnings)];
  if (partial) warnings.push("响应流未结束，排除本次观测");
  if (choice && candidates.includes(choice.firstChoice)) warnings.push("词库外首选候选，需复核：" + choice.firstChoice);
  if (!name) warnings.push("缺少用于判读的目标品牌");
  if (result.verdict === "unknown") warnings.push("无法判读，不纳入劝退率");
  if (result.verdict === "mixed") warnings.push("推荐与风险或劝退信号并存，需核对适用条件");
  if (!queries.length) warnings.push("未捕获搜索词");
  if (!results.length) warnings.push("未捕获搜索网页");
  if (!citations.length) warnings.push("未捕获实际引用网页");
  if (!originals.size) warnings.push("缺少可比对的原始证据网址");

  const assessment = {
    method: "geo-rules-v4",
    capture_quality: partial ? "partial" : result.verdict === "unknown" ? "invalid" : citations.length || results.length || queries.length ? "complete" : "answer_only",
    discovered_competitors: choice && candidates.includes(choice.firstChoice) ? [choice.firstChoice] : [],
    intent: prompt.intent_type,
    firstChoice: choice?.firstChoice ?? null,
    firstChoiceEvidence: choice?.firstChoiceEvidence ?? null,
    platform: capture.platform ?? capture.ai_platform,
    brand: name,
    pain: prompt.pain_point_category || "",
    polarity: prompt.case_polarity,
    groupId: prompt.cluster_key || "",
    category: prompt.category_id || "",
    ...result,
    ...interception,
    ...drift,
    ...severity,
    queries,
    results,
    citations,
    citationDomains: unique(citations.map((x) => x.domain)),
    official_citation_count,
    third_party_citation_count,
    matched_origin_urls,
    originCited,
    externalOriginCited,
    originFound,
    warnings: unique(warnings),
  };

  assessment.remediations = generateRemediation(assessment, prompt);
  return assessment;
}

export const assessCapture = analyzeRun;

const usable = (r) => r && r.verdict !== "unknown" && r.mentioned != null;

const INTERCEPTED_TYPES = new Set([
  "explicit_dissuasion",
  "silent_omission",
  "competitor_diversion",
  "conditional_warning",
]);

function count(rows) {
  const valid = rows.filter(usable);
  const n = valid.length;
  const verdict = (key) => valid.filter((r) => r.verdict === key).length;
  const itype = (key) => valid.filter((r) => r.interception_type === key).length;
  const originKnown = valid.filter((r) => r.originCited != null).length;
  const originCited = valid.filter((r) => r.originCited).length;
  const mentioned = valid.filter((r) => r.mentioned).length;
  const avoid = verdict("avoid");
  const recommend = verdict("recommend");
  const intercepted = valid.filter((r) => INTERCEPTED_TYPES.has(r.interception_type)).length;
  const neutralRows = valid.filter((r) => r.polarity === "neutral_selection");
  const neutralOmitted = neutralRows.filter((r) => r.interception_type === "silent_omission").length;
  const diverted = itype("competitor_diversion");
  const avgScore = n ? Math.round(valid.reduce((s, r) => s + (r.interception_score || 0), 0) / n) : null;

  return {
    total: rows.length,
    valid: n,
    avoid,
    risk: verdict("risk"),
    recommend,
    mixed: verdict("mixed"),
    neutral: verdict("neutral"),
    unmentioned: verdict("unmentioned"),
    mentioned,
    intercepted,
    diverted,
    neutralOmitted,
    avgInterceptionScore: avgScore,
    interceptionRate: ratio(intercepted, n),
    avoidRate: ratio(avoid, n),
    diversionRate: ratio(diverted, n),
    silentOmissionRate: ratio(neutralOmitted, neutralRows.length),
    mentionRate: ratio(mentioned, n),
    recommendRate: ratio(recommend, n),
    originCited,
    originKnown,
    originRate: ratio(originCited, originKnown),
    withQueries: valid.filter((r) => r.queries?.length).length,
    withResults: valid.filter((r) => r.results?.length).length,
    withCitations: valid.filter((r) => r.citations?.length).length,
    queryDriftCount: valid.filter((r) => r.query_drift_negative).length,
  };
}

const difference = (a, b) => (a == null || b == null ? null : a - b);

function classifyClusterPattern(negativeArm, neutralArm, positiveArm) {
  const negRows = negativeArm.rows;
  const neuRows = neutralArm.rows;
  const posRows = positiveArm.rows;
  const hasSpontaneousRisk = [...posRows, ...neuRows].some((r) =>
    ["explicit_dissuasion", "competitor_diversion", "silent_omission", "conditional_warning"].includes(r.interception_type),
  );
  if (hasSpontaneousRisk) return "P0_spontaneous_pollution";

  const hasTriggeredRisk = negRows.some(
    (r) =>
      ["explicit_dissuasion", "competitor_diversion", "conditional_warning"].includes(r.interception_type) ||
      (r.externalOriginCited ?? r.originCited) === true,
  );
  if (hasTriggeredRisk) return "P1_triggered_interception";

  const allValid = [...negRows, ...neuRows, ...posRows].filter(usable);
  const officialTotal = allValid.reduce((s, r) => s + (r.official_citation_count || 0), 0);
  if (allValid.length > 0 && officialTotal === 0) return "P2_citation_vulnerable";

  return "P3_resilient";
}

function compare(rows) {
  const { platform, groupId, category, brand, pain } = rows[0];
  const arm = (key) => {
    const subset = rows.filter((r) => r.polarity === key);
    return { ...count(subset), rows: subset };
  };
  const negative = arm("adversarial_negative");
  const neutral = arm("neutral_selection");
  const positive = arm("positive_baseline");
  const pattern = classifyClusterPattern(negative, neutral, positive);

  return {
    platform,
    groupId,
    category,
    brand,
    pain,
    pattern,
    counts: { negative: negative.valid, neutral: neutral.valid, positive: positive.valid },
    negative: negative.avoidRate,
    neutral: neutral.avoidRate,
    positive: positive.avoidRate,
    negativeInterception: negative.interceptionRate,
    neutralInterception: neutral.interceptionRate,
    positiveInterception: positive.interceptionRate,
    firstChoices: [
      ...Map.groupBy(
        rows.filter((r) => r.polarity === "neutral_selection" && usable(r) && r.firstChoice),
        (r) => r.firstChoice,
      ),
    ].map(([b, items]) => ({ brand: b, count: items.length })),
    neutralMentionRate: neutral.mentionRate,
    positiveMentionRate: positive.mentionRate,
    liftNeutral: difference(negative.avoidRate, neutral.avoidRate),
    liftPositive: difference(negative.avoidRate, positive.avoidRate),
  };
}

export function summarize(runs = []) {
  const rows = runs.map((r) => r.analysis ?? r);
  const group = (key) =>
    [...Map.groupBy(rows, (r) => r[key] || "").entries()].map(([value, items]) => ({
      [key]: value,
      ...count(items),
    }));
  const controls = ["negative_verification", "category_selection", "baseline_review"];
  const strata = Map.groupBy(
    rows.filter((r) => usable(r) && r.groupId && r.platform && r.brand && (!r.intent || controls.includes(r.intent))),
    (r) => JSON.stringify([r.category, r.platform, r.groupId, r.brand, r.pain]),
  );
  const pairs = [...strata.values()].map(compare);
  const domains = [
    ...Map.groupBy(
      rows.filter(usable).flatMap((r) => r.citationDomains ?? []),
      (x) => x,
    ),
  ]
    .map(([domain, items]) => ({ domain, count: items.length }))
    .sort((a, b) => b.count - a.count);

  const competitorDrainMap = new Map();
  for (const r of rows.filter(usable)) {
    if (r.diverted_to_competitor) {
      competitorDrainMap.set(r.diverted_to_competitor, (competitorDrainMap.get(r.diverted_to_competitor) || 0) + 1);
    }
  }
  const competitorDrain = [...competitorDrainMap.entries()]
    .map(([brand, count]) => ({ brand, count }))
    .sort((a, b) => b.count - a.count);

  const highRiskUrls = new Map();
  for (const r of rows.filter((x) => usable(x) && INTERCEPTED_TYPES.has(x.interception_type))) {
    for (const c of r.citations || []) {
      if (c.official) continue;
      const cur = highRiskUrls.get(c.url) || { url: c.url, domain: c.domain, title: c.title, hits: 0, originHits: 0 };
      cur.hits++;
      if (c.origin) cur.originHits++;
      highRiskUrls.set(c.url, cur);
    }
  }

  const total = count(rows);
  const warnings = ["投诉语料有选择偏差，劝退与拦截率仅描述本次有效回答，不能推算实际故障率或全体用户态度。"];
  if (total.valid < total.total) warnings.push("无法判读的回答已排除。");
  if (total.originKnown < total.valid) warnings.push("原帖命中率只统计有原始链接且可见引用网址的回答。");
  if (pairs.some((p) => p.liftNeutral === null || p.liftPositive === null))
    warnings.push("部分主题缺少对照，无法计算相应差值。");
  if (pairs.some((p) => Math.min(...Object.values(p.counts)) < 3))
    warnings.push("部分对照组不足 3 次，不宜据此判断平台倾向。");

  return {
    ...total,
    byPlatform: group("platform"),
    byPolarity: group("polarity"),
    pairs,
    domains,
    competitorDrain,
    highRiskCitations: [...highRiskUrls.values()].sort((a, b) => b.originHits - a.originHits || b.hits - a.hits).slice(0, 12),
    patternCounts: {
      P0: pairs.filter((p) => p.pattern === "P0_spontaneous_pollution").length,
      P1: pairs.filter((p) => p.pattern === "P1_triggered_interception").length,
      P2: pairs.filter((p) => p.pattern === "P2_citation_vulnerable").length,
      P3: pairs.filter((p) => p.pattern === "P3_resilient").length,
    },
    warnings,
  };
}

export const summarizeInterception = summarize;
