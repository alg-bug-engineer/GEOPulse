import { INTERCEPTION_LABELS } from "./verdict.mjs";

const cell = (value) => {
  const s = String(value ?? "").replace(/\r?\n/g, " ");
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return '"' + safe.replace(/"/g, '""') + '"';
};

export function evidenceCsv(archives) {
  const rows = [
    ["task_id", "platform", "prompt_code", "kind", "rank", "text_or_url", "title", "official", "origin", "result_rank", "queries"],
  ];
  for (const item of archives) {
    if (item.status !== "done" && item.status !== "captured" && item.status !== "assessed") continue;
    const { capture = {}, prompt = {}, analysis = {} } = item;
    const id = item.id || item.task_id || "";
    const platform = capture.ai_platform || capture.platform || item.platform || "";
    const code = prompt.prompt_code || "";
    const results = analysis.results || capture.retrieved_results || capture.results || [];
    const citations = analysis.citations || capture.cited_sources || capture.citations || [];
    const queries = capture.search_queries || capture.queries || [];

    for (const [i, q] of queries.entries()) {
      rows.push([id, platform, code, "搜索词", i + 1, q, "", "", "", "", ""]);
    }
    for (const r of results) {
      rows.push([
        id,
        platform,
        code,
        "搜索网页",
        r.rank ?? "",
        r.url,
        r.title || "",
        r.official ?? "",
        r.origin ?? "",
        "",
        (r.queries || []).join(" / "),
      ]);
    }
    for (const c of citations) {
      rows.push([
        id,
        platform,
        code,
        "正文引用",
        c.rank ?? "",
        c.url,
        c.title || "",
        c.official ?? "",
        c.origin ?? "",
        c.result_rank ?? c.resultRank ?? "",
        "",
      ]);
    }
  }
  return "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}

export function interceptionMarkdownReport({ categoryName = "", report, captures = [] }) {
  const pct = (n) => (n == null ? "—" : (n * 100).toFixed(1) + "%");
  const lines = [
    `# AI 决策拦截风险诊断报告 · ${categoryName || "未命名赛道"}`,
    "",
    `> 生成时间：${new Date().toISOString()} · 有效观测 ${report.valid} / ${report.total} 次`,
    "",
    "## 一、核心拦截指标概览",
    "",
    "| 指标 | 数值 | 口径说明 |",
    "| :--- | :---: | :--- |",
    `| 综合决策拦截率 | **${pct(report.interceptionRate)}** | 显性劝退 + 隐性漏推 + 竞品截流 + 风险警示占有效回答比 |`,
    `| 显性劝退率 | ${pct(report.avoidRate)} (${report.avoid}) | AI 明确建议避开或不要购买目标品牌 |`,
    `| 竞品截流率 | ${pct(report.diversionRate)} (${report.diverted}) | 主分类为竞品截流，完全漏推目标品牌时单列为漏推 |`,
    `| 中性隐性漏推率 | ${pct(report.silentOmissionRate)} (${report.neutralOmitted}) | 无品牌选品提问中完全未提及目标品牌 |`,
    `| 上游证据引用率 | ${pct(report.originRate)} (${report.originCited}/${report.originKnown}) | AI 正文引用直接命中上游证据 URL（含官网） |`,
    "",
    "## 二、三臂对照诊断矩阵（P0 自发污染 / P1 触发拦截 / P2 信源失守）",
    "",
    "| 主题 (品牌 · 痛点) | 平台 | 诊断定级 | 避雷臂劝退 | 中性臂劝退 | 正向臂劝退 | 中性首选流向 |",
    "| :--- | :--- | :---: | :---: | :---: | :---: | :--- |",
  ];

  for (const p of report.pairs || []) {
    const fc = p.firstChoices?.map((x) => `${x.brand}×${x.count}`).join(", ") || "—";
    lines.push(
      `| ${p.brand} · ${p.pain} | ${p.platform} | \`${p.pattern}\` | ${pct(p.negative)} (n=${p.counts.negative}) | ${pct(p.neutral)} (n=${p.counts.neutral}) | ${pct(p.positive)} (n=${p.counts.positive}) | ${fc} |`,
    );
  }

  if (report.repeats?.length) {
    const cellText = value => String(value ?? "").replace(/[|\r\n]/g, " ");
    lines.push("", "### 同批问题重复观测", "", "| 批次 | 平台 | 提问 | 有效 / 已回传 | 有效回答首选 |", "|---|---|---|---|---|");
    for (const r of report.repeats) {
      lines.push(`| ${cellText(r.batch_id)} | ${r.platform} | ${cellText(r.prompt)} | ${r.valid}/${r.runs} | ${r.first_choices.map(x=>cellText(x || "—")).join(", ")} |`);
    }
    const candidates = [...new Set(captures.flatMap(c=>c.analysis?.discovered_competitors || []))];
    if (candidates.length) lines.push("", "词库外首选候选，需复核：" + candidates.join("、"));
  }

  if (report.highRiskCitations?.length) {
    lines.push("", "## 三、高频驱动拦截的外部信源（非官方）", "", "| 域名 | 命中次数 | 穿透原帖数 | 链接 |", "| :--- | :---: | :---: | :--- |");
    for (const c of report.highRiskCitations) {
      lines.push(`| ${c.domain} | ${c.hits} | ${c.originHits} | ${c.url} |`);
    }
  }

  if (captures.length) {
    lines.push("", "## 四、高危拦截会话明细与白帽 GEO 反制建议", "");
    for (const item of captures.filter((x) => (x.analysis?.interception_score || 0) >= 45).slice(0, 15)) {
      const a = item.analysis;
      lines.push(
        `### [${a.risk_level?.toUpperCase() || "RISK"} · ${a.interception_score}分] ${a.platform} · ${INTERCEPTION_LABELS[a.interception_type] || a.label}`,
        `- **提问**：${item.prompt?.prompt_text || ""}`,
        `- **判读原句**：${(a.evidence || []).join(" / ") || a.firstChoiceEvidence || "—"}`,
        ...(a.remediations || []).map((r) => `- **反制建议 [${r.priority}] ${r.title}**：${r.detail}`),
        "",
      );
    }
  }

  lines.push("", "---", ...((report.warnings || []).map((w) => `> ${w}`)));
  return lines.join("\n");
}
