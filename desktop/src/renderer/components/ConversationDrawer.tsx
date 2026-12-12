import React, { useMemo } from 'react'
import { useAppStore } from '../store/useAppStore'
import type { Project } from '../../shared-types'

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeRegExp(str: string): string {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildHighlightedHtml(md: string, proj: Project | undefined): string {
  let html = escapeHtml(md)
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  if (!proj) return html.replace(/\n/g, '<br/>')

  const misTerms = (proj.misAliases || []).filter(Boolean)
  const brandTerms = [proj.name, ...(proj.aliases || [])].filter(Boolean)
  const compTerms = (proj.competitors || []).filter(Boolean)

  for (const t of misTerms) {
    html = html.replace(new RegExp(escapeRegExp(t), 'gi'), (m) => `<span class="hl-misid">${m}</span>`)
  }
  for (const t of brandTerms) {
    html = html.replace(new RegExp(escapeRegExp(t), 'gi'), (m) => `<span class="hl-brand">${m}</span>`)
  }
  for (const t of compTerms) {
    html = html.replace(new RegExp(escapeRegExp(t), 'gi'), (m) => `<span class="hl-comp">${m}</span>`)
  }
  return html.replace(/\n/g, '<br/>')
}

export const ConversationDrawer: React.FC = () => {
  const {
    activeConvDetail: conv,
    activeDrawerTab,
    projects,
    currentProjectId,
    closeConvDrawer,
    setDrawerTab,
    saveHumanAudit,
    showToast
  } = useAppStore()

  const proj = projects.find((p) => p.id === currentProjectId)
  const highlightedHtml = useMemo(
    () => (conv ? buildHighlightedHtml(conv.answerMarkdown, proj) : ''),
    [conv, proj]
  )

  if (!conv) return null

  const cited = (conv.citations || []).filter((c) => c.citeType === 'cited')
  const retrievedOnly = (conv.citations || []).filter((c) => c.citeType === 'retrieved_only')

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      showToast(label, 'success')
    } catch {
      showToast('复制失败，请手动选中复制', 'error')
    }
  }

  return (
    <>
      <div onClick={closeConvDrawer} className="fixed inset-0 bg-black/25 z-40" />
      <aside className="fixed top-0 right-0 h-full w-full max-w-[680px] bg-surface-light dark:bg-surface-dark border-l border-zinc-200 dark:border-zinc-800 shadow-2xl z-50 flex flex-col">
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between shrink-0">
          <div className="font-semibold text-[13.5px]">
            {conv.platform} · 问答详情
          </div>
          <button
            onClick={closeConvDrawer}
            className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer text-[16px]"
          >
            ✕
          </button>
        </div>

        {/* Human Audit Bar */}
        <div className="px-4 py-2.5 bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-[11.5px] shrink-0">
          <span className="text-zinc-500">人工复核（修改后实时更新统计指标）：</span>
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => void saveHumanAudit(conv.id, 'recommended')}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                conv.recommended && !conv.misidentified
                  ? 'bg-emerald-600 text-white border-emerald-600 font-medium'
                  : 'border-zinc-300 dark:border-zinc-700'
              }`}
            >
              已推荐
            </button>
            <button
              onClick={() => void saveHumanAudit(conv.id, 'mentioned')}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                conv.mentioned && !conv.recommended && !conv.misidentified
                  ? 'bg-amber-500 text-white border-amber-500 font-medium'
                  : 'border-zinc-300 dark:border-zinc-700'
              }`}
            >
              仅提及
            </button>
            <button
              onClick={() => void saveHumanAudit(conv.id, 'misidentified')}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                conv.misidentified
                  ? 'bg-rose-600 text-white border-rose-600 font-medium'
                  : 'border-zinc-300 dark:border-zinc-700'
              }`}
            >
              品牌误判
            </button>
            <button
              onClick={() => void saveHumanAudit(conv.id, 'missed')}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                !conv.mentioned && !conv.misidentified
                  ? 'bg-zinc-700 text-white border-zinc-700 font-medium'
                  : 'border-zinc-300 dark:border-zinc-700'
              }`}
            >
              未提及
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-4 pt-2.5 border-b border-zinc-200 dark:border-zinc-800 flex gap-5 text-[12px] shrink-0">
          {[
            ['answer', '回答原文'],
            ['sources', `引用来源 (${cited.length})`],
            ['raw', '采集元数据']
          ].map(([k, l]) => (
            <button
              key={k}
              onClick={() => setDrawerTab(k as 'answer' | 'sources' | 'raw')}
              className={`pb-2 border-b-2 cursor-pointer ${
                activeDrawerTab === k
                  ? 'border-zinc-900 dark:border-zinc-100 font-semibold'
                  : 'border-transparent text-zinc-500'
              }`}
            >
              {l}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {activeDrawerTab === 'answer' && (
            <div className="space-y-4 text-[12.5px]">
              <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                <div className="text-[11px] text-zinc-400 mb-1">
                  测试提问（{conv.stage} · {conv.capturedAt.slice(0, 16).replace('T', ' ')}）
                </div>
                <div className="font-semibold text-zinc-900 dark:text-zinc-100">{conv.promptText}</div>
              </div>

              {conv.lossReason && (
                <div className="p-2.5 rounded-md bg-rose-50/80 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-[12px] text-rose-800 dark:text-rose-300">
                  <strong>诊断要点：</strong>
                  {conv.lossReason}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                  <span>AI 回答全文（完整还原）</span>
                  <span className="flex items-center gap-2">
                    <span className="hl-brand">本品牌</span>
                    <span className="hl-comp">竞品</span>
                    <span className="hl-misid">误判词</span>
                  </span>
                </div>
                <div
                  className="p-3.5 rounded-md border border-zinc-200 dark:border-zinc-800 leading-relaxed text-[13px] bg-white dark:bg-zinc-950/50"
                  dangerouslySetInnerHTML={{ __html: highlightedHtml }}
                />
              </div>

              {conv.thinkingText && (
                <details className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 p-3 text-[12px]">
                  <summary className="cursor-pointer font-medium text-zinc-600 dark:text-zinc-400">
                    查看模型推理与检索思路
                  </summary>
                  <p className="mt-2 text-zinc-500 leading-relaxed">{conv.thinkingText}</p>
                </details>
              )}
            </div>
          )}

          {activeDrawerTab === 'sources' && (
            <div className="space-y-4 text-[12px]">
              <div>
                <div className="text-[11.5px] font-semibold mb-2">正文实际引用来源（{cited.length} 条）</div>
                <div className="space-y-2">
                  {cited.length ? (
                    cited.map((s, idx) => (
                      <div
                        key={`${s.url}-${idx}`}
                        className="p-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-zinc-900 dark:text-zinc-100">{s.title}</span>
                          <span className="px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-[10.5px] shrink-0">
                            {s.channelCategory}
                          </span>
                        </div>
                        <button
                          onClick={() => void window.geopulse.app.openExternal(s.url)}
                          className="text-left font-mono text-[11px] text-accent break-all hover:underline cursor-pointer"
                        >
                          {s.url}
                        </button>
                      </div>
                    ))
                  ) : (
                    <div className="text-zinc-400">本题无外部引用链接</div>
                  )}
                </div>
              </div>

              {retrievedOnly.length > 0 && (
                <div>
                  <div className="text-[11.5px] font-semibold mb-2 text-amber-700 dark:text-amber-400">
                    检索已召回但正文未采纳（{retrievedOnly.length} 条）
                  </div>
                  <div className="space-y-2">
                    {retrievedOnly.map((s, idx) => (
                      <div
                        key={`${s.url}-${idx}`}
                        className="p-3 rounded-md border border-amber-200 dark:border-amber-800/80 bg-amber-50/50 dark:bg-amber-950/30 space-y-1"
                      >
                        <div className="font-medium">{s.title}</div>
                        <div className="font-mono text-[11px] text-zinc-500 break-all">{s.url}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeDrawerTab === 'raw' && (
            <div className="space-y-3 text-[12px]">
              <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-2">
                <div className="flex justify-between">
                  <span className="text-zinc-500">采集账号</span>
                  <span className="font-medium">{conv.accountName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">采集通道</span>
                  <span className="font-mono">{conv.captureMethod}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-zinc-500 shrink-0">原会话直达链接</span>
                  <button
                    onClick={() => void window.geopulse.app.openExternal(conv.conversationUrl)}
                    className="font-mono text-accent truncate hover:underline cursor-pointer"
                  >
                    {conv.conversationUrl}
                  </button>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-zinc-500 shrink-0">内部检索改写词</span>
                  <span className="font-mono text-right">{(conv.fanoutQueries || []).join(' / ') || '无'}</span>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => void copyText(conv.conversationUrl, '已复制原始会话链接')}
                  className="px-2.5 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 cursor-pointer"
                >
                  复制会话链接
                </button>
                <button
                  onClick={() => void copyText(conv.answerMarkdown, '已复制回答原文')}
                  className="px-2.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
                >
                  复制回答原文
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  )
}
