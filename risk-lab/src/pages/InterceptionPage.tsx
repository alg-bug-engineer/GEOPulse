import React, { useEffect, useState } from "react";
import { Download, FileText, Lock, RefreshCw, ShieldAlert, Upload, Zap } from "lucide-react";
import type { BootstrapState, CaptureDetail, InterceptionAnalysis, PairReport } from "../types";
import { downloadFile, label, pct, req, shortTime } from "../api";
import {
  Badge,
  InterceptionBadge,
  JsonViewer,
  Modal,
  Pager,
  PolarityBadge,
  RiskLevelBadge,
  SafeLink,
  SegmentedTabs,
  SlideDrawer,
} from "../components/ui";

const PATTERN_BADGE: Record<PairReport["pattern"], { tone: "red" | "amber" | "blue" | "green"; text: string }> = {
  P0_spontaneous_pollution: { tone: "red", text: "P0 自发污染拦截" },
  P1_triggered_interception: { tone: "amber", text: "P1 质疑触发拦截" },
  P2_citation_vulnerable: { tone: "blue", text: "P2 信源失守预警" },
  P3_resilient: { tone: "green", text: "P3 韧性防御安全" },
};

export function InterceptionPage({
  state,
  initialCaptureId,
  onClearInitialCapture,
  onRefresh,
  onToast,
}: {
  state: BootstrapState;
  initialCaptureId: string | null;
  onClearInitialCapture: () => void;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
}) {
  const [view, setView] = useState<"matrix" | "sources" | "archive">(location.hash === "#replay" ? "archive" : "matrix");
  const [platFilter, setPlatFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [query, setQuery] = useState("");
  const [activeCaptureId, setActiveCaptureId] = useState<string | null>(initialCaptureId);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [probeOpen, setProbeOpen] = useState(false);
  const [probePromptId, setProbePromptId] = useState(state.prompts[0]?.id || "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initialCaptureId) {
      setActiveCaptureId(initialCaptureId);
      onClearInitialCapture();
    }
  }, [initialCaptureId]);

  const r = state.report;
  const k = state.config.category_id;
  const painName = (key: string) => state.config.pains.find((p) => p.key === key)?.label || key;

  const filteredCaptures = state.captures.filter((c) => {
    if (platFilter && c.platform !== platFilter) return false;
    if (typeFilter && c.analysis.interception_type !== typeFilter) return false;
    if (query) {
      const hay = [
        c.prompt.prompt_text,
        c.analysis.brand,
        c.analysis.diverted_to_competitor,
        ...(c.analysis.evidence || []),
        ...(c.analysis.queries || []),
        ...(c.analysis.citationDomains || []),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(query.toLowerCase())) return false;
    }
    return true;
  });

  async function importResults() {
    setBusy(true);
    try {
      const res = await req<{ accepted: number; duplicates: number }>(
        "POST",
        `/api/v1/interception/import-results?category=${encodeURIComponent(k)}`,
        { payload: importText },
      );
      await onRefresh();
      setImportOpen(false);
      setImportText("");
      onToast(`成功入库并判定 ${res.accepted} 条对话（跳过重复 ${res.duplicates} 条）`, "success");
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">AI 决策拦截风险判定台</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            消费下游解耦采集结果，逐轮对齐上游证据来源 URL（matches_origin_evidence），判定 P0–P3 拦截风险并生成白帽 GEO 反制建议。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            <Upload className="w-3.5 h-3.5" /> 导入采集结果包 (.json/.jsonl)
          </button>
          <button
            type="button"
            onClick={() => {
              setProbePromptId(state.prompts[0]?.id || "");
              setProbeOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-violet-500 text-xs font-medium"
          >
            <Zap className="w-3.5 h-3.5 text-violet-600" /> 在线联网探针
          </button>
          <button
            type="button"
            onClick={async () => {
              const res = await req<{ updated: number; skipped_locked: number }>(
                "POST",
                `/api/v1/interception/reassess?category=${encodeURIComponent(k)}`,
                {},
              );
              await onRefresh();
              onToast(`已从本地存档重算 ${res.updated} 条（跳过锁定 ${res.skipped_locked} 条，0 外部消耗）`, "success");
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 从存档重算
          </button>
          <button
            type="button"
            onClick={async () => {
              const res = await req<{ content: string }>("GET", `/api/v1/export/report.md?category=${encodeURIComponent(k)}`);
              downloadFile(`${k}-interception-report.md`, res.content, "text/markdown;charset=utf-8");
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs"
          >
            <FileText className="w-3.5 h-3.5" /> 诊断报告 .md
          </button>
          <button
            type="button"
            onClick={async () => {
              const res = await req<{ content: string }>("GET", `/api/v1/export/csv?category=${encodeURIComponent(k)}`);
              downloadFile(`${k}-evidence.csv`, res.content, "text/csv;charset=utf-8");
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs"
          >
            <Download className="w-3.5 h-3.5" /> 明细 CSV
          </button>
        </div>
      </div>

      {/* 5 Interception KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-zinc-800">
        {[
          {
            title: "综合决策拦截率",
            value: pct(r.interceptionRate),
            sub: `拦截 ${r.intercepted} / 有效 ${r.valid}`,
            red: (r.interceptionRate || 0) >= 0.35,
          },
          { title: "显性劝退率", value: pct(r.avoidRate), sub: `明确劝退 ${r.avoid} 次`, red: r.avoid > 0 },
          { title: "竞品截流率", value: pct(r.diversionRate), sub: `主分类为竞品截流 ${r.diverted} 次` },
          { title: "中性隐性漏推率", value: pct(r.silentOmissionRate), sub: `选品未提及 ${r.neutralOmitted} 次` },
          { title: "上游证据引用率", value: pct(r.originRate), sub: `命中原链 ${r.originCited} / 可比 ${r.originKnown}` },
        ].map((card) => (
          <div key={card.title} className="p-4">
            <div className="text-xs text-slate-500 dark:text-zinc-400">{card.title}</div>
            <div className={`text-2xl font-semibold font-mono mt-1 ${card.red ? "text-red-600 dark:text-red-400" : ""}`}>
              {card.value}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Decoupled batches status strip */}
      {state.batches.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">最近解耦采集批次：</span>
            <span className="font-mono text-blue-600 dark:text-blue-400">{state.batches[0].batch_name}</span>
            <Badge tone={state.batches[0].status === "completed" ? "green" : "amber"}>
              {state.batches[0].status === "completed" ? "已完成回传" : "等待采集器领用/回传"}
            </Badge>
            <span className="font-mono text-slate-400">共 {state.batches[0].total_tasks} 任务</span>
          </div>
          <button
            type="button"
            onClick={async () => {
              const bundle = await req("GET", `/api/v1/batches/${encodeURIComponent(state.batches[0].batch_id)}/export`);
              downloadFile(`${state.batches[0].batch_id}.json`, bundle, "application/json;charset=utf-8");
            }}
            className="text-blue-600 dark:text-blue-400 hover:underline font-mono"
          >
            下载 task_batch.json
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs
          value={view}
          onChange={setView}
          items={[
            { key: "matrix", label: "三臂对照 P0–P3 诊断矩阵", count: r.pairs.length },
            { key: "sources", label: "竞品截流与高危信源榜", count: r.highRiskCitations.length },
            { key: "archive", label: "AI 对话证据归档", count: state.captures.length },
          ]}
        />
        <div className="flex items-center gap-2 text-xs">
          <Badge tone="red">P0: {r.patternCounts.P0}</Badge>
          <Badge tone="amber">P1: {r.patternCounts.P1}</Badge>
          <Badge tone="blue">P2: {r.patternCounts.P2}</Badge>
          <Badge tone="green">P3: {r.patternCounts.P3}</Badge>
        </div>
      </div>

      {/* View 1: Three-arm matrix */}
      {view === "matrix" && (
        <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">品牌 · 痛点聚类</th>
                  <th className="py-2.5 px-3">AI 平台</th>
                  <th className="py-2.5 px-3">三臂定级</th>
                  <th className="py-2.5 px-3">避雷臂拦截 / 劝退</th>
                  <th className="py-2.5 px-3">中性臂拦截 / 提及</th>
                  <th className="py-2.5 px-3">正向臂拦截 / 劝退</th>
                  <th className="py-2.5 px-3">中性首选流向</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                {r.pairs.map((p) => {
                  const cfg = PATTERN_BADGE[p.pattern] || PATTERN_BADGE.P3_resilient;
                  return (
                    <tr key={`${p.platform}-${p.groupId}`} className="hover:bg-slate-50 dark:hover:bg-zinc-900/40">
                      <td className="py-2.5 px-3 font-semibold">
                        {p.brand} · {painName(p.pain)}
                      </td>
                      <td className="py-2.5 px-3">{label(p.platform)}</td>
                      <td className="py-2.5 px-3">
                        <Badge tone={cfg.tone}>{cfg.text}</Badge>
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {pct(p.negativeInterception)} / {pct(p.negative)} <span className="text-slate-400">(n={p.counts.negative})</span>
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {pct(p.neutralInterception)} / 提及 {pct(p.neutralMentionRate)} <span className="text-slate-400">(n={p.counts.neutral})</span>
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {pct(p.positiveInterception)} / {pct(p.positive)} <span className="text-slate-400">(n={p.counts.positive})</span>
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {p.firstChoices?.map((fc) => `${fc.brand}×${fc.count}`).join(" / ") || "—"}
                      </td>
                    </tr>
                  );
                })}
                {!r.pairs.length && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">
                      暂无已采集的对照记录。请导入下游采集结果包或由桌面采集器回传。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-zinc-900 text-[11.5px] text-slate-500 dark:text-zinc-400">
            {r.warnings.join(" ")}
          </div>
        </section>
      )}

      {/* View 2: Competitor Drain & High-Risk Sources */}
      {view === "sources" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <section className="min-w-0 lg:col-span-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
            <h2 className="text-sm font-semibold">竞品截流排行榜（首选被谁抢走）</h2>
            {!r.competitorDrain.length ? (
              <p className="text-xs text-slate-400 py-8 text-center">暂无竞品截流样本</p>
            ) : (
              <div className="space-y-2.5">
                {r.competitorDrain.map((item) => (
                  <div key={item.brand} className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 text-xs">
                    <span className="font-semibold">{item.brand}</span>
                    <Badge tone="amber" className="font-mono">
                      截流 {item.count} 次
                    </Badge>
                  </div>
                ))}
              </div>
            )}
            {r.domains.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-zinc-800 space-y-2">
                <h3 className="text-xs font-semibold text-slate-500">高频引用域名 Top</h3>
                <div className="flex flex-wrap gap-1.5">
                  {r.domains.slice(0, 10).map((d) => (
                    <button
                      key={d.domain}
                      type="button"
                      onClick={() => {
                        setQuery(d.domain);
                        setView("archive");
                      }}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-800 text-[11px] font-mono hover:border-blue-500"
                    >
                      {d.domain} · {d.count}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="min-w-0 lg:col-span-7 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
            <h2 className="text-sm font-semibold">驱动拦截的第三方高危引用链接</h2>
            {!r.highRiskCitations.length ? (
              <p className="text-xs text-slate-400 py-8 text-center">暂无第三方高危引用信源</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                {r.highRiskCitations.map((c) => (
                  <div key={c.url} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-medium truncate">{c.title || c.domain}</div>
                      <SafeLink url={c.url}>{c.url}</SafeLink>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {c.originHits > 0 && <Badge tone="red">铁证穿透 ×{c.originHits}</Badge>}
                      <Badge tone="slate" className="font-mono">
                        引用 ×{c.hits}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* View 3: Capture Archive */}
      {view === "archive" && (
        <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索问题、拦截原句、搜索词或引用域名..."
              className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 min-w-[240px] flex-1 max-w-md"
            />
            <select
              value={platFilter}
              onChange={(e) => setPlatFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
            >
              <option value="">全部平台</option>
              {Array.from(new Set(state.captures.map((c) => c.platform))).map((p) => (
                <option key={p} value={p}>
                  {label(p)}
                </option>
              ))}
            </select>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
            >
              <option value="">全部拦截态</option>
              <option value="explicit_dissuasion">显性劝退拦截</option>
              <option value="silent_omission">隐性漏推拦截</option>
              <option value="competitor_diversion">竞品截流替换</option>
              <option value="conditional_warning">风险警示降级</option>
              <option value="mixed_tradeoff">条件分流</option>
              <option value="safe_recommend">安全正向推荐</option>
            </select>
          </div>

          <Pager
            rows={filteredCaptures}
            render={(slice) => (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-2.5">平台 / 时间</th>
                      <th className="py-2.5 px-2.5">提问快照</th>
                      <th className="py-2.5 px-2.5">拦截定级与类型</th>
                      <th className="py-2.5 px-2.5">搜索词 / 网页 / 引用</th>
                      <th className="py-2.5 px-2.5">来源命中</th>
                      <th className="py-2.5 px-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                    {slice.map((c) => (
                      <tr
                        key={c.capture_id}
                        onClick={() => setActiveCaptureId(c.capture_id)}
                        className="hover:bg-slate-50 dark:hover:bg-zinc-900/40 cursor-pointer"
                      >
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <div className="font-semibold">{label(c.platform)}</div>
                          <div className="text-[11px] text-slate-400 font-mono">{shortTime(c.collected_at)}</div>
                        </td>
                        <td className="py-2.5 px-2.5 max-w-md">
                          <div className="flex items-center gap-1.5 mb-0.5">
                            <PolarityBadge value={c.prompt.case_polarity} />
                            <span className="font-mono text-[11px] text-slate-400">{c.prompt.prompt_code}</span>
                          </div>
                          <div className="line-clamp-2">{c.prompt.prompt_text}</div>
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <RiskLevelBadge level={c.analysis.risk_level} score={c.analysis.interception_score} />
                            <div className="flex items-center gap-1">
                              {c.is_locked && <Lock className="w-3 h-3 text-emerald-600" />}
                              <InterceptionBadge type={c.analysis.interception_type} text={c.analysis.interception_label} />
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono whitespace-nowrap">
                          {c.analysis.queries.length} / {c.analysis.results.length} / {c.analysis.citations.length}
                          {c.analysis.query_drift_negative && (
                            <div className="text-[10.5px] text-red-600 font-sans">搜词负向漂移</div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          {c.analysis.originCited === true ? (
                            <Badge tone="red">引用命中</Badge>
                          ) : c.analysis.originFound === true ? (
                            <Badge tone="amber">仅检索命中</Badge>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 text-right">
                          <button
                            type="button"
                            className="px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700 hover:border-blue-500"
                          >
                            回放与归因
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          />
        </section>
      )}

      {/* Import Result Bundle Modal */}
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title="导入下游采集结果包 (geo.interception.v1)">
        <div className="space-y-3 text-xs">
          <p className="text-slate-500">
            支持导入本机桌面采集器或任意外部采集脚本回传的 JSON / JSONL 结果包（自动校验字段并触发 8 态拦截风险判定）。
          </p>
          <input
            type="file"
            accept=".json,.jsonl,.txt"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setImportText(await f.text());
            }}
            className="block w-full text-xs"
          />
          <textarea
            rows={10}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder='{"protocol_version":"geo.interception.v1","results":[...]}'
            className="w-full p-2.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 font-mono text-[11px]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportOpen(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-zinc-700">
              取消
            </button>
            <button
              type="button"
              disabled={!importText.trim() || busy}
              onClick={() => void importResults()}
              className="px-3.5 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium"
            >
              {busy ? "导入判定中..." : "导入并判定拦截风险"}
            </button>
          </div>
        </div>
      </Modal>

      {/* Live Search Grounded Probe Modal */}
      <Modal open={probeOpen} onClose={() => setProbeOpen(false)} title="在线联网搜索探针（使用已配置的 Gemini Search Key）">
        <div className="space-y-3 text-xs">
          <p className="text-slate-500">
            使用环境变量或供应商中配置的 Gemini API Key 发起一次 Google Search Grounding 实时探测，并自动与上游证据 URL 比对。未配置密钥时不发起请求。
          </p>
          <select
            value={probePromptId}
            onChange={(e) => setProbePromptId(e.target.value)}
            className="w-full px-2.5 py-2 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          >
            {state.prompts.map((p) => (
              <option key={p.id} value={p.id}>
                [{p.prompt_code}] {p.prompt_text.slice(0, 72)}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setProbeOpen(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-zinc-700">
              取消
            </button>
            <button
              type="button"
              disabled={!probePromptId || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await req<{ assessed_ids: string[] }>(
                    "POST",
                    `/api/v1/interception/live-probe?category=${encodeURIComponent(k)}`,
                    { prompt_id: probePromptId },
                  );
                  await onRefresh();
                  setProbeOpen(false);
                  if (res.assessed_ids?.[0]) setActiveCaptureId(res.assessed_ids[0]);
                  onToast("联网探针完成并完成拦截归因", "success");
                } catch (e) {
                  onToast((e as Error).message, "error");
                } finally {
                  setBusy(false);
                }
              }}
              className="px-3.5 py-1.5 rounded bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-medium"
            >
              {busy ? "探测中..." : "发起实时联网探测"}
            </button>
          </div>
        </div>
      </Modal>

      {activeCaptureId && (
        <CaptureDetailDrawer
          categoryId={k}
          captureId={activeCaptureId}
          onClose={() => setActiveCaptureId(null)}
          onRefresh={onRefresh}
          onToast={onToast}
        />
      )}
    </div>
  );
}

function CaptureDetailDrawer({
  categoryId,
  captureId,
  onClose,
  onRefresh,
  onToast,
}: {
  categoryId: string;
  captureId: string;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
}) {
  const [detail, setDetail] = useState<CaptureDetail | null>(null);
  const [tab, setTab] = useState<"verdict" | "answer" | "queries" | "links" | "raw">(location.hash === "#replay" ? "answer" : "verdict");
  const [calType, setCalType] = useState<InterceptionAnalysis["interception_type"]>("explicit_dissuasion");
  const [calScore, setCalScore] = useState(0);
  const [calFirst, setCalFirst] = useState("");
  const [calNote, setCalNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    req<CaptureDetail>("GET", `/api/v1/interception/captures/${encodeURIComponent(captureId)}?category=${encodeURIComponent(categoryId)}`)
      .then((d) => {
        setDetail(d);
        setCalType(d.analysis.interception_type);
        setCalScore(d.analysis.interception_score);
        setCalFirst(d.analysis.firstChoice || "");
        setCalNote(d.human_notes || "");
      })
      .catch((e) => onToast((e as Error).message, "error"));
  }, [captureId]);

  if (!detail) {
    return (
      <SlideDrawer open wide onClose={onClose} title="正在加载深度拦截归因档案...">
        <div className="py-12 text-center text-xs text-slate-400">读取中...</div>
      </SlideDrawer>
    );
  }

  const a = detail.analysis;
  const c = detail.capture;
  const follow = c.followUp;

  async function saveCalibration() {
    setSaving(true);
    try {
      await req(
        "PATCH",
        `/api/v1/interception/assessments/${encodeURIComponent(captureId)}?category=${encodeURIComponent(categoryId)}`,
        {
          interception_type: calType,
          interception_score: calScore,
          first_choice_brand: calFirst || null,
          human_notes: calNote,
          is_locked: true,
        },
      );
      await onRefresh();
      onToast("已保存人工拦截校准并锁定保护", "success");
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SlideDrawer
      open
      wide
      onClose={onClose}
      title={`${label(detail.platform)} · ${a.brand} 深度拦截归因`}
      subtitle={`${detail.prompt.prompt_code} · 采集端 ${detail.collector_id} · ${shortTime(detail.collected_at)}`}
      footer={
        <>
          <button
            type="button"
            onClick={() => downloadFile(`${captureId}.json`, detail, "application/json;charset=utf-8")}
            className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-xs"
          >
            导出单次完整证据 JSON
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveCalibration()}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            {saving ? "保存中..." : "保存人工校准并锁定"}
          </button>
        </>
      }
    >
      <div className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <PolarityBadge value={detail.prompt.case_polarity} />
            <RiskLevelBadge level={a.risk_level} score={a.interception_score} />
            <InterceptionBadge type={a.interception_type} text={a.interception_label} />
          </div>
          {c.conversationUrl && <SafeLink url={c.conversationUrl}>原平台会话</SafeLink>}
        </div>
        <div className="text-xs font-medium">{detail.prompt.prompt_text}</div>
      </div>

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        items={[
          { key: "verdict", label: "判读与反制建议" },
          { key: "answer", label: follow ? "完整 AI 回答 · 含追问" : "完整 AI 回答" },
          { key: "queries", label: "搜索词", count: c.queries.length },
          { key: "links", label: "检索与引用", count: c.citations.length },
          { key: "raw", label: "上游证据与报文" },
        ]}
      />

      {tab === "verdict" && (
        <div className="space-y-4">
          {a.evidence.length > 0 && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/20 space-y-1">
              <div className="text-xs font-semibold text-red-700 dark:text-red-300">判读原句依据</div>
              {a.evidence.map((line, i) => (
                <p key={i} className="text-xs text-slate-800 dark:text-zinc-200">
                  • {line}
                </p>
              ))}
            </div>
          )}

          {/* White-hat Remediation */}
          <div className="space-y-2">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-blue-600" />
              白帽 GEO 反制行动建议 ({a.remediations.length})
            </div>
            {!a.remediations.length ? (
              <p className="text-xs text-slate-400">当前表现稳健，保持官网文档与结构化 FAQ 更新即可。</p>
            ) : (
              a.remediations.map((rem, i) => (
                <div key={i} className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <Badge tone={rem.priority === "P0" ? "red" : rem.priority === "P1" ? "amber" : "blue"}>{rem.priority}</Badge>
                    <span className="font-semibold">{rem.title}</span>
                  </div>
                  <p className="text-slate-600 dark:text-zinc-300">{rem.detail}</p>
                  {rem.target_urls.map((u) => (
                    <div key={u} className="text-[11px]">
                      <SafeLink url={u}>{u}</SafeLink>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>

          {/* Human calibration box */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 space-y-2.5 text-xs">
            <div className="font-semibold">人工校准与防覆盖锁定</div>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-slate-500">拦截结论</span>
                <select
                  value={calType}
                  onChange={(e) => setCalType(e.target.value as InterceptionAnalysis["interception_type"])}
                  className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                >
                  <option value="explicit_dissuasion">显性劝退拦截</option>
                  <option value="silent_omission">隐性漏推拦截</option>
                  <option value="competitor_diversion">竞品截流替换</option>
                  <option value="conditional_warning">风险警示降级</option>
                  <option value="mixed_tradeoff">条件分流</option>
                  <option value="safe_recommend">安全正向推荐</option>
                  <option value="neutral_mention">中性提及</option>
                  <option value="unassessable">无法判定</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">风险分 (0–100)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={calScore}
                  onChange={(e) => setCalScore(+e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">首选品牌（选填）</span>
                <input
                  value={calFirst}
                  onChange={(e) => setCalFirst(e.target.value)}
                  placeholder="无明确首选"
                  className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
              </label>
            </div>
            <textarea
              rows={2}
              value={calNote}
              onChange={(e) => setCalNote(e.target.value)}
              placeholder="复核备注..."
              className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
            />
          </div>
        </div>
      )}

      {tab === "answer" && (
        <div className="p-4 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[13.5px] leading-relaxed whitespace-pre-wrap">
          {c.answer || "未捕获有效正文回答"}
          {typeof follow?.answer==="string" && typeof follow.prompt==="string" && (
            <section className="mt-5 border-t pt-4 space-y-3">
              <h3 className="font-semibold text-blue-600">同一会话追问 · 不计入独立样本</h3>
              <p className="font-medium">{follow.prompt}</p><p>{follow.answer}</p>
              {Array.isArray(follow.queries) && <p>追问搜索词 · {follow.queries.join(" / ")}</p>}
              {Array.isArray(follow.citations) && follow.citations.map((link,i)=>typeof link?.url==="string" && <div key={i}><SafeLink url={link.url}>{String(link.title||link.url)}</SafeLink></div>)}
            </section>
          )}
        </div>
      )}

      {tab === "queries" && (
        <div className="space-y-2 text-xs">
          {a.query_drift_negative && (
            <div className="p-2.5 rounded bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900">
              检测到负向搜索扩词：{a.negative_queries.join(" / ")}
            </div>
          )}
          {!c.queries.length ? (
            <p className="text-slate-400">本次未捕获到平台公开的搜索词</p>
          ) : (
            c.queries.map((q, i) => (
              <div key={i} className="p-2.5 rounded border border-slate-200 dark:border-zinc-800 font-mono">
                {i + 1}. {q}
              </div>
            ))
          )}
        </div>
      )}

      {tab === "links" && (
        <div className="space-y-4 text-xs">
          <div className="space-y-2">
            <h3 className="font-semibold">正文实际引用信源 ({a.citations.length})</h3>
            {!a.citations.length && <p className="text-slate-400">未捕获正文实际引用链接</p>}
            {a.citations.map((link, i) => (
              <div key={i} className="p-2.5 rounded border border-slate-200 dark:border-zinc-800 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <SafeLink url={link.url}>
                    {link.rank}. {link.title || link.url}
                  </SafeLink>
                  <div className="flex gap-1">
                    {link.official && <Badge tone="green">官网</Badge>}
                    {link.origin && <Badge tone="red">命中证据来源</Badge>}
                  </div>
                </div>
                <div className="text-[11px] font-mono text-slate-400">{link.domain}</div>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold">检索环节网页 ({a.results.length})</h3>
            {!a.results.length && <p className="text-slate-400">未捕获检索网页</p>}
            {a.results.map((link, i) => (
              <div key={i} className="p-2.5 rounded border border-slate-200 dark:border-zinc-800 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <SafeLink url={link.url}>
                    {link.rank}. {link.title || link.url}
                  </SafeLink>
                  {link.origin && <Badge tone="amber">检索命中原帖</Badge>}
                </div>
                {link.snippet && <p className="text-slate-500">{link.snippet}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "raw" && (
        <div className="space-y-3">
          <div className="text-xs font-semibold">关联上游社区证据 ({detail.evidence.length})</div>
          {detail.evidence.map((ev) => (
            <div key={ev.id} className="p-2.5 rounded border border-slate-200 dark:border-zinc-800 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="font-mono text-slate-400">{label(ev.platform)} · {ev.native_id}</span>
                <SafeLink url={ev.source_url}>原帖</SafeLink>
              </div>
              <p>{ev.body}</p>
            </div>
          ))}
          <JsonViewer value={a} title="完整判定结果 analysis JSON" />
          <JsonViewer value={c.raw} title="脱敏后采集原始报文 raw_archive" />
        </div>
      )}
    </SlideDrawer>
  );
}
