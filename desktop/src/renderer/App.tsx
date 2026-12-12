import React, { useEffect } from 'react'
import { useAppStore } from './store/useAppStore'
import { TopBar } from './components/TopBar'
import { Sidebar } from './components/Sidebar'
import { ConversationDrawer } from './components/ConversationDrawer'
import { Modals } from './components/Modals'
import { ToastContainer } from './components/ToastContainer'
import { OverviewView } from './views/OverviewView'
import { DiagnosisView } from './views/DiagnosisView'
import { StudioView } from './views/StudioView'
import { PromptsView } from './views/PromptsView'
import { VaultView } from './views/VaultView'
import { MissionsView } from './views/MissionsView'
import { PlatformsView } from './views/PlatformsView'
import { LlmView } from './views/LlmView'
import { SettingsView } from './views/SettingsView'
import { DesignSpecView } from './views/DesignSpecView'

export const App: React.FC = () => {
  const { initialized, currentView, bootstrap, pushPatrolProgress, setModalOpen, closeConvDrawer } = useAppStore()

  useEffect(() => {
    void bootstrap()
    const unsubscribe = window.geopulse.patrol.onProgress((ev) => {
      pushPatrolProgress(ev)
    })
    return () => {
      unsubscribe()
    }
  }, [bootstrap, pushPatrolProgress])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setModalOpen('cmdk', true)
      } else if (e.key === 'Escape') {
        setModalOpen('cmdk', false)
        setModalOpen('captcha', false)
        setModalOpen('patrol', false)
        setModalOpen('report', false)
        setModalOpen('project', false)
        setModalOpen('account', false)
        closeConvDrawer()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setModalOpen, closeConvDrawer])

  const renderMainView = () => {
    switch (currentView) {
      case 'overview':
        return <OverviewView />
      case 'diagnosis':
        return <DiagnosisView />
      case 'studio':
        return <StudioView />
      case 'prompts':
        return <PromptsView />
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
      case 'design-spec':
      default:
        return <DesignSpecView />
    }
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-canvas-light dark:bg-canvas-dark text-zinc-900 dark:text-zinc-100">
      <TopBar />
      <div className="flex-1 flex min-h-0 relative">
        <Sidebar />
        <main className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 min-w-0">
          {initialized ? (
            renderMainView()
          ) : (
            <div className="flex items-center justify-center h-64 text-[13px] text-zinc-500">
              正在加载本地 SQLite 资产库...
            </div>
          )}
        </main>
      </div>
      <ConversationDrawer />
      <Modals />
      <ToastContainer />
    </div>
  )
}
