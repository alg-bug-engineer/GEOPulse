import { contextBridge, ipcRenderer } from 'electron'
import type {
  ExportHtmlOptions,
  PatrolProgressEvent,
  PlatformKey,
  Project,
  PromptItem,
  ReportSettings,
  StartBatchOptions,
  WorkItem
} from '../shared-types'

const api = {
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    upsert: (proj: Partial<Project> & { name: string }) => ipcRenderer.invoke('projects:upsert', proj),
    delete: (id: string) => ipcRenderer.invoke('projects:delete', id),
    clearHistory: (id: string) => ipcRenderer.invoke('projects:clearHistory', id),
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
    initDefaults: () => ipcRenderer.invoke('accounts:initDefaults'),
    create: (acc: { platform: PlatformKey; displayName: string; proxyUrl?: string; minDelayMs?: number; maxDelayMs?: number }) =>
      ipcRenderer.invoke('accounts:create', acc),
    openLoginWindow: (accountId: string) => ipcRenderer.invoke('accounts:openLoginWindow', accountId),
    checkSessions: (ids?: string[]) => ipcRenderer.invoke('accounts:checkSessions', ids),
    updateProxy: (id: string, cfg: { displayName?: string; proxyUrl?: string; minDelayMs?: number; maxDelayMs?: number }) =>
      ipcRenderer.invoke('accounts:updateProxy', id, cfg),
    delete: (id: string) => ipcRenderer.invoke('accounts:delete', id)
  },
  patrol: {
    startBatch: (opts: StartBatchOptions) => ipcRenderer.invoke('patrol:startBatch', opts),
    pause: () => ipcRenderer.invoke('patrol:pause'),
    resume: () => ipcRenderer.invoke('patrol:resume'),
    stop: () => ipcRenderer.invoke('patrol:stop'),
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
      patch: { mode?: 'recommended' | 'mentioned' | 'misidentified' | 'missed'; auditNote?: string }
    ) => ipcRenderer.invoke('vault:saveHumanAudit', convId, patch),
    delete: (convId: string) => ipcRenderer.invoke('vault:delete', convId),
    reEvaluate: (convId: string) => ipcRenderer.invoke('vault:reEvaluate', convId)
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
    createWorkItem: (item: Partial<WorkItem> & { projectId: string; title: string; why: string }) =>
      ipcRenderer.invoke('studio:createWorkItem', item),
    deleteWorkItem: (workId: string) => ipcRenderer.invoke('studio:deleteWorkItem', workId),
    generateFromBatch: (projectId: string, batchId?: string) =>
      ipcRenderer.invoke('studio:generateFromBatch', projectId, batchId),
    regenDraft: (workId: string, sellingPoints: string) =>
      ipcRenderer.invoke('studio:regenDraft', workId, sellingPoints),
    updateWorkItem: (workId: string, patch: Partial<WorkItem>) =>
      ipcRenderer.invoke('studio:updateWorkItem', workId, patch)
  },
  llm: {
    getConfig: () => ipcRenderer.invoke('llm:getConfig'),
    selectProvider: (providerId: string) => ipcRenderer.invoke('llm:selectProvider', providerId),
    saveProvider: (providerId: string, rawKey: string | undefined, model?: string, baseUrl?: string) =>
      ipcRenderer.invoke('llm:saveProvider', providerId, rawKey, model, baseUrl),
    clearProviderKey: (providerId: string) => ipcRenderer.invoke('llm:clearProviderKey', providerId),
    testProvider: (providerId: string, rawKey?: string, baseUrl?: string, model?: string) =>
      ipcRenderer.invoke('llm:testProvider', providerId, rawKey, baseUrl, model),
    fetchModels: (providerId: string, rawKey?: string, baseUrl?: string) =>
      ipcRenderer.invoke('llm:fetchModels', providerId, rawKey, baseUrl)
  },
  system: {
    getStatus: () => ipcRenderer.invoke('system:getStatus'),
    saveReportSettings: (patch: Partial<ReportSettings>) => ipcRenderer.invoke('system:saveReportSettings', patch),
    importAdapterRules: () => ipcRenderer.invoke('system:importAdapterRules'),
    resetAdapterRules: () => ipcRenderer.invoke('system:resetAdapterRules'),
    openDataDir: () => ipcRenderer.invoke('system:openDataDir'),
    purgeLegacySeed: () => ipcRenderer.invoke('system:purgeLegacySeed')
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
