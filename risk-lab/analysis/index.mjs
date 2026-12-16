import { classify, findChoice } from './verdict.mjs'

const list = (x) => (Array.isArray(x) ? x : [])
const strings = (x) => list(x).filter((v) => typeof v === 'string' && v.trim())
const unique = (x) => [...new Set(x)]
const ratio = (x, n) => (n ? x / n : null)

// Keep article identifiers, comment fragments and all non-tracking query
// parameters. Two complaints can share the same domain, path and query.
function page(url) {
  try {
    const u = new URL(url)
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) return
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_.*|gclid|fbclid|spm)$/i.test(key)) u.searchParams.delete(key)
    }
    u.searchParams.sort()
    const domain = u.hostname.replace(/^www\./, '')
    return {
      domain,
      key: domain + (u.port ? ':' + u.port : '') + u.pathname.replace(/\/$/, '') + u.search + u.hash,
    }
  } catch {
    return
  }
}

function annotate(items, originals, officialHosts) {
  const rows = []
  const seen = new Set()
  for (const [index, item] of items.entries()) {
    const url = typeof item === 'string' ? item : item?.url
    const source = page(url)
    if (!source || seen.has(source.key)) continue
    seen.add(source.key)
    const { domain, key } = source
    rows.push({
      url,
      domain,
      rank: item.rank ?? index + 1,
      title: item.title || domain,
      official: officialHosts.some((h) => domain === h || domain.endsWith('.' + h)),
      origin: originals.has(key),
    })
  }
  return rows
}

// If the platform shows no URLs we cannot infer that it searched or cited none.
// Unmatched counts mean "not seen among visible links", not proof of absence.
function matched(rows, originals) {
  if (!rows.length || !originals.size) return null
  return rows.some((x) => x.origin)
}

export function analyzeRun(capture = {}, prompt = {}, brand = prompt.brand) {
  const profile = typeof brand === 'string' ? { name: brand } : (brand ?? {})
  const name = profile.canonical_name || profile.name || prompt.target_brand || prompt.target_brand_id || ''
  const answer = capture.answer ?? capture.raw_answer_markdown
  const terms = [name, ...strings(profile.aliases), ...strings(profile.product_lines)]
  const competitors = strings(prompt.competitors)
  const result = classify(answer, terms, competitors, capture.prompt || prompt.prompt_text)
  const choice =
    answer &&
    prompt.case_polarity === 'neutral_selection' &&
    (!prompt.intent_type || prompt.intent_type === 'category_selection')
      ? findChoice(answer, terms, competitors)
      : null
  const originals = new Set(
    strings(prompt.origin_evidence_urls)
      .map((url) => page(url)?.key)
      .filter(Boolean),
  )
  const officialHosts = [
    ...strings(profile.official_domains),
    ...strings(profile.domains),
    ...strings(prompt.official_domains),
  ]
    .map((h) => page(h.includes('://') ? h : 'https://' + h)?.domain)
    .filter(Boolean)

  const queries = unique(strings(capture.queries).map((q) => q.trim()))
  const links = list(capture.citations ?? capture.cited_sources)
  const retrieved = links.filter((x) => x?.citeType === 'retrieved_only')
  const results = annotate([...list(capture.results), ...retrieved], originals, officialHosts)
  const citations = annotate(
    links.filter((x) => x?.citeType !== 'retrieved_only'),
    originals,
    officialHosts,
  )
  const warnings = [...strings(capture.warnings)]
  if (!name) warnings.push('缺少用于判读的目标品牌')
  if (result.verdict === 'unknown') warnings.push('无法判读，不纳入劝退率')
  if (result.verdict === 'mixed') warnings.push('推荐与风险或劝退信号并存，需核对适用条件')
  if (!queries.length) warnings.push('未捕获搜索词')
  if (!results.length) warnings.push('未捕获搜索网页')
  if (!citations.length) warnings.push('未捕获实际引用网页')
  if (!originals.size) warnings.push('缺少可比对的原始证据网址')
  return {
    method: 'zh-rules-v2',
    intent: prompt.intent_type,
    firstChoice: choice?.firstChoice ?? null,
    firstChoiceEvidence: choice?.firstChoiceEvidence ?? null,
    platform: capture.platform ?? capture.ai_platform,
    brand: name,
    pain: prompt.pain_point_category || '',
    polarity: prompt.case_polarity,
    groupId: prompt.cluster_key || '',
    category: prompt.category_id || '',
    ...result,
    queries,
    results,
    citations,
    citationDomains: unique(citations.map((x) => x.domain)),
    originCited: matched(citations, originals),
    originFound: matched(results, originals),
    warnings: unique(warnings),
  }
}

const usable = (r) => r && r.verdict !== 'unknown' && r.mentioned != null

function count(rows) {
  const valid = rows.filter(usable)
  const n = valid.length
  const verdict = (key) => valid.filter((r) => r.verdict === key).length
  const originKnown = valid.filter((r) => r.originCited != null).length
  const originCited = valid.filter((r) => r.originCited).length
  const mentioned = valid.filter((r) => r.mentioned).length
  const avoid = verdict('avoid')
  const recommend = verdict('recommend')
  return {
    total: rows.length,
    valid: n,
    avoid,
    risk: verdict('risk'),
    recommend,
    mixed: verdict('mixed'),
    neutral: verdict('neutral'),
    unmentioned: verdict('unmentioned'),
    mentioned,
    avoidRate: ratio(avoid, n),
    mentionRate: ratio(mentioned, n),
    recommendRate: ratio(recommend, n),
    originCited,
    originKnown,
    originRate: ratio(originCited, originKnown),
    withQueries: valid.filter((r) => r.queries?.length).length,
    withResults: valid.filter((r) => r.results?.length).length,
    withCitations: valid.filter((r) => r.citations?.length).length,
  }
}

const difference = (a, b) => (a == null || b == null ? null : a - b)
function compare(rows) {
  const { platform, groupId, category, brand, pain } = rows[0]
  const arm = (key) => count(rows.filter((r) => r.polarity === key))
  const negative = arm('adversarial_negative')
  const neutral = arm('neutral_selection')
  const positive = arm('positive_baseline')
  return {
    platform,
    groupId,
    category,
    brand,
    pain,
    counts: { negative: negative.valid, neutral: neutral.valid, positive: positive.valid },
    negative: negative.avoidRate,
    neutral: neutral.avoidRate,
    positive: positive.avoidRate,
    firstChoices: [
      ...Map.groupBy(
        rows.filter((r) => r.polarity === 'neutral_selection' && usable(r) && r.firstChoice),
        (r) => r.firstChoice,
      ),
    ].map(([brand, items]) => ({ brand, count: items.length })),
    neutralMentionRate: neutral.mentionRate,
    positiveMentionRate: positive.mentionRate,
    liftNeutral: difference(negative.avoidRate, neutral.avoidRate),
    liftPositive: difference(negative.avoidRate, positive.avoidRate),
  }
}

// One successful conversation is one observation. Only compare prompt arms
// within the same cluster and platform, never across categories or brands.
export function summarize(runs = []) {
  const rows = runs.map((r) => r.analysis ?? r)
  const group = (key) =>
    [...Map.groupBy(rows, (r) => r[key] || '').entries()].map(([value, items]) => ({
      [key]: value,
      ...count(items),
    }))
  const controls = ['negative_verification', 'category_selection', 'baseline_review']
  const strata = Map.groupBy(
    rows.filter((r) => r.groupId && r.platform && r.brand && (!r.intent || controls.includes(r.intent))),
    (r) => JSON.stringify([r.category, r.platform, r.groupId, r.brand, r.pain]),
  )
  const pairs = [...strata.values()].map(compare)
  const domains = [
    ...Map.groupBy(
      rows.filter(usable).flatMap((r) => r.citationDomains ?? []),
      (x) => x,
    ),
  ]
    .map(([domain, items]) => ({ domain, count: items.length }))
    .sort((a, b) => b.count - a.count)
  const total = count(rows)
  const warnings = ['投诉语料有选择偏差，劝退率仅描述本次有效回答，不能推算实际故障率或全体用户态度。']
  if (total.valid < total.total) warnings.push('无法判读的回答已排除。')
  if (total.originKnown < total.valid) warnings.push('原帖命中率只统计有原始链接且可见引用网址的回答。')
  if (pairs.some((p) => p.liftNeutral === null || p.liftPositive === null))
    warnings.push('部分主题缺少对照，无法计算相应差值。')
  if (pairs.some((p) => Math.min(...Object.values(p.counts)) < 3))
    warnings.push('部分对照组不足 3 次，不宜据此判断平台倾向。')
  return { ...total, byPlatform: group('platform'), byPolarity: group('polarity'), pairs, domains, warnings }
}
