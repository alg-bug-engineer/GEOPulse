import React, { useEffect } from 'react'
import { useAppStore } from './store/useAppStore'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { ConversationDrawer } from './components/ConversationDrawer'
import { ToastContainer } from './components/ToastContainer'
import {
  AccountModal,
  CaptchaModal,
  CommandPaletteModal,
  PatrolModal,
  ProjectModal,
  ReportModal
} from './components/Modals'
import { OnboardingView } from './views/OnboardingView'
import { BrandView } from './views/BrandView'
import { OverviewView } from './views/OverviewView'
import { DiagnosisView } from './views/DiagnosisView'
import { StudioView } from './views/StudioView'
import { PromptsView } from './views/PromptsView'
import { VaultView } from './views/VaultView'
import { MissionsView } from './views/MissionsView'
import { PlatformsView } from './views/PlatformsView'
import { LlmView } from './views/LlmView'
import { SettingsView } from './views/SettingsView'

import { SearchView, ArchiveView } from './views/Discovery'
const PROJECT_REQUIRED_VIEWS = new Set(['brand', 'overview', 'diagnosis', 'studio', 'prompts', 'vault', 'search'])

export const App: React.FC = () => {
  const { initialized, currentView, currentProjectId, projects, bootstrap, pushPatrolProgress } = useAppStore()
  React.useLayoutEffect(()=>{document.querySelector('main')?.scrollTo(0,0)},[currentView])

  useEffect(() => {
    bootstrap()
    const unsub = window.geopulse.patrol.onProgress((ev) => {
      pushPatrolProgress(ev)
    })
    return () => {
      unsub()
    }
  }, [bootstrap, pushPatrolProgress])

  const renderMainView = () => {
    if (!initialized) {
      return <div className="py-16 text-center text-[13px] text-zinc-400">正在加载本地 SQLite 证据库...</div>
    }
    if (projects.length === 0 && PROJECT_REQUIRED_VIEWS.has(currentView)) {
      return <OnboardingView />
    }
    switch (currentView) {
      case 'overview':
        return <OverviewView key={currentProjectId} />
      case 'brand':
        return <BrandView key={currentProjectId} />
      case 'diagnosis':
        return <DiagnosisView />
      case 'studio':
        return <StudioView />
      case 'prompts':
        return <PromptsView />
      case 'search':
        return <SearchView key={currentProjectId} />
      case 'archive':
        return <ArchiveView />
      case 'vault':
        return <VaultView />
      case 'missions':
        return <MissionsView />
      case 'platforms':
        return <PlatformsView />
      case 'llm':
        return <LlmView />
      case 'settings':
        return <SettingsView />
      default:
        return <OverviewView />
    }
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-canvas-light dark:bg-canvas-dark text-zinc-900 dark:text-zinc-100 select-none">
      <TopBar />
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar />
        <main className="flex-1 overflow-y-auto px-6 py-5">{renderMainView()}</main>
      </div>
      <ConversationDrawer />
      <CommandPaletteModal />
      <PatrolModal />
      <CaptchaModal />
      <ReportModal />
      <ProjectModal />
      <AccountModal />
      <ToastContainer />
    </div>
  )
}
