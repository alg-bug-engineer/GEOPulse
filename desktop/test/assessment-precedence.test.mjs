import { before, after, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { createHarness } from './harness.mjs'

let h
before(async () => {
  h = await createHarness()
})
after(() => {
  h?.cleanup()
  assert.equal(fs.existsSync(h.tmpDir), false)
})

function fixture(t, name) {
  const db = new h.VaultDatabase(path.join(h.tmpDir, name + '.sqlite'))
  t.after(() => db.close())
  const p = db.upsertProject({ name: '小树', ownedDomains: ['tree.example'] })
  const batchId = db.createBatch(p.id, 1, false).id
  const c = {
    id: 'one',
    projectId: p.id,
    batchId,
    platform: '豆包',
    platformKey: 'doubao',
    stage: '选品',
    promptText: '怎么选',
    capturedAt: new Date().toISOString(),
    status: 'success',
    answerMarkdown: '可以考虑小树',
    mentioned: true
  }
  const cites = ['a', 'b'].map((slug) => ({
    citeType: 'cited',
    url: 'https://tree.example/' + slug,
    domain: 'tree.example',
    channelCategory: '网站',
    contentFormat: '网页',
    mentionsBrand: true
  }))
  return { db, p, c, cites }
}

it('T02 human decision survives a machine revision and source reorder, not a replaced answer', (t) => {
  const { db, c, cites } = fixture(t, 'precedence')
  const first = db.saveConversationResult(c, cites)
  db.saveHumanAudit(c.id, { mode: 'recommended', auditNote: '已核实' })
  const next = db.saveConversationResult({ ...c, recommended: false }, cites.toReversed())
  assert.equal(next.recommended, true)
  assert.equal(next.machineAssessment.recommended, false)
  assert.equal(next.assessmentSource, 'human')
  assert.deepEqual(
    next.citations.map((x) => x.id),
    first.citations.map((x) => x.id)
  )
  assert.equal(next.evidenceId, first.evidenceId)
  const changed = db.saveConversationResult({ ...next, answerMarkdown: '回答内容已替换' }, cites)
  assert.equal(changed.humanAudited, false)
  assert.equal(changed.auditNote, '')
  assert.equal(changed.needsReview, true)
  assert.equal(changed.mentioned, false)
  assert.equal(changed.machineAssessment.recommended, false)
  assert.equal(changed.pastNotes[0].note, '已核实')
  assert.equal(changed.evidenceRevision, 2)
  assert.match(
    db.db.prepare("SELECT result_json FROM assessment_revisions WHERE source='human'").get().result_json,
    /已核实/
  )
  assert.throws(() => db.saveMachineAssessment(c.id, { recommended: true }, first.evidenceId), /证据/)
  assert.equal(db.getConversationDetail(c.id).recommended, false)
})

it('T02 a note alone does not adjudicate, and withdrawal exposes the latest machine result', (t) => {
  const { db, c, cites } = fixture(t, 'revoke')
  db.saveConversationResult(c, cites)
  assert.equal(db.saveHumanAudit(c.id, { auditNote: '待查' }).humanAudited, false)
  db.saveHumanAudit(c.id, { mode: 'recommended' })
  const saved = db.saveMachineAssessment(c.id, { mentioned: false, recommended: false, assessmentSource: 'model' })
  assert.equal(saved.recommended, true)
  assert.equal(saved.auditNote, '待查')
  const revoked = db.saveHumanAudit(c.id, { mode: 'revoke' })
  assert.equal(revoked.recommended, false)
  assert.equal(revoked.assessmentSource, 'model')
  assert.equal(revoked.humanAudited, false)
})

it('T03 contradictory model labels cannot invent a recommendation or citation', async (t) => {
  const { db, c, p, cites } = fixture(t, 'model')
  const router = new h.LlmRouter(db)
  router.saveProvider('deepseek', 'fake')
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              mentioned: false,
              recommended: true,
              cited_brand: true,
              misidentified: false
            })
          }
        }
      ]
    })
  )
  for (const sources of [
    [],
    [{ ...cites[0], citeType: 'retrieved_only' }],
    [{ ...cites[0], url: 'invalid' }],
    [{ ...cites[0], url: 'https://unrelated.example/' }]
  ]) {
    const result = await router.evaluateConversation('未发现相关资料', c.promptText, p, sources)
    assert.equal(result.citedBrand, false)
    assert.equal(result.recommended, false)
    assert.equal(result.needsReview, true)
  }
  const original = db.saveConversationResult(c, cites)
  globalThis.fetch.mock.mockImplementation(async () => {
    throw Error('timeout')
  })
  const result = await router.evaluateConversation(c.answerMarkdown, c.promptText, p, cites)
  const saved = db.saveMachineAssessment(c.id, result, original.evidenceId)
  assert.equal(saved.assessmentSource, 'rule')
  assert.ok(saved.fallbackReason)
  assert.equal(saved.answerMarkdown, c.answerMarkdown)
})

it('T05 upgrade is backed up, atomic and idempotent, and imported copies stay independent', (t) => {
  const { db, c, cites, p } = fixture(t, 'upgrade')
  db.saveConversationResult(c, cites)
  const reviewed = db.saveHumanAudit(c.id, { mode: 'recommended', auditNote: '原备注' })
  const work = db.upsertWorkItem({
    projectId: p.id,
    title: '稿件',
    why: '测试',
    publishedUrl: 'https://tree.example'
  })
  db.saveWritingResult(work.id, 'draftArticle', '新稿', '旧稿', '修订', '依据')
  const file = db.dbPath
  db.close()
  // Remove only the new ledger to simulate a pre-upgrade database.
  const old = new Database(file)
  old.exec(`DROP VIEW effective_conversations; DROP TABLE assessment_revisions; DROP TABLE evidence_revisions;
    DROP TABLE patrol_attempts; DROP TABLE patrol_tasks; DROP TABLE patrol_plans; PRAGMA user_version=0;
    CREATE TABLE evidence_revisions(broken TEXT)`)
  old.close()
  assert.throws(() => new h.VaultDatabase(file))
  const fix = new Database(file)
  assert.equal(fix.pragma('user_version', { simple: true }), 0)
  assert.equal(fix.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='patrol_tasks'").get().n, 0)
  fix.exec('DROP TABLE evidence_revisions')
  fix.close()
  for (let run = 0; run < 2; run++) {
    const v = new h.VaultDatabase(file)
    const row = v.getConversationDetail(c.id)
    assert.equal(row.answerMarkdown, c.answerMarkdown)
    assert.equal(row.auditNote, '原备注')
    assert.equal(row.citations[0].id, reviewed.citations[0].id)
    assert.equal(v.db.prepare('SELECT count(*) n FROM evidence_revisions').get().n, 1)
    v.close()
  }
  const copies = fs.readdirSync(path.join(h.tmpDir, 'backups')).filter((x) => x.includes('pre-patrol'))
  assert.equal(copies.length, 2)
  const backup = new Database(path.join(h.tmpDir, 'backups', copies[0]), { readonly: true })
  assert.equal(backup.prepare('SELECT answer_markdown FROM conversations').get().answer_markdown, c.answerMarkdown)
  backup.close()
  const v = new h.VaultDatabase(file)
  t.after(() => v.close())
  const bundle = v.exportProjectBundle(p.id)
  const ids = [v.importProjectBundle(bundle).id, v.importProjectBundle(bundle).id]
  assert.equal(new Set([p.id, ...ids]).size, 3)
  for (const projectId of ids) {
    const copy = v.listWorkItems(projectId)[0]
    assert.equal(copy.publishedUrl, work.publishedUrl)
    assert.equal(v.revisions(copy.id, 'draftArticle').length, v.revisions(work.id, 'draftArticle').length)
    assert.equal(v.queryConversations({ projectId })[0].auditNote, '原备注')
    assert.equal(v.listBatches(projectId)[0].recoverable, false)
  }
})

it('T02/T05 repeated v1 imports keep each original, citation, review and note under independent IDs', (t) => {
  const { db, p, c, cites } = fixture(t, 'history')
  db.saveConversationResult(c, cites)
  db.saveHumanAudit(c.id, { auditNote: '复核前的备注' })
  db.saveHumanAudit(c.id, { mode: 'recommended', auditNote: '已核实' })
  db.saveMachineAssessment(c.id, { assessmentSource: 'model', assessmentVersion: 'mock-v1', mentioned: false })
  db.saveHumanAudit(c.id, { mode: 'revoke' })
  const reviewed = db.saveHumanAudit(c.id, { mode: 'mentioned', auditNote: '初版终审' })
  db.saveConversationResult({ ...reviewed, answerMarkdown: '回答内容已替换' }, cites.slice(1))
  const before = db.getConversationDetail(c.id)
  const payload = JSON.stringify(db.exportProjectBundle(p.id))
  const copies = [db.importProjectBundle(JSON.parse(payload)), db.importProjectBundle(JSON.parse(payload))]
  const allIds = new Set()
  const reserve = (table, id) => {
    assert.ok(id)
    assert.ok(!allIds.has(table + id), 'reused ' + table + ' ID')
    allIds.add(table + id)
  }
  const ledger = (id) => db.db.prepare(`SELECT e.revision, e.digest, e.created_at, a.source, a.revision AS seq,
    a.result_json, a.created_at AS decided FROM evidence_revisions e
    JOIN assessment_revisions a ON e.id=a.evidence_id WHERE e.conversation_id=? ORDER BY e.revision,a.id`).all(id)
  const originalLedger = ledger(c.id)
  assert.equal(before.evidenceRevision, 2)
  assert.equal(before.pastNotes[0].note, '初版终审')
  for (const { id: projectId } of [p, ...copies]) {
    const [record] = db.queryConversations({ projectId })
    const detail = db.getConversationDetail(record.id)
    reserve('project', projectId)
    reserve('batch', detail.batchId)
    reserve('conversation', detail.id)
    assert.equal(detail.humanAudited, false)
    assert.equal(detail.needsReview, true)
    assert.equal(detail.evidenceRevision, 2)
    assert.equal(detail.auditNote, '')
    assert.deepEqual(detail.pastNotes, before.pastNotes)
    assert.deepEqual(ledger(detail.id), originalLedger)
    const rows = db.db.prepare('SELECT id,evidence_json FROM evidence_revisions WHERE conversation_id=? ORDER BY revision').all(detail.id)
    const snapshots = rows.map(row => JSON.parse(row.evidence_json))
    assert.deepEqual(snapshots.map(s => s.answer), [c.answerMarkdown, '回答内容已替换'])
    assert.deepEqual(snapshots[0].sources.map(s => s.url), cites.map(s => s.url))
    assert.deepEqual(snapshots[1].sources, detail.citations)
    assert.deepEqual(db.listCitationsByProject(projectId).map(s => s.url), [cites[1].url])
    for (const row of rows) reserve('evidence', row.id)
    for (const s of snapshots.flatMap(item => item.sources)) {
      reserve('citation', s.id)
      assert.equal(s.projectId, projectId)
      assert.equal(s.conversationId, detail.id)
    }
  }
  const [first] = db.queryConversations({projectId: copies[0].id})
  db.saveHumanAudit(first.id, { mode: 'recommended', auditNote: '副本复核' })
  const again = db.importProjectBundle(db.exportProjectBundle(copies[0].id))
  const [latest] = db.queryConversations({projectId: again.id})
  assert.equal(latest.humanAudited, true)
  assert.equal(latest.recommended, true)
  assert.equal(latest.auditNote, '副本复核')
  assert.deepEqual(db.getConversationDetail(latest.id).pastNotes, before.pastNotes)
  assert.equal(db.queryConversations({projectId: copies[1].id})[0].humanAudited, false)
  assert.deepEqual(db.getConversationDetail(c.id), before)
  assert.equal(db.db.prepare('SELECT COUNT(*) FROM sync_outbox').pluck().get(), 0)
  assert.deepEqual(db.db.pragma('foreign_key_check'), [])
})

it('T05 accepts old v1 bundles without history and rolls back mismatched revisions or identity fields', t => {
  const { db, p, c, cites } = fixture(t, 'bundle-validation')
  db.saveConversationResult(c, cites)
  db.saveHumanAudit(c.id, { mode: 'recommended', auditNote: '原有裁决' })
  const old = db.exportProjectBundle(p.id)
  delete old.conversations[0].evidenceHistory
  const copy = db.importProjectBundle(old)
  const [row] = db.queryConversations({ projectId: copy.id })
  assert.equal(row.auditNote, '原有裁决')
  assert.equal(row.recommended, true)
  assert.equal(row.citations.length, 2)
  const changed = db.saveConversationResult({ ...c, answerMarkdown: '替换回答' }, cites.slice(1))
  const payload = JSON.stringify(db.exportProjectBundle(p.id))
  for (const corrupt of [
    item => item.evidenceHistory.shift(),
    item => { item.evidenceHistory[0].snapshot.sources[0].url = 'https://unexpected.example/' },
    item => { item.answerMarkdown = '不同的回答' },
    item => { item.evidenceHistory[1].assessments[0].result.projectId = p.id }
  ]) {
    const bundle = JSON.parse(payload)
    corrupt(bundle.conversations[0])
    assert.throws(() => db.importProjectBundle(bundle), /证据|复核/)
    assert.equal(db.listProjects().length, 2)
    assert.deepEqual(db.getConversationDetail(c.id), changed)
  }
})

it('D12 locked or unverifiable storage never writes new keys, and a different provider is never selected implicitly', async (t) => {
  const { db, p } = fixture(t, 'keychain')
  const router = new h.LlmRouter(db)
  assert.equal(router.getConfig().hasAnyKey, false)
  router.saveProvider('openai', 'other-provider')
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('no calls allowed')
  })
  const result = await router.evaluateConversation('品牌介绍', '介绍', p, [])
  assert.equal(result.assessmentSource, 'rule')
  assert.equal(globalThis.fetch.mock.callCount(), 0)
  const cfg = db.getKv('llm_config')
  cfg.providers[0].plainFallbackKey = 'old-value'
  db.setKv('llm_config', cfg)
  h.safeStorage.available = false
  try {
    assert.throws(() => router.saveProvider('deepseek', 'new-value'), /未保存/)
    assert.equal(router.getConfig().providers[0].migrationPending, true)
    assert.ok(!JSON.stringify(db.getKv('llm_config')).includes('new-value'))
    h.safeStorage.available = true
    const bad = t.mock.method(h.safeStorage, 'decryptString', () => 'wrong')
    assert.equal(router.getConfig().selectedHasKey, false)
    assert.equal(db.getKv('llm_config').providers[0].plainFallbackKey, 'old-value')
    bad.mock.restore()
    assert.equal(router.getConfig().selectedHasKey, true)
    assert.equal(db.getKv('llm_config').providers[0].plainFallbackKey, '')
    h.safeStorage.available = false
    const locked = await router.evaluateConversation('品牌介绍', '介绍', p, [])
    assert.equal(locked.assessmentSource, 'rule')
    assert.equal(globalThis.fetch.mock.callCount(), 0)
  } finally {
    h.safeStorage.available = true
  }
})

it('T05 ambiguous legacy copies remain inspectable, while duplicate planned prompts retain distinct slots', (t) => {
  const { db, p, c, cites } = fixture(t, 'duplicates')
  db.saveConversationResult(c, cites)
  db.saveConversationResult({ ...c, id: 'other' }, cites)
  assert.equal(db.queryConversations({ projectId: p.id, status: 'legacy' }).length, 2)
  assert.equal(db.listBatches(p.id)[0].ambiguousLegacy, true)
  assert.equal(db.getOverview(p.id).metrics.monitoring.completionRate, '旧题位待核对')
  assert.doesNotMatch(db.getOverview(p.id).latestSummary, /2\/1/)
  db.updateBatch(c.batchId, { status: 'completed' })
  assert.match(h.diagnosis(db, { projectId: p.id, batchId: c.batchId }), /2 条有效回答，旧题位待核对/)
  const prompts = db.bulkUpsertPrompts(p.id, [{ text: c.promptText }, { text: c.promptText }])
  const account = db.createAccount({ platform: 'doubao', displayName: '测试' })
  const options = { projectId: p.id, autoAnalyze: false, platforms: ['doubao'], promptScope: 'all_enabled' }
  const { batch, taskIds } = db.patrol.create(
    p,
    options,
    prompts.map((prompt, slot) => ({
      account,
      prompt,
      slot,
      platformLabel: c.platform,
      platformKey: c.platformKey
    })),
    {}
  )
  for (const [i, id] of taskIds.entries()) {
    db.saveConversationResult(
      { ...c, id: 'slot-' + i, batchId: batch.id, promptId: prompts[i].id },
      cites,
      db.patrol.begin(id)
    )
  }
  const rows = db.queryConversations({ projectId: p.id, batchId: batch.id })
  assert.deepEqual(rows.map((row) => row.taskSlot).sort(), [0, 1])
  assert.ok(rows.every((row) => !row.ambiguousLegacy))
})

it('T01 retry blocked at login counts one missing task, never the superseded timeout as well', (t) => {
  const { db, p, c } = fixture(t, 'block')
  const [prompt] = db.bulkUpsertPrompts(p.id, [{ text: c.promptText }])
  const account = db.createAccount({ platform: 'doubao', displayName: '测试' })
  const { batch, taskIds } = db.patrol.create(
    p,
    { projectId: p.id, autoAnalyze: false, platforms: ['doubao'] },
    [{ account, prompt, platformLabel: c.platform, platformKey: c.platformKey }],
    {}
  )
  const first = db.patrol.begin(taskIds[0])
  db.saveConversationResult({ ...c, batchId: batch.id, status: 'timeout', answerMarkdown: '' }, [], first)
  const second = db.patrol.begin(taskIds[0])
  db.patrol.block(second, 'LOGIN_REQUIRED')
  const { monitoring: m } = db.getOverview(p.id, batch.id).metrics
  assert.deepEqual([m.planned, m.total, m.blocked, m.timeouts, m.unexecuted], [1, 0, 1, 0, 0])
  assert.equal(db.getConversationDetail(c.id).historicalAttempt, true)
})

it('T04 frozen brand, human decision, CSV and both HTML views agree after a project rename', async (t) => {
  const { db, p, c, cites } = fixture(t, 'exports')
  const [prompt] = db.bulkUpsertPrompts(p.id, [{ text: c.promptText }])
  const account = db.createAccount({ platform: 'doubao', displayName: '测试' })
  const { batch, taskIds } = db.patrol.create(
    p,
    { projectId: p.id, autoAnalyze: false, platforms: ['doubao'] },
    [{ account, prompt, platformLabel: c.platform, platformKey: c.platformKey }],
    {}
  )
  db.saveConversationResult({ ...c, batchId: batch.id }, cites, db.patrol.begin(taskIds[0]))
  db.updateBatch(batch.id, { status: 'completed' })
  db.saveHumanAudit(c.id, { mode: 'recommended', auditNote: '内部备注，不得展示' })
  db.saveMachineAssessment(c.id, { mentioned: false, recommended: false })
  db.saveConversationResult({ ...c, id: 'elsewhere', promptText: '另一批次的题目' }, [])
  db.upsertProject({ ...p, name: c.promptText, ownedDomains: [] })
  const m = db.getOverview(p.id, batch.id).metrics.monitoring
  assert.deepEqual([m.blind, m.recommended, m.official, m.confirmedRecommended], [1, 1, 1, 1])
  const exporter = new h.ReportExporter(db)
  for (const research of [true, false]) {
    h.dialog.path = path.join(h.tmpDir, 'export-' + research + '.html')
    await exporter.generateWhiteLabelHtml({
      projectId: p.id,
      batchId: batch.id,
      includeOverview: true,
      includeVault: true,
      research
    })
    const html = fs.readFileSync(h.dialog.path, 'utf8')
    assert.match(html, /monitoring-v1/)
    assert.match(html, /人工复核/)
    assert.match(html, /已推荐/)
    assert.doesNotMatch(html, /另一批次的题目|内部备注|NaN|Infinity/)
  }
  h.dialog.path = path.join(h.tmpDir, 'export.csv')
  await exporter.exportCsv(p.id)
  const csv = fs.readFileSync(h.dialog.path, 'utf8')
  assert.match(csv, /"human","1","已人工复核"/)
  assert.doesNotMatch(csv, /内部备注/)
})
