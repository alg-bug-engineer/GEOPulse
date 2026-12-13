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
        rawKey.trim() || undefined,
        modelInput.trim() || undefined,
        baseUrlInput.trim() || undefined
      )
      await window.geopulse.llm.selectProvider(activeProvider.id)
      setRawKey('')
      await refreshGlobalMeta()
      showToast(`${activeProvider.name} 配置已加密保存并设为默认引擎`, 'success')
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
        showToast(`${activeProvider.name} (${modelInput.trim() || activeProvider.selectedModel}) 连通性通过（${res.latencyMs}ms）`, 'success')
      } else {
        showToast(res.error || '连通性测试失败', 'error')
      }
    } catch (e: any) {
      showToast(e?.message || '连通性测试失败', 'error')
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">分析模型与 API 配置</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            密钥通过 macOS Keychain（Electron safeStorage）加密存储在本地，直连官方商业接口，不经过第三方中转；未配置 Key 时仍可使用本地确定性规则完成基础打标。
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 左侧 Provider 选择 */}
        <div className="lg:col-span-5 space-y-2">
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
                    p.hasKey
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800'
                  }`}
                >
                  {p.hasKey ? (p.latency !== '—' ? p.latency : '已配 Key') : '未配置'}
                </span>
              </button>
            )
          })}
        </div>

        {/* 右侧表单与调用日志 */}
        <div className="lg:col-span-7 space-y-4">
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
                {activeProvider.hasKey && (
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
                <label className="block text-[11px] text-zinc-500 mb-1">默认模型 ID（下拉快选或手填）</label>
                <input
                  list={`models-${activeProvider.id}`}
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  placeholder="例如 gpt-5 / deepseek-chat"
                  className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-accent"
                />
                <datalist id={`models-${activeProvider.id}`}>
                  {activeProvider.models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-1 text-[11.5px] text-zinc-600 dark:text-zinc-400">
              <div className="font-semibold text-zinc-800 dark:text-zinc-200">能力用途与自动降级机制</div>
              <div>• 批量四维指标打标与实体消歧：优先使用当前激活商用模型，未配 Key 或超时自动降级至本地确定性规则。</div>
              <div>• 购买旅程测试矩阵扩展 & 4 渠道对位参考稿生成：调用当前激活引擎的指定模型生成结构化 JSON。</div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                disabled={testing}
                onClick={handleTest}
                className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                {testing ? '测试连接中...' : '测试连通性'}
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
              <h3 className="text-[13px] font-semibold">最近 API 调用与真实 Token 消耗明细</h3>
              <span className="text-[11px] text-zinc-400">仅展示最近 20 次实测请求</span>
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
