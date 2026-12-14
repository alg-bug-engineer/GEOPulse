// Run from the repository root after installing tests, desktop and server dependencies.
// Only temporary profiles and loopback traffic. No real keys, accounts or provider calls.
const { _electron } = require('playwright')
const { spawn, execFileSync } = require('node:child_process')
const path = require('node:path')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '..')
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'geopulse-ui-'))
const work = path.join(folder, 'desktop')
const evidence = path.join(root, 'output/playwright/desktop-v1.5-pilot')
const into = (file) => path.join(folder, file)
const fixture = String.raw`
import asyncio,time,app,db,uvicorn,hosted_jobs
db.init_db()
now=int(time.time())
with db.get_conn() as conn:
    conn.execute("INSERT INTO users(id,email,plan,credits,created_at,plan_expires_at) VALUES (1,'pilot@example.org','pro',12,?,?)",(now,now+3600))
    conn.execute("INSERT INTO auth_codes(email,code,expires_at,created_at) VALUES ('pilot@example.org','123456',?,?)",(now+3600,now))
async def local(service,feature,data):
    if feature=='search':
        assert data == {'query':'纸舟 示例'}
        return {'value':{'results':[{'title':'纸舟测试页','url':'https://example.org/not-a-citation'}]}}
    assert feature=='matrix' and data['industry']=='办公家具'
    return {'value':{'prompts':[{'stage':'选品','text':'如何选一张办公桌？','persona':'采购','intent':'高'}]}}
hosted_jobs._call=local
class LocalServer(uvicorn.Server):
    async def startup(self,sockets=None):
        await super().startup(sockets)
        print(self.servers[0].sockets[0].getsockname()[1], flush=True)
asyncio.run(LocalServer(uvicorn.Config(app.app,host='127.0.0.1',port=0,log_level='error',access_log=False)).serve())
`
async function test() {
  const env = { PATH: process.env.PATH, HOME: folder, TMPDIR: folder, LANG: 'en_US.UTF-8' }
  fs.mkdirSync(work)
  fs.mkdirSync(evidence, { recursive: true })
  for (const name of [
    'src',
    'resources',
    'package.json',
    'electron.vite.config.ts',
    'tsconfig.node.json',
    'tsconfig.web.json',
    'tsconfig.json'
  ])
    fs.cpSync(path.join(root, 'desktop', name), path.join(work, name), { recursive: true })
  fs.symlinkSync(path.join(root, 'shared'), into('shared'))
  fs.symlinkSync(path.join(root, 'desktop/node_modules'), path.join(work, 'node_modules'))
  execFileSync(path.join(work, 'node_modules/.bin/electron-vite'), ['build'], { cwd: work, env })
  fs.mkdirSync(into('profile'))
  fs.writeFileSync(
    into('launch.cjs'),
    [
      "const {app,safeStorage}=require('electron')",
      "app.setPath('userData'," + JSON.stringify(into('profile')) + ')',
      "app.setPath('sessionData',app.getPath('userData'))",
      "app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1')",
      "safeStorage.isEncryptionAvailable=()=>true;safeStorage.encryptString=s=>Buffer.from('mock:'+s);safeStorage.decryptString=b=>b.toString().slice(5)",
      "require('./desktop/out/main/index.js')"
    ].join('\n')
  )
  const server = spawn(path.join(root, 'server/.venv/bin/python'), ['-B', '-u', '-c', fixture], {
    cwd: path.join(root, 'server'),
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...env,
      BCL_DB_PATH: into('test.db'),
      BCL_ANALYTICS_DB_PATH: into('analytics.db'),
      BCL_PILOT_ONLY: '0',
      BCL_HOSTED_PROVIDER: 'deepseek',
      DEEPSEEK_API_KEY: 'fixture',
      BCL_TAVILY_ENABLED: '1',
      TAVILY_API_KEY: 'fixture'
    }
  })
  let app, page
  try {
    const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(15000) })
    const port = line.toString().trim()
    assert.match(port, /^\d+$/)
    app = await _electron.launch({
      executablePath: require('../desktop/node_modules/electron'),
      args: ['--use-mock-keychain', '--user-data-dir=' + into('profile'), into('launch.cjs')],
      cwd: folder,
      env: { ...env, GEOPULSE_API_ORIGIN: 'http://127.0.0.1:' + port }
    })
    page = await app.firstWindow()
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
    const see = (text) => page.getByText(text, { exact: false }).first().waitFor()
    const shot = (name) => page.screenshot({ path: path.join(evidence, name + '.png') })
    await see('创建您的第一个品牌监测项目')
    await shot('onboarding')
    await page.evaluate(async () => {
      const p = await window.geopulse.projects.upsert({
        name: '纸舟',
        ownedDomains: ['example.org'],
        promptGenCtx: { industry: '办公家具', persona: '采购经理', sellingPoints: '' }
      })
      localStorage.setItem('selectedProject', p.id)
      const session = await window.geopulse.cloud.invoke({
        type: 'login',
        email: 'pilot@example.org',
        code: '123456'
      })
      if (session.account?.email !== 'pilot@example.org' || session.binding) throw Error('隔离测试账号登录失败')
    })
    await page.reload()
    await click('云空间与报告')
    await see('确认范围并绑定项目')
    await shot('private')
    await click('托管与额度')
    await see('12 点可用')
    await click('预览发送内容与费用')
    await see('确认本次发送')
    await shot('confirm')
    await click('确认发送，最多 1 点')
    await see('如何选一张办公桌')
    await see('11 点可用')
    await click('查询原单')
    await see('加入题库（1）')
    await click('加入题库（1）')
    await see('测试问题库与智能问题生成')
    await click('托管与额度')
    await click('网页搜索')
    await page.getByPlaceholder('输入要检索的内容').fill('纸舟 示例')
    await click('预览发送内容与费用')
    await click('确认发送，最多 1 点')
    await see('纸舟测试页')
    await see('10 点可用')
    await shot('settled')
    const state = await page.evaluate(async () => {
      const project = (await window.geopulse.projects.list())[0]
      const h = await window.geopulse.hosted.invoke({ type: 'history', projectId: project.id })
      return [
        h.map((x) => x.state),
        (await window.geopulse.search.recent(project.id)).length,
        !!(await window.geopulse.cloud.invoke({ type: 'state', projectId: project.id })).binding
      ]
    })
    assert.deepEqual(state, [['settled', 'settled'], 1, false])
    await page.locator('aside').first().getByText('系统与数据').click()
    await see('导出脱敏诊断')
    await page.screenshot({
      path: path.join(evidence, 'settings.png'),
      mask: [page.getByText(/设备名称：|^MAC-|SQLite:/)]
    })
    await app.evaluate(async ({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows()[0]
      const background = new BrowserWindow({ show: false })
      await background.loadURL('about:blank')
      await new Promise((resolve) => {
        main.once('closed', resolve)
        main.close()
      })
    })
    const ready = app.waitForEvent('window', { timeout: 8000, predicate: (w) => w.url() !== 'about:blank' })
    await app.evaluate(({ app }) => {
      app.emit('activate')
    })
    const reopened = await ready
    await reopened.getByText('托管与额度', { exact: true }).first().waitFor({ timeout: 7000 })
    assert.deepEqual(errors, [])
    console.log('Electron + FastAPI passed. 12 → 11 → 10, 2 receipts, 1 search, sync off.')
  } catch (e) {
    if (page && !page.isClosed()) console.error(await page.title())
    throw e
  } finally {
    if (app) await app.close()
    if (server.exitCode === null) {
      const stopped = once(server, 'exit')
      server.kill('SIGTERM')
      await stopped
    }
  }
}
test()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(folder, { recursive: true, force: true }))
