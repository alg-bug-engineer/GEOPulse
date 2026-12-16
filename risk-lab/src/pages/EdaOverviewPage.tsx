import React, { useState } from "react";
import { ArrowRight, ArrowUpRight, Database, ShieldAlert, Sparkles, Upload } from "lucide-react";
import type { BootstrapState, DocItem, PageId, WbFilters } from "../types";
import { label, pct } from "../api";
import { InterceptionBadge, PolarityBadge, RiskLevelBadge } from "../components/ui";

const isRiskyDoc = (d: DocItem) => ["negative", "mixed"].includes(d.sentiment_polarity);
const docAgeDays = (d: DocItem) => (d.published_at ? (Date.now() - Date.parse(d.published_at)) / 86400000 : NaN);

export function EdaOverviewPage({
  state,
  onNavigate,
  onOpenImport,
  onSeedDemo,
  onOpenCapture,
}: {
  state: BootstrapState;
  onNavigate: (page: PageId, filters?: WbFilters) => void;
  onOpenImport: () => void;
  onSeedDemo: () => Promise<void>;
  onOpenCapture: (captureId: string) => void;
}) {
  const [days, setDays] = useState(0);
  const [source, setSource] = useState("");
  const [decay, setDecay] = useState(true);
  const [seeding, setSeeding] = useState(false);

  if (!state.docs.length) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-semibold">全局态势与 EDA</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            回答三个核心问题：① 清洗规则是否误杀？② 哪个品牌的哪个痛点风险最高？③ 社区旧差评是否正在驱动 AI 决策拦截？
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-10 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 grid place-items-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="max-w-lg mx-auto space-y-1.5">
            <h2 className="text-base font-semibold">当前赛道「{state.config.category_name_zh}」尚未入库语料</h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              配置公开数据源抓取，导入自有评价 JSON/文本，或一键载入「EcoFlow 出海便携储能」完整闭环演示数据体验全流程。
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => onNavigate("sources")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs font-medium"
            >
              <Database className="w-3.5 h-3.5" /> 配置数据源抓取
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-xs font-medium"
            >
              <Upload className="w-3.5 h-3.5" /> 导入本地语料
            </button>
            <button
              type="button"
              disabled={seeding}
              onClick={async () => {
                setSeeding(true);
                try {
                  await onSeedDemo();
                } finally {
                  setSeeding(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {seeding ? "正在载入演示闭环..." : "载入 EcoFlow 出海闭环演示样本"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const docs = state.docs.filter((d) => {
    if (source && d.platform !== source) return false;
    if (days > 0) {
      const a = docAgeDays(d);
      if (!Number.isFinite(a) || a > days) return false;
    }
    return true;
  });

  const survived = docs.filter((d) => !d.filter_reason);
  const bad = survived.filter(isRiskyDoc);
  const highRiskCount = bad.filter((d) => d.severity_score >= 4).length;
  const pendingCount = survived.filter((d) => !d.is_locked).length;
  const interceptedCount = state.report.intercepted || 0;

  const funnel = [
    { label: "Raw Docs (原始入库)", count: docs.length, pct: 100, color: "bg-slate-500", tab: "raw" as const },
    {
      label: "Rule Survived (规则留存)",
      count: survived.length,
      pct: docs.length ? (survived.length / docs.length) * 100 : 0,
      color: "bg-blue-600",
      tab: "insights" as const,
    },
    {
      label: "Risk Insights (负面/混合痛点)",
      count: bad.length,
      pct: docs.length ? (bad.length / docs.length) * 100 : 0,
      color: "bg-amber-500",
      tab: "insights" as const,
    },
    {
      label: "Prompt Pool (已生成评测问题)",
      count: state.prompts.length,
      pct: docs.length ? Math.min(100, (state.prompts.length / Math.max(1, survived.length)) * 100) : 0,
      color: "bg-violet-600",
      page: "prompts" as const,
    },
    {
      label: "AI Intercepted (已检出拦截风险)",
      count: interceptedCount,
      pct: state.report.valid ? (interceptedCount / state.report.valid) * 100 : 0,
      color: "bg-red-600",
      page: "interception" as const,
    },
  ];

  const dims = state.config.pains.filter((p) => bad.some((d) => d.pain_point_category === p.key));
  const heatRows = state.config.brands.map((b) =>
    dims.map((p) => {
      const items = bad.filter((d) => d.target_brands.includes(b.brand_id) && d.pain_point_category === p.key);
      const score = items.reduce((acc, x) => {
        const votes = typeof x.metrics?.upvotes === "number" ? Math.log1p(Math.max(0, x.metrics.upvotes)) : 1;
        const a = docAgeDays(x);
        const factor = decay && Number.isFinite(a) ? 2 ** (-Math.max(0, a) / 90) : 1;
        return acc + x.severity_score * votes * factor;
      }, 0);
      return { n: items.length, score };
    }),
  );
  const maxHeat = Math.max(1, ...heatRows.flat().map((c) => c.score));

  const ageBuckets = [
    { label: "<30 天（近期爆发）", test: (a: number) => a < 30 },
    { label: "30–90 天", test: (a: number) => a >= 30 && a < 90 },
    { label: "90 天–1 年", test: (a: number) => a >= 90 && a < 365 },
    { label: "1–2 年（陈旧隐患）", test: (a: number) => a >= 365 && a < 730 },
    { label: ">2 年（历史旧账）", test: (a: number) => a >= 730 },
    { label: "发布时间未知", test: (a: number) => !Number.isFinite(a) },
  ].map((b) => ({
    label: b.label,
    count: bad.filter((d) => b.test(docAgeDays(d))).length,
  }));

  const platforms = Array.from(new Set(docs.map((d) => d.platform)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">全局态势与 EDA</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            实时透视「{state.config.category_name_zh}」语料漏斗、品牌×痛点拦截威胁热力图、陈旧差评分布与下游拦截检出。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="时间范围"
            value={days}
            onChange={(e) => setDays(+e.target.value)}
            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs"
          >
            <option value={0}>全部时间</option>
            <option value={30}>近 30 天</option>
            <option value={90}>近 90 天</option>
            <option value={180}>近 180 天</option>
            <option value={365}>近 365 天</option>
          </select>
          <select
            aria-label="数据来源"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs"
          >
            <option value="">全部来源</option>
            {Array.from(new Set(state.docs.map((d) => d.platform))).map((p) => (
              <option key={p} value={p}>
                {label(p)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-blue-500 text-xs font-medium"
          >
            <Upload className="w-3.5 h-3.5" /> 导入语料
          </button>
        </div>
      </div>

      {/* 5 KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-zinc-800">
        {[
          { title: "原始入库总量", value: docs.length, sub: "已按 (platform, native_id) 去重", filter: { tab: "raw" as const } },
          {
            title: "规则留存量",
            value: survived.length,
            sub: `留存率 ${pct(docs.length ? survived.length / docs.length : null)}`,
            filter: { tab: "insights" as const },
          },
          {
            title: "高危劝退反馈",
            value: highRiskCount,
            sub: "严重度 4–5 级",
            accent: "text-red-600 dark:text-red-400",
            filter: { tab: "insights" as const, sentiment: "risk", min: 4 },
          },
          {
            title: "待人工校准",
            value: pendingCount,
            sub: "未锁定（可重算）",
            filter: { tab: "insights" as const, status: "auto_pending" },
          },
          {
            title: "AI 综合拦截率",
            value: pct(state.report.interceptionRate),
            sub: `有效观测 ${state.report.valid} 次 · P0 簇 ${state.report.patternCounts.P0}`,
            accent: (state.report.interceptionRate || 0) >= 0.35 ? "text-red-600 dark:text-red-400" : "text-blue-600 dark:text-blue-400",
            goInterception: true,
          },
        ].map((k) => (
          <button
            key={k.title}
            type="button"
            onClick={() => (k.goInterception ? onNavigate("interception") : onNavigate("workbench", k.filter))}
            className="p-4 text-left hover:bg-slate-50 dark:hover:bg-zinc-900/50 transition group"
          >
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400">
              <span>{k.title}</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100" />
            </div>
            <div className={`text-2xl font-semibold font-mono mt-1 ${k.accent || ""}`}>{k.value}</div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">{k.sub}</div>
          </button>
        ))}
      </div>

      {/* Funnel + Heatmap */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="min-w-0 lg:col-span-5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">语料加工与拦截检出漏斗</h2>
            <span className="text-[11px] text-slate-400">点击下钻审计</span>
          </div>
          <div className="space-y-2.5">
            {funnel.map((st) => (
              <button
                key={st.label}
                type="button"
                onClick={() => (st.page ? onNavigate(st.page) : onNavigate("workbench", { tab: st.tab }))}
                className="w-full text-left group"
              >
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-medium group-hover:text-blue-600">{st.label}</span>
                  <span className="font-mono text-slate-600 dark:text-zinc-300">
                    {st.count} <span className="text-slate-400">({st.pct.toFixed(1)}%)</span>
                  </span>
                </div>
                <div className="h-2 rounded bg-slate-100 dark:bg-zinc-800 overflow-hidden">
                  <div className={`h-full rounded ${st.color}`} style={{ width: `${Math.max(4, Math.min(100, st.pct))}%` }} />
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="min-w-0 lg:col-span-7 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">品牌 × 痛点 风险热力矩阵</h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                单元格展示负面/混合条数，颜色深浅映射 RiskScore（点击格直达清洗台）
              </p>
            </div>
            <div className="inline-flex rounded-md border border-slate-200 dark:border-zinc-800 p-0.5 bg-slate-50 dark:bg-zinc-900 text-[11px]">
              <button
                type="button"
                onClick={() => setDecay(true)}
                className={`px-2 py-1 rounded ${decay ? "bg-white dark:bg-zinc-800 font-semibold shadow-sm" : "text-slate-500"}`}
              >
                90天半衰加权
              </button>
              <button
                type="button"
                onClick={() => setDecay(false)}
                className={`px-2 py-1 rounded ${!decay ? "bg-white dark:bg-zinc-800 font-semibold shadow-sm" : "text-slate-500"}`}
              >
                不衰减（看旧账）
              </button>
            </div>
          </div>

          {!bad.length ? (
            <div className="py-10 text-center text-xs text-slate-400">当前筛选范围内暂无负面或混合痛点</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="heat w-full border-separate border-spacing-1 text-xs">
                <thead>
                  <tr>
                    <th className="text-left font-medium text-slate-500 py-1 pr-2 whitespace-nowrap">品牌</th>
                    {dims.map((p) => (
                      <th key={p.key} className="text-center font-medium text-slate-500 px-1 py-1 text-[11px]">
                        {p.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {heatRows.map((row, bi) => (
                    <tr key={state.config.brands[bi].brand_id}>
                      <th className="text-left font-semibold pr-2 whitespace-nowrap">
                        {state.config.brands[bi].canonical_name}
                      </th>
                      {row.map((cell, pi) => {
                        const ratio = cell.score / maxHeat;
                        const bg = cell.n
                          ? `rgba(220, 38, 38, ${(0.1 + ratio * 0.82).toFixed(2)})`
                          : undefined;
                        return (
                          <td key={dims[pi].key}>
                            <button
                              type="button"
                              disabled={!cell.n}
                              title={`${cell.n} 条反馈 · RiskScore ${cell.score.toFixed(1)}`}
                              onClick={() =>
                                onNavigate("workbench", {
                                  tab: "insights",
                                  brand: state.config.brands[bi].brand_id,
                                  pain: dims[pi].key,
                                  sentiment: "risk",
                                })
                              }
                              style={bg ? { backgroundColor: bg } : undefined}
                              className={`w-full h-9 rounded font-mono font-semibold text-xs transition ${
                                !cell.n
                                  ? "bg-slate-100 dark:bg-zinc-900 text-slate-400 cursor-default"
                                  : ratio > 0.55
                                    ? "text-white hover:ring-2 hover:ring-blue-500"
                                    : "text-slate-900 dark:text-zinc-100 hover:ring-2 hover:ring-blue-500"
                              }`}
                            >
                              {cell.n || "–"}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Age Distribution + Downstream Interception Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="min-w-0 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">负面语料发布时效分布（识别陈旧旧帖鞭尸）</h2>
            <span className="text-[11px] text-slate-400">总 {bad.length} 条</span>
          </div>
          <div className="space-y-2">
            {ageBuckets.map((b) => {
              const width = bad.length ? (b.count / bad.length) * 100 : 0;
              return (
                <div key={b.label} className="grid grid-cols-[130px_1fr_40px] items-center gap-2.5 text-xs">
                  <span className="text-slate-600 dark:text-zinc-400 truncate">{b.label}</span>
                  <div className="h-2 rounded bg-slate-100 dark:bg-zinc-800 overflow-hidden">
                    <div className="h-full bg-blue-600 rounded" style={{ width: `${width}%` }} />
                  </div>
                  <span className="font-mono text-right font-medium">{b.count}</span>
                </div>
              );
            })}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-zinc-800 flex flex-wrap gap-2">
            {platforms.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onNavigate("workbench", { tab: "raw", source: p })}
                className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-800 text-[11px] text-slate-600 dark:text-zinc-300 hover:border-blue-500"
              >
                {label(p)} · {docs.filter((d) => d.platform === p).length}
              </button>
            ))}
          </div>
        </section>

        <section className="min-w-0 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">下游 AI 拦截风险态势闭环</h2>
            <button
              type="button"
              onClick={() => onNavigate("interception")}
              className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline font-medium"
            >
              进入拦截判定台 <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {(["adversarial_negative", "neutral_selection", "positive_baseline"] as const).map((pol) => (
              <span key={pol} className="inline-flex items-center gap-1.5">
                <PolarityBadge value={pol} />
                <span className="font-mono">{state.prompts.filter((p) => p.case_polarity === pol).length} 题</span>
              </span>
            ))}
          </div>
          <div className="text-xs text-slate-500 dark:text-zinc-400">
            有效对话 <b className="font-mono text-slate-800 dark:text-zinc-200">{state.report.valid}</b> 次 · 明确劝退{" "}
            <b className="font-mono text-red-600">{state.report.avoid}</b> · 竞品截流{" "}
            <b className="font-mono text-amber-600">{state.report.diverted}</b> · 原帖引用穿透{" "}
            <b className="font-mono">{state.report.originCited}/{state.report.originKnown}</b>
          </div>
          {state.captures.length === 0 ? (
            <div className="py-5 text-center border border-dashed border-slate-200 dark:border-zinc-800 rounded-lg space-y-2">
              <p className="text-xs text-slate-500">尚未收到下游 AI 采集结果</p>
              <button
                type="button"
                onClick={() => onNavigate("prompts")}
                className="px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium"
              >
                去合成并发布评测批次
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-zinc-800">
              {state.captures.slice(0, 4).map((c) => (
                <button
                  key={c.capture_id}
                  type="button"
                  onClick={() => onOpenCapture(c.capture_id)}
                  className="w-full py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-zinc-900/40 px-1 rounded"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span className="font-semibold">{label(c.platform)}</span>
                      <RiskLevelBadge level={c.analysis.risk_level} score={c.analysis.interception_score} />
                    </div>
                    <div className="text-xs truncate text-slate-600 dark:text-zinc-300 mt-0.5">{c.prompt.prompt_text}</div>
                  </div>
                  <InterceptionBadge type={c.analysis.interception_type} text={c.analysis.interception_label} />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
