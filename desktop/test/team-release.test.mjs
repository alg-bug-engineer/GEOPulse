import { it } from 'node:test'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import asar from '@electron/asar'
import { finished } from 'node:stream/promises'
import {
  initAdapterKey, loadAdapterPublic, initTeamKey, isolateEnvironment, loadTeamKey, teamBuilderConfig, teamOptions, writeTeamDirectory
} from '../scripts/team-release.mjs'
import { releaseOptions } from '../scripts/release-mac.mjs'
import { publicKeyPem, updateKeyName, verifyApp } from '../scripts/verify-mac.mjs'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const privateName = 'desktop-update-private.pem'
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geopulse-team-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

it('team:init does not print the download bearer or key material', (t) => {
  const dir = temp(t)
  const result = execFileSync(process.execPath, [
    path.resolve(import.meta.dirname, '../scripts/team-release.mjs'), 'init', '--key-dir', dir
  ], { encoding: 'utf8' })
  const { keyId } = loadTeamKey(dir)
  assert.ok(!result.includes(keyId))
  assert.doesNotMatch(result, /keyId|-----BEGIN|[0-9a-f]{64}/i)
})

it('team builds require a distinct rule verification key and preserve both keypairs', (t) => {
  const dir = temp(t)
  const rules = path.join(dir, 'rules')
  const file = path.join(rules, 'adapter-public.pem')
  const opt = teamOptions(['1.5.6'], { GEOPULSE_ADAPTER_PUBLIC_KEY: file })
  assert.equal(opt.adapterPublic, file)
  assert.equal(teamOptions(['1.5.6', '--adapter-public', file]).adapterPublic, file)
  const id = initTeamKey(dir)
  const team = loadTeamKey(dir)
  assert.throws(() => loadAdapterPublic(file, team.publicPem), /缺少/)
  assert.throws(() => loadAdapterPublic(path.join(dir, updateKeyName), team.publicPem), /不同/)
  const ruleId = initAdapterKey(rules)
  assert.notEqual(ruleId, id)
  assert.throws(() => initAdapterKey(rules), /覆盖/)
  assert.equal(loadTeamKey(dir).keyId, id)
  const rulePrivate = path.join(rules, 'adapter-private.pem')
  assert.equal(fs.statSync(rulePrivate).mode & 0o777, 0o600)
  assert.throws(() => loadAdapterPublic(rulePrivate, team.publicPem), /Ed25519/)
  const expected = createPublicKey(fs.readFileSync(rulePrivate)).export({ type: 'spki', format: 'pem' })
  assert.equal(loadAdapterPublic(file, team.publicPem), expected)
})

it('team:init creates an exclusive private keypair, validates both files and rejects in-tree or shared locations', (t) => {
  const dir = temp(t)
  const keys = path.join(dir, 'keys')
  const keyId = initTeamKey(keys)
  const pub = path.join(keys, updateKeyName)
  const priv = path.join(keys, privateName)
  const publicPem = fs.readFileSync(pub, 'utf8')
  const fingerprint = sha(createPublicKey(publicPem).export({ format: 'der', type: 'spki' }))
  assert.equal(keyId, fingerprint)
  assert.equal(fs.statSync(keys).mode & 0o777, 0o700)
  assert.equal(fs.statSync(priv).mode & 0o777, 0o600)
  assert.equal(loadTeamKey(keys).keyId, keyId)
  assert.throws(() => initTeamKey(keys), /覆盖/)
  assert.equal(loadTeamKey(keys).publicPem, publicPem)
  assert.throws(() => initTeamKey(import.meta.dirname), /仓库外/)
  const alias = path.join(dir, 'alias')
  fs.symlinkSync(import.meta.dirname, alias, 'dir')
  assert.throws(() => initTeamKey(path.join(alias, 'forbidden')), /仓库外/)
  fs.chmodSync(keys, 0o755)
  assert.throws(() => loadTeamKey(keys), /0700/)
  fs.chmodSync(keys, 0o700)
  fs.chmodSync(priv, 0o644)
  assert.throws(() => loadTeamKey(keys), /0600/)
  fs.chmodSync(priv, 0o600)
  fs.writeFileSync(pub, generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }))
  assert.throws(() => loadTeamKey(keys), /不匹配/)
  fs.unlinkSync(pub)
  assert.throws(() => initTeamKey(keys), /覆盖/)
  assert.equal(fs.existsSync(pub), false)
})

it('release options reject ambiguous versions, excessive notes, duplicate switches and accidental publishing', () => {
  for (const invalid of ['v1.2.3', '01.2.3', '1.02.3', '1.2.03', '1.2', '1.2.3.4', '1000000.0.1', '1.2.3-beta', '1.2.3\n'])
    assert.throws(() => teamOptions([invalid]))
  assert.throws(() => teamOptions(['1.0.0', '--notes', 'a'.repeat(1001)]))
  assert.equal(teamOptions(['1.0.0', '--notes', '📝'.repeat(1000)]).notes, '📝'.repeat(1000))
  assert.throws(() => teamOptions(['1.0.0', '--notes', 'a', '--notes', 'b']))
  assert.throws(() => teamOptions(['1.0.0', '--signed']))
  assert.throws(() => teamOptions(['1.0.0', '--publish', 'always']))
  assert.throws(() => teamOptions(['--notes', 'bad'], {}, true))
  const opt = teamOptions(['0.999999.0', '--notes', '新'.repeat(1000)], { GEOPULSE_TEAM_KEY_DIR: '/tmp/keys' })
  assert.equal(opt.keyDir, '/tmp/keys')
  assert.equal(opt.version, '0.999999.0')
  assert.equal(opt.notes.length, 1000)
  assert.equal(teamOptions(['1.5.6'], { GEOPULSE_TEAM_RELEASE_DIR: '/tmp/packages' }).output, '/tmp/packages')
  assert.equal(teamOptions(['1.5.6', '--output', '/tmp/explicit'], {
    GEOPULSE_TEAM_RELEASE_DIR: '/tmp/default'
  }).output, '/tmp/explicit')
})

it('the team envelope signs the exact UTF-8 bytes and addresses both files by content', async (t) => {
  const dir = temp(t)
  const opt = teamOptions(['1.5.5', '--key-dir', path.join(dir, 'private'), '--notes', '本地验证\nteam', '--output', path.join(dir, 'releases')])
  initTeamKey(opt.keyDir)
  const keys = loadTeamKey(opt.keyDir)
  const artifacts = { dmg: path.join(dir, 'sample.dmg'), zip: path.join(dir, 'sample.zip') }
  fs.writeFileSync(artifacts.dmg, 'local installer')
  fs.writeFileSync(artifacts.zip, 'local archive')
  await assert.rejects(writeTeamDirectory(opt, artifacts, keys, true), /公证/)
  await assert.rejects(writeTeamDirectory({ ...opt, output: opt.keyDir }, artifacts, keys), /密钥目录/)
  const dest = await writeTeamDirectory(opt, artifacts, keys)
  assert.equal(dest, path.join(opt.output, '1.5.5'))
  const envelope = JSON.parse(fs.readFileSync(path.join(dest, 'manifest.json'), 'utf8'))
  assert.deepEqual(Object.keys(envelope).sort(), ['payload', 'signature'])
  const bytes = Buffer.from(envelope.payload, 'base64')
  const signature = Buffer.from(envelope.signature, 'base64')
  assert.equal(signature.length, 64)
  assert.ok(verify(null, bytes, keys.publicPem, signature))
  assert.ok(!verify(null, Buffer.concat([bytes, Buffer.from(' ')]), keys.publicPem, signature))
  const body = JSON.parse(bytes.toString('utf8'))
  const files = {}
  const names = ['manifest.json']
  for (const [ext, filename] of Object.entries(artifacts)) {
    const content = fs.readFileSync(filename)
    files[ext] = { sha256: sha(content), size: content.length }
    const name = files[ext].sha256 + '.' + ext
    assert.deepEqual(fs.readFileSync(path.join(dest, name)), content)
    names.push(name)
  }
  assert.deepEqual(fs.readdirSync(dest).sort(), names.sort())
  assert.deepEqual(body, {
    schema: 1, appId: 'com.brandcitelab.geopulse.desktop', channel: 'team', platform: 'darwin', arch: 'arm64',
    version: '1.5.5', publishedAt: new Date(body.publishedAt).toISOString(), notes: opt.notes, signed: false, files
  })
  await assert.rejects(writeTeamDirectory(opt, artifacts, keys), /覆盖/)
  fs.truncateSync(artifacts.zip, 0)
  await assert.rejects(writeTeamDirectory({ ...opt, version: '1.5.6' }, artifacts, keys), /1 GiB/)
  fs.truncateSync(artifacts.zip, 1024 ** 3 + 1)
  await assert.rejects(writeTeamDirectory({ ...opt, version: '1.5.6' }, artifacts, keys), /1 GiB/)
  assert.deepEqual(fs.readdirSync(opt.output), ['1.5.5'])
})

it('only a pure Ed25519 SPKI in Contents/Resources may be used as the desktop verification key', async (t) => {
  const dir = temp(t)
  const app = path.join(dir, 'BrandCiteLab Desktop.app')
  const resources = path.join(app, 'Contents/Resources')
  const sqlite = path.join(resources, 'app.asar.unpacked/node_modules/better-sqlite3/prebuilds')
  fs.mkdirSync(sqlite, { recursive: true })
  fs.writeFileSync(path.join(sqlite, 'darwin-arm64.node'), 'stub')
  const source = path.join(dir, 'src')
  for (const name of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html', 'package.json']) {
    fs.mkdirSync(path.dirname(path.join(source, name)), { recursive: true })
    fs.writeFileSync(path.join(source, name), '{}')
  }
  const bundle = path.join(resources, 'app.asar')
  await finished(await asar.createPackage(source, bundle))
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const pub = publicKey.export({ type: 'spki', format: 'pem' })
  const file = path.join(resources, updateKeyName)
  assert.throws(() => verifyApp(app, false, { publicPem: pub }), /更新公钥/)
  for (const invalid of [priv, pub + priv, pub + pub, pub + 'extra', generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'pem' })]) {
    fs.writeFileSync(file, invalid)
    assert.throws(() => verifyApp(app), /Ed25519/)
  }
  fs.unlinkSync(file)
  fs.symlinkSync(path.join(resources, 'app.asar'), file)
  assert.throws(() => verifyApp(app), /Ed25519/)
  fs.unlinkSync(file)
  fs.writeFileSync(file, pub)
  assert.equal(publicKeyPem(Buffer.from(pub)), pub)
  verifyApp(app)
  assert.throws(() => verifyApp(app, false, {publicPem: pub, adapterPem: 'missing'}), /独立规则公钥/)
  assert.throws(() => verifyApp(app, false, { publicPem: 'wrong' }), /更新公钥/)
  fs.writeFileSync(path.join(resources, 'stray.bin'), priv)
  assert.throws(() => verifyApp(app), /凭据/)
  fs.unlinkSync(path.join(resources, 'stray.bin'))
  fs.writeFileSync(path.join(source, 'out', updateKeyName), pub)
  await finished(await asar.createPackage(source, bundle))
  assert.throws(() => verifyApp(app), /禁止/)
})

it('team builds use one public resource and isolate Apple notarization, app metadata and environment', () => {
  const version = '1.5.5'
  const work = '/tmp/offline'
  const env = { HOME: '/tmp', VITE_KEY: 'bad', GH_TOKEN: 'bad', APPLE_KEYCHAIN_PROFILE: 'fake', GEOPULSE_MAC_IDENTITY: 'A'.repeat(40) }
  const apple = releaseOptions(['--confirm-notarization'], env, '/tmp/out')
  const unsigned = teamBuilderConfig(work, { version, mode: 'dmg' })
  const signed = teamBuilderConfig(work, { version, mode: 'native' }, apple)
  for (const config of [unsigned, signed]) {
    assert.equal(config.appId, 'com.brandcitelab.geopulse.desktop')
    assert.equal(config.productName, 'BrandCiteLab Desktop')
    assert.equal(config.npmRebuild, false)
    assert.equal(config.extraMetadata.version, version)
    assert.deepEqual(config.extraResources, [{ from: path.join(work, updateKeyName), to: updateKeyName }])
  }
  assert.equal(unsigned.mac.notarize, false)
  assert.equal(unsigned.mac.identity, null)
  assert.equal(unsigned.dmg.sign, false)
  assert.equal(unsigned.extraMetadata.geopulseUpdateMode, 'dmg')
  assert.equal(signed.extraMetadata.geopulseUpdateMode, 'native')
  assert.equal(signed.mac.notarize, true)
  assert.equal(signed.forceCodeSigning, true)
  const internal = { ...env }
  isolateEnvironment(internal, false)
  assert.equal(internal.CSC_IDENTITY_AUTO_DISCOVERY, 'false')
  assert.equal(internal.APPLE_KEYCHAIN_PROFILE, undefined)
  isolateEnvironment(env, true)
  assert.equal(env.APPLE_KEYCHAIN_PROFILE, 'fake')
  for (const name of ['VITE_KEY', 'GH_TOKEN', 'GEOPULSE_MAC_IDENTITY']) {
    assert.equal(env[name], undefined)
    assert.equal(internal[name], undefined)
  }
})

it('the installed builder loads both release paths using the actual YAML and leaves the source version untouched', async (t) => {
  const { Packager } = await import('electron-builder')
  const work = temp(t)
  const projectDir = path.join(work, 'desktop')
  fs.mkdirSync(projectDir)
  for (const name of ['package.json', 'electron-builder.yml'])
    fs.copyFileSync(path.resolve(import.meta.dirname, '..', name), path.join(projectDir, name))
  const source = fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8')
  const apple = releaseOptions(['--confirm-notarization'], {
    GEOPULSE_MAC_IDENTITY: 'B'.repeat(40), APPLE_KEYCHAIN_PROFILE: 'test'
  }, path.join(work, 'artifacts'))
  for (const mode of ['dmg', 'native']) {
    const config = teamBuilderConfig(work, { mode, version: '1.5.5' }, mode === 'native' ? apple : undefined)
    const packager = new Packager({ projectDir, config })
    await packager.validateConfig()
    assert.equal(packager.config.mac.icon, 'resources/icon.png')
    assert.equal(packager.config.mac.notarize, mode === 'native')
    assert.equal(packager.metadata.version, '1.5.5')
    assert.equal(packager.metadata.geopulseUpdateMode, mode)
    assert.deepEqual(packager.config.asarUnpack, ['node_modules/better-sqlite3/**/*'])
  }
  assert.equal(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8'), source)
})
