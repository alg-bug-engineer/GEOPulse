const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = (name) =>
  fs.readFileSync(require.resolve("../extension/" + name), "utf8");
let now = 100000000,
  alarm;
const sent = [];
const state = {
  queue: {
    items: ["豆包", "豆包", "Kimi", "Perplexity"].map((platform, id) => ({
      platform,
      id,
      tab: id,
    })),
    running: false,
    next: 0,
  },
};
const local = {
  setAccessLevel() {},
  async get() {
    return this.data || {};
  },
  async set(v) {
    this.data = v;
  },
};
const listener = { addListener() {} };
const chrome = {
  sidePanel: { setPanelBehavior() {} },
  runtime: { onMessage: listener },
  storage: {
    local,
    session: {
      async get() {
        return structuredClone(state);
      },
      async set(v) {
        Object.assign(state, structuredClone(v));
      },
    },
  },
  alarms: {
    onAlarm: listener,
    create(_, v) {
      alarm = v.periodInMinutes;
    },
    clear() {},
  },
  tabs: {
    query: async () => [],
    get: async (id) => ({ id }),
    async sendMessage(tab, m) {
      if (m.op === "send") {
        sent.push(tab);
        assert.equal(m.stable, 15);
        return { waiting: true };
      }
      return { done: true };
    },
  },
};
const run = vm.runInNewContext(
  read("settings.js") + "\n" + read("background.js") + "\nenqueue",
  { chrome, Date: { now: () => now }, importScripts() {} },
);
(async () => {
  const value = {
    mode: "parallel",
    limit: 2,
    interval: 180,
    check: 45,
    timeout: 5,
    stable: 15,
  };
  assert.equal(await run({ op: "settings", value }), "");
  await run({ op: "resume" });
  assert.deepEqual(sent, [0, 2]);
  assert.equal(alarm, 0.75);
  assert.match(await run({ op: "settings", value }), /暂停/);
  now += 45000;
  await run({ op: "tick" });
  now += 45000;
  await run({ op: "tick" });
  assert.deepEqual(sent, [0, 2, 3]);
  now += 45000;
  await run({ op: "tick" });
  now += 45000;
  await run({ op: "tick" });
  assert.deepEqual(sent, [0, 2, 3, 1]);
  now += 300000;
  await run({ op: "tick" });
  assert.equal(state.queue.running, false);
  assert.match(state.queue.error, /超时/);
  state.queue = {
    items: [
      { platform: "豆包", tab: 7, phase: "sending" },
      { platform: "Kimi", tab: 8 },
    ],
    running: true,
    next: 0,
  };
  await run({ op: "tick" });
  assert.equal(state.queue.running, true);
  assert.ok(state.queue.items[0].failure);
  assert.equal(sent.at(-1), 8);
  await run({ op: "tick" });
  assert.equal(state.queue.running, false);
  assert.equal(state.queue.items.length, 1);
  const task = state.queue.items[0];
  Object.assign(task, {
    managed: true,
    phase: "waiting",
    documentId: "same",
    started: now,
  });
  chrome.tabs.get = async () => ({ frozen: true });
  await run({ op: "resume" });
  assert.equal(state.queue.items[0].frozenAt, now);
  now += 600000;
  chrome.tabs.get = async () => ({ frozen: false });
  chrome.tabs.sendMessage = async (_, m) =>
    m === "status" ? { active: true, documentId: "same" } : { waiting: true };
  await run({ op: "tick" });
  assert.equal(state.queue.items[0].started, now);
  assert.equal(state.queue.running, true);
  console.log("Passed platform isolation and frozen time accounting.");
  console.log("Passed platform concurrency, spacing, cadence and timeout.");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
