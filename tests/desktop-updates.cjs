// macOS arm64 integration. Builds two disposable, independently versioned
// packages unless a directory of prebuilt test fixtures is explicitly supplied.
// Exercises their compiled ASAR entry, preload and renderer on loopback only.
const { _electron } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '..'),
  desktop = path.join(root, 'desktop'),
  server = path.join(root, 'server')
const output = path.join(root, 'output/playwright/desktop-team-update')
const python = path.join(server, '.venv/bin/python')
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'geopulse-team-qa-'))
const here = (file) => path.join(scratch, file)
const fixtures = process.argv[2] ? path.resolve(process.argv[2]) : scratch
const keys = path.join(fixtures, 'key'),
  versions = path.join(fixtures, 'releases')
const previous = '1.5.5',
  next = '1.5.7'
const env = {
  PATH: process.env.PATH,
  HOME: scratch,
  TMPDIR: scratch,
  LANG: 'en_US.UTF-8',
  BCL_DESKTOP_UPDATE_DIR: here('feed')
}
function run(program, args, cwd) {
  return execFileSync(program, args, { cwd, env, encoding: 'utf8' })
}
function publish(...args) {
  return run(python, ['-B', 'ops/desktop_release.py', ...args], server)
}
function build() {
  const cli = (...args) =>
    execFileSync(process.execPath, ['scripts/team-release.mjs', ...args, '--key-dir', keys], {
      cwd: desktop,
      stdio: 'inherit'
    })
  cli('init')
  cli('adapter-init')
  for (const v of [previous, next])
    cli('build', v, '--output', versions, '--adapter-public', path.join(keys, 'adapter-public.pem'),
      '--notes', '优化报告预览和采集记录，修复断网后状态未刷新的问题。')
}
function openPackage(version) {
  const dir = path.join(versions, version)
  const zip = fs.readdirSync(dir).find((f) => /^[a-f0-9]{64}\.zip$/.test(f))
  const dest = here(version)
  fs.mkdirSync(dest)
  run('/usr/bin/ditto', ['-x', '-k', path.join(dir, zip), dest], scratch)
  return fs.realpathSync(path.join(dest, 'BrandCiteLab Desktop.app/Contents/Resources'))
}
const fixture = [
  'import asyncio,uvicorn,desktop_updates',
  'from fastapi import FastAPI',
  'app=FastAPI()',
  'app.include_router(desktop_updates.router)',
  'class Local(uvicorn.Server):',
  '    async def startup(self, sockets=None):',
  '        await super().startup(sockets)',
  '        print(self.servers[0].sockets[0].getsockname()[1],flush=True)',
  'asyncio.run(Local(uvicorn.Config(app,host="127.0.0.1",port=0,log_level="error",access_log=False)).serve())'
].join('\n')
async function test() {
  if (!process.argv[2]) build()
  fs.mkdirSync(output, { recursive: true })
  fs.mkdirSync(here('GEOPulse Desktop'))
  fs.mkdirSync(here('BrandCiteLab Desktop'))
  const old = openPackage(previous)
  const updated = openPackage(next)
  publish('init', path.join(keys, 'desktop-update-public.pem'))
  publish('publish', path.join(versions, previous))
  const service = spawn(python, ['-u', '-B', '-c', fixture], {
    env,
    cwd: server,
    stdio: ['ignore', 'pipe', 'inherit']
  })
  let instance, web
  try {
    const [line] = await once(service.stdout, 'data', { signal: AbortSignal.timeout(15000) })
    const port = line.toString().trim()
    assert.match(port, /^\d+$/)
    const start = async (resources) => {
      if (instance) await instance.close()
      // The test loader supplies the extracted application's metadata, rewrites
      // its fixed HTTPS origin to localhost, and intercepts the final Finder call.
      const script = here('runner.cjs')
      fs.writeFileSync(
        script,
        [
          "const {app,shell,dialog}=require('electron'),fs=require('node:fs')",
          'const failure=' + JSON.stringify(here('failure.log')),
          "dialog.showErrorBox=(title,body)=>{fs.appendFileSync(failure,title+' '+body);app.exit(1)}",
          "process.on('uncaughtException',err=>{fs.appendFileSync(failure,err.stack);app.exit(1)})",
          'const resources=' + JSON.stringify(resources),
          "const bundle=resources+'/app.asar'",
          "app.setPath('appData'," + JSON.stringify(scratch) + ')',
          "app.setPath('userData'," + JSON.stringify(here('BrandCiteLab Desktop')) + ')',
          "app.setPath('sessionData',app.getPath('userData'))",
          "app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1')",
          "Object.defineProperty(app,'isPackaged',{value:true})",
          "Object.defineProperty(process,'resourcesPath',{value:resources})",
          'app.getAppPath=()=>bundle',
          "app.getVersion=()=>JSON.parse(fs.readFileSync(bundle+'/package.json')).version",
          'globalThis.stats={checks:0,downloads:0,opened:0}',
          "shell.openPath=async file=>{if(!file.startsWith(app.getPath('userData')+'/desktop-updates/')||!file.endsWith('.dmg'))throw Error('bad installer'); stats.opened++;return ''}",
          'const original=globalThis.fetch',
          'globalThis.fetch=async(url,options)=>{',
          " const u=new URL(url); if(u.origin!=='https://brandcitelab.com'||!u.pathname.startsWith('/api/v1/desktop-updates/')||u.search)throw Error('Unexpected destination')",
          " if(u.pathname.endsWith('/latest'))stats.checks++;else stats.downloads++",
          " const res=await original('http://127.0.0.1:" + port + "'+u.pathname,options)",
          " return Object.defineProperty(res,'url',{value:String(url)})",
          '}',
          "require(bundle+'/out/main/index.js')"
        ].join('\n')
      )
      instance = await _electron.launch({
        executablePath: require('../desktop/node_modules/electron'),
        args: ['--use-mock-keychain', script],
        cwd: scratch,
        env,
        timeout: 18000
      })
      // The renamed application must open the existing vault and browser sessions.
      for (const key of ['userData', 'sessionData']) {
        assert.equal(await instance.evaluate(({ app }, k) => app.getPath(k), key), here('GEOPulse Desktop'))
      }
      web = await instance.firstWindow({ timeout: 12000 })
      web.setDefaultTimeout(12000)
      await web.getByRole('heading', { name: '创建第一个品牌监测项目' }).first().waitFor()
    }
    const stats = () => instance.evaluate(() => globalThis.stats)
    async function expectPhase(phase) {
      const deadline = Date.now() + 30000
      let state
      do {
        state = await web.evaluate(() => window.geopulse.updates.status())
        if (state.phase === phase || ['failed', 'disabled'].includes(state.phase)) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      } while (Date.now() < deadline)
      assert.equal(state.phase, phase, JSON.stringify(state))
      return state
    }
    const click = (name) => web.getByRole('button', { name, exact: true }).first().click()
    await start(old)
    assert.equal((await expectPhase('current')).currentVersion, previous)
    assert.deepEqual(await stats(), { checks: 1, downloads: 0, opened: 0 })
    publish('publish', path.join(versions, next))
    await start(old)
    const s = await expectPhase('ready')
    assert.equal(s.version, next)
    assert.equal(s.mode, 'dmg')
    assert.deepEqual(await stats(), { checks: 1, downloads: 1, opened: 0 })
    const cache = here('GEOPulse Desktop/desktop-updates')
    const installer = fs.readdirSync(cache).find((f) => f.endsWith('.dmg'))
    const bytes = fs.readFileSync(path.join(cache, installer))
    assert.equal(bytes.length, s.size)
    assert.ok(fs.existsSync(path.join(versions, next, createHash('sha256').update(bytes).digest('hex') + '.dmg')))
    await web
      .getByText('v' + next + ' 已下载并通过校验')
      .first()
      .waitFor()
    await web.screenshot({ path: path.join(output, 'ready.png') })
    await click('查看详情')
    await web.getByRole('region', { name: '桌面应用更新' }).screenshot({ path: path.join(output, 'settings.png') })
    publish('pause')
    await click('打开安装包')
    await expectPhase('failed')
    assert.equal((await stats()).opened, 0)
    publish('resume')
    await click('重试更新')
    await expectPhase('ready')
    await click('打开安装包')
    await expectPhase('opened')
    assert.deepEqual(await stats(), { checks: 4, downloads: 1, opened: 1 })
    await start(old)
    await expectPhase('ready')
    assert.deepEqual(await stats(), { checks: 1, downloads: 0, opened: 0 })
    await click('稍后')
    await web.getByRole('button', { name: '查看详情', exact: true }).waitFor({ state: 'hidden' })
    await web.getByText('系统与数据', { exact: true }).first().click()
    await web.getByRole('region', { name: '桌面应用更新' }).getByRole('button', { name: '打开安装包' }).waitFor()
    await web.getByText('概览', { exact: true }).first().click()
    await web.getByRole('heading', { name: '创建第一个品牌监测项目' }).first().waitFor()
    assert.equal(await web.getByRole('button', { name: '查看详情', exact: true }).count(), 0)
    await start(updated)
    assert.equal((await expectPhase('current')).currentVersion, next)
    assert.deepEqual(await stats(), { checks: 1, downloads: 0, opened: 0 })
    console.log(
      'PASS Electron/FastAPI ' +
        previous +
        ' → ' +
        next +
        '; ' +
        bytes.length +
        ' DMG bytes; pause prevented opening; cache reused; no same-version download.'
    )
  } finally {
    if (fs.existsSync(here('failure.log')))
      console.error(fs.readFileSync(here('failure.log'), 'utf8').slice(0, 680))
    if (instance) await instance.close().catch(() => {})
    if (service.exitCode === null) {
      const exited = once(service, 'exit')
      service.kill('SIGTERM')
      await exited
    }
  }
}
test()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fs.rmSync(scratch, { recursive: true, force: true }))
