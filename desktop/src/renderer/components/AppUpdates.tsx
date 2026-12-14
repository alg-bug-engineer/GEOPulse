import React, { useEffect, useState } from 'react'
import type { AppUpdateStatus } from '../../update-types'

export function useAppUpdates() {
  const [status, setStatus] = useState<AppUpdateStatus>()
  const [error, setError] = useState('')
  const [hidden, setHidden] = useState('')
  useEffect(() => {
    let active = true
    const receive = (next: AppUpdateStatus) => {
      if (active) {
        setError('')
        setStatus((old) => (old && old.revision > next.revision ? old : next))
      }
    }
    const off = window.geopulse.updates.onChange(receive)
    void window.geopulse.updates
      .status()
      .then(receive)
      .catch(() => {
        if (active) setError('暂时无法获取应用版本，请重新打开窗口。')
      })
    return () => {
      active = false
      off()
    }
  }, [])
  function submit(action: Promise<AppUpdateStatus>) {
    setError('')
    void action
      .then((next) => setStatus((old) => (old && old.revision > next.revision ? old : next)))
      .catch(() => setError('无法连接更新服务，请稍后重试。'))
  }
  return {
    status,
    error,
    hidden,
    dismiss: () => setHidden(status?.version || ''),
    check: () => submit(window.geopulse.updates.check()),
    install: () => {
      if (!status?.version) return
      if (
        status.mode === 'native' &&
        !window.confirm('请先保存尚未提交的修改。确认退出并重启安装 v' + status.version + '？')
      )
        return
      submit(window.geopulse.updates.install(status.version))
    }
  }
}

type Controls = ReturnType<typeof useAppUpdates>
const action =
  'shrink-0 px-3 h-8 text-xs font-medium rounded-md text-white bg-accent hover:bg-blue-700 disabled:opacity-50'
const secondary =
  'shrink-0 px-3 h-8 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50'
function percent(state: AppUpdateStatus) {
  return state.size ? Math.min(100, Math.floor((100 * (state.received || 0)) / state.size)) : 0
}
function amount(bytes: number) {
  return (bytes / 1048576).toFixed(1) + ' MB'
}
function summary(state: AppUpdateStatus) {
  const label = 'v' + state.version
  switch (state.phase) {
    case 'disabled':
      return state.message
    case 'idle':
      return '每次启动时自动检查并下载新版。'
    case 'checking':
      return '正在检查团队版本…'
    case 'current':
      return '当前没有可用更新'
    case 'downloading':
      return percent(state) === 100 ? '正在校验 ' + label : '正在下载 ' + label + ' · ' + percent(state) + '%'
    case 'ready':
      return label + ' 已下载并通过校验'
    case 'installing':
      return state.mode === 'native' ? '准备重启安装…' : '正在核对安装包…'
    case 'opened':
      return label + ' 安装包已打开'
    case 'failed':
      return '更新未完成，当前版本可继续使用'
  }
}
function InstallButton({ controls }: { controls: Controls }) {
  const state = controls.status
  if (!state || !['ready', 'opened'].includes(state.phase)) return null
  return (
    <button className={action} onClick={controls.install}>
      {state.mode === 'native' ? '重启安装' : state.phase === 'opened' ? '重新打开安装包' : '打开安装包'}
    </button>
  )
}
export function AppUpdatePanel({ controls }: { controls: Controls }) {
  const { status: s, error, check } = controls
  if (!s)
    return error ? (
      <p role="alert" className="text-xs text-rose-600">
        {error}
      </p>
    ) : null
  const busy = ['checking', 'downloading', 'installing'].includes(s.phase)
  const downloaded = s.phase === 'ready' || s.phase === 'opened'
  return (
    <section
      aria-label="桌面应用更新"
      className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-3 text-[12px]"
    >
      <div className="flex justify-between items-center gap-4 flex-wrap">
        <div>
          <h2 className="text-[13.5px] font-semibold">
            桌面应用更新{' '}
            <span className="font-mono text-[11.5px] text-zinc-500 ml-1 font-normal">v{s.currentVersion}</span>
          </h2>
          <p className="text-zinc-500 mt-1" role="status">
            {summary(s)}
            {s.phase === 'downloading' && s.size ? ' · ' + amount(s.received || 0) + ' / ' + amount(s.size) : ''}
          </p>
        </div>
        {s.phase !== 'disabled' && (
          <div className="flex gap-2">
            <button className={secondary} disabled={busy} onClick={check}>
              {s.phase === 'failed' ? '重试更新' : '检查应用更新'}
            </button>
            <InstallButton controls={controls} />
          </div>
        )}
      </div>
      {s.phase === 'downloading' && (
        <progress
          className="block w-full h-1.5 accent-accent"
          value={s.received || 0}
          max={s.size || 1}
          aria-label="下载进度"
        />
      )}
      {s.phase !== 'disabled' && (
        <>
          {s.notes && (downloaded || busy) && (
            <div className="border-l-2 border-accent pl-3 leading-5 select-text whitespace-pre-wrap break-words">
              {s.notes}
            </div>
          )}
          {(s.message || error) && (
            <p role="status" className="leading-5 text-amber-700 dark:text-amber-400">
              {error || s.message}
            </p>
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1 justify-between text-[11px] text-zinc-500">
            <span>
              启动时自动检查并下载。
              {s.mode === 'dmg' ? '安装时请退出应用，再将新版拖到「应用程序」替换旧版。' : '由你确认重启安装。'}
            </span>
            {s.checkedAt && (
              <span>上次检查 {new Date(s.checkedAt).toLocaleString('zh-CN', { hour12: false })}</span>
            )}
          </div>
        </>
      )}
    </section>
  )
}

export function UpdateNotice({ controls, details }: { controls: Controls; details: () => void }) {
  const { status: s, error, hidden, dismiss } = controls
  if (!s || !s.version || s.version === hidden || !['ready', 'opened', 'installing', 'failed'].includes(s.phase))
    return null
  return (
    <div
      className="shrink-0 flex items-center gap-3 px-5 py-2 border-b border-blue-100 dark:border-zinc-700 bg-blue-50 dark:bg-zinc-900 text-[12.5px]"
      role="status"
    >
      <svg
        className="shrink-0 w-4 h-4 text-accent"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" />
      </svg>
      <div className="flex-1 min-w-0">
        <span className="font-medium">{summary(s)}</span>
        {error || s.message ? (
          <p className="text-xs leading-5">{error || s.message}</p>
        ) : s.notes ? (
          <p className="text-xs text-zinc-500 truncate">{s.notes}</p>
        ) : null}
      </div>
      <button className="text-accent hover:underline shrink-0" onClick={details}>
        查看详情
      </button>
      <button className="text-zinc-500 hover:underline shrink-0" onClick={dismiss}>
        稍后
      </button>
      <InstallButton controls={controls} />
    </div>
  )
}
