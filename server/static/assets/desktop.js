;(async () => {
  const { node: h, render } = window.ReportView
  const root = document.getElementById('content'),
    error = document.getElementById('alert')
  const en = document.documentElement.lang.startsWith('en')
  const t = (cn, eng) => (en ? eng : cn)
  const stamp = (sec) => new Date(sec * 1000).toLocaleString(en ? 'en-GB' : 'zh-CN', { hour12: false })
  const elt = (tag, ...args) => h(tag, {}, ...args)
  const section = (...x) => elt('section', ...x),
    row = (...x) => h('div', { class: 'row space' }, ...x)
  const small = (...x) => h('p', { class: 'muted' }, ...x)
  const input = (type, attr = {}) => h('input', { type, ...attr })
  const label = (name, el) => elt('label', name, el)
  const opt = (value, name) => h('option', { value }, name)
  const btn = (name, fn, cls = '') => {
    const button = h(
      'button',
      {
        class: cls,
        type: 'button',
        onclick: async () => {
          button.disabled = true
          error.textContent = ''
          try {
            await fn(button)
          } catch (e) {
            alertUser(e)
          } finally {
            button.disabled = false
          }
        }
      },
      name
    )
    return button
  }
  const toolbar = (...x) => h('div', { class: 'toolbar' }, ...x)
  const loading = t('正在读取…', 'Loading…')
  const api = (path, method = 'GET', body) =>
    BCL.api('/api/v1' + path, { method, cache: 'no-store', body: body ? JSON.stringify(body) : undefined })
  const path = encodeURIComponent
  const alertUser = (e) => {
    if (e.status === 401) {
      window.location.href = '/login?next=' + path(location.pathname + location.search)
      return
    }
    error.textContent =
      e.status === 409
        ? t('资料或版本已改变。请重新打开批次并预览。', 'Data changed. Reopen the run and preview again.')
        : e.status === 402
          ? t('当前权益不支持此操作。', 'This action requires an active plan.')
          : e.status === 422
            ? t(
                '请检查摘录、直接引用、复测条件与有效期。',
                'Check excerpts, direct citations, comparison and expiry.'
              )
            : e.message || t('读取失败，请刷新。', 'Unable to load. Refresh and try again.')
  }
  let me,
    selection = 0
  const languageLink = h('a', {}, en ? '中文' : 'English')
  const go = (id) => {
    const url = new URL(location.href)
    if (id) url.searchParams.set('run', id)
    else url.searchParams.delete('run')
    history.pushState({}, '', url)
    return open()
  }
  window.onpopstate = () => open().catch(alertUser)
  const list = h('div', { class: 'list' }),
    more = h('div')
  const brand = elt('select', opt('', t('全部品牌', 'All brands')))
  const source = elt(
    'select',
    opt('desktop', t('桌面端', 'Desktop')),
    opt('chrome', t('Chrome 扩展 · 历史口径', 'Chrome · legacy metrics'))
  )
  const from = input('date'),
    to = input('date')
  const filters = toolbar(
    label(t('品牌', 'Brand'), brand),
    label(t('来源', 'Source'), source),
    label(t('开始日期', 'From'), from),
    label(t('结束日期', 'To'), to),
    btn(t('筛选', 'Apply'), () => load(), 'primary')
  )
  async function load(cursor = '', query) {
    const current = ++selection
    if (!cursor) {
      if (from.value && to.value && from.value > to.value)
        throw Error(t('开始日期晚于结束日期', 'Invalid date range'))
      list.textContent = loading
      more.replaceChildren()
      query = new URLSearchParams({ source: source.value, limit: 20 })
      if (brand.value) query.set('brandId', brand.value)
      if (from.value) query.set('start', Math.floor(new Date(from.value + 'T00:00:00').getTime() / 1000))
      if (to.value) query.set('end', Math.floor(new Date(to.value + 'T23:59:59').getTime() / 1000))
    } else query.set('cursor', cursor)
    const page = await api('/runs?' + query)
    if (current !== selection) return
    if (!cursor) list.replaceChildren()
    for (const run of page.items) {
      const m = run.metrics,
        legacy = run.source === 'chrome'
      list.append(
        row(
          elt(
            'header',
            elt('b', run.brand),
            small(
              stamp(run.startedAt),
              ' · ',
              run.metricVersion,
              ' · ',
              legacy ? t('插件快照', 'Extension snapshot') : 'v' + run.version
            )
          ),
          elt(
            'div',
            t('有效回答 ', 'Verified answers '),
            m.total,
            ' / ',
            run.plannedSteps ?? '—',
            small(
              run.unverifiable
                ? t('原文不可核验 ', 'Unverifiable ') + run.unverifiable
                : t('未点名提及 ', 'Unprompted mentions ') + (m.blind ? m.natural + '/' + m.blind : '—')
            )
          ),
          legacy
            ? btn(t('查看快照', 'View snapshot'), () => legacyDetail(run))
            : btn(t('查看与发布', 'Review and publish'), () => go(run.runId))
        )
      )
    }
    if (!list.childElementCount)
      list.append(
        small(
          t(
            '暂无符合条件的批次。请在桌面端的「云空间与报告」中绑定项目并选择同步范围。',
            'No matching runs. Bind a project and choose what to sync in the desktop app.'
          )
        )
      )
    more.replaceChildren(
      ...(page.nextCursor ? [btn(t('加载更多', 'Load more'), () => load(page.nextCursor, query))] : [])
    )
  }
  async function legacyDetail(run) {
    const snap = await BCL.api('/api/snapshots/' + path(run.runId))
    root.replaceChildren(
      btn(t('← 返回批次', '← All runs'), open),
      section(
        elt('h1', run.brand),
        small('Chrome · ' + run.metricVersion),
        ...snap.records.map((r) =>
          elt('details', elt('summary', r.platform + ' · ' + r.prompt), elt('p', r.answer || '—'))
        )
      )
    )
  }
  const reports = h('div', { class: 'list' })
  let reportQuery = 0
  async function published(id, cursor) {
    const seq = ++reportQuery
    const q = new URLSearchParams()
    if (id) q.set('runId', id)
    if (cursor) q.set('cursor', cursor)
    const res = await api('/reports?' + q)
    if (seq !== reportQuery) return
    if (cursor) reports.lastElementChild?.remove()
    else reports.replaceChildren()
    if (!res.items.length && !cursor) reports.append(small(t('尚无发布版本。', 'No versions published.')))
    for (const r of res.items) {
      const active = !r.revokedAt && r.expiresAt > Date.now() / 1000,
        href = '/r/v1/' + path(r.token)
      reports.append(
        row(
          elt(
            'header',
            elt('b', r.title),
            small(
              'v' + r.version + ' · ' + stamp(r.createdAt),
              ' · ',
              r.revokedAt
                ? t('已撤销', 'Revoked')
                : active
                  ? t('到期 ', 'Expires ') + stamp(r.expiresAt)
                  : t('已过期', 'Expired')
            )
          ),
          active && h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, t('查看', 'Open')),
          active &&
            btn(t('复制链接', 'Copy link'), async (b) => {
              await navigator.clipboard.writeText(new URL(href, location.origin).href)
              b.textContent = t('已复制', 'Copied')
            }),
          active &&
            btn(
              t('撤销', 'Revoke'),
              async () => {
                if (!confirm(t('立即撤销这一版本的公开链接？', 'Revoke the public link for this version?'))) return
                await api('/reports/' + path(r.id), 'DELETE')
                await published(id)
              },
              'danger'
            )
        )
      )
    }
    if (res.nextCursor)
      reports.append(btn(t('更多版本', 'More versions'), () => published(id, res.nextCursor)))
  }
  const reportList = () => section(elt('h2', t('已发布的版本', 'Published versions')), reports)
  async function devices() {
    const group = elt('details', elt('summary', t('已授权设备', 'Authorized devices') + ' · ' + me.devices.length))
    for (const device of me.devices)
      group.append(
        row(
          elt('span', device.name, ' · ', device.id.slice(-6), ' · ', stamp(device.createdAt)),
          btn(
            t('撤销此设备', 'Revoke device'),
            async () => {
              if (
                !confirm(t('停止这台设备的云访问？本机数据保留。', 'Revoke this device? Local data will remain.'))
              )
                return
              await api('/devices/' + path(device.id), 'DELETE')
              location.reload()
            },
            'danger'
          )
        )
      )
    return group
  }
  async function open() {
    const current = ++selection
    reportQuery++
    const switcher = new URL(location.href)
    switcher.searchParams.set('lang', en ? 'zh' : 'en')
    languageLink.href = switcher.href
    error.textContent = ''
    const id = new URLSearchParams(location.search).get('run')
    root.textContent = loading
    if (!id) {
      root.replaceChildren(
        row(
          elt('h1', t('云端巡检与月报', 'Runs and reports')),
          small(
            me.email, ' · ', me.plan, ' · ', me.credits, t(' 点可用', ' credits available'),
            me.balance ? t(' · 冻结 ', ' · Held ') + me.balance.reserved : '',
            me.balance?.retained ? t(' · 订阅到期保留 ', ' · Paused after expiry ') + me.balance.retained : ''
          )
        ),
        section(filters, list, more),
        reportList(),
        section(await devices())
      )
      await Promise.all([load(), published()])
      return
    }
    const run = await api('/runs/' + path(id))
    if (current !== selection) return
    const back = btn(t('← 所有批次', '← All runs'), () => go(''))
    const preview = h('div', { class: 'preview' }),
      actions = elt('div')
    const title = input('text', {
      value: run.brand + t(' · 品牌监测月报', ' · Brand monitoring report'),
      maxlength: 100
    })
    const agency = input('text', { maxlength: 80 }),
      signature = input('text', { maxlength: 100 }),
      white = input('checkbox', { checked: true })
    const lang = elt(
      'select',
      opt(en ? 'en' : 'zh', en ? 'English' : '中文'),
      opt(en ? 'zh' : 'en', en ? '中文' : 'English')
    )
    const duration = elt('select', ...[7, 30, 60, 90].map((days) => opt(days, days + t(' 天', ' days'))))
    duration.value = '30'
    const evidence = h('div', { class: 'choices' })
    const texts = [],
      links = []
    for (const r of run.records || []) {
      const prefix = (r.platformKey || r.platform) + ' · ' + r.promptText
      const details = elt(
        'details',
        elt('summary', prefix),
        small(
          r.humanAudited
            ? t('已人工复核', 'Reviewed')
            : r.needsReview
              ? t('待复核', 'Awaiting review')
              : t('自动判读', 'Automatic'),
          ' · ',
          r.status
        )
      )
      if (r.answerMarkdown) {
        const excerpt = h('textarea', {
          maxlength: 400,
          placeholder: t(
            '从上方原文中粘贴一段连续摘录，留空则不公开',
            'Paste an exact excerpt. Leave blank to keep private.'
          )
        })
        texts.push({ recordId: r.recordId, excerpt })
        details.append(elt('pre', r.answerMarkdown), label(t('公开摘录', 'Public excerpt'), excerpt))
      }
      ;(r.citations || []).forEach((c, index) => {
        if (c.citeType !== 'cited') return
        const check = input('checkbox')
        links.push({ recordId: r.recordId, index, check })
        details.append(
          elt('label', check, ' ', t('公开直接引用', 'Publish direct citation'), ' · ', c.title || '', ' ', c.url)
        )
      })
      evidence.append(details)
    }
    const publication = elt(
      'select',
      opt('', t('不做配对复测', 'No comparison')),
      ...(run.publications || []).map((r, i) => opt(i, stamp(r.publishedAt) + ' · ' + r.url))
    )
    const prior = elt('select', opt('', t('选择发布前的轮次', 'Select a baseline')))
    const comparison = elt('div')
    const before = []
    const loadEarlier = async (cursor) => {
      const q = new URLSearchParams({ brandId: run.brandId, end: run.startedAt, limit: 50 })
      if (cursor) q.set('cursor', cursor)
      const page = await api('/runs?' + q)
      for (const item of page.items)
        if (item.runId !== id) {
          before.push(item)
          prior.append(
            opt(before.length - 1, stamp(item.startedAt) + ' · v' + item.version + ' · ' + item.runId.slice(-6))
          )
        }
      comparison.replaceChildren(
        label(t('基准轮次', 'Baseline'), prior),
        ...(page.nextCursor ? [btn(t('更早的轮次', 'Earlier runs'), () => loadEarlier(page.nextCursor))] : [])
      )
    }
    const invalidate = () => {
      preview.replaceChildren()
      actions.replaceChildren()
    }
    let generation = 0
    const fields = section(
      elt('h2', t('公开范围', 'Publication settings')),
      small(
        t(
          '默认只发布汇总。每条摘录和直接引用均需单独选择。',
          'Only the summary is public by default. Select each excerpt and reference separately.'
        )
      ),
      toolbar(
        label(t('报告标题', 'Report title'), title),
        label(t('机构', 'Agency'), agency),
        label(t('署名', 'Signature'), signature)
      ),
      toolbar(
        label(t('语言', 'Language'), lang),
        label(t('链接有效期', 'Link lifetime'), duration),
        elt('label', white, ' ', t('隐藏平台标识', 'Hide platform branding'))
      ),
      elt('h3', t('可选证据', 'Optional evidence')),
      evidence,
      elt('h3', t('发布追踪与复测', 'Publication retest')),
      (run.publications || []).length
        ? toolbar(label(t('已登记页面', 'Registered page'), publication), comparison)
        : small(
            t(
              '本轮未授权发布登记。请在桌面端登记网址与时间并同步，再选择对照轮次。',
              'Sync a registered URL and publication date from the desktop app to compare runs.'
            )
          )
    )
    fields.addEventListener('input', () => {
      generation++
      invalidate()
    })
    const build = btn(
      t('生成私有预览', 'Preview privately'),
      async () => {
        const seq = ++generation
        invalidate()
        const data = {
          runId: id,
          version: run.version,
          title: title.value.trim(),
          language: lang.value,
          agency: agency.value.trim(),
          signature: signature.value.trim(),
          whiteLabel: white.checked,
          expiresAt: Math.floor(Date.now() / 1000) + Number(duration.value) * 86400,
          excerpts: texts
            .filter((x) => x.excerpt.value.trim())
            .map((x) => ({ recordId: x.recordId, text: x.excerpt.value.trim() })),
          citations: links.filter((x) => x.check.checked).map((x) => ({ recordId: x.recordId, index: x.index }))
        }
        if (publication.value !== '') {
          const other = before[prior.value]
          if (!other) throw Error(t('请选择基准轮次', 'Select a baseline'))
          const page = run.publications[publication.value]
          data.comparison = {
            runId: other.runId,
            version: other.version,
            url: page.url,
            publishedAt: page.publishedAt
          }
        }
        const result = await api('/reports/preview', 'POST', data)
        if (seq !== generation) return
        const requestId = crypto.randomUUID()
        preview.replaceChildren(render(result.content, true))
        actions.replaceChildren(
          row(
            small(
              t(
                '请核对以上公开内容，修改后需要重新预览。',
                'Check the public content above. Changes require another preview.'
              )
            ),
            btn(
              t('确认发布此版本', 'Publish this version'),
              async () => {
                if (
                  generation !== seq ||
                  !confirm(
                    t(
                      '生成任何持有链接的人都能读取的固定报告？',
                      'Publish this fixed report for anyone with the link?'
                    )
                  )
                )
                  return
                fields.inert = true
                try {
                  await api('/reports', 'POST', { ...data, previewDigest: result.previewDigest, requestId })
                } catch (e) {
                  if (e.status === 409) invalidate()
                  throw e
                } finally {
                  fields.inert = false
                }
                if (current !== selection) return
                generation++
                invalidate()
                await published(id)
                reports.scrollIntoView()
              },
              'primary'
            )
          )
        )
        preview.scrollIntoView()
      },
      'primary'
    )
    build.disabled = !me.canPublish
    const m = run.metrics
    fields.append(build)
    if (!me.canPublish)
      fields.append(
        small(
          t(
            '当前权益不能新增发布。已有链接仍可撤销。',
            'Publishing is unavailable. Existing links can still be revoked.'
          )
        )
      )
    root.replaceChildren(
      back,
      elt('h1', run.brand + ' · v' + run.version),
      small(
        stamp(run.startedAt),
        ' · ',
        run.metricVersion,
        ' · ',
        t('可核验 ', 'Verifiable '),
        m.total,
        ' / ',
        run.plannedSteps,
        ' · ',
        t('缺少原文 ', 'Unavailable '),
        run.unverifiable
      ),
      fields,
      preview,
      actions,
      reportList(),
      section(
        btn(
          t('删除云端批次', 'Delete cloud run'),
          async () => {
            if (
              !confirm(
                t(
                  '删除云端批次并撤销 ' + run.publishedCount + ' 份关联报告？此操作无法撤销。',
                  'Delete this cloud run and revoke ' + run.publishedCount + ' linked report(s)? This cannot be undone.'
                )
              )
            )
              return
            await api('/runs/' + path(id) + '?confirm=true', 'DELETE')
            await go('')
          },
          'danger'
        )
      )
    )
    await Promise.all([published(id), run.publications?.length && loadEarlier('')])
  }
  try {
    document
      .getElementById('nav')
      .append(
        h('a', { href: '/app' }, 'BrandCiteLab'),
        h('a', { href: '/app' }, t('返回控制台', 'Console')),
        languageLink
      )
    root.textContent = loading
    me = await api('/entitlements')
    for (const b of me.brands) brand.append(opt(b.id, b.name + ' · ' + String(b.id).slice(-6)))
    await open()
  } catch (e) {
    alertUser(e)
    if (root.textContent === loading) root.replaceChildren(btn(t('返回批次', 'All runs'), () => go('')))
  }
})()
