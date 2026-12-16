import React, { useState } from "react";
import {
  BarChart3,
  Filter,
  Sparkles,
  ShieldAlert,
  Tag,
  Plug,
  Cpu,
  Clock,
  PanelLeft,
  Plus,
  RefreshCw,
  Sun,
  Moon,
  Play,
  Send,
  ScanSearch,
  Menu,
  X,
} from "lucide-react";
import type { BootstrapState, PageId } from "../types";

type NavItem = {
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
};

export function Layout({
  state,
  page,
  onNavigate,
  onSelectCategory,
  onNewCategory,
  onRefresh,
  onOpenTrigger,
  onOpenBatchModal,
  dark,
  onToggleDark,
  children,
}: {
  state: BootstrapState;
  page: PageId;
  onNavigate: (p: PageId) => void;
  onSelectCategory: (catId: string) => void;
  onNewCategory: () => void;
  onRefresh: () => void;
  onOpenTrigger: () => void;
  onOpenBatchModal: () => void;
  dark: boolean;
  onToggleDark: () => void;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const pendingReview = state.docs.filter((d) => !d.filter_reason && d.review_status === "auto_pending").length;
  const interceptedCount = state.captures.filter((c) =>
    ["explicit_dissuasion", "silent_omission", "competitor_diversion", "conditional_warning"].includes(
      c.analysis.interception_type,
    ),
  ).length;
  const activeRuns = state.runs.filter((r) => ["running", "queued"].includes(r.status));
  const liveRun = activeRuns[0];

  const groups: { title: string; items: NavItem[] }[] = [
    {
      title: "GEO 风险诊断闭环",
      items: [
        { id: "eda", label: "全局态势与 EDA", icon: BarChart3 },
        { id: "workbench", label: "语料清洗与校准", icon: Filter, badge: pendingReview || undefined },
        { id: "prompts", label: "Prompt 挖掘与合成", icon: Sparkles, badge: state.prompts.length || undefined },
        { id: "interception", label: "AI 拦截风险判定", icon: ShieldAlert, badge: interceptedCount || undefined },
      ],
    },
    {
      title: "数据底座与调度引擎",
      items: [
        { id: "brands", label: "赛道与品牌词库", icon: Tag },
        { id: "sources", label: "数据源与增量游标", icon: Plug },
        { id: "ai-rules", label: "模型路由与规则", icon: Cpu },
        { id: "jobs", label: "流水线与网关监控", icon: Clock, badge: activeRuns.length || undefined },
      ],
    },
  ];

  const renderNav = (compact: boolean) => (
    <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
      {groups.map((g) => (
        <div key={g.title}>
          {!compact && (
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
                  onClick={() => {
                    onNavigate(item.id);
                    setMobileOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[12.5px] transition ${
                    active
                      ? "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold"
                      : "text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70 hover:text-slate-900 dark:hover:text-zinc-100"
                  } ${compact ? "justify-center" : ""}`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!compact && <span className="truncate flex-1 text-left">{item.label}</span>}
                  {!compact && item.badge !== undefined && (
                    <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  const groupedTaxonomies = Array.from(
    state.taxonomies.reduce((acc, t) => {
      const list = acc.get(t.sector) || [];
      list.push(t);
      acc.set(t.sector, list);
      return acc;
    }, new Map<string, typeof state.taxonomies>()),
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#09090B] text-[#0F172A] dark:text-[#F4F4F5]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden md:flex flex-col sticky top-0 h-screen shrink-0 border-r border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] transition-all duration-150 ${
          collapsed ? "w-16" : "w-[228px]"
        }`}
      >
        <div className={`h-[52px] px-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center gap-2.5 ${collapsed ? "justify-center" : ""}`}>
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white grid place-items-center shrink-0">
            <ScanSearch className="w-4 h-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold tracking-tight truncate">BrandCiteLab</div>
              <div className="text-[10px] text-slate-500 dark:text-zinc-400 tracking-wide truncate">GEO 决策拦截引擎</div>
            </div>
          )}
        </div>
        {renderNav(collapsed)}
        <div className={`p-3 border-t border-slate-200 dark:border-zinc-800 flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400 ${collapsed ? "justify-center" : ""}`}>
          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
          {!collapsed && <span className="truncate">数据与采集已物理隔离</span>}
        </div>
      </aside>

      {/* Mobile Drawer Nav */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex bg-slate-950/50" onClick={() => setMobileOpen(false)}>
          <div
            className="w-64 bg-white dark:bg-[#18181B] h-full flex flex-col border-r border-slate-200 dark:border-zinc-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-[52px] px-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
              <span className="font-bold text-sm">BrandCiteLab</span>
              <button type="button" onClick={() => setMobileOpen(false)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderNav(false)}
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-[52px] px-3 md:px-5 border-b border-slate-200 dark:border-zinc-800 bg-white/95 dark:bg-[#18181B]/95 backdrop-blur flex items-center gap-2">
          <button
            type="button"
            aria-label="展开菜单"
            onClick={() => setMobileOpen(true)}
            className="md:hidden p-1.5 rounded-md border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300"
          >
            <Menu className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="折叠侧栏"
            onClick={() => setCollapsed(!collapsed)}
            className="hidden md:inline-flex p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <select
            aria-label="当前赛道"
            value={state.config.category_id}
            onChange={(e) => onSelectCategory(e.target.value)}
            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-xs font-semibold max-w-[140px] sm:max-w-[260px]"
          >
            {groupedTaxonomies.map(([sector, items]) => (
              <optgroup key={sector} label={sector}>
                {items.map((t) => (
                  <option key={t.category_id} value={t.category_id}>
                    {t.name_zh} ({t.market_locale})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>

          <span className="hidden sm:inline-flex px-1.5 py-0.5 rounded font-mono text-[10.5px] bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700">
            {state.config.market_locale}
          </span>

          <button
            type="button"
            title="新建赛道"
            onClick={onNewCategory}
            className="p-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-slate-600 dark:text-zinc-300"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <div className="flex-1" />

          {liveRun ? (
            <button
              type="button"
              onClick={() => onNavigate("jobs")}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[11px] font-medium"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />
              运行中: {liveRun.current_step || "queued"} ({liveRun.progress_current}/{liveRun.progress_total || "?"})
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate("jobs")}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-slate-200 dark:border-zinc-800 text-[11px] text-slate-500 dark:text-zinc-400 hover:text-slate-900"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              网关待领 {state.gatewayStatus.pending_count}
            </button>
          )}

          <button
            type="button"
            title="刷新数据"
            onClick={onRefresh}
            className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          <button
            type="button"
            title="切换主题"
            onClick={onToggleDark}
            className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenTrigger}
            className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-blue-500 text-xs font-medium"
          >
            <Play className="w-3.5 h-3.5 text-blue-600" />
            运行流水线
          </button>

          <button
            type="button"
            onClick={onOpenBatchModal}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            <Send className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">发布采集批次</span>
          </button>
        </header>

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-3.5 md:px-6 py-5 space-y-5">{children}</main>
      </div>
    </div>
  );
}
