import React, { useMemo, useState } from "react";
import { Download, Send, Search, ShieldAlert, CheckCircle2 } from "lucide-react";
import type { CollectorCommand, CollectorState, CollectorTask } from "../types";
import { countOfficialHits, countOriginHits, formatDateTime, formatDuration } from "../utils";
import { Badge, EmptyState, PlatformBadge, PolarityBadge } from "../components/UiPrimitives";

export function ArchivesPage({
  state,
  onCommand,
  onSelectTask,
}: {
  state: CollectorState;
  onCommand: (cmd: CollectorCommand) => void;
  onSelectTask: (task: CollectorTask) => void;
}) {
  const [platform, setPlatform] = useState("all");
  const [syncFilter, setSyncFilter] = useState("all");
  const [evidenceFilter, setEvidenceFilter] = useState("all");
  const [query, setQuery] = useState("");

  const captured = useMemo(() => [...state.replays,...state.tasks.filter((t) => Boolean(t.capture))], [state.replays,state.tasks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return captured.filter((t) => {
      if (platform !== "all" && t.ai_platform !== platform) return false;
      if (syncFilter === "replay" && t.source_mode !== "replay") return false;
      if (syncFilter === "pending" && (t.submitted || t.source_mode==="replay")) return false;
      if (syncFilter === "synced" && !t.submitted) return false;
      const originHits = countOriginHits(t);
      const officialHits = countOfficialHits(t);
      const citedCount = t.capture?.cited_sources.length || 0;
      if (evidenceFilter === "origin_hit" && originHits === 0) return false;
      if (evidenceFilter === "official_hit" && officialHits === 0) return false;
      if (evidenceFilter === "zero_cited" && citedCount > 0) return false;
      if (
        q &&
        ![t.prompt_snapshot.prompt_text, t.capture?.raw_answer_markdown, t.batch_name, t.ai_platform]
          .join(" ")
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [captured, platform, syncFilter, evidenceFilter, query]);

  const pendingPushIds = captured.filter((t) => !t.submitted && t.source_mode!=="replay").map((t) => t.task_id);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索回答正文、提问或批次..."
              className="w-full pl-8 pr-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs focus:outline-none focus:border-blue-500"
            />
          </div>
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs"
          >
            <option value="all">全部平台</option>
            {state.platforms.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select
            value={syncFilter}
            onChange={(e) => setSyncFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs"
          >
            <option value="all">全部同步状态</option>
            <option value="pending">待回传网关 ({pendingPushIds.length})</option>
            <option value="replay">脚本回放 ({state.replays.length})</option>
            <option value="synced">已回传网关</option>
          </select>
          <select
            value={evidenceFilter}
            onChange={(e) => setEvidenceFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs"
          >
            <option value="all">全部穿透状态</option>
            <option value="origin_hit">仅看命中高危原帖铁证</option>
            <option value="official_hit">仅看命中官方域名</option>
            <option value="zero_cited">无显式引用回答</option>
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!pendingPushIds.length}
            onClick={() => onCommand({ op: "push_gateway", ids: pendingPushIds })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white disabled:opacity-40 hover:bg-blue-700 text-xs font-semibold"
          >
            <Send className="w-3.5 h-3.5" />
            回传待同步结果 ({pendingPushIds.length})
          </button>
          <button
            type="button"
            disabled={!filtered.length}
            onClick={() =>
              onCommand({
                op: "export_dialog",
                ids: filtered.map((t) => t.task_id),
                defaultName: "capture_results.json",
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 disabled:opacity-40 hover:border-blue-500 text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            导出当前筛选 ({filtered.length})
          </button>
        </div>
      </div>

      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="暂无匹配的采集归档证据"
              description="完成任意批次任务或单题快测后，所有原始回答、搜索词与信源穿透校验结果均在此长期留存。"
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-zinc-800 text-[11px] text-slate-500 dark:text-zinc-400">
                  <th className="py-2.5 px-4 font-medium">平台 / 批次</th>
                  <th className="py-2.5 px-3 font-medium">提问与摘要</th>
                  <th className="py-2.5 px-3 font-medium">搜索 / 检索 / 引用</th>
                  <th className="py-2.5 px-3 font-medium">信源穿透校验</th>
                  <th className="py-2.5 px-3 font-medium">网关状态</th>
                  <th className="py-2.5 px-4 text-right font-medium">完成时间 / 耗时</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                {filtered.map((t) => {
                  const cap = t.capture!;
                  const originHits = countOriginHits(t);
                  const officialHits = countOfficialHits(t);
                  return (
                    <tr
                      key={t.task_id}
                      onClick={() => onSelectTask(t)}
                      className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-zinc-900/50"
                    >
                      <td className="py-3 px-4 align-top whitespace-nowrap space-y-1">
                        <PlatformBadge platform={t.ai_platform} />
                        <div className="font-mono text-[10.5px] text-slate-400">{t.batch_name}</div>
                      </td>
                      <td className="py-3 px-3 align-top max-w-md space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-blue-600 font-semibold">查看回放 →</span>
                          {t.prompt_snapshot.case_polarity==="follow_up"?<Badge tone="violet">连续追问</Badge>:<PolarityBadge polarity={t.prompt_snapshot.case_polarity} />}
                          {t.prompt_snapshot.target_brand && (
                            <Badge tone="violet">{t.prompt_snapshot.target_brand}</Badge>
                          )}
                        </div>
                        <div className="font-semibold text-slate-900 dark:text-zinc-100 line-clamp-1">
                          {t.prompt_snapshot.prompt_text}
                        </div>
                        <div className="text-[11.5px] text-slate-500 dark:text-zinc-400 line-clamp-2">
                          {cap.raw_answer_markdown}
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top font-mono text-[11px] whitespace-nowrap text-slate-600 dark:text-zinc-300">
                        <div>搜索词：{cap.search_queries.length}</div>
                        <div>检索页：{cap.retrieved_results.length}</div>
                        <div>回答引：{cap.cited_sources.length}</div>
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap space-y-1">
                        {originHits > 0 && (
                          <div>
                            <Badge tone="red">
                              <ShieldAlert className="w-3 h-3" />
                              命中原帖 {originHits}
                            </Badge>
                          </div>
                        )}
                        {officialHits > 0 && (
                          <div>
                            <Badge tone="green">
                              <CheckCircle2 className="w-3 h-3" />
                              官方域名 {officialHits}
                            </Badge>
                          </div>
                        )}
                        {originHits === 0 && officialHits === 0 && (
                          <Badge tone="slate">{cap.cited_sources.length ? "第三方外部源" : "无引用"}</Badge>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap">
                        {t.source_mode==="replay" ? <Badge tone="violet">本地回放</Badge> : t.submitted ? <Badge tone="green">已回传网关</Badge> : <Badge tone="amber">待回传</Badge>}
                      </td>
                      <td className="py-3 px-4 align-top text-right font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        <div>{formatDateTime(cap.collected_at)}</div>
                        <div>{formatDuration(t.duration_ms)}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
