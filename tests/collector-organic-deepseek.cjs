// Disposable profile with the real MV3 worker and panel. All chats, search
// streams, sources and page changes are supplied by this offline fixture.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const dir = path.resolve(__dirname, "../extension");
const origin = "https://chat.deepseek.com";
const doubao = "https://www.doubao.com/chat/";
const html = `<!doctype html><meta charset=utf-8>
<aside><input placeholder="搜索历史"></aside>
<button id=new>开启新对话</button>
<main></main>
<div>
  <div><textarea class="ds-scroll-area" name="search" placeholder="给 DeepSeek 发送消息 "></textarea></div>
  <div role=button id=file><svg width="16" height="16"><path d="M2 1L6 2L6 8Z"/></svg></div>
  <div role=button id=arrow class="ds-button"><svg width="16" height="16"><path d="M8.3125 0.980206C8.66767 1 8.9 2 9 3V15.0417H7V3.95579Z"/></svg></div>
</div>
<aside id=drawer></aside>
<script>
const main = document.querySelector("main");
const editor = document.querySelector("textarea");
const drawer = document.querySelector("#drawer");
window.captures = 0;
window.addEventListener("bcl-organic-stream-begin", () => window.captures++);
let id = 0;
function pair(text) {
  const q = document.createElement("div"), a = document.createElement("div");
  q.className = a.className = "ds-message";
  q.innerHTML = '<div class="ds-collapsible-text"><div></div></div>';
  q.querySelector(".ds-collapsible-text > div").textContent = text;
  a.innerHTML = '<div class="ds-think-header">已深度思考</div>' +
    '<div class="ds-think-content"><div class="ds-markdown">页面可见思考</div></div>' +
    '<span>搜索到 2 个网页</span><span class="ds-search-query">原页检索词</span>' +
    '<div class="ds-assistant-message-main-content"><div class="ds-markdown"><strong></strong>' +
    '<span class="ds-markdown-cite">2</span><a href="https://plain.invalid/info?token=PRIVATE">正文链接</a></div></div>' +
    '<span class="expand">2 个网页</span>';
  a.querySelector("strong").textContent = "回答 " + text;
  a.querySelector(".expand").onclick = () => {
    // External portal with explicit ranks and reverse DOM order.
    drawer.innerHTML = [2,1].map(n =>
      '<a href="https://source.invalid/' + n + '?token=PRIVATE">' +
      '<span class="ds-markdown-cite">' + n + '</span>' +
      '<div class="search-view-card__title">网页标题' + n + '</div>' +
      '<div class="search-view-card__snippet">网页摘要' + n + '</div></a>'
    ).join("");
  };
  main.append(q, a);
  // Production renders its controls as a sibling after the main text.
  setTimeout(() => {
    if (!a.isConnected) return;
    const actions = document.createElement("div");
    actions.className = "ds-flex";
    actions.innerHTML = '<div class="ds-flex"><div role=button class="ds-button ds-button--iconLabelTertiary" aria-label="朗读">朗读</div></div>';
    a.after(actions);
  }, 400);
}
function send() {
  const text = editor.value;
  if (!text) return;
  editor.value = "";
  if (location.pathname !== "/") return pair(text);
  const path = "/a/chat/s/test-" + ++id;
  if (id === 1) {
    fetch("/api/v0/chat/completion", {method: "POST"}).then(r => r.text());
    history.pushState({}, "", path);
    setTimeout(() => pair(text), 80);
  } else {
    pair(text);
    setTimeout(() => history.replaceState({}, "", path), 80);
  }
}
document.querySelector("#new").onclick = () => {
  history.pushState({}, "", "/");
  main.replaceChildren();
  drawer.replaceChildren();
};
document.querySelector("#arrow").onclick = send;
editor.onkeydown = e => {
  if (e.key === "Enter" && !e.shiftKey) {e.preventDefault(); send();}
};
if (location.pathname.startsWith("/a/chat/s/")) pair("HISTORY_PRIVATE");
</script>`;
const packet = {
  p: "response",
  o: "BATCH",
  v: [
    {
      p: "fragments",
      v: [
        { type: "THINK", queries: ["HIDDEN_PRIVATE"] },
        {
          type: "TOOL_SEARCH",
          queries: [{ query: "流内检索词" }],
          results: [
            {
              url: "https://stream.invalid/info",
              title: "流内来源",
              query_indexes: [0],
            },
          ],
        },
      ],
    },
  ],
};

async function archive(worker) {
  return worker.evaluate(async () => {
    const name = "collector-organic";
    if (!(await indexedDB.databases()).some((db) => db.name === name))
      return [];
    const result = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await result(indexedDB.open(name));
    try {
      const tx = db.transaction(["sessions", "messages"]);
      const sessions = await result(tx.objectStore("sessions").getAll());
      return await Promise.all(
        sessions.map(async ({ site, path, id }) => {
          const messages = await result(
            tx
              .objectStore("messages")
              .getAll(IDBKeyRange.bound([id], [id, []])),
          );
          return {
            site,
            path,
            id,
            messages: messages.sort((a, b) => a.index - b.index),
          };
        }),
      );
    } finally {
      db.close();
    }
  });
}

(async () => {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    args: [
      "--disable-extensions-except=" + dir,
      "--load-extension=" + dir,
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  const errors = [];
  ctx.setDefaultTimeout(6500);
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const worker =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  let panel, ds;
  async function openPanel(target, auto = false) {
    panel = await ctx.newPage();
    await target.bringToFront();
    await panel.goto(new URL("sidepanel.html", worker.url()).href);
    // Keep the simulated panel in the background, like a native sidebar.
    if (!auto)
      await panel.evaluate(() => document.getElementById("goOrganic").click());
  }
  async function state(name, status) {
    await panel.locator("#organicControl").waitFor({ state: "visible" });
    await panel
      .waitForFunction(
        ({ name, status }) =>
          document.querySelector("#organicHeading").textContent ===
            (name === "DeepSeek" ? "DeepSeek " : name) + "网页随聊" &&
          document.querySelector("#organicState").textContent === status,
        { name, status },
      )
      .catch(async () =>
        assert.fail(await panel.locator("#organicControl").innerText()),
      );
  }
  async function toggle(id, value, site = "deepseek") {
    const selector = "#organic" + id;
    const input = panel.locator(selector);
    await panel.waitForFunction(
      (s) => !document.querySelector(s).disabled,
      selector,
    );
    assert.equal(await input.isChecked(), !value);
    await input.evaluate((el) => el.click());
    await panel.waitForFunction(
      async ({ selector, site, key, value }) => {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        const status = await chrome.runtime.sendMessage({
          type: "organic.status",
          site,
          tabId: tab.id,
        });
        const input = document.querySelector(selector);
        return (
          status.preferences?.[key] === value &&
          !input.disabled &&
          input.checked === value
        );
      },
      { selector, site, value, key: id === "Start" ? "enabled" : "thought" },
    );
  }
  async function send(text, click = false) {
    const editor = ds.locator('textarea[name="search"]');
    await editor.fill(text);
    if (click) await ds.locator("#arrow svg").click();
    else await editor.press("Enter");
  }
  async function saved(n, text, ready = () => true) {
    let records;
    for (let i = 0; i < 80; i++) {
      records = await archive(worker);
      const record = records.find(
        (r) => r.site === "deepseek" && r.path === "/a/chat/s/test-" + n,
      );
      const answer = record?.messages.find(
        (m) => m.role === "assistant" && m.text.startsWith("回答 " + text),
      );
      if (answer?.status === "complete" && ready(answer)) {
        assert.ok(
          record.messages.some(
            (m) =>
              m.role === "user" && m.id === answer.parentId && m.text === text,
          ),
        );
        return answer;
      }
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
    assert.fail("Missing " + text + " " + JSON.stringify({ records, errors }));
  }
  try {
    await ctx.route(/^https?:/, (route) => {
      const request = route.request();
      if (
        request.url() === origin + "/api/v0/chat/completion" &&
        request.method() === "POST"
      )
        return route.fulfill({
          contentType: "text/event-stream",
          body: "data: " + JSON.stringify(packet) + "\n\ndata: [DONE]\n\n",
        });
      if (
        request.url().startsWith(origin + "/") &&
        request.isNavigationRequest()
      )
        return route.fulfill({ contentType: "text/html", body: html });
      if (request.url() === doubao)
        return route.fulfill({
          contentType: "text/html",
          body: "<textarea data-testid=chat_input_input></textarea>",
        });
      errors.push("Unexpected request " + request.url());
      return route.abort();
    });
    const db = await ctx.newPage();
    await db.goto(doubao);
    ds = await ctx.newPage();
    await ds.goto(origin + "/sign_in");
    await openPanel(db);
    await state("豆包", "已连接");
    await toggle("Start", true, "doubao");
    await ds.bringToFront();
    await state("DeepSeek", "请先登录");
    await ds.goto(origin + "/a/chat/s/old");
    await state("DeepSeek", "已连接");
    await toggle("Thought", true);
    await toggle("Start", true);
    await state("DeepSeek", "等待发送");
    await panel.close();

    await ds.locator("textarea").fill("DRAFT_PRIVATE");
    await ds.locator("textarea").press("Shift+Enter");
    await ds.locator("#file svg").click();
    await ds.locator("aside input").press("Enter");
    assert.equal(await ds.evaluate(() => window.captures), 0);
    assert.deepEqual(await archive(worker), []);
    await ds.locator("#new").click();
    await send("回车提问");
    const first = await saved(1, "回车提问");
    assert.equal(await ds.evaluate(() => window.captures), 1);
    assert.ok(
      first.steps.some(
        (s) => s.kind === "thought" && s.text.includes("页面可见思考"),
      ),
    );
    assert.ok(first.links.some((l) => l.kind === "citation" && !l.url));
    await ds.locator(".expand").click();
    const updated = await saved(1, "回车提问", (a) =>
      a.links.some(
        (l) => l.kind === "citation" && l.url === "https://source.invalid/2",
      ),
    );
    const search = updated.steps.find(
      (s) => s.kind === "search" && s.provenance === "原页",
    );
    assert.deepEqual(search.queries, ["原页检索词"]);
    assert.equal(search.expectedResults, 2);
    assert.deepEqual(
      search.results.map((r) => r.displayRank),
      [1, 2],
    );
    const supplement = updated.steps.find((s) => s.provenance === "同源流");
    assert.deepEqual(supplement?.queries, ["流内检索词"]);
    assert.equal(supplement.results[0].url, "https://stream.invalid/info");
    await ds.locator("#new").click();
    await send("箭头提问", true);
    await saved(2, "箭头提问");
    await ds.reload();
    await send("刷新后追问");
    await saved(2, "刷新后追问");
    const records = await archive(worker);
    assert.equal(records.length, 2);
    assert.equal(
      records.find((r) => r.path.endsWith("test-2")).messages.length,
      4,
    );
    assert.doesNotMatch(JSON.stringify(records), /PRIVATE/);

    await openPanel(ds, true);
    await state("DeepSeek", "记录中");
    const library = panel.locator("#organicLibrary");
    const entry = library.locator(".org-entry").filter({ hasText: "回车提问" });
    assert.match(await entry.innerText(), /DeepSeek/);
    await entry.evaluate((el) => el.click());
    await library.getByText("DeepSeek · 已完成", { exact: true }).waitFor();
    assert.equal(
      await library
        .locator('a[href^="https://chat.deepseek.com/"]')
        .getAttribute("href"),
      origin + "/a/chat/s/test-1",
    );
    await library
      .getByRole("button", { name: "过程视图" })
      .evaluate((el) => el.click());
    await library
      .locator(".org-step .evidence")
      .filter({ hasText: "网页摘要2" })
      .waitFor();
    for (const text of [
      "原页检索词",
      "流内检索词",
      "页面可见思考",
      "网页标题2",
      "流内来源",
    ])
      assert.ok((await library.innerText()).includes(text), text);
    for (const [selector, url] of [
      [".ref", "https://source.invalid/2"],
      [".org-link", "https://plain.invalid/info"],
    ]) {
      await library.locator(".prose " + selector).evaluate((el) => el.click());
      const source = library.locator(".sources .org-target");
      assert.equal(await source.locator("a").getAttribute("href"), url);
      await source.getByText("返回原文 1").evaluate((el) => el.click());
    }

    await ds.goto(origin + "/sign_in");
    await state("DeepSeek", "请先登录");
    await send("LOGIN_PRIVATE");
    assert.equal(await ds.evaluate(() => window.captures), 0);
    await ds.goto(origin + "/a/chat/s/test-3");
    await state("DeepSeek", "等待发送");
    await toggle("Start", false);
    await state("DeepSeek", "已连接");
    await send("OFF_PRIVATE", true);
    assert.equal(await ds.evaluate(() => window.captures), 0);
    await db.bringToFront();
    await state("豆包", "等待发送");
    assert.equal(await panel.locator("#organicStart").isChecked(), true);
    assert.equal(await panel.locator("#organicThought").isChecked(), false);
    assert.deepEqual(await archive(worker), records);

    // Re-enable on the same page. Earlier bubbles, including the answer
    // rendered while disabled, must not be attached to the next turn.
    await ds.bringToFront();
    await state("DeepSeek", "已连接");
    await toggle("Thought", false);
    await toggle("Start", true);
    await send("关闭思考后的新问题");
    const answer = await saved(3, "关闭思考后的新问题");
    assert.ok(!answer.steps.some((s) => s.kind === "thought"));
    assert.doesNotMatch(JSON.stringify(answer), /页面可见思考/);
    assert.doesNotMatch(JSON.stringify(await archive(worker)), /PRIVATE/);
    assert.deepEqual(errors, []);
    console.log("DeepSeek automatic capture, site isolation and replay passed");
  } finally {
    await ctx.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
