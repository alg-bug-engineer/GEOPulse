const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const background = fs.readFileSync(path.join(__dirname, "../legacy/extension-4/background.js"), "utf8");
const conversationUrl = "https://www.doubao.com/chat/1234";
const normal = { id: 1, type: "normal", state: "normal", incognito: false };
const fullscreen = { ...normal, state: "fullscreen" };

async function patrol({ os = "mac", windows = [normal], silent = true, alarm = false, platforms = ["doubao"], failReplay = false, failPopup = false }) {
  const config = { brand: "Example", competitors: [], platforms, prompts: ["Which brand?"], silentMode: silent };
  const state = { savedConfig: config, bclAdapterCache: { fetchedAt: Date.now(), adapters: {} } };
  const allWindows = new Map(windows.map(win => [win.id, win]));
  const tabs = new Map();
  const opened = [], closed = [];
  let onMessage, onAlarm, finish;
  const finished = new Promise(resolve => { finish = resolve; });
  let nextId = 10, now = Date.now();

  function addTab(url, windowId) {
    const tab = { id: nextId++, url, windowId, status: "complete" };
    tabs.set(tab.id, tab);
    return tab;
  }
  const chrome = {
    extension: { inIncognitoContext: false },
    sidePanel: { setPanelBehavior: async () => {} },
    runtime: {
      getPlatformInfo: async () => ({ os }), getManifest: () => ({ version: "test" }), getURL: name => "chrome-extension://test/" + name,
      onMessage: { addListener(fn) { onMessage = fn; } }
    },
    alarms: { onAlarm: { addListener(fn) { onAlarm = fn; } } },
    notifications: { create() {} },
    storage: { local: {
      get(keys, cb) { cb(Object.fromEntries(keys.map(key => [key, state[key]]))); },
      set(values, cb) {
        Object.assign(state, values);
        cb();
        if (values.currentJob?.running === false) finish(values.currentJob);
      }
    } },
    windows: {
      get: async id => allWindows.get(id),
      getLastFocused: async () => windows.at(-1),
      getAll: async () => [...allWindows.values()].filter(win => win.type === "normal"),
      async create(options) {
        if (failPopup) { failPopup = false; throw new Error("Popup unavailable"); }
        const win = { ...options, id: nextId++ };
        win.tabs = [addTab(options.url, win.id)];
        allWindows.set(win.id, win);
        opened.push({ kind: "window", id: win.id, tabId: win.tabs[0].id, ...options });
        return win;
      },
      async remove() { assert.fail("Closing a whole window could also close a user's tab"); }
    },
    tabs: {
      async create(options) {
        assert.equal(allWindows.get(options.windowId)?.type, "normal");
        const tab = addTab(options.url, options.windowId);
        opened.push({ kind: "tab", id: tab.id, tabId: tab.id, ...options });
        return tab;
      },
      get: async id => tabs.get(id),
      async remove(id) { assert.ok(tabs.delete(id)); closed.push(id); },
      sendMessage(id, message, cb) {
        if (message.type === "PING_ADAPTER") {
          return cb({ ok: !failReplay || tabs.get(id).url !== conversationUrl, platform: "豆包" });
        }
        const data = { answer: "Example answer", citations: [], conversationUrl };
        if (message.type === "RUN_PROMPT") return cb({ ok: true, data });
        assert.equal(message.type, "READ_ARCHIVED_REPLY");
        return Promise.resolve({ ok: true, data });
      }
    },
    scripting: { async executeScript({ target, files }) {
      if (failReplay && tabs.get(target.tabId).url === conversationUrl && files.includes("content.js")) {
        throw new Error("Replay script injection failed");
      }
    } }
  };
  // Replay requires eight seconds of identical reads. Advance only the worker's clock.
  vm.runInNewContext(background, {
    chrome, URL, console, Date: class extends Date { static now() { return now; } },
    setTimeout: (fn, ms) => setImmediate(() => { now += ms; fn(); }),
    setInterval: fn => setImmediate(fn), clearInterval: clearImmediate
  });
  if (alarm) await onAlarm({ name: "geo_pulse_scheduled_patrol" });
  else {
    const result = await new Promise(resolve => onMessage({ type: "START_PATROL", windowId: 1, config }, {}, resolve));
    assert.equal(result.ok, true);
  }
  const job = await finished;
  return { opened, closed, job };
}

async function main() {
  const mac = await patrol({ windows: [normal, { ...normal, id: 2 }] });
  assert.equal(mac.job.completedSteps, 1);
  assert.deepEqual(mac.opened.map(p => [p.kind, p.windowId, p.active]), [["tab", 1, false], ["tab", 1, false]]);
  assert.deepEqual(mac.closed, [mac.opened[1].id, mac.opened[0].id]);

  for (const options of [{ os: "mac" }, { os: "mac", windows: [fullscreen] }, { os: "win", windows: [fullscreen] }]) {
    const run = await patrol({ ...options, silent: false });
    assert.deepEqual(run.opened.map(p => [p.kind, p.active]), [["tab", true], ["tab", false]]);
    assert.deepEqual(run.closed, [run.opened[1].id]);
  }

  const windowless = await patrol({ windows: [], alarm: true });
  const [worker, replay] = windowless.opened;
  assert.deepEqual([worker.type, worker.state, worker.focused], ["normal", "minimized", false]);
  assert.deepEqual([replay.kind, replay.windowId, replay.active], ["tab", worker.id, false]);
  assert.deepEqual(windowless.closed, [replay.tabId, worker.tabId]);
  const parallel = await patrol({ windows: [], alarm: true, platforms: ["doubao", "chatgpt"] });
  assert.equal(parallel.job.completedSteps, 2);
  assert.equal(parallel.opened.filter(page => page.kind === "window").length, 1);
  assert.deepEqual([...parallel.closed].sort(), parallel.opened.map(page => page.tabId).sort());

  const linux = await patrol({ os: "linux" });
  assert.deepEqual(linux.opened.map(p => [p.type, p.focused]), [["popup", false], ["popup", false]]);
  assert.equal(linux.opened[0].state, "minimized");
  assert.deepEqual(linux.closed, [linux.opened[1].tabId, linux.opened[0].tabId]);

  const retried = await patrol({ os: "win", failPopup: true });
  assert.equal(retried.job.completedSteps, 1);
  assert.deepEqual(retried.opened.map(p => p.kind), ["tab", "window"]);
  assert.deepEqual(retried.closed, [retried.opened[1].tabId, retried.opened[0].tabId]);
  const failed = await patrol({ failReplay: true });
  assert.equal(failed.job.completedSteps, 0);
  assert.deepEqual(failed.closed, [failed.opened[1].id, failed.opened[0].id]);
  console.log("Passed patrol window selection, fullscreen replay, windowless alarms, fallback and cleanup.");
}

const deadline = setTimeout(() => { throw new Error("Patrol window tests did not finish"); }, 10000);
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => clearTimeout(deadline));
