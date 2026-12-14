// This path is the only desktop packaging task that opts in to uploading a
// build for Apple notarization. The regular dist task remains an internal build.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyApp, verifyArtifact } from './verify-mac.mjs'
import { buildTeamRelease, teamOptions, isolateEnvironment } from './team-release.mjs'

export function releaseOptions(args, env, output) {
  if (args.length !== 1 || args[0] !== '--confirm-notarization')
    throw Error('正式构建会将应用和 DMG 提交给 Apple 公证，请传入 --confirm-notarization')
  // References only, never handle certificate bytes or passwords.
  const identity = env.GEOPULSE_MAC_IDENTITY
  if (!/^[A-Fa-f0-9]{40}$/.test(identity || '')) throw Error('请提供 GEOPULSE_MAC_IDENTITY 证书指纹')
  if (
    !/^[A-Za-z0-9_. -]{1,120}$/.test(env.APPLE_KEYCHAIN_PROFILE || '') ||
    !env.APPLE_KEYCHAIN_PROFILE.trim() ||
    env.APPLE_KEYCHAIN_PROFILE.startsWith('-')
  )
    throw Error('请提供 APPLE_KEYCHAIN_PROFILE 钥匙串配置名称')
  return {
    extends: 'electron-builder.yml',
    forceCodeSigning: true,
    directories: { output },
    mac: { identity: identity.toUpperCase(), type: 'distribution', hardenedRuntime: true, notarize: true },
    dmg: { sign: true },
    // Refuse an unexpected payload before the app can reach the notary.
    afterPack: async ({ appOutDir, packager }) =>
      verifyApp(path.join(appOutDir, packager.appInfo.productFilename + '.app'))
  }
}

function notarizeDmg(dmg, expected) {
  const profile = process.env.APPLE_KEYCHAIN_PROFILE
  // The builder notarizes and staples the signed .app. Notarize the final
  // signed container separately, then validate the embedded app in both formats.
  verifyArtifact(dmg, false, expected)
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', dmg])
  const result = JSON.parse(
    execFileSync(
      '/usr/bin/xcrun',
      ['notarytool', 'submit', dmg, '--keychain-profile', profile, '--wait', '--output-format', 'json'],
      { encoding: 'utf8' }
    )
  )
  if (result.status !== 'Accepted') throw Error('DMG 未通过 Apple 公证')
  execFileSync('/usr/bin/xcrun', ['stapler', 'staple', dmg])
}

async function main() {
  const desktop = path.resolve(import.meta.dirname, '..')
  process.chdir(desktop)
  const output = path.join(desktop, 'release', 'signed-' + new Date().toISOString().replace(/[:.]/g, '-'))
  const [confirmation, ...teamArgs] = process.argv.slice(2)
  const config = releaseOptions([confirmation], process.env, output)
  if (process.platform !== 'darwin') throw Error('正式 Mac 构建需在 macOS 执行')
  if (teamArgs.length) return buildTeamRelease(teamOptions(teamArgs), { config, notarizeDmg })
  isolateEnvironment(process.env, true)
  const vite = await import('electron-vite')
  const { build, Platform, Arch } = await import('electron-builder')
  await vite.build({ envDir: path.join(output, 'empty-env') })
  const artifacts = await build({
    targets: Platform.MAC.createTarget(['dmg', 'zip'], Arch.arm64),
    publish: 'never',
    config
  })
  const files = artifacts.filter((f) => /\.(?:zip|dmg)$/.test(f))
  const dmg = files.find((file) => file.endsWith('.dmg'))
  if (!dmg || !files.some((file) => file.endsWith('.zip'))) throw Error('缺少正式 DMG 或 ZIP')
  notarizeDmg(dmg)
  const manifest = []
  for (const file of files) {
    verifyArtifact(file, true)
    const hash = createHash('sha256')
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
    manifest.push(hash.digest('hex') + '  ' + path.basename(file))
  }
  fs.writeFileSync(path.join(output, 'SHA256SUMS'), manifest.join('\n') + '\n')
  console.log('签名、公证和成品核验完成 · ' + output)
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
