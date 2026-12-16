import React, { useState } from "react";
import {
  Copy,
  Check,
  RotateCcw,
  Send,
  Download,
  ShieldAlert,
  CheckCircle2,
  Search,
  Globe,
  AlertTriangle,
} from "lucide-react";
import type { CollectorCommand, CollectorTask } from "../types";
import {
  copyToClipboard,
  countOfficialHits,
  countOriginHits,
  formatDateTime,
  formatDuration,
  platformLabel,
} from "../utils";
import {
  Badge,
  ExternalBtn,
  PlatformBadge,
  PolarityBadge,
  SegmentedTabs,
  SlideDrawer,
  TaskStatusBadge,
} from "./UiPrimitives";

type DrawerTab = "answer" | "queries" | "citations" | "thinking" | "json";

export function TaskDetailDrawer({
  task,
  onClose,
  onCommand,
}: {
  task: CollectorTask | null;
  onClose: () => void;
  onCommand: (cmd: CollectorCommand) => void;
}) {
  const [tab, setTab] = useState<DrawerTab>("answer");
  const [copied, setCopied] = useState(false);

  if (!task) return null;
  const cap = task.capture;
  const snap = task.prompt_snapshot;
  const originHits = countOriginHits(task);
  const officialHits = countOfficialHits(task);

  const handleCopy = async (txt: string) => {
    const ok = await copyToClipboard(txt);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <SlideDrawer
      open={Boolean(task)}
      onClose={onClose}
      wide
      title={`${platformLabel(task.ai_platform)} · Run #${task.run_index}`}
      subtitle={`${task.task_id} · ${task.batch_name}`}
      footer={
        <>
          {cap?.conversation_url && (
            <button
              type="button"
              onClick={() => onCommand({ op: "open_external", url: cap.conversation_url! })}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-xs font-medium hover:border-blue-500"
            >
              在浏览器打开原会话
            </button>
          )}
          {cap && (
            <>
              <button
                type="button"
                onClick={() => handleCopy(JSON.stringify(cap, null, 2))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-xs font-medium hover:border-blue-500"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "已复制 JSON" : "复制结果 JSON"}
              </button>
              <button
                type="button"
                onClick={() =>
                  onCommand({
                    op: "export_dialog",
                    ids: [task.task_id],
                    defaultName: `capture_${task.ai_platform}_${task.task_id}.json`,
                  })
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-xs font-medium hover:border-blue-500"
              >
                <Download className="w-3.5 h-3.5" />
                单条导出
              </button>
              {task.source_mode!=="replay" && <button
                type="button"
                onClick={() => onCommand({ op: "repush_tasks", ids: [task.task_id] })}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
              >
                <Send className="w-3.5 h-3.5" />
                {task.submitted ? "重新回传网关" : "回传网关"}
              </button>}
            </>
          )}
          {["failed", "interrupted", "cancelled"].includes(task.status) && (
            <button
              type="button"
              onClick={() => onCommand({ op: "task_action", task_id: task.task_id, action: "retry" })}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重新采集
            </button>
          )}
        </>
      }
    >
      {/* Metadata Header Card */}
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <PlatformBadge platform={task.ai_platform} />
          <TaskStatusBadge status={task.status} />
          {snap.case_polarity==="follow_up"?<Badge tone="violet">连续追问 · 不计入独立样本</Badge>:<PolarityBadge polarity={snap.case_polarity} />}
          {snap.target_brand && <Badge tone="violet">目标品牌: {snap.target_brand}</Badge>}
          {task.submitted ? <Badge tone="green">已回传网关</Badge> : <Badge tone="slate">来源: {task.source_mode}</Badge>}
          {originHits > 0 && (
            <Badge tone="red">
              <ShieldAlert className="w-3 h-3" />
              命中高危原帖 {originHits}
            </Badge>
          )}
          {officialHits > 0 && (
            <Badge tone="green">
              <CheckCircle2 className="w-3 h-3" />
              官方域名引用 {officialHits}
            </Badge>
          )}
        </div>
        <div className="text-sm font-medium text-slate-900 dark:text-zinc-100 leading-relaxed">{snap.prompt_text}</div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-zinc-400">
          <span>会话: {task.profile}</span>
          <span>耗时: {formatDuration(task.duration_ms)}</span>
          <span>更新: {formatDateTime(task.updated_at)}</span>
          {snap.official_domains?.length ? <span>官网域: {snap.official_domains.join(", ")}</span> : null}
        </div>
        {task.error_message && (
          <div className="rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong className="font-mono">{task.error_code || "ERROR"}</strong>：{task.error_message}
            </span>
          </div>
        )}
      </div>

      {!cap ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-zinc-700 p-6 text-center text-xs text-slate-500 dark:text-zinc-400">
          该任务尚无已完成的采集结果载荷（Prompt 与协议快照如上方所示）。
        </div>
      ) : (
        <>
          <SegmentedTabs
            value={tab}
            onChange={setTab}
            items={[
              { key: "answer", label: "AI 回答正文" },
              { key: "queries", label: "联网搜索词", count: cap.search_queries.length },
              { key: "citations", label: "引用与原帖穿透", count: cap.cited_sources.length },
              { key: "thinking", label: "推理思考链" },
              { key: "json", label: "协议 JSON" },
            ]}
          />

          {tab === "answer" && (
            <div className="space-y-3">
              {cap.warnings?.length > 0 && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300">
                  流式告警：{cap.warnings.join("；")}
                </div>
              )}
              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 text-[13px] leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-zinc-200 select-text">
                {cap.raw_answer_markdown || "（无回答正文）"}
              </div>
            </div>
          )}

          {tab === "queries" && (
            <div className="space-y-3">
              <div className="text-xs text-slate-500 dark:text-zinc-400">
                记录 AI 引擎在回答该问题时自动触发的后台检索关键词（Query Fan-out）：
              </div>
              {cap.search_queries.length === 0 ? (
                <div className="text-xs text-slate-500 p-4 rounded-lg border border-slate-200 dark:border-zinc-800">
                  本次回答未捕捉到显式搜索词。
                </div>
              ) : (
                <div className="space-y-1.5">
                  {cap.search_queries.map((q, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-xs"
                    >
                      <Search className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                      <span className="font-mono text-slate-400 w-6">#{idx + 1}</span>
                      <span className="font-medium text-slate-800 dark:text-zinc-200">{q}</span>
                    </div>
                  ))}
                </div>
              )}
              {cap.search_summary && (
                <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 p-3 text-xs text-slate-600 dark:text-zinc-300">
                  搜索摘要：{cap.search_summary}
                </div>
              )}
            </div>
          )}

          {tab === "citations" && (
            <div className="space-y-4">
              {snap.origin_evidence_urls?.length ? (
                <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/60 p-3 space-y-1.5">
                  <div className="text-[11.5px] font-semibold text-slate-700 dark:text-zinc-300">
                    上游透传的高危原帖线索（用于闭环穿透校验）
                  </div>
                  {snap.origin_evidence_urls.map((u, i) => (
                    <div key={i} className="text-[11px] font-mono">
                      <ExternalBtn url={u} onOpen={(url) => onCommand({ op: "open_external", url })} />
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  回答实际引用信源（{cap.cited_sources.length}）
                </div>
                {cap.cited_sources.length === 0 ? (
                  <div className="text-xs text-slate-500 p-3 rounded-lg border border-slate-200 dark:border-zinc-800">
                    未检测到回答内显式引用链接。
                  </div>
                ) : (
                  cap.cited_sources.map((c, idx) => (
                    <div
                      key={idx}
                      className={`rounded-lg border p-3 space-y-1.5 ${
                        c.matches_origin_evidence
                          ? "border-red-300 dark:border-red-900 bg-red-50/60 dark:bg-red-950/30"
                          : c.is_official_domain
                            ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20"
                            : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 font-bold">
                            #{c.rank ?? idx + 1}
                          </span>
                          <span className="font-mono text-xs font-medium text-slate-700 dark:text-zinc-300">
                            {c.domain || "link"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {c.matches_origin_evidence && <Badge tone="red">命中高危原帖铁证</Badge>}
                          {c.is_official_domain && <Badge tone="green">官方信源</Badge>}
                        </div>
                      </div>
                      {c.title && <div className="text-xs font-medium text-slate-900 dark:text-zinc-100">{c.title}</div>}
                      <div className="text-[11px] font-mono">
                        <ExternalBtn url={c.url} onOpen={(url) => onCommand({ op: "open_external", url })} />
                      </div>
                    </div>
                  ))
                )}
              </div>

              {cap.retrieved_results.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    检索候选池（仅检索未直接引用的网页，共 {cap.retrieved_results.length} 条）
                  </div>
                  <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                    {cap.retrieved_results.map((r, i) => (
                      <div
                        key={i}
                        className="rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 text-xs space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium truncate">{r.title || r.domain || r.url}</span>
                          <span className="font-mono text-[10.5px] text-slate-400 shrink-0 flex items-center gap-1">
                            <Globe className="w-3 h-3" />
                            {r.domain}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono">
                          <ExternalBtn url={r.url} onOpen={(url) => onCommand({ op: "open_external", url })} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "thinking" && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-4 text-xs leading-relaxed whitespace-pre-wrap text-slate-700 dark:text-zinc-300 font-mono">
              {cap.thinking_text || "本次平台回答未输出独立深度思考过程。"}
            </div>
          )}

          {tab === "json" && (
            <pre className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3.5 text-[11px] font-mono overflow-auto max-h-[520px] whitespace-pre-wrap break-all text-slate-700 dark:text-zinc-300">
              {JSON.stringify(cap, null, 2)}
            </pre>
          )}
        </>
      )}
    </SlideDrawer>
  );
}
