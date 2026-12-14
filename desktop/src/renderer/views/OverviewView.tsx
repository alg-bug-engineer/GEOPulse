import { Brief } from './Brief'
import React from 'react'
import { useAppStore } from '../store/useAppStore'
import { StatusBadge } from '../components/Badges'
import { TrendChart } from '../components/TrendChart'

const sample = (count:number,total:number) => total ? count+'/'+total : '暂无样本'

const formatDelta = (pp: number | null) => {
  if (pp === null || Number.isNaN(pp)) return { text: '首轮基准', cls: 'text-zinc-400' }
  if (pp > 0) return { text: `+${pp.toFixed(1)}pp`, cls: 'text-emerald-700 dark:text-emerald-400 font-mono' }
  if (pp < 0) return { text: `${pp.toFixed(1)}pp`, cls: 'text-rose-600 dark:text-rose-400 font-mono' }
  return { text: '0.0pp', cls: 'text-zinc-500 font-mono' }
}

export const OverviewView: React.FC = () => {
  const {
    overview,
    sourceGaps,
    projects,
    currentProjectId,
    conversations,
    prompts,
    trendMetric,
    setTrendMetric,
    setDiagTab,
    setVaultFilter,
    openConvDrawer,
    setModalOpen,
    setView
  } = useAppStore()

  const [selection, select] = React.useState<string[] | null>(null)
  const project = projects.find((p) => p.id === currentProjectId)
  if (!project || !overview) {
    return <div className="py-16 text-center text-[13px] text-zinc-400">暂无项目数据</div>
  }

  const { metrics, deltas, comparisons, headlineSummary, trends, platforms, stages } = overview
  const counts = metrics.monitoring
  const selected = selection===null ? comparisons.slice(0,1) :
    selection.flatMap(name=>comparisons.filter(c=>c.name===name))
  const compName = selected[0]?.name || ''
  const topCompetitorStats = selected[0]?.stats
  const colors = ['#d97706','#0d9488','#9333ea','#db2777','#64748b']
  const lines = selected.map((c,i)=>({name:c.name,values:c.series[trendMetric],color:colors[i] || 'hsl('+i*137.5+' 65% 47%)'}))
  const channels = sourceGaps?.channels || []

  const brandSeries =
    trendMetric === 'recommend'
      ? trends.recommend.brand
      : trendMetric === 'mention'
        ? trends.mention.brand
        : trends.cite.brand
  const problemConvs = conversations.filter((c) => c.status === 'success' && (!c.recommended || c.misidentified))

  const drillToVault = (status: string) => {
    setView('vault')
    void setVaultFilter({ status, platform: 'ALL', search: '' })
  }

  const mentionDelta = formatDelta(deltas.mentionPp)
  const recommendDelta = formatDelta(deltas.recommendPp)

  return (
    <div className="space-y-4 max-w-[1440px] mx-auto">
      {/* 顶部标题与操作 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-[17px] font-semibold tracking-tight">{project.name} · 品牌表现概览</h1>
            {project.roleBadge && (
              <span className="px-2 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-[11px] text-zinc-600 dark:text-zinc-400">
                {project.roleBadge}
              </span>
            )}
          </div>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            {compName
              ? `对照核心竞品「${compName}」，追踪主流 AI 平台推荐位、引用来源与内容覆盖短板。`
              : '当前仅查看本品牌。可从下方选择竞品，或在「品牌与竞品」添加。'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setDiagTab('channels')
              setView('diagnosis')
            }}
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

      <Brief key={currentProjectId}/>
      <section className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3.5 space-y-3 text-xs">
        <div className="flex items-center flex-wrap gap-2">
          <b>对比品牌</b>
          <select aria-label="切换对比品牌" className="rounded-md bg-transparent border dark:border-zinc-700 px-2 py-1.5 max-w-52" value={compName} onChange={e=>select(e.target.value?[e.target.value]:[])}>
            <option value="">只看本品牌</option>
            {comparisons.map((c,i)=><option key={c.name} value={c.name}>{c.name}{i===0?'（默认）':''}</option>)}
          </select>
          {comparisons.length>1&&<button className="text-blue-600 dark:text-blue-400" onClick={()=>select(selected.length===comparisons.length?[compName]:comparisons.map(c=>c.name))}>{selected.length===comparisons.length?'仅看当前对比':'对比全部'}</button>}
          <button className="ml-auto text-blue-600 dark:text-blue-400 font-medium" onClick={()=>setView('brand')}>编辑品牌 · 添加竞品 →</button>
        </div>
        {compName&&<div className="max-h-56 overflow-auto"><table className="text-right w-full tabular-nums">
          <thead className="sticky top-0 bg-white dark:bg-zinc-900 text-zinc-500"><tr><th className="text-left py-1">勾选加入趋势图</th><th>提及率</th><th>推荐率</th><th>引用率</th></tr></thead>
          <tbody>
            <tr className="font-semibold bg-blue-50/60 dark:bg-blue-950/40"><td className="text-left py-2 px-1.5 break-all">{project.name} · 本品牌</td><td>{metrics.mentionRate}</td><td>{metrics.recommendRate}</td><td>{metrics.citeRate}</td></tr>
            {comparisons.map(c=>{
              const active=lines.find(l=>l.name===c.name)
              return <tr key={c.name} className="border-t border-zinc-200 dark:border-zinc-800">
                <td className="text-left py-2 px-1.5"><label className="flex items-center gap-2 cursor-pointer break-all"><input type="checkbox" checked={!!active} style={{accentColor:active?.color}} onChange={()=>select(active?selected.filter(x=>x.name!==c.name).map(x=>x.name):[...selected.map(x=>x.name),c.name])}/>{c.name}{compName===c.name&&<span className="text-zinc-500">· 当前对比</span>}</label></td>
                <td>{c.stats.mention}</td><td>{c.stats.recommend}</td><td>{c.stats.cite}</td>
              </tr>
            })}
          </tbody>
        </table></div>}
        {compName&&<p className="text-zinc-500">卡片展示当前对比，勾选多个品牌可查看多条趋势。竞品根据已有标注、回答正文和引用标题估算，推荐由规则判读。切换仅在当前页面生效，导出报告使用默认竞品。</p>}
      </section>
      {overview.latestSummary && <section className="rounded-lg border border-zinc-200 bg-white p-3.5 text-[13px] font-semibold leading-6 dark:border-zinc-800 dark:bg-zinc-900">
        {overview.latestSummary}
        <p className="font-normal text-xs text-zinc-500 mt-1">未点名指问题未包含本品牌、别名或官网域名。提及与推荐排除点名题和视频专项，错认只看点名题，引用按全部有效回答统计。</p>
      </section>}
      {/* 诊断摘要条 */}
      <div className="p-3.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-1.5 py-0.5 rounded bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[10.5px] font-semibold">
              检测结论
            </span>
            <span className="text-[11px] font-mono text-zinc-400">
              历史有效样本 {counts.ambiguous ? `${metrics.total} 条` : sample(metrics.total,counts.planned)} · 覆盖 {platforms.length} 个平台
              {counts.ambiguous > 0 && <button className="ml-2 text-accent" onClick={()=>drillToVault('legacy')}>旧题位待核对 {counts.ambiguous} 条</button>}
              {metrics.failedCount > 0 ? ` · 含 ${metrics.failedCount} 条采集异常` : ''}
            </span>
          </div>
          <p className="text-[12.5px] leading-relaxed text-zinc-700 dark:text-zinc-300">{headlineSummary}</p>
          <p className="text-xs leading-5 text-zinc-500">
            完全未点名时提及 {sample(counts.neutralMentions,counts.neutral)} · 官网直接引用 {sample(counts.official,counts.total)} · 仅检索命中官网 {counts.retrievedOfficial} 条
            <br/>超时 {counts.timeouts} · 仅进度 {counts.progress} · 登录或验证阻断 {counts.blocked} · 提交待确认 {counts.uncertain} · 未执行 {counts.unexecuted}
            <br/>人工确认推荐 {sample(counts.confirmedRecommended,counts.reviewedBlind)} · 人工确认错认 {sample(counts.confirmedConfused,counts.reviewedNamed)}
            <button className="ml-2 text-accent" onClick={()=>drillToVault('pending')}>待复核 {counts.pending} 条</button>
          </p>
        </div>
        <button
          onClick={() => setView('studio')}
          className="shrink-0 text-[12px] text-accent font-medium hover:underline cursor-pointer"
        >
          查看 P0 优化方案 →
        </button>
      </div>

      {/* 四维核心指标卡（全部可点击下钻到问答证据库） */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <button
          onClick={() => drillToVault('natural')}
          className="text-left p-3.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
            <span>未点名提及率</span>
            <span className="font-mono text-[10.5px]">
              {sample(counts.natural,counts.blind)}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-[24px] font-semibold tabular-nums tracking-tight">
              {metrics.total > 0 ? metrics.mentionRate : '—'}
            </span>
            <span className={`text-[11px] ${mentionDelta.cls}`}>{mentionDelta.text}</span>
          </div>
          <div className="mt-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500">
            <span>{compName ? `竞品 ${compName}` : '未设竞品'}</span>
            <span className="font-mono text-zinc-700 dark:text-zinc-300">
              {compName && metrics.total > 0 ? topCompetitorStats.mention : '—'}
            </span>
          </div>
        </button>

        <button
          onClick={() => drillToVault('blind_recommended')}
          className="text-left p-3.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
            <span>未点名推荐率</span>
            <span className="font-mono text-[10.5px]">
              {sample(counts.recommended,counts.blind)}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-[24px] font-semibold tabular-nums tracking-tight text-accent">
              {metrics.total > 0 ? metrics.recommendRate : '—'}
            </span>
            <span className={`text-[11px] ${recommendDelta.cls}`}>{recommendDelta.text}</span>
          </div>
          <div className="mt-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500">
            <span>{compName ? `竞品 ${compName}` : '未设竞品'}</span>
            <span className="font-mono text-zinc-700 dark:text-zinc-300">
              {compName && metrics.total > 0 ? topCompetitorStats.recommend : '—'}
            </span>
          </div>
        </button>

        <button
          onClick={() => drillToVault('confused')}
          className="text-left p-3.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-rose-400 dark:hover:border-rose-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
            <span>点名后错认率</span>
            <span className="font-mono text-[10.5px]">
              {sample(counts.confused,counts.named)}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-[24px] font-semibold tabular-nums tracking-tight ${
                metrics.total === 0
                  ? ''
                  : counts.confused > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600'
              }`}
            >
              {metrics.total > 0 ? metrics.misidRate : '—'}
            </span>
            <span className={`text-[11px] ${counts.confused > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-400'}`}>
              {counts.named === 0 ? '待测' : counts.confused > 0 ? '需实体消歧' : '正常'}
            </span>
          </div>
          <div className="mt-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500">
            <span>主要混淆实体</span>
            <span className="truncate max-w-[110px] text-zinc-700 dark:text-zinc-300">
              {project.misAliases?.[0] || '无'}
            </span>
          </div>
        </button>

        <button
          onClick={() => drillToVault('ALL')}
          className="text-left p-3.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
            <span>品牌信源引用率</span>
            <span className="font-mono text-[10.5px]">
              {sample(metrics.citedCount,metrics.total)}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-[24px] font-semibold tabular-nums tracking-tight">
              {metrics.total > 0 ? metrics.citeRate : '—'}
            </span>
            <span className="text-[11px] text-zinc-500 font-mono">含官网/第三方</span>
          </div>
          <div className="mt-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500">
            <span>{compName ? `竞品 ${compName}` : '未设竞品'}</span>
            <span className="font-mono text-zinc-700 dark:text-zinc-300">
              {compName && metrics.total > 0 ? topCompetitorStats.cite : '—'}
            </span>
          </div>
        </button>
      </div>

      {metrics.total === 0 ? (
        <div className="p-8 rounded-lg bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-3">
          <div className="text-[14px] font-semibold text-zinc-800 dark:text-zinc-200">该项目尚无有效巡检采集数据</div>
          <p className="text-[12px] text-zinc-500 max-w-lg mx-auto">
            当前题库有 {prompts.length} 个问题。请在「测试问题库」确认问题，在「平台账号」确认登录后启动巡检。完成后可在这里查看趋势和引用来源。
          </p>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              onClick={() => setView('prompts')}
              className="h-8 px-3.5 rounded-md border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
            >
              管理测试问题 ({prompts.length})
            </button>
            <button
              onClick={() => setView('platforms')}
              className="h-8 px-3.5 rounded-md border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
            >
              配置 AI 平台账号
            </button>
            <button
              onClick={() => setModalOpen('patrol', true)}
              className="h-8 px-3.5 rounded-md bg-accent text-white text-[12px] font-medium cursor-pointer"
            >
              ▶ 发起真实巡检
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 趋势图 + 平台×阶段覆盖矩阵 */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-6 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div>
                  <h2 className="text-[13px] font-semibold">
                    多周期表现趋势
                  </h2>
                  <p className="text-[11px] text-zinc-500">基于真实落库巡检批次统计，不插值、不伪造历史曲线</p>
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

              {trends.labels.length >= 2 ? (
                <>
                  <TrendChart labels={trends.labels} brandSeries={brandSeries} lines={lines} />
                  <div className="mt-1.5 flex flex-wrap items-center gap-4 text-[11px] text-zinc-500">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-0.5 bg-[#0969DA] inline-block" /> {project.name}
                    </span>
                    {lines.map(l=><span key={l.name} className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 inline-block" style={{background:l.color}}/>{l.name}
                    </span>)}
                  </div>
                </>
              ) : (
                <div className="h-[164px] flex flex-col items-center justify-center rounded-md bg-zinc-50 dark:bg-zinc-950/60 border border-dashed border-zinc-200 dark:border-zinc-800 px-4 text-center">
                  <div className="text-[12.5px] font-medium text-zinc-700 dark:text-zinc-300">
                    当前共 {trends.labels.length} 轮巡检记录（首轮基准已建立）
                  </div>
                  <p className="mt-1 text-[11.5px] text-zinc-500">
                    完成第 2 轮及后续复测巡检后，系统将自动绘制多轮真实表现对比曲线。
                  </p>
                </div>
              )}
            </div>

            {/* 平台 × 购买阶段覆盖矩阵 */}
            <div className="xl:col-span-6 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h2 className="text-[13px] font-semibold">平台 × 购买阶段覆盖矩阵</h2>
                  <p className="text-[11px] text-zinc-500">点击任意单元格查看该题完整问答原文与引用依据</p>
                </div>
              </div>
              {platforms.length === 0 || stages.length === 0 ? (
                <div className="py-12 text-center text-[12px] text-zinc-400">暂无平台与阶段交叉样本</div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[11px] text-zinc-500">
                      <th className="px-3 py-1.5 font-medium">平台</th>
                      {stages.map((st) => (
                        <th key={st} className="px-2 py-1.5 text-center font-medium whitespace-nowrap">
                          {st}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {platforms.map((plat) => (
                      <tr key={plat}>
                        <td className="px-3 py-2 text-[12px] font-medium border-t border-zinc-100 dark:border-zinc-800 whitespace-nowrap">
                          {plat}
                        </td>
                        {stages.map((st) => {
                          const hits = conversations.filter(
                            (c) => c.status === 'success' && c.platform === plat && c.stage === st
                          )
                          if (hits.length === 0) {
                            return (
                              <td
                                key={st}
                                className="px-2 py-2 text-center text-[11px] text-zinc-400 border-t border-zinc-100 dark:border-zinc-800"
                              >
                                —
                              </td>
                            )
                          }
                          const c = hits[0]
                          let cls = 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                          let lbl = '未提及'
                          if (c.misidentified) {
                            cls =
                              'bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                            lbl = '误判'
                          } else if (c.recommended) {
                            cls =
                              'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                            lbl = `推荐 #${c.recommendRank || 1}`
                          } else if (c.mentioned) {
                            cls =
                              'bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                            lbl = '仅提及'
                          }
                          return (
                            <td key={st} className="px-1.5 py-1.5 text-center border-t border-zinc-100 dark:border-zinc-800">
                              <button
                                onClick={() => openConvDrawer(c.id)}
                                className={`w-full py-1 px-1.5 rounded text-[11px] font-medium cursor-pointer hover:opacity-85 whitespace-nowrap ${cls}`}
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
              )}
            </div>
          </div>

          {/* 引用渠道覆盖摘要 + 待优化失分问题 */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-5 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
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
              {channels.length === 0 ? (
                <div className="py-10 text-center text-[12px] text-zinc-400">暂无外部引用信源捕获记录</div>
              ) : (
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
                      <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                        <div className="h-full bg-zinc-400 dark:bg-zinc-600" style={{ width: `${ch.totalShare}%` }} />
                      </div>
                      <div className="h-1 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                        <div
                          className={`h-full ${ch.brandShare === 0 ? 'bg-rose-500' : 'bg-accent'}`}
                          style={{ width: `${Math.max(ch.brandShare, ch.brandShare === 0 ? 2 : 0)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="xl:col-span-7 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-[13px] font-semibold">待优化失分问题（{problemConvs.length} 题）</h2>
                  <p className="text-[11px] text-zinc-500">优先处理“品牌误判”及“高商业意图未获推荐”问题</p>
                </div>
                <button
                  onClick={() => setView('vault')}
                  className="text-[11.5px] text-accent hover:underline cursor-pointer"
                >
                  全部问答记录 →
                </button>
              </div>
              {problemConvs.length === 0 ? (
                <div className="py-10 text-center text-[12px] text-emerald-600 dark:text-emerald-400">
                  当前有效样本全部已推荐且无品牌误判
                </div>
              ) : (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-[280px] overflow-y-auto">
                  {problemConvs.slice(0, 8).map((c) => (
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
                          onClick={() => openConvDrawer(c.id)}
                          className="text-left text-[12.5px] font-medium text-zinc-900 dark:text-zinc-100 hover:text-accent cursor-pointer line-clamp-1"
                        >
                          {c.promptText}
                        </button>
                        {c.lossReason && <p className="text-[11.5px] text-zinc-500">{c.lossReason}</p>}
                      </div>
                      <button
                        onClick={() => openConvDrawer(c.id)}
                        className="shrink-0 px-2 py-1 rounded border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[11px] cursor-pointer"
                      >
                        查看原文
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
