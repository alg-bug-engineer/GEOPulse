import { useTablePage } from '../components/TablePage'
import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import { StatusBadge } from '../components/Badges'

export const VaultView: React.FC = () => {
  const { deleteConv, conversations, overview, vaultFilter, currentProjectId, setVaultFilter, openConvDrawer, showToast } =
    useAppStore()
  const records = useTablePage(conversations, JSON.stringify([currentProjectId, vaultFilter]))
  const [searchInput, setSearchInput] = useState(vaultFilter.search)

  useEffect(() => {
    setSearchInput(vaultFilter.search)
  }, [vaultFilter.search])

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await setVaultFilter({ search: searchInput })
  }

  const m = overview?.metrics
  const quickFilters = [
    { id: 'ALL', label: '全部结果', count: m ? m.total + m.failedCount : null },
    { id: 'recommended', label: '已推荐', count: m?.recommendedCount ?? null },
    { id: 'mentioned', label: '已提及', count: m?.mentionedCount ?? null },
    { id: 'misidentified', label: '品牌误判', count: m?.misidCount ?? null },
    { id: 'missed', label: '未提及', count: m ? Math.max(0, m.total - m.mentionedCount - m.misidCount) : null },
    ...(m?.monitoring.ambiguous ? [{id:'legacy',label:'旧题位待核对',count:m.monitoring.ambiguous}] : []),
    { id: 'pending', label:'待复核', count:m?.monitoring.pending ?? null },
    { id: 'failed', label: '采集异常', count: m?.failedCount ?? null }
  ]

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
          onClick={async () => {
            if (!currentProjectId) return
            const res = await window.geopulse.export.exportCsv(currentProjectId)
            if (res.ok && res.filePath) {
              showToast(`CSV 明细已导出至 ${res.filePath}`, 'success')
            }
          }}
          className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium cursor-pointer"
        >
          导出 CSV 明细
        </button>
      </div>

      {/* 快捷状态统计 Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {quickFilters.map((qf) => {
          const active = vaultFilter.status.toUpperCase() === qf.id.toUpperCase()
          return (
            <button
              key={qf.id}
              onClick={() => void setVaultFilter({ status: qf.id })}
              className={`px-2.5 py-1 rounded-md text-[11.5px] border transition-colors cursor-pointer ${
                active
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100 font-medium'
                  : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300'
              }`}
            >
              {qf.label}
              {qf.count !== null ? ` (${qf.count})` : ''}
            </button>
          )
        })}
      </div>

      {/* 搜索与下拉筛选栏 */}
      <div className="p-3 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-2 text-[12px]">
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 flex-1 min-w-[220px]">
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜索提问、回答正文或引用域名（支持 FTS5 中文全文检索）..."
            className="flex-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1.5 focus:outline-none focus:border-accent"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
          >
            检索
          </button>
        </form>

        <select
          value={vaultFilter.platform}
          onChange={(e) => void setVaultFilter({ platform: e.target.value })}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2 py-1.5"
        >
          <option value="ALL">全部平台</option>
          {(overview?.platforms || []).map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        <select
          value={vaultFilter.status}
          onChange={(e) => void setVaultFilter({ status: e.target.value })}
          className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2 py-1.5"
        >
          <option value="ALL">全部结果状态</option>
          <option value="legacy">旧题位待核对</option>
          <option value="pending">待复核</option>
          <option value="natural">未点名提及</option>
          <option value="blind_recommended">未点名推荐</option>
          <option value="confused">点名后错认</option>
          <option value="recommended">已推荐</option>
          <option value="mentioned">已提及</option>
          <option value="misidentified">品牌误判</option>
          <option value="missed">未提及</option>
          <option value="failed">采集失败 / 超时</option>
        </select>

        <button
          onClick={() => {
            setSearchInput('')
            void setVaultFilter({ search: '', platform: 'ALL', status: 'ALL' })
          }}
          className="px-2.5 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
        >
          重置
        </button>
      </div>

      {/* 问答表格 */}
      <div ref={records.scroll} className="rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 max-h-[max(200px,calc(100vh-365px))] overflow-auto overscroll-contain">
        <table className="w-full text-left border-collapse text-[12px]">
          <thead className="sticky top-0 z-10 bg-white dark:bg-zinc-900">
            <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/60">
              <th className="py-2.5 px-3 font-medium">平台 / 阶段</th>
              <th className="py-2.5 px-3 font-medium">测试问题与摘要</th>
              <th className="py-2.5 px-3 font-medium">判读结果</th>
              <th className="py-2.5 px-3 font-medium">引用与竞品</th>
              <th className="py-2.5 px-3 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {conversations.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-12 text-center text-zinc-400">
                  当前筛选条件下暂无问答记录。若尚未采集，请发起巡检；或点击「重置」清除筛选条件。
                </td>
              </tr>
            ) : (
              records.rows.map((c) => (
                <tr key={c.id} className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                  <td className="py-3 px-3 whitespace-nowrap">
                    <div className="font-medium">{c.platform}</div>
                    <div className="text-[11px] text-zinc-400">
                      {c.stage} · {new Date(c.capturedAt).toLocaleString('zh-CN')}
                    </div>
                  </td>
                  <td className="py-3 px-3 max-w-[380px]">
                    <button
                      onClick={() => openConvDrawer(c.id)}
                      className="text-left font-medium hover:text-accent cursor-pointer line-clamp-1"
                    >
                      {c.promptText}
                    </button>
                    <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                      {c.status !== 'success'
                        ? c.errorCode || '采集异常'
                        : c.lossReason ||
                          (c.recommended ? '表现良好，本品牌获直接推荐' : c.answerMarkdown.slice(0, 68))}
                    </div>
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge conv={c} />
                      <span className="text-[10px] text-zinc-400">
                        {c.humanAudited ? '已人工复核' : c.needsReview ? '待复核' : c.status !== 'success' ? '采集状态' : c.assessmentSource==='model' ? '模型判读' : c.assessmentSource==='legacy' ? '历史判读' : '本地规则'}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap text-[11.5px]">
                    {c.platformKey==='doubao' && <div>{c.searchSummary || (c.fanoutQueries.length ? c.fanoutQueries.length+' 个检索词' : '未获取检索明细')}</div>}
                    <div className="font-mono">引用 {c.citations?.filter(x => x.citeType === 'cited').length || 0} · 仅检索 {c.citations?.filter(x => x.citeType === 'retrieved_only').length || 0}</div>
                    <div className="text-[10.5px] text-zinc-400 truncate max-w-[140px]">
                      {c.competitorsFound?.length ? `竞品: ${c.competitorsFound.join('、')}` : '无竞品词'}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">
                    <button
                      onClick={() => openConvDrawer(c.id)}
                      className="px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-[11.5px] cursor-pointer"
                    >
                      查看与复核
                    </button>
                    <button className="ml-2 text-rose-600 hover:underline" onClick={async e => {
                      e.stopPropagation()
                      if (!window.confirm(`删除「${c.platform}」的这条回答和引用？删除后无法恢复。\n${c.promptText}`)) return
                      try { await deleteConv(c.id) } catch { showToast('删除失败，请重试', 'error') }
                    }}>删除</button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
          {records.footer}
    </div>
  )
}
