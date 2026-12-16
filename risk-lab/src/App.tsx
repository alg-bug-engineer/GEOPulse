import React, { useCallback, useEffect, useState } from "react";
import { Download, Send } from "lucide-react";
import type { BootstrapState, CostEstimate, PageId, PainGroup, WbFilters } from "./types";
import { downloadFile, label, req } from "./api";
import { Layout } from "./components/Layout";
import { CostConfirmModal, Modal, PolarityBadge, ToastViewport, type ToastItem } from "./components/ui";
import { EdaOverviewPage } from "./pages/EdaOverviewPage";
import { WorkbenchPage } from "./pages/WorkbenchPage";
import { PromptStudioPage } from "./pages/PromptStudioPage";
import { InterceptionPage } from "./pages/InterceptionPage";
import { BrandsTaxonomyPage } from "./pages/BrandsTaxonomyPage";
import { SourcesPage } from "./pages/SourcesPage";
import { AiRulesPage } from "./pages/AiRulesPage";
import { JobsMonitorPage } from "./pages/JobsMonitorPage";

const ALL_AI_PLATFORMS = ["doubao", "deepseek", "kimi", "yuanbao", "chatgpt", "perplexity"];

export default function App() {
  const [state, setState] = useState<BootstrapState | null>(null);
  const [categoryId, setCategoryId] = useState(() => new URLSearchParams(location.search).get("category") || "");
  const [page, setPage] = useState<PageId>(location.hash === "#replay" ? "interception" : "eda");
  const [wbFilters, setWbFilters] = useState<WbFilters>({});
  const [initialCompose, setInitialCompose] = useState<{ group: PainGroup; ids: string[] } | null>(null);
  const [initialCaptureId, setInitialCaptureId] = useState<string | null>(null);
  const [dark, setDark] = useState(localStorage.theme === "dark");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [error, setError] = useState("");

  // Global modals
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<"plain" | "json" | "jsonl">("plain");
  const [importUrl, setImportUrl] = useState("");
  const [importBody, setImportBody] = useState("");

  const [newCatOpen, setNewCatOpen] = useState(false);
  const [newCat, setNewCat] = useState({
    category_id: "",
    name_zh: "",
    name_en: "",
    sector: "自定义行业",
    market_locale: "en-US" as "en-US" | "zh-CN",
    scenario: "",
    brand_name: "",
  });

  const [triggerOpen, setTriggerOpen] = useState(false);
  const [triggerSteps, setTriggerSteps] = useState<string[]>(["ingest", "clean", "mine"]);
  const [triggerMode, setTriggerMode] = useState<"incremental" | "backfill">("incremental");

  const [batchModalIds, setBatchModalIds] = useState<string[] | null>(null);
  const [batchPlatforms, setBatchPlatforms] = useState<string[]>([]);
  const [batchRepeats, setBatchRepeats] = useState(1);
  const [batchName, setBatchName] = useState("");

  const [costEst, setCostEst] = useState<{ est: CostEstimate; ids: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const toast = useCallback((message: string, tone: ToastItem["tone"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, tone }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3800);
  }, []);

  const refresh = useCallback(async (overrideCat?: string) => {
    try {
      const target = overrideCat ?? categoryId;
      const q = target ? `?category=${encodeURIComponent(target)}` : "";
      const data = await req<BootstrapState>("GET", "/api/v1/bootstrap" + q);
      setState(data);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [categoryId]);

  useEffect(() => {
    void refresh();
    const es = new EventSource("/api/v1/events");
    const onEvent = () => void refresh();
    es.addEventListener("state_changed", onEvent);
    es.addEventListener("pipeline_done", onEvent);
    es.addEventListener("pipeline_progress", onEvent);
    es.addEventListener("gateway_activity", onEvent);
    es.onerror = () => setError("与本机数据引擎连接中断，正在重连...");
    return () => es.close();
  }, [refresh]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.theme = dark ? "dark" : "light";
  }, [dark]);

  if (!state) {
    return (
      <div className="min-h-screen grid place-items-center p-6 text-xs text-slate-500">
        <div className="space-y-3 text-center">
          <div>{error || "正在初始化 GEO 决策拦截诊断引擎..."}</div>
          <button
            type="button"
            onClick={() => void refresh()}
            className="px-3 py-1.5 rounded border border-slate-300 text-slate-700"
          >
            重试连接
          </button>
        </div>
      </div>
    );
  }

  const k = state.config.category_id;

  function openBatchModal(ids: string[]) {
    const fallbackIds = ids.length ? ids : state!.prompts.filter((p) => p.is_active).map((p) => p.id);
    if (!fallbackIds.length) {
      setPage("prompts");
      toast("请先从痛点合成或收录至少 1 条评测 Prompt", "info");
      return;
    }
    setBatchModalIds(fallbackIds);
    setBatchPlatforms(state!.config.default_platforms?.length ? state!.config.default_platforms : ["doubao", "deepseek"]);
    setBatchName(`${state!.config.category_name_zh} · 拦截评测批次`);
  }

  async function submitBatch(downloadOnly: boolean) {
    if (!batchModalIds?.length || !batchPlatforms.length) return;
    setBusy(true);
    try {
      const bundle = await req<{ batch_id: string }>("POST", `/api/v1/batches?category=${encodeURIComponent(k)}`, {
        batch_name: batchName,
        ids: batchModalIds,
        platforms: batchPlatforms,
        repeats: batchRepeats,
      });
      await refresh();
      if (downloadOnly) {
        downloadFile("task_batch.json", bundle, "application/json;charset=utf-8");
        toast(`已导出标准解耦任务包 task_batch.json`, "success");
      } else {
        toast(`已发布批次 ${bundle.batch_id} 至网关待采队列，采集器可随时领取`, "success");
        setPage("interception");
      }
      setBatchModalIds(null);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Layout
        state={state}
        page={page}
        onNavigate={(p) => setPage(p)}
        onSelectCategory={(next) => {
          setCategoryId(next);
          setWbFilters({});
          setPage("eda");
          void refresh(next);
        }}
        onNewCategory={() => setNewCatOpen(true)}
        onRefresh={() => void refresh()}
        onOpenTrigger={() => setTriggerOpen(true)}
        onOpenBatchModal={() => openBatchModal([])}
        dark={dark}
        onToggleDark={() => setDark(!dark)}
      >
        {page === "eda" && (
          <EdaOverviewPage
            state={state}
            onNavigate={(nextPage, f) => {
              if (f) setWbFilters(f);
              setPage(nextPage);
            }}
            onOpenImport={() => setImportOpen(true)}
            onSeedDemo={async () => {
              const res = await req<{ category_id: string }>("POST", "/api/v1/demo/seed", {});
              setCategoryId(res.category_id);
              await refresh(res.category_id);
              toast("已载入 EcoFlow 出海完整闭环演示数据（含三臂 P0 自发污染归因）", "success");
            }}
            onOpenCapture={(cid) => {
              setInitialCaptureId(cid);
              setPage("interception");
            }}
          />
        )}

        {page === "workbench" && (
          <WorkbenchPage
            state={state}
            filters={wbFilters}
            setFilters={setWbFilters}
            onRefresh={() => refresh()}
            onToast={toast}
            onOpenImport={() => setImportOpen(true)}
            onRequestBatchLlm={async (ids) => {
              const est = await req<CostEstimate>(
                "POST",
                `/api/v1/corpus/batch-llm-estimate?category=${encodeURIComponent(k)}`,
                { ids },
              );
              setCostEst({ est, ids });
            }}
            onSendToStudio={(brand, pain, ids) => {
              const g = state.groups.find((x) => x.brand === brand && x.pain === pain);
              if (g) {
                setInitialCompose({ group: g, ids });
                setPage("prompts");
              }
            }}
          />
        )}

        {page === "prompts" && (
          <PromptStudioPage
            state={state}
            initialCompose={initialCompose}
            onClearInitialCompose={() => setInitialCompose(null)}
            onRefresh={() => refresh()}
            onToast={toast}
            onOpenBatchModal={openBatchModal}
          />
        )}

        {page === "interception" && (
          <InterceptionPage
            state={state}
            initialCaptureId={initialCaptureId}
            onClearInitialCapture={() => setInitialCaptureId(null)}
            onRefresh={() => refresh()}
            onToast={toast}
          />
        )}

        {page === "brands" && (
          <BrandsTaxonomyPage
            state={state}
            onRefresh={() => refresh()}
            onToast={toast}
            onOpenNewCategory={() => setNewCatOpen(true)}
          />
        )}

        {page === "sources" && (
          <SourcesPage state={state} onRefresh={() => refresh()} onToast={toast} onOpenImport={() => setImportOpen(true)} />
        )}

        {page === "ai-rules" && <AiRulesPage state={state} onRefresh={() => refresh()} onToast={toast} />}

        {page === "jobs" && (
          <JobsMonitorPage state={state} onRefresh={() => refresh()} onToast={toast} onOpenTrigger={() => setTriggerOpen(true)} />
        )}
      </Layout>

      {/* Import Corpus Modal */}
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title="导入原始用户语料">
        <div className="space-y-3 text-xs">
          <p className="text-slate-500">
            纯文本以空行分段，也支持 JSON 数组或 JSONL 格式。导入时将自动运行确定性规则提取与买前提问挖掘。
          </p>
          <div className="flex flex-wrap gap-2">
            <select
              value={importFormat}
              onChange={(e) => setImportFormat(e.target.value as "plain" | "json" | "jsonl")}
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
            >
              <option value="plain">纯文本（空行分段）</option>
              <option value="json">JSON 数组</option>
              <option value="jsonl">JSONL</option>
            </select>
            <input
              type="file"
              accept=".txt,.json,.jsonl"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setImportFormat(f.name.endsWith("jsonl") ? "jsonl" : f.name.endsWith("json") ? "json" : "plain");
                  setImportBody(await f.text());
                }
              }}
            />
          </div>
          {importFormat === "plain" && (
            <input
              value={importUrl}
              onChange={(e) => setImportUrl(e.target.value)}
              placeholder="来源原帖网址（选填，例如 https://www.reddit.com/...）"
              className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
            />
          )}
          <textarea
            rows={10}
            value={importBody}
            onChange={(e) => setImportBody(e.target.value)}
            placeholder="请粘贴用户评论、社区讨论或提问..."
            className="w-full p-2.5 rounded border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportOpen(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-zinc-700">
              取消
            </button>
            <button
              type="button"
              disabled={!importBody.trim() || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const docs =
                    importFormat === "json"
                      ? JSON.parse(importBody)
                      : importFormat === "jsonl"
                        ? importBody.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
                        : importBody.split(/\n\s*\n/).filter((s) => s.trim()).map((body) => ({ body, source_url: importUrl }));
                  const res = await req<{ added: number; duplicates: number; filtered: number }>(
                    "POST",
                    `/api/v1/corpus/import?category=${encodeURIComponent(k)}`,
                    { docs },
                  );
                  await refresh();
                  setImportOpen(false);
                  setImportBody("");
                  setWbFilters({ tab: "raw" });
                  setPage("workbench");
                  toast(`导入完成：新增 ${res.added} · 重复 ${res.duplicates} · 过滤 ${res.filtered}`, "success");
                } catch (e) {
                  toast((e as Error).message, "error");
                } finally {
                  setBusy(false);
                }
              }}
              className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              导入并运行清洗
            </button>
          </div>
        </div>
      </Modal>

      {/* New Category Modal */}
      <Modal open={newCatOpen} onClose={() => setNewCatOpen(false)} title="新建行业细分赛道">
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span>赛道英文 ID *</span>
              <input
                value={newCat.category_id}
                onChange={(e) => setNewCat({ ...newCat, category_id: e.target.value })}
                placeholder="如 smart_lock"
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span>语种市场 *</span>
              <select
                value={newCat.market_locale}
                onChange={(e) => setNewCat({ ...newCat, market_locale: e.target.value as "en-US" | "zh-CN" })}
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              >
                <option value="en-US">en-US（出海英文）</option>
                <option value="zh-CN">zh-CN（国内中文）</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span>中文名称 *</span>
              <input
                value={newCat.name_zh}
                onChange={(e) => setNewCat({ ...newCat, name_zh: e.target.value })}
                placeholder="如 智能门锁"
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
            </label>
            <label className="space-y-1">
              <span>所属行业大类</span>
              <input
                value={newCat.sector}
                onChange={(e) => setNewCat({ ...newCat, sector: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span>核心目标品牌名称 *</span>
            <input
              value={newCat.brand_name}
              onChange={(e) => setNewCat({ ...newCat, brand_name: e.target.value })}
              placeholder="如 Aqara"
              className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setNewCatOpen(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-zinc-700">
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await req<{ category_id: string }>("POST", "/api/v1/taxonomies", {
                    config: {
                      ...state.config,
                      category_id: newCat.category_id.trim(),
                      category_name_zh: newCat.name_zh.trim(),
                      category_name_en: newCat.name_en.trim() || newCat.name_zh.trim(),
                      sector: newCat.sector,
                      market_locale: newCat.market_locale,
                      default_platforms: newCat.market_locale === "en-US" ? ["chatgpt", "perplexity"] : ["doubao", "deepseek"],
                      scenario: newCat.scenario || newCat.name_zh.trim(),
                      brands: [{ brand_id: "brand_1", canonical_name: newCat.brand_name.trim() }],
                    },
                  });
                  setCategoryId(res.category_id);
                  await refresh(res.category_id);
                  setNewCatOpen(false);
                  toast(`已创建并切换至「${newCat.name_zh}」`, "success");
                } catch (e) {
                  toast((e as Error).message, "error");
                }
              }}
              className="px-3.5 py-1.5 rounded bg-violet-600 text-white font-medium"
            >
              创建并切换
            </button>
          </div>
        </div>
      </Modal>

      {/* Trigger DAG Pipeline Modal */}
      <Modal open={triggerOpen} onClose={() => setTriggerOpen(false)} title="手动触发上游数据流水线 (DAG)">
        <div className="space-y-3 text-xs">
          <div className="space-y-1.5">
            <div className="font-semibold">执行模式</div>
            <div className="flex gap-3">
              <label className="inline-flex items-center gap-1.5">
                <input type="radio" checked={triggerMode === "incremental"} onChange={() => setTriggerMode("incremental")} />
                增量同步（拉取最新一页）
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="radio" checked={triggerMode === "backfill"} onChange={() => setTriggerMode("backfill")} />
                历史回溯（按游标继续向后）
              </label>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold">流水线阶段</div>
            <div className="flex flex-wrap gap-3">
              {[
                ["ingest", "1. 多源采集"],
                ["clean", "2. 规则初筛"],
                ["extract", "3. LLM 语义打标"],
                ["mine", "4. 买前提问挖掘"],
              ].map(([key, title]) => (
                <label key={key} className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={triggerSteps.includes(key)}
                    onChange={(e) =>
                      setTriggerSteps(e.target.checked ? [...triggerSteps, key] : triggerSteps.filter((s) => s !== key))
                    }
                  />
                  {title}
                </label>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setTriggerOpen(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-zinc-700">
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                await req("POST", `/api/v1/pipeline/trigger?category=${encodeURIComponent(k)}`, {
                  run_name: `${state.config.category_name_zh} 手动执行`,
                  steps: triggerSteps,
                  mode: triggerMode,
                });
                await refresh();
                setTriggerOpen(false);
                setPage("jobs");
                toast("已触发上游流水线", "success");
              }}
              className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              立即执行
            </button>
          </div>
        </div>
      </Modal>

      {/* Decoupled Batch Publish / Export Modal */}
      <Modal
        open={batchModalIds !== null}
        onClose={() => setBatchModalIds(null)}
        title="发布 / 导出解耦采集批次 (geo.interception.v1)"
        maxWidth="max-w-xl"
      >
        {batchModalIds && (
          <div className="space-y-3.5 text-xs">
            <label className="block space-y-1">
              <span className="text-slate-500">批次名称</span>
              <input
                value={batchName}
                onChange={(e) => setBatchName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
            </label>
            <div className="space-y-1.5">
              <div className="text-slate-500">目标 AI 平台（支持 6 大平台同时下发）</div>
              <div className="flex flex-wrap gap-3">
                {ALL_AI_PLATFORMS.map((plat) => (
                  <label key={plat} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={batchPlatforms.includes(plat)}
                      onChange={(e) =>
                        setBatchPlatforms(
                          e.target.checked ? [...batchPlatforms, plat] : batchPlatforms.filter((x) => x !== plat),
                        )
                      }
                    />
                    {label(plat)}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-slate-500">每题复测轮次：</span>
              <select
                value={batchRepeats}
                onChange={(e) => setBatchRepeats(+e.target.value)}
                className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} 次
                  </option>
                ))}
              </select>
              <span className="font-mono text-slate-500 ml-auto">
                总任务数：{batchModalIds.length * batchPlatforms.length * batchRepeats}
              </span>
            </div>
            <div className="max-h-48 overflow-y-auto rounded border border-slate-200 dark:border-zinc-800 divide-y divide-slate-100 dark:divide-zinc-800">
              {state.prompts
                .filter((p) => p.is_active)
                .map((p) => (
                  <label key={p.id} className="flex items-start gap-2 p-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={batchModalIds.includes(p.id)}
                      onChange={(e) =>
                        setBatchModalIds(
                          e.target.checked
                            ? [...batchModalIds, p.id]
                            : batchModalIds.filter((x) => x !== p.id),
                        )
                      }
                      className="mt-0.5"
                    />
                    <div className="min-w-0">
                      <PolarityBadge value={p.case_polarity} /> <span className="ml-1">{p.prompt_text}</span>
                    </div>
                  </label>
                ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={!batchModalIds.length || !batchPlatforms.length || busy}
                onClick={() => void submitBatch(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-200 dark:border-zinc-700 hover:border-blue-500"
              >
                <Download className="w-3.5 h-3.5" /> 仅导出 task_batch.json
              </button>
              <button
                type="button"
                disabled={!batchModalIds.length || !batchPlatforms.length || busy}
                onClick={() => void submitBatch(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium"
              >
                <Send className="w-3.5 h-3.5" /> 发布至网关待领队列
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* LLM Cost Confirm Modal */}
      <CostConfirmModal
        estimate={costEst?.est || null}
        onClose={() => setCostEst(null)}
        busy={busy}
        onConfirm={async () => {
          if (!costEst) return;
          setBusy(true);
          try {
            await req("POST", `/api/v1/corpus/batch-llm-tag?category=${encodeURIComponent(k)}`, {
              ids: costEst.ids,
              max_cost_usd: Math.max(1, Number((costEst.est.estimated_cost_usd * 2).toFixed(2))),
            });
            setCostEst(null);
            await refresh();
            setPage("jobs");
            toast("已提交批量 LLM 打标任务至调度器", "success");
          } catch (e) {
            toast((e as Error).message, "error");
          } finally {
            setBusy(false);
          }
        }}
      />

      <ToastViewport items={toasts} />
    </>
  );
}
