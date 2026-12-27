// Offline extension worker test. The synthetic renderer knows the same protocol
// as the real recorder. No code in this fixture is bundled with the extension.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { chromium } = require("playwright");

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "organic-test-"));
  let browser;
  try {
    const file = (name) => path.join(dir, name);
    const extension = (name) => path.resolve(__dirname, "../extension", name);
    for (const script of [
      "background.js",
      "settings.js",
      "journal.js",
      "organic-sites.js",
      "organic-store.js",
      "organic-connect.js",
      "evidence-url.js",
    ])
      fs.copyFileSync(extension(script), file(script));
    const manifest = JSON.parse(
      fs.readFileSync(extension("manifest.json"), "utf8"),
    );
    delete manifest.icons;
    delete manifest.action.default_icon;
    manifest.content_scripts = [
      {
        matches: [
          "https://www.doubao.com/*",
          "https://chat.deepseek.com/*",
          "https://chatgpt.com/*",
          "https://gemini.google.com/*",
        ],
        js: ["fixture.js"],
      },
    ];
    fs.writeFileSync(file("manifest.json"), JSON.stringify(manifest));
    fs.writeFileSync(file("sidepanel.html"), "<main>Offline fixture</main>");
    fs.writeFileSync(
      file("fixture.js"),
      `
      let grant;
      const call = m => chrome.runtime.sendMessage(m);
      const rpc = async m => {
        if (m.type === "organic.probe") return {ok:true};
        if (m.type === "organic.preferencesChanged") {
          document.body.dataset.enabled=String(m.preferences.enabled);
          document.body.dataset.thought=String(m.preferences.thought);
          return {ok:true};
        }
        if (m.type === "organic.handshake") return {
          ...await call({type:"organic.hello"}), path:location.pathname
        };
        if (m.type === "organic.begin") {
          grant=m;
          return {ok:true};
        }
        if (m.type === "organic.discard") {
          document.body.dataset.stopped="yes";
          return {ok:true};
        }
        if (m.type === "organic.freeze") {
          if (document.body.dataset.flush) return call({
            ...grant, type:"organic.write", seq:2, messages:[{
              id:"a2", index:2, role:"assistant", text:"停前已冻结"
            }]
          });
          return {ok:true};
        }
        if (m.get) return {...grant};
        if (m.type === "test") {
          const result=await call({...grant, ...m.args});
          if (result?.grant) grant=result.grant;
          return result;
        }
      };
      chrome.runtime.onMessage.addListener((m,s,reply)=>{
        rpc(m).then(reply);
        return true;
      });`,
    );
    browser = await chromium.launchPersistentContext("", {
      executablePath: chromium.executablePath(),
      args: [
        "--disable-extensions-except=" + dir,
        "--load-extension=" + dir,
        "--host-resolver-rules=MAP * ~NOTFOUND",
      ],
    });
    await browser.route("https://**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<body>Offline only</body>",
      }),
    );
    const worker =
      browser.serviceWorkers()[0] ||
      (await browser.waitForEvent("serviceworker"));
    const panel = await browser.newPage();
    await panel.goto(new URL("sidepanel.html", worker.url()).href);
    const page = await browser.newPage();
    const other = await browser.newPage();
    const site = "https://www.doubao.com/chat/";
    await page.goto(site + "local_a");
    await other.goto(site + "100");
    const current = async (page) => {
      await page.bringToFront();
      return panel.evaluate(
        async () => (await chrome.tabs.query({ active: true }))[0].id,
      );
    };
    const tabId = await current(page);
    const otherId = await current(other);
    assert.notEqual(tabId, otherId);
    const content = (m, id = tabId) =>
      panel.evaluate(({ id, m }) => chrome.tabs.sendMessage(id, m), { id, m });
    const dispatch = (type, data = {}) =>
      panel.evaluate((m) => chrome.runtime.sendMessage(m), {
        type: "organic." + type,
        tabId,
        ...data,
      });
    const fromPage = (args, id = tabId) => content({ type: "test", args }, id);
    const write = (seq, messages, more = {}) =>
      fromPage({ type: "organic.write", seq, messages, ...more });
    const configure = (enabled, thought = false) =>
      dispatch("configure", { enabled, thought });
    const claim = (path, tab = tabId) =>
      fromPage(
        { type: "organic.claim", path, id: "forged-target", thought: true },
        tab,
      );
    const preferences = (tab = tabId) =>
      fromPage({ type: "organic.preferences" }, tab);
    const start = async (id = tabId, thought = true) => {
      const { documentId, path } = await content(
        { type: "organic.handshake" },
        id,
      );
      return dispatch("start", {
        tabId: id,
        documentId,
        path,
        mode: "live",
        thought,
      });
    };
    const user = {
      id: "u1",
      role: "user",
      index: 0,
      text: "问 1",
      turnId: "turn-1",
    };
    const answer = {
      id: "a1",
      role: "assistant",
      index: 1,
      text: "答 1",
      turnId: "turn-1",
      steps: [
        {
          kind: "thought",
          text: "可见过程",
          links: [{ url: "https://thought.example/" }],
        },
        {
          kind: "search",
          id: "search-thought-private",
          queries: ["NESTED_PRIVATE"],
          results: [{ url: "https://nested.thought.example/" }],
        },
        {
          kind: "search",
          text: "已搜索网页",
          queries: ["跨境电商"],
          results: [
            { url: "https://a.example/?token=secret", title: "引用资料" },
          ],
        },
      ],
      links: [
        {
          kind: "citation",
          url: "javascript:void(0)",
          targets: [{ url: "https://a.example/#section-2" }],
        },
      ],
      hidden: "hidden-marker",
    };
    const ok = (result) =>
      assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual((await dispatch("status")).preferences, {
      enabled: false,
      thought: false,
    });
    assert.equal((await claim("/chat/local_a")).code, "disabled");
    assert.equal(
      (
        await fromPage({
          type: "organic.configure",
          enabled: true,
          thought: true,
        })
      ).ok,
      false,
    );
    assert.equal(
      (await dispatch("claim", { path: "/chat/local_a" })).ok,
      false,
    );
    const first = await start();
    ok(first);
    const { id } = first.state;
    const grant = await content({ get: true });
    assert.equal(grant.nextIndex, 0);
    assert.equal((await fromPage({ type: "organic.list" })).ok, false);
    assert.equal((await fromPage({ type: "organic.delete", id })).ok, false);
    assert.equal(
      (
        await fromPage(
          {
            type: "organic.write",
            id,
            epoch: grant.epoch,
            seq: 1,
            messages: [user],
          },
          otherId,
        )
      ).ok,
      false,
    );
    assert.equal(
      (
        await dispatch("write", {
          ...grant,
          type: "organic.write",
          seq: 1,
          messages: [user],
        })
      ).ok,
      false,
    );
    assert.equal((await write(3, [answer])).ok, false);
    assert.equal((await dispatch("list")).total, 0);
    ok(await write(1, [user, answer]));
    ok(await write(1, [{ ...user, text: "重复包不覆盖" }]));
    const get = async (id) => (await dispatch("get", { id })).record;
    const stored = await get(id);
    assert.equal(stored.site, "doubao");
    assert.deepEqual(
      stored.messages.map((m) => m.text),
      ["问 1", "答 1"],
    );
    assert.equal(stored.messages[1].links[0].url, "");
    assert.equal(
      stored.messages[1].links[0].targets[0].url,
      "https://a.example/#section-2",
    );
    assert.doesNotMatch(JSON.stringify(stored), /secret|hidden-marker/);
    assert.equal((await dispatch("list", { query: "跨境电商" })).total, 1);
    assert.equal((await dispatch("list", { query: "已搜索网页" })).total, 1);
    assert.equal((await dispatch("list", { query: "a.example" })).total, 1);
    assert.equal((await dispatch("list", { query: "可见过程" })).total, 0);
    assert.equal((await dispatch("list", { to: stored.savedAt })).total, 0);
    const add = await panel.evaluate(
      (tab) =>
        chrome.runtime.sendMessage({
          type: "queue",
          op: "add",
          tab,
          prompts: ["不得发题"],
        }),
      tabId,
    );
    assert.match(add, /随聊/);
    await page.evaluate(() => history.pushState({}, "", "/chat/100"));
    ok(await write(2, [{ ...answer, text: "修订" }], { path: "/chat/100" }));
    ok(await write(1, [user]));
    assert.equal((await start(otherId)).ok, false);
    const pause = await dispatch("pause");
    ok(pause);
    assert.equal(pause.state.status, "paused");
    assert.equal((await write(3, [user])).ok, false);
    ok(await dispatch("resume"));
    assert.equal((await content({ get: true })).nextIndex, 2);
    assert.equal((await write(1, [user], { epoch: grant.epoch })).ok, false);
    ok(await write(1, [{ ...user, id: "u2", index: 2, text: "问 2" }]));
    const after = await get(id);
    assert.equal(after.path, "/chat/100");
    assert.equal(after.messages.length, 3);
    assert.match(JSON.stringify(after), /NESTED_PRIVATE/);
    assert.ok(after.gaps.some((s) => s.includes("暂停")));
    ok(await dispatch("eraseThought", { id }));
    await page.waitForFunction(() => document.body.dataset.stopped);
    assert.doesNotMatch(
      JSON.stringify(await get(id)),
      /thought\.example|可见过程|NESTED_PRIVATE/,
    );
    assert.equal((await write(2, [answer])).ok, false);
    const second = await start(tabId, false);
    ok(second);
    ok(await write(1, [user, answer]));
    const id2 = second.state.id;
    assert.doesNotMatch(
      JSON.stringify(await get(id2)),
      /thought\.example|可见过程|NESTED_PRIVATE/,
    );
    const batch = await dispatch("list", { limit: 1 });
    assert.equal(batch.total, 2);
    assert.equal(batch.items.length, 1);
    assert.equal((await dispatch("list", { offset: 1 })).items.length, 1);
    await page.evaluate(() => (document.body.dataset.flush = "1"));
    ok(await dispatch("stop"));
    assert.equal((await get(id2)).messages.at(-1).text, "停前已冻结");
    await page.evaluate(() => delete document.body.dataset.flush);
    ok(await dispatch("delete", { id }));
    assert.equal((await dispatch("get", { id })).ok, false);
    const third = await start();
    ok(third);
    ok(await write(1, [user]));
    ok(await dispatch("delete", { id: third.state.id }));
    assert.equal((await write(2, [answer])).ok, false);
    assert.equal((await dispatch("list")).total, 1);
    const beforeFailure = await start();
    ok(beforeFailure);
    ok(await write(1, [user]));
    await worker.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "search") {
          IDBObjectStore.prototype.put = put;
          throw new DOMException("Fixture full", "QuotaExceededError");
        }
        return put.apply(this, args);
      };
    });
    const full = await write(2, [answer]);
    assert.equal(full.ok, false);
    assert.match(full.error, /空间不足/);
    assert.equal((await dispatch("status")).state.status, "paused");
    assert.equal((await get(beforeFailure.state.id)).messages.length, 1);
    ok(await dispatch("stop"));

    // Measure worker-side persistence independently of DOM throttling. A
    // 100-turn chat must yield exactly 200 message-object puts, not 10,100.
    await page.bringToFront();
    const long = await start();
    ok(long);
    await worker.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      self.messageWrites = 0;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "messages") self.messageWrites++;
        return put.apply(this, args);
      };
    });
    const elapsed = [];
    for (let i = 0; i < 100; i++) {
      const before = performance.now();
      const results = Array.from({ length: 10 }, (_, j) => ({
        url: "https://example.org/doc/" + i + "/" + j,
        title: "资料 " + i + "." + j,
        displayRank: j + 1,
        snippet: "测试资料".repeat(50),
      }));
      ok(
        await write(i + 1, [
          { ...user, id: "user-" + i, index: i * 2, turnId: String(i) },
          {
            ...answer,
            id: "answer-" + i,
            index: i * 2 + 1,
            turnId: String(i),
            status: i === 99 ? "generating" : "complete",
            text: "带有临时链接 https://example.org/?signature=SENSITIVE",
            steps: [{ kind: "search", queries: ["重复检索"], results }],
          },
        ]),
      );
      elapsed.push(performance.now() - before);
    }
    const p95 = elapsed.sort((a, b) => a - b)[94];
    assert.ok(p95 <= 3000);
    assert.equal(await worker.evaluate(() => self.messageWrites), 200);
    const records = await get(long.state.id);
    assert.equal(records.messages.length, 200);
    assert.doesNotMatch(JSON.stringify(records), /SENSITIVE/);
    assert.equal((await dispatch("list", { query: "资料 99.9" })).total, 1);
    console.log(
      "100-turn / 1000-result isolated worker test · P95 " +
        p95.toFixed(1) +
        " ms · 200 message writes",
    );
    // This CDP target is only the fixture extension in a temporary profile.
    // Kill the worker after a commit and replay its last packet on wakeup.
    ok(await configure(true));
    const cdp = await browser.newCDPSession(panel);
    const version = (state) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(Error("Fixture worker did not reach " + state)),
          5000,
        );
        function changed({ versions }) {
          const row = versions.find(
            (v) => v.scriptURL === worker.url() && v.runningStatus === state,
          );
          if (!row) return;
          clearTimeout(timer);
          cdp.off("ServiceWorker.workerVersionUpdated", changed);
          resolve(row.versionId);
        }
        cdp.on("ServiceWorker.workerVersionUpdated", changed);
      });
    const running = version("running");
    await cdp.send("ServiceWorker.enable");
    const versionId = await running;
    const stopped = version("stopped");
    await cdp.send("ServiceWorker.stopWorker", { versionId });
    await stopped;
    await cdp.detach();
    assert.deepEqual((await preferences()).preferences, {
      enabled: true,
      thought: false,
    });
    ok(await write(100, [user]));
    ok(await write(101, [{ ...user, id: "next", index: 200, text: "唤醒" }]));
    assert.equal((await get(long.state.id)).messages.length, 201);
    // Expiring session access must not re-enable an earlier document or
    // leave an interrupted assistant message marked as actively generating.
    await panel.evaluate(() => chrome.storage.session.remove("organic.tabs"));
    assert.equal((await write(102, [answer])).ok, false);
    assert.equal(
      (await get(long.state.id)).messages.at(-2).status,
      "interrupted",
    );
    assert.equal((await dispatch("status")).state, null);
    // Chrome may keep the sender URL of the initial document throughout
    // these same-document navigations, including a new grant after a switch.
    await page.goto(site);
    await page.evaluate(() => history.pushState({}, "", "/chat/567"));
    const fromLanding = await start();
    ok(fromLanding);
    ok(await write(1, [user]));
    assert.equal((await get(fromLanding.state.id)).path, "/chat/567");
    ok(await dispatch("pause"));
    await page.evaluate(() => history.pushState({}, "", "/chat/568"));
    assert.equal((await dispatch("status")).state.status, "ended");
    assert.equal((await dispatch("resume")).ok, false);
    ok(await start());
    ok(await write(1, [user]));
    await page.evaluate(() => history.pushState({}, "", "/chat/569"));
    await panel.waitForFunction(
      async (tabId) => {
        const r = await chrome.runtime.sendMessage({
          type: "organic.status",
          tabId,
        });
        return r?.state?.status === "ended";
      },
      tabId,
      { timeout: 2500 },
    );
    assert.equal((await write(2, [answer])).ok, false);
    ok(await dispatch("clear"));
    assert.equal((await dispatch("list")).total, 0);
    const counts = await panel.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const r = indexedDB.open("collector-organic");
        r.onsuccess = () => resolve(r.result);
      });
      const result = await Promise.all(
        Array.from(
          db.objectStoreNames,
          (name) =>
            new Promise((resolve) => {
              const count = db.transaction(name).objectStore(name).count();
              count.onsuccess = () => resolve(count.result);
            }),
        ),
      );
      db.close();
      return result;
    });
    assert.deepEqual(counts, [0, 0, 0]);
    // No panel click per page, no transcript created by just visiting a page.
    assert.equal((await preferences()).preferences.enabled, false);
    ok(await configure(true, true));
    for (const p of [page, other])
      await p.waitForFunction(() => document.body.dataset.thought === "true");
    assert.equal((await dispatch("status")).state, null);
    assert.equal((await dispatch("list")).total, 0);
    assert.equal((await claim("/share/575")).ok, false);
    await panel.evaluate(
      (tab) => chrome.storage.session.set({ queue: { items: [{ tab }] } }),
      tabId,
    );
    assert.equal((await preferences()).patrol, true);
    assert.equal((await claim("/chat/569")).code, "patrol");
    await panel.evaluate(() => chrome.storage.session.remove("queue"));
    const firstAuto = await claim("/chat/569");
    ok(firstAuto);
    assert.notEqual(firstAuto.grant.id, "forged-target");
    assert.equal(firstAuto.grant.automatic, true);
    assert.equal(firstAuto.grant.thought, true);
    assert.equal((await dispatch("status")).state.automatic, true);
    ok(await write(1, [user, answer]));
    await other.evaluate(() => history.pushState({}, "", "/chat/569"));
    assert.equal((await claim("/chat/569", otherId)).code, "conflict");
    assert.equal((await claim("/chat/569")).code, "conflict");
    ok(await fromPage({ type: "organic.sealed" }));

    // A -> temporary B -> permanent B -> A in a single SPA document.
    await page.evaluate(() => history.pushState({}, "", "/chat/local_b"));
    const b = await claim("/chat/local_b");
    ok(b);
    assert.notEqual(b.grant.id, firstAuto.grant.id);
    ok(await write(1, [{ ...user, text: "单独会话" }]));
    await page.evaluate(() => history.pushState({}, "", "/chat/570"));
    ok(await write(2, [answer], { path: "/chat/570" }));
    assert.equal((await write(3, [answer], firstAuto.grant)).ok, false);
    ok(await fromPage({ type: "organic.sealed" }));
    await page.evaluate(() => history.pushState({}, "", "/chat/569"));
    const again = await claim("/chat/569");
    ok(again);
    assert.equal(again.grant.id, firstAuto.grant.id);
    assert.equal(again.grant.nextIndex, 2);
    assert.ok(again.grant.epoch > firstAuto.grant.epoch);
    assert.equal((await write(1, [user], firstAuto.grant)).ok, false);
    ok(await write(1, [{ ...user, id: "u3", index: 2, text: "切回续问" }]));
    assert.equal((await get(b.grant.id)).messages.length, 2);
    assert.equal((await get(b.grant.id)).path, "/chat/570");

    // Fresh document, same tab and permanent path. No old packet is accepted.
    await page.reload();
    const refreshed = await claim("/chat/569");
    ok(refreshed);
    assert.equal(refreshed.grant.id, again.grant.id);
    assert.equal(refreshed.grant.nextIndex, 3);
    assert.equal((await write(2, [user], again.grant)).ok, false);
    ok(await write(1, [{ ...user, id: "u4", index: 3, text: "刷新续问" }]));
    assert.deepEqual(
      (await get(again.grant.id)).messages.map((r) => r.text),
      ["问 1", "答 1", "切回续问", "刷新续问"],
    );
    assert.equal((await dispatch("list")).total, 2);

    // Freeze all tabs on preference changes without deadlocking a final write.
    await other.evaluate(() => history.pushState({}, "", "/chat/571"));
    const parallel = await claim("/chat/571", otherId);
    ok(parallel);
    ok(
      await fromPage(
        { type: "organic.write", seq: 1, messages: [user, answer] },
        otherId,
      ),
    );
    await other.evaluate(() => (document.body.dataset.flush = "yes"));
    ok(await configure(false, true));
    assert.equal(
      (await get(parallel.grant.id)).messages.at(-1).text,
      "停前已冻结",
    );
    assert.equal((await write(2, [answer])).ok, false);
    assert.equal(
      (
        await fromPage(
          { type: "organic.write", seq: 3, messages: [user] },
          otherId,
        )
      ).ok,
      false,
    );
    assert.equal((await claim("/chat/569")).code, "disabled");
    for (const p of [page, other])
      await p.waitForFunction(() => document.body.dataset.enabled === "false");
    ok(await configure(true, true));
    const withThought = await claim("/chat/569");
    ok(withThought);
    assert.notEqual(withThought.grant.id, refreshed.grant.id);
    ok(await write(1, [user, answer]));
    ok(await configure(true, false));
    assert.equal((await write(2, [answer])).ok, false);
    const noThought = await claim("/chat/569");
    ok(noThought);
    assert.equal(noThought.grant.thought, false);
    ok(await write(1, [user, answer]));
    assert.doesNotMatch(
      JSON.stringify(await get(noThought.grant.id)),
      /可见过程/,
    );
    ok(await fromPage({ type: "organic.sealed" }));
    ok(await dispatch("delete", { id: noThought.grant.id }));
    const afterDelete = await claim("/chat/569");
    ok(afterDelete);
    assert.notEqual(afterDelete.grant.id, noThought.grant.id);
    ok(await write(1, [user]));
    // A queue assignment racing a claim must not leak any batch text.
    await panel.evaluate(
      (tab) => chrome.storage.session.set({ queue: { items: [{ tab }] } }),
      tabId,
    );
    assert.equal((await write(2, [answer])).code, "patrol");
    assert.equal((await get(afterDelete.grant.id)).messages.length, 1);
    await panel.evaluate(() => chrome.storage.session.remove("queue"));
    // Failed finalization cannot leave automatic recording enabled.
    ok(await claim("/chat/569"));
    ok(await write(1, [{ ...answer, id: "reply", index: 1 }]));
    await browser.serviceWorkers()[0].evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "sessions") {
          IDBObjectStore.prototype.put = put;
          throw new DOMException("Fixture full", "QuotaExceededError");
        }
        return put.apply(this, args);
      };
    });
    ok(await configure(false));
    assert.equal((await write(2, [answer])).ok, false);
    assert.equal((await claim("/chat/569")).code, "disabled");
    ok(await configure(true));
    ok(await claim("/chat/569"));
    ok(await write(1, [user]));
    ok(await dispatch("clear"));
    assert.equal((await write(2, [answer])).ok, false);
    assert.equal((await claim("/chat/569")).code, "disabled");
    assert.equal((await dispatch("list")).total, 0);
    assert.equal((await preferences(otherId)).preferences.enabled, false);
    console.log(
      "Passed automatic preferences, SPA and reload continuity, grant isolation, incremental saves, final flush, search and deletion.",
    );

    // Prior versions only stored a Doubao preference. Installing the
    // DeepSeek adapter must not silently grant recording for the new host.
    const ds = await browser.newPage();
    const dsOrigin = "https://chat.deepseek.com";
    const dsPath = "/a/chat/s/569";
    await ds.goto(dsOrigin + "/");
    const dsId = await current(ds);
    const dsControl = (type, args = {}) =>
      dispatch(type, { tabId: dsId, site: "deepseek", ...args });
    const dsPage = (args) => fromPage(args, dsId);
    const dsWrite = (seq, messages, args = {}) =>
      dsPage({ type: "organic.write", seq, messages, ...args });
    await panel.evaluate(async () => {
      await chrome.storage.local.remove("organic.preferences.deepseek");
      await chrome.storage.local.set({
        "organic.preferences": { enabled: true, thought: true },
      });
    });
    const off = { enabled: false, thought: false };
    const on = { enabled: true, thought: false };
    const onThought = { enabled: true, thought: true };
    assert.deepEqual((await preferences()).preferences, onThought);
    assert.deepEqual((await preferences(dsId)).preferences, off);
    assert.deepEqual((await dsControl("status")).preferences, off);
    assert.equal((await claim("/", dsId)).code, "disabled");
    assert.equal(
      (await dsPage({ type: "organic.preferences", site: "doubao" })).ok,
      false,
    );
    assert.equal(
      (await dispatch("configure", { ...on, site: "__proto__" })).ok,
      false,
    );
    assert.equal((await claim(dsPath)).ok, false);
    assert.equal((await claim("/chat/569", dsId)).ok, false);
    assert.equal((await claim("/a/chat/s/569?x=1", dsId)).ok, false);
    assert.equal((await claim("/share/569", dsId)).ok, false);

    // The panel's requested site, target handshake and path must agree even
    // when the page is on "/" and could otherwise be normalized both ways.
    const target = await content({ type: "organic.handshake" }, dsId);
    const snapRequest = {
      documentId: target.documentId,
      path: "/",
      mode: "snapshot",
      thought: false,
    };
    assert.equal(
      (await dispatch("start", { tabId: dsId, ...snapRequest })).ok,
      false,
    );
    const snapshot = await dsControl("start", snapRequest);
    ok(snapshot);
    assert.equal(snapshot.state.site, "deepseek");
    ok(await dsWrite(1, [user, answer]));
    ok(await dsPage({ type: "organic.sealed" }));
    const dsSnap = await get(snapshot.state.id);
    assert.equal(dsSnap.site, "deepseek");
    assert.equal(dsSnap.mode, "snapshot");
    assert.equal(dsSnap.path, "/a/chat");
    assert.doesNotMatch(JSON.stringify(dsSnap), /可见过程/);
    assert.deepEqual((await preferences(dsId)).preferences, off);

    // Same numeric suffix, two origins. A preferences change in one site
    // leaves the other's active grant, resume entries and thought policy alone.
    const doubao = await claim("/chat/569");
    ok(doubao);
    ok(await write(1, [user, answer]));
    ok(await dsControl("configure", on));
    await ds.waitForFunction(() => document.body.dataset.enabled === "true");
    assert.deepEqual((await preferences()).preferences, onThought);
    assert.equal((await dispatch("status")).state.id, doubao.grant.id);
    const dsFirst = await claim("/", dsId);
    ok(dsFirst);
    assert.equal(dsFirst.grant.path, "/a/chat");
    assert.equal(dsFirst.grant.thought, false);
    assert.notEqual(dsFirst.grant.id, doubao.grant.id);
    assert.equal((await dispatch("status", { tabId: dsId })).state, null);
    assert.equal((await dispatch("stop", { tabId: dsId })).ok, false);
    assert.equal((await dsWrite(1, [user], { site: "doubao" })).ok, false);
    assert.equal((await dsWrite(1, [user], doubao.grant)).ok, false);
    ok(await dsWrite(1, [user]));
    await ds.evaluate((p) => history.pushState({}, "", p), dsPath);
    ok(await dsWrite(2, [answer], { path: dsPath }));
    ok(await write(2, [{ ...answer, text: "仅豆包" }]));
    assert.equal((await dsControl("status")).state.path, dsPath);
    assert.equal((await get(dsFirst.grant.id)).site, "deepseek");
    assert.doesNotMatch(
      JSON.stringify(await get(dsFirst.grant.id)),
      /可见过程|仅豆包/,
    );
    assert.match(JSON.stringify(await get(doubao.grant.id)), /可见过程/);
    const secondDs = await browser.newPage();
    await secondDs.goto(dsOrigin + dsPath);
    assert.equal(
      (await claim(dsPath, await current(secondDs))).code,
      "conflict",
    );
    ok(await dsPage({ type: "organic.sealed" }));
    ok(await configure(false));
    const dsAgain = await claim(dsPath, dsId);
    ok(dsAgain);
    assert.equal(dsAgain.grant.id, dsFirst.grant.id);
    assert.equal(dsAgain.grant.nextIndex, 2);
    ok(
      await dsWrite(1, [{ ...user, id: "u2", index: 2, text: "仅 DeepSeek" }]),
    );
    ok(await configure(true));
    ok(await claim("/chat/569"));
    ok(await write(1, [user]));
    ok(await dsControl("configure", onThought));
    assert.equal((await dsWrite(2, [answer])).ok, false);
    ok(await write(2, [answer]));
    const dsChanged = await claim(dsPath, dsId);
    ok(dsChanged);
    assert.notEqual(dsChanged.grant.id, dsFirst.grant.id);
    ok(await dsWrite(1, [user, answer]));
    assert.match(JSON.stringify(await get(dsChanged.grant.id)), /可见过程/);
    const dsMatches = await dispatch("list", { query: "仅 DeepSeek" });
    assert.equal(dsMatches.total, 1);
    assert.equal(dsMatches.items[0].site, "deepseek");
    assert.equal(dsMatches.items[0].id, dsFirst.grant.id);
    const legacyId = doubao.grant.id;
    await panel.evaluate(async (id) => {
      const db = await new Promise((resolve) => {
        const r = indexedDB.open("collector-organic");
        r.onsuccess = () => resolve(r.result);
      });
      const tx = db.transaction("sessions", "readwrite");
      const store = tx.objectStore("sessions");
      const r = store.get(id);
      r.onsuccess = () => {
        delete r.result.site;
        store.put(r.result);
      };
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = reject;
      });
      db.close();
    }, legacyId);
    assert.equal((await get(legacyId)).site, "doubao");
    assert.equal(
      (await dispatch("list", { site: "doubao", query: "仅豆包" })).items[0]
        .site,
      "doubao",
    );
    assert.equal((await dsControl("list", { query: "仅豆包" })).total, 0);
    const dsSlice = await dsControl("list", { offset: 1, limit: 1 });
    assert.equal(dsSlice.total, 3);
    assert.equal(dsSlice.items.length, 1);
    assert.equal(dsSlice.items[0].site, "deepseek");
    assert.equal((await dispatch("list", { site: "doubao" })).total, 2);
    assert.equal((await dispatch("list", { site: "" })).total, 5);
    assert.equal((await dispatch("list", { site: "unknown" })).ok, false);

    // An upgrade with two active sites must leave both new sites disabled.
    await panel.evaluate(() =>
      chrome.storage.local.remove([
        "organic.preferences.chatgpt",
        "organic.preferences.gemini",
      ]),
    );
    const tabs = { doubao: tabId, deepseek: dsId };
    for (const [site, origin, blank, path, enabled] of [
      ["chatgpt", "https://chatgpt.com", "/", "/c/a0b1-2345", on],
      [
        "gemini",
        "https://gemini.google.com",
        "/app",
        "/app/a0b12345",
        onThought,
      ],
    ]) {
      const target = await browser.newPage();
      await target.goto(origin + blank);
      const id = await current(target);
      tabs[site] = id;
      const control = (type, args) =>
        dispatch(type, { tabId: id, site, ...args });
      const render = (type, args) =>
        fromPage({ type: "organic." + type, ...args }, id);
      assert.deepEqual((await preferences(id)).preferences, off);
      assert.deepEqual((await control("status")).preferences, off);
      assert.equal((await claim(blank, id)).code, "disabled");
      ok(await control("configure", enabled));
      await target.waitForFunction(
        () => document.body.dataset.enabled === "true",
      );
      assert.equal(
        (await render("preferences", { site: "deepseek" })).ok,
        false,
      );
      assert.equal((await claim(dsPath, id)).ok, false);
      assert.equal((await claim("/share/private", id)).ok, false);
      assert.equal((await claim(path + "?key=secret", id)).ok, false);
      const initial = await claim(blank, id);
      ok(initial);
      assert.equal(initial.grant.site, site);
      assert.equal(initial.grant.path, blank);
      assert.equal(initial.grant.thought, enabled.thought);
      assert.equal(
        (await render("write", { seq: 1, messages: [user], site: "doubao" }))
          .ok,
        false,
      );
      ok(await render("write", { seq: 1, messages: [user] }));
      await target.evaluate((p) => history.pushState({}, "", p), path);
      const steps = [
        ...answer.steps,
        { kind: "search", provenance: "同源流", queries: ["流内内容"] },
      ];
      ok(
        await render("write", {
          seq: 2,
          path,
          messages: [{ ...answer, steps }],
        }),
      );
      const saved = await get(initial.grant.id);
      assert.equal(saved.site, site);
      assert.equal(saved.path, path);
      assert.equal(JSON.stringify(saved).includes("可见过程"), enabled.thought);
      assert.doesNotMatch(JSON.stringify(saved), /流内内容|同源流/);
      const results = await control("list", { query: "跨境电商" });
      assert.equal(results.total, 1);
      assert.equal(results.items[0].site, site);
      ok(await render("sealed"));
      const resumed = await claim(path, id);
      ok(resumed);
      assert.equal(resumed.grant.id, initial.grant.id);
      assert.equal(resumed.grant.nextIndex, 2);
    }
    assert.deepEqual((await preferences(tabs.chatgpt)).preferences, on);
    assert.deepEqual((await preferences(tabs.gemini)).preferences, onThought);
    assert.deepEqual((await preferences(dsId)).preferences, onThought);
    assert.equal((await dispatch("list")).total, 7);
    // A Gemini account prefix is part of the page identity.
    const account = await browser.newPage();
    const accountPath = "/u/2/app/a0b12345";
    await account.goto("https://gemini.google.com" + accountPath);
    const accountId = await current(account);
    const otherAccount = await claim(accountPath, accountId);
    ok(otherAccount);
    assert.equal(otherAccount.grant.path, accountPath);
    assert.equal(
      (await claim("/u/not-an-account/app/a0b12345", accountId)).ok,
      false,
    );
    assert.equal(
      (await dispatch("status", { site: "chatgpt", tabId: accountId })).state,
      null,
    );
    ok(await dispatch("clear"));
    for (const tab of [...Object.values(tabs), accountId]) {
      assert.deepEqual((await preferences(tab)).preferences, off);
      assert.equal(
        (
          await fromPage(
            { type: "organic.write", seq: 1, messages: [user] },
            tab,
          )
        ).ok,
        false,
      );
    }
    assert.equal((await dsWrite(2, [answer])).ok, false);
    assert.equal((await write(3, [answer])).ok, false);
    assert.equal((await dispatch("list")).total, 0);
    console.log(
      "Passed four-site permissions, snapshots, origin checks, continuations and legacy sessions.",
    );
  } finally {
    await browser?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
