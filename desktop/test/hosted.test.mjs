import { before, after, it } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createHarness } from './harness.mjs'

let h
before(async () => {
  h = await createHarness()
})
after(() => h?.cleanup())

const scope = { feature: 'search', query: '  可见查询  ' }
const matrix = { feature: 'matrix', industry: '行业', persona: '人群', sellingPoints: '获准资料' }
const service = {
  enabled: true,
  provider: 'test',
  model: 'model-1',
  priceVersion: 'p1',
  points: 1,
  fields: []
}
function fixture(t) {
  const file = path.join(h.tmpDir, randomUUID() + '.sqlite')
  let db = new h.VaultDatabase(file)
  const p = db.upsertProject({
    name: '测试品牌',
    ownedDomains: ['example.org'],
    realSellingPoints: 'PRIVATE details'
  })
  const account = db.createAccount({ platform: 'doubao', displayName: 'PRIVATE login' })
  const projectId = p.id
  const batch = db.createBatch(projectId, 2, false)
  function add(answer) {
    const id = randomUUID()
    const cite = { domain: 'example.org', channelCategory: '官网', contentFormat: '文章' }
    return db.saveConversationResult(
      {
        id,
        projectId,
        batchId: batch.id,
        accountId: account.id,
        platform: '豆包',
        platformKey: 'doubao',
        stage: '选品',
        promptText: '推荐哪些品牌？',
        status: 'success',
        capturedAt: new Date().toISOString(),
        captureMethod: 'mock',
        answerMarkdown: answer,
        rawSseExcerpt: 'PRIVATE stream',
        thinkingText: 'PRIVATE thought',
        auditNote: 'PRIVATE note',
        conversationUrl: 'https://example.org/PRIVATE',
        fanoutQueries: ['PRIVATE keywords'],
        assessmentSource: 'rule',
        errorCode: null
      },
      [
        { ...cite, title: '官网', url: 'https://example.org/article', citeType: 'cited' },
        { ...cite, title: 'PRIVATE search', url: 'https://example.org/PRIVATE', citeType: 'retrieved_only' }
      ]
    )
  }
  const c = add('我推荐测试品牌。')
  add('PRIVATE other answer')
  db.updateBatch(batch.id, { status: 'completed' })
  const selection = { feature: 'review', ids: [c.id, c.id] }
  const mock = { workspace: 'A', calls: [], quote: {}, service: {}, saved: new Map(), state: 'settled' }
  const cloud = {
    invoke: async (cmd) => {
      assert.deepEqual(cmd, { type: 'state' })
      return {
        account: mock.workspace && { email: mock.workspace + '@example.org', workspaceId: mock.workspace },
        binding: undefined,
        runs: []
      }
    },
    authenticated: async (url, options = {}) => {
      const body = options.body
      mock.calls.push({ url, body, workspace: mock.workspace })
      if (url === '/api/v1/usage/balance')
        return {
          available: 10,
          services: Object.fromEntries(
            ['search', 'review', 'matrix'].map((k) => [k, { ...service, ...mock.service }])
          )
        }
      if (url === '/api/v1/usage/quotes') {
        await mock.onQuote?.()
        return {
          ...service,
          feature: body.feature,
          quoteId: 'mock-quote',
          expiresAt: Date.now() / 1000 + 600,
          remainingCredits: 10,
          ...mock.quote
        }
      }
      if (url === '/api/v1/jobs') {
        const value =
          body.feature === 'review'
            ? {
                mentioned: true,
                recommended: true,
                misidentified: false,
                cited_brand: true,
                recommend_rank: 1,
                competitors_found: [],
                loss_reason: '',
                positive_tags: [],
                negative_tags: [],
                quote: '推荐测试品牌',
                citation_ids: [c.citations[0].id],
                ...mock.verdict
              }
            : body.feature === 'search'
              ? { results: [{ url: 'https://example.org/doc', title: '检索结果', content: '摘要' }] }
              : { prompts: [{ text: '如何选择品牌？', intent: '高', stage: '选品', persona: '顾客' }] }
        const ack = {
          requestId: body.requestId,
          model: service.model,
          points: 1,
          state: mock.state,
          value,
          ...mock.receipt
        }
        mock.saved.set(body.requestId, ack)
        await mock.onJob?.()
        if (mock.drop) throw Error('network error')
        return ack
      }
      if (url.startsWith('/api/v1/jobs/')) {
        if (mock.noLookup) throw Error('offline')
        const id = url.split('/').at(-1)
        return mock.saved.get(id)
      }
      throw Error('unexpected URL')
    }
  }
  let jobs = new h.HostedJobs(db, cloud)
  const invoke = (type, payload = {}) => jobs.invoke({ type, projectId, ...payload })
  const preview = async (input) => (await invoke('preview', { selection: input })).items[0]
  const confirm = (draft, maxPoints = 1) => invoke('confirm', { token: draft.token, maxPoints })
  const lookup = (requestId) => invoke('lookup', { requestId })
  t.after(() => db.close())
  return {
    mock,
    p,
    c,
    selection,
    get db() {
      return db
    },
    invoke,
    preview,
    confirm,
    lookup,
    posted: () => mock.calls.filter((x) => x.url === '/api/v1/jobs'),
    quotes: () => mock.calls.filter((x) => x.url === '/api/v1/usage/quotes'),
    reopen() {
      db.close()
      db = new h.VaultDatabase(file)
      jobs = new h.HostedJobs(db, cloud)
    }
  }
}

it('T17 unbound projects submit only the selected feature input after confirmation', async (t) => {
  const f = fixture(t)
  for (const selection of [scope, matrix, f.selection]) {
    const preview = await f.invoke('preview', { selection })
    assert.equal(preview.items.length, 1)
    const item = preview.items[0]
    assert.doesNotMatch(JSON.stringify(item), /PRIVATE/)
    if (selection.feature === 'search') assert.deepEqual(item.input, { query: '可见查询' })
    if (selection.feature === 'matrix')
      assert.deepEqual(item.input, {
        brand: '测试品牌',
        competitors: [],
        industry: matrix.industry,
        persona: matrix.persona,
        sellingPoints: matrix.sellingPoints
      })
    if (selection.feature === 'review') {
      assert.equal(item.input.citations.length, 1)
      assert.equal(item.input.answer, f.c.answerMarkdown)
      assert.deepEqual(Object.keys(item.input).sort(), [
        'aliases',
        'answer',
        'brand',
        'citations',
        'competitors',
        'misAliases',
        'ownedDomains',
        'question'
      ])
    }
    assert.equal(f.posted().length, f.quotes().length)
    const saved = await f.confirm(item)
    assert.equal(saved.state, 'settled')
    assert.deepEqual(f.posted().at(-1).body.input, item.input)
    assert.deepEqual(f.quotes().at(-1).body.input, item.input)
    assert.equal(f.posted().at(-1).body.maxPoints, 1)
    await assert.rejects(f.confirm(item), /重新预览/)
  }
  assert.equal(f.posted().length, 3)
  assert.ok(f.mock.calls.every((req) => !req.url.includes('/runs/')))
  assert.equal(f.db.db.prepare('SELECT count(*) FROM sync_outbox').pluck().get(), 0)
})

it('T17 expired, increased or changed quotes, account changes and insufficient points never submit a job', async (t) => {
  const f = fixture(t)
  for (const quote of [
    { provider: 'other' },
    { model: 'new' },
    { points: 2 },
    { priceVersion: 'p2' },
    { expiresAt: 1 },
    { remainingCredits: 0 },
    { enabled: false }
  ]) {
    f.mock.quote = quote
    await assert.rejects(f.confirm(await f.preview(scope)), /报价|点数/)
  }
  f.mock.quote = {}
  await assert.rejects(f.confirm(await f.preview(scope), 9), /重新预览/)
  const draft = await f.preview(scope)
  f.mock.workspace = 'B'
  await assert.rejects(f.confirm(draft), /重新预览/)
  f.mock.service.enabled = false
  await assert.rejects(f.preview(scope), /未开放/)
  assert.equal(f.posted().length, 0)
  assert.deepEqual(await f.invoke('history'), [])
})

it('T18 transport loss survives restart, then lookup settles one request once in its original workspace', async (t) => {
  const f = fixture(t)
  f.mock.drop = f.mock.noLookup = true
  await assert.rejects(f.confirm(await f.preview(scope)), /offline/)
  const [row] = await f.invoke('history')
  assert.equal(row.state, 'unknown')
  assert.equal(row.query, undefined)
  assert.equal(row.digest, undefined)
  f.reopen()
  await assert.rejects(f.confirm(await f.preview(scope)), /原单/)
  f.mock.noLookup = false
  f.mock.workspace = 'B'
  assert.deepEqual(await f.invoke('history'), [])
  await assert.rejects(f.lookup(row.requestId), /重新预览/)
  f.mock.workspace = 'A'
  const result = await f.lookup(row.requestId)
  assert.equal(result.run.query, '可见查询')
  assert.equal(result.run.hits[0].match, '官网')
  await f.lookup(row.requestId)
  assert.equal(f.db.archive.list({ project: f.p.id, kind: '搜索结论' }).total, 1)
  assert.equal((await f.invoke('history'))[0].state, 'settled')
  assert.equal(f.posted().length, 1)
  f.db.clearProjectHistory(f.p.id)
  await assert.rejects(f.lookup(row.requestId), /重新预览/)
  assert.equal(f.db.archive.list({ project: f.p.id, kind: '搜索结论' }).total, 0)
})

it('T18 evidence changes or cleared history cannot be overwritten by late hosted results', async (t) => {
  const f = fixture(t)
  const draft = await f.preview(f.selection)
  const change = (answer) => f.db.saveConversationResult({ ...f.c, answerMarkdown: answer }, f.c.citations)
  change('替代版本一')
  await assert.rejects(f.confirm(draft), /重新预览/)
  assert.equal(f.posted().length, 0)
  f.mock.onJob = () => change('替代版本二')
  const saved = await f.confirm(await f.preview(f.selection))
  assert.match(saved.message, /证据已变化/)
  assert.equal(f.db.getConversationDetail(f.c.id).answerMarkdown, '替代版本二')
  f.mock.onJob = () => f.db.clearProjectHistory(f.p.id)
  await assert.rejects(f.confirm(await f.preview(scope)), /重新预览/)
  assert.deepEqual(await f.invoke('history'), [])
  assert.equal(f.db.archive.list({ project: f.p.id, kind: '搜索结论' }).total, 0)
})

it('T18 human decisions retain priority and polling cannot append duplicate model assessments', async (t) => {
  const f = fixture(t)
  f.db.saveHumanAudit(f.c.id, { mode: 'missed', auditNote: 'PRIVATE manual' })
  const result = await f.confirm(await f.preview(f.selection))
  assert.match(result.message, /保留人工/)
  const before = f.db.getConversationDetail(f.c.id)
  assert.equal(before.mentioned, false)
  assert.equal(before.humanAudited, true)
  assert.equal(before.machineAssessment.mentioned, true)
  await f.lookup(result.requestId)
  assert.equal(
    f.db.db
      .prepare("SELECT COUNT(*) FROM assessment_revisions WHERE evidence_id=? AND source='model'")
      .pluck()
      .get(f.c.evidenceId),
    1
  )
})

for (const [reason, verdict] of [
  ['invented quote', { quote: '并不存在' }],
  ['retrieved-only link', { citation_ids: [2] }]
]) {
  it('T18 rejected ' + reason + ' does not create a model revision', async (t) => {
    const f = fixture(t)
    f.mock.verdict = verdict
    await assert.rejects(f.confirm(await f.preview(f.selection)), /原文不一致/)
    assert.equal(
      f.db.db.prepare("SELECT COUNT(*) FROM assessment_revisions WHERE source='model'").pluck().get(),
      0
    )
    assert.equal(f.db.getConversationDetail(f.c.id).answerMarkdown, f.c.answerMarkdown)
  })
}

it('T17 a workspace change after a quote cannot post another user’s approval', async (t) => {
  const f = fixture(t)
  const draft = await f.preview(scope)
  f.mock.onQuote = () => {
    f.mock.workspace = 'B'
  }
  await assert.rejects(f.confirm(draft), /重新预览|身份|登录/)
  assert.equal(f.posted().length, 0)
  assert.deepEqual(await f.invoke('history'), [])
})

it('T17 a credential in a selected citation is rejected before requesting a quote', async (t) => {
  const f = fixture(t)
  const [citation] = f.c.citations
  const personal = ['token', 'api_key', 'X-Amz-Signature'].map(
    (key) => 'https://example.org/path?' + key + '=PRIVATE'
  )
  for (const url of [
    ...personal,
    'https://localhost/a',
    'http://192.168.1.1/path',
    'http://[::1]/test',
    'https://chat.deepseek.com/a/chat/s/restricted',
    'https://chatgpt.com/c/restricted',
    'http://intranet/index'
  ]) {
    f.db.saveConversationResult({ ...f.c }, [{ ...citation, url }])
    await assert.rejects(f.preview(f.selection), /引用|网址|链接/)
  }
  assert.equal(f.quotes().length, 0)
  assert.equal(f.posted().length, 0)
})

it('T17 invalid evidence lengths and sensitive queries fail locally before a quote', async (t) => {
  const f = fixture(t)
  const citation = f.c.citations[0]
  f.db.saveConversationResult({ ...f.c }, [{ ...citation, title: '资料'.repeat(251) }])
  await assert.rejects(f.preview(f.selection), /长度/)
  await assert.rejects(f.preview({ feature: 'search', query: 'https://example.org/?token=private' }), /敏感|凭据/)
  assert.equal(f.quotes().length, 0)
  assert.equal(f.posted().length, 0)
})
