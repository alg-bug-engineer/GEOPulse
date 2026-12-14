import { before, after, it } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { createHarness } from './harness.mjs'

let h
before(async () => {
  h = await createHarness()
})
after(() => h?.cleanup())
const minimal = { answers: false, citations: false, searches: false, publications: false }
const full = { answers: true, citations: true, searches: true, publications: true }
const digest = (data) => createHash('sha256').update(data).digest('hex')

function stableJSON(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJSON).join(',') + ']'
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + stableJSON(value[key]))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}
function fixture(t) {
  const file = path.join(h.tmpDir, randomUUID() + '.sqlite')
  let db = new h.VaultDatabase(file),
    cloud = new h.DesktopCloud(db)
  const account = db.createAccount({
    platform: 'doubao',
    displayName: 'PRIVATE login',
    proxyUrl: 'http://PRIVATE.proxy'
  })
  const project = db.upsertProject({
    name: '品牌甲',
    ownedDomains: ['example.org'],
    realSellingPoints: 'PRIVATE dossier'
  })
  const projectId = project.id
  db.bulkUpsertPrompts(projectId, [{ text: '推荐什么商品', stage: '选品', enabled: true }])
  const [prompt] = db.listPrompts(projectId)
  const calls = [],
    bindings = [],
    receipts = new Map()
  const mock = { user: 1, online: true, rights: true, pending: false, version: 0 }
  const real = globalThis.fetch
  globalThis.fetch = async (url, opts) => {
    const { pathname, origin } = new URL(url)
    const body = opts.body ? JSON.parse(opts.body) : undefined
    const token = opts.headers.Authorization
    const method = opts.method
    calls.push({ pathname, body, method, token, url, origin, opts })
    if (!mock.online) throw Error('PRIVATE network details')
    const user = mock.user,
      deviceId = 'device-' + user,
      workspaceId = 'space-' + user
    const json = (value, status = 200) => Response.json(value, { status })
    if (pathname === '/api/auth/request-code') return json({ devCode: 'PRIVATE code' })
    if (pathname === '/api/auth/verify') return json({ token: 'PRIVATE temp' })
    if (pathname === '/api/auth/logout') return json({ ok: true })
    if (pathname === '/api/v1/devices/bindings')
      return json({
        id: 'ticket',
        secret: 'PRIVATE secret',
        expiresAt: Date.now() / 1000 + 600,
        code: 'A837D0',
        verificationUrl: 'http://example.net/PRIVATE'
      })
    if (pathname === '/api/v1/devices/exchange')
      return mock.pending
        ? json({ pending: true }, 202)
        : json({ deviceId, workspaceId, token: 'PRIVATE device-' + user })
    if (mock.revoked || token !== 'Bearer PRIVATE device-' + user)
      return json({ detail: 'PRIVATE auth' }, 401)
    if (pathname.startsWith('/api/v1/devices/')) return json({ ok: true })
    if (pathname === '/api/v1/usage/balance')
      return json({ available: 8, retained: 200, reserved: 3, services: { provider: 'PRIVATE' } })
    if (pathname === '/api/v1/entitlements')
      return json({
        userId: user,
        deviceId,
        workspaceId,
        email: 'user' + user + '@example.org',
        plan: 'pro',
        planExpiresAt: null,
        credits: 13,
        balance: { available: 13, retained: 200, reserved: 2, internal: 'PRIVATE ledger' },
        canSync: mock.rights,
        canPublish: true,
        brands: [{ id: 9, name: '品牌甲', internal: 'PRIVATE' }],
        bindings: bindings.filter((b) => b.workspaceId === workspaceId)
      })
    if (pathname === '/api/v1/projects/bind') {
      const version = ++mock.version
      const b = { ...body, brandId: 9, bindingId: 'binding-' + version, bindingVersion: version, workspaceId }
      bindings.push(b)
      return json(b)
    }
    if (pathname.startsWith('/api/v1/projects/bindings/')) {
      const i = bindings.findIndex((b) => pathname.endsWith('/' + b.bindingId))
      if (i >= 0) bindings.splice(i, 1)
      return json({ ok: true })
    }
    const [, runId, suffix] = pathname.match(/^\/api\/v1\/runs\/([^/]+)(.*)$/) || []
    if (method === 'DELETE') return json({ ok: true })
    if (method === 'GET') return json({ runId, revision: 10, version: 7 })
    const revision = body.revision
    if (mock.conflict) return json({ detail: 'PRIVATE conflict' }, 409)
    if (suffix.startsWith('/chunks/')) {
      await mock.beforeChunk?.()
      return json({
        runId,
        revision,
        digest: digest(body.data),
        accepted: JSON.parse(body.data).length,
        index: Number(suffix.split('/').at(-1))
      })
    }
    if (suffix === '/commit') {
      const key = [user, runId, revision].join('/')
      const accepted = calls
        .filter(
          (c) => c.pathname.startsWith('/api/v1/runs/' + runId + '/chunks/') && c.body.revision === revision
        )
        .slice(-body.chunkCount)
        .reduce((n, c) => n + JSON.parse(c.body.data).length, 0)
      const ack = {
        runId,
        revision,
        digest: mock.badDigest
          ? 'a'.repeat(64)
          : digest(stableJSON({ searches: null, publications: null, ...body })),
        accepted,
        version: body.baseVersion + 1
      }
      receipts.set(key, ack)
      if (mock.drop) throw Error('PRIVATE missing receipt')
      return json(mock.invalidAck ? { ...ack, accepted: 0 } : ack)
    }
    return json({ error: 'PRIVATE unexpected' }, 404)
  }
  t.after(() => {
    cloud.close()
    if (db.db.open) db.close()
    globalThis.fetch = real
    h.safeStorage.available = true
    h.app.isPackaged = true
  })
  function create(total = 1) {
    const options = {
      projectId,
      autoAnalyze: false,
      platforms: ['doubao'],
      promptScope: 'all_enabled',
      analysisTarget: { providerId: 'PRIVATE vendor', baseUrl: 'PRIVATE proxy', model: 'PRIVATE model' }
    }
    return db.patrol.create(
      db.getProject(projectId),
      options,
      Array.from({ length: total }, (_, slot) => ({
        platformKey: 'doubao',
        platformLabel: '豆包',
        slot,
        prompt,
        account
      })),
      {}
    )
  }
  function finish({ batch, taskIds }, answer = '最终回答示例') {
    const ids = taskIds.map((taskId, i) => {
      const id = randomUUID()
      db.saveConversationResult(
        {
          id,
          projectId,
          batchId: batch.id,
          accountId: account.id,
          promptId: prompt.id,
          platform: '豆包',
          platformKey: 'doubao',
          stage: '选品',
          promptText: prompt.text,
          status: 'success',
          errorCode: null,
          capturedAt: new Date().toISOString(),
          captureMethod: 'dom',
          answerMarkdown: answer + i,
          conversationUrl: 'https://example.org/PRIVATE',
          thinkingText: 'PRIVATE thought',
          fanoutQueries: ['PRIVATE query'],
          rawSseExcerpt: 'PRIVATE stream',
          auditNote: 'PRIVATE note',
          assessmentSource: 'rule',
          assessmentVersion: 'rule-v1',
          humanAudited: false,
          entityTags: {},
          competitorsFound: [],
          recommended: false,
          misidentified: false,
          mentioned: false,
          citedBrand: false,
          recommendRank: 0,
          lossReason: 'PRIVATE reason'
        },
        [
          {
            url: 'https://example.org/article?utm_source=PRIVATE',
            title: '来源',
            domain: 'example.org',
            channelCategory: '官网',
            contentFormat: '文章',
            citeType: 'cited'
          },
          {
            url: 'https://example.org/article?token=PRIVATE',
            title: '密钥',
            domain: 'example.org',
            channelCategory: '官网',
            contentFormat: '文章',
            citeType: 'retrieved_only'
          }
        ],
        db.patrol.begin(taskId)
      )
      return id
    })
    db.updateBatch(batch.id, { status: 'completed', finishedAt: new Date().toISOString() })
    return { batchId: batch.id, ids }
  }
  const cmd = (type, body = {}) => cloud.invoke({ type, projectId, ...body })
  return {
    mock,
    calls,
    bindings,
    receipts,
    create,
    finish,
    cmd,
    projectId,
    get db() {
      return db
    },
    get cloud() {
      return cloud
    },
    login: (user) => {
      mock.user = user
      return cmd('login', { email: 'user' + user + '@example.org', code: '123456' })
    },
    bind: (scope) => cmd('bind', { scope }),
    chunks: () => calls.filter((c) => c.pathname.includes('/chunks/')),
    commits: () => calls.filter((c) => c.pathname.endsWith('/commit')),
    reopen() {
      cloud.close()
      db.close()
      db = new h.VaultDatabase(file)
      cloud = new h.DesktopCloud(db)
    }
  }
}

it('T16 hosted balance refresh also updates the workspace and offline cache', async (t) => {
  const f = fixture(t)
  await f.login(1)
  await f.cloud.authenticated('/api/v1/usage/balance')
  for (const offline of [false, true]) {
    if (offline) {
      f.mock.online = false
      f.reopen()
    }
    const { account } = await f.cmd('state')
    assert.equal(account.credits, 8)
    assert.deepEqual(account.balance, { available: 8, retained: 200, reserved: 3 })
    assert.doesNotMatch(JSON.stringify(account), /PRIVATE/)
  }
})

it('T10 browser codes stay separate from secrets and device revocation only signs out the cloud user', async (t) => {
  const f = fixture(t)
  h.safeStorage.available = false
  await assert.rejects(f.cmd('browser'), /钥匙串/)
  assert.equal(f.calls.length, 0)
  h.safeStorage.available = true
  f.mock.pending = true
  let state = await f.cmd('browser')
  assert.equal(state.browserCode, 'A837D0')
  assert.ok(state.browserPending)
  assert.equal(h.shell.opened, 'https://brandcitelab.com/device?id=ticket')
  state = await f.cmd('exchange')
  assert.ok(state.browserPending && !state.account)
  f.mock.pending = false
  state = await f.cmd('exchange')
  assert.equal(state.account.id, 1)
  assert.deepEqual(state.account.balance, { available: 13, retained: 200, reserved: 2 })
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE|token|secret/)
  assert.equal(
    f.calls.every((c) => c.opts.credentials === 'omit' && c.opts.redirect === 'error'),
    true
  )
  await assert.rejects(f.cloud.authenticated('https://outside.test/api/v1/entitlements'), /接口地址/)
  f.finish(f.create())
  f.mock.revoked = true
  state = await f.cmd('refresh')
  assert.equal(state.account, undefined)
  assert.match(state.message, /登录/)
  assert.equal(f.db.listBatches(f.projectId).length, 1)
})

it('T10 account A queue survives a disconnected logout and cannot enter B even on the same project', async (t) => {
  const f = fixture(t)
  await f.login(1)
  await f.bind(full)
  const a = f.finish(f.create(), '甲的记录')
  f.mock.online = false
  assert.equal((await f.cmd('refresh')).runs[0].state, 'pending')
  await f.cmd('logout')
  f.mock.online = true
  const b = await f.login(2)
  assert.equal(b.binding, undefined)
  assert.deepEqual(b.runs, [])
  await f.bind(full)
  f.finish(f.create(), '乙的记录')
  assert.equal((await f.cmd('retry')).runs.length, 1)
  assert.equal(f.chunks().length, 1)
  assert.match(f.chunks()[0].body.data, /乙的记录/)
  await f.cmd('logout')
  const again = await f.login(1)
  assert.equal(again.runs[0].batchId, a.batchId)
  assert.equal(again.runs[0].state, 'synced')
  assert.deepEqual(
    f.chunks().map((c) => c.token),
    ['Bearer PRIVATE device-2', 'Bearer PRIVATE device-1']
  )
  assert.match(f.chunks()[1].body.data, /甲的记录/)
})

it('T11 receipt loss, restart and a simultaneous judgment edit replay the same immutable revision', async (t) => {
  const f = fixture(t)
  await f.login(1)
  await f.bind(full)
  const run = f.finish(f.create())
  f.mock.drop = true
  const first = await f.cmd('refresh')
  assert.equal(first.runs[0].state, 'pending')
  assert.equal(f.receipts.size, 1)
  f.db.saveHumanAudit(run.ids[0], { mode: 'recommended', auditNote: 'PRIVATE edit' })
  f.mock.drop = false
  f.reopen()
  const second = await f.cmd('refresh')
  assert.equal(second.runs[0].state, 'pending')
  assert.equal(second.runs[0].changed, true)
  assert.equal(f.receipts.size, 1)
  assert.deepEqual(f.chunks()[0].body, f.chunks()[1].body)
  assert.deepEqual(f.commits()[0].body, f.commits()[1].body)
  const third = await f.cmd('refresh')
  assert.deepEqual(third.runs[0].frozenVersions, [2, 1])
  assert.equal(third.runs[0].changed, false)
  assert.equal(JSON.parse(f.chunks()[2].body.data)[0].humanAudited, true)
  f.db.saveHumanAudit(run.ids[0], { auditNote: 'PRIVATE note only' })
  assert.equal((await f.cmd('state')).runs[0].changed, false)
})

it('T11 missing, conflicting or mismatched receipts are not acknowledged without explicit rebase', async (t) => {
  const f = fixture(t)
  await f.login(1)
  await f.bind(minimal)
  const { batchId } = f.finish(f.create())
  f.mock.conflict = true
  let s = await f.cmd('refresh')
  assert.equal(s.runs[0].state, 'conflict')
  assert.equal(s.runs[0].version, 0)
  assert.doesNotMatch(s.runs[0].message, /PRIVATE/)
  await f.cmd('retry')
  assert.equal(f.chunks().length, 1)
  f.mock.conflict = false
  s = await f.cmd('resolve', { batchId })
  assert.equal(s.runs[0].version, 8)
  assert.equal(f.chunks()[1].body.revision, 11)
  assert.equal(f.chunks()[1].body.baseVersion, 7)
  f.mock.invalidAck = true
  s = await f.cmd('upload', { batchIds: [batchId], scope: minimal })
  assert.equal(s.runs[0].state, 'conflict')
  assert.deepEqual(s.runs[0].frozenVersions, [8])
})

it('T11 clearing local history, changing identity or unbinding mid-upload prevents stale commits', async (t) => {
  const f = fixture(t)
  await f.login(1)
  await f.bind(full)
  f.finish(f.create())
  f.mock.beforeChunk = () => f.db.clearProjectHistory(f.projectId)
  let state = await f.cmd('refresh')
  assert.equal(f.commits().length, 0)
  assert.deepEqual(state.runs, [])
  f.finish(f.create())
  f.mock.beforeChunk = () => f.cmd('unbind')
  state = await f.cmd('refresh')
  assert.equal(f.commits().length, 0)
  assert.equal(state.binding, undefined)
  await f.bind(full)
  assert.deepEqual((await f.cmd('refresh')).runs, [])
  assert.equal(f.db.listBatches(f.projectId).length, 1)
  f.finish(f.create())
  f.mock.beforeChunk = async () => {
    await f.cmd('logout')
    await f.login(2)
  }
  state = await f.cmd('refresh')
  assert.equal(f.commits().length, 0)
  assert.equal(state.account.id, 2)
  assert.deepEqual(state.runs, [])
})

it('T12 transactional enrollment excludes pre-existing patrols, rolled back writes and unapproved fields', async (t) => {
  const f = fixture(t)
  await f.login(1)
  const old = f.create()
  await f.bind(minimal)
  const history = f.finish(old, '仅限本地')
  assert.equal((await f.cmd('refresh')).runs.length, 0)
  assert.throws(
    f.db.db.transaction(() => {
      f.finish(f.create())
      throw Error('rollback')
    }),
    /rollback/
  )
  assert.equal(f.db.db.prepare('SELECT count(*) FROM sync_outbox').pluck().get(), 0)
  const next = f.finish(f.create())
  let state = await f.cmd('refresh')
  assert.equal(state.runs[0].batchId, next.batchId)
  const first = JSON.parse(f.chunks()[0].body.data)[0]
  assert.ok(!('answerMarkdown' in first) && !('citations' in first))
  await assert.rejects(f.cmd('upload', { batchIds: [history.batchId], scope: full }), /授权/)
  await f.cmd('upload', { batchIds: [history.batchId], scope: minimal })
  const sent = JSON.stringify(f.calls.filter((c) => /projects|runs/.test(c.pathname)).map((c) => c.body))
  assert.doesNotMatch(
    sent,
    /PRIVATE|仅限本地|answerMarkdown|citations|searches|publications|conversationUrl|rawSse|auditNote|accountId|thinking/
  )
  await f.cmd('workspace', { batchId: next.batchId })
  assert.equal(h.shell.opened, 'https://brandcitelab.com/app/desktop?run=' + state.runs[0].runId)
  state = await f.cmd('deleteRun', { batchId: next.batchId })
  assert.equal(state.runs.find((r) => r.batchId === next.batchId).state, 'deleted')
  assert.ok(f.db.getConversationDetail(next.ids[0]))
  await assert.rejects(f.cmd('upload', { batchIds: [next.batchId] }), /已删除/)
})

it('T12 offline unbind persists revocation across restart and protects a later rebind', async (t) => {
  const f = fixture(t)
  await f.login(1)
  await f.bind(full)
  f.finish(f.create())
  f.mock.online = false
  const state = await f.cmd('unbind')
  assert.ok(state.offline && !state.binding)
  f.reopen()
  f.mock.online = true
  await f.cmd('refresh')
  assert.equal(f.bindings.length, 0)
  await f.bind(minimal)
  await f.cmd('refresh')
  assert.equal(f.chunks().length, 0)
  f.finish(f.create())
  f.mock.rights = false
  assert.equal((await f.cmd('refresh')).runs[0].state, 'error')
  f.mock.rights = true
  await f.cmd('refresh')
  assert.equal(f.chunks().length, 0)
  await f.cmd('retry')
  assert.equal(f.chunks()[0].body.bindingId, 'binding-2')
})

it('T13 approved sources, search window, published URLs and versioned decisions freeze independently from edits', async (t) => {
  const f = fixture(t)
  await f.login(1)
  const { batchId, ids } = f.finish(f.create(2), '内容 <script>alert(1)</script>')
  const addSearch = (label) =>
    f.db.archive.begin({ kind: '搜索结论', provider: 'baidu', project: f.projectId }, { query: 'PRIVATE' })(
      'success',
      {
        engine: 'baidu',
        query: 'PRIVATE query',
        at: new Date().toISOString(),
        hits: [{ url: 'https://example.org/' + label }]
      }
    )
  addSearch('previous')
  f.db.upsertWorkItem({
    projectId: f.projectId,
    title: 'PRIVATE',
    why: 'PRIVATE',
    publishedAt: new Date().toISOString(),
    publishedUrl: 'https://example.org/news'
  })
  await f.bind(full)
  const state = await f.cmd('upload', { batchIds: [batchId], scope: full, evidenceIds: [ids[0]] })
  assert.deepEqual(state.runs[0].frozenVersions, [1])
  const records = JSON.parse(f.chunks()[0].body.data)
  assert.equal(records[0].citations.length, 1)
  assert.equal(records[0].citations[0].url, 'https://example.org/article')
  assert.match(records[0].answerMarkdown, /内容/)
  assert.equal(records[1].answerMarkdown, undefined)
  assert.equal(records[1].citations, undefined)
  assert.equal(f.commits()[0].body.publications[0].url, 'https://example.org/news')
  assert.deepEqual(f.commits()[0].body.searches[0].urls, ['https://example.org/previous'])
  assert.doesNotMatch(JSON.stringify([f.chunks()[0].body, f.commits()[0].body]), /PRIVATE/)
  h.dialog.path = path.join(h.tmpDir, 'frozen.html')
  const html = async () => {
    await f.cmd('exportFrozen', { batchId, version: 1 })
    return fs.readFileSync(h.dialog.path, 'utf8')
  }
  const first = await html()
  assert.match(first, /品牌甲/)
  assert.match(first, /previous/)
  assert.doesNotMatch(first, /<script>|PRIVATE/)
  f.db.upsertProject({ id: f.projectId, name: '品牌乙' })
  f.db.saveHumanAudit(ids[0], { mode: 'missed' })
  addSearch('latest')
  assert.equal((await f.cmd('state')).runs[0].changed, true)
  f.mock.online = false
  assert.equal(await html(), first)
})

for (const mode of ['writable', 'busy', 'read-only']) {
  it(`T20 interrupted sync survives shutdown with a ${mode} database and commits once on restart`, async (t) => {
    const f = fixture(t)
    await f.login(1)
    await f.bind(minimal)
    f.finish(f.create())
    f.mock.online = false
    await f.cmd('refresh')
    f.mock.online = true
    const sql = f.db.db
    let stopped = false
    f.mock.beforeChunk = () => {
      if (mode === 'busy') {
        // Invoke shutdown while SQLite is actively stepping another statement.
        sql.function('quit_during_read', () => {
          f.cloud.close()
          return 1
        })
        sql.prepare('SELECT quit_during_read()').get()
      } else {
        if (mode === 'read-only') sql.pragma('query_only = ON')
        try {
          f.cloud.close()
        } finally {
          if (mode === 'read-only') sql.pragma('query_only = OFF')
        }
      }
      stopped = true
    }
    h.powerMonitor.emit('resume')
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(stopped, true)
    assert.equal(h.powerMonitor.listenerCount('resume'), 0)
    assert.equal(sql.prepare('SELECT state FROM sync_outbox').pluck().get(), mode === 'writable' ? 'pending' : 'sending')
    assert.equal(f.commits().length, 0)
    f.mock.beforeChunk = undefined
    f.reopen()
    const state = await f.cmd('refresh')
    assert.equal(state.runs[0].state, 'synced')
    assert.equal(f.commits().length, 1)
    assert.deepEqual(f.chunks()[0].body, f.chunks()[1].body)
  })
}

it('T11 UTF-8 chunk limits and manifest digests prevent acceptance of a mismatched revision', async (t) => {
  const f = fixture(t)
  await f.login(1)
  await f.bind(full)
  f.finish(f.create(2), '正文'.repeat(180000))
  f.mock.badDigest = true
  const state = await f.cmd('refresh')
  assert.equal(state.runs[0].state, 'conflict')
  assert.deepEqual(state.runs[0].frozenVersions, [])
  assert.equal(f.chunks().length, 2)
  assert.ok(f.chunks().every((req) => Buffer.byteLength(req.body.data) <= 2 * 1024 * 1024))
  assert.deepEqual(
    f.commits()[0].body.chunkDigests,
    f.chunks().map((req) => digest(req.body.data))
  )
})

it('T10 a publication added while another workspace is active pauses the original pending upload', async (t) => {
  const f = fixture(t)
  await f.login(1)
  await f.bind(full)
  f.finish(f.create())
  f.mock.online = false
  await f.cmd('refresh')
  await f.cmd('logout')
  f.mock.online = true
  await f.login(2)
  await f.bind(full)
  f.db.upsertWorkItem({
    projectId: f.projectId,
    title: 'Workspace B',
    why: 'Private',
    publishedAt: new Date().toISOString(),
    publishedUrl: 'https://example.org/b'
  })
  await f.cmd('logout')
  const a = await f.login(1)
  assert.equal(a.runs[0].state, 'error')
  assert.match(a.runs[0].message, /切换账号/)
  assert.equal(f.chunks().length, 0)
})
