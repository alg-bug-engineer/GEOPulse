const assert = require("node:assert/strict");
const { chromium } = require("playwright");
(async () => {
  const dir = require("path").resolve(__dirname, "../extension");
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  });
  try {
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const page = await ctx.newPage();
    let login = true;
    await ctx.route("https://**/*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: login
          ? "<button>Log in</button>"
          : `<textarea id="prompt-textarea"></textarea><button data-testid="send-button" onclick="document.body.insertAdjacentHTML('beforeend','<div data-turn=user>'+document.querySelector('textarea').value+'</div><div data-turn=assistant>ok</div>');document.querySelector('textarea').value=''">Send</button>`,
      }),
    );
    await page.goto(new URL("sidepanel.html", worker.url()).href);
    page.setDefaultTimeout(8000);
    await page.check("input[value=ChatGPT]");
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
      "Passed login prompt, background batch creation and capture with panel closed.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
