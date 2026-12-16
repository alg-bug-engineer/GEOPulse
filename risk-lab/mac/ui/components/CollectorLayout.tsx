import React, { useEffect, useState } from "react";
import {
  Activity,
  MonitorCheck,
  Inbox,
  ListChecks,
  Zap,
  Archive,
  Settings,
  PanelLeft,
  Radio,
  Pause,
  Play,
  Sun,
  Moon,
  Upload,
  RefreshCw,
  HardDrive,
} from "lucide-react";
import type { CollectorCommand, CollectorPageId, CollectorState } from "../types";
import { platformLabel } from "../utils";

type NavItem = {
  id: CollectorPageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string | number;
  alert?: boolean;
};

const PAGE_TITLES: Record<CollectorPageId, string> = {
  dashboard: "采集态势总览",
  sessions: "6 大平台会话舱",
  batches: "任务中心与领单",
  queue: "执行队列与控制台",
  "quick-probe": "单题即时快测台",
  archives: "采集归档与信源穿透",
  settings: "引擎调度与协议配置",
};

export function CollectorLayout({
  state,
  page,
  onNavigate,
  onCommand,
  dark,
  onToggleDark,
  children,
}: {
  state: CollectorState;
  page: CollectorPageId;
  onNavigate: (p: CollectorPageId) => void;
  onCommand: (cmd: CollectorCommand) => void;
  dark: boolean;
  onToggleDark: () => void;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!state.liveRunner?.busy || !state.liveRunner.started_at) {
      setElapsedSec(0);
      return;
    }
    const startMs = new Date(state.liveRunner.started_at).getTime();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [state.liveRunner?.busy, state.liveRunner?.started_at]);

  const profile = state.settings.profile;
  const activeAccounts = state.accounts.filter((a) => a.profile === profile);
  const readyPlatforms = activeAccounts.filter((a) => ["ready", "composer"].includes(a.status)).length;
  const sessionAlert = activeAccounts.some((a) => ["captcha_required", "login_required", "error"].includes(a.status));

  const remotePending = state.gatewayStatus?.pending_count ?? 0;
  const queueActive = state.tasks.filter((t) => ["ready", "queued", "running", "paused"].includes(t.status)).length;
  const capturedCount = state.replays.length + state.tasks.filter((t) => Boolean(t.capture)).length;

  const groups: { title: string; items: NavItem[] }[] = [
    {
      title: "采集调度与实测",
      items: [
        { id: "dashboard", label: "采集态势总览", icon: Activity },
        {
          id: "sessions",
          label: "平台会话舱",
          icon: MonitorCheck,
          badge: `${readyPlatforms}/${state.platforms.length}`,
          alert: sessionAlert,
        },
        {
          id: "batches",
          label: "任务中心与领单",
          icon: Inbox,
          badge: remotePending || undefined,
        },
        {
          id: "queue",
          label: "执行队列与控制台",
          icon: ListChecks,
          badge: queueActive || undefined,
        },
      ],
    },
    {
      title: "数据穿透与引擎",
      items: [
        { id: "quick-probe", label: "单题即时快测台", icon: Zap },
        {
          id: "archives",
          label: "采集归档与穿透",
          icon: Archive,
          badge: capturedCount || undefined,
        },
        { id: "settings", label: "引擎与协议配置", icon: Settings },
      ],
    },
  ];

  const dbShortName = state.dbPath.split("/").pop() || state.dbPath;

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#09090B] text-[#0F172A] dark:text-[#F4F4F5]">
      {/* Fixed Left Sidebar */}
      <aside
        className={`flex flex-col sticky top-0 h-screen shrink-0 border-r border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] transition-all duration-150 ${
          collapsed ? "w-16" : "w-[228px]"
        }`}
      >
        <div
          className={`h-[52px] px-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center gap-2.5 ${
            collapsed ? "justify-center" : ""
          }`}
        >
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white grid place-items-center shrink-0">
            <Radio className="w-4 h-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold tracking-tight truncate">Collector Studio</div>
              <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono truncate">
                geo.interception.v1
              </div>
            </div>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
          {groups.map((g) => (
            <div key={g.title}>
              {!collapsed && (
                <div className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                  {g.title}
                </div>
              )}
              <div className="space-y-0.5">
                {g.items.map((item) => {
                  const Icon = item.icon;
                  const active = page === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      data-nav={item.id}
                      onClick={() => onNavigate(item.id)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[12.5px] transition ${
                        active
                          ? "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold"
                          : "text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70 hover:text-slate-900 dark:hover:text-zinc-100"
                      } ${collapsed ? "justify-center" : ""}`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                      {!collapsed && item.badge !== undefined && (
                        <span
                          className={`font-mono text-[10.5px] px-1.5 py-0.5 rounded ${
                            item.alert
                              ? "bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300"
                              : "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300"
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-2.5 border-t border-slate-200 dark:border-zinc-800 space-y-2">
          {!collapsed && (
            <button
              type="button"
              onClick={() => onNavigate("quick-probe")}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition"
            >
              <Zap className="w-3.5 h-3.5" />
              发起单题快测
            </button>
          )}
          <div className={`flex items-center ${collapsed ? "justify-center" : "justify-between px-1"}`}>
            {!collapsed && (
              <div className="min-w-0 flex items-center gap-1.5 text-[10.5px] text-slate-500 dark:text-zinc-400" title={state.dbPath}>
                <HardDrive className="w-3 h-3 shrink-0" />
                <span className="font-mono truncate">{dbShortName}</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              title={collapsed ? "展开导航" : "收起导航"}
              className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-[52px] px-5 border-b border-slate-200 dark:border-zinc-800 bg-white/95 dark:bg-[#18181B]/95 backdrop-blur flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-sm font-semibold truncate">{PAGE_TITLES[page]}</h1>
            <div className="hidden lg:inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-[11.5px]">
              {(
                [
                  ["isolated", "独立沙盒会话"],
                  ["desktop", "复用桌面版账号"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onCommand({ op: "configure", profile: key })}
                  className={`px-2 py-0.5 rounded transition ${
                    profile === key
                      ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 font-medium shadow-sm"
                      : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Live Runner Engine Pill */}
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-xs">
              {state.liveRunner?.busy ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                  <span className="font-medium text-blue-700 dark:text-blue-300">
                    采集中 · {platformLabel(state.liveRunner.active_platform || "")}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{elapsedSec}s</span>
                </>
              ) : state.settings.queue_paused ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <span className="text-amber-700 dark:text-amber-300 font-medium">队列已暂停</span>
                </>
              ) : (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span className="text-slate-600 dark:text-zinc-300">引擎待命</span>
                </>
              )}
              <button
                type="button"
                title={state.settings.queue_paused ? "恢复队列调度" : "暂停队列调度"}
                onClick={() => onCommand({ op: "toggle_queue_pause", paused: !state.settings.queue_paused })}
                className="ml-1 p-0.5 rounded hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300"
              >
                {state.settings.queue_paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
              </button>
            </div>

            {/* Gateway Health Pill */}
            <button
              type="button"
              onClick={() => onCommand({ op: "ping_gateway" })}
              title={state.gatewayError || `点击检测网关连通性 (${state.settings.gateway_url})`}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs transition ${
                state.gatewayStatus && !state.gatewayError
                  ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300"
                  : "border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-slate-600 dark:text-zinc-300"
              }`}
            >
              <RefreshCw className="w-3 h-3" />
              <span>
                {state.gatewayStatus && !state.gatewayError
                  ? `网关在线${state.gatewayLatencyMs != null ? ` · ${state.gatewayLatencyMs}ms` : ""}`
                  : "离线文件模式"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onCommand({ op: "import_dialog" })}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-blue-500 text-xs font-medium transition"
            >
              <Upload className="w-3.5 h-3.5" />
              导入任务包
            </button>

            <button
              type="button"
              aria-label={dark ? "切换浅色模式" : "切换暗黑模式"}
              onClick={onToggleDark}
              className="p-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {state.gatewayError && (
          <div className="px-5 py-2 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
            <span>提示：{state.gatewayError}</span>
            <button
              type="button"
              onClick={() => onNavigate("settings")}
              className="underline font-medium hover:text-amber-950 dark:hover:text-amber-100 shrink-0"
            >
              检查网关设置
            </button>
          </div>
        )}

        <main className="flex-1 p-5 max-w-[1440px] w-full mx-auto space-y-5">{children}</main>
      </div>
    </div>
  );
}
