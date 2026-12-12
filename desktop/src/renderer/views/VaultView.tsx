import React from 'react'
import { useAppStore } from '../store/useAppStore'
import { StatusBadge } from '../components/Badges'

export const VaultView: React.FC = () => {
  const {
    currentProjectId,
    overview,
    conversations,
    vaultFilter,
    setVaultFilter,
    openConvDrawer,
    showToast
  } = useAppStore()

  const platforms = overview?.platforms || ['豆包', 'DeepSeek', '元宝', 'Kimi', 'ChatGPT']

  const handleExportCsv = async () => {
    try {
      const res = await window.geopulse.export.exportCsv(currentProjectId)
      if (res.ok && res.filePath) {
        showToast(`已导出 CSV：${res.filePath.split('/').pop()}`, 'success')
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出失败', 'error')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">全平台问答记录</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            本地 SQLite FTS5 全文存储，完整保留原始回答、引用来源链接与人工复核标记。
          </p>
        </div>
        <button
          onClick={() => void handleExportCsv()}
          className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px] font-medium cursor-pointer"
        >
          导出 CSV
        </button>
      </div>

      <div className="p-3 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-2 text-[12px]">
        <input
          type="text"
          value={vaultFilter.search}
          onChange={(e) => void setVaultFilter({ search: e.target.value })}
          placeholder="搜索提问、回答正文或引用域名..."
          className="flex-1 min-w-[200px] rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5 focus:outline-none"
        />
        <select
          value={vaultFilter.platform}
          onChange={(e) => void setVaultFilter({ platform: e.target.value })}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2 py-1.5"
        >
          <option value="ALL">全部平台</option>
          {platforms.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <select
          value={vaultFilter.status}
          onChange={(e) => void setVaultFilter({ status: e.target.value })}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2 py-1.5"
        >
          <option value="ALL">全部结果状态</option>
          <option value="recommended">已推荐</option>
          <option value="mentioned">已提及</option>
          <option value="misidentified">品牌误判</option>
          <option value="missed">未提及</option>
        </select>
        <button
          onClick={() => void setVaultFilter({ search: '', platform: 'ALL', status: 'ALL' })}
          className="px-2.5 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
        >
          重置
        </button>
      </div>

      <div className="rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
        <table className="w-full text-left border-collapse text-[12px]">
          <thead>
            <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60">
              <th className="py-2.5 px-3 font-medium">平台 / 阶段</th>
              <th className="py-2.5 px-3 font-medium">测试问题与摘要</th>
              <th className="py-2.5 px-3 font-medium">判读结果</th>
              <th className="py-2.5 px-3 font-medium">引用来源</th>
              <th className="py-2.5 px-3 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {conversations.length ? (
              conversations.map((c) => {
                const citedCount = (c.citations || []).filter((x) => x.citeType === 'cited').length
                return (
                  <tr key={c.id} className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-medium">{c.platform}</div>
                      <div className="text-[11px] text-zinc-400">
                        {c.stage} · {c.capturedAt.slice(5, 16).replace('T', ' ')}
                      </div>
                    </td>
                    <td className="py-3 px-3 max-w-[380px]">
                      <button
                        onClick={() => void openConvDrawer(c.id)}
                        className="text-left font-medium hover:text-accent cursor-pointer line-clamp-1"
                      >
                        {c.promptText}
                      </button>
                      <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                        {c.lossReason || '表现良好，本品牌获直接推荐'}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge conv={c} />
                        <span className="text-[10px] text-zinc-400">
                          {c.humanAudited ? '已人工复核' : 'AI 自动判读'}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap font-mono text-[11.5px]">{citedCount} 条外链</td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <button
                        onClick={() => void openConvDrawer(c.id)}
                        className="px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[11.5px] cursor-pointer"
                      >
                        查看与复核
                      </button>
                    </td>
                  </tr>
                )
              })
            ) : (
              <tr>
                <td colSpan={5} className="py-8 text-center text-zinc-400">
                  当前筛选条件下暂无问答记录
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
