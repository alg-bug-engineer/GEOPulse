/**
 * GEO Pulse v4.0 Network SSE Interceptor (运行在页面 MAIN 环境)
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

  window.fetch = async function (...args) {
    const epoch = captureEpoch;
    const capture = observing;
    const response = await origFetch.apply(this, args);
    if (!capture || !observing || epoch !== captureEpoch) return response;
    try {
      const reqUrl = typeof args[0] === "string" ? args[0] : (args[0]?.url || "");
      const contentType = (response.headers.get("content-type") || "").toLowerCase();

      if (contentType.includes("text/event-stream") || (isChatStreamUrl(reqUrl) && response.body)) {
        // 仅在确认是流式响应时克隆读取，不影响原页面消费
        if (contentType.includes("text/event-stream") || contentType.includes("octet-stream")) {
          const cloned = response.clone();
          const streamId = "sse_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);

          window.postMessage({ source: "GEO_PULSE_SSE", type: "SSE_START", streamId }, "*");

          (async () => {
            const reader = cloned.body.getReader();
            readers.add(reader);
            try {
              const decoder = new TextDecoder();
              let pending = "";
              let skipOversize = false;
              function signal(line) {
                if (epoch !== captureEpoch || !line) return;
                const data = line.replace(/^data:\s*/, "").trim();
                const urls = extractExternalUrls(data);
                const isDoneToken = data === "[DONE]";
                if (urls.length || isDoneToken) window.postMessage({
                  source:"GEO_PULSE_SSE", type:"SSE_CHUNK", streamId, urls, isDoneToken
                }, "*");
              }
              while (epoch === captureEpoch) {
                const { done, value } = await reader.read();
                const lines = (pending + decoder.decode(value, {stream:!done})).split(/[\r\n]/);
                pending = lines.pop();
                for (const line of lines) {
                  if (!skipOversize && line.length <= 65536) signal(line);
                  skipOversize = false;
                }
                if (pending.length > 65536) { pending = ""; skipOversize = true; }
                if (done) { if (!skipOversize) signal(pending); break; }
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