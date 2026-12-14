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
  const [waiting, setWaiting] = useState('')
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">平台账号与独立沙箱</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            每个账号分配独立 Electron Partition 会话存储区与代理网络配置，避免多号串线与上下文污染。
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            disabled={initBusy}
            onClick={handleInitDefaults}
            className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium cursor-pointer"
          >
            {initBusy ? '初始化中...' : '快捷初始化常用平台'}
          </button>
          {accounts.length > 0 && (
            <button
              disabled={checking}
              onClick={handleCheckAll}
              className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium cursor-pointer disabled:opacity-50"
            >
              {checking ? '校验中...' : '批量体检登录态'}
            </button>
          )}
          <button
            onClick={() => setModalOpen('account', true, null)}
            className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer"
          >
            ＋ 添加账号
          </button>
        </div>
      </div>

      {accounts.some(a => a.platform === 'chatgpt') && (
        <div className="rounded-lg border border-zinc-200 dark:border-zinc-700 p-3 text-xs leading-6">
          <b>ChatGPT 登录</b>　使用注册时的登录方式。邮箱账号可直接在登录窗口输入邮箱。Google 可能拒绝应用内登录。
          <button className="text-accent underline" onClick={() => window.geopulse.app.openExternal('https://chatgpt.com/auth/login')}>在系统浏览器登录</button>
          <div className="text-zinc-500">浏览器登录可配合 Chrome 扩展使用，无法同步到桌面检测。桌面登录成功后请关闭登录窗口，系统会自动检查。</div>
        </div>
      )}
      {accounts.length === 0 ? (
        <div className="p-10 rounded-lg bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-3">
          <div className="text-[13.5px] font-semibold">尚未配置任何 AI 平台采集账号</div>
          <p className="text-[12px] text-zinc-500 max-w-lg mx-auto">
            点击「快捷初始化常用平台」一键生成豆包 / DeepSeek / 腾讯元宝 / Kimi 隔离槽位（每平台 1 个主力号），或点击「＋ 添加账号」按需新增。
          </p>
          <div className="flex justify-center gap-2.5">
            <button
              disabled={initBusy}
              onClick={handleInitDefaults}
              className="h-8 px-4 rounded-md bg-accent text-white text-[12px] font-medium cursor-pointer"
            >
              快捷初始化常用平台
            </button>
            <button
              onClick={() => setModalOpen('account', true, null)}
              className="h-8 px-4 rounded-md border border-zinc-200 dark:border-zinc-700 text-[12px] cursor-pointer"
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
                className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col justify-between gap-3"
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
                      提问间隔 {acc.minDelayMs}–{acc.maxDelayMs}ms · 有效回答中使用流式采集的占比 {acc.sseRate || '—'}
                    </div>
                    <div>
                      最近校验: {acc.lastCheckedAt ? new Date(acc.lastCheckedAt).toLocaleString('zh-CN') : '尚未校验'}
                    </div>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                  {acc.status === 'captcha_required' ? (
                    <button
                      onClick={() => window.geopulse.patrol.openCaptchaWindow(acc.id)}
                      className="h-7 px-3 rounded bg-rose-600 text-white text-[11.5px] font-medium cursor-pointer"
                    >
                      去处理验证码
                    </button>
                  ) : (
                    <button
                      onClick={async () => {
                        setWaiting(acc.id)
                        try {
                          const res = await window.geopulse.accounts.openLoginWindow(acc.id)
                          if (res.status === 'open') return
                          await refreshGlobalMeta()
                          showToast(
                            res.status === 'ready'
                              ? `${acc.platformLabel} 登录态已确认就绪`
                              : `未确认登录 · ${STATUS_STYLE[res.status]?.label || '请重试'}`,
                            res.status === 'ready' ? 'success' : 'info'
                          )
                        } catch { showToast('登录检查失败，请重试', 'error') }
                        finally { setWaiting('') }
                      }}
                      disabled={!!waiting}
                      className="h-7 px-3 rounded bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[11.5px] font-medium cursor-pointer"
                    >
                      {waiting === acc.id ? '等待登录并自动检查…' : '登录 / 验证'}
                    </button>
                  )}
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setModalOpen('account', true, acc)}
                      className="h-7 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 text-[11.5px] cursor-pointer"
                    >
                      编辑
                    </button>
                    <button
                      onClick={async () => {
                        if (!window.confirm(`确认清除此账号「${acc.platformLabel} - ${acc.displayName}」的本机登录与缓存？历史问答仍会保留。`)) return
                        try {await window.geopulse.accounts.delete(acc.id)}
                        catch(err){showToast(err instanceof Error?err.message:'账号移除未完成','error');return}
                        await refreshGlobalMeta()
                        showToast('账号已删除', 'info')
                      }}
                      className="h-7 px-2.5 rounded border border-rose-200 dark:border-rose-900 text-rose-600 text-[11.5px] cursor-pointer"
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
