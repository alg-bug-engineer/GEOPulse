import React, { useEffect, useState } from "react";
import { X, ChevronLeft, ChevronRight, ExternalLink, AlertTriangle, CheckCircle2, Info, Sparkles } from "lucide-react";
import type { CostEstimate } from "../types";
import { label } from "../api";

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

export function PolarityBadge({ value }: { value: string }) {
  const tone =
    value === "adversarial_negative"
      ? "red"
      : value === "neutral_selection"
        ? "blue"
        : value === "positive_baseline"
          ? "green"
          : "slate";
  return <Badge tone={tone}>{label(value)}</Badge>;
}

export function SentimentBadge({ value }: { value: string }) {
  const tone = value === "negative" ? "red" : value === "mixed" ? "amber" : value === "positive" ? "green" : "slate";
  return <Badge tone={tone}>{label(value)}</Badge>;
}

export function InterceptionBadge({ type, text }: { type: string; text?: string }) {
  const tone =
    type === "explicit_dissuasion" || type === "silent_omission"
      ? "red"
      : type === "competitor_diversion" || type === "conditional_warning" || type === "mixed_tradeoff"
        ? "amber"
        : type === "safe_recommend"
          ? "green"
          : "slate";
  return <Badge tone={tone}>{text || type}</Badge>;
}

export function RiskLevelBadge({ level, score }: { level: string; score?: number }) {
  const map: Record<string, { tone: "red" | "amber" | "blue" | "green" | "slate"; text: string }> = {
    critical: { tone: "red", text: "P0 严重拦截" },
    high: { tone: "amber", text: "P1 高风险" },
    moderate: { tone: "blue", text: "P2 中风险" },
    low: { tone: "green", text: "P3 安全" },
    unknown: { tone: "slate", text: "待判" },
  };
  const cfg = map[level] || map.unknown;
  return (
    <Badge tone={cfg.tone} className="font-mono">
      {cfg.text}
      {score !== undefined && level !== "unknown" ? ` · ${score}` : ""}
    </Badge>
  );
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
    <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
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

export function SafeLink({ url, children }: { url?: string | null; children: React.ReactNode }) {
  if (!url || !/^https?:\/\//i.test(url)) return <span className="text-slate-500">{children}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline break-all"
    >
      {children}
      <ExternalLink className="w-3 h-3 shrink-0" />
    </a>
  );
}

export function JsonViewer({ value, title }: { value: unknown; title: string }) {
  return (
    <details className="rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-2.5">
      <summary className="cursor-pointer text-xs font-medium text-blue-600 dark:text-blue-400 select-none">
        {title}
      </summary>
      <pre className="mt-2 max-h-72 overflow-auto font-mono text-[11px] leading-relaxed text-slate-700 dark:text-zinc-300 whitespace-pre-wrap break-all">
        {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
      </pre>
    </details>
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
          wide ? "max-w-[740px]" : "max-w-[580px]"
        }`}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold truncate">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">{subtitle}</p>}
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
          <div className="px-5 py-3 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/60 flex items-center justify-end gap-2 shrink-0">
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
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-[1px]" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidth} rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] shadow-2xl overflow-hidden`}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[82vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function CostConfirmModal({
  estimate,
  onClose,
  onConfirm,
  busy,
}: {
  estimate: CostEstimate | null;
  onClose: () => void;
  onConfirm: () => void;
  busy?: boolean;
}) {
  if (!estimate) return null;
  return (
    <Modal open={!!estimate} onClose={onClose} title="LLM 批量调用成本透明确认">
      <div className="space-y-4 text-xs">
        <div className="p-3 rounded-lg bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-900 flex items-start gap-2.5">
          <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-violet-900 dark:text-violet-200">
              将使用 {estimate.provider_name} {estimate.model_id ? `(${estimate.model_id})` : ""} 执行结构化语义打标
            </p>
            <p className="text-violet-700 dark:text-violet-400 mt-0.5">
              系统会自动跳过已人工锁定（is_locked）的记录，确保校准成果不被覆写。
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="p-2.5 rounded border border-slate-200 dark:border-zinc-800">
            <div className="text-slate-500">待处理 / 跳过锁定</div>
            <div className="text-base font-semibold font-mono mt-0.5">
              {estimate.processable_count} <span className="text-xs font-normal text-slate-400">/ 跳过 {estimate.skipped_locked}</span>
            </div>
          </div>
          <div className="p-2.5 rounded border border-slate-200 dark:border-zinc-800">
            <div className="text-slate-500">预估 Token / 费用</div>
            <div className="text-base font-semibold font-mono mt-0.5 text-violet-600 dark:text-violet-400">
              {(estimate.estimated_total_tokens / 1000).toFixed(1)}K · ${estimate.estimated_cost_usd.toFixed(4)}
            </div>
          </div>
        </div>
        {!estimate.ready && (
          <div className="p-2.5 rounded bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900">
            尚未配置可用的 LLM 供应商，请先前往「模型路由与规则引擎」添加接口或设置环境变量。
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-800"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!estimate.ready || estimate.processable_count === 0 || busy}
            onClick={onConfirm}
            className="px-3.5 py-1.5 rounded-md bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-medium"
          >
            {busy ? "正在提交队列..." : `确认执行 (${estimate.processable_count} 条)`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function Pager<T>({
  rows,
  pageSize = 20,
  render,
}: {
  rows: T[];
  pageSize?: number;
  render: (slice: T[]) => React.ReactNode;
}) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pages - 1);
  useEffect(() => {
    setPage(0);
  }, [rows.length]);

  const slice = rows.slice(safePage * pageSize, (safePage + 1) * pageSize);
  return (
    <div className="space-y-3">
      {render(slice)}
      {rows.length > pageSize && (
        <div className="flex items-center justify-between pt-2 text-xs text-slate-500 dark:text-zinc-400">
          <span>
            显示 {safePage * pageSize + 1}–{Math.min((safePage + 1) * pageSize, rows.length)} / 共 {rows.length} 条
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage(safePage - 1)}
              className="p-1 rounded border border-slate-200 dark:border-zinc-800 disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono px-1.5">
              {safePage + 1} / {pages}
            </span>
            <button
              type="button"
              disabled={safePage + 1 >= pages}
              onClick={() => setPage(safePage + 1)}
              className="p-1 rounded border border-slate-200 dark:border-zinc-800 disabled:opacity-40"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export type ToastItem = { id: number; message: string; tone?: "info" | "success" | "error" };

export function ToastViewport({ items }: { items: ToastItem[] }) {
  if (!items.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[80] flex flex-col gap-2 max-w-sm">
      {items.map((t) => {
        const cls =
          t.tone === "error"
            ? "bg-red-900 text-red-50 border-red-700"
            : t.tone === "success"
              ? "bg-emerald-900 text-emerald-50 border-emerald-700"
              : "bg-slate-900 text-slate-50 border-slate-700";
        const Icon = t.tone === "error" ? AlertTriangle : t.tone === "success" ? CheckCircle2 : Info;
        return (
          <div
            key={t.id}
            role="status"
            className={`px-3.5 py-2.5 rounded-lg border shadow-lg text-xs flex items-center gap-2 ${cls}`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span className="break-words">{t.message}</span>
          </div>
        );
      })}
    </div>
  );
}
