import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

const STAGES = ['选品', '对比', '避坑', '价格', '售后', '场景']

export const PromptsView: React.FC = () => {
  const {
    prompts,
    currentProjectId,
    projects,
    generatedPrompts,
    llmConfig,
    setGeneratedPrompts,
    setModalOpen,
    setView,
    refreshProjectData,
    showToast
  } = useAppStore()

  const project = projects.find((p) => p.id === currentProjectId)
  const [industry, setIndustry] = useState('')
  const [persona, setPersona] = useState('')
  const [sellingPoints, setSellingPoints] = useState('')
  const [generating, setGenerating] = useState(false)

  const [stageFilter, setStageFilter] = useState('ALL')
  const [quickText, setQuickText] = useState('')
  const [quickStage, setQuickStage] = useState('选品')
  const [quickIntent, setQuickIntent] = useState<'高' | '中' | '低'>('高')

  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [bulkStage, setBulkStage] = useState('选品')
  const [bulkPersona, setBulkPersona] = useState('通用购前决策人群')
  const [editingPromptId, setEditingPromptId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')

  useEffect(() => {
    if (project) {
      setIndustry(project.promptGenCtx?.industry || '')
      setPersona(project.promptGenCtx?.persona || '')
      setSellingPoints(project.promptGenCtx?.sellingPoints || project.realSellingPoints || '')
    }
  }, [project?.id])

  const enabledCount = prompts.filter((p) => p.enabled).length
  const filteredPrompts = prompts.filter((p) => stageFilter === 'ALL' || p.stage === stageFilter)

  const handleGenerateMatrix = async () => {
    if (!currentProjectId) return
    if (!llmConfig?.hasAnyKey) {
      showToast('AI 矩阵生成需先配置商业大模型 API Key，也可使用快速新增或批量粘贴导入', 'warning')
      return
    }
    if (!industry.trim()) {
      showToast('请先填写产品品类 / 行业，以便大模型结合购买旅程拆题', 'warning')
      return
    }
    setGenerating(true)
    try {
      const list = await window.geopulse.prompts.generateMatrix({
        projectId: currentProjectId,
        industry: industry.trim(),
        persona: persona.trim(),
        sellingPoints: sellingPoints.trim()
      })
      setGeneratedPrompts(list.map((it) => ({ ...it, checked: true })))
      showToast(`已生成 ${list.length} 条高意图测试题，勾选后可入库`, 'success')
    } catch (e: any) {
      showToast(e?.message || '生成测试矩阵失败', 'error')
    } finally {
      setGenerating(false)
    }
  }

  const handleImportGenerated = async () => {
    if (!currentProjectId) return
    const selected = generatedPrompts.filter((g) => g.checked && g.text.trim())
    if (selected.length === 0) return
    await window.geopulse.prompts.bulkUpsert(
      currentProjectId,
      selected.map((s) => ({
        stage: s.stage,
        persona: s.persona,
        intentLevel: s.intent,
        text: s.text.trim(),
        enabled: true
      }))
    )
    setGeneratedPrompts([])
    await refreshProjectData(currentProjectId)
    showToast(`已成功导入 ${selected.length} 条测试提问`, 'success')
  }

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!currentProjectId || !quickText.trim()) return
    await window.geopulse.prompts.bulkUpsert(currentProjectId, [
      {
        stage: quickStage,
        persona: persona.trim() || '目标买家',
        intentLevel: quickIntent,
        text: quickText.trim(),
        enabled: true
      }
    ])
    setQuickText('')
    await refreshProjectData(currentProjectId)
    showToast('已新增 1 条测试问题', 'success')
  }

  const handleBulkPasteSave = async () => {
    if (!currentProjectId) return
    const lines = bulkText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (lines.length === 0) {
      showToast('请至少输入一行测试问题', 'warning')
      return
    }
    await window.geopulse.prompts.bulkUpsert(
      currentProjectId,
      lines.map((line) => ({
        stage: bulkStage,
        persona: bulkPersona.trim() || '通用',
        intentLevel: '高',
        text: line,
        enabled: true
      }))
    )
    setBulkText('')
    setBulkOpen(false)
    await refreshProjectData(currentProjectId)
    showToast(`已批量导入 ${lines.length} 条提示词`, 'success')
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">测试问题库与智能问题生成</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            模拟真实买家在各决策阶段的自然语言提问；支持基于行业、客群与卖点自动扩展测试矩阵或批量粘贴导入。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setBulkOpen((v) => !v)}
            className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px] font-medium cursor-pointer"
          >
            批量粘贴导入
          </button>
          <button
            disabled={enabledCount === 0}
            onClick={() => setModalOpen('patrol', true)}
            className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            运行已启用问题 ({enabledCount})
          </button>
        </div>
      </div>

      {/* AI 问题矩阵生成器 */}
      <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-[13px] font-semibold">AI 问题矩阵生成器</h2>
          <span className="text-[11px] text-zinc-500">
            一次覆盖 6 大购买决策阶段（{llmConfig?.hasAnyKey ? '将调用已配置商用 API' : '需先配置商用 API Key'}）
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12px]">
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">产品品类 / 行业</label>
            <input
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="如：家用医疗器械 / 企业级 SaaS / 新能源汽车"
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1.5 outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">目标买家画像</label>
            <input
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              placeholder="如：首次采购的 30 岁子女 / 技术负责人"
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1.5 outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">差异化核心卖点</label>
            <input
              value={sellingPoints}
              onChange={(e) => setSellingPoints(e.target.value)}
              placeholder="如：轻量化、超长质保、核心专利认证"
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1.5 outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          {!llmConfig?.hasAnyKey ? (
            <button onClick={() => setView('llm')} className="text-[11.5px] text-amber-600 hover:underline">
              尚未配置商业云端 API Key，点击前往配置 →
            </button>
          ) : (
            <span />
          )}
          <button
            disabled={generating}
            onClick={handleGenerateMatrix}
            className="px-3.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[12px] font-medium cursor-pointer disabled:opacity-50"
          >
            {generating ? 'AI 拆题生成中...' : '生成测试问题矩阵'}
          </button>
        </div>

        {bulkOpen && (
          <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-2.5 text-[12px]">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <select
                value={bulkStage}
                onChange={(e) => setBulkStage(e.target.value)}
                className="h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              >
                {STAGES.map((st) => (
                  <option key={st} value={st}>
                    阶段：{st}
                  </option>
                ))}
              </select>
              <input
                value={bulkPersona}
                onChange={(e) => setBulkPersona(e.target.value)}
                placeholder="目标人群标签"
                className="md:col-span-2 h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 outline-none"
              />
            </div>
            <textarea
              rows={4}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder="每行输入一条买家真实会向 AI 提问的自然语言句子..."
              className="w-full p-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setBulkOpen(false)} className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700">
                取消
              </button>
              <button onClick={handleBulkPasteSave} className="h-8 px-4 rounded bg-accent text-white font-medium">
                确认导入
              </button>
            </div>
          </div>
        )}

        {generatedPrompts.length > 0 && (
          <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-700 space-y-2">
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
                  onClick={handleImportGenerated}
                  className="px-2.5 py-0.5 rounded bg-accent text-white font-medium cursor-pointer"
                >
                  确认入库 ({generatedPrompts.filter((x) => x.checked).length})
                </button>
              </div>
            </div>
            <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800 max-h-[240px] overflow-y-auto">
              {generatedPrompts.map((item, idx) => (
                <label key={idx} className="py-2 flex items-center gap-2.5 text-[12px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={(e) => {
                      const next = [...generatedPrompts]
                      next[idx] = { ...item, checked: e.target.checked }
                      setGeneratedPrompts(next)
                    }}
                  />
                  <span className="px-1.5 py-0.5 rounded bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-[10.5px] shrink-0">
                    {item.stage}
                  </span>
                  <span className="flex-1">{item.text}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 正式问题库表格 */}
      <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3 overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold">
            当前项目问题库（共 {prompts.length} 题，已启用 {enabledCount} 题）
          </h2>
          <div className="inline-flex flex-wrap items-center gap-1 text-[11px]">
            <button
              onClick={() => setStageFilter('ALL')}
              className={`px-2 py-0.5 rounded cursor-pointer ${
                stageFilter === 'ALL'
                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500'
              }`}
            >
              全部 ({prompts.length})
            </button>
            {STAGES.map((st) => {
              const cnt = prompts.filter((p) => p.stage === st).length
              return (
                <button
                  key={st}
                  onClick={() => setStageFilter(st)}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    stageFilter === st
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium'
                      : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500'
                  }`}
                >
                  {st} {cnt > 0 ? `(${cnt})` : ''}
                </button>
              )
            })}
          </div>
        </div>

        {/* 单题快速新增 */}
        <form onSubmit={handleQuickAdd} className="flex flex-wrap items-center gap-2 text-[12px]">
          <select
            value={quickStage}
            onChange={(e) => setQuickStage(e.target.value)}
            className="h-8 px-2 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950"
          >
            {STAGES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <select
            value={quickIntent}
            onChange={(e) => setQuickIntent(e.target.value as '高' | '中' | '低')}
            className="h-8 px-2 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950"
          >
            <option value="高">高意图</option>
            <option value="中">中意图</option>
            <option value="低">低意图</option>
          </select>
          <input
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            placeholder="快速添加单条测试问题，按回车入库..."
            className="flex-1 min-w-[240px] h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={!quickText.trim()}
            className="h-8 px-3 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 font-medium cursor-pointer disabled:opacity-45"
          >
            + 添加问题
          </button>
        </form>

        {filteredPrompts.length === 0 ? (
          <div className="py-10 text-center text-[12px] text-zinc-400">
            暂无匹配的测试提示词，请使用上方「快速添加」「批量粘贴导入」或「AI 问题矩阵生成器」构建词库
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                <th className="py-2 pr-2 w-10 font-medium">启用</th>
                <th className="py-2 px-2 w-16 font-medium">阶段</th>
                <th className="py-2 px-2 w-28 font-medium">场景画像</th>
                <th className="py-2 px-2 font-medium">测试提问内容（双击可修改）</th>
                <th className="py-2 px-2 w-16 text-center font-medium">意图</th>
                <th className="py-2 pl-2 w-24 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {filteredPrompts.map((p) => (
                <tr key={p.id} className={p.enabled ? '' : 'opacity-50'}>
                  <td className="py-2.5 pr-2">
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      onChange={async (e) => {
                        await window.geopulse.prompts.bulkUpsert(currentProjectId, [{ ...p, enabled: e.target.checked }])
                        await refreshProjectData(currentProjectId)
                      }}
                    />
                  </td>
                  <td className="py-2.5 px-2">
                    <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[10.5px]">{p.stage}</span>
                  </td>
                  <td className="py-2.5 px-2 text-zinc-500 text-[11.5px]">{p.persona}</td>
                  <td className="py-2.5 px-2 font-medium">
                    {editingPromptId === p.id ? (
                      <div className="flex items-center gap-2">
                        <input
                          autoFocus
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          className="flex-1 h-7 px-2 rounded border border-accent bg-white dark:bg-zinc-950 outline-none"
                        />
                        <button
                          onClick={async () => {
                            if (!editingText.trim()) return
                            await window.geopulse.prompts.bulkUpsert(currentProjectId, [
                              { ...p, text: editingText.trim() }
                            ])
                            setEditingPromptId(null)
                            await refreshProjectData(currentProjectId)
                            showToast('提示词已更新', 'success')
                          }}
                          className="text-[11px] text-accent font-medium"
                        >
                          保存
                        </button>
                        <button onClick={() => setEditingPromptId(null)} className="text-[11px] text-zinc-400">
                          取消
                        </button>
                      </div>
                    ) : (
                      <span
                        onDoubleClick={() => {
                          setEditingPromptId(p.id)
                          setEditingText(p.text)
                        }}
                      >
                        {p.text}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-2 text-center font-mono text-[11px]">{p.intentLevel}</td>
                  <td className="py-2.5 pl-2 text-right space-x-2 whitespace-nowrap">
                    <button
                      onClick={() => {
                        setEditingPromptId(p.id)
                        setEditingText(p.text)
                      }}
                      className="text-[11px] text-zinc-500 hover:text-accent cursor-pointer"
                    >
                      编辑
                    </button>
                    <button
                      onClick={async () => {
                        await window.geopulse.prompts.delete(p.id)
                        await refreshProjectData(currentProjectId)
                        showToast('已删除提示词', 'info')
                      }}
                      className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
