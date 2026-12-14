// Invoked by desktop_browser.py against its temporary loopback-only FastAPI instance.
async (launcher) => {
  const page = await launcher.context().browser().newPage({ timezoneId: "Asia/Taipei" })
  const { base, token, files } = __BOOTSTRAP__
  const check = (ok, message) => {
    if (!ok) throw Error(message)
  }
  const failures = []
  const allowLocal = (route) =>
    route.request().url().startsWith(base + '/') ? route.continue() : route.abort()
  const configure = async (tab) => {
    tab.setDefaultTimeout(4500)
    tab.on('pageerror', (err) => failures.push(err.message))
    await tab.route('**/*', allowLocal)
  }
  await configure(page)
  await page.addInitScript((ticket) => localStorage.setItem('bcl_token', ticket), token)
  const viewer = await page.context().browser().newPage({timezoneId: 'Asia/Taipei'})
  await configure(viewer)
  const checkWidth = async (tab, width) => {
    await tab.setViewportSize({width, height: 900})
    const actual = await tab.evaluate(() => document.documentElement.scrollWidth)
    check(actual === width, 'Horizontal overflow ' + actual + ' at ' + width)
  }
  const button = (name) => page.getByRole('button', {name, exact:true})
  const getJSON = async (url) => {
    const response = await viewer.request.get(base + url)
    check(response.status() === 200, 'Public response not available')
    return response.json()
  }
  const ticket = await (await viewer.request.post(base + '/api/v1/devices/bindings',
    {data:{deviceName:'Browser authorization sample'}})).json()
  await page.goto(base + ticket.verificationUrl)
  await page.locator('#allow').waitFor()
  check(await page.locator('#code').textContent() === ticket.code, 'Device verification code changed')
  const confirmed = page.waitForResponse(r=>r.url().endsWith('/confirm'))
  await page.locator('#allow').click()
  check((await confirmed).ok(), 'Device confirmation was rejected')
  const device = await (await viewer.request.post(base + '/api/v1/devices/exchange',
    {data:{id:ticket.id,secret:ticket.secret}})).json()
  check(!!device.token,'Browser confirmation did not grant a device session')
  await page.goto(base + '/app/desktop?lang=en')
  await page.getByText(/Authorized devices/).click()
  page.once('dialog', (dialog) => dialog.accept())
  const revoked = page.waitForResponse(r=>r.url().endsWith('/devices/' + device.deviceId))
  await page.locator('.row').filter({hasText:'Browser authorization sample'}).getByRole('button').click()
  check((await revoked).ok(), 'Device revocation failed')
  const blocked = await viewer.request.get(base + '/api/v1/entitlements',
    {headers:{Authorization:'Bearer ' + device.token}})
  check(blocked.status()===401,'Device stayed active after revocation')
  await page.getByText('Authorized devices · 1').waitFor()
  for (const lang of ['zh', 'en']) {
    const en = lang === 'en'
    const t = (zh, eng) => en ? eng : zh
    await page.goto(base + '/app/desktop?lang=' + lang)
    const review = button(t('查看与发布', 'Review and publish'))
    await review.first().waitFor()
    check(await review.count() === 2, 'Expected two synthetic desktop runs')
    for (const width of [390,1280]) await checkWidth(page, width)
    await page.getByLabel(t('来源', 'Source')).selectOption('chrome')
    await button(t('筛选', 'Apply')).click()
    await button(t('查看快照', 'View snapshot')).click()
    await page.getByText('Chrome · chrome-legacy').waitFor()
    await page.goto(base + '/app/desktop?lang=' + lang + '&run=followup')
    const preview = button(t('生成私有预览', 'Preview privately'))
    const publish = button(t('确认发布此版本', 'Publish this version'))
    await preview.waitFor()
    for (const width of [390,1280]) await checkWidth(page,width)
    await preview.click()
    await publish.waitFor()
    check(await page.locator('.paper blockquote').count() === 0, 'Excerpt preselected')
    const title = t('CloudSail · 11 月品牌监测月报', 'CloudSail · November visibility report')
    await page.getByLabel(t('报告标题', 'Report title')).fill(title)
    check(!(await publish.isVisible()), 'Edited settings kept a publishable preview')
    await page.getByLabel(t('机构', 'Agency')).fill(t('晴川研究社 · 示例月报', 'Clearbrook Research · Sample report'))
    await page.getByLabel(t('署名', 'Signature')).fill(t('数据来自合成样本', 'Prepared using synthetic evidence'))
    await page.locator('.choices summary').first().click()
    const excerpt = t('云帆协作支持跨部门共享看板。', 'CloudSail supports shared task boards.')
    await page.getByLabel(t('公开摘录', 'Public excerpt')).first().fill(excerpt)
    await page.locator('.choices input[type=checkbox]').first().check()
    await page.getByLabel(t('已登记页面', 'Registered page')).selectOption('0')
    await page.getByLabel(t('基准轮次', 'Baseline')).selectOption('0')
    await preview.click()
    await publish.waitFor()
    await page.locator('.paper .pair').waitFor()
    const measures = await page.locator('.paper .measure').allTextContents()
    await page.emulateMedia({media:'print'})
    check(await page.locator('.preview article').isVisible(), 'Empty preview print')
    check(!(await page.locator('.choices').isVisible()), 'Private evidence leaked to print')
    await page.emulateMedia({media:'screen'})
    page.once('dialog', (dialog) => dialog.accept())
    const published = page.waitForResponse((r) => r.url() === base + '/api/v1/reports' && r.request().method() === 'POST')
    await publish.click()
    const response = await published
    check(response.ok(), 'Publication failed')
    const receipt = await response.json()
    const url = receipt.url
    const locator = page.locator('a[href="' + url + '"]')
    await locator.waitFor()
    const report = await getJSON('/api/v1/public/reports/' + receipt.token)
    const text = JSON.stringify(report)
    for (const forbidden of ['UNSELECTED_ANSWER', 'SEARCH_ONLY', 'PRIVATE_SETTINGS', 'PRIVATE_QUERY',
      'promptText', 'recordId', 'userId', 'workspaceId', 'runId', 'answerMarkdown', 'demo@example.org']) {
      check(!text.includes(forbidden), 'Unapproved public field: ' + forbidden)
    }
    const {metrics, comparison, excerpts, citations} = report.content
    check(excerpts.length === 1 && excerpts[0].text === excerpt && citations.length === 1, 'Visibility selection changed')
    check(metrics.total === 9 && metrics.planned === 10 && metrics.official === 3, 'Wrong count')
    check(comparison.paired === 8 && comparison.before.direct === 1 && comparison.after.direct === 3, 'Pair mismatch')
    check(comparison.after.search === 1 && comparison.after.searchTotal === 2, 'Search dates outside the window')
    await viewer.goto(base + url)
    await viewer.locator('article.paper').waitFor()
    check((await viewer.title()).startsWith(title), 'White-label title missing')
    check(!(await viewer.locator('body').innerText()).includes('BrandCiteLab'), 'Platform mark visible')
    check((await viewer.locator('html').getAttribute('lang')).startsWith(lang), 'Wrong published language')
    check(JSON.stringify(await viewer.locator('.measure').allTextContents()) === JSON.stringify(measures),
      'Preview and public denominators diverged')
    for (const width of [390,1280]) {
      await checkWidth(viewer,width)
      // A single viewport avoids repeated tiles on some Chrome builds.
      const height = await viewer.evaluate(() => document.documentElement.scrollHeight)
      await viewer.setViewportSize({width, height})
      await viewer.screenshot({path:'sample-' + lang + '-' + width + '.png'})
    }
    await viewer.emulateMedia({media:'print'})
    check(!(await viewer.locator('button').isVisible()), 'Print contains controls')
    await viewer.pdf({path:'sample-' + lang + '.pdf', format:'A4', printBackground:true, displayHeaderFooter:false})
    await viewer.emulateMedia({media:'screen'})
    page.once('dialog', (dialog) => dialog.accept())
    await button(t('撤销', 'Revoke')).first().click()
    await locator.waitFor({state:'detached'})
    check((await viewer.request.get(base + url)).status() === 404, 'Revoked report remains visible')
    check((await viewer.request.get(base + '/api/v1/public/reports/' + receipt.token)).status() === 404,
      'Revoked public JSON still accessible')
  }
  await page.close()
  await viewer.close()
  const replay = __CHROME_TEST__
  const chrome = await replay({ launcher, base, token, check, configure, files })
  check(!failures.length, failures.join(', '))
  return {result:'Q3_BROWSER_PASSED', chrome}
}
