import { contextBridge, ipcRenderer } from 'electron'
import type { AppUpdateStatus } from '../update-types'
import type { HostedCommand, HostedResponse } from '../hosted-types'
import type { CloudCommand, CloudState } from '../cloud-types'
import type {
  ArchiveFilter, ArchiveRow, SearchEngine, SearchRun,
  ExportHtmlOptions,
  PatrolProgressEvent,
  PatrolInterruption,
  PlatformKey,
  Project,
  PromptItem,
  ReportSettings,
  PatrolSchedule,
  StartBatchOptions,
  WorkItem
} from '../shared-types'

const api = {
  updates: {
    status: (): Promise<AppUpdateStatus> => ipcRenderer.invoke('updates:status'),
    check: (): Promise<AppUpdateStatus> => ipcRenderer.invoke('updates:check'),
    install: (version: string): Promise<AppUpdateStatus> => ipcRenderer.invoke('updates:install', version),
    onChange: (cb: (state: AppUpdateStatus) => void) => {
      const receive = (_: unknown, state: AppUpdateStatus) => cb(state)
      ipcRenderer.on('updates:changed', receive)
      return () => { ipcRenderer.removeListener('updates:changed', receive) }
    }
  },
  hosted: {
    invoke: <T extends HostedCommand>(cmd: T): Promise<HostedResponse<T>> => ipcRenderer.invoke('hosted:invoke', cmd)
  },
  cloud: {
    invoke: (cmd: CloudCommand): Promise<CloudState> => ipcRenderer.invoke('cloud:invoke', cmd)
  },
  search: {
    configured: (): Promise<string[]> => ipcRenderer.invoke('search:configured'),
    key: (engine:SearchEngine,key:string):Promise<string[]> => ipcRenderer.invoke('search:key',engine,key),
    run: (id:string,engine:SearchEngine,query:string):Promise<SearchRun> => ipcRenderer.invoke('search:run',id,engine,query),
    recent: (id:string):Promise<SearchRun[]> => ipcRenderer.invoke('search:recent',id)
  },
  archive: {
    list: (f:ArchiveFilter):Promise<{rows:ArchiveRow[],total:number,providers:string[],kinds:string[]}> => ipcRenderer.invoke('archive:list',f),
    detail: (id:number):Promise<unknown> => ipcRenderer.invoke('archive:detail',id),
    export: (f:ArchiveFilter):Promise<number|null> => ipcRenderer.invoke('archive:export',f)
  },
  schedule: {
    resolve: (id: string, dueAt: string, run: boolean) => ipcRenderer.invoke('schedule:resolve', id, dueAt, run),
    get: (id: string): Promise<PatrolSchedule | undefined> => ipcRenderer.invoke('schedule:get', id),
    set: (id: string, plan: PatrolSchedule | null) => ipcRenderer.invoke('schedule:set', id, plan)
  },
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    upsert: (proj: Partial<Project> & { name: string }) => ipcRenderer.invoke('projects:upsert', proj),
    delete: (id: string) => ipcRenderer.invoke('projects:delete', id),
    clearHistory: (id: string) => ipcRenderer.invoke('projects:clearHistory', id),
    exportBundle: (id: string) => ipcRenderer.invoke('projects:exportBundle', id),
    importBundle: () => ipcRenderer.invoke('projects:importBundle')
  },
  prompts: {
    guides: (): Promise<{keywords: string[], topics: string[]}[]> => ipcRenderer.invoke('prompts:guides'),
    trends: (geo: string, days: number): Promise<{terms: string[], updated: number}> =>
      ipcRenderer.invoke('prompts:trends', geo, days),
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
    retryMissing: (batchId: string, confirm = false) => ipcRenderer.invoke('patrol:retryMissing', batchId, confirm),
    interruptions: (batchId: string): Promise<PatrolInterruption[]> => ipcRenderer.invoke('patrol:interruptions', batchId),
    inspect: (batchId: string, taskId: string) => ipcRenderer.invoke('patrol:inspect', batchId, taskId),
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
      patch: { mode?: 'recommended' | 'mentioned' | 'misidentified' | 'missed' | 'revoke'; auditNote?: string; evidenceId?: number }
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
    readArticle:(projectId:string,url:string):Promise<{url:string;title:string;text:string}>=>ipcRenderer.invoke('studio:readArticle',projectId,url),
    stopWriting:(workId:string)=>ipcRenderer.invoke('studio:stopWriting',workId),
    onWriting:(cb:(event:import('../shared-types').CopyProgress)=>void)=>{
      const listener=(_e:unknown,value:import('../shared-types').CopyProgress)=>cb(value)
      ipcRenderer.on('studio:writing',listener)
      return ()=>{ipcRenderer.removeListener('studio:writing',listener)}
    },
    advice: (request: import('../shared-types').AdviceRequest): Promise<import('../shared-types').AdviceResult> =>
      ipcRenderer.invoke('studio:advice', request),
    listWorkItems: (projectId: string) => ipcRenderer.invoke('studio:listWorkItems', projectId),
    createWorkItem: (item: Partial<WorkItem> & { projectId: string; title: string; why: string }) =>
      ipcRenderer.invoke('studio:createWorkItem', item),
    deleteWorkItem: (workId: string) => ipcRenderer.invoke('studio:deleteWorkItem', workId),
    generateFromBatch: (projectId: string, batchId?: string) =>
      ipcRenderer.invoke('studio:generateFromBatch', projectId, batchId),
    plan:(project:string,batch:string,mode:string,facts:string):Promise<{issue:string;title:string;table:string;method:string}>=>ipcRenderer.invoke('studio:plan',project,batch,mode,facts),
    history:(id:string,field:import('../shared-types').DraftKey):Promise<import('../shared-types').Revision[]>=>ipcRenderer.invoke('studio:history',id,field),
    restore:(id:string,field:import('../shared-types').DraftKey,version:number)=>ipcRenderer.invoke('studio:restore',id,field,version),
    writeCopy:(id:string,input:import('../shared-types').CopyRequest)=>ipcRenderer.invoke('studio:writeCopy',id,input),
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
    checkRules: () => ipcRenderer.invoke('system:checkRules'),
    rollbackRules: () => ipcRenderer.invoke('system:rollbackRules'),
    diagnostics: () => ipcRenderer.invoke('system:diagnostics'),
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
