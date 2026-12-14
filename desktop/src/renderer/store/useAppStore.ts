import { create } from 'zustand'
import type {
  Account,
  Batch,
  Conversation,
  EntityMatrixData,
  FanoutGapRow,
  LlmConfigView,
  OverviewData,
  PatrolProgressEvent,
  Project,
  PromptItem,
  SourceGapsData,
  SystemStatusView,
  ViewId,
  WorkItem
} from '../../shared-types'

export interface ToastItem {
  id: number
  msg: string
  type: 'info' | 'success' | 'warning' | 'error'
}

export interface GeneratedPromptCandidate {
  stage: string
  persona: string
  intent: string
  text: string
  checked: boolean
}

interface AppState {
  initialized: boolean
  darkMode: boolean
  mobileMenuOpen: boolean

  projects: Project[]
  currentProjectId: string
  currentView: ViewId
  hostedFeature: 'matrix' | 'review' | 'search'
  openHosted: (feature: 'matrix' | 'review' | 'search') => void

  overview: OverviewData | null
  sourceGaps: SourceGapsData | null
  entityMatrix: EntityMatrixData | null
  fanoutGaps: FanoutGapRow[]
  workItems: WorkItem[]
  prompts: PromptItem[]
  conversations: Conversation[]
  batches: Batch[]
  accounts: Account[]
  llmConfig: LlmConfigView | null
  systemStatus: SystemStatusView | null

  trendMetric: 'recommend' | 'mention' | 'cite'
  diagTab: 'plan' | 'channels' | 'gaps' | 'entity' | 'fanout'
  targetRound: string
  aimRound: (targetRound:string)=>void
  targetAI: string
  aim: (targetAI:string)=>void
  diagSourcePlatform: string
  activeWorkId: string
  activeDraftTab: 'douyin' | 'article' | 'faq' | 'brief'
  generatedPrompts: GeneratedPromptCandidate[]
  vaultFilter: { search: string; platform: string; status: string }

  activeConvDetail: Conversation | null
  activeDrawerTab: 'answer' | 'sources' | 'raw'

  cmdkOpen: boolean
  patrolModalOpen: boolean
  captchaModalOpen: boolean
  reportModalOpen: boolean
  projectModalOpen: boolean
  editingProject: Project | null
  accountModalOpen: boolean
  editingAccount: Account | null

  patrolProgress: PatrolProgressEvent | null
  patrolLogs: Array<{ time: string; level: string; msg: string }>
  toasts: ToastItem[]

  bootstrap: () => Promise<void>
  refreshProjectData: (projectId?: string) => Promise<void>
  refreshGlobalMeta: () => Promise<void>

  deleteProject: (id: string) => Promise<void>
  setCurrentProject: (id: string) => Promise<void>
  setView: (view: ViewId) => void
  toggleDarkMode: () => void
  setMobileMenuOpen: (v: boolean) => void

  setTrendMetric: (m: 'recommend' | 'mention' | 'cite') => void
  setDiagTab: (t: 'plan' | 'channels' | 'gaps' | 'entity' | 'fanout') => void
  setDiagSourcePlatform: (p: string) => Promise<void>
  setActiveWorkId: (id: string) => void
  setActiveDraftTab: (t: 'douyin' | 'article' | 'faq' | 'brief') => void
  setGeneratedPrompts: (items: GeneratedPromptCandidate[]) => void
  setVaultFilter: (patch: Partial<{ search: string; platform: string; status: string }>) => Promise<void>

  openConvDrawer: (convId: string) => Promise<void>
  closeConvDrawer: () => void
  setDrawerTab: (tab: 'answer' | 'sources' | 'raw') => void
  saveHumanAudit: (
    convId: string,
    patch: { mode?: 'recommended' | 'mentioned' | 'misidentified' | 'missed' | 'revoke'; auditNote?: string; evidenceId?: number }
  ) => Promise<void>
  reEvaluateConv: (convId: string) => Promise<void>
  deleteConv: (convId: string) => Promise<void>

  setModalOpen: (
    modal: 'cmdk' | 'patrol' | 'captcha' | 'report' | 'project' | 'account',
    open: boolean,
    editingItem?: Project | Account | null
  ) => void

  pushPatrolProgress: (ev: PatrolProgressEvent) => void
  showToast: (msg: string, type?: ToastItem['type']) => void
}

let toastSeq = 1

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  darkMode: false,
  mobileMenuOpen: false,

  projects: [],
  currentProjectId: '',
  currentView: 'overview',
  hostedFeature: 'matrix',
  openHosted: (hostedFeature) => set({ hostedFeature, currentView: 'hosted', mobileMenuOpen: false }),

  overview: null,
  sourceGaps: null,
  entityMatrix: null,
  fanoutGaps: [],
  workItems: [],
  prompts: [],
  conversations: [],
  batches: [],
  accounts: [],
  llmConfig: null,
  systemStatus: null,

  trendMetric: 'recommend',
  diagTab: 'plan',
  targetRound: '',
  targetAI: '',
  diagSourcePlatform: 'ALL',
  activeWorkId: '',
  activeDraftTab: 'article',
  generatedPrompts: [],
  vaultFilter: { search: '', platform: 'ALL', status: 'ALL' },

  activeConvDetail: null,
  activeDrawerTab: 'answer',

  cmdkOpen: false,
  patrolModalOpen: false,
  captchaModalOpen: false,
  reportModalOpen: false,
  projectModalOpen: false,
  editingProject: null,
  accountModalOpen: false,
  editingAccount: null,

  patrolProgress: null,
  patrolLogs: [],
  toasts: [],

  bootstrap: async () => {
    const [projects, accounts, llmConfig, systemStatus, patrolProgress] = await Promise.all([
      window.geopulse.projects.list(),
      window.geopulse.accounts.list(),
      window.geopulse.llm.getConfig(),
      window.geopulse.system.getStatus(),
      window.geopulse.patrol.getProgress()
    ])
    const currentProjectId = projects.find((p: Project) => p.id === localStorage.getItem('selectedProject'))?.id || projects[0]?.id || ''
    set({
      projects,
      currentProjectId,
      accounts,
      llmConfig,
      systemStatus,
      patrolProgress,
      initialized: true
    })
    if (currentProjectId) {
      await get().refreshProjectData(currentProjectId)
    }
  },

  refreshProjectData: async (projectIdArg?: string) => {
    const projectId = projectIdArg || get().currentProjectId
    if (!projectId) {
      set({
        overview: null,
        sourceGaps: null,
        entityMatrix: null,
        fanoutGaps: [],
        workItems: [],
        prompts: [],
        conversations: [],
        batches: [],
        activeWorkId: ''
      })
      return
    }
    const { diagSourcePlatform, vaultFilter, activeWorkId } = get()
    const [overview, sourceGaps, entityMatrix, fanoutGaps, workItems, prompts, conversations, batches] =
      await Promise.all([
        window.geopulse.analytics.getOverview(projectId),
        window.geopulse.analytics.getSourceGaps(projectId, diagSourcePlatform),
        window.geopulse.analytics.getEntityMatrix(projectId),
        window.geopulse.analytics.getFanoutGaps(projectId),
        window.geopulse.studio.listWorkItems(projectId),
        window.geopulse.prompts.list(projectId),
        window.geopulse.vault.query({ projectId, ...vaultFilter }),
        window.geopulse.analytics.listBatches(projectId)
      ])
    if (get().currentProjectId !== projectId) return
    const resolvedWorkId = workItems.some((w: WorkItem) => w.id === activeWorkId) ? activeWorkId : workItems[0]?.id || ''
    set({
      overview,
      sourceGaps,
      entityMatrix,
      fanoutGaps,
      workItems,
      prompts,
      conversations,
      batches,
      activeWorkId: resolvedWorkId
    })
  },

  refreshGlobalMeta: async () => {
    const [projects, accounts, llmConfig, systemStatus] = await Promise.all([
      window.geopulse.projects.list(),
      window.geopulse.accounts.list(),
      window.geopulse.llm.getConfig(),
      window.geopulse.system.getStatus()
    ])
    let nextProjectId = get().currentProjectId
    if (!projects.some((p: Project) => p.id === nextProjectId)) {
      nextProjectId = projects[0]?.id || ''
    }
    set({ projects, currentProjectId: nextProjectId, accounts, llmConfig, systemStatus })
  },

  deleteProject: async id => {
    const project = get().projects.find(p => p.id === id)
    if (!project || !window.confirm(`永久删除「${project.name}」？\n题库、问答与引用、检测批次、定时计划和稿件都会删除，无法恢复。平台账号和模型设置会保留。`)) return
    try {
      await window.geopulse.projects.delete(id)
      const remaining = get().projects.filter(p => p.id !== id)
      const next = remaining.find(p => p.id === get().currentProjectId) || remaining[0]
      set({ projects: remaining, projectModalOpen: false, editingProject: null,
        ...(get().patrolProgress?.projectId === id ? { patrolProgress: null, patrolLogs: [], captchaModalOpen: false } : {}) })
      await get().setCurrentProject(next?.id || '')
      get().setView('overview')
      get().showToast(`已删除「${project.name}」`, 'info')
    } catch (e: any) {
      get().showToast(e.message?.replace(/^.*?Error: /, '') || '项目删除失败', 'error')
    }
  },

  setCurrentProject: async (id: string) => {
    localStorage.setItem('selectedProject', id)
    set({
      currentProjectId: id,
      generatedPrompts: [],
      vaultFilter: { search: '', platform: 'ALL', status: 'ALL' },
      targetRound: '',
  targetAI: '',
  diagSourcePlatform: 'ALL',
      activeConvDetail: null
    })
    await get().refreshProjectData(id)
    const p = get().projects.find((x) => x.id === id)
    if (p) get().showToast(`已切换项目：${p.name}`, 'info')
  },

  setView: (view) => set({ currentView: view, mobileMenuOpen: false }),

  toggleDarkMode: () => {
    const next = !get().darkMode
    document.documentElement.classList.toggle('dark', next)
    set({ darkMode: next })
  },

  setMobileMenuOpen: (v) => set({ mobileMenuOpen: v }),

  setTrendMetric: (m) => set({ trendMetric: m }),
  aimRound: (targetRound)=>set({targetRound}),
  aim: (targetAI)=>set({targetAI}),
  setDiagTab: (t) => set({ diagTab: t }),

  setDiagSourcePlatform: async (p) => {
    set({ diagSourcePlatform: p })
    const projectId = get().currentProjectId
    if (projectId) {
      const sourceGaps = await window.geopulse.analytics.getSourceGaps(projectId, p)
      set({ sourceGaps })
    }
  },

  setActiveWorkId: (id) => set({ activeWorkId: id }),
  setActiveDraftTab: (t) => set({ activeDraftTab: t }),
  setGeneratedPrompts: (items) => set({ generatedPrompts: items }),

  setVaultFilter: async (patch) => {
    const next = { ...get().vaultFilter, ...patch }
    set({ vaultFilter: next })
    const projectId = get().currentProjectId
    if (projectId) {
      const conversations = await window.geopulse.vault.query({ projectId, ...next })
      set({ conversations })
    }
  },

  openConvDrawer: async (convId) => {
    const detail = await window.geopulse.vault.getDetail(convId)
    if (detail) {
      set({ activeConvDetail: detail, activeDrawerTab: 'answer' })
    }
  },

  closeConvDrawer: () => set({ activeConvDetail: null }),
  setDrawerTab: (tab) => set({ activeDrawerTab: tab }),

  saveHumanAudit: async (convId, patch) => {
    const updated = await window.geopulse.vault.saveHumanAudit(convId, {...patch,evidenceId:get().activeConvDetail?.evidenceId})
    if (updated) {
      set({ activeConvDetail: updated })
      await get().refreshProjectData()
      get().showToast('复核结果已保存，统计指标已同步更新', 'success')
    }
  },

  reEvaluateConv: async (convId) => {
    try {
      const res = await window.geopulse.vault.reEvaluate(convId)
      if (res?.conversation) {
        set({ activeConvDetail: res.conversation })
        await get().refreshProjectData()
        await get().refreshGlobalMeta()
        get().showToast(
          res.conversation.humanAudited ? '已更新自动判读，人工结论仍然生效' : res.evaluatedBy === 'llm' ? '已完成模型重新判读' : '已使用本地规则重算，请查看判读说明',
          'success'
        )
      }
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : '重新判读失败', 'error')
    }
  },

  deleteConv: async (convId) => {
    await window.geopulse.vault.delete(convId)
    set({ activeConvDetail: null })
    await get().refreshProjectData()
    await get().refreshGlobalMeta()
    get().showToast('已删除该条问答记录', 'info')
  },

  setModalOpen: (modal, open, editingItem = null) => {
    if (modal === 'cmdk') set({ cmdkOpen: open })
    else if (modal === 'patrol') set({ patrolModalOpen: open })
    else if (modal === 'captcha') set({ captchaModalOpen: open })
    else if (modal === 'report') set({ reportModalOpen: open })
    else if (modal === 'project') set({ projectModalOpen: open, editingProject: (editingItem as Project) || null })
    else if (modal === 'account') set({ accountModalOpen: open, editingAccount: (editingItem as Account) || null })
  },

  pushPatrolProgress: (ev) => {
    const logs = ev.log ? [ev.log, ...get().patrolLogs].slice(0, 80) : get().patrolLogs
    const changed = get().patrolProgress?.batchId !== ev.batchId
    set({ patrolProgress: ev, patrolLogs: changed ? logs.slice(0, ev.log ? 1 : 0) : logs })
    if (changed || ev.status === 'paused' || ev.log?.level === 'ok' || ev.log?.level === 'err' || ev.status === 'completed' || ev.status === 'partial' || ev.status === 'aborted') {
      void get().refreshProjectData()
      void get().refreshGlobalMeta()
    }
  },

  showToast: (msg, type = 'info') => {
    const id = toastSeq++
    set({ toasts: [...get().toasts, { id, msg, type }] })
    setTimeout(() => {
      set({ toasts: get().toasts.filter((t) => t.id !== id) })
    }, 3000)
  }
}))
