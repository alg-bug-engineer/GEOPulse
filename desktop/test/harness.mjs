import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

// One isolated main-process bundle per suite. No Electron profile, network or .env.
export async function createHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geopulse-db-test-'))
  const cleanup = () => fs.rmSync(tmpDir, { recursive: true, force: true })
  try {
    const desktop = path.resolve(import.meta.dirname, '..')
    fs.symlinkSync(path.join(desktop, 'node_modules'), path.join(tmpDir, 'node_modules'))
    const mock = path.join(tmpDir, 'electron-mock.mjs')
    fs.writeFileSync(
      mock,
      `
      import { EventEmitter } from 'node:events'
      const realFetch = globalThis.fetch
      export const net = { fetch: async (...args) => {
        if (globalThis.fetch === realFetch) throw Error('Network disabled in desktop tests')
        const res = await globalThis.fetch(...args)
        return res instanceof Response ? res : Response.json(await res.json())
      }}
      export const app = { isPackaged:true, getVersion:()=> '1.5.3', getPath: () => ${JSON.stringify(tmpDir)} }
      export const safeStorage = {
        available:true, isEncryptionAvailable(){return this.available},
        encryptString:s=>Buffer.from('test:'+s), decryptString:b=>b.toString().slice(5)
      }
      export const BrowserWindow = class { constructor(){throw Error('Mock the page worker first')} }
      export const session = {}, Notification = {isSupported:()=>false}, powerMonitor = new EventEmitter()
      export const dialog = {showSaveDialog:async()=>({filePath:dialog.path})}
      export const shell = {openExternal:async url=>{shell.opened=url}}
    `
    )
    const entry = path.join(tmpDir, 'index.mjs')
    const files = [
      'db/database',
      'system/adapters',
      'system/desktop-updates',
      'system/mac-installer',
      'system/update-download',
      'system/hosted',
      'system/system-service',
      'cloud/client',
      'llm/llm-router',
      'export/diagnosis',
      'export/report-exporter',
      'search',
      'capture/patrol-engine',
      'capture/schedule',
      'capture/page-scripts'
    ]
    fs.writeFileSync(
      entry,
      "export * from 'electron'\n" +
        files.map((f) => 'export * from ' + JSON.stringify(path.join(desktop, 'src/main', f + '.ts'))).join('\n')
    )
    await build({
      root: tmpDir,
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      resolve: { alias: { electron: mock } },
      build: {
        outDir: tmpDir,
        emptyOutDir: false,
        ssr: entry,
        rollupOptions: { output: { format: 'es', entryFileNames: 'test.mjs' } }
      }
    })
    const modules = await import(pathToFileURL(path.join(tmpDir, 'test.mjs')).href)
    return { ...modules, tmpDir, cleanup }
  } catch (error) {
    cleanup()
    throw error
  }
}

export function clockAt(t, iso) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(iso) })
  return (value) => t.mock.timers.setTime(Date.parse(value))
}
