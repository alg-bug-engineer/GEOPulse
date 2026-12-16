import { createDoubaoSseParser, doubaoSearch } from "../../shared/adapters/doubao-sse-parser.js";
import { normalizeCitationUrl } from "../../shared/parsers/citation-normalizer.js";
import rules from "../../shared/adapters/default-rules.json" with { type: "json" };

const list = (value) => (Array.isArray(value) ? value : []);

function* frames(body) {
  let event = "";
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (!line) event = "";
    if (!line.startsWith("data:")) continue;
    try {
      let value = JSON.parse(line.slice(5));
      if (typeof value.event_data === "string") value = JSON.parse(value.event_data);
      yield { event, value };
    } catch {
      /* Unparsed frames stay in the local archive. */
    }
  }
}

function doubao(bodies, { query, source }) {
  const search = doubaoSearch(bodies);
  let summary = search.summary;
  search.queries.forEach(query);
  for (const body of bodies) {
    const parsed = createDoubaoSseParser().parseFullSseBody(body);
    parsed.fanoutQueries.forEach(query);
    for (const { value } of frames(body)) {
      for (const patch of list(value?.patch_op)) {
        for (const block of list(patch?.patch_value?.content_block)) {
          const group = block?.content?.search_query_result_block;
          if (!group) continue;
          if (typeof group.summary === "string") summary ||= group.summary;
          list(group.queries).forEach(query);
          for (const item of list(group.results)) {
            const card = item?.text_card || item?.video_card;
            if (!card) continue;
            source({
              url: card.main_site_url || card.url || card.share_url,
              title: card.title || card.video_captions,
              snippet: card.snippet || card.summary,
              index: card.index,
            });
          }
        }
      }
    }
    parsed.retrievedUrls.forEach(source);
  }
  search.sources.forEach(source);
  return { summary };
}

// DeepSeek publishes search terms at the start, clears them when the search
// finishes, and may repeat entire lists in both batch patches and snapshots.
function deepseek(bodies, { query, source }) {
  let summary = "",
    answerMarkdown = "";
  let streamingResponse = false;
  function visit(part) {
    if (!part || typeof part !== "object") return;
    if (Array.isArray(part)) {
      part.forEach(visit);
      return;
    }
    if (part.type === "SEARCH" || part.type === "THINK" || part.type === "RESPONSE")
      streamingResponse = part.type === "RESPONSE";
    if (part.type === "SEARCH" && typeof part.content === "string") summary = part.content;
    if (part.type === "RESPONSE" && typeof part.content === "string") answerMarkdown = part.content;
    const field = typeof part.p === "string" ? part.p.split("/").at(-1) : undefined;
    const queries = part.queries || (field === "queries" && part.v);
    const results = part.results || (field === "results" && part.v);
    if (Array.isArray(queries)) queries.forEach(query);
    if (Array.isArray(results))
      for (const r of results) {
        if (!r) continue;
        source({
          url: r.url,
          title: r.title,
          snippet: r.snippet,
          index: r.cite_index,
          queryIndexes: r.query_indexes,
          publishedAt: r.published_at,
          site: r.site_name,
        });
      }
    visit(part.v);
    visit(part.response);
    visit(part.fragments);
  }
  // Some replies never send a final fragments SET. Compact deltas inherit
  // the path and operation until the next explicit patch.
  let best = "";
  for (const body of bodies) {
    streamingResponse = false;
    answerMarkdown = "";
    let append = false;
    for (const { value } of frames(body)) {
      if (!value || typeof value !== "object") continue;
      if (value.p !== undefined || value.o !== undefined)
        append = value.p === "response/fragments/-1/content" && value.o === "APPEND";
      if (append && streamingResponse && typeof value.v === "string") answerMarkdown += value.v;
      visit(value);
    }
    if (answerMarkdown.length > best.length) best = answerMarkdown;
  }
  answerMarkdown = best;
  return { summary, answerMarkdown };
}

export function normalize(input) {
  const { platform, prompt, raw } = input;
  const page = raw.page || {};
  const answer = page.answer || page.partialAnswer || "";
  const conversationUrl = raw.conversationUrl || page.conversationUrl || "";
  const bodies = [
    ...new Set(
      [...(raw.dom?.fetchSseBodies || []), ...(page.fetchSseBodies || []), ...(raw.cdpBodies || [])].filter(
        Boolean,
      ),
    ),
  ];
  const warnings = [];
  const streamComplete = bodies.some((body) =>
    platform === "doubao"
      ? /^event: *SSE_REPLY_END\s*$/m.test(body) || /"event_type"\s*:\s*2003\b/.test(body)
      : /^event: *close\s*$/m.test(body) || /^data: *\[DONE\]\s*$/m.test(body),
  );
  if (bodies.length && !streamComplete) warnings.push("未观测到平台流结束事件，可能存在缺漏");

  const urls = new Map(),
    cited = new Map(),
    terms = new Set();
  const methods = {
    query(value) {
      const text = typeof value === "string" ? value : value?.query || value?.text;
      if (typeof text === "string" && text.trim()) terms.add(text.trim());
    },
    source(item) {
      const norm = normalizeCitationUrl(item?.url);
      if (!norm || urls.has(norm.url)) return;
      urls.set(norm.url, {
        ...item,
        url: norm.url,
        title: item.title || norm.domain,
        rank: urls.size + 1,
      });
    },
  };
  let summary, answerMarkdown;
  try {
    ({ summary, answerMarkdown } = (platform === "doubao" ? doubao : deepseek)(bodies, methods));
  } catch {
    // Provider schema drift must not discard an otherwise valid reply.
    warnings.push("平台响应格式有变化，检索信息可能不完整，请核对原始流");
  }
  const queries = [...terms];
  const results = [...urls.values()].map((item) => ({
    ...item,
    ...(Array.isArray(item.queryIndexes)
      ? { queries: item.queryIndexes.map((i) => queries[i]).filter(Boolean) }
      : {}),
  }));
  function cite(item, via) {
    const norm = normalizeCitationUrl(item?.url);
    if (!norm || cited.has(norm.url)) return;
    const result = urls.get(norm.url);
    cited.set(norm.url, {
      url: norm.url,
      title: result?.title || item.title || norm.domain,
      rank: cited.size + 1,
      resultRank: result?.rank,
      via,
    });
  }
  // Search-only URLs never imply a citation. Retain explicit answer links
  // even if they are missing from the platform's search list.
  for (const item of list(page.citations)) cite(item, "answer-link");
  if (answerMarkdown) {
    for (const match of answerMarkdown.matchAll(/\[citation:(\d+)\]/g)) {
      const item = results.find((r) => r.index === Number(match[1]));
      if (item) cite(item, "citation-marker");
    }
  }
  if (!bodies.length) warnings.push("仅收到页面回答，未获取到本轮响应流");
  if (bodies.some((s) => s.includes("[INVALID_FRAME]") || s.includes("已截断]")))
    warnings.push("响应中有不完整或无法解析的帧");
  if (!queries.length) warnings.push("未观测到搜索词");
  if (!results.length) warnings.push("未观测到搜索结果");
  if (!conversationUrl) warnings.push("未观测到会话链接");
  const searchSummary = summary || page.searchSummary || "";
  const termsCount = searchSummary.match(/(\d+)\s*个关键词/)?.[1];
  if (termsCount && Number(termsCount) !== queries.length)
    warnings.push("页面显示的搜索词数量与已解析独立词数不同");
  const count = searchSummary.match(/(\d+)\s*(?:篇资料|个网页)/)?.[1];
  if (count && Number(count) !== results.length)
    warnings.push("页面显示的搜索结果数量与已解析独立网址数量不同");
  return {
    ...input,
    streamComplete,
    adapterVersion: rules.version,
    conversationUrl,
    answer,
    answerMarkdown,
    messages: [
      { role: "user", content: prompt },
      ...(answer ? [{ role: "assistant", content: answer }] : []),
    ],
    searchSummary,
    queries,
    results,
    citations: [...cited.values()],
    warnings,
  };
}
