/**
 * BrandCiteLab Network SSE Interceptor (运行在页面 MAIN 环境)
 * 仅在记录时读取页面本身发起的同源聊天流。按结构化字段提取检索证据，
 * 不保存整包、请求参数或身份头。最终回答和引用由页面采集器核实。
 */
if (!window.__GEO_PULSE_SSE_INTERCEPTOR__) {
  window.__GEO_PULSE_SSE_INTERCEPTOR__ = true;

  const host = window.location.hostname;
  const resultKeys = new Set([
    "searchresult",
    "searchresults",
    "websearchresults",
    "webresults",
    "searchitems",
    "references",
    "sources",
    ...({
      "www.doubao.com": ["searchresultlist", "searchresultitems"],
      "yuanbao.tencent.com": ["reflist", "referencelist", "docs"],
      "kimi.moonshot.cn": ["refs"],
      "www.kimi.com": ["refs"],
      "chatgpt.com": ["entries", "searchresultgroup", "contentreferences"],
    }[host] || []),
  ]);
  let captureEpoch = 0;
  let observing = false;
  // Organic streams are restricted to the current, explicitly enabled page.
  // The marker separates delayed page messages. It is NOT a storage grant.
  let organic = "";
  const readers = new Set();
  function stopObservation() {
    observing = false;
    organic = "";
    captureEpoch++;
    for (const reader of readers) reader.cancel().catch(() => {});
    readers.clear();
  }
  window.addEventListener("bcl-patrol-stream-begin", () => {
    stopObservation();
    observing = true;
  });
  window.addEventListener("bcl-patrol-stream-end", stopObservation);
  if (host === "www.doubao.com" || host === "chat.deepseek.com") {
    window.addEventListener("bcl-organic-stream-begin", (event) => {
      if (typeof event.detail !== "string" || !/^[\da-f-]{36}$/.test(event.detail)) return;
      stopObservation();
      organic = event.detail;
      observing = true;
    });
    window.addEventListener("bcl-organic-stream-end", () => {
      if (organic) stopObservation();
    });
  }
  const origFetch = window.fetch;
  const chatPath =
    /(?:^|[./_-])(?:chat|completions?|conversations?|ask|reply|messages?)(?:[./_-]|$)/i;
  const sensitive =
    /(?:\b(?:authorization|cookie|password|api[-_]?key|(?:access[-_]?|refresh[-_]?)?token|session(?:[._-]?id)?|(?:php)?sess[._-]?id|sid|secret)\s*[:=]|\bbearer\s+\S+)/i;
  const keyOf = (key) =>
    typeof key === "string" ? key.toLowerCase().replace(/[_-]/g, "") : "";
  const queryKey =
    /^(?:web)?search(?:quer(?:y|ies|ylist)|keywords?|words?|terms?)$/;
  const searchGroup =
    /^(?:websearch|search|searchplus|searchblock|searchqueryresultblock|searchinfo|searchdata|searchtool|searchresponse|websearchtool|searchresultgroup)$/;
  const searchField = /^(?:query|queries|querylist|keywords?|terms?|words?)$/;
  const notSearch =
    /^(?:user|human|prompt|question|answer|think|thinking|reasoning|suggest|suggestion)(?:block|message|delta)?$/;
  const containers = new Set([
    "eventdata",
    "data",
    "payload",
    "message",
    "msg",
    "metadata",
    "content",
    "response",
    "fragments",
    "patchop",
    "patchvalue",
    "contentblock",
    "v",
    "tool",
    "toolcall",
    "toolcalls",
    "toolresult",
    "function",
    "delta",
    "block",
    "blocks",
  ]);
  function privateContext(node) {
    return (
      node.user_type === 1 ||
      node.user_type === "1" ||
      (host === "chat.deepseek.com" && keyOf(node.type) === "response") ||
      [node.type, node.event, node.role, node.author?.role, node.author].some(
        (value) => notSearch.test(keyOf(value)),
      )
    );
  }
  function publicText(value, max) {
    if (
      typeof value !== "string" ||
      sensitive.test(value) ||
      /^\s*[{[]\s*["{]/.test(value)
    )
      return "";
    return value.trim().slice(0, max);
  }
  function publicLink(value) {
    if (typeof value !== "string" || value.length > 4096) return;
    try {
      const url = new URL(value);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password)
        return;
      for (const key of [...url.searchParams.keys()]) {
        if (
          /token|password|secret|cookie|signature|authorization|session|sess[_.-]?id|^(?:sid|sign|key|api_key|did|iid|device_id)$/i.test(
            key,
          )
        )
          url.searchParams.delete(key);
      }
      if (sensitive.test(url.hash)) url.hash = "";
      return url.href;
    } catch {}
  }

  // Only structured search fields are evidence. A bare "query" may be the
  // user's prompt; prose, reasoning and embedded examples are never searched.
  function createEvidenceReader(streamId) {
    let packet = 0;
    const ranks = new Map();
    const seenQueries = new Set(),
      seenCards = new Map();
    return function read(data, event = "") {
      if (notSearch.test(keyOf(event))) return;
      const queries = new Set(),
        summaries = new Set(),
        results = new Map(),
        urls = new Set();
      let budget = 12000;
      function parse(value) {
        if (typeof value !== "string") return value;
        if (!/^\s*[{[]/.test(value)) return;
        try {
          return JSON.parse(value);
        } catch {}
      }
      function terms(value, depth) {
        if (depth > 14 || --budget < 0 || queries.size >= 300) return;
        if (typeof value === "string" && /^\s*[{[]\s*["{]/.test(value)) {
          const nested = parse(value);
          if (nested) terms(nested, depth + 1);
        } else if (Array.isArray(value)) {
          for (const item of value) {
            terms(item, depth + 1);
            if (budget < 0) break;
          }
        } else if (value && typeof value === "object") {
          if (privateContext(value)) return;
          const match = Object.keys(value).find(
            (k) =>
              searchField.test(keyOf(k)) ||
              queryKey.test(keyOf(k)) ||
              /^(q|querytext)$/.test(keyOf(k)),
          );
          terms(match ? value[match] : (value.text ?? value.value), depth + 1);
        } else {
          const text = publicText(value, 500);
          if (text) queries.add(text);
        }
      }
      function cards(value, depth, videoBlock = false) {
        if (depth > 16 || --budget < 0) return;
        const item = parse(value);
        if (!item || typeof item !== "object" || privateContext(item)) return;
        if (Array.isArray(item)) {
          for (const child of item) {
            cards(child, depth + 1, videoBlock);
            if (budget < 0) break;
          }
          return;
        }
        // Doubao text/video cards may carry thumbnail URLs alongside the real
        // destination. Only use the target, never arbitrary nested URL fields.
        const card =
          item.text_card ||
          item.video_card ||
          item.video ||
          item.video_info ||
          (!item.url && (item.web_site || item.webSite)) ||
          item;
        if (card !== item && privateContext(card)) return;
        const doubao = host === "www.doubao.com" || host === "doubao.com";
        const video = doubao && (videoBlock || item.video || item.video_info);
        // A result can carry its own explicit search_query. Do not confuse
        // a generic "query", title or snippet on that same card with a term.
        for (const source of card === item ? [item] : [item, card])
          for (const [key, value] of Object.entries(source))
            if (queryKey.test(keyOf(key))) terms(value, depth + 1);
        const url = publicLink(
          card.main_site_url ||
            (video && (item.share_url || card.share_url)) ||
            card.url ||
            card.href ||
            card.link ||
            card.share_url ||
            (doubao && item.video_card && item.share_url) ||
            card.ref_url ||
            card.refUrl ||
            card.source_url ||
            card.sourceUrl,
        );
        if (url) {
          const rank = organic && host === "chat.deepseek.com"
            ? card.cite_index ?? item.cite_index ?? card.rank ?? item.rank
            : card.rank ?? item.rank;
          const explicit = Number.isSafeInteger(rank) && rank > 0;
          const key = organic && explicit ? rank + ":" + url : url;
          if (!ranks.has(key) && ranks.size >= 2000) return;
          if (!ranks.has(key))
            ranks.set(
              key,
              !organic && explicit ? rank : ranks.size + 1,
            );
          const previous = results.get(key);
          results.set(key, {
            url,
            title:
              publicText(
                card.title ||
                  card.video_captions ||
                  item.title ||
                  card.name ||
                  card.site_name ||
                  card.siteName ||
                  (doubao &&
                    (card.sitename || item.sitename || item.site_name)),
                500,
              ) ||
              previous?.title ||
              "",
            snippet:
              publicText(
                card.snippet ||
                  (host === "yuanbao.tencent.com" && card.quote) ||
                  card.summary ||
                  card.description ||
                  card.abstract ||
                  item.snippet ||
                  item.summary ||
                  item.description,
                1200,
              ) ||
              previous?.snippet ||
              "",
            rank: ranks.get(key),
            ...(organic && explicit && { explicitStreamRank: rank }),
          });
        }
        // A video block may contain both a primary card and related items.
        // Its generic queries and thumbnails are not search evidence.
        if (videoBlock) {
          for (const list of [item.videos, item.items])
            if (Array.isArray(list)) cards(list, depth + 1, true);
          return;
        }
        if (url) return;
        for (const [k, v] of Object.entries(item)) {
          const key = keyOf(k);
          if (
            resultKeys.has(key) ||
            /^(results|items|entries|pages|webpage|documents|source|reference|docs|list)$/.test(
              key,
            )
          )
            cards(v, depth + 1);
          else if (key === "queries" || key === "querylist")
            terms(v, depth + 1);
        }
      }
      function visit(node, search = false, depth = 0, fragment = false) {
        if (!node || typeof node !== "object" || depth > 12 || --budget < 0)
          return;
        if (Array.isArray(node)) {
          for (const child of node) {
            visit(child, search, depth + 1, fragment);
            if (budget < 0) break;
          }
          return;
        }
        const type = keyOf(node.type || node.event);
        if (privateContext(node)) return;
        if (host === "chat.deepseek.com" && type === "toolsearch") {
          if (Array.isArray(node.queries)) terms(node.queries, depth + 1);
          if (Array.isArray(node.results)) cards(node.results, depth + 1);
          return;
        }
        if (host === "yuanbao.tencent.com" && type === "deepsearchagent") {
          // The timeline mixes search tools, answer chunks and private
          // reasoning. Only read the public search step and its source list.
          if (Array.isArray(node.contents))
            for (const step of node.contents) {
              if (keyOf(step?.type) !== "toolcall" || privateContext(step))
                continue;
              const title = publicText(step.title, 500);
              const named = searchGroup.test(keyOf(step.tcname));
              const labeled =
                /^已搜索\s*\S/.test(title) &&
                !/^已搜索\s*\d+\s*(?:次资料|个网页|个页面)$/.test(title);
              if (!named && !labeled) continue;
              if (labeled) summaries.add(title);
              for (const [k, v] of Object.entries(step)) {
                if (
                  queryKey.test(keyOf(k)) ||
                  (named && searchField.test(keyOf(k)))
                )
                  terms(v, depth + 1);
                if (named && /^(?:arguments|args|params|input)$/.test(keyOf(k)))
                  visit(parse(v), true, depth + 1);
              }
              if (Array.isArray(step.items))
                for (const list of step.items) {
                  if (
                    keyOf(list?.type) !== "bubblelist" ||
                    !Array.isArray(list.bubbles)
                  )
                    continue;
                  // A bubble can be a site label. A document's authoritative
                  // title and quote are provided separately in searchGuid.docs.
                  for (const b of list.bubbles) {
                    const href = publicLink(b?.link);
                    if (href && urls.size < 30) urls.add(href);
                  }
                }
            }
          return;
        }
        const toolName = keyOf(node.name || node.tool_name || node.toolName);
        const tool = searchGroup.test(toolName);
        search ||= searchGroup.test(type) || tool;
        const entries = Object.entries(node);
        const hasResults =
          !type &&
          !node.role &&
          !node.prompt &&
          !node.question &&
          entries.some(
            ([k, v]) =>
              /^(?:web)?searchresults?$|^webresults$/.test(keyOf(k)) &&
              Array.isArray(v) &&
              v.some((item) =>
                publicLink(item?.url || item?.link || item?.href),
              ),
          );
        // DeepSeek sends SEARCH fragments both as snapshots and in BATCH
        // patches. Interpret only the exact path, never other siblings' v.
        const path =
          host === "chat.deepseek.com" && typeof node.p === "string"
            ? node.p
            : "";
        if (
          path &&
          path
            .split("/")
            .some(
              (part) =>
                notSearch.test(keyOf(part)) ||
                /^(?:request|input|content)$/i.test(part),
            )
        )
          return;
        const patch = path.split("/").at(-1);
        const inFragment =
          fragment || /^(?:response\/)?fragments\/-?\d+(?:\/|$)/.test(path);
        // Compact DeepSeek patches can also be relative to the response.
        // Only plural list fields qualify; never read p:"query" or user paths.
        const listPatch =
          /^(?:response\/)?(?:queries|results)$/.test(path) &&
          Array.isArray(node.v);
        for (const [k, value] of entries) {
          if (budget < 0) break;
          const key = keyOf(k === "v" && patch ? patch : k);
          if (
            (key === "text" || key === "content") &&
            /^(answer|response|text)$/.test(type)
          )
            continue;
          if (
            queryKey.test(key) ||
            ((search || hasResults) && searchField.test(key)) ||
            (k === "v" && key === "queries" && (listPatch || inFragment))
          )
            terms(value, depth + 1);
          else if (
            resultKeys.has(key) ||
            (key === "results" && (search || inFragment || listPatch)) ||
            (search &&
              /^(items|videos|videoresults|pages|entries|docs)$/.test(key))
          )
            cards(value, depth + 1);
          else if (
            key === "searchsummary" ||
            (search &&
              (key === "summary" ||
                (key === "content" &&
                  host === "chat.deepseek.com" &&
                  type === "search")))
          ) {
            const summary = publicText(value, 1200);
            if (summary) summaries.add(summary);
          } else if (searchGroup.test(key))
            visit(parse(value), true, depth + 1);
          else if (
            containers.has(keyOf(k)) ||
            (search && /^(arguments|args|params|input|output)$/.test(key)) ||
            (key === "text" && host.endsWith("perplexity.ai"))
          ) {
            if (
              key === "content" &&
              (host === "www.doubao.com" || host === "doubao.com") &&
              value?.video_block &&
              !privateContext(value)
            )
              cards(value.video_block, depth + 1, true);
            const encoded =
              /^(data|payload|eventdata|text|arguments|args|params)$/.test(
                key,
              ) ||
              (toolName === "websearch" &&
                (host === "www.kimi.com" || host === "kimi.moonshot.cn") &&
                (key === "input" || key === "output")) ||
              (key === "content" &&
                host === "yuanbao.tencent.com" &&
                (!type || type === "json" || search));
            visit(
              encoded ? parse(value) : value,
              search,
              depth + 1,
              k === "v" && inFragment,
            );
          } else if (key === "url" && depth < 2 && !search) {
            const url = publicLink(value);
            if (
              url &&
              urls.size < 30 &&
              new URL(url).origin !== window.location.origin &&
              !/\.(?:png|jpe?g|gif|webp|svg|ico|css|js|mp4|mp3)(?:[?#]|$)/i.test(
                url,
              )
            )
              urls.add(url);
          }
        }
      }
      visit(parse(data), searchGroup.test(keyOf(event)));
      packet++;
      const words = [...queries].filter((q) => {
          if (host !== "chat.deepseek.com") return true;
          if (seenQueries.has(q) || seenQueries.size >= 300) return false;
          seenQueries.add(q);
          return true;
        }),
        cardsInOrder = [...results.values()].filter((r) => {
          if (host !== "chat.deepseek.com") return true;
          const key = r.explicitStreamRank ? r.explicitStreamRank + ":" + r.url : r.url;
          const previous = seenCards.get(key);
          if (
            previous &&
            (previous.title || !r.title) &&
            (previous.snippet || !r.snippet)
          )
            return false;
          seenCards.set(key, {
            title: !!r.title || previous?.title,
            snippet: !!r.snippet || previous?.snippet,
          });
          return true;
        }),
        notes = [...summaries];
      // Respect the content script's per-message limits without dropping a
      // platform's results after the first forty entries.
      for (
        let i = 0;
        i * 30 < words.length ||
        i * 40 < cardsInOrder.length ||
        i * 30 < notes.length;
        i++
      ) {
        window.postMessage(
          {
            source: "GEO_PULSE_SSE",
            type: "SEARCH",
            streamId,
            ...(organic && { organic, packet, part: i }),
            queries: words.slice(i * 30, i * 30 + 30),
            results: cardsInOrder.slice(i * 40, i * 40 + 40),
            summaries: notes.slice(i * 30, i * 30 + 30),
          },
          window.location.origin,
        );
      }
      if (!organic && (urls.size || data === "[DONE]"))
        window.postMessage(
          {
            source: "GEO_PULSE_SSE",
            type: "SSE_CHUNK",
            streamId,
            urls: [...urls],
            isDoneToken: data === "[DONE]",
          },
          window.location.origin,
        );
    };
  }

  const MAX_FRAME = 2 * 1024 * 1024;
  const MAX_ANSWER_LENGTH = 256 * 1024;
  const MAX_ANSWER_BLOCKS = 512;

  function isDoubaoCompletion(rawUrl) {
    const page = window.location;
    if (!page || !["www.doubao.com", "doubao.com"].includes(page.hostname))
      return false;
    try {
      const url = new URL(rawUrl, page.href);
      return (
        url.protocol === "https:" &&
        url.origin === page.origin &&
        url.pathname === "/samantha/chat/completion"
      );
    } catch {
      return false;
    }
  }

  function organicEndpoint(raw) {
    if (host !== "chat.deepseek.com") return isDoubaoCompletion(raw);
    try {
      const u = new URL(raw, window.location.href);
      return u.origin === "https://chat.deepseek.com" &&
        /^\/api\/v0\/chat\/(?:completion|regenerate|continue)\/?$/.test(u.pathname);
    } catch {
      return false;
    }
  }
  function beginOrganicStream() {
    const streamId = "live_" + crypto.randomUUID();
    window.postMessage(
      { source: "GEO_PULSE_SSE", type: "SSE_START", streamId, organic },
      window.location.origin,
    );
    return streamId;
  }
  // Only an explicit response status confirms the end of an answer. Never
  // forward raw frames, prompt/answer text or private reasoning to the reader.
  function deepSeekFinished(data) {
    try {
      const node = JSON.parse(data);
      return (node?.p === "response/status" && node.v === "FINISHED") ||
        (node?.p === "response" && node.o === "BATCH" &&
         Array.isArray(node.v) && node.v.some((n) => n?.p === "status" && n.v === "FINISHED")) ||
        node?.v?.response?.status === "FINISHED";
    } catch {
      return false;
    }
  }

  function createDoubaoParser() {
    const blocks = new Map();
    let length = 0,
      valid = true,
      finished = false,
      messageId = null;
    function discard() {
      valid = false;
      blocks.clear();
      length = 0;
    }

    function applyBlocks(list, mode) {
      if (!Array.isArray(list)) return discard();
      if (mode === "snapshot") {
        blocks.clear();
        length = 0;
      }
      for (const block of list) {
        const content = block?.content;
        if (block?.block_type !== 10000) {
          if (
            content?.thinking_block ||
            content?.search_block ||
            content?.suggest_block
          )
            continue;
          return discard();
        }
        const id = block.block_id;
        const text = content?.text_block?.text;
        if (
          (typeof id !== "string" && !Number.isSafeInteger(id)) ||
          id === "" ||
          String(id).length > 256 ||
          typeof text !== "string" ||
          Object.keys(content).some((key) => key !== "text_block")
        )
          return discard();
        const key = String(id);
        if (mode === "snapshot" && blocks.has(key)) return discard();
        const prev = blocks.get(key) || "";
        length += text.length - (mode === "append" ? 0 : prev.length);
        if (
          length > MAX_ANSWER_LENGTH ||
          (!blocks.has(key) && blocks.size >= MAX_ANSWER_BLOCKS)
        )
          return discard();
        blocks.set(key, mode === "append" ? prev + text : text);
      }
    }

    function applyBody(type, body) {
      if (body.patch_op === undefined && body.message === undefined) {
        if ("content_block" in body || "content" in body || "delta" in body)
          discard();
        return;
      }
      if (
        ![2001, 2003].includes(type) ||
        body.user_type === 1 ||
        (body.role && body.role !== "assistant")
      )
        return discard();
      const msg = body.message;
      const id = body.message_id ?? msg?.id;
      if (id != null) {
        if (
          (typeof id !== "string" && !Number.isSafeInteger(id)) ||
          String(id).length > 256 ||
          (messageId != null && messageId !== id)
        )
          return discard();
        messageId = id;
      }
      if (body.patch_op !== undefined && msg === undefined) {
        if (!Array.isArray(body.patch_op)) return discard();
        for (const op of body.patch_op) {
          if (op?.patch_type !== 1 && op?.patch_type !== 2) return discard();
          applyBlocks(
            op.patch_value?.content_block,
            op.patch_type === 1 ? "append" : "replace",
          );
          if (!valid) return;
        }
      } else if (
        body.patch_op === undefined &&
        msg?.role === "assistant" &&
        msg.user_type !== 1
      ) {
        applyBlocks(
          msg.content_block,
          body.is_delta === true ? "append" : "snapshot",
        );
      } else {
        // Unknown, mixed or unattributed message formats must fall back to the archived DOM.
        discard();
      }
    }

    function read(data) {
      if (finished || data === "[DONE]") return;
      try {
        const frame = JSON.parse(data);
        const done = frame.event_type === 2003;
        const body =
          typeof frame.event_data === "string"
            ? JSON.parse(frame.event_data)
            : frame.event_data;
        if (
          frame.error ||
          body?.error ||
          frame.code ||
          body?.code ||
          frame.error_code ||
          body?.error_code
        )
          discard();
        if (frame.event_type === 2001 && !body) discard();
        if (body != null && (typeof body !== "object" || Array.isArray(body)))
          discard();
        if (valid && body) applyBody(frame.event_type, body);
        if (done) {
          finished = true;
          const answerText = valid
            ? [...blocks.values()].filter(Boolean).join("\n\n").trim()
            : "";
          discard();
          if (organic) return { organic, messageId, confirmed: !!answerText };
          return { isDoneToken: true, ...(answerText && { answerText }) };
        }
      } catch {
        discard();
      }
    }
    return { read, discard };
  }

  // Connect JSON uses a one-byte flag and a big-endian length, not SSE
  // delimiters. Consume only uncompressed JSON messages; never parse trailers.
  async function readConnect(reader, epoch, evidence) {
    const header = new Uint8Array(5);
    let filled = 0,
      skip = 0,
      body = null;
    const decoder = new TextDecoder();
    while (epoch === captureEpoch) {
      const { value, done } = await reader.read();
      if (done || epoch !== captureEpoch) return;
      for (let offset = 0; offset < value.length; ) {
        // Compression is per message. Skip the declared bytes, even when
        // fragmented, so a later plain JSON envelope is still readable.
        if (skip) {
          const count = Math.min(skip, value.length - offset);
          skip -= count;
          offset += count;
          continue;
        }
        const target = body || header;
        const count = Math.min(value.length - offset, target.length - filled);
        target.set(value.subarray(offset, offset + count), filled);
        offset += count;
        filled += count;
        if (filled < target.length) continue;
        filled = 0;
        if (body) {
          evidence(decoder.decode(body));
          body = null;
        } else {
          const length = new DataView(header.buffer).getUint32(1);
          if (header[0] > 1) {
            reader.cancel().catch(() => {});
            return;
          }
          if (header[0] === 1 || length > MAX_FRAME) skip = length;
          else if (length) body = new Uint8Array(length);
        }
      }
    }
  }

  // Fetch and XHR share SSE framing, including split CRLF and oversized events.
  function frameReader(
    epoch,
    evidence,
    streamId,
    ndjson = false,
    doubao = null,
  ) {
    let pending = "",
      frameData = "",
      event = "";
    let skipOversize = false,
      skipFrame = false,
      endedWithCR = false;
    function discard() {
      if (organic) window.postMessage({
        source:"GEO_PULSE_SSE", type:"TRUNCATED", organic, streamId
      }, window.location.origin);
      doubao?.discard();
      frameData = "";
      // NDJSON has no blank dispatch line. Only skip the oversized row.
      skipFrame = !ndjson;
    }
    function signal(line) {
      if (epoch !== captureEpoch) return;
      if (ndjson) {
        if (/^\s*[{[]/.test(line)) evidence(line);
        return;
      }
      if (!line) {
        // Only a blank line dispatches an SSE event. EOF alone does
        // not confirm an answer, even if the JSON looked complete.
        if (!skipFrame && frameData) {
          const completion = organic && host === "chat.deepseek.com" &&
              deepSeekFinished(frameData)
            ? { organic, confirmed: true }
            : doubao?.read(frameData);
          evidence(frameData.trim(), event);
          if (completion)
            window.postMessage(
              {
                source: "GEO_PULSE_SSE",
                type: "SSE_CHUNK",
                streamId,
                urls: [],
                ...completion,
              },
              window.location.origin,
            );
        }
        frameData = event = "";
        skipFrame = false;
      } else if (!skipFrame && line.startsWith("event:")) {
        event = line.slice(6).trim().slice(0, 64);
      } else if (!skipFrame && line.startsWith("data:")) {
        const part = line.slice(5).replace(/^ /, "");
        if (frameData.length + part.length + 1 > MAX_FRAME) discard();
        else frameData = frameData ? frameData + "\n" + part : part;
      } else if (!skipFrame && !frameData && /^\s*[{[]/.test(line)) {
        evidence(line, event);
      }
    }
    return (chunk, done) => {
      if (chunk.length) {
        const skipLF = endedWithCR && chunk.startsWith("\n");
        endedWithCR = chunk.endsWith("\r");
        if (skipLF) chunk = chunk.slice(1);
      }
      const lines = (pending + chunk).split(/\r\n|[\r\n]/);
      pending = lines.pop();
      for (const line of lines) {
        if (skipOversize || line.length > MAX_FRAME) discard();
        else signal(line);
        skipOversize = false;
      }
      if (pending.length > MAX_FRAME) {
        pending = "";
        skipOversize = true;
        discard();
      }
      if (done) {
        if (!skipOversize && pending) signal(pending);
      }
    };
  }

  // Some clients use XHR for text/event-stream. Observe the browser's text
  // response in-place. Never issue another request or change its handlers.
  if (
    ["chat.deepseek.com", "yuanbao.tencent.com"].includes(host) &&
    typeof XMLHttpRequest !== "undefined"
  ) {
    const proto = XMLHttpRequest.prototype;
    const originalOpen = proto.open,
      originalSend = proto.send;
    const requests = new WeakMap();
    function allowed(raw) {
      try {
        const u = new URL(raw, window.location.href);
        return (
          u.protocol === "https:" &&
          u.origin === window.location.origin &&
          (organic ? organicEndpoint(raw) : chatPath.test(u.pathname))
        );
      } catch {
        return false;
      }
    }
    proto.open = function (method, url, ...args) {
      requests.get(this)?.stop?.();
      const result = originalOpen.call(this, method, url, ...args);
      requests.delete(this);
      if (observing && allowed(url))
        requests.set(this, { epoch: captureEpoch });
      return result;
    };
    proto.send = function (...args) {
      const state = requests.get(this);
      if (!observing || !state || state.stop || state.epoch !== captureEpoch)
        return originalSend.apply(this, args);
      const epoch = captureEpoch;
      let id;
      try {
        id = organic ? beginOrganicStream() :
          "xhr_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
      } catch {
        return originalSend.apply(this, args);
      }
      let offset = 0,
        consume;
      const stop = () => {
        this.removeEventListener("progress", progress);
        this.removeEventListener("load", load);
        this.removeEventListener("loadend", stop);
        requests.delete(this);
        consume = null;
        if (organic && epoch === captureEpoch)
          window.postMessage(
            { source: "GEO_PULSE_SSE", type: "SSE_END", streamId: id, organic },
            window.location.origin,
          );
      };
      const sample = (done) => {
        try {
          if (!observing || epoch !== captureEpoch) return stop();
          if (!consume) {
            if (
              this.status !== 200 ||
              !allowed(this.responseURL) ||
              (this.responseType && this.responseType !== "text") ||
              !/^text\/event-stream(?:\s*;|$)/i.test(
                this.getResponseHeader("content-type") || "",
              )
            )
              return stop();
            consume = frameReader(epoch, createEvidenceReader(id), id);
          }
          const data = this.responseText;
          if (data.length < offset || data.length > 16 * 1024 * 1024)
            return stop();
          consume(data.slice(offset), done);
          offset = data.length;
        } catch {
          stop();
        }
      };
      const progress = () => sample(false);
      const load = () => sample(true);
      state.stop = stop;
      this.addEventListener("progress", progress);
      this.addEventListener("load", load);
      this.addEventListener("loadend", stop);
      try {
        return originalSend.apply(this, args);
      } catch (error) {
        stop();
        throw error;
      }
    };
  }

  window.fetch = async function (...args) {
    const epoch = captureEpoch;
    const capture = observing;
    let organicStream = "";
    if (organic) {
      try {
        const url = typeof args[0] === "string" ? args[0] : args[0]?.url || args[0]?.href;
        if (organicEndpoint(url)) organicStream = beginOrganicStream();
      } catch { /* A failed observer must not affect the user's request. */ }
    }
    const endStream = () => {
      if (organicStream && epoch === captureEpoch)
        window.postMessage(
          { source: "GEO_PULSE_SSE", type: "SSE_END", streamId: organicStream, organic },
          window.location.origin,
        );
    };
    let response;
    try {
      response = await origFetch.apply(this, args);
    } catch (error) {
      endStream();
      throw error;
    }
    if (!capture || !observing || epoch !== captureEpoch) return response;
    if (organic && (!organicStream || (response.url && !organicEndpoint(response.url)))) {
      endStream();
      return response;
    }
    try {
      const reqUrl =
        typeof args[0] === "string"
          ? args[0]
          : args[0]?.url || args[0]?.href || "";
      const endpoint = new URL(response.url || reqUrl, window.location.href);
      const request = new URL(reqUrl, window.location.href);
      if (
        endpoint.protocol !== "https:" ||
        endpoint.origin !== window.location.origin ||
        request.origin !== window.location.origin
      )
        return response;
      // Unrelated images, telemetry and CDN errors are not a chat refusal.
      if (
        [401, 403, 429].includes(response.status) &&
        /\/(?:chat|completions?|conversation[s]?|stream|auth|session|login|message[s]?|ask|samantha|api\/v\d+\/chat)(?:[._/-]|$)/i.test(
          endpoint.pathname,
        )
      ) {
        window.postMessage(
          { source: "GEO_PULSE_SSE", type: "BLOCKED", status: response.status,
            ...(organic && { organic, streamId: organicStream }) },
          window.location.origin,
        );
      }
      const contentType = (
        response.headers.get("content-type") || ""
      ).toLowerCase();

      const connect = /^application\/connect\+json(?:;|$)/.test(contentType);
      const ndjson = /^application\/x-ndjson(?:;|$)/.test(contentType);
      if (
        !response.ok ||
        !response.body ||
        !chatPath.test(endpoint.pathname) ||
        !chatPath.test(request.pathname) ||
        !(
          connect ||
          /^(text\/event-stream|application\/(?:octet-stream|x-ndjson))(?:;|$)/.test(
            contentType,
          )
        )
      ) {
        endStream();
        return response;
      }

      const cloned = response.clone();
      const streamId = organicStream ||
        "sse_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
      const doubao =
        response.ok &&
        isDoubaoCompletion(reqUrl) &&
        (!response.url || isDoubaoCompletion(response.url))
          ? createDoubaoParser()
          : null;
      const evidence = createEvidenceReader(streamId);

      if (!organic) window.postMessage(
        { source: "GEO_PULSE_SSE", type: "SSE_START", streamId },
        window.location.origin,
      );

      (async () => {
        const reader = cloned.body.getReader();
        readers.add(reader);
        try {
          if (connect) {
            await readConnect(reader, epoch, evidence);
            return;
          }
          const decoder = new TextDecoder();
          const consume = frameReader(
            epoch,
            evidence,
            streamId,
            ndjson,
            doubao,
          );
          while (epoch === captureEpoch) {
            const { done, value } = await reader.read();
            consume(decoder.decode(value, { stream: !done }), done);
            if (done) break;
          }
        } catch {
          // 流被页面主动取消时静默忽略
        } finally {
          readers.delete(reader);
          if (epoch === captureEpoch)
            window.postMessage(
              { source: "GEO_PULSE_SSE", type: "SSE_END", streamId, ...(organic && {organic}) },
              window.location.origin,
            );
        }
      })();
    } catch {
      endStream();
      // 任何拦截异常绝不影响原网页正常 fetch
    }
    return response;
  };
}
