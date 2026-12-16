import React, { useEffect, useState } from "react";
import { Save, RefreshCw, Database, ShieldCheck, Trash2, RotateCcw } from "lucide-react";
import type { CollectorCommand, CollectorState } from "../types";
import { Badge, ToggleSwitch } from "../components/UiPrimitives";

export function SettingsPage({
  state,
  onCommand,
}: {
  state: CollectorState;
  onCommand: (cmd: CollectorCommand) => void;
}) {
  const [gatewayUrl, setGatewayUrl] = useState(state.settings.gateway_url);
  const [gatewayToken, setGatewayToken] = useState("");
  const [workerId, setWorkerId] = useState(state.settings.worker_id);
  const [delayMs, setDelayMs] = useState(state.settings.delay_ms);
  const [autoSubmit, setAutoSubmit] = useState(state.settings.auto_submit);
  const [showWindow, setShowWindow] = useState(state.settings.show_window);
  const [profile, setProfile] = useState(state.settings.profile);

  useEffect(() => {
    setGatewayUrl(state.settings.gateway_url);
    setWorkerId(state.settings.worker_id);
    setDelayMs(state.settings.delay_ms);
    setAutoSubmit(state.settings.auto_submit);
    setShowWindow(state.settings.show_window);
    setProfile(state.settings.profile);
  }, [state.settings]);

  const handleSave = () => {
    onCommand({
      op: "configure",
      gateway_url: gatewayUrl.trim(),
      ...(gatewayToken.trim() ? { gateway_token: gatewayToken.trim() } : {}),
      worker_id: workerId.trim() || "mac-collector-01",
      delay_ms: delayMs,
      auto_submit: autoSubmit,
      show_window: showWindow,
      profile,
      log_ping: true,
    });
    setGatewayToken("");
  };

  const submittedCount = state.tasks.filter((t) => t.status === "done" && t.submitted).length;
  const interruptedCount = state.tasks.filter((t) => ["interrupted", "failed"].includes(t.status)).length;
  const cancelledCount = state.tasks.filter((t) => t.status === "cancelled").length;

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Upstream HTTP Gateway */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">上游决策中台 HTTP 网关连接</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              采集器仅通过 `geo.interception.v1` 协议与上游通信，不直连上游数据库
            </p>
          </div>
          <button
            type="button"
            onClick={() => onCommand({ op: "ping_gateway" })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs font-medium"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            测试连通性
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-zinc-300 mb-1">网关 Base URL</label>
            <input
              value={gatewayUrl}
              onChange={(e) => setGatewayUrl(e.target.value)}
              placeholder="http://127.0.0.1:5196"
              className="w-full px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-zinc-300 mb-1">
              网关鉴权 Token（可选 {state.settings.has_gateway_token ? "· 已配置密钥" : "· 未配置"}）
            </label>
            <div className="flex gap-2">
              <input
                type="password"
                value={gatewayToken}
                onChange={(e) => setGatewayToken(e.target.value)}
                placeholder={state.settings.has_gateway_token ? "输入新 Token 以替换，留空保留原值" : "输入 RISK_GATEWAY_TOKEN"}
                className="flex-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-xs"
              />
              {state.settings.has_gateway_token && (
                <button
                  type="button"
                  onClick={() => onCommand({ op: "configure", clear_token: true })}
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-xs hover:border-red-500"
                >
                  清除
                </button>
              )}
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-zinc-300 mb-1">本机 Worker 标识</label>
            <input
              value={workerId}
              onChange={(e) => setWorkerId(e.target.value)}
              className="w-full px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-xs"
            />
          </div>
          <div className="flex items-end pb-1">
            <ToggleSwitch
              checked={autoSubmit}
              onChange={setAutoSubmit}
              label="单条任务采集完成后自动回传网关（auto_submit）"
            />
          </div>
        </div>
      </section>

      {/* Runner Engine & Anti-risk Throttle */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-4">
        <div>
          <h2 className="text-sm font-semibold">采集引擎调度与防风控参数</h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            串行安全执行任务，控制平台请求节奏并在遇验证码时立即人工挂起
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-zinc-300 mb-1">默认账号会话分区</label>
            <select
              value={profile}
              onChange={(e) => setProfile(e.target.value as "isolated" | "desktop")}
              className="w-full px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
            >
              <option value="isolated">独立沙盒登录态（BrandCiteLab Risk Lab 分区）</option>
              <option value="desktop">复用桌面版账号（BrandCiteLab / GEOPulse Desktop）</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-zinc-300 mb-1">
              任务间冷却间隔（防风控 Throttle）
            </label>
            <select
              value={delayMs}
              onChange={(e) => setDelayMs(Number(e.target.value))}
              className="w-full px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-xs"
            >
              <option value={1500}>1.5 秒（紧凑模式）</option>
              <option value={2000}>2.0 秒（标准推荐）</option>
              <option value={4000}>4.0 秒（稳健降频）</option>
              <option value={8000}>8.0 秒（低频防风控）</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <ToggleSwitch
            checked={showWindow}
            onChange={setShowWindow}
            label="默认启用可视化观察窗口（关闭则全程静默后台采集）"
          />
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            保存配置并刷新网关
          </button>
        </div>
      </section>

      {/* Physical Isolation Storage & Housekeeping */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold">本地物理隔离存储与运维清理</h2>
          </div>
          <Badge tone="green">
            <ShieldCheck className="w-3 h-3" />
            ZERO_SERVER_IMPORTS
          </Badge>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-3 text-xs space-y-1">
          <div>
            本地独占 SQLite 数据库：<span className="font-mono text-slate-900 dark:text-zinc-100">{state.dbPath}</span>
          </div>
          <div className="text-slate-500 dark:text-zinc-400">
            总任务 {state.tasks.length} 条 · 已回传 {submittedCount} 条 · 异常/中断 {interruptedCount} 条 · 已取消{" "}
            {cancelledCount} 条
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!interruptedCount}
            onClick={() => onCommand({ op: "housekeeping", action: "reset_interrupted" })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 disabled:opacity-40 hover:border-blue-500 text-xs"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            重置中断/失败为待启动 ({interruptedCount})
          </button>
          <button
            type="button"
            disabled={!submittedCount}
            onClick={() => onCommand({ op: "housekeeping", action: "clear_submitted" })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 disabled:opacity-40 hover:border-red-500 text-xs"
          >
            <Trash2 className="w-3.5 h-3.5" />
            清理已回传历史 ({submittedCount})
          </button>
          <button
            type="button"
            disabled={!cancelledCount}
            onClick={() => onCommand({ op: "housekeeping", action: "clear_cancelled" })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 disabled:opacity-40 hover:border-red-500 text-xs"
          >
            <Trash2 className="w-3.5 h-3.5" />
            清理已取消记录 ({cancelledCount})
          </button>
        </div>

        <details className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-3">
          <summary className="cursor-pointer text-xs font-medium text-blue-600 dark:text-blue-400 select-none">
            查看标准解耦协议参考（geo.interception.v1）
          </summary>
          <pre className="mt-2 text-[11px] font-mono overflow-auto text-slate-600 dark:text-zinc-300">
{`// HTTP 网关端点：
// GET  /api/v1/gateway/status
// GET  /api/v1/gateway/batches
// POST /api/v1/gateway/claim
// POST /api/v1/gateway/heartbeat
// POST /api/v1/gateway/submit

{
  "protocol_version": "geo.interception.v1",
  "batch_id": "batch_...",
  "collector_id": "mac-collector-01",
  "results": [
    {
      "task_id": "tsk_...",
      "prompt_id": "...",
      "ai_platform": "perplexity",
      "raw_answer_markdown": "...",
      "search_queries": ["..."],
      "cited_sources": [{ "rank": 1, "url": "https://...", "matches_origin_evidence": true }]
    }
  ]
}`}
          </pre>
        </details>
      </section>
    </div>
  );
}
