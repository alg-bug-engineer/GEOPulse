/**
 * 问答四维指标判读与汇总口径
 * 四维：自然提及(mentioned)、实际推荐(recommended)、品牌误判(misidentified)、信源引用(citedBrand)
 */

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isProgressOnly(text) {
  const value = String(text || '').trim();
  return value.length < 100 && /^(我先|让我先|我来先|正在)(联网|查询|核对|搜索|检索|查一查|查一下)/.test(value) &&
    !/[。！？][^\s]/.test(value);
}

export function identityConflict(text, project) {
  const lead = String(text || '').slice(0, 260).toLowerCase();
  const brand = String(project?.name || '').trim().toLowerCase();
  if (!brand || !lead.includes(brand)) return false;
  return lead.replace(/\s+/g, '').includes('不是' + brand.replace(/\s+/g, '')) && /主流叫|应该是|你说的|可能是/.test(lead) ||
    /找不到|没有找到|未找到|查不到|搜不到/.test(lead) && /名称高度相似|名字接近|可能指的是|你可能想问/.test(lead);
}

export function heuristicEvaluateAnswer(answerMarkdown, project, citations = []) {
  const text = String(answerMarkdown || '');
  const lower = text.toLowerCase();

  const brandTerms = [project?.name, ...(project?.aliases || [])].filter(Boolean);
  const misTerms = (project?.misAliases || project?.misAlias || []).filter(Boolean);
  const competitors = (project?.competitors || []).filter(Boolean);
  const ownedDomains = (project?.ownedDomains || []).map((d) => String(d).toLowerCase());

  // 1. 检查品牌与别名提及位置
  let brandIndex = -1;
  for (const term of brandTerms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx !== -1 && (brandIndex === -1 || idx < brandIndex)) {
      brandIndex = idx;
    }
  }
  const mentioned = brandIndex !== -1;

  // 2. 检查易混淆实体误判
  const misMatches = misTerms.filter((t) => lower.includes(t.toLowerCase()));
  const misidentified = misMatches.length > 0 || identityConflict(text, project);

  // 3. 竞品检测与排序位次计算
  const competitorsFound = [];
  const beforeCompetitors = [];
  for (const comp of competitors) {
    const idx = lower.indexOf(comp.toLowerCase());
    if (idx !== -1) {
      competitorsFound.push(comp);
      if (mentioned && idx < brandIndex) {
        beforeCompetitors.push(comp);
      }
    }
  }

  // 检查列表编号位置（如 "1. **品牌**"）
  let explicitRank = 0;
  if (mentioned && !misidentified) {
    for (const term of brandTerms) {
      const m = text.match(new RegExp(`(?:^|\\n|[:：])\\s*(\\d+)[.、)]\\s*\\*{0,2}[^\\n]{0,20}${escapeRegExp(term)}`, 'i'));
      if (m) {
        explicitRank = Number(m[1]) || 0;
        break;
      }
    }
  }

  const negWords = ['不推荐', '谨慎', '避坑', '质量差', '并非', '误判', '混淆', '投诉', '不建议'];
  const ctxSlice = mentioned
    ? lower.slice(Math.max(0, brandIndex - 60), Math.min(lower.length, brandIndex + 160))
    : '';
  const hasNeg = negWords.some((w) => ctxSlice.includes(w)) ||
    /找不到|未找到|无法确认|不靠谱|无法核实|没有可靠|无法判断|不能推荐/.test(ctxSlice);
  const hasPos = brandTerms.some(term => {
    const escaped = escapeRegExp(term);
    return new RegExp('(?:推荐|首选|优先考虑|值得试用|建议选择|recommend)[:： *]*' + escaped +
      '|' + escaped + '[^。！？\\n]{0,18}(?:值得推荐|值得一试|是首选|是不错的选择)', 'i').test(ctxSlice);
  });

  const recommended = Boolean(
    mentioned && !misidentified && !hasNeg && (hasPos || (explicitRank > 0 && /推荐|首选|优选|recommend/i.test(ctxSlice)))
  );
  const recommendRank = recommended
    ? explicitRank || beforeCompetitors.length + 1
    : mentioned && !misidentified
    ? explicitRank || beforeCompetitors.length + 1
    : 0;

  // 4. 信源引用判断（命中官网或引用页面标题包含品牌）
  const citedBrand = (citations || []).some((c) => {
    if (c.citeType === 'retrieved_only') return false;
    const dom = String(c.domain || '').toLowerCase();
    const title = String(c.title || '').toLowerCase();
    const isOwned = ownedDomains.some((od) => dom === od || dom.endsWith('.' + od));
    const titleMentions = brandTerms.some((t) => title.includes(t.toLowerCase()));
    return isOwned || titleMentions;
  });

  // 5. 失分归因与标签提取
  let lossReason = '';
  if (misidentified) {
    lossReason = !misMatches.length ? '回答质疑品牌身份并转向相似名称，请核对原文与官网。' : `实体混淆：回答出现混淆词「${misMatches[0]}」，需在第三方社区与官网强化主体消歧`;
  } else if (!mentioned) {
    const topCitedDomains = [...new Set((citations || []).filter(c => c.citeType !== 'retrieved_only').map((c) => c.channelCategory || c.domain).filter(Boolean))].slice(0, 2);
    lossReason = topCitedDomains.length
      ? `模型主要参考了 ${topCitedDomains.join('与')} 的内容，本品牌在相关渠道缺少有效覆盖`
      : `回答未提及 ${project?.name || '本品牌'}，主要推荐了 ${competitorsFound.join('、') || '竞品'}`;
  } else if (!recommended) {
    lossReason = `虽被提及（第${recommendRank}位）但未获核心推荐，缺少结构化参数对比与第三方背书`;
  }

  const positiveTags = [];
  const negativeTags = [];
  if (recommended) positiveTags.push(`获第 ${recommendRank} 位推荐`);
  if (citedBrand) positiveTags.push('品牌或正面信源被引用');
  if (misidentified) negativeTags.push(`混淆为 ${misMatches.join(' / ')}`);
  if (!mentioned) negativeTags.push('当前测试问题未曝光');

  return {
    mentioned,
    recommended,
    misidentified,
    citedBrand,
    recommendRank,
    competitorsFound,
    lossReason,
    entityTags: { positive: positiveTags, negative: negativeTags },
    evaluatedBy: 'heuristic'
  };
}

export function computeOverviewMetrics(conversations = []) {
  const all = Array.isArray(conversations) ? conversations : [];
  const valid = all.filter((c) => !c.status || c.status === 'success');
  const failedCount = all.length - valid.length;
  const total = valid.length;
  const denom = total || 1;
  const mentionedCount = valid.filter((c) => c.mentioned && !c.misidentified).length;
  const recommendedCount = valid.filter((c) => c.recommended && !c.misidentified).length;
  const misidCount = valid.filter((c) => c.misidentified).length;
  const citedCount = valid.filter((c) => c.citedBrand).length;
  const lossCount = valid.filter((c) => !c.recommended || c.misidentified).length;
  const pct = (n) => (total === 0 ? '0.0%' : `${((n / denom) * 100).toFixed(1)}%`);

  return {
    total,
    failedCount,
    mentionedCount,
    recommendedCount,
    misidCount,
    citedCount,
    lossCount,
    mentionRate: pct(mentionedCount),
    recommendRate: pct(recommendedCount),
    misidRate: pct(misidCount),
    citeRate: pct(citedCount)
  };
}
