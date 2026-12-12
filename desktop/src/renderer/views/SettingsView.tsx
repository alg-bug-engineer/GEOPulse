import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

export const SettingsView: React.FC = () => {
  const { licenseStatus, currentProjectId, refreshGlobalMeta, showToast } = useAppStore()
  const [keyInput, setKeyInput] = useState(licenseStatus?.key || '')

  useEffect(() => {
    if (licenseStatus?.key) setKeyInput(licenseStatus.key)
  }, [licenseStatus?.key])

  if (!licenseStatus) return null

  const blocked = licenseStatus.verifyStatus === 'blocked_piracy'

  const handleToggleSim = async () => {
    const next = await window.geopulse.license.togglePiracySim()
    await refreshGlobalMeta()
    showToast(
      next.verifyStatus === 'blocked_piracy'
        ? '已触发异机校验拦截：核心功能已暂停'
        : '已恢复正常授权状态',
      next.verifyStatus === 'blocked_piracy' ? 'error' : 'success'
    )
  }

  const handleActivate = async () => {
    try {
      await window.geopulse.license.activate(keyInput)
      await refreshGlobalMeta()
      showToast('授权码已激活并绑定至当前 Mac 设备', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '激活失败', 'warning')
    }
  }

  const handleUnbind = async (deviceId: string) => {
    try {
      await window.geopulse.license.unbindDevice(deviceId)
      await refreshGlobalMeta()
      showToast('设备已解绑，名额已释放', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '解绑失败', 'error')
    }
  }

  const handleBackupDb = async () => {
    const res = await window.geopulse.export.backupDb()
    if (res.ok) showToast('已创建本地 SQLite 数据库快照备份', 'success')
  }

  const handleExportBundle = async () => {
    const res = await window.geopulse.projects.exportBundle(currentProjectId)
    if (res.ok) showToast('已导出项目数据包', 'success')
  }

  const handleImportBundle = async () => {
    try {
      const res = await window.geopulse.projects.importBundle()
      if (res.ok) {
        await refreshGlobalMeta()
        showToast('已导入项目数据包', 'success')
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败', 'error')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">授权绑定与本地数据安全</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            基于 Apple Silicon <code className="font-mono">IOPlatformUUID</code> 硬件指纹绑定本地买断授权，全部问答资产 100% 存储在本地 SQLite。
          </p>
        </div>
        <button
          onClick={() => void handleToggleSim()}
          className={`px-3 py-1.5 rounded-md border text-[12px] font-medium cursor-pointer ${
            blocked
              ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
              : 'border-rose-300 bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
          }`}
        >
          {blocked ? '恢复正常授权状态' : '测试异机分发校验拦截'}
        </button>
      </div>

      {blocked && (
        <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-[12px] space-y-1">
          <div className="font-semibold">授权校验异常：当前设备硬件指纹与离线证书不匹配</div>
          <p>
            检测到软件处于未授权校验状态。批量采集、初稿生成与白标导出功能已暂停，历史本地数据仍可只读查阅。请在下方输入有效授权码或恢复状态。
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-semibold">当前买断授权信息</h2>
            <span
              className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                blocked
                  ? 'bg-rose-100 text-rose-700'
                  : 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {blocked ? '校验未通过' : '永久可用 · 有效'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-[11.5px]">
            <div>
              <div className="text-zinc-400">授权版本</div>
              <div className="font-medium mt-0.5">{licenseStatus.tier}</div>
            </div>
            <div>
              <div className="text-zinc-400">规则热更新有效期</div>
              <div className="font-mono mt-0.5">{licenseStatus.updatesUntil}（到期软件仍永久可用）</div>
            </div>
            <div>
              <div className="text-zinc-400">当前运行系统</div>
              <div className="mt-0.5">{licenseStatus.currentOs}</div>
            </div>
            <div>
              <div className="text-zinc-400">本机硬件指纹</div>
              <div className="font-mono mt-0.5">{licenseStatus.machineId}</div>
            </div>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              className="flex-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5 font-mono text-[12px]"
            />
            <button
              onClick={() => void handleActivate()}
              className="px-3.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
            >
              激活 / 刷新证书
            </button>
          </div>
        </div>

        <div className="xl:col-span-6 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-semibold">
              已绑定设备席位（{licenseStatus.devices.length} / {licenseStatus.maxDevices} 台）
            </h2>
            <span className="text-[11px] text-zinc-500">支持自助解绑换机</span>
          </div>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {licenseStatus.devices.map((d) => (
              <div key={d.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium flex items-center gap-1.5">
                    {d.name}
                    {d.isCurrent && (
                      <span className="px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-[10px]">本机</span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-400">
                    {d.os} · {d.machineId} · 绑定于 {d.boundAt}
                  </div>
                </div>
                {d.isCurrent ? (
                  <span className="text-[11px] text-zinc-400">当前使用中</span>
                ) : (
                  <button
                    onClick={() => void handleUnbind(d.id)}
                    className="px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-rose-50 hover:text-rose-700 text-[11px] cursor-pointer"
                  >
                    解绑释放
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 text-[11.5px] text-zinc-500 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-[11px]">本地库：{licenseStatus.dbPath}</span>
              <span className="shrink-0 font-mono">{licenseStatus.dbSizeMb}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => void handleBackupDb()}
                className="px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-accent cursor-pointer"
              >
                立即备份数据库
              </button>
              <button
                onClick={() => void handleExportBundle()}
                className="px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                导出项目包
              </button>
              <button
                onClick={() => void handleImportBundle()}
                className="px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                导入项目包
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
