import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

export const LlmView: React.FC = () => {
  const { llmConfig, refreshGlobalMeta, showToast } = useAppStore()
  const [selectedId, setSelectedId] = useState('')
  const [rawKey, setRawKey] = useState('')
  const [modelInput, setModelInput] = useState('')
  const [baseUrlInput, setBaseUrlInput] = useState('')
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)

  const providers = llmConfig?.providers || []
  const activeProvider = providers.find((p) => p.id === (selectedId || llmConfig?.selectedProviderId)) || providers[0]

  useEffect(() => {
    if (llmConfig && !selectedId) {
      setSelectedId(llmConfig.selectedProviderId)
    }
  }, [llmConfig, selectedId])

  useEffect(() => {
    if (activeProvider) {
      setModelInput(activeProvider.selectedModel || activeProvider.models[0] || '')
      setBaseUrlInput(activeProvider.baseUrl || '')
      setRawKey('')
    }
  }, [activeProvider?.id])

  if (!llmConfig || !activeProvider) {
    return <div className="py-16 text-center text-[13px] text-zinc-400">正在读取 Keychain 加密配置...</div>
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await window.geopulse.llm.saveProvider(
        activeProvider.id,
        rawKey.trim(),
        modelInput.trim(),
        baseUrlInput.trim()
      )
      await window.geopulse.llm.selectProvider(activeProvider.id)
      setRawKey('')
      await refreshGlobalMeta()
      showToast(`${activeProvider.name} 配置已加密保存至 macOS Keychain`, 'success')
    } catch (e: any) {
      showToast(e?.message || '保存配置失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    try {
      const res = await window.geopulse.llm.testProvider(
        activeProvider.id,
        rawKey.trim() || undefined,
        baseUrlInput.trim() || undefined,
        modelInput.trim() || undefined
      )
      await refreshGlobalMeta()
      if (res.ok) {
        showToast(`${activeProvider.name} 连通性测试通过（延迟 ${res.latencyMs}ms）`, 'success')
      } else {
        showToast(res.error || '连通性测试失败', 'error')
      }
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* 顶部 Key 状态概览 */}
      <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-[13.5px] font-semibold">商用推理大模型配置（Keychain 本地加密存储）</h2>
          <p className="text-[11px] text-zinc-500">
            所有 API Key 均通过 Electron `safeStorage`（macOS 钥匙串）加密存储于本机，不经过任何第三方中转。未配置 Key 时仍可使用本地正则与信源规则进行四维基础判读。
          </p>
        </div>
        <div className="flex items-center gap-4 text-[12px] font-mono">
          <div>
            <span className="text-zinc-500 mr-1.5">累计调用:</span>
            <span className="font-semibold">{llmConfig.usageSummary.totalCalls} 次</span>
          </div>
          <div>
            <span className="text-zinc-500 mr-1.5">Tokens:</span>
            <span className="font-semibold">
              {llmConfig.usageSummary.totalPromptTokens + llmConfig.usageSummary.totalCompletionTokens}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 左侧 Provider 选择 */}
        <div className="lg:col-span-4 space-y-2">
          {providers.map((p) => {
            const isCurrentSelected = llmConfig.selectedProviderId === p.id
            const isViewing = activeProvider.id === p.id
            return (
              <button
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className={`w-full p-3 rounded-xl border text-left transition-colors ${
                  isViewing
                    ? 'bg-blue-50/50 dark:bg-blue-950/25 border-accent'
                    : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-[12.5px]">{p.name}</div>
                  <div className="flex items-center gap-1.5">
                    {isCurrentSelected && (
                      <span className="px-1.5 py-0.5 rounded bg-accent text-white text-[10px]">默认激活</span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] ${
                        p.hasKey
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800'
                      }`}
                    >
                      {p.hasKey ? '已配 Key' : '未配置'}
                    </span>
                  </div>
                </div>
                <div className="mt-1 text-[11px] text-zinc-500 flex items-center justify-between">
                  <span>{p.vendor}</span>
                  <span className="font-mono">{p.latency}</span>
                </div>
              </button>
            )
          })}
        </div>

        {/* 右侧表单与调用日志 */}
        <div className="lg:col-span-8 space-y-4">
          <div className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-3.5 text-[12px]">
            <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-2.5">
              <div>
                <div className="text-[13.5px] font-semibold">{activeProvider.name}</div>
                <div className="text-[11px] text-zinc-500">{activeProvider.priceHint}</div>
              </div>
              {activeProvider.hasKey && (
                <button
                  onClick={async () => {
                    if (!window.confirm(`确认清除 ${activeProvider.name} 已保存的 API Key？`)) return
                    await window.geopulse.llm.clearProviderKey(activeProvider.id)
                    await refreshGlobalMeta()
                    showToast('已清除 API Key', 'info')
                  }}
                  className="h-7 px-2.5 rounded border border-rose-200 dark:border-rose-900 text-rose-600 text-[11px]"
                >
                  清除 Key
                </button>
              )}
            </div>

            <div>
              <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                API Key {activeProvider.maskedKey ? `(当前已存: ${activeProvider.maskedKey})` : '(尚未填写)'}
              </label>
              <input
                type="password"
                value={rawKey}
                onChange={(e) => setRawKey(e.target.value)}
                placeholder={activeProvider.hasKey ? '留空表示保留原 Key，如需更换请重新输入' : '输入 sk-... API Key'}
                className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 font-mono outline-none focus:border-accent"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                  模型 ID（支持下拉快选或手动输入任意模型名）
                </label>
                <input
                  list={`models-${activeProvider.id}`}
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  placeholder="例如 deepseek-chat / gpt-4o"
                  className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 font-mono outline-none focus:border-accent"
                />
                <datalist id={`models-${activeProvider.id}`}>
                  {activeProvider.models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                  OpenAI 兼容 Base URL（含 `/v1`）
                </label>
                <input
                  value={baseUrlInput}
                  onChange={(e) => setBaseUrlInput(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 font-mono outline-none focus:border-accent"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                disabled={testing}
                onClick={handleTest}
                className="h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50"
              >
                {testing ? '测试连接中...' : '测试连通性'}
              </button>
              <button
                disabled={saving}
                onClick={handleSave}
                className="h-8 px-4 rounded-lg bg-accent text-white font-medium disabled:opacity-50"
              >
                {saving ? '保存中...' : '保存并设为默认引擎'}
              </button>
            </div>
          </div>

          {/* 真实 Token 与调用日志 */}
          <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-[13px] font-semibold">最近 API 调用与真实 Token 消耗明细</h3>
              <span className="text-[11px] text-zinc-400">仅展示最近 25 次实测请求</span>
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
                    {llmConfig.recentLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 px-3 text-zinc-500">
                          {new Date(log.createdAt).toLocaleString('zh-CN')}
                        </td>
                        <td className="py-2 px-3">
                          {log.providerId} / {log.model}
                        </td>
                        <td className="py-2 px-3 font-sans">{log.taskType}</td>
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
    </div>
  )
}
