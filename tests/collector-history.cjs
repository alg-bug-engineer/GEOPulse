// Run both packaged document_start scripts against local Web API doubles.
// The VM has no network implementation or access to a browser profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const scripts = ["history-evidence", "reader-start"].map((name) => {
  const filename = path.resolve(__dirname, "../extension/" + name + ".js");
  return new vm.Script(fs.readFileSync(filename, "utf8"), { filename });
});
const id = "offline-1234";
const other = "unrelated-4321";
const deepSeek = "https://chat.deepseek.com/a/chat/s/" + id;
const yuanbao = "https://yuanbao.tencent.com/chat/assistant/" + id;
const kimi = "https://www.kimi.com/chat/" + id;
const dsPath = "/api/v0/chat/history_messages?chat_session_id=" + id;
const ybPath = "/api/conversation/history";
const read = "bcl-history-read";
const cancel = "bcl-patrol-stream-end";
const settle = () => new Promise((resolve) => setImmediate(resolve));

function fixture(href, turns = [], urls = []) {
  const window = new EventTarget();
  const location = (window.location = new URL(href));
  const requests = [],
    reports = [],
    timers = new Map();
  const json = "application/json; charset=utf-8";
  let grant, reject, response;
  const gate = new Promise((ok, no) => {
    grant = ok;
    reject = no;
  });
  const event = (type) => window.dispatchEvent(new Event(type));
  const document = {
    querySelectorAll(selector) {
      if (selector.includes(".search-tool-detail-item"))
        return urls.map((href) => ({ href }));
      assert.match(selector, /data-conv-id/);
      return turns.map((id) => ({
        getAttribute: (name) => (name === "data-conv-id" ? id : null),
        dataset: { convId: id },
      }));
    },
  };
  const chrome = {
    runtime: {
      sendMessage(message) {
        requests.push(structuredClone(message));
        return gate;
      },
    },
  };
  class Xhr extends EventTarget {
    open(method, url) {
      this.url = new URL(url, location).href;
    }
    getResponseHeader(key) {
      return key.toLowerCase() === "content-type" ? this.mime : null;
    }
  }
  window.XMLHttpRequest = Xhr;
  const open = Xhr.prototype.open;
  const orig = (window.fetch = async () => {
    assert.ok(response, "reader attempted its own request");
    return response;
  });
  window.postMessage = (message, target) => {
    assert.equal(target, location.origin);
    reports.push(structuredClone(message));
  };
  const context = vm.createContext({
    window,
    location,
    chrome,
    document,
    Event,
    URL,
    TextDecoder,
    XMLHttpRequest: Xhr,
    setTimeout(fn, ms) {
      timers.set(fn, ms);
      return fn;
    },
    clearTimeout(fn) {
      timers.delete(fn);
    },
  });
  scripts[0].runInContext(context);
  const restored = () => {
    assert.equal(window.fetch, orig);
    assert.equal(Xhr.prototype.open, open);
    assert.equal(timers.size, 0);
  };
  restored();
  scripts[1].runInContext(context);
  restored();
  assert.deepEqual(requests, [{ type: "historyReader" }]);
  return {
    location,
    window,
    event,
    reports,
    restored,
    async authorize(value = true) {
      if (value instanceof Error) reject(value);
      else grant(value);
      await settle();
    },
    running() {
      assert.notEqual(window.fetch, orig);
      assert.notEqual(Xhr.prototype.open, open);
      assert.equal(timers.size, 1);
    },
    expire() {
      for (const fn of [...timers.keys()]) fn();
    },
    async fetch(url, data, options = {}) {
      const body =
        typeof data === "string" || data instanceof ReadableStream
          ? data
          : JSON.stringify(data);
      response = new Response(body, {
        status: options.status ?? 200,
        headers: { "content-type": options.mime || json },
      });
      Object.defineProperty(response, "url", {
        value: new URL(options.final || url, location).href,
      });
      const result = await window.fetch(url);
      assert.equal(result, response);
      response = undefined;
      if (!(body instanceof ReadableStream))
        assert.equal(await result.text(), body);
      await settle();
      return result;
    },
    xhr(url, data, options = {}) {
      const req = new Xhr();
      req.open("GET", url);
      req.responseType = options.text ? "text" : "json";
      req.response = options.text ? JSON.stringify(data) : data;
      req.responseURL = options.final || req.url;
      req.status = options.status ?? 200;
      req.mime = options.mime || json;
      req.dispatchEvent(new Event("load"));
    },
    async finish() {
      event(read);
      await settle();
      restored();
      event(read);
      assert.equal(reports.length, 1);
      const [result] = reports;
      assert.equal(result.type, "HISTORY");
      assert.deepEqual(result.queries, [...new Set(result.queries)]);
      assert.doesNotMatch(JSON.stringify(result), /无关记录|不应读取|不应输出/);
      return result;
    },
  };
}

const search = (...queries) => ({ type: "SEARCH", queries });
const ds = (fragments, thread = id) => ({
  data: {
    biz_data: {
      chat_session_id: thread,
      chat_messages: [{ role: "ASSISTANT", fragments }],
    },
  },
});
const yb = (messageId, title) => ({
  messageId,
  speaker: "ai",
  process: { steps: [{ title }] },
});

(async () => {
  // No permission, no hooks. The URL must still equal the URL when the
  // short-lived reader asked for authorization, including its query string.
  for (const deny of [false, "true", new Error("worker unavailable")]) {
    const f = fixture(deepSeek);
    await f.authorize(deny);
    f.event(read);
    f.restored();
    assert.deepEqual(f.reports, []);
  }
  for (const href of [
    deepSeek + "?other=1",
    deepSeek.replace(id, other),
    deepSeek + "#other",
  ]) {
    const f = fixture(deepSeek);
    f.location.href = href;
    await f.authorize();
    f.restored();
  }
  for (const href of [
    "https://wrong.invalid/chat/" + id,
    "https://chat.deepseek.com/",
  ]) {
    const f = fixture(href);
    await f.authorize();
    f.restored();
  }

  const d = fixture(deepSeek);
  await d.fetch(dsPath, ds([search("不应读取")]));
  d.xhr(dsPath, ds([search("不应读取")]));
  await d.authorize();
  d.running();
  await d.fetch(
    dsPath,
    ds([
      search("路口排队", { query: "交通溢出" }, "路口排队"),
      {
        type: "TOOL_SEARCH",
        queries: [{ query: "判定依据" }],
        content: "不应读取",
      },
      { type: "THINK", search_queries: ["不应读取"] },
      { type: "思考", search_queries: ["不应读取"] },
      { type: "THINKING", search_queries: ["不应读取"] },
      { type: "REASONING", searchQueries: ["不应读取"] },
      { type: "ANSWER", searchQueries: ["不应读取"] },
      { type: "USER", searchQueries: ["不应读取"] },
      { role: "user", fragments: [search("不应读取")] },
      { user_type: 1, fragments: [search("不应读取用户提问")] },
      { author: { role: "user" }, search_queries: ["不应读取作者提问"] },
      { thinking_block: search("不应读取思考块") },
      search({ role: "user", text: "不应读取伪装检索词" }),
      { question: search("不应读取"), thinking: search("不应读取") },
      { query: "不应读取", text: "不应输出" },
      { type: "SEARCH", queries: ["token=不应读取"] },
    ]),
  );
  assert.deepEqual(d.reports, []);
  const data = await d.finish();
  assert.deepEqual(data.queries, ["路口排队", "交通溢出", "判定依据"]);
  assert.deepEqual(data.summaries, []);

  // An unrelated site, a redirect outside the site, and a response for a
  // different conversation cannot be attributed to this page.
  const skip = fixture(deepSeek);
  await skip.authorize();
  const wrong = ds([search("无关记录")]);
  await skip.fetch("https://wrong.invalid" + dsPath, wrong);
  await skip.fetch(dsPath, wrong, { final: "https://wrong.invalid" + dsPath });
  await skip.fetch(dsPath.replace(id, other), ds([search("无关记录")], other));
  // A matching ID in the JSON cannot override a conflicting request URL.
  await skip.fetch(dsPath.replace(id, other), wrong);
  await skip.fetch(dsPath, ds([search("无关记录")], other));
  await skip.fetch("/api/chat/history/suggest", wrong);
  await skip.fetch(dsPath, wrong, { mime: "text/html" });
  await skip.fetch(dsPath, wrong, { status: 403 });
  await skip.fetch(dsPath, "{not json");
  skip.xhr("/api/conversation/list", wrong);
  skip.xhr(dsPath, wrong, { final: "https://wrong.invalid" + dsPath });
  assert.deepEqual((await skip.finish()).queries, []);

  const y = fixture(yuanbao, [id + "_2"]);
  await y.authorize();
  y.running();
  y.xhr(ybPath, yb(id + "_1", "已搜索无关记录"));
  y.xhr(ybPath, yb(id + "_2", "已搜索信号交叉口排队判断"), { text: true });
  y.xhr(ybPath, {
    ...yb(id + "_2", "已搜索公开来源"),
    question: { title: "已搜索不应读取" },
    thinking: { title: "已搜索不应读取" },
    text: "不应输出",
  });
  y.xhr(ybPath, { ...yb(id + "_2", "已搜索不应读取"), speaker: "human" });
  const labels = await y.finish();
  assert.deepEqual(labels.queries, []);
  assert.deepEqual(labels.summaries, [
    "已搜索信号交叉口排队判断",
    "已搜索公开来源",
  ]);

  // A single JSON response can include the previous turn and even a
  // different conversation. Bind evidence to the one rendered message ID.
  const mixed = fixture(yuanbao, [id + "_2"]);
  await mixed.authorize();
  await mixed.fetch(ybPath, {
    conversationId: id,
    extra: { title: "已搜索无关记录（没有消息号）" },
    messages: [
      { ...yb(id + "_1", "已搜索无关记录"), searchKeywords: ["无关记录"] },
      { ...yb(id + "_2", "已搜索无关记录"), conversationId: other },
      { extra: { title: "已搜索无关记录（未绑定回复）" } },
      {
        ...yb(id + "_2", "已搜索交通法规"),
        content: JSON.stringify({
          searchInfo: { searchKeywords: [{ queryText: "交通法规" }] },
        }),
      },
      { messageId: id + "_2", type: "THINK", title: "已搜索不应读取" },
    ],
  });
  const current = await mixed.finish();
  assert.deepEqual(current.summaries, ["已搜索交通法规"]);
  assert.deepEqual(current.queries, ["交通法规"]);

  for (const turns of [[], [id + "_1", id + "_2"]]) {
    const ambiguous = fixture(yuanbao, turns);
    await ambiguous.authorize();
    ambiguous.xhr(ybPath, yb(id + "_2", "已搜索无关记录"));
    assert.deepEqual((await ambiguous.finish()).summaries, []);
  }

  // Only explicit web-search tool parameters carry a search term. Keep each
  // chat's evidence separate even inside the same history response.
  const k = fixture(kimi);
  await k.authorize();
  const tool = (term) => ({ name: "web_search", input: { query: term } });
  await k.fetch("/api/chat/history", {
    messages: [
      { chat_id: other, role: "assistant", tool_calls: [tool("无关记录")] },
      { chat_id: id, role: "user", tool_calls: [tool("不应读取")] },
      {
        chat_id: id,
        role: "assistant",
        tool_calls: [
          tool("道路通行能力"),
          { name: "web_search", arguments: { query: "道路设计规范" } },
          {
            name: "web_search",
            arguments: JSON.stringify({ query: "信号配时" }),
          },
          { name: "other_tool", input: { query: "不应读取" } },
          { arguments: { query: "不应读取" } },
        ],
      },
    ],
  });
  assert.deepEqual((await k.finish()).queries, [
    "道路通行能力",
    "道路设计规范",
    "信号配时",
  ]);

  // The session and its messages may be siblings. The scope must not
  // escape into another field or override a conflicting item-level id.
  const nested = fixture(kimi);
  await nested.authorize();
  await nested.fetch("/api/chat/history", {
    chat: { id },
    messages: [
      { role: "assistant", tool_calls: [tool("交通流判据")] },
      { role: "assistant", chat_id: other, tool_calls: [tool("无关记录")] },
    ],
    extra: tool("不应输出"),
  });
  await nested.fetch("/api/chat/history", {
    chat: { id: other },
    messages: [tool("无关记录")],
  });
  assert.deepEqual((await nested.finish()).queries, ["交通流判据"]);
  const pages = ["a", "b", "c", "d"].map((x) => "https://example.org/" + x);
  for (const list of [
    pages,
    pages.slice(0, 3),
    [...pages.slice(1), pages[2]],
    [],
  ]) {
    const check = fixture(kimi, [], list);
    await check.authorize();
    await check.fetch("/api/chat/history", {
      messages: [
        { role: "user", query: "不应读取" },
        {
          role: "assistant",
          search: { queries: ["道路通行能力"] },
          searchResult: pages.map((url) => ({ url })),
        },
      ],
    });
    assert.deepEqual(
      (await check.finish()).queries,
      list === pages ? ["道路通行能力"] : [],
    );
  }
  // The page can finish rendering before the observer's clone reaches EOF.
  // A read request in that window should still produce one complete report.
  const late = fixture(deepSeek);
  await late.authorize();
  let source;
  const original = await late.fetch(
    dsPath,
    new ReadableStream({
      start(controller) {
        source = controller;
      },
    }),
  );
  const payload = ds([search("滞后返回的检索词")]);
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const split = bytes.findIndex((byte) => byte >= 0x80) + 1;
  source.enqueue(bytes.slice(0, split));
  await settle();
  late.event(read);
  await settle();
  assert.deepEqual(late.reports, []);
  source.enqueue(bytes.slice(split));
  source.close();
  assert.deepEqual(await original.json(), payload);
  await settle();
  assert.equal(late.reports.length, 1);
  assert.deepEqual(late.reports[0].queries, ["滞后返回的检索词"]);
  late.restored();
  late.event(read);
  assert.equal(late.reports.length, 1);

  // End-of-job, page teardown, timeout, and a new route must all disarm
  // the observer. Neither the original fetch response nor XHR is consumed.
  for (const reason of [cancel, "pagehide", "timeout", "route"]) {
    const f = fixture(deepSeek);
    await f.authorize();
    f.running();
    f.xhr(dsPath, wrong);
    if (reason === "route") f.location.pathname += "-changed";
    else if (reason === "timeout") f.expire();
    else f.event(reason);
    f.event(read);
    f.restored();
    assert.deepEqual(f.reports, []);
  }
  const pending = fixture(deepSeek);
  await pending.authorize();
  let stream;
  const response = await pending.fetch(
    dsPath,
    new ReadableStream({
      start(controller) {
        stream = controller;
      },
    }),
  );
  pending.event(cancel);
  pending.restored();
  stream.enqueue(new TextEncoder().encode(JSON.stringify(wrong)));
  stream.close();
  assert.deepEqual(await response.json(), wrong);
  pending.event(read);
  assert.deepEqual(pending.reports, []);

  console.log(
    "Passed history authorization, DeepSeek, Yuanbao and Kimi evidence binding, privacy exclusions, late reads and hook cleanup.",
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
