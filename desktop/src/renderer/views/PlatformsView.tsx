import React, { useState } from 'react'
import { useAppStore } from '../store/useAppStore'

const STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  ready: {
    label: '会话就绪',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
  },
  need_login: {
    label: '待登录授权',
    cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
  },
  captcha_required: {
    label: '需人机验证',
    cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
  },
  rate_limited: {
    label: '触发限流',
    cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
  },
  unknown: {
    label: '待校验',
    cls: 'bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700'
  }
}

export const PlatformsView: React.FC = () => {
  const { accounts, setModalOpen, refreshGlobalMeta, showToast } = useAppStore()
  const [checking, setChecking] = useState(false)
  const [initBusy, setInitBusy] = useState(false)

  const handleCheckAll = async () => {
    setChecking(true)
    try {
      await window.geopulse.accounts.checkSessions()
      await refreshGlobalMeta()
      showToast('已完成全部隔离账号登录态校验', 'success')
    } catch (e: any) {
      showToast(e?.message || '校验会话失败', 'error')
    } finally {
      setChecking(false)
    }
  }

  const handleInitDefaults = async () => {
    setInitBusy(true)
    try {
      const added = await window.geopulse.accounts.initDefaults()
      await refreshGlobalMeta()
      showToast(added.length > 0 ? `已创建 ${added.length} 个常用平台隔离槽位` : '常用平台均已存在', 'success')
    } finally {
      setInitBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-[13.5px] font-semibold">AI 平台会话账号与独立代理池</h2>
          <p className="text-[11px] text-zinc-500">
            每个账号使用独立 Electron Session Partition 隔离 Cookie 与本地缓存，支持配置独立代理和防风控随机间隔
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            disabled={initBusy}
            onClick={handleInitDefaults}
            className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800"
          >
            {initBusy ? '初始化中...' : '快捷初始化常用平台'}
          </button>
          {accounts.length > 0 && (
            <button
              disabled={checking}
              onClick={handleCheckAll}
              className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              {checking ? '校验中...' : '一键校验登录态'}
            </button>
          )}
          <button
            onClick={() => setModalOpen('account', true, null)}
            className="h-8 px-3.5 rounded-lg bg-accent text-white text-[12px] font-medium"
          >
            ＋ 添加账号
          </button>
        </div>
      </div>

      {accounts.length === 0 ? (
        <div className="p-10 rounded-xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-3">
          <div className="text-[13.5px] font-semibold">尚未配置任何 AI 平台采集账号</div>
          <p className="text-[12px] text-zinc-500 max-w-lg mx-auto">
            点击「快捷初始化常用平台」一键生成豆包 / DeepSeek / 腾讯元宝 / Kimi 槽位，或点击「＋ 添加账号」按需新增。随后点击对应账号的「扫码/网页登录」完成授权即可。
          </p>
          <div className="flex justify-center gap-2.5">
            <button
              disabled={initBusy}
              onClick={handleInitDefaults}
              className="h-8 px-4 rounded-lg bg-accent text-white text-[12px] font-medium"
            >
              快捷初始化常用平台
            </button>
            <button
              onClick={() => setModalOpen('account', true, null)}
              className="h-8 px-4 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px]"
            >
              手动添加单个账号
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {accounts.map((acc) => {
            const st = STATUS_STYLE[acc.status] || STATUS_STYLE.unknown
            return (
              <div
                key={acc.id}
                className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[13.5px] font-semibold">{acc.platformLabel}</div>
                      <div className="text-[11.5px] text-zinc-500">{acc.displayName}</div>
                    </div>
                    <span className={`px-2 py-0.5 rounded border text-[10.5px] font-medium ${st.cls}`}>
                      {st.label}
                    </span>
                  </div>

                  <div className="mt-3 space-y-1 text-[11px] text-zinc-500 font-mono">
                    <div>Partition: {acc.partitionId}</div>
                    <div>独立代理: {acc.proxyUrl || '直连（系统网络）'}</div>
                    <div>
                      采集限速: {acc.minDelayMs}–{acc.maxDelayMs}ms · SSE 拦截率: {acc.sseRate || '—'}
                    </div>
                    <div>
                      最近校验: {acc.lastCheckedAt ? new Date(acc.lastCheckedAt).toLocaleString('zh-CN') : '尚未校验'}
                    </div>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                  <button
                    onClick={async () => {
                      const res = await window.geopulse.accounts.openLoginWindow(acc.id)
                      await refreshGlobalMeta()
                      showToast(
                        res.status === 'ready'
                          ? `${acc.platformLabel} 登录态已确认就绪`
                          : `登录窗口已关闭，当前状态：${res.status}`,
                        res.status === 'ready' ? 'success' : 'info'
                      )
                    }}
                    className="h-7 px-3 rounded bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[11.5px] font-medium"
                  >
                    登录 / 验证
                  </button>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setModalOpen('account', true, acc)}
                      className="h-7 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 text-[11.5px]"
                    >
                      编辑
                    </button>
                    <button
                      onClick={async () => {
                        if (!window.confirm(`确认删除账号「${acc.platformLabel} - ${acc.displayName}」？`)) return
                        await window.geopulse.accounts.delete(acc.id)
                        await refreshGlobalMeta()
                        showToast('账号已删除', 'info')
                      }}
                      className="h-7 px-2.5 rounded border border-rose-200 dark:border-rose-900 text-rose-600 text-[11.5px]"
                    >
                      删除
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
