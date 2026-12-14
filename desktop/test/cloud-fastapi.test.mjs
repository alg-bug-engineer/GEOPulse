// Run from desktop/ using ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron --test test/cloud-fastapi.test.mjs.
// Uses only a loopback listener and new, temporary databases. No .env,
// browser profile, API key, mail provider, payment gateway or external account.
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { createHarness, clockAt } from './harness.mjs'

const server = path.resolve(import.meta.dirname, '../../server')
const python = process.env.GEOPULSE_TEST_PYTHON || path.join(server, '.venv/bin/python')
const setup = `
import asyncio, time, uvicorn, app, db
db.init_db()
now = int(time.time())
with db.get_conn() as con:
    for uid in (1,2):
        email = f"local{uid}@example.org"
        con.execute("""INSERT INTO users(id,email,plan,credits,created_at,plan_expires_at)
                    VALUES (?,?,'pro',12,?,?)""",(uid,email,now,now+3600))
        con.execute("INSERT INTO sessions VALUES (?,?,?,?)",(f"browser-{uid}",uid,now,now+3600))
        for _ in range(3):
            con.execute("INSERT INTO auth_codes(email,code,expires_at,created_at) VALUES (?,'123456',?,?)",
                        (email, now+3600, now))
class TestServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets)
        print(self.servers[0].sockets[0].getsockname()[1], flush=True)
server = TestServer(uvicorn.Config(app.app,host='127.0.0.1',port=0,log_level='error',access_log=False))
asyncio.run(server.serve())
`

async function loopback(t, tmpDir) {
  const proc = spawn(python, ['-u', '-c', setup], {
    cwd: server,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      PATH: process.env.PATH,
      PYTHONDONTWRITEBYTECODE: '1',
      BCL_PILOT_ONLY: '0',
      BCL_DB_PATH: path.join(tmpDir, 'api.db'),
      BCL_ANALYTICS_DB_PATH: path.join(tmpDir, 'analytics.db')
    }
  })
  t.after(async () => {
    if (proc.exitCode === null && proc.signalCode === null && proc.pid) {
      const stopped = once(proc, 'exit')
      proc.kill('SIGTERM')
      await stopped
    }
  })
  const [line] = await Promise.race([
    once(proc.stdout, 'data', { signal: AbortSignal.timeout(15000) }),
    once(proc, 'exit').then(() => {
      throw Error('临时 FastAPI 未成功启动')
    })
  ])
  const port = line.toString().trim()
  assert.match(port, /^[1-9]\d{1,4}$/)
  return 'http://127.0.0.1:' + port
}

it(
  'T10–T14 DesktopCloud ↔ FastAPI private versions, isolation, conflicts, publication pairs and revocation',
  {
    skip:
      !process.env.GEOPULSE_TEST_PYTHON && !fs.existsSync(python)
        ? 'Set GEOPULSE_TEST_PYTHON to a Python with server requirements'
        : false,
    timeout: 30000
  },
  async (t) => {
    const h = await createHarness()
    const base = await loopback(t, h.tmpDir)
    const oldOrigin = process.env.GEOPULSE_API_ORIGIN
    const nativeFetch = globalThis.fetch
    const calls = []
    let offline = false,
      loseReceipt = false
    process.env.GEOPULSE_API_ORIGIN = base
    globalThis.fetch = async (url, options) => {
      if (new URL(url).origin !== base || options.redirect !== 'error') throw Error('Local server only')
      if (offline) throw Error('Simulated offline')
      const pathname = new URL(url).pathname
      if (pathname.includes('/runs/') && options.body)
        calls.push({ pathname, body: JSON.parse(options.body) })
      const response = await nativeFetch(url, options)
      if (loseReceipt && pathname.endsWith('/commit') && response.ok) {
        loseReceipt = false
        await response.text()
        throw Error('Lost receipt')
      }
      return response
    }
    h.app.isPackaged = false
    const db = new h.VaultDatabase(path.join(h.tmpDir, 'vault.sqlite'))
    const cloud = new h.DesktopCloud(db)
    t.after(() => {
      cloud.close()
      db.close()
      globalThis.fetch = nativeFetch
      if (oldOrigin === undefined) delete process.env.GEOPULSE_API_ORIGIN
      else process.env.GEOPULSE_API_ORIGIN = oldOrigin
      h.cleanup()
    })
    const account = db.createAccount({ platform: 'doubao', displayName: 'PRIVATE name' })
    const p = db.upsertProject({
      name: '测试品牌',
      ownedDomains: ['example.org'],
      realSellingPoints: 'PRIVATE context'
    })
    const projectId = p.id
    db.bulkUpsertPrompts(projectId, [{ text: '有哪些推荐的品牌？', stage: '选品', enabled: true }])
    const [prompt] = db.listPrompts(projectId)
    const now = Math.floor(Date.now() / 1000)
    const iso = (at) => new Date(at * 1000).toISOString()
    const setTime = clockAt(t, iso(now - 200))
    const publication = { url: 'https://example.org/new', publishedAt: now - 100 }
    const patrol = (at, after) => {
      setTime(iso(at))
      const { batch, taskIds } = db.patrol.create(
        p,
        { projectId, promptScope: 'all_enabled', autoAnalyze: false, platforms: ['doubao'] },
        [{ slot: 0, platformKey: 'doubao', platformLabel: '豆包', prompt, account }],
        {}
      )
      const id = randomUUID()
      const cite = after ? publication.url : 'https://example.org/other'
      const link = {
        url: cite + '?utm_medium=PRIVATE',
        title: '网页',
        domain: 'example.org',
        channelCategory: '官网',
        contentFormat: '文章',
        citeType: 'cited'
      }
      db.saveConversationResult(
        {
          id,
          projectId,
          batchId: batch.id,
          promptId: prompt.id,
          accountId: account.id,
          platformKey: 'doubao',
          platform: '豆包',
          stage: prompt.stage,
          promptText: prompt.text,
          status: 'success',
          answerMarkdown: '推荐测试品牌。未选的回答后半句。',
          capturedAt: iso(at + 1),
          errorCode: null,
          mentioned: true,
          recommended: true,
          auditNote: 'PRIVATE note',
          thinkingText: 'PRIVATE thought',
          conversationUrl: 'https://example.org/PRIVATE',
          rawSseExcerpt: 'PRIVATE stream',
          captureMethod: 'test',
          fanoutQueries: [],
          assessmentSource: 'rule'
        },
        [link, { ...link, url: publication.url, citeType: 'retrieved_only' }],
        db.patrol.begin(taskIds[0])
      )
      db.archive.begin({ kind: '搜索结论', provider: 'baidu', project: projectId }, { query: 'PRIVATE' })(
        'success',
        { engine: 'baidu', at: iso(at + 1), query: 'PRIVATE', hits: [{ url: publication.url }] }
      )
      db.updateBatch(batch.id, { status: 'completed', finishedAt: iso(at + 2) })
      return { batchId: batch.id, id }
    }
    const cmd = (type, data = {}) => cloud.invoke({ type, projectId, ...data })
    const login = (uid) => cmd('login', { email: 'local' + uid + '@example.org', code: '123456' })
    let secondDevice
    const http = async (path, method = 'GET', body, user = 1, expected = 200) => {
      const res = await globalThis.fetch(base + '/api/v1' + path, {
        method,
        redirect: 'error',
        headers: {
          ...(user
            ? { Authorization: 'Bearer ' + (user === 'desktop' ? secondDevice : 'browser-' + user) }
            : {}),
          'Content-Type': 'application/json'
        },
        body: body && JSON.stringify(body)
      })
      assert.equal(res.status, expected, path.split('/')[1] + ' ' + method + ' returned ' + res.status)
      return res.json()
    }
    const scope = { answers: true, citations: true, publications: true, searches: true }
    assert.equal((await login(1)).account.id, 1)
    assert.ok((await cmd('bind', { scope })).binding)
    const first = patrol(now - 200, false)
    loseReceipt = true
    assert.equal((await cmd('refresh')).runs[0].state, 'pending')
    const prior = (await cmd('retry')).runs[0]
    assert.equal(prior.version, 1)
    assert.equal((await http('/runs')).items.length, 1)
    db.upsertWorkItem({
      projectId,
      title: 'PRIVATE plan',
      why: 'PRIVATE',
      publishedAt: iso(publication.publishedAt),
      publishedUrl: publication.url
    })
    const second = patrol(now - 50, true)
    offline = true
    assert.equal((await cmd('refresh')).runs[0].state, 'pending')
    await cmd('logout')
    offline = false
    assert.deepEqual((await login(2)).runs, [])
    await http('/runs/' + prior.runId, 'GET', undefined, 2, 404)
    await http('/runs/' + prior.runId + '?confirm=true', 'DELETE', undefined, 2, 404)
    assert.equal((await http('/runs', 'GET', undefined, 2)).items.length, 0)
    await cmd('logout')
    const a = await login(1)
    const current = a.runs.find((r) => r.batchId === second.batchId)
    assert.equal(current.version, 1)
    const endpoint = '/runs/' + current.runId
    const privateRun = await http(endpoint)
    assert.equal(privateRun.metrics.total, 1)
    assert.equal(privateRun.records.length, 1)
    assert.doesNotMatch(JSON.stringify(privateRun), /PRIVATE/)
    assert.equal(privateRun.publications[0].publishedAt, publication.publishedAt)
    assert.equal(privateRun.promptVersion, (await http('/runs/' + prior.runId)).promptVersion)
    const recordId = privateRun.records[0].recordId
    const preview = {
      runId: current.runId,
      version: 1,
      title: '离线联调',
      language: 'zh',
      expiresAt: now + 3600,
      excerpts: [{ recordId, text: '推荐测试品牌。' }],
      citations: [{ recordId, index: 0 }],
      comparison: { runId: prior.runId, version: 1, ...publication }
    }
    const draft = await http('/reports/preview', 'POST', preview)
    assert.equal(draft.content.comparison.paired, 1)
    assert.equal(draft.content.comparison.before.direct, 0)
    assert.equal(draft.content.comparison.after.direct, 1)
    assert.equal(draft.content.comparison.after.search, 1)
    assert.equal(draft.content.comparison.after.searchTotal, 1)
    h.dialog.path = path.join(h.tmpDir, 'private.html')
    await cmd('exportFrozen', { batchId: second.batchId, version: 1 })
    const frozen = fs.readFileSync(h.dialog.path, 'utf8')
    assert.match(frozen, /同题有效配对 1 组/)
    assert.match(frozen, /发布前<\/td><td>0 \/ 1/)
    assert.match(frozen, /发布后<\/td><td>1 \/ 1/)
    const report = await http('/reports', 'POST', {
      ...preview,
      requestId: randomUUID(),
      previewDigest: draft.previewDigest
    })
    const publicUrl = '/public/reports/' + report.token
    const visible = await http(publicUrl, 'GET', undefined, 0)
    assert.deepEqual(visible.content, draft.content)
    assert.doesNotMatch(JSON.stringify(visible), /PRIVATE|未选的回答|answerMarkdown|promptText/)
    const stale = await http('/reports/preview', 'POST', preview)
    // A second approved session advances this run, causing a real revision conflict.
    const { id, secret } = await http('/devices/bindings', 'POST', { deviceName: 'Test second desktop' })
    secondDevice = (await http('/devices/exchange', 'POST', { id, secret }, 0)).token
    const chunk = calls.find((c) => c.pathname.endsWith(endpoint + '/chunks/0')).body
    const manifest = calls.find((c) => c.pathname.endsWith(endpoint + '/commit')).body
    const record = JSON.parse(chunk.data)[0]
    assert.doesNotMatch(JSON.stringify(calls), /PRIVATE|rawSseExcerpt|thinkingText|conversationUrl|auditNote|accountName|proxyUrl|apiKey/i)
    const keys = (item) => Object.keys(item || {}).sort()
    t.diagnostic('SYNC_FIELDS ' + JSON.stringify({
      chunk: keys(chunk), commit: keys(manifest), record: keys(record),
      citation: keys(record.citations[0]), publication: keys(manifest.publications[0]),
      search: keys(manifest.searches[0]), brand: keys(manifest.brand),
    }))
    const data = JSON.stringify([{ ...record, answerMarkdown: '另一设备的记录' }])
    const digest = createHash('sha256').update(data).digest('hex')
    await http(
      endpoint + '/chunks/0',
      'PUT',
      { ...chunk, revision: 2, baseVersion: 1, data, digest },
      'desktop'
    )
    await http(
      endpoint + '/commit',
      'POST',
      { ...manifest, revision: 2, baseVersion: 1, chunkDigests: [digest] },
      'desktop'
    )
    await http(
      '/reports',
      'POST',
      { ...preview, previewDigest: stale.previewDigest, requestId: randomUUID() },
      1,
      409
    )
    db.saveHumanAudit(second.id, { mode: 'missed' })
    assert.equal((await cmd('refresh')).runs[0].state, 'conflict')
    const latest = await cmd('resolve', { batchId: second.batchId })
    assert.deepEqual(latest.runs[0].frozenVersions, [3, 1])
    assert.equal((await http(endpoint)).records[0].humanAudited, true)
    assert.deepEqual(await http(publicUrl, 'GET', undefined, 0), visible)
    // A predates publication. B and C both follow it, so the default C → B
    // comparison has no valid before sample. C → A may be derived offline.
    const third = patrol(now - 20, true)
    const state = await cmd('refresh')
    assert.equal(state.runs.find((r) => r.batchId === third.batchId).version, 1)
    const requestCount = calls.length
    const readExport = () => fs.readFileSync(h.dialog.path, 'utf8')
    const thirdExport = { batchId: third.batchId, version: 1 }
    const baseline = { batchId: first.batchId, version: 1 }
    offline = true
    await cmd('exportFrozen', thirdExport)
    const originalThird = readExport()
    assert.match(originalThird, /同题有效配对 0 组/)
    assert.match(originalThird, /第 2 轮 v3/)
    await cmd('exportFrozen', { ...thirdExport, baseline })
    const compared = readExport()
    assert.match(compared, /本机对照副本 · 第 3 轮 v1/)
    assert.match(compared, /第 1 轮 v1/)
    assert.match(compared, /同题有效配对 1 组/)
    assert.match(compared, /发布前<\/td><td>0 \/ 1/)
    assert.match(compared, /发布后<\/td><td>1 \/ 1/)
    assert.doesNotMatch(compared, /PRIVATE/)
    for (const invalid of [thirdExport, { ...baseline, version: 77 }, { ...baseline, batchId: 'unknown' }]) {
      await assert.rejects(cmd('exportFrozen', { ...thirdExport, baseline: invalid }))
      assert.equal(readExport(), compared)
    }
    await assert.rejects(cmd('exportFrozen', { ...baseline, baseline: thirdExport }))
    await cmd('exportFrozen', thirdExport)
    assert.equal(readExport(), originalThird)
    assert.equal(calls.length, requestCount)
    offline = false
    await cmd('deleteRun', { batchId: third.batchId })
    await assert.rejects(cmd('exportFrozen', { ...thirdExport, baseline }))
    await http('/reports/' + report.id, 'DELETE')
    await http(publicUrl, 'GET', undefined, 0, 404)
    await cmd('deleteRun', { batchId: second.batchId })
    await http(endpoint, 'GET', undefined, 1, 404)
    assert.ok(db.getConversationDetail(second.id))
    await cmd('unbind')
    await http('/runs/late/chunks/0', 'PUT', chunk, 'desktop', 409)
    assert.ok((await cmd('bind', { scope, brandId: a.binding.brandId })).binding)
    assert.deepEqual((await cmd('refresh')).runs, [])
    const { deviceId } = await cloud.authenticated('/api/v1/entitlements')
    await http('/devices/' + deviceId, 'DELETE')
    assert.equal((await cmd('refresh')).account, undefined)
    assert.equal(db.listBatches(projectId).length, 3)
    assert.equal((await http('/runs')).items.length, 1)
    assert.ok(db.getConversationDetail(first.id))
  }
)
