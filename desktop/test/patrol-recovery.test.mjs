import { before, after, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createHarness, clockAt } from './harness.mjs'

let h
before(async () => {
  h = await createHarness()
})
after(() => h?.cleanup())
const url = 'https://www.doubao.com/chat/1234'
const target = { providerId: 'mock', model: 'version', baseUrl: 'https://example.org/v1' }
const ok = (answer = '本轮最终回答，有可复核的来源。') => ({
  ok: true,
  data: { answer, conversationUrl: url, citations: [{ url: 'https://example.org/article', title: '独立资料' }] }
})
const immediate = () => new Promise((resolve) => setImmediate(resolve))
async function drained(engine) {
  for (let i = 0; i < 30 && engine.running; i++) await immediate()
  assert.equal(engine.running, false, 'worker did not drain')
}
function fixture(t, name, prompts = ['本轮问题']) {
  const file = path.join(h.tmpDir, name + '.sqlite')
  let db = new h.VaultDatabase(file)
  const account = db.createAccount({ platform: 'doubao', displayName: '隔离账号' })
  db.updateAccountStatus(account.id, 'ready')
  const addProject = (brand) => {
    const projectId = db.upsertProject({ name: brand }).id
    db.bulkUpsertPrompts(
      projectId,
      prompts.map((text) => ({ text, enabled: true }))
    )
    return { projectId, platforms: ['doubao'], autoAnalyze: false, promptScope: 'all_enabled' }
  }
  const options = addProject('品牌甲')
  t.after(() => {
    if (db.db.open) db.close()
  })
  return {
    db,
    options,
    account,
    addProject,
    reopen() {
      db.close()
      return (db = new h.VaultDatabase(file))
    }
  }
}

// Stage, send, and response are separate page operations so the tests can
// interrupt each boundary without a real account or a live model provider.
function simulate(db, answers, { prepare, evaluateConversation } = {}) {
  const events = [],
    sent = [],
    loads = []
  const engine = new h.PatrolEngine(
    db,
    {
      evaluateConversation,
      getConfig: () => ({
        selectedProviderId: target.providerId,
        selectedHasKey: true,
        providers: [{ id: target.providerId, selectedModel: target.model, baseUrl: target.baseUrl }]
      })
    },
    (event) => events.push(event)
  )
  const web = new EventEmitter()
  web.getURL = () => url
  web.executeJavaScript = async (script) => {
    if (script === h.submitPromptScript) {
      sent.push(web.prompt)
      return { ok: true }
    }
    if (script === h.collectAnswerScript) {
      const result = answers.shift()
      if (!result) throw Error('unexpected extra send')
      return result
    }
    if (script.includes('const promptText = ')) {
      web.prompt = JSON.parse(script.match(/const promptText = (.*);/)[1])
      return prepare?.shift() || { ok: true }
    }
  }
  engine.getOrCreateWorker = async () => ({ webContents: web })
  engine.safeLoadUrl = async (_, url) => {
    loads.push(url)
  }
  engine.attachCdpSseCapture = () => ({ collect: async () => [] })
  engine.sleep = engine.sleepInterruptible = async () => {}
  return { engine, sent, events, loads }
}

it('T01 retry by frozen batch survives restart and stale failure, including platform, CSV and HTML totals', async (t) => {
  const f = fixture(t, 'retry')
  const { options } = f
  const first = simulate(f.db, [{ ok: false, code: 'RESPONSE_TIMEOUT' }])
  const { batchId } = await first.engine.startBatch(options)
  await drained(first.engine)
  assert.equal(first.events.at(-1).missingCount, 1)
  const oldAttempt = f.db.db.prepare('SELECT id FROM patrol_attempts').get().id
  const failed = f.db.queryConversations(options)[0]
  assert.equal(failed.status, 'timeout')
  const db = f.reopen()
  const prompt = db.listPrompts(options.projectId)[0]
  db.deletePrompt(prompt.id)
  db.bulkUpsertPrompts(options.projectId, [{ text: '新问题', enabled: true }])
  const second = simulate(db, [ok()])
  second.engine.retryMissing(batchId)
  await drained(second.engine)
  assert.deepEqual(second.sent, ['本轮问题'])
  assert.equal(second.events.at(-1).missingCount, 0)
  assert.equal(second.events.at(-1).status, 'completed')
  assert.throws(() => db.saveConversationResult({ ...failed, id: 'late_timeout' }, [], oldAttempt))
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM patrol_attempts').get().n, 2)
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM patrol_tasks').get().n, 1)
  const [batch] = db.listBatches(options.projectId)
  assert.deepEqual(batch.platformStats, [
    { platform: '豆包', platformKey: 'doubao', total: 1, success: 1, failed: 0 }
  ])
  assert.equal(batch.completedTasks, 1)
  assert.equal(batch.failedTasks, 0)
  const rows = db.queryConversations(options)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 'success')
  assert.equal(db.getConversationDetail(rows[0].id).citations.length, 1)
  assert.equal(db.getConversationDetail(failed.id).historicalAttempt, true)
  const html = h.diagnosis(db, { ...options, batchId })
  assert.match(html, /1 条有效回答 \/ 1 个计划任务/)
  assert.doesNotMatch(html, /异常 1 条|RESPONSE_TIMEOUT/)
  h.dialog.path = path.join(h.tmpDir, 'retry.csv')
  await new h.ReportExporter(db).exportCsv(options.projectId)
  const csv = fs.readFileSync(h.dialog.path, 'utf8')
  assert.equal(csv.split('\n').length, 2)
  assert.match(csv, /本轮问题/)
  assert.doesNotMatch(csv, /timeout/)
})

it('T05 clear and stop discard delayed responses, without deleting an already captured answer on stop', async (t) => {
  const { db, options } = fixture(t, 'clear')
  const delayed = Promise.withResolvers()
  const run = simulate(db, [delayed.promise])
  const { batchId } = await run.engine.startBatch(options)
  await immediate()
  assert.equal(db.patrol.load(batchId).tasks[0].conversationUrl, url)
  run.engine.clearHistory(options.projectId)
  delayed.resolve(ok())
  await drained(run.engine)
  assert.equal(db.patrol.load(batchId), null)
  assert.equal(db.queryConversations(options).length, 0)
  assert.equal(db.archive.list({ project: options.projectId }).total, 0)
  const held = Promise.withResolvers()
  const active = simulate(db, [ok()], { evaluateConversation: () => held.promise })
  await active.engine.startBatch({ ...options, autoAnalyze: true, analysisTarget: target })
  await immediate()
  const [answer] = db.queryConversations(options)
  assert.equal(answer.status, 'success')
  assert.equal(db.getConversationDetail(answer.id).citations.length, 1)
  active.engine.stop()
  held.resolve({ evaluatedBy: 'llm', mentioned: true })
  await drained(active.engine)
  assert.equal(db.getConversationDetail(answer.id).mentioned, false)
  assert.equal(db.listBatches(options.projectId)[0].status, 'aborted')
})

it('T05 deleting a saved answer while its model runs leaves the task eligible for retry', async (t) => {
  const { db, options } = fixture(t, 'delete-inflight')
  const held = Promise.withResolvers()
  const run = simulate(db, [ok(), ok()], { evaluateConversation: () => held.promise })
  const { batchId } = await run.engine.startBatch({ ...options, autoAnalyze: true, analysisTarget: target })
  await immediate()
  const [answer] = db.queryConversations(options)
  run.engine.deleteConversation(answer.id)
  held.resolve({ evaluatedBy: 'llm', mentioned: true })
  await drained(run.engine)
  assert.equal(db.getConversationDetail(answer.id), null)
  assert.equal(run.events.at(-1).missingCount, 1)
  assert.equal(db.listBatches(options.projectId)[0].status, 'partial')
  run.engine.retryMissing(batchId)
  await drained(run.engine)
  assert.equal(db.listBatches(options.projectId)[0].status, 'completed')
  assert.equal(db.queryConversations(options).length, 1)
})

it('T06 prepared work can resume, sent work requires explicit confirmation, completed slots are never repeated', async (t) => {
  const f = fixture(t, 'interrupted', ['题一', '题二'])
  const plan = simulate(f.db, [])
  const id = plan.engine.prepareBatch(f.options, false)
  const [first, second] = f.db.patrol.load(id).tasks
  const attempt = f.db.patrol.begin(first.taskId)
  f.db.patrol.submitting(attempt)
  f.db.patrol.sent(attempt, url)
  f.db.patrol.begin(second.taskId)
  const db = f.reopen()
  const run = simulate(db, [ok(), ok()])
  assert.equal(db.listBatches(f.options.projectId)[0].status, 'paused')
  assert.equal(run.engine.interruptions(id)[0].canInspect, true)
  run.engine.retryMissing(id)
  await drained(run.engine)
  assert.deepEqual(run.sent, [second.prompt.text])
  assert.equal(run.events.at(-1).uncertainTasks, 1)
  assert.throws(() => run.engine.retryMissing(id), /提交结果待确认/)
  run.engine.retryMissing(id, true)
  await drained(run.engine)
  assert.deepEqual(run.sent, [second.prompt.text, first.prompt.text])
  assert.equal(run.events.at(-1).missingCount, 0)
  assert.equal(run.events.at(-1).completedTasks, 2)
})

it('T06 real SQLITE_FULL after sending resumes only unsent work and requires a fresh confirmation each time', async t => {
  const {db, options} = fixture(t, 'sqlite-full', ['已发送问题', '尚未发送的问题'])
  const first = Promise.withResolvers()
  const resend = Promise.withResolvers()
  const run = simulate(db, [first.promise, ok(), resend.promise, ok()])
  const original = db.saveConversationResult.bind(db)
  const errors = []
  t.mock.method(db, 'saveConversationResult', (...args) => {
    try { return original(...args) } catch (error) {
      errors.push(error.code)
      throw error
    }
  })
  const {batchId} = await run.engine.startBatch(options)
  const [sent, pending] = db.patrol.load(batchId).tasks
  const hitPageLimit = async delayed => {
    await immediate()
    const before = db.db.pragma('max_page_count', {simple:true})
    // Constrain just this temporary SQLite database, never the host filesystem.
    const pages = db.db.pragma('page_count', {simple:true})
    db.db.pragma('max_page_count=' + pages)
    try {
      delayed.resolve(ok('超出临时库页数限制的最终回答。'.repeat(8000)))
      await drained(run.engine)
    } finally {
      db.db.pragma('max_page_count=' + before)
    }
    assert.equal(errors.at(-1), 'SQLITE_FULL')
    assert.equal(run.events.at(-1).status, 'paused')
    assert.equal(run.events.at(-1).uncertainTasks, 1)
    assert.equal(db.patrol.load(batchId).tasks[0].status, 'uncertain')
    assert.equal(run.engine.interruptions(batchId)[0].canInspect, true)
    assert.equal(db.archive.list({project:options.projectId}).rows.some(r => r.status === '执行中'), false)
  }
  await hitPageLimit(first)
  assert.deepEqual(run.sent, [sent.prompt.text])
  run.engine.resume()
  await drained(run.engine)
  assert.deepEqual(run.sent, [sent.prompt.text, pending.prompt.text])
  assert.equal(run.events.at(-1).status, 'partial')
  assert.equal(db.queryConversations(options).length, 1)
  assert.throws(() => run.engine.retryMissing(batchId), /提交结果待确认/)
  run.engine.retryMissing(batchId, true)
  await hitPageLimit(resend)
  assert.deepEqual(errors, ['SQLITE_FULL','SQLITE_FULL'])
  run.engine.resume()
  await drained(run.engine)
  assert.equal(run.sent.length, 3)
  assert.throws(() => run.engine.retryMissing(batchId), /提交结果待确认/)
  run.engine.retryMissing(batchId, true)
  await drained(run.engine)
  assert.equal(run.events.at(-1).status, 'completed')
  assert.equal(db.queryConversations(options).length, 2)
  assert.deepEqual(run.sent, [sent.prompt.text, pending.prompt.text, sent.prompt.text, sent.prompt.text])
  assert.deepEqual(db.db.prepare('SELECT state FROM patrol_attempts WHERE task_id=? ORDER BY attempt_no')
    .pluck().all(sent.taskId), ['uncertain','uncertain','done'])
})

it('T06 full storage during preparation or recovery leaves the unsent task resumable without touching other batches', async t => {
  const {db, options} = fixture(t, 'full-prepare')
  const run = simulate(db, [ok()])
  const other = run.engine.prepareBatch(options, false)
  const otherId = db.patrol.begin(db.patrol.load(other).tasks[0].taskId)
  db.patrol.submitting(otherId)
  const full = () => { throw Object.assign(Error('database or disk is full'), {code: 'SQLITE_FULL'}) }
  const journal = t.mock.method(db.archive, 'begin', full)
  const marker = t.mock.method(db.patrol, 'recoverAttempts', full)
  const {batchId} = await run.engine.startBatch(options)
  await drained(run.engine)
  assert.equal(run.events.at(-1).status, 'paused')
  assert.throws(() => run.engine.resume(), /磁盘空间不足/)
  assert.equal(run.engine.getLatestProgress().status, 'paused')
  assert.equal(run.sent.length, 0)
  journal.mock.restore()
  marker.mock.restore()
  run.engine.resume()
  await drained(run.engine)
  assert.equal(run.sent.length, 1)
  assert.equal(run.events.at(-1).status, 'completed')
  const task = db.patrol.load(batchId).tasks[0]
  assert.deepEqual(db.db.prepare('SELECT state FROM patrol_attempts WHERE task_id=? ORDER BY attempt_no')
    .pluck().all(task.taskId), ['interrupted','done'])
  assert.equal(db.db.prepare('SELECT state FROM patrol_attempts WHERE id=?').pluck().get(otherId), 'submitting')
})

it('T06 storage recovery waits for other platforms and preserves an answer they can still save', async t => {
  const { db, options } = fixture(t, 'full-parallel')
  const account = db.createAccount({ platform: 'deepseek', displayName: '隔离账号乙' })
  db.updateAccountStatus(account.id, 'ready')
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const run = simulate(db, [first.promise, second.promise])
  const { batchId } = await run.engine.startBatch({
    ...options, platforms: ['doubao', 'deepseek'], concurrency: 2
  })
  await immediate()
  assert.equal(run.sent.length, 2)
  first.reject(Object.assign(Error('disk is full'), { code: 'SQLITE_FULL' }))
  await immediate()
  assert.throws(() => run.engine.resume(), /等待其他平台/)
  assert.deepEqual(db.db.prepare('SELECT state FROM patrol_attempts').pluck().all(), ['sent', 'sent'])
  second.resolve(ok('另一个平台仍能正常保存的回答。'))
  await drained(run.engine)
  assert.equal(run.engine.interruptions(batchId).length, 1)
  run.engine.resume()
  await drained(run.engine)
  assert.equal(run.sent.length, 2)
  assert.equal(run.events.at(-1).status, 'partial')
  assert.equal(run.events.at(-1).completedTasks, 1)
  assert.equal(db.queryConversations(options)[0].answerMarkdown, '另一个平台仍能正常保存的回答。')
})

it('T06 login before submission pauses and resumes. Late login after submission never triggers an automatic resend', async (t) => {
  const { db, options, account } = fixture(t, 'login')
  const blocked = { ok: false, code: 'LOGIN_REQUIRED' }
  const run = simulate(db, [ok(), blocked], { prepare: [blocked] })
  await run.engine.startBatch(options)
  await drained(run.engine)
  assert.equal(run.events.at(-1).captchaAccountId, account.id)
  assert.equal(run.events.at(-1).status, 'paused')
  assert.deepEqual(run.sent, [])
  run.engine.confirmCaptchaSolved(account.id)
  await drained(run.engine)
  assert.equal(run.events.at(-1).status, 'completed')
  await run.engine.startBatch(options)
  await drained(run.engine)
  assert.equal(run.events.at(-1).status, 'paused')
  assert.equal(run.events.at(-1).captchaAccountId, account.id)
  run.engine.confirmCaptchaSolved(account.id)
  await drained(run.engine)
  assert.equal(run.events.at(-1).uncertainTasks, 1)
  assert.equal(run.sent.length, 2)
})

it('T06 simultaneous projects and wake-up enqueue once, busy work survives restart and does not age out', async (t) => {
  const clock = clockAt(t, '2026-12-13T00:45:00Z')
  const f = fixture(t, 'simultaneous')
  const other = f.addProject('品牌乙')
  const run = simulate(f.db, [ok()])
  const schedule = h.createScheduler(f.db, run.engine)
  t.after(schedule.stop)
  for (const options of [f.options, other]) {
    schedule.set(options.projectId, { options, timeZone: 'Asia/Taipei', weekday: -1, time: '09:00' })
  }
  clock('2026-12-13T01:30:00Z')
  schedule.tick()
  schedule.tick()
  assert.equal(f.db.listBatches(f.options.projectId)[0].status, 'running')
  assert.equal(f.db.listBatches(other.projectId)[0].status, 'queued')
  assert.equal(schedule.get(other.projectId).waiting[0].dueAt, '2026-12-13T01:00:00.000Z')
  await drained(run.engine)
  schedule.stop()
  clock('2026-12-13T04:30:00Z')
  const db = f.reopen()
  const resumed = simulate(db, [ok(), ok()])
  const after = h.createScheduler(db, resumed.engine)
  t.after(after.stop)
  after.tick()
  await drained(resumed.engine)
  after.tick()
  assert.equal(run.sent.length, 1)
  assert.equal(resumed.sent.length, 1)
  assert.equal(db.listBatches(other.projectId)[0].status, 'completed')
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM schedule_occurrences').get().n, 2)
  clock('2026-12-14T04:00:00Z')
  after.tick()
  const item = after.get(other.projectId).waiting[0]
  assert.equal(item.status, 'confirm')
  assert.equal(resumed.sent.length, 1)
  after.resolve(other.projectId, item.dueAt, false)
  assert.equal(after.get(other.projectId).waiting.length, 0)
  assert.equal(db.listBatches(other.projectId).length, 1)
  after.resolve(f.options.projectId, item.dueAt, true)
  await drained(resumed.engine)
  assert.equal(resumed.sent.length, 2)
  assert.throws(() => after.resolve(f.options.projectId, item.dueAt, true))
})

it('T06 migrates a legacy last-run marker and deduplicates repeated local hours', async (t) => {
  const clock = clockAt(t, '2026-11-01T04:30:00Z')
  const { db, options } = fixture(t, 'legacy')
  const run = simulate(db, [ok()])
  const init = h.createScheduler(db, run.engine)
  init.stop()
  const now = new Date()
  db.db
    .prepare('INSERT INTO patrol_schedule VALUES (?,?)')
    .run(
      options.projectId,
      JSON.stringify({
        options: { ...options, autoAnalyze: true },
        time: now.toTimeString().slice(0, 5),
        weekday: -1,
        last: now.toDateString()
      })
    )
  const schedule = h.createScheduler(db, run.engine)
  t.after(schedule.stop)
  schedule.tick()
  const legacy = schedule.get(options.projectId)
  assert.ok(legacy.id && legacy.timeZone)
  assert.equal(legacy.options.autoAnalyze, false)
  assert.match(legacy.result, /本地规则/)
  assert.throws(
    () => schedule.set(options.projectId, { ...legacy, options: { ...options, autoAnalyze: true } }),
    /接收方/
  )
  assert.equal(legacy.waiting.length, 0)
  assert.equal(db.listBatches(options.projectId).length, 0)
  schedule.set(options.projectId, { options, timeZone: 'America/New_York', weekday: 0, time: '01:30' })
  clock('2026-11-01T05:30:00Z')
  schedule.tick()
  await drained(run.engine)
  clock('2026-11-01T06:30:00Z')
  schedule.tick()
  await drained(run.engine)
  assert.equal(run.sent.length, 1)
})

// Exercise the actual injected scripts against synthetic turns. There is no
// network, account state or web browser behind this minimal DOM.
function page(platform) {
  const doubao = platform === 'doubao'
  const rules = JSON.parse(fs.readFileSync(new URL('../../shared/adapters/default-rules.json', import.meta.url)))
  const rule = rules.platforms[platform]
  let now = 0,
    nextQuestion
  const turns = []
  const node = (text = '') => ({
    innerText: text,
    getAttribute: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 30, height: 20 }),
    closest: () => null,
    compareDocumentPosition: () => 4,
    contains(other) {
      return this === other
    }
  })
  class Textarea {
    get value() {
      return this.text
    }
    set value(value) {
      this.text = value
    }
  }
  const input = Object.assign(new Textarea(), node(), {
    tagName: 'TEXTAREA',
    isConnected: true,
    focus() {},
    dispatchEvent() {}
  })
  const button = {
    ...node(),
    click() {
      const question = node(nextQuestion || input.value)
      const body = node('这是题目「' + question.innerText + '」的正式回答。')
      const reply = node(body.innerText)
      const marker = node()
      for (const item of [marker, body])
        item.closest = (selector) => (selector === '[data-testid="receive_message"]' ? reply : null)
      reply.querySelectorAll = (selector) =>
        selector === '[data-testid="message_action_copy"]'
          ? [marker]
          : selector === '[data-testid="message_text_content"]'
            ? [body]
            : []
      reply.querySelector = (selector) => (selector === '.ds-assistant-message-main-content' ? body : null)
      reply.contains = (item) => item === body
      turns.push({ question, body, reply })
    }
  }
  const document = {
    createTreeWalker: () => ({ nextNode: () => false }),
    querySelectorAll(selector) {
      if (selector === rule.inputSelectors[0]) return [input]
      if (selector === rule.sendSelectors[0]) return [button]
      if (
        selector === '.ds-message' ||
        selector.includes('[data-testid="send_message"],[data-testid="receive_message"]')
      ) {
        return turns.flatMap((turn) => [turn.question, turn.reply])
      }
      if (selector === '[data-testid="receive_message"]') return turns.map((t) => t.reply)
      if (selector === '[data-testid="send_message"] [data-testid="message_text_content"]')
        return turns.map((t) => t.question)
      if (selector === '.ds-assistant-message-main-content') return turns.map((t) => t.body)
      return []
    }
  }
  const location = new URL(rule.url)
  const context = vm.createContext({
    window: { HTMLTextAreaElement: Textarea, getComputedStyle: () => ({}) },
    HTMLTextAreaElement: Textarea,
    URL,
    Event,
    document,
    location,
    getComputedStyle: () => ({}),
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    NodeFilter: { SHOW_TEXT: 4 },
    Date: { now: () => now },
    setTimeout(fn, delay) {
      now += delay
      fn()
    }
  })
  return {
    async ask(text, fresh, echo) {
      nextQuestion = echo
      const prepared = await vm.runInContext(h.buildPromptRunnerScript(rule, text, fresh), context)
      if (!prepared.ok) return prepared
      const submit = vm.runInContext(h.submitPromptScript, context)
      if (!submit.ok) return submit
      return vm.runInContext(h.collectAnswerScript, context)
    },
    turns
  }
}

for (const key of ['doubao', 'deepseek']) {
  it(
    'T06 ' + key + ' rejects old sessions and mismatched turns, accepts the matching adjacent answer',
    async () => {
      const demo = page(key)
      const first = await demo.ask('第一道问题', true)
      assert.match(first.data.answer, /第一道问题/)
      assert.equal((await demo.ask('第二道问题', true)).code, 'SESSION_NOT_EMPTY')
      assert.equal(demo.turns.length, 1)
      assert.match((await demo.ask('第二道问题', false)).data.answer, /第二道问题/)
      assert.equal((await demo.ask('第三道问题', false, '第二道问题')).code, 'RESPONSE_TIMEOUT')
    }
  )
}

it('T06 fresh mode reloads between prompts, shared mode never reuses a previous batch', async (t) => {
  const { db, options } = fixture(t, 'sessions', ['问题一', '问题二'])
  const run = simulate(db, [ok(), ok(), ok(), ok()])
  await run.engine.startBatch(options)
  await drained(run.engine)
  assert.equal(run.loads.length, 2)
  await run.engine.startBatch({ ...options, useNewChat: false })
  await drained(run.engine)
  assert.equal(run.loads.length, 3)
  assert.equal(run.sent.length, 4)
})

it('T03 empty or progress-only returns stay missing and never reach the model', async (t) => {
  const { db, options } = fixture(t, 'progress', ['空白', '进度句'])
  let calls = 0
  const run = simulate(db, [ok('   '), ok('我先联网搜索一下。')], {
    evaluateConversation: async () => {
      calls++
    }
  })
  await run.engine.startBatch({ ...options, autoAnalyze: true, analysisTarget: target })
  await drained(run.engine)
  assert.equal(calls, 0)
  assert.equal(run.events.at(-1).missingCount, 2)
  const [batch] = db.listBatches(options.projectId)
  assert.equal(batch.status, 'partial')
  assert.equal(batch.completedTasks, 0)
  assert.equal(batch.platformStats[0].failed, 2)
  assert.deepEqual(
    db.queryConversations(options).map((r) => r.errorCode),
    ['INCOMPLETE_ANSWER', 'INCOMPLETE_ANSWER']
  )
})

it('T03 retained collection settings cannot silently switch model, provider, URL or missing key', async (t) => {
  const { db, options } = fixture(t, 'target')
  let calls = 0
  const run = simulate(db, [ok(), ok(), ok(), ok(), ok(), ok()], {
    evaluateConversation: async () => {
      calls++
      return { evaluatedBy: 'llm', assessmentVersion: 'mock/version' }
    }
  })
  await run.engine.startBatch({ ...options, autoAnalyze: true })
  await drained(run.engine)
  assert.equal(calls, 0)
  for (const change of [
    { providerId: 'other' },
    { model: 'other' },
    { baseUrl: 'https://other.example.org/v1' },
    { hasKey: false },
    {}
  ]) {
    const active = { hasKey: true, ...target, ...change }
    run.engine.llmRouter.getConfig = () => ({
      selectedProviderId: active.providerId,
      selectedHasKey: active.hasKey,
      providers: [{ id: active.providerId, selectedModel: active.model, baseUrl: active.baseUrl }]
    })
    const { batchId } = await run.engine.startBatch({ ...options, autoAnalyze: true, analysisTarget: target })
    await drained(run.engine)
    const [answer] = db.queryConversations({ ...options, batchId })
    assert.equal(answer.status, 'success')
    if (Object.keys(change).length) {
      assert.equal(calls, 0)
      assert.equal(answer.assessmentSource, 'rule')
      assert.match(answer.fallbackReason, /已改变/)
    } else {
      assert.equal(calls, 1)
      assert.equal(answer.assessmentSource, 'model')
    }
  }
})

it('T05 a late answer from a stopped batch cannot replace the next active batch', async (t) => {
  const { db, options } = fixture(t, 'stop')
  const old = Promise.withResolvers(),
    next = Promise.withResolvers()
  const run = simulate(db, [old.promise, next.promise])
  const first = await run.engine.startBatch(options)
  await immediate()
  run.engine.stop()
  const second = await run.engine.startBatch(options)
  await immediate()
  old.resolve(ok('旧批次返回的答案不应回写'))
  await immediate()
  assert.equal(run.engine.busy, true)
  assert.equal(db.queryConversations(options).length, 0)
  assert.equal(run.engine.getLatestProgress().batchId, second.batchId)
  next.resolve(ok('新的批次返回正确答案'))
  await drained(run.engine)
  assert.equal(db.queryConversations({ ...options, batchId: first.batchId }).length, 0)
  assert.equal(
    db.queryConversations({ ...options, batchId: second.batchId })[0].answerMarkdown,
    '新的批次返回正确答案'
  )
})

it('T06 clearing history discards expired occurrences and preserves the next recurring run', async (t) => {
  const clock = clockAt(t, '2026-12-13T00:00:00Z')
  const { db, options } = fixture(t, 'clear-scheduled')
  const run = simulate(db, [ok()])
  const schedule = h.createScheduler(db, run.engine)
  t.after(schedule.stop)
  schedule.set(options.projectId, { timeZone: 'UTC', time: '01:00', weekday: -1, options })
  clock('2026-12-13T05:15:00Z')
  schedule.tick()
  assert.equal(schedule.get(options.projectId).waiting.length, 1)
  schedule.clearHistory(options.projectId)
  schedule.tick()
  assert.equal(schedule.get(options.projectId).waiting.length, 0)
  clock('2026-12-14T01:30:00Z')
  schedule.tick()
  await drained(run.engine)
  assert.equal(run.sent.length, 1)
})

it('T15 an in-flight plan pins its adapter across partial updates, restart and rollback', t => {
  const f = fixture(t, 'pin-rules')
  const {engine} = simulate(f.db,[])
  const old = engine.prepareBatch(f.options)
  const rules = new h.Adapters(f.db)
  const original = rules.rules()
  const version = '2026.12.15.1'
  const next = rules.manual(JSON.stringify({version,platforms:{doubao:{inputSelectors:['#new-composer']}}}))
  assert.equal(next.version,version)
  const current = engine.prepareBatch(f.options)
  assert.deepEqual(f.db.patrol.load(old).rules.doubao,original.doubao)
  assert.equal(f.db.patrol.load(current).rules.doubao.version, version)
  const db = f.reopen()
  const restored = new h.Adapters(db)
  assert.deepEqual(restored.rules().deepseek, original.deepseek)
  assert.deepEqual(restored.rules().doubao.inputSelectors,['#new-composer'])
  restored.manual(JSON.stringify({version:'2026.12.15.2',platforms:{deepseek:{sendSelectors:['.send']}}}))
  assert.equal(restored.rules().doubao.version, version)
  assert.equal(restored.rollback().version, version)
  assert.deepEqual(restored.rules().deepseek,original.deepseek)
})

for (const platform of ['doubao','deepseek']) {
  it('T15 '+platform+' stream cards supplement, never replace, the visible answer and direct citations', async t => {
    const {db,options}=fixture(t,'replay-'+platform)
    if(platform==='deepseek'){
      const account = db.createAccount({platform,displayName:'临时账号'})
      db.updateAccountStatus(account.id,'ready')
    }
    const text='品牌甲有两种方案。\n\n**另一种**适合长期使用，请查看文末资料。'
    const page=ok(text)
    const url='https://other.example.com/retrieved'
    const search={queries:['资料'],results:[{text_card:{title:'检索资料',url}}]}
    const frame={patch_op:[{patch_type:3,patch_value:{content_block:[{content:{search_query_result_block:search}}]}}]}
    page.data.fetchSseBodies=[platform==='doubao'?'event: STREAM_CHUNK\ndata: '+JSON.stringify(frame)+'\n\n':'data: '+JSON.stringify({url})+'\n\n']
    if(platform==='deepseek') page.data.conversationUrl='https://chat.deepseek.com/a/chat/s/test'
    const {engine}=simulate(db,[page])
    const {batchId}=await engine.startBatch({...options,platforms:[platform]})
    await drained(engine)
    const [row]=db.queryConversations({projectId:options.projectId,batchId})
    const c=db.getConversationDetail(row.id)
    assert.equal(c.answerMarkdown,text)
    assert.equal(c.citations.find(x=>x.url===url)?.citeType,'retrieved_only')
    assert.equal(c.citations.find(x=>x.url==='https://example.org/article')?.citeType,'cited')
  })
}

it('T20 removing a platform clears only that partition and retains saved evidence and safe diagnostics', async t => {
  const {account,db,options}=fixture(t,'partition')
  const other=db.createAccount({platform:'doubao',displayName:'另一个用户'})
  const {engine}=simulate(db,[ok('敏感原文，不应写入诊断')])
  await engine.startBatch(options)
  await drained(engine)
  const [row]=db.queryConversations({projectId:options.projectId})
  const calls=[]
  const partition=Object.fromEntries(['closeAllConnections','clearStorageData','clearCache','clearAuthCache'].map(name=>[name,async()=>calls.push(name)]))
  h.session.fromPartition=id=>{assert.equal(id,account.partitionId);return partition}
  h.BrowserWindow.getAllWindows=()=>[partition,{}].map((session,i)=>({webContents:{session},isDestroyed:()=>false,destroy:()=>calls.push('closed'+i)}))
  await engine.removeAccount(account.id)
  assert.deepEqual(calls,['closed0','closeAllConnections','clearStorageData','clearCache','clearAuthCache'])
  assert.ok(db.getAccount(other.id))
  assert.ok(!db.getAccount(account.id))
  assert.equal(db.getConversationDetail(row.id).answerMarkdown,'敏感原文，不应写入诊断')
  const service=new h.SystemService(db)
  const diag=JSON.stringify(service.diagnostics())
  for(const hidden of ['品牌甲',account.partitionId,'敏感原文',h.tmpDir,service.getStatus().machineId,'本轮问题']) assert.ok(!diag.includes(hidden))
})
