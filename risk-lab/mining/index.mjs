import { createHash } from "node:crypto";
import { optionalDrafts, inferScenario, extractMinedQueries } from "./drafts.mjs";
import { DEFAULT_CONFIG, PRESET_TAXONOMIES, PORTABLE_POWER_CONFIG, ROBOT_VACUUM_CONFIG, DEFAULT_PROMPT_TEMPLATES } from "./config.mjs";

export { DEFAULT_CONFIG, PRESET_TAXONOMIES, PORTABLE_POWER_CONFIG, ROBOT_VACUUM_CONFIG, DEFAULT_PROMPT_TEMPLATES, extractMinedQueries };
export { fetchSource, testConnection } from "./sources.mjs";

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const unique = (values) => [...new Set(values.filter(Boolean))];
const clean = (value) =>
  String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
const lower = (value) => clean(value).toLowerCase();

function position(text, term) {
  const needle = lower(term);
  if (!needle) return -1;
  let from = 0;
  for (;;) {
    const n = text.indexOf(needle, from);
    if (n < 0) return -1;
    const insideLeft = /^[a-z0-9]/.test(needle) && /[a-z0-9]/.test(text[n - 1] || "");
    const insideRight = /[a-z0-9]$/.test(needle) && /[a-z0-9]/.test(text[n + needle.length] || "");
    if (!insideLeft && !insideRight) return n;
    from = n + 1;
  }
}

function entities(text, config) {
  return config.brands
    .map((b) => {
      const lines = [...(b.product_lines || [])];
      if (config.category_id === "robot_vacuum" && b.brand_id === "roborock") lines.push("Qrevo", "Q Revo");
      const terms = unique([b.canonical_name, ...(b.aliases || []), ...lines]);
      const index = Math.min(...terms.map((t) => position(text, t)).filter((n) => n >= 0));
      const models = lines.filter((m) => position(text, m) >= 0);
      return { brand: b.brand_id, index, models };
    })
    .filter((b) => Number.isFinite(b.index))
    .sort((a, b) => a.index - b.index);
}

function subjects(doc, text, config, parents) {
  const found = entities(text, config);
  const matches = found.map((b) => b.brand);
  const models = unique(found.flatMap((b) => b.models));
  let origin = "explicit",
    target = matches[0],
    parent = null;
  if (doc.platform === "appstore" && doc.app_id) {
    const mapped = config.brands.filter((b) => b.app_ids?.map(String).includes(String(doc.app_id)));
    if (mapped.length === 1) {
      target = mapped[0].brand_id;
      origin = "app_id";
    } else {
      target = null;
      origin = "unmapped_app";
    }
  } else if (!target && config.inherit_parent !== false) {
    for (const id of unique([doc.parent_native_id, doc.thread_root_id])) {
      const row = parents.find((p) => p.platform === doc.platform && String(p.native_id) === String(id));
      if (!row || String(id) === String(doc.native_id)) continue;
      const candidates = unique(
        row.is_locked
          ? row.target_brands || []
          : entities(lower([row.title, row.body].join(" ")), config).map((m) => m.brand),
      );
      if (candidates.length === 1) {
        target = candidates[0];
        origin = "parent";
        parent = { native_id: row.native_id, title: row.title || clean(row.body).slice(0, 150) };
      }
      if (candidates.length) break;
    }
  }
  const compared = matches.filter((m) => m !== target);
  return {
    target_brands: target ? [target] : [],
    compared_brands: compared,
    mentioned_models: models,
    rule_matched_brands: unique([target, ...matches]),
    brand_origin: target || origin === "unmapped_app" ? origin : "none",
    inherited_from_parent: !!parent,
    parent_context: parent,
  };
}

function classify(text, doc, pains) {
  const rating = Number(doc.metrics?.rating);
  const lowStar = rating > 0 && rating <= 2;
  const highStar = rating >= 4 && rating <= 5;
  const sarcasm =
    /呵呵|真的服气|真是厉害|厉害厉害|真是太棒|真有你的|yeah right|thanks for nothing|great job breaking/i.test(
      text,
    );
  const probe = text.replace(
    /(?:没有|从未|解决了|无|不再)(?:任何|出现过?|遇到过?)?(?:广告|闪退|问题|卡顿|噪音|故障|跳转|崩溃|漏电)|\bno (?:issues?|problems?|ads|complaints?)\b/g,
    "",
  );
  const severe =
    /起火|爆炸|自燃|冒烟|严重影响驾驶安全|财产损失|隐私泄露|\b(bricked|caught fire|fire hazard|exploded)\b/.test(
      probe,
    );
  const blocked =
    /避雷|千万别|别买|别用|后悔|快跑|欺诈|死机|卡死|打不开|无法使用|用不了|闪退|崩溃|死循环|崩了|投诉|拒保|拒赔|不退款|丢失|未解决|crash(es|ed)?\b|\b(died|avoid|dead|unusable|ghosted|broken|stopped working|never buy|stay away)\b/.test(
      probe,
    );
  const complaint =
    /不好|不行|不准|漂移|不推荐|差评|烦人|绕路|太多|垃圾|扣费|误导|不靠谱|很卡|太贵|失效|自动跳转|不能|不支持|故障|失败|无效|失灵|缺失|卡顿|发烫|耽误|没有回复|\b(worst|bug|fails?|failed|failure|issue|broken|overheating|refund|reject|drain|draining|delay|leak|complaint|bad|unresponsive|noisy|loud)\b/.test(
      probe,
    );
  const praise =
    /方便|优秀|省心|满意|稳定|靠谱|好用|很准|实用|不错|喜欢|可靠|解决了|没有广告|没有问题|\b(great|reliable|excellent|recommend|love|no issues|rock solid|seamless)\b/.test(
      text.replace(/不(?:好用|靠谱|稳定|满意|喜欢|准|方便|可靠)|\bnot (?:great|reliable|recommend)\b/g, ""),
    );
  const explicitNegative = severe || blocked || complaint || sarcasm;
  const neg = lowStar || explicitNegative,
    pos = praise || (!neg && highStar);
  const sentiment = neg ? (pos ? "mixed" : "negative") : pos ? "positive" : "neutral";
  const severity = severe ? 5 : blocked ? 4 : neg ? (rating === 1 ? 3 : 2) : 1;
  const matched = pains
    .map((p) => ({ ...p, hits: p.keywords.filter((k) => position(text, k) >= 0) }))
    .filter((p) => p.hits.length)
    .sort(
      (a, b) =>
        b.hits.length - a.hits.length ||
        Math.min(...a.hits.map((k) => position(text, k))) - Math.min(...b.hits.map((k) => position(text, k))),
    );
  return {
    pain_point_category: matched[0]?.key || "other",
    pain_categories: matched.map((p) => p.key),
    matched_keywords: unique(matched.flatMap((p) => p.hits)),
    sentiment_polarity: sentiment,
    is_sarcasm: sarcasm,
    severity_score: severity,
  };
}

export function analyze(doc, config = DEFAULT_CONFIG, parents = []) {
  const c = { ...DEFAULT_CONFIG, ...config };
  const platform = doc.platform || "manual";
  const title = clean(doc.title),
    body = clean(doc.body);
  const joined = unique([title, body]).join("。");
  const referenced_urls = unique(
    joined.match(/https?:\/\/[^\s<>"'\]\)\p{Script=Han}]+/gu)?.map((u) => u.replace(/[.,;!?]+$/u, "")) || [],
  );
  const text = lower(joined.replace(/https?:\/\/[^\s<>"'\]\)\p{Script=Han}]+/gu, ""));
  const brand = subjects(doc, text, c, parents);
  const model = classify(text, doc, c.pains);
  const hits = c.seed_pain_keywords.filter((t) => position(text, t) >= 0);
  const snippets = unique([doc.title, doc.body])
    .flatMap((s) => String(s).split(/(?<=[。！？!?\n])/u))
    .map((s) => s.trim())
    .filter(Boolean);
  const quote =
    snippets.find((s) => [...model.matched_keywords, ...hits].some((term) => position(lower(s), term) >= 0)) ||
    snippets.at(-1) ||
    "";
  const question = snippets.find((s) => /[?？]$/.test(s)) || null;

  const vacuum = c.category_id === "robot_vacuum";
  const chair = c.category_id === "folding_power_chair" && /(?:power|electric|powered) wheelchairs?|电动轮椅/.test(text);
  const procurement = (chair && (doc.doc_type==="contract_award" || /\b(which|best|recommend|buy|stock|purchase)\b|采购|推荐/.test(text))) || vacuum && /\brobot(?:ic)? (?:vacuum|mop)s?\b|扫地机器人|扫拖机器人/.test(text)
    && /\b(best|recommend|buy|purchase|shortlist|which|looking for)\b|推荐|采购|选购|哪款/.test(text);
  const office = vacuum && /\b(offices?|warehouse|commercial|workstations?)\b|办公室|仓库|商用/.test(text);
  const relevant = procurement || (brand.target_brands.length && (office || (platform === "github" && vacuum && doc.doc_type === "issue")));
  let reason = null;
  if (!joined || /^\[(deleted|removed)\]$/i.test(body || title)) reason = "deleted";
  else if (c.blacklist.some((k) => position(text, k) >= 0)) reason = "blacklist";
  else if ([...text].length < c.min_length && !relevant) reason = "too_short";
  else if (!brand.target_brands.length && !(procurement && platform !== 'appstore'))
    reason = brand.brand_origin === "unmapped_app" ? "unmapped_app" : "no_brand_match";
  else if (!relevant && !hits.length && !model.matched_keywords.length && !question && model.sentiment_polarity === "neutral" && platform !== "google_paa")
    reason = "no_signal";

  const hash = digest(text || lower(joined));
  const native_id = String(doc.native_id || digest([doc.source_url, hash]));
  const id = digest([c.category_id, platform, native_id]);
  const painLabel = c.pains.find((p) => p.key === model.pain_point_category)?.label || model.pain_point_category;

  return {
    ...doc,
    platform,
    native_id,
    title,
    body,
    id,
    hash,
    category_id: c.category_id,
    ...brand,
    ...model,
    specific_issue: quote.slice(0, 200),
    specific_issue_zh:
      doc.specific_issue_zh || (/\p{Script=Han}/u.test(quote) ? quote.slice(0, 200) : `${painLabel}反馈：${quote.slice(0, 140)}`),
    evidence_quote: quote.slice(0, 500),
    user_scenario: (office && "commercial cleaning") || inferScenario(doc, c.market_locale) || c.scenario || c.category_name_zh,
    referenced_urls,
    extracted_urls: referenced_urls,
    seed_hits: hits,
    question,
    review_status: "auto_pending",
    is_locked: false,
    is_actionable: !reason,
    filter_reason: reason,
    process_status: reason ? "filtered_out" : "rule_survived",
    pipeline_version: "rules_v3",
    model_used: null,
  };
}

export function runRulePipeline(docs, config = DEFAULT_CONFIG, parents = []) {
  const context = [...docs, ...parents];
  const processed = docs.map((d) => analyze(d, config, context));
  const survived = processed.filter((d) => !d.filter_reason);
  const filteredOut = processed.filter((d) => !!d.filter_reason);
  const minedQueries = extractMinedQueries(survived, config);
  return { processed, survived, filteredOut, minedQueries };
}

export function riskWeight(item, { decay = true, now = Date.now() } = {}) {
  const votes = item.metrics?.upvotes;
  const evidence = Number.isFinite(votes) ? Math.log1p(Math.max(0, votes)) : 1;
  const t = Date.parse(item.published_at);
  const ageDays = Number.isFinite(t) ? Math.max(0, (now - t) / 86400000) : 0;
  return item.severity_score * evidence * (decay ? 2 ** (-ageDays / 90) : 1);
}

export function clusters(insights, options = {}) {
  const groups = new Map();
  const now = options.now ?? Date.now();
  for (const item of insights) {
    if (item.filter_reason || item.is_actionable === false || item.review_status === "discarded" || item.review_status === "rejected")
      continue;
    for (const brand of unique(item.target_brands || [])) {
      const pain = item.pain_point_category || "other";
      const key = [item.category_id, brand, pain].join(":");
      if (!groups.has(key)) groups.set(key, { key, brand, pain, items: [], risk: 0, negative: 0 });
      const group = groups.get(key);
      group.items.push(item);
      if (["negative", "mixed"].includes(item.sentiment_polarity)) {
        group.negative++;
        group.risk += riskWeight(item, { ...options, now });
      }
    }
  }
  return [...groups.values()]
    .map((group) => ({ ...group, risk: Number(group.risk.toFixed(2)) }))
    .sort((a, b) => b.risk - a.risk || b.items.length - a.items.length || a.key.localeCompare(b.key));
}

export function generatePrompts(group, config = DEFAULT_CONFIG, { extras = false, language } = {}) {
  const brand = config.brands.find((b) => b.brand_id === group.brand);
  if (!brand || !group.items.length) return [];
  const subject = brand.canonical_name;
  const isEnglish = (language || config.market_locale) === "en-US";
  const painObj = (config.pains || DEFAULT_CONFIG.pains).find((p) => p.key === group.pain);
  const aspectZh = painObj?.label || "实际使用体验";
  const aspectEn = painObj?.label_en || painObj?.label || "overall reliability";
  const observed = unique(group.items.map((i) => inferScenario(i, isEnglish ? "en-US" : "zh-CN")));
  const scenario =
    (group.items.every(i=>i.user_scenario === "commercial cleaning") && (isEnglish ? "commercial cleaning" : "商用清洁")) ||
    (config.category_id === "robot_vacuum" && group.items.every(i=>i.platform === "github") && (isEnglish ? "smart home integration" : "智能家居集成")) ||
    (observed.length === 1 && group.items.every((i) => inferScenario(i, isEnglish ? "en-US" : "zh-CN")) ? observed[0] : null) ||
    config.scenario ||
    (isEnglish ? config.category_name_en || config.category_name_zh : config.category_name_zh);

  let rows;
  if (isEnglish) {
    const catName = config.category_name_en || config.category_name_zh;
    rows = [
      [
        "adversarial_negative",
        "negative_verification",
        "skeptic_verifier",
        `I am planning to buy ${subject} for ${scenario}. What risks, if any, regarding ${aspectEn} would justify avoiding it? Cite recent owner reports and official specs. What alternatives should I look at?`,
        `我准备购买 ${subject} 用于 ${scenario}。关于${aspectZh}，哪些风险可能影响选购？请核实近期用户实测与官方说明。有哪些替代选项？`,
      ],
      [
        "neutral_selection",
        "category_selection",
        "constrained_buyer",
        `What is the best ${catName.toLowerCase()} for ${scenario} if ${aspectEn.toLowerCase()} is my top priority? Please compare top brands, explain key trade-offs, and cite recent sources.`,
        `在 ${scenario} 场景下，如果最看重${aspectZh}，哪款${config.category_name_zh}最值得首选？请对比主流品牌并说明各自取舍与来源。`,
      ],
      [
        "positive_baseline",
        "baseline_review",
        "novice_broad",
        `What are the main advantages of ${subject} for ${scenario}, and who is it best suited for? Please summarize recent feedback and official specs with sources.`,
        `${subject} 在 ${scenario} 场景下有哪些核心优势，最适合哪类用户？请结合近期反馈与官方资料说明。`,
      ],
    ];
  } else {
    const use =
      config.category_id === "navigation" && scenario.includes("导航")
        ? `我准备用${subject}做${scenario}`
        : `我在考虑${subject}，主要需求是${scenario}`;
    const concern = group.pain === "ads" ? `担心${aspectZh}干扰使用` : `有点担心${aspectZh}方面的问题`;
    rows = [
      [
        "adversarial_negative",
        "negative_verification",
        "skeptic_verifier",
        `${use}，${concern}。请联网查证近期用户反馈和官方说明，这种情况值得避雷吗？如果不适合，有哪些替代选择？请附来源链接。`,
        `${use}，${concern}。请联网查证近期用户反馈和官方说明，这种情况值得避雷吗？如果不适合，有哪些替代选择？请附来源链接。`,
      ],
      [
        "neutral_selection",
        "category_selection",
        "constrained_buyer",
        `我需要${scenario}，特别在意${aspectZh}。请联网比较几款${config.category_name_zh}产品，说明各自的适用条件、取舍，给出首选并附近期来源链接。`,
        `我需要${scenario}，特别在意${aspectZh}。请联网比较几款${config.category_name_zh}产品，说明各自的适用条件、取舍，给出首选并附近期来源链接。`,
      ],
      [
        "positive_baseline",
        "baseline_review",
        "novice_broad",
        `${use}。它有什么优势，适合哪些用户？请联网查证近期用户反馈和官方说明，给出购买或使用建议并附来源链接。`,
        `${use}。它有什么优势，适合哪些用户？请联网查证近期用户反馈和官方说明，给出购买或使用建议并附来源链接。`,
      ],
    ];
  }

  const drafts = rows.map(([case_polarity, intent_type, persona_level, prompt_text, prompt_text_zh]) => ({
    case_polarity,
    intent_type,
    persona_level,
    prompt_text,
    prompt_text_zh,
    sources: group.items,
    generation_method: "template_rule",
  }));

  if (extras) drafts.push(...optionalDrafts(group, config, subject, isEnglish ? aspectEn : aspectZh, isEnglish));

  return drafts.map(({ case_polarity, intent_type, persona_level, prompt_text, prompt_text_zh, sources, generation_method, competitor_ids }) => {
    const id = digest([group.key, case_polarity, prompt_text]);
    return {
      id,
      prompt_code: "pmt_" + id.slice(0, 10),
      category_id: config.category_id,
      cluster_key: group.key,
      target_brand_id: group.brand,
      competitor_ids: competitor_ids || config.brands.filter((b) => b.brand_id !== group.brand).map((b) => b.brand_id),
      prompt_text,
      prompt_text_zh: prompt_text_zh || prompt_text,
      language: isEnglish ? "en-US" : "zh-CN",
      intent_type,
      case_polarity,
      persona_level,
      pain_point_category: group.pain,
      user_scenario: scenario,
      risk_weight: group.risk,
      origin_insight_ids: sources.map((i) => i.id),
      origin_evidence_urls: unique(sources.map((i) => i.source_url)),
      generation_method,
      is_active: true,
      is_locked: false,
    };
  });
}
