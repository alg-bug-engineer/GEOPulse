import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

export const StudioView: React.FC = () => {
  const {
    projects,
    currentProjectId,
    workItems,
    activeWorkId,
    activeDraftTab,
    setActiveWorkId,
    setActiveDraftTab,
    setModalOpen,
    refreshProjectData,
    refreshGlobalMeta,
    showToast
  } = useAppStore()

  const proj = projects.find((p) => p.id === currentProjectId)
  const item = workItems.find((w) => w.id === activeWorkId) || workItems[0]

  const [sellingInput, setSellingInput] = useState(proj?.realSellingPoints || '')
  const [draftText, setDraftText] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setSellingInput(proj?.realSellingPoints || '')
  }, [proj?.id, proj?.realSellingPoints])

  useEffect(() => {
    if (!item) {
      setDraftText('')
      return
    }
    const map = {
      douyin: item.draftDouyin,
      article: item.draftArticle,
      faq: item.draftFaq,
      brief: item.draftBrief
    }
    setDraftText(map[activeDraftTab] || item.draftArticle || '')
  }, [item, activeDraftTab])

  if (!proj) return null

  const handleSaveDraftEdits = async () => {
    if (!item) return
    const patchKey =
      activeDraftTab === 'douyin'
        ? 'draftDouyin'
        : activeDraftTab === 'article'
        ? 'draftArticle'
        : activeDraftTab === 'faq'
        ? 'draftFaq'
        : 'draftBrief'
    await window.geopulse.studio.updateWorkItem(item.id, { [patchKey]: draftText })
    await refreshProjectData()
    showToast('已保存参考稿修改', 'success')
  }

  const handleCopyDraft = async () => {
    try {
      await navigator.clipboard.writeText(draftText)
      showToast('参考稿全文已复制到剪贴板', 'success')
    } catch {
      showToast('复制失败', 'error')
    }
  }

  const handleRegenDraft = async () => {
    if (!item) return
    setBusy(true)
    try {
      await window.geopulse.studio.regenDraft(item.id, sellingInput)
      await refreshProjectData()
      await refreshGlobalMeta()
      showToast('已根据最新品牌卖点更新参考稿', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '生成失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleGenerateFromBatch = async () => {
    setBusy(true)
    try {
      const created = await window.geopulse.studio.generateFromBatch(proj.id)
      await refreshProjectData()
      if (created) setActiveWorkId(created.id)
      showToast('已根据当前短板生成新优化建议', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '生成失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleStatusChange = async (status: string) => {
    if (!item) return
    await window.geopulse.studio.updateWorkItem(item.id, { status })
    await refreshProjectData()
    showToast(`状态已更新为「${status}」`, 'success')
  }

  const draftTabs: Array<[typeof activeDraftTab, string]> = [
    ['douyin', '短视频口播稿'],
    ['article', '对比评测图文'],
    ['faq', '官网 / 详情页 FAQ'],
    ['brief', '团队执行简报']
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">内容优化建议与参考初稿</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            基于本轮抓回的高权重信源结构与品牌真实卖点生成对位参考稿；仅辅助内容创作与合规审核，不接管账号代发。
          </p>
        </div>
        <div className="flex gap-2">
          <button
            disabled={busy}
            onClick={() => void handleGenerateFromBatch()}
            className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium cursor-pointer disabled:opacity-50"
          >
            从最新缺口沉淀建议
          </button>
          <button
            onClick={() => setModalOpen('patrol', true)}
            className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer"
          >
            发布后定向复测
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* 左：优先级任务列表 + 核心卖点 */}
        <div className="xl:col-span-4 space-y-2.5">
          {workItems.map((w) => (
            <button
              key={w.id}
              onClick={() => setActiveWorkId(w.id)}
              className={`w-full text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                w.id === item?.id
                  ? 'bg-surface-light dark:bg-surface-dark border-zinc-900 dark:border-zinc-200 shadow-sm'
                  : 'bg-surface-light/60 dark:bg-surface-dark/60 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 font-mono text-[10px] font-semibold">
                  {w.priority} · {w.tag}
                </span>
                <span className="text-[10.5px] font-mono text-zinc-500">{w.status}</span>
              </div>
              <div className="text-[12.5px] font-semibold leading-snug text-zinc-900 dark:text-zinc-100">{w.title}</div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                <span>预期：{w.impactDesc}</span>
                <span>{w.effortDesc}</span>
              </div>
            </button>
          ))}

          {/* 品牌核心卖点输入卡 */}
          <div className="p-3.5 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-2">
            <div className="text-[12px] font-semibold">品牌核心事实卖点（注入生成上下文）</div>
            <textarea
              rows={3}
              value={sellingInput}
              onChange={(e) => setSellingInput(e.target.value)}
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 p-2 text-[11.5px] leading-relaxed focus:outline-none focus:border-zinc-500"
            />
            <button
              disabled={busy || !item}
              onClick={() => void handleRegenDraft()}
              className="w-full py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium hover:opacity-90 cursor-pointer disabled:opacity-50"
            >
              {busy ? '生成中...' : '结合最新卖点重新生成参考稿'}
            </button>
          </div>
        </div>

        {/* 右：优化依据与可编辑参考稿 */}
        {item ? (
          <div className="xl:col-span-8 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 flex flex-col space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
              <div className="space-y-1 max-w-[540px]">
                <h2 className="text-[14px] font-semibold">{item.title}</h2>
                <p className="text-[11.5px] text-zinc-500">诊断依据：{item.why}</p>
                <p className="text-[11.5px] text-zinc-600 dark:text-zinc-400">
                  建议投放渠道：<strong className="text-zinc-900 dark:text-zinc-100">{item.targetChannels}</strong> ·{' '}
                  {item.winningPattern}
                </p>
              </div>
              <select
                value={item.status}
                onChange={(e) => void handleStatusChange(e.target.value)}
                className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2 py-1 text-[11.5px] cursor-pointer"
              >
                {['待执行', '已交付内容团队', '已发布待复测', '复测已生效'].map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap gap-1 rounded-md bg-zinc-100 dark:bg-zinc-900 p-1 text-[11.5px]">
                {draftTabs.map(([k, l]) => (
                  <button
                    key={k}
                    onClick={() => setActiveDraftTab(k)}
                    className={`px-2.5 py-1 rounded cursor-pointer ${
                      activeDraftTab === k
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-semibold shadow-sm'
                        : 'text-zinc-500'
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => void handleSaveDraftEdits()}
                  className="px-2.5 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 text-[11.5px] cursor-pointer"
                >
                  保存修改
                </button>
                <button
                  onClick={() => void handleCopyDraft()}
                  className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[11.5px] font-medium cursor-pointer"
                >
                  复制当前稿件
                </button>
              </div>
            </div>

            <textarea
              rows={15}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              className="w-full flex-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900 p-3 text-[12.5px] leading-relaxed font-sans focus:outline-none focus:border-zinc-400"
            />
          </div>
        ) : (
          <div className="xl:col-span-8 p-8 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 text-center text-[12.5px] text-zinc-400">
            暂无优化建议条目，点击左上角「从最新缺口沉淀建议」生成。
          </div>
        )}
      </div>
    </div>
  )
}
