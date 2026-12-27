// Run against an isolated Chrome profile. Every navigation resolves to an
// in-memory fixture, and the resolver is disabled even for requests outside it.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const dir = require("node:path").resolve(__dirname, "../extension");
const fixture = `<main>
<div><textarea id="chat-input"></textarea></div>
<div role="button"><svg><path d="M1 1H2V3H4"/></svg></div>
<div role="button" id="arrow"><svg><path d="M8.3125 0.980206C8.66767 1 8.9 2 9 3V15.0417H7V3.95579Z"/></svg></div>
</main><script>
window.posts=0;
document.getElementById('arrow').onclick=()=>{window.posts++};
</script>`;
(async () => {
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
    let loads = 0;
    await ctx.route("**/*", (route) => {
      if (
        route.request().url() !== "https://chat.deepseek.com/" ||
        route.request().resourceType() !== "document"
      )
        return route.abort();
      loads++;
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: fixture,
      });
    });
    const start = async () => {
      const result = await worker.evaluate(async () => {
        const [before] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        await enqueue({
          op: "batch",
          prompts: ["本地回显测试"],
          platforms: ["DeepSeek"],
        });
        await chrome.alarms.clear("collector");
        const { queue: q } = await chrome.storage.session.get("queue");
        const task = q.items[0];
        const tab = await chrome.tabs.get(task.tab);
        const state = await sendTab(task.tab, "status");
        return {
          original: before.id,
          win: before.windowId,
          tab: tab.id,
          task,
          active: tab.active,
          hidden: state.hidden,
          touched: state.touched,
          error: q.error,
        };
      });
      assert.equal(result.task.phase, "waiting", result.error);
      assert.equal(result.active, false);
      assert.equal(result.touched, false);
      const page = ctx
        .pages()
        .find((p) => p.url() === "https://chat.deepseek.com/");
      assert.ok(page);
      assert.equal(await page.evaluate(() => window.posts), 1);
      console.log("Chromium on initial submit", {
        active: result.active,
        hidden: result.hidden,
        touched: result.touched,
      });
      return { ...result, page };
    };
    const delayed = (scenario, mode, answerDelayed = false) =>
      worker.evaluate(
        async ({ win, tab, mode, answerDelayed }) => {
          await chrome.storage.local.set({
            schedule: { ...defaults, delayed: mode },
          });
          // Chromium in headless mode can mark every tab visible. Model the
          // content-script responses for a hidden transcript after 31 seconds,
          // or a hidden page with only the question at the 60-second mark.
          // Do not modify the actual focus, tab state, pointer, or DOM.
          const realSend = sendTab;
          sendTab = async (id, msg) => {
            if (id === tab && msg?.op === "check")
              return {
                waiting: true,
                delayed: true,
                hidden: true,
                answerDelayed,
              };
            const reply = await realSend(id, msg);
            return id === tab && msg === "status"
              ? { ...reply, hidden: true }
              : reply;
          };
          try {
            await enqueue({ op: "tick" });
            await chrome.alarms.clear("collector");
          } finally {
            sendTab = realSend;
          }
          const { queue: q } = await chrome.storage.session.get("queue");
          const task = q.items[0];
          const [now] = await chrome.tabs.query({
            active: true,
            windowId: win,
          });
          const current = await chrome.tabs.get(tab);
          const status = await sendTab(tab, "status");
          return {
            active: now.id,
            windowId: current.windowId,
            tab: current.id,
            status,
            receivedAt: task.receivedAt,
            movedAt: task.movedAt,
            windowed: task.windowed,
            stage: task.stage,
            focused: (await chrome.windows.get(current.windowId)).focused,
            error: q.error,
          };
        },
        { win: scenario.win, tab: scenario.tab, mode, answerDelayed },
      );
    async function reset(scenario) {
      await worker.evaluate(async () => {
        await enqueue({ op: "cancel" });
        const { queue } = await chrome.storage.session.get("queue");
        queue.next = 0;
        await chrome.storage.session.set({ queue });
      });
      await scenario.page.close();
    }
    const first = await start();
    const waiting = await delayed(first, "wait");
    assert.equal(waiting.windowId, first.win);
    assert.equal(waiting.active, first.original);
    assert.equal(await first.page.evaluate(() => window.posts), 1);
    const moved = await delayed(first, "window");
    console.log("Chromium after simulated delayed hidden response", {
      stage: moved.stage,
      focused: moved.focused,
    });
    assert.ok(!moved.error, moved.error);
    assert.equal(moved.focused, false);
    assert.equal(moved.tab, first.tab);
    assert.equal(moved.active, first.original);
    assert.notEqual(moved.windowId, first.win);
    assert.equal(moved.windowed, true);
    assert.equal(moved.status.documentId, first.task.documentId);
    assert.equal(await first.page.evaluate(() => window.posts), 1);
    const again = await delayed(first, "window");
    assert.equal(again.windowId, moved.windowId);
    assert.equal(again.active, first.original);
    assert.equal(await first.page.evaluate(() => window.posts), 1);
    assert.equal(loads, 1);
    await reset(first);

    // Deliver the receipt through the actual content script. A stale "no
    // echo" check must not promote a page once that receipt has been stored.
    const echo = await start();
    await echo.page.evaluate(() => {
      const question = document.createElement("div");
      question.className = "ds-message";
      question.textContent = document.querySelector("textarea").value;
      document.body.append(question);
    });
    const receivedAt = await worker.evaluate(async () => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const { queue } = await chrome.storage.session.get("queue");
        const stamp = queue.items[0]?.receivedAt;
        if (stamp) return stamp;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    });
    assert.ok(receivedAt, "missing actual question receipt");
    const stale = await delayed(echo, "window");
    assert.equal(stale.windowId, echo.win);
    assert.ok(!stale.movedAt);
    const held = await delayed(echo, "wait", true);
    assert.equal(held.windowId, echo.win);
    assert.ok(!held.movedAt);
    assert.match(held.stage, /后台未显示回答/);
    const promoted = await delayed(echo, "window", true);
    assert.ok(!promoted.error, promoted.error);
    assert.ok(promoted.movedAt && promoted.windowed);
    assert.equal(promoted.receivedAt, receivedAt);
    assert.notEqual(promoted.windowId, echo.win);
    assert.equal(promoted.focused, false);
    assert.equal(promoted.tab, echo.tab);
    assert.equal(promoted.status.documentId, echo.task.documentId);
    assert.equal(promoted.active, echo.original);
    assert.match(promoted.stage, /后台未显示回答.*未重发/);
    const repeat = await delayed(echo, "window", true);
    assert.equal(repeat.movedAt, promoted.movedAt);
    assert.equal(repeat.windowId, promoted.windowId);
    assert.equal(repeat.active, echo.original);
    assert.equal(await echo.page.evaluate(() => window.posts), 1);
    assert.equal(loads, 2);
    await reset(echo);

    const second = await start();
    await second.page.locator("textarea").click();
    await worker.evaluate(
      (id) => chrome.tabs.update(id, { active: true }),
      second.original,
    );
    const kept = await delayed(second, "window");
    assert.ok(!kept.error, kept.error);
    assert.equal(kept.status.touched, true);
    assert.equal(kept.windowId, second.win);
    assert.equal(kept.active, second.original);
    assert.equal(await second.page.evaluate(() => window.posts), 1);
    assert.equal(loads, 3);
    console.log(
      "Passed missing echo and missing answer promotion, retained active tab, wait setting, user takeover and single click.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
