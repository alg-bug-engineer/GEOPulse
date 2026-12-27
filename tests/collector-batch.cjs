const assert = require("node:assert/strict");
const fs = require("node:fs");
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
    let login = true;
    const requests = [];
    await ctx.route("https://**/*", (r) => {
      requests.push(r.request().url());
      return r.fulfill({
        contentType: "text/html",
        body: login
          ? "<button>Log in</button>"
          : `<textarea id="chat-input"></textarea><button id="chat-send-button" onclick="document.body.insertAdjacentHTML('beforeend','<div class=ds-message>'+document.querySelector('textarea').value+'</div><div class=ds-assistant-message-main-content>ok</div>');document.querySelector('textarea').value=''">Send</button>`,
      });
    });
    const old = await worker.evaluate(async () => {
      await restored;
      const platforms = ["ChatGPT", "Gemini"];
      const items = platforms.map((platform) => ({
        platform,
        id: platform,
        managed: true,
        prompt: "历史任务",
      }));
      await journal("queue", { items, total: 2, running: true, next: 0 });
      await restoreQueue();
      await enqueue({ op: "resume" });
      const { queue } = await chrome.storage.session.get("queue");
      await chrome.storage.session.set({
        collectorDraft: {
          platforms: [...platforms, "DeepSeek"],
          text: "历史草稿",
        },
      });
      await chrome.storage.local.set({
        schedule: { ...defaults, mode: "parallel", limit: 6, interval: 240 },
        "capture:historic": {
          platform: "ChatGPT",
          page: "https://chatgpt.com/c/old",
          at: Date.now(),
          batchId: "old",
          batchAt: Date.now(),
          batchOrder: 1,
          taskId: "old",
          turns: [
            { role: "user", text: "历史问题" },
            { role: "assistant", text: "历史回答" },
          ],
        },
      });
      const schedule = await readSchedule();
      await chrome.storage.local.remove("schedule");
      return { queue, saved: !!(await journal("queue")), schedule };
    });
    assert.deepEqual(old.queue.items, []);
    assert.equal(old.queue.running, false);
    assert.equal(old.saved, false);
    assert.equal(old.schedule.limit, 5);
    assert.equal(old.schedule.mode, "parallel");
    assert.equal(old.schedule.interval, 240);
    await page.goto(new URL("sidepanel.html", worker.url()).href);
    page.setDefaultTimeout(8000);
    await page.waitForFunction(
      () => document.getElementById("prompts").value === "历史草稿",
    );
    assert.deepEqual(
      await page
        .locator("#platforms input")
        .evaluateAll((a) => a.map((b) => b.value)),
      ["豆包", "DeepSeek", "腾讯元宝", "Kimi", "Perplexity"],
    );
    assert.equal(
      await page.locator("#platforms input:checked").inputValue(),
      "DeepSeek",
    );
    for (const platform of ["ChatGPT", "Gemini"]) {
      const report = await page.evaluate(
        (platform) =>
          chrome.runtime.sendMessage({ type: "queue", op: "probe", platform }),
        platform,
      );
      assert.match(report.detail, /不支持批量采集/);
    }
    await page.click("#goLibrary");
    await page.selectOption("#platformFilter", "ChatGPT");
    await page.click("#results > button");
    assert.equal(await page.innerText("#recordName"), "ChatGPT");
    const download = page.waitForEvent("download");
    await page.click("#markdown");
    const md = fs.readFileSync(await (await download).path(), "utf8");
    assert.match(md, /历史问题/);
    assert.match(md, /历史回答/);
    await page.click("#goCollect");
    assert.deepEqual(requests, []);
    await page.click("#probe");
    await page.getByText("需要登录或验证").waitFor();
    login = false;
    await page.check("input[value=Perplexity]");
    await page.fill("#prompts", "first\nsecond");
    page.once("dialog", (d) => d.accept());
    await page.click("#batch");
    const state = () =>
      worker.evaluate(
        async () => (await chrome.storage.session.get("queue")).queue,
      );
    await page
      .getByText(/等待回答/)
      .first()
      .waitFor();
    const q = await state();
    assert.equal(q.items.length, 4);
    assert.deepEqual(
      q.items.map((t) => t.prompt),
      ["first", "first", "second", "second"],
    );
    assert.equal(
      await worker.evaluate(
        async (id) => (await chrome.tabs.get(id)).active,
        q.items[0].tab,
      ),
      false,
    );
    await page.close();
    await worker.evaluate(() => enqueue({ op: "tick" }));
    await new Promise((resolve) => setTimeout(resolve, 25500));
    await worker.evaluate(() => enqueue({ op: "tick" }));
    assert.equal((await state()).completed, 1);
    assert.ok(
      await worker.evaluate(async () =>
        Object.values(await chrome.storage.local.get(null)).some(
          (r) => r.turns?.[1]?.text === "ok",
        ),
      ),
    );
    console.log(
      "Passed organic-only exclusions, queue and draft migration, historic ChatGPT replay/export, login prompt, batch creation and capture with panel closed.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
