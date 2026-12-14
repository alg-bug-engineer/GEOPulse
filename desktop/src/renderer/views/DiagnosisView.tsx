import { Coverage } from './Coverage'
import { aggregateSourceChannels, aggregateFormatStats, aggregateCitationGaps } from '../../../../shared/metrics/gap-aggregator.js'
import type { FanoutGapRow } from '../../shared-types'
import { useTablePage } from '../components/TablePage'
import React from 'react'
import type { CitationGapRow } from '../../shared-types'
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
    targetAI,
    aim,


    setActiveWorkId,
    refreshProjectData,
    setView,
    setModalOpen,
    showToast,
  } = useAppStore()

  const project = projects.find((p) => p.id === currentProjectId)
  const { batches, openConvDrawer, setDrawerTab } = useAppStore()
  const {targetRound:chosen,aimRound:setRound}=useAppStore()
  const round=chosen||batches.find(b=>sourceGaps?.evidence.some(a=>a.batchId===b.id))?.id||''
  const diagSourcePlatform=targetAI||'ALL'
  const [active,jump]=React.useState<string>(diagTab)
  const pane=React.useRef<HTMLDivElement>(null)
  React.useEffect(()=>{jump(diagTab)},[diagTab,currentProjectId])
  React.useLayoutEffect(()=>{pane.current?.scrollTo(0,0)},[active])

  const [focus, select] = React.useState('')
  const [keyword, find] = React.useState('')
  const [stage, setStage] = React.useState('')
  const [gap, setGap] = React.useState('')
  const [onlyBrand, mark] = React.useState(false)
  React.useEffect(() => {

    select('')
    find('')
    setStage('')
    setGap('')
    mark(false)
  }, [currentProjectId])
  const availablePlatforms = (sourceGaps?.availablePlatforms || []).filter((x) => x !== 'ALL')
  const inScope = (x: { platform: string; batchId: string }) =>
    (!round || round === x.batchId) && (diagSourcePlatform === 'ALL' || x.platform === diagSourcePlatform)
  const answers = (sourceGaps?.evidence || []).filter(inScope)
  const refs = answers.flatMap((a) => (a.citations || []).map((c) => ({ ...c, answer: a })))
  const channels = aggregateSourceChannels([], refs)
  const formats = aggregateFormatStats(refs)
  const citationGaps = aggregateCitationGaps(answers,refs,project) as CitationGapRow[]
  const scope = JSON.stringify([currentProjectId, diagSourcePlatform, round])
  const gapsPage = useTablePage(citationGaps, scope)
  const terms = fanoutGaps.filter(inScope)
  const filtered = terms.filter(
    (q) =>
      (!stage || q.stage === stage) &&
      (!gap || q.gap === gap) &&
      (q.internalQuery + ' ' + q.userPrompt).toLowerCase().includes(keyword.trim().toLowerCase()),
  )
  const queriesPage = useTablePage(filtered, JSON.stringify([scope, stage, gap, keyword]))
  const matches = refs.filter((c) => !focus || focus === c.channelCategory || focus === c.contentFormat)
  const [sourceType,typeFilter]=React.useState('all')
  const [needle,lookup]=React.useState('')
  const narrowed=matches.filter(c=>(!onlyBrand||c.mentionsBrand)&&[c.url,c.title,c.answer.promptText].join(' ').toLowerCase().includes(needle.trim().toLowerCase()))
  const details = useTablePage(
    narrowed.filter(c=>sourceType==="all"||c.citeType===sourceType),
    JSON.stringify([scope, focus, onlyBrand,sourceType,needle]),
  )
  const drill = (value: string) => {
    select(value);typeFilter("all");lookup("")
    mark(false)
    jump('proof')
  }
  const inspect = async (id: string) => {
    await openConvDrawer(id)
    setDrawerTab('sources')
  }
  const previous = (q: FanoutGapRow) => {
    const cycle = (id: string) => batches.find((b) => b.id === id)?.cycleNumber || 0
    const prior = sourceGaps?.evidence.find(
      (a) => a.platform === q.platform && a.promptText === q.userPrompt && cycle(a.batchId) < cycle(q.batchId),
    )
    if (!prior) return null
    const count = prior.citations?.filter((c) => c.citeType === 'cited' && c.mentionsBrand).length || 0
    const now =
      sourceGaps?.evidence
        .find((a) => a.id === q.conversationId)
        ?.citations?.filter((c) => c.citeType === 'cited' && c.mentionsBrand).length || 0
    return (
      <button className="text-left text-accent" onClick={() => inspect(prior.id)}>
        同平台同题 · 品牌引用 第 {cycle(prior.batchId)} 轮 {count} → 第 {cycle(q.batchId)} 轮 {now} ↗
      </button>
    )
  }
  const makeTask = async (q: FanoutGapRow) => {
    try {
      const item = await window.geopulse.studio.createWorkItem({
        projectId: currentProjectId,
        batchId: q.batchId,
        priority: q.gap === '实体混淆' ? 'P0' : 'P1',
        tag: '检索词 · ' + q.stage,
        title: '核实并优化「' + q.internalQuery + '」',
        why: q.platform + ' · ' + q.gap + ' · 原题 ' + q.userPrompt + ' · 记录 ' + q.conversationId,
        targetChannels: '官网与第三方资料',
        impactDesc: '发布后用相同平台和原题复测品牌引用',
        effortDesc: '待排期',
        winningPattern: '核查同次回答的来源，补充可验证事实和出处。检索词 ' + q.internalQuery,
      })
      await refreshProjectData(currentProjectId)
      setActiveWorkId(item.id)
      setView('studio')
    } catch (e) {
      showToast(String(e), 'error')
    }
  }
  const hasAnyData = channels.length > 0 || formats.length > 0 || citationGaps.length > 0 || fanoutGaps.length > 0

  const handleTurnGapIntoWorkItem = async (gap: CitationGapRow) => {
    if (!currentProjectId) return
    try {
      const created = await window.geopulse.studio.createWorkItem({
        projectId: currentProjectId,
        priority: gap.brandStatus === '品牌混淆' ? 'P0' : 'P1',
        tag: `信源缺口 · ${gap.domain}`,
        title: `核实 ${gap.domain} 引用内容：${gap.title}`,
        why: `AI 平台（${gap.platforms.join(' / ')}）引用了该页面，回答中出现的竞品有（${
          gap.competitorsPresent.join('、') || '未识别'
        }），我方当前状态为「${gap.brandStatus}」。`,
        targetChannels: gap.domain,
        impactDesc: '补充常被引用的来源信息',
        effortDesc: '1–2 天成稿发布',
        winningPattern: `对标页面 ${gap.url}`,
      })
      await refreshProjectData(currentProjectId)
      setActiveWorkId(created.id)
      setView('studio')
      showToast('已将该信源缺口转为优化任务，可生成对位参考稿', 'success')
    } catch (e: any) {
      showToast(e?.message || '创建优化任务失败', 'error')
    }
  }

  return (
    <div className="desk12 analysis14">
      <aside>
        <h1>差距与来源分析</h1>
        {[
          ['plan','行动建议','本轮优先事项'],
          ['actions','渠道选题','发布方式与参考标题'],
          ['track','品牌变化','同题复测与新增引用'],
          ['channels','来源分布',channels.length+' 类渠道'],
          ['proof','信源明细',refs.length+' 条来源记录'],
          ['gaps','待核实引用',citationGaps.length+' 条待核实'],
          ['fanout','检索词',terms.length+' 条改写词'],
          ['entity','竞品对比','全项目历史']
        ].map(([key,label,summary])=><button key={key} aria-current={active===key?'page':undefined} onClick={()=>jump(key)}>
          {label}<small>{summary}</small>
        </button>)}
      </aside>
      <div ref={pane} className="pane14 space-y-3">
      <div hidden={!['plan','track','actions'].includes(active)}><Coverage section={active} key={currentProjectId} batch={round} pick={setRound}/></div>
      {active==='plan' && <>
      {!!sourceGaps?.samples.length && (
        <details className="text-xs text-zinc-500">
          <summary className="cursor-pointer">
            已排除 {sourceGaps.samples.length} 条旧版演示问答 · 查看原始样例
          </summary>
          {sourceGaps.samples.map((id) => (
            <button className="mr-4 py-2 text-accent" key={id} onClick={() => inspect(id)}>
              演示 {id}
            </button>
          ))}
        </details>
      )}
      </>}
      {['channels','proof','gaps','fanout'].includes(active) && <div id="d-channels"><h2 className="font-semibold text-sm mb-3">{targetAI||'全部平台'} · 第 {batches.find(b=>b.id===round)?.cycleNumber||'—'} 轮</h2>
        <div className="flex flex-wrap gap-3 items-center text-xs">
          <select
            aria-label="分析轮次"
            className="border rounded p-1.5 bg-transparent"
            value={round}
            onChange={(e) => {
              setRound(e.target.value)
              select('')
            }}
          >

            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                第 {b.cycleNumber} 轮
              </option>
            ))}
          </select>
          {['ALL', ...availablePlatforms].map((x) => (
            <button
              key={x}
              className={
                'rounded px-2 py-1 ' +
                (diagSourcePlatform === x ? 'bg-zinc-900 text-white dark:bg-zinc-700' : 'text-zinc-500')
              }
              onClick={() => {
                select('')
                aim(x==='ALL'?'':x)
              }}
            >
              {x === 'ALL' ? '全部平台' : x}
            </button>
          ))}
          <span>
            有效回答 {answers.length} · 有检索词 {answers.filter((a) => a.fanoutQueries.length).length} · 正文引用{' '}
            {refs.filter((c) => c.citeType === 'cited').length} · 仅检索{' '}
            {refs.filter((c) => c.citeType === 'retrieved_only').length}
          </span>
        </div>
      </div>}
      {active==="channels" && <>
      {!hasAnyData ? (
        <div className="p-10 rounded-lg bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-2.5">
          <div className="text-[13.5px] font-semibold text-zinc-800 dark:text-zinc-200">
            暂无信源与检索改写诊断样本
          </div>
          <p className="text-[12px] text-zinc-500">
            请先发起真实平台巡检以采集 AI 引用的外部网页信源、内容格式与联网改写检索词。
          </p>
          <button
            onClick={() => setModalOpen('patrol', true)}
            className="h-8 px-3.5 rounded-md bg-accent text-white text-[12px] font-medium cursor-pointer"
          >
            ▶ 发起真实巡检
          </button>
        </div>
      ) : null}

      {(channels.length > 0 || formats.length > 0) && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-7 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[13px] font-semibold">引用来源渠道分布与覆盖短板</h2>
                <p className="text-[11px] text-zinc-500">
                  点击渠道查看明细。按每次回答内去重的正文链接计数，品牌命中依据官网域名或标题中的品牌名、别名，不代表正面评价。
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                    <th className="py-2 pr-2 font-medium">来源渠道</th>
                    <th className="py-2 px-2 font-medium">偏好形态</th>
                    <th className="py-2 px-2 text-right font-medium">AI 引用占比</th>
                    <th className="py-2 px-2 text-right font-medium">品牌命中率</th>
                    <th className="py-2 pl-2 text-right font-medium">状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {channels.map((ch) => (
                    <tr key={ch.channel}>
                      <td className="py-2.5 pr-2">
                        <button
                          className="font-medium text-accent hover:underline"
                          onClick={() => drill(ch.rawChannel)}
                        >
                          {ch.channel} ↘
                        </button>
                        <div className="text-[11px] text-zinc-500 mt-0.5">{ch.note}</div>
                      </td>
                      <td className="py-2.5 px-2 text-[11.5px] text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                        {ch.formatHint}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums">
                        {ch.totalShare}%
                      </td>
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

          <div className="xl:col-span-5 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
            <div>
              <h2 className="text-[13px] font-semibold">内容形态占比（图文 vs 短视频 vs 社区）</h2>
              <p className="text-[11px] text-zinc-500">
                按链接类型估算。两列分别以全部正文引用和品牌命中的正文引用为分母。
              </p>
            </div>
            <div className="space-y-3">
              {formats.map((f) => (
                <div
                  key={f.format}
                  className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200/80 dark:border-zinc-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button className="text-accent font-semibold" onClick={() => drill(f.format)}>
                      {f.format} ↘
                    </button>
                    <GapBadge level={f.status} />
                  </div>
                  <div className="text-[11px] text-zinc-500">{f.examples}</div>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-mono">
                    <div>
                      AI 引用占比：<strong className="text-zinc-900 dark:text-zinc-100">{f.aiShare}%</strong>
                    </div>
                    <div>
                      品牌引用构成：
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

      </>}
      {active==="proof" && (
        <section
          id="proof"
          className="ledger12">
          <div className="tools12"><strong>信源明细</strong>
            <div className="segment12">{[['all','全部'],['cited','正文引用'],['retrieved_only','仅检索']].map(([v,t])=><button key={v} aria-pressed={sourceType===v} onClick={()=>typeFilter(v)}>{t} <b>{narrowed.filter(c=>v==='all'||c.citeType===v).length}</b></button>)}</div>
            <input type="search" value={needle} onChange={e=>lookup(e.target.value)} placeholder="搜索标题、域名或原题" className="ml-auto"/>
            <select
              aria-label="明细渠道"
              value={focus}
              onChange={(e) => drill(e.target.value)}
              className="bg-transparent border rounded p-1"
            >
              <option value="">全部来源</option>
              {[...new Set([...refs.map((c) => c.channelCategory), ...formats.map((f) => f.format)])].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <label>
              <input type="checkbox" checked={onlyBrand} onChange={(e) => mark(e.target.checked)} /> 仅品牌命中
            </label>
          </div>
          <div ref={details.scroll} className="scroll12">
            <div className="source12 head12"><span>平台 / 采集时间</span><span>参考资料</span><span>原始问题</span><span>品牌识别</span></div>
            {!details.rows.length && <p className="p-8 text-center">没有匹配的信源，试试更换筛选条件。</p>}
            {details.rows.map(c=><div key={c.id} className="source12 row12">
              <div><b>{c.platform}</b> <span className="tag12" data-tone={c.citeType==='cited'?'blue':''}>{c.citeType==='cited'?'正文引用':'仅检索'}</span><small title={new Date(c.answer.capturedAt).toLocaleString()}>{new Date(c.answer.capturedAt).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}</small></div>
              <div><button className="title12" title={c.title+'\n'+c.url} onClick={()=>window.geopulse.app.openExternal(c.url)}>{/^[-\s\d]+$|^https?:/.test(c.title)?c.domain+' · 查看原文':c.title||c.domain} ↗</button>
              <small>{c.channelCategory==='其他'?'网页':c.channelCategory} · {c.domain}</small></div>
              <div><button className="title12" title={c.answer.promptText} onClick={()=>openConvDrawer(c.conversationId)}>{c.answer.promptText}</button>
                <button className="sub12" onClick={()=>inspect(c.conversationId)}>检索词与信源 →</button></div>
              <span className="tag12" data-tone={c.mentionsBrand?'green':''}>{c.mentionsBrand?(c.channelCategory==='品牌官网'?'官网域名':'标题命中'):'未命中'}</span>
            </div>)}
          </div>
          {details.footer}
        </section>
      )}
      {active==="gaps" && <>
      <h2 id="d-gaps" className="text-sm font-semibold">待核实引用 · 当前轮次与平台</h2>
      {!citationGaps.length && <p>当前范围没有待核实的正文引用。</p>}
      {citationGaps.length > 0 && (
        <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[13px] font-semibold">未获推荐时，AI 引用了哪些页面？</h2>
              <p className="text-[11px] text-zinc-500">
                这里只确认回答引用过这些链接。竞品来自回答原文，页面是否提及品牌、是否值得投入，需要打开核实。
              </p>
            </div>
            <button
              onClick={() => setView('studio')}
              className="px-2.5 py-1 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[11.5px] font-medium cursor-pointer"
            >
              前往优化工作台
            </button>
          </div>

          <div
            ref={gapsPage.scroll}
            className="max-h-[max(200px,calc(100vh-365px))] overflow-auto overscroll-contain"
          >
            <table className="w-full text-left border-collapse text-[12px]">
              <thead className="sticky top-0 z-10 bg-white dark:bg-zinc-900">
                <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                  <th className="py-2 pr-3 font-medium">引用页面与域名</th>
                  <th className="py-2 px-2 font-medium">采信平台</th>
                  <th className="py-2 px-2 font-medium">回答提及竞品</th>
                  <th className="py-2 px-2 font-medium">我方状态</th>
                  <th className="py-2 px-2 font-medium">缺口类型</th>
                  <th className="py-2 pl-2 text-right font-medium">行动</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {gapsPage.rows.map((g, idx) => (
                  <tr key={`${g.url}-${idx}`}>
                    <td className="py-2.5 pr-3 max-w-[360px]">
                      <div className="font-medium text-zinc-900 dark:text-zinc-100 truncate">{g.title}</div>
                      {g.url ? (
                        <button
                          onClick={() => window.geopulse.app.openExternal(g.url)}
                          className="text-[11px] font-mono text-accent hover:underline mt-0.5 truncate max-w-full block text-left"
                        >
                          {g.domain} · {g.url}
                        </button>
                      ) : (
                        <div className="text-[11px] font-mono text-zinc-500 mt-0.5">{g.domain}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      {g.platforms.map((p) => (
                        <span
                          key={p}
                          className="px-1.5 py-0.5 mr-1 rounded bg-zinc-100 dark:bg-zinc-800 text-[10.5px]"
                        >
                          {p}
                        </span>
                      ))}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                      {g.competitorsPresent.length > 0 ? g.competitorsPresent.join('、') : '—'}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-[10.5px] font-medium">
                        {g.brandStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap text-[11.5px] text-zinc-600 dark:text-zinc-400">
                      {g.gapType}
                    </td>
                    <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                      <button
                        onClick={() => void handleTurnGapIntoWorkItem(g)}
                        className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-700 hover:border-accent hover:text-accent text-[11px] cursor-pointer"
                      >
                        转为优化任务 →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {gapsPage.footer}
        </div>
      )}

      </>}
      {active==="entity" && <>
      <h2 id="d-entity" className="text-sm font-semibold">竞品对比 · 全项目历史</h2>
      {entityMatrix && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-5 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
            <h2 className="text-[13px] font-semibold">AI 实体认知标签画像</h2>
            <div>
              <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 mb-1.5">
                已建立的正向认知
              </div>
              {entityMatrix.positive.length === 0 ? (
                <div className="text-[12px] text-zinc-400">暂无提取到的正向实体标签（完成巡检判读后自动汇总）</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {entityMatrix.positive.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-1 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11.5px]"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800">
              <div className="text-[11px] font-medium text-rose-700 dark:text-rose-400 mb-1.5">
                待纠正的负向 / 混淆认知
              </div>
              {entityMatrix.negative.length === 0 ? (
                <div className="text-[12px] text-zinc-400">暂无提取到的负向标签</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {entityMatrix.negative.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-1 rounded bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-[11.5px]"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="xl:col-span-7 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
            <h2 className="text-[13px] font-semibold mb-3">
              核心维度竞品感知对比{' '}
              <button className="text-blue-600 font-normal ml-2" onClick={() => setView('brand')}>
                管理竞品 →
              </button>
            </h2>
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                  <th className="py-2 pr-2 font-medium">评估维度</th>
                  <th className="py-2 px-2 font-medium text-accent">{project?.name || '我方品牌'}</th>
                  {entityMatrix.competitors.map((name) => (
                    <th key={name} className="py-2 px-2 font-medium whitespace-nowrap">
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {entityMatrix.table.map((row, rIdx) => (
                  <tr key={rIdx}>
                    <td className="py-2.5 pr-2 font-medium">{row[0]}</td>
                    <td className="py-2.5 px-2 text-zinc-800 dark:text-zinc-200">{row[1]}</td>
                    {row.slice(2).map((value, i) => (
                      <td key={i} className="py-2.5 px-2 text-zinc-500">
                        {value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      </>}
      {active==="fanout" && <>
      <h2 id="d-fanout" className="text-sm font-semibold">检索词 · 当前轮次与平台</h2>
      {(
        <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-[13px] font-semibold">平台内部检索改写词分析</h2>
              <p className="text-[11px] text-zinc-500">
                每行是一次回答中的一个检索词。信源与品牌判断按整次回答统计，无法确定某个词单独带来了哪条引用。
              </p>
            </div>
            <button
              onClick={() => {
                const txt = [...new Set(filtered.map((f) => f.internalQuery))].join('\n')
                navigator.clipboard.writeText(txt)
                showToast(`已复制筛选后的去重检索词`, 'success')
              }}
              className="text-[11.5px] text-accent hover:underline cursor-pointer"
            >
              复制筛选词
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <input
              className="rounded border bg-transparent p-2 w-60"
              placeholder="查找检索词或原题"
              value={keyword}
              onChange={(e) => find(e.target.value)}
            />
            <select
              className="bg-transparent border rounded p-2"
              value={stage}
              onChange={(e) => setStage(e.target.value)}
            >
              <option value="">全部阶段</option>
              {[...new Set(fanoutGaps.map((q) => q.stage))].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select
              className="bg-transparent border rounded p-2"
              value={gap}
              onChange={(e) => setGap(e.target.value)}
            >
              <option value="">全部结果</option>
              {[...new Set(fanoutGaps.map((q) => q.gap))].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <span>
              {new Set(filtered.map((q) => q.internalQuery)).size} 个不同检索词 ·{' '}
              {new Set(filtered.map((q) => q.conversationId)).size} 次回答
            </span>
          </div>
          <div ref={queriesPage.scroll} className="max-h-[52vh] overflow-auto">
            {!filtered.length && <p className="text-xs p-3">未获得匹配的检索词，无法据此判断平台是否联网。</p>}
            {queriesPage.rows.map((q) => (
              <div
                key={q.conversationId + q.internalQuery}
                className="grid grid-cols-[90px_1fr_1fr_160px_96px] gap-3 text-xs leading-5 py-3 border-t dark:border-zinc-800"
              >
                <div>
                  {q.platform}
                  <div className="text-zinc-500">{q.stage}</div>
                </div>
                <div>
                  <button className="text-left hover:underline" onClick={() => openConvDrawer(q.conversationId)}>
                    {q.userPrompt}
                  </button>
                  <div>{previous(q)}</div>
                </div>
                <div className="font-medium break-words">{q.internalQuery}</div>
                <button className="text-left text-accent" onClick={() => inspect(q.conversationId)}>
                  {q.gap} ↗
                  <div>
                    引用 {q.cited} · 仅检索 {q.retrieved}
                  </div>
                </button>
                <div className="grid text-accent">
                  <button
                    onClick={() => {
                      sessionStorage.setItem('probe:' + currentProjectId, q.internalQuery)
                      setView('search')
                    }}
                  >
                    搜索验证
                  </button>
                  <button onClick={() => makeTask(q)}>转优化任务</button>
                </div>
              </div>
            ))}
          </div>
          {queriesPage.footer}
        </div>
      )}
      </>}
      </div>
    </div>
  )
}
