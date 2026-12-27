// Simulate a pre-existing document without a receiver. Suppress manifest
// injection in a disposable build so only the side panel can repair the tab.
// No user profile or online page is touched.
const { chromium } = require("playwright");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const source = path.resolve(__dirname, "../extension");
async function check(allowed, stale = false, deepseek = false) {
  const hostname = deepseek ? "chat.deepseek.com" : "www.doubao.com";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcl-repair-"));
  fs.cpSync(source, dir, { recursive: true });
  const file = path.join(dir, "manifest.json"),
    m = JSON.parse(fs.readFileSync(file));
  m.content_scripts = m.content_scripts
    .map((s) => ({
      ...s,
      matches: s.matches.filter((x) => !x.includes(hostname)),
    }))
    .filter((s) => s.matches.length);
  if (!allowed) delete m.host_permissions;
  if (stale) {
    // Reproduce an older, already running worker. Its status response
    // succeeds, but contains no persistent recording preferences.
    m.version = "5.9.0";
    delete m.version_name;
    m.permissions = m.permissions.filter((p) => p !== "scripting");
    delete m.host_permissions;
    fs.writeFileSync(
      path.join(dir, "organic-store.js"),
      `
      const organicStore = { occupied: async () => false };
      chrome.runtime.onMessage.addListener((m, sender, reply) => {
        if (m.type === "organic.status") reply({ok:true, state:null});
        if (m.type === "organic.list") reply({ok:true, total:0, items:[]});
      });
    `,
    );
  }
  fs.writeFileSync(file, JSON.stringify(m));
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext("", {
      executablePath: chromium.executablePath(),
      args: [
        "--disable-extensions-except=" + dir,
        "--load-extension=" + dir,
        "--host-resolver-rules=MAP * ~NOTFOUND",
      ],
    });
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const url = new URL("sidepanel.html", worker.url()).href;
    const panel = await ctx.newPage(),
      chat = await ctx.newPage();
    await ctx.route("https://**/*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<!doctype html><meta charset="utf8"><main></main><textarea id=chat-input data-testid=chat_input_input>untouched</textarea>',
      }),
    );
    await panel.goto(url);
    // The synthetic document navigates after installation, so it cannot
    // benefit from the initial install-time repair of open Doubao tabs.
    await chat.goto(
      "https://" + hostname + (deepseek ? "/a/chat/s/fixture" : "/chat/1222"),
    );
    await chat.bringToFront();
    const probe = () =>
      worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        return chrome.tabs
          .sendMessage(tab.id, { type: "organic.probe" })
          .catch(() => null);
      });
    assert.equal(await probe(), null);
    if (stale) return await checkUpgrade(ctx, worker, panel, chat, dir);
    await panel.evaluate(() => document.getElementById("goOrganic").click());
    await panel
      .waitForFunction(
        (allowed) =>
          document.getElementById("organicState").textContent ===
          (allowed ? "已连接" : "需要网站权限"),
        allowed,
        { timeout: 4500 },
      )
      .catch(async () => {
        throw new Error(await panel.locator("#organicControl").innerText());
      });
    assert.equal(!!(await probe())?.ok, allowed);
    assert.equal(await chat.locator("textarea").inputValue(), "untouched");
    console.log(
      allowed
        ? "Panel-only repair on scriptless page passed with draft preserved."
        : "Missing host access shown correctly. No script attached.",
    );
  } finally {
    await ctx?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
async function checkUpgrade(ctx, worker, panel, chat, dir) {
  ctx.setDefaultTimeout(6000);
  const reloadButton = panel.locator("#organicReload");
  const activate = async () => {
    await panel.reload();
    await chat.bringToFront();
    await panel.evaluate(() => document.getElementById("goOrganic").click());
    await panel.getByText("版本未同步", { exact: true }).waitFor();
    assert.match(await panel.locator("#organicControl").innerText(), /5\.9\.0/);
    assert.ok(await panel.locator("#organicStart").isDisabled());
    assert.ok(await panel.locator("#organicThought").isDisabled());
  };
  // While the manifest versions still match, the missing preferences
  // alone must trigger the diagnosis. Reload must not interrupt a task
  // or a recording in a different tab.
  for (const busy of [
    {
      queue: {
        running: true,
        items: [{ platform: "豆包", prompt: "fixture" }],
      },
    },
    { "organic.tabs": { 42: { tabId: 42, status: "active" } } },
    { "organic.tabs": { 42: { tabId: 42, status: "paused" } } },
  ]) {
    await worker.evaluate((data) => chrome.storage.session.set(data), busy);
    await activate();
    await reloadButton.click();
    await panel
      .locator("#organicFeedback")
      .filter({ hasText: /任务和记录结束后重试/ })
      .waitFor();
    assert.equal(
      await worker.evaluate(() => chrome.runtime.getManifest().version),
      "5.9.0",
    );
    await worker.evaluate(
      (keys) => chrome.storage.session.remove(keys),
      Object.keys(busy),
    );
  }
  // Simulate the rest of an in-place upgrade without restarting Chrome.
  for (const name of ["manifest.json", "organic-store.js"])
    fs.copyFileSync(path.join(source, name), path.join(dir, name));
  await activate();
  const version = JSON.parse(
    fs.readFileSync(path.join(dir, "manifest.json")),
  ).version;
  assert.ok(
    (await panel.locator("#organicScope").innerText()).includes(version),
  );
  await reloadButton.waitFor();
  assert.match(await reloadButton.innerText(), /重新加载扩展/);
  assert.equal(
    await worker.evaluate(() => chrome.runtime.getManifest().version),
    "5.9.0",
  );
  // A command-line unpacked extension in a disposable profile can be
  // unloaded without being re-enabled by Chromium. Assert both contexts
  // actually close; collector-organic-auto tests the next worker's recovery.
  await Promise.all([
    worker.waitForEvent("close"),
    panel.waitForEvent("close"),
    reloadButton.click(),
  ]);
  assert.equal(await chat.locator("textarea").inputValue(), "untouched");
  console.log(
    "Mixed-version diagnosis, busy guards and explicit reload request passed.",
  );
}
(async () => {
  await check(true);
  await check(false);
  await check(true, false, true);
  await check(false, false, true);
  await check(true, true);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
