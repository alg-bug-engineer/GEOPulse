/**
 * BrandCiteLab v4.0 Network SSE Interceptor (运行在页面 MAIN 环境)
 * 原理：包装 window.fetch，克隆 text/event-stream 流，异步读取底层 JSON 数据包。
 * 只在巡检期间观察流进度；最终回答和引用由页面采集器核实。
 */
if (!window.__GEO_PULSE_SSE_INTERCEPTOR__) {
  window.__GEO_PULSE_SSE_INTERCEPTOR__ = true;

  let captureEpoch = 0;
  let observing = false;
  const readers = new Set();
  function stopObservation() {
    observing = false;
    captureEpoch++;
    for (const reader of readers) reader.cancel().catch(() => {});
    readers.clear();
  }
  window.addEventListener("bcl-patrol-stream-begin", () => { stopObservation(); observing = true; });
  window.addEventListener("bcl-patrol-stream-end", stopObservation);
  const origFetch = window.fetch;
  const EXCLUDE_EXT = /\.(png|jpe?g|gif|webp|svg|ico|css|js|woff2?|ttf|mp4|mp3)(\?|$)/i;
  const EXCLUDE_HOSTS = [
    "doubao.com", "deepseek.com", "yuanbao.tencent.com",
    "moonshot.cn", "chatgpt.com", "openai.com", "oaiusercontent.com", "perplexity.ai",
    "byteimg.com", "bytedance.com", "doubaocdn.com", "pstatp.com",
    "gtimg.com", "qpic.cn", "myqcloud.com", "w3.org", "schema.org"
  ];

  function extractExternalUrls(text) {
    if (!text) return [];
    const cleaned = text.split("\\/").join("/");
    const matches = cleaned.match(/https?:\/\/[^\s"'<>\\)\]]+/g) || [];
    const results = [];
    for (const raw of matches) {
      const url = raw.replace(/[.,;!?]+$/, "");
      if (EXCLUDE_EXT.test(url)) continue;
      try {
        const u = new URL(url);
        if (EXCLUDE_HOSTS.some((h) => u.hostname.includes(h))) continue;
        results.push(url);
      } catch {
        // 忽略非法 URL
      }
    }
    return results;
  }

  function isChatStreamUrl(urlStr) {
    const u = String(urlStr || "").toLowerCase();
    return (
      u.includes("completion") ||
      u.includes("chat") ||
      u.includes("samantha") ||
      u.includes("conversation") ||
      u.includes("stream")
    );
  }

  const MAX_DOUBAO_FRAME = 2 * 1024 * 1024;
  const MAX_ANSWER_LENGTH = 256 * 1024;
  const MAX_ANSWER_BLOCKS = 512;

  function isDoubaoCompletion(rawUrl) {
    const page = window.location;
    if (!page || !["www.doubao.com", "doubao.com"].includes(page.hostname)) return false;
    try {
      const url = new URL(rawUrl, page.href);
      return url.protocol === "https:" && url.origin === page.origin && url.pathname === "/samantha/chat/completion";
    } catch { return false; }
  }

  function createDoubaoParser() {
    const blocks = new Map();
    let length = 0, valid = true, finished = false, messageId = null;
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
          if (content?.thinking_block || content?.search_block || content?.suggest_block) continue;
          return discard();
        }
        const id = block.block_id;
        const text = content?.text_block?.text;
        if ((typeof id !== "string" && !Number.isSafeInteger(id)) || id === "" || String(id).length > 256 || typeof text !== "string" ||
            Object.keys(content).some(key => key !== "text_block")) return discard();
        const key = String(id);
        if (mode === "snapshot" && blocks.has(key)) return discard();
        const prev = blocks.get(key) || "";
        length += text.length - (mode === "append" ? 0 : prev.length);
        if (length > MAX_ANSWER_LENGTH || (!blocks.has(key) && blocks.size >= MAX_ANSWER_BLOCKS)) return discard();
        blocks.set(key, mode === "append" ? prev + text : text);
      }
    }

    function applyBody(type, body) {
      if (body.patch_op === undefined && body.message === undefined) {
        if ("content_block" in body || "content" in body || "delta" in body) discard();
        return;
      }
      if (![2001, 2003].includes(type) || body.user_type === 1 || (body.role && body.role !== "assistant")) return discard();
      const msg = body.message;
      const id = body.message_id ?? msg?.id;
      if (id != null) {
        if ((typeof id !== "string" && !Number.isSafeInteger(id)) || String(id).length > 256 ||
            (messageId != null && messageId !== id)) return discard();
        messageId = id;
      }
      if (body.patch_op !== undefined && msg === undefined) {
        if (!Array.isArray(body.patch_op)) return discard();
        for (const op of body.patch_op) {
          if (op?.patch_type !== 1 && op?.patch_type !== 2) return discard();
          applyBlocks(op.patch_value?.content_block, op.patch_type === 1 ? "append" : "replace");
          if (!valid) return;
        }
      } else if (body.patch_op === undefined && msg?.role === "assistant" && msg.user_type !== 1) {
        applyBlocks(msg.content_block, body.is_delta === true ? "append" : "snapshot");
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
        const body = typeof frame.event_data === "string" ? JSON.parse(frame.event_data) : frame.event_data;
        if (frame.error || body?.error || frame.code || body?.code || frame.error_code || body?.error_code) discard();
        if (frame.event_type === 2001 && !body) discard();
        if (body != null && (typeof body !== "object" || Array.isArray(body))) discard();
        if (valid && body) applyBody(frame.event_type, body);
        if (done) {
          finished = true;
          const answerText = valid ? [...blocks.values()].filter(Boolean).join("\n\n").trim() : "";
          discard();
          return { isDoneToken: true, ...(answerText && { answerText }) };
        }
      } catch { discard(); }
    }
    return { read, discard };
  }

  window.fetch = async function (...args) {
    const epoch = captureEpoch;
    const capture = observing;
    const response = await origFetch.apply(this, args);
    if (!capture || !observing || epoch !== captureEpoch) return response;
    try {
      const reqUrl = typeof args[0] === "string" ? args[0] : (args[0]?.url || args[0]?.href || "");
      const contentType = (response.headers.get("content-type") || "").toLowerCase();

      if (contentType.includes("text/event-stream") || (isChatStreamUrl(reqUrl) && response.body)) {
        // 仅在确认是流式响应时克隆读取，不影响原页面消费
        if (contentType.includes("text/event-stream") || contentType.includes("octet-stream")) {
          const cloned = response.clone();
          const streamId = "sse_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
          const doubao = response.ok && isDoubaoCompletion(reqUrl) &&
            (!response.url || isDoubaoCompletion(response.url)) ? createDoubaoParser() : null;
          const lineLimit = doubao ? MAX_DOUBAO_FRAME : 65536;

          window.postMessage({ source: "GEO_PULSE_SSE", type: "SSE_START", streamId }, "*");

          (async () => {
            const reader = cloned.body.getReader();
            readers.add(reader);
            try {
              const decoder = new TextDecoder();
              let pending = "";
              let skipOversize = false;
              let endedWithCR = false;
              let frameData = "";
              function signal(line) {
                if (epoch !== captureEpoch) return;
                if (!line) {
                  // A blank line dispatches an SSE event. EOF alone does not confirm the answer.
                  const completion = frameData && doubao?.read(frameData);
                  frameData = "";
                  if (completion) window.postMessage({ source: "GEO_PULSE_SSE", type: "SSE_CHUNK", streamId, urls: [], ...completion }, "*");
                  return;
                }
                if (doubao && line.startsWith("data:")) {
                  const part = line.slice(5).replace(/^ /, "");
                  if (frameData.length + part.length + 1 > MAX_DOUBAO_FRAME) {
                    doubao.discard();
                    frameData = "";
                  } else {
                    frameData = frameData ? frameData + "\n" + part : part;
                  }
                }
                const data = line.replace(/^data:\s*/, "").trim();
                const urls = extractExternalUrls(data);
                const isDoneToken = data === "[DONE]";
                if (urls.length || isDoneToken) window.postMessage({
                  source:"GEO_PULSE_SSE", type:"SSE_CHUNK", streamId, urls, isDoneToken
                }, "*");
              }
              while (epoch === captureEpoch) {
                const { done, value } = await reader.read();
                let chunk = decoder.decode(value, {stream:!done});
                if (chunk.length) {
                  const skipLF = endedWithCR && chunk.startsWith("\n");
                  endedWithCR = chunk.endsWith("\r");
                  if (skipLF) chunk = chunk.slice(1);
                }
                const lines = (pending + chunk).split(/\r\n|[\r\n]/);
                pending = lines.pop();
                for (const line of lines) {
                  if (skipOversize || line.length > lineLimit) doubao?.discard();
                  else signal(line);
                  skipOversize = false;
                }
                if (pending.length > lineLimit) { pending = ""; skipOversize = true; doubao?.discard(); }
                if (done) { if (!skipOversize && pending) signal(pending); break; }
              }
            } catch {
              // 流被页面主动取消时静默忽略
            } finally {
              readers.delete(reader);
              if (epoch === captureEpoch) window.postMessage({ source: "GEO_PULSE_SSE", type: "SSE_END", streamId }, "*");
            }
          })();
        }
      }
    } catch {
      // 任何拦截异常绝不影响原网页正常 fetch
    }
    return response;
  };
}
