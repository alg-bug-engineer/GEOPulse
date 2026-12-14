import type { Snapshot } from './snapshot'

const escape = (x: unknown) =>
  String(x ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
const date = (at: number) => new Date(at * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC')
const rate = (n: number, total: number) =>
  total ? n + ' / ' + total + ' · ' + ((n * 100) / total).toFixed(1) + '%' : '暂无样本'
const table = (headers: string[], rows: (string | number)[][]) =>
  '<table><thead><tr>' +
  headers.map((h) => '<th>' + escape(h) + '</th>').join('') +
  '</tr></thead><tbody>' +
  rows.map((r) => '<tr>' + r.map((c) => '<td>' + escape(c) + '</td>').join('') + '</tr>').join('') +
  '</tbody></table>'

// Deliberately no reads from the current vault, current clock, or network.
// Render the approved data and its metrics exactly as frozen at this revision.
export function frozenHtml(snapshot: Snapshot, version: number, digest: string, comparison?: { cycle: number; digest: string }) {
  const { metadata: meta, records, metrics: m, sourceMetrics: source } = snapshot
  const title = escape(meta.brand.name) + (comparison ? ' · 本机对照副本 · 第 ' + comparison.cycle + ' 轮 v' : ' · 私有同步版本 v') + version
  const previousLabel = snapshot.previousCycle && snapshot.previousVersion
    ? '第 ' + escape(snapshot.previousCycle) + ' 轮 v' + escape(snapshot.previousVersion) + ' · '
    : ''
  const missing = records.filter((r) => r.status === 'success' && (!r.answerMarkdown || !r.promptText)).length
  const yes = (value?: boolean) => (value ? '是' : '否')
  const labels: Record<string, string> = {
    success: '成功',
    failed: '失败',
    pending: '未执行',
    uncertain: '待确认',
    captcha: '待验证',
    timeout: '超时'
  }
  const fraction = (n: number | null, total: number | null) =>
    n === null || !total ? '暂无样本' : rate(n, total)
  const comparisons = snapshot.comparisons
    ?.map((item) => {
      const rows = [item.before, item.after].map((group, index) => [
        index ? '发布后' : '发布前',
        fraction(group.direct, group.citationTotal),
        fraction(group.retrieved, group.citationTotal),
        fraction(group.search, group.searchTotal)
      ])
      return (
        '<h3>' +
        escape(item.url) +
        '</h3><p>同题有效配对 ' +
        item.paired +
        ' 组 · 发布前缺失 ' +
        item.missingBefore +
        ' 组 · 发布后缺失 ' +
        item.missingAfter +
        ' 组</p>' +
        table(['时段', '正文引用', '仅检索', '独立搜索命中'], rows)
      )
    })
    .join('')
  const evidence = records
    .map((r) => {
      const decision =
        r.status === 'success'
          ? '<p>提及 ' +
            yes(r.mentioned) +
            ' · 推荐 ' +
            yes(r.recommended) +
            ' · 错认 ' +
            yes(r.misidentified) +
            ' · ' +
            (r.humanAudited ? '已人工确认' : r.needsReview ? '待复核' : '自动判读') +
            ' · 判读版本 ' +
            escape(r.assessmentVersion || r.assessmentSource || '未记录') +
            ' · 证据版本 ' +
            escape(r.evidenceRevision) +
            '</p>' +
            '<pre>' +
            escape(r.answerMarkdown || '未授权原文，无法核验') +
            '</pre>' +
            (r.citations
              ? table(
                  ['来源类型', '标题', '网址'],
                  r.citations.map((c) => [c.citeType === 'cited' ? '正文引用' : '仅检索', c.title, c.url])
                )
              : '<p>未授权来源，无法核验引用。</p>')
          : ''
      return (
        '<article><h3>题位 ' +
        (r.taskSlot + 1) +
        ' · ' +
        escape(r.platform) +
        ' · ' +
        escape(r.promptText) +
        '</h3><p>' +
        escape(labels[r.status]) +
        ' ' +
        escape(r.errorCode) +
        ' · ' +
        (r.capturedAt ? date(r.capturedAt) : '无采集时间') +
        '</p>' +
        decision +
        '</article>'
      )
    })
    .join('')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font:15px/1.65 system-ui,sans-serif;color:#182c3a;max-width:960px;margin:4% auto;padding:0 4%;overflow-wrap:anywhere}
h2{margin-top:2em;color:#0b6471}article{border-top:1px solid #adbabf}table{border-collapse:collapse;width:100%;table-layout:fixed}
td,th{border-bottom:1px solid #dae1e5;text-align:left;padding:.45em}th{background:#edf4f5}pre{font:inherit;white-space:pre-wrap;background:#f8fafb;padding:1em}small{color:#516572}
@media print{body{font-size:11pt}h2,h3{break-after:avoid}tr{break-inside:avoid}}</style>
<h1>${title}</h1><p>${date(meta.startedAt)} — ${date(meta.completedAt)}</p>
<p>本机离线副本，仅含当次授权资料。公开分享与撤销状态请在工作台核对。</p>
<p>别名 · ${escape(meta.brand.aliases.join('、'))}　官网 · ${escape(meta.brand.ownedDomains.join('、'))}　竞品 · ${escape(meta.brand.competitors.join('、'))}</p>
<h2>可核验样本 · ${escape(m.metricVersion)}</h2>
<p>共计划 ${m.planned} 项，可核验回答 ${m.total} 条，缺原文或题文 ${missing} 条。引用可核验 ${source.total} 条。待复核 ${m.pending} 条。未授权资料不计入对应指标。</p>
${table(
  ['指标', '分子 / 分母 · 占比'],
  [
    ['有效完成率', missing ? '部分原文未授权，无法核验' : rate(m.total, m.planned)],
    ['未点名时提及', rate(m.natural, m.blind)],
    ['完全未点名时提及', rate(m.neutralMentions, m.neutral)],
    ['未点名时推荐', rate(m.recommended, m.blind)],
    ['点名后错认', rate(m.confused, m.named)],
    ['人工确认推荐', rate(m.confirmedRecommended, m.reviewedBlind)],
    ['人工确认错认', rate(m.confirmedConfused, m.reviewedNamed)],
    ['官网直接引用', rate(source.official, source.total)],
    ['品牌直接引用', rate(source.citedBrand, source.total)]
  ]
)}
<h2>发布与复测</h2>${
    meta.publications
      ? table(
          ['登记网址', '发布时间'],
          meta.publications.map((p) => [p.url, date(p.publishedAt)])
        )
      : '<p>未授权发布记录。</p>'
  }
${comparisons ? '<p>与 ' + previousLabel + date(snapshot.previousStartedAt!) + ' 的私有版本对照。缺项包括题组、平台或运行条件不一致，原文未授权，回答无效，以及采集时间不在对应时段。两轮均有来源时才比较引用。独立检索限各自采集窗口。</p>' + comparisons : meta.publications?.length ? '<p>缺少上一轮已授权的私有版本，暂无配对。</p>' : ''}
${comparison ? '<p>仅在本机重新计算对照，不改变云端或原始报告。对照轮次提交摘要 ' + escape(comparison.digest) + '</p>' : ''}
<h2>检索窗口</h2>${
    meta.searches
      ? table(
          ['检索时间', '服务', '结果网址'],
          meta.searches.map((r) => [date(r.at), r.engine, r.urls.join(' · ')])
        )
      : '<p>未授权检索记录。</p>'
  }
<h2>题位与证据</h2>${evidence}
<h2>版本记录</h2><small>题组 ${escape(meta.promptVersion)}<br>品牌 ${escape(meta.brandVersion)}<br>运行条件 ${escape(meta.conditions)}<br>提交摘要 ${escape(digest)}</small></html>`
}
