// In-memory service worker replay. No browser, external requests or user profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = (name) =>
  fs.readFileSync(require.resolve("../extension/" + name), "utf8");
const platform = "豆包";
const owner = {
  id: "job",
  platform,
  prompt: "本地测试",
  managed: true,
  documentId: "original",
  tab: 7,
};
function harness(task, records = {}) {
  let now = 1700000000000;
  const entries = new Map(),
    listeners = [],
    captured = [],
    pages = new Map(),
    removed = [],
    windows = [],
    tabState = {},
    sent = [];
  let state = {
    queue: {
      items: task ? [{ ...task }] : [],
      running: !!task,
      total: task ? 1 : 0,
      completed: 0,
      next: 0,
    },
  };
  const controller = {
    get queue() {
      return state.queue;
    },
    entries,
    captured,
    pages,
    removed,
    windows,
    tabState,
    sent,
    advance(ms) {
      now += ms;
    },
    async reply(tab, message) {
      if (message === "status")
        return { documentId: owner.documentId, taskId: owner.id, active: true };
      if (message.op === "probe")
        return {
          platform,
          ready: true,
          empty: true,
          account: true,
          documentId: owner.documentId,
          editor: { kind: "textarea" },
        };
      if (message.op === "begin")
        return { documentId: owner.documentId, active: true, path: "/chat/" };
      if (message.op === "cancel") return { cancelled: true };
      if (message.op === "check") return { waiting: true };
      throw Error("Unexpected message " + JSON.stringify(message));
    },
    notify(message, tab = owner.tab) {
      return new Promise((resolve, reject) => {
        const sender = {
          tab: { id: tab },
          frameId: 0,
          url: pages.get(tab) || "https://www.doubao.com/chat/",
        };
        for (const listener of listeners)
          if (listener(message, sender, resolve)) return;
        reject(Error("No handler for " + message.type));
      });
    },
  };
  const chrome = {
    sidePanel: { setPanelBehavior() {} },
    runtime: {
      onMessage: {
        addListener(listener) {
          listeners.push(listener);
        },
      },
    },
    alarms: { onAlarm: { addListener() {} }, create() {}, clear() {} },
    storage: {
      session: {
        get: async () => structuredClone(state),
        set: async (update) => Object.assign(state, structuredClone(update)),
      },
      local: {
        setAccessLevel() {},
        async get(keys) {
          const wanted = keys == null ? Object.keys(records) : [keys].flat();
          return structuredClone(
            Object.fromEntries(
              wanted
                .filter((key) => Object.hasOwn(records, key))
                .map((key) => [key, records[key]]),
            ),
          );
        },
        set: async (update) => captured.push(update),
      },
    },
    windows: {
      async create(options) {
        windows.push(structuredClone(options));
        return { id: 44, focused: options.focused };
      },
    },
    tabs: {
      async create({ url }) {
        const id = 88 + pages.size;
        pages.set(id, url);
        return { id, active: false };
      },
      async update(id, { url }) {
        if (url) pages.set(id, url);
        return {};
      },
      async remove(id) {
        removed.push(id);
      },
      async get(id) {
        return { id, active: false, ...tabState };
      },
      async sendMessage(tab, message) {
        sent.push(message?.op || message);
        return controller.reply(tab, message);
      },
    },
  };
  const sandbox = {
    chrome,
    URL,
    importScripts() {},
    crypto: { randomUUID: () => "test" },
    Date: { now: () => now },
    setTimeout(fn, ms) {
      if (ms < 1000) {
        now += ms;
        return setTimeout(fn, 0);
      }
      return setTimeout(fn, ms);
    },
    clearTimeout,
    async journal(key, value) {
      if (value === undefined) return entries.get(key);
      if (value === null) entries.delete(key);
      else entries.set(key, structuredClone(value));
    },
    async removeCheckpoints(ids) {
      for (const id of ids) entries.delete(id);
    },
  };
  const enqueue = vm.runInNewContext(
    read("settings.js") + "\n" + read("background.js") + "\nenqueue",
    sandbox,
  );
  controller.enqueue = enqueue;
  controller.act = (op) => enqueue({ op });
  controller.reread = (keys) => enqueue({ op: "reread", keys });
  return controller;
}
const waiting = {
  ...owner,
  phase: "waiting",
  started: 1700000000000,
  authorizedAt: 1700000000000,
};
const snapshot = {
  type: "snapshot",
  record: {
    taskId: owner.id,
    platform,
    page: "https://www.doubao.com/chat/12345678901234567",
    turns: [{ role: "user", text: owner.prompt }],
  },
};
async function verifyOrganicOnly() {
  for (const [platform, page] of [
    ["ChatGPT", "https://chatgpt.com/c/old"],
    ["Gemini", "https://gemini.google.com/app/old"],
  ]) {
    // Even a stale script registration must not install a batch listener.
    const adapter = vm.runInNewContext(
      read("adapters.js") + "\n" + read("content.js") + "\nadapter",
      { location: new URL(page) },
    );
    assert.equal(adapter, undefined);
    const run = harness();
    assert.match(
      await run.enqueue({
        op: "batch",
        platforms: [platform],
        prompts: ["legacy"],
      }),
      /不支持批量采集/,
    );
    assert.equal(run.pages.size, 0);
    assert.deepEqual(run.sent, []);
    run.reply = async () => ({ ...owner, platform, active: true });
    assert.match(
      await run.enqueue({
        op: "add",
        tab: owner.tab,
        documentId: owner.documentId,
        prompts: ["legacy"],
      }),
      /不支持批量采集/,
    );
    assert.equal(run.queue.items.length, 0);
    run.pages.set(owner.tab, page);
    for (const record of [
      { ...snapshot.record, platform, page },
      { ...snapshot.record, taskId: undefined, platform, page },
      { ...snapshot.record, taskId: undefined },
    ])
      assert.equal(await run.notify({ type: "snapshot", record }), false);
    assert.deepEqual(run.captured, []);

    // An old active task must be retired even on an automatic wake-up;
    // an already issued click is neither retried nor recorded as completed.
    const old = harness({ ...waiting, platform });
    old.entries.set(owner.id, { platform, page, prompt: owner.prompt });
    await old.act("tick");
    await old.act("resume");
    assert.deepEqual(old.sent, ["cancel"]);
    assert.equal(old.queue.items.length, 0);
    assert.equal(old.queue.running, false);
    assert.equal(old.queue.completed, 0);
    assert.equal(old.entries.has("queue"), false);
    assert.equal(old.entries.has(owner.id), false);
    assert.match(old.queue.retired, /不支持批量采集/);

    // Reject a stale tab even if the task still names an eligible platform.
    const changed = harness(waiting);
    changed.tabState.url = page;
    await changed.act("tick");
    assert.match(changed.queue.error, /平台不一致/);
    assert.deepEqual(changed.sent, ["status"]);
  }
  const legacy = harness();
  legacy.queue.next = waiting.started + 180000;
  await legacy.enqueue({
    op: "batch",
    platforms: ["ChatGPT", "豆包", "Gemini"],
    prompts: ["历史配置"],
  });
  assert.deepEqual(
    legacy.queue.items.map((t) => t.platform),
    ["豆包"],
  );
  assert.deepEqual(legacy.sent, []);
  const mixed = harness(waiting);
  mixed.queue.items.push(
    { ...owner, id: "old", tab: 81, platform: "ChatGPT" },
    { ...waiting, id: "stale", tab: 82, platform: "Gemini", managed: false },
  );
  mixed.queue.total = 3;
  mixed.queue.next = waiting.started + 180000;
  await mixed.act("tick");
  assert.deepEqual(mixed.sent, ["cancel", "end", "status", "check"]);
  assert.equal(mixed.queue.total, 1);
  assert.equal(mixed.queue.running, true);
  assert.equal(mixed.queue.next, waiting.started + 180000);
  assert.deepEqual(
    mixed.entries.get("queue").items.map((t) => t.id),
    [owner.id],
  );
}
async function verifyReread() {
  const uuid = (n) => "12345678-1234-4123-8123-" + String(n).padStart(12, "0");
  const originals = [
    ["豆包", snapshot.record.page],
    ["DeepSeek", "https://chat.deepseek.com/a/chat/s/" + uuid(11)],
    ["腾讯元宝", "https://yuanbao.tencent.com/chat/naQivTmsDa/" + uuid(12)],
    ["Kimi", "https://www.kimi.com/chat/" + uuid(13)],
  ].map(([platform, page], index) => ({
    platform,
    page,
    batchId: uuid(1),
    batchAt: waiting.started - 86400000,
    batchOrder: 3 + index,
    taskId: uuid(100 + index),
    at: waiting.started - 60000,
    turns: [
      { role: "user", text: "原问题 " + index },
      { role: "assistant", text: "已有回答 " + index },
    ],
  }));
  const keys = originals.map((_, index) => "capture:" + uuid(200 + index));
  const records = Object.fromEntries(keys.map((key, i) => [key, originals[i]]));
  const run = harness(null, records);
  const recovered = [];
  const checks = new Map();
  const unexpected = [];
  run.reply = async (tab, message) => {
    const page = run.pages.get(tab);
    const record = originals.find((row) => row.page === page);
    const documentId = "reopened-" + tab;
    const path = new URL(page).pathname;
    if (message === "status")
      return { documentId, taskId: record?.taskId, active: true };
    if (message === "probe") return { documentId, touched: false }; // after "end"
    if (message.op === "end") return { active: false };
    if (
      !record ||
      message.id !== record.taskId ||
      message.platform !== record.platform ||
      message.authorizedAt != null ||
      message.prompt !== record.turns[0].text
    ) {
      unexpected.push([page, message]);
      throw Error("reread did not match the original task");
    }
    if (message.op === "recover" && message.page === record.page) {
      recovered.push(record.taskId);
      return { documentId, path };
    }
    if (message.op === "check" && message.documentId === documentId) {
      const n = (checks.get(record.taskId) || 0) + 1;
      checks.set(record.taskId, n);
      if (n === 1) return { waiting: true };
      const saved = await run.notify(
        {
          type: "snapshot",
          record: {
            taskId: record.taskId,
            platform: record.platform,
            page,
            turns: structuredClone(record.turns),
            // Only the queue may stamp the original batch metadata.
            batchId: "untrusted",
            batchAt: 0,
            batchOrder: 1,
          },
        },
        tab,
      );
      return saved ? { done: true, path } : { error: "snapshot rejected" };
    }
    unexpected.push([page, message]);
    throw Error("unexpected reread action");
  };
  const result = await run.reread([...keys].reverse());
  assert.ok(!result || result === true, String(result));
  assert.equal(run.queue.batchId, originals[0].batchId, run.queue.error);
  assert.equal(run.queue.createdAt, originals[0].batchAt);
  assert.equal(run.queue.total, originals.length);
  for (let i = 0; i < 40 && run.queue.items.length && run.queue.running; i++) {
    run.advance(30000);
    await run.act("tick");
  }
  assert.deepEqual(unexpected, []);
  assert.equal(run.queue.items.length, 0, run.queue.error);
  assert.equal(run.queue.completed, originals.length);
  assert.equal(run.queue.running, false);
  assert.equal(run.pages.size, originals.length);
  assert.deepEqual(
    recovered,
    originals.map((r) => r.taskId),
  );
  assert.ok(
    run.sent.every((op) =>
      ["recover", "check", "status", "end", "probe"].includes(op),
    ),
  );
  assert.equal(run.sent[0], "recover");
  const snapshots = run.captured.flatMap((update) =>
    Object.entries(update)
      .filter(([key]) => key.startsWith("capture:"))
      .map(([, value]) => value),
  );
  assert.equal(snapshots.length, originals.length);
  for (const record of originals) {
    assert.equal(checks.get(record.taskId), 2);
    const saved = snapshots.find((row) => row.taskId === record.taskId);
    assert.ok(saved, record.platform);
    for (const field of [
      "batchId",
      "batchAt",
      "batchOrder",
      "platform",
      "page",
    ])
      assert.equal(saved[field], record[field], field);
    assert.equal(run.entries.has(record.taskId), false);
  }

  // Reject the entire request before opening any tab or touching a checkpoint.
  const [db, ds, yb, km] = originals;
  for (const [label, bad] of [
    ["外域", { ...db, page: "https://www.doubao.com.invalid/chat/123456789" }],
    ["非 HTTPS", { ...db, page: db.page.replace("https:", "http:") }],
    ["地址附带参数", { ...db, page: db.page + "?ref=test" }],
    ["地址附带片段", { ...db, page: db.page + "#test" }],
    ["豆包临时地址", { ...db, page: "https://www.doubao.com/chat/local_999" }],
    ["豆包首页", { ...db, page: "https://www.doubao.com/chat/" }],
    [
      "DeepSeek 无会话 ID",
      { ...ds, page: "https://chat.deepseek.com/a/chat/s/" },
    ],
    [
      "元宝智能体首页",
      { ...yb, page: "https://yuanbao.tencent.com/chat/naQivTmsDa" },
    ],
    [
      "Kimi 临时地址",
      {
        ...km,
        page: "https://www.kimi.com/chat/p1234567-0000-4455-8000-001122334455",
      },
    ],
    ["Kimi 非聊天路径", { ...km, page: "https://www.kimi.com/settings" }],
    ["不支持的平台", { ...db, platform: "其他平台" }],
    ["无原问题", { ...db, turns: [db.turns[1]] }],
    ["无已保存回答", { ...db, turns: [db.turns[0]] }],
    [
      "空白问题",
      { ...db, turns: [{ role: "user", text: "   " }, db.turns[1]] },
    ],
    ["混合批次", { ...db, batchId: uuid(99) }],
  ]) {
    const test = harness(null, { ...records, [keys[0]]: bad });
    const reason = await test.reread([
      bad.taskId === ds.taskId ? keys[2] : keys[1],
      keys[0],
    ]);
    assert.ok(
      (typeof reason === "string" && reason) || test.queue.error,
      label,
    );
    assert.equal(test.queue.items.length, 0, label);
    assert.equal(test.pages.size, 0, label);
    assert.deepEqual(test.sent, [], label);
    assert.equal(test.entries.size, 0, label);
  }
  for (const invalid of [
    [],
    ["schedule"],
    [keys[0], keys[0]],
    ["capture:" + uuid(404)],
  ]) {
    const test = harness(null, records);
    assert.ok(await test.reread(invalid));
    assert.equal(test.queue.items.length, 0);
    assert.equal(test.pages.size, 0);
    assert.deepEqual(test.sent, []);
  }
  const busy = harness(waiting, records);
  const rejected = await busy.reread(keys);
  assert.ok((typeof rejected === "string" && rejected) || busy.queue.error);
  assert.deepEqual(busy.queue.items, [waiting]);
  assert.equal(busy.pages.size, 0);
  assert.deepEqual(busy.sent, []);
  // The reopened page must confirm the exact archived conversation. An
  // ambiguous recovery, even on resume, cannot fall back to a fresh question.
  const mismatch = harness(null, records);
  mismatch.reply = async (tab, message) =>
    message.op === "recover"
      ? { documentId: "wrong", path: "/chat/99999999999999999" }
      : { active: false };
  await mismatch.reread([keys[0]]);
  assert.equal(mismatch.queue.running, false);
  assert.ok(mismatch.queue.error);
  await mismatch.act("resume");
  assert.equal(mismatch.queue.running, false);
  assert.ok(mismatch.queue.error);
  assert.equal(mismatch.queue.items[0].id, db.taskId);
  assert.ok(mismatch.sent.includes("recover"));
  assert.ok(mismatch.sent.every((op) => op === "recover" || op === "status"));
  assert.equal(mismatch.captured.length, 0);

  // A slow original page may need two more scheduled recovery rounds. Do
  // not open another tab, check an unverified document or reset its timeout.
  for (const outcome of ["ready", "still loading", "expired"]) {
    const slow = harness(null, records);
    let ready = false;
    slow.reply = async (tab, message) => {
      if (message === "status") return { active: false };
      if (message.op === "recover")
        return ready
          ? { documentId: "loaded", path: new URL(db.page).pathname }
          : { loading: true };
      if (message.op === "check") return { waiting: true };
      throw Error("Unexpected slow reread action");
    };
    await slow.reread([keys[0]]);
    const { tab, started } = slow.queue.items[0];
    const rounds = outcome === "expired" ? 1 : 2;
    for (let i = 1; i <= rounds; i++) {
      const task = slow.queue.items[0];
      assert.equal(slow.queue.running, true, slow.queue.error);
      assert.equal(task.slowReads, i);
      assert.equal(slow.entries.get("queue").items[0].slowReads, i);
      assert.match(task.stage, /加载/);
      assert.equal(task.documentId, undefined);
      assert.ok(slow.sent.every((op) => op === "recover" || op === "status"));
      ready = outcome === "ready" && i === rounds;
      slow.advance(outcome === "expired" ? 600000 : 30000);
      await slow.act("tick");
    }
    const task = slow.queue.items[0];
    assert.equal(task.id, db.taskId);
    assert.equal(task.started, started);
    assert.equal(task.tab, tab);
    assert.equal(slow.pages.size, 1);
    assert.equal(slow.pages.get(tab), db.page);
    assert.equal(task.authorizedAt, undefined);
    assert.equal(slow.captured.length, 0);
    if (ready) {
      assert.equal(slow.queue.running, true, slow.queue.error);
      assert.equal(task.slowReads, undefined);
      assert.equal(task.documentId, "loaded");
      assert.deepEqual(slow.sent.slice(-2), ["recover", "check"]);
    } else {
      assert.equal(slow.queue.running, false, outcome);
      assert.ok(slow.queue.error, outcome);
      assert.equal(task.slowReads, rounds);
      assert.ok(slow.sent.every((op) => op === "recover" || op === "status"));
      const count = slow.sent.length;
      slow.advance(30000);
      await slow.act("tick");
      assert.equal(slow.sent.length, count);
    }
  }

  // Change status *after* the second round starts, modelling a navigation or
  // user takeover between the latest loading response and the move decision.
  const schedule = vm.runInNewContext(read("settings.js") + "\ndefaults");
  for (const [label, options] of [
    ["verified original document", { move: true }],
    ["wait setting", { delayed: "wait" }],
    ["too soon", { advance: 0 }],
    ["no loading document", { loadingDocument: "" }],
    ["different conversation", { state: { path: "/chat/4321" } }],
    ["different document", { state: { documentId: "replacement" } }],
    ["different platform", { state: { platform: "Kimi" } }],
    ["user input", { state: { touched: true } }],
    ["visible document", { state: { hidden: false } }],
    ["recording taken over", { state: { active: true } }],
    ["active tab", { tab: { active: true } }],
    ["pinned tab", { tab: { pinned: true } }],
    ["grouped tab", { tab: { groupId: 0 } }],
  ]) {
    const slow = harness(null, {
      ...records,
      schedule: {
        ...schedule,
        surface: "tab",
        delayed: options.delayed ?? "window",
      },
    });
    const documentId = "original-loading-document";
    const path = new URL(db.page).pathname;
    let ready = false;
    let statusCalls = 0;
    slow.reply = async (tab, message) => {
      if (message === "status")
        return {
          platform: db.platform,
          path,
          documentId,
          active: false,
          hidden: true,
          touched: false,
          ...(++statusCalls > 1 && options.state),
        };
      if (message.op === "recover")
        return ready
          ? { documentId, path }
          : {
              loading: true,
              hidden: true,
              loadingDocument: options.loadingDocument ?? documentId,
            };
      if (message.op === "check") return { waiting: true };
      throw Error("Unexpected action during a slow read");
    };
    await slow.reread([keys[0]]);
    const { tab } = slow.queue.items[0];
    assert.equal(slow.queue.items[0].slowReads, 1, label);
    assert.deepEqual(slow.windows, [], label);
    Object.assign(slow.tabState, options.tab);
    slow.advance(options.advance ?? 30000);
    await slow.act("tick");
    const task = slow.queue.items[0];
    assert.equal(slow.queue.running, true, label);
    assert.equal(task.slowReads, 2, label);
    assert.equal(task.tab, tab, label);
    assert.equal(slow.pages.size, 1, label);
    assert.equal(slow.pages.get(tab), db.page, label);
    assert.ok(
      slow.sent.every((op) => op === "recover" || op === "status"),
      label,
    );
    if (options.state) assert.equal(statusCalls, 2, label);
    if (!options.move) {
      assert.deepEqual(slow.windows, [], label);
      assert.ok(!task.windowed && !task.movedAt, label);
      continue;
    }
    assert.deepEqual(slow.windows, [
      { tabId: tab, focused: false, type: "normal" },
    ]);
    assert.ok(task.windowed && task.movedAt);
    assert.equal(slow.entries.get("queue").items[0].movedAt, task.movedAt);
    ready = true;
    slow.advance(30000);
    await slow.act("tick");
    assert.equal(slow.windows.length, 1);
    assert.equal(slow.pages.size, 1);
    assert.equal(slow.queue.items[0].documentId, documentId);
    assert.equal(slow.queue.items[0].tab, tab);
    assert.deepEqual(slow.sent.slice(-3), ["status", "recover", "check"]);
  }
}

async function verifyAutoHistory() {
  const targets = [
    ["Kimi", "https://www.kimi.com/chat/12345678901234567890"],
    ["腾讯元宝", "https://yuanbao.tencent.com/chat/assistant/456789"],
  ];
  for (const [platform, page] of targets) {
    const path = new URL(page).pathname;
    const run = harness({ ...owner, platform, batchOrder: 3 });
    const grants = [],
      history = [];
    run.queue.batchId = "initial";
    run.queue.createdAt = waiting.started;
    const landing = platform === "腾讯元宝" ? "/chat/assistant/" : path;
    run.pages.set(owner.tab, new URL(landing, page).href);
    const reply = run.reply;
    const store = (tab) =>
      run.notify(
        {
          type: "snapshot",
          record: {
            page,
            platform,
            taskId: owner.id,
            turns: [
              { role: "user", text: owner.prompt },
              { role: "assistant", text: "原回答" },
            ],
            evidence: tab === owner.tab ? [] : [{ queries: ["原页词"] }],
          },
        },
        tab,
      );
    run.reply = async (tab, m) => {
      const original = tab === owner.tab;
      const documentId = original ? owner.documentId : "supplement";
      if (m === "probe") return { documentId, touched: false };
      if (m === "status") return { documentId, taskId: owner.id, active: true };
      if (m.op === "probe") return { ...(await reply(tab, m)), platform };
      if (m.op === "end") return { active: false };
      if (m.op === "send" || (m.op === "check" && !original)) {
        grants.push(
          await run.notify(
            { type: "authorizeClick", id: m.id, documentId },
            tab,
          ),
        );
        if (!(await store(tab))) throw Error("snapshot was rejected");
        if (m.op === "send") return { waiting: true };
      }
      if (m.op === "recover") {
        history.push(await run.notify({ type: "historyReader" }, tab));
        history.push(await run.notify({ type: "historyReader" }, tab));
        return { documentId, path };
      }
      // Repeating the flag on the supplement must not cause a second pass.
      if (m.op === "check")
        return {
          done: true,
          needsHistory: true,
          path: original ? landing : path,
          historyPath: path,
        };
      return reply(tab, m);
    };
    await run.act("tick");
    run.advance(30000);
    await run.act("tick");
    assert.equal(run.queue.completed, 0);
    assert.deepEqual(run.removed, [owner.tab]);
    assert.equal(run.pages.size, 1);
    const next = run.entries.get("queue").items[0];
    assert.equal(next.recheckPage, page);
    assert.equal(next.phase, "waiting");
    assert.equal(next.authorizedAt, undefined);
    const cooldown = run.queue.next;
    await run.act("pause");
    run.advance(30000);
    await run.act("tick");
    assert.equal(run.pages.size, 1);
    await run.act("resume");
    await run.act("tick");
    assert.equal(run.queue.historyWarning, undefined);
    assert.equal(run.queue.completed, 1);
    assert.equal(run.queue.total, 1);
    assert.equal(run.queue.items.length, 0);
    assert.equal(run.queue.next, cooldown);
    assert.equal(run.pages.size, 2);
    assert.deepEqual(run.windows, []);
    assert.deepEqual(history, [true, false]);
    assert.deepEqual(grants, [true, false]);
    assert.equal(run.sent.filter((op) => op === "send").length, 1);
    const captures = run.captured.map((entry) => Object.values(entry)[0]);
    assert.equal(captures.length, 2);
    for (const r of captures) {
      assert.equal(r.taskId, owner.id);
      assert.equal(r.batchOrder, 3);
      assert.equal(r.batchId, "initial");
      assert.equal(r.page, page);
    }
    assert.deepEqual(captures[1].evidence[0].queries, ["原页词"]);
  }

  const [site, page] = targets[0];
  const [ybSite, ybPage] = targets[1];
  for (const [path, historyPath] of [
    ["/chat/wrong", "/chat/assistant/456789"],
    ["/chat/assistant/other", "/chat/assistant/456789"],
    ["/chat/assistant", "/chat/assistant/654321"],
    ["/chat/assistant", "/chat/assistant/456789?untrusted"],
  ]) {
    const run = harness({ ...waiting, platform: ybSite });
    run.entries.set(owner.id, {
      platform: ybSite,
      prompt: owner.prompt,
      page: ybPage,
    });
    const reply = run.reply;
    run.reply = (tab, m) =>
      m.op === "check"
        ? { done: true, needsHistory: true, path, historyPath }
        : reply(tab, m);
    await run.act("tick");
    assert.equal(run.queue.items.length, 0);
    assert.equal(run.pages.size, 0);
    assert.ok(!run.sent.includes("send"));
  }
  const mark = { platform: site, prompt: owner.prompt, page };
  for (const [override, checkpoint, needsHistory = true] of [
    [{}, null],
    [{}, { ...mark, prompt: "不匹配" }],
    [{}, { ...mark, platform: "腾讯元宝" }],
    [{}, { ...mark, page: page + "1" }],
    [{}, { ...mark, page: page + "?redirect=1" }],
    [{ authorizedAt: undefined }, mark],
    [{ recoveryTab: true }, mark],
    [{}, mark, false],
    [
      { platform: "豆包" },
      { ...mark, platform: "豆包", page: snapshot.record.page },
    ],
  ]) {
    const run = harness({ ...waiting, platform: site, ...override });
    run.entries.set(owner.id, checkpoint);
    const reply = run.reply;
    run.reply = (tab, m) =>
      m.op === "check"
        ? { done: true, needsHistory, path: new URL(page).pathname }
        : reply(tab, m);
    await run.act("tick");
    assert.equal(run.queue.completed, 1);
    assert.equal(run.queue.items.length, 0);
    assert.equal(run.pages.size, 0);
    assert.ok(!run.sent.includes("send"));
  }

  for (const outcome of ["cancel", "failed", "restart", "frozen", "discarded"]) {
    const run = harness({
      ...owner,
      platform: site,
      phase: "waiting",
      tab: undefined,
      documentId: undefined,
      started: waiting.started,
      autoHistory: true,
      recheckPage: page,
    });
    if (outcome === "failed") {
      run.queue.items.push({ ...waiting, id: "other" });
      run.queue.total++;
    }
    let cancelled;
    run.reply = async (tab, m) => {
      if (tab === owner.tab && m === "status")
        return { active: true, documentId: owner.documentId };
      if (m.id === "other" && m.op === "check") return { done: true };
      if (m.op === "recover") {
        await run.notify({ type: "historyReader" }, tab);
        if (outcome === "cancel") cancelled = run.act("cancel");
        return { documentId: "read-only", path: new URL(page).pathname };
      }
      if (m.op === "check")
        return outcome === "failed" ? { error: "未能核对" } : { waiting: true };
      return {};
    };
    await run.act("tick");
    if (cancelled) await cancelled;
    if (outcome === "restart") {
      const task = run.entries.get("queue").items[0];
      assert.equal(task.historyAttempted, true);
      run.queue.items = [
        { ...task, tab: undefined, documentId: undefined, restored: true },
      ];
      await run.act("resume");
    }
    if (outcome === "frozen" || outcome === "discarded") {
      run.tabState[outcome] = true;
      run.advance(30000);
      await run.act("tick");
    }
    if (outcome === "cancel") {
      assert.ok(run.sent.includes("stopHistory"));
      assert.equal(run.queue.cancelled, true);
    } else assert.match(run.queue.historyWarning, /原回答已保留/);
    assert.equal(run.queue.items.length, 0);
    assert.equal(run.queue.completed, run.queue.total);
    assert.equal(run.pages.size, 1);
    assert.ok(!run.sent.includes("send"));
  }
}

async function verify() {
  // Reopening the worker can leave a durable grant with phase "sending".
  // The live document is still tracking this exact task and can be checked.
  const ack = harness({ ...waiting, phase: "sending" });
  await ack.act("tick");
  assert.equal(ack.queue.items[0].phase, "waiting", ack.queue.error);
  assert.deepEqual(ack.sent, ["status", "check"]);
  // A transient status failure is not proof of a lost document.
  const transient = harness(waiting);
  const reply = transient.reply;
  transient.reply = async () => {
    throw Error("renderer busy");
  };
  await transient.act("tick");
  assert.equal(transient.queue.running, true, transient.queue.error);
  transient.reply = reply;
  transient.advance(30000);
  await transient.act("tick");
  assert.deepEqual(transient.sent, ["status", "status", "check"]);
  // A restored task can obtain a new read-only checking interval only after
  // the reopened tab verifies the archived path and conversation.
  const archive = harness({
    ...waiting,
    restored: true,
    tab: undefined,
    documentId: undefined,
  });
  archive.entries.set(owner.id, {
    page: snapshot.record.page,
    prompt: owner.prompt,
    platform,
  });
  archive.advance(86400000);
  const check = archive.reply;
  archive.reply = async (tab, msg) => {
    if (msg.op === "recover")
      return {
        documentId: "fresh",
        path: new URL(snapshot.record.page).pathname,
      };
    if (msg === "status")
      return { documentId: "fresh", taskId: owner.id, active: true };
    return check(tab, msg);
  };
  await archive.act("resume");
  assert.equal(archive.queue.running, true, archive.queue.error);
  assert.deepEqual(archive.sent, ["recover", "check"]);
  assert.equal(archive.queue.items[0].restored, undefined);
  assert.equal(await archive.notify(snapshot, 88), true);
  await archive.act("pause");
  archive.advance(86400000);
  await archive.act("resume");
  assert.match(archive.queue.error, /超时/);
  assert.deepEqual(archive.sent, ["recover", "check", "status"]);
  // The first resume only detects expiry. Explicitly continuing the failed
  // task must read the original answer without changing the submit grant.
  archive.queue.next = waiting.started + 180000;
  archive.queue.last = waiting.started;
  archive.queue.byPlatform[platform] = waiting.started;
  await archive.act("resume");
  assert.equal(archive.queue.running, true, archive.queue.error);
  assert.deepEqual(archive.sent.slice(-2), ["status", "check"]);
  assert.equal(archive.queue.items[0].authorizedAt, waiting.authorizedAt);
  assert.equal(archive.queue.next, waiting.started + 180000);
  assert.equal(archive.queue.last, waiting.started);
  assert.equal(archive.queue.byPlatform[platform], waiting.started);
  const retryStart = archive.queue.items[0].started;
  archive.advance(30000);
  await archive.act("pause");
  await archive.act("resume");
  assert.equal(archive.queue.items[0].started, retryStart);
  const recoveredReply = archive.reply;
  archive.reply = async (tab, msg) => {
    if (msg.op === "check") return { done: true };
    if (msg.op === "end" || msg === "probe") return {};
    return recoveredReply(tab, msg);
  };
  archive.advance(30000);
  await archive.act("tick");
  assert.equal(archive.queue.completed, 1, archive.queue.error);
  assert.equal(archive.queue.items.length, 0);
  assert.equal(archive.sent.includes("send"), false);
  assert.equal(archive.entries.has(owner.id), false);
  const oldFailure = "等待超时（10 分钟），请核实后移除本项";
  const oldTimeout = harness({ ...waiting, failure: oldFailure });
  oldTimeout.advance(600000);
  await oldTimeout.act("resume");
  assert.deepEqual(oldTimeout.sent, ["status", "check"]);
  for (const changed of [
    { authorizedAt: undefined, failure: oldFailure },
    { failure: "任务页响应超时，请核实页面状态" },
  ]) {
    const other = harness({ ...waiting, ...changed });
    other.advance(600000);
    await other.act("resume");
    assert.deepEqual(other.sent, ["status"]);
    assert.equal(other.queue.items[0].started, waiting.started);
    assert.equal(other.queue.running, false);
  }
  // An outdated document returning "waiting" without requesting a grant
  // may have clicked. No future resume may issue another send for it.
  const legacy = harness(owner);
  const fallback = legacy.reply;
  legacy.reply = async (tab, msg) =>
    msg.op === "send" ? { waiting: true } : fallback(tab, msg);
  await legacy.act("tick");
  assert.equal(legacy.queue.running, false);
  assert.ok(
    legacy.queue.items[0].phase,
    "An uncertain send must stay read-only",
  );
  legacy.advance(300000);
  await legacy.act("resume");
  assert.equal(legacy.sent.filter((m) => m === "send").length, 1);
  // Late events from a cancelled or replaced document must not resurrect
  // the deleted checkpoint or persist unrelated conversations.
  const delayed = harness(waiting);
  delayed.queue.batchId = "verified-batch";
  delayed.queue.createdAt = waiting.started;
  delayed.queue.items[0].batchOrder = 5;
  assert.equal(await delayed.notify(snapshot, 99), false);
  assert.equal(
    await delayed.notify({
      ...snapshot,
      record: { ...snapshot.record, batchId: "other", batchOrder: 6 },
    }),
    true,
  );
  const stored = Object.values(delayed.captured[0])[0];
  assert.equal(stored.batchId, "verified-batch");
  assert.equal(stored.batchOrder, 5);
  assert.equal(stored.batchAt, waiting.started);
  assert.ok(delayed.entries.has(owner.id));
  await delayed.act("cancel");
  assert.equal(await delayed.notify(snapshot), false);
  assert.equal(delayed.entries.has(owner.id), false);
  assert.equal(delayed.captured.length, 1);
  await verifyOrganicOnly();
  await verifyReread();
  await verifyAutoHistory();
  console.log(
    "Passed organic-only site exclusion, four-site read-only rereads, one-shot Kimi/Yuanbao automatic follow-up, URL and batch validation, lost acknowledgements, renderer recovery, overnight archive recovery, timeout continuation, single submit and late snapshot rejection.",
  );
}
verify().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
