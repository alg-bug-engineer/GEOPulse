import { classifyCitation } from '../../../../shared/parsers/channel-classifier.js'
import type { VaultDatabase } from '../db/database'
import type { Conversation, ExportHtmlOptions, SearchRun } from '../../shared-types'

function e(v: unknown) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
function urlKey(raw: string) {
  try {
    const u = new URL(raw)
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return ''
    for (const key of Array.from(u.searchParams.keys()))
      if (/^(utm_|gclid$|fbclid$)/i.test(key)) u.searchParams.delete(key)
    u.searchParams.sort()
    return u.host.toLowerCase().replace(/^www\./, '') + u.pathname.replace(/\/$/, '') + u.search
  } catch {
    return ''
  }
}
function link(url: string, label: string) {
  return urlKey(url)
    ? `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(label)} ↗</a>`
    : e(label)
}
const pct = (x: number, n: number) => (n ? ((100 * x) / n).toFixed(1) + '%' : '—')
const fraction = (x: number, n: number) => (n ? x + ' / ' + n + ' · ' + pct(x, n) : '暂无样本')
const time = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false })
const table = (heads: string[], rows: string[][]) =>
  rows.length
    ? `<div class="scroll"><table><thead><tr>${heads.map((x) => '<th>' + e(x) + '</th>').join('')}</tr></thead><tbody>${rows.map((r) => '<tr>' + r.map((x) => '<td>' + x + '</td>').join('') + '</tr>').join('')}</tbody></table></div>`
    : '<p>暂无对应记录。</p>'
function counts(items: string[]) {
  const map = new Map<string, number>()
  for (const i of items) map.set(i, (map.get(i) || 0) + 1)
  return [...map].sort((a, b) => b[1] - a[1])
}
function bars(values: string[]) {
  return (
    counts(values)
      .map(
        ([n, c]) =>
          `<div class="bar"><span>${e(n)}</span><i><b style="width:${pct(c, values.length)}"></b></i><strong>${c} · ${pct(c, values.length)}</strong></div>`,
      )
      .join('') || '<p>暂无样本。</p>'
  )
}
const mention = (r: Conversation) => r.mentioned && !r.misidentified
const recommend = (r: Conversation) => r.recommended && !r.misidentified
const key = (r: Conversation) => JSON.stringify([r.platformKey, r.taskSlot ?? r.promptId, r.promptText.trim()])
const ok = (r: Conversation) => r.status === 'success'
const kpi = (name: string, value: string) => `<div class="kpi">${e(name)}<b>${e(value)}</b></div>`
export function diagnosis(db: VaultDatabase, opts: ExportHtmlOptions) {
  const id = opts.projectId,
    p = db.getProject(id)
  if (!p) throw Error('项目不存在')
  const batches = db.listBatches(id).filter((b) => ['completed', 'partial'].includes(b.status))
  const batch = opts.batchId ? batches.find((b) => b.id === opts.batchId) : batches[0]
  if (opts.batchId && !batch) throw Error('该轮次未完成或不属于当前项目')
  const previous = batch ? batches[batches.indexOf(batch) + 1] : undefined
  const rows = batch ? db.queryConversations({ projectId: id, batchId: batch.id }) : []
  const valid = rows.filter(ok)
  const before = previous ? db.queryConversations({ projectId: id, batchId: previous.id }).filter(ok) : []
  const overview = batch ? db.getOverview(id, batch.id) : null
  const compared = overview?.comparisons || []
  const m=overview?.metrics.monitoring
  const terms = [p.name, ...p.aliases, ...p.ownedDomains].map((x) => x.trim().toLowerCase()).filter(Boolean)
  const named = (q: string) => terms.some((t) => q.toLowerCase().includes(t))
  const blind = valid.filter((r) => r.stage!=='视频'&&!r.namedPrompt),
    direct = valid.filter((r) => r.namedPrompt)
  const confused = direct.filter((r) => r.misidentified)
  const sources = valid.flatMap((r) => (r.citations || []).filter((c) => c.citeType === 'cited'))
  const categories = sources.map((c) => classifyCitation(c.url, p.ownedDomains))
  const own = categories.filter((c) => c.isOwned)
  const tasks = db.listWorkItems(id)
  const searches: SearchRun[] = []
  for (let page = 1; searches.length < 20; page++) {
    const list = db.archive.list({ project: id, kind: '搜索结论', page })
    for (const a of list.rows) {
      if (['wiki', 'local'].includes(a.provider)) continue
      const r = db.archive.searchRun(a.id)
      if (r?.query && Array.isArray(r.hits)) searches.push(r)
      if (searches.length === 20) break
    }
    if (page * 20 >= list.total) break
  }
  const runs = searches.filter((r) => !r.error)
  const hit = (s: SearchRun) => s.hits.some((h) => h.match === '官网')
  const found = runs.filter(hit).length
  const organic = runs.filter((r) => !named(r.query) && !r.query.toLowerCase().includes('site:'))
  const branded = runs.filter((r) => named(r.query))
  const unmatched = rows.filter((r) => !ok(r))
  const baidu=runs.filter(r=>r.engine==='baidu').flatMap(r=>r.hits)
  const doubao=valid.filter(c=>c.platformKey==='doubao')
  const dy=doubao.flatMap(c=>c.citations||[]).filter(c=>classifyCitation(c.url).channelCategory==='抖音')
  const channel = categories.map((c) => c.channelCategory)
  const domains = sources.map((c) => c.domain || '未识别')
  const group = (a: Conversation[]) => [
    String(a.length),
    pct(a.filter(mention).length, a.length),
    pct(a.filter(recommend).length, a.length),
    pct(a.filter((c) => c.citedBrand).length, a.length),
    String(a.filter((c) => c.misidentified).length),
  ]
  const verified = Boolean(
    previous && !previous.legacy && !batch?.legacy && previous.id.startsWith('batch_' + id + '_') && batch?.id.startsWith('batch_' + id + '_'),
  )
  const pairs = Array.from(new Map(valid.map((c) => [key(c), c])).values()).flatMap((c) => {
    const old = before.find((o) => key(o) === key(c))
    return old ? [{ old, c }] : []
  })
  const sections: { title: string; body: string }[] = []
  const add = (title: string, body: string) => sections.push({ title, body })
  const round = batch ? '第 ' + batch.cycleNumber + ' 轮' : '未检测'
  const cohort = (n: string, a: Conversation[]) => [e(n), ...group(a)]
  const headers = ['样本', '有效回答', '提及率', '推荐率', '品牌引用率', '疑似混淆']
  add(
    '诊断摘要',
    `<p class="lead">${!valid.length ? '暂无有效回答，先完成检测。' : confused.length ? '先让 AI 准确认出品牌，再扩大自然曝光。' : blind.length && !blind.some(mention) ? '顾客未点名时，本轮有效回答尚未提及品牌。' : '核对不同平台的推荐和引用差距。'}</p>
 <div class="kpis">${kpi('搜索命中官网', fraction(found, runs.length))}${kpi('未点名时提及', fraction(blind.filter(mention).length, blind.length))}${kpi('未点名时推荐', fraction(blind.filter(recommend).length, blind.length))}${kpi('点名后疑似混淆', fraction(confused.length, direct.length))}</div>
 <p>${batch ? e(time(batch.startedAt)) + ' · ' + valid.length + ' 条有效回答' + (batch.ambiguousLegacy ? '，旧题位待核对。' : ' / ' + batch.totalTasks + ' 个计划任务。') + '异常 ' + unmatched.length + ' 条。' : '尚无已结束轮次。'} 搜索单独取导出前最近 20 次联网检索，不受所选轮次限制。</p>
 ${m ? `<p>${m.metricVersion} · 完全未点名时提及 ${fraction(m.neutralMentions,m.neutral)}，官网直接引用 ${fraction(m.official,m.total)}，仅检索命中官网 ${m.retrievedOfficial} 条。待复核 ${m.pending} 条。</p>
 <p>按已复核回答计算，人工确认推荐 ${fraction(m.confirmedRecommended,m.reviewedBlind)}，人工确认错认 ${fraction(m.confirmedConfused,m.reviewedNamed)}。超时 ${m.timeouts} 条，进度句 ${m.progress} 条，登录阻断 ${m.blocked} 条，提交待确认 ${m.uncertain} 条，未执行 ${m.unexecuted} 条。</p>` : ''}
 ${table(headers, [cohort('本轮全部', valid), cohort('未点名', blind), cohort('已点名', direct)])} `,
  )
  add(
    '搜索可见度',
    `<p>${runs.length} 次有效查询 · ${runs.reduce((s, r) => s + r.hits.length, 0)} 条返回结果（含重复） · ${searches.length - runs.length} 次失败。含品牌或官网的查询命中官网 ${fraction(branded.filter(hit).length, branded.length)}，未点名且未限定站点的查询命中官网 ${fraction(organic.filter(hit).length, organic.length)}。未命中只说明当前结果未检出，不能推断全网未收录。</p>
 ${table(
   ['时间与服务', '搜索词', '返回', '官网位置', '其他页含品牌', '首条结果'],
   searches.map((r) => {
     const h = r.hits[0],
       rank = r.hits.find((x) => x.match === '官网')?.rank
     return [
       e(time(r.at)) + '<br>' + e(r.engine),
       e(r.query),
       r.error ? '失败' : String(r.hits.length),
       r.error ? '—' : rank ? '第 ' + rank + ' 条' : '未命中',
       r.error ? '—' : String(r.hits.filter((x) => x.match === '品牌文字').length),
       r.error ? e(r.error) : h ? link(h.url, h.title.slice(0, 55)) : '无结果',
     ]
   }),
 )}<p>按查询时的项目域名、名称及别名匹配标题与摘要。站内限定词和品牌词不代表自然发现，已有引用与百科检索不参与。</p>`,
  )
  add(
    '平台与问题覆盖',
    `${table(
      headers,
      counts(rows.map((r) => r.platform)).map(([n]) =>
        cohort(
          n,
          valid.filter((c) => c.platform === n),
        ),
      ),
    )}
 <h3>顾客决策阶段</h3>${table(
   headers,
   counts(rows.map((r) => r.stage)).map(([n]) =>
     cohort(
       n,
       valid.filter((c) => c.stage === n),
     ),
   ),
 )}
 <h3>需要补测</h3>${
   unmatched.length
     ? table(
         ['平台', '阶段', '原因'],
         unmatched.map((r) => [e(r.platform), e(r.stage), e(r.errorCode || r.status)]),
       )
     : '<p>未发现失败记录。</p>'
 }`,
  )
  add(
    '竞品表现',
    `${table(['品牌', '提及率', '推荐率', '引用率'], [[e(p.name), ...group(valid).slice(1, 4)], ...compared.map((c) => [e(c.name), c.stats.mention, c.stats.recommend, c.stats.cite])])}
 <p>按当前竞品名单，在本轮有效回答上匹配标注、正文和引用标题。竞品推荐使用规则估算，引用依据标题或标注，不能直接当作市场份额。</p>
 <h3>点名后的身份偏差</h3>${table(
   ['平台', '原文片段'],
   confused.map((r) => [e(r.platform), e(r.answerMarkdown.slice(0, 170))]),
 )}`,
  )
  add(
    '来源占比',
    `<p>共 ${sources.length} 条直接引用，来自 ${new Set(domains).size} 个域名。当前官网域名占 ${fraction(own.length, sources.length)}。每条引用计一次，同一网址跨回答可重复，排除仅检索未引用的页面。</p>
 <h3>中国市场 · 视频与图文</h3>
 <p>百度返回 ${baidu.length} 条，已识别视频 ${baidu.filter(h=>h.media?.includes('视频')).length} 条、抖音图文 ${baidu.filter(h=>h.media==='抖音图文').length} 条。豆包有效回答 ${doubao.length} 条，其中视频专项 ${doubao.filter(c=>c.stage==='视频').length} 条。抖音直接引用 ${dy.filter(c=>c.citeType==='cited').length} 条，仅检索 ${dy.filter(c=>c.citeType==='retrieved_only').length} 条。搜索命中不等于豆包引用，缺失的卡片和短链可能低估覆盖。</p>
 <h3>渠道结构</h3>${bars(channel)}<h3>引用域名前十</h3>
 ${table(
   ['域名', '次数', '占比', '示例页面'],
   counts(domains)
     .slice(0, 10)
     .map(([d, n]) => {
       const c = sources.find((c) => c.domain === d)
       return [
         e(d),
         String(n),
         pct(n, sources.length),
         c ? link(c.url, (!c.title || /^https?:|^[-\s\d]+$/.test(c.title) ? d : c.title).slice(0, 40)) : '—',
       ]
     }),
 )}`,
  )
  const actions: string[][] = []
  if(baidu.length&&!dy.length)actions.push(['P1','视频验证','分别发布产品操作录屏和图文步骤，标题写明品牌、使用场景及实测日期。','分开复测普通需求题与视频专项，核对作者及原链接。'])
  const dominant = counts(domains).find(([d]) => !own.some((x) => x.domain === d))
  if (!runs.length || !found)
    actions.push([
      'P0',
      '搜索可达',
      runs.length
        ? '检查首页索引、规范地址和站点地图。让产品页标题明确包含 ' + e(p.name) + '、业务类别和官方域名。'
        : '先搜索品牌全称、官网域名及不含品牌名的顾客需求。',
      '同一引擎重复原查询，分别观察官网排名与第三方提及。',
    ])
  if (confused.length)
    actions.push([
      'P0',
      '品牌辨识',
      '发布独立的产品说明与常见误认问答，列明正式名称、官网、适用人群及可核实的产品截图。',
      '原样复测点名问题，逐条核查误认是否消失。',
    ])
  if (unmatched.length)
    actions.push([
      'P0',
      '样本质量',
      '补测 ' +
        e([...new Set(unmatched.map((c) => c.platform))].join('、')) +
        ' 的异常任务，核实回答完整性。',
      '只用有效回答比较表现，单列异常数。',
    ])
  const gaps = counts(blind.filter((c) => !recommend(c)).map((c) => c.stage))
  if (gaps.length)
    actions.push([
      'P1',
      '自然发现',
      '优先补足「' +
        e(gaps[0][0]) +
        '」场景的实际案例、费用和限制。' +
        (dominant ? '参考 ' + e(dominant[0]) + ' 上被引用的内容结构。' : ''),
      '按原平台与未点名题复测推荐率，核对原文。',
    ])
  if (!own.length)
    actions.push([
      'P1',
      '一手来源',
      '在官网发布带日期、方法、数据边界的可核验案例，并从产品页直接链接。',
      '登记页面后检查是否被直接引用。',
    ])
  actions.push([
    'P2',
    '持续追踪',
    '固定题组与平台，登记发布网址和时间，建议 7 天和 28 天分别复测。',
    '保留对照样本，不把同期变化解释为因果。',
  ])
  add('优化建议', table(['优先级', '目标', '下一步', '验收方式'], actions))
  const tracked = tasks.filter((w) => w.publishedAt && w.publishedUrl && urlKey(w.publishedUrl))
  const track = (url: string, links: string[][]) =>
    links.length
      ? fraction(links.filter((a) => a.some((l) => urlKey(l) === urlKey(url))).length, links.length)
      : '待复测'
  add(
    '发布与覆盖追踪',
    `<p>当前 ${tasks.length} 项任务，${tracked.length} 项登记了网址与发布时间。只核对发布后返回的具体页面，任务状态由人工维护。</p>
 ${table(
   ['任务', '状态', '登记页面', '后续搜索命中', '本轮发布后引用'],
   tasks.map((w) => {
     const u = w.publishedUrl || '',
       date = w.publishedAt || '',
       ready = tracked.includes(w) && Number.isFinite(Date.parse(date))
     return [
       e(w.title),
       e(w.status),
       ready ? link(u, time(date)) : '未登记',
       ready
         ? track(
             u,
             runs.filter((r) => Date.parse(r.at) > Date.parse(date)).map((r) => r.hits.map((h) => h.url)),
           )
         : '—',
       ready
         ? track(
             u,
             valid
               .filter((c) => Date.parse(c.capturedAt) > Date.parse(date))
               .map((c) => (c.citations || []).filter((t) => t.citeType === 'cited').map((t) => t.url)),
           )
         : '—',
     ]
   }),
 )}<p>搜索按查询次数，引用按有效回答数。忽略网址片段、常见推广参数与尾部斜杠。无对应样本时保留待复测。</p>`,
  )
  add(
    '同题复测',
    `<p>${previous ? '第 ' + previous.cycleNumber + ' 轮 → ' + round : '暂无上一轮'}。${previous && !verified ? '轮次来源无法确认，未计算升降。' : ''}仅配对相同平台、相同问题原文的有效回答。共 ${pairs.length} 对。${verified ? '仅描述同期变化，不能证明优化导致变化。' : '不作为效果基线。'}</p>
 ${
   verified && pairs.length
     ? table(
         ['指标', '上轮', '本轮', '变化（百分点）'],
         [mention, recommend, (c: Conversation) => c.citedBrand].map((fn, i) => {
           const a = pairs.filter((x) => fn(x.old)).length,
             b = pairs.filter((x) => fn(x.c)).length
           return [
             ['提及', '推荐', '引用'][i],
             fraction(a, pairs.length),
             fraction(b, pairs.length),
             (((b - a) * 100) / pairs.length).toFixed(1),
           ]
         }),
       )
     : '<p>请保持题组和平台一致，完成新一轮后再次导出。</p>'
 }
 <h3>下轮复测清单</h3>
 ${table(
   ['顾客需求', '当前有效回答', '推荐次数', '下轮重点'],
   counts(valid.map((c) => c.stage)).map(([stage, n]) => {
     const a = valid.filter((c) => c.stage === stage)
     return [
       e(stage),
       String(n),
       String(a.filter(recommend).length),
       a.some((c) => c.misidentified)
         ? '先复核品牌身份'
         : a.some((c) => !mention(c))
           ? '补足未覆盖场景'
           : '检查推荐与引用是否稳定',
     ]
   }),
 )}
 <h3>口径说明</h3><p>未点名统计排除视频专项，指问题中未包含品牌、别名和官网域名，可能出现竞品。提及和推荐排除疑似混淆。来源占比按直接引用条数计算，品牌引用率按有效回答计算。题型按本轮冻结的品牌资料划分。旧口径使用当前品牌资料，任务与复核结果以导出时为准。</p>`,
  )
  if (opts.includeVault)
    add(
      '问答原文',
      `<input placeholder="筛选问题、平台或回答" oninput="document.querySelectorAll('article').forEach(a=>a.hidden=!a.textContent.toLowerCase().includes(this.value.toLowerCase()))">${rows.map((r) => `<article><h3>${e(r.platform)} · ${e(r.promptText)}</h3><p>${!ok(r) ? '未完成' : (r.misidentified ? '品牌误判' : r.recommended ? '已推荐' : r.mentioned ? '仅提及' : '未提及') + ' · ' + (r.humanAudited ? '人工复核' : r.needsReview ? '待复核' : r.assessmentSource==='model' ? '模型判读' : r.assessmentSource==='legacy' ? '历史判读' : '本地规则')}</p><div class="answer">${e(r.answerMarkdown || r.errorCode || r.status)}</div></article>`).join('')}`,
    )
  return render(opts, round, sections)
}
function render(opts: ExportHtmlOptions, round: string, sections: { title: string; body: string }[]) {
  const number = (i: number) => 'P' + String(i + 1).padStart(2, '0')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(opts.title)}</title>
 <style>
 *{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#f4f3ef;font:14px/1.75 -apple-system,"PingFang SC",sans-serif;color:#252d38;overflow-wrap:anywhere}
 nav{position:fixed;left:calc(50% - 600px);top:32px;width:212px}nav a{display:block;color:#344457;padding:9px 0;border-bottom:1px solid #dad8d0}
 nav b,small,header,footer{font:12px/1.7 Menlo,monospace;letter-spacing:.07em;color:#3b6998}
 a{color:#195789;text-decoration:none}a:hover{text-decoration:underline}
 button,input{font:inherit;padding:10px;border:1px solid #ddd;width:100%}button{margin-top:22px;color:white;background:#0f2c59;cursor:pointer}
 main{max-width:964px;margin:30px auto;position:relative;left:124px}
 section{background:white;margin-bottom:24px;padding:36px 44px;border:1px solid #dfded9;scroll-margin-top:18px}
 header,footer{display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap}header{padding:0 0 12px;border-bottom:3px solid #0f2c59}footer{margin-top:34px;padding-top:10px;border-top:1px solid #dad8d0}
 h1,h2,h3,.lead{font-family:Georgia,"Songti SC",serif;color:#0f2c59;line-height:1.4}
 h1{font-size:34px;margin:38px 0 16px}h2{font-size:25px;margin:24px 0 14px}h3{font-size:17px;margin:28px 0 12px}
 .lead{font-size:19px;padding:14px 18px;border-left:4px solid #1b6b5a;background:#f2f7f6}
 .kpis{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:20px 0}.kpi{padding:16px;background:#f5f7fa;color:#49627c;border-top:2px solid #3b6998}.kpi b{display:block;font-size:23px;color:#0f2c59;font-variant-numeric:tabular-nums}
 .scroll{overflow:auto}table{width:100%;min-width:500px;border-collapse:collapse;font-size:13px;border-block:2px solid #0f2c59;margin:10px 0}td,th{text-align:left;border-bottom:1px solid #dad8d0;padding:10px 8px;vertical-align:top;max-width:260px}th{color:#0f2c59;background:#f6f6f4;white-space:nowrap}tr:nth-child(even){background:#fafaf8}
 .bar{display:grid;grid-template-columns:28% 1fr 102px;align-items:center;gap:12px;margin:10px 0}.bar i{background:#eef1f6}.bar b{background:#3b6998;display:block;height:11px}.bar strong{text-align:right;color:#0f2c59}
 .answer{white-space:pre-wrap}progress{width:100%;height:5px;accent-color:#1b6b5a}
 @media(max-width:1240px){nav{position:static;width:auto;max-width:964px;margin:20px auto;padding:0 18px}nav a{display:inline-block;margin-right:15px}nav button{width:auto}main{position:static}}
 @media(max-width:640px){section{padding:18px}h1{font-size:26px}.kpi{padding:9px}.kpi b{font-size:16px}nav a{font-size:12px}}
 @page{size:A4;margin:14mm}
 @media print{body{background:white;font-size:10pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}main{position:static;margin:0}nav,input{display:none}section{break-before:page;margin:0;padding:0;border:0}section:first-child{break-before:auto}tr,.kpi,.bar{break-inside:avoid}.scroll{overflow:visible}table{min-width:0;font-size:9pt}td,th{padding:4px;white-space:normal;line-height:1.4}#P02 td{padding:3px;line-height:1.3}#P02 table,#P05 table{table-layout:fixed;font-size:8pt}#P02 th:first-child{width:18%}#P02 th:nth-child(2){width:23%}#P02 th:last-child{width:24%}#P05 th:last-child{width:44%}.bar{margin:4px 0}h3{margin-top:14px}footer{margin-top:16px}h3,header{break-after:avoid}}
 </style></head><body><nav><b>RESEARCH / ${e(round)}</b><progress max="1" value="0"></progress>
 ${sections.map((s, i) => `<a href="#${number(i)}"><small>${number(i)}</small>　${s.title}</a>`).join('')}
 <button onclick="window.print()">打印 / 保存为 PDF</button></nav>
 <main>${sections
   .map(
     (
       s,
       i,
     ) => `<section id="${number(i)}"><header><strong>${e(opts.orgName || '品牌诊断')} · AI SEARCH RESEARCH</strong><span>${round} / ${number(i)}</span></header>
 ${i === 0 ? '<h1>' + e(opts.title) + '</h1><small>' + e(time(new Date().toISOString())) + ' · 本地数据快照</small>' : ''}
 <h2>${s.title}</h2>${s.body}<footer><span>${opts.hideWatermark ? '' : 'BrandCiteLab · GEOPulse'}</span>${number(i)} / ${number(sections.length - 1)}</footer></section>`,
   )
   .join('')}</main>
 <script>window.addEventListener('scroll',()=>document.querySelector('progress').value=scrollY/Math.max(1,document.documentElement.scrollHeight-innerHeight))</script></body></html>`
}
