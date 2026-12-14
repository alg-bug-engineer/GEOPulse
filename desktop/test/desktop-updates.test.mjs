import { before, after, it } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { randomUUID, generateKeyPairSync, createHash, sign } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createHarness } from './harness.mjs'

let h
before(async () => {
  h = await createHarness()
})
after(() => h?.cleanup())
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const images = { dmg: Buffer.from('synthetic-disk-image'), zip: Buffer.from('synthetic-mac-zip') }
const hash = (value) => createHash('sha256').update(value).digest('hex')
const files = Object.fromEntries(
  Object.entries(images).map(([format, data]) => [format, { sha256: hash(data), size: data.length }])
)
function fixture({ native = false, disabled = false } = {}) {
  const events = [],
    calls = [],
    stages = [],
    opened = []
  const feed = {
    schema: 1,
    channel: 'team',
    arch: 'arm64',
    platform: 'darwin',
    appId: 'com.brandcitelab.geopulse.desktop',
    version: '1.10.0',
    publishedAt: new Date().toISOString(),
    notes: '测试更新',
    signed: native,
    files
  }
  const state = { busy: false, paused: false, offline: false, restarts: 0 }
  const cacheDir = path.join(h.tmpDir, randomUUID())
  const updates = new h.DesktopUpdates({
    currentVersion: '1.9.1',
    notify: (s) => events.push(s),
    busy: () => state.busy,
    settings: disabled
      ? undefined
      : {
          origin: 'https://brandcitelab.com',
          cacheDir,
          native,
          publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
          fetch: async (url, options) => {
            calls.push(url)
            if (state.offline) throw Error('Sensitive upstream text')
            if (url.endsWith('/latest')) {
              if (state.paused) return new Response(null, { status: 204 })
              const body = Buffer.from(JSON.stringify(feed))
              const signature = sign(null, body, privateKey).toString('base64')
              return Response.json({ payload: body.toString('base64'), signature })
            }
            const format = native ? 'zip' : 'dmg'
            assert.ok(url.endsWith('/artifacts/' + files[format].sha256 + '.' + format))
            return new Response(images[format])
          }
        },
    stage: async (file) => {
      stages.push(file)
      if (state.busyAfterStage) state.busy = true
    },
    restart: () => {
      state.restarts++
    },
    openInstaller: async (file) => {
      opened.push(file)
      return ''
    }
  })
  return { state, feed, updates, cacheDir, calls, events, stages, opened }
}

it('a launch and manual check share one download and opening requires the advertised version, idle app and fresh approval', async () => {
  const { state, updates, calls, events, opened, feed, cacheDir } = fixture()
  const task = updates.check()
  assert.equal(updates.check(), task)
  assert.equal((await task).phase, 'ready')
  assert.equal(calls.length, 2)
  assert.equal(opened.length, 0)
  assert.equal(JSON.stringify(events).includes(cacheDir), false)
  assert.deepEqual(
    events.map((s) => s.revision),
    events.map((_, i) => i + 1)
  )
  await updates.install('../other.dmg')
  state.busy = true
  assert.match((await updates.install(feed.version)).message, /巡检/)
  assert.equal(opened.length, 0)
  state.busy = false
  assert.equal((await updates.install(feed.version)).phase, 'opened')
  assert.equal(opened.length, 1)
  assert.deepEqual(fs.readFileSync(opened[0]), images.dmg)
  assert.equal(calls.length, 3)
  assert.ok(calls.at(-1).endsWith('/latest'))
})
it('temporary outages, server pause and local replacement cannot open a stale disk image', async () => {
  const { state, updates, feed, cacheDir, opened } = fixture()
  state.offline = true
  const error = await updates.check()
  assert.equal(error.phase, 'failed')
  assert.doesNotMatch(error.message, /Sensitive/)
  state.offline = false
  await updates.check()
  state.paused = true
  assert.equal((await updates.install(feed.version)).phase, 'failed')
  state.paused = false
  await updates.check()
  const target = fs.readdirSync(cacheDir).find((name) => name.endsWith('.dmg'))
  fs.writeFileSync(path.join(cacheDir, target), Buffer.alloc(images.dmg.length))
  assert.match((await updates.install(feed.version)).message, /校验/)
  assert.equal(opened.length, 0)
  feed.version = '1.8.0'
  assert.equal((await updates.check()).phase, 'current')
})
it('native ZIP remains private until explicit install, delays restart if work began during staging', async () => {
  const { state, updates, stages, feed, opened } = fixture({ native: true })
  await updates.check()
  assert.equal(stages.length, 0)
  state.busyAfterStage = true
  assert.match((await updates.install(feed.version)).message, /巡检/)
  assert.equal(state.restarts, 0)
  assert.equal(stages[0].format, 'zip')
  state.busy = false
  await updates.install(feed.version)
  assert.equal(stages.length, 1)
  assert.equal(state.restarts, 1)
  assert.equal(opened.length, 0)
})
it('ordinary builds, outdated versions and shutdown create no installation work', async () => {
  const disabled = fixture({ disabled: true })
  assert.equal((await disabled.updates.check()).phase, 'disabled')
  assert.equal(disabled.calls.length, 0)
  const f = fixture()
  f.feed.version = '1.9.1'
  assert.equal((await f.updates.check()).phase, 'current')
  f.updates.close()
  await f.updates.check()
  assert.equal(f.calls.length, 1)
})

it('a withdrawal during deferred native installation prevents an explicit restart', async () => {
  const { state, updates, stages, feed } = fixture({ native: true })
  await updates.check()
  state.busyAfterStage = true
  await updates.install(feed.version)
  state.busy = false
  state.paused = true
  assert.match((await updates.install(feed.version)).message, /停止主动重启/)
  assert.equal(state.restarts, 0)
  assert.equal((await updates.check()).phase, 'failed')
  state.paused = false
  assert.equal((await updates.check()).phase, 'ready')
  await updates.install(feed.version)
  assert.equal(stages.length, 1)
  assert.equal(state.restarts, 1)
})

it('native installer serves a single verified file on ephemeral loopback and releases its socket and listeners', async () => {
  const updater = new EventEmitter()
  const file = path.join(h.tmpDir, 'test-app.zip')
  fs.writeFileSync(file, images.zip)
  const release = { ...files.zip, path: file, notes: '更新', version: '1.10.0', format: 'zip' }
  let feed, checking
  updater.setFeedURL = ({ url }) => {
    feed = url
  }
  updater.checkForUpdates = () => {
    checking = (async () => {
      assert.equal(new URL(feed).hostname, '127.0.0.1')
      assert.equal((await fetch(new URL('/unrelated', feed))).status, 404)
      const json = await (await fetch(feed)).json()
      assert.equal(json.sha256, release.sha256)
      assert.equal(json.name, release.version)
      assert.deepEqual(Buffer.from(await (await fetch(json.url)).arrayBuffer()), images.zip)
      updater.emit('update-downloaded')
    })().catch((err) => {
      updater.emit('error', err)
      throw err
    })
  }
  await h.stageMacUpdate(updater, release, new AbortController().signal)
  await checking
  assert.equal(updater.listenerCount('update-downloaded'), 0)
  await assert.rejects(fetch(feed))
  updater.checkForUpdates = () => updater.emit('error', Error('failed signature'))
  await assert.rejects(h.stageMacUpdate(updater, release, new AbortController().signal), /Failed/)
  await assert.rejects(fetch(feed))
})
