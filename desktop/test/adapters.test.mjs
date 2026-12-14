import { before, after, it } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign, createHash } from 'node:crypto'
import { createHarness } from './harness.mjs'
import path from 'node:path'

let h
before(async () => {
  h = await createHarness()
})
after(() => h?.cleanup())
function fixture(t, name) {
  const db = new h.VaultDatabase(path.join(h.tmpDir, name + '.sqlite'))
  t.after(() => db.close())
  return new h.Adapters(db)
}
const version = '2027.01.01.1'
function releases() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({ type: 'spki', format: 'pem' })
  let pulls = 0
  function offer(rules, version, platforms, withdrawn = [], downloading) {
    const raw = Buffer.from(JSON.stringify({ version, platforms }))
    const ticket = '0123456789abcdef'
    return rules.check(async (url, opts) => {
      if (url.includes('/manifest?')) {
        const prior = new URL(url, 'https://example.invalid').searchParams.get('version')
        if (version.localeCompare(prior, 'en', { numeric: true }) <= 0) return { withdrawn }
        return { version, ticket, withdrawn, sha256: createHash('sha256').update(raw).digest('hex') }
      }
      assert.equal(url, '/api/v1/adapters/download')
      assert.deepEqual(opts, { method: 'POST', body: { ticket } })
      pulls++
      await downloading?.()
      return { payload: raw.toString('base64'), signature: sign(null, raw, privateKey).toString('base64') }
    }, key)
  }
  return { offer, pulls: () => pulls }
}
const v2 = '2027.01.01.2'
const v3 = '2027.01.01.3'
const a = { doubao: { inputSelectors: ['textarea.syntheticA'] } }
const b = { deepseek: { inputSelectors: ['textarea.syntheticB'] } }
const c = { doubao: { sendSelectors: ['button.syntheticC'] } }
for (const legacy of [false, true]) {
  it('T15 withdrawing Doubao leaves DeepSeek active through restart, legacy=' + legacy, async (t) => {
    const file = path.join(h.tmpDir, 'recall-only-A-' + legacy + '.sqlite')
    let db = new h.VaultDatabase(file)
    t.after(() => db.close())
    let rules = new h.Adapters(db)
    const original = rules.rules()
    const { offer, pulls } = releases()
    await offer(rules, version, a)
    await offer(rules, v2, b)
    const activeBatch = rules.rules()
    assert.deepEqual(activeBatch.doubao.inputSelectors, a.doubao.inputSelectors)
    assert.deepEqual(activeBatch.deepseek.inputSelectors, b.deepseek.inputSelectors)
    if (legacy) db.db.prepare("DELETE FROM app_kv WHERE key IN ('adapter_rules_history','adapter_prev_history')").run()
    const check = () => {
      assert.deepEqual(rules.rules().doubao, original.doubao)
      assert.deepEqual(rules.rules().deepseek, activeBatch.deepseek)
      assert.equal(rules.meta().version, v2)
      assert.equal(db.getKv('adapter_highest', null), v2)
      assert.equal(pulls(), 2)
    }
    const start = performance.now()
    await offer(rules, v2, b, [version])
    check()
    t.diagnostic('A withdrawn in ' + (performance.now() - start).toFixed(1) + ' ms, B retained at ' + v2)
    assert.deepEqual(activeBatch.doubao.inputSelectors, a.doubao.inputSelectors)
    await offer(rules, v2, b, [version])
    check()
    db.close()
    db = new h.VaultDatabase(file)
    rules = new h.Adapters(db)
    check()
    await offer(rules, v2, b)
    check()
    assert.throws(() => rules.manual(JSON.stringify({ version, platforms: a })), /撤回/)
    await offer(rules, v3, c)
    assert.deepEqual(rules.rules().doubao.sendSelectors, c.doubao.sendSelectors)
    rules.rollback()
    assert.equal(db.getKv('adapter_highest', null), v3)
    assert.deepEqual(rules.rules().deepseek, activeBatch.deepseek)
    assert.deepEqual(rules.rules().doubao, original.doubao)
    await offer(rules, v3, c)
    assert.equal(pulls(), 3)
    assert.equal(rules.meta().version, v2)
  })
}

it('T15 recalls replay partial same-site patches and clean the manual rollback snapshot', async (t) => {
  const rules = fixture(t, 'history')
  const original = rules.rules()
  const { offer } = releases()
  await offer(rules, version, a)
  await offer(rules, v2, b)
  await offer(rules, v3, c)
  rules.manual(JSON.stringify({ version: '2027.01.01.4', platforms: { kimi: { inputSelectors: ['textarea.k'] } } }))
  await rules.check(async () => ({ withdrawn: [version] }))
  assert.deepEqual(rules.rules().doubao.inputSelectors, original.doubao.inputSelectors)
  assert.deepEqual(rules.rules().doubao.sendSelectors, c.doubao.sendSelectors)
  rules.rollback()
  assert.deepEqual(rules.rules().kimi, original.kimi)
  assert.deepEqual(rules.rules().doubao.inputSelectors, original.doubao.inputSelectors)
  assert.deepEqual(rules.rules().doubao.sendSelectors, c.doubao.sendSelectors)
  await rules.check(async () => ({ withdrawn: [v3] }))
  assert.deepEqual(rules.rules().doubao, original.doubao)
  assert.deepEqual(rules.rules().deepseek.inputSelectors, b.deepseek.inputSelectors)
})

it('T15 an earlier local rule survives a later withdrawn revision and unrelated site updates', async (t) => {
  const rules = fixture(t, 'interleaved')
  const { offer } = releases()
  await offer(rules, version, a)
  const first = rules.rules().doubao
  await offer(rules, v2, { doubao: { inputSelectors: ['textarea.other'] } })
  for (let i = 3; i < 10; i++) await offer(rules, '2027.01.01.' + i, b)
  const latest = rules.rules().deepseek
  await rules.check(async () => ({ withdrawn: [v2] }))
  assert.deepEqual(rules.rules().doubao, first)
  assert.deepEqual(rules.rules().deepseek, latest)
  rules.reset()
  await rules.check(async () => ({ withdrawn: [version] }))
  rules.rollback()
  assert.notEqual(rules.rules().doubao.version, version)
  assert.deepEqual(rules.rules().deepseek, latest)
})

it('T15 a later withdrawal wins over a signed download already in flight', async (t) => {
  const rules = fixture(t, 'late')
  const { offer } = releases()
  await offer(rules, version, a)
  const original = rules.rules()
  await offer(rules, v2, b, [], () => rules.check(async () => ({ withdrawn: [v2] })))
  assert.deepEqual(rules.rules(), original)
  assert.throws(() => rules.manual(JSON.stringify({ version: v2, platforms: b })), /撤回/)
})
it('T15 manual rules reject host, strategy, executable, malformed selector and partial invalid replacements', (t) => {
  const rules = fixture(t, 'manual')
  const prior = rules.rules()
  for (const patch of [
    { host: 'www.example.org' },
    { strategy: 'plugin' },
    { url: 'https://example.com/' },
    { js: 'x' },
    { inputSelectors: ['alert(1)'] },
    { sendSelectors: ['button['] },
    { sseUrlPatterns: ['(.*)'] }
  ]) {
    assert.throws(() =>
      rules.manual(
        JSON.stringify({ version, platforms: { deepseek: { messageSelectors: ['.message'] }, doubao: patch } })
      )
    )
  }
  assert.deepEqual(rules.rules(), prior)
})
it('T15 remote checks handle outage, signature, digest, recall and duplicate delivery', async (t) => {
  const rules = fixture(t, 'remote'),
    prior = rules.meta()
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({ type: 'spki', format: 'pem' })
  const data = Buffer.from(
    JSON.stringify({ version, platforms: { deepseek: { inputSelectors: ['textarea.message'] } } })
  )
  const sha256 = createHash('sha256').update(data).digest('hex')
  const ticket = '0123456789abcdef'
  let delivery = { payload: data.toString('base64'), signature: Buffer.alloc(64).toString('base64') }
  let manifest = { version, sha256, ticket, withdrawn: [] }
  const get = async (path, opts) => {
    if (path.includes('/manifest?')) return manifest
    assert.deepEqual(opts, { method: 'POST', body: { ticket } })
    return delivery
  }
  assert.match((await rules.check(get, key)).message, /签名/)
  delivery.signature = sign(null, data, privateKey).toString('base64')
  manifest.sha256 = '0'.repeat(64)
  assert.match((await rules.check(get, key)).message, /摘要/)
  assert.equal(rules.meta().version, prior.version)
  manifest.sha256 = sha256
  assert.equal((await rules.check(get, key)).source, 'remote')
  assert.equal(
    (
      await rules.check(async () => {
        throw Error('offline')
      })
    ).version,
    version
  )
  manifest.withdrawn = [version]
  const start = performance.now()
  assert.equal((await rules.check(get, key)).version, prior.version)
  t.diagnostic(
    version + ' → ' + prior.version + ' in ' + (performance.now() - start).toFixed(1) + ' ms (local test)'
  )
  assert.throws(() => rules.manual(data.toString()), /撤回/)
  manifest.withdrawn = []
  assert.equal((await rules.check(get, key)).version, prior.version)
})
