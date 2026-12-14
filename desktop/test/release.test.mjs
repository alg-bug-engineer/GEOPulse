import { it } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import Database from 'better-sqlite3'
import asar from '@electron/asar'
import { finished } from 'node:stream/promises'
import { createHarness } from './harness.mjs'
import { releaseOptions } from '../scripts/release-mac.mjs'
import { verifyApp } from '../scripts/verify-mac.mjs'

it('T20 v1→v2 captures committed WAL frames in one private, restorable backup and refuses future versions', async (t) => {
  const h = await createHarness()
  t.after(h.cleanup)
  const file = path.join(h.tmpDir, 'v1.sqlite')
  const seed = new h.VaultDatabase(file)
  const project = seed.upsertProject({ name: '迁移项目' })
  seed.close()
  assert.equal(fs.existsSync(path.join(h.tmpDir, 'backups')), false)
  const old = new Database(file)
  t.after(() => {
    if (old.open) old.close()
  })
  old.exec('PRAGMA user_version=1; PRAGMA wal_autocheckpoint=0')
  old.prepare('UPDATE projects SET name=? WHERE id=?').run('新提交的修改', project.id)
  assert.ok(fs.statSync(file + '-wal').size > 0)
  const db = new h.VaultDatabase(file)
  old.close()
  assert.equal(db.db.pragma('user_version', { simple: true }), 2)
  assert.equal(db.getProject(project.id).name, '新提交的修改')
  db.close()
  new h.VaultDatabase(file).close()
  const dir = path.join(h.tmpDir, 'backups')
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('pre-cloud-'))
  assert.equal(files.length, 1)
  const copy = path.join(dir, files[0])
  assert.equal(fs.statSync(copy).mode & 0o077, 0)
  const recovered = new Database(copy, { readonly: true, fileMustExist: true })
  assert.equal(recovered.pragma('user_version', { simple: true }), 1)
  assert.equal(
    recovered.prepare('SELECT name FROM projects WHERE id=?').pluck().get(project.id),
    '新提交的修改'
  )
  recovered.close()
  const future = new Database(file)
  future.pragma('user_version=99')
  future.close()
  assert.throws(() => new h.VaultDatabase(file), /较新版/)
})

it('T20 signed release needs an explicit opt-in and Keychain references, with no ad-hoc fallback', () => {
  const args = ['--confirm-notarization']
  const refs = { GEOPULSE_MAC_IDENTITY: 'A'.repeat(40), APPLE_KEYCHAIN_PROFILE: 'mock-profile' }
  assert.throws(() => releaseOptions([], refs, 'test'), /确认|公证/)
  assert.throws(() => releaseOptions(args, { ...refs, GEOPULSE_MAC_IDENTITY: '-' }, 'test'), /指纹/)
  assert.throws(() => releaseOptions(args, { ...refs, APPLE_KEYCHAIN_PROFILE: '' }, 'test'), /钥匙串/)
  const options = releaseOptions(args, refs, 'test')
  assert.equal(options.forceCodeSigning, true)
  assert.equal(options.dmg.sign, true)
  assert.equal(options.mac.type, 'distribution')
  assert.equal(options.mac.hardenedRuntime, true)
  assert.equal(options.mac.notarize, true)
  assert.equal(typeof options.afterPack, 'function')
})

it('T20 packaging check rejects secret files and synthetic inline tokens in ASAR and unpacked resources', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'geopulse-release-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const app = path.join(tmp, 'test.app')
  const resources = path.join(app, 'Contents', 'Resources')
  const contents = path.join(tmp, 'source')
  const write = (root, name, value) => {
    const dest = path.join(root, name)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, value)
  }
  for (const name of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html', 'package.json'])
    write(contents, name, '{}')
  const archive = path.join(resources, 'app.asar')
  write(resources, 'app.asar.unpacked/node_modules/better-sqlite3/build/Release/better_sqlite3.node', 'stub')
  const build = async () => {
    // @electron/asar 3 resolves with the output stream just after calling end().
    // Wait for the last bytes before reading or replacing the same archive.
    await finished(await asar.createPackageWithOptions(contents, archive, { dot: true }))
    asar.uncache(fs.realpathSync(archive))
  }
  await build()
  verifyApp(app)
  const fake = 'sk-' + 'S'.repeat(48)
  write(contents, 'out/main/index.js', 'const value="' + fake + '"')
  await build()
  assert.throws(
    () => verifyApp(app),
    (e) => e.message.includes('凭据') && !e.message.includes(fake)
  )
  write(contents, 'out/main/index.js', '{}')
  await build()
  write(resources, 'app.asar.unpacked/fake.json', JSON.stringify({ apiKey: fake }))
  assert.throws(() => verifyApp(app), /凭据/)
  write(resources, 'app.asar.unpacked/fake.json', '{}')
  const pem = (kind) => generateKeyPairSync(kind).publicKey.export({ type: 'spki', format: 'pem' })
  const key = pem('ed25519')
  for (const invalid of [pem('x25519'), key + 'extra', key + key, '-----BEGIN PRIVATE KEY-----']) {
    write(contents, 'resources/adapter-public.pem', invalid)
    await build()
    assert.throws(() => verifyApp(app), /Ed25519/)
  }
  write(contents, 'resources/adapter-public.pem', key)
  await build()
  verifyApp(app)
  write(contents, 'resources/.env.local', 'TEST=true')
  await build()
  assert.throws(() => verifyApp(app), /禁止/)
})
