import React, { useEffect, useState } from "react";
import { Lock, Search, Sparkles, Upload } from "lucide-react";
import type { BootstrapState, DocItem, WbFilters } from "../types";
import { label, req, timeFmt } from "../api";
import { Badge, JsonViewer, Pager, SafeLink, SegmentedTabs, SentimentBadge, SlideDrawer } from "../components/ui";

export function WorkbenchPage({
  state,
  filters,
  setFilters,
  onRefresh,
  onToast,
  onOpenImport,
  onRequestBatchLlm,
  onSendToStudio,
}: {
  state: BootstrapState;
  filters: WbFilters;
  setFilters: (f: WbFilters) => void;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
  onOpenImport: () => void;
  onRequestBatchLlm: (ids: string[]) => Promise<void>;
  onSendToStudio: (brand: string, pain: string, docIds: string[]) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [drawerIds, setDrawerIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  const tab = filters.tab || "insights";
  const rows = state.docs.filter((d) => {
    if (tab === "insights" && d.filter_reason) return false;
    if (tab === "recycle" && !d.filter_reason) return false;
    if (filters.brand && !d.target_brands.includes(filters.brand)) return false;
    if (filters.pain && d.pain_point_category !== filters.pain) return false;
    if (filters.source && d.platform !== filters.source) return false;
    if (filters.sentiment) {
      if (filters.sentiment === "risk") {
        if (!["negative", "mixed"].includes(d.sentiment_polarity)) return false;
      } else if (d.sentiment_polarity !== filters.sentiment) {
        return false;
      }
    }
    if (filters.min && d.severity_score < filters.min) return false;
    if (filters.sarcasm && !d.is_sarcasm) return false;
    if (filters.status && d.review_status !== filters.status) return false;
    if (filters.query) {
      const hay = [d.title, d.body, d.specific_issue_zh, d.native_id, d.evidence_quote].join(" ").toLowerCase();
      if (!hay.includes(filters.query.toLowerCase())) return false;
    }
    return true;
  });

  const rowIds = rows.map((r) => r.id);
  const checked = selected.filter((id) => rowIds.includes(id));

  const brandName = (id: string) => state.config.brands.find((b) => b.brand_id === id)?.canonical_name || id || "未归属";
  const painName = (k: string) => state.config.pains.find((p) => p.key === k)?.label || k;

  async function batchAction(action: string) {
    const res = await req<{ changed: number; locked: number }>(
      "POST",
      `/api/v1/corpus/review?category=${encodeURIComponent(state.config.category_id)}`,
      { action, ids: checked },
    );
    setSelected([]);
    await onRefresh();
    onToast(`已处理 ${res.changed} 条，跳过锁定 ${res.locked} 条`, "success");
  }

  const activeDoc = activeId ? state.docs.find((d) => d.id === activeId) || null : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">语料清洗与校准工作台</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            三视图可审计血缘：校准池 / 原始库 / 规则回收站。已人工锁定的判断受保护，重跑规则或模型不会覆盖。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void onRequestBatchLlm(checked)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium"
          >
            <Sparkles className="w-3.5 h-3.5" /> 批量 LLM 打标
          </button>
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-blue-500 text-xs font-medium"
          >
            <Upload className="w-3.5 h-3.5" /> 导入语料
          </button>
        </div>
      </div>

      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedTabs
            value={tab}
            onChange={(next) => {
              setFilters({ ...filters, tab: next });
              setSelected([]);
            }}
            items={[
              { key: "insights", label: "打标校准池", count: state.docs.filter((d) => !d.filter_reason).length },
              { key: "raw", label: "原始语料库", count: state.docs.length },
              { key: "recycle", label: "规则回收站", count: state.docs.filter((d) => !!d.filter_reason).length },
            ]}
          />
          <span className="text-xs text-slate-500 font-mono">当前筛选 {rows.length} 条</span>
        </div>

        {/* Multi-dimensional Filters */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <input
              value={filters.query || ""}
              onChange={(e) => setFilters({ ...filters, query: e.target.value })}
              placeholder="搜索正文、摘要或原生 ID..."
              className="w-full pl-8 pr-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900"
            />
          </div>
          <select
            aria-label="筛选品牌"
            value={filters.brand || ""}
            onChange={(e) => setFilters({ ...filters, brand: e.target.value })}
            className="px-2 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
          >
            <option value="">全部品牌</option>
            {state.config.brands.map((b) => (
              <option key={b.brand_id} value={b.brand_id}>
                {b.canonical_name}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选痛点"
            value={filters.pain || ""}
            onChange={(e) => setFilters({ ...filters, pain: e.target.value })}
            className="px-2 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
          >
            <option value="">全部痛点</option>
            {state.config.pains.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选来源"
            value={filters.source || ""}
            onChange={(e) => setFilters({ ...filters, source: e.target.value })}
            className="px-2 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
          >
            <option value="">全部来源</option>
            {Array.from(new Set(state.docs.map((d) => d.platform))).map((p) => (
              <option key={p} value={p}>
                {label(p)}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选情感"
            value={filters.sentiment || ""}
            onChange={(e) => setFilters({ ...filters, sentiment: e.target.value })}
            className="px-2 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
          >
            <option value="">全部情感</option>
            <option value="risk">负面与混合</option>
            <option value="negative">负面</option>
            <option value="mixed">混合</option>
            <option value="neutral">中性</option>
            <option value="positive">正面</option>
          </select>
          <select
            aria-label="筛选严重度"
            value={filters.min || ""}
            onChange={(e) => setFilters({ ...filters, min: Number(e.target.value) || undefined })}
            className="px-2 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
          >
            <option value="">严重度不限</option>
            {[2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                ≥ S{n}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选复核状态"
            value={filters.status || ""}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
            className="px-2 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
          >
            <option value="">复核状态</option>
            <option value="auto_pending">待复核</option>
            <option value="human_verified">已确认</option>
            <option value="human_edited">已修正</option>
            <option value="rejected">已废弃</option>
          </select>
          <label className="inline-flex items-center gap-1 cursor-pointer select-none px-1.5">
            <input
              type="checkbox"
              checked={!!filters.sarcasm}
              onChange={(e) => setFilters({ ...filters, sarcasm: e.target.checked })}
            />
            反讽
          </label>
          <button
            type="button"
            onClick={() => setFilters({ tab })}
            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 hover:border-blue-500 text-slate-600 dark:text-zinc-300"
          >
            清空筛选
          </button>
        </div>

        {/* Floating Batch Action Bar */}
        {checked.length > 0 && (
          <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-blue-800 dark:text-blue-200 mr-1">已勾选 {checked.length} 条</span>
            <button type="button" onClick={() => void batchAction("verify")} className="px-2.5 py-1 rounded bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 hover:border-emerald-500">
              批量确认锁定
            </button>
            <button type="button" onClick={() => void batchAction("discard")} className="px-2.5 py-1 rounded bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 hover:border-red-500">
              批量废弃
            </button>
            <button type="button" onClick={() => void batchAction("restore")} className="px-2.5 py-1 rounded bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 hover:border-blue-500">
              捞回待审
            </button>
            <button type="button" onClick={() => void batchAction("replay_rules")} className="px-2.5 py-1 rounded bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 hover:border-blue-500">
              重跑清洗规则
            </button>
            <button
              type="button"
              onClick={() => void onRequestBatchLlm(checked)}
              className="px-2.5 py-1 rounded bg-violet-600 text-white font-medium"
            >
              ✨ LLM 重跑打标
            </button>
            <button
              type="button"
              onClick={() => {
                const picked = state.docs.filter((d) => checked.includes(d.id) && !d.filter_reason);
                const brands = new Set(picked.map((d) => d.target_brands[0]).filter(Boolean));
                const pains = new Set(picked.map((d) => d.pain_point_category).filter(Boolean));
                if (picked.length === 0 || brands.size !== 1 || pains.size !== 1) {
                  return onToast("请选择同品牌、同痛点的有效语料送入合成室", "error");
                }
                onSendToStudio([...brands][0], [...pains][0], picked.map((d) => d.id));
              }}
              className="px-2.5 py-1 rounded bg-blue-600 text-white font-medium"
            >
              ➡️ 送入 Prompt 合成室
            </button>
          </div>
        )}

        {/* Table */}
        <Pager
          rows={rows}
          render={(slice) => (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-2.5 w-8">
                      <input
                        type="checkbox"
                        aria-label="选择本页"
                        checked={slice.length > 0 && slice.every((d) => checked.includes(d.id))}
                        onChange={(e) => setSelected(e.target.checked ? slice.map((d) => d.id) : [])}
                      />
                    </th>
                    <th className="py-2.5 px-2.5">品牌 / 来源</th>
                    <th className="py-2.5 px-2.5">用户原话 / 摘要</th>
                    <th className="py-2.5 px-2.5">痛点维度</th>
                    <th className="py-2.5 px-2.5">极性 / 严重度</th>
                    <th className="py-2.5 px-2.5">状态 / 过滤原因</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                  {slice.map((d) => (
                    <tr
                      key={d.id}
                      onClick={() => {
                        setDrawerIds(rowIds);
                        setActiveId(d.id);
                      }}
                      className="hover:bg-slate-50 dark:hover:bg-zinc-900/50 cursor-pointer"
                    >
                      <td className="py-2.5 px-2.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={checked.includes(d.id)}
                          onChange={(e) =>
                            setSelected(e.target.checked ? [...checked, d.id] : checked.filter((id) => id !== d.id))
                          }
                        />
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <div className="font-semibold">{brandName(d.target_brands[0])}</div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {label(d.platform)} · {d.published_at?.slice(0, 10) || "无日期"}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 max-w-md">
                        <div className="line-clamp-2 text-slate-800 dark:text-zinc-200">
                          {tab === "raw" ? d.body : d.evidence_quote || d.title || d.body}
                        </div>
                        {d.inherited_from_parent && d.parent_context?.title && (
                          <div className="text-[11px] text-blue-600 dark:text-blue-400 truncate mt-0.5">
                            ↳ 继承父帖：{d.parent_context.title}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <Badge tone="slate">{painName(d.pain_point_category)}</Badge>
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <SentimentBadge value={d.sentiment_polarity} />
                          <span className="font-mono font-semibold">S{d.severity_score}</span>
                          {d.is_sarcasm && <Badge tone="amber">反讽</Badge>}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {d.is_locked && <Lock className="w-3.5 h-3.5 text-emerald-600" />}
                          {d.filter_reason ? (
                            <Badge tone="red">{label(d.filter_reason)}</Badge>
                          ) : (
                            <Badge tone={d.review_status === "human_verified" ? "green" : "amber"}>
                              {label(d.review_status)}
                            </Badge>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!slice.length && (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        当前筛选条件下无匹配语料
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        />
      </section>

      {activeDoc && (
        <ReviewDrawer
          key={activeDoc.id}
          state={state}
          doc={activeDoc}
          list={drawerIds}
          onMove={(nextId) => setActiveId(nextId)}
          onClose={() => setActiveId(null)}
          onRefresh={onRefresh}
          onToast={onToast}
        />
      )}
    </div>
  );
}

function ReviewDrawer({
  state,
  doc,
  list,
  onMove,
  onClose,
  onRefresh,
  onToast,
}: {
  state: BootstrapState;
  doc: DocItem;
  list: string[];
  onMove: (id: string) => void;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
}) {
  const [draft, setDraft] = useState<DocItem>(doc);
  const [rawJson, setRawJson] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const idx = list.indexOf(doc.id);

  async function save(action: string) {
    setBusy(true);
    try {
      await req(
        "POST",
        `/api/v1/corpus/review?category=${encodeURIComponent(state.config.category_id)}`,
        { action, ids: [doc.id], patch: draft },
      );
      await onRefresh();
      onToast("已更新语料并同步状态", "success");
      if (idx >= 0 && idx + 1 < list.length) onMove(list[idx + 1]);
      else onClose();
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element)?.closest("input,textarea,select")) return;
      if (e.key === "j" && idx + 1 < list.length) onMove(list[idx + 1]);
      if (e.key === "k" && idx > 0) onMove(list[idx - 1]);
      if (e.key === "a") void save("verify");
      if (e.key === "x") void save("discard");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <SlideDrawer
      open
      onClose={onClose}
      title="语料详情与人工校准 (HITL)"
      subtitle={`${label(doc.platform)} · ${doc.native_id} · 快捷键 J/K 切换 · A 确认锁定 · X 废弃`}
      footer={
        <>
          {doc.filter_reason ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save("restore")}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-xs"
            >
              从回收站捞回待审
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save("discard")}
              className="px-3 py-1.5 rounded-md border border-red-200 dark:border-red-900 text-red-600 text-xs"
            >
              废弃 (X)
            </button>
          )}
          {!doc.is_locked && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await req(
                    "POST",
                    `/api/v1/corpus/assist-tag?category=${encodeURIComponent(state.config.category_id)}`,
                    { id: doc.id },
                  );
                  await onRefresh();
                  onToast("LLM 单条打标完成，请复核", "success");
                  onClose();
                } catch (e) {
                  onToast((e as Error).message, "error");
                } finally {
                  setBusy(false);
                }
              }}
              className="px-3 py-1.5 rounded-md bg-violet-600/10 text-violet-700 dark:text-violet-300 text-xs font-medium"
            >
              ✨ 单条 LLM 打标
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void save("verify")}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            保存并锁定 (A)
          </button>
        </>
      }
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={idx <= 0}
            onClick={() => onMove(list[idx - 1])}
            className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 disabled:opacity-40"
          >
            上一条 K
          </button>
          <span className="font-mono text-slate-500">
            {idx + 1} / {list.length}
          </span>
          <button
            type="button"
            disabled={idx + 1 >= list.length}
            onClick={() => onMove(list[idx + 1])}
            className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 disabled:opacity-40"
          >
            下一条 J
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <SafeLink url={doc.source_url}>查看原链</SafeLink>
        </div>
      </div>

      {doc.parent_context?.title && (
        <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs">
          <div className="font-semibold text-blue-800 dark:text-blue-200">父帖上下文（品牌继承来源）</div>
          <div className="text-blue-700 dark:text-blue-300 mt-0.5">{doc.parent_context.title}</div>
        </div>
      )}

      <div className="p-3.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/60 space-y-2">
        {doc.title && <div className="font-semibold text-sm">{doc.title}</div>}
        <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{doc.body}</p>
        <div className="text-[11px] text-slate-500 font-mono flex flex-wrap gap-3 pt-1 border-t border-slate-200 dark:border-zinc-800">
          <span>{timeFmt(doc.published_at)}</span>
          <span>归属方式：{doc.brand_origin}</span>
          <span>命中词：{doc.matched_keywords.join(" / ") || "无"}</span>
          {doc.filter_reason && <span className="text-red-600">过滤原因：{label(doc.filter_reason)}</span>}
        </div>
      </div>

      {rawJson ? (
        <JsonViewer value={rawJson} title="原始未加工 raw_payload JSON" />
      ) : (
        <button
          type="button"
          onClick={async () => {
            const raw = await req(
              "GET",
              `/api/v1/corpus/raw?category=${encodeURIComponent(state.config.category_id)}&id=${encodeURIComponent(doc.id)}`,
            );
            setRawJson(raw);
          }}
          className="px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-800 text-xs text-blue-600 dark:text-blue-400"
        >
          加载完整原始 JSON (raw_payload)
        </button>
      )}

      <div className="grid grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-200 dark:border-zinc-800">
        <label className="space-y-1">
          <span className="text-slate-500">目标品牌</span>
          <select
            value={draft.target_brands[0] || ""}
            onChange={(e) => setDraft({ ...draft, target_brands: e.target.value ? [e.target.value] : [] })}
            className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          >
            <option value="">未归属</option>
            {state.config.brands.map((b) => (
              <option key={b.brand_id} value={b.brand_id}>
                {b.canonical_name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-slate-500">痛点维度</span>
          <select
            value={draft.pain_point_category}
            onChange={(e) => setDraft({ ...draft, pain_point_category: e.target.value })}
            className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          >
            {state.config.pains.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-slate-500">情感极性</span>
          <select
            value={draft.sentiment_polarity}
            onChange={(e) => setDraft({ ...draft, sentiment_polarity: e.target.value as DocItem["sentiment_polarity"] })}
            className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          >
            {(["negative", "mixed", "neutral", "positive"] as const).map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-slate-500">严重度 (1–5)</span>
          <select
            value={draft.severity_score}
            onChange={(e) => setDraft({ ...draft, severity_score: +e.target.value })}
            className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                S{n}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="inline-flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={draft.is_sarcasm}
          onChange={(e) => setDraft({ ...draft, is_sarcasm: e.target.checked })}
        />
        反讽吐槽（表面夸赞实则讽刺）
      </label>

      <label className="block space-y-1 text-xs">
        <span className="text-slate-500">中文痛点摘要</span>
        <textarea
          rows={2}
          value={draft.specific_issue_zh}
          onChange={(e) => setDraft({ ...draft, specific_issue_zh: e.target.value })}
          className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
        />
      </label>

      <label className="block space-y-1 text-xs">
        <span className="text-slate-500">人工校准备注</span>
        <textarea
          rows={2}
          value={draft.note || ""}
          onChange={(e) => setDraft({ ...draft, note: e.target.value })}
          placeholder="记录型号边界、已修复版本或复核意见..."
          className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
        />
      </label>
    </SlideDrawer>
  );
}
