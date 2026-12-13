import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

export const SettingsView: React.FC = () => {
  const {
    systemStatus,
    projects,
    currentProjectId,
    refreshGlobalMeta,
    setCurrentProject,
    refreshProjectData,
    setModalOpen,
    showToast
  } = useAppStore()

  const [defaultOrgName, setDefaultOrgName] = useState('')
  const [defaultHideWatermark, setDefaultHideWatermark] = useState(false)
  const [savingReport, setSavingReport] = useState(false)

  const currentProject = projects.find((p) => p.id === currentProjectId) || null

  useEffect(() => {
    if (systemStatus) {
      setDefaultOrgName(systemStatus.reportSettings.defaultOrgName || '')
      setDefaultHideWatermark(Boolean(systemStatus.reportSettings.defaultHideWatermark))
    }
  }, [systemStatus])

  const handleSaveReportSettings = async () => {
    setSavingReport(true)
    try {
      await window.geopulse.system.saveReportSettings({
        defaultOrgName: defaultOrgName.trim(),
        defaultHideWatermark
      })
      await refreshGlobalMeta()
      showToast('报告默认白标配置已保存', 'success')
    } finally {
      setSavingReport(false)
    }
  }

  return (
    <div className="max-w-4xl space-y-4">
      {/* 运行环境与本机数据路径 */}
      <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-[13.5px] font-semibold">本机运行环境与数据存储</h2>
            <p className="text-[11px] text-zinc-500">买断制纯本地版：数据 100% 落盘在本机 SQLite WAL 数据库，不上传云端</p>
          </div>
          <button
            onClick={() => window.geopulse.system.openDataDir()}
            className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800"
          >
            在 Finder 中打开数据目录
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
          <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-1">
            <div className="text-zinc-500">应用版本与硬件架构</div>
            <div className="font-mono font-medium">
              v{systemStatus?.appVersion || '—'} · {systemStatus?.osDesc || '—'} ({systemStatus?.arch || 'arm64'})
            </div>
            <div className="text-[11px] text-zinc-500">设备名称：{systemStatus?.deviceName || '—'}</div>
          </div>
          <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">硬件设备指纹</span>
              <button
                onClick={() => {
                  if (!systemStatus?.machineId) return
                  navigator.clipboard.writeText(systemStatus.machineId)
                  showToast('已复制设备指纹', 'success')
                }}
                className="text-[11px] text-accent hover:underline"
              >
                复制
              </button>
            </div>
            <div className="font-mono text-[11.5px] truncate">{systemStatus?.machineId || '—'}</div>
            <div className="text-[11px] text-zinc-500 font-mono truncate">
              SQLite: {systemStatus?.dbSizeMb || '0.00'} MB · {systemStatus?.dbPath || '—'}
            </div>
          </div>
        </div>
      </div>

      {/* 报告白标默认配置 */}
      <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
        <h2 className="text-[13.5px] font-semibold">报告白标全局默认设置</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">默认署名机构 / 团队名称</label>
            <input
              value={defaultOrgName}
              onChange={(e) => setDefaultOrgName(e.target.value)}
              placeholder="导出 HTML 报告时默认预填此团队名"
              className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={defaultHideWatermark}
                onChange={(e) => setDefaultHideWatermark(e.target.checked)}
              />
              <span>默认隐藏 GEOPulse 底部水印</span>
            </label>
            <button
              disabled={savingReport}
              onClick={handleSaveReportSettings}
              className="h-8 px-3.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium"
            >
              {savingReport ? '保存中...' : '保存默认设置'}
            </button>
          </div>
        </div>
      </div>

      {/* 平台采集适配器规则热更新 */}
      <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-[13.5px] font-semibold">平台页面选择器与拦截规则包</h2>
            <p className="text-[11px] text-zinc-500">
              当豆包 / DeepSeek / 元宝 / Kimi 网页前端改版时，可直接导入更新后的规则 JSON，无需等待全量客户端发版
            </p>
          </div>
          <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-mono text-[11px]">
            v{systemStatus?.adapterRules.version || '—'} ·{' '}
            {systemStatus?.adapterRules.isCustom ? '自定义规则' : '内置规则'}（
            {systemStatus?.adapterRules.platformCount || 0} 平台）
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              try {
                const res = await window.geopulse.system.importAdapterRules()
                if (res.canceled) return
                await refreshGlobalMeta()
                showToast(`已加载自定义适配器规则 v${res.meta?.version || ''}`, 'success')
              } catch (e: any) {
                showToast(e?.message || '导入规则 JSON 失败', 'error')
              }
            }}
            className="h-8 px-3 rounded-lg bg-accent text-white font-medium"
          >
            导入自定义规则 JSON
          </button>
          {systemStatus?.adapterRules.isCustom && (
            <button
              onClick={async () => {
                await window.geopulse.system.resetAdapterRules()
                await refreshGlobalMeta()
                showToast('已恢复随客户端打包的内置默认规则', 'info')
              }}
              className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700"
            >
              恢复内置规则
            </button>
          )}
        </div>
      </div>

      {/* 数据库与项目迁移维护 */}
      <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
        <h2 className="text-[13.5px] font-semibold">数据备份、项目包迁移与清理</h2>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={async () => {
              const res = await window.geopulse.export.backupDb()
              if (res.ok) showToast(`完整 SQLite 备份已保存至 ${res.path}`, 'success')
            }}
            className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800"
          >
            全量备份数据库 (.sqlite)
          </button>
          <button
            onClick={async () => {
              try {
                const res = await window.geopulse.projects.importBundle()
                if (res.canceled) return
                if (res.ok && res.projectId) {
                  await refreshGlobalMeta()
                  await setCurrentProject(res.projectId)
                  await refreshProjectData(res.projectId)
                  showToast('项目备份包已导入并切换激活', 'success')
                }
              } catch (e: any) {
                showToast(e?.message || '导入项目包失败', 'error')
              }
            }}
            className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800"
          >
            导入项目 JSON 包
          </button>
          {currentProject && (
            <>
              <button
                onClick={async () => {
                  const res = await window.geopulse.projects.exportBundle(currentProject.id)
                  if (res.ok) showToast(`已导出「${currentProject.name}」完整项目包`, 'success')
                }}
                className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800"
              >
                导出当前项目 JSON 包
              </button>
              <button
                onClick={() => setModalOpen('project', true, currentProject)}
                className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800"
              >
                编辑当前项目配置
              </button>
            </>
          )}
        </div>

        {currentProject && (
          <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11.5px] text-zinc-500">当前项目危险操作（不可撤销）：{currentProject.name}</span>
            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  if (
                    !window.confirm(
                      `确认清空「${currentProject.name}」的所有历史批次、对话、信源与优化任务？（项目定义与提示词库将保留）`
                    )
                  ) {
                    return
                  }
                  await window.geopulse.projects.clearHistory(currentProject.id)
                  await refreshProjectData(currentProject.id)
                  showToast('已清空当前项目历史监测记录', 'info')
                }}
                className="h-8 px-3 rounded-lg border border-amber-300 text-amber-700 dark:text-amber-300 text-[11.5px]"
              >
                清空当前项目历史记录
              </button>
              <button
                onClick={async () => {
                  if (
                    !window.confirm(
                      `确认永久删除项目「${currentProject.name}」及旗下全部提示词与采集证据？此操作不可恢复。`
                    )
                  ) {
                    return
                  }
                  await window.geopulse.projects.delete(currentProject.id)
                  await refreshGlobalMeta()
                  const next = useAppStore.getState().projects[0]
                  if (next) {
                    await setCurrentProject(next.id)
                  } else {
                    useAppStore.setState({
                      currentProjectId: '',
                      overview: null,
                      sourceGaps: null,
                      entityMatrix: null,
                      fanoutGaps: [],
                      workItems: [],
                      prompts: [],
                      conversations: [],
                      batches: []
                    })
                  }
                  showToast('当前项目已永久删除', 'info')
                }}
                className="h-8 px-3 rounded-lg border border-rose-300 text-rose-600 text-[11.5px]"
              >
                永久删除当前项目
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
