const assert = require("node:assert/strict");
const { chromium } = require("playwright");
(async () => {
  const dir = require("path").resolve(__dirname, "../extension");
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    args: [
      "--disable-extensions-except=" + dir,
      "--load-extension=" + dir,
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  try {
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const page = await ctx.newPage();
    const send = (action) =>
      worker.evaluate(
        async (action) =>
          chrome.tabs.sendMessage(
            (await chrome.tabs.query({ active: true }))[0].id,
            action,
          ),
        action,
      );
    const data = () =>
      worker.evaluate(async () =>
        Object.values(await chrome.storage.local.get(null)),
      );
    let body;
    await ctx.route("https://**/*", (route) =>
      route.request().url().endsWith("/chat")
        ? route.fulfill({
            contentType: "text/event-stream",
            body: 'data: {"query":"关键词","search_results":[{"title":"来源","url":"https://example.org/test"}]}\n\n',
          })
        : route.fulfill({ contentType: "text/html", body }),
    );
    for (const url of ["https://chatgpt.com/", "https://gemini.google.com/app"]) {
      body = '<textarea id="prompt-textarea"></textarea><button data-testid="send-button">send</button>';
      await page.goto(url);
      await page.waitForTimeout(150);
      const response = await send("start").catch(() => null);
      assert.ok(!response?.active, url);
      assert.equal(await page.inputValue("textarea"), "");
    }
    for (const [host, q, a] of [
      [
        "www.doubao.com",
        "data-testid=send_message",
        "data-testid=receive_message",
      ],
      [
        "chat.deepseek.com",
        "class=ds-message",
        "class=ds-assistant-message-main-content",
      ],
      [
        "yuanbao.tencent.com",
        "data-conv-speaker=human",
        "data-conv-speaker=ai",
      ],
      ["www.kimi.com", "class=segment-user", "class=segment-assistant"],
      ["www.perplexity.ai", "data-testid=query", "class=prose"],
    ]) {
      body =
        "<div " +
        q +
        ">hello</div><div " +
        a +
        '>answer<pre><code>const x = 1;</code></pre><table><tr><td>cell</td></tr></table><sup><a href="https://example.com/?token=private">1</a></sup></div>';
      await page.goto("https://" + host + "/conversation");
      await page.waitForTimeout(150);
      assert.equal((await send("status")).active, false);
      assert.equal((await send("start")).active, true);
      assert.match(
        await page.evaluate(async () => (await fetch("/chat")).text()),
        /query/,
      );
      await page.waitForTimeout(100);
      assert.equal((await send("stop")).active, false);
      const r = (await data()).sort((a, b) => b.at - a.at)[0];
      assert.deepEqual(
        r.turns.map((t) => t.role),
        ["user", "assistant"],
      );
      assert.equal(r.turns[1].links[0].url, "https://example.com/");
      assert.equal(r.turns[1].links[0].citation, true);
      assert.equal(r.evidence[0].results[0].title, "来源");
      assert.equal(r.evidence[0].queries[0], "关键词");
    }
    await page.goto(new URL("sidepanel.html", worker.url()).href);
    page.setDefaultTimeout(3000);
    await page.click("#goLibrary");
    await page.locator("#results > button").first().click();
    await page.locator("article.user").getByText("hello", { exact: true }).waitFor();
    await page.locator("article pre code").waitFor();
    await page.locator("article table td").waitFor();
    const download = page.waitForEvent("download");
    await page.click("#markdown");
    const md = require("fs").readFileSync(
      await (await download).path(),
      "utf8",
    );
    assert.match(md, /const x = 1;/);
    assert.match(md, /\| cell \|/);
    assert.ok(!md.includes("token=private"));
    const count = (await data()).length;
    page.once("dialog", (d) => d.accept());
    await page.click("#remove");
    await page.waitForFunction(
      (n) => document.querySelectorAll("#history option").length === n,
      count - 1,
    );
    await page.click("#goCollect");
    await page.getByText("采集与调度设置").click();
    await page.selectOption("[name=mode]", "parallel");
    await page.fill("[name=limit]", "3");
    await page.fill("[name=interval]", "90");
    await page.fill("[name=check]", "60");
    await page.fill("[name=timeout]", "2");
    await page.click("#schedule button[type=submit]");
    await page.getByText(/超时需大于/).waitFor();
    await page.fill("[name=timeout]", "6");
    await page.click("#schedule button[type=submit]");
    await page.getByText("已保存", { exact: true }).waitFor();
    await page.reload();
    await page.getByText(/最多 3 个平台并行/).waitFor();
    await page.getByText("采集与调度设置").click();
    await page.click("#reset");
    await page.getByText("已保存", { exact: true }).waitFor();
    assert.equal(await page.inputValue("[name=interval]"), "180");
    body =
      '<textarea id="ask-input"></textarea><button aria-label="Submit">send</button>';
    const chat = await ctx.newPage();
    await chat.goto("https://www.perplexity.ai/test");
    await chat.waitForTimeout(200);
    await chat.evaluate(() => {
      document.querySelector("button").onclick = () => {
        const input = document.querySelector("textarea");
        for (const role of ["user", "assistant"]) {
          const div = document.createElement("div");
          div.dataset.testid = role === "user" ? "query" : "answer";
          div.textContent = role === "user" ? input.value : "answer";
          document.body.append(div);
        }
        input.value = "";
      };
    });
    const state = await send("start");
    const tab = await worker.evaluate(
      async () => (await chrome.tabs.query({ active: true }))[0].id,
    );
    const act = async (op) =>
      worker.evaluate(
        async (args) => {
          await enqueue(args);
          return (await chrome.storage.session.get("queue")).queue;
        },
        { op, tab, documentId: state.documentId, prompts: ["one", "two"] },
      );
    await act("add");
    assert.equal((await act("resume")).items[0].phase, "waiting");
    await act("pause");
    assert.equal((await act("tick")).running, false);
    await act("resume");
    assert.equal((await act("tick")).items.length, 2);
    await chat.waitForTimeout(25500);
    assert.equal((await act("tick")).items.length, 1);
    await act("tick");
    assert.equal(await chat.locator("[data-testid=query]").count(), 1);
    await chat.fill("textarea", "my draft");
    await worker.evaluate(async () => {
      const { queue } = await chrome.storage.session.get("queue");
      queue.next = 0;
      await chrome.storage.session.set({ queue });
    });
    assert.match((await act("tick")).error, /草稿/);
    assert.equal(await chat.inputValue("textarea"), "my draft");
    await act("clear");
    await chat.route("**/icons/optional", (route) =>
      route.fulfill({ status: 403, body: "unavailable" }),
    );
    await chat.evaluate(() => fetch("/icons/optional").then((r) => r.text()));
    await chat.waitForTimeout(100);
    assert.equal((await send("status")).error, "");
    await chat.route("**/chat/completion", (route) =>
      route.fulfill({ status: 429, body: "limited" }),
    );
    await chat.evaluate(() => fetch("/chat/completion").then((r) => r.text()));
    await chat.waitForTimeout(100);
    assert.match((await send("status")).error, /受限/);
    console.log(
      "Passed queue submission, pause, cooldown and draft protection.",
    );
    console.log("Passed five collector fixtures, SSE, replay and deletion.");
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
