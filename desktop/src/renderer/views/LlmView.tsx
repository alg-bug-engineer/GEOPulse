import { TrendSettings } from "./TrendSettings"
import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

export const LlmView: React.FC = () => {
  const { openHosted, llmConfig, refreshGlobalMeta, showToast } = useAppStore()
  const [page,setPage]=useState(0)
  const [selectedId, setSelectedId] = useState('')
  const [rawKey, setRawKey] = useState('')
  const [modelInput, setModelInput] = useState('')
  const [baseUrlInput, setBaseUrlInput] = useState('')
  const [manualModelMode, setManualModelMode] = useState(false)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorBanner, setErrorBanner] = useState('')

  const providers = llmConfig?.providers || []
  const activeProvider = providers.find((p: { id: string }) => p.id === (selectedId || llmConfig?.selectedProviderId)) || providers[0]

  useEffect(() => {
    if (llmConfig && !selectedId) {
      setSelectedId(llmConfig.selectedProviderId)
    }
  }, [llmConfig, selectedId])

  useEffect(() => {
    if (activeProvider) {
      setErrorBanner('')
      setModelInput(activeProvider.selectedModel || activeProvider.models[0] || '')
      setBaseUrlInput(activeProvider.baseUrl || '')
      setRawKey('')
      setManualModelMode(false)
      setErrorBanner('')
    }
  }, [activeProvider?.id])

  if (!llmConfig || !activeProvider) {
    return <div className="py-16 text-center text-[13px] text-zinc-400">正在读取 Keychain 加密配置...</div>
  }

  const modelsList = Array.from(
    new Set([modelInput, ...(activeProvider.models || [])].filter((x) => Boolean(x && x.trim())))
  )

  const changed = !!rawKey || modelInput !== activeProvider.selectedModel || baseUrlInput !== activeProvider.baseUrl
  const availability = (p: typeof activeProvider) => {
    if (p.id === activeProvider.id && testing) return '检测中'
    if (p.id === activeProvider.id && changed) return '待检测'
    if (!p.hasKey) return '未配置'
    if (p.latency === '—') return '待检测'
    return p.connected && p.latency !== '失败' ? '可用' : '不可用'
  }

  const handleFetchModels = async (silentOnFail = false) => {
    setFetchingModels(true)
    setErrorBanner('')
    try {
      const res = await window.geopulse.llm.fetchModels(
        activeProvider.id,
        rawKey.trim() || undefined,
        baseUrlInput.trim() || undefined
      )
      await refreshGlobalMeta()
      if (res.ok) {
        const updatedProv = res.config.providers.find((p: { id: string }) => p.id === activeProvider.id)
        if (updatedProv?.selectedModel) {
          setModelInput(updatedProv.selectedModel)
        }
        setManualModelMode(false)
        showToast(`已从 ${activeProvider.name} 拉取 ${res.models.length} 个模型，生成能力需单独测试`, 'success')
      } else if (!silentOnFail && res.error) {
        setErrorBanner(res.error)
        showToast(res.error, 'warning')
      }
      return res
    } catch (e: any) {
      const msg = e?.message || '拉取模型列表失败'
      if (!silentOnFail) {
        setErrorBanner(msg)
        showToast(msg, 'error')
      }
      return { ok: false, models: activeProvider.models, error: msg }
    } finally {
      setFetchingModels(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    setErrorBanner('')
    const typedNewKey = rawKey.trim()
    try {
      await window.geopulse.llm.saveProvider(
        activeProvider.id,
        typedNewKey || undefined,
        modelInput.trim() || undefined,
        baseUrlInput.trim() || undefined
      )
      await window.geopulse.llm.selectProvider(activeProvider.id)
      setRawKey('')
      if (typedNewKey) {
        const res = await window.geopulse.llm.fetchModels(
          activeProvider.id,
          undefined,
          baseUrlInput.trim() || undefined
        )
        if (res.ok) {
          const updatedProv = res.config.providers.find((p: { id: string }) => p.id === activeProvider.id)
          if (updatedProv?.selectedModel) setModelInput(updatedProv.selectedModel)
        }
      }
      await refreshGlobalMeta()
      showToast(`${activeProvider.name} 配置已加密保存并设为默认引擎`, 'success')
    } catch (e: any) {
      const msg = e?.message || '保存配置失败'
      setErrorBanner(msg)
      showToast(msg, 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setErrorBanner('')
    try {
      const res = await window.geopulse.llm.testProvider(
        activeProvider.id,
        rawKey.trim() || undefined,
        baseUrlInput.trim() || undefined,
        modelInput.trim() || undefined
      )
      await refreshGlobalMeta()
      setRawKey('')
      if (res.ok) {
        showToast(
          `${activeProvider.name} (${modelInput.trim() || activeProvider.selectedModel}) 连通性通过（${res.latencyMs}ms）`,
          'success'
        )
      } else {
        const msg = res.error || '连通性测试失败'
        setErrorBanner(msg)
        showToast(msg, 'error')
      }
    } catch (e: any) {
      await refreshGlobalMeta()
      const msg = e?.message?.replace(/^.*?Error: /, '') || '连通性测试失败'
      setErrorBanner(msg)
      showToast(msg, 'error')
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-4 max-w-[1190px] mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">分析模型与 API 配置</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            <button className="text-accent hover:underline" onClick={()=>openHosted('matrix')}>免配密钥，查看平台托管与额度 →</button> · 密钥通过 macOS 钥匙串加密后保存在本机。请核对接口地址，调用只使用所选服务。默认密钥不可用时，判读使用本地规则。
          </p>
        </div>
        <div className="flex items-center gap-4 text-[12px] font-mono bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-3 py-1.5 rounded-md">
          <span>
            累计调用 <strong>{llmConfig.usageSummary.totalCalls}</strong> 次
          </span>
          <span className="text-zinc-300 dark:text-zinc-700">|</span>
          <span>
            Tokens <strong>{llmConfig.usageSummary.totalPromptTokens + llmConfig.usageSummary.totalCompletionTokens}</strong>
          </span>
        </div>
      </div>

      {providers.some(p=>p.migrationPending) && (
        <p role="alert" className="text-xs text-amber-700">
          {providers.filter(p=>p.migrationPending).map(p=>p.name).join('、')} 的历史明文密钥尚未完成加密验证，已停用。请解锁钥匙串后重试或重新保存密钥。
        </p>
      )}
      <div className="models14">
        {/* 左侧 Provider 选择 */}
        <div className="space-y-2">
          {providers.map((p) => {
            const isCurrentSelected = llmConfig.selectedProviderId === p.id
            const isViewing = activeProvider.id === p.id
            return (
              <button
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className={`w-full p-3 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                  isViewing
                    ? 'bg-white dark:bg-zinc-900 border-zinc-900 dark:border-zinc-200 shadow-xs'
                    : 'bg-white/70 dark:bg-zinc-900/70 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-[12.5px] truncate">{p.name}</span>
                    {isCurrentSelected && (
                      <span className="px-1.5 py-0.5 rounded bg-accent text-white text-[10px] shrink-0">默认激活</span>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5 truncate">{p.priceHint}</div>
                </div>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono shrink-0 ${
                    ['可用', '不可用'].includes(availability(p))
                      ? availability(p) === '不可用'
                        ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800'
                  }`}
                >
                  {availability(p)}
                </span>
              </button>
            )
          })}
        </div>

        {/* 右侧表单与调用日志 */}
        <div className="min-w-0 space-y-4">
          <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
            <div className="flex items-center justify-between pb-2.5 border-b border-zinc-200 dark:border-zinc-800">
              <div>
                <h2 className="text-[14px] font-semibold">{activeProvider.name}</h2>
                <p className="text-[11px] text-zinc-500">
                  服务商：{activeProvider.vendor} · OpenAI Chat Completions 兼容协议
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-[11px] font-mono ${activeProvider.hasKey ? 'text-emerald-600' : 'text-zinc-400'}`}>
                  {activeProvider.hasKey ? '● 已保存 Key' : '○ 待配置'}
                </span>
                {(activeProvider.hasKey || activeProvider.migrationPending) && (
                  <button
                    onClick={async () => {
                      if (!window.confirm(`确认清除 ${activeProvider.name} 已保存的 API Key？`)) return
                      await window.geopulse.llm.clearProviderKey(activeProvider.id)
                      await refreshGlobalMeta()
                      showToast('已清除 API Key', 'info')
                    }}
                    className="h-7 px-2.5 rounded border border-rose-200 dark:border-rose-900 text-rose-600 text-[11px] cursor-pointer"
                  >
                    清除 Key
                  </button>
                )}
              </div>
            </div>

            {errorBanner && (
              <div className="p-2.5 rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 flex items-start justify-between gap-2 text-[11.5px]">
                <span className="break-all">{errorBanner}</span>
                <button
                  onClick={() => setErrorBanner('')}
                  className="text-rose-500 hover:text-rose-700 shrink-0 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">接口地址 Base URL（含 `/v1`）</label>
              <input
                value={baseUrlInput}
                onChange={(e) => setBaseUrlInput(e.target.value)}
                placeholder="https://api.example.com/v1"
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-accent"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-500 mb-1">
                  API Key {activeProvider.maskedKey ? `(当前已存: ${activeProvider.maskedKey})` : '(尚未填写)'}
                </label>
                <input
                  type="password"
                  value={rawKey}
                  onChange={(e) => setRawKey(e.target.value)}
                  placeholder={activeProvider.hasKey ? '留空将保留现有 Key；输入新 Key 则覆盖' : '输入 sk-... API Key'}
                  className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-accent"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-zinc-500">默认模型 ({modelsList.length} 可选)</label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={fetchingModels}
                      onClick={() => void handleFetchModels(false)}
                      className="text-[11px] text-accent hover:underline cursor-pointer disabled:opacity-50"
                    >
                      {fetchingModels ? '拉取中...' : '拉取模型列表'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualModelMode((v) => !v)}
                      className="text-[11px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      {manualModelMode ? '下拉选择' : '手填ID'}
                    </button>
                  </div>
                </div>
                {manualModelMode ? (
                  <input
                    value={modelInput}
                    onChange={(e) => setModelInput(e.target.value)}
                    placeholder="输入模型 ID 或接入点 ep-..."
                    className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-accent"
                  />
                ) : (
                  <select
                    value={modelInput}
                    onChange={(e) => setModelInput(e.target.value)}
                    className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-accent"
                  >
                    {modelsList.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-1 text-[11.5px] text-zinc-600 dark:text-zinc-400">
              <div className="font-semibold text-zinc-800 dark:text-zinc-200">当前模型 · {availability(activeProvider)}</div>
              <div>• 获取列表仅确认可以查询模型。点击「检测可用性」会发送一条简短请求，可能产生少量费用。</div>
              <div>• 生成失败时可检查系统代理或切换模型。原有稿件会保留。</div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                disabled={fetchingModels}
                onClick={() => void handleFetchModels(false)}
                className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                {fetchingModels ? '拉取中...' : '刷新模型列表'}
              </button>
              <button
                disabled={testing}
                onClick={handleTest}
                className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                {testing ? '检测中...' : '检测可用性'}
              </button>
              <button
                disabled={saving}
                onClick={handleSave}
                className="px-3.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer disabled:opacity-50"
              >
                {saving ? '保存中...' : '保存并设为默认引擎'}
              </button>
            </div>
          </div>

          {/* 真实 Token 与调用日志 */}
          <div className="rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-[13px] font-semibold">调用记录 · 最近 {llmConfig.recentLogs.length} 次</h3>
              <span className="text-[11px] text-zinc-400"><button disabled={!page} onClick={()=>setPage(page-1)}>上一页</button>　{page+1} / {Math.max(1,Math.ceil(llmConfig.recentLogs.length/5))}　<button disabled={(page+1)*5>=llmConfig.recentLogs.length} onClick={()=>setPage(page+1)}>下一页</button></span>
            </div>
            {llmConfig.recentLogs.length === 0 ? (
              <div className="py-8 text-center text-[12px] text-zinc-400">暂无大模型调用日志</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11.5px]">
                  <thead className="bg-zinc-50 dark:bg-zinc-950/60 text-zinc-500 text-left">
                    <tr>
                      <th className="py-2 px-3 font-medium">时间</th>
                      <th className="py-2 px-3 font-medium">引擎 / 模型</th>
                      <th className="py-2 px-3 font-medium">任务类型</th>
                      <th className="py-2 px-3 font-medium">Tokens (In/Out)</th>
                      <th className="py-2 px-3 font-medium">耗时</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 font-mono">
                    {llmConfig.recentLogs.slice(page*5,page*5+5).map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 px-3 text-zinc-500">
                          {new Date(log.createdAt).toLocaleString('zh-CN')}
                        </td>
                        <td className="py-2 px-3">
                          {log.providerId} / {log.model}
                        </td>
                        <td className="py-2 px-3 font-sans">{log.taskType==='action_advice'?'AI 行动建议':log.taskType==='eval_answer'?'回答分析':log.taskType==='draft_plan'?'创作策划':log.taskType==='draft_gen'?'正文写作':log.taskType==='draft_review'?'审稿修订':log.taskType}</td>
                        <td className="py-2 px-3">
                          {log.promptTokens} / {log.completionTokens}
                        </td>
                        <td className="py-2 px-3 text-zinc-500">{log.latencyMs}ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
      <details className="text-xs"><summary className="cursor-pointer py-2">题库设置 · 行业指南</summary><TrendSettings /></details>
    </div>
  )
}
