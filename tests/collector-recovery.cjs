const assert = require("node:assert/strict");
const { chromium } = require("playwright");
(async () => {
  const dir = require("path").resolve(__dirname, "../extension");
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  });
  try {
    const w =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    let mode = "keep";
    const answer =
      '<div data-testid="send_message">测试</div><div data-testid="receive_message">回答</div>';
    await ctx.route("https://**/*", (r) =>
      r.fulfill({
        contentType: "text/html; charset=utf-8",
        body: r.request().url().endsWith("/session/42")
          ? answer
          : `<textarea data-testid="chat_input_input"></textarea><button data-testid="chat_input_send_button">send</button><script>
 const input=document.querySelector("textarea"),button=document.querySelector("button");
 window.clicked=0;
 input.oninput=()=>{const copy=input.cloneNode();copy.value=${mode === "keep" ? "input.value" : mode === "conflict" ? '"别的草稿"' : '""'};input.replaceWith(copy);button.disabled=true;setTimeout(()=>button.disabled=false,2200)};
 button.onclick=()=>{window.clicked++;history.pushState({},'',"/session/42");document.body.insertAdjacentHTML('beforeend','${answer}')};
 </script>`,
      }),
    );
    const act = (op) =>
      w.evaluate(async (op) => {
        await enqueue({ op, prompts: ["测试"], platforms: ["豆包"] });
        return (await chrome.storage.session.get("queue")).queue;
      }, op);
    for (mode of ["keep", "empty", "conflict"]) {
      const q = await act("batch");
      const t = q.items[0];
      const page = ctx.pages().at(-1);
      if (mode === "conflict") {
        assert.match(q.error, /未点击发送.*草稿/);
        assert.equal(await page.evaluate(() => window.clicked), 0);
      } else {
        assert.equal(t.phase, "waiting", q.error);
        assert.equal(await page.evaluate(() => window.clicked), 1);
        if (mode === "keep") {
          await page.waitForTimeout(300);
          await w.evaluate(async () => {
            await chrome.storage.session.remove("queue");
            await restoreQueue();
          });
          await page.close();
          const restored = await act("resume");
          assert.equal(restored.items[0].recoveryTab, true, restored.error);
          assert.equal(restored.items[0].phase, "waiting", restored.error);
        }
      }
      await act("clear");
      await w.evaluate(async () => {
        const { queue } = await chrome.storage.session.get("queue");
        queue.next = 0;
        await chrome.storage.session.set({ queue });
      });
    }
    console.log(
      "Passed editor remount, delayed button, conflicting draft, queue restore and read-only recovery.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
