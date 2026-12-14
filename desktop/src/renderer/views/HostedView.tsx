import React, { useEffect, useRef, useState } from 'react'
import type { Balance, Feature, HostedPreview, HostedResult, Receipt, Selection } from '../../hosted-types'
import type { Conversation } from '../../shared-types'
import { useAppStore } from '../store/useAppStore'

const box = 'rounded-lg border border-zinc-200 dark:border-zinc-800 p-5 bg-white dark:bg-zinc-900 space-y-3'
const muted = 'text-zinc-500 dark:text-zinc-400 text-xs leading-5'
const btn =
  'border border-zinc-300 dark:border-zinc-700 rounded-md h-8 px-3 hover:border-blue-500 disabled:opacity-40'
const primary =
  'rounded-md bg-accent hover:bg-blue-700 text-white font-medium h-8 px-4 disabled:opacity-40 disabled:cursor-not-allowed'
const input = 'block w-full px-3 py-2 mt-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-transparent'
const features = { matrix: '生成题库', review: '判读原文', search: '网页搜索' }
const status = {
  settled: '已结算',
  reserved: '处理中',
  released: '已释放',
  rejected: '已拒绝',
  unknown: '待核对',
  expired: '报价过期'
}
const buckets: Record<string, string> = {
  trial: '试用',
  subscription: '订阅',
  legacy: '历史',
  purchase: '购买',
  admin: '后台调整',
  redeem: '兑换'
}
const fail = (e: unknown) => (e instanceof Error ? e.message.split('Error: ').at(-1)! : '操作未完成，请查看记录')

const labels: Record<string, string> = {
  brand: '品牌',
  aliases: '别名',
  misAliases: '混淆词',
  competitors: '竞品',
  ownedDomains: '官网域名',
  industry: '行业或品类',
  persona: '目标人群',
  sellingPoints: '产品特点',
  query: '查询词',
  question: '原题',
  answer: '回答原文',
  citations: '直接引用'
}
function PreviewFields({ preview }: { preview: HostedPreview }) {
  return (
    <div className="space-y-3 select-text text-xs">
      <div className="max-h-80 divide-y divide-zinc-200 dark:divide-zinc-700 overflow-auto rounded-md bg-zinc-50 dark:bg-zinc-950 px-4">
        {preview.items.map(({ token, input }, index) => (
          <dl key={token} className="grid grid-cols-[78px_1fr] gap-y-2 py-4 leading-5">
            {preview.items.length > 1 && <dt className="col-span-2 font-semibold">第 {index + 1} 条</dt>}
            {Object.entries(input).map(([key, value]) => (
              <React.Fragment key={key}>
                <dt className="text-zinc-500">{labels[key] || key}</dt>
                <dd className="break-all whitespace-pre-wrap">
                  {Array.isArray(value)
                    ? value
                        .map((v) => (key === 'citations' ? '#' + v.id + ' ' + v.title + ' ' + v.url : String(v)))
                        .join(key === 'citations' ? '\n' : '、') || '无'
                    : String(value || '无')}
                </dd>
              </React.Fragment>
            ))}
          </dl>
        ))}
      </div>
      <details>
        <summary className="cursor-pointer text-zinc-500">查看原始字段</summary>
        <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all">
          {JSON.stringify(
            preview.items.map((x) => x.input),
            null,
            2
          )}
        </pre>
      </details>
    </div>
  )
}

export function HostedView() {
  const {
    projects,
    currentProjectId: projectId,
    batches,
    setView,
    hostedFeature: feature,
    openHosted,
    refreshProjectData,
    showToast
  } = useAppStore()
  const project = projects.find((p) => p.id === projectId)!
  const [email, setEmail] = useState(''),
    [balance, setBalance] = useState<Balance>(),
    [history, setHistory] = useState<Receipt[]>([])
  const [industry, setIndustry] = useState(project.promptGenCtx.industry || ''),
    [persona, setPersona] = useState(project.promptGenCtx.persona || ''),
    [sellingPoints, setSelling] = useState(project.promptGenCtx.sellingPoints || '')
  const [query, setQuery] = useState(''),
    [batch, setBatch] = useState(''),
    [rows, setRows] = useState<Conversation[]>([]),
    [ids, setIds] = useState<string[]>([])
  const [preview, setPreview] = useState<HostedPreview>(),
    [result, setResult] = useState<HostedResult>()
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(''),
    [chosen, setChosen] = useState<number[]>([])
  const alive = useRef(true),
    stop = useRef(false)
  const api = window.geopulse.hosted
  const service = balance?.services[feature]
  const priority = rows.filter(
    (r) => !r.humanAudited && (r.misidentified || r.needsReview || r.assessmentSource === 'rule')
  )
  const count = feature === 'review' ? ids.length : 1
  const total = (preview?.service.points ?? service?.points ?? 0) * count
  const valid =
    feature === 'matrix' ? !!industry.trim() : feature === 'search' ? !!query.trim() : count > 0 && count <= 100

  async function refresh() {
    const { account } = await window.geopulse.cloud.invoke({ type: 'state' })
    if (!alive.current) return
    setEmail(account?.email || '')
    setBalance(undefined)
    if (!account) {
      setHistory([])
      setResult(undefined)
      return
    }
    setHistory(await api.invoke({ projectId, type: 'history' }))
    setBalance(await api.invoke({ projectId, type: 'balance' }))
  }
  useEffect(() => {
    alive.current = true
    void refresh().catch((e) => setMessage(fail(e)))
    return () => {
      alive.current = false
      stop.current = true
    }
  }, [projectId])
  useEffect(() => {
    let active = true
    setIds([])
    setRows([])
    if (batch)
      void window.geopulse.vault
        .query({ projectId, batchId: batch, status: 'success' })
        .then((data: Conversation[]) => {
          if (active)
            setRows(data.filter((c) => c.status === 'success' && !c.historicalAttempt && c.batchId === batch))
        })
        .catch(() => {
          if (active) setMessage('读取失败，请重新选择批次')
        })
    return () => {
      active = false
    }
  }, [batch, projectId])
  async function action(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      await fn()
    } catch (e) {
      setMessage(fail(e))
    } finally {
      setBusy(false)
    }
  }
  async function prepare() {
    const selection: Selection =
      feature === 'matrix'
        ? { feature, industry, persona, sellingPoints }
        : feature === 'search'
          ? { feature, query }
          : { feature, ids }
    setResult(undefined)
    setPreview(await api.invoke({ projectId, type: 'preview', selection }))
  }
  function display(r: HostedResult) {
    setResult(r)
    setChosen(r.prompts?.map((_, i) => i) ?? [])
  }
  async function run() {
    if (!preview) return
    stop.current = false
    let done = 0
    setProgress('等待首笔回执')
    try {
      for (const item of preview.items) {
        if (!alive.current || stop.current) break
        setProgress('正在处理 ' + (done + 1) + ' / ' + count + '，已结算 ' + done + ' 条')
        const r = await api.invoke({
          projectId,
          type: 'confirm',
          token: item.token,
          maxPoints: preview.service.points
        })
        display(r)
        if (r.state !== 'settled' || r.message?.includes('未写入')) break
        done++
      }
    } finally {
      setPreview(undefined)
      setProgress('')
      if (alive.current) {
        if (done < count) setMessage('已完成 ' + done + ' 条，剩余任务已停止。请先核对记录。采集原文仍在本机。')
        else if (feature === 'review') showToast('已完成 ' + done + ' 条判读')
        if (feature === 'review') {
          setIds([])
          await refreshProjectData()
        }
        await refresh()
      }
    }
  }
  async function addPrompts() {
    const items = result?.prompts
      ?.filter((_, i) => chosen.includes(i))
      .map((p) => ({ stage: p.stage, text: p.text, persona: p.persona, intentLevel: p.intent, enabled: true }))
    if (!items?.length) return
    await window.geopulse.prompts.bulkUpsert(projectId, items)
    await refreshProjectData()
    setView('prompts')
  }
  return (
    <div className="max-w-5xl space-y-4 text-[12.5px]">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[18px] font-semibold">托管与额度</h1>
          <p className={muted}>
            {project.name} · 每次调用单独确认，无需开启项目同步。离开本页后停止后续调用，已提交的任务可查回执。
          </p>
        </div>
        <button className={btn + ' shrink-0'} disabled={busy} onClick={() => void action(refresh)}>
          刷新额度
        </button>
      </header>
      {message && (
        <p role="alert" className="text-rose-600 select-text">
          {message}
        </p>
      )}
      <div className="grid gap-4 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_260px] items-start">
        <section className={box}>
          <div className="flex border-b border-zinc-200 dark:border-zinc-800 gap-5">
            {(Object.keys(features) as Feature[]).map((k) => (
              <button
                key={k}
                disabled={busy}
                className={
                  'pb-3 border-b-2 ' +
                  (feature === k ? 'border-accent text-accent font-semibold' : 'border-transparent')
                }
                onClick={() => {
                  setPreview(undefined)
                  setResult(undefined)
                  setMessage('')
                  openHosted(k)
                }}
              >
                {features[k]}
              </button>
            ))}
          </div>
          {!preview ? (
            <fieldset disabled={busy} className="space-y-3 min-w-0">
              {feature === 'matrix' ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <label>
                      行业或品类
                      <input
                        className={input}
                        value={industry}
                        maxLength={250}
                        placeholder="例如，家用净水器"
                        onChange={(e) => setIndustry(e.target.value)}
                      />
                    </label>
                    <label>
                      目标人群（可选）
                      <input
                        className={input}
                        value={persona}
                        maxLength={1500}
                        onChange={(e) => setPersona(e.target.value)}
                      />
                    </label>
                  </div>
                  <label className="block">
                    产品特点（可选）
                    <textarea
                      className={input}
                      rows={3}
                      value={sellingPoints}
                      maxLength={5000}
                      onChange={(e) => setSelling(e.target.value)}
                    />
                  </label>
                  <p className={muted}>会同时发送品牌名和竞品名。生成后可勾选加入题库。</p>
                </>
              ) : feature === 'search' ? (
                <>
                  <label className="block">
                    查询词
                    <input
                      className={input}
                      placeholder="输入要检索的内容"
                      maxLength={400}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                  <p className={muted}>仅发送查询词。检索结果保存至本机搜索历史，不计入正文直接引用。</p>
                </>
              ) : (
                <>
                  <select
                    className={input}
                    aria-label="选择巡检批次"
                    value={batch}
                    onChange={(e) => setBatch(e.target.value)}
                  >
                    <option value="">选择巡检批次</option>
                    {batches
                      .filter((b) => b.projectId === projectId && b.completedTasks > 0)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          第 {b.cycleNumber} 轮 · {new Date(b.startedAt).toLocaleString()}
                        </option>
                      ))}
                  </select>
                  <p className={muted}>
                    仅发送所选题目、原文、直接引用与该轮品牌信息。新判读保留人工结论。额度不足时停止后续调用。
                  </p>
                  {!!rows.length && (
                    <>
                      <p className={muted}>
                        本轮有 {rows.length} 条有效回答
                        {service?.enabled ? '，全量预计 ' + service.points * rows.length + ' 点' : ''}
                        。每次最多选择 100 条。
                      </p>
                      {priority.length > 0 && (
                        <button
                          className="text-accent mr-3"
                          onClick={() => setIds(priority.slice(0, 100).map((r) => r.id))}
                        >
                          优先选取未复核的规则判读或存疑项（{Math.min(100, priority.length)}）
                        </button>
                      )}
                      <button
                        className="text-accent"
                        onClick={() => setIds(ids.length ? [] : rows.slice(0, 100).map((r) => r.id))}
                      >
                        {ids.length ? '清空选择' : '选择前 ' + Math.min(100, rows.length) + ' 条'}
                      </button>
                      <div className="max-h-60 overflow-auto space-y-2">
                        {rows.map((row) => (
                          <label key={row.id} className="flex gap-2 items-start">
                            <input
                              className="mt-1"
                              type="checkbox"
                              disabled={!ids.includes(row.id) && ids.length >= 100}
                              checked={ids.includes(row.id)}
                              onChange={(e) =>
                                setIds(e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id))
                              }
                            />
                            {row.platform} · {row.promptText}
                            {row.humanAudited
                              ? ' （已人工复核）'
                              : row.misidentified
                                ? ' （疑似错认）'
                                : row.needsReview
                                  ? ' （待核对）'
                                  : row.assessmentSource === 'rule'
                                    ? ' （规则判读）'
                                    : ''}
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}
              {service?.enabled ? (
                <p>
                  {service.provider} / {service.model} · {service.points} 点 × {count} 条，最多{' '}
                  <strong>{total} 点</strong>
                  {balance && total > balance.available ? ' · 可用点数不足' : ''}
                </p>
              ) : (
                <p className={muted}>
                  {email ? '当前服务暂未开放或权益不可用。' : '登录后可查看服务提供方与单价。'}
                </p>
              )}
              <button
                className={primary}
                disabled={!valid || !service?.enabled || !balance || balance.available < total}
                onClick={() => void action(prepare)}
              >
                预览发送内容与费用
              </button>
            </fieldset>
          ) : (
            <div className="space-y-3">
              <h2 className="font-semibold">确认本次发送</h2>
              <p>
                {preview.email} · 经 BrandCiteLab 转发给 {preview.service.provider} / {preview.service.model}
              </p>
              <p className={muted}>
                请检查所选内容是否含有敏感信息。确认后，平台将按以下内容报价并提交，报价单价或接收方变化时会自动停止。
              </p>
              <PreviewFields preview={preview} />
              <p>
                {preview.service.points} 点 × {preview.items.length} 条 · 上限 <b>{total} 点</b> ·{' '}
                {preview.service.priceVersion}
              </p>
              {progress ? (
                <div className="flex items-center justify-between gap-3">
                  {progress}
                  <button
                    className={btn}
                    onClick={() => {
                      stop.current = true
                    }}
                  >
                    停止后续调用
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button
                    className={primary}
                    disabled={busy || !balance || total > balance.available}
                    onClick={() => void action(run)}
                  >
                    确认发送，最多 {total} 点
                  </button>
                  <button className={btn} disabled={busy} onClick={() => setPreview(undefined)}>
                    返回修改
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
        <aside className="space-y-4">
          <section className={box}>
            <div className="flex justify-between items-center">
              <h2 className="font-semibold">平台额度</h2>
              <button className="text-accent" onClick={() => setView('cloud')}>
                {email ? '账号管理' : '登录云空间 →'}
              </button>
            </div>
            <p className={muted + ' break-all'}>{email || '登录后可使用已开通的服务'}</p>
            {balance && (
              <>
                <p>
                  <strong className="text-[22px] tabular-nums">{balance.available}</strong> 点可用 ·{' '}
                  {balance.reserved} 点冻结
                  {!!balance.retained && ` · 订阅到期保留 ${balance.retained} 点`}
                </p>
                {balance.buckets.map((b) => (
                  <p key={b.kind} className={muted + ' flex justify-between'}>
                    <span>{buckets[b.kind] || b.kind}</span>
                    <span>
                      {b.available} 可用 · {b.reserved} 冻结
                      {!!b.retained && ` · ${b.retained} 保留`}
                    </span>
                  </p>
                ))}
              </>
            )}
          </section>
          <section className={box}>
            <h2 className="font-semibold">本地与自备密钥</h2>
            <p className={muted}>各通道独立使用。本地规则和自备密钥不扣平台点数，第三方服务可能单独收费。</p>
            <button className="block text-accent" onClick={() => setView('llm')}>
              模型密钥与直连配置 →
            </button>
            <button className="block text-accent" onClick={() => setView('search')}>
              本机检索与直连搜索 →
            </button>
          </section>
        </aside>
      </div>
      {result && !busy && (
        <section className={box}>
          <h2 className="font-semibold">
            {features[result.feature]} · {status[result.state]} {result.message}
          </h2>
          {result.state === 'unknown' && <p>尚未收到最终回执，请在下方查询原单。查询不会重新计费。</p>}
          {result.prompts && (
            <>
              {result.prompts.map((p, i) => (
                <label key={i} className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={chosen.includes(i)}
                    onChange={(e) => setChosen(e.target.checked ? [...chosen, i] : chosen.filter((n) => n !== i))}
                  />
                  {p.stage} · {p.text}
                </label>
              ))}
              <button className={primary} disabled={!chosen.length} onClick={() => void action(addPrompts)}>
                加入题库（{chosen.length}）
              </button>
            </>
          )}
          {result.run && (
            <>
              <p>
                {result.run.query} · {result.run.hits.length} 条检索结果
              </p>
              {result.run.hits.map((hit) => (
                <div key={hit.rank}>
                  {hit.rank}. {hit.title} · {hit.match}
                  <div className={muted + ' select-text break-all'}>{hit.url}</div>
                </div>
              ))}
              <button className={btn} onClick={() => setView('search')}>
                查看搜索历史
              </button>
            </>
          )}
        </section>
      )}
      {!!history.length && (
        <section className={box}>
          <h2 className="font-semibold">本项目调用记录</h2>
          <p className={muted}>优先显示待核对记录，最多显示 100 条。查询仅取回原单结果，不再扣点。</p>
          {history.map((r) => (
            <div
              key={r.requestId}
              className="flex items-center justify-between gap-3 border-t border-zinc-100 dark:border-zinc-800 pt-3"
            >
              <div className="min-w-0 flex-1">
                {features[r.feature]} · {r.provider} / {r.model}
                <p className={muted + ' select-text break-all'}>
                  {new Date(r.created).toLocaleString()} · {r.requestId}
                </p>
              </div>
              <span>
                {status[r.state]} · {['released', 'expired', 'rejected'].includes(r.state) ? 0 : r.points} 点
              </span>
              <button
                className={btn}
                disabled={busy || ['released', 'expired', 'rejected'].includes(r.state)}
                onClick={() =>
                  void action(async () => {
                    setPreview(undefined)
                    display(await api.invoke({ type: 'lookup', projectId, requestId: r.requestId }))
                    await refreshProjectData()
                    await refresh()
                  })
                }
              >
                查询原单
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
