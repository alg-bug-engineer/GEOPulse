import { app, BrowserWindow } from 'electron'
import path from 'path'
import { VaultDatabase } from './db/database'
import { LicenseManager } from './license/license-manager'
import { LlmRouter } from './llm/llm-router'
import { PatrolEngine } from './capture/patrol-engine'
import { ReportExporter } from './export/report-exporter'
import { registerIpcHandlers } from './ipc/register-ipc'

let mainWindow: BrowserWindow | null = null
let vaultDb: VaultDatabase | null = null
let patrolEngine: PatrolEngine | null = null

const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
}

function createMainWindow(): BrowserWindow {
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

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

app.whenReady().then(() => {
  app.setName('GEOPulse Desktop')

  const dbPath = path.join(app.getPath('userData'), 'vault.sqlite')
  vaultDb = new VaultDatabase(dbPath)
  const licenseManager = new LicenseManager(vaultDb)
  const llmRouter = new LlmRouter(vaultDb)
  const reportExporter = new ReportExporter(vaultDb, licenseManager)

  patrolEngine = new PatrolEngine(vaultDb, llmRouter, licenseManager, (ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('patrol:progress', ev)
    }
  })

  registerIpcHandlers({
    db: vaultDb,
    licenseManager,
    llmRouter,
    patrolEngine,
    reportExporter
  })

  mainWindow = createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow()
    }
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
