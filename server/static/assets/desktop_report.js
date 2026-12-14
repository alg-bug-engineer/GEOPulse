// Both previews and customer links render the exact same frozen fields.
window.ReportView = (() => {
  const node = (tag, props = {}, ...children) => {
    const el = document.createElement(tag)
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else if (k === 'class') el.className = v
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v)
    }
    el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false))
    return el
  }
  const link = (url, title) => {
    try {
      const u = new URL(url)
      if (/^https?:$/.test(u.protocol) && !u.username && !u.password)
        return node('a', { href: u.href, rel: 'noopener noreferrer', target: '_blank' }, title || u.hostname)
    } catch {}
    return node('span', {}, title || '—')
  }
  function render(data, privatePreview = false) {
    const en = data.language === 'en',
      t = (a, b) => (en ? b : a)
    const stamp = (sec) =>
      sec ? new Date(sec * 1000).toLocaleDateString(en ? 'en-GB' : 'zh-CN', { timeZone: 'Asia/Taipei' }) : '—'
    const clock = (sec) => new Date(sec * 1000).toLocaleTimeString('en-GB', {
      hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Taipei'
    })
    const range = stamp(data.startedAt) + ' ' + clock(data.startedAt) + ' – ' +
      (stamp(data.startedAt) === stamp(data.completedAt) ? '' : stamp(data.completedAt) + ' ') +
      clock(data.completedAt) + ' (UTC+8)'
    const count = (label, value) => node('span', { class: 'count' }, label, ' ', value)
    const m = data.metrics || {},
      p = (...args) => node('p', {}, ...args),
      small = (...args) => node('p', { class: 'muted' }, ...args)
    const title = data.title || t('品牌监测报告', 'Brand monitoring report')
    if (!privatePreview) {
      document.documentElement.lang = en ? 'en' : 'zh-CN'
      document.title = title + (data.agency ? ' · ' + data.agency : '')
    }
    function measure(label, n, d) {
      const ok = Number.isFinite(n) && Number.isFinite(d) && d > 0
      const bar = node('span')
      bar.style.width = (ok ? Math.min((n / d) * 100, 100) : 0) + '%'
      return node(
        'div',
        { class: 'measure' },
        label,
        node('div', { class: 'track' }, bar),
        node(
          'b',
          {},
          ok
            ? n + ' / ' + d + ' · ' + ((100 * n) / d).toFixed(1) + '%'
            : n == null
              ? t('不可核验', 'Unverified')
              : t('暂无样本', 'No sample')
        )
      )
    }
    const brand = data.whiteLabel ? '' : 'BrandCiteLab'
    const page = node(
      'article',
      { class: 'paper', lang: en ? 'en' : 'zh-CN' },
      node(
        'div',
        { class: 'row space' },
        node('span', { class: 'label' }, [data.agency, brand].filter(Boolean).join(' · ')),
        !privatePreview &&
          node('button', { onclick: () => window.print() }, t('打印 / 保存 PDF', 'Print / Save PDF'))
      ),
      node('h1', {}, title),
      p(data.brand, ' · ', range),
      small(
        count(t('计划任务', 'Planned tasks'), data.plannedSteps),
        ' · ',
        count(t('有效回答', 'Verified answers'), m.total),
        ' · ',
        count(t('原文未授权或缺失', 'Unavailable answers'), data.unverifiable || 0),
        ' · ',
        count(t('待复核', 'Awaiting review'), m.pending || 0)
      ),
      node('h2', {}, t('监测结果', 'Monitoring results')),
      measure(t('有效完成', 'Completion'), data.unverifiable ? null : m.total, data.plannedSteps),
      measure(t('未点名提及', 'Unprompted mentions'), m.natural, m.blind),
      measure(t('未点名推荐', 'Unprompted recommendations'), m.recommended, m.blind),
      measure(t('点名后错认', 'Misidentifications'), m.confused, m.named),
      measure(t('品牌直接引用', 'Direct brand citations'), m.citedBrand, m.citationTotal ?? m.total),
      measure(t('官网直接引用', 'Direct website citations'), m.official, m.citationTotal ?? m.total),
      small(
        t(
          '未点名题不含本品牌、别名或官网域名，排除视频专项。推荐不按出现顺序推断。仅检索命中不算直接引用。',
          'Unprompted questions exclude brand names, aliases, owned domains and video tasks. First position alone is not a recommendation. Search hits are not direct citations.'
        )
      ),
      small(
        count(t('超时', 'Timeouts'), m.timeouts),
        ' · ',
        count(t('仅进度', 'Progress only'), m.progress),
        ' · ',
        count(t('登录或验证', 'Access blocked'), m.blocked),
        ' · ',
        count(t('提交待确认', 'Unconfirmed'), m.uncertain),
        ' · ',
        count(t('未执行', 'Not run'), m.unexecuted)
      ),
      node('h2', {}, t('人工复核', 'Human review')),
      measure(t('确认推荐', 'Confirmed recommendations'), m.confirmedRecommended, m.reviewedBlind),
      measure(t('确认错认', 'Confirmed misidentifications'), m.confirmedConfused, m.reviewedNamed),
      small(
        t(
          '只用已裁决的回答作分母。未获授权的证据不计入可核验样本。',
          'Only adjudicated answers count in the review denominator. Unavailable evidence is excluded.'
        )
      )
    )
    const pair = data.comparison
    if (pair) {
      const ratio = (n, d) =>
        d == null ? t('不可核验', 'Unverified') : d === 0 ? t('暂无样本', 'No sample') : n + ' / ' + d
      const side = (name, r) =>
        node(
          'div',
          {},
          node('b', {}, name),
          p(t('正文引用', 'Direct citations'), node('b', {}, ratio(r.direct, r.citationTotal))),
          p(t('仅检索来源', 'Retrieved only'), node('b', {}, ratio(r.retrieved, r.citationTotal))),
          p(t('独立搜索命中', 'Search hits'), node('b', {}, ratio(r.search, r.searchTotal)))
        )
      page.append(
        node('h2', {}, t('发布前后同题复测', 'Matched retest')),
        p(stamp(pair.publishedAt), ' ', clock(pair.publishedAt), ' (UTC+8) · ', link(pair.url, pair.url)),
        node(
          'div',
          { class: 'pair' },
          side(t('发布前', 'Before'), pair.before),
          side(t('发布后', 'After'), pair.after)
        ),
        small(
          t('共同有效 ', 'Matched '),
          pair.paired,
          t(' 对，前轮缺失 ', ' · Missing before '),
          pair.missingBefore,
          t('，后轮缺失 ', ' · Missing after '),
          pair.missingAfter
        ),
        small(
          t(
            '引用与检索来源按两轮共同授权的回答计数。独立搜索按各轮运行期间的搜索次数计数。前后变化不能证明因果关系。',
            'Citation counts use matched answers with sources available in both runs. Search hits use independent searches within each run. Changes do not establish causation.'
          )
        )
      )
    }
    if (data.excerpts?.length)
      page.append(
        node('h2', {}, t('获准公开的回答摘录', 'Selected excerpts')),
        ...data.excerpts.map((e) => node('blockquote', {}, node('b', {}, e.platformKey), '\n', e.text))
      )
    if (data.citations?.length)
      page.append(
        node('h2', {}, t('正文直接引用', 'Direct references')),
        ...data.citations.map((e) => p(e.platformKey, ' · ', link(e.url, e.title)))
      )
    page.append(
      node(
        'footer',
        {},
        data.signature && p(data.signature),
        small(
          data.metricVersion,
          ' · ',
          t('题组 ', 'Questions '),
          String(data.promptVersion || '—').slice(0, 12),
          ' · ',
          t('品牌资料 ', 'Profile '),
          String(data.brandVersion || '—').slice(0, 12)
        ),
        small(t('链接有效至 ', 'Link expires '), stamp(data.expiresAt), brand ? ' · ' + brand : '')
      )
    )
    return page
  }
  return { render, node, link }
})()
const reportRoot = document.getElementById('public')
if (reportRoot) {
  const token = location.pathname.split('/').at(-1)
  fetch('/api/v1/public/reports/' + encodeURIComponent(token), { cache: 'no-store', credentials: 'omit' })
    .then((r) => {
      if (!r.ok) throw Error()
      return r.json()
    })
    .then((r) => {
      reportRoot.replaceChildren(ReportView.render(r.content))
    })
    .catch(() => {
      reportRoot.textContent = '报告已失效或暂时不可用 · Report unavailable'
    })
}
