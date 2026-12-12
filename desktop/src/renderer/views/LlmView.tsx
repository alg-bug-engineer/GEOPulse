import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

export const LlmView: React.FC = () => {
  const { llmConfig, refreshGlobalMeta, showToast } = useAppStore()
  const activeProv =
    llmConfig?.providers.find((p) => p.id === llmConfig.selectedProviderId) || llmConfig?.providers[0]

  const [baseUrl, setBaseUrl] = useState(activeProv?.baseUrl || '')
  const [apiKeyInput, setApiKeyInput] = useState(activeProv?.maskedKey || '')
  const [selectedModel, setSelectedModel] = useState(activeProv?.selectedModel || '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!activeProv) return
    setBaseUrl(activeProv.baseUrl)
    setApiKeyInput(activeProv.maskedKey || '')
    setSelectedModel(activeProv.selectedModel)
  }, [activeProv?.id, activeProv?.maskedKey, activeProv?.baseUrl, activeProv?.selectedModel])

  if (!llmConfig || !activeProv) return null

  const balancePct = Math.round((llmConfig.builtinBalance / Math.max(1, llmConfig.builtinTotal)) * 100)

  const handleSetMode = async (mode: 'builtin' | 'byok') => {
    await window.geopulse.llm.setMode(mode)
    await refreshGlobalMeta()
    showToast(mode === 'builtin' ? '已切换至内置分析额度模式' : '已切换至自有云端 API 模式', 'info')
  }

  const handleSelectProvider = async (id: string) => {
    await window.geopulse.llm.selectProvider(id)
    await refreshGlobalMeta()
  }

  const handleSave = async () => {
    await window.geopulse.llm.saveProvider(activeProv.id, apiKeyInput, selectedModel, baseUrl)
    await refreshGlobalMeta()
    showToast('API 配置已通过 macOS Keychain 加密保存', 'success')
  }

  const handleTest = async () => {
    setBusy(true)
    try {
      const res = await window.geopulse.llm.testProvider(activeProv.id, apiKeyInput, baseUrl, selectedModel)
      await refreshGlobalMeta()
      if (res.ok) {
        showToast(`${activeProv.name} 连接测试成功 (${res.latencyMs}ms)`, 'success')
      } else {
        showToast(res.error || '连接测试失败', 'error')
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '测试失败', 'warning')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[17px] font-semibold tracking-tight">分析模型与额度配置</h1>
        <p className="text-[12px] text-zinc-500 mt-0.5">
          支持「开箱内置额度」零配置使用，也支持高频团队切换「自有商业云端 API Key」（DeepSeek、火山方舟、通义千问、Kimi、OpenAI、Gemini）直连控费。
        </p>
      </div>

      {/* 模式切换双卡 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <button
          onClick={() => void handleSetMode('builtin')}
          className={`text-left p-4 rounded-lg border transition-colors cursor-pointer ${
            llmConfig.mode === 'builtin'
              ? 'bg-surface-light dark:bg-surface-dark border-zinc-900 dark:border-zinc-100 ring-1 ring-zinc-900 dark:ring-zinc-100'
              : 'bg-surface-light/70 dark:bg-surface-dark/70 border-zinc-200 dark:border-zinc-800'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold">模式一：内置分析额度（团队默认模式）</span>
            <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-medium">
              零配置即用
            </span>
          </div>
          <p className="text-[11.5px] text-zinc-500 mt-1">
            无需额外配置开发者后台即可开箱运行四维语义打标与参考初稿生成；填入自有 Key 后可无缝升级直连。
          </p>
          <div className="mt-3 space-y-1">
            <div className="flex justify-between text-[11.5px] font-mono">
              <span>当前剩余 ¥{llmConfig.builtinBalance.toFixed(2)}</span>
              <span className="text-zinc-400">已调用 {llmConfig.builtinUsedCalls} 次</span>
            </div>
            <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
              <div className="h-full bg-emerald-600" style={{ width: `${balancePct}%` }} />
            </div>
          </div>
        </button>

        <button
          onClick={() => void handleSetMode('byok')}
          className={`text-left p-4 rounded-lg border transition-colors cursor-pointer ${
            llmConfig.mode === 'byok'
              ? 'bg-surface-light dark:bg-surface-dark border-zinc-900 dark:border-zinc-100 ring-1 ring-zinc-900 dark:ring-zinc-100'
              : 'bg-surface-light/70 dark:bg-surface-dark/70 border-zinc-200 dark:border-zinc-800'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold">模式二：自有云端 API Key（推荐团队直连）</span>
            <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-[10.5px] font-medium">
              官方直连零加价
            </span>
          </div>
          <p className="text-[11.5px] text-zinc-500 mt-1">
            密钥通过 macOS Keychain（safeStorage）加密存储在本地，直连官方商业接口，不经过第三方中转。
          </p>
          <div className="mt-3 text-[11.5px] font-mono text-zinc-600 dark:text-zinc-400">
            已配置接口：{llmConfig.providers.filter((p) => p.hasKey).length} / {llmConfig.providers.length} · 预估 100 题全流程 ¥0.42
          </div>
        </button>
      </div>

      {/* 云端 API 提供商配置面板 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 space-y-2">
          {llmConfig.providers.map((p) => (
            <button
              key={p.id}
              onClick={() => void handleSelectProvider(p.id)}
              className={`w-full text-left p-3 rounded-lg border flex items-center justify-between transition-colors cursor-pointer ${
                p.id === activeProv.id
                  ? 'bg-surface-light dark:bg-surface-dark border-zinc-900 dark:border-zinc-200'
                  : 'bg-surface-light/60 dark:bg-surface-dark/60 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300'
              }`}
            >
              <div>
                <div className="text-[12.5px] font-semibold">{p.name}</div>
                <div className="text-[11px] text-zinc-500">{p.priceHint}</div>
              </div>
              <span
                className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono shrink-0 ${
                  p.connected
                    ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500'
                }`}
              >
                {p.connected ? p.latency : p.hasKey ? '已保存' : '未配置'}
              </span>
            </button>
          ))}
        </div>

        <div className="xl:col-span-7 p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-3 text-[12px]">
          <div className="flex items-center justify-between pb-2.5 border-b border-zinc-200 dark:border-zinc-800">
            <div>
              <h2 className="text-[14px] font-semibold">{activeProv.name}</h2>
              <p className="text-[11px] text-zinc-500">服务商：{activeProv.vendor} · OpenAI 兼容协议</p>
            </div>
            <span className={`text-[11px] font-mono ${activeProv.connected ? 'text-emerald-600' : 'text-zinc-400'}`}>
              {activeProv.connected ? '● 已连通' : '○ 待验证'}
            </span>
          </div>

          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">接口地址 (Base URL)</label>
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5 font-mono text-[11.5px]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">API Key（safeStorage 加密存储）</label>
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="输入 sk-... 密钥"
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5 font-mono text-[11.5px]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">默认模型</label>
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5 font-mono text-[11.5px]"
              >
                {activeProv.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-1 text-[11.5px] text-zinc-600 dark:text-zinc-400">
            <div className="font-semibold text-zinc-800 dark:text-zinc-200">默认分任务成本路由</div>
            <div>• 批量四维指标打标与实体抽取：DeepSeek-Chat / Qwen-Plus（低单价高并发）</div>
            <div>• 对位参考初稿与优化策略生成：火山方舟 Doubao-Pro / DeepSeek-Reasoner</div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              disabled={busy}
              onClick={() => void handleTest()}
              className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
            >
              {busy ? '测试中...' : '测试连通性'}
            </button>
            <button
              onClick={() => void handleSave()}
              className="px-3.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
            >
              保存加密配置
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
