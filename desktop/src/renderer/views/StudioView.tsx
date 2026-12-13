import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

const STATUS_OPTIONS = ['待执行', '已交付内容团队', '已发布待复测', '复测已生效']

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
    refreshProjectData,
    showToast
  } = useAppStore()

  const project = projects.find((p) => p.id === currentProjectId)
  const activeItem = workItems.find((w) => w.id === activeWorkId) || workItems[0] || null

  const [sellingPoints, setSellingPoints] = useState('')
  const [generatingBatch, setGeneratingBatch] = useState(false)
  const [regenBusy, setRegenBusy] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newWhy, setNewWhy] = useState('')
  const [newPriority, setNewPriority] = useState<'P0' | 'P1' | 'P2'>('P1')
  const [newChannels, setNewChannels] = useState('')

  useEffect(() => {
    setSellingPoints(project?.realSellingPoints || '')
  }, [project?.id, project?.realSellingPoints])

  const activeDraftText = activeItem
    ? activeDraftTab === 'douyin'
      ? activeItem.draftDouyin
      : activeDraftTab === 'article'
        ? activeItem.draftArticle
        : activeDraftTab === 'faq'
          ? activeItem.draftFaq
          : activeItem.draftBrief
    : ''

  const handleGenerateFromBatch = async () => {
    if (!currentProjectId) return
    setGeneratingBatch(true)
    try {
      const created = await window.geopulse.studio.generateFromBatch(currentProjectId)
      await refreshProjectData(currentProjectId)
      if (created.length > 0) {
        setActiveWorkId(created[0].id)
        showToast(`已从最新实测差距提炼 ${created.length} 条可执行任务`, 'success')
      } else {
        showToast('暂无新增可提炼的失分项，请先完成包含引用/失分样本的巡检', 'info')
      }
    } catch (e: any) {
      showToast(e?.message || '生成任务失败', 'error')
    } finally {
      setGeneratingBatch(false)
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
      showToast('请先在「AI 模型配置」填入商业大模型 API Key 后再生成内容草稿', 'warning')
      return
    }
    setRegenBusy(true)
    try {
      await window.geopulse.studio.regenDraft(activeItem.id, sellingPoints)
      await refreshProjectData(currentProjectId)
      showToast('多渠道内容草稿已由 AI 重新生成并保存', 'success')
    } catch (e: any) {
      showToast(e?.message || 'AI 生成草稿失败', 'error')
    } finally {
      setRegenBusy(false)
    }
  }

  const handleDraftBlur = async (val: string) => {
    if (!activeItem) return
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
      <div className="p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-[13.5px] font-semibold">优化行动清单与多渠道内容工作台</h2>
          <p className="text-[11px] text-zinc-500">
            从实测信源缺口提炼高ROI行动任务，基于真实卖点生成口播/长文/FAQ/外包需求单并追踪复测闭环
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setCreateOpen((v) => !v)}
            className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800"
          >
            ＋ 新建任务
          </button>
          <button
            disabled={generatingBatch}
            onClick={handleGenerateFromBatch}
            className="h-8 px-3.5 rounded-lg bg-accent text-white text-[12px] font-medium disabled:opacity-50"
          >
            {generatingBatch ? '提炼中...' : '从实测差距自动提炼任务'}
          </button>
        </div>
      </div>

      {createOpen && (
        <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-accent/40 space-y-3 text-[12px]">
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
            placeholder="任务原因或目标失分问题说明..."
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
        <div className="p-10 rounded-xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-2.5">
          <div className="text-[13.5px] font-semibold">当前项目暂无优化任务</div>
          <p className="text-[12px] text-zinc-500">
            完成平台巡检后点击右上角「从实测差距自动提炼任务」，或点击「＋ 新建任务」手动创建内容交付工单。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* 左侧任务列表 */}
          <div className="lg:col-span-5 space-y-2">
            {workItems.map((item) => {
              const selected = activeItem?.id === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveWorkId(item.id)}
                  className={`w-full p-3.5 rounded-xl border text-left transition-colors ${
                    selected
                      ? 'bg-blue-50/50 dark:bg-blue-950/25 border-accent'
                      : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono font-semibold ${
                          item.priority === 'P0'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                            : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                        }`}
                      >
                        {item.priority}
                      </span>
                      <span className="text-[11px] text-zinc-500">{item.tag}</span>
                    </div>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                      {item.status}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">{item.title}</div>
                  <div className="mt-1 text-[11.5px] text-zinc-500 line-clamp-2">{item.why}</div>
                </button>
              )
            })}
          </div>

          {/* 右侧工单与草稿详情 */}
          {activeItem && (
            <div className="lg:col-span-7 p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3.5">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="text-[14px] font-semibold">{activeItem.title}</h3>
                  <div className="mt-1 text-[11.5px] text-zinc-500">
                    目标渠道：{activeItem.targetChannels || '未指定'} · {activeItem.impactDesc} · {activeItem.effortDesc}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={activeItem.status}
                    onChange={async (e) => {
                      await window.geopulse.studio.updateWorkItem(activeItem.id, { status: e.target.value })
                      await refreshProjectData(currentProjectId)
                      showToast('任务推进状态已更新', 'success')
                    }}
                    className="h-8 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-[12px]"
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
                    className="h-8 px-2.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 text-[11.5px]"
                  >
                    删除
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 space-y-2 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">项目真实卖点约束（注入 Prompt）</span>
                  {!llmConfig?.hasAnyKey && (
                    <button onClick={() => setView('llm')} className="text-[11px] text-amber-600 hover:underline">
                      尚未配置大模型 Key → 去配置
                    </button>
                  )}
                </div>
                <textarea
                  rows={2}
                  value={sellingPoints}
                  onChange={(e) => setSellingPoints(e.target.value)}
                  placeholder="填写经核实的参数、认证与对比事实，生成草稿时严格引用..."
                  className="w-full p-2 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 outline-none focus:border-accent"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-500 truncate">{activeItem.winningPattern}</span>
                  <button
                    disabled={regenBusy}
                    onClick={handleRegenDraft}
                    className="h-7 px-3 rounded bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[11.5px] font-medium shrink-0 disabled:opacity-50"
                  >
                    {regenBusy ? 'AI 生成中...' : 'AI 生成 / 刷新 4 渠道草稿'}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center gap-4 text-[12px]">
                  {[
                    { id: 'douyin', label: '短视频口播脚本文案' },
                    { id: 'article', label: '深度评测长文框架' },
                    { id: 'faq', label: '官网结构化 FAQ' },
                    { id: 'brief', label: '内容外包 Brief' }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveDraftTab(tab.id as 'douyin' | 'article' | 'faq' | 'brief')}
                      className={`py-2 border-b-2 ${
                        activeDraftTab === tab.id
                          ? 'border-accent text-accent font-medium'
                          : 'border-transparent text-zinc-500'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(activeDraftText || '')
                    showToast('已复制当前草稿', 'success')
                  }}
                  className="text-[11.5px] text-accent hover:underline"
                >
                  复制草稿
                </button>
              </div>

              <textarea
                key={`${activeItem.id}-${activeDraftTab}`}
                rows={10}
                defaultValue={activeDraftText || ''}
                onBlur={(e) => handleDraftBlur(e.target.value)}
                placeholder="当前草稿为空。请点击上方「AI 生成 / 刷新 4 渠道草稿」，或直接在此手动撰写并自动保存..."
                className="w-full p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-[12px] leading-relaxed outline-none focus:border-accent"
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
