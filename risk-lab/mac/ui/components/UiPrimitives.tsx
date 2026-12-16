import React, { useEffect } from "react";
import { X, ShieldAlert, AlertTriangle, ExternalLink } from "lucide-react";
import {
  ACCOUNT_STATUS_META,
  PLATFORM_COLORS,
  POLARITY_LABELS,
  TASK_STATUS_META,
  platformLabel,
} from "../utils";

export function Badge({
  children,
  tone = "slate",
  className = "",
}: {
  children: React.ReactNode;
  tone?: "slate" | "blue" | "red" | "amber" | "green" | "violet";
  className?: string;
}) {
  const tones = {
    slate: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700",
    blue: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-900",
    red: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900",
    amber: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900",
    green: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900",
    violet: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-900",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function PlatformBadge({ platform }: { platform: string }) {
  const cls = PLATFORM_COLORS[platform] || "bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700";
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${cls}`}>
      {platformLabel(platform)}
    </span>
  );
}

export function TaskStatusBadge({ status }: { status: string }) {
  const cfg = TASK_STATUS_META[status] || { label: status, tone: "slate" as const };
  return (
    <Badge tone={cfg.tone}>
      {status === "running" && <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />}
      {cfg.label}
    </Badge>
  );
}

export function AccountStatusBadge({ status }: { status: string }) {
  const cfg = ACCOUNT_STATUS_META[status] || { label: status, tone: "slate" as const };
  return <Badge tone={cfg.tone}>{cfg.label}</Badge>;
}

export function PolarityBadge({ polarity }: { polarity?: string }) {
  if (!polarity) return null;
  const tone =
    polarity === "adversarial_negative"
      ? "red"
      : polarity === "neutral_selection"
        ? "blue"
        : polarity === "positive_baseline"
          ? "green"
          : "slate";
  return <Badge tone={tone}>{POLARITY_LABELS[polarity] || polarity}</Badge>;
}

export function SegmentedTabs<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { key: T; label: string; count?: number }[];
}) {
  return (
    <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          onClick={() => onChange(it.key)}
          className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
            value === it.key
              ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-sm"
              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200"
          }`}
        >
          {it.label}
          {it.count !== undefined && <span className="ml-1.5 font-mono text-[11px] opacity-75">{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  sub,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: "default" | "good" | "warn" | "risk" | "blue";
}) {
  const accent =
    tone === "risk"
      ? "text-red-600 dark:text-red-400"
      : tone === "warn"
        ? "text-amber-600 dark:text-amber-400"
        : tone === "good"
          ? "text-emerald-600 dark:text-emerald-400"
          : tone === "blue"
            ? "text-blue-600 dark:text-blue-400"
            : "text-slate-900 dark:text-zinc-100";
  return (
    <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] px-4 py-3.5">
      <div className="text-[11.5px] font-medium text-slate-500 dark:text-zinc-400">{label}</div>
      <div className={`mt-1 text-2xl font-bold tracking-tight tabular-nums ${accent}`}>{value}</div>
      {sub && <div className="mt-1 text-[11.5px] text-slate-500 dark:text-zinc-400">{sub}</div>}
    </div>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300"
    >
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition ${
          checked
            ? "bg-blue-600 border-blue-600"
            : "bg-slate-200 dark:bg-zinc-700 border-slate-300 dark:border-zinc-600"
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
            checked ? "translate-x-4" : "translate-x-0.5"
          }`}
        />
      </span>
      {label && <span>{label}</span>}
    </button>
  );
}

export function ExternalBtn({
  url,
  label,
  onOpen,
}: {
  url?: string | null;
  label?: string;
  onOpen: (url: string) => void;
}) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  return (
    <button
      type="button"
      onClick={() => onOpen(url)}
      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline break-all text-left"
    >
      <span>{label || url}</span>
      <ExternalLink className="w-3 h-3 shrink-0" />
    </button>
  );
}

export function SlideDrawer({
  open,
  onClose,
  title,
  subtitle,
  wide = false,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  wide?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]" onClick={onClose}>
      <aside
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`h-full bg-white dark:bg-[#18181B] border-l border-slate-200 dark:border-zinc-800 shadow-2xl flex flex-col w-full ${
          wide ? "max-w-[780px]" : "max-w-[620px]"
        }`}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold truncate">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 dark:text-zinc-400 truncate font-mono">{subtitle}</p>}
          </div>
          <button
            type="button"
            aria-label="关闭抽屉"
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">{children}</div>
        {footer && (
          <div className="px-5 py-3 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/60 flex items-center justify-end gap-2 shrink-0 flex-wrap">
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-3">{children}</div>
        {footer && (
          <div className="px-5 py-3 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/60 flex justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function DispatchConfirmModal({
  open,
  onClose,
  onConfirm,
  platformCounts,
  totalCount,
  profile,
  delayMs,
  showWindow,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  platformCounts: Record<string, number>;
  totalCount: number;
  profile: string;
  delayMs: number;
  showWindow: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="确认启动多平台真实采集调度"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-zinc-800"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
          >
            确认启动 · {totalCount} 条任务
          </button>
        </>
      }
    >
      <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
        <div>
          将使用各 AI 平台网页真实会话发送提问并拦截流式回复。若检测到未登录或人机验证码（CAPTCHA），对应平台队列将<strong>自动暂停</strong>并提示您人工完成验证。
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 text-xs">
        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-2.5">
          <div className="text-slate-500 dark:text-zinc-400">待执行总数</div>
          <div className="font-mono text-base font-bold mt-0.5">{totalCount} 条</div>
        </div>
        <div className="rounded-lg bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-2.5">
          <div className="text-slate-500 dark:text-zinc-400">防风控间隔 & 窗口</div>
          <div className="font-mono text-xs font-semibold mt-1">
            {(delayMs / 1000).toFixed(1)}s · {showWindow ? "可视化观察" : "静默后台"}
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-medium text-slate-600 dark:text-zinc-300">
          平台任务分布（会话：{profile === "desktop" ? "复用桌面版账号" : "独立沙盒分区"}）
        </div>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(platformCounts).map(([p, cnt]) => (
            <span
              key={p}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs"
            >
              <span className="font-medium">{platformLabel(p)}</span>
              <span className="font-mono font-bold text-blue-600 dark:text-blue-400">{cnt}</span>
            </span>
          ))}
        </div>
      </div>
    </Modal>
  );
}

export function EmptyState({
  icon: Icon = AlertTriangle,
  title,
  description,
  action,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 dark:border-zinc-700 bg-white/60 dark:bg-zinc-900/40 px-6 py-10 text-center flex flex-col items-center justify-center gap-2">
      <Icon className="w-6 h-6 text-slate-400 dark:text-zinc-500" />
      <div className="text-sm font-semibold text-slate-800 dark:text-zinc-200">{title}</div>
      <div className="text-xs text-slate-500 dark:text-zinc-400 max-w-md">{description}</div>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
