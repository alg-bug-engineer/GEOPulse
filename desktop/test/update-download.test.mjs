import { before, after, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHarness } from './harness.mjs'

let h
before(async () => {
  h = await createHarness()
})
after(() => h?.cleanup())
const keys = generateKeyPairSync('ed25519')
const pem = (key) => key.export({ type: 'spki', format: 'pem' }).toString()
const digest = (buf) => createHash('sha256').update(buf).digest('hex')
const keyId = digest(keys.publicKey.export({ type: 'spki', format: 'der' }))
const prefix = '/api/v1/desktop-updates/team/darwin/arm64'
const dmg = Buffer.from('synthetic dmg bytes')
const zip = Buffer.from('synthetic signed zip bytes')
const info = (buf) => ({ size: buf.length, sha256: digest(buf) })
const manifest = {
  schema: 1,
  appId: 'com.brandcitelab.geopulse.desktop',
  channel: 'team',
  platform: 'darwin',
  arch: 'arm64',
  version: '1.5.10',
  publishedAt: '2026-12-13T14:00:00.000Z',
  notes: '本次更新含 “测试:一” 与 "测试:二"。',
  signed: true,
  files: { dmg: info(dmg), zip: info(zip) }
}
function envelope(body = manifest) {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
  return { payload: raw.toString('base64'), signature: sign(null, raw, keys.privateKey).toString('base64') }
}
const rejected = (job, code) =>
  assert.rejects(job, (error) => error?.code === code && !error.message.includes(keyId))
function fixture(patch = {}) {
  const calls = [],
    events = []
  const mock = {
    latest: () => Response.json(envelope()),
    artifact: (url) => new Response(url.endsWith('zip') ? zip : dmg)
  }
  const controller = new AbortController()
  const options = {
    origin: 'http://127.0.0.1:31812',
    publicKey: pem(keys.publicKey),
    native: false,
    currentVersion: '1.5.9-internal.3',
    cacheDir: path.join(h.tmpDir, randomUUID()),
    signal: controller.signal,
    fetch: async (url, init) => {
      calls.push({ url, init })
      return url.endsWith('/latest') ? mock.latest() : mock.artifact(url, init)
    },
    onProgress: (p) => events.push(p),
    ...patch
  }
  const file = path.join(options.cacheDir, 'brandcitelab-team-' + digest(dmg) + '.dmg')
  return {
    calls,
    events,
    options,
    mock,
    controller,
    file,
    part: file + '.part',
    get: (overrides) => h.downloadUpdate({ ...options, ...overrides })
  }
}

it('desktop update verifies a signed manifest before selecting each package and sends only the channel fingerprint', async () => {
  const f = fixture({ origin: 'https://brandcitelab.com' })
  for (const native of [false, true]) {
    const result = await f.get({ native })
    const body = native ? zip : dmg
    assert.equal(result.format, native ? 'zip' : 'dmg')
    assert.equal(result.notes, manifest.notes)
    assert.equal(result.version, manifest.version)
    assert.deepEqual(await fs.readFile(result.path), body)
    assert.equal((await fs.stat(result.path)).mode & 0o077, 0)
    assert.ok(await h.verifyDownloaded(result))
    assert.deepEqual(f.events.at(-1), {
      version: manifest.version,
      notes: manifest.notes,
      size: body.length,
      received: body.length
    })
    assert.equal(
      f.calls.at(-1).url,
      f.options.origin + prefix + '/artifacts/' + digest(body) + '.' + result.format
    )
    assert.equal(f.calls.at(-2).url, f.options.origin + prefix + '/latest')
  }
  for (const { url, init } of f.calls) {
    assert.equal(init.method, 'GET')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    assert.equal(init.cache, 'no-store')
    assert.deepEqual(init.headers, { Authorization: 'Bearer ' + keyId, 'Accept-Encoding': 'identity' })
    assert.equal(url.includes(keyId), false)
  }
})

it('missing update endpoint is distinct from a paused channel or a withdrawn artifact', async () => {
  const f = fixture()
  f.mock.latest = () => new Response('not found', {status: 404})
  await rejected(f.get(), 'UPDATE_ROUTE')
  f.mock.latest = () => new Response(null, {status: 204})
  assert.equal(await f.get(), null)
  assert.equal(f.calls.length, 2)
  f.mock.latest = () => Response.json(envelope())
  f.mock.artifact = () => new Response('gone', {status: 404})
  assert.equal(await f.get(), null)
  await assert.rejects(fs.stat(f.file), { code: 'ENOENT' })
})

it('desktop update rejects wrong origins, private key input, non-Ed25519 keys, HTTP redirects and channel mismatch', async () => {
  const f = fixture()
  for (const origin of [
    'https://brandcitelab.com.invalid',
    'http://brandcitelab.com',
    'http://127.0.0.1:65536',
    'http://localhost:3000',
    'https://user@brandcitelab.com',
    'http://127.0.0.1:8000/path'
  ]) {
    await rejected(f.get({ origin }), 'UPDATE_ORIGIN')
  }
  for (const publicKey of [
    pem(generateKeyPairSync('x25519').publicKey),
    'not a key',
    keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    f.options.publicKey + f.options.publicKey
  ])
    await rejected(f.get({ publicKey }), 'UPDATE_KEY')
  assert.equal(f.calls.length, 0)
  f.mock.latest = () => Response.redirect('https://untrusted.example')
  await rejected(f.get(), 'UPDATE_ORIGIN')
  f.mock.latest = () => new Response('secret server details', { status: 401 })
  await rejected(f.get(), 'UPDATE_AUTH')
  f.mock.latest = () => Response.json(envelope())
  f.mock.artifact = () => Response.redirect('https://untrusted.example')
  await rejected(f.get(), 'UPDATE_ORIGIN')
  assert.equal(f.calls.length, 4)
  await assert.rejects(fs.stat(f.file), { code: 'ENOENT' })
})

it('desktop update rejects noncanonical encodings, unsigned changes, duplicate fields and overlong responses', async () => {
  const f = fixture()
  const valid = envelope()
  f.mock.latest = () =>
    Response.json({ ...valid, payload: envelope({ ...manifest, version: '2.0.0' }).payload })
  await rejected(f.get(), 'UPDATE_SIGNATURE')
  f.mock.latest = () => Response.json(valid)
  await rejected(f.get({ publicKey: pem(generateKeyPairSync('ed25519').publicKey) }), 'UPDATE_SIGNATURE')
  for (const candidate of [
    JSON.stringify({ ...valid, signature: valid.signature + '\n' }),
    JSON.stringify({ ...valid, extra: 1 }),
    '{"signature":"","payload":"' + valid.payload + '","signature":"' + valid.signature + '"}',
    JSON.stringify(
      envelope(Buffer.from(JSON.stringify(manifest).replace('"schema":1', '"schema":2,"schema":1')))
    ),
    JSON.stringify(envelope(Buffer.from([0xff, 0xfe, 0xfd]))),
    ' '.repeat(32769) + JSON.stringify(valid)
  ]) {
    f.mock.latest = () => new Response(candidate)
    await rejected(f.get(), 'UPDATE_MANIFEST')
  }
  assert.ok(f.calls.every((call) => call.url.endsWith('/latest')))
})

it('desktop update validates the complete product, semver, timestamp, both artifacts and version pin', async () => {
  const f = fixture()
  const files = manifest.files
  for (const change of [
    { appId: 'com.other.app' },
    { channel: 'beta' },
    { arch: 'x64' },
    { platform: 'win32' },
    { signed: 'yes' },
    { schema: 2 },
    { additional: 'https://no.example' },
    { notes: '字'.repeat(1001) },
    { publishedAt: '2026-02-30T00:00:00.000Z' },
    { publishedAt: '2026-12-12T00:00:00Z' },
    { publishedAt: '2026-12-12T00:00:00.000+00:00' },
    { files: { dmg: files.dmg } },
    { files: { ...files, zip: { ...files.zip, sha256: files.zip.sha256.toUpperCase() } } },
    { files: { ...files, zip: { ...files.zip, size: 1073741825 } } },
    { files: { ...files, dmg: { ...files.dmg, size: 0 } } },
    { files: { ...files, dmg: { ...files.dmg, size: 1.5 } } },
    ...['1.05.10', 'v2.0.0', '1.5', '1.5.10-beta', '2.0.0+build', '1000000.0.0', '1.5.10/zip'].map(
      (version) => ({ version })
    )
  ]) {
    f.mock.latest = () => Response.json(envelope({ ...manifest, ...change }))
    await rejected(f.get(), 'UPDATE_MANIFEST')
  }
  f.mock.latest = () => Response.json(envelope())
  for (const currentVersion of ['1.5.10', '1.5.10-internal.1', '1.5.10+build', '1.10.0', '2.0.0'])
    assert.equal(await f.get({ currentVersion }), null)
  assert.equal(await f.get({ expectedVersion: '1.5.11' }), null)
  await rejected(f.get({ currentVersion: 'local' }), 'UPDATE_VERSION')
  f.mock.latest = () => Response.json(envelope({ ...manifest, signed: false }))
  await rejected(f.get({ native: true }), 'UPDATE_UNSIGNED')
  assert.ok(f.calls.every((call) => call.url.endsWith('/latest')))
  assert.equal((await f.get()).format, 'dmg')
})

it('desktop update revalidates the active release and cached bytes without redownloading at installation time', async () => {
  const f = fixture()
  const update = await f.get()
  assert.deepEqual(await f.get(), update)
  assert.ok(await h.isReleaseCurrent(f.options, update))
  f.mock.latest = () => Response.json(envelope({ ...manifest, files: { zip: info(zip), dmg: info(zip) } }))
  assert.equal(await h.isReleaseCurrent(f.options, update), false)
  f.mock.latest = () => Response.json(envelope({ ...manifest, version: '1.5.11' }))
  assert.equal(await h.isReleaseCurrent(f.options, update), false)
  f.mock.latest = () => new Response(null, { status: 204 })
  assert.equal(await h.isReleaseCurrent(f.options, update), false)
  assert.equal(await f.get(), null)
  assert.equal(f.calls.filter((c) => c.url.includes('/artifacts/')).length, 1)
  await fs.writeFile(update.path, Buffer.alloc(update.size))
  assert.equal(await h.verifyDownloaded(update), false)
  await fs.truncate(update.path, 1)
  assert.equal(await h.verifyDownloaded(update), false)
  f.mock.latest = () => Response.json(envelope())
  f.mock.artifact = () => new Response(null, { status: 404 })
  assert.equal(await f.get(), null)
  assert.equal(await h.verifyDownloaded(update), false)
  f.mock.artifact = () => new Response(dmg)
  assert.ok(await h.verifyDownloaded(await f.get()))
})

it('desktop update retains partial bytes and validates the complete range before an atomic rename', async () => {
  const f = fixture()
  f.mock.artifact = () => new Response(dmg.subarray(0, 4))
  await rejected(f.get(), 'UPDATE_NETWORK')
  await assert.rejects(fs.stat(f.file), { code: 'ENOENT' })
  assert.deepEqual(await fs.readFile(f.part), dmg.subarray(0, 4))
  f.mock.artifact = () =>
    new Response(dmg.subarray(4), {
      status: 206,
      headers: {
        'Content-Range': 'bytes 4-' + (dmg.length - 1) + '/' + dmg.length,
        'Content-Length': String(dmg.length - 4)
      }
    })
  const update = await f.get()
  assert.equal(f.calls.at(-1).init.headers.Range, 'bytes=4-')
  assert.equal(f.events.at(-2).received, 4)
  assert.ok(await h.verifyDownloaded(update))
  await assert.rejects(fs.stat(f.part), { code: 'ENOENT' })
  const ignored = fixture()
  await fs.mkdir(ignored.options.cacheDir)
  await fs.writeFile(ignored.part, 'stale')
  assert.ok(await h.verifyDownloaded(await ignored.get()))
  assert.equal(ignored.calls.at(-1).init.headers.Range, 'bytes=5-')
})

it('desktop update never exposes mismatched, oversized or invalid partial files as installers', async () => {
  const f = fixture()
  await fs.mkdir(f.options.cacheDir)
  for (const response of [
    new Response(Buffer.alloc(dmg.length)),
    new Response(Buffer.alloc(dmg.length + 1)),
    new Response(dmg, { headers: { 'Content-Length': '9999' } }),
    new Response(dmg, { headers: { 'Content-Encoding': 'gzip' } }),
    new Response(dmg.subarray(2), {
      status: 206,
      headers: { 'Content-Range': 'bytes 2-' + (dmg.length - 1) + '/' + dmg.length }
    })
  ]) {
    await fs.writeFile(f.part, dmg.subarray(0, 1))
    f.mock.artifact = () => response
    await rejected(f.get(), 'UPDATE_INTEGRITY')
    await assert.rejects(fs.stat(f.file), { code: 'ENOENT' })
    await assert.rejects(fs.stat(f.part), { code: 'ENOENT' })
  }
})

it('desktop update confines pruning to stale owned files and never follows links', async () => {
  const f = fixture()
  const dir = f.options.cacheDir
  await fs.mkdir(dir)
  const other = path.join(dir, 'other.zip')
  const fresh = path.join(dir, 'geopulse-team-' + digest('fresh') + '.zip')
  const stale = path.join(dir, 'geopulse-team-' + digest('stale') + '.dmg.part')
  const link = path.join(dir, 'geopulse-team-' + digest('link') + '.dmg')
  for (const file of [other, fresh, stale]) await fs.writeFile(file, 'keep')
  for (const file of [other, stale]) await fs.utimes(file, new Date(0), new Date(0))
  await fs.symlink(other, link)
  await fs.symlink(other, f.part)
  await rejected(f.get(), 'UPDATE_CACHE')
  assert.equal(await fs.readFile(other, 'utf8'), 'keep')
  assert.equal(await fs.readFile(fresh, 'utf8'), 'keep')
  assert.equal((await fs.lstat(link)).isSymbolicLink(), true)
  await assert.rejects(fs.stat(stale), { code: 'ENOENT' })
  await fs.unlink(f.part)
  await fs.link(other, f.file)
  await rejected(f.get(), 'UPDATE_CACHE')
  assert.equal(await fs.readFile(other, 'utf8'), 'keep')
  await fs.unlink(f.file)
  await fs.symlink(other, f.file)
  assert.equal(await h.verifyDownloaded({ ...info(Buffer.from('keep')), path: f.file }), false)
  await rejected(f.get(), 'UPDATE_CACHE')
})

it('desktop update refuses insufficient disk space before requesting a package', async (t) => {
  const f = fixture()
  t.mock.method(fs, 'statfs', async () => ({ bsize: 1n, bavail: BigInt(dmg.length - 1) }))
  await rejected(f.get(), 'UPDATE_DISK')
  assert.equal(f.calls.length, 1)
  assert.deepEqual(await fs.readdir(f.options.cacheDir), [])
})

it('desktop update safely cancels a stalled stream, keeps its prefix and prevents concurrent writers', async () => {
  const f = fixture()
  let closed = false
  const started = Promise.withResolvers()
  f.mock.artifact = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(dmg.subarray(0, 5))
        },
        pull() {
          started.resolve()
        },
        cancel() {
          closed = true
        }
      })
    )
  const inFlight = f.get()
  await started.promise
  await rejected(f.get(), 'UPDATE_BUSY')
  f.controller.abort()
  await rejected(inFlight, 'UPDATE_ABORTED')
  assert.ok(closed)
  await assert.rejects(fs.stat(f.file), { code: 'ENOENT' })
  assert.deepEqual(await fs.readFile(f.part), dmg.subarray(0, 5))
  const count = f.calls.length
  await rejected(f.get(), 'UPDATE_ABORTED')
  assert.equal(f.calls.length, count)
})

it('desktop update deadlines apply to stalled headers and stalled response bodies', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture()
  f.mock.latest = () => new Promise(() => {})
  let pending = f.get()
  t.mock.timers.tick(15001)
  await rejected(pending, 'UPDATE_TIMEOUT')
  const g = fixture()
  const reached = Promise.withResolvers()
  g.mock.artifact = () =>
    new Response(
      new ReadableStream({
        pull() {
          reached.resolve()
        }
      })
    )
  pending = g.get()
  await reached.promise
  t.mock.timers.tick(45001)
  await rejected(pending, 'UPDATE_TIMEOUT')
  await assert.rejects(fs.stat(g.file), { code: 'ENOENT' })
})
