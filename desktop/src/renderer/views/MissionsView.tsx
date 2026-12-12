import React from 'react'
import { useAppStore } from '../store/useAppStore'

export const MissionsView: React.FC = () => {
  const { patrolProgress, patrolLogs, batches, setModalOpen, pushPatrolProgress, showToast } = useAppStore()

  const latestBatch = batches[0]
  const done = patrolProgress?.completedTasks ?? latestBatch?.completedTasks ?? 0
  const total = patrolProgress?.totalTasks ?? latestBatch?.totalTasks ?? 1
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  const status = patrolProgress?.status ?? latestBatch?.status ?? 'completed'
  const isRunning = status === 'running'
  const missingCount = patrolProgress?.missingCount ?? (latestBatch?.failedTasks || 0)

  const platformRows = patrolProgress
    ? Object.values(patrolProgress.platformProgress)
    : [
        { platform: '豆包（双账号轮询）', done: 2, total: 2, state: '已完成', detail: '原生 CDP 原始流完整采集 · 随机延迟 10–18s' },
        { platform: 'DeepSeek', done: 1, total: 1, state: '已完成', detail: '已自动触发四维指标分析与实体消歧检测' },
        { platform: '腾讯元宝', done: 1, total: 1, state: '已完成', detail: '公众号信源与引用链接完整提取' },
        { platform: 'Kimi', done: 1, total: 1, state: '已完成', detail: '支持限流缺项精准补采合并' }
      ]

  const handleTogglePause = async () => {
    const next = isRunning ? await window.geopulse.patrol.pause() : await window.geopulse.patrol.resume()
    if (next) pushPatrolProgress(next)
  }

  const handleRetryMissing = async () => {
    const next = await window.geopulse.patrol.retryMissing()
    if (next) {
      pushPatrolProgress(next)
      showToast('已启动缺项补采任务', 'success')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">后台采集任务队列</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            独立离屏进程静默执行，每完成一题即时落库，支持断点续跑与缺项精准补采。
          </p>
        </div>
        <div className="flex gap-2">
          {missingCount > 0 && (
            <button
              onClick={() => void handleRetryMissing()}
              className="px-3 py-1.5 rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[12px] font-medium cursor-pointer"
            >
              仅补采缺项 ({missingCount})
            </button>
          )}
          {patrolProgress && (status === 'running' || status === 'paused') && (
            <button
              onClick={() => void handleTogglePause()}
              className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px] font-medium cursor-pointer"
            >
              {isRunning ? '暂停队列' : '恢复队列'}
            </button>
          )}
          <button
            onClick={() => setModalOpen('patrol', true)}
            className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer"
          >
            新建采集任务
          </button>
        </div>
      </div>

      <div className="p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3">
        <div className="flex items-center justify-between text-[12.5px]">
          <div className="font-semibold">
            批次 #{latestBatch?.cycleNumber || 1} · 进度 {done}/{total} ({pct}%)
          </div>
          <span
            className={`px-2 py-0.5 rounded text-[11px] font-medium ${
              isRunning
                ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500'
            }`}
          >
            {isRunning ? '后台运行中' : status === 'paused' ? '已暂停' : '已完成'}
          </span>
        </div>
        <div className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
          <div className="h-full bg-zinc-900 dark:bg-zinc-100 transition-all" style={{ width: `${pct}%` }} />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 text-[12px]">
          {platformRows.map((r) => (
            <div
              key={r.platform}
              className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-1"
            >
              <div className="flex justify-between font-medium">
                <span>{r.platform}</span>
                <span
                  className={`font-mono ${
                    r.state === '已完成' ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                >
                  {r.done}/{r.total} · {r.state}
                </span>
              </div>
              <div className="text-[11px] text-zinc-500">{r.detail}</div>
            </div>
          ))}
        </div>
      </div>

      {patrolLogs.length > 0 && (
        <div className="p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-2">
          <div className="text-[12.5px] font-semibold">实时采集日志</div>
          <div className="max-h-56 overflow-y-auto font-mono text-[11px] space-y-1 bg-zinc-50 dark:bg-zinc-900 p-2.5 rounded border border-zinc-200 dark:border-zinc-800">
            {patrolLogs.map((l, idx) => (
              <div
                key={idx}
                className={
                  l.level === 'ok'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : l.level === 'err'
                    ? 'text-rose-600 dark:text-rose-400'
                    : l.level === 'warn'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-zinc-600 dark:text-zinc-400'
                }
              >
                [{l.time}] {l.msg}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
