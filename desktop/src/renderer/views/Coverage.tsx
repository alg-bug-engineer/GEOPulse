import {contentAngle} from '../../../../shared/metrics/coverage.js'
import { Brief } from './Brief'
import React, { useState } from 'react'
import { changes, opportunities, pageKey, sourceRows } from '../../../../shared/metrics/coverage.js'
import { useAppStore } from '../store/useAppStore'
import type { CitationItem, SourceGapsData } from '../../shared-types'
import { useTablePage } from '../components/TablePage'

type Answer = SourceGapsData['evidence'][number]
type Ref = CitationItem & { answer: Answer; key: string; brand: boolean; label: string; explicit: boolean }
type Group = {
  key: string
  channel: string
  format: string
  examples: Ref[]
  cited: number
  own: number
  missing: number
  unprompted: number
}
type Change = { a: Answer; b: Answer; r: Ref; type: string }
const panel = 'bg-white dark:bg-zinc-900 rounded-lg border border-zinc-200 dark:border-zinc-800 p-4 space-y-3'
const btn = 'px-3 py-1.5 rounded border border-zinc-300 dark:border-zinc-700 bg-transparent hover:border-blue-500'
const link = 'text-accent text-left hover:underline'
export function Coverage({batch,pick,section}:{section:string;batch:string;pick:(id:string)=>void}) {
  const {
    batches,
    sourceGaps,
    projects,
    currentProjectId,
    openConvDrawer,
    setDrawerTab,
    setModalOpen,
    workItems,
    setActiveWorkId,
    setView,
    refreshProjectData,
    showToast,
  } = useAppStore()
  const name = projects.find((p) => p.id === currentProjectId)?.name || ''
  const {targetAI:platform,aim:choose}=useAppStore()
  const
    [kind, filter] = useState(''),
    [brand, mark] = useState(false),
    [stage, select] = useState('')
  const [comparison, compare] = useState('')
  const all = sourceGaps?.evidence || []
  const current = batches.find((b) => b.id === batch) || batches.find((b) => all.some((a) => a.batchId === b.id))
  const older = batches.filter(
    (b) => current && b.cycleNumber < current.cycleNumber && all.some((a) => a.batchId === b.id),
  )
  const baseline = older.find((b) => b.id === comparison) || older[0]
  const scope = (id?: string) =>
    all.filter((a) => a.batchId === id && (!platform || a.platform === platform) && (!stage || a.stage === stage))
  const now = scope(current?.id),
    then = scope(baseline?.id)
  const { events, pairs } = changes(now, then) as { events: Change[]; pairs: { a: Answer; b: Answer }[] }
  const groups = opportunities(now) as Group[]
  const own = (a: Answer) => a.citations?.some((c) => c.citeType === 'cited' && c.mentionsBrand)
  const mixed = now.filter((a) => a.misidentified)
  const state = JSON.stringify([current?.id, baseline?.id, platform, stage])
  const [mode, setMode] = useState('建议渠道')
  const [query, setQuery] = useState('')
  const available = (g: Group) =>
    [
      '知乎',
      '抖音',
      '今日头条',
      '微信公众号',
      '小红书',
      'CSDN',
      '科技媒体',
      '云厂商开发者社区',
      '什么值得买',
      '品牌官网',
    ].includes(g.channel) && g.format !== '形式待核实'
  const visible = groups.filter(
    (g) =>
      (mode === '全部' ||
        (mode === '建议渠道'
          ? available(g) && g.cited > 0
          : mode === '仅检索'
            ? g.cited === 0
            : !available(g) && g.cited > 0)) &&
      (g.key.toLowerCase().includes(query.toLowerCase()) ||
        g.examples.some((r) => (r.label + ' ' + r.domain).toLowerCase().includes(query.toLowerCase()))),
  )
  if(mode==='建议渠道')visible.sort((a,b)=>Number(['科技媒体','云厂商开发者社区'].includes(a.channel))-Number(['科技媒体','云厂商开发者社区'].includes(b.channel)))
  const pages = useTablePage(visible, JSON.stringify([state, mode, query]))
  const tracked = workItems.filter((w) => w.publishedAt && w.publishedUrl)
  const mine = (r: Ref) =>
    r.brand ||
    tracked.some(
      (w) => pageKey(w.publishedUrl) === r.key && Date.parse(w.publishedAt!) <= Date.parse(r.answer.capturedAt),
    )
  const delta = useTablePage(
    events.filter((e) => (!kind || e.type === kind) && (!brand || mine(e.r))),
    JSON.stringify([state, kind, brand]),
  )
  const inspect = async (a: Answer) => {
    await openConvDrawer(a.id)
    setDrawerTab('sources')
  }
  const task = async (title: string, channel: string, a: Answer, why: string, pattern: string) => {
    try {
      const previous = workItems.find(
        (w) => w.batchId === a.batchId && w.title === title && w.targetChannels === channel,
      )
      const item =
        previous ||
        (await window.geopulse.studio.createWorkItem({
          projectId: currentProjectId,
          batchId: a.batchId,
          title,
          tag: '覆盖建议 · ' + a.stage,
          priority: a.misidentified ? 'P0' : 'P1',
          targetChannels: channel,
          why: why + '。原题「' + a.promptText + '」 · ' + a.platform + ' · ' + a.id,
          winningPattern: pattern,
          impactDesc: '登记发布链接，复测相同平台和原题，核对正文引用与品牌识别',
          effortDesc: '先完成一篇或一条',
        }))
      await refreshProjectData(currentProjectId)
      setActiveWorkId(item.id)
      setView('studio')
    } catch (e) {
      showToast(String(e), 'error')
    }
  }
  const evidence = (r: Ref) => (
    <div
      key={r.answer.id + r.key}
      className="grid grid-cols-[130px_1fr_1fr] gap-3 border-t dark:border-zinc-800 py-2"
    >
      <span>
        {r.answer.platform} · {r.citeType === 'cited' ? '正文引用' : '仅检索'}
        {r.brand ? ' · 品牌命中' : ''}
        {r.explicit ? ' · 点名渠道' : ''}
      </span>
      <button className={link + ' break-all'} onClick={() => window.geopulse.app.openExternal(r.url)}>
        {r.label || '标题缺失 · ' + r.domain} ↗
      </button>
      <button className="text-left hover:underline" onClick={() => inspect(r.answer)}>
        {r.answer.promptText} →
      </button>
    </div>
  )
  const cards = pages.rows.map((g) => {
    const first =
      g.examples.find((r) => !r.brand && !r.explicit && r.citeType === 'cited') ||
      g.examples.find((r) => !r.brand) ||
      g.examples[0]
    const a = first.answer
    const {title,action} = contentAngle(projects.find(p=>p.id===currentProjectId)||{name},a,g.format)
    const samples = g.examples.filter((r) => r.label).slice(0, 3)
    const reason = g.unprompted
      ? g.unprompted + ' 道未点名渠道的题引用了这里的资料，未发现本品牌引用'
      : g.missing
        ? '缺口只出现在明确指定渠道的题，先小规模验证'
        : g.cited
          ? '已观察到品牌引用，复测是否保持'
          : '只在检索中出现，先核实内容相关性'
    const pattern = !available(g)
      ? '仅作对标。在自家官网补充可核验的对比资料，不假设该站允许投稿。'
      : action
    return (
      <article key={state + g.key} className="py-3 space-y-2 border-t dark:border-zinc-800">
        <div className="flex items-center justify-between gap-3">
          <strong className="text-sm">
            {g.key}
            {!available(g) && ' · 仅对标'}
          </strong>
          <span className="mr-auto">
            正文引用 {g.cited} · 其中品牌命中 {g.own} · 仅检索 {g.examples.length - g.cited}
          </span>
          <button
            className={btn}
            onClick={() =>
              task(
                title,
                available(g) ? g.key : '品牌官网 · 对标 ' + g.key,
                a,
                reason,
                pattern +
                  ' 参考 ' +
                  (samples.length ? samples : [first])
                    .map(
                      (r) =>
                        (r.citeType === 'cited' ? '引用' : '仅检索') + ' ' + r.label.slice(0, 90) + ' ' + r.url,
                    )
                    .join('；'),
              )
            }
          >
            转优化任务
          </button>
        </div>
        <p>
          {reason}。
          {[...new Set(g.examples.filter((r) => r.citeType === 'cited').map((r) => r.answer.platform))].join('、')}
        </p>
        <p className="text-zinc-500">
          试作选题 · {title}　{pattern}
        </p>
        {samples.length > 0 && (
          <div>
            参考{samples[0].citeType === 'cited' ? '引用' : '检索'} ·{' '}
            <button className={link} onClick={() => window.geopulse.app.openExternal(samples[0].url)}>
              {samples[0].label.slice(0, 95)} ↗
            </button>
          </div>
        )}
        <details>
          <summary className="cursor-pointer text-accent">展开原题、参考标题与链接（{g.examples.length}）</summary>
          <div className="max-h-72 overflow-auto">{g.examples.map(evidence)}</div>
        </details>
      </article>
    )
  })
  const stats: [string, (a: Answer) => boolean | undefined][] = [
    ['正确提及', (a) => a.mentioned && !a.misidentified],
    ['推荐', (a) => a.recommended && !a.misidentified],
    ['身份混淆', (a) => a.misidentified],
    ['品牌引用', own],
  ]
  return (
    <div className="text-xs space-y-4 leading-5">
      <div className="flex items-center flex-wrap gap-2">
        <select
          className={btn}
          aria-label="当前轮次"
          value={current?.id || ''}
          onChange={(e) => {
            pick(e.target.value)
            compare('')
          }}
        >
          {batches.map((b) => (
            <option key={b.id} value={b.id}>
              第 {b.cycleNumber} 轮 · {b.status === 'completed' ? '完成' : '非完整轮次'}
            </option>
          ))}
        </select>
        <select
          className={btn}
          aria-label="对照轮次"
          value={baseline?.id || ''}
          onChange={(e) => compare(e.target.value)}
        >
          {!baseline && <option>暂无对照</option>}
          {older.map((b) => (
            <option key={b.id} value={b.id}>
              对比第 {b.cycleNumber} 轮
            </option>
          ))}
        </select>
        <select className={btn} aria-label="追踪平台" value={platform} onChange={(e) => choose(e.target.value)}>
          <option value="">全部 AI 平台</option>
          {[...new Set(all.map((a) => a.platform))].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select className={btn} aria-label="购买阶段" value={stage} onChange={(e) => select(e.target.value)}>
          <option value="">全部阶段</option>
          {[...new Set(all.map((a) => a.stage))].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <button className={btn + ' ml-auto'} onClick={() => setModalOpen('patrol', true)}>
          新建检测 / 定时复测
        </button>
      </div>
      {section==='plan' && <>
      <Brief answers={now} cycle={current?.cycleNumber}/>
      <section className={panel}>
        <strong className="text-sm">
          {name} · 本轮 {now.length} 次有效回答
        </strong>
        <div className="grid grid-cols-4 gap-3">
          {stats.map(([label, test]) => (
            <details key={label} className="p-3 bg-zinc-50 dark:bg-zinc-800 rounded">
              <summary className="cursor-pointer">
                {label}　<strong className="text-lg">{now.filter(test).length}</strong>
                <div className="text-zinc-500">
                  {pairs.length
                    ? '同题 ' +
                      pairs.filter((p) => test(p.b)).length +
                      ' → ' +
                      pairs.filter((p) => test(p.a)).length
                    : '暂无同题对照'}
                </div>
              </summary>
              <div className="max-h-52 overflow-auto">
                {now.filter(test).map((a) => (
                  <button key={a.id} className={link + ' block mt-2'} onClick={() => openConvDrawer(a.id)}>
                    {a.platform} · {a.promptText}
                  </button>
                ))}
              </div>
            </details>
          ))}
        </div>
        {mixed.length > 0 && (
          <div className="rounded bg-amber-50 dark:bg-amber-950 p-3">
            <strong>先核对品牌身份</strong> · {mixed.length} 次回答被标记为混淆。
            <button className={link} onClick={() => openConvDrawer(mixed[0].id)}>
              {mixed[0].lossReason || mixed[0].promptText} ↗
            </button>
            <div>
              在官网写清全称、所属品类、官网域名和易混名称的区别，再用原题复测。{' '}
              <button
                className={link}
                onClick={() =>
                  task(
                    name + ' 是什么？官方身份与同名产品辨别',
                    '品牌官网',
                    mixed[0],
                    mixed[0].lossReason,
                    '列出品牌全称、官网、产品截图及易混名称差异，仅使用已验证资料。',
                  )
                }
              >
                建立纠错任务 →
              </button>
            </div>
          </div>
        )}
      </section></>}
      {section==='actions' && <section className={panel}>
        <strong className="text-sm">下一步覆盖哪些渠道</strong>
        {groups
          .filter((g) => !available(g) && g.cited > 0)
          .slice(0, 1)
          .map((g) => (
            <p key={g.key}>
              高频对标来源 ·{' '}
              <button
                className={link}
                onClick={() => {
                  setMode('外站与待核实')
                  setQuery(g.channel)
                }}
              >
                {g.channel} · {g.cited} 次引用 ↗
              </button>
              　先核实是否存在同名混淆，再决定补充哪些官方说明。
            </p>
          ))}
        <p className="text-zinc-500">
          建议渠道优先列出发布平台，媒体和开发者社区另列。各组按未点名渠道的缺口题数排序。每次回答内按页面去重。标题和官网域名提供品牌线索，形式按链接估计，外站需先核实投稿条件。
        </p>
        <div className="flex gap-2 flex-wrap">
          {['建议渠道', '外站与待核实', '仅检索', '全部'].map((m) => (
            <button
              className={btn + (m === mode ? ' font-semibold text-accent' : '')}
              key={m}
              onClick={() => setMode(m)}
            >
              {m}
            </button>
          ))}
          <input
            className={btn}
            placeholder="查找渠道、标题或域名"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {!cards.length && <p>没有匹配的渠道。可切换到「全部」检查其他来源。</p>}
        <div ref={pages.scroll} className="max-h-[56vh] overflow-auto">
          {cards}
        </div>
        {pages.footer}
      </section>}
      {section==='track' && <section id="d-track"  className={panel}>
        <strong className="text-sm">品牌追踪 · 同平台同题 {pairs.length} 组</strong>
        {pairs.length>0 && <p>新增正文引用中，品牌命中或匹配已登记页面 {events.filter(e=>e.type==='新增引用'&&mine(e.r)).length} / {events.filter(e=>e.type==='新增引用').length} 次。仅检索转为引用单独统计。</p>}
        <p>
          仅比较两轮均成功的原题，每轮取最后一次。新增表示相对对照轮首次出现在该题，不能据此判断文章发布日期或优化因果。
        </p>
        <div className="flex gap-2 flex-wrap items-center">
          {['', '新增引用', '检索转引用', '本轮未再引用', '新增仅检索'].map((t) => (
            <button
              key={t}
              onClick={() => filter(t)}
              className={btn + (kind === t ? ' text-accent font-bold' : '')}
            >
              {t || '全部变化'} {events.filter((e) => (!t || e.type === t) && (!brand || mine(e.r))).length}
            </button>
          ))}
          <label>
            <input type="checkbox" checked={brand} onChange={(e) => mark(e.target.checked)} /> 仅品牌命中或登记页面
          </label>
        </div>
        <div ref={delta.scroll} className="max-h-80 overflow-auto">
          {delta.rows.map(({ r, a, b, type }) => (
            <div
              key={type + a.id + r.key}
              className="grid grid-cols-[150px_1fr_1fr_100px] gap-3 border-t py-2 dark:border-zinc-800"
            >
              <span>
                {type} · {a.platform}
                {mine(r) ? ' · 我方线索' : ''}
              </span>
              <button className={link + ' break-all'} onClick={() => window.geopulse.app.openExternal(r.url)}>
                {r.label || r.url} ↗
              </button>
              <span>{a.promptText}</span>
              <span>
                <button className={link} onClick={() => inspect(b)}>
                  对照轮
                </button>{' '}
                →{' '}
                <button className={link} onClick={() => inspect(a)}>
                  本轮
                </button>
              </span>
            </div>
          ))}
        </div>
        {delta.footer}
        <strong className="block">已发布内容 · 所选轮次</strong>
        {!tracked.length && (
          <button className={link} onClick={() => setView('studio')}>
            去内容优化建议登记文章或视频链接与发布时间 →
          </button>
        )}
        {tracked.map((w) => {
          const rows = now.filter((a) => Date.parse(a.capturedAt) >= Date.parse(w.publishedAt!))
          const hits = (sourceRows(rows) as Ref[]).filter((r) => r.key === pageKey(w.publishedUrl))
          return (
            <details key={w.id}>
              <summary className="cursor-pointer">
                {w.title} ·{' '}
                {!rows.length
                  ? '待复测'
                  : hits.length
                    ? '正文引用 ' +
                      hits.filter((r) => r.citeType === 'cited').length +
                      ' · 仅检索 ' +
                      hits.filter((r) => r.citeType !== 'cited').length
                    : '本轮 ' + rows.length + ' 次发布后回答未匹配登记链接'}
              </summary>
              {hits.map(evidence)}
              <button
                className={link}
                onClick={() => {
                  setActiveWorkId(w.id)
                  setView('studio')
                }}
              >
                查看发布记录
              </button>
            </details>
          )
        })}
      </section>}
    </div>
  )
}
