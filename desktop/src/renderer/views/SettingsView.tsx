import React, { useEffect, useState } from 'react'
import { AppUpdatePanel, type useAppUpdates } from '../components/AppUpdates'
import { useAppStore } from '../store/useAppStore'

export const SettingsView: React.FC<{updates: ReturnType<typeof useAppUpdates>}> = ({updates}) => {
  const {
    systemStatus,
    projects,
    currentProjectId,
    refreshGlobalMeta,
    setCurrentProject,
    refreshProjectData,
    setView,
    showToast
  } = useAppStore()

  const [defaultOrgName, setDefaultOrgName] = useState('')
  const [defaultHideWatermark, setDefaultHideWatermark] = useState(false)
  const [savingReport, setSavingReport] = useState(false)
  const [purgingLegacy, setPurgingLegacy] = useState(false)
  const [checking, setChecking] = useState(false)
  const rules = systemStatus?.adapterRules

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

  const handlePurgeLegacySeed = async () => {
    if (
      !window.confirm(
        '确认清理旧版示例项目与重复的「豆包-备用号 #2」？您自行新建的项目、已登录的主账号与已保存的 API Key 将完全保留。'
      )
    ) {
      return
    }
    setPurgingLegacy(true)
    try {
      const res = await window.geopulse.system.purgeLegacySeed()
      await refreshGlobalMeta()
      const nextId = useAppStore.getState().currentProjectId
      if (nextId) {
        await refreshProjectData(nextId)
      } else {
        useAppStore.setState({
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
      showToast(
        `已清理 ${res.removedProjects} 个旧示例项目及 ${res.removedAccounts} 个重复测试账号`,
        'success'
      )
    } catch (e: any) {
      showToast(e?.message || '清理旧测试数据失败', 'error')
    } finally {
      setPurgingLegacy(false)
    }
  }

  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-[17px] font-semibold tracking-tight">系统与本地数据</h1>
        <p className="text-[12px] text-zinc-500 mt-0.5">
          管理本机数据库、离线报告模板与采集规则。项目默认仅存本机。
          <button className="ml-2 text-accent" onClick={() => setView('cloud')}>管理云账号与项目同步 →</button>
        </p>
      </div>

      <AppUpdatePanel controls={updates} />

      {systemStatus?.hasLegacySeedData && (
        <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-[12px] text-amber-900 dark:text-amber-200 space-y-0.5">
            <div className="font-semibold">本机仍有旧版示例数据</div>
            <div>
              包含旧示例项目（舒途 / BrandCiteLab）或重复的「豆包-备用号 #2」。可一键清理，保留您已登录的主力账号与已配置的 API Key。
            </div>
          </div>
          <button
            disabled={purgingLegacy}
            onClick={() => void handlePurgeLegacySeed()}
            className="h-8 px-3.5 rounded-md bg-amber-700 hover:bg-amber-800 text-white text-[12px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
          >
            {purgingLegacy ? '清理中...' : '清理旧版示例数据'}
          </button>
        </div>
      )}

      {/* 运行环境与本机数据路径 */}
      <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-[13.5px] font-semibold">本机运行环境与数据存储</h2>
            <p className="text-[11px] text-zinc-500">
              问答、稿件和活动记录保存在本机，数据库及备份未整体加密。巡检、外部模型和搜索会向所选服务发送请求。请妥善保管备份和导出文件。
            </p>
          </div>
          <button
            onClick={() => window.geopulse.system.openDataDir()}
            className="h-8 px-3 rounded-md border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
          >
            在 Finder 中打开数据目录
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
          <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-1">
            <div className="text-zinc-500">应用版本与硬件架构</div>
            <div className="font-mono font-medium">
              v{systemStatus?.appVersion || '—'} · {systemStatus?.osDesc || '—'} ({systemStatus?.arch || 'arm64'})
            </div>
            <div className="text-[11px] text-zinc-500">设备名称：{systemStatus?.deviceName || '—'}</div>
          </div>
          <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">设备指纹</span>
              <button
                onClick={() => {
                  if (!systemStatus?.machineId) return
                  navigator.clipboard.writeText(systemStatus.machineId)
                  showToast('已复制设备指纹', 'success')
                }}
                className="text-[11px] text-accent hover:underline cursor-pointer"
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
      <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
        <h2 className="text-[13.5px] font-semibold">报告署名与水印</h2>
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
              <span>默认隐藏 BrandCiteLab 底部水印</span>
            </label>
            <button
              disabled={savingReport}
              onClick={handleSaveReportSettings}
              className="h-8 px-3.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
            >
              {savingReport ? '保存中...' : '保存默认设置'}
            </button>
          </div>
        </div>
      </div>

      {/* 平台采集适配器规则热更新 */}
      <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-[13.5px] font-semibold">平台采集规则</h2>
            <p className="text-[11px] text-zinc-500">
              登录且具备更新权限时，应用启动后会检查新规则。离线时沿用本机规则。更换规则只影响之后的巡检。
            </p>
          </div>
          <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-mono text-[11px]">
            v{systemStatus?.adapterRules.version || '—'} ·{' '}
            {rules?.source === 'remote' ? '签名已验证' : rules?.isCustom ? '手动导入' : '内置规则'}（
            {systemStatus?.adapterRules.platformCount || 0} 平台）
          </span>
        </div>
        <p className="text-zinc-500">{rules?.platforms?.map(p => p.name + ' ' + p.version).join('　')}</p>
        {rules?.message && <p role="status">{rules.message}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button className="h-8 px-3 rounded-md border dark:border-zinc-700" disabled={checking} onClick={async () => {
            setChecking(true)
            try { await window.geopulse.system.checkRules(); await refreshGlobalMeta() }
            catch { showToast('检查失败，已保留缓存版本','error') }
            finally { setChecking(false) }
          }}>{checking?'正在检查…':'检查规则更新'}</button>
          {rules?.previous && <button className="h-8 px-3 rounded-md border dark:border-zinc-700" onClick={async()=>{
            try {await window.geopulse.system.rollbackRules();await refreshGlobalMeta()}
            catch {showToast('回退未完成，请重新检查规则','error')}
          }}>回退至 {rules.previous}</button>}
          <button className="h-8 px-3 rounded-md border dark:border-zinc-700" onClick={async()=>{
            try{if(await window.geopulse.system.diagnostics())showToast('已导出版本、任务状态与错误数量，不含账号和原文','success')}
            catch {showToast('无法保存诊断文件，请检查磁盘空间与目录权限','error')}
          }}>导出脱敏诊断</button>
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
            className="h-8 px-3 rounded-md bg-accent text-white font-medium cursor-pointer"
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
              className="h-8 px-3 rounded-md border border-zinc-200 dark:border-zinc-700 cursor-pointer"
            >
              恢复内置规则
            </button>
          )}
        </div>
      </div>

      {/* 数据库与项目迁移维护 */}
      <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
        <h2 className="text-[13.5px] font-semibold">数据备份、项目包迁移与清理</h2>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={async () => {
              const res = await window.geopulse.export.backupDb()
              if (res.backupPath) showToast(`完整 SQLite 备份已保存至 ${res.backupPath}`, 'success')
            }}
            className="h-8 px-3 rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
          >
            备份完整数据库 (.sqlite)
          </button>
          <button
            onClick={async () => {
              try {
                const res = await window.geopulse.projects.importBundle()
                if (res.canceled) return
                if (res.ok && res.project?.id) {
                  await refreshGlobalMeta()
                  await setCurrentProject(res.project.id)
                  await refreshProjectData(res.project.id)
                  showToast(`已导入项目包「${res.project.name}」并切换激活`, 'success')
                }
              } catch (e: any) {
                showToast(e?.message || '导入项目包失败', 'error')
              }
            }}
            className="h-8 px-3 rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
          >
            导入项目 JSON 包
          </button>
          {currentProject && (
            <>
              <button
                onClick={async () => {
                  const res = await window.geopulse.projects.exportBundle(currentProject.id)
                  if (res.ok && res.filePath) {
                    showToast(`已导出「${currentProject.name}」项目包至 ${res.filePath}`, 'success')
                  }
                }}
                className="h-8 px-3 rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                导出当前项目 JSON 包
              </button>
              <button
                onClick={() => setView('brand')}
                className="h-8 px-3 rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                品牌与竞品
              </button>
            </>
          )}
        </div>

        {currentProject && (
          <p className="text-xs leading-5 text-zinc-500">
            项目 JSON 包含历史回答原文、引用和人工复核备注。请妥善保管，分享前先核对内容。
          </p>
        )}
        {currentProject && (
          <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11.5px] text-zinc-500">
              当前项目危险操作（不可撤销）：{currentProject.name}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  if (
                    !window.confirm(
                      `确认清空「${currentProject.name}」的所有历史批次、对话、信源、项目调用记录与优化任务？（当前巡检将中止，项目定义、提示词库与未来的定时计划将保留）`
                    )
                  ) {
                    return
                  }
                  await window.geopulse.projects.clearHistory(currentProject.id)
                  if (useAppStore.getState().patrolProgress?.projectId === currentProject.id) {
                    useAppStore.setState({patrolProgress:null,patrolLogs:[],captchaModalOpen:false})
                  }
                  await refreshProjectData(currentProject.id)
                  showToast('已清空当前项目历史监测记录', 'info')
                }}
                className="h-8 px-3 rounded-md border border-amber-300 text-amber-700 dark:text-amber-300 text-[11.5px] cursor-pointer"
              >
                清空当前项目历史记录
              </button>
              <button
                onClick={async () => {
                  await useAppStore.getState().deleteProject(currentProject.id)
                }}
                className="h-8 px-3 rounded-md border border-rose-300 text-rose-600 text-[11.5px] cursor-pointer"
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
