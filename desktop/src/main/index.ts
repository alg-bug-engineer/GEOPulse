import { app, BrowserWindow, dialog } from 'electron'
import fs from 'fs'
import path from 'path'
import { VaultDatabase } from './db/database'
import { SystemService } from './system/system-service'
import { LlmRouter } from './llm/llm-router'
import { PatrolEngine } from './capture/patrol-engine'
import { ReportExporter } from './export/report-exporter'
import { registerDesktopUpdates } from './ipc/app-updates'
import { registerIpcHandlers } from './ipc/register-ipc'

const rendererEntry = path.join(__dirname, '../renderer/index.html')
let mainWindow: BrowserWindow | null = null
let vaultDb: VaultDatabase | null = null
let patrolEngine: PatrolEngine | null = null
let creatingMainWindow = false

// Keep the original vault, platform sessions and single-instance lock on upgrade.
// An explicit profile (including test profiles) must always take precedence.
const defaultProfile = path.join(app.getPath('appData'), 'BrandCiteLab Desktop')
const previousProfile = path.join(app.getPath('appData'), 'GEOPulse Desktop')
if (!app.commandLine.hasSwitch('user-data-dir') && app.getPath('userData') === defaultProfile &&
    fs.existsSync(previousProfile)) {
  app.setPath('userData', previousProfile)
  app.setPath('sessionData', previousProfile)
}

const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
}

function isBundleIntact(): boolean {
  try {
    const appPath = app.getAppPath()
    const preloadPath = path.join(__dirname, '../preload/index.js')
    return fs.existsSync(appPath) && fs.existsSync(preloadPath)
  } catch {
    return false
  }
}

function createMainWindow(): BrowserWindow | null {
  if (!isBundleIntact()) {
    dialog.showErrorBox(
      '应用位置已变更',
      '检测到 BrandCiteLab Desktop.app 在运行期间被移动、删除或覆盖。请退出当前进程后，从新位置（如「应用程序」）重新打开。'
    )
    app.quit()
    return null
  }
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    title: 'BrandCiteLab Desktop',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 16 },
    backgroundColor: '#F4F4F5',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(rendererEntry)
  }

  win.on('closed', () => {
    mainWindow = null
  })

  return win
}

function ensureMainWindowFocused(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
    return
  }
  if (creatingMainWindow) return
  // A hidden capture or login window is independent of the main UI.
  if (!app.isReady() || !vaultDb?.db.open) return
  creatingMainWindow = true
  try {
    mainWindow = createMainWindow()
  } finally {
    creatingMainWindow = false
  }
}

app.on('second-instance', () => {
  ensureMainWindowFocused()
})

app.whenReady().then(() => {
  if (!gotTheLock) return
  app.setName('BrandCiteLab Desktop')

  const dbPath = path.join(app.getPath('userData'), 'vault.sqlite')
  try {
    vaultDb = new VaultDatabase(dbPath)
  } catch (error) {
    const newer = error instanceof Error && error.message.includes('较新版')
    dialog.showErrorBox('无法打开本机资料库', newer
      ? 'DB_VERSION · 当前资料库由较新版应用创建，请使用相应版本。'
      : 'DB_OPEN · 已停止启动。请检查可用磁盘空间和资料目录权限，保留原资料库及 backups 中的升级备份。')
    app.quit()
    return
  }
  const systemService = new SystemService(vaultDb)
  const llmRouter = new LlmRouter(vaultDb)
  const reportExporter = new ReportExporter(vaultDb)

  patrolEngine = new PatrolEngine(vaultDb, llmRouter, (ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('patrol:progress', ev)
    }
  })

  const hasActiveWork = registerIpcHandlers({
    db: vaultDb,
    systemService,
    llmRouter,
    patrolEngine,
    reportExporter
  })

  registerDesktopUpdates(() => mainWindow, hasActiveWork, rendererEntry)
  mainWindow = createMainWindow()

  app.on('activate', () => {
    ensureMainWindowFocused()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.once('before-quit', () => {
  patrolEngine?.destroyAllWorkers()
  vaultDb?.close()
})
