import React, { useState } from "react";
import { Play, Plus, Save, Sparkles } from "lucide-react";
import type { BootstrapState } from "../types";
import { req, shortTime } from "../api";
import { Badge, Modal, SegmentedTabs } from "../components/ui";

export function AiRulesPage({
  state,
  onRefresh,
  onToast,
}: {
  state: BootstrapState;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
}) {
  const [tab, setTab] = useState<"providers" | "templates" | "rules">("rules");
  const [provModal, setProvModal] = useState(false);
  const [provForm, setProvForm] = useState({
    provider_name: "",
    protocol: "openai_compatible",
    base_url: "https://api.deepseek.com/v1/chat/completions",
    model_id: "deepseek-chat",
    api_key: "",
    input_price_per_1m: 0.27,
    output_price_per_1m: 1.1,
  });

  // Cleaning rule simulator
  const [minLen, setMinLen] = useState(state.config.min_length);
  const [inheritParent, setInheritParent] = useState(state.config.inherit_parent);
  const [blacklistCsv, setBlacklistCsv] = useState(state.config.blacklist.join(", "));
  const [simResult, setSimResult] = useState<{
    total: number;
    before_survived: number;
    after_survived: number;
    locked: number;
    samples: { id: string; body: string; before_reason: string | null; after_reason: string | null }[];
  } | null>(null);

  // Prompt playground
  const [sampleBody, setSampleBody] = useState(state.docs[0]?.body || "");
  const [playOut, setPlayOut] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const k = state.config.category_id;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">模型路由与规则引擎</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            确定性规则（0 成本）与 LLM 分阶段路由（Stage B 打标 / Stage C 合成 / Stage D 复核）在此集中配置与回放验证。
          </p>
        </div>
        <SegmentedTabs
          value={tab}
          onChange={setTab}
          items={[
            { key: "rules", label: "清洗规则与回放模拟" },
            { key: "providers", label: "LLM 供应商与路由", count: state.providers.length },
            { key: "templates", label: "System Prompt 沙盒", count: state.templates.length },
          ]}
        />
      </div>

      {tab === "rules" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <section className="min-w-0 lg:col-span-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3.5 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">确定性清洗规则配置</h2>
              <Badge tone="blue" className="font-mono">
                {state.config.rule_version || "v1.0"}
              </Badge>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-500">最短有效字符数阈值</span>
              <input
                type="number"
                min={1}
                max={1000}
                value={minLen}
                onChange={(e) => setMinLen(+e.target.value)}
                className="w-28 px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
              />
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={inheritParent}
                onChange={(e) => setInheritParent(e.target.checked)}
              />
              开启楼中楼品牌上下文继承（无品牌子评论自动继承单品牌父帖）
            </label>
            <label className="block space-y-1">
              <span className="text-slate-500">垃圾/推广词黑名单（逗号分隔）</span>
              <input
                value={blacklistCsv}
                onChange={(e) => setBlacklistCsv(e.target.value)}
                placeholder="如 sponsored, giveaway, 推广测试"
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 font-mono"
              />
            </label>
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await req<typeof simResult>(
                      "POST",
                      `/api/v1/rules/cleaning/simulate?category=${encodeURIComponent(k)}`,
                      {
                        min_length: minLen,
                        inherit_parent: inheritParent,
                        blacklist: blacklistCsv.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
                      },
                    );
                    setSimResult(res);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-200 dark:border-zinc-700 hover:border-blue-500"
              >
                <Play className="w-3.5 h-3.5 text-blue-600" /> 规则回放试算
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await req("PUT", `/api/v1/rules/cleaning?category=${encodeURIComponent(k)}`, {
                    min_length: minLen,
                    inherit_parent: inheritParent,
                    blacklist: blacklistCsv.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
                    replay_now: true,
                  });
                  await onRefresh();
                  onToast("已保存清洗规则并重算未锁定语料", "success");
                }}
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                <Save className="w-3.5 h-3.5" /> 保存并应用重算
              </button>
            </div>
          </section>

          <section className="min-w-0 lg:col-span-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3 text-xs">
            <h2 className="text-sm font-semibold">规则回放影响预演</h2>
            {!simResult ? (
              <div className="py-12 text-center text-slate-400">点击左侧「规则回放试算」评估新规则对现有语料留存率的影响</div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded border border-slate-200 dark:border-zinc-800">
                    <div className="text-slate-500">试算样本 / 锁定跳过</div>
                    <div className="font-mono text-base font-semibold">
                      {simResult.total} / {simResult.locked}
                    </div>
                  </div>
                  <div className="p-2.5 rounded border border-slate-200 dark:border-zinc-800">
                    <div className="text-slate-500">原留存数</div>
                    <div className="font-mono text-base font-semibold">{simResult.before_survived}</div>
                  </div>
                  <div className="p-2.5 rounded border border-slate-200 dark:border-zinc-800">
                    <div className="text-slate-500">新规则留存数</div>
                    <div className="font-mono text-base font-semibold text-blue-600">{simResult.after_survived}</div>
                  </div>
                </div>
                {simResult.samples.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold text-slate-500">状态变化抽样 ({simResult.samples.length})</div>
                    {simResult.samples.map((s) => (
                      <div key={s.id} className="p-2 rounded border border-slate-200 dark:border-zinc-800 space-y-0.5">
                        <div className="font-mono text-[11px]">
                          {s.before_reason || "留存"} → <span className="text-blue-600">{s.after_reason || "留存"}</span>
                        </div>
                        <div className="truncate text-slate-600 dark:text-zinc-300">{s.body}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "providers" && (
        <div className="space-y-4 text-xs">
          <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">已注册大模型供应商（支持 OpenAI 兼容与 Google Gemini）</h2>
              <button
                type="button"
                onClick={() => setProvModal(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 text-white font-medium"
              >
                <Plus className="w-3.5 h-3.5" /> 新增供应商
              </button>
            </div>
            {!state.providers.length ? (
              <p className="text-slate-400 py-6 text-center">
                尚未配置模型供应商。可通过环境变量（GEMINI_API_KEY / DEEPSEEK_API_KEY / RISK_LLM_URL）或右上角按钮新增。
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {state.providers.map((p) => (
                  <div key={p.id} className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{p.provider_name}</span>
                      <Badge tone={p.has_key ? "green" : "amber"}>{p.has_key ? p.api_key_masked : "无密钥"}</Badge>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {p.model_id} · {p.protocol}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400">
                      输入 ${p.input_price_per_1m}/1M · 输出 ${p.output_price_per_1m}/1M
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
            <h2 className="text-sm font-semibold">分阶段模型路由表 (Stage Routing)</h2>
            <div className="space-y-2">
              {state.routes.map((r) => (
                <div key={r.stage_key} className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold font-mono">{r.stage_key}</div>
                    <div className="text-[11px] text-slate-500">
                      {r.stage_key === "stage_b_extract"
                        ? "Stage B：结构化痛点抽取与反讽识别"
                        : r.stage_key === "stage_c_synthesize"
                          ? "Stage C：多态评测 Prompt 合成改写"
                          : "Stage D：AI 拦截判读模型复核"}
                    </div>
                  </div>
                  <select
                    value={r.primary_provider_id || ""}
                    onChange={async (e) => {
                      await req("PUT", "/api/v1/llm/routes", { ...r, primary_provider_id: e.target.value || null });
                      await onRefresh();
                      onToast("路由已更新", "success");
                    }}
                    className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  >
                    <option value="">自动选择可用模型</option>
                    {state.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.provider_name} ({p.model_id})
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </section>

          {state.usage.length > 0 && (
            <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-2">
              <h2 className="text-sm font-semibold">Token 与费用账本</h2>
              {state.usage.slice(0, 10).map((u, i) => (
                <div key={i} className="font-mono text-[11px] text-slate-500 flex justify-between">
                  <span>
                    {shortTime(u.created)} · {u.mode} · {u.model}
                  </span>
                  <span>
                    {u.usage?.total_tokens ?? "—"} tokens · {u.usd == null ? "—" : `$${u.usd.toFixed(5)}`}
                  </span>
                </div>
              ))}
            </section>
          )}
        </div>
      )}

      {tab === "templates" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
          <section className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
            <h2 className="text-sm font-semibold">系统提示词版本库</h2>
            {state.templates.map((t) => (
              <div key={t.id} className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold">{t.stage_key}</span>
                  <Badge tone="violet">{t.version_tag}</Badge>
                </div>
                <p className="text-[11px] text-slate-500">{t.notes}</p>
                <pre className="p-2 rounded bg-slate-50 dark:bg-zinc-900 font-mono text-[11px] whitespace-pre-wrap">
                  {t.system_prompt}
                </pre>
              </div>
            ))}
          </section>

          <section className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
            <h2 className="text-sm font-semibold">在线打标沙盒试跑</h2>
            <textarea
              rows={5}
              value={sampleBody}
              onChange={(e) => setSampleBody(e.target.value)}
              placeholder="输入一条用户原话测试当前 Stage B 抽取效果..."
              className="w-full p-2.5 rounded border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900"
            />
            <button
              type="button"
              disabled={!sampleBody.trim() || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await req("POST", `/api/v1/llm/playground?category=${encodeURIComponent(k)}`, {
                    mode: "tag",
                    body: sampleBody,
                  });
                  setPlayOut(res);
                } catch (e) {
                  onToast((e as Error).message, "error");
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-violet-600 text-white font-medium"
            >
              <Sparkles className="w-3.5 h-3.5" /> 沙盒试跑
            </button>
            {playOut !== null && (
              <pre className="p-3 rounded bg-slate-50 dark:bg-zinc-950 font-mono text-[11px] overflow-auto max-h-64">
                {JSON.stringify(playOut, null, 2)}
              </pre>
            )}
          </section>
        </div>
      )}

      <Modal open={provModal} onClose={() => setProvModal(false)} title="添加大模型供应商">
        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span>名称</span>
            <input
              value={provForm.provider_name}
              onChange={(e) => setProvForm({ ...provForm, provider_name: e.target.value })}
              placeholder="如 DeepSeek V3"
              className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span>协议</span>
              <select
                value={provForm.protocol}
                onChange={(e) => setProvForm({ ...provForm, protocol: e.target.value })}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              >
                <option value="openai_compatible">OpenAI Compatible</option>
                <option value="google_genai">Google Gemini</option>
              </select>
            </label>
            <label className="space-y-1">
              <span>Model ID</span>
              <input
                value={provForm.model_id}
                onChange={(e) => setProvForm({ ...provForm, model_id: e.target.value })}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span>Base URL</span>
            <input
              value={provForm.base_url}
              onChange={(e) => setProvForm({ ...provForm, base_url: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
            />
          </label>
          <label className="block space-y-1">
            <span>API Key（后端 AES-GCM 加密保存，绝不回传前端）</span>
            <input
              type="password"
              value={provForm.api_key}
              onChange={(e) => setProvForm({ ...provForm, api_key: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setProvModal(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-zinc-700">
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await req("POST", "/api/v1/llm/providers", provForm);
                  await onRefresh();
                  setProvModal(false);
                  onToast("已保存供应商", "success");
                } catch (e) {
                  onToast((e as Error).message, "error");
                }
              }}
              className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              保存
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
