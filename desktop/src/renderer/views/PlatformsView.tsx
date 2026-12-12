import React, { useState } from 'react'
import { useAppStore } from '../store/useAppStore'

export const PlatformsView: React.FC = () => {
  const { accounts, setModalOpen, refreshGlobalMeta, showToast } = useAppStore()
  const [checking, setChecking] = useState(false)

  const handleBatchCheck = async () => {
    setChecking(true)
    try {
      const updated = await window.geopulse.accounts.checkSessions()
      await refreshGlobalMeta()
      const ready = updated.filter((a) => a.status === 'ready').length
      showToast(`登录态检测完成（${ready}/${updated.length} 在线就绪）`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '体检失败', 'error')
    } finally {
      setChecking(false)
    }
  }

  const handleOpenLogin = async (accountId: string, name: string) => {
    await window.geopulse.accounts.openLoginWindow(accountId)
    showToast(`已打开 ${name} 独立登录窗口，关闭后将自动核验状态`, 'info')
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">平台账号与独立沙箱</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            每个账号分配独立会话存储区与网络配置，避免多号串线与上下文历史污染。
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setModalOpen('account', true)}
            className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px] font-medium cursor-pointer"
          >
            + 新增沙箱账号
          </button>
          <button
            disabled={checking}
            onClick={() => void handleBatchCheck()}
            className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer disabled:opacity-50"
          >
            {checking ? '体检中...' : '批量体检登录态'}
          </button>
        </div>
      </div>

      <div className="rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
        <table className="w-full text-left border-collapse text-[12px]">
          <thead>
            <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60">
              <th className="py-2.5 px-3 font-medium">平台 / 账号名称</th>
              <th className="py-2.5 px-3 font-medium">隔离会话分区</th>
              <th className="py-2.5 px-3 font-medium">网络与节奏</th>
              <th className="py-2.5 px-3 font-medium">采集完整率</th>
              <th className="py-2.5 px-3 font-medium">当前状态</th>
              <th className="py-2.5 px-3 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {accounts.map((a) => (
              <tr key={a.id}>
                <td className="py-3 px-3">
                  <div className="font-medium">{a.displayName}</div>
                  <div className="text-[11px] text-zinc-400">{a.platformLabel}</div>
                </td>
                <td className="py-3 px-3 font-mono text-[11px] text-zinc-500">{a.partitionId}</td>
                <td className="py-3 px-3 text-[11.5px] text-zinc-600 dark:text-zinc-400">
                  {a.proxyUrl || '本机直连'} · 间隔 {Math.round(a.minDelayMs / 1000)}–{Math.round(a.maxDelayMs / 1000)}s
                </td>
                <td className="py-3 px-3 font-mono">{a.sseRate}</td>
                <td className="py-3 px-3 whitespace-nowrap">
                  {a.status === 'ready' ? (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-medium">
                      在线就绪
                    </span>
                  ) : a.status === 'captcha_required' ? (
                    <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-[10.5px] font-medium">
                      待安全验证
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 text-[10.5px] font-medium">
                      待登录确认
                    </span>
                  )}
                </td>
                <td className="py-3 px-3 text-right whitespace-nowrap">
                  {a.status === 'captcha_required' ? (
                    <button
                      onClick={() => setModalOpen('captcha', true)}
                      className="px-2.5 py-1 rounded bg-rose-600 text-white text-[11px] font-medium cursor-pointer"
                    >
                      前往验证
                    </button>
                  ) : (
                    <button
                      onClick={() => void handleOpenLogin(a.id, a.displayName)}
                      className="px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 text-[11px] cursor-pointer"
                    >
                      打开会话窗
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
