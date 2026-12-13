import React from 'react'
import { useAppStore } from '../store/useAppStore'
import { StatusBadge } from '../components/Badges'
import { TrendChart } from '../components/TrendChart'

const formatDelta = (pp: number | null) => {
  if (pp === null || Number.isNaN(pp)) return { text: '首轮基准', cls: 'text-zinc-400' }
  if (pp > 0) return { text: `较上轮 +${pp.toFixed(1)}pp`, cls: 'text-emerald-600 dark:text-emerald-400' }
  if (pp < 0) return { text: `较上轮 ${pp.toFixed(1)}pp`, cls: 'text-rose-600 dark:text-rose-400' }
  return { text: '较上轮持平', cls: 'text-zinc-500' }
}

export const OverviewView: React.FC = () => {
  const {
    overview,
    projects,
    currentProjectId,
    conversations,
    batches,
    prompts,
    trendMetric,
    setTrendMetric,
    openConvDrawer,
    setModalOpen,
    setView
  } = useAppStore()

  const project = projects.find((p) => p.id === currentProjectId)
  if (!project || !overview) {
    return <div className="py-16 text-center text-[13px] text-zinc-400">暂无项目数据</div>
  }

  const { metrics, deltas, topCompetitorStats, headlineSummary, trends } = overview
  const compName = project.topCompetitor || project.competitors?.[0] || '对标竞品'

  const brandSeries =
    trendMetric === 'recommend'
      ? trends.recommend.brand
      : trendMetric === 'mention'
        ? trends.mention.brand
        : trends.cite.brand
  const compSeries =
    trendMetric === 'recommend'
      ? trends.recommend.comp
      : trendMetric === 'mention'
        ? trends.mention.comp
        : trends.cite.comp

  const problemConvs = conversations
    .filter((c) => c.status === 'success' && (!c.recommended || c.misidentified))
    .slice(0, 8)

  const kpis = [
    {
      label: '推荐可见率（前三强推荐）',
      val: metrics.total > 0 ? `${metrics.recommendRate}%` : '—',
      sub:
        metrics.total > 0
          ? `${metrics.recommendedCount} / ${metrics.total} 条有效回答 · 头号竞品 ${topCompetitorStats.recommend}%`
          : '尚无有效采集样本',
      delta: formatDelta(deltas.recommendPp)
    },
    {
      label: '品牌提及率',
      val: metrics.total > 0 ? `${metrics.mentionRate}%` : '—',
      sub:
        metrics.total > 0
          ? `${metrics.mentionedCount} / ${metrics.total} 条有效回答 · 头号竞品 ${topCompetitorStats.mention}%`
          : '尚无有效采集样本',
      delta: formatDelta(deltas.mentionPp)
    },
    {
      label: '品牌信源引用率',
      val: metrics.total > 0 ? `${metrics.citeRate}%` : '—',
      sub:
        metrics.total > 0
          ? `${metrics.citedCount} 条含我方正文/官网信源 · 头号竞品 ${topCompetitorStats.cite}%`
          : '尚无有效采集样本',
      delta: formatDelta(deltas.citePp)
    },
    {
      label: '品牌误判率 / 失分题数',
      val: metrics.total > 0 ? `${metrics.misidRate}%` : '—',
      sub:
        metrics.total > 0
          ? `误判 ${metrics.misidCount} 条 · 未入前三共 ${metrics.lossCount} 题`
          : '等待首轮采集判读',
      delta:
        metrics.failedCount > 0
          ? { text: `含 ${metrics.failedCount} 条采集异常`, cls: 'text-amber-600 dark:text-amber-400' }
          : { text: `已测 ${batches.length} 轮批次`, cls: 'text-zinc-500' }
    }
  ]

  return (
    <div className="space-y-4">
      {/* 顶部核心判断条 */}
      <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">{project.name}</span>
            {project.roleBadge && (
              <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-[11px]">
                {project.roleBadge}
              </span>
            )}
            <span className="text-[11px] text-zinc-500">
              对标竞品：{project.competitors.length > 0 ? project.competitors.join('、') : '未配置（可在编辑项目中添加）'}
            </span>
          </div>
          <p className="mt-1.5 text-[12.5px] text-zinc-600 dark:text-zinc-300">{headlineSummary}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {prompts.length === 0 ? (
            <button
              onClick={() => setView('prompts')}
              className="h-8 px-3.5 rounded-lg bg-accent text-white text-[12px] font-medium"
            >
              前往配置提示词 ({prompts.length})
            </button>
          ) : (
            <button
              onClick={() => setModalOpen('patrol', true)}
              className="h-8 px-3.5 rounded-lg bg-accent text-white text-[12px] font-medium"
            >
              ▶ 发起真实巡检
            </button>
          )}
          <button
            onClick={() => setModalOpen('report', true)}
            className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800"
          >
            导出 HTML 报告
          </button>
        </div>
      </div>

      {/* 4 KPI 卡片 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map((k, idx) => (
          <div
            key={idx}
            className="p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] text-zinc-500">{k.label}</span>
              <span className={`text-[10.5px] font-medium ${k.delta.cls}`}>{k.delta.text}</span>
            </div>
            <div className="mt-1.5 text-[24px] font-semibold tracking-tight tabular-nums text-zinc-900 dark:text-zinc-100">
              {k.val}
            </div>
            <div className="mt-1 text-[11px] text-zinc-500 truncate">{k.sub}</div>
          </div>
        ))}
      </div>

      {metrics.total === 0 ? (
        <div className="p-8 rounded-xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-3">
          <div className="text-[14px] font-semibold text-zinc-800 dark:text-zinc-200">
            该项目尚无巡检采集数据
          </div>
          <p className="text-[12px] text-zinc-500 max-w-lg mx-auto">
            请先在「提示词库」添加或导入测试问题（当前 {prompts.length} 条），并在「平台与账号」登录至少一个 AI 平台后点击「发起真实巡检」，系统将自动汇总可见率、引用率与竞品对比曲线。
          </p>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              onClick={() => setView('prompts')}
              className="h-8 px-3.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800"
            >
              管理提示词 ({prompts.length})
            </button>
            <button
              onClick={() => setView('platforms')}
              className="h-8 px-3.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800"
            >
              配置 AI 平台账号
            </button>
            <button
              onClick={() => setModalOpen('patrol', true)}
              className="h-8 px-3.5 rounded-lg bg-accent text-white text-[12px] font-medium"
            >
              ▶ 发起真实巡检
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* 真实多轮趋势对比 */}
          <div className="lg:col-span-7 p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
              <div>
                <h2 className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                  真实巡检轮次趋势对比（{project.name} vs {compName}）
                </h2>
                <p className="text-[11px] text-zinc-500">基于本机已落库历史批次逐轮计算，不插值、不伪造趋势</p>
              </div>
              <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-700 p-0.5 text-[11px]">
                {[
                  { id: 'recommend', label: '推荐率' },
                  { id: 'mention', label: '提及率' },
                  { id: 'cite', label: '引用率' }
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setTrendMetric(tab.id as 'recommend' | 'mention' | 'cite')}
                    className={`px-2.5 py-1 rounded-md ${
                      trendMetric === tab.id
                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium'
                        : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {trends.labels.length >= 2 ? (
              <>
                <TrendChart labels={trends.labels} brandSeries={brandSeries} compSeries={compSeries} />
                <div className="mt-2 flex items-center gap-4 text-[11px] text-zinc-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-0.5 bg-[#0969DA] inline-block" /> {project.name}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-0.5 bg-amber-500 inline-block" /> {compName}
                  </span>
                </div>
              </>
            ) : (
              <div className="h-[168px] flex flex-col items-center justify-center rounded-lg bg-zinc-50 dark:bg-zinc-950/60 border border-dashed border-zinc-200 dark:border-zinc-800 px-4 text-center">
                <div className="text-[12.5px] font-medium text-zinc-700 dark:text-zinc-300">
                  当前共 {trends.labels.length} 轮巡检记录（首轮基准已建立）
                </div>
                <p className="mt-1 text-[11.5px] text-zinc-500">
                  完成第 2 轮及后续复测巡检后，系统将在此绘制我方品牌与头号竞品的真实多轮变化曲线。
                </p>
              </div>
            )}
          </div>

          {/* 重点失分与误判问题清单 */}
          <div className="lg:col-span-5 p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">待优化失分题（未推荐 / 误判）</h2>
                <p className="text-[11px] text-zinc-500">点击任意条目打开原文与信源证据抽屉</p>
              </div>
              <button onClick={() => setView('vault')} className="text-[11.5px] text-accent hover:underline">
                全部证据 →
              </button>
            </div>

            {problemConvs.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-8 text-[12px] text-emerald-600 dark:text-emerald-400">
                当前有效样本全部已推荐且无品牌误判
              </div>
            ) : (
              <div className="space-y-1.5 overflow-y-auto max-h-[220px]">
                {problemConvs.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => openConvDrawer(c.id)}
                    className="w-full p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-accent/60 hover:bg-zinc-50 dark:hover:bg-zinc-950/50 text-left flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {c.promptText}
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500 flex items-center gap-2">
                        <span>{c.platform}</span>
                        <span>· {c.stage}</span>
                        {c.lossReason && <span className="truncate">· {c.lossReason}</span>}
                      </div>
                    </div>
                    <StatusBadge conv={c} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
