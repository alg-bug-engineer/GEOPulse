import React, { useState } from "react";
import { Pause, Play, Plus, RotateCcw, Square, Terminal } from "lucide-react";
import type { BootstrapState } from "../types";
import { label, req, shortTime } from "../api";
import { Badge } from "../components/ui";

export function JobsMonitorPage({
  state,
  onRefresh,
  onToast,
  onOpenTrigger,
}: {
  state: BootstrapState;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
  onOpenTrigger: () => void;
}) {
  const [schedOpen, setSchedOpen] = useState(false);
  const [schedName, setSchedName] = useState("");
  const [schedInterval, setSchedInterval] = useState(24);
  const [schedMaxCost, setSchedMaxCost] = useState(5);

  const k = state.config.category_id;
  const activeRun = state.runs.find((r) => ["running", "queued", "paused"].includes(r.status)) || state.runs[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">流水线调度与网关监控中心</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            实时跟踪上游采集/清洗/LLM打标 DAG 流水线进度与费用熔断，并监控解耦外部采集器的 HTTP 网关租约状态。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSchedOpen(!schedOpen)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" /> 新增定时调度
          </button>
          <button
            type="button"
            onClick={onOpenTrigger}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            <Play className="w-3.5 h-3.5" /> 手动触发 DAG 流水线
          </button>
        </div>
      </div>

      {/* Decoupled Collector Gateway Card */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">上下游解耦采集网关 ({state.gatewayStatus.protocol_version})</h2>
            <p className="text-[11px] text-slate-500">
              独立桌面采集器（在 <code className="font-mono">risk-lab</code> 运行{" "}
              <code className="font-mono">npm run collector</code>）或任意外部脚本通过{" "}
              <code className="font-mono">/api/v1/gateway/claim</code> 与{" "}
              <code className="font-mono">/submit</code> 接入。
            </p>
          </div>
          <div className="flex items-center gap-2 font-mono">
            <Badge tone="amber">待领取 {state.gatewayStatus.pending_count}</Badge>
            <Badge tone="blue">采集中 {state.gatewayStatus.claimed_count + state.gatewayStatus.running_count}</Badge>
            <Badge tone="green">已完成 {state.gatewayStatus.assessed_count}</Badge>
            {state.gatewayStatus.failed_count > 0 && <Badge tone="red">失败 {state.gatewayStatus.failed_count}</Badge>}
          </div>
        </div>
      </section>

      {/* Active / Latest DAG Pipeline Monitor */}
      {activeRun && (
        <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge tone={activeRun.status === "running" ? "blue" : activeRun.status === "completed" ? "green" : "amber"}>
                {label(activeRun.status)}
              </Badge>
              <span className="font-semibold text-sm">{activeRun.run_name}</span>
              <span className="font-mono text-slate-400">#{activeRun.id.slice(0, 8)}</span>
            </div>
            <div className="flex items-center gap-1.5">
              {activeRun.status === "running" && (
                <button
                  type="button"
                  onClick={async () => {
                    await req("POST", `/api/v1/pipeline/action?category=${encodeURIComponent(k)}`, {
                      run_id: activeRun.id,
                      action: "pause",
                    });
                    await onRefresh();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700"
                >
                  <Pause className="w-3 h-3" /> 暂停
                </button>
              )}
              {activeRun.status === "paused" && (
                <button
                  type="button"
                  onClick={async () => {
                    await req("POST", `/api/v1/pipeline/action?category=${encodeURIComponent(k)}`, {
                      run_id: activeRun.id,
                      action: "resume",
                    });
                    await onRefresh();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white"
                >
                  <Play className="w-3 h-3" /> 恢复
                </button>
              )}
              {["running", "queued", "paused"].includes(activeRun.status) && (
                <button
                  type="button"
                  onClick={async () => {
                    await req("POST", `/api/v1/pipeline/action?category=${encodeURIComponent(k)}`, {
                      run_id: activeRun.id,
                      action: "cancel",
                    });
                    await onRefresh();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 dark:border-red-900 text-red-600"
                >
                  <Square className="w-3 h-3" /> 终止
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {activeRun.steps.map((s) => {
              const isCur = activeRun.current_step === s && activeRun.status === "running";
              return (
                <span
                  key={s}
                  className={`px-2.5 py-1 rounded font-mono text-[11px] border ${
                    isCur
                      ? "bg-blue-50 dark:bg-blue-950/60 border-blue-400 text-blue-700 dark:text-blue-300 font-semibold"
                      : "border-slate-200 dark:border-zinc-800 text-slate-500"
                  }`}
                >
                  {s}
                </span>
              );
            })}
            <span className="ml-auto font-mono text-slate-500">
              进度 {activeRun.progress_current}/{activeRun.progress_total || "—"} · Token{" "}
              {activeRun.tokens_input + activeRun.tokens_output} · ${activeRun.estimated_cost_usd.toFixed(4)} / 熔断 $
              {activeRun.max_cost_usd}
            </span>
          </div>

          {activeRun.logs.length > 0 && (
            <div className="rounded-lg bg-slate-950 text-slate-200 p-3 font-mono text-[11px] space-y-1 max-h-48 overflow-y-auto">
              <div className="text-slate-400 flex items-center gap-1.5 mb-1">
                <Terminal className="w-3.5 h-3.5" /> 实时结构化日志流
              </div>
              {activeRun.logs.map((l, idx) => (
                <div key={idx}>
                  <span className="text-slate-500">{l.ts}</span>{" "}
                  <span className={l.level === "ERROR" ? "text-red-400" : l.level === "WARN" ? "text-amber-400" : "text-emerald-400"}>
                    [{l.level}]
                  </span>{" "}
                  <span className="text-blue-400">[{l.module}]</span> {l.msg}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Dead Letter Queue */}
      {state.failedItems.length > 0 && (
        <section className="rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-[#18181B] p-4 space-y-2.5 text-xs">
          <h2 className="text-sm font-semibold text-red-700 dark:text-red-400">
            死信断点重试队列 (pipeline_failed_items · {state.failedItems.length})
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-zinc-800">
            {state.failedItems.map((fi) => (
              <div key={fi.id} className="py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono font-semibold">
                    [{fi.step_name}] {fi.error_code} · 重试 {fi.retry_count} 次
                  </div>
                  <div className="text-red-600 dark:text-red-400 truncate">{fi.error_detail}</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await req<{ resolved: number }>(
                        "POST",
                        `/api/v1/pipeline/retry-item?category=${encodeURIComponent(k)}`,
                        { failed_id: fi.id },
                      );
                      await onRefresh();
                      onToast(res.resolved ? "断点重试成功" : "重试仍失败，请检查错误详情", res.resolved ? "success" : "error");
                    } catch (e) {
                      onToast((e as Error).message, "error");
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700 shrink-0"
                >
                  <RotateCcw className="w-3 h-3" /> 仅重试该项
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Scheduled Jobs */}
      {schedOpen && (
        <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3 text-xs">
          <h3 className="font-semibold">新建周期定时任务</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              value={schedName}
              onChange={(e) => setSchedName(e.target.value)}
              placeholder="计划名称（如：每日增量同步）"
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
            />
            <select
              value={schedInterval}
              onChange={(e) => setSchedInterval(+e.target.value)}
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
            >
              <option value={6}>每 6 小时</option>
              <option value={12}>每 12 小时</option>
              <option value={24}>每 24 小时</option>
              <option value={168}>每周一次</option>
            </select>
            <input
              type="number"
              step={0.5}
              value={schedMaxCost}
              onChange={(e) => setSchedMaxCost(+e.target.value)}
              placeholder="费用熔断上限 USD"
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSchedOpen(false)} className="px-3 py-1 rounded border border-slate-200 dark:border-zinc-700">
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                await req("POST", `/api/v1/schedules?category=${encodeURIComponent(k)}`, {
                  job_name: schedName || `${state.config.category_name_zh} 每日增量`,
                  interval_hours: schedInterval,
                  max_cost_usd: schedMaxCost,
                });
                await onRefresh();
                setSchedOpen(false);
                onToast("已保存定时计划", "success");
              }}
              className="px-3 py-1 rounded bg-blue-600 text-white font-medium"
            >
              保存计划
            </button>
          </div>
        </section>
      )}

      {/* History Table */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3 text-xs">
        <h2 className="text-sm font-semibold">流水线运行历史 ({state.runs.length})</h2>
        <div className="divide-y divide-slate-100 dark:divide-zinc-800">
          {!state.runs.length ? (
            <div className="py-8 text-center text-slate-400">暂无运行记录</div>
          ) : (
            state.runs.map((r) => (
              <div key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Badge tone={r.status === "completed" ? "green" : r.status === "failed" ? "red" : "blue"}>
                      {label(r.status)}
                    </Badge>
                    <span className="font-semibold">{r.run_name}</span>
                    <span className="font-mono text-slate-400">{shortTime(r.created_at)}</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    抓取 {r.metrics_summary.fetched || 0} · 新增 {r.metrics_summary.added || 0} · 过滤{" "}
                    {r.metrics_summary.filtered || 0} · 挖掘提问 {r.metrics_summary.mined || 0}
                  </div>
                </div>
                {r.error_message && <span className="text-red-600">{r.error_message}</span>}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
