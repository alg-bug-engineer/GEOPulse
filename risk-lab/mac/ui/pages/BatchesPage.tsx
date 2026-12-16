import React, { useMemo, useState } from "react";
import { Upload, Download, Play, RefreshCw, FileJson, Send, ArrowRight, CheckCircle2, AlertTriangle } from "lucide-react";
import type { CollectorCommand, CollectorPageId, CollectorState } from "../types";
import { platformLabel, previewBatchJson } from "../utils";
import { Badge, EmptyState, PlatformBadge } from "../components/UiPrimitives";

export function BatchesPage({
  state,
  onCommand,
  onNavigate,
  onFilterByBatch,
}: {
  state: CollectorState;
  onCommand: (cmd: CollectorCommand) => void;
  onNavigate: (p: CollectorPageId) => void;
  onFilterByBatch: (batchId: string) => void;
}) {
  const [claimPlatforms, setClaimPlatforms] = useState<string[]>([]);
  const [claimLimit, setClaimLimit] = useState(20);
  const [pasteText, setPasteText] = useState("");
  const [dragOver, setDragOver] = useState(false);

  const preview = useMemo(() => (pasteText.trim() ? previewBatchJson(pasteText) : null), [pasteText]);
  const openBatches = state.gatewayBatches.filter((b) => b.pending_count > 0);

  const localBatches = useMemo(() => {
    const map = new Map<
      string,
      {
        batch_id: string;
        batch_name: string;
        source_mode: string;
        total: number;
        ready: number;
        running: number;
        done: number;
        failed: number;
        submitted: number;
        platforms: Set<string>;
      }
    >();
    for (const t of state.tasks) {
      let row = map.get(t.batch_id);
      if (!row) {
        row = {
          batch_id: t.batch_id,
          batch_name: t.batch_name || t.batch_id,
          source_mode: t.source_mode,
          total: 0,
          ready: 0,
          running: 0,
          done: 0,
          failed: 0,
          submitted: 0,
          platforms: new Set(),
        };
        map.set(t.batch_id, row);
      }
      row.total += 1;
      row.platforms.add(t.ai_platform);
      if (t.status === "ready") row.ready += 1;
      else if (t.status === "running" || t.status === "queued") row.running += 1;
      else if (t.status === "done") row.done += 1;
      else if (["failed", "interrupted"].includes(t.status)) row.failed += 1;
      if (t.submitted) row.submitted += 1;
    }
    return Array.from(map.values());
  }, [state.tasks]);

  const toggleClaimPlat = (p: string) => {
    setClaimPlatforms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const selectReadyPlatforms = () => {
    const profile = state.settings.profile;
    const ready = state.accounts
      .filter((a) => a.profile === profile && a.enabled && ["ready", "composer"].includes(a.status))
      .map((a) => a.platform);
    setClaimPlatforms(ready);
  };

  const handleDropFile = async (file: File) => {
    const text = await file.text();
    setPasteText(text);
  };

  return (
    <div className="space-y-5">
      <button className="text-sm text-blue-600 dark:text-blue-400" onClick={()=>onNavigate("archives")}>
        查看已完成的采集回放（{state.tasks.filter(t=>t.capture).length+state.replays.length}） · 其中脚本归档 {state.replays.length} 条 →
      </button>
      {/* Split Top: Gateway Claim vs Offline JSON Import */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: HTTP Gateway */}
        <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">上游 HTTP 网关待领批次</h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                网关地址：<span className="font-mono">{state.settings.gateway_url}</span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onCommand({ op: "refresh_gateway" })}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                刷新
              </button>
              <button
                id="btn-claim-all"
                type="button"
                onClick={() => onCommand({ op: "claim_gateway", platforms: claimPlatforms, limit: claimLimit })}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" />
                一键拉取待采任务
              </button>
            </div>
          </div>

          {/* Claim filters */}
          <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-600 dark:text-zinc-300">
                按平台筛选领取（不选则默认全部已启用平台）：
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={selectReadyPlatforms}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                >
                  仅选就绪平台
                </button>
                <button
                  type="button"
                  onClick={() => setClaimPlatforms([])}
                  className="text-[11px] text-slate-500 hover:underline"
                >
                  重置全部
                </button>
                <select
                  value={claimLimit}
                  onChange={(e) => setClaimLimit(Number(e.target.value))}
                  className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-xs"
                >
                  <option value={10}>单次最多 10 条</option>
                  <option value={20}>单次最多 20 条</option>
                  <option value={50}>单次最多 50 条</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {state.platforms.map((p) => {
                const active = claimPlatforms.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => toggleClaimPlat(p)}
                    className={`px-2.5 py-1 rounded-md border text-xs transition ${
                      active
                        ? "border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold"
                        : "border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-400"
                    }`}
                  >
                    {platformLabel(p)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Remote batch cards */}
          <div className="space-y-2.5">
            {openBatches.length === 0 ? (
              <EmptyState
                title="当前网关暂无待领取批次"
                description="请先在 Risk Lab 上游工作台「Prompt 挖掘与合成」中发布测试批次，或使用右侧导入离线 task_batch.json。"
              />
            ) : (
              openBatches.map((b) => {
                const claimed = Math.max(0, b.total_tasks - b.pending_count);
                const pct = b.total_tasks > 0 ? Math.round((claimed / b.total_tasks) * 100) : 0;
                return (
                  <div
                    key={b.batch_id}
                    className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5 flex flex-wrap items-center justify-between gap-3 hover:border-blue-400 transition"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-zinc-100">{b.batch_name}</span>
                        <span className="font-mono text-[11px] text-slate-400">{b.batch_id}</span>
                        <Badge tone="blue">{b.category_name}</Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {b.target_ai_platforms.map((p) => (
                          <PlatformBadge key={p} platform={p} />
                        ))}
                      </div>
                      <div className="flex items-center gap-3 text-[11px] font-mono text-slate-500">
                        <span>待领 {b.pending_count} / 总计 {b.total_tasks}</span>
                        <div className="flex-1 max-w-[160px] h-1.5 rounded-full bg-slate-100 dark:bg-zinc-800 overflow-hidden">
                          <div className="h-full bg-blue-600" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onCommand({
                          op: "claim_gateway",
                          batch_id: b.batch_id,
                          platforms: claimPlatforms,
                          limit: claimLimit,
                        })
                      }
                      className="shrink-0 px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold"
                    >
                      领取该批次 ({b.pending_count})
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right: Offline Protocol Import */}
        <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">离线任务包导入 (task_batch.json)</h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                支持 `geo.interception.v1` 标准文件或粘贴 JSON 预览展开后入队
              </p>
            </div>
            <button
              type="button"
              onClick={() => onCommand({ op: "import_dialog" })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs font-medium"
            >
              <Upload className="w-3.5 h-3.5" />
              选择本地文件
            </button>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleDropFile(file);
            }}
            className={`rounded-lg border-2 border-dashed p-3 text-center transition ${
              dragOver
                ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/30"
                : "border-slate-200 dark:border-zinc-700 bg-slate-50/50 dark:bg-zinc-900/40"
            }`}
          >
            <FileJson className="w-5 h-5 mx-auto text-slate-400 mb-1" />
            <div className="text-xs text-slate-600 dark:text-zinc-300">
              将 `task_batch.json` 拖入此处，或在下方直接粘贴标准 JSON 载荷校验导入
            </div>
          </div>

          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={5}
            placeholder='粘贴 {"protocol_version":"geo.interception.v1","batch_id":"...","target_ai_platforms":[...],"tasks":[...]}'
            className="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-2.5 font-mono text-[11px] focus:outline-none focus:border-blue-500"
          />

          {preview && (
            <div
              className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                preview.valid
                  ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20"
                  : "border-red-200 dark:border-red-900 bg-red-50/60 dark:bg-red-950/20"
              }`}
            >
              {preview.valid ? (
                <>
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>协议校验通过 · 预展开 {preview.expanded_count} 条执行任务</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 dark:text-zinc-300">
                    批次: {preview.batch_name} ({preview.batch_id}) · 题数 {preview.prompt_count} × 轮次{" "}
                    {preview.runs_per_prompt} · 平台 {preview.target_ai_platforms.join(", ")}
                  </div>
                </>
              ) : (
                <div className="flex items-center gap-1.5 text-red-700 dark:text-red-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{preview.error}</span>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            {pasteText && (
              <button
                type="button"
                onClick={() => setPasteText("")}
                className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-xs"
              >
                清空
              </button>
            )}
            <button
              type="button"
              disabled={!preview?.valid}
              onClick={() => {
                onCommand({ op: "import_file", content: pasteText });
                setPasteText("");
              }}
              className="px-3.5 py-1.5 rounded-md bg-blue-600 text-white disabled:opacity-40 hover:bg-blue-700 text-xs font-semibold"
            >
              确认展开并加入队列
            </button>
          </div>
        </section>
      </div>

      {/* Bottom: Local Claimed / Imported Batches Summary */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">本地已接入批次汇总（{localBatches.length}）</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              汇总所有通过 HTTP 网关领取、离线导入或单题快测接入到本地队列的任务批次
            </p>
          </div>
          <button
            type="button"
            onClick={() => onCommand({ op: "export_dialog" })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            导出全量结果包
          </button>
        </div>

        {localBatches.length === 0 ? (
          <EmptyState
            title="本地尚未接入任何批次"
            description="您可以点击上方「一键拉取待采任务」或导入 task_batch.json 开始执行。"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-zinc-800 text-[11px] text-slate-500 dark:text-zinc-400">
                  <th className="py-2 pr-3 font-medium">批次名称 / ID</th>
                  <th className="py-2 px-3 font-medium">来源模式</th>
                  <th className="py-2 px-3 font-medium">目标平台</th>
                  <th className="py-2 px-3 font-medium">采集进度</th>
                  <th className="py-2 px-3 font-medium">网关同步</th>
                  <th className="py-2 pl-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                {localBatches.map((b) => {
                  const pct = b.total ? Math.round((b.done / b.total) * 100) : 0;
                  const batchTaskIds = state.tasks.filter((t) => t.batch_id === b.batch_id).map((t) => t.task_id);
                  const batchDoneIds = state.tasks
                    .filter((t) => t.batch_id === b.batch_id && Boolean(t.capture))
                    .map((t) => t.task_id);
                  return (
                    <tr key={b.batch_id} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/40">
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-900 dark:text-zinc-100">{b.batch_name}</div>
                        <div className="font-mono text-[10.5px] text-slate-400">{b.batch_id}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge tone={b.source_mode === "gateway" ? "blue" : b.source_mode === "probe" ? "violet" : "slate"}>
                          {b.source_mode === "gateway" ? "HTTP 网关" : b.source_mode === "probe" ? "单题快测" : "离线文件"}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1">
                          {Array.from(b.platforms).map((p) => (
                            <PlatformBadge key={p} platform={p} />
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 min-w-[150px]">
                        <div className="flex items-center gap-2 font-mono text-[11px]">
                          <span>
                            {b.done}/{b.total}
                          </span>
                          <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-zinc-800 overflow-hidden">
                            <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                          </div>
                          <span>{pct}%</span>
                        </div>
                        {(b.ready > 0 || b.failed > 0) && (
                          <div className="text-[10.5px] text-slate-400 mt-0.5">
                            待启动 {b.ready} · 异常 {b.failed}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">
                        {b.submitted} / {b.done} 已回传
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onFilterByBatch(b.batch_id);
                              onNavigate("queue");
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-[11px]"
                          >
                            队列
                            <ArrowRight className="w-3 h-3" />
                          </button>
                          {batchDoneIds.length > 0 && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  onCommand({
                                    op: "export_dialog",
                                    ids: batchDoneIds,
                                    defaultName: `capture_${b.batch_id}.json`,
                                  })
                                }
                                className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-[11px]"
                              >
                                导出
                              </button>
                              <button
                                type="button"
                                onClick={() => onCommand({ op: "repush_tasks", ids: batchTaskIds })}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 text-[11px]"
                              >
                                <Send className="w-3 h-3" />
                                回传
                              </button>
                            </>
                          )}
                        </div>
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
