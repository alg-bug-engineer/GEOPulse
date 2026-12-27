// Node 20+; exercise the packaged observer with fragmented stream input.
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { once } = require("node:events");

const interceptor = fs.readFileSync(path.resolve(__dirname, "../extension/interceptor.js"), "utf8");
const completionPath = "/samantha/chat/completion";
const encoder = new TextEncoder();

function frame(body, type = 2001) {
  return "data: " + JSON.stringify({ event_type: type, event_data: JSON.stringify(body) }) + "\r\n\r\n";
}
function block(id, text) {
  return { block_id: id, block_type: 10000, content: { text_block: { text } } };
}
function patch(type, ...blocks) {
  return frame({ message_id: "answer", patch_op: [{ patch_type: type, patch_value: { content_block: blocks } }] });
}
function snapshot(...blocks) {
  return frame({ message: { id: "answer", role: "assistant", content_block: blocks }, is_delta: false });
}

async function openPatrol(url = completionPath, pageUrl = "https://www.doubao.com/chat/123", contentType = "text/event-stream") {
  const window = new EventTarget();
  window.location = new URL(pageUrl);
  const messages = [];
  let controller;
  window.fetch = async () => new Response(new ReadableStream({ start(c) { controller = c; } }),
    { headers: { "content-type": contentType } });
  window.postMessage = message => {
    messages.push(message);
    if (message.isDoneToken) window.dispatchEvent(new Event("done-token"));
    if (message.type === "SSE_END") window.dispatchEvent(new Event("closed"));
  };
  vm.runInNewContext(interceptor, { window, URL, TextDecoder });
  window.dispatchEvent(new Event("bcl-patrol-stream-begin"));
  const response = await window.fetch(url);
  return { window, messages, controller, response };
}

async function collect(parts, url, pageUrl, contentType) {
  const { window, messages, controller, response } = await openPatrol(url, pageUrl, contentType);
  const closed = once(window, "closed", { signal: AbortSignal.timeout(2000) });
  for (const part of parts) controller.enqueue(typeof part === "string" ? encoder.encode(part) : part);
  controller.close();
  await response.text();
  await closed;
  return messages;
}

async function testDoubao() {
  const done = frame({}, 2003);
  const thinking = { block_id: "thought", block_type: 10040, content: { thinking_block: { text: "private" } } };
  const largeSearch = frame({ pad: "x".repeat(70000), url: "https://example.org/source" });
  const parts = [
    largeSearch, patch(1, thinking, block("a", "初稿"), block("b", "末段")),
    patch(1, block("a", "追加")), patch(2, block("a", "更正")),
    snapshot(block("a", "短")), patch(1, block("a", "稿"), block("c", "新段"))
  ];
  const { window, messages, controller, response } = await openPatrol(new URL(completionPath, "https://www.doubao.com"));
  const finished = once(window, "done-token", { signal: AbortSignal.timeout(2000) });
  for (const part of parts) controller.enqueue(encoder.encode(part));
  // Fragment both CRLF separators and a multi-byte Chinese character.
  const finalDelta = encoder.encode(patch(1, block("c", "落")));
  const unicode = finalDelta.indexOf(encoder.encode("落")[0]);
  controller.enqueue(finalDelta.subarray(0, unicode + 1));
  controller.enqueue(finalDelta.subarray(unicode + 1));
  for (const char of done) controller.enqueue(encoder.encode(char));
  await finished;
  const completion = messages.find(m => m.isDoneToken);
  assert.equal(completion.type, "SSE_CHUNK");
  assert.equal(completion.answerText, "短稿\n\n新段落");
  assert.deepEqual(messages.flatMap(m => m.urls || []), ["https://example.org/source"]);
  assert.ok(!messages.some(m => m.type === "SSE_END"));
  const closed = once(window, "closed", { signal: AbortSignal.timeout(2000) });
  controller.enqueue(encoder.encode(done));
  controller.close();
  await response.text();
  await closed;
  assert.equal(messages.filter(m => m.answerText).length, 1);

  const valid = patch(1, block("a", "a verified piece of the answer"));
  const replaced = await collect([valid, patch(2, block("a", "short")), done]);
  assert.equal(replaced.find(m => m.isDoneToken)?.answerText, "short");
  const multiline = 'data: {"event_type":2001,\r\ndata: "event_data":{"patch_op":[{"patch_type":1,"patch_value":{"content_block":['
    + JSON.stringify(block("a", "split data fields")) + ']}}]}}\r\n\r\n';
  assert.equal((await collect([multiline, done])).find(m => m.isDoneToken)?.answerText, "split data fields");

  const foreign = await openPatrol("https://example.org" + completionPath);
  foreign.controller.enqueue(encoder.encode(valid + done));
  foreign.controller.close();
  assert.equal(await foreign.response.text(), valid + done);
  assert.deepEqual(foreign.messages, []);

  const cases = [
    ["EOF without logical completion", [valid]],
    ["unterminated completion event", [valid, done.trimEnd() + "\n"]],
    ["generic done token", [valid, "data: [DONE]\n\n"]],
    ["malformed event", [valid, "data: {broken}\n\n", done]],
    ["unknown operation", [valid, patch(3, block("a", "discard me")), done]],
    ["unattributed block", [valid, patch(1, block(null, "unknown")), done]],
    ["mixed messages", [valid, frame({ message_id: "other", patch_op: [] }), done]],
    ["untyped content", [valid, frame({ message: { content: '{"text":"tool output"}' } }), done]],
    ["unrecognized delta", [valid, frame({ delta: "unparsed answer" }), done]],
    ["user snapshot", [valid, frame({ message: { role: "user", content_block: [block("a", "question")] } }), done]],
    ["completion with a provider error", [valid, frame({ error_code: 1 }, 2003)]],
    ["oversize answer", [valid, patch(1, block("a", "a".repeat(256 * 1024))), done]],
    ["oversize block ID", [valid, patch(1, block("x".repeat(257), "a")), done]],
    ["too many blocks", [patch(1, ...Array.from({ length: 513 }, (_, i) => block(i, "a"))), done]],
    ["oversize frame", [valid, frame({ pad: "a".repeat(2 * 1024 * 1024) }), done]],
    ["unrelated same-site stream", [valid, done], "/samantha/chat/search"],
    ["non-Doubao page", [valid, done], completionPath, "https://example.org/chat"]
  ];
  for (const [label, chunks, url, pageUrl] of cases) {
    const events = await collect(chunks, url, pageUrl);
    assert.ok(events.every(m => !m.answerText), label);
  }

  const failed = await openPatrol();
  const ended = once(failed.window, "closed", { signal: AbortSignal.timeout(2000) });
  failed.controller.enqueue(encoder.encode(valid));
  failed.controller.error(new Error("interrupted"));
  await assert.rejects(failed.response.text(), /interrupted/);
  await ended;
  assert.ok(failed.messages.every(m => !m.answerText));

  const canceled = await openPatrol();
  canceled.controller.enqueue(encoder.encode(valid));
  canceled.window.dispatchEvent(new Event("bcl-patrol-stream-end"));
  canceled.controller.enqueue(encoder.encode(done));
  canceled.controller.close();
  await canceled.response.text();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(canceled.messages.every(m => !m.answerText));
}

// Local wire fixtures. Only the original page's mock fetch is ever invoked.
async function testSearchPackets() {
  const line = (value) => "data: " + JSON.stringify(value) + "\n\n";
  const search = (messages) => messages.filter((m) => m.type === "SEARCH");
  const doubao = "https://www.doubao.com/chat/123";
  const deepseek = "https://chat.deepseek.com/";
  const yuanbao = "https://yuanbao.tencent.com/";
  const kimi = "https://www.kimi.com/";
  const url = "https://example.org/one#section";
  const next = "https://example.org/two";
  const summary = "搜索 3 个关键词，参考 2 篇资料";
  const body = {
    patch_op: [
      {
        patch_type: 3,
        patch_value: {
          content_block: [
            {
              content: {
                thinking_block: {
                  query: "禁止采集",
                  search_query: "禁止采集",
                  url: next,
                },
              },
            },
            {
              content: {
                search_query_result_block: {
                  summary,
                  queries: [
                    "甲",
                    { query: "乙", text: "禁止采集" },
                    { text: "丙" },
                    "甲",
                  ],
                  results: [
                    {
                      text_card: {
                        url,
                        title: "文本卡",
                        snippet: "文本摘要",
                        thumbnail: "https://cdn.example.org/禁止采集",
                      },
                    },
                    {
                      video_card: {
                        main_site_url: next,
                        share_url: "https://cdn.example.org/禁止采集",
                        video_captions: "视频卡",
                        summary: "视频摘要",
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
      },
    ],
  };
  const db = await collect(
    [
      'event: STREAM_CHUNK\r\ndata: {"event_data":\r\n',
      "data: " + JSON.stringify(JSON.stringify(body)) + "}\r\n\r\n",
      frame({
        message: {
          role: "assistant",
          content_block: [
            {
              content: {
                search_block: {
                  query_list: [{ keyword: "丁" }],
                  items: [{ video_info: { share_url: next, title: "视频卡" } }],
                },
              },
            },
          ],
        },
      }),
    ],
    completionPath,
    doubao,
  );
  assert.deepEqual(
    search(db).flatMap((x) => x.queries),
    ["甲", "乙", "丙", "丁"],
  );
  assert.deepEqual(
    search(db).flatMap((x) => x.summaries),
    [summary],
  );
  assert.deepEqual(
    search(db)
      .flatMap((x) => x.results)
      .map((r) => [r.url, r.title, r.snippet, r.rank]),
    [
      [url, "文本卡", "文本摘要", 1],
      [next, "视频卡", "视频摘要", 2],
      [next, "视频卡", "", 2],
    ],
  );
  assert.doesNotMatch(JSON.stringify(db), /禁止采集/);

  // A Doubao video block may itself be a card and also contain both lists.
  // Older search cards can keep the destination outside video_info.
  const videoFrame = patch(
    1,
    {
      content: {
        video_block: {
          share_url: url,
          title: "主卡",
          videos: [
            {
              share_url: next + "?access_token=secret",
              video_info: { title: "内层标题", thumbnail: "禁止采集" },
            },
            { video: { share_url: next + "/3" }, title: "外层标题" },
          ],
          items: [
            { video: { url: next + "/4" }, sitename: "视频站" },
            { role: "user", share_url: next + "/private" },
            { share_url: "javascript:alert(1)" },
          ],
          queries: ["禁止采集"],
          thumbnail: { url: next + "/thumbnail" },
        },
      },
    },
    {
      content: {
        search_block: {
          results: [
            {
              share_url: next + "/5",
              title: "外层视频",
              video_info: { url: next + "/preview" },
            },
            { url: next + "/6", sitename: "网站名" },
          ],
        },
      },
    },
    {
      content: {
        video_block: {
          items: [{ share_url: next + "/7" }],
          queries: ["禁止采集"],
        },
      },
    },
    {
      content: {
        video_block: { role: "user", videos: [{ url: next + "/8" }] },
      },
    },
    { content: { thinking_block: { video_block: { url: next + "/9" } } } },
    {
      content: {
        search_query_result_block: {
          results: [{ video_card: { title: "视频卡" }, share_url: next + "/10" }],
        },
      },
    },
  );
  const videos = await collect([videoFrame], completionPath, doubao);
  assert.deepEqual(
    search(videos)
      .flatMap((x) => x.results)
      .map((r) => [r.url, r.title, r.rank]),
    [
      [url, "主卡", 1],
      [next, "内层标题", 2],
      [next + "/3", "外层标题", 3],
      [next + "/4", "视频站", 4],
      [next + "/5", "外层视频", 5],
      [next + "/6", "网站名", 6],
      [next + "/7", "", 7],
      [next + "/10", "视频卡", 8],
    ],
  );
  assert.doesNotMatch(JSON.stringify(videos), /禁止采集|secret|access_token/);
  const otherSite = await collect(
    [line({ content: { video_block: { share_url: url } } })],
    "/chat",
    kimi,
  );
  assert.deepEqual(search(otherSite), []);

  const ds = await collect(
    [
      line({
        v: {
          response: {
            fragments: [
              {
                type: "THINK",
                content: "禁止采集",
                queries: ["禁止采集"],
                search_results: [{ url: next }],
              },
              {
                type: "SEARCH",
                content: "已搜索 2 个网页",
                queries: [{ query: "主题一" }, { query: "主题二" }],
              },
              { type: "RESPONSE", content: '{"search_query":"禁止采集"}' },
            ],
          },
        },
      }),
      line({
        p: "response/fragments/-1",
        o: "BATCH",
        v: [
          { p: "queries", v: [{ q: "主题三" }] },
          {
            p: "results",
            v: [{ url, title: "甲", cite_index: 9, snippet: "正文摘要" }],
          },
          { p: "content", v: [{ url: "https://example.org/禁止采集" }] },
        ],
      }),
      line({
        p: "response/fragments/-1/results",
        o: "APPEND",
        v: [{ url: next, title: "乙" }],
      }),
      line({
        p: "response/search_results",
        v: [{ url: next, title: "乙", description: "补充摘要" }],
      }),
    ],
    "/api/v0/chat/completion",
    deepseek,
  );
  assert.deepEqual(
    search(ds).flatMap((x) => x.queries),
    ["主题一", "主题二", "主题三"],
  );
  assert.deepEqual(
    search(ds).flatMap((x) => x.summaries),
    ["已搜索 2 个网页"],
  );
  assert.deepEqual(
    search(ds)
      .flatMap((x) => x.results)
      .map((r) => [r.title, r.snippet, r.rank]),
    [
      ["甲", "正文摘要", 1],
      ["乙", "", 2],
      ["乙", "补充摘要", 2],
    ],
  );
  assert.doesNotMatch(JSON.stringify(ds), /禁止采集/);
  const compact = await collect(
    [
      line({ p: "queries", v: [{ query: "独立检索词" }] }),
      line({ p: "response/queries", v: ["响应检索词"] }),
      line({
        p: "response/search_results",
        v: [{ url, search_query: "结果检索词", query: "禁止采集" }],
      }),
      line({ p: "response/results", v: [{ url: next, title: "来源" }] }),
      line({ p: "query", v: ["禁止采集"] }),
      line({ p: "queries", v: "禁止采集" }),
      line({ p: "request/queries", v: ["禁止采集"] }),
      line({ p: "response/fragments/-1/think/queries", v: ["禁止采集"] }),
      line({ p: "response/fragments/-1/query", v: "禁止采集" }),
      line({ p: "user/search_query", v: "禁止采集" }),
      line({ type: "RESPONSE", p: "queries", v: ["禁止采集"] }),
    ],
    "/api/v0/chat/completion",
    deepseek,
  );
  assert.deepEqual(
    search(compact).flatMap((x) => x.queries),
    ["独立检索词", "响应检索词", "结果检索词"],
  );
  assert.deepEqual(
    search(compact)
      .flatMap((x) => x.results)
      .map((r) => r.url),
    [url, next],
  );
  assert.doesNotMatch(JSON.stringify(compact), /禁止采集/);

  const yb = await collect(
    [
      line({
        content: JSON.stringify({
          searchInfo: {
            searchKeywords: [{ queryText: "行业" }, { query: "政策" }],
            searchSummary: "查找资料",
            referenceList: [
              { web_site: { url, title: "官网" }, description: "简介" },
              { ref_url: next, title: "来源二", rank: 8 },
            ],
          },
        }),
      }),
      line({
        data: JSON.stringify({
          payload: {
            searchQueryList: [{ text: "新词" }],
            ref_list: [{ source_url: next }],
          },
        }),
      }),
    ],
    "/api/chat/fixture",
    yuanbao,
  );
  assert.deepEqual(
    search(yb).flatMap((x) => x.queries),
    ["行业", "政策", "新词"],
  );
  assert.deepEqual(
    search(yb).flatMap((x) => x.summaries),
    ["查找资料"],
  );
  assert.deepEqual(
    search(yb)
      .flatMap((x) => x.results)
      .map((r) => [r.url, r.title, r.snippet, r.rank]),
    [
      [url, "官网", "简介", 1],
      [next, "来源二", "", 8],
      [next, "", "", 8],
    ],
  );
  const typed = await collect(
    [
      line({
        type: "json",
        content: JSON.stringify({
          searchKeywords: ["检索参数"],
          referenceList: [
            { url, searchQuery: "卡片原词", query: "禁止采集" },
            { web_site: { url: next, search_queries: ["嵌套卡片原词"] } },
            {
              web_site: {
                url: next,
                role: "user",
                searchQueries: ["禁止采集"],
              },
            },
          ],
        }),
      }),
      line({ type: "answer", search_query: "禁止采集" }),
      line({
        type: "json",
        content: JSON.stringify({ type: "think", searchQuery: "禁止采集" }),
      }),
      line({ type: "json", content: JSON.stringify({ query: "禁止采集" }) }),
      line({
        type: "user",
        content: JSON.stringify({ searchQuery: "禁止采集" }),
      }),
    ],
    "/api/chat/fixture",
    yuanbao,
  );
  assert.deepEqual(
    search(typed).flatMap((x) => x.queries),
    ["检索参数", "卡片原词", "嵌套卡片原词"],
  );
  assert.deepEqual(
    search(typed)
      .flatMap((x) => x.results)
      .map((r) => r.url),
    [url, next],
  );
  assert.doesNotMatch(JSON.stringify(typed), /禁止采集/);

  const tool = {
    toolCall: {
      name: "web_search",
      arguments: JSON.stringify({ queries: ["主题", { keyword: "新闻" }] }),
    },
  };
  const found = {
    toolResult: { searchResults: [{ url, title: "资料", abstract: "概述" }] },
  };
  const payload = (value, flag = 0) => {
    const json = encoder.encode(JSON.stringify(value));
    const bytes = new Uint8Array(json.length + 5);
    bytes[0] = flag;
    new DataView(bytes.buffer).setUint32(1, json.length);
    bytes.set(json, 5);
    return bytes;
  };
  const start = payload(tool);
  const km = await collect(
    [
      start.subarray(0, 2),
      start.subarray(2, 9),
      start.subarray(9),
      new Uint8Array([
        ...payload(found),
        ...payload({ search_query: "禁止采集" }, 2),
      ]),
    ],
    "/fixture/chat",
    kimi,
    "application/connect+json; charset=utf-8",
  );
  assert.deepEqual(
    search(km).flatMap((x) => x.queries),
    ["主题", "新闻"],
  );
  assert.deepEqual(
    search(km)
      .flatMap((x) => x.results)
      .map((r) => [r.title, r.snippet]),
    [["资料", "概述"]],
  );
  assert.doesNotMatch(JSON.stringify(km), /禁止采集/);
  // The flag is per envelope. Its payload is deliberately valid JSON: the
  // parser must skip every byte without interpreting it, then resume once.
  const skipped = payload({ search_query: "禁止采集" }, 1);
  const structured = await collect(
    [
      skipped.subarray(0, 3),
      skipped.subarray(3, 11),
      new Uint8Array([
        ...skipped.subarray(11),
        ...payload({
          toolCall: {
            name: "web_search",
            input: JSON.stringify({ queries: ["工具检索词"] }),
            output: JSON.stringify({
              results: [{ url, search_query: "工具结果词" }],
            }),
          },
        }),
        ...payload({
          metadata: {
            search_result: [
              { url: next, search_query: "元数据检索词", query: "禁止采集" },
            ],
          },
        }),
        ...payload({
          toolCall: {
            name: "summarize",
            input: JSON.stringify({ search_query: "禁止采集" }),
          },
        }),
        ...payload({
          toolCall: {
            name: "web_search",
            input: JSON.stringify({ role: "user", query: "禁止采集" }),
          },
        }),
        ...payload({
          type: "answer",
          toolCall: { name: "web_search", input: { query: "禁止采集" } },
        }),
        ...payload({}, 2),
        ...payload({ search_query: "禁止采集" }),
      ]),
    ],
    "/fixture/chat",
    kimi,
    "application/connect+json",
  );
  assert.deepEqual(
    search(structured).flatMap((x) => x.queries),
    ["工具检索词", "工具结果词", "元数据检索词"],
  );
  assert.deepEqual(
    search(structured)
      .flatMap((x) => x.results)
      .map((r) => r.url),
    [url, next],
  );
  assert.doesNotMatch(JSON.stringify(structured), /禁止采集/);

  const afterLongRow = await collect(
    [
      '{"search_query":"禁止采集","padding":"',
      "x".repeat(2 * 1024 * 1024),
      '"}\r',
      '\n{"search_query":"下一行"}\n',
    ],
    "/chat",
    kimi,
    "application/x-ndjson",
  );
  assert.deepEqual(
    search(afterLongRow).flatMap((x) => x.queries),
    ["下一行"],
  );

  const many = await collect(
    [
      JSON.stringify({
        search_queries: Array.from({ length: 35 }, (_, i) => "关键词" + i),
        web_results: Array.from({ length: 83 }, (_, i) => ({
          url: next + "?id=" + i,
          title: "资料" + i,
          snippet: "甲".repeat(1000),
        })),
      }) + "\n",
    ],
    "/chat",
    kimi,
    "application/x-ndjson",
  );
  assert.deepEqual(
    search(many).map((x) => [x.queries.length, x.results.length]),
    [
      [30, 40],
      [5, 40],
      [0, 3],
    ],
  );
  assert.deepEqual(
    search(many)
      .flatMap((x) => x.results)
      .map((r) => r.rank),
    Array.from({ length: 83 }, (_, i) => i + 1),
  );

  const privacy = await collect(
    [
      line({
        query: "禁止采集",
        prompt: "禁止采集",
        text: "禁止采集",
        queries: ["禁止采集"],
        access_token: "禁止采集",
      }),
      line({ query: "禁止采集", search_results: [] }),
      line({
        message: {
          role: "user",
          search_query: "禁止采集",
          search_results: [{ url: next }],
        },
      }),
      line({ author: "human", search_query: "禁止采集" }),
      line({ user_type: "1", search_query: "禁止采集" }),
      line({ role: "user", query: "禁止采集", search_results: [{ url }] }),
      line({ type: "response", content: { search_query: "禁止采集" } }),
      line({ search_query: [{ role: "user", text: "禁止采集" }] }),
      line({
        role: "assistant",
        type: "thinking",
        search_keywords: ["禁止采集"],
      }),
      "event: THINK\n" + line({ search_query: "禁止采集" }),
      line({
        type: "answer",
        content: JSON.stringify({ search_query: "禁止采集" }),
      }),
      line({
        metadata: {
          cookie: "禁止采集",
          token: { url: "https://example.org/禁止采集" },
        },
      }),
      line({
        search_queries: ["公开", "Authorization: Bearer 禁止采集"],
        search_results: [
          { url: "javascript:alert(1)" },
          { url: "https://login:private@example.org/private" },
          {
            url: "https://example.org/one?access_token=secret#section",
            title: "标题",
            snippet: "cookie=禁止采集",
            raw: "禁止采集",
          },
        ],
      }),
    ],
    "/api/chat/example",
    yuanbao,
  );
  assert.equal(search(privacy).length, 1);
  assert.deepEqual(
    search(privacy).flatMap((x) => x.queries),
    ["公开"],
  );
  assert.deepEqual(
    search(privacy)
      .flatMap((x) => x.results)
      .map((r) => [r.url, r.title, r.snippet]),
    [[url, "标题", ""]],
  );
  assert.doesNotMatch(
    JSON.stringify(privacy),
    /禁止采集|private|secret|access_token|javascript:/,
  );

  for (const path of [
    "/notifications/stream?next=chat",
    "https://example.org/chat",
  ]) {
    const passive = await openPatrol(path, deepseek);
    const raw = line({ search_query: "禁止采集" });
    passive.controller.enqueue(encoder.encode(raw));
    passive.controller.close();
    assert.equal(await passive.response.text(), raw);
    assert.deepEqual(passive.messages, []);
  }
  const stopped = await openPatrol("/chat", kimi);
  stopped.controller.enqueue(encoder.encode('data: {"search_query":'));
  stopped.window.dispatchEvent(new Event("bcl-patrol-stream-end"));
  stopped.controller.enqueue(encoder.encode('"禁止采集"}\n\n'));
  stopped.controller.close();
  await stopped.response.text();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(search(stopped.messages), []);
}

async function main() {
  const window = new EventTarget();
  window.location = new URL("https://chatgpt.com/");
  const messages = [];
  window.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      for (const part of ['data: {"url":"https://exam','ple.org/paper"}\r','\n\r\ndata: [DO','NE]\n\n']) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    }
  }), {headers:{"content-type":"text/event-stream"}});
  window.postMessage = message => {
    messages.push(message);
    if (message.type === "SSE_END") window.dispatchEvent(new Event("read-complete"));
  };
  vm.runInNewContext(interceptor, {window,URL,TextDecoder});
  await (await window.fetch("/chat")).text();
  assert.equal(messages.length,0);
  window.dispatchEvent(new Event("bcl-patrol-stream-begin"));
  const done = once(window, "read-complete", {signal:AbortSignal.timeout(2000)});
  const original = await window.fetch("/chat");
  assert.match(await original.text(),/example.org\/paper/);
  await done;
  assert.equal(messages.filter(m=>m.type==="SSE_START").length,1);
  assert.deepEqual(messages.flatMap(m=>m.urls || []),["https://example.org/paper"]);
  assert.equal(messages.filter(m=>m.isDoneToken).length,1);
  window.dispatchEvent(new Event("bcl-patrol-stream-end"));
  const count = messages.length;
  await (await window.fetch("/chat")).text();
  assert.equal(messages.length,count);
  const result = [{url:"https://example.org/item", title:"sample"}];
  for(const [host,packet] of [
    ["www.doubao.com",{event_data:JSON.stringify({search_result_list:result})}],
    ["chat.deepseek.com",{p:"response/search_results",v:result}],
    ["yuanbao.tencent.com",{referenceList:result}],
    ["www.kimi.com",{refs:result}],
    ["chatgpt.com",{search_result_group:[{entries:result}]}],
    ["www.perplexity.ai",{text:JSON.stringify({web_results:result})}]
  ]){
    const line="data: "+JSON.stringify(packet)+"\n\n";
    const events=await collect([line.slice(0,8),line.slice(8)],"/chat","https://"+host+"/conversation");
    assert.equal(events.find(m=>m.type==="SEARCH")?.results[0]?.url,result[0].url,host);
  }
  await testDoubao();
  await testSearchPackets();
  await testDeepSeekOrganic();
  console.log("Passed SSE observation, Doubao completion, DeepSeek organic Fetch/XHR, four-platform search packets, result order, nested summaries, privacy, stream limits, scope and cancellation.");
}
// Synthetic packets reproduce the field shapes seen in the browser. No live data.
function installXHR(window) {
  class XHR extends EventTarget {
    status = 200;
    responseText = "";
    open(_, url) {
      this.responseURL = new URL(url, window.location).href;
    }
    send(input) {
      assert.equal(input, "unchanged");
    }
    getResponseHeader(key) {
      assert.equal(key, "content-type");
      return "text/event-stream; charset=utf-8";
    }
  }
  vm.runInNewContext(interceptor, {
    window,
    URL,
    TextDecoder,
    crypto: webcrypto,
    XMLHttpRequest: XHR,
  });
  return XHR;
}

function testXHR() {
  for (const ds of [true, false]) {
    const window = new EventTarget();
    const events = [];
    window.location = new URL(
      ds ? "https://chat.deepseek.com/" : "https://yuanbao.tencent.com/",
    );
    window.fetch = () => {
      throw Error("must not replay");
    };
    window.postMessage = (m) => events.push(m);
    const XHR = installXHR(window);
    const route = ds ? "/api/v0/chat/completion" : "/api/chat/fixture";
    const url = "https://example.org/article";
    const packet = ds
      ? {
          p: "response",
          o: "BATCH",
          v: [
            {
              p: "fragments",
              v: [
                { type: "THINK", queries: ["private"] },
                {
                  type: "TOOL_SEARCH",
                  queries: [{ query: "判断依据" }, { query: "信号灯" }],
                  results: [
                    { url, title: "文献", snippet: "摘要", query_indexes: [0] },
                  ],
                },
              ],
            },
          ],
        }
      : {
          type: "deepSearchAgent",
          contents: [
            { type: "think", title: "已搜索private", text: "private" },
            {
              type: "toolCall",
              tcname: "web_search",
              title: "正在搜索交通资料",
            },
            {
              type: "toolCall",
              tcname: "web_search",
              title: "已搜索交通资料",
              items: [
                { type: "bubbleList", bubbles: [{ link: url, text: "站点" }] },
              ],
            },
            { type: "text", text: "private" },
          ],
        };
    const line = (x) => "data: " + JSON.stringify(x) + "\r\n\r\n";
    const payload =
      line(packet) +
      line(
        ds
          ? packet
          : {
              type: "searchGuid",
              docs: [{ url, title: "文献", quote: "摘要" }],
            },
      );
    function play(path, stop = false, redirect = false) {
      const x = new XHR();
      x.open("POST", path);
      x.send("unchanged");
      if (redirect) x.responseURL = "https://unrelated.invalid/chat";
      if (stop) window.dispatchEvent(new Event("bcl-patrol-stream-end"));
      for (let i = 0; i < payload.length; i += 7) {
        x.responseText = payload.slice(0, i);
        x.dispatchEvent(new Event("progress"));
      }
      x.responseText = payload;
      x.dispatchEvent(new Event("load"));
      x.dispatchEvent(new Event("loadend"));
      assert.equal(x.responseText, payload);
    }
    play(route);
    window.dispatchEvent(new Event("bcl-patrol-stream-begin"));
    play("https://unrelated.invalid/chat");
    play("/unrelated");
    play(route, false, true);
    play(route, true);
    assert.equal(events.length, 0);
    window.dispatchEvent(new Event("bcl-patrol-stream-begin"));
    play(route);
    assert.deepEqual(
      events.flatMap((e) => e.queries || []),
      ds ? ["判断依据", "信号灯"] : [],
    );
    assert.deepEqual(
      events.flatMap((e) => e.summaries || []),
      ds ? [] : ["已搜索交通资料"],
    );
    assert.deepEqual(
      events
        .flatMap((e) => e.results || [])
        .map((r) => [r.title, r.snippet, r.url]),
      [["文献", "摘要", url]],
    );
    assert.doesNotMatch(JSON.stringify(events), /private/);
  }
}

async function testDeepSeekOrganic() {
  const route = "/api/v0/chat/completion";
  const history = "/api/v0/chat/history_messages?next=" + route;
  const foreign = "https://other.invalid" + route;
  const marker = webcrypto.randomUUID();
  const url = "https://example.org/source";
  const card = (cite_index) => ({
    url: url + "?PHPSESSID=PRIVATE_SESSION&sid=PRIVATE_ID",
    cite_index,
    rank: 50,
    title: "资料",
    snippet: "检索摘要",
  });
  const frame = (data) => "data: " + JSON.stringify(data) + "\r\n\r\n";
  const finished = frame({ p: "response/status", v: "FINISHED" });
  const evidence =
    frame({
      v: {
        response: {
          fragments: [
            { type: "THINK", content: "PRIVATE_THINK", queries: ["PRIVATE_THINK"] },
            { type: "TOOL_SEARCH", queries: [{ query: "检索甲" }], results: [card(9), card(2)] },
            {
              type: "RESPONSE",
              content: "PRIVATE_ANSWER",
              search_results: [{ url: url + "/PRIVATE_ANSWER" }],
            },
          ],
        },
      },
    }) +
    frame({
      p: "response/fragments/-1",
      o: "BATCH",
      v: [
        { p: "queries", v: ["检索甲", "检索乙"] },
        { p: "results", v: [card(2), card(17)] },
        { p: "content", v: '{"search_query":"PRIVATE_BODY"}' },
      ],
    }) +
    frame({ p: "response/fragments/-1/content", v: "PRIVATE_TEXT" });

  for (const transport of ["fetch", "xhr"]) {
    async function play({
      path = route,
      redirect,
      grant = marker,
      stop = false,
      body = evidence + finished,
    } = {}) {
      const window = new EventTarget();
      window.location = new URL("https://chat.deepseek.com/a/chat/s/abc-123");
      const events = [];
      const targets = [];
      window.postMessage = (message, target) => {
        targets.push(target);
        events.push(message);
        if (message.type === "SSE_END") window.dispatchEvent(new Event("closed"));
      };
      let controller;
      window.fetch = async (input, init) => {
        assert.equal(input, path);
        assert.equal(init.body, "PRIVATE_REQUEST");
        const response = new Response(
          new ReadableStream({
            start(c) {
              controller = c;
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
        Object.defineProperty(response, "url", {
          value: new URL(redirect || path, window.location).href,
        });
        return response;
      };
      const XHR = installXHR(window);
      const begin = (detail) =>
        window.dispatchEvent(Object.assign(new Event("bcl-organic-stream-begin"), { detail }));
      if (grant) begin(grant);
      const xhr = transport === "xhr" && new XHR();
      let response;
      if (xhr) {
        xhr.open("POST", path);
        xhr.send("unchanged");
        if (redirect) xhr.responseURL = new URL(redirect, window.location).href;
      } else {
        response = await window.fetch(path, { method: "POST", body: "PRIVATE_REQUEST" });
      }
      const wire = xhr ? body : encoder.encode(body);
      if (path === route && grant === marker) assert.equal(events[0]?.type, "SSE_START");
      for (let i = 0; i < wire.length; i += 7) {
        // A new grant must never inherit the old stream's partial frame.
        if (stop && i === 14) {
          window.dispatchEvent(new Event("bcl-organic-stream-end"));
          begin(webcrypto.randomUUID());
        }
        if (xhr) {
          xhr.responseText = wire.slice(0, i + 7);
          xhr.dispatchEvent(new Event("progress"));
        } else controller.enqueue(wire.slice(i, i + 7));
      }
      if (xhr) {
        xhr.dispatchEvent(new Event("load"));
        xhr.dispatchEvent(new Event("loadend"));
        assert.equal(xhr.responseText, body);
      } else {
        controller.close();
        assert.equal(await response.text(), body);
      }
      if (!xhr && !stop && events.length && !events.some((m) => m.type === "SSE_END")) {
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(), 2000);
        await once(window, "closed", { signal: timeout.signal }).finally(() => clearTimeout(timer));
      } else await new Promise((resolve) => setImmediate(resolve));
      assert.ok(targets.every((target) => target === window.location.origin));
      assert.doesNotMatch(JSON.stringify(events), /PRIVATE|unchanged/);
      for (const event of events) {
        assert.equal(event.source, "GEO_PULSE_SSE");
        assert.equal(event.organic, marker);
        assert.ok(event.streamId);
        assert.equal(event.streamId, events[0].streamId);
      }
      return events;
    }

    const types = (events) => events.map((m) => m.type);
    const events = await play();
    assert.deepEqual(
      types(events),
      ["SSE_START", "SEARCH", "SEARCH", "SSE_CHUNK", "SSE_END"],
      transport,
    );
    assert.equal(events[3].confirmed, true);
    const searches = events.filter((m) => m.type === "SEARCH");
    assert.deepEqual(
      searches.map((m) => [m.packet, m.part]),
      [
        [1, 0],
        [2, 0],
      ],
    );
    assert.deepEqual(
      searches.flatMap((m) => m.queries),
      ["检索甲", "检索乙"],
    );
    assert.deepEqual(
      searches.flatMap((m) => m.results).map((r) => [r.url, r.rank, r.explicitStreamRank]),
      [
        [url, 1, 9],
        [url, 2, 2],
        [url, 3, 17],
      ],
    );
    const batch = await play({
      path: "/api/v0/chat/regenerate",
      body:
        frame({
          p: "response/search_results",
          v: Array.from({ length: 41 }, (_, i) => card(i + 1)),
        }) + frame({ p: "response", o: "BATCH", v: [{ p: "status", v: "FINISHED" }] }),
    });
    assert.deepEqual(
      batch.filter((m) => m.type === "SEARCH").map((m) => [m.packet, m.part, m.results.length]),
      [
        [1, 0, 40],
        [1, 1, 1],
      ],
    );
    assert.equal(batch.find((m) => m.type === "SSE_CHUNK")?.confirmed, true);
    const resumed = await play({
      path: "/api/v0/chat/continue",
      body: frame({ v: { response: { status: "FINISHED", content: "PRIVATE_BODY" } } }),
    });
    assert.deepEqual(types(resumed), ["SSE_START", "SSE_CHUNK", "SSE_END"]);
    assert.equal(resumed[1].confirmed, true);
    const unconfirmed =
      frame({ p: "response/status", v: "RUNNING" }) + "data: [DONE]\n\n" + finished.trimEnd();
    assert.deepEqual(types(await play({ body: unconfirmed })), ["SSE_START", "SSE_END"]);
    for (const path of [history, foreign]) {
      assert.deepEqual(await play({ path }), []);
      // The initial request can start a stream, but the redirect body is out of scope.
      assert.deepEqual(types(await play({ redirect: path })), ["SSE_START", "SSE_END"]);
    }
    assert.deepEqual(await play({ grant: null }), []);
    assert.deepEqual(await play({ grant: "invalid" }), []);
    assert.deepEqual(types(await play({ stop: true })), ["SSE_START"]);
  }
}

testXHR();
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
