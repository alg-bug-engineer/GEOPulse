// Compare public pages, ignoring tracking parameters and numeric footnote anchors.
export function pageKey(raw) {
  try {
    const u = new URL(raw)
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return ''
    const id =
      /(?:^|\.)((ies)?douyin\.com)$/.test(u.hostname) && u.pathname.match(/^\/(?:share\/)?video\/(\d+)\/?$/)
    if (id) return 'douyin.com/video/' + id[1]
    for (const k of [...u.searchParams.keys()])
      if (/^(utm_|gclid$|fbclid$|previous_page$)/i.test(k)) u.searchParams.delete(k)
    u.searchParams.sort()
    return (
      u.host.replace(/^www\./, '') +
      u.pathname.replace(/\/$/, '') +
      u.search +
      (/^#\d+$/.test(u.hash) ? '' : u.hash)
    )
  } catch {
    return ''
  }
}

export function readableTitle(title) {
  const text = String(title || '')
    .replace(/^[-•]\s+/, '')
    .trim()
  return text.length >= 5 && !/\.{3}$|…$/.test(text) && !/^(https?:|[\w.-]+\.[a-z]+$|[-\s\d.]+$)/i.test(text) ? text : ''
}

export function sourceRows(answers) {
  return answers.flatMap((answer) => {
    const pages = new Map()
    for (const c of answer.citations || []) {
      const key = pageKey(c.url)
      if (!key) continue
      const old = pages.get(key)
      const main = old?.citeType === 'cited' ? old : c
      pages.set(key, {
        ...main,
        key,
        answer,
        label: old?.label || readableTitle(c.title),
        brand: !!(old?.brand || c.mentionsBrand),
      })
    }
    return [...pages.values()]
  })
}

export function opportunities(answers) {
  const groups = new Map()
  for (const ref of sourceRows(answers)) {
    const channel = ref.channelCategory === '其他' ? ref.domain : ref.channelCategory
    const format = ref.contentFormat.startsWith('短视频')
      ? '短视频'
      : ref.contentFormat.includes('未确认')
        ? '形式待核实'
        : channel === '知乎'
          ? '问答图文'
          : '图文'
    const key = channel + ' · ' + format
    if (!groups.has(key)) groups.set(key, { key, channel, format, refs: [] })
    const explicit = ref.answer.promptText.toLowerCase().includes(channel.toLowerCase())
    groups.get(key).refs.push({ ...ref, explicit })
  }
  return [...groups.values()]
    .map((g) => {
      const cited = g.refs.filter((r) => r.citeType === 'cited')
      const own = cited.filter((r) => r.brand)
      const missing = cited.filter((r) => !r.brand && !own.some((o) => o.answer.id === r.answer.id))
      const prompts = (rows) => new Set(rows.map((r) => r.answer.promptText)).size
      const examples = [...g.refs].sort(
        (a, b) =>
          Number(b.citeType === 'cited') - Number(a.citeType === 'cited') ||
          Number(a.brand) - Number(b.brand) ||
          Number(a.explicit) - Number(b.explicit) ||
          Number(!!b.label) - Number(!!a.label),
      )
      return {
        ...g,
        cited: cited.length,
        own: own.length,
        unprompted: prompts(missing.filter((r) => !r.explicit)),
        missing: prompts(missing),
        examples,
      }
    })
    .sort(
      (a, b) =>
        b.unprompted - a.unprompted || b.missing - a.missing || b.cited - a.cited || b.refs.length - a.refs.length,
    )
}

// Only the last valid reply for each exact platform + question pair participates.
export function changes(now, then) {
  function index(rows) {
    const map = new Map()
    for (const a of rows) {
      const key = JSON.stringify([a.platform, a.promptText])
      if (!map.has(key) || a.capturedAt > map.get(key).capturedAt) map.set(key, a)
    }
    return map
  }
  const prior = index(then),
    pairs = [],
    events = []
  for (const [key, a] of index(now)) {
    const b = prior.get(key)
    if (!b) continue
    pairs.push({ a, b })
    const before = sourceRows([b]),
      after = sourceRows([a])
    for (const r of after) {
      const old = before.find((x) => x.key === r.key)
      if (r.citeType === 'cited' && old?.citeType !== 'cited')
        events.push({ type: old ? '检索转引用' : '新增引用', r, a, b })
      if (!old && r.citeType !== 'cited') events.push({ type: '新增仅检索', r, a, b })
    }
    for (const r of before)
      if (r.citeType === 'cited' && !after.some((x) => x.key === r.key && x.citeType === 'cited'))
        events.push({ type: '本轮未再引用', r, a, b })
  }
  return { pairs, events }
}

// Rank editable channels by distinct questions, never by raw link volume.
export function nextSteps(answers) {
  const rows=opportunities(answers)
  const options=rows.filter(g=>['知乎','抖音','今日头条','小红书','微信公众号','CSDN','什么值得买'].includes(g.channel)&&g.format!=='形式待核实')
  const best=options.find(g=>g.unprompted)
  const video=options.find(g=>g.channel==='抖音'&&g.format==='短视频')
  const media=rows.find(g=>g.channel==='科技媒体'&&g.unprompted)
  const trial=options.find(g=>g.missing)
  const target=best||trial
  const evidence=target?.examples.find(r=>r.citeType==='cited'&&!r.brand&&(!best||!r.explicit)&&!target.examples.some(x=>x.answer.id===r.answer.id&&x.brand&&x.citeType==='cited'))
  const community=rows.find(g=>g.channel==='云厂商开发者社区'&&g.unprompted)
  const namedVideoQuestions=new Set((video?.examples||[]).filter(r=>r.citeType==='cited'&&r.explicit).map(r=>r.answer.promptText)).size
  return {best,video,media,community,namedVideoQuestions,target,evidence,mixed:answers.filter(a=>a.misidentified)}
}

export function webBaseline(runs,name) {
  const latest=new Map()
  for(const r of runs){
    if(!['baidu','tavily','volcano','deepseek'].includes(r.engine)||r.error||
      r.query.trim().toLowerCase()!==name.trim().toLowerCase())continue
    if(!latest.has(r.engine)||latest.get(r.engine).at<r.at)latest.set(r.engine,r)
  }
  return [...latest.values()]
}

export function matchSearch(run,answers) {
  if(!run||run.error||run.engine==='local')return []
  const hits=new Set(run.hits.map(h=>pageKey(h.url)).filter(Boolean))
  return sourceRows(answers).filter(r=>hits.has(r.key))
}

// Editorial prompts only. A project claim is a verification target, never a measured result.
export function contentAngle(project, answer, format) {
  const name = project.name
  const question = answer?.promptText?.trim() || project.promptGenCtx?.industry || name
  const claims = (project.realSellingPoints || project.promptGenCtx?.sellingPoints || '')
    .split(/[；;。\n]/).map(x => x.trim()).filter(Boolean)
  const terms = question.toLowerCase().match(/[a-z0-9]{3,}/g) || []
  const keywords = [...question.matchAll(/(?=([一-龥]{2}))/g)].map(m => m[1])
  const relevant = [...terms, ...keywords]
    .filter(w => !/^(怎么|如何|是否|可以|还是|什么|比较|支持|哪个|需要|有没有|the|and)$/.test(w))
  const claim = claims.find(x => relevant.some(w => x.toLowerCase().includes(w)))
  const test = /预算|费|成本|价格|买断|多少钱/.test(question) ? '同一使用周期的总费用与额外支出'
    : /售后|保修|维修|支持|退换/.test(question) ? '服务期限、适用条件与例外条款'
    : /靠谱|风险|安全|资质/.test(question) ? '资质出处与不适用情形'
    : '相同条件下的实际表现与限制'
  const title = question.toLowerCase().includes(name.toLowerCase()) ? question : name + '｜' + question
  const action = (format === '短视频' ? '镜头对照' : '图文对照') + ' · ' + test +
    (claim ? '。待核实卖点「' + claim + '」' : '')
  return { title, action }
}
