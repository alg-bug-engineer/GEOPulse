import {Advice} from './Advice'
import React from 'react'
import {
  contentAngle, nextSteps,
  pageKey,
  webBaseline,
  matchSearch,
  readableTitle,
} from '../../../../shared/metrics/coverage.js'
import { useAppStore } from '../store/useAppStore'
import type { SearchRun, SourceGapsData } from '../../shared-types'

type Answer = SourceGapsData['evidence'][number]
const providers: Record<string, string> = {
  baidu: '百度',
  tavily: 'Tavily',
  volcano: '火山',
  deepseek: 'DeepSeek',
}
export function Brief({ answers, cycle }: { answers?: Answer[]; cycle?: number }) {
  const {
    currentProjectId,
    projects,
    sourceGaps,
    batches,
    setView,
    setDiagTab,
    openConvDrawer,
    setDrawerTab,
    workItems,
    refreshProjectData,
    setActiveWorkId,
    showToast,
    setModalOpen,
    targetAI,
    aim,
    aimRound,
  } = useAppStore()
  const project = projects.find((p) => p.id === currentProjectId)
  const all = sourceGaps?.evidence || []
  const batch = batches.find((b) => all.some((a) => a.batchId === b.id))
  const latest = all.filter((a) => a.batchId === batch?.id)
  const rows = answers || latest.filter((a) => !targetAI || a.platform === targetAI)
  const [ai,setAI]=React.useState(false)
  const [history, set] = React.useState<SearchRun[]>([])
  React.useEffect(() => {
    let live = true
    set([])
    if (currentProjectId)
      window.geopulse.search
        .recent(currentProjectId)
        .then((r) => {
          if (live) set(r)
        })
        .catch(() => {})
    return () => {
      live = false
    }
  }, [currentProjectId])
  if (!project) return null
  const { best, namedVideoQuestions, target, evidence, mixed, video } = nextSteps(rows)
  const name = project.name
  const web = webBaseline(history, name) as SearchRun[]
  const missing = web.length > 0 && !web.some((r) => r.hits.some((h) => h.match === '官网'))
  const search = (term: string) => {
    if (!answers) aimRound('')
    sessionStorage.setItem('probe:' + currentProjectId, term)
    setView('search')
  }
  const headline = !rows.length
    ? '先建立检测基线'
    : best
      ? '优先做' + best.channel + best.format
      : target
        ? '先小规模试做' + target.channel + target.format
        : '先补充自然选型题，再决定投放渠道'
  const {title:titleHint,action} = contentAngle(project,evidence?.answer,target?.format)
  const why = best
    ? '有 ' + best.unprompted + ' 道未指定该渠道的不同问题引用了这里的内容，但未命中品牌。'
    : target
      ? '目前仅在点名渠道的题目中发现缺口，先验证自然曝光。'
      : '当前没有足够的直接引用缺口证据。'
  const query = evidence?.answer.fanoutQueries[0] || evidence?.answer.promptText || name
  const matches=web.flatMap(run=>matchSearch(run,rows))
  const inspect = async (a: Answer) => {
    await openConvDrawer(a.id)
    setDrawerTab('sources')
  }
  const create = async (identity: boolean) => {
    const a = identity ? mixed[0] || rows[0] : evidence?.answer
    const title = identity ? name + '｜核对官网与品牌身份' : target.channel+' · '+titleHint
    const channel = identity ? '品牌官网' : target.key
    try {
      const item =
        workItems.find((w) => w.title === title && w.batchId === a?.batchId) ||
        (await window.geopulse.studio.createWorkItem({
          projectId: currentProjectId,
          batchId: a?.batchId,
          title,
          targetChannels: channel,
          priority: identity ? 'P0' : 'P1',
          tag: identity ? '品牌可见度' : '渠道验证',
          why: identity
            ? mixed.length +
              ' 次身份混淆。' +
              web
                .map(
                  (r) =>
                    providers[r.engine] +
                    ' 搜 ' +
                    r.query +
                    ' 官网命中 ' +
                    r.hits.filter((h) => h.match === '官网').length +
                    '/' +
                    r.hits.length,
                )
                .join('；')
            : why + ' ' + a.platform + ' · ' + a.promptText,
          winningPattern: identity
            ? '在首页写明品牌全称、品类和官网，补充与易混名称的区别，再用相同搜索词核验。'
            : action + ' 参考 ' + evidence.label + ' ' + evidence.url,
          impactDesc: '登记发布链接，复测原题与未指定渠道的选型题',
          effortDesc: '先验证一篇或一条',
        }))
      await refreshProjectData(currentProjectId)
      setActiveWorkId(item.id)
      setView('studio')
    } catch (e) {
      showToast(String(e), 'error')
    }
  }
  return (
    <section className="brief13">
      <header>
        <strong>本轮行动建议</strong><div className="segment12">
          <button aria-pressed={!ai} onClick={()=>setAI(false)} title="按本轮未指定渠道、正文引用未命中品牌的不同问题数排序。选题根据原题和品牌资料拼合。">本地规则</button>
          <button aria-pressed={ai} onClick={()=>setAI(true)}>AI 建议</button>
        </div>
        <span>
          {cycle || batch?.cycleNumber ? '第 ' + (cycle || batch?.cycleNumber) + ' 轮 · ' : ''}
          {rows.length} 次有效回答
        </span>
        {!answers && (
          <div className="segment12 ml-auto">
            {['', ...new Set(latest.map((a) => a.platform))].map((t) => (
              <button key={t} aria-pressed={targetAI === t} onClick={() => aim(t)}>
                {t || '全部平台'}
              </button>
            ))}
          </div>
        )}
      </header>
      {ai ? <Advice project={project} rows={rows}/> : <div className="prior13">
        <div>
          <h2>{headline}</h2>
          <p>
            {why}{' '}
            {video && video.cited>0 && namedVideoQuestions>0 && !video.unprompted &&
              '抖音视频有 '+video.cited+' 次正文引用，其中点名抖音的原题有 '+namedVideoQuestions+' 道。'+(best?'先做图文，再验证视频。':'暂不建议批量拍摄。')}
          </p>
          {evidence && (
            <>
              <div className="topic14"><b>{titleHint}</b><p>{action}</p></div>
              <button className="proof13" onClick={() => inspect(evidence.answer)}>
                查看依据 · {evidence.answer.platform}「
                {readableTitle(evidence.title) || evidence.answer.promptText}」↗
              </button>
            </>
          )}
          <footer>
            {evidence ? (
              <button onClick={() => create(false)}>建立{target.channel}任务</button>
            ) : (
              <button onClick={() => setModalOpen('patrol', true)}>新建检测</button>
            )}
            {evidence && <button onClick={() => search(query)}>验证同题搜索结果 →</button>}
            {!answers && (
              <button
                onClick={() => {
                  aimRound('')
                  setDiagTab('plan')
                  setView('diagnosis')
                }}
              >
                全部分析 →
              </button>
            )}
          </footer>
        </div>
        <div>
          <h3>{mixed.length || missing ? '品牌识别风险' : '核对官网搜索表现'}</h3>
          {!!mixed.length && (
            <button className="proof13" onClick={() => openConvDrawer(mixed[0].id)}>
              {mixed.length} / {rows.length} 次回答存在品牌混淆 · 查看原题 ↗
            </button>
          )}
          <p>近期品牌名搜索 · 独立于 AI 检测轮次</p>
          {web.map((r) => (
            <p key={r.engine}>
              <b>{providers[r.engine]}</b>　官网命中 {r.hits.filter((h) => h.match === '官网').length} /{' '}
              {r.hits.length}　{new Date(r.at).toLocaleDateString()}
            </p>
          ))}
          {web.length>0&&rows.length>0&&<p>品牌搜索结果与当前 AI 信源匹配 {new Set(matches.map(r=>r.key)).size} 个网址（含仅检索）。</p>}
          {!web.length ? <p>暂无品牌名搜索记录</p> : missing && <p>以上搜索结果均未出现官网</p>}
          <footer>
            <button onClick={() => search(name)}>复查品牌名</button>
            {!!(missing || mixed.length) && <button onClick={() => create(true)}>建立官网任务</button>}
          </footer>
        </div>
      </div>}
    </section>
  )
}

export function SearchBridge({ run, edit }: { run?: SearchRun; edit: (q: string) => void }) {
  const {
    sourceGaps,
    targetAI,
    aim,
    batches,
    openConvDrawer,
    setDrawerTab,
    setView,
    setDiagTab,
    currentProjectId,
    refreshProjectData,
    setActiveWorkId,
    workItems,
    showToast,
    targetRound,
  } = useAppStore()
  const all = sourceGaps?.evidence || []
  const batch =
    batches.find((b) => b.id === targetRound) || batches.find((b) => all.some((a) => a.batchId === b.id))
  const latest = all.filter((a) => a.batchId === batch?.id)
  const rows = latest.filter((a) => !targetAI || a.platform === targetAI)
  const refs = matchSearch(run, rows) as { answer: Answer; key: string; citeType: string }[]
  const cited = refs.filter((r) => r.citeType === 'cited')
  const words = [
    ...new Set(
      rows
        .filter((a) => a.misidentified || !a.recommended)
        .flatMap((a) => (a.fanoutQueries.length ? a.fanoutQueries : [a.promptText])),
    ),
  ].slice(0, 4)
  const selected = cited[0] || refs[0]
  const create = async () => {
    if (!run) return
    const title = '核实搜索可见度 · ' + run.query
    try {
      const task =
        workItems.find((w) => w.title === title && w.batchId === batch?.id) ||
        (await window.geopulse.studio.createWorkItem({
          projectId: currentProjectId,
          batchId: batch?.id,
          title,
          tag: '搜索验证',
          targetChannels: '品牌官网',
          priority: 'P1',
          why:
            (providers[run.engine] || run.engine) +
            ' · ' +
            run.at +
            ' · 官网命中 ' +
            run.hits.filter((h) => h.match === '官网').length +
            '/' +
            run.hits.length +
            '，与' +
            (targetAI || '全平台') +
            '本轮正文引用匹配 ' +
            cited.length +
            ' 次。',
          winningPattern:
            '围绕「' +
            run.query +
            '」补充官网可验证的答案。对照搜索结果 ' +
            run.hits
              .slice(0, 3)
              .map((h) => h.title + ' ' + h.url)
              .join('；'),
          impactDesc: '用相同引擎和检索词复查官网曝光，并复测原题',
          effortDesc: '核查一个页面',
        }))
      await refreshProjectData(currentProjectId)
      setActiveWorkId(task.id)
      setView('studio')
    } catch (e) {
      showToast(String(e), 'error')
    }
  }
  return (
    <div className="brief13">
      <header>
        <strong>用实测问题验证搜索表现</strong>
        <select
          className="ml-auto bg-transparent"
          aria-label="关联 AI 平台"
          value={targetAI}
          onChange={(e) => aim(e.target.value)}
        >
          <option value="">全部平台</option>
          {[...new Set(latest.map((a) => a.platform))].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </header>
      <div className="p-4 space-y-2">
        {run && !run.error && run.engine !== 'local' && (
          <>
            <b>
              {providers[run.engine] || run.engine} · {run.query}　与第 {batch?.cycleNumber || '—'} 轮按网址匹配
            </b>
            <p>
              同页正文引用 {cited.length} 次 · 仅检索 {refs.length - cited.length} 次。
              {!run.hits.some((h) => h.match === '官网')
                ? '本次未见官网，先核对排名靠前的标题和官网内容是否回答了同一问题。'
                : !refs.some(
                      (r) =>
                        run.hits.some((h) => h.match === '官网' && pageKey(h.url) === r.key) &&
                        r.citeType === 'cited',
                    )
                  ? '官网可搜到，但这些官网页面未匹配正文引用。补充可核验的对比数据后复测。'
                  : '官网页面已匹配正文引用，核对回答是否正确识别品牌。'}
            </p>
            <button className="proof13 mr-4" onClick={create}>
              转为官网优化任务 →
            </button>
            {selected && (
              <button
                className="proof13"
                onClick={async () => {
                  await openConvDrawer(selected.answer.id)
                  setDrawerTab('sources')
                }}
              >
                查看匹配问答 · {selected.answer.promptText} ↗
              </button>
            )}
          </>
        )}
        {run?.engine === 'local' && (
          <p>当前仅查询已有信源。切换联网服务后，可检查同一页面是否也出现在公开搜索结果中。</p>
        )}
        <p>来自本轮未推荐或混淆回答的检索词与原题 · 点击填入</p>
        <div className="flex flex-wrap gap-2">
          {words.map((q) => (
            <button
              className="max-w-72 truncate rounded border border-zinc-200 dark:border-zinc-700 px-2 py-1"
              title={q}
              key={q}
              onClick={() => edit(q)}
            >
              {q}
            </button>
          ))}
          <button
            className="proof13"
            onClick={() => {
              setDiagTab('plan')
              setView('diagnosis')
            }}
          >
            查看渠道建议 →
          </button>
        </div>
      </div>
    </div>
  )
}
