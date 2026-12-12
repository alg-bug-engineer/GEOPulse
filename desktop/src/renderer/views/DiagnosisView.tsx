import React from 'react'
import { useAppStore } from '../store/useAppStore'
import { GapBadge } from '../components/Badges'

export const DiagnosisView: React.FC = () => {
  const {
    projects,
    currentProjectId,
    diagTab,
    diagSourcePlatform,
    sourceGaps,
    entityMatrix,
    fanoutGaps,
    setDiagTab,
    setDiagSourcePlatform,
    setView
  } = useAppStore()

  const proj = projects.find((p) => p.id === currentProjectId)
  if (!proj || !sourceGaps) return null

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[17px] font-semibold tracking-tight">差距与来源分析</h1>
        <p className="text-[12px] text-zinc-500 mt-0.5">
          从外部引用渠道、内容形态、实体认知与检索改写词四个维度定位表现短板。
        </p>
      </div>

      <div className="border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap gap-5 text-[12.5px]">
        {[
          ['channels', '来源渠道与内容形态'],
          ['gaps', `高权重信源缺口 (${sourceGaps.citationGaps.length})`],
          ['entity', '实体认知与竞品对比'],
          ['fanout', '内部检索词分析']
        ].map(([k, l]) => (
          <button
            key={k}
            onClick={() => setDiagTab(k as 'channels' | 'gaps' | 'entity' | 'fanout')}
            className={`pb-2 border-b-2 transition-colors cursor-pointer ${
              diagTab === k
                ? 'border-zinc-900 dark:border-zinc-100 text-zinc-900 dark:text-zinc-100 font-semibold'
                : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            {l}
          </button>
        ))}
      </div>

      {diagTab === 'channels' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-7 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[13px] font-semibold">引用来源渠道分布与覆盖短板</h2>
                <p className="text-[11px] text-zinc-500">按平台查看 AI 回答实际采信的外部站点结构及我方覆盖比例</p>
              </div>
              <div className="inline-flex rounded-md border border-zinc-200 dark:border-zinc-700 p-0.5 text-[11px]">
                {sourceGaps.availablePlatforms.map((pk) => (
                  <button
                    key={pk}
                    onClick={() => void setDiagSourcePlatform(pk)}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      diagSourcePlatform === pk
                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium'
                        : 'text-zinc-500'
                    }`}
                  >
                    {pk === 'ALL' ? '全部平台' : pk}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                    <th className="py-2 pr-2 font-medium">来源渠道</th>
                    <th className="py-2 px-2 font-medium">偏好形态</th>
                    <th className="py-2 px-2 text-right font-medium">AI 引用占比</th>
                    <th className="py-2 px-2 text-right font-medium">我方覆盖</th>
                    <th className="py-2 pl-2 text-right font-medium">状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {sourceGaps.channels.map((ch) => (
                    <tr key={ch.channel}>
                      <td className="py-2.5 pr-2">
                        <div className="font-medium text-zinc-900 dark:text-zinc-100">{ch.channel}</div>
                        <div className="text-[11px] text-zinc-500 mt-0.5">{ch.note}</div>
                      </td>
                      <td className="py-2.5 px-2 text-[11.5px] text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                        {ch.formatHint}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums">{ch.totalShare}%</td>
                      <td
                        className={`py-2.5 px-2 text-right font-mono tabular-nums ${
                          ch.brandShare === 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-accent'
                        }`}
                      >
                        {ch.brandShare}%
                      </td>
                      <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                        <GapBadge level={ch.gapLevel} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="xl:col-span-5 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3">
            <div>
              <h2 className="text-[13px] font-semibold">内容形态占比（图文 vs 短视频 vs 社区）</h2>
              <p className="text-[11px] text-zinc-500">对比平台采信内容形式与我方现有内容的匹配度</p>
            </div>
            <div className="space-y-3">
              {sourceGaps.formats.map((f) => (
                <div
                  key={f.format}
                  className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold">{f.format}</span>
                    <GapBadge level={f.status} />
                  </div>
                  <div className="text-[11px] text-zinc-500">{f.examples}</div>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-mono">
                    <div>
                      AI 引用占比：<strong className="text-zinc-900 dark:text-zinc-100">{f.aiShare}%</strong>
                    </div>
                    <div>
                      我方内容占比：
                      <strong className={f.myShare === 0 ? 'text-rose-600 dark:text-rose-400' : 'text-accent'}>
                        {f.myShare}%
                      </strong>
                    </div>
                  </div>
                  <p className="text-[11.5px] text-zinc-600 dark:text-zinc-400 pt-1 border-t border-zinc-200/60 dark:border-zinc-800">
                    {f.insight}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {diagTab === 'gaps' && (
        <div className="p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[13px] font-semibold">高权重竞品引用页面清单（信源缺口）</h2>
              <p className="text-[11px] text-zinc-500">以下页面被 AI 平台直接引用推荐竞品，但尚未包含本品牌信息或存在品牌误判</p>
            </div>
            <button
              onClick={() => setView('studio')}
              className="px-2.5 py-1 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[11.5px] font-medium cursor-pointer"
            >
              前往生成对位参考稿
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                  <th className="py-2 pr-3 font-medium">引用页面与域名</th>
                  <th className="py-2 px-2 font-medium">采信平台</th>
                  <th className="py-2 px-2 font-medium">已覆盖竞品</th>
                  <th className="py-2 px-2 font-medium">我方状态</th>
                  <th className="py-2 pl-2 font-medium">缺口类型</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {sourceGaps.citationGaps.map((g) => (
                  <tr key={g.url}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-zinc-900 dark:text-zinc-100">{g.title}</div>
                      <button
                        onClick={() => void window.geopulse.app.openExternal(g.url)}
                        className="text-left text-[11px] font-mono text-accent mt-0.5 hover:underline cursor-pointer"
                      >
                        {g.domain} · {g.url}
                      </button>
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      {g.platforms.map((p) => (
                        <span key={p} className="px-1.5 py-0.5 mr-1 rounded bg-zinc-100 dark:bg-zinc-800 text-[10.5px]">
                          {p}
                        </span>
                      ))}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                      {g.competitorsPresent.join('、') || '—'}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-[10.5px] font-medium">
                        {g.brandStatus}
                      </span>
                    </td>
                    <td className="py-2.5 pl-2 whitespace-nowrap text-[11.5px] text-zinc-600 dark:text-zinc-400">
                      {g.gapType}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {diagTab === 'entity' && entityMatrix && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-5 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3">
            <h2 className="text-[13px] font-semibold">AI 实体认知标签画像</h2>
            <div>
              <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mb-1.5">已建立的正向认知</div>
              <div className="flex flex-wrap gap-1.5">
                {entityMatrix.positive.map((t) => (
                  <span
                    key={t}
                    className="px-2 py-1 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11.5px]"
                  >
                    {t}
                  </span>
                ))}
                {entityMatrix.positive.length === 0 && <span className="text-[11.5px] text-zinc-400">暂无正向标签</span>}
              </div>
            </div>
            <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800">
              <div className="text-[11px] font-medium text-rose-700 dark:text-rose-400 mb-1.5">待纠正的负向/混淆认知</div>
              <div className="flex flex-wrap gap-1.5">
                {entityMatrix.negative.map((t) => (
                  <span
                    key={t}
                    className="px-2 py-1 rounded bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-[11.5px]"
                  >
                    {t}
                  </span>
                ))}
                {entityMatrix.negative.length === 0 && <span className="text-[11.5px] text-zinc-400">暂无负向标签</span>}
              </div>
            </div>
          </div>

          <div className="xl:col-span-7 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
            <h2 className="text-[13px] font-semibold mb-3">核心维度竞品感知对比</h2>
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                  <th className="py-2 pr-2 font-medium">评估维度</th>
                  <th className="py-2 px-2 font-medium text-accent">{proj.name}</th>
                  <th className="py-2 px-2 font-medium">{proj.competitors[0] || '竞品A'}</th>
                  <th className="py-2 pl-2 font-medium">{proj.competitors[1] || '竞品B'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {entityMatrix.table.map((r, i) => (
                  <tr key={i}>
                    <td className="py-2.5 pr-2 font-medium">{r[0]}</td>
                    <td className="py-2.5 px-2 text-zinc-800 dark:text-zinc-200">{r[1]}</td>
                    <td className="py-2.5 px-2 text-zinc-500">{r[2]}</td>
                    <td className="py-2.5 pl-2 text-zinc-500">{r[3]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {diagTab === 'fanout' && (
        <div className="p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3">
          <div>
            <h2 className="text-[13px] font-semibold">平台内部检索改写词分析</h2>
            <p className="text-[11px] text-zinc-500">展示模型在联网回答前自动拆解的底层搜索词及本品牌召回承接情况</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                  <th className="py-2 pr-2 font-medium">平台</th>
                  <th className="py-2 px-2 font-medium">原始测试问题</th>
                  <th className="py-2 px-2 font-medium">模型内部检索词</th>
                  <th className="py-2 px-2 font-medium">召回 / 引用</th>
                  <th className="py-2 pl-2 font-medium">承接短板</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {fanoutGaps.map((q, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 pr-2 whitespace-nowrap font-medium">{q.platform}</td>
                    <td className="py-2.5 px-2 text-zinc-700 dark:text-zinc-300 max-w-[220px]">{q.userPrompt}</td>
                    <td className="py-2.5 px-2">
                      <code className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-mono text-[11px]">
                        {q.internalQuery}
                      </code>
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap text-[11px]">
                      <span className={q.recalledBrand ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}>
                        {q.recalledBrand ? '已召回' : '未召回'}
                      </span>{' '}
                      /{' '}
                      <span className={q.citedBrand ? 'text-emerald-700 dark:text-emerald-400' : 'text-zinc-500'}>
                        {q.citedBrand ? '已引用' : '未引用'}
                      </span>
                    </td>
                    <td className="py-2.5 pl-2 text-[11.5px] text-zinc-600 dark:text-zinc-400">{q.gap}</td>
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
