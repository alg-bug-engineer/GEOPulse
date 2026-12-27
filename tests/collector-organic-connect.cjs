// Simulate a pre-existing document without a receiver. Suppress manifest
// injection in a disposable build so only the side panel can repair the tab.
// No user profile or online page is touched.
const { chromium } = require("playwright");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const source = path.resolve(__dirname, "../extension");
const cases = [
  ["https://www.doubao.com/chat/1222", "doubao", true],
  ["https://chat.deepseek.com/a/chat/s/fixture", "deepseek", true],
  ["https://chatgpt.com/c/test-123", "chatgpt", false],
  ["https://gemini.google.com/u/2/app/abcd1234", "gemini", false],
];
async function check([address, site, stream], allowed, stale = false) {
  const { hostname } = new URL(address);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bcl-repair-"));
  fs.cpSync(source, dir, { recursive: true });
  const file = path.join(dir, "manifest.json"),
    m = JSON.parse(fs.readFileSync(file));
  const scripts = m.content_scripts.filter((s) =>
    s.matches.includes("https://" + hostname + "/*"),
  );
  assert.ok(scripts.some((s) => s.js.includes("organic-session.js")));
  assert.equal(
    scripts.some((s) => s.world === "MAIN"),
    stream,
  );
  if (!stream)
    assert.ok(scripts.every((s) => !s.js.includes("interceptor.js")));
  m.content_scripts = m.content_scripts
    .map((s) => ({
      ...s,
      matches: s.matches.filter((x) => !x.includes(hostname)),
    }))
    .filter((s) => s.matches.length);
  if (!allowed)
    m.host_permissions = m.host_permissions.filter(
      (x) => !x.includes(hostname),
    );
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
        if (m.type !== "organic.get" && m.type !== "organic.stop") return;
        chrome.storage.session.get(["organic.tabs","fixtureComplete"]).then(async data => {
          const grants = data["organic.tabs"];
          const g = Object.values(grants || {}).find(item => item.id === m.id);
          if (!g) return reply({ok:false});
          if (m.type === "organic.get") {
            return reply({ok:true, record:{
              id:g.id, automatic:true, site:"deepseek", savedAt:g.savedAt, count:2,
              messages:[
                {role:"user",status:"complete"},
                {role:"assistant",status:data.fixtureComplete ? "complete" : "generating"}
              ]
            }});
          }
          if (!data.fixtureComplete || m.tabId !== g.tabId || m.site !== g.site ||
              m.epoch !== g.epoch || m.seq !== g.seq)
            return reply({ok:false});
          // Hold the worker's final acknowledgement until the test has
          // verified that stopping precedes the real extension reload.
          const ack = new Promise(resolve => { globalThis.acknowledgeStop = resolve; });
          grants[g.tabId] = {...g,status:"ended"};
          await chrome.storage.session.set({"organic.tabs":grants,fixtureStop:m});
          await ack;
          reply({ok:true,state:{id:g.id,status:"ended"}});
        });
        return true;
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
        body: `<!doctype html><meta charset="utf8">
          <script>window.beforeRepair = [window.fetch, XMLHttpRequest.prototype.open]</script>
          <main>
            <textarea id=chat-input data-testid=chat_input_input>untouched</textarea>
            <div id="prompt-textarea" class="ProseMirror" contenteditable="true">draft</div>
            <rich-textarea><div class="ql-editor" role="textbox" contenteditable="true">draft</div></rich-textarea>
          </main>`,
      }),
    );
    await panel.goto(url);
    // The synthetic document navigates after installation, so it cannot
    // benefit from the initial install-time repair of open chat tabs.
    await chat.goto(address);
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
    if (stale)
      return await checkUpgrade(
        ctx,
        worker,
        panel,
        chat,
        dir,
        stale === "saved",
      );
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
    const repaired = await probe();
    assert.equal(!!repaired?.ok, allowed);
    if (allowed) assert.equal(repaired.site, site);
    assert.equal(
      await chat.evaluate(() => !!window.__GEO_PULSE_SSE_INTERCEPTOR__),
      allowed && stream,
    );
    if (!stream || !allowed)
      assert.ok(
        await chat.evaluate(
          () =>
            window.fetch === window.beforeRepair[0] &&
            XMLHttpRequest.prototype.open === window.beforeRepair[1],
        ),
      );
    assert.equal(await chat.locator("textarea").inputValue(), "untouched");
    assert.deepEqual(
      await chat.locator("[contenteditable]").allTextContents(),
      ["draft", "draft"],
    );
    console.log(
      site,
      allowed
        ? "Panel-only repair on scriptless page passed with draft preserved."
        : "Missing host access shown correctly. No script attached.",
    );
  } finally {
    await ctx?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
async function checkUpgrade(ctx, worker, panel, chat, dir, saved) {
  ctx.setDefaultTimeout(6000);
  const reloadButton = panel.locator("#organicReload");
  const automatic = {
    id: "fixture-session",
    tabId: 42,
    site: "deepseek",
    status: "active",
    automatic: true,
    savedAt: Date.now() - 30000,
    count: 2,
    epoch: 1,
    seq: 2,
  };
  const deferred = panel
    .locator("#organicFeedback")
    .filter({ hasText: /任务和记录结束后重试/ });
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
    { "organic.tabs": { 42: automatic }, fixtureComplete: false },
  ]) {
    await worker.evaluate((data) => chrome.storage.session.set(data), busy);
    await activate();
    await reloadButton.click();
    await deferred.waitFor();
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
  if (saved) {
    await worker.evaluate(
      (g) =>
        chrome.storage.session.set({
          "organic.tabs": { 42: g },
          fixtureComplete: true,
        }),
      automatic,
    );
    const confirm = reloadButton.filter({ hasText: "结束已保存的随聊并重载" });
    await reloadButton.click();
    await confirm.waitFor();
    // A new answer can start before the user confirms. A stale confirmation
    // must neither stop the newer turn nor survive a failed recheck.
    await worker.evaluate(() =>
      chrome.storage.session.set({ fixtureComplete: false }),
    );
    await confirm.click();
    await deferred.waitFor();
    assert.deepEqual(
      await worker.evaluate(() =>
        chrome.storage.session.get(["organic.tabs", "fixtureStop"]),
      ),
      { "organic.tabs": { 42: automatic } },
    );
    await worker.evaluate(() =>
      chrome.storage.session.set({ fixtureComplete: true }),
    );
    await reloadButton.click();
    await confirm.waitFor();
    await confirm.click();
    await panel.waitForFunction(
      async () =>
        (await chrome.storage.session.get("fixtureStop")).fixtureStop?.type ===
        "organic.stop",
    );
    assert.deepEqual(
      await worker.evaluate(
        async () =>
          (await chrome.storage.session.get("organic.tabs"))[
            "organic.tabs"
          ][42],
      ),
      { ...automatic, status: "ended" },
    );
    assert.equal(await reloadButton.isDisabled(), true);
  }
  // A command-line unpacked extension in a disposable profile can be
  // unloaded without being re-enabled by Chromium. Assert both contexts
  // actually close; collector-organic-auto tests the next worker's recovery.
  await Promise.all([
    worker.waitForEvent("close"),
    panel.waitForEvent("close"),
    saved
      ? worker.evaluate(() => globalThis.acknowledgeStop())
      : reloadButton.click(),
  ]);
  assert.equal(await chat.locator("textarea").inputValue(), "untouched");
  console.log(
    saved
      ? "Saved automatic recording, second confirmation, stop and acknowledged reload passed."
      : "Mixed-version diagnosis, busy guards and explicit reload request passed.",
  );
}
(async () => {
  for (const fixture of cases) {
    await check(fixture, true);
    await check(fixture, false);
  }
  await check(cases[0], true, "idle");
  await check(cases[0], true, "saved");
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
