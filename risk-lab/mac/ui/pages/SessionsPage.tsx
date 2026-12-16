import React from "react";
import { RefreshCw, LogIn, ShieldAlert, Zap, Globe2 } from "lucide-react";
import type { CollectorCommand, CollectorPageId, CollectorState } from "../types";
import { formatDateTime, formatDuration, platformLabel } from "../utils";
import { AccountStatusBadge, Badge, PlatformBadge, ToggleSwitch } from "../components/UiPrimitives";

export function SessionsPage({
  state,
  onCommand,
  onNavigate,
  onSelectProbePlatform,
}: {
  state: CollectorState;
  onCommand: (cmd: CollectorCommand) => void;
  onNavigate: (p: CollectorPageId) => void;
  onSelectProbePlatform: (platform: string) => void;
}) {
  const profile = state.settings.profile;
  const accounts = state.accounts.filter((a) => a.profile === profile);
  const flagged = accounts.filter((a) => ["login_required", "captcha_required", "login", "guest", "error"].includes(a.status));

  const renderGroup = (region: "zh-CN" | "en-US", title: string, desc: string) => {
    const keys = state.platforms.filter((k) => (state.platformMeta[k]?.region || "zh-CN") === region);
    return (
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Globe2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>{title}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">{desc}</p>
          </div>
          <button
            type="button"
            onClick={() => onCommand({ op: "inspect_all_accounts", platforms: keys, profile })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] hover:border-blue-500 text-xs font-medium"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            巡检本组平台
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {keys.map((key) => {
            const meta = state.platformMeta[key];
            const acc = accounts.find((a) => a.platform === key);
            const status = acc?.status || "unknown";
            const enabled = acc?.enabled ?? true;
            return (
              <div
                key={key}
                data-platform-card={key}
                className={`rounded-xl border p-4 space-y-3 bg-white dark:bg-[#18181B] ${
                  status === "captcha_required"
                    ? "border-red-300 dark:border-red-900"
                    : !enabled
                      ? "border-slate-200 dark:border-zinc-800 opacity-75"
                      : "border-slate-200 dark:border-zinc-800"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <PlatformBadge platform={key} />
                      <AccountStatusBadge status={status} />
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                      {meta?.url} · SSE: {(meta?.sseUrlPatterns || []).join(", ") || "DOM/Network"}
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={enabled}
                    onChange={(next) => onCommand({ op: "toggle_platform", platform: key, profile, enabled: next })}
                    label={enabled ? "调度启用" : "已停用"}
                  />
                </div>

                {acc?.error && (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                    {acc.error}
                  </div>
                )}

                <div className="grid grid-cols-4 gap-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-2.5 text-xs">
                  <div>
                    <div className="text-[10.5px] text-slate-500">待采任务</div>
                    <div className="font-mono font-bold mt-0.5">{acc?.ready_count ?? 0}</div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-slate-500">已完成</div>
                    <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {acc?.done_count ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-slate-500">失败/中断</div>
                    <div className="font-mono font-bold text-red-600 dark:text-red-400 mt-0.5">
                      {acc?.failed_count ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10.5px] text-slate-500">平均耗时</div>
                    <div className="font-mono font-bold mt-0.5">{formatDuration(acc?.avg_duration_ms)}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] font-mono text-slate-500">
                    最近巡检：{formatDateTime(acc?.checked_at)}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onCommand({ op: "inspect_account", platform: key, profile })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs font-medium"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      检测可用性
                    </button>
                    <button
                      type="button"
                      onClick={() => onCommand({ op: "login_account", platform: key, profile })}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium ${
                        ["login_required", "captcha_required", "login", "guest"].includes(status)
                          ? "bg-amber-600 text-white hover:bg-amber-700"
                          : "border border-slate-200 dark:border-zinc-700 hover:border-blue-500"
                      }`}
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      打开人工登录窗口
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProbePlatform(key);
                        onNavigate("quick-probe");
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs font-medium"
                    >
                      <Zap className="w-3.5 h-3.5 text-blue-500" />
                      快测
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">会话隔离分区与登录态管理</h2>
            <Badge tone="blue">{profile === "desktop" ? "桌面共享分区" : "独立沙盒分区"}</Badge>
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            每个平台拥有独立的持久化 Electron Partition（{`${"{platform}_01"}`}）。系统绝不绕过登录或验证码，所有账号凭据仅由您在本地浏览器窗口中亲自登录保存。
          </p>
        </div>
        <button
          type="button"
          onClick={() => onCommand({ op: "inspect_all_accounts", profile })}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          一键全平台巡检（6 平台）
        </button>
      </div>

      {flagged.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <div>
            检测到 <strong>{flagged.map((a) => platformLabel(a.platform)).join("、")}</strong> 需要人工登录或完成安全验证。请点击对应卡片的「打开人工登录窗口」，在弹出的真实网页完成验证后关闭窗口即可恢复调度。
          </div>
        </div>
      )}

      {renderGroup("zh-CN", "国内 AI 搜索平台 (zh-CN · 4)", "豆包 / DeepSeek / Kimi / 腾讯元宝，适配国内网络与联网搜索开关")}
      {renderGroup("en-US", "海外 AI 搜索平台 (en-US · 2)", "ChatGPT / Perplexity，适配跨境出海赛道与英语品牌评测")}
    </div>
  );
}
