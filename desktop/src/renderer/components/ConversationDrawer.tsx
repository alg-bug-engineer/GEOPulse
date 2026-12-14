import React, { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import { StatusBadge } from './Badges'

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function decision(row:{mentioned:boolean;recommended:boolean;misidentified:boolean}) {
  return row.misidentified ? '品牌误判' : row.recommended ? '已推荐' : row.mentioned ? '仅提及' : '未提及'
}

export const ConversationDrawer: React.FC = () => {
  const {
    activeConvDetail,
    activeDrawerTab,
    projects,
    currentProjectId,
    closeConvDrawer,
    setDrawerTab,
    saveHumanAudit,
    reEvaluateConv,
    deleteConv,
    showToast
  } = useAppStore()

  const [auditNote, setAuditNote] = useState('')
  const [busy, setBusy] = useState(false)

  const conv = activeConvDetail
  const project = projects.find((p) => p.id === currentProjectId) || projects[0]

  useEffect(() => {
    setAuditNote(conv?.auditNote || '')
  }, [conv?.id, conv?.auditNote])

  const highlightedAnswerHtml = useMemo(() => {
    if (!conv || !project) return ''
    let html = escapeHtml(conv.answerMarkdown || '（无回答正文）')
    const brands = Array.from(new Set([project.name, ...(project.aliases || [])].filter(Boolean)))
    const misids = Array.from(new Set((project.misAliases || []).filter(Boolean)))
    const comps = Array.from(new Set((project.competitors || []).filter(Boolean)))

    for (const b of brands) {
      html = html.replace(new RegExp(escapeRegExp(escapeHtml(b)), 'g'), `<span class="hl-brand">${escapeHtml(b)}</span>`)
    }
    for (const m of misids) {
      html = html.replace(new RegExp(escapeRegExp(escapeHtml(m)), 'g'), `<span class="hl-misid">${escapeHtml(m)}</span>`)
    }
    for (const c of comps) {
      html = html.replace(new RegExp(escapeRegExp(escapeHtml(c)), 'g'), `<span class="hl-comp">${escapeHtml(c)}</span>`)
    }
    return html.replace(/\n/g, '<br/>')
  }, [conv, project])

  if (!conv) return null

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存失败，请重新打开问答', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px]" onClick={closeConvDrawer} />
      <aside className="relative w-full max-w-[660px] h-full bg-white dark:bg-zinc-900 border-l border-zinc-200 dark:border-zinc-800 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 bg-zinc-50/70 dark:bg-zinc-900">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                {conv.platform}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-500">
                {conv.stage}
              </span>
              <StatusBadge conv={conv} />
              {conv.ambiguousLegacy && <span className="text-xs text-amber-700">旧批次同题多条，题位待核对</span>}
              {conv.historicalAttempt && <span className="text-xs text-zinc-500">历史尝试 · 不计入统计</span>}
              {conv.needsReview && <span className="text-xs text-amber-700 dark:text-amber-400">待复核</span>}
              {conv.humanAudited && (
                <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-accent border border-blue-200 dark:border-blue-900">
                  已人工校准
                </span>
              )}
            </div>
            <div className="mt-1.5 text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
              {conv.promptText}
            </div>
            <div className="mt-1 text-[11px] text-zinc-500 flex items-center gap-3 flex-wrap">
              <span>采集时间：{new Date(conv.capturedAt).toLocaleString('zh-CN')}</span>
              <span>采集方式：{conv.status !== 'success' ? '未完成' : conv.captureMethod === 'dom_markdown' ? '网页正文' : '网页与网络数据'}</span>
              <span>账号：{conv.accountName || '—'}</span>
            </div>
          </div>
          <button
            onClick={closeConvDrawer}
            className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
            title="关闭"
          >
            ✕
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-5 text-[12px]">
            {[
              { id: 'answer', label: 'AI 回答与实体高亮' },
              { id: 'sources', label: `信源明细 (${(conv.citations || []).length})` },
              { id: 'raw', label: '检索词与采集说明' }
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setDrawerTab(t.id as 'answer' | 'sources' | 'raw')}
                className={`py-2.5 border-b-2 transition-colors ${
                  activeDrawerTab === t.id
                    ? 'border-accent text-accent font-medium'
                    : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {conv.conversationUrl && (
            <button
              onClick={() => window.geopulse.app.openExternal(conv.conversationUrl)}
              className="text-[11px] text-accent hover:underline"
            >
              打开原网页 ↗
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeDrawerTab === 'answer' && (
            <>
              <div className="flex items-center gap-3 text-[11px] text-zinc-500 flex-wrap">
                <span className="inline-flex items-center gap-1">
                  <span className="hl-brand">我方品牌</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="hl-comp">竞品品牌</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="hl-misid">误判/混淆词</span>
                </span>
                {conv.lossReason && (
                  <span className="text-rose-600 dark:text-rose-400 font-medium">· 失分归因：{conv.lossReason}</span>
                )}
              </div>

              {conv.status !== 'success' && conv.errorCode && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-[12px] text-rose-700 dark:text-rose-300">
                  采集异常（{conv.status}）：{conv.errorCode}
                </div>
              )}

              <div
                className="p-4 rounded-lg bg-zinc-50 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 text-[12.5px] leading-relaxed text-zinc-800 dark:text-zinc-200"
                dangerouslySetInnerHTML={{ __html: highlightedAnswerHtml }}
              />

              {conv.thinkingText && (
                <details className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-[11.5px] text-zinc-600 dark:text-zinc-400">
                  <summary className="cursor-pointer font-medium text-zinc-700 dark:text-zinc-300">
                    查看深度思考 / 推理过程（{conv.thinkingText.length} 字）
                  </summary>
                  <div className="mt-2 whitespace-pre-wrap leading-relaxed">{conv.thinkingText}</div>
                </details>
              )}

              {conv.status==='success' && (
                <section className="text-xs leading-6 space-y-1">
                  <strong>当前生效 · {decision(conv)}（{conv.humanAudited ? '人工复核' : conv.assessmentSource==='model' ? '模型判读' : conv.assessmentSource==='legacy' ? '历史判读' : '本地规则'}）</strong>
                  <span className="text-zinc-500 ml-2">证据版本 {conv.evidenceRevision}</span>
                  {conv.machineAssessment && <p className="text-zinc-500">
                    最近自动判读 · {decision(conv.machineAssessment)} · {conv.machineAssessment.assessmentVersion}
                    {conv.humanAudited && '，保留人工结论'}
                  </p>}
                  {!!conv.pastNotes?.length && (
                    <details className="text-zinc-500">
                      <summary className="cursor-pointer">旧证据备注（不影响当前判读）</summary>
                      {conv.pastNotes.map((n,i)=><p key={i}>版本 {n.revision} · {n.note}</p>)}
                    </details>
                  )}
                  {conv.fallbackReason && <p className="text-amber-700 dark:text-amber-400">{conv.fallbackReason}</p>}
                  {conv.needsReview && <p className="text-amber-700 dark:text-amber-400">原文、来源或自动判断需要核对。请根据当前证据重新判定。</p>}
                  {conv.humanAudited && !conv.historicalAttempt && (
                    <button className="text-accent" disabled={busy}
                      onClick={()=>runAction(()=>saveHumanAudit(conv.id,{mode:'revoke'}))}>撤销人工结论，采用自动判读</button>
                  )}
                </section>
              )}
              {!conv.historicalAttempt && conv.status==='success' && (
              <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/40 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-[11.5px] font-semibold text-zinc-700 dark:text-zinc-200">人工复核判定</div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[
                      { key: 'recommended', label: '标为已推荐' },
                      { key: 'mentioned', label: '标为仅提及' },
                      { key: 'misidentified', label: '标为品牌误判' },
                      { key: 'missed', label: '标为未提及' }
                    ].map((opt) => (
                      <button
                        key={opt.key}
                        disabled={busy}
                        onClick={() =>
                          runAction(() =>
                            saveHumanAudit(conv.id, {
                              mode: opt.key as 'recommended' | 'mentioned' | 'misidentified' | 'missed',
                              auditNote
                            })
                          )
                        }
                        className="px-2 py-1 rounded text-[11px] border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-accent hover:text-accent disabled:opacity-50"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    value={auditNote}
                    onChange={(e) => setAuditNote(e.target.value)}
                    placeholder="填写人工审核备注（如竞品归因、截屏取证号等）..."
                    className="flex-1 h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[12px] outline-none focus:border-accent"
                  />
                  <button
                    disabled={busy}
                    onClick={() => runAction(() => saveHumanAudit(conv.id, { auditNote }))}
                    className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700 text-[11.5px] hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
                  >
                    保存备注
                  </button>
                </div>
              </div>)}
            </>
          )}

          {activeDrawerTab === 'sources' && (
            <div className="space-y-2.5">
              {conv.platformKey === 'doubao' && (
                <div className="text-xs leading-6 break-words">
                  {conv.searchSummary && <div>豆包显示 · {conv.searchSummary}</div>}
                  {conv.searchSummary && (Number(conv.searchSummary.match(/(\d+)\s*个关键词/)?.[1]) > conv.fanoutQueries.length ||
                    Number(conv.searchSummary.match(/(\d+)\s*篇资料/)?.[1]) > (conv.citations || []).length) &&
                    <div className="text-amber-600">明细少于豆包显示数量，可能有重复链接或未采集到的资料。</div>}
                  <strong>检索词 {conv.fanoutQueries.length} · 正文引用 {(conv.citations || []).filter(c=>c.citeType==='cited').length} · 仅检索 {(conv.citations || []).filter(c=>c.citeType==='retrieved_only').length} · 抖音视频 {(conv.citations || []).filter(c=>c.channelCategory==='抖音' && c.contentFormat.startsWith('短视频')).length}</strong>
                  {conv.fanoutQueries.map(q=><div key={q}>{q}</div>)}
                  <div className="text-zinc-500">资料按链接去重。仅检索表示未在正文中识别到对应引用。</div>
                </div>
              )}
              {(conv.citations || []).length === 0 ? (
                <div className="py-12 text-center text-[12px] text-zinc-400">
                  本条对话未捕获到结构化引用信源（可能未触发联网检索，或平台未通过 SSE/DOM 返回引用卡）
                </div>
              ) : (
                (conv.citations || []).map((c, idx) => (
                  <div
                    key={c.id || idx}
                    className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800">
                          {c.citeType === 'cited' ? '已引用' : '仅检索'}
                        </span>
                        <span className="text-[10.5px] px-1.5 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300">
                          {c.channelCategory} · {c.contentFormat}
                        </span>
                        {c.mentionsBrand && (
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                            含我方
                          </span>
                        )}
                        {(c.mentionsComp || []).length > 0 && (
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                            含竞品: {c.mentionsComp.join(', ')}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-zinc-400 font-mono">{c.domain}</span>
                    </div>
                    <div className="mt-1.5 text-[12.5px] font-medium text-zinc-900 dark:text-zinc-100">
                      {c.title || c.url}
                    </div>
                    {c.url && (
                      <button
                        onClick={() => window.geopulse.app.openExternal(c.url)}
                        className="mt-1 text-[11px] text-accent hover:underline truncate max-w-full block text-left"
                      >
                        {c.url}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {activeDrawerTab === 'raw' && (
            <div className="space-y-4">
              <div>
                <div className="text-[11.5px] font-semibold text-zinc-700 dark:text-zinc-200 mb-1.5">
                  AI 回答时使用的检索词
                </div>
                {(conv.fanoutQueries || []).length === 0 ? (
                  <div className="text-[11.5px] text-zinc-400">本次未获得检索词，无法据此判断平台是否联网。</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {conv.fanoutQueries.map((q, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-1 rounded bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-[11.5px] font-mono"
                      >
                        {q}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="text-xs leading-6 text-zinc-500">
                <h3 className="font-semibold text-zinc-800 dark:text-zinc-200">回答是怎么保存的？</h3>
                {conv.status !== 'success' ? '本次采集未完成，请查看失败原因。' :
                  conv.rawSseExcerpt ? '已保存回答和部分网络片段。平台逐段发送回答的过程称为 SSE，可展开查看技术细节。' :
                  '已保存回答正文。本条记录没有保留平台逐段发送回答时的网络片段（SSE），不影响查看正文和已保存的引用。'}
              </div>
              {conv.rawSseExcerpt && <details>
                <summary className="cursor-pointer text-xs">技术详情 · 网络数据节选（最多 8192 字符）</summary>
                <button className="my-2 text-xs text-accent" onClick={async () => {
                  await navigator.clipboard.writeText(conv.rawSseExcerpt)
                  showToast('已复制网络片段', 'success')
                }}>复制片段</button>
                <pre className="p-3 rounded-lg bg-zinc-950 text-zinc-200 text-[11px] overflow-auto max-h-[340px] whitespace-pre-wrap break-all">{conv.rawSseExcerpt}</pre>
              </details>}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 bg-zinc-50/70 dark:bg-zinc-900">
          <button
            disabled={busy}
            onClick={() => {
              if (!window.confirm('确认永久删除该条对话及其信源记录？此操作不可撤销。')) return
              runAction(() => deleteConv(conv.id))
            }}
            className="h-8 px-3 rounded border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-[11.5px] hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
          >
            删除记录
          </button>
          <div className="flex items-center gap-2">
            <button
              disabled={busy || conv.historicalAttempt || conv.status!=='success'}
              onClick={() => runAction(() => reEvaluateConv(conv.id))}
              className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700 text-[11.5px] hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              {busy ? '判读中...' : '重新 AI / 规则判读'}
            </button>
            <button
              onClick={closeConvDrawer}
              className="h-8 px-3.5 rounded bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[11.5px] font-medium"
            >
              完成
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}
