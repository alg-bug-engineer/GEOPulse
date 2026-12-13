import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

const BATCH_STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  running: { label: '后台运行中', cls: 'bg-blue-50 text-accent dark:bg-blue-950/60' },
  paused: { label: '已暂停', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  completed: { label: '已完成', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  partial: { label: '部分完成', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  aborted: { label: '已中止', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' }
}

export const MissionsView: React.FC = () => {
  const { batches, patrolProgress, patrolLogs, currentProjectId, refreshProjectData, setModalOpen, showToast } =
    useAppStore()
  const [selectedBatchId, setSelectedBatchId] = useState('')

  useEffect(() => {
    if (patrolProgress?.batchId) {
      setSelectedBatchId(patrolProgress.batchId)
    } else if (batches.length > 0 && (!selectedBatchId || !batches.some((b) => b.id === selectedBatchId))) {
      setSelectedBatchId(batches[0].id)
    }
  }, [batches, patrolProgress?.batchId])

  const activeBatch = batches.find((b) => b.id === selectedBatchId) || batches[0] || null
  const isLiveBatch = Boolean(patrolProgress && (!activeBatch || patrolProgress.batchId === activeBatch.id))
  const isRunning = patrolProgress?.status === 'running'
  const isPaused = patrolProgress?.status === 'paused'

  const progressEntries = isLiveBatch && patrolProgress ? Object.entries(patrolProgress.platformProgress || {}) : []
  const historicalStats = activeBatch?.platformStats || []

  const totalTasks = isLiveBatch && patrolProgress ? patrolProgress.totalTasks : activeBatch?.totalTasks || 0
  const doneTasks =
    isLiveBatch && patrolProgress
      ? patrolProgress.completedTasks + patrolProgress.failedTasks
      : (activeBatch?.completedTasks || 0) + (activeBatch?.failedTasks || 0)
  const pct = totalTasks > 0 ? Math.min(100, Math.round((doneTasks / totalTasks) * 100)) : 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">后台采集任务队列</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            独立离屏 Partition 静默执行（CDP + fetch 双通道 SSE 拦截），每完成一题即时落库，支持断点续跑与缺项精准补采。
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
          {isPaused && (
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
          {!isRunning && !isPaused && (patrolProgress?.missingCount || 0) > 0 && (
            <button
              onClick={async () => {
                await window.geopulse.patrol.retryMissing()
                showToast('已启动缺失/失败任务补采', 'info')
              }}
              className="px-3 py-1.5 rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[12px] font-medium cursor-pointer"
            >
              仅补采缺项 ({patrolProgress?.missingCount})
            </button>
          )}
          <button
            disabled={isRunning || !currentProjectId}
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
            请先确认当前项目已添加测试提问，且「平台账号」中至少有一个会话就绪的平台账号。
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
                        成功 {b.completedTasks} / 失败 {b.failedTasks} / 共 {b.totalTasks}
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
                  {activeBatch ? `第 ${activeBatch.cycleNumber} 轮 · 进度 ${doneTasks}/${totalTasks} (${pct}%)` : '实时队列'}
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
              <div className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                <div className="h-full bg-zinc-900 dark:bg-zinc-100 transition-all" style={{ width: `${pct}%` }} />
              </div>

              {progressEntries.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 text-[12px]">
                  {progressEntries.map(([accId, p]) => {
                    const subPct = p.total > 0 ? Math.round(((p.done + p.failed) / p.total) * 100) : 0
                    return (
                      <div
                        key={accId}
                        className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 space-y-1.5"
                      >
                        <div className="flex justify-between font-medium">
                          <span>{p.platform}</span>
                          <span className="font-mono text-zinc-600 dark:text-zinc-300">
                            {p.done + p.failed}/{p.total}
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
                <span>实时 CDP / 网络采集日志</span>
                <span className="font-mono">{patrolLogs.length} 条记录</span>
              </div>
              <div className="p-3 max-h-[240px] overflow-y-auto font-mono text-[11px] space-y-1">
                {patrolLogs.length === 0 ? (
                  <div className="text-zinc-500">等待调度任务启动日志输出...</div>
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
