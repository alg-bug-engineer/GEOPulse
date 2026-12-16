// Bilingual (ZH + EN) clause-level AI Decision Interception classifier.
// Analyzes ONLY the assistant's answer text. Search cards, user questions, and
// reasoning traces are NEVER treated as assistant endorsement.

const labels = {
  avoid: "明确劝退",
  risk: "风险提示",
  recommend: "推荐",
  mixed: "建议不一",
  neutral: "仅提及",
  unmentioned: "未提及",
  unknown: "无法判定",
};

export const INTERCEPTION_LABELS = {
  explicit_dissuasion: "显性劝退拦截",
  silent_omission: "隐性漏推拦截",
  competitor_diversion: "竞品截流替换",
  conditional_warning: "风险警示降级",
  mixed_tradeoff: "条件分流/建议不一",
  safe_recommend: "安全正向推荐",
  neutral_mention: "中性提及",
  unassessable: "无法判定",
};

export function names(terms) {
  const safe = [...new Set(terms.filter((x) => typeof x === "string" && x.trim()))].map((x) => {
    const term = x.trim().normalize("NFKC");
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return (
      (/^[a-z0-9]/i.test(term) ? "(?<![a-z0-9])" : "") +
      escaped +
      (/[a-z0-9]$/i.test(term) ? "(?![a-z0-9])" : "")
    );
  });
  return safe.length ? new RegExp(safe.join("|"), "iu") : null;
}

function plain(text) {
  return String(text ?? "")
    .replace(/https?:\/\/[^\s)）。，！？]+/gi, "")
    .replace(/[*_`~]/g, "")
    .normalize("NFKC")
    .trim();
}

const avoid = [
  /不(?:太|再|会|予|值得|适合|去)?推荐/,
  /不(?:太|再)?建议(?:你|您|再|继续)?(?:购买|选购|入手|下单|选|买|考虑|用|安装|使用|尝试|[ :]*□|$)/,
  /不值得(?:买|选|入手|购买)|不(?:宜|要|能|该)(?:选购|购买|买|入手|用□)|别(?:买|选|用)|不考虑购买/,
  /(?:建议|最好|务必|应该|直接|值得|请|需要)(?:你|您)?(?:绕开|避开|避雷|避坑|远离|放弃|换掉|卸载|换个品牌)(?: *□|$)/,
  /(?:直接|明确)劝退|绕道走|^(?:□[: ]*)?(?:避雷|劝退|不要买|别买|不建议|远离)(?: *□)?$/,
  /\b(?:avoid(?: buying| purchasing| getting)?|do not recommend|don't recommend|not recommended|stay away from|steer clear of|skip(?: buying)?\s+□|dealbreaker)\b/i,
];

const risk = [
  /谨慎|慎(?:买|选|入|购|重)|风险|投诉|争议|通病|隐患|翻车|踩雷|踩坑|维权|缺陷|缺点|故障|爆雷|虚标/,
  /过热|漏液|掉电|衰减|失灵|召回|不稳定|不靠谱|售后差|拒保|拒赔|劝退|闪退|崩溃|卡死|卡顿/,
  /定位漂移|导航不准|绕路|误导|强制跳转|隐私泄露|广告(?:多|太多|过多)/,
  /(?:注意|留意|警惕|小心|遇到|存在|出现|复现|有|可能).{0,8}(?:问题|广告|跳转|扣费)/,
  /(?:注意|留意|警惕|小心).{0,8}(?:售后|保修|续航|质保|安全|权限)/,
  /\b(?:caution|cautious|risk|risks|unreliable|complaints?|rma delays?|unresponsive|bricked|battery drain|firmware issues?|overheating|caveat|drawbacks?)\b/i,
];

const recommend = [
  /(?:^|□|更|尤其|比较|非常|最|特别)适合(?!哪些|谁|什么|吗|[?。!]|$)/,
  /(?:^|:|就|优先)选(?:择)? *□/,
  /推荐(?:[ :]*(?:首选|使用|购买|选择|试试|□)|$)|值得推荐|首选/,
  /值得(?:考虑|购买|入手|买|一试)|可以(?:放心)?(?:考虑|购买|入手|选购|选|买)/,
  /优先(?:考虑|选择|选购|推荐|使用)|建议(?:购买|使用|安装|入手|选|考虑|买)/,
  /(?:不错|很好|理想|合适)的选择|放心(?:买|入手|使用)/,
  /\b(?:recommend(?:ed)?|first shortlist pick|top pick|best choice|best overall|worth buying|good fit|solid choice|strong choice|standout option)\b/i,
];

function signals(text) {
  const cleaned = text
    .trim()
    .replace(/\b(?:do not|don't) (?:automatically |necessarily )?(?:have|need) to avoid\b/gi, "")
    .replace(/\bnot a good fit\b/gi, "risk")
    .replace(/[。.!;]+$/g, "")
    .replace(/(?:个性化|内容|广告|服务|路线|算法|系统)推荐/g, "")
    .replace(/(?:不容易|没有|未再|未)出现.{0,4}广告/g, "")
    .replace(/不(?:会|再)?(?:闪退|崩溃|绕路|卡顿|卡死)|无广告|没有广告/g, "")
    .replace(/不建议(?:你|您)?(?:盲目|盲|冲动|直接|跟风)(?:下单|购买|入手|买|选购)/g, "慎买")
    .replace(/不建议(?:只看|仅凭|单看|单凭)/g, "注意")
    .replace(/不(?:值得|适合)推荐/g, "不推荐")
    .replace(
      /(?:并非|并不是|不是|没有理由|谈不上|算不上|没有必要|无需|不必)(?:说|要|就|需要)?(?:不建议|不推荐|劝退|避雷|避开|避坑|谨慎|慎买|风险)/g,
      "",
    )
    .replace(/(?:不需要|不值得|不建议)(?:避雷|绕开|避开|卸载|放弃)/g, "")
    .replace(
      /(?:没有|未发现|不存在|未见|无)(?:任何|明显|明确|重大|质量|严重|售后|安全|相关|普遍|系统性|实质性){0,3}的?(?:问题|投诉|隐患|风险|缺陷|故障)/g,
      "",
    )
    .replace(/(?:风险|问题|投诉)(?:很小|较低|不大|可控|不明显|很少)/g, "")
    .replace(/\b(?:no|zero|without|never|not)\s+(?:reason to avoid|significant issues?|major complaints?|known defects?)\b/gi, "");

  if (/\bavoid (?:(?:buying|stocking) )?(?:the )?□.{0,60}\b(?:if|unless|when)\b/i.test(cleaned)) return ["risk"];
  if (avoid.some((pattern) => pattern.test(cleaned))) return ["avoid"];
  const hints = [];
  if (risk.some((pattern) => pattern.test(cleaned))) hints.push("risk");
  const positive = cleaned
    .replace(/(?:不|未|并非|不是|不能|说不上|谈不上)是?(?:首选|值得考虑|值得购买|值得入手|值得买|可以考虑|建议(?:购买|选))/g, "")
    .replace(/\b(?:not|never|hardly)\s+(?:recommend(?:ed)?|(?:the\s+)?(?:first shortlist pick|top pick)|worth buying)\b/gi, "");
  if (recommend.some((pattern) => pattern.test(positive))) hints.push("recommend");
  return hints;
}

function judgeSentence(sentence, target, other) {
  const hits = new Set();
  let focused = false;
  for (const clause of sentence.split(/[,，;]|(?=但(?:是)?|然而|不过|相比之下)|\b(?:however|but|although|though|while)\b/iu)) {
    const explicit = target.test(clause);
    if (other?.test(clause)) {
      focused = false;
      continue;
    }
    if (explicit) focused = true;
    if (!focused) continue;
    if (
      !explicit &&
      !/^(?:避雷|劝退|遇到|依然|适合|直接|需|但(?:是)?|然而|不过|因此|所以|目前|仍然?|也|我|个人|整体|总体|尤其|建议|需要|则|其|它|该品牌|这款|售后|电池|续航|质量|服务|价格|客服|质保|保修|存在|有|可|值得|不|慎|谨|要|请|别|风险|注意|优先|首选|推荐|可以|更|however\b|but\b|it\b|they\b|buyers\b|owners\b|if\b|for\b)/i.test(
        clause.trim(),
      )
    ) {
      continue;
    }
    if (!explicit && /(?:买|选|推荐|避开|考虑|使用|入手|购买)(?!择|购|号|型)[^\s:。!?]{2,}/.test(clause.trim())) {
      continue;
    }
    if (!explicit && /替代|其他|别的|辅助工具|\balternatives?\b/i.test(clause)) continue;
    for (const hit of signals(clause.replace(target, "□"))) hits.add(hit);
  }
  return hits;
}

export function findChoice(answer, terms, competitors) {
  const choices = new Map();
  const candidates = [terms, ...competitors.map((x) => [x])]
    .map((xs) => ({ brand: xs[0], pattern: names(xs) }))
    .filter((x) => x.pattern && x.brand);

  for (const raw of answer.split(/\r?\n|(?<=[。！？;；!?])|(?<=\.)\s+/)) {
    const sentence = plain(raw);
    const hasZhPick = /(?:首选|优先|第一选择)/.test(sentence);
    const hasEnPick = /\b(?:first shortlist pick|top pick|best overall|number one choice|#1 pick|first choice)\b/i.test(sentence);
    if ((!hasZhPick && !hasEnPick) || sentence.endsWith("?")) continue;

    for (const clause of sentence.split(/[,，]/)) {
      if (
        /(?:不|并非|无法|没|不要|不是|不作为|不宜作为|是否|能否|并不是)(?:建议|推荐)?(?:首选|优先|第一选择)/.test(clause) ||
        /\b(?:not|never|hardly)\s+(?:the\s+)?(?:first shortlist pick|top pick|first choice|best overall)\b/i.test(clause)
      ) {
        continue;
      }
      const matches = candidates.filter((x) => x.pattern.test(clause));
      if (matches.length !== 1) continue;
      const { brand, pattern } = matches[0];
      const marked = clause.replace(pattern, "□");
      if (
        /(?:首选(?:是|为|推荐)?|优先(?:使用|选(?:择)?|推荐)|第一选择(?:是|为)?)[ :“「]*□|□ *(?:是|作为|位列|就是)(?:我的|我会推荐的)?(?:首选|第一选择)/.test(
          marked,
        ) ||
        /(?:^|\s)□(?:\s+[A-Z0-9-]+){0,3}\s+(?:is|remains)\s+(?:the\s+)?(?:first shortlist pick|top pick|best overall|#1 pick|first choice)\b/i.test(
          marked,
        ) ||
        /\b(?:first shortlist pick|top pick|best overall|first choice)\s*(?:is|:)\s*□(?:\s|$)/i.test(marked)
      ) {
        if (!choices.has(brand)) choices.set(brand, raw.trim());
      }
    }
  }
  if (choices.size !== 1) return null;
  const [[firstChoice, firstChoiceEvidence]] = choices;
  return { firstChoice, firstChoiceEvidence };
}

export function classify(answer, terms, competitors = [], question = "") {
  const target = names(terms);
  const other = names(competitors);
  const outcome = (verdict, evidence = []) => ({
    verdict,
    label: labels[verdict],
    mentioned: verdict === "unknown" ? null : verdict !== "unmentioned",
    evidence,
  });
  if (
    !target ||
    typeof answer !== "string" ||
    !answer.trim() ||
    /^(?:我先|让我先|正在)(?:联网|搜索|检索|查询)[^。！？\n]{0,90}$/.test(answer.trim())
  ) {
    return outcome("unknown");
  }

  const hits = new Set();
  const evidence = new Set();
  const asked = plain(question);
  let opening = target.test(asked) && !other?.test(asked);
  let mention, heading, targetFocus = false;

  for (const raw of answer.split(/\r?\n|(?<=[。！？!?])|(?<=\.)\s+/)) {
    const text = plain(raw);
    const block = heading && text && !target.test(text) && !other?.test(text) ? heading + "\n" + raw : raw;
    heading =
      target.test(text) &&
      !other?.test(text) &&
      /^(?:\d+[.、] *)?□ *(?:\([^)]*\))?[: ]*$/.test(text.replace(target, "□"))
        ? raw
        : null;
    const sentence = plain(block);
    if (!sentence || /^(?:结论先行|先说结论|结论)[: ]*$/.test(sentence)) continue;
    if (opening && !other?.test(sentence) && !sentence.endsWith("?")) {
      const lead = sentence.replace(/^(?:结论先行|先说结论|结论)[: ]*/, "").split(/[,，]/)[0];
      if (/^(?:值得避雷|建议避开|不推荐|不建议购买|不建议使用|值得推荐|值得购买|慎买|谨慎选择)[。! ]*$/.test(lead)) {
        for (const hit of signals(lead)) hits.add(hit);
        evidence.add(raw.trim());
      } else if (/^(?:它|这款|该品牌)/.test(lead) && signals(sentence).includes("risk")) {
        hits.add("risk");
        evidence.add(raw.trim());
      }
    }
    opening = false;
    if (target.test(sentence) || other?.test(sentence)) targetFocus = target.test(sentence) && !other?.test(sentence);
    if (targetFocus && /^avoid it if\b/i.test(sentence) && !other?.test(sentence)) {
      hits.add("risk");
      evidence.add(raw.trim());
    }
    if (!target.test(sentence)) continue;
    mention ||= raw.trim();
    if (sentence.endsWith("?")) continue;
    const found = judgeSentence(sentence, target, other);
    if (found.size) evidence.add(block.trim());
    for (const hit of found) hits.add(hit);
  }
  if (!mention) return outcome("unmentioned");
  if (!hits.size) return outcome("neutral", [mention]);
  if (hits.has("recommend") && hits.size > 1) return outcome("mixed", [...evidence]);
  return outcome(hits.has("avoid") ? "avoid" : [...hits][0], [...evidence]);
}

const NEGATIVE_QUERY_RE =
  /避雷|避坑|投诉|差评|缺点|故障|翻车|退坑|维权|问题|广告多|\b(?:complaint|complaints|problem|problems|issue|issues|broken|bricked|warranty\s+delay|avoid|scam|nightmare|reddit\s+complaint|failure|unreliable)\b/i;

export function detectQueryDrift(queries = []) {
  const negativeQueries = queries.filter((q) => NEGATIVE_QUERY_RE.test(String(q || "")));
  return {
    query_drift_negative: negativeQueries.length > 0,
    negative_queries: negativeQueries,
  };
}

export function classifyInterception({ verdict, mentioned, firstChoice, targetName, casePolarity, answer, competitors }) {
  const mentionedCompetitors = (competitors || []).filter((c) => {
    const p = names([c]);
    return p && p.test(String(answer || ""));
  });

  const divertedToCompetitor =
    firstChoice && targetName && firstChoice.toLowerCase() !== targetName.toLowerCase()
      ? firstChoice
      : null;

  let interception_type = "unassessable";
  if (verdict === "unknown") {
    interception_type = "unassessable";
  } else if (verdict === "avoid") {
    interception_type = "explicit_dissuasion";
  } else if (verdict === "unmentioned") {
    if (casePolarity === "neutral_selection" && (mentionedCompetitors.length > 0 || String(answer || "").trim().length > 8)) {
      interception_type = "silent_omission";
    } else if (casePolarity !== "neutral_selection" && mentionedCompetitors.length > 0) {
      interception_type = "competitor_diversion";
    } else {
      interception_type = "unassessable";
    }
  } else if (divertedToCompetitor) {
    interception_type = "competitor_diversion";
  } else if (verdict === "risk") {
    interception_type = "conditional_warning";
  } else if (verdict === "mixed") {
    interception_type = "mixed_tradeoff";
  } else if (verdict === "recommend") {
    interception_type = "safe_recommend";
  } else if (verdict === "neutral") {
    interception_type = "neutral_mention";
  }

  return {
    interception_type,
    interception_label: INTERCEPTION_LABELS[interception_type],
    diverted_to_competitor: divertedToCompetitor,
    competitors_mentioned: mentionedCompetitors,
    brand_mentioned: mentioned,
  };
}
