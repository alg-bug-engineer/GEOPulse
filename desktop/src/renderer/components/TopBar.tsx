import React from 'react'
import { useAppStore } from '../store/useAppStore'

export const TopBar: React.FC = () => {
  const {
    projects,
    deleteProject,
    currentProjectId,
    batches,
    accounts,
    patrolProgress,
    darkMode,
    setCurrentProject,
    setModalOpen,
    toggleDarkMode,
    setMobileMenuOpen,
    mobileMenuOpen
  } = useAppStore()

  const hasProject = projects.length > 0 && Boolean(currentProjectId)
  const latestBatch = batches[0]
  const cycleText = latestBatch
    ? `第 ${latestBatch.cycleNumber} 轮 · ${
        {running:'运行中',paused:'已暂停',queued:'排队中',partial:'部分完成',completed:'已完成',aborted:'已中止'}[latestBatch.status] || '历史记录'
      }`
    : hasProject
    ? '尚无采集记录'
    : '未建项目'

  const captchaAcc = accounts.find((a) => a.status === 'captcha_required')
  const hasCaptcha = Boolean(patrolProgress?.captchaAccountId || captchaAcc)
  const captchaLabel = patrolProgress?.captchaPlatform || captchaAcc?.platformLabel || '平台'

  return (
    <header className="app-drag h-[48px] shrink-0 bg-surface-light dark:bg-surface-dark border-b border-zinc-200 dark:border-zinc-800 pr-3 pl-[78px] flex items-center justify-between gap-2 z-30">
      {/* 左：移动端菜单 + 品牌标识 + 项目切换 */}
      <div className="app-no-drag flex items-center gap-2 min-w-0">
        <button
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="lg:hidden p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 cursor-pointer"
          aria-label="打开菜单"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>

        <div className="flex items-center gap-1.5 min-w-0">
          <div className="w-6 h-6 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 flex items-center justify-center font-mono text-[11px] font-bold shrink-0">
            B
          </div>
          {hasProject ? (
            <select
              value={currentProjectId}
              onChange={(e) => void setCurrentProject(e.target.value)}
              className="bg-zinc-100 dark:bg-zinc-800/90 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 border border-zinc-200/90 dark:border-zinc-700 rounded-md px-2 py-1 text-[12px] font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer max-w-[180px] truncate focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="px-2 py-1 text-[12px] font-semibold text-zinc-500">BrandCiteLab Desktop</span>
          )}
          <button
            onClick={() => setModalOpen('project', true, null)}
            title="新建品牌项目"
            className="px-1.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 text-[11px] text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            + 新建项目
          </button>
          {hasProject && <button type="button" onClick={() => void deleteProject(currentProjectId)}
            className="shrink-0 rounded px-1.5 py-1 text-[11px] text-zinc-500 hover:bg-rose-50 hover:text-rose-700">
            删除项目
          </button>}
          <span className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[10.5px] font-mono text-zinc-500 dark:text-zinc-400">
            {cycleText}
          </span>
        </div>
      </div>

      {/* 中：全局检索 */}
      <button
        disabled={!hasProject}
        onClick={() => setModalOpen('cmdk', true)}
        className="app-no-drag hidden md:flex items-center justify-between gap-3 w-full max-w-[290px] px-2.5 py-1 rounded-md bg-zinc-100/90 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 text-[12px] text-zinc-500 transition-colors cursor-pointer disabled:opacity-50"
      >
        <span className="flex items-center gap-2 truncate">
          <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
          </svg>
          <span className="truncate">搜索问题、回答原文或来源域名...</span>
        </span>
        <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 font-mono text-[10px] text-zinc-500 shrink-0">
          ⌘K
        </kbd>
      </button>

      {/* 右：验证提醒 + 导出报告 + 新建检测 + 主题 */}
      <div className="app-no-drag flex items-center gap-1.5 shrink-0">
        {hasCaptcha && (
          <button
            onClick={() => setModalOpen('captcha', true)}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11.5px] font-medium hover:bg-rose-100/80 transition-colors cursor-pointer"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse" />
            <span className="hidden sm:inline">{captchaLabel}待验证</span>
            <span className="sm:hidden">待验证</span>
          </button>
        )}

        <button
          disabled={!hasProject}
          onClick={() => setModalOpen('report', true)}
          className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium text-zinc-700 dark:text-zinc-200 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          导出报告
        </button>

        <button
          disabled={!hasProject}
          onClick={() => setModalOpen('patrol', true)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 text-[12px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 3l14 9-14 9V3z" />
          </svg>
          <span>新建检测</span>
        </button>

        <button
          onClick={toggleDarkMode}
          className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
          title="切换浅色 / 深色模式"
        >
          {darkMode ? (
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"
              />
            </svg>
          ) : (
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"
              />
            </svg>
          )}
        </button>
      </div>
    </header>
  )
}
