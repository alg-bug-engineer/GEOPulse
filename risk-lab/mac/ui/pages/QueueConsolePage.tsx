import React, { useMemo, useState } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  Trash2,
  Eye,
  EyeOff,
  Terminal,
  ChevronDown,
  ChevronUp,
  Search,
} from "lucide-react";
import type { CollectorCommand, CollectorState, CollectorTask } from "../types";
import {
  countOfficialHits,
  countOriginHits,
  formatDuration,
  formatTime,
} from "../utils";
import {
  Badge,
  DispatchConfirmModal,
  EmptyState,
  PlatformBadge,
  PolarityBadge,
  SegmentedTabs,
  TaskStatusBadge,
  ToggleSwitch,
} from "../components/UiPrimitives";

type StatusTab = "all" | "ready" | "active" | "paused" | "done" | "error";

export function QueueConsolePage({
  state,
  initialBatchFilter,
  onClearBatchFilter,
  onCommand,
  onSelectTask,
}: {
  state: CollectorState;
  initialBatchFilter: string;
  onClearBatchFilter: () => void;
  onCommand: (cmd: CollectorCommand) => void;
  onSelectTask: (task: CollectorTask) => void;
}) {
  const [tab, setTab] = useState<StatusTab>("all");
  const [platFilter, setPlatFilter] = useState("all");
  const [batchFilter, setBatchFilter] = useState(initialBatchFilter || "all");
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(true);

  const effectiveBatch = initialBatchFilter && initialBatchFilter !== "all" ? initialBatchFilter : batchFilter;

  const uniqueBatches = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of state.tasks) map.set(t.batch_id, t.batch_name || t.batch_id);
    return Array.from(map.entries());
  }, [state.tasks]);

  const counts = useMemo(() => {
    return {
      all: state.tasks.length,
      ready: state.tasks.filter((t) => t.status === "ready").length,
      active: state.tasks.filter((t) => t.status === "queued" || t.status === "running").length,
      paused: state.tasks.filter((t) => t.status === "paused").length,
      done: state.tasks.filter((t) => t.status === "done").length,
      error: state.tasks.filter((t) => ["failed", "interrupted", "cancelled"].includes(t.status)).length,
    };
  }, [state.tasks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.tasks.filter((t) => {
      if (tab === "ready" && t.status !== "ready") return false;
      if (tab === "active" && !["queued", "running"].includes(t.status)) return false;
      if (tab === "paused" && t.status !== "paused") return false;
      if (tab === "done" && t.status !== "done") return false;
      if (tab === "error" && !["failed", "interrupted", "cancelled"].includes(t.status)) return false;
      if (platFilter !== "all" && t.ai_platform !== platFilter) return false;
      if (effectiveBatch !== "all" && t.batch_id !== effectiveBatch) return false;
      if (
        q &&
        ![t.task_id, t.ai_platform, t.batch_name, t.prompt_snapshot.prompt_text, t.prompt_snapshot.target_brand]
          .join(" ")
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [state.tasks, tab, platFilter, effectiveBatch, query]);

  const startableSelected = useMemo(
    () =>
      filtered.filter(
        (t) =>
          selectedIds.has(t.task_id) &&
          ["ready", "paused", "failed", "interrupted", "cancelled"].includes(t.status),
      ),
    [filtered, selectedIds],
  );

  const platformCounts = useMemo(() => {
    const countsMap: Record<string, number> = {};
    for (const t of startableSelected) {
      countsMap[t.ai_platform] = (countsMap[t.ai_platform] || 0) + 1;
    }
    return countsMap;
  }, [startableSelected]);

  const toggleAllVisibleReady = () => {
    const readyRows = filtered.filter((t) => t.status === "ready").map((t) => t.task_id);
    if (!readyRows.length) return;
    const allSelected = readyRows.every((id) => selectedIds.has(id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(readyRows));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      {/* Top Filter & Runner Control Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            value={tab}
            onChange={setTab}
            items={[
              { key: "all", label: "全部", count: counts.all },
              { key: "ready", label: "待启动", count: counts.ready },
              { key: "active", label: "排队/采集中", count: counts.active },
              { key: "paused", label: "需人工干预", count: counts.paused },
              { key: "done", label: "已完成", count: counts.done },
              { key: "error", label: "失败/中断", count: counts.error },
            ]}
          />
          <div className="flex flex-wrap items-center gap-3">
            <ToggleSwitch
              checked={state.settings.show_window}
              onChange={(next) => onCommand({ op: "configure", show_window: next })}
              label={state.settings.show_window ? "可视化观察窗口" : "静默后台采集"}
            />
            <button
              type="button"
              onClick={() => onCommand({ op: "toggle_queue_pause", paused: !state.settings.queue_paused })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium ${
                state.settings.queue_paused
                  ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : "border-slate-200 dark:border-zinc-700 hover:border-amber-500"
              }`}
            >
              {state.settings.queue_paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {state.settings.queue_paused ? "恢复队列调度" : "暂停队列调度"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <div className="relative flex-1 max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选提问、品牌、批次或任务 ID..."
                className="w-full pl-8 pr-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs focus:outline-none focus:border-blue-500"
              />
            </div>
            <select
              value={platFilter}
              onChange={(e) => setPlatFilter(e.target.value)}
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
              value={effectiveBatch}
              onChange={(e) => {
                onClearBatchFilter();
                setBatchFilter(e.target.value);
              }}
              className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs max-w-[220px]"
            >
              <option value="all">全部批次</option>
              {uniqueBatches.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="btn-select-ready"
              type="button"
              onClick={toggleAllVisibleReady}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs font-medium"
            >
              全选待执行 ({filtered.filter((t) => t.status === "ready").length})
            </button>
            <button
              id="btn-start"
              type="button"
              disabled={!startableSelected.length}
              onClick={() => setConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 text-white disabled:opacity-40 hover:bg-blue-700 text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5" />
              开始采集 · {startableSelected.length}
            </button>
            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => {
                  onCommand({ op: "delete_tasks", ids: Array.from(selectedIds) });
                  setSelectedIds(new Set());
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs"
              >
                <Trash2 className="w-3.5 h-3.5" />
                删除选中 ({selectedIds.size})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Task List Table */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="当前筛选下暂无队列任务"
              description="请调整顶部状态/平台筛选条件，或前往「任务中心与领单」拉取远端批次。"
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
            {filtered.map((t) => {
              const checked = selectedIds.has(t.task_id);
              const originHits = countOriginHits(t);
              const officialHits = countOfficialHits(t);
              return (
                <div
                  key={t.task_id}
                  data-task-row={t.task_id}
                  onClick={() => onSelectTask(t)}
                  className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 cursor-pointer transition hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 ${
                    t.status === "running" ? "bg-blue-50/40 dark:bg-blue-950/20" : ""
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleOne(t.task_id)}
                      className="mt-1 rounded border-slate-300 dark:border-zinc-700"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <TaskStatusBadge status={t.status} />
                        <PlatformBadge platform={t.ai_platform} />
                        <PolarityBadge polarity={t.prompt_snapshot.case_polarity} />
                        <span className="font-mono text-[11px] text-slate-500">
                          {t.batch_name} · #{t.run_index}
                        </span>
                        {t.submitted ? (
                          <Badge tone="green">已回传</Badge>
                        ) : t.capture ? (
                          <Badge tone="amber">待回传</Badge>
                        ) : null}
                        {originHits > 0 && <Badge tone="red">命中原帖 {originHits}</Badge>}
                        {officialHits > 0 && <Badge tone="green">官方 {officialHits}</Badge>}
                      </div>
                      <div className="text-[13px] font-medium text-slate-900 dark:text-zinc-100 leading-snug">
                        {t.prompt_snapshot.prompt_text}
                      </div>
                      {t.error_message && (
                        <div className="text-xs text-red-600 dark:text-red-400">
                          [{t.error_code || "ERROR"}] {t.error_message}
                        </div>
                      )}
                      {t.capture && (
                        <div className="text-[11px] font-mono text-slate-500 flex flex-wrap gap-3">
                          <span>搜索词 {t.capture.search_queries.length}</span>
                          <span>检索 {t.capture.retrieved_results.length}</span>
                          <span>引用 {t.capture.cited_sources.length}</span>
                          <span>耗时 {formatDuration(t.duration_ms)}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    {t.status === "ready" && (
                      <button
                        type="button"
                        onClick={() => onCommand({ op: "start_tasks", ids: [t.task_id] })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-medium hover:bg-blue-100"
                      >
                        <Play className="w-3 h-3" />
                        单条启动
                      </button>
                    )}
                    {t.status === "queued" && (
                      <button
                        type="button"
                        onClick={() => onCommand({ op: "task_action", task_id: t.task_id, action: "pause" })}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700 text-xs hover:border-amber-500"
                      >
                        暂停
                      </button>
                    )}
                    {t.status === "paused" && (
                      <button
                        type="button"
                        onClick={() => onCommand({ op: "task_action", task_id: t.task_id, action: "resume" })}
                        className="px-2.5 py-1 rounded border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs"
                      >
                        恢复
                      </button>
                    )}
                    {["ready", "queued", "paused", "running"].includes(t.status) && (
                      <button
                        type="button"
                        onClick={() => onCommand({ op: "task_action", task_id: t.task_id, action: "cancel" })}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700 text-xs hover:border-red-500"
                      >
                        取消
                      </button>
                    )}
                    {["failed", "interrupted", "cancelled"].includes(t.status) && (
                      <button
                        type="button"
                        onClick={() => onCommand({ op: "task_action", task_id: t.task_id, action: "retry" })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs"
                      >
                        <RotateCcw className="w-3 h-3" />
                        重试
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectTask(t)}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs"
                    >
                      详情
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Collapsible Live Telemetry Console */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] overflow-hidden">
        <div
          onClick={() => setConsoleOpen((o) => !o)}
          className="px-4 py-2.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-900/40"
        >
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>实时执行遥测控制台 ({state.logs.length})</span>
            {state.settings.show_window ? (
              <Badge tone="blue">
                <Eye className="w-3 h-3" />
                窗口可见
              </Badge>
            ) : (
              <Badge tone="slate">
                <EyeOff className="w-3 h-3" />
                静默运行
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            {state.logs.length > 0 && (
              <button
                type="button"
                onClick={() => onCommand({ op: "housekeeping", action: "clear_logs" })}
                className="text-[11px] text-slate-500 hover:text-red-600"
              >
                清空日志
              </button>
            )}
            <button type="button" onClick={() => setConsoleOpen((o) => !o)} className="p-1">
              {consoleOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>
        {consoleOpen && (
          <div className="p-3 bg-slate-950 text-zinc-200 font-mono text-[11px] max-h-56 overflow-y-auto space-y-1">
            {state.logs.length === 0 ? (
              <div className="text-zinc-500">暂无运行事件，启动采集后此处将实时记录各平台抓取轨迹与耗时。</div>
            ) : (
              state.logs.map((log) => (
                <div key={log.id} className="flex items-start gap-2.5 leading-relaxed">
                  <span className="text-zinc-500 shrink-0">{formatTime(log.ts)}</span>
                  <span
                    className={`shrink-0 w-14 uppercase font-bold ${
                      log.level === "error"
                        ? "text-red-400"
                        : log.level === "warn"
                          ? "text-amber-400"
                          : log.level === "success"
                            ? "text-emerald-400"
                            : "text-sky-400"
                    }`}
                  >
                    [{log.scope}]
                  </span>
                  <span className="break-all">{log.message}</span>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      <DispatchConfirmModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          onCommand({ op: "start_tasks", ids: startableSelected.map((t) => t.task_id) });
          setConfirmOpen(false);
          setSelectedIds(new Set());
        }}
        platformCounts={platformCounts}
        totalCount={startableSelected.length}
        profile={state.settings.profile}
        delayMs={state.settings.delay_ms}
        showWindow={state.settings.show_window}
      />
    </div>
  );
}
