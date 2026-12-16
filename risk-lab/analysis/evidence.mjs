// Keep observations that are not related to a specific result (notably
// Doubao's list of search terms) separate instead of inferring a link.
export function evidenceCsv(archives) {
  const rows = [
    [
      "任务ID",
      "批次ID",
      "平台",
      "完成时间",
      "问题ID",
      "问法",
      "提问",
      "目标品牌",
      "判读",
      "记录类型",
      "顺序",
      "内容或标题",
      "网址",
      "关联搜索词",
      "对应检索排名",
      "官方域名",
      "原证据链接命中",
      "摘要",
      "来源会话",
    ],
  ];
  for (const { id, batch_id, status, prompt, capture: c, analysis: a } of archives) {
    if (status !== "done") continue;
    const base = [
      id,
      batch_id,
      c.platform,
      c.finishedAt,
      prompt.prompt_code,
      prompt.case_polarity,
      prompt.prompt_text,
      prompt.target_brand,
      a?.label,
    ];
    for (const [i, term] of c.queries.entries())
      rows.push([...base, "搜索词", i + 1, term, "", "", "", "", "", "", c.conversationUrl]);
    for (const key of ["results", "citations"]) {
      for (const row of c[key]) {
        const result = key === "results" ? row : c.results.find((r) => r.url === row.url);
        const meta = a?.[key]?.find((x) => x.url === row.url);
        rows.push([
          ...base,
          key === "results" ? "搜索网页" : "正文引用",
          row.rank,
          row.title,
          row.url,
          result?.queries?.join(" | "),
          result?.rank,
          meta?.official,
          meta?.origin,
          result?.snippet,
          c.conversationUrl,
        ]);
      }
    }
  }
  function cell(v) {
    let s = String(v ?? "");
    if (/^\s*[-+=@]/u.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  }
  return "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
