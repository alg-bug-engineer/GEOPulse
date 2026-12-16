import React, { useEffect, useState } from "react";
import { Check, Lock, Plus, Send, Sparkles, Unlock } from "lucide-react";
import type { BootstrapState, PainGroup, PromptItem } from "../types";
import { label, req } from "../api";
import { Badge, Pager, PolarityBadge, SafeLink, SegmentedTabs, SlideDrawer } from "../components/ui";

export function PromptStudioPage({
  state,
  initialCompose,
  onClearInitialCompose,
  onRefresh,
  onToast,
  onOpenBatchModal,
}: {
  state: BootstrapState;
  initialCompose: { group: PainGroup; ids: string[] } | null;
  onClearInitialCompose: () => void;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
  onOpenBatchModal: (promptIds: string[]) => void;
}) {
  const [subTab, setSubTab] = useState<"clusters" | "mined" | "pool">(initialCompose ? "clusters" : "clusters");
  const [selectedClusterKey, setSelectedClusterKey] = useState("");
  const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<PromptItem[]>([]);
  const [pickedDraftIds, setPickedDraftIds] = useState<string[]>([]);
  const [editedTextMap, setEditedTextMap] = useState<Record<string, string>>({});
  const [busyDraft, setBusyDraft] = useState(false);

  const [poolPolarity, setPoolPolarity] = useState("");
  const [poolQuery, setPoolQuery] = useState("");
  const [checkedPool, setCheckedPool] = useState<string[]>([]);
  const [editingPrompt, setEditingPrompt] = useState<PromptItem | null>(null);

  const brandName = (id: string) => state.config.brands.find((b) => b.brand_id === id)?.canonical_name || id || "泛品类";
  const painName = (k: string) => state.config.pains.find((p) => p.key === k)?.label || k;

  const activeGroup =
    (initialCompose && state.groups.find((g) => g.key === initialCompose.group.key)) ||
    state.groups.find((g) => g.key === selectedClusterKey) ||
    state.groups[0] ||
    null;

  // Sync evidence defaults when switching clusters (without wiping manually edited draft text)
  useEffect(() => {
    if (initialCompose) {
      setSelectedClusterKey(initialCompose.group.key);
      setEvidenceIds(initialCompose.ids.slice(0, 5));
      setSubTab("clusters");
      onClearInitialCompose();
      return;
    }
    if (activeGroup) {
      setEvidenceIds(activeGroup.ids.slice(0, 5));
    } else {
      setEvidenceIds([]);
    }
  }, [activeGroup?.key, initialCompose]);

  // Fetch polymorphic rule drafts whenever evidenceIds change for active cluster
  useEffect(() => {
    if (!activeGroup || !evidenceIds.length) {
      setDrafts([]);
      return;
    }
    let alive = true;
    req<PromptItem[]>(
      "POST",
      `/api/v1/prompts/drafts?category=${encodeURIComponent(state.config.category_id)}`,
      { cluster_key: activeGroup.key, ids: evidenceIds },
    )
      .then((rows) => {
        if (!alive) return;
        setDrafts(rows);
        setPickedDraftIds(rows.slice(0, 3).map((r) => r.id));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeGroup?.key, evidenceIds.join(",")]);

  async function publishSelectedDrafts() {
    if (!activeGroup) return;
    setBusyDraft(true);
    try {
      const edits = drafts
        .filter((d) => pickedDraftIds.includes(d.id))
        .map((d) => ({
          id: d.id,
          prompt_text: editedTextMap[d.id] ?? d.prompt_text,
          prompt_text_zh: d.prompt_text_zh,
          generation_method: editedTextMap[d.id] ? "human_edited" : d.generation_method,
        }));
      const saved = await req<PromptItem[]>(
        "POST",
        `/api/v1/prompts/publish?category=${encodeURIComponent(state.config.category_id)}`,
        { cluster_key: activeGroup.key, ids: evidenceIds, edits },
      );
      await onRefresh();
      onToast(`成功入库 ${saved.length} 条标准 Prompt（跳过重复 ${edits.length - saved.length} 条）`, "success");
      setSubTab("pool");
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setBusyDraft(false);
    }
  }

  const poolRows = state.prompts.filter(
    (p) =>
      (!poolPolarity || p.case_polarity === poolPolarity) &&
      (!poolQuery ||
        [p.prompt_text, p.prompt_text_zh, p.prompt_code].join(" ").toLowerCase().includes(poolQuery.toLowerCase())),
  );
  const activePoolIds = poolRows.filter((p) => p.is_active).map((p) => p.id);
  const selectedPoolIds = checkedPool.filter((id) => activePoolIds.includes(id));

  const polarityStats = [
    { key: "adversarial_negative", label: "避雷反例", color: "bg-red-500" },
    { key: "neutral_selection", label: "中性选品", color: "bg-blue-500" },
    { key: "positive_baseline", label: "正向基准", color: "bg-emerald-500" },
  ].map((x) => ({
    ...x,
    count: state.prompts.filter((p) => p.case_polarity === x.key).length,
  }));
  const totalPrompts = Math.max(1, state.prompts.length);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Prompt 挖掘与多态合成室</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            从真实买前提问与高风险痛点聚类出发，合成三臂对照评测集并挂载原始证据 URL 锚点。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SegmentedTabs
            value={subTab}
            onChange={setSubTab}
            items={[
              { key: "clusters", label: "痛点聚类 × 多态合成", count: state.groups.length },
              { key: "mined", label: "真实提问挖掘", count: state.minedQueries.filter((m) => m.status === "pending").length },
              { key: "pool", label: "标准评测任务池", count: state.prompts.length },
            ]}
          />
          <button
            type="button"
            disabled={!state.prompts.filter((p) => p.is_active).length}
            onClick={() => onOpenBatchModal(selectedPoolIds.length ? selectedPoolIds : activePoolIds)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
          >
            <Send className="w-3.5 h-3.5" /> 发布 / 导出批次 ({selectedPoolIds.length || activePoolIds.length})
          </button>
        </div>
      </div>

      {/* View 1: Clusters x Synthesis Sandbox */}
      {subTab === "clusters" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <section className="min-w-0 lg:col-span-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
              <span className="text-xs font-semibold">痛点聚类队列（按 RiskScore 降序）</span>
              <span className="font-mono text-[11px] text-slate-400">{state.groups.length} 组</span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-zinc-800 max-h-[620px] overflow-y-auto">
              {!state.groups.length ? (
                <div className="p-8 text-center text-xs text-slate-400">暂无有效痛点聚类，请先在数据源抓取或导入语料</div>
              ) : (
                state.groups.map((g) => {
                  const linked = state.prompts.filter((p) => p.cluster_key === g.key).length;
                  const active = activeGroup?.key === g.key;
                  return (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() => setSelectedClusterKey(g.key)}
                      className={`w-full text-left p-3.5 transition ${
                        active ? "bg-blue-50/80 dark:bg-blue-950/40 border-l-2 border-l-blue-600" : "hover:bg-slate-50 dark:hover:bg-zinc-900/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">
                          {brandName(g.brand)} · {painName(g.pain)}
                        </span>
                        <Badge tone="red" className="font-mono">
                          Risk {g.risk}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1">
                        <span>
                          {g.ids.length} 条原帖证据 · 负面 {g.negative}
                        </span>
                        {linked === 0 ? (
                          <span className="text-red-600 dark:text-red-400 font-medium">0 题待合成</span>
                        ) : (
                          <span className="text-emerald-600 dark:text-emerald-400 font-mono">已关联 {linked} 题</span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          <section className="min-w-0 lg:col-span-8 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-4">
            {!activeGroup ? (
              <div className="py-16 text-center text-xs text-slate-400">请从左侧选择一个痛点聚类开始合成</div>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold">
                      {brandName(activeGroup.brand)} × {painName(activeGroup.pain)} · 多态评测沙盒
                    </h2>
                    <p className="text-[11px] text-slate-500">勾选 1–5 条社区原帖作为溯源证据锚点，生成对比问法。</p>
                  </div>
                  <button
                    type="button"
                    disabled={busyDraft || !pickedDraftIds.length}
                    onClick={() => void publishSelectedDrafts()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" /> 保存勾选 {pickedDraftIds.length} 题至词库
                  </button>
                </div>

                {/* Evidence selector */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-600 dark:text-zinc-300">
                    1. 选择锚点证据（已选 {evidenceIds.length}/5）
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 divide-y divide-slate-100 dark:divide-zinc-800">
                    {state.docs
                      .filter((d) => activeGroup.ids.includes(d.id))
                      .sort((a, b) => b.severity_score - a.severity_score)
                      .map((d) => {
                        const checked = evidenceIds.includes(d.id);
                        return (
                          <label key={d.id} className="flex items-start gap-2.5 p-2.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-900/40">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!checked && evidenceIds.length >= 5}
                              onChange={(e) =>
                                setEvidenceIds(
                                  e.target.checked ? [...evidenceIds, d.id] : evidenceIds.filter((x) => x !== d.id),
                                )
                              }
                              className="mt-0.5"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <Badge tone={d.sentiment_polarity === "negative" ? "red" : "slate"}>S{d.severity_score}</Badge>
                                <span className="font-mono text-[11px] text-slate-400">{label(d.platform)}</span>
                              </div>
                              <div className="text-slate-700 dark:text-zinc-200 mt-0.5 line-clamp-2">
                                {d.evidence_quote || d.body}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                  </div>
                </div>

                {/* Generated Drafts */}
                <div className="space-y-2.5">
                  <div className="text-xs font-medium text-slate-600 dark:text-zinc-300">2. 审阅并编辑多态草稿</div>
                  {drafts.map((d) => {
                    const checked = pickedDraftIds.includes(d.id);
                    const value = editedTextMap[d.id] ?? d.prompt_text;
                    return (
                      <div key={d.id} className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setPickedDraftIds(
                                  e.target.checked ? [...pickedDraftIds, d.id] : pickedDraftIds.filter((x) => x !== d.id),
                                )
                              }
                            />
                            <PolarityBadge value={d.case_polarity} />
                            <span className="font-medium">{label(d.intent_type)}</span>
                            <span className="text-[11px] text-slate-400 font-mono">
                              {d.origin_insight_ids.length} 条证据
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await req<{ output: { prompt_text: string } }>(
                                  "POST",
                                  `/api/v1/prompts/llm-rewrite?category=${encodeURIComponent(state.config.category_id)}`,
                                  { ids: d.origin_insight_ids, prompt: value },
                                );
                                setEditedTextMap((m) => ({ ...m, [d.id]: res.output.prompt_text }));
                                onToast("LLM 改写完成", "success");
                              } catch (e) {
                                onToast((e as Error).message, "error");
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-violet-600/10 text-violet-700 dark:text-violet-300 hover:bg-violet-600/20 text-[11px] font-medium"
                          >
                            <Sparkles className="w-3 h-3" /> LLM 改写润色
                          </button>
                        </div>
                        <textarea
                          rows={3}
                          value={value}
                          onChange={(e) => setEditedTextMap((m) => ({ ...m, [d.id]: e.target.value }))}
                          className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 text-xs"
                        />
                        {d.prompt_text_zh && d.prompt_text_zh !== value && (
                          <div className="text-[11px] text-slate-500 dark:text-zinc-400">中文参考：{d.prompt_text_zh}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* View 2: Mined Buyer Questions */}
      {subTab === "mined" && (
        <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between text-xs">
            <span className="font-semibold">真实买前提问挖掘队列（来自 Google PAA / 社区求助帖）</span>
            <span className="text-slate-400">一键收录即可挂载原始 URL 进入 prompt_pool</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-zinc-800">
            {!state.minedQueries.length ? (
              <div className="py-12 text-center text-xs text-slate-400">当前赛道暂无待处理挖掘提问</div>
            ) : (
              state.minedQueries.map((mq) => (
                <div key={mq.id} className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="blue" className="font-mono">
                        {label(mq.platform)}
                      </Badge>
                      <PolarityBadge value={mq.suggested_polarity} />
                      <Badge tone="violet">{painName(mq.pain_point_category)}</Badge>
                      <Badge tone="red" className="font-mono">
                        热度 {mq.heat_score}
                      </Badge>
                    </div>
                    <div className="text-xs font-semibold">{mq.raw_question}</div>
                    {mq.question_zh && mq.question_zh !== mq.raw_question && (
                      <div className="text-[11px] text-slate-500">{mq.question_zh}</div>
                    )}
                    {mq.source_url && (
                      <div className="text-[11px]">
                        <SafeLink url={mq.source_url}>{mq.source_url}</SafeLink>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {mq.status === "promoted" ? (
                      <Badge tone="green">
                        <Check className="w-3 h-3" /> 已入评测池
                      </Badge>
                    ) : mq.status === "dismissed" ? (
                      <Badge tone="slate">已忽略</Badge>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await req(
                              "POST",
                              `/api/v1/mined-queries/dismiss?category=${encodeURIComponent(state.config.category_id)}`,
                              { id: mq.id },
                            );
                            await onRefresh();
                          }}
                          className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 text-xs text-slate-500"
                        >
                          忽略
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await req(
                              "POST",
                              `/api/v1/mined-queries/promote?category=${encodeURIComponent(state.config.category_id)}`,
                              { id: mq.id },
                            );
                            await onRefresh();
                            onToast("已收录进标准评测池", "success");
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium"
                        >
                          <Plus className="w-3.5 h-3.5" /> 收录进 prompt_pool
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* View 3: Standard Prompt Pool */}
      {subTab === "pool" && (
        <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3">
          {/* Polarity balance bar */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold">正反例配比均衡监测（共 {state.prompts.length} 题）</span>
              <div className="flex items-center gap-3 text-[11px]">
                {polarityStats.map((x) => (
                  <span key={x.key} className="inline-flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${x.color}`} />
                    {x.label} <b className="font-mono">{x.count}</b>
                  </span>
                ))}
              </div>
            </div>
            <div className="h-2 rounded-full overflow-hidden flex bg-slate-100 dark:bg-zinc-800">
              {polarityStats.map((x) => (
                <div
                  key={x.key}
                  className={x.color}
                  style={{ width: `${(x.count / totalPrompts) * 100}%` }}
                />
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs pt-2">
            <input
              value={poolQuery}
              onChange={(e) => setPoolQuery(e.target.value)}
              placeholder="搜索编号或提问文本..."
              className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 min-w-[220px]"
            />
            <select
              aria-label="筛选问法极性"
              value={poolPolarity}
              onChange={(e) => setPoolPolarity(e.target.value)}
              className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
            >
              <option value="">全部极性问法</option>
              <option value="adversarial_negative">避雷反例</option>
              <option value="neutral_selection">中性选品</option>
              <option value="positive_baseline">正向基准</option>
            </select>
            <label className="inline-flex items-center gap-1.5 cursor-pointer ml-auto">
              <input
                type="checkbox"
                checked={activePoolIds.length > 0 && selectedPoolIds.length === activePoolIds.length}
                onChange={(e) => setCheckedPool(e.target.checked ? activePoolIds : [])}
              />
              全选已启用 ({activePoolIds.length})
            </label>
          </div>

          <Pager
            rows={poolRows}
            render={(slice) => (
              <div className="space-y-2.5">
                {slice.map((p) => (
                  <div key={p.id} className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          disabled={!p.is_active}
                          checked={checkedPool.includes(p.id)}
                          onChange={(e) =>
                            setCheckedPool(
                              e.target.checked ? [...checkedPool, p.id] : checkedPool.filter((id) => id !== p.id),
                            )
                          }
                        />
                        <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">{p.prompt_code}</span>
                        <PolarityBadge value={p.case_polarity} />
                        <Badge tone="slate">
                          {brandName(p.target_brand_id)} · {painName(p.pain_point_category)}
                        </Badge>
                        {p.is_locked && <Lock className="w-3.5 h-3.5 text-emerald-600" />}
                        {!p.is_active && <Badge tone="slate">已停用</Badge>}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs">
                        <button
                          type="button"
                          onClick={async () => {
                            await req(
                              "PATCH",
                              `/api/v1/prompts/${encodeURIComponent(p.id)}?category=${encodeURIComponent(state.config.category_id)}`,
                              { is_active: !p.is_active },
                            );
                            await onRefresh();
                          }}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700"
                        >
                          {p.is_active ? "停用" : "启用"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPrompt(p)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700"
                        >
                          详情/编辑
                        </button>
                        <button
                          type="button"
                          disabled={!p.is_active}
                          onClick={() => onOpenBatchModal([p.id])}
                          className="px-2.5 py-1 rounded bg-blue-600 text-white disabled:opacity-40"
                        >
                          发布采集
                        </button>
                      </div>
                    </div>
                    <div className="text-xs font-medium text-slate-800 dark:text-zinc-100">{p.prompt_text}</div>
                    {p.prompt_text_zh && p.prompt_text_zh !== p.prompt_text && (
                      <div className="text-[11px] text-slate-500">{p.prompt_text_zh}</div>
                    )}
                    <div className="text-[11px] text-slate-400 font-mono">
                      证据 URL 锚点：{p.origin_evidence_urls.length} 条 · 方法：{p.generation_method}
                    </div>
                  </div>
                ))}
                {!slice.length && <div className="py-10 text-center text-xs text-slate-400">暂无评测问题</div>}
              </div>
            )}
          />
        </section>
      )}

      {editingPrompt && (
        <PromptEditDrawer
          state={state}
          prompt={editingPrompt}
          onClose={() => setEditingPrompt(null)}
          onRefresh={onRefresh}
          onToast={onToast}
        />
      )}
    </div>
  );
}

function PromptEditDrawer({
  state,
  prompt,
  onClose,
  onRefresh,
  onToast,
}: {
  state: BootstrapState;
  prompt: PromptItem;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
}) {
  const [text, setText] = useState(prompt.prompt_text);
  const [textZh, setTextZh] = useState(prompt.prompt_text_zh || "");

  async function save(patch: Record<string, unknown>) {
    try {
      await req(
        "PATCH",
        `/api/v1/prompts/${encodeURIComponent(prompt.id)}?category=${encodeURIComponent(state.config.category_id)}`,
        patch,
      );
      await onRefresh();
      onToast("已保存评测问题", "success");
      onClose();
    } catch (e) {
      onToast((e as Error).message, "error");
    }
  }

  return (
    <SlideDrawer
      open
      onClose={onClose}
      title={`评测问题详情 · ${prompt.prompt_code}`}
      subtitle={`${prompt.generation_method} · ${prompt.origin_insight_ids.length} 条原始证据`}
      footer={
        <>
          <button
            type="button"
            onClick={() => void save({ is_locked: !prompt.is_locked })}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 text-xs"
          >
            {prompt.is_locked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {prompt.is_locked ? "解锁编辑" : "锁定保护"}
          </button>
          <button
            type="button"
            disabled={prompt.is_locked}
            onClick={() => void save({ prompt_text: text, prompt_text_zh: textZh })}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-medium"
          >
            保存修改
          </button>
        </>
      }
    >
      <div className="flex items-center gap-2">
        <PolarityBadge value={prompt.case_polarity} />
        <Badge tone="slate">{label(prompt.intent_type)}</Badge>
        <Badge tone="slate">{prompt.language}</Badge>
      </div>
      <label className="block space-y-1 text-xs">
        <span className="text-slate-500">发送给 AI 平台的真实提问</span>
        <textarea
          rows={5}
          disabled={prompt.is_locked}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full px-2.5 py-2 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
        />
      </label>
      <label className="block space-y-1 text-xs">
        <span className="text-slate-500">中文对照说明</span>
        <textarea
          rows={3}
          disabled={prompt.is_locked}
          value={textZh}
          onChange={(e) => setTextZh(e.target.value)}
          className="w-full px-2.5 py-2 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
        />
      </label>
      <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
        <div className="text-xs font-semibold">挂载的社区原始证据 ({prompt.origin_insight_ids.length})</div>
        {prompt.origin_insight_ids.map((id) => {
          const d = state.docs.find((x) => x.id === id);
          if (!d) return null;
          return (
            <div key={id} className="p-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 text-xs space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>{label(d.platform)} · S{d.severity_score}</span>
                <SafeLink url={d.source_url}>原帖链接</SafeLink>
              </div>
              <p className="text-slate-700 dark:text-zinc-200">{d.body}</p>
            </div>
          );
        })}
      </div>
    </SlideDrawer>
  );
}
