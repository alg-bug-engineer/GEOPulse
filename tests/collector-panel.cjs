// Drive the actual extension UI. All platform requests are fulfilled locally.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const dir = path.resolve(__dirname, "../extension");
const question = "测试问题（面板不应写入诊断记录）";
const answer = "本地测试回答，不应出现在诊断记录中";
const sendButton = 'button[data-testid="chat_input_send_button"]';
function fixture(mode) {
  return `<!doctype html><meta charset="utf-8">
    <body><div id="ready">local fixture</div><script>
    function render() {
      const input=document.createElement("textarea");
      input.id="prompt-textarea"; input.dataset.testid="chat_input_input";
      input.value=${mode === "draft" ? '"原有草稿"' : '""'};
      const button=document.createElement("button");
      button.dataset.testid="chat_input_send_button";
      button.textContent="Send";
      button.disabled=${mode === "button"};
      button.onclick=()=>{
        window.recordClick();
        const prompt=document.createElement("div");
        prompt.dataset.testid="send_message";prompt.textContent=input.value;
        document.body.append(prompt);
        if(${mode === "success"}){
          history.pushState({}, "", "/chat/117100001111");
          const reply=document.createElement("div");
          reply.dataset.testid="receive_message";
          reply.innerHTML='<p><strong>${answer}</strong></p><pre><code>let local = 42;</code></pre><sup><a href="https://example.org/reference?token=test-private">资料</a></sup>';
          document.body.append(reply);
        }
        input.value="";
      };
      document.body.append(input,button);input.focus();
    }
    if(${mode !== "loading"})render();
    </script>`;
}
async function download(page, selector) {
  const pending = page.waitForEvent("download");
  await page.click(selector);
  const file = await pending;
  return require("node:fs").readFileSync(await file.path(), "utf8");
}

async function resumeAndFinish({
  page,
  target,
  ctx,
  worker,
  setMode,
  clickCount,
}) {
  const readQueue = () =>
    worker.evaluate(
      async () => (await chrome.storage.session.get("queue")).queue,
    );
  const pendingButton = async (tab) => {
    await tab.waitForFunction(
      () => document.querySelector("#prompt-textarea")?.value,
    );
    await page
      .locator("#statusText")
      .getByText(/等待平台启用发送按钮/)
      .waitFor();
  };
  await pendingButton(target);
  await page.click("#pause");
  await page
    .locator("#headline")
    .getByText("已暂停")
    .waitFor({ timeout: 3000 });
  assert.equal((await readQueue()).running, false);
  const replacement = ctx.waitForEvent("page");
  await page.click("#resume");
  const second = await replacement;
  await pendingButton(second);
  await page.click("#cancel");
  await page
    .getByText("批次已取消", { exact: true })
    .waitFor({ timeout: 3000 });
  // Re-enable the formerly blocked controls after cancellation; neither
  // stale browser context may regain permission to submit.
  for (const tab of [target, second]) {
    if (!tab.isClosed())
      await tab.locator(sendButton).evaluate((el) => {
        el.disabled = false;
      });
  }
  const cancelled = await readQueue();
  assert.equal(cancelled.items.length, 0);
  assert.equal(clickCount(), 0);
  setMode("success");
  await page.fill("#prompts", question);
  await page.click("#batch");
  await page
    .locator("#statusText")
    .getByText(/等待回答/)
    .waitFor();
  assert.equal(clickCount(), 1);
  const waiting = await readQueue();
  assert.equal(waiting.items.length, 1);
  assert.equal(waiting.cancelled, false);
  assert.notEqual(waiting.createdAt, cancelled.createdAt);
  assert.ok(waiting.batchId);
  assert.notEqual(waiting.batchId, cancelled.batchId);
  assert.equal(waiting.items[0].batchOrder, 1);
  // Pause and continue once again after the platform's acknowledgement.
  // Resuming must check the existing answer, never submit twice.
  await page.click("#pause");
  await page
    .locator("#headline")
    .getByText("已暂停")
    .waitFor({ timeout: 3000 });
  await page.click("#resume");
  await worker.evaluate(() => enqueue({ op: "tick" }));
  await page.waitForTimeout(5300);
  await worker.evaluate(() => enqueue({ op: "tick" }));
  await page.getByText("采集完成", { exact: true }).waitFor();
  const done = await readQueue();
  assert.equal(done.completed, 1);
  assert.equal(done.items.length, 0);
  assert.equal(done.lastCompletedId, waiting.items[0].id);
  await page.reload();
  await page.locator("#exportBatch").waitFor();
  assert.equal(await page.innerText("#batchCount"), "· 1");
  const [workbook] = await Promise.all([
    page.waitForEvent("download"),
    page.click("#exportBatch"),
  ]);
  assert.match(workbook.suggestedFilename(), /^采集明细-本批-\d+\.xlsx$/);
  assert.equal(await workbook.failure(), null);
  await page.click("#latest");
  await page.locator("article").getByText(answer, { exact: true }).waitFor();
  const md = await download(page, "#markdown");
  for (const value of [
    question,
    answer,
    "let local = 42;",
    "https://example.org/reference",
    "/chat/117100001111",
  ]) {
    assert.ok(md.includes(value), "Markdown missing " + value);
  }
  assert.ok(!md.includes("test-private"));
  await page.click("#goCollect");
  await page.locator("#log summary").click();
  const log = await download(page, "#diagnostics");
  assert.ok(JSON.parse(log).events.length);
  for (const secret of [
    question,
    answer,
    "117100001111",
    "example.org",
    "test-private",
    "let local = 42;",
  ]) {
    assert.ok(!log.includes(secret), "Diagnostic contained " + secret);
  }
  assert.equal(clickCount(), 1);
}
async function run(mode) {
  // Separate profiles keep the real per-platform cooldown intact.
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    args: [
      "--disable-extensions-except=" + dir,
      "--load-extension=" + dir,
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  try {
    let clicks = 0,
      confirms = 0;
    const errors = [];
    let kind = mode === "flow" ? "button" : mode;
    await ctx.exposeBinding("recordClick", () => {
      clicks++;
    });
    await ctx.route(/^https?:/, (route) => {
      if (new URL(route.request().url()).hostname !== "www.doubao.com")
        return route.abort();
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: fixture(kind),
      });
    });
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const page = await ctx.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(10000);
    await page.setViewportSize({ width: 338, height: 640 });
    const panelUrl = new URL("sidepanel.html", worker.url()).href;
    await page.goto(panelUrl);
    if (mode === "flow") {
      await page.getByText("采集与调度设置").click();
      await page.fill("[name=stable]", "5");
      await page.click("#schedule button[type=submit]");
      await page.getByText("已保存", { exact: true }).waitFor();
    }
    await page.check("input[value=豆包]");
    await page.fill("#prompts", question + "\n下一题");
    page.on("dialog", async (dialog) => {
      confirms++;
      if (confirms === 1 || mode === "flow") await dialog.accept();
      else {
        if (!dialog.message().includes(question))
          errors.push("续采前未显示原题");
        await dialog.dismiss();
      }
    });
    const taskPage = ctx.waitForEvent("page");
    await page.click("#batch");
    const cancel = page.locator("#cancel");
    await cancel.waitFor({ timeout: 2000 });
    const target = await taskPage;
    await target.locator("#ready").waitFor({ timeout: 6000 });
    if (mode === "flow") {
      await resumeAndFinish({
        page,
        target,
        worker,
        ctx,
        setMode: (value) => {
          kind = value;
        },
        clickCount: () => clicks,
      });
      assert.equal(confirms, 4);
      assert.deepEqual(errors, []);
      console.log(
        "Passed pause/resume, cancellation, replacement batch, final answer, Markdown and redacted diagnostics.",
      );
      return;
    }
    if (mode === "button") {
      await target.waitForFunction(
        () => document.querySelector("#prompt-textarea")?.value,
      );
      await page
        .locator("#tasks")
        .getByText(/发送按钮/)
        .first()
        .waitFor();
    } else if (mode === "draft") {
      await page.locator("#statusText").getByText(/草稿/).waitFor();
      assert.match(await page.innerText("#statusText"), /未提交|未点击/);
      assert.equal(await target.inputValue("#prompt-textarea"), "原有草稿");
      await page.reload();
      await page.locator("#statusText").getByText(/草稿/).waitFor();
      await page.click("#resume");
      assert.equal(confirms, 2);
    } else if (mode === "waiting") {
      await page
        .locator("#statusText")
        .getByText(/等待回答/)
        .waitFor();
      assert.equal(clicks, 1);
      await page.locator("#log summary").click();
      const downloaded = page.waitForEvent("download");
      await page.click("#diagnostics");
      const raw = require("node:fs").readFileSync(
        await (await downloaded).path(),
        "utf8",
      );
      assert.ok(JSON.parse(raw).events.length);
      assert.ok(!raw.includes(question));
      await page.fill("#prompts", "下个批次的内容");
    }
    // The emergency control must remain visible even after scrolling to settings.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const rect = await cancel.boundingBox();
    assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= 640);
    await cancel.click();
    await page
      .getByText("批次已取消", { exact: true })
      .waitFor({ timeout: 3500 });
    // If the task page is intentionally kept, finish the delayed transition
    // and verify that no stale submit continuation can still click.
    if (!target.isClosed()) {
      try {
        if (mode === "loading") await target.evaluate(() => render());
        if (mode === "button")
          await target.locator(sendButton).evaluate((el) => {
            el.disabled = false;
          });
      } catch (e) {
        if (!target.isClosed()) throw e;
      }
    }
    await page.waitForTimeout(1300);
    const q = await worker.evaluate(
      async () => (await chrome.storage.session.get("queue")).queue,
    );
    assert.equal(q.running, false);
    assert.equal(q.cancelled, true);
    assert.equal(q.items.length, 0);
    assert.equal(clicks, mode === "waiting" ? 1 : 0);
    assert.equal(confirms, mode === "draft" ? 2 : 1);
    assert.equal(await page.isEnabled("#batch"), true);
    if (mode === "waiting")
      assert.equal(await page.inputValue("#prompts"), "下个批次的内容");
    assert.deepEqual(errors, []);
    console.log("Passed real side panel interaction with local fixture:", mode);
  } finally {
    await ctx.close();
  }
}
(async () => {
  for (const mode of ["flow", "loading", "button", "draft", "waiting"])
    await run(mode);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
