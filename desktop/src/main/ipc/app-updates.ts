import { app, autoUpdater, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { DesktopUpdates } from '../system/desktop-updates'
import { stageMacUpdate } from '../system/mac-installer'

function channel() {
  if (!app.isPackaged) return { disabledReason: '开发环境不检查应用更新。' }
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || process.mas)
    return { disabledReason: '团队更新目前仅支持 Apple Silicon 桌面版。' }
  try {
    const metadata = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'))
    if (!['dmg', 'native'].includes(metadata.geopulseUpdateMode))
      return { disabledReason: '此安装包未加入团队更新通道。安装一次团队版后即可自动检查。' }
    const publicKey = fs.readFileSync(path.join(process.resourcesPath, 'desktop-update-public.pem'), 'utf8')
    return {
      settings: {
        origin: 'https://brandcitelab.com',
        publicKey,
        cacheDir: path.join(app.getPath('userData'), 'desktop-updates'),
        native: metadata.geopulseUpdateMode === 'native',
        // Node fetch does not share cookies or the user's signed-in Chromium session.
        fetch: globalThis.fetch
      }
    }
  } catch {
    return { disabledReason: '未找到团队更新配置，请向发布人获取完整的安装包。' }
  }
}

export function registerDesktopUpdates(window: () => BrowserWindow | null, busy: () => boolean, rendererEntry: string) {
  const config = channel()
  const trusted = pathToFileURL(rendererEntry).href
  function mainContents() {
    const win = window()
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
    const web = win.webContents
    if (app.isPackaged && web.getURL().split('#')[0] !== trusted) return
    return web
  }
  function requireMain(event: IpcMainInvokeEvent) {
    if (event.sender !== mainContents() || event.senderFrame !== event.sender.mainFrame)
      throw Error('仅主窗口可操作应用更新')
  }
  // A signed installer can also report an error after a staging timeout.
  if (config.settings?.native) autoUpdater.on('error', () => {})
  const updates = new DesktopUpdates({
    ...config,
    currentVersion: app.getVersion(),
    busy,
    notify: (state) => mainContents()?.send('updates:changed', state),
    openInstaller: (file) => shell.openPath(file),
    stage: (update, signal) => stageMacUpdate(autoUpdater, update, signal),
    restart: () => autoUpdater.quitAndInstall()
  })
  ipcMain.handle('updates:status', (e) => {
    requireMain(e)
    return updates.status()
  })
  ipcMain.handle('updates:check', (e) => {
    requireMain(e)
    return updates.check()
  })
  ipcMain.handle('updates:install', (e, version: unknown) => {
    requireMain(e)
    if (typeof version !== 'string') throw Error('请核对要安装的版本')
    return updates.install(version)
  })
  app.prependOnceListener('before-quit', () => updates.close())
  // This runs once per launch, not on each macOS Dock activation or window reload.
  if (config.settings) setImmediate(() => void updates.check())
}
