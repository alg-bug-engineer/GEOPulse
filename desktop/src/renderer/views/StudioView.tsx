import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

const STATUS_OPTIONS = ['待执行', '已交付内容团队', '已发布待复测', '复测已生效']
const DRAFT_TABS: Array<{ id: 'douyin' | 'article' | 'faq' | 'brief'; label: string }> = [
  { id: 'douyin', label: '短视频口播稿' },
  { id: 'article', label: '对比评测图文' },
  { id: 'faq', label: '官网 / 详情页 FAQ' },
  { id: 'brief', label: '团队执行简报' }
]

export const StudioView: React.FC = () => {
  const {
    workItems,
    activeWorkId,
    activeDraftTab,
    currentProjectId,
    projects,
    llmConfig,
    setActiveWorkId,
    setActiveDraftTab,
    setView,
    setModalOpen,
    refreshGlobalMeta,
    refreshProjectData,
    showToast
  } = useAppStore()

  const project = projects.find((p) => p.id === currentProjectId)
  const activeItem = workItems.find((w) => w.id === activeWorkId) || workItems[0] || null

  const [sellingPoints, setSellingPoints] = useState('')
  const [draftText, setDraftText] = useState('')
  const [generatingBatch, setGeneratingBatch] = useState(false)
  const [regenBusy, setRegenBusy] = useState(false)
  const [savingSelling, setSavingSelling] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newWhy, setNewWhy] = useState('')
  const [newPriority, setNewPriority] = useState<'P0' | 'P1' | 'P2'>('P1')
  const [newChannels, setNewChannels] = useState('')

  useEffect(() => {
    setSellingPoints(project?.realSellingPoints || '')
  }, [project?.id, project?.realSellingPoints])

  const storeDraftText = activeItem
    ? activeDraftTab === 'douyin'
      ? activeItem.draftDouyin
      : activeDraftTab === 'article'
        ? activeItem.draftArticle
        : activeDraftTab === 'faq'
          ? activeItem.draftFaq
          : activeItem.draftBrief
    : ''

  useEffect(() => {
    setDraftText(storeDraftText || '')
  }, [activeItem?.id, activeDraftTab, storeDraftText])

  const handleGenerateFromBatch = async () => {
    if (!currentProjectId) return
    setGeneratingBatch(true)
    try {
      const res = await window.geopulse.studio.generateFromBatch(currentProjectId)
      const createdList = Array.isArray(res) ? res : res ? [res] : []
      await refreshProjectData(currentProjectId)
      if (createdList.length > 0 && createdList[0]?.id) {
        setActiveWorkId(createdList[0].id)
        showToast(`已从最新实测差距提炼优化任务「${createdList[0].title}」`, 'success')
      } else {
        showToast('暂无可提炼的失分项', 'info')
      }
    } catch (e: any) {
      showToast(e?.message || '提炼任务失败，请确认已完成巡检采样', 'error')
    } finally {
      setGeneratingBatch(false)
    }
  }

  const handleSaveSellingPoints = async () => {
    if (!project) return
    setSavingSelling(true)
    try {
      await window.geopulse.projects.upsert({
        ...project,
        realSellingPoints: sellingPoints.trim()
      })
      await refreshGlobalMeta()
      showToast('项目核心真实卖点已保存', 'success')
    } finally {
      setSavingSelling(false)
    }
  }

  const handleCreateManual = async () => {
    if (!currentProjectId || !newTitle.trim()) {
      showToast('请填写任务标题', 'warning')
      return
    }
    try {
      const item = await window.geopulse.studio.createWorkItem({
        projectId: currentProjectId,
        title: newTitle.trim(),
        why: newWhy.trim() || '人工创建的 GEO 内容优化任务',
        priority: newPriority,
        targetChannels: newChannels.trim()
      })
      setNewTitle('')
      setNewWhy('')
      setNewChannels('')
      setCreateOpen(false)
      await refreshProjectData(currentProjectId)
      setActiveWorkId(item.id)
      showToast('已新建优化任务', 'success')
    } catch (e: any) {
      showToast(e?.message || '创建失败', 'error')
    }
  }

  const handleRegenDraft = async () => {
    if (!activeItem) return
    if (!llmConfig?.hasAnyKey) {
      showToast('请先在「模型与 API」配置商业云端 API Key 后再生成参考稿', 'warning')
      return
    }
    setRegenBusy(true)
    try {
      await window.geopulse.studio.regenDraft(activeItem.id, sellingPoints)
      await refreshGlobalMeta()
      await refreshProjectData(currentProjectId)
      showToast('4 渠道参考初稿已由大模型重新生成并保存', 'success')
    } catch (e: any) {
      showToast(e?.message || 'AI 生成参考稿失败', 'error')
    } finally {
      setRegenBusy(false)
    }
  }

  const handleDraftBlur = async (val: string) => {
    if (!activeItem || val === (storeDraftText || '')) return
    const patch =
      activeDraftTab === 'douyin'
        ? { draftDouyin: val }
        : activeDraftTab === 'article'
          ? { draftArticle: val }
          : activeDraftTab === 'faq'
            ? { draftFaq: val }
            : { draftBrief: val }
    await window.geopulse.studio.updateWorkItem(activeItem.id, patch)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">内容优化建议与参考初稿</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            基于本轮抓回的高权重信源结构与品牌真实卖点生成对位参考稿；仅辅助内容创作与合规审核，不接管账号代发。
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setCreateOpen((v) => !v)}
            className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium cursor-pointer"
          >
            ＋ 新建任务
          </button>
          <button
            onClick={() => setModalOpen('patrol', true)}
            className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium cursor-pointer"
          >
            发布后定向复测
          </button>
          <button
            disabled={generatingBatch}
            onClick={handleGenerateFromBatch}
            className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 text-[12px] font-medium cursor-pointer disabled:opacity-50"
          >
            {generatingBatch ? '提炼中...' : '从实测差距自动提炼任务'}
          </button>
        </div>
      </div>

      {createOpen && (
        <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-accent/40 space-y-3 text-[12px]">
          <div className="font-semibold">新建人工优化任务</div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="任务标题（如：攻克知乎高赞榜单对比帖）"
              className="md:col-span-2 h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
            />
            <select
              value={newPriority}
              onChange={(e) => setNewPriority(e.target.value as 'P0' | 'P1' | 'P2')}
              className="h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950"
            >
              <option value="P0">P0 紧急最高优先级</option>
              <option value="P1">P1 高优先级</option>
              <option value="P2">P2 常规补齐</option>
            </select>
            <input
              value={newChannels}
              onChange={(e) => setNewChannels(e.target.value)}
              placeholder="目标渠道（如：知乎 / 抖音 / 官网）"
              className="h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
            />
          </div>
          <input
            value={newWhy}
            onChange={(e) => setNewWhy(e.target.value)}
            placeholder="诊断依据或目标失分问题说明..."
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
          />
          <div className="flex justify-end gap-2">
            <button onClick={() => setCreateOpen(false)} className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700">
              取消
            </button>
            <button onClick={handleCreateManual} className="h-8 px-4 rounded bg-accent text-white font-medium">
              保存任务
            </button>
          </div>
        </div>
      )}

      {workItems.length === 0 ? (
        <div className="p-10 rounded-lg bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-2.5">
          <div className="text-[13.5px] font-semibold">当前项目暂无优化建议任务</div>
          <p className="text-[12px] text-zinc-500">
            完成巡检后点击右上角「从实测差距自动提炼任务」，或在「差距与来源分析 → 高权重信源缺口」将单条缺口转为优化任务，也可手动创建工单。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* 左：优先级任务列表 + 品牌真实卖点 */}
          <div className="xl:col-span-4 space-y-2.5">
            {workItems.map((w) => {
              const selected = activeItem?.id === w.id
              return (
                <button
                  key={w.id}
                  onClick={() => setActiveWorkId(w.id)}
                  className={`w-full text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-white dark:bg-zinc-900 border-zinc-900 dark:border-zinc-200 shadow-sm'
                      : 'bg-white/70 dark:bg-zinc-900/70 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300'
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
                    <span>预期：{w.impactDesc || '—'}</span>
                    <span>{w.effortDesc || '—'}</span>
                  </div>
                </button>
              )
            })}

            {/* 品牌核心事实卖点输入卡 */}
            <div className="p-3.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold">品牌核心事实卖点（注入生成上下文）</span>
                {!llmConfig?.hasAnyKey && (
                  <button onClick={() => setView('llm')} className="text-[11px] text-amber-600 hover:underline">
                    去配 Key →
                  </button>
                )}
              </div>
              <textarea
                rows={3}
                value={sellingPoints}
                onChange={(e) => setSellingPoints(e.target.value)}
                placeholder="填写经核实的参数、认证与对比事实，生成参考稿时将严格引用..."
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 p-2 text-[11.5px] leading-relaxed focus:outline-none focus:border-zinc-500"
              />
              <div className="flex items-center gap-2">
                <button
                  disabled={savingSelling}
                  onClick={handleSaveSellingPoints}
                  className="px-2.5 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 text-[11.5px] hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                >
                  {savingSelling ? '保存中...' : '保存卖点'}
                </button>
                <button
                  disabled={regenBusy}
                  onClick={handleRegenDraft}
                  className="flex-1 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium hover:opacity-90 cursor-pointer disabled:opacity-50"
                >
                  {regenBusy ? 'AI 生成中...' : '结合最新卖点重新生成参考稿'}
                </button>
              </div>
            </div>
          </div>

          {/* 右：优化依据与可编辑参考稿 */}
          {activeItem && (
            <div className="xl:col-span-8 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
                <div className="space-y-1 max-w-[560px]">
                  <h2 className="text-[14px] font-semibold">{activeItem.title}</h2>
                  <p className="text-[11.5px] text-zinc-500">诊断依据：{activeItem.why}</p>
                  <p className="text-[11.5px] text-zinc-600 dark:text-zinc-400">
                    建议投放渠道：<strong className="text-zinc-900 dark:text-zinc-100">{activeItem.targetChannels || '未指定'}</strong>
                    {activeItem.winningPattern ? ` · ${activeItem.winningPattern}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={activeItem.status}
                    onChange={async (e) => {
                      await window.geopulse.studio.updateWorkItem(activeItem.id, { status: e.target.value })
                      await refreshProjectData(currentProjectId)
                      showToast('任务推进状态已更新', 'success')
                    }}
                    className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2 py-1 text-[11.5px] cursor-pointer"
                  >
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={async () => {
                      if (!window.confirm('确认删除该优化任务？')) return
                      await window.geopulse.studio.deleteWorkItem(activeItem.id)
                      await refreshProjectData(currentProjectId)
                      showToast('任务已删除', 'info')
                    }}
                    className="px-2.5 py-1 rounded-md border border-rose-200 dark:border-rose-900 text-rose-600 text-[11.5px] cursor-pointer"
                  >
                    删除
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap gap-1 rounded-md bg-zinc-100 dark:bg-zinc-950 p-1 text-[11.5px]">
                  {DRAFT_TABS.map((t) => (
                    <button
                      key={t.id}
                      onClick={() => setActiveDraftTab(t.id)}
                      className={`px-2.5 py-1 rounded cursor-pointer ${
                        activeDraftTab === t.id
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-semibold shadow-sm'
                          : 'text-zinc-500'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-[11px] font-mono text-zinc-400">{draftText.length} 字</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(draftText || '')
                      showToast('已复制当前稿件', 'success')
                    }}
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
                onBlur={(e) => void handleDraftBlur(e.target.value)}
                placeholder="当前草稿为空。请点击左侧「结合最新卖点重新生成参考稿」，或直接在此手动撰写（失焦自动保存）..."
                className="w-full flex-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-950 p-3 text-[12.5px] leading-relaxed font-sans focus:outline-none focus:border-zinc-400"
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
