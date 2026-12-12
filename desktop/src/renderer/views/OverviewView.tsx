import React from 'react'
import { useAppStore } from '../store/useAppStore'
import { StatusBadge } from '../components/Badges'
import { TrendChart } from '../components/TrendChart'

export const OverviewView: React.FC = () => {
  const {
    projects,
    currentProjectId,
    overview,
    sourceGaps,
    conversations,
    trendMetric,
    setTrendMetric,
    setView,
    setDiagTab,
    setVaultFilter,
    openConvDrawer,
    setModalOpen
  } = useAppStore()

  const proj = projects.find((p) => p.id === currentProjectId)
  if (!proj || !overview) return null

  const m = overview.metrics
  const channels = sourceGaps?.channels || []
  const trendSeries = overview.trends[trendMetric] || overview.trends.recommend
  const lossList = conversations.filter((c) => !c.recommended || c.misidentified)

  const drillToVault = async (status: string) => {
    await setVaultFilter({ search: '', platform: 'ALL', status })
    setView('vault')
  }

  return (
    <div className="space-y-4">
      {/* 顶部标题与操作 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[17px] font-semibold tracking-tight">{proj.name} · 品牌表现概览</h1>
            <span className="px-2 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-[11px] text-zinc-600 dark:text-zinc-400">
              {proj.roleBadge}
            </span>
            <button
              onClick={() => setModalOpen('project', true, proj)}
              className="text-[11px] text-accent hover:underline cursor-pointer"
            >
              编辑项目
            </button>
          </div>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            对照核心竞品「{proj.topCompetitor || '行业头部'}」，追踪主流 AI 平台推荐位、引用来源与内容覆盖短板。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setView('diagnosis')}
            className="px-2.5 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium cursor-pointer"
          >
            查看来源缺口
          </button>
          <button
            onClick={() => setView('studio')}
            className="px-2.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 text-[12px] font-medium cursor-pointer"
          >
            生成优化参考稿
          </button>
        </div>
      </div>

      {/* 诊断摘要条 */}
      <div className="p-3.5 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-1.5 py-0.5 rounded bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[10.5px] font-semibold">
              本轮检测结论
            </span>
            <span className="text-[11px] font-mono text-zinc-400">
              样本量 {m.total} 题 · 覆盖 {overview.platforms.length} 个平台
            </span>
          </div>
          <p className="text-[12.5px] leading-relaxed text-zinc-700 dark:text-zinc-300">{overview.headlineSummary}</p>
        </div>
        <button
          onClick={() => setView('studio')}
          className="shrink-0 text-[12px] text-accent font-medium hover:underline cursor-pointer"
        >
          查看 P0 优化方案 →
        </button>
      </div>

      {/* 四维核心指标卡 */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <button
          onClick={() => void drillToVault('mentioned')}
          className="text-left p-3.5 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
            <span>自然提及率</span>
            <span className="font-mono text-[10.5px]">
              {m.mentionedCount}/{m.total}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-[24px] font-semibold tabular-nums tracking-tight">{m.mentionRate}</span>
            <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-mono">稳定上升</span>
          </div>
          <div className="mt-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500">
            <span>竞品 {proj.topCompetitor || '基准'}</span>
            <span className="font-mono text-zinc-700 dark:text-zinc-300">{overview.topCompetitorStats.mention}</span>
          </div>
        </button>

        <button
          onClick={() => void drillToVault('recommended')}
          className="text-left p-3.5 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
            <span>实际推荐率</span>
            <span className="font-mono text-[10.5px]">
              {m.recommendedCount}/{m.total}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-[24px] font-semibold tabular-nums tracking-tight text-accent">{m.recommendRate}</span>
            <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-mono">核心指标</span>
          </div>
          <div className="mt-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500">
            <span>竞品 {proj.topCompetitor || '基准'}</span>
            <span className="font-mono text-zinc-700 dark:text-zinc-300">{overview.topCompetitorStats.recommend}</span>
          </div>
        </button>

        <button
          onClick={() => void drillToVault('misidentified')}
          className="text-left p-3.5 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 hover:border-rose-400 dark:hover:border-rose-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
            <span>品牌误判率</span>
            <span className="font-mono text-[10.5px]">
              {m.misidCount}/{m.total}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-[24px] font-semibold tabular-nums tracking-tight ${
                m.misidCount ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600'
              }`}
            >
              {m.misidRate}
            </span>
            <span className={`text-[11px] ${m.misidCount ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600'}`}>
              {m.misidCount ? '需实体消歧' : '正常'}
            </span>
          </div>
          <div className="mt-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500">
            <span>主要混淆实体</span>
            <span className="truncate max-w-[110px] text-zinc-700 dark:text-zinc-300">
              {proj.misAliases[0] || '无'}
            </span>
          </div>
        </button>

        <button
          onClick={() => void drillToVault('ALL')}
          className="text-left p-3.5 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
            <span>品牌信源引用率</span>
            <span className="font-mono text-[10.5px]">
              {m.citedCount}/{m.total}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-[24px] font-semibold tabular-nums tracking-tight">{m.citeRate}</span>
            <span className="text-[11px] text-zinc-500 font-mono">含官网/第三方</span>
          </div>
          <div className="mt-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500">
            <span>竞品 {proj.topCompetitor || '基准'}</span>
            <span className="font-mono text-zinc-700 dark:text-zinc-300">{overview.topCompetitorStats.cite}</span>
          </div>
        </button>
      </div>

      {/* 趋势图 + 平台阶段矩阵 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <h2 className="text-[13px] font-semibold">
                多周期表现趋势（本品牌 vs {proj.topCompetitor || '竞品'}）
              </h2>
              <p className="text-[11px] text-zinc-500">蓝线为本品牌，灰虚线为头号竞品参照基准</p>
            </div>
            <div className="inline-flex rounded-md border border-zinc-200 dark:border-zinc-700 p-0.5 text-[11px]">
              {[
                ['recommend', '推荐率'],
                ['mention', '提及率'],
                ['cite', '引用率']
              ].map(([k, l]) => (
                <button
                  key={k}
                  onClick={() => setTrendMetric(k as 'recommend' | 'mention' | 'cite')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    trendMetric === k
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium'
                      : 'text-zinc-500'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          <TrendChart
            labels={overview.trends.labels}
            brandSeries={trendSeries.brand}
            compSeries={trendSeries.comp}
          />
        </div>

        <div className="xl:col-span-6 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h2 className="text-[13px] font-semibold">平台 × 购买阶段覆盖矩阵</h2>
              <p className="text-[11px] text-zinc-500">点击任意单元格查看该题完整问答原文与引用依据</p>
            </div>
          </div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="text-[11px] text-zinc-500">
                <th className="px-3 py-1.5 font-medium">平台</th>
                {overview.stages.map((st) => (
                  <th key={st} className="px-2 py-1.5 text-center font-medium">
                    {st}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {overview.platforms.map((plat) => (
                <tr key={plat}>
                  <td className="px-3 py-2 text-[12px] font-medium border-t border-zinc-100 dark:border-zinc-800 whitespace-nowrap">
                    {plat}
                  </td>
                  {overview.stages.map((st) => {
                    const hit = conversations.find((c) => c.platform === plat && c.stage === st)
                    if (!hit) {
                      return (
                        <td
                          key={st}
                          className="px-2 py-2 text-center text-[11px] text-zinc-400 border-t border-zinc-100 dark:border-zinc-800"
                        >
                          —
                        </td>
                      )
                    }
                    let cls = 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                    let lbl = '未提及'
                    if (hit.misidentified) {
                      cls = 'bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                      lbl = '误判'
                    } else if (hit.recommended) {
                      cls = 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                      lbl = `推荐 #${hit.recommendRank || 1}`
                    } else if (hit.mentioned) {
                      cls = 'bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                      lbl = '仅提及'
                    }
                    return (
                      <td key={st} className="px-1.5 py-1.5 text-center border-t border-zinc-100 dark:border-zinc-800">
                        <button
                          onClick={() => void openConvDrawer(hit.id)}
                          className={`w-full py-1 px-1.5 rounded text-[11px] font-medium cursor-pointer hover:opacity-85 ${cls}`}
                        >
                          {lbl}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 引用渠道覆盖摘要 + 重点失分问题 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-[13px] font-semibold">回答引用来源渠道分布</h2>
              <p className="text-[11px] text-zinc-500">深色为 AI 总引用占比，蓝色为我方内容覆盖度</p>
            </div>
            <button
              onClick={() => {
                setDiagTab('channels')
                setView('diagnosis')
              }}
              className="text-[11.5px] text-accent hover:underline cursor-pointer"
            >
              完整分析 →
            </button>
          </div>
          <div className="space-y-2.5">
            {channels.slice(0, 5).map((ch) => (
              <div key={ch.channel} className="space-y-1">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="font-medium text-zinc-800 dark:text-zinc-200">{ch.channel}</span>
                  <span className="flex items-center gap-2 font-mono text-[11px] text-zinc-500">
                    <span>AI引用 {ch.totalShare}%</span>
                    <span>·</span>
                    <span className={ch.brandShare === 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-accent'}>
                      我方 {ch.brandShare}%
                    </span>
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden flex">
                  <div className="h-full bg-zinc-400 dark:bg-zinc-600" style={{ width: `${ch.totalShare}%` }} />
                </div>
                <div className="h-1 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full ${ch.brandShare === 0 ? 'bg-rose-500' : 'bg-accent'}`}
                    style={{ width: `${Math.max(ch.brandShare, 2)}%` }}
                  />
                </div>
              </div>
            ))}
            {channels.length === 0 && <div className="text-[12px] text-zinc-400 py-4">暂无外部引用来源数据</div>}
          </div>
        </div>

        <div className="xl:col-span-7 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-[13px] font-semibold">待优化失分问题（{lossList.length} 题）</h2>
              <p className="text-[11px] text-zinc-500">优先处理“品牌误判”及“高商业意图未获推荐”问题</p>
            </div>
            <button
              onClick={() => setView('vault')}
              className="text-[11.5px] text-accent hover:underline cursor-pointer"
            >
              全部问答记录 →
            </button>
          </div>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {lossList.map((c) => (
              <div key={c.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[10.5px] font-medium">
                      {c.platform}
                    </span>
                    <span className="text-[11px] text-zinc-400">{c.stage}</span>
                    <StatusBadge conv={c} />
                  </div>
                  <button
                    onClick={() => void openConvDrawer(c.id)}
                    className="text-left text-[12.5px] font-medium text-zinc-900 dark:text-zinc-100 hover:text-accent cursor-pointer line-clamp-1"
                  >
                    {c.promptText}
                  </button>
                  <p className="text-[11.5px] text-zinc-500">{c.lossReason}</p>
                </div>
                <button
                  onClick={() => void openConvDrawer(c.id)}
                  className="shrink-0 px-2 py-1 rounded border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[11px] cursor-pointer"
                >
                  查看原文
                </button>
              </div>
            ))}
            {lossList.length === 0 && <div className="text-[12px] text-zinc-400 py-6 text-center">当前所有测试问题均已获正面推荐</div>}
          </div>
        </div>
      </div>
    </div>
  )
}
