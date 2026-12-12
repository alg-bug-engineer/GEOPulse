import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

export const PromptsView: React.FC = () => {
  const {
    projects,
    currentProjectId,
    prompts,
    generatedPrompts,
    setGeneratedPrompts,
    setModalOpen,
    refreshProjectData,
    refreshGlobalMeta,
    showToast
  } = useAppStore()

  const proj = projects.find((p) => p.id === currentProjectId)
  const [industry, setIndustry] = useState(proj?.promptGenCtx.industry || '')
  const [persona, setPersona] = useState(proj?.promptGenCtx.persona || '')
  const [sellingPoints, setSellingPoints] = useState(proj?.promptGenCtx.sellingPoints || proj?.realSellingPoints || '')
  const [newText, setNewText] = useState('')
  const [newStage, setNewStage] = useState('选品')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setIndustry(proj?.promptGenCtx.industry || proj?.roleBadge || '')
    setPersona(proj?.promptGenCtx.persona || '')
    setSellingPoints(proj?.promptGenCtx.sellingPoints || proj?.realSellingPoints || '')
  }, [proj])

  if (!proj) return null

  const enabledCount = prompts.filter((p) => p.enabled).length

  const handleGenerateMatrix = async () => {
    setBusy(true)
    try {
      const items = await window.geopulse.prompts.generateMatrix({
        projectId: proj.id,
        industry,
        persona,
        sellingPoints
      })
      setGeneratedPrompts(items.map((it) => ({ ...it, checked: true })))
      await refreshGlobalMeta()
      showToast(`已生成 ${items.length} 条建议测试问题`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '生成失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleAcceptGenerated = async () => {
    const picked = generatedPrompts.filter((g) => g.checked)
    if (!picked.length) return
    await window.geopulse.prompts.bulkUpsert(
      proj.id,
      picked.map((g, i) => ({
        stage: g.stage,
        persona: g.persona,
        intentLevel: g.intent,
        text: g.text,
        enabled: true,
        sortOrder: i
      }))
    )
    setGeneratedPrompts([])
    await refreshProjectData()
    showToast(`已添加 ${picked.length} 条问题至测试问题库`, 'success')
  }

  const handleAddManual = async () => {
    if (!newText.trim()) return
    await window.geopulse.prompts.bulkUpsert(proj.id, [
      { stage: newStage, persona: '手动添加', intentLevel: '高', text: newText.trim(), enabled: true }
    ])
    setNewText('')
    await refreshProjectData()
    showToast('已添加测试问题', 'success')
  }

  const handleTogglePrompt = async (idx: number, enabled: boolean) => {
    const p = prompts[idx]
    if (!p) return
    await window.geopulse.prompts.bulkUpsert(proj.id, [{ ...p, enabled }])
    await refreshProjectData()
  }

  const handleDeletePrompt = async (id: string) => {
    await window.geopulse.prompts.delete(id)
    await refreshProjectData()
    showToast('已删除问题', 'info')
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">测试问题库与智能问题生成</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            模拟真实买家在各决策阶段的自然语言提问；支持基于行业、客群与卖点自动扩展测试矩阵。
          </p>
        </div>
        <button
          onClick={() => setModalOpen('patrol', true)}
          className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer"
        >
          运行已启用问题 ({enabledCount})
        </button>
      </div>

      {/* 智能问题矩阵生成器 */}
      <div className="p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-semibold">AI 问题矩阵生成器</h2>
          <span className="text-[11px] text-zinc-500">单次生成 6 阶段高意图问题 · 预计消耗 ¥0.08</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12px]">
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">产品品类 / 行业</label>
            <input
              type="text"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">目标买家画像</label>
            <input
              type="text"
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">差异化核心卖点</label>
            <input
              type="text"
              value={sellingPoints}
              onChange={(e) => setSellingPoints(e.target.value)}
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            disabled={busy}
            onClick={() => void handleGenerateMatrix()}
            className="px-3.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer disabled:opacity-50"
          >
            {busy ? '生成中...' : '生成测试问题矩阵'}
          </button>
        </div>

        {generatedPrompts.length > 0 && (
          <div className="mt-3 p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 space-y-2">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="font-semibold">候选问题预览（勾选后加入正式题库）</span>
              <div className="flex gap-2">
                <button
                  onClick={() => setGeneratedPrompts([])}
                  className="text-zinc-500 hover:text-zinc-800 cursor-pointer"
                >
                  清空
                </button>
                <button
                  onClick={() => void handleAcceptGenerated()}
                  className="px-2.5 py-0.5 rounded bg-accent text-white font-medium cursor-pointer"
                >
                  确认入库 ({generatedPrompts.filter((x) => x.checked).length})
                </button>
              </div>
            </div>
            <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800">
              {generatedPrompts.map((g, idx) => (
                <label key={idx} className="py-2 flex items-center gap-2.5 text-[12px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={g.checked}
                    onChange={(e) => {
                      const next = [...generatedPrompts]
                      next[idx] = { ...next[idx], checked: e.target.checked }
                      setGeneratedPrompts(next)
                    }}
                    className="accent-zinc-900"
                  />
                  <span className="px-1.5 py-0.5 rounded bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-[10.5px] shrink-0">
                    {g.stage}
                  </span>
                  <span className="flex-1">{g.text}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 手动添加 + 正式问题库表格 */}
      <div className="p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3 overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold">
            当前项目问题库（共 {prompts.length} 题，已启用 {enabledCount} 题）
          </h2>
          <div className="flex items-center gap-2 text-[12px]">
            <select
              value={newStage}
              onChange={(e) => setNewStage(e.target.value)}
              className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2 py-1"
            >
              {['选品', '对比', '避坑', '价格', '售后', '场景'].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="输入新测试提问..."
              className="w-64 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1"
            />
            <button
              onClick={() => void handleAddManual()}
              className="px-2.5 py-1 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
            >
              添加
            </button>
          </div>
        </div>

        <table className="w-full text-left border-collapse text-[12px]">
          <thead>
            <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
              <th className="py-2 pr-2 w-10 font-medium">启用</th>
              <th className="py-2 px-2 w-16 font-medium">阶段</th>
              <th className="py-2 px-2 w-28 font-medium">场景画像</th>
              <th className="py-2 px-2 font-medium">测试提问内容</th>
              <th className="py-2 px-2 w-16 text-right font-medium">商业意图</th>
              <th className="py-2 pl-2 w-12 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {prompts.map((p, idx) => (
              <tr key={p.id} className={p.enabled ? '' : 'opacity-50'}>
                <td className="py-2.5 pr-2">
                  <input
                    type="checkbox"
                    checked={p.enabled}
                    onChange={(e) => void handleTogglePrompt(idx, e.target.checked)}
                    className="accent-zinc-900 cursor-pointer"
                  />
                </td>
                <td className="py-2.5 px-2">
                  <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[10.5px]">{p.stage}</span>
                </td>
                <td className="py-2.5 px-2 text-zinc-500 text-[11.5px]">{p.persona}</td>
                <td className="py-2.5 px-2 font-medium">{p.text}</td>
                <td className="py-2.5 px-2 text-right font-mono text-[11px]">{p.intentLevel}</td>
                <td className="py-2.5 pl-2 text-right">
                  <button
                    onClick={() => void handleDeletePrompt(p.id)}
                    className="text-[11px] text-zinc-400 hover:text-rose-600 cursor-pointer"
                  >
                    删
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
