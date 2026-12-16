import projects from "../../config/open-projects.json";
import React, { useState } from "react";
import { Plus, RefreshCw, Search, Trash2, Upload, Zap } from "lucide-react";
import type { BootstrapState, DocItem } from "../types";
import { label, req, shortTime } from "../api";
import { Badge, JsonViewer, SlideDrawer } from "../components/ui";

const PLATFORM_EXAMPLES: Record<string, { title: string; placeholder: string; hint: string; keyEnv?: string }> = {
  appstore: {
    title: "App Store 评论",
    placeholder: "cn:452186370",
    hint: "格式为 国家代码:应用ID（如 cn:452186370），按应用 ID 精确归属品牌。",
  },
  reddit: {
    title: "Reddit 社区",
    placeholder: "EcoFlow warranty",
    hint: "支持关键词搜索或 post:t3_帖子ID 抓取 4 层热门评论树。",
    keyEnv: "REDDIT_ACCESS_TOKEN",
  },
  youtube: {
    title: "YouTube 评测",
    placeholder: "EcoFlow battery",
    hint: "支持视频关键词搜索或 video:11位视频ID 抓取高赞评论。",
    keyEnv: "YOUTUBE_API_KEY",
  },
  usaspending: {
    title:"美国联邦采购", placeholder:"power wheelchair",
    hint:"从 USAspending 获取公开合同及原始编号。品类合同并不代表目标品牌中标。"
  },
  google_organic: {
    title:"Google 搜索摘要", placeholder:"site:reddit.com Paiseec W3",
    hint:"Serper 公开页面线索，仅保存搜索摘要，非原帖全文。",keyEnv:"SERPER_API_KEY"
  },
  google_paa: {
    title: "Google PAA 问答",
    placeholder: "EcoFlow warranty issues",
    hint: "通过 Serper 抽取真实 People Also Ask 买前提问与来源链接。",
    keyEnv: "SERPER_API_KEY",
  },
  github: {
    title: "GitHub Issues",
    placeholder: "repo:owner/repo bug",
    hint: "抓取公开 Issue 标题、正文与互动量。",
  },
  apify: {
    title: "Apify 只读数据集",
    placeholder: "17 位 Dataset ID",
    hint: "仅只读拉取已有 Dataset 最新条目，绝不主动启动 Actor。",
    keyEnv: "APIFY_TOKEN",
  },
};

export function SourcesPage({
  state,
  onRefresh,
  onToast,
  onOpenImport,
}: {
  state: BootstrapState;
  onRefresh: () => Promise<void>;
  onToast: (m: string, tone?: "info" | "success" | "error") => void;
  onOpenImport: () => void;
}) {
  const [platform, setPlatform] = useState(state.config.market_locale === "en-US" ? "reddit" : "appstore");
  const [query, setQuery] = useState(
    state.config.market_locale === "en-US"
      ? `${state.config.brands[0]?.canonical_name || "EcoFlow"} warranty`
      : `cn:${state.config.brands[0]?.app_ids[0] || "452186370"}`,
  );
  const [limit, setLimit] = useState(30);
  const [interval, setInterval] = useState(0);
  const [dryDocs, setDryDocs] = useState<DocItem[] | null>(null);
  const [busy, setBusy] = useState(false);

  const k = state.config.category_id;
  const meta = PLATFORM_EXAMPLES[platform];

  async function dryRun() {
    setBusy(true);
    try {
      const docs = await req<DocItem[]>("POST", `/api/v1/sources/dry-run?category=${encodeURIComponent(k)}`, {
        source: platform,
        query,
      });
      setDryDocs(docs);
      onToast(`试抓返回 ${docs.length} 条标准记录（未写入正式库）`, "success");
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveAndFetch() {
    setBusy(true);
    try {
      const created = await req<{ id: string }>("POST", `/api/v1/sources?category=${encodeURIComponent(k)}`, {
        platform,
        query,
        limit,
        interval_hours: interval,
      });
      await req("POST", `/api/v1/pipeline/trigger?category=${encodeURIComponent(k)}`, {
        run_name: `抓取 · ${label(platform)} (${query})`,
        steps: ["ingest", "clean", "mine"],
        source_ids: [created.id],
        mode: "incremental",
      });
      await onRefresh();
      onToast("数据源已保存并触发增量采集", "success");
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
          <h1 className="text-lg font-semibold">模块化数据源与增量游标中心</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            每个适配器输出统一原始记录并保留完整 raw_payload，通过 (platform, native_id) 与游标水位实现幂等增量抓取。
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-blue-500 text-xs font-medium"
        >
          <Upload className="w-3.5 h-3.5" /> 手动导入 JSON / 文本
        </button>
      </div>

      {/* Add / Dry-Run Card */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">新增数据源或试抓预览 (Dry-Run)</h2>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(PLATFORM_EXAMPLES).map(([key, cfg]) => (
              <Badge key={key} tone={state.configuredSources[key] ? "green" : "amber"}>
                {cfg.title}: {state.configuredSources[key] ? "凭据就绪" : `缺 ${cfg.keyEnv}`}
              </Badge>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="来源类型"
            value={platform}
            onChange={(e) => {
              const p = e.target.value;
              setPlatform(p);
              setQuery(PLATFORM_EXAMPLES[p].placeholder);
            }}
            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          >
            {Object.entries(PLATFORM_EXAMPLES).map(([key, cfg]) => (
              <option key={key} value={key}>
                {cfg.title}
              </option>
            ))}
          </select>

          {k === "robot_vacuum" && platform === "github" && (
            <select aria-label="开源项目检索模板" value={projects.find(p => p.query === query)?.query ?? ""}
              onChange={e => { setQuery(e.target.value); setDryDocs(null); }}>
              <option value="">自定义检索</option>
              {projects.map(p => <option key={p.name} value={p.query}>{p.name} · 技术反馈</option>)}
            </select>
          )}
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={meta.placeholder}
            className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 font-mono"
          />

          <label className="inline-flex items-center gap-1.5">
            上限
            <input
              type="number"
              min={1}
              max={50}
              value={limit}
              onChange={(e) => setLimit(+e.target.value)}
              className="w-16 px-2 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono"
            />
          </label>

          <select
            value={interval}
            onChange={(e) => setInterval(+e.target.value)}
            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          >
            {[0, 1, 6, 12, 24, 168].map((h) => (
              <option key={h} value={h}>
                {h ? `每 ${h} 小时` : "仅手动"}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await req<{ ok: boolean; latency_ms: number; detail: string }>(
                  "POST",
                  `/api/v1/sources/test?category=${encodeURIComponent(k)}`,
                  { platform },
                );
                onToast(`${res.detail} · ${res.latency_ms}ms`, "success");
              } catch (e) {
                onToast((e as Error).message, "error");
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-emerald-500"
          >
            <Zap className="w-3.5 h-3.5 text-emerald-500" /> 测连通性
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void dryRun()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-blue-600/10 text-blue-700 dark:text-blue-300 font-medium"
          >
            <Search className="w-3.5 h-3.5" /> 试抓 5 条
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void saveAndFetch()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium"
          >
            <Plus className="w-3.5 h-3.5" /> 保存并抓取
          </button>
        </div>

        <p className="text-[11px] text-slate-500">{meta.hint}</p>

        {platform === "appstore" && (
          <div className="flex flex-wrap gap-1.5">
            {state.config.brands.flatMap((b) =>
              b.app_ids.map((aid) => (
                <button
                  key={aid}
                  type="button"
                  onClick={() => setQuery(`cn:${aid}`)}
                  className="px-2 py-1 rounded border border-slate-200 dark:border-zinc-800 hover:border-blue-500 font-mono text-[11px]"
                >
                  {b.canonical_name} · {aid}
                </button>
              )),
            )}
          </div>
        )}
      </section>

      {/* Saved Sources */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3 text-xs">
        <h2 className="text-sm font-semibold">已配置数据源 ({state.sources.length})</h2>
        {!state.sources.length ? (
          <div className="py-6 text-center text-slate-400">当前赛道暂无已保存数据源，请在上方添加并试抓。</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {state.sources.map((src) => (
              <div key={src.id} className="p-3.5 rounded-lg border border-slate-200 dark:border-zinc-800 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{src.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">
                      {label(src.platform)} · 每次 {src.max_items_per_run} 条 · {src.interval_hours ? `每 ${src.interval_hours}h` : "手动"}
                    </div>
                  </div>
                  <Badge tone={src.last_test_status === "ok" ? "green" : src.last_test_status === "error" ? "red" : "slate"}>
                    {src.last_test_status || "未测试"}
                  </Badge>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      await req("POST", `/api/v1/pipeline/trigger?category=${encodeURIComponent(k)}`, {
                        run_name: `增量抓取 · ${src.name}`,
                        steps: ["ingest", "clean", "mine"],
                        source_ids: [src.id],
                        mode: "incremental",
                      });
                      await onRefresh();
                      onToast("已加入流水线队列", "success");
                    }}
                    className="px-2.5 py-1 rounded bg-blue-600 text-white"
                  >
                    抓取最新
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await req("POST", `/api/v1/pipeline/trigger?category=${encodeURIComponent(k)}`, {
                        run_name: `游标续抓 · ${src.name}`,
                        steps: ["ingest", "clean", "mine"],
                        source_ids: [src.id],
                        mode: "backfill",
                      });
                      await onRefresh();
                      onToast("已按游标断点加入续抓队列", "success");
                    }}
                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-zinc-700"
                  >
                    游标下一页
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await req("DELETE", `/api/v1/sources/${encodeURIComponent(src.id)}?category=${encodeURIComponent(k)}`);
                      await onRefresh();
                    }}
                    className="ml-auto p-1 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Checkpoints Table */}
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">增量同步游标水位 (ingestion_checkpoints)</h2>
          <span className="text-[11px] font-mono text-slate-400">幂等防重入</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 text-slate-500">
              <tr>
                <th className="py-2 px-3">Checkpoint Key</th>
                <th className="py-2 px-3">最新游标</th>
                <th className="py-2 px-3">累计新增 / 去重</th>
                <th className="py-2 px-3">上次更新</th>
                <th className="py-2 px-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
              {state.checkpoints.map((cp) => (
                <tr key={cp.checkpoint_key}>
                  <td className="py-2 px-3 font-mono">{cp.checkpoint_key}</td>
                  <td className="py-2 px-3 font-mono text-blue-600 dark:text-blue-400">{cp.last_cursor || "—"}</td>
                  <td className="py-2 px-3 font-mono">
                    +{cp.total_fetched_count} / 跳过 {cp.duplicate_count}
                  </td>
                  <td className="py-2 px-3 font-mono text-slate-400">{shortTime(cp.updated_at)}</td>
                  <td className="py-2 px-3 text-right">
                    <button
                      type="button"
                      onClick={async () => {
                        await req("POST", `/api/v1/checkpoints/reset?category=${encodeURIComponent(k)}`, {
                          checkpoint_key: cp.checkpoint_key,
                        });
                        await onRefresh();
                        onToast("游标已重置", "info");
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-zinc-700"
                    >
                      <RefreshCw className="w-3 h-3" /> 重置
                    </button>
                  </td>
                </tr>
              ))}
              {!state.checkpoints.length && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    暂无增量游标记录
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <SlideDrawer
        open={dryDocs !== null}
        onClose={() => setDryDocs(null)}
        title={`试抓预览 · ${label(platform)} (${dryDocs?.length || 0} 条)`}
        subtitle="Dry-Run 不会写入数据库"
      >
        {dryDocs && !dryDocs.length && <p className="text-xs text-slate-400">未抓到匹配条目</p>}
        {dryDocs?.map((d, i) => (
          <div key={i} className="p-3 rounded-lg border border-slate-200 dark:border-zinc-800 text-xs space-y-1">
            <div className="font-mono text-[11px] text-slate-400">
              #{i + 1} · {d.native_id} · {d.published_at?.slice(0, 10) || "无日期"}
            </div>
            {d.title && <div className="font-semibold">{d.title}</div>}
            <p className="text-slate-700 dark:text-zinc-200">{d.body}</p>
            <JsonViewer value={d} title="查看标准 RawDocument DTO" />
          </div>
        ))}
      </SlideDrawer>
    </div>
  );
}
