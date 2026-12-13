import React from 'react'
import { useAppStore } from '../store/useAppStore'
import { GapBadge } from '../components/Badges'

export const DiagnosisView: React.FC = () => {
  const {
    sourceGaps,
    entityMatrix,
    fanoutGaps,
    projects,
    currentProjectId,
    diagTab,
    diagSourcePlatform,
    setDiagTab,
    setDiagSourcePlatform,
    setView,
    setModalOpen,
    showToast
  } = useAppStore()
  const project = projects.find((p) => p.id === currentProjectId)

  const availablePlatforms = sourceGaps?.availablePlatforms || []
  const channels = sourceGaps?.channels || []
  const formats = sourceGaps?.formats || []
  const citationGaps = sourceGaps?.citationGaps || []

  const hasAnyData = channels.length > 0 || formats.length > 0 || citationGaps.length > 0 || fanoutGaps.length > 0

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'channels', label: `信源渠道与格式分布 (${channels.length})` },
            { id: 'gaps', label: `竞品占位引用缺口 (${citationGaps.length})` },
            { id: 'entity', label: '品牌心智与竞品维度矩阵' },
            { id: 'fanout', label: `检索改写断层 (${fanoutGaps.length})` }
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setDiagTab(tab.id as 'channels' | 'gaps' | 'entity' | 'fanout')}
              className={`h-8 px-3 rounded-lg text-[12px] transition-colors ${
                diagTab === tab.id
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11.5px] text-zinc-500">信源平台筛选</span>
          <select
            value={diagSourcePlatform}
            onChange={(e) => setDiagSourcePlatform(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[12px] outline-none"
          >
            <option value="ALL">全部平台</option>
            {availablePlatforms.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!hasAnyData && diagTab !== 'entity' ? (
        <div className="p-10 rounded-xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-2.5">
          <div className="text-[13.5px] font-semibold text-zinc-800 dark:text-zinc-200">
            暂无信源与检索改写诊断样本
          </div>
          <p className="text-[12px] text-zinc-500">
            请先发起真实平台巡检以采集 AI 引用的外部网页信源、内容格式与联网改写检索词。
          </p>
          <button
            onClick={() => setModalOpen('patrol', true)}
            className="h-8 px-3.5 rounded-lg bg-accent text-white text-[12px] font-medium"
          >
            ▶ 发起真实巡检
          </button>
        </div>
      ) : null}

      {diagTab === 'channels' && (channels.length > 0 || formats.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
              <h3 className="text-[13px] font-semibold">AI 引用渠道分布与我方占比</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="bg-zinc-50 dark:bg-zinc-950/60 text-zinc-500 text-left">
                  <tr>
                    <th className="py-2 px-3 font-medium">渠道类别</th>
                    <th className="py-2 px-3 font-medium">全部引用占比</th>
                    <th className="py-2 px-3 font-medium">我方品牌占比</th>
                    <th className="py-2 px-3 font-medium">缺口评估</th>
                    <th className="py-2 px-3 font-medium">推荐介质与洞察</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {channels.map((row) => (
                    <tr key={row.channel} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-950/40">
                      <td className="py-2.5 px-3 font-medium">{row.channel}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">{row.totalShare}%</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">{row.brandShare}%</td>
                      <td className="py-2.5 px-3">
                        <GapBadge level={row.gapLevel} />
                      </td>
                      <td className="py-2.5 px-3 text-zinc-500">{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
              <h3 className="text-[13px] font-semibold">内容载体格式偏好</h3>
            </div>
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {formats.map((f) => (
                <div key={f.format} className="p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold">{f.format}</span>
                    <GapBadge level={f.status} />
                  </div>
                  <div className="text-[11px] text-zinc-500 flex items-center gap-3 font-mono">
                    <span>AI 引用占比 {f.aiShare}%</span>
                    <span>我方出现 {f.myShare}%</span>
                  </div>
                  <div className="text-[11.5px] text-zinc-600 dark:text-zinc-300">{f.insight}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {diagTab === 'gaps' && citationGaps.length > 0 && (
        <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold">竞品已占位但缺失我方的可攻克信源清单</h3>
            <button onClick={() => setView('studio')} className="text-[11.5px] text-accent hover:underline">
              前往生成攻克任务与投放草稿 →
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-zinc-50 dark:bg-zinc-950/60 text-zinc-500 text-left">
                <tr>
                  <th className="py-2 px-3 font-medium">引用页面标题与 URL</th>
                  <th className="py-2 px-3 font-medium">域名</th>
                  <th className="py-2 px-3 font-medium">命中平台</th>
                  <th className="py-2 px-3 font-medium">在场竞品</th>
                  <th className="py-2 px-3 font-medium">我方状态</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {citationGaps.map((g, idx) => (
                  <tr key={`${g.url}-${idx}`} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-950/40">
                    <td className="py-2.5 px-3 max-w-[360px]">
                      <div className="font-medium truncate">{g.title}</div>
                      {g.url && (
                        <button
                          onClick={() => window.geopulse.app.openExternal(g.url)}
                          className="text-[11px] text-accent hover:underline truncate max-w-full block text-left"
                        >
                          {g.url}
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-500">{g.domain}</td>
                    <td className="py-2.5 px-3 text-[11px]">{g.platforms.join(' / ')}</td>
                    <td className="py-2.5 px-3 text-[11px] text-amber-700 dark:text-amber-300">
                      {g.competitorsPresent.length > 0 ? g.competitorsPresent.join('、') : '未显式出现竞品词'}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10.5px]">
                        {g.brandStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {diagTab === 'entity' && entityMatrix && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
              <div className="text-[12.5px] font-semibold text-emerald-700 dark:text-emerald-400 mb-2">
                AI 高频正向标签
              </div>
              {entityMatrix.positive.length === 0 ? (
                <div className="text-[12px] text-zinc-400">暂无提取到的正向实体标签（需完成巡检判读后汇总）</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {entityMatrix.positive.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[11.5px]"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
              <div className="text-[12.5px] font-semibold text-rose-700 dark:text-rose-400 mb-2">
                AI 负向 / 风险实体标签
              </div>
              {entityMatrix.negative.length === 0 ? (
                <div className="text-[12px] text-zinc-400">暂无提取到的负向标签</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {entityMatrix.negative.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-1 rounded-md bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-[11.5px]"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
              <h3 className="text-[13px] font-semibold">品牌与竞品实测表现对比矩阵</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="bg-zinc-50 dark:bg-zinc-950/60 text-zinc-500 text-left">
                  <tr>
                    <th className="py-2 px-3 font-medium">评估维度</th>
                    <th className="py-2 px-3 font-medium">{project?.name || '我方品牌'}（我方）</th>
                    <th className="py-2 px-3 font-medium">{entityMatrix.competitors[0] || '对标竞品 1'}</th>
                    <th className="py-2 px-3 font-medium">{entityMatrix.competitors[1] || '对标竞品 2'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {entityMatrix.table.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-950/40">
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className={`py-2.5 px-3 ${cIdx === 0 ? 'font-medium text-zinc-700 dark:text-zinc-300' : ''}`}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {diagTab === 'fanout' && fanoutGaps.length > 0 && (
        <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold">AI 内部搜索改写词（Fanout Queries）与召回断层</h3>
            <button
              onClick={() => {
                const txt = fanoutGaps.map((f) => f.internalQuery).join('\n')
                navigator.clipboard.writeText(txt)
                showToast(`已复制 ${fanoutGaps.length} 条 AI 内部检索改写词`, 'success')
              }}
              className="text-[11.5px] text-accent hover:underline"
            >
              复制全部改写词
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-zinc-50 dark:bg-zinc-950/60 text-zinc-500 text-left">
                <tr>
                  <th className="py-2 px-3 font-medium">平台</th>
                  <th className="py-2 px-3 font-medium">用户提问</th>
                  <th className="py-2 px-3 font-medium">AI 实际搜索改写词</th>
                  <th className="py-2 px-3 font-medium">召回品牌</th>
                  <th className="py-2 px-3 font-medium">断层诊断</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {fanoutGaps.map((f, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 px-3">{f.platform}</td>
                    <td className="py-2.5 px-3 max-w-[240px] truncate">{f.userPrompt}</td>
                    <td className="py-2.5 px-3 font-mono text-[11.5px] text-accent">{f.internalQuery}</td>
                    <td className="py-2.5 px-3">
                      {f.recalledBrand ? (
                        <span className="text-emerald-600">已召回</span>
                      ) : (
                        <span className="text-rose-600">未召回</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-zinc-500">{f.gap}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
