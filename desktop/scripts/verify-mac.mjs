// Inspect locally generated desktop artifacts. Never run the packaged app or
// emit matched values. Standalone verification needs no signing credentials.
import { execFileSync } from 'node:child_process'
import { createPublicKey } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import asar from '@electron/asar'

export const updateKeyName = 'desktop-update-public.pem'

export function publicKeyPem(bytes) {
  try {
    if (bytes.length > 256) throw Error()
    const pem = bytes.toString('utf8').replaceAll('\r\n', '\n')
    if (!pem.startsWith('-----BEGIN PUBLIC KEY-----\n')) throw Error()
    const key = createPublicKey(pem)
    const canonical = key.export({ type: 'spki', format: 'pem' })
    if (key.asymmetricKeyType !== 'ed25519' || (pem !== canonical && pem !== canonical.trimEnd())) throw Error()
    return canonical
  } catch {
    throw Error('验签文件必须是单个 Ed25519 SPKI 公钥')
  }
}

const badName =
  /(^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git|\.vscode|\.idea|\.ssh|credentials\.json|service-account\.json|electron-builder\.env|[^/]+\.(?:p8|p12|pem|pfx|key|sqlite3?|db|log|map)(?:-wal|-shm)?)(?:\/|$)/i
const secret =
  /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|tvly-|bcl_device_)[a-z0-9_-]{24,}|\b(?:aws_secret_access_key|[a-z0-9_]+_api_key|apple_app_specific_password|apiKey|privateKey|accessToken|clientSecret)["']?\s*[:=]\s*(?:["'][a-z0-9_+\/=.-]{18,}["']|[a-z0-9_+\/=-]{18,}(?=\s|$)))/i
const command = (program, ...args) =>
  execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function checkName(name) {
  if (badName.test(name) || name.split('/').includes('..')) throw Error('发现禁止打包的配置、数据或私有文件')
}
function checkBytes(bytes) {
  if (secret.test(bytes.toString('latin1'))) throw Error('成品中含疑似凭据，已停止核验')
}

function verifyArchive(archive) {
  const app = path.basename(archive) === 'app.asar'
  const required = new Set(
    app ? ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html', 'package.json'] : []
  )
  asar.uncache(archive)
  for (const raw of asar.listPackage(archive)) {
    const name = raw.replace(/^\//, '')
    const adapterKey = app && name === 'resources/adapter-public.pem'
    if (!adapterKey) checkName(name)
    if (app && !/^(?:node_modules|out|resources)(?:\/|$)|^package\.json$/.test(name))
      throw Error('ASAR 包含未授权的顶层目录')
    const info = asar.statFile(archive, name, false)
    if ('link' in info) throw Error('ASAR 内含未解析的链接')
    if (adapterKey) {
      if ('files' in info || info.unpacked || info.size > 256) throw Error('规则文件必须是 Ed25519 公钥')
      publicKeyPem(asar.extractFile(archive, name))
      continue
    }
    if ('files' in info || info.unpacked) continue
    required.delete(name)
    checkBytes(asar.extractFile(archive, name))
  }
  if (required.size) throw Error('ASAR 缺少应用入口')
}

function scan(root, dir = root) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = path.join(dir, entry.name)
    const relativeName = path.relative(root, name)
    if (relativeName === 'Contents/Resources/' + updateKeyName) {
      if (!entry.isFile() || fs.lstatSync(name).size > 256) throw Error('更新文件必须是 Ed25519 公钥')
      publicKeyPem(fs.readFileSync(name))
      continue
    }
    checkName(relativeName)
    if (entry.isSymbolicLink()) {
      const relative = path.relative(root, fs.realpathSync(name))
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('应用内含指向包外的资源')
    } else if (entry.isDirectory()) scan(root, name)
    else if (entry.isFile()) {
      if (entry.name.endsWith('.asar')) verifyArchive(name)
      else if (
        relativeName.startsWith('Contents/Resources/') ||
        /\.(?:js|cjs|mjs|json|html?|css|ya?ml|txt|md|xml|plist|cfg|conf|ini|properties|csv)$/i.test(name)
      )
        checkBytes(fs.readFileSync(name))
    }
  }
}

export function verifyApp(app, signed = false, expected) {
  const root = fs.realpathSync(app)
  const resources = path.join(root, 'Contents', 'Resources')
  const sqlite = path.join(resources, 'app.asar.unpacked', 'node_modules', 'better-sqlite3')
  const native = [
    path.join(sqlite, 'prebuilds', 'darwin-arm64.node'),
    path.join(sqlite, 'build', 'Release', 'better_sqlite3.node')
  ]
  if (!fs.existsSync(path.join(resources, 'app.asar')) || !native.some((file) => fs.existsSync(file)))
    throw Error('应用缺少 ASAR 或 SQLite 原生模块')
  scan(root)
  if (expected) {
    const keyFile = path.join(resources, updateKeyName)
    if (!fs.existsSync(keyFile) || publicKeyPem(fs.readFileSync(keyFile)) !== expected.publicPem)
      throw Error('应用未内置本次发布的更新公钥')
    if (expected.adapterPem) {
      const archive = path.join(resources, 'app.asar')
      const key = 'resources/adapter-public.pem'
      if (!asar.listPackage(archive).includes('/' + key) ||
          publicKeyPem(asar.extractFile(archive, key)) !== expected.adapterPem ||
          expected.adapterPem === expected.publicPem)
        throw Error('应用未内置本次发布的独立规则公钥')
    }
    const meta = JSON.parse(asar.extractFile(path.join(resources, 'app.asar'), 'package.json').toString('utf8'))
    if (meta.version !== expected.version || meta.geopulseUpdateMode !== expected.mode)
      throw Error('应用版本或更新模式与发布清单不符')
    const plist = path.join(root, 'Contents', 'Info.plist')
    const read = (field) => command('/usr/bin/plutil', '-extract', field, 'raw', '-o', '-', plist).trim()
    if (
      path.basename(root) !== expected.productName + '.app' ||
      read('CFBundleIdentifier') !== expected.appId ||
      read('CFBundleShortVersionString') !== expected.version ||
      read('CFBundleExecutable') !== expected.productName ||
      command('/usr/bin/lipo', '-archs', path.join(root, 'Contents/MacOS', expected.productName)).trim() !== 'arm64'
    )
      throw Error('应用名称、标识、版本或架构不符')
  }
  if (signed) {
    command('/usr/bin/codesign', '--verify', '--deep', '--strict', root)
    command('/usr/bin/xcrun', 'stapler', 'validate', root)
    command('/usr/sbin/spctl', '--assess', '--type', 'execute', root)
  }
}

export function verifyArtifact(source, signed = false, expected) {
  const file = path.resolve(source)
  if (file.endsWith('.app')) return verifyApp(file, signed, expected)
  if (!/\.(dmg|zip)$/.test(file)) throw Error('请选择 .app、.dmg 或 .zip 成品')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'geopulse-verify-'))
  let mounted = false
  try {
    if (file.endsWith('.dmg')) {
      if (signed) {
        command('/usr/bin/codesign', '--verify', '--strict', file)
        command('/usr/bin/xcrun', 'stapler', 'validate', file)
        command('/usr/sbin/spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', file)
      }
      command('/usr/bin/hdiutil', 'verify', file)
      command('/usr/bin/hdiutil', 'attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', tmp, file)
      mounted = true
    } else command('/usr/bin/ditto', '-x', '-k', file, tmp)
    const apps = fs
      .readdirSync(tmp, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.endsWith('.app'))
    if (apps.length !== 1) throw Error('成品应仅包含一个主应用')
    for (const item of fs.readdirSync(tmp)) {
      checkName(item)
      const file = path.join(tmp, item)
      if (item === '.background.tiff') {
        const info = fs.lstatSync(file)
        if (
          !mounted ||
          !info.isFile() ||
          !['49492a00', '4d4d002a'].includes(fs.readFileSync(file).subarray(0, 4).toString('hex'))
        )
          throw Error('磁盘映像背景资源无效')
      }
      if (item === 'Applications' && (!mounted || fs.readlinkSync(file) !== '/Applications'))
        throw Error('安装目标无效')
      if (
        item !== apps[0].name &&
        ![
          'Applications',
          '.background',
          '.background.tiff',
          '.DS_Store',
          '.VolumeIcon.icns',
          '.fseventsd',
          '.Trashes',
          '.Spotlight-V100',
          '__MACOSX'
        ].includes(item)
      )
        throw Error('成品根目录含额外文件')
      if (item !== apps[0].name && item !== 'Applications') {
        const info = fs.lstatSync(file)
        if (info.isDirectory()) scan(file)
        else if (info.isFile()) checkBytes(fs.readFileSync(file))
        else throw Error('成品附属资源类型无效')
      }
    }
    verifyApp(path.join(tmp, apps[0].name), signed, expected)
  } finally {
    if (mounted) command('/usr/bin/hdiutil', 'detach', tmp)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const files = args.filter((x) => x !== '--signed')
  if (!files.length) throw Error('请指定要检查的应用、磁盘映像或压缩包')
  for (const file of files) {
    verifyArtifact(file, args.includes('--signed'))
    console.log('核验完成 · ' + path.basename(file))
  }
}
