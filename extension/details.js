// Preserve every distinct position of a source cited more than once.
function sourceLocations(link) {
  const positions = new Map();
  const occurrences = Array.isArray(link.occurrences) ? link.occurrences : [];
  for (const point of [link, ...occurrences]) {
    const position =
      Number.isInteger(point?.position) && point.position >= 0
        ? point.position
        : undefined;
    const anchorText =
      typeof point?.anchorText === "string" ? point.anchorText : "";
    if (position == null && !anchorText) continue;
    const key = position ?? anchorText;
    if (!positions.get(key)?.anchorText)
      positions.set(key, { position, anchorText });
  }
  return Array.from(positions.values()).sort(
    (a, b) => (a.position ?? Infinity) - (b.position ?? Infinity),
  );
}
// Share the same counts and warnings in the reader, Markdown and workbook.
function searchCoverage(search) {
  const expected = search?.expected ?? null;
  const actual = search?.results.length || 0;
  const ranked =
    expected != null &&
    search.results.every((r) => Number.isInteger(r.rank) && r.rank > 0);
  const covered = ranked
    ? new Set(search.results.map((r) => r.rank).filter((n) => n <= expected))
        .size
    : actual;
  const missing = expected == null ? null : Math.max(0, expected - covered);
  const state = missing
    ? "缺失 " + missing + " 条"
    : expected != null && expected < actual
      ? "数量不一致"
      : search?.complete
        ? "已收全"
        : actual
          ? "未确认收全"
          : "原页未展示结果";
  const text = [
    search?.fromHistory ? "历史快照" : "",
    expected == null ? "原页未标数量" : "原页 " + expected + " 条",
    "实采 " + actual + " 条",
    state,
  ]
    .filter(Boolean)
    .join(" · ");
  return { expected, actual, missing, state, text };
}
// Keep aggregate counters distinct from a description of a search action,
// including older snapshots which stored both in the same summaries array.
function searchNoteType(value) {
  const s = value.trim().replace(/^第\s*\d+\s*次\s*·\s*/, "");
  return /^(?:已思考\s*\d+\s*次[，,、·]?\s*)?(?:已)?搜索\s*\d+\s*次资料$/.test(
    s,
  ) ||
    /^(?:搜索到|已搜索)\s*\d+\s*(?:个网页|个页面|web pages?|results?)$/i.test(s)
    ? "搜索计数"
    : "搜索摘要";
}
// Keep page lists attached to their round. Stream events may not have one.
function collectorDetails(records) {
  function sheet(name, columns) {
    return {
      name,
      headers: [...Object.keys(columns), "分段"],
      widths: [...Object.values(columns), 12],
      rows: [],
    };
  }
  const keys = { 对话编号: 14, 平台: 15 };
  const answers = sheet("问答明细", {
    ...keys,
    轮次: 10,
    问题: 40,
    回答: 78,
    快照状态: 18,
    采集时间: 24,
    引用与链接数: 18,
    缺失引用数: 16,
    原对话: 48,
    批次开始时间: 24,
    批内序号: 14,
    原页结果数: 16,
    实采结果数: 16,
    缺失结果数: 16,
    搜索列表状态: 22,
    搜索词数: 14,
    搜索词状态: 22,
  });
  const sources = sheet("引用与链接", {
    ...keys,
    轮次: 10,
    所属消息: 14,
    来源序号: 14,
    类型: 14,
    标题: 41,
    网页标注: 26,
    域名: 28,
    网址: 64,
    采集时间: 24,
    搜索序号: 14,
    回答片段: 46,
    字符偏移: 14,
    位置说明: 22,
    网址提示: 44,
  });
  const searches = sheet("搜索记录", {
    ...keys,
    事件序号: 14,
    记录时间: 24,
    类型: 16,
    搜索词: 36,
    标题: 41,
    摘要: 60,
    域名: 28,
    网址: 64,
    轮次: 10,
    来源: 20,
    搜索序号: 14,
    列表类型: 18,
    网址提示: 44,
  });

  function urlHint(url) {
    return url?.hostname === "mp.weixin.qq.com" &&
      url.pathname === "/s" &&
      (url.searchParams.get("src") || url.searchParams.get("timestamp"))
      ? "临时链接，签名已过滤，请从原对话打开"
      : "";
  }

  // Respect Excel's cell length and line-feed limits. Never split an emoji
  // into two unpaired surrogates. Only the split fields continue on later rows.
  function maskSignatures(text) {
    return text.replace(
      /([?&](?:amp;)?(?:signature|access_token|refresh_token|api_key|auth_token|x-amz-signature)=)([a-z0-9%+_./~=-]+)/gi,
      (_, prefix, secret) => prefix + "*".repeat(secret.length),
    );
  }
  function parts(value) {
    if (typeof value !== "string") return [value];
    value = maskSignatures(value);
    const chunks = [];
    let start = 0,
      breaks = 0;
    for (let i = 0; i < value.length; i++) {
      if (i - start >= 32000 || (value[i] === "\n" && breaks >= 250)) {
        if (value.charCodeAt(i) >= 0xdc00 && value.charCodeAt(i) <= 0xdfff) i--;
        chunks.push(value.slice(start, i));
        start = i;
        breaks = 0;
      }
      if (value[i] === "\n") breaks++;
    }
    chunks.push(value.slice(start));
    return chunks;
  }
  function append(target, key, fields) {
    const cells = fields.map(parts);
    const total = Math.max(...cells.map((v) => v.length));
    for (let i = 0; i < total; i++) {
      target.rows.push([
        ...key,
        ...cells.map((v) => v[i] ?? ""),
        i + 1 + "/" + total,
      ]);
    }
  }
  function time(at) {
    if (!Number.isFinite(at)) return "";
    const date = new Date(at);
    const pad = (n) => String(n).padStart(2, "0");
    return (
      [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join(
        "-",
      ) +
      " " +
      [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(":")
    );
  }
  function rounds(turns) {
    const pairs = [];
    for (const turn of turns) {
      if (turn.role === "user") pairs.push({ question: turn });
      else if (turn.role === "assistant") {
        if (!pairs.length || pairs.at(-1).answer) pairs.push({});
        pairs.at(-1).answer = turn;
      }
    }
    // Some old captures consist only of search events. Keep a parent row.
    return pairs.length ? pairs : [{}];
  }
  records.forEach(({ record, status }, index) => {
    const id = ["D" + String(index + 1).padStart(4, "0"), record.platform];
    const saved = time(record.at);
    let eventNumber = 0;
    function emitSearch(event, round) {
      const key = [...id, ++eventNumber, time(event.at ?? record.at)];
      const source = !round
        ? event.stream === "history"
          ? "原对话响应"
          : /^xhr_/.test(event.stream || "")
            ? "对话流 · XHR SSE"
            : "对话流"
        : event.fromHistory
          ? "历史快照"
          : "原页";
      function row(type, query, summary, url, title, rank) {
        const address = url ? new URL(url) : null;
        append(
          searches,
          [...key, type],
          [
            query,
            title,
            summary,
            address?.hostname,
            url,
            round,
            source,
            rank,
            event.kind,
            urlHint(address),
          ],
        );
      }
      for (const query of event.queries) row("搜索词", query);
      for (const summary of event.summaries || [])
        row(searchNoteType(summary), "", summary);
      for (const result of event.results)
        row(
          "搜索结果",
          "",
          result.snippet,
          result.url,
          result.title,
          result.rank,
        );
      for (const url of event.urls || []) row("候选链接", "", "", url);
    }
    const pairs = rounds(record.turns);
    const evidence =
      record.taskId || pairs.length === 1 ? record.evidence || [] : [];
    const streamQueries = evidence.flatMap((event) => event.queries);
    const streamNotes = evidence.flatMap((event) => event.summaries || []);
    pairs.forEach(({ question, answer }, n) => {
      const round = [...id, n + 1];
      const state = status || (answer?.text ? "已有回答" : "未记录回答");
      const count = (question?.links.length || 0) + (answer?.links.length || 0);
      const search = answer?.search || question?.search;
      const coverage = searchCoverage(search);
      const queries = new Set([...streamQueries, ...(search?.queries || [])]);
      const notes = [...streamNotes, ...(search?.summaries || [])];
      const wordStatus = queries.size
        ? "明确检索词"
        : notes.some((s) => searchNoteType(s) === "搜索摘要")
          ? "仅搜索摘要"
          : notes.length
            ? "仅搜索计数"
            : "未观察到搜索词";
      append(answers, round, [
        question?.text,
        answer?.text,
        state,
        saved,
        count,
        answer?.missingSources || 0,
        record.page,
        time(record.batchAt),
        record.batchOrder,
        coverage.expected,
        search ? coverage.actual : "",
        coverage.missing,
        search ? coverage.state : "未记录原页列表",
        queries.size,
        wordStatus,
      ]);
      for (const turn of [question, answer]) {
        if (turn?.search) emitSearch(turn.search, n + 1);
        const text = turn?.text || "";
        const masked = maskSignatures(text);
        turn?.links.forEach((link, i) => {
          const locations = sourceLocations(link);
          const address = new URL(link.url);
          const type = link.citation
            ? "引用"
            : link.kind === "result"
              ? "搜索结果"
              : "链接";
          append(
            sources,
            [...round, turn === question ? "问题" : "回答", i + 1],
            [
              type,
              link.title,
              link.label,
              address.hostname,
              link.url,
              saved,
              link.rank,
              locations
                .map((p) => {
                  // A saved excerpt may start halfway through a signature.
                  // Cut a fresh excerpt after masking the entire answer.
                  const snippet =
                    text === masked
                      ? p.anchorText
                      : p.position == null
                        ? ""
                        : masked.slice(
                            Math.max(0, p.position - 62),
                            p.position + 45,
                          );
                  return snippet.replace(/[\r\n]+/g, " ");
                })
                .join("\n"),
              locations.map((p) => p.position ?? "").join("\n"),
              link.citation && !locations.some((p) => p.position != null)
                ? "未展示正文位置"
                : "",
              urlHint(address),
            ],
          );
        });
      }
    });
    for (const event of record.evidence || []) emitSearch(event);
  });
  return [answers, sources, searches];
}
