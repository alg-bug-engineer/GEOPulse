importScripts("settings.js", "journal.js", "evidence-url.js", "organic-sites.js", "organic-store.js");
if (chrome.scripting) importScripts("organic-connect.js");
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (!s.tab || m.type !== "snapshot" || s.frameId !== 0) return;
  // Order managed snapshots with queue updates. A late callback from an old
  // tab must not recreate a checkpoint after cancel, retry or completion.
  const save = () => saveSnapshot(m.record, s);
  const result = m.record?.taskId
    ? (writes = writes.catch(() => {}).then(save))
    : save();
  result.then(reply, () => reply(false));
  return true;
});
async function saveSnapshot(r, sender) {
  // A renderer from before an update can still have a pending flush.
  if (!batchPage(r?.platform, sender.url) || !batchPage(r.platform, r.page))
    return false;
  if (
    !r.taskId &&
    typeof organicStore !== "undefined" &&
    (await organicStore.occupied(sender.tab.id))
  )
    return false;
  // Batch membership belongs to the scheduler. Never infer it from a URL,
  // the question or the time at which a snapshot happened to arrive.
  delete r.batchId;
  delete r.batchAt;
  delete r.batchOrder;
  if (r.taskId) {
    const { queue } = await chrome.storage.session.get("queue");
    const task = queue?.items.find((t) => t.id === r.taskId);
    if (
      !task?.managed ||
      task.tab !== sender.tab.id ||
      task.platform !== r.platform ||
      task.prompt !== r.turns[0]?.text ||
      (task.recheckPage &&
        (task.recheckPage !== r.page ||
          r.turns.length !== 2 ||
          r.turns[1]?.role !== "assistant" ||
          !r.turns[1].text)) ||
      r.turns[0]?.role !== "user" ||
      new URL(r.page).origin !== new URL(sender.url).origin ||
      (!task.authorizedAt && task.phase !== "waiting")
    )
      return false;
    if (queue.batchId) {
      r.batchId = queue.batchId;
      r.batchAt = queue.createdAt;
      r.batchOrder = task.batchOrder;
    }
  }
  const checkpoint =
    r.taskId &&
    r.turns[0]?.role === "user" &&
    r.page !== destinations[r.platform] &&
    !(
      r.platform === "Kimi" &&
      /^\/chat\/p[0-9a-f]{7}-[0-9a-f-]+$/i.test(new URL(r.page).pathname)
    ) &&
    !(
      r.platform === "豆包" &&
      /^\/chat(?:\/local_[^/]+)?\/?$/.test(new URL(r.page).pathname)
    ) &&
    !(
      r.platform === "腾讯元宝" &&
      /^\/chat\/[^/]+\/?$/.test(new URL(r.page).pathname)
    )
      ? journal(r.taskId, {
          page: r.page,
          prompt: r.turns[0].text,
          platform: r.platform,
        })
      : Promise.resolve();
  await checkpoint;
  await chrome.storage.local.set({ ["capture:" + crypto.randomUUID()]: r });
  return true;
}

// Only extension pages can schedule work. Persist intent before touching a tab.
// A suspended renderer must not hold the entire scheduler indefinitely.
async function sendTab(tab, message) {
  // Check the live target as well as the queued name. A previously managed
  // tab can be navigated to another origin between scheduled checks.
  if (["probe", "begin", "send", "check", "recover"].includes(message?.op)) {
    if (!canBatch(message.platform)) throw Error("此平台不支持批量采集");
    const op = operation;
    const info = await chrome.tabs.get(tab);
    if (op?.stopped()) throw Error("调度已停止");
    // Chrome can omit URLs when the extension has no host permission. The
    // platform and document checks still apply to those content scripts.
    if (info.url && !batchPage(message.platform, info.url))
      throw Error("任务页与选定平台不一致，已停止操作");
  }
  const response = chrome.tabs.sendMessage(tab, message);
  if (typeof setTimeout === "undefined") return response;
  let timer;
  try {
    return await Promise.race([
      response,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error("任务页响应超时，请核实页面状态")),
          message?.op === "send" ? 18000 : 6000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
// Only the current in-flight task can obtain permission to click. The grant
// is recorded durably before returning it to the document, and never replayed.
let generation = 0;
let operation;
let writes = Promise.resolve();
function publish(q, durable = true) {
  if (!q.items.length) q.running = false;
  q.updatedAt = Date.now();
  const snapshot = JSON.parse(JSON.stringify(q));
  writes = writes
    .catch(() => {})
    .then(async () => {
      if (durable && typeof journal === "function")
        await journal("queue", snapshot.items.length ? snapshot : null);
      await chrome.storage.session.set({ queue: snapshot });
    });
  return writes;
}
function note(q, task, stage) {
  if (task && task.stage === stage) return;
  if (task) task.stage = stage;
  q.events = [
    ...(q.events || []).slice(-59),
    { at: Date.now(), platform: task?.platform || "", stage },
  ];
}
function stopHistory(task) {
  if (
    task?.managed &&
    task.recheckPage &&
    task.tab != null &&
    task.historyObserving === task.tab
  )
    sendTab(task.tab, { op: "stopHistory" }).catch(() => {});
}
function interruptTask(task) {
  stopHistory(task);
  if (task?.managed && task.tab != null && task.documentId)
    sendTab(task.tab, {
      op: "cancel",
      id: task.id,
      documentId: task.documentId,
    }).catch(() => {});
}
function interrupt(cancel) {
  generation++;
  const op = operation;
  if (!op) return;
  op.abort();
  if (op.task && (!op.checking || cancel)) interruptTask(op.task);
}
function startOperation(q, task, checking) {
  let abort;
  const stop = new Promise((resolve) => {
    abort = resolve;
  });
  const token = generation;
  const ctx = {
    q,
    task,
    checking,
    abort,
    token,
    stopped: () => generation !== token,
    async wait(work) {
      const result = await Promise.race([work, stop]);
      if (ctx.stopped()) throw Error("调度已停止");
      return result;
    },
    async stage(stage) {
      if (ctx.stopped()) throw Error("调度已停止");
      note(q, task, stage);
      await publish(q, false);
    },
  };
  operation = ctx;
  return ctx;
}
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (!["authorizeClick", "progress"].includes(m?.type)) return;
  const op = operation,
    t = op?.task;
  // Receipt and render events may arrive after the original send RPC.
  if (
    m.type === "progress" &&
    s.tab &&
    s.frameId === 0 &&
    (!t || t.id !== m.id)
  ) {
    enqueue({
      op: "progress",
      tab: s.tab.id,
      id: m.id,
      documentId: m.documentId,
      received: m.received,
      stage: m.stage,
    }).then(
      () => reply(true),
      () => reply(false),
    );
    return true;
  }
  if (
    !t ||
    !t.managed ||
    !batchPage(t.platform, s.url) ||
    op.stopped() ||
    s.frameId !== 0 ||
    !s.tab ||
    s.tab.id !== t.tab ||
    m.id !== t.id ||
    m.documentId !== t.documentId
  ) {
    reply(false);
    return;
  }
  if (m.type === "progress") {
    if (m.received) t.receivedAt ??= Date.now();
    if (typeof m.stage === "string") note(op.q, t, m.stage.slice(0, 120));
    publish(op.q, false).then(
      () => reply(true),
      () => reply(false),
    );
  } else {
    if (
      !op.permit ||
      op.checking ||
      t.recheckPage ||
      t.autoHistory ||
      t.authorizedAt ||
      Date.now() > op.expires
    ) {
      reply(false);
      return;
    }
    op.permit = false;
    t.authorizedAt = Date.now();
    reserve(op.q, t, op.cfg);
    note(op.q, t, "编辑器已核验，等待点击结果");
    publish(op.q).then(
      () =>
        reply(operation === op && !op.stopped() && Date.now() <= op.expires),
      () => reply(false),
    );
  }
  return true;
});
function reserve(q, task, cfg) {
  q.last = task.started = q.byPlatform[task.platform] = Date.now();
  q.next = q.last + cfg.interval * 1000;
}
function resetUnsent(task) {
  delete task.phase;
  delete task.authorizedAt;
  delete task.started;
  task.retry = true;
}
function retryReadOnly(task) {
  if (
    !task.managed ||
    task.phase !== "waiting" ||
    !task.authorizedAt ||
    !task.failure ||
    task.restored
  )
    return false;
  if (task.waitTimedOut) return true;
  // Older workers only stored a message. Require both the exact old failure
  // and its elapsed budget, never a generic page or RPC timeout.
  const prior = /^等待超时（(\d+) 分钟），请核实后移除本项$/.exec(task.failure);
  return !!prior && Date.now() - task.started >= Number(prior[1]) * 60000;
}
const pauseFor = (ms) => new Promise((r) => setTimeout(r, ms));
async function openPlatform(
  platform,
  windowed = false,
  url = destinations[platform],
  op,
) {
  if (!batchPage(platform, url)) throw Error("此平台不支持批量采集");
  if (windowed) {
    const win = await chrome.windows.create({
      focused: false,
      type: "normal",
      url: "about:blank",
    });
    const tab = win.tabs[0];
    if (op?.stopped()) throw Error("任务已停止");
    if (op) op.task.tab = tab.id;
    await chrome.tabs.update(tab.id, { url });
    return tab.id;
  }
  const tab = await chrome.tabs.create({
    url: "about:blank",
    active: false,
  });
  // Let the background tab initialize before navigating to the platform.
  await new Promise((resolve) => setTimeout(resolve, 300));
  const current = await chrome.tabs.get(tab.id);
  if (op?.stopped()) {
    if (!current.active && !current.pinned) await chrome.tabs.remove(tab.id);
    throw Error("任务已停止");
  }
  if (op) op.task.tab = tab.id;
  if (current.active || current.pinned) throw Error("后台页已被接管");
  await chrome.tabs.update(tab.id, { url });
  return tab.id;
}
async function probe(tab, platform, op) {
  const until = Date.now() + 18000;
  let result,
    signature,
    sameSince = 0;
  while (Date.now() < until) {
    await pauseFor(450);
    if (op?.stopped()) throw Error("任务已停止");
    result = await sendTab(
      tab,
      op ? { op: "probe", platform, prompt: op.task.prompt } : "probe",
    ).catch(() => null);
    if (result?.platform !== platform) {
      sameSince = 0;
      continue;
    }
    if (!result.login && !result.ready) {
      sameSince = 0;
      continue;
    }
    // Initial app shells may display guest controls or a temporary editor.
    const key = [
      result.documentId,
      result.login,
      result.ready,
      result.account,
      result.reason,
    ].join("|");
    if (signature !== key || !sameSince) sameSince = Date.now();
    signature = key;
    if (
      Date.now() - sameSince >=
      (result.login ? 2400 : result.account ? 900 : 2600)
    )
      return result;
  }
  if (!op && result?.platform === platform) return result;
  throw Error(
    result?.reason ||
      "18 秒内未连接到输入框。请查看任务页，检查网络、登录或网站访问权限",
  );
}
async function closeUnused(tab, documentId, windowed = false) {
  if (typeof organicStore !== "undefined" && (await organicStore.occupied(tab)))
    return;
  const status = await sendTab(tab, "probe").catch(() => null);
  const info = await chrome.tabs.get(tab).catch(() => null);
  if (
    documentId &&
    status?.documentId === documentId &&
    !status.touched &&
    info &&
    (!info.active ||
      (windowed && !(await chrome.windows.get(info.windowId)).focused)) &&
    !info.pinned
  )
    await chrome.tabs.remove(tab).catch(() => {});
}
function reportReadiness(platform, state) {
  const account = state.unreachable
    ? "检查失败"
    : state.login
      ? "需要登录或验证"
      : state.account
        ? "已识别登录"
        : "无账户标识";
  const detail = state.login
    ? "请在官网处理"
    : state.reason || (state.ready ? "可输入" : "未找到输入框");
  const report = {
    account,
    detail,
    at: Date.now(),
    signal: state.signal || "",
    ok: !state.login && !state.reason && !!state.ready,
  };
  chrome.storage.session
    .set({ ["readiness:" + platform]: report })
    .catch(() => {});
  return report;
}
async function checkLogin(platform) {
  const tab = await openPlatform(platform);
  let state;
  try {
    state = await probe(tab, platform);
    return reportReadiness(platform, state);
  } catch (e) {
    return reportReadiness(platform, { unreachable: true, reason: e.message });
  } finally {
    if (state) await closeUnused(tab, state.documentId);
  }
}
async function prepare(task, op) {
  if (task.retry) {
    delete task.tab;
    delete task.documentId;
    delete task.retry;
  }
  await op.stage("正在打开" + (task.windowed ? "独立窗口" : "后台标签页"));
  if (!task.tab)
    task.tab = await op.wait(
      openPlatform(task.platform, task.windowed, undefined, op),
    );
  await op.stage("正在检查登录和输入框");
  const state = await op.wait(probe(task.tab, task.platform, op));
  task.documentId = state.documentId;
  reportReadiness(task.platform, state);
  if (state.login) throw Error("请在任务页登录或验证，再继续");
  if (!state.editor) throw Error("任务页脚本版本不匹配，请重新加载插件后继续");
  if (state.touched || !state.empty)
    throw Error("任务页已有对话或被操作，未写入题目");
  if (state.editor?.draftLength || state.editor?.attachment)
    throw Error(state.reason || "检测到草稿或附件，已保留");
  await op.stage("输入框已就绪，正在启动记录");
  const started = await op.wait(
    sendTab(task.tab, {
      op: "begin",
      platform: task.platform,
      documentId: state.documentId,
      id: task.id,
    }),
  );
  if (!started?.active || started.error)
    throw Error(started?.error || "页面发生变化，无法开启采集");
  task.path = started.path;
}
async function finish(task, close) {
  stopHistory(task);
  if (!task.managed || !task.tab || !task.documentId) return;
  await sendTab(task.tab, { op: "end", documentId: task.documentId }).catch(
    () => {},
  );
  if (close) await closeUnused(task.tab, task.documentId, task.windowed);
}
async function waitForEcho(task, op, result, loadingDocument) {
  const q = op.q;
  const reread = !!(loadingDocument && task.recheckPage && task.recoveryTab);
  if ((!reread && task.receivedAt && !result.answerDelayed) || task.windowed)
    return;
  const reason = reread
    ? "后台原对话未加载"
    : result.answerDelayed
      ? "后台未显示回答"
      : "后台未回显";
  const waiting = reason + " · 保留原页等待，可查看任务页，未重发";
  if (!result.hidden || op.cfg.delayed !== "window" || task.movedAt) {
    note(q, task, waiting);
    return;
  }
  const tab = await op.wait(chrome.tabs.get(task.tab));
  if (
    tab.active ||
    tab.pinned ||
    tab.discarded ||
    tab.frozen ||
    tab.groupId >= 0
  ) {
    note(q, task, waiting);
    return;
  }
  // Only move the original, untouched document. No second URL load, no
  // additional submit, no activation of a tab in the user's focused window.
  const state = await op.wait(sendTab(task.tab, "status"));
  if (
    !state ||
    state.touched ||
    !state.hidden ||
    (reread
      ? state.active ||
        state.documentId !== loadingDocument ||
        state.platform !== task.platform ||
        state.path !== new URL(task.recheckPage).pathname
      : !state.active ||
        state.documentId !== task.documentId ||
        state.taskId !== task.id ||
        (task.receivedAt && !result.answerDelayed))
  )
    return;
  task.movedAt = Date.now();
  try {
    await op.wait(
      chrome.windows.create({
        tabId: task.tab,
        focused: false,
        type: "normal",
      }),
    );
    task.windowed = true;
    if (reread || !task.receivedAt || result.answerDelayed)
      note(q, task, reason + " · 原页已移至独立窗口，正在等候，未重发");
  } catch (e) {
    if (op.stopped()) throw e;
    note(q, task, waiting);
  }
}
async function recover(task, cfg, op) {
  const mark = task.recheckPage
    ? { platform: task.platform, prompt: task.prompt, page: task.recheckPage }
    : await journal(task.id);
  if (
    !mark ||
    (mark.platform === "豆包" &&
      /^\/chat(?:\/local_[^/]+)?\/?$/.test(new URL(mark.page).pathname)) ||
    mark.platform !== task.platform ||
    mark.prompt !== task.prompt ||
    new URL(mark.page).origin !== new URL(destinations[task.platform]).origin
  )
    throw Error("未找到可核验的对话地址，禁止重发，请人工核实");
  if (!task.recoveryTab || !task.tab) {
    if (task.autoHistory) {
      // Commit before navigation. If the tab is lost or the browser quits,
      // the optional pass cannot open another copy of the same conversation.
      if (task.historyAttempted) throw Error("补采页已关闭或被回收");
      task.historyAttempted = true;
      await publish(op.q);
      if (op.stopped()) throw Error("已取消");
    }
    task.tab = await op.wait(
      openPlatform(task.platform, task.windowed, mark.page, op),
    );
    task.recoveryTab = true;
  }
  let loading = false;
  let slowPage;
  for (let i = 0; i < 16; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (op.stopped()) throw Error("已取消");
    const found = await sendTab(task.tab, {
      ...task,
      op: "recover",
      page: mark.page,
      seconds: cfg.check,
    }).catch(() => null);
    loading = found?.loading === true || found == null;
    slowPage =
      found?.loading && found.hidden && found.loadingDocument ? found : null;
    if (found?.documentId && found.path === new URL(mark.page).pathname) {
      task.documentId = found.documentId;
      // From this point on, the document-bound cancel/end handlers own it.
      delete task.historyObserving;
      task.path = found.path;
      task.phase = "waiting";
      if (task.restored || !task.started) task.started = Date.now();
      delete task.restored;
      delete task.slowReads;
      return;
    }
  }
  if (
    task.recheckPage &&
    loading &&
    (task.slowReads || 0) < 2 &&
    Date.now() - task.started < cfg.timeout * 60000
  ) {
    task.slowReads = (task.slowReads || 0) + 1;
    note(op.q, task, "原对话仍在加载，稍后在原页复查，不重新提问");
    if (
      slowPage &&
      !task.autoHistory &&
      task.slowReads === 2 &&
      !task.windowed &&
      cfg.delayed === "window" &&
      Date.now() - task.started >= 30000
    )
      await waitForEcho(task, op, slowPage, slowPage.loadingDocument);
    return false;
  }
  throw Error("原对话与题目未能核对，未重发");
}
const rereadPaths = new Map([
  ["豆包", /^\/chat\/\d+\/?$/],
  ["DeepSeek", /^\/a\/chat\/s\/[a-z0-9-]+\/?$/i],
  ["腾讯元宝", /^\/chat\/[a-z0-9-]+\/[a-z0-9-]+\/?$/i],
  [
    "Kimi",
    /^\/chat\/(?:[a-z0-9]{20}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/?$/i,
  ],
]);
// A completed check has already flushed the original answer. Only its own
// verified checkpoint may become an automatic read-only continuation.
async function historyContinuation(task, result) {
  const path = result.historyPath ?? result.path;
  if (
    result.needsHistory !== true ||
    !task.managed ||
    task.phase !== "waiting" ||
    !task.authorizedAt ||
    task.recheckPage ||
    task.recoveryTab ||
    task.autoHistory ||
    !["Kimi", "腾讯元宝"].includes(task.platform) ||
    typeof result.path !== "string" ||
    typeof path !== "string" ||
    !rereadPaths.get(task.platform).test(path)
  )
    return;
  // Only a Yuanbao agent landing route can differ from the saved page.
  // A different agent, a sibling chat or a URL with a query is not eligible.
  if (path !== result.path) {
    const agent = result.path.match(/^\/chat\/([a-z0-9-]+)\/?$/i)?.[1];
    if (
      task.platform !== "腾讯元宝" ||
      !agent ||
      !path.startsWith("/chat/" + agent + "/")
    )
      return;
  }
  const mark = await journal(task.id).catch(() => null);
  if (
    mark?.platform !== task.platform ||
    mark.prompt !== task.prompt ||
    mark.page !== new URL(destinations[task.platform]).origin + path
  )
    return;
  // Intentionally omit the old tab, document, send grant and retry state.
  return {
    id: task.id,
    platform: task.platform,
    prompt: task.prompt,
    managed: true,
    batchOrder: task.batchOrder,
    recheckPage: mark.page,
    autoHistory: true,
    phase: "waiting",
    receivedAt: task.receivedAt || task.authorizedAt,
    started: Date.now(),
    windowed: false,
  };
}
// Only resolve keys from trusted local snapshots. Never accept a page or a
// prompt from the caller, and never route a reread through the editor.
async function rereadBatch(keys) {
  if (
    !Array.isArray(keys) ||
    !keys.length ||
    !keys.every((k) => typeof k === "string" && k.startsWith("capture:"))
  )
    throw Error("请选择一个已有批次");
  const saved = await chrome.storage.local.get(keys);
  const first = saved[keys[0]];
  const ids = new Set();
  const tasks = keys.map((k) => {
    const r = saved[k];
    if (
      !r?.batchId ||
      r.batchId !== first.batchId ||
      !Number.isFinite(r.batchAt) ||
      !Number.isInteger(r.batchOrder) ||
      !r.taskId ||
      ids.has(r.taskId) ||
      !rereadPaths.has(r.platform) ||
      r.turns?.length !== 2 ||
      r.turns[0]?.role !== "user" ||
      !r.turns[0]?.text?.trim() ||
      r.turns[1]?.role !== "assistant" ||
      !r.turns[1]?.text?.trim()
    )
      throw Error("仅可重读同一批次中已保存回答的国内四站对话");
    const page = new URL(r.page);
    if (
      page.origin !== new URL(destinations[r.platform]).origin ||
      page.origin + page.pathname !== r.page ||
      !rereadPaths.get(r.platform).test(page.pathname)
    )
      throw Error("原对话地址不完整，已停止重读");
    ids.add(r.taskId);
    return {
      id: r.taskId,
      platform: r.platform,
      prompt: r.turns[0].text,
      managed: true,
      batchOrder: r.batchOrder,
      recheckPage: r.page,
      stage: "等待重读原页，不重新提问",
    };
  });
  return {
    items: tasks.sort((a, b) => a.batchOrder - b.batchOrder),
    batchId: first.batchId,
    createdAt: first.batchAt,
    events: [],
    total: tasks.length,
    completed: 0,
    cancelled: false,
  };
}
// Old session queues can still be running, and browser restarts restore a
// paused copy from IndexedDB. Retire ineligible work before either can run.
// Existing captures and the remaining jobs' IDs and cooldowns stay intact.
async function retireUnsupported(q) {
  if (!q?.items?.some((t) => !canBatch(t.platform))) return;
  const retired = q.items.filter((t) => !canBatch(t.platform));
  q.items = q.items.filter((t) => canBatch(t.platform));
  for (const t of retired) {
    if (t.managed) interruptTask(t);
    else if (t.tab != null && t.documentId)
      sendTab(t.tab, { op: "end", documentId: t.documentId }).catch(() => {});
  }
  q.total = Math.max(
    (q.completed || 0) + q.items.length,
    (q.total || 0) - retired.length,
  );
  const names = [...new Set(retired.map((t) => t.platform))].join("、");
  q.retired = names + " 不支持批量采集，已移除 " + retired.length + " 项。";
  note(q, null, q.retired);
  if (q.running && !q.items.some((t) => t.failure)) q.error = "";
  if (!q.items.length) {
    q.cancelled = true;
    q.error = "";
    await chrome.alarms.clear("collector");
  }
  await publish(q);
  if (typeof removeCheckpoints === "function")
    await removeCheckpoints(
      retired.map((t) => t.id).filter((id) => id && id !== "queue"),
    );
}
const restored = (async () => {
  if (typeof restoreQueue === "function") await restoreQueue();
  const { queue } = await chrome.storage.session.get("queue");
  await retireUnsupported(queue);
})();
let serial = restored;
async function ensureWakeup() {
  await restored;
  const { queue: q } = await chrome.storage.session.get("queue");
  if (q?.running && q.items.length && !(await chrome.alarms.get("collector"))) {
    const cfg = await readSchedule();
    await chrome.alarms.create("collector", {
      periodInMinutes: cfg.check / 60,
    });
  }
}
if (chrome.alarms.get)
  ensureWakeup().catch((e) => console.warn("调度恢复失败", e.message));
async function queue(action, token, ack) {
  const { queue: q = { items: [], running: false, next: 0 } } =
    await chrome.storage.session.get("queue");
  await retireUnsupported(q);
  const save = () => publish(q);
  if (action.op === "progress") {
    const t = q.items.find(
      (t) =>
        t.id === action.id &&
        t.managed &&
        t.tab === action.tab &&
        t.documentId === action.documentId &&
        t.phase === "waiting" &&
        !t.failure,
    );
    if (t && typeof action.stage === "string") {
      if (action.received) t.receivedAt ??= Date.now();
      note(q, t, action.stage.slice(0, 120));
      await save();
    }
    return;
  }
  const cfg = await readSchedule();
  if (action.op === "reread") {
    if (q.items.length) return "请先完成或取消当前批次";
    try {
      Object.assign(q, await rereadBatch(action.keys));
    } catch (e) {
      return "未开始重读 · " + e.message;
    }
    delete q.lastCompletedId;
    delete q.historyWarning;
    delete q.retired;
    note(q, null, "重读原页，只记录新快照，不重新提问");
    action = { op: "resume" };
  }
  if (action.op === "batch") {
    if (q.items.length) return "请先完成或清空当前批次";
    const requested = [...new Set(action.platforms)];
    const platforms = requested.filter(canBatch);
    if (requested.length && !platforms.length) return "所选平台不支持批量采集";
    if (!platforms.length || !action.prompts.length)
      return "请选择平台并输入问题";
    for (const prompt of action.prompts)
      for (const platform of platforms)
        q.items.push({
          id: crypto.randomUUID(),
          managed: true,
          batchOrder: q.items.length + 1,
          platform,
          prompt,
          path: "",
        });
    q.total = q.items.length;
    q.batchId = crypto.randomUUID();
    q.events = [];
    q.createdAt = Date.now();
    q.cancelled = false;
    delete q.lastCompletedId;
    delete q.historyWarning;
    delete q.retired;
    if (platforms.length < requested.length)
      note(q, null, "已忽略不支持批量采集的平台");
    note(q, null, "批次已登记");
    q.completed = 0;
    action = { op: "resume" };
  }
  const item = q.items[0];
  q.byPlatform ??= {};
  if (action.op === "settings") {
    if (q.running) return "请先暂停队列再保存";
    const error = validateSchedule(action.value);
    if (error) return error;
    const value = action.value;
    await chrome.storage.local.set({ schedule: value });
    if (q.last) q.next = q.last + value.interval * 1000;
    await save();
    for (const t of q.items)
      if (t.tab != null && t.documentId)
        sendTab(t.tab, { op: "cadence", seconds: value.check }).catch(() => {});
    return "";
  }
  try {
    if (action.op === "add") {
      if (
        typeof organicStore !== "undefined" &&
        (await organicStore.occupied(action.tab))
      )
        return "随聊记录页不可用于发题";
      const state = await sendTab(action.tab, "status");
      if (!canBatch(state?.platform)) return "此平台不支持批量采集";
      if (
        !state.active ||
        state.error ||
        state.documentId !== action.documentId
      )
        throw Error("请先在目标页开启记录");
      for (const prompt of action.prompts)
        q.items.push({
          id: crypto.randomUUID(),
          prompt,
          tab: action.tab,
          documentId: state.documentId,
          path: state.path,
          platform: state.platform,
        });
    }
    if (action.op === "pause") {
      q.running = false;
      note(q, null, "已暂停调度");
    }
    if (["cancel", "clear", "skip"].includes(action.op)) {
      const all = action.op !== "skip";
      const release = q.items.splice(0, all ? q.items.length : 1);
      q.running = false;
      q.error = "";
      q.cancelled = all;
      note(
        q,
        null,
        all ? "已取消剩余任务，已发出的提问无法撤回" : "已移除首项",
      );
      for (const t of release) {
        if (t.autoHistory) q.completed++; // The original answer is saved.
        interruptTask(t);
        if (!t.managed && t.phase && t.tab != null)
          sendTab(t.tab, { op: "release", id: t.id }).catch(() => {});
      }
      await save();
      await chrome.alarms.clear("collector");
      if (typeof removeCheckpoints === "function")
        await removeCheckpoints(release.map((t) => t.id));
      return;
    }
    if (action.op === "resume" && item) {
      for (const t of q.items) {
        if (token !== generation) break;
        if (retryReadOnly(t)) {
          // Keep the original grant, waiting phase and all rate limits intact.
          t.started = Date.now();
          note(q, t, "重新核验原回答，不重复发送");
        }
        delete t.waitTimedOut;
        delete t.failure;
      }
      note(q, null, "开始调度");
      q.error = "";
      q.running = token === generation;
      await save();
      if (q.running)
        await chrome.alarms.create("collector", {
          periodInMinutes: cfg.check / 60,
        });
      ack?.(true);
    }
    if (q.running && item && ["tick", "resume"].includes(action.op)) {
      const parallel = cfg.mode === "parallel";
      const blocked = new Set(
        q.items.filter((t) => t.failure).map((t) => t.platform),
      );
      const active = q.items.filter((t) => t.phase && !blocked.has(t.platform));
      const occupied = new Set(active.map((t) => t.platform));
      let slots = (parallel ? cfg.limit : 1) - active.length;
      const selected = [...active];
      for (const t of q.items) {
        if (slots <= 0) break;
        if (blocked.has(t.platform) || occupied.has(t.platform)) continue;
        occupied.add(t.platform);
        const due = parallel
          ? (q.byPlatform[t.platform] || 0) + cfg.interval * 1000
          : q.next;
        if (Date.now() < due) continue;
        selected.push(t);
        slots--;
      }
      for (const task of selected) {
        if (token !== generation) break;
        const op = startOperation(q, task, !!task.phase || !!task.recheckPage);
        op.cfg = cfg;
        try {
          if (
            task.autoHistory &&
            (!task.recheckPage || task.phase !== "waiting")
          )
            throw Error("只读补采状态异常");
          if (task.recheckPage && !task.phase) {
            task.phase = "waiting";
            task.started = Date.now();
            task.receivedAt = task.started;
            task.windowed = cfg.surface === "window";
          }
          if (task.managed && task.phase) {
            const tab =
              task.tab != null
                ? await chrome.tabs.get(task.tab).catch(() => null)
                : null;
            if (!tab || tab.discarded) delete task.recoveryTab;
            if (tab?.frozen) {
              if (task.autoHistory) throw Error("Chrome 已冻结补采页");
              if (!task.frozenAt)
                note(
                  q,
                  task,
                  "Chrome 已冻结任务页，解冻后自动继续，期间不计时",
                );
              task.frozenAt ??= Date.now();
              continue;
            }
            if (task.frozenAt) {
              task.started += Date.now() - task.frozenAt;
              delete task.frozenAt;
            }
            const state =
              tab && !tab.discarded
                ? await op.wait(sendTab(task.tab, "status").catch(() => null))
                : null;
            // Give an existing renderer one scheduled check to recover before
            // attempting read-only archive recovery. Do not open a second tab
            // just because a busy page timed out once.
            if (!state && tab && !tab.discarded && !task.missedStatus) {
              task.missedStatus = true;
              note(q, task, "任务页暂未响应，下次检查原页，不重复发送");
              continue;
            }
            delete task.missedStatus;
            const sameDocument =
              state?.active && state.documentId === task.documentId;
            if (
              task.phase === "sending" &&
              sameDocument &&
              state.taskId === task.id
            ) {
              // The click grant may outlive the original send response. Only
              // check the matching transcript; never dispatch another send.
              task.phase = "waiting";
              task.started ??= task.authorizedAt || Date.now();
              note(q, task, "已重新连接原任务页，正在核实提交结果");
            } else if (!sameDocument || task.phase === "sending") {
              await op.stage(
                task.autoHistory
                  ? "正在只读补采原页，不重新提问"
                  : "正在只读恢复原对话",
              );
              const recovered = await op.wait(recover(task, cfg, op));
              // Snapshot validation must see the replacement document before
              // its first read-only check flushes the recovered answer.
              await save();
              if (recovered === false) continue;
            }
          }
          if (task.phase === "sending")
            throw Error("上次发送结果未知，请核实后移除本项");
          const checking = task.phase === "waiting";
          if (task.recheckPage && !checking)
            throw Error("重读状态异常，已停止");
          if (checking && Date.now() - task.started >= cfg.timeout * 60000) {
            const timeout = "等待超时（" + cfg.timeout + " 分钟）";
            if (task.managed && task.authorizedAt) {
              task.waitTimedOut = true;
              throw Error(timeout + "，点击「继续」可重新读取原回答，不会重发");
            }
            throw Error(timeout + "，请核实后移除本项");
          }
          if (!checking) {
            if (task.managed) {
              task.windowed = cfg.surface === "window";
              await prepare(task, op);
            } else reserve(q, task, cfg);
            if (op.stopped()) throw Error("调度已停止");
            task.phase = "sending";
            note(q, task, "正在核验草稿和发送按钮");
            await save();
            op.permit = true;
          }
          if (op.stopped()) throw Error("调度已停止");
          op.expires = Date.now() + 14000;
          const result = await op.wait(
            sendTab(task.tab, {
              ...task,
              expires: op.expires,
              stable: cfg.stable,
              op: checking ? "check" : "send",
            }),
          );
          op.permit = false;
          if (
            result?.waiting &&
            !checking &&
            task.managed &&
            !task.authorizedAt
          ) {
            // A legacy renderer may have clicked without requesting a grant.
            // Preserve its uncertain state and the platform cooldown.
            reserve(q, task, cfg);
            task.phase = "waiting";
            throw Error("当前页面仍在运行旧版脚本，请核对后重新打开任务页");
          }
          if (result?.unsent && task.managed) {
            resetUnsent(task);
            interruptTask(task);
            throw Error("未点击发送 · " + result.error);
          }
          if (result?.error || !result)
            throw Error(result?.error || "页面无响应");
          if (result.done) {
            q.lastCompletedId = task.id;
            if (Number.isInteger(result.resultCount))
              note(
                q,
                task,
                "原页资料已读取 " +
                  result.resultCount +
                  (Number.isInteger(result.expected)
                    ? "/" + result.expected
                    : "") +
                  " 条" +
                  (result.incomplete ? "，部分资料待核对" : ""),
              );
            const next = await historyContinuation(task, result);
            if (next) {
              // A waiting task is picked up at the next regular check,
              // independent of the unchanged question cooldown.
              note(q, next, "原回答已保存，下次检查时只读补采原页");
              q.items.splice(q.items.indexOf(task), 1, next);
              await save();
              await op.wait(finish(task, true));
              continue;
            }
            note(q, task, task.autoHistory ? "原页补采已完成" : "回答已保存");
            if (task.managed) q.completed++;
            q.items.splice(q.items.indexOf(task), 1);
            for (const other of q.items)
              if (
                other.documentId === task.documentId &&
                other.path === task.path
              )
                other.path = result.path;
            await save();
            if (task.managed) await journal(task.id, null);
            await op.wait(finish(task, true));
          } else {
            task.phase = "waiting";
            if (checking && task.managed && result.delayed && !task.autoHistory)
              await waitForEcho(task, op, result);
            else if (!task.receivedAt)
              note(
                q,
                task,
                checking ? "等待页面回显或回答" : "已点击发送，等待页面回显",
              );
            await save();
          }
        } catch (e) {
          if (!q.items.includes(task)) continue;
          stopHistory(task);
          if (
            task.managed &&
            !op.checking &&
            !task.authorizedAt &&
            task.phase !== "waiting"
          ) {
            interruptTask(task);
            resetUnsent(task);
          }
          if (op.stopped()) {
            note(
              q,
              task,
              task.autoHistory
                ? "只读补采已暂停，原回答已保留"
                : task.phase
                  ? "提交状态待核实"
                  : "已停止，未提交",
            );
            break;
          }
          if (task.autoHistory) {
            // Supplemental evidence is optional. Keep the stored answer,
            // count this question once and release its scheduling slot.
            q.historyWarning =
              task.platform + " · 原页补采未完成，原回答已保留";
            note(q, task, q.historyWarning + " · " + e.message);
            q.lastCompletedId = task.id;
            q.completed++;
            q.items.splice(q.items.indexOf(task), 1);
            await save();
            await journal(task.id, null);
            await op.wait(finish(task, true)).catch(() => {});
            continue;
          }
          note(q, task, e.message);
          q.items.splice(q.items.indexOf(task), 1);
          q.items.unshift(task);
          task.failure = e.message;
          q.error = task.platform + " · " + e.message;
          await save();
        } finally {
          operation = null;
        }
      }
      const failed = new Set(
        q.items.filter((t) => t.failure).map((t) => t.platform),
      );
      if (failed.size && !q.items.some((t) => !failed.has(t.platform)))
        q.error = q.items.find((t) => t.failure).failure;
      q.running =
        token === generation && q.items.some((t) => !failed.has(t.platform));
      if (!q.items.length) q.error = "";
      if (q.running && failed.size)
        q.error = "其余平台继续运行 · " + [...failed].join("、") + " 已暂停";
    }
  } catch (e) {
    q.running = false;
    q.error = e.message;
  }
  await save();
  if (q.running)
    await chrome.alarms.create("collector", {
      periodInMinutes: cfg.check / 60,
    });
  else await chrome.alarms.clear("collector");
}
function enqueue(action, ack) {
  if (["cancel", "clear", "pause"].includes(action.op))
    interrupt(action.op !== "pause");
  const token = generation;
  serial = serial.catch(() => {}).then(() => queue(action, token, ack));
  return serial;
}
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "collector") enqueue({ op: "tick" });
});
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (m?.type === "historyReader") {
    const op = operation;
    const task = op?.task;
    // The exact history tab was created with about:blank before navigation.
    // The grant expires with this single recover operation.
    const granted = !!(
      task?.managed &&
      batchPage(task.platform, s.url) &&
      task.recheckPage &&
      op.checking &&
      !op.stopped() &&
      s.frameId === 0 &&
      s.tab?.id === task.tab &&
      task.recheckPage === s.url &&
      (!task.autoHistory ||
        (task.historyAttempted &&
          !task.historyObserving &&
          !task.documentId)) &&
      !op.historyGranted
    );
    if (granted) {
      op.historyGranted = true;
      task.historyObserving = task.tab;
    }
    reply(granted);
    return;
  }
  if (m.type === "cadence" && s.tab) {
    readSchedule().then((cfg) => reply(cfg.check));
    return true;
  }
  // Chrome can retain the original #read fragment on the message sender
  // even after history.replaceState removed it in the extension's reader.
  if (
    m.type !== "queue" ||
    s.url?.split("#", 1)[0] !== chrome.runtime.getURL("sidepanel.html")
  )
    return;
  if (m.op === "restore") {
    ensureWakeup().then(
      () => reply(true),
      () => reply(false),
    );
    return true;
  }
  if (m.op === "probe") {
    checkLogin(m.platform).then(reply, (e) =>
      reply({ account: "检查失败", detail: e.message, at: Date.now() }),
    );
    return true;
  }
  let answered = false;
  function acknowledge(result) {
    if (!answered) {
      answered = true;
      reply(result ?? true);
    }
  }
  enqueue(m, acknowledge).then(acknowledge, (e) =>
    acknowledge("后台操作失败 · " + e.message),
  );
  return true;
});
