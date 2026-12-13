import React, { useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import { StatusBadge } from '../components/Badges'

export const VaultView: React.FC = () => {
  const { conversations, overview, vaultFilter, currentProjectId, setVaultFilter, openConvDrawer, showToast } =
    useAppStore()
  const [searchInput, setSearchInput] = useState(vaultFilter.search)

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await setVaultFilter({ search: searchInput })
  }

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 flex-wrap">
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 flex-1 min-w-[260px]">
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="SQLite FTS5 全文检索（支持中文词组 / 竞品词 / 回答正文）..."
            className="flex-1 h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-[12px] outline-none focus:border-accent"
          />
          <button type="submit" className="h-8 px-3 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px]">
            检索
          </button>
          {vaultFilter.search && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('')
                setVaultFilter({ search: '' })
              }}
              className="h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[11.5px]"
            >
              重置
            </button>
          )}
        </form>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={vaultFilter.platform}
            onChange={(e) => setVaultFilter({ platform: e.target.value })}
            className="h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[12px]"
          >
            <option value="all">全部平台</option>
            {(overview?.platforms || []).map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            value={vaultFilter.status}
            onChange={(e) => setVaultFilter({ status: e.target.value })}
            className="h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[12px]"
          >
            <option value="all">全部状态</option>
            <option value="recommended">已推荐</option>
            <option value="mentioned">仅提及</option>
            <option value="misidentified">品牌误判</option>
            <option value="missed">未提及</option>
            <option value="failed">采集失败 / 超时</option>
          </select>

          <button
            onClick={async () => {
              if (!currentProjectId) return
              const res = await window.geopulse.export.exportCsv(currentProjectId)
              if (res.ok) showToast(`CSV 明细已导出至 ${res.path}`, 'success')
            }}
            className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800"
          >
            导出 CSV
          </button>
        </div>
      </div>

      <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
        {conversations.length === 0 ? (
          <div className="py-14 text-center text-[12.5px] text-zinc-400">
            没有匹配的对话证据记录。若尚未采集，请发起巡检；若已设置筛选条件，请尝试重置条件。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-zinc-50 dark:bg-zinc-950/60 text-zinc-500 text-left">
                <tr>
                  <th className="py-2 px-3 font-medium">平台</th>
                  <th className="py-2 px-3 font-medium">阶段</th>
                  <th className="py-2 px-3 font-medium">提问文本</th>
                  <th className="py-2 px-3 font-medium">状态判读</th>
                  <th className="py-2 px-3 font-medium">竞品与引用数</th>
                  <th className="py-2 px-3 font-medium">采得时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {conversations.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => openConvDrawer(c.id)}
                    className="hover:bg-zinc-50 dark:hover:bg-zinc-950/50 cursor-pointer"
                  >
                    <td className="py-2.5 px-3 font-medium">{c.platform}</td>
                    <td className="py-2.5 px-3 text-zinc-500">{c.stage}</td>
                    <td className="py-2.5 px-3 max-w-[340px]">
                      <div className="font-medium text-zinc-900 dark:text-zinc-100 truncate">{c.promptText}</div>
                      <div className="text-[11px] text-zinc-400 truncate">
                        {c.answerMarkdown ? c.answerMarkdown.slice(0, 72) : c.errorCode || '—'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusBadge conv={c} />
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-zinc-500">
                      {c.competitorsFound?.length > 0 ? `竞品: ${c.competitorsFound.join('、')}` : '无竞品词'}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] font-mono text-zinc-400">
                      {new Date(c.capturedAt).toLocaleString('zh-CN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
