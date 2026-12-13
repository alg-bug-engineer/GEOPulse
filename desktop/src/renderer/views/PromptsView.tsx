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
    setView,
    refreshProjectData,
    showToast
  } = useAppStore()

  const project = projects.find((p) => p.id === currentProjectId)
  const [industry, setIndustry] = useState('')
  const [persona, setPersona] = useState('')
  const [sellingPoints, setSellingPoints] = useState('')
  const [generating, setGenerating] = useState(false)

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

  const handleGenerateMatrix = async () => {
    if (!currentProjectId) return
    if (!llmConfig?.hasAnyKey) {
      showToast('AI 矩阵生成需先配置商业大模型 API Key，也可使用「批量粘贴导入」直接导入提示词', 'warning')
      return
    }
    if (!industry.trim()) {
      showToast('请先填写行业或品类背景，以便大模型结合购买旅程拆题', 'warning')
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
    showToast(`已成功导入 ${selected.length} 条测试提示词`, 'success')
  }

  const handleBulkPasteSave = async () => {
    if (!currentProjectId) return
    const lines = bulkText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (lines.length === 0) {
      showToast('请至少输入一行提示词', 'warning')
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
      {/* AI 矩阵生成面板 */}
      <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-[13.5px] font-semibold">AI 买方意图测试矩阵生成 & 导入</h2>
            <p className="text-[11px] text-zinc-500">
              覆盖选品、对比、避坑、价格、售后与场景六大决策阶段；支持大模型辅助拆题或本地多行粘贴导入
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setBulkOpen((v) => !v)}
              className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 text-[12px] hover:bg-zinc-50 dark:hover:bg-zinc-800"
            >
              批量粘贴导入
            </button>
            <button
              disabled={generating}
              onClick={handleGenerateMatrix}
              className="h-8 px-3.5 rounded-lg bg-accent text-white text-[12px] font-medium disabled:opacity-50"
            >
              {generating ? 'AI 拆题中...' : '使用大模型生成测试题矩阵'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[12px]">
          <input
            value={industry}
            onChange={(e) => setIndustry(e.target.value)}
            placeholder="行业/品类背景（如：家用医疗器械/工业SaaS/新能源汽车）"
            className="h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
          />
          <input
            value={persona}
            onChange={(e) => setPersona(e.target.value)}
            placeholder="典型采购人群（如：家里有行动不便老人的子女 / CTO）"
            className="h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
          />
          <input
            value={sellingPoints}
            onChange={(e) => setSellingPoints(e.target.value)}
            placeholder="核心关注卖点（如：续航、资质认证、质保服务）"
            className="h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
          />
        </div>

        {!llmConfig?.hasAnyKey && (
          <div className="text-[11.5px] text-amber-600 dark:text-amber-400 flex items-center justify-between">
            <span>当前未配置商用大模型 Key，AI 矩阵生成需先前往「AI 模型配置」接入 Key。</span>
            <button onClick={() => setView('llm')} className="text-accent hover:underline">
              去配置 Key →
            </button>
          </div>
        )}

        {bulkOpen && (
          <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-2.5 text-[12px]">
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
              rows={5}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder="每行输入一条用户真实会问 AI 助手的问题..."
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
          <div className="p-3 rounded-lg border border-accent/40 bg-blue-50/40 dark:bg-blue-950/20 space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-semibold text-accent">待确认入库候选题目（{generatedPrompts.length}）</span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setGeneratedPrompts([])}
                  className="text-zinc-500 hover:text-zinc-800 text-[11.5px]"
                >
                  清空
                </button>
                <button
                  onClick={handleImportGenerated}
                  className="h-7 px-3 rounded bg-accent text-white text-[11.5px] font-medium"
                >
                  导入所选题目
                </button>
              </div>
            </div>
            <div className="space-y-1 max-h-[240px] overflow-y-auto">
              {generatedPrompts.map((item, idx) => (
                <label
                  key={idx}
                  className="flex items-center gap-2 p-2 rounded bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-[12px] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={(e) => {
                      const next = [...generatedPrompts]
                      next[idx] = { ...item, checked: e.target.checked }
                      setGeneratedPrompts(next)
                    }}
                  />
                  <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[10.5px]">{item.stage}</span>
                  <span className="flex-1">{item.text}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 提示词列表 */}
      <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-[13px] font-semibold">
            当前项目测试词库（共 {prompts.length} 条 · 已启用 {prompts.filter((p) => p.enabled).length} 条）
          </h3>
        </div>
        {prompts.length === 0 ? (
          <div className="py-12 text-center text-[12px] text-zinc-400">
            暂无测试提示词，请点击上方「批量粘贴导入」或「使用大模型生成测试题矩阵」开始构建词库
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-zinc-50 dark:bg-zinc-950/60 text-zinc-500 text-left">
                <tr>
                  <th className="py-2 px-3 w-12 font-medium">启用</th>
                  <th className="py-2 px-3 w-20 font-medium">阶段</th>
                  <th className="py-2 px-3 w-36 font-medium">目标人群</th>
                  <th className="py-2 px-3 font-medium">提示词文本（双击或点编辑可修改）</th>
                  <th className="py-2 px-3 w-28 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {prompts.map((p) => (
                  <tr key={p.id} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-950/40">
                    <td className="py-2.5 px-3">
                      <input
                        type="checkbox"
                        checked={p.enabled}
                        onChange={async (e) => {
                          await window.geopulse.prompts.bulkUpsert(currentProjectId, [
                            { ...p, enabled: e.target.checked }
                          ])
                          await refreshProjectData(currentProjectId)
                        }}
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[11px]">{p.stage}</span>
                    </td>
                    <td className="py-2.5 px-3 text-zinc-500 text-[11.5px]">{p.persona}</td>
                    <td className="py-2.5 px-3">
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
                          <button
                            onClick={() => setEditingPromptId(null)}
                            className="text-[11px] text-zinc-400"
                          >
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
                    <td className="py-2.5 px-3 text-right space-x-2">
                      <button
                        onClick={() => {
                          setEditingPromptId(p.id)
                          setEditingText(p.text)
                        }}
                        className="text-[11px] text-zinc-500 hover:text-accent"
                      >
                        编辑
                      </button>
                      <button
                        onClick={async () => {
                          await window.geopulse.prompts.delete(p.id)
                          await refreshProjectData(currentProjectId)
                          showToast('已删除提示词', 'info')
                        }}
                        className="text-[11px] text-rose-600 hover:underline"
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
