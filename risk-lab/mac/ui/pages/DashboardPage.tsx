import React from "react";
import { Play, ShieldAlert, ArrowRight, RefreshCw, LogIn, Zap, CheckCircle2, Clock } from "lucide-react";
import type { CollectorAccount, CollectorCommand, CollectorPageId, CollectorState, CollectorTask } from "../types";
import {
  countOfficialHits,
  countOriginHits,
  formatDuration,
  formatTime,
  platformLabel,
} from "../utils";
import { AccountStatusBadge, Badge, KpiCard, PlatformBadge, TaskStatusBadge } from "../components/UiPrimitives";

export function DashboardPage({
  state,
  onNavigate,
  onCommand,
  onSelectTask,
}: {
  state: CollectorState;
  onNavigate: (p: CollectorPageId) => void;
  onCommand: (cmd: CollectorCommand) => void;
  onSelectTask: (task: CollectorTask) => void;
}) {
  const profile = state.settings.profile;
  const activeAccounts = state.accounts.filter((a) => a.profile === profile);
  const readyCount = activeAccounts.filter((a) => ["ready", "composer"].includes(a.status)).length;
  const zhReady = activeAccounts.filter(
    (a) => state.platformMeta[a.platform]?.region === "zh-CN" && ["ready", "composer"].includes(a.status),
  ).length;
  const enReady = activeAccounts.filter(
    (a) => state.platformMeta[a.platform]?.region === "en-US" && ["ready", "composer"].includes(a.status),
  ).length;

  const doneTasks = state.tasks.filter((t) => t.status === "done");
  const pendingTasks = state.tasks.filter((t) => ["ready", "queued", "running", "paused"].includes(t.status));
  const pausedOrError = state.tasks.filter((t) => ["paused", "failed", "interrupted"].includes(t.status));

  const totalCited = doneTasks.reduce((s, t) => s + (t.capture?.cited_sources?.length || 0), 0);
  const totalOriginHits = doneTasks.reduce((s, t) => s + countOriginHits(t), 0);
  const totalOfficialHits = doneTasks.reduce((s, t) => s + countOfficialHits(t), 0);

  const submittedCount = doneTasks.filter((t) => t.submitted).length;
  const unsubmittedCount = doneTasks.filter((t) => !t.submitted && t.capture).length;

  const durations = doneTasks.map((t) => t.duration_ms).filter((n): n is number => typeof n === "number" && n > 0);
  const avgDuration = durations.length
    ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
    : null;

  const needAttentionAccounts = activeAccounts.filter((a) =>
    ["login_required", "captcha_required", "error"].includes(a.status),
  );

  return (
    <div className="space-y-5">
      {/* 5 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <KpiCard
          label="平台会话就绪度"
          value={`${readyCount} / ${state.platforms.length}`}
          tone={readyCount === state.platforms.length ? "good" : readyCount > 0 ? "blue" : "warn"}
          sub={`国内 ${zhReady}/4 · 出海 ${enReady}/2`}
        />
        <KpiCard
          label="本地队列吞吐"
          value={`${doneTasks.length} / ${state.tasks.length}`}
          tone="default"
          sub={`待采/进行中 ${pendingTasks.length} · 异常 ${pausedOrError.length}`}
        />
        <KpiCard
          label="信源穿透命中"
          value={totalCited}
          tone={totalOriginHits > 0 ? "risk" : "blue"}
          sub={`命中高危原帖 ${totalOriginHits} · 官方 ${totalOfficialHits}`}
        />
        <KpiCard
          label="网关结果同步"
          value={`${submittedCount} / ${doneTasks.length}`}
          tone={unsubmittedCount > 0 ? "warn" : "good"}
          sub={`待回传 ${unsubmittedCount} · 远端待领 ${state.gatewayStatus?.pending_count ?? 0}`}
        />
        <KpiCard
          label="平均单题耗时"
          value={formatDuration(avgDuration)}
          tone="default"
          sub={`间隔 ${(state.settings.delay_ms / 1000).toFixed(1)}s · ${state.settings.show_window ? "观察窗口" : "静默后台"}`}
        />
      </div>

      {/* Live Execution / Attention Banner */}
      {(state.liveRunner.busy || needAttentionAccounts.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {state.liveRunner.busy && (
            <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 p-4 flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-800 dark:text-blue-200">
                  <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
                  <span>正在执行实测采集 · {platformLabel(state.liveRunner.active_platform || "")}</span>
                </div>
                <div className="text-xs text-blue-900/90 dark:text-blue-100 truncate">
                  {state.liveRunner.active_prompt}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("queue")}
                className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
              >
                进入控制台
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {needAttentionAccounts.length > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-4 flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{needAttentionAccounts.length} 个平台会话需要人工登录或通过验证码</span>
                </div>
                <div className="text-xs text-amber-800/80 dark:text-amber-300/80 truncate">
                  {needAttentionAccounts.map((a) => platformLabel(a.platform)).join("、")}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("sessions")}
                className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 text-xs font-medium hover:border-amber-500"
              >
                前往会话舱处理
              </button>
            </div>
          )}
        </div>
      )}

      {/* 6-Platform Health Matrix */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">6 大 AI 平台节点健康矩阵</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              当前会话模式：{profile === "desktop" ? "复用桌面版账号分区" : "独立沙盒 Chromium 分区"} · 支持遇验证码自动安全暂停
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onCommand({ op: "inspect_all_accounts", profile })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              全平台会话巡检
            </button>
            <button
              type="button"
              onClick={() => onNavigate("batches")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5" />
              领取新批次
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {state.platforms.map((key) => {
            const meta = state.platformMeta[key];
            const acc: CollectorAccount | undefined = activeAccounts.find((a) => a.platform === key);
            const status = acc?.status || "unknown";
            return (
              <div
                key={key}
                className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <PlatformBadge platform={key} />
                      <Badge tone="slate" className="font-mono text-[10px]">
                        {meta?.region || "zh-CN"}
                      </Badge>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                      {meta?.host || key}
                    </div>
                  </div>
                  <AccountStatusBadge status={status} />
                </div>

                <div className="grid grid-cols-4 gap-1.5 text-center rounded-md bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 py-1.5 text-[11px]">
                  <div>
                    <div className="text-slate-400">待采</div>
                    <div className="font-mono font-semibold">{acc?.ready_count ?? 0}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">已完成</div>
                    <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      {acc?.done_count ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">异常</div>
                    <div className="font-mono font-semibold text-red-600 dark:text-red-400">
                      {acc?.failed_count ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">均耗</div>
                    <div className="font-mono font-semibold">{formatDuration(acc?.avg_duration_ms)}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                    {acc?.error ? acc.error : acc?.checked_at ? `巡检 ${formatTime(acc.checked_at)}` : "尚未巡检"}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onCommand({ op: "inspect_account", platform: key, profile })}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-blue-500 text-[11px]"
                    >
                      检测
                    </button>
                    <button
                      type="button"
                      onClick={() => onCommand({ op: "login_account", platform: key, profile })}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-blue-500 text-[11px]"
                    >
                      <LogIn className="w-3 h-3" />
                      登录
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Bottom Split: Recent Captures + Live Activity Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="min-w-0 lg:col-span-7 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">最近完成采集与信源穿透速览</h2>
            <button
              type="button"
              onClick={() => onNavigate("archives")}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
            >
              查看全部归档
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          {doneTasks.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 p-6 text-center text-xs text-slate-500 space-y-2">
              <div>暂无已完成的本地采集记录</div>
              <button
                type="button"
                onClick={() => onNavigate("quick-probe")}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
              >
                <Zap className="w-3.5 h-3.5" />
                去单题即时快测台试跑一条
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {doneTasks.slice(0, 6).map((t) => {
                const originHits = countOriginHits(t);
                const officialHits = countOfficialHits(t);
                return (
                  <button
                    key={t.task_id}
                    type="button"
                    onClick={() => onSelectTask(t)}
                    className="w-full text-left rounded-lg border border-slate-200 dark:border-zinc-800 hover:border-blue-500 p-3 transition flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <PlatformBadge platform={t.ai_platform} />
                        <TaskStatusBadge status={t.status} />
                        {originHits > 0 && <Badge tone="red">命中原帖 {originHits}</Badge>}
                        {officialHits > 0 && <Badge tone="green">官方 {officialHits}</Badge>}
                        {t.submitted && <Badge tone="blue">已同步</Badge>}
                      </div>
                      <div className="text-xs font-medium text-slate-800 dark:text-zinc-200 truncate">
                        {t.prompt_snapshot.prompt_text}
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-[11px] font-mono text-slate-500 space-y-0.5">
                      <div>引用 {t.capture?.cited_sources.length ?? 0}</div>
                      <div>{formatDuration(t.duration_ms)}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="min-w-0 lg:col-span-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">最近引擎遥测事件流</h2>
            <button
              type="button"
              onClick={() => onNavigate("queue")}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
            >
              打开完整控制台
            </button>
          </div>
          {state.logs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 p-6 text-center text-xs text-slate-500">
              等待采集器调度事件…
            </div>
          ) : (
            <div className="max-h-[300px] overflow-y-auto space-y-1.5 font-mono text-[11px]">
              {state.logs.slice(0, 18).map((log) => (
                <div
                  key={log.id}
                  className="flex items-start gap-2 rounded-md border border-slate-100 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-900/50 px-2.5 py-1.5"
                >
                  <span className="text-slate-400 shrink-0">{formatTime(log.ts)}</span>
                  <span
                    className={`shrink-0 uppercase font-bold ${
                      log.level === "error"
                        ? "text-red-600 dark:text-red-400"
                        : log.level === "warn"
                          ? "text-amber-600 dark:text-amber-400"
                          : log.level === "success"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-blue-600 dark:text-blue-400"
                    }`}
                  >
                    {log.scope}
                  </span>
                  <span className="text-slate-700 dark:text-zinc-300 break-all">{log.message}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
