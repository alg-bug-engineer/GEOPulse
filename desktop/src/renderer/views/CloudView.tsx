import React, { useEffect, useRef, useState } from 'react'
import type { CloudCommand, CloudScope, CloudState } from '../../cloud-types'
import type { Conversation } from '../../shared-types'
import { useAppStore } from '../store/useAppStore'

const panel = 'rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3'
const btn =
  'rounded-md border border-zinc-300 dark:border-zinc-700 px-3 h-8 hover:border-blue-500 disabled:opacity-40 disabled:cursor-not-allowed'
const primary =
  'rounded-md bg-accent text-white px-3.5 h-8 font-medium hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed'
const control = 'rounded-md border border-zinc-300 dark:border-zinc-700 h-8 px-2 bg-transparent min-w-0'
const hint = 'text-zinc-500 dark:text-zinc-400 leading-5'
const scopeNames = {
  answers: '回答原文',
  citations: '来源标题、网址及引用类型',
  publications: '已发布网址与时间',
  searches: '最近 20 次检索的引擎、时间及结果网址'
}
const minimal: CloudScope = { answers: false, citations: false, publications: false, searches: false }
const states = {
  pending: '排队中',
  sending: '上传中',
  synced: '已同步',
  conflict: '版本冲突',
  error: '同步暂停',
  deleted: '云端已删除'
}
const describe = (scope: CloudScope) =>
  (Object.keys(scopeNames) as (keyof CloudScope)[])
    .filter((k) => scope[k])
    .map((k) => scopeNames[k])
    .join('、')
const friendly = (err: unknown) =>
  err instanceof Error
    ? err.message
        .replace(/^Error invoking remote method [^:]+:[^']*'?:?\s*Error: /, '')
        .split('Error: ')
        .at(-1)
    : '操作未完成，请检查网络后重试'

function Fields({ value, onChange, allowed }: { allowed?:CloudScope; value: CloudScope; onChange: (scope: CloudScope) => void }) {
  return (
    <div className="space-y-2">
      <p>基础字段包含品牌与别名、竞品、官网域名、题位与题文、平台、采集时间、任务状态、判读及版本。</p>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {(Object.keys(scopeNames) as (keyof CloudScope)[]).map((key) => (
          <label className="flex gap-1.5 items-center" key={key}>
            <input
              type="checkbox"
              disabled={allowed && !allowed[key]} checked={value[key]}
              onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
            />
            {scopeNames[key]}
          </label>
        ))}
      </div>
      <p className={hint}>
        未授权的内容留在本机。没有原文的样本无法在云端复核。平台账号、登录信息、模型密钥、原会话地址、推理过程和内部备注不上传。
      </p>
    </div>
  )
}

export function CloudView() {
  const { projects, currentProjectId: projectId, batches, setView, setModalOpen, showToast } = useAppStore()
  const project = projects.find((p) => p.id === projectId)
  const [data, setData] = useState<CloudState>()
  const [email, setEmail] = useState(''),
    [code, setCode] = useState(''),
    [sent, setSent] = useState(false)
  const [brand, setBrand] = useState('')
  const [scope, setScope] = useState<CloudScope>(minimal)
  const [selected, select] = useState('')
  const [comparison, setComparison] = useState<{ batchId: string; version: number; prior: string }>()
  const [records, setRecords] = useState<Conversation[]>([])
  const [ids, setIds] = useState<string[]>([])
  const [working, busy] = useState(false),
    [error, fail] = useState('')
  const epoch = useRef(0),
    blocked = useRef(false)
  const account = data?.account,
    binding = data?.binding
  const runs = batches.filter((b) => ['completed', 'partial'].includes(b.status) && !b.ambiguousLegacy)
  const chosen = runs.find((b) => b.id === selected)
  const versions = new Map(data?.runs.map((r) => [r.batchId, r.frozenVersions]))
  const comparing = runs.find((r) => r.id === comparison?.batchId)
  const earlier = comparing
    ? runs.filter((b) => b.cycleNumber < comparing.cycleNumber).sort((a, b) => b.cycleNumber - a.cycleNumber)
        .flatMap((b) => (versions.get(b.id) || []).map((version) => ({
          key: JSON.stringify([b.id, version]), batchId: b.id, version,
          label: '第 ' + b.cycleNumber + ' 轮 · v' + version + ' · ' + new Date(b.startedAt).toLocaleDateString('zh-CN')
        })))
    : []
  const prior = earlier.find((r) => r.key === comparison?.prior)
  const invoke = async (cmd: CloudCommand, quiet = false) => {
    if (blocked.current) return
    const id = ++epoch.current
    if (!quiet) {
      blocked.current = true
      busy(true)
      fail('')
    }
    try {
      const result = await window.geopulse.cloud.invoke({ ...cmd, projectId: projectId || undefined })
      if (id !== epoch.current) return
      setData(result)
      if (cmd.type === 'code') {
        setSent(true)
        showToast('验证码已发送，请查收邮箱', 'info')
      }
      if (['logout', 'login', 'exchange', 'unbind', 'bind'].includes(cmd.type)) {
        setEmail('')
        setCode('')
        setSent(false)
        setBrand('')
        select('')
        setComparison(undefined)
        setScope(minimal)
      }
      if (cmd.type === 'upload') {
        select('')
        showToast('已提交所选轮次，请查看同步状态', 'success')
      }
    } catch (e) {
      if (id === epoch.current) fail(friendly(e) || '操作失败')
    } finally {
      if (!quiet) {
        blocked.current = false
        busy(false)
      }
    }
  }
  useEffect(() => {
    void invoke({ type: 'state' }, true)
    const timer = setInterval(() => void invoke({ type: 'state' }, true), 6000)
    return () => {
      epoch.current++
      clearInterval(timer)
    }
  }, [projectId])
  useEffect(() => {
    let live = true
    setRecords([])
    setIds([])
    if (selected)
      void window.geopulse.vault
        .query({ projectId, batchId: selected, status: 'success' })
        .then((rows: Conversation[]) => {
          if (live) setRecords(rows.filter((row) => row.status === 'success'))
        })
        .catch(() => {
          if (live) fail('无法读取这批问答，请重新选择')
        })
    return () => {
      live = false
    }
  }, [selected, projectId])
  const approve = (message: string, cmd: CloudCommand) => {
    if (window.confirm(message)) void invoke(cmd)
  }
  return (
    <div className="max-w-5xl space-y-4 text-[12.5px]">
      <header className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h1 className="text-[18px] font-semibold">云空间与报告</h1>
          <p className={hint}>在本机采集和复核，按项目决定哪些资料进入私有云空间。对外发布需要另行确认。</p>
        </div>
        <button className={btn} onClick={() => setModalOpen('report', true)} disabled={!project}>
          本机导出 HTML
        </button>
      </header>
      {error && (
        <p role="alert" className="text-rose-600 select-text">
          {error}
        </p>
      )}
      {data?.message && (
        <p role="status" className="text-amber-700 dark:text-amber-400">
          {data.message}
        </p>
      )}
      {!data ? (
        <p>正在读取本机授权…</p>
      ) : (
        <fieldset disabled={working} className="space-y-4">
          {!account ? (
            <section className={panel}>
              <h2 className="font-semibold text-sm">本地模式</h2>
              <p className={hint}>可继续查看历史、采集、写作和导出。登录 BrandCiteLab 不会自动上传本地项目。</p>
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void invoke(
                    sent
                      ? { type: 'login', email: email.trim(), code: code.trim() }
                      : { type: 'code', email: email.trim() }
                  )
                }}
              >
                <label className="flex flex-col gap-1">
                  邮箱
                  <input
                    required
                    autoComplete="email"
                    type="email"
                    className={control + ' w-56'}
                    value={email}
                    placeholder="name@company.com"
                    onChange={(e) => {
                      setEmail(e.target.value)
                      setCode('')
                      setSent(false)
                    }}
                  />
                </label>
                {sent && (
                  <label className="flex flex-col gap-1">
                    验证码
                    <input
                      required
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      className={control + ' w-28'}
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                    />
                  </label>
                )}
                <button className={primary}>{sent ? '登录此设备' : '发送验证码'}</button>
                {sent && (
                  <button
                    className={btn}
                    type="button"
                    onClick={() => invoke({ type: 'code', email: email.trim() })}
                  >
                    重新发送
                  </button>
                )}
                <button className={btn} type="button" onClick={() => invoke({ type: 'browser' })}>
                  浏览器登录 · Google
                </button>
              </form>
              {data.browserPending && (
                <p>
                  请核对浏览器中的授权码 <strong className="font-mono select-text">{data.browserCode}</strong>，一致后再确认绑定。
                  <button className="ml-2 text-accent" onClick={() => invoke({ type: 'exchange' })}>
                    已授权，完成登录 →
                  </button>
                </p>
              )}
            </section>
          ) : (
            <>
              <section className={panel}>
                <div className="flex flex-wrap justify-between items-center gap-3">
                  <div>
                    <h2 className="font-semibold text-sm select-text">
                      {account.email} ·{' '}
                      {data.offline ? '离线，显示上次记录' : account.plan === 'pro' ? 'Pro' : '免费账户'}
                    </h2>
                    <p className={hint}>
                      可用 {account.credits} 点
                      {account.balance && ` · 冻结 ${account.balance.reserved} 点`}
                      {!!account.balance?.retained && ` · 订阅到期保留 ${account.balance.retained} 点`}
                      {account.expiresAt
                        ? ' · 权益至 ' + new Date(account.expiresAt * 1000).toLocaleDateString('zh-CN')
                        : ''}
                      {'cancelAtPeriodEnd' in account && account.cancelAtPeriodEnd ? ' · 已取消续费' : ''}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button className={btn} onClick={() => invoke({ type: 'refresh' })}>
                      刷新权益
                    </button>
                    <button
                      className={btn}
                      onClick={() =>
                        approve('退出后停止本机云同步，未发送内容保留在此账号下。本地历史仍可查看。', {
                          type: 'logout'
                        })
                      }
                    >
                      退出账号
                    </button>
                    <button className={primary} onClick={() => invoke({ type: 'workspace' })}>
                      打开 Web 工作台 ↗
                    </button>
                  </div>
                </div>
                {!account.canSync && (
                  <p className={hint}>当前权益无法新增同步。可在工作台管理已有报告，或继续本机操作。</p>
                )}
              </section>
              {!project ? (
                <button className={btn} onClick={() => setModalOpen('project', true)}>
                  新建本机项目
                </button>
              ) : (
                <section className={panel}>
                  <h2 className="font-semibold text-sm">
                    {project.name} · {binding ? '已绑定 ' + binding.name : '仅存本机'}
                  </h2>
                  {!binding ? (
                    <>
                      <label>
                        云端品牌{' '}
                        <select className={control} value={brand} onChange={(e) => setBrand(e.target.value)}>
                          <option value="">新建「{project.name}」</option>
                          {data.brands.map((item) => (
                            <option value={item.id} key={item.id}>
                              {item.name} · #{item.id}
                            </option>
                          ))}
                        </select>
                      </label>
                      <p className={hint}>同名品牌也需要明确选择。绑定后只自动同步新批次，历史轮次可单独选择。</p>
                      <Fields value={scope} onChange={setScope} />
                      <button
                        disabled={!account.canSync || data.offline}
                        className={primary}
                        onClick={() =>
                          approve(
                            '授权将「' +
                              project.name +
                              '」的新批次同步至 ' +
                              account.email +
                              '？包含基础字段' +
                              (describe(scope) ? '及' + describe(scope) : '') +
                              '。',
                            { type: 'bind', scope, brandId: brand ? Number(brand) : undefined }
                          )
                        }
                      >
                        确认范围并绑定项目
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-3 items-center justify-between">
                        <p className={hint}>
                          新批次自动同步基础字段{describe(binding.scope) ? '及' + describe(binding.scope) : ''}
                          。调整范围请先解绑，已上传内容不受影响。
                        </p>
                        <button
                          className={btn}
                          onClick={() =>
                            approve('立即停止本项目的同步并清理本地同步缓存？云端批次和本机原始问答都会保留。', {
                              type: 'unbind'
                            })
                          }
                        >
                          停止同步并解绑
                        </button>
                      </div>
                      <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 flex gap-3 flex-wrap">
                        <button className={btn} onClick={() => invoke({ type: 'retry' })}>
                          重试待同步批次
                        </button>
                        <button className="text-accent" onClick={() => setView('missions')}>
                          查看本机采集任务 →
                        </button>
                      </div>
                      {batches.some(b=>b.ambiguousLegacy||b.status==='aborted') && <p className={hint}>中止的批次和旧题位待核对的批次仅保留在本机。</p>}
                      {runs.length === 0 ? (
                        <p className={hint}>完成首轮采集后可在这里查看同步版本。</p>
                      ) : (
                        <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
                          {runs.map((b) => {
                            const item = data.runs.find((r) => r.batchId === b.id)
                            const status = item ? states[item.state] : '仅本机'
                            return (
                              <li key={b.id} className="py-3">
                                <div className="flex gap-3 items-center justify-between flex-wrap">
                                  <div>
                                      <strong className="mr-2">第 {b.cycleNumber} 轮</strong>
                                    {new Date(b.startedAt).toLocaleDateString('zh-CN')} · {b.completedTasks}{' '}
                                    条有效回答
                                    <p className={hint}>
                                      {status}
                                      {item?.version ? ' · 私有版本 v' + item.version : ''}
                                      {item?.changed ? ' · 本机有变更，尚未同步' : ''}
                                      {item?.message ? ' · ' + item.message : ''}
                                    </p>
                                  </div>
                                  <div className="flex flex-wrap gap-3">
                                    {item?.state === 'conflict' && (
                                      <button
                                        className="text-amber-700"
                                        onClick={() =>
                                          approve(
                                            '用此设备保存的修订覆盖云端最新版本？已发布的报告仍保留原版本。',
                                            { type: 'resolve', batchId: b.id }
                                          )
                                        }
                                      >
                                        以本机为准
                                      </button>
                                    )}
                                    {item && ['error', 'conflict', 'pending'].includes(item.state) && (
                                      <button
                                        className="text-accent"
                                        onClick={() =>
                                          approve('放弃这一次待发送的修订？本地问答会保留。', {
                                            type: 'discard',
                                            batchId: b.id
                                          })
                                        }
                                      >
                                        放弃待发
                                      </button>
                                    )}
                                    {!!item?.frozenVersions?.length && (
                                      <select
                                        aria-label="离线导出历史版本"
                                        value=""
                                        className={control}
                                        onChange={(e) => {
                                          const value = e.target.value
                                          if (!value) return
                                          if (value.startsWith('compare-')) {
                                            select('')
                                            setComparison({ batchId: b.id, version: Number(value.slice(8)), prior: '' })
                                          } else {
                                            setComparison(undefined)
                                            void invoke({ type: 'exportFrozen', batchId: b.id, version: Number(value) })
                                          }
                                        }}
                                      >
                                        <option value="">离线导出版本</option>
                                        <optgroup label="保留原始对照">
                                          {item.frozenVersions.map((v) => <option key={v} value={v}>私有版本 v{v} · HTML</option>)}
                                        </optgroup>
                                        {runs.some((r) => r.cycleNumber < b.cycleNumber && versions.get(r.id)?.length) && (
                                          <optgroup label="自选对照轮次">
                                            {item.frozenVersions.map((v) => <option key={v} value={'compare-' + v}>私有版本 v{v} · 自选对照</option>)}
                                          </optgroup>
                                        )}
                                      </select>
                                    )}
                                    {item?.state === 'synced' && (
                                      <button
                                        className="text-accent"
                                        onClick={() => invoke({ type: 'workspace', batchId: b.id })}
                                      >
                                        预览云端版本 ↗
                                      </button>
                                    )}
                                    {item?.state !== 'deleted' &&
                                      item?.state !== 'sending' &&
                                      item?.state !== 'conflict' && (
                                        <button
                                          className={btn}
                                          disabled={!account.canSync}
                                          onClick={() => {
                                            setComparison(undefined)
                                            select(b.id === selected ? '' : b.id)
                                            setScope(minimal)
                                          }}
                                        >
                                          {selected === b.id
                                            ? '收起'
                                            : item?.version
                                              ? '更新范围与版本'
                                              : '选择补传内容'}
                                        </button>
                                      )}
                                    {!!item?.version && item.state !== 'deleted' && (
                                      <button
                                        className="text-rose-600"
                                        onClick={() =>
                                          approve(
                                            '删除这轮云端数据并撤销所有关联公开报告？删除后旧批次不能重新上传。本机原文保留，已缓存的云版本会清理。',
                                            { type: 'deleteRun', batchId: b.id }
                                          )
                                        }
                                      >
                                        删除云端批次
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {comparison?.batchId === b.id && item?.frozenVersions.includes(comparison.version) && (
                                  <div className="mt-3 border-l-2 border-accent bg-zinc-50 dark:bg-zinc-950 px-4 py-3 space-y-2">
                                    <div className="flex flex-wrap items-center gap-3">
                                      <label className="flex gap-2 items-center">
                                        对照轮次
                                        <select aria-label="对照轮次" className={control} value={prior?.key || ''}
                                          onChange={(e) => setComparison({ ...comparison, prior: e.target.value })}>
                                          <option value="">选择发布前的轮次和版本</option>
                                          {earlier.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                                        </select>
                                      </label>
                                      <span>→ 第 {b.cycleNumber} 轮 · v{comparison.version}</span>
                                      <button className={primary} disabled={!prior} onClick={() => prior && invoke({
                                        type: 'exportFrozen', batchId: b.id, version: comparison.version,
                                        baseline: { batchId: prior.batchId, version: prior.version }
                                      })}>导出对照 HTML</button>
                                      <button className="text-zinc-500" onClick={() => setComparison(undefined)}>取消</button>
                                    </div>
                                    <p className={hint}>使用本轮已同步的发布登记和两轮已授权的证据。仅生成本机副本，原报告和云端数据保持不变。</p>
                                  </div>
                                )}
                                {b.id === selected && chosen && (
                                  <div className="bg-zinc-50 dark:bg-zinc-950 rounded-md p-4 space-y-3 mt-3">
                                    <Fields allowed={binding.scope} value={scope} onChange={setScope} />
                                    {(scope.answers || scope.citations) && (
                                      <div className="space-y-2">
                                        <label className="flex items-center gap-2">
                                          <input
                                            type="checkbox"
                                            checked={!!records.length && ids.length === records.length}
                                            onChange={(e) =>
                                              setIds(e.target.checked ? records.map((c) => c.id) : [])
                                            }
                                          />
                                          全部勾选 · 已选 {ids.length}/{records.length} 条证据
                                        </label>
                                        <div className="max-h-52 overflow-y-auto">
                                          {records.map((c) => (
                                            <label key={c.id} className="flex items-start gap-2 py-1.5">
                                              <input
                                                className="mt-1"
                                                type="checkbox"
                                                checked={ids.includes(c.id)}
                                                onChange={(e) =>
                                                  setIds(
                                                    e.target.checked
                                                      ? [...ids, c.id]
                                                      : ids.filter((id) => id !== c.id)
                                                  )
                                                }
                                              />
                                              <span className="min-w-0">
                                                <strong>
                                                  {c.platform} · {c.promptText}
                                                </strong>
                                                <span className={'block truncate ' + hint}>
                                                  {c.answerMarkdown.slice(0, 160)}
                                                </span>
                                              </span>
                                            </label>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                    <p className={hint}>
                                      本次选择只用于第 {chosen.cycleNumber}{' '}
                                      轮，覆盖该轮私有版本的上传范围。资料进入私有工作台后，仍需单独预览并确认发布。
                                    </p>
                                    <button
                                      className={primary}
                                      disabled={(scope.answers || scope.citations) && !ids.length}
                                      onClick={() =>
                                        approve(
                                          '确认向 ' +
                                            account.email +
                                            ' 私有空间提交本轮基础字段' +
                                            (describe(scope) ? '及' + describe(scope) : '') +
                                            '？',
                                          {
                                            type: 'upload',
                                            batchIds: [b.id],
                                            scope,
                                            evidenceIds: scope.answers || scope.citations ? ids : []
                                          }
                                        )
                                      }
                                    >
                                      确认同步此轮
                                    </button>
                                  </div>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </>
                  )}
                </section>
              )}
            </>
          )}
        </fieldset>
      )}
    </div>
  )
}
