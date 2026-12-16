import { createDoubaoSseParser, doubaoSearch } from "./adapters/doubao-sse-parser.js";
import { normalizeCitationUrl } from "./adapters/citation-normalizer.js";
import rules from "./adapters/default-rules.json" with { type: "json" };

const list = (value) => (Array.isArray(value) ? value : []);

function* frames(body) {
  let event = "";
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (!line) event = "";
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      let value = JSON.parse(payload);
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
    if (Array.isArray(results)) {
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
    }
    visit(part.v);
    visit(part.response);
    visit(part.fragments);
  }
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

// Generic structured SSE extractor for Kimi, Yuanbao, ChatGPT, and Perplexity
function genericSearchStream(bodies, { query, source }) {
  let summary = "";
  const textChunks = [];

  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    for (const qKey of ["queries", "search_queries", "web_search_queries", "searchQueries"]) {
      if (Array.isArray(node[qKey])) node[qKey].forEach(query);
    }
    if (typeof node.search_query === "string") query(node.search_query);
    if (typeof node.query === "string" && !node.url) query(node.query);

    for (const rKey of ["results", "web_results", "search_results", "webResults", "references", "sources", "search_items"]) {
      if (Array.isArray(node[rKey])) {
        for (const r of node[rKey]) {
          if (r && typeof r === "object" && (r.url || r.link || r.href)) {
            source({
              url: r.url || r.link || r.href,
              title: r.title || r.name || r.site_name,
              snippet: r.snippet || r.summary || r.content,
              index: r.index ?? r.cite_index,
            });
          }
        }
      }
    }
    if (node.metadata?.search_result && Array.isArray(node.metadata.search_result)) {
      for (const r of node.metadata.search_result) {
        if (r?.url) source({ url: r.url, title: r.title, snippet: r.snippet });
      }
    }
    if (typeof node.text === "string" && !node.url && node.event !== "ping") {
      textChunks.push(node.text);
    }
    for (const val of Object.values(node)) {
      if (val && typeof val === "object") walk(val);
    }
  }

  for (const body of bodies) {
    for (const { value } of frames(body)) walk(value);
  }
  return { summary, answerMarkdown: textChunks.join("") };
}

export function normalize(input) {
  const { platform, prompt, raw = {} } = input;
  const page = raw.page || {};
  const answer = page.answer || page.partialAnswer || "";
  const conversationUrl = raw.conversationUrl || page.conversationUrl || "";
  const bodies = [
    ...new Set(
      [...(raw.dom?.fetchSseBodies || []), ...(page.fetchSseBodies || []), ...(raw.cdpBodies || [])].filter(Boolean),
    ),
  ];

  const warnings = [];
  const streamComplete = bodies.some((body) => {
    if (platform === "doubao") return /^event: *SSE_REPLY_END\s*$/m.test(body) || /"event_type"\s*:\s*2003\b/.test(body);
    if (platform === "deepseek") return /^event: *close\s*$/m.test(body) || /^data: *\[DONE\]\s*$/m.test(body);
    return (
      /^data: *\[DONE\]\s*$/m.test(body) ||
      /^event: *(?:close|done|end|message_stream_complete)\s*$/m.test(body) ||
      /"(?:finished|is_finished|final)"\s*:\s*true/i.test(body) ||
      /"status"\s*:\s*"completed"/i.test(body)
    );
  });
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

  let summary = "",
    answerMarkdown = "";
  try {
    const parser = platform === "doubao" ? doubao : platform === "deepseek" ? deepseek : genericSearchStream;
    ({ summary, answerMarkdown } = parser(bodies, methods));
  } catch {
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
  if (termsCount && Number(termsCount) !== queries.length) warnings.push("页面显示的搜索词数量与已解析独立词数不同");
  const count = searchSummary.match(/(\d+)\s*(?:篇资料|个网页)/)?.[1];
  if (count && Number(count) !== results.length) warnings.push("页面显示的搜索结果数量与已解析独立网址数量不同");

  return {
    ...input,
    streamComplete,
    adapterVersion: rules.version,
    conversationUrl,
    answer,
    answerMarkdown: answerMarkdown || answer,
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
