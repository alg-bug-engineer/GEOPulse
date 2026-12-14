// Offline team builds. Apple submission is only reachable through release-mac.mjs.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { publicKeyPem, updateKeyName, verifyApp, verifyArtifact } from './verify-mac.mjs'

const desktop = path.resolve(import.meta.dirname, '..')
const repo = fs.realpathSync(path.dirname(desktop))
const privateName = 'desktop-update-private.pem'
const adapterName = 'adapter-public.pem'
const adapterDir = path.join(os.homedir(), '.config/geopulse/adapter-release')
const legacyAdapter = path.join(desktop, 'resources', adapterName)
const appId = 'com.brandcitelab.geopulse.desktop'
const productName = 'BrandCiteLab Desktop'
const maxSize = 1024 ** 3
const notarized = Symbol('Apple notarization completed')
const internal = Symbol('internal package')

function validate(version, notes) {
  if (typeof version !== 'string' || !/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(version))
    throw Error('请提供 x.y.z 版本号，每段为 0 到 999999 的整数，不含前导零')
  if (typeof notes !== 'string' || Array.from(notes).length > 1000 || !notes.isWellFormed())
    throw Error('发布说明需为有效文本，最多 1000 个字符')
}

export function teamOptions(args, env = process.env, init = false) {
  const string = { type: 'string', multiple: true }
  const { values, positionals } = parseArgs({
    args,
    options: init ? { 'key-dir': string } : { 'key-dir': string, output: string, notes: string, 'adapter-public': string },
    allowPositionals: !init
  })
  if (Object.values(values).some((v) => v.length !== 1)) throw Error('参数不可重复')
  const keyDir = values['key-dir']?.[0] ?? env.GEOPULSE_TEAM_KEY_DIR ?? path.join(os.homedir(), '.config/geopulse/team-release')
  if (!keyDir.trim()) throw Error('密钥目录不能为空')
  const config = { keyDir: path.resolve(keyDir) }
  if (init) return config
  if (positionals.length !== 1) throw Error('用法为 team:build -- x.y.z [--notes 说明] [--key-dir 目录] [--output 目录]')
  const version = positionals[0]
  const notes = values.notes?.[0] ?? ''
  validate(version, notes)
  const output = values.output?.[0] ?? env.GEOPULSE_TEAM_RELEASE_DIR ?? path.join(desktop, 'release/team')
  if (!output.trim()) throw Error('产物目录不能为空')
  const adapterPublic = values['adapter-public']?.[0] ?? env.GEOPULSE_ADAPTER_PUBLIC_KEY ??
    (fs.existsSync(legacyAdapter) ? legacyAdapter : path.join(adapterDir, adapterName))
  if (!adapterPublic.trim()) throw Error('规则公钥路径不能为空')
  return { ...config, version, notes, output: path.resolve(output), adapterPublic: path.resolve(adapterPublic) }
}

// Resolve existing ancestors before creating anything, including symlinked parents.
function canonical(name) {
  const absolute = path.resolve(name)
  if (fs.lstatSync(absolute, { throwIfNoEntry: false })) return fs.realpathSync(absolute)
  return path.join(canonical(path.dirname(absolute)), path.basename(absolute))
}

function within(root, name) {
  const rel = path.relative(root, name)
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel))
}

function privateDir(keyDir, create) {
  if (within(repo, canonical(keyDir))) throw Error('更新密钥必须位于仓库外的用户私有目录')
  if (create) fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 })
  const dir = fs.lstatSync(keyDir, { throwIfNoEntry: false })
  if (!dir) throw Error('请先运行 npm run team:init 或指定既有密钥目录')
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077) || within(repo, fs.realpathSync(keyDir)))
    throw Error('请使用当前用户独占的 0700 目录，不可使用链接或共享目录')
}

function fingerprint(publicKey) {
  return createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex')
}

export function initTeamKey(keyDir) {
  return initKeyPair(keyDir, privateName, updateKeyName)
}

export function initAdapterKey(keyDir) {
  return initKeyPair(keyDir, 'adapter-private.pem', adapterName)
}

function initKeyPair(keyDir, privateFile, publicFile) {
  privateDir(keyDir, true)
  const priv = path.join(keyDir, privateFile)
  const pub = path.join(keyDir, publicFile)
  if ([priv, pub].some((f) => fs.lstatSync(f, { throwIfNoEntry: false })))
    throw Error('已有更新密钥，禁止覆盖或重新生成')
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const write = (file, text) => fs.writeFileSync(file, text, { mode: 0o600, flag: 'wx', flush: true })
  write(priv, privateKey.export({ type: 'pkcs8', format: 'pem' }))
  write(pub, publicKey.export({ type: 'spki', format: 'pem' }))
  return fingerprint(publicKey)
}

export function loadAdapterPublic(file, teamPublic) {
  const info = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!info?.isFile() || info.size > 256)
    throw Error('缺少独立的规则公钥，请指定 GEOPULSE_ADAPTER_PUBLIC_KEY。仅新规则通道首次运行 adapter:init')
  const pem = publicKeyPem(fs.readFileSync(file))
  if (pem === teamPublic) throw Error('采集规则和应用更新必须使用不同的密钥')
  return pem
}

export function loadTeamKey(keyDir) {
  privateDir(keyDir, false)
  const read = (name) => {
    const file = path.join(keyDir, name)
    const info = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!info?.isFile() || info.uid !== process.getuid() || info.nlink !== 1 || info.size > 512 ||
        (name === privateName && (info.mode & 0o777) !== 0o600))
      throw Error('缺少安全的发布密钥，私钥必须是当前用户的 0600 普通文件')
    return fs.readFileSync(file)
  }
  const publicPem = publicKeyPem(read(updateKeyName))
  const privateKey = createPrivateKey(read(privateName))
  const pub = createPublicKey(privateKey)
  if (privateKey.asymmetricKeyType !== 'ed25519' || pub.export({ type: 'spki', format: 'pem' }) !== publicPem)
    throw Error('发布私钥与更新公钥不匹配')
  return { publicPem, keyId: fingerprint(pub), sign: (bytes) => sign(null, bytes, privateKey) }
}

function destination(options) {
  const { keyDir, output, version, notes } = options
  validate(version, notes)
  const dest = path.join(output, version)
  if (within(canonical(keyDir), canonical(output)) || within(canonical(dest), canonical(keyDir)))
    throw Error('产物不能与密钥目录混放')
  if (fs.lstatSync(dest, { throwIfNoEntry: false })) throw Error('该版本的发布目录已存在，禁止覆盖')
  return dest
}

async function fileInfo(file) {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.size < 1 || stat.size > maxSize) throw Error('安装包必须在 1 字节到 1 GiB 之间')
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of fs.createReadStream(file)) {
    size += chunk.length
    hash.update(chunk)
  }
  if (size !== stat.size) throw Error('安装包大小发生变化')
  return { sha256: hash.digest('hex'), size }
}

// Only the verified signing path below holds the token that can set signed=true.
// Build all three files privately and expose the completed version in one rename.
export async function writeTeamDirectory(options, artifacts, key, proof) {
  if (proof !== undefined && proof !== notarized && proof !== internal) throw Error('缺少 Apple 签名与公证核验')
  const dest = destination(options)
  const { output, version, notes } = options
  fs.mkdirSync(output, { recursive: true })
  const stage = fs.mkdtempSync(path.join(output, '.preparing-'))
  try {
    const files = {}
    for (const ext of ['dmg', 'zip']) {
      const source = artifacts[ext]
      const info = fs.lstatSync(source)
      if (!info.isFile() || info.size < 1 || info.size > maxSize) throw Error('安装包必须在 1 字节到 1 GiB 之间')
      const temp = path.join(stage, 'artifact.' + ext)
      fs.copyFileSync(source, temp, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
      // Validate the actual staged bytes that will be hashed and handed out.
      if (proof) verifyArtifact(temp, proof === notarized, {
        appId, productName, version, mode: proof === notarized ? 'native' : 'dmg', publicPem: key.publicPem,
        adapterPem: key.adapterPem
      })
      const meta = await fileInfo(temp)
      fs.renameSync(temp, path.join(stage, meta.sha256 + '.' + ext))
      files[ext] = meta
    }
    const body = {
      schema: 1, appId, channel: 'team', platform: 'darwin', arch: 'arm64', version,
      publishedAt: new Date().toISOString(), notes, signed: proof === notarized, files
    }
    const bytes = Buffer.from(JSON.stringify(body), 'utf8')
    const signature = key.sign(bytes)
    if (!verify(null, bytes, key.publicPem, signature)) throw Error('发布清单签名自检失败')
    const envelope = { payload: bytes.toString('base64'), signature: signature.toString('base64') }
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(envelope) + '\n', { flag: 'wx', flush: true })
    destination(options)
    fs.renameSync(stage, dest)
    return dest
  } finally {
    fs.rmSync(stage, { force: true, recursive: true })
  }
}

export function isolateEnvironment(env, apple) {
  const safe = new Set(['PATH', 'HOME', 'LANG', 'TMPDIR', 'USER', 'LOGNAME'])
  if (apple) safe.add('APPLE_KEYCHAIN_PROFILE')
  for (const name of Object.keys(env)) if (!safe.has(name)) delete env[name]
  if (!apple) env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
  env.npm_config_offline = 'true'
  env.npm_config_ignore_scripts = 'true'
}

function copyProject(work) {
  const project = path.join(work, 'desktop')
  fs.mkdirSync(project)
  // Do not copy desktop/.env*, output trees, user databases or any signing key.
  const copy = (from, to) => fs.cpSync(from, to, {
    recursive: true,
    mode: fs.constants.COPYFILE_FICLONE,
    verbatimSymlinks: true,
    filter: (f) => !/^(?:\.env(?:\..*)?|electron-builder\.env|\.npmrc|\.netrc|\.git|\.cache|\.vite.*)$/.test(path.basename(f))
  })
  for (const name of ['src', 'package.json', 'package-lock.json', 'electron-builder.yml', 'electron.vite.config.ts',
    'tsconfig.json', 'tsconfig.node.json', 'tsconfig.web.json', 'resources/icon.png']) {
    const from = path.join(desktop, name)
    copy(from, path.join(project, name))
  }
  copy(path.join(repo, 'shared'), path.join(work, 'shared'))
  copy(fs.realpathSync(path.join(desktop, 'node_modules')), path.join(project, 'node_modules'))
  return project
}

export function teamBuilderConfig(work, expected, appleConfig) {
  const { version, mode } = expected
  const from = path.join(work, updateKeyName)
  return {
    extends: 'electron-builder.yml',
    mac: { identity: null, notarize: false, hardenedRuntime: false },
    dmg: { sign: false },
    ...appleConfig,
    appId, productName,
    npmRebuild: false,
    electronDist: path.join(work, 'desktop/node_modules/electron/dist'),
    extraMetadata: { version, geopulseUpdateMode: mode },
    extraResources: [{ from, to: updateKeyName }],
    directories: { output: path.join(work, 'artifacts') },
    afterPack: async ({ appOutDir }) => verifyApp(path.join(appOutDir, productName + '.app'), false, expected)
  }
}

export async function buildTeamRelease(options, apple) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('请在 Apple Silicon Mac 上使用 arm64 Node')
  destination(options)
  const team = loadTeamKey(options.keyDir)
  const key = { ...team, adapterPem: loadAdapterPublic(options.adapterPublic, team.publicPem) }
  const expected = {
    appId, productName, version: options.version, mode: apple ? 'native' : 'dmg', publicPem: key.publicPem,
    adapterPem: key.adapterPem
  }
  const original = process.cwd()
  isolateEnvironment(process.env, Boolean(apple))
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'geopulse-team-'))
  try {
    const project = copyProject(work)
    fs.writeFileSync(path.join(project, 'resources', adapterName), key.adapterPem, { flag: 'wx' })
    fs.writeFileSync(path.join(work, updateKeyName), key.publicPem, { flag: 'wx' })
    process.chdir(project)
    const vite = await import('electron-vite')
    const { build, Platform, Arch } = await import('electron-builder')
    await vite.build({ envDir: path.join(work, 'empty-env') })
    const built = await build({
      projectDir: project,
      targets: Platform.MAC.createTarget(['dmg', 'zip'], Arch.arm64),
      publish: 'never',
      config: teamBuilderConfig(work, expected, apple?.config)
    })
    const artifacts = {}
    for (const ext of ['dmg', 'zip']) {
      const files = built.filter((f) => f.endsWith('.' + ext))
      if (files.length !== 1) throw Error('应仅生成一份 ' + ext + ' 安装包')
      artifacts[ext] = files[0]
    }
    if (apple) await apple.notarizeDmg(artifacts.dmg, expected)
    const dest = await writeTeamDirectory(options, artifacts, key, apple ? notarized : internal)
    console.log('团队发布目录已核验 · ' + dest)
  } finally {
    process.chdir(original)
    fs.rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'init') {
    const { keyDir } = teamOptions(args, process.env, true)
    initTeamKey(keyDir)
    console.log('更新密钥已初始化，请妥善保管私钥。')
  } else if (command === 'adapter-init') {
    if (!args.length && (process.env.GEOPULSE_ADAPTER_PUBLIC_KEY || fs.existsSync(legacyAdapter)))
      throw Error('已有采集规则公钥配置，请沿用现有密钥')
    const { keyDir } = teamOptions(args, { GEOPULSE_TEAM_KEY_DIR: adapterDir }, true)
    initAdapterKey(keyDir)
    console.log('采集规则密钥已初始化，请独立备份。应用更新密钥未变更。')
  } else if (command === 'build') {
    await buildTeamRelease(teamOptions(args))
  } else throw Error('请运行 npm run team:init 或 npm run team:build -- x.y.z')
}
