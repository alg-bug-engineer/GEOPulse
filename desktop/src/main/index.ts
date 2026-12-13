import { app, BrowserWindow, dialog } from 'electron'
import fs from 'fs'
import path from 'path'
import { VaultDatabase } from './db/database'
import { SystemService } from './system/system-service'
import { LlmRouter } from './llm/llm-router'
import { PatrolEngine } from './capture/patrol-engine'
import { ReportExporter } from './export/report-exporter'
import { registerIpcHandlers } from './ipc/register-ipc'

let mainWindow: BrowserWindow | null = null
let vaultDb: VaultDatabase | null = null
let patrolEngine: PatrolEngine | null = null
let creatingMainWindow = false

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
      '检测到 GEOPulse Desktop.app 在运行期间被移动、删除或覆盖。请退出当前进程后，从新位置（如「应用程序」）重新打开。'
    )
    app.quit()
    return null
  }
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    title: 'GEOPulse Desktop',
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

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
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
  if (BrowserWindow.getAllWindows().length === 0) {
    creatingMainWindow = true
    try {
      mainWindow = createMainWindow()
    } finally {
      creatingMainWindow = false
    }
  }
}

app.on('second-instance', () => {
  ensureMainWindowFocused()
})

app.whenReady().then(() => {
  app.setName('GEOPulse Desktop')

  const dbPath = path.join(app.getPath('userData'), 'vault.sqlite')
  vaultDb = new VaultDatabase(dbPath)
  const systemService = new SystemService(vaultDb)
  const llmRouter = new LlmRouter(vaultDb)
  const reportExporter = new ReportExporter(vaultDb)

  patrolEngine = new PatrolEngine(vaultDb, llmRouter, (ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('patrol:progress', ev)
    }
  })

  registerIpcHandlers({
    db: vaultDb,
    systemService,
    llmRouter,
    patrolEngine,
    reportExporter
  })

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

app.on('before-quit', () => {
  patrolEngine?.destroyAllWorkers()
  vaultDb?.close()
})
