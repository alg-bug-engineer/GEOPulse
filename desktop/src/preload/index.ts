import { contextBridge, ipcRenderer } from 'electron'
import type {
  ExportHtmlOptions,
  PatrolProgressEvent,
  PlatformKey,
  Project,
  PromptItem,
  StartBatchOptions,
  WorkItem
} from '../shared-types'

const api = {
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    upsert: (proj: Partial<Project> & { name: string }) => ipcRenderer.invoke('projects:upsert', proj),
    delete: (id: string) => ipcRenderer.invoke('projects:delete', id),
    exportBundle: (id: string) => ipcRenderer.invoke('projects:exportBundle', id),
    importBundle: () => ipcRenderer.invoke('projects:importBundle')
  },
  prompts: {
    list: (projectId: string) => ipcRenderer.invoke('prompts:list', projectId),
    bulkUpsert: (projectId: string, items: Array<Partial<PromptItem> & { text: string }>) =>
      ipcRenderer.invoke('prompts:bulkUpsert', projectId, items),
    delete: (promptId: string) => ipcRenderer.invoke('prompts:delete', promptId),
    generateMatrix: (ctx: { projectId: string; industry: string; persona: string; sellingPoints: string }) =>
      ipcRenderer.invoke('prompts:generateMatrix', ctx)
  },
  accounts: {
    list: () => ipcRenderer.invoke('accounts:list'),
    create: (acc: { platform: PlatformKey; displayName: string; proxyUrl?: string }) =>
      ipcRenderer.invoke('accounts:create', acc),
    openLoginWindow: (accountId: string) => ipcRenderer.invoke('accounts:openLoginWindow', accountId),
    checkSessions: (ids?: string[]) => ipcRenderer.invoke('accounts:checkSessions', ids),
    updateProxy: (id: string, cfg: { proxyUrl?: string; minDelayMs?: number; maxDelayMs?: number }) =>
      ipcRenderer.invoke('accounts:updateProxy', id, cfg)
  },
  patrol: {
    startBatch: (opts: StartBatchOptions) => ipcRenderer.invoke('patrol:startBatch', opts),
    pause: () => ipcRenderer.invoke('patrol:pause'),
    resume: () => ipcRenderer.invoke('patrol:resume'),
    retryMissing: () => ipcRenderer.invoke('patrol:retryMissing'),
    openCaptchaWindow: (accountId: string) => ipcRenderer.invoke('patrol:openCaptchaWindow', accountId),
    confirmCaptchaSolved: (accountId: string) => ipcRenderer.invoke('patrol:confirmCaptchaSolved', accountId),
    getProgress: () => ipcRenderer.invoke('patrol:getProgress'),
    onProgress: (cb: (ev: PatrolProgressEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: PatrolProgressEvent) => cb(data)
      ipcRenderer.on('patrol:progress', listener)
      return () => ipcRenderer.removeListener('patrol:progress', listener)
    }
  },
  vault: {
    query: (filter: { projectId: string; batchId?: string; platform?: string; status?: string; search?: string }) =>
      ipcRenderer.invoke('vault:query', filter),
    searchFts: (projectId: string, kw: string) => ipcRenderer.invoke('vault:searchFts', projectId, kw),
    getDetail: (convId: string) => ipcRenderer.invoke('vault:getDetail', convId),
    saveHumanAudit: (
      convId: string,
      patch: { mode: 'recommended' | 'mentioned' | 'misidentified' | 'missed'; auditNote?: string }
    ) => ipcRenderer.invoke('vault:saveHumanAudit', convId, patch)
  },
  analytics: {
    getOverview: (projectId: string, batchId?: string) => ipcRenderer.invoke('analytics:getOverview', projectId, batchId),
    getSourceGaps: (projectId: string, platform?: string) =>
      ipcRenderer.invoke('analytics:getSourceGaps', projectId, platform),
    getEntityMatrix: (projectId: string) => ipcRenderer.invoke('analytics:getEntityMatrix', projectId),
    getFanoutGaps: (projectId: string) => ipcRenderer.invoke('analytics:getFanoutGaps', projectId),
    listBatches: (projectId: string) => ipcRenderer.invoke('analytics:listBatches', projectId)
  },
  studio: {
    listWorkItems: (projectId: string) => ipcRenderer.invoke('studio:listWorkItems', projectId),
    generateFromBatch: (projectId: string, batchId?: string) =>
      ipcRenderer.invoke('studio:generateFromBatch', projectId, batchId),
    regenDraft: (workId: string, sellingPoints: string) =>
      ipcRenderer.invoke('studio:regenDraft', workId, sellingPoints),
    updateWorkItem: (workId: string, patch: Partial<WorkItem>) =>
      ipcRenderer.invoke('studio:updateWorkItem', workId, patch)
  },
  llm: {
    getConfig: () => ipcRenderer.invoke('llm:getConfig'),
    setMode: (mode: 'builtin' | 'byok') => ipcRenderer.invoke('llm:setMode', mode),
    selectProvider: (providerId: string) => ipcRenderer.invoke('llm:selectProvider', providerId),
    saveProvider: (providerId: string, rawKey: string | undefined, model?: string, baseUrl?: string) =>
      ipcRenderer.invoke('llm:saveProvider', providerId, rawKey, model, baseUrl),
    testProvider: (providerId: string, rawKey?: string, baseUrl?: string, model?: string) =>
      ipcRenderer.invoke('llm:testProvider', providerId, rawKey, baseUrl, model)
  },
  license: {
    getStatus: () => ipcRenderer.invoke('license:getStatus'),
    activate: (key: string) => ipcRenderer.invoke('license:activate', key),
    unbindDevice: (deviceId: string) => ipcRenderer.invoke('license:unbindDevice', deviceId),
    togglePiracySim: () => ipcRenderer.invoke('license:togglePiracySim')
  },
  export: {
    generateWhiteLabelHtml: (opts: ExportHtmlOptions) => ipcRenderer.invoke('export:generateWhiteLabelHtml', opts),
    exportCsv: (projectId: string) => ipcRenderer.invoke('export:exportCsv', projectId),
    backupDb: () => ipcRenderer.invoke('export:backupDb')
  },
  app: {
    openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url)
  }
}

export type GeopulseApi = typeof api

contextBridge.exposeInMainWorld('geopulse', api)
