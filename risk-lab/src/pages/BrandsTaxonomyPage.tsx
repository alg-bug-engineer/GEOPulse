import React, { useState } from "react";
import { Code2, Download, History, Plus, Save, Trash2 } from "lucide-react";
import type { BootstrapState, Brand } from "../types";
import { downloadFile, req, timeFmt } from "../api";
import { Badge, Modal } from "../components/ui";

export function BrandsTaxonomyPage({
  state,
  onRefresh,
  onToast,
  onOpenNewCategory,
}: {
  state: BootstrapState;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
  onOpenNewCategory: () => void;
}) {
  const [selectedId, setSelectedId] = useState(state.config.brands[0]?.brand_id || "");
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<Brand | null>(null);
  const [history, setHistory] = useState<{ created: string; brand: Brand }[]>([]);
  const [yamlOpen, setYamlOpen] = useState(false);
  const [yamlText, setYamlText] = useState(state.yaml);
  const [painsOpen, setPainsOpen] = useState(false);
  const [seedText, setSeedText] = useState(state.config.seed_pain_keywords.join(", "));
  const [busy, setBusy] = useState(false);

  const brands = state.config.brands;
  const activeBrand = brands.find((b) => b.brand_id === selectedId) || brands[0];
  const filtered = brands.filter((b) =>
    [b.canonical_name, ...b.aliases, ...b.product_lines, ...b.official_domains]
      .join(" ")
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const isNewBrand = Boolean(draft && !brands.some((b) => b.brand_id === draft.brand_id));

  async function saveBrand() {
    if (!draft) return;
    setBusy(true);
    try {
      const cleanList = (arr: string[]) => arr.map((x) => x.trim()).filter(Boolean);
      const nextBrand: Brand = {
        ...draft,
        canonical_name: draft.canonical_name.trim(),
        aliases: cleanList(draft.aliases),
        product_lines: cleanList(draft.product_lines),
        official_domains: cleanList(draft.official_domains),
        app_ids: cleanList(draft.app_ids),
      };
      const nextBrands = isNewBrand
        ? [...brands, nextBrand]
        : brands.map((b) => (b.brand_id === nextBrand.brand_id ? nextBrand : b));
      await req("PUT", `/api/v1/taxonomies/${encodeURIComponent(state.config.category_id)}`, {
        config: { ...state.config, brands: nextBrands },
      });
      await onRefresh();
      setDraft(null);
      setSelectedId(nextBrand.brand_id);
      onToast("已保存品牌词条", "success");
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function deleteBrand(brandId: string) {
    if (brands.length <= 1) return onToast("每个赛道至少保留 1 个品牌", "error");
    if (!confirm("确认移除该品牌词条？")) return;
    await req("PUT", `/api/v1/taxonomies/${encodeURIComponent(state.config.category_id)}`, {
      config: { ...state.config, brands: brands.filter((b) => b.brand_id !== brandId) },
    });
    await onRefresh();
    setDraft(null);
    onToast("已移除品牌词条", "success");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">赛道与品牌词库中心</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            维护品牌别名、具体产品型号（SKU 反查品牌）、官方域名（区分官网与第三方信源）与痛点词表，支持 YAML 双向导入导出。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenNewCategory}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" /> 新建行业赛道
          </button>
          <button
            type="button"
            onClick={() => {
              setYamlText(state.yaml);
              setYamlOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-blue-500 text-xs font-medium"
          >
            <Code2 className="w-3.5 h-3.5" /> 编辑 / 导出 YAML
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Directory */}
        <section className="min-w-0 lg:col-span-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">品牌目录 · {brands.length}</span>
            <button
              type="button"
              disabled={!!draft}
              onClick={() => {
                setHistory([]);
                setDraft({
                  brand_id: "brand_" + Math.random().toString(36).slice(2, 8),
                  canonical_name: "",
                  description: "",
                  aliases: [],
                  product_lines: [],
                  official_domains: [],
                  app_ids: [],
                });
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white text-xs font-medium disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" /> 新增品牌
            </button>
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索品牌、别名、SKU 型号或域名..."
            className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 text-xs"
          />
          <div className="space-y-1">
            {filtered.map((b) => {
              const docCount = state.docs.filter((d) => d.target_brands.includes(b.brand_id)).length;
              const current = !isNewBrand && activeBrand?.brand_id === b.brand_id;
              return (
                <button
                  key={b.brand_id}
                  type="button"
                  disabled={!!draft}
                  onClick={() => {
                    setSelectedId(b.brand_id);
                    setHistory([]);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between transition ${
                    current ? "bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold" : "hover:bg-slate-50 dark:hover:bg-zinc-900"
                  }`}
                >
                  <span>{b.canonical_name}</span>
                  <span className="font-mono text-[11px] text-slate-400">{docCount} 条</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right Entry Details / Editor */}
        <section className="min-w-0 lg:col-span-8 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-5 space-y-4">
          {draft ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveBrand();
              }}
              className="space-y-3.5 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 pb-2.5">
                <h2 className="text-sm font-semibold">{isNewBrand ? "新增品牌词条" : `编辑品牌 · ${draft.canonical_name}`}</h2>
                <span className="font-mono text-slate-400">{draft.brand_id}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-500">品牌名称 *</span>
                  <input
                    required
                    value={draft.canonical_name}
                    onChange={(e) => setDraft({ ...draft, canonical_name: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500">品牌 ID（英文标识）</span>
                  <input
                    disabled={!isNewBrand}
                    value={draft.brand_id}
                    onChange={(e) => setDraft({ ...draft, brand_id: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 font-mono"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-slate-500">品牌简介</span>
                <textarea
                  rows={2}
                  value={draft.description || ""}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    ["aliases", "别名与缩写（逗号分隔）"],
                    ["product_lines", "产品型号 SKU（逗号分隔）"],
                    ["official_domains", "官方域名（逗号分隔）"],
                    ["app_ids", "App Store ID（逗号分隔）"],
                  ] as const
                ).map(([field, title]) => (
                  <label key={field} className="space-y-1">
                    <span className="text-slate-500">{title}</span>
                    <input
                      value={draft[field].join(", ")}
                      onChange={(e) => setDraft({ ...draft, [field]: e.target.value.split(/[,，、]/) })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
                    />
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={!draft.canonical_name.trim() || busy}
                  className="inline-flex items-center gap-1 px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium"
                >
                  <Save className="w-3.5 h-3.5" /> 保存词条
                </button>
              </div>
            </form>
          ) : activeBrand ? (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800 pb-3">
                <div>
                  <div className="text-[11px] text-slate-400">
                    {state.config.sector} / {state.config.category_name_zh}
                  </div>
                  <h2 className="text-base font-semibold mt-0.5">{activeBrand.canonical_name}</h2>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (history.length) setHistory([]);
                      else {
                        const rows = await req<{ created: string; brand: Brand }[]>(
                          "GET",
                          `/api/v1/brands/history?category=${encodeURIComponent(state.config.category_id)}&brand_id=${encodeURIComponent(activeBrand.brand_id)}`,
                        );
                        setHistory(rows);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700"
                  >
                    <History className="w-3.5 h-3.5" /> {history.length ? "收起修订历史" : "修订历史"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraft(activeBrand)}
                    className="px-3 py-1.5 rounded bg-blue-600 text-white font-medium"
                  >
                    编辑词条
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteBrand(activeBrand.brand_id)}
                    className="p-1.5 rounded border border-slate-200 dark:border-zinc-700 text-slate-400 hover:text-red-600"
                    title="删除品牌"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <p className="text-slate-600 dark:text-zinc-300">{activeBrand.description || "暂无品牌简介"}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    ["aliases", "别名与常用写法"],
                    ["product_lines", "产品线与 SKU 型号"],
                    ["official_domains", "官方域名"],
                    ["app_ids", "App Store ID"],
                  ] as const
                ).map(([key, title]) => (
                  <div key={key} className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/50 space-y-1.5">
                    <div className="text-[11px] text-slate-500">{title}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeBrand[key].length ? (
                        activeBrand[key].map((item) => (
                          <Badge key={item} tone="slate" className="font-mono">
                            {item}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-slate-400">未配置</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {history.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-zinc-800">
                  <div className="font-semibold">修订历史 ({history.length})</div>
                  {history.map((h, i) => (
                    <div key={i} className="p-2.5 rounded border border-slate-200 dark:border-zinc-800 space-y-1">
                      <div className="font-semibold">
                        {timeFmt(h.created)} · {h.brand.canonical_name}
                      </div>
                      <div className="text-slate-500">
                        别名：{h.brand.aliases.join("、") || "—"} · 域名：{h.brand.official_domains.join("、") || "—"}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </section>
      </div>

      {/* Pain Taxonomy & Seed Keywords */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">赛道痛点维度与排雷种子词</h2>
            <p className="text-[11px] text-slate-500">用于 Stage A 确定性匹配与数据来源自动检索扩词。</p>
          </div>
          <button
            type="button"
            onClick={() => setPainsOpen(!painsOpen)}
            className="px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700"
          >
            {painsOpen ? "收起编辑" : "编辑种子词"}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {state.config.pains.map((p) => (
            <Badge key={p.key} tone="violet">
              {p.label} ({p.keywords.length} 词)
            </Badge>
          ))}
        </div>
        {painsOpen && (
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
            <label className="block space-y-1">
              <span className="text-slate-500">行业排雷种子词（逗号分隔）</span>
              <input
                value={seedText}
                onChange={(e) => setSeedText(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 font-mono"
              />
            </label>
            <button
              type="button"
              onClick={async () => {
                await req("PUT", `/api/v1/taxonomies/${encodeURIComponent(state.config.category_id)}`, {
                  config: {
                    ...state.config,
                    seed_pain_keywords: seedText.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
                  },
                });
                await onRefresh();
                setPainsOpen(false);
                onToast("已更新排雷种子词", "success");
              }}
              className="px-3 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              保存种子词
            </button>
          </div>
        )}
      </section>

      {/* YAML Bidirectional Modal */}
      <Modal open={yamlOpen} onClose={() => setYamlOpen(false)} title="赛道与品牌配置 YAML 双向编辑器" maxWidth="max-w-3xl">
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="file"
              accept=".yaml,.yml,.json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setYamlText(await f.text());
              }}
            />
            <button
              type="button"
              onClick={() => downloadFile(`${state.config.category_id}.yaml`, state.yaml, "text/yaml;charset=utf-8")}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700"
            >
              <Download className="w-3.5 h-3.5" /> 导出当前 YAML
            </button>
          </div>
          <textarea
            rows={18}
            value={yamlText}
            onChange={(e) => setYamlText(e.target.value)}
            className="w-full p-3 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 font-mono text-[11px]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setYamlOpen(false)} className="px-3 py-1.5 rounded border border-slate-200 dark:border-zinc-700">
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await req("POST", `/api/v1/taxonomies/yaml?category=${encodeURIComponent(state.config.category_id)}`, {
                    yaml: yamlText,
                    create: false,
                  });
                  await onRefresh();
                  setYamlOpen(false);
                  onToast("YAML 配置已同步入库", "success");
                } catch (e) {
                  onToast((e as Error).message, "error");
                }
              }}
              className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              校验并保存同步
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
