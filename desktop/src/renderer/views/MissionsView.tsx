import type { PatrolSchedule, PatrolInterruption } from '../../shared-types'
import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

const BATCH_STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  queued: { label: '等待执行', cls: 'bg-blue-50 text-accent dark:bg-blue-950/60' },
  running: { label: '后台运行中', cls: 'bg-blue-50 text-accent dark:bg-blue-950/60' },
  paused: { label: '已暂停', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  completed: { label: '已完成', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  partial: { label: '部分完成', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  aborted: { label: '已中止', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' }
}

export const MissionsView: React.FC = () => {
  const { openHosted, setView, batches, patrolProgress: globalProgress, patrolLogs: globalLogs, currentProjectId, refreshProjectData, setModalOpen, showToast } =
    useAppStore()
  const [plan, setPlan] = useState<PatrolSchedule>()
  const [interruptions, setInterruptions] = useState<PatrolInterruption[]>([])
  const [busy, setBusy] = useState(false)
  const notifyFailure = (error: unknown) => showToast(error instanceof Error ? error.message : '操作失败，请重试', 'error')
  const resolveOccurrence = async (dueAt: string, run: boolean) => {
    setBusy(true)
    try {
      await window.geopulse.schedule.resolve(currentProjectId, dueAt, run)
      setPlan(await window.geopulse.schedule.get(currentProjectId))
      await refreshProjectData(currentProjectId)
    } catch (e) { notifyFailure(e) } finally { setBusy(false) }
  }
  const modalOpen = useAppStore(s => s.patrolModalOpen)
  useEffect(() => {
    if (modalOpen) return
    let live = true
    setPlan(undefined)
    let previous = ''
    const refresh = () => window.geopulse.schedule.get(currentProjectId).then(value => {
      if (!live) return
      const state = JSON.stringify(value) || ''
      if (state !== previous && value?.waiting?.length) void refreshProjectData(currentProjectId)
      previous = state
      setPlan(value)
    })
    void refresh()
    const timer = setInterval(refresh, 15000)
    return () => { live = false; clearInterval(timer) }
  }, [currentProjectId, modalOpen])
  const patrolProgress = globalProgress?.projectId === currentProjectId ? globalProgress : null
  const [selectedBatchId, setSelectedBatchId] = useState('')

  useEffect(() => {
    if (patrolProgress?.batchId) {
      setSelectedBatchId(patrolProgress.batchId)
    } else if (batches.length > 0 && (!selectedBatchId || !batches.some((b) => b.id === selectedBatchId))) {
      setSelectedBatchId(batches[0].id)
    }
  }, [patrolProgress?.batchId, currentProjectId])

  const activeBatch = batches.find((b) => b.id === selectedBatchId) || (patrolProgress ? null : batches[0]) || null
  const isLiveBatch = Boolean(patrolProgress && (!activeBatch || patrolProgress.batchId === activeBatch.id))
  const patrolLogs = isLiveBatch ? globalLogs : []
  const isRunning = isLiveBatch && patrolProgress?.status === 'running'
  const isPaused = isLiveBatch && patrolProgress?.status === 'paused'
  const queueBusy = globalProgress?.status === 'running' || globalProgress?.status === 'paused'
  const recoverable = activeBatch?.recoverable && ['partial','paused'].includes(activeBatch.status)
  const uncertain = activeBatch?.uncertainTasks || 0
  const missing = activeBatch ? activeBatch.totalTasks - activeBatch.completedTasks : 0
  const canRetry = recoverable && missing > 0 && !isRunning && !isPaused
  const retry = async (confirm = false) => {
    if (!activeBatch || busy) return
    if (confirm && !window.confirm(`已逐条核对原会话？本次将重新发送 ${uncertain} 条提交结果未知的问题，可能产生重复回答，同时补采其余缺项。`)) return
    setBusy(true)
    try {
      await window.geopulse.patrol.retryMissing(activeBatch.id, confirm)
      showToast('已按原批次启动补采', 'info')
    } catch (e) { notifyFailure(e) } finally { setBusy(false) }
  }
  useEffect(() => {
    let live = true
    setInterruptions([])
    if (activeBatch && recoverable) {
      void window.geopulse.patrol.interruptions(activeBatch.id).then(rows => {
        if (live) setInterruptions(rows)
      })
    }
    return () => { live = false }
  }, [activeBatch?.id, activeBatch?.status, recoverable, uncertain])

  const progressEntries = isLiveBatch && patrolProgress ? Object.entries(patrolProgress.platformProgress || {}) : []
  const historicalStats = activeBatch?.platformStats || []

  const totalTasks = isLiveBatch && patrolProgress ? patrolProgress.totalTasks : activeBatch?.totalTasks || 0
  const doneTasks = isLiveBatch && patrolProgress ? patrolProgress.completedTasks : activeBatch?.completedTasks || 0
  const ambiguous = activeBatch?.ambiguousLegacy || doneTasks > totalTasks
  const pct = totalTasks > 0 && !ambiguous ? Math.round((doneTasks / totalTasks) * 100) : null

  return (
    <div className="space-y-4">
      {plan && <div className="rounded-lg border border-zinc-200 dark:border-zinc-700 p-3 text-xs">
        定时检测 · {plan.weekday < 0 ? '每天' : '每周' + '日一二三四五六'[plan.weekday]} {plan.time} {plan.timeZone} · {plan.options.platforms.join(' / ')}
        {plan.result && <span>　最近计划 {plan.last} · {plan.result}</span>}
        <button className="ml-4 text-rose-600" onClick={async () => {
          if (plan.waiting?.length && !window.confirm('取消此定时计划及所有尚未执行的排队任务？')) return
          await window.geopulse.schedule.set(currentProjectId, null)
          setPlan(undefined)
          await refreshProjectData(currentProjectId)
        }}>取消定时</button>
        {plan.waiting?.map(row => (
          <div className="mt-2 flex flex-wrap items-center gap-3" key={row.dueAt}>
            <span>{new Date(row.dueAt).toLocaleString('zh-CN', {timeZone:plan.timeZone})} · {row.message}</span>
            {row.status !== 'queued' && (
              <button className="text-accent" disabled={busy} onClick={() => resolveOccurrence(row.dueAt,true)}>
                {row.status === 'confirm' ? '确认补跑' : '重新排队'}
              </button>
            )}
            <button className="text-rose-600" disabled={busy} onClick={() => resolveOccurrence(row.dueAt,false)}>取消本次</button>
          </div>
        ))}
      </div>}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">采集任务</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            每完成一题就能查看回答。检测时请保持应用运行。
            <button className="text-accent underline" onClick={() => setView('vault')}>查看问答记录 →</button> · <button className="text-accent underline" onClick={() => openHosted('review')}>选择已采集原文，估算托管判读费用 →</button>
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {isRunning && (
            <button
              onClick={async () => {
                await window.geopulse.patrol.pause()
                showToast('已发送暂停信号，当前任务完成后挂起', 'info')
              }}
              className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px] font-medium cursor-pointer"
            >
              暂停队列
            </button>
          )}
          {isPaused && patrolProgress?.captchaAccountId && (
            <button className="text-xs text-rose-600" onClick={() => setModalOpen('captcha', true)}>
              处理 {patrolProgress.captchaPlatform} 登录或验证
            </button>
          )}
          {isPaused && !patrolProgress?.captchaAccountId && (
            <button
              onClick={async () => {
                await window.geopulse.patrol.resume()
                showToast('队列已恢复运行', 'success')
              }}
              className="px-3 py-1.5 rounded-md bg-emerald-600 text-white text-[12px] font-medium cursor-pointer"
            >
              恢复队列
            </button>
          )}
          {(isRunning || isPaused) && (
            <button
              onClick={async () => {
                if (!window.confirm('确认中止当前巡检批次？已采集的样本将保留在证据库中。')) return
                await window.geopulse.patrol.stop()
                if (currentProjectId) await refreshProjectData(currentProjectId)
                showToast('已中止当前巡检批次', 'warning')
              }}
              className="px-3 py-1.5 rounded-md border border-rose-300 text-rose-600 text-[12px] font-medium cursor-pointer"
            >
              中止任务
            </button>
          )}
          {canRetry && missing > uncertain && (
            <button disabled={queueBusy || busy} onClick={() => retry()}
              className="px-3 py-1.5 rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[12px] font-medium disabled:opacity-50">
              仅补采缺项 ({missing - uncertain})
            </button>
          )}
          <button
            disabled={busy || !currentProjectId}
            onClick={() => setModalOpen('patrol', true)}
            className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            新建采集任务
          </button>
        </div>
      </div>

      {batches.length === 0 && !patrolProgress ? (
        <div className="p-10 rounded-lg bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-2.5">
          <div className="text-[13.5px] font-semibold">暂无巡检批次记录</div>
          <p className="text-[12px] text-zinc-500">
            请先在题库添加问题，再到「平台账号」确认至少有一个账号已登录。
          </p>
          <button
            disabled={!currentProjectId}
            onClick={() => setModalOpen('patrol', true)}
            className="h-8 px-4 rounded-md bg-accent text-white text-[12px] font-medium disabled:opacity-50 cursor-pointer"
          >
            ▶ 发起首轮巡检
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* 历史批次列表 */}
          <div className="lg:col-span-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
              <h2 className="text-[13px] font-semibold">历史巡检批次 ({batches.length})</h2>
            </div>
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 max-h-[420px] overflow-y-auto">
              {batches.map((b) => {
                const st = BATCH_STATUS_LABEL[b.status] || { label: b.status, cls: 'bg-zinc-100 text-zinc-600' }
                const active = activeBatch?.id === b.id
                return (
                  <button
                    key={b.id}
                    onClick={() => setSelectedBatchId(b.id)}
                    className={`w-full p-3.5 text-left transition-colors cursor-pointer ${
                      active ? 'bg-blue-50/50 dark:bg-blue-950/20' : 'hover:bg-zinc-50 dark:hover:bg-zinc-950/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold">第 {b.cycleNumber} 轮巡检</span>
                      <span className={`px-2 py-0.5 rounded text-[10.5px] font-medium ${st.cls}`}>{st.label}</span>
                    </div>
                    <div className="mt-1 text-[11px] text-zinc-500 flex items-center justify-between font-mono">
                      <span>
                        {b.ambiguousLegacy ? `有效回答 ${b.completedTasks} 条 · 旧题位待核对` :
                          `成功 ${b.completedTasks} / 失败 ${b.failedTasks} / 共 ${b.totalTasks}`}
                      </span>
                      <span>{new Date(b.startedAt).toLocaleDateString('zh-CN')}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 选中批次平台进度与实时日志 */}
          <div className="lg:col-span-8 space-y-4">
            <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
              <div className="flex items-center justify-between text-[12.5px]">
                <div className="font-semibold">
                  {activeBatch ? `第 ${activeBatch.cycleNumber} 轮 · ` : ''}有效回答 {ambiguous
                    ? `${doneTasks} 条 · 旧题位待核对`
                    : `${doneTasks}/${totalTasks}（${pct === null ? '暂无样本' : pct + '%'}）`}
                </div>
                {activeBatch && (
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                      (BATCH_STATUS_LABEL[activeBatch.status] || { cls: 'bg-zinc-100 text-zinc-600' }).cls
                    }`}
                  >
                    {(BATCH_STATUS_LABEL[activeBatch.status] || { label: activeBatch.status }).label}
                  </span>
                )}
              </div>
              {!ambiguous && <div className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                <div className="h-full bg-zinc-900 dark:bg-zinc-100 transition-all" style={{ width: `${pct || 0}%` }} />
              </div>}

              {activeBatch?.legacy && <p className="text-xs text-zinc-500">旧口径批次，原题位无法完整还原，请核对历史记录。</p>}
              {canRetry && queueBusy && <p className="text-xs text-zinc-500">其他批次正在运行或暂停，结束后可补采本轮。</p>}
              {interruptions.length > 0 && activeBatch && (
                <div className="rounded-md bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200 space-y-2">
                  {interruptions.map(item => (
                    <div className="flex items-center gap-2" key={item.taskId}>
                      <span className="break-all">{item.platform} · {item.code === 'SUBMISSION_UNCONFIRMED' ? '提交待确认' :
                        item.code === 'LOGIN_REQUIRED' ? '待登录' : '待验证'} · {item.prompt}</span>
                      {item.canInspect && <button className="shrink-0 underline" onClick={() =>
                        window.geopulse.patrol.inspect(activeBatch.id,item.taskId).catch(notifyFailure)}>打开原会话</button>}
                    </div>
                  ))}
                  {canRetry && uncertain > 0 && <>
                    <p>请核对平台会话记录。普通补采会跳过这 {uncertain} 条提交结果未知的问题。</p>
                    <button className="font-medium underline disabled:opacity-50" disabled={queueBusy || busy}
                      onClick={() => retry(true)}>核对后重发并补采全部缺项</button>
                  </>}
                  {canRetry && interruptions.some(i => i.code !== 'SUBMISSION_UNCONFIRMED') &&
                    <button onClick={() => setView('platforms')} className="underline">请先前往平台账号完成登录或验证</button>}
                </div>
              )}
              {progressEntries.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 text-[12px]">
                  {progressEntries.map(([accId, p]) => {
                    const subPct = p.total > 0 ? Math.round((p.done / p.total) * 100) : 0
                    return (
                      <div
                        key={accId}
                        className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 space-y-1.5"
                      >
                        <div className="flex justify-between font-medium">
                          <span>{p.platform}</span>
                          <span className="font-mono text-zinc-600 dark:text-zinc-300">
                            {p.done}/{p.total} 成功
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div className="h-full bg-accent transition-all" style={{ width: `${subPct}%` }} />
                        </div>
                        <div className="text-[11px] text-zinc-500 truncate">{p.detail || p.state}</div>
                      </div>
                    )
                  })}
                </div>
              ) : historicalStats.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 text-[12px]">
                  {historicalStats.map((st) => {
                    const okPct = st.total > 0 ? Math.round((st.success / st.total) * 100) : 0
                    return (
                      <div
                        key={st.platformKey}
                        className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 space-y-1.5"
                      >
                        <div className="flex justify-between font-medium">
                          <span>{st.platform}</span>
                          <span className="font-mono text-emerald-600 dark:text-emerald-400">
                            {st.success}/{st.total} 成功
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div className="h-full bg-emerald-600 transition-all" style={{ width: `${okPct}%` }} />
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          总题数 {st.total} · 异常/超时 {st.failed}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="text-[12px] text-zinc-400 py-3">该批次暂无分平台明细记录</div>
              )}
            </div>

            {/* 实时采集终端日志 */}
            <div className="rounded-lg bg-zinc-950 border border-zinc-800 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-zinc-800 flex items-center justify-between text-[11.5px] text-zinc-400">
                <span>检测动态</span>
                <span className="font-mono">{patrolLogs.length} 条记录</span>
              </div>
              <div className="p-3 max-h-[240px] overflow-y-auto font-mono text-[11px] space-y-1">
                {patrolLogs.length === 0 ? (
                  <div className="text-zinc-500">本轮暂无检测动态</div>
                ) : (
                  patrolLogs.map((log, i) => (
                    <div
                      key={i}
                      className={
                        log.level === 'err'
                          ? 'text-rose-400'
                          : log.level === 'warn'
                            ? 'text-amber-300'
                            : log.level === 'ok'
                              ? 'text-emerald-400'
                              : 'text-zinc-300'
                      }
                    >
                      <span className="text-zinc-500 mr-2">[{log.time}]</span>
                      {log.msg}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
