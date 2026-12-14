import React from 'react'
import { useAppStore } from '../store/useAppStore'
import type { ViewId } from '../../shared-types'

export const Sidebar: React.FC = () => {
  const {
    currentView,
    setView,
    mobileMenuOpen,
    setMobileMenuOpen,
    overview,
    conversations,
    batches,
    accounts,
    patrolProgress: globalProgress,
    currentProjectId,
    llmConfig,
    systemStatus
  } = useAppStore()

  const lossCount = overview?.metrics.lossCount ?? 0
  const readyAccCount = accounts.filter((a) => a.status === 'ready').length
  const latestBatch = batches[0]
  const patrolProgress = globalProgress?.projectId === currentProjectId ? globalProgress : null
  const missionBadge = patrolProgress
    ? `${patrolProgress.completedTasks}/${patrolProgress.totalTasks}`
    : latestBatch
    ? `${latestBatch.completedTasks}/${latestBatch.totalTasks}`
    : '0/0'

  const configuredProviders = llmConfig?.providers.filter((p) => p.hasKey).length ?? 0

  const navBtn = (view: ViewId, label: string, icon: React.ReactNode, badge?: React.ReactNode) => {
    const active = currentView === view
    return (
      <button
        key={view}
        onClick={() => {if(view==='diagnosis')useAppStore.getState().setDiagTab('plan');setView(view)}}
        className={`w-full flex items-center justify-between px-2 py-1.5 rounded-md text-[12.5px] transition-colors cursor-pointer ${
          active
            ? 'bg-zinc-200/80 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-semibold'
            : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60 hover:text-zinc-900 dark:hover:text-zinc-100'
        }`}
      >
        <span className="flex items-center gap-2">
          {icon}
          <span>{label}</span>
        </span>
        {badge}
      </button>
    )
  }

  return (
    <>
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 bg-black/30 z-30 lg:hidden"
        />
      )}
      <aside
        className={`fixed lg:static inset-y-0 left-0 top-[48px] lg:top-0 w-[232px] shrink-0 bg-[#F7F7F8] dark:bg-[#141416] border-r border-zinc-200 dark:border-zinc-800 flex flex-col justify-between p-2.5 z-40 transform transition-transform duration-150 overflow-y-auto ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="space-y-4">
          {/* 分组 1：分析与优化 */}
          <div>
            <div className="px-2 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              分析与优化
            </div>
            <nav className="space-y-0.5">
              {navBtn(
                'overview',
                '概览',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z" />
                </svg>
              )}
              {navBtn(
                'diagnosis',
                '差距与来源分析',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                  />
                </svg>,
                lossCount > 0 ? (
                  <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 font-mono text-[10px] font-semibold">
                    {lossCount}
                  </span>
                ) : null
              )}
              {navBtn(
                'studio',
                '内容优化建议',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                  />
                </svg>
              )}
            </nav>
          </div>

          {/* 分组 2：采集与数据 */}
          <div>
            <div className="px-2 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              采集与数据
            </div>
            <nav className="space-y-0.5">
              {navBtn('search', '搜索可见度', <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path d="M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0" /></svg>)}
              {navBtn(
                'prompts',
                '测试问题库',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"
                  />
                </svg>
              )}
              {navBtn(
                'vault',
                '问答记录',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"
                  />
                </svg>,
                <span className="text-[10.5px] font-mono text-zinc-500">{conversations.length}</span>
              )}
              {navBtn(
                'missions',
                '采集任务',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>,
                <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">{missionBadge}</span>
              )}
            </nav>
          </div>

          {/* 分组 3：配置与系统 */}
          <div>
            <div className="px-2 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              配置与系统
            </div>
            <nav className="space-y-0.5">
              {navBtn('brand', '品牌与竞品', <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path strokeLinejoin="round" d="M4 22V3c6-5 10 4 16 0v12c-6 4-10-5-16 0"/></svg>)}
              {navBtn(
                'platforms',
                '平台账号',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9"
                  />
                </svg>,
                <span className="text-[10px] font-mono text-zinc-500">
                  {readyAccCount}/{accounts.length}
                </span>
              )}
              {navBtn(
                'llm',
                '模型与 API',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z"
                  />
                </svg>,
                <span
                  className={`text-[10px] font-mono ${
                    configuredProviders > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-zinc-500'
                  }`}
                >
                  {configuredProviders > 0 ? `${configuredProviders} 个已配置` : '规则打标'}
                </span>
              )}
              {navBtn('archive', '全局记录', <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path d="M3 4h18v5H3zM5 9v11h14V9M9 13h6" /></svg>)}
              {navBtn(
                'hosted',
                '托管与额度',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path d="M3 6h18v12H3zM3 10h18M6 14h4" />
                </svg>
              )}
              {navBtn(
                'cloud',
                '云空间与报告',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path d="M7 18H6a5 5 0 0 1-.4-10 7 7 0 0 1 13.3 2A4 4 0 0 1 18 18h-1M12 21V11m-4 4 4-4 4 4" />
                </svg>
              )}
              {navBtn(
                'settings',
                '系统与数据',
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                  />
                </svg>,
                <span className="text-[10px] font-mono text-zinc-500">
                  v{systemStatus?.appVersion || '1.0.0'}
                </span>
              )}
            </nav>
          </div>
        </div>

        {/* 底部真实运行状态 */}
        <div className="mt-4 pt-3 border-t border-zinc-200/90 dark:border-zinc-800 space-y-1.5 px-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
              <span>本地运行正常</span>
            </span>
            <span className="font-mono text-[10px]">macOS {systemStatus?.arch || 'arm64'}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="truncate">
              {configuredProviders > 0 ? `已配 ${configuredProviders} 个模型 API` : '尚未配置云端 API'}
            </span>
            <button onClick={() => setView('llm')} className="text-[10.5px] text-accent hover:underline cursor-pointer">
              配置
            </button>
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-zinc-200/60 dark:border-zinc-800/80 text-[10.5px]">
            <span>本地库 {systemStatus?.dbSizeMb || '0.00 MB'}</span>
            <button
              onClick={() => setView('settings')}
              className="text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
            >
              备份
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}
