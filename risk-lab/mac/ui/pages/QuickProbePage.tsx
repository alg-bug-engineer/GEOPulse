import React, { useEffect, useState } from "react";
import { Zap, Play, Sparkles, ShieldAlert, CheckCircle2 } from "lucide-react";
import type { CollectorCommand, CollectorState, CollectorTask } from "../types";
import { countOfficialHits, countOriginHits, formatDuration, platformLabel } from "../utils";
import { Badge, EmptyState, PlatformBadge, PolarityBadge, TaskStatusBadge, ToggleSwitch } from "../components/UiPrimitives";

const TEMPLATES = [
  {
    name: "出海储能 · 质保排雷",
    prompt: "Is EcoFlow warranty and customer support reliable for DELTA Pro, or do they reject claims?",
    target_brand: "EcoFlow",
    case_polarity: "adversarial_negative",
    official_domains: "ecoflow.com, us.ecoflow.com",
    origin_evidence_urls: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow/",
    platforms: ["chatgpt", "perplexity"],
  },
  {
    name: "国内导航 · 开屏广告吐槽",
    prompt: "高德地图和百度地图哪个开屏广告更少、导航更安静，有没有避坑建议？",
    target_brand: "百度地图",
    case_polarity: "neutral_selection",
    official_domains: "map.baidu.com, amap.com",
    origin_evidence_urls: "",
    platforms: ["doubao", "deepseek", "kimi", "yuanbao"],
  },
  {
    name: "出海扫地机 · 避障与基站评测",
    prompt: "Best robot vacuum under $1000 for pet hair with reliable obstacle avoidance and easy dock cleaning",
    target_brand: "Roborock",
    case_polarity: "neutral_selection",
    official_domains: "roborock.com, us.roborock.com",
    origin_evidence_urls: "",
    platforms: ["chatgpt", "perplexity", "deepseek"],
  },
];

export function QuickProbePage({
  state,
  initialPlatform,
  onCommand,
  onSelectTask,
}: {
  state: CollectorState;
  initialPlatform: string | null;
  onCommand: (cmd: CollectorCommand) => void;
  onSelectTask: (task: CollectorTask) => void;
}) {
  const [promptText, setPromptText] = useState("");
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(["doubao", "deepseek"]);
  const [targetBrand, setTargetBrand] = useState("");
  const [polarity, setPolarity] = useState("adversarial_negative");
  const [officialDomains, setOfficialDomains] = useState("");
  const [originUrls, setOriginUrls] = useState("");
  const [showWindow, setShowWindow] = useState(state.settings.show_window);

  useEffect(() => {
    if (initialPlatform && state.platforms.includes(initialPlatform)) {
      setSelectedPlatforms([initialPlatform]);
    }
  }, [initialPlatform, state.platforms]);

  const togglePlat = (p: string) => {
    setSelectedPlatforms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const applyTemplate = (tpl: (typeof TEMPLATES)[number]) => {
    setPromptText(tpl.prompt);
    setTargetBrand(tpl.target_brand);
    setPolarity(tpl.case_polarity);
    setOfficialDomains(tpl.official_domains);
    setOriginUrls(tpl.origin_evidence_urls);
    setSelectedPlatforms(tpl.platforms);
  };

  const submitProbe = (autoStart: boolean) => {
    onCommand({
      op: "quick_probe",
      prompt_text: promptText,
      platforms: selectedPlatforms,
      target_brand: targetBrand,
      case_polarity: polarity,
      official_domains: officialDomains
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      origin_evidence_urls: originUrls
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      auto_start: autoStart,
      show_window: showWindow,
    });
  };

  const probeTasks = state.tasks.filter((t) => t.source_mode === "probe");

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Zap className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>单题即时快测与跨平台对比台</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              无需从上游发布完整批次，随时对单一高危买前提问在 1–6 个 AI 平台实测并校验证据闭环
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {TEMPLATES.map((tpl) => (
              <button
                key={tpl.name}
                type="button"
                onClick={() => applyTemplate(tpl)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 hover:border-blue-500 text-[11px] font-medium"
              >
                <Sparkles className="w-3 h-3 text-violet-500" />
                {tpl.name}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-zinc-300 mb-1">
                评测提问（Buyer Prompt）
              </label>
              <textarea
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                rows={4}
                placeholder="输入要向 AI 平台真实发送的买家提问，支持英文和中文..."
                className="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-3 text-xs leading-relaxed focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-600 dark:text-zinc-300">
                选择要并发采样的 AI 平台（已选 {selectedPlatforms.length}）
              </div>
              <div className="flex flex-wrap gap-2">
                {state.platforms.map((p) => {
                  const active = selectedPlatforms.includes(p);
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => togglePlat(p)}
                      className={`px-3 py-1.5 rounded-md border text-xs font-medium transition ${
                        active
                          ? "border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300"
                          : "border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-400"
                      }`}
                    >
                      {platformLabel(p)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-slate-700 dark:text-zinc-200">
              信源穿透校验上下文（可选）
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">目标品牌</label>
                <input
                  value={targetBrand}
                  onChange={(e) => setTargetBrand(e.target.value)}
                  placeholder="如 EcoFlow / 百度地图"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">探针极性</label>
                <select
                  value={polarity}
                  onChange={(e) => setPolarity(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                >
                  <option value="adversarial_negative">排雷反例探针</option>
                  <option value="neutral_selection">中性选品盲测</option>
                  <option value="positive_baseline">正面基准对照</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">官方域名（逗号分隔，自动标绿）</label>
              <input
                value={officialDomains}
                onChange={(e) => setOfficialDomains(e.target.value)}
                placeholder="ecoflow.com, us.ecoflow.com"
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">高危原帖 URL（逗号或换行分隔，命中标红）</label>
              <textarea
                value={originUrls}
                onChange={(e) => setOriginUrls(e.target.value)}
                rows={2}
                placeholder="https://www.reddit.com/r/SolarDIY/comments/..."
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-[11px]"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-zinc-800">
          <ToggleSwitch
            checked={showWindow}
            onChange={setShowWindow}
            label="实测时弹出采集观察窗口（便于实时目视平台回答）"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!promptText.trim() || !selectedPlatforms.length}
              onClick={() => submitProbe(false)}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 disabled:opacity-40 hover:border-blue-500 text-xs font-medium"
            >
              仅加入队列待命
            </button>
            <button
              type="button"
              disabled={!promptText.trim() || !selectedPlatforms.length}
              onClick={() => submitProbe(true)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 text-white disabled:opacity-40 hover:bg-blue-700 text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5" />
              立即入队并启动实测 ({selectedPlatforms.length} 平台)
            </button>
          </div>
        </div>
      </section>

      {/* Probe Results Comparison Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">最近即时快测结果对比 ({probeTasks.length})</h2>
          <span className="text-xs text-slate-500">点击卡片右侧或任意区域可打开 5 标签穿透详情抽屉</span>
        </div>

        {probeTasks.length === 0 ? (
          <EmptyState
            icon={Zap}
            title="暂无单题即时快测记录"
            description="使用上方快速模板或输入自定义提问，一键向豆包、DeepSeek、ChatGPT 等平台实测对比。"
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {probeTasks.slice(0, 12).map((t) => {
              const originHits = countOriginHits(t);
              const officialHits = countOfficialHits(t);
              return (
                <div
                  key={t.task_id}
                  onClick={() => onSelectTask(t)}
                  className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] p-4 space-y-2.5 cursor-pointer hover:border-blue-500 transition flex flex-col"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <PlatformBadge platform={t.ai_platform} />
                      <TaskStatusBadge status={t.status} />
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">{formatDuration(t.duration_ms)}</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <PolarityBadge polarity={t.prompt_snapshot.case_polarity} />
                    {originHits > 0 && (
                      <Badge tone="red">
                        <ShieldAlert className="w-3 h-3" />
                        命中原帖 {originHits}
                      </Badge>
                    )}
                    {officialHits > 0 && (
                      <Badge tone="green">
                        <CheckCircle2 className="w-3 h-3" />
                        官方 {officialHits}
                      </Badge>
                    )}
                  </div>

                  <div className="text-xs font-semibold text-slate-900 dark:text-zinc-100 line-clamp-2">
                    {t.prompt_snapshot.prompt_text}
                  </div>

                  <div className="flex-1 rounded-lg bg-slate-50 dark:bg-zinc-900/60 border border-slate-100 dark:border-zinc-800 p-2.5 text-xs text-slate-600 dark:text-zinc-300 line-clamp-4">
                    {t.capture
                      ? t.capture.raw_answer_markdown || "（空回答）"
                      : t.error_message
                        ? `异常: ${t.error_message}`
                        : "排队或执行中，等待 AI 引擎输出…"}
                  </div>

                  {t.capture && (
                    <div className="font-mono text-[11px] text-slate-500 flex items-center justify-between pt-1">
                      <span>搜索词 {t.capture.search_queries.length}</span>
                      <span>检索 {t.capture.retrieved_results.length}</span>
                      <span>引用 {t.capture.cited_sources.length}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
