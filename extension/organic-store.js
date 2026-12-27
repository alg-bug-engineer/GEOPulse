// The worker alone grants write access. Page events and UI messages use
// disjoint routes, and data never joins capture:* or the batch journal.
const organicStore = (() => {
  const ORIGIN = "https://www.doubao.com";
  const SESSION = "organic.tabs";
  const PREFERENCES = "organic.preferences";
  const RESUMES = "organic.resume";
  const route = /^\/chat(?:\/(?:local_[\w-]{1,160}|\d{1,100}))?\/?$/;
  const permanent = /^\/chat\/\d+$/;
  const pathOf = (s) =>
    typeof s === "string" && route.test(s) ? s.replace(/\/$/, "") : "";
  const panel = chrome.runtime.getURL("sidepanel.html");
  const same = (g, m) => g && g.id === m.id && g.epoch === m.epoch;
  const ensure = (condition, reason = "随聊记录已停止或页面已变更", code) => {
    if (!condition) throw Object.assign(Error(reason), { code });
  };
  const grants = async () =>
    (await chrome.storage.session.get(SESSION))[SESSION] || {};
  const resumptions = async () =>
    (await chrome.storage.session.get(RESUMES))[RESUMES] || {};
  async function readPreferences() {
    const p = (await chrome.storage.local.get(PREFERENCES))[PREFERENCES];
    return { enabled: p?.enabled === true, thought: p?.thought === true };
  }
  function patrol(tabId, queue) {
    return (
      operation?.task?.tab === tabId ||
      !!queue?.items.some((t) => t.tab === tabId)
    );
  }
  function checkAvailable(tabId, queue) {
    ensure(
      !patrol(tabId, queue),
      "此标签页正在执行采集任务，随聊不会记录任务内容",
      "patrol",
    );
  }
  let pending = Promise.resolve();
  function exclusive(fn) {
    const next = pending.then(fn);
    pending = next.catch(() => {});
    return next;
  }
  function notify(id, extra = {}) {
    chrome.runtime
      .sendMessage({ type: "organic.changed", id, ...extra })
      .catch(() => {});
  }
  async function setGrant(all, tabId, state) {
    const previous = all[tabId]?.status;
    if (state) all[tabId] = state;
    else delete all[tabId];
    await chrome.storage.session.set({ [SESSION]: all });
    if (state?.status === previous) return;
    const text =
      state?.status === "active" ? "录" : state?.status === "paused" ? "Ⅱ" : "";
    await chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  }
  function publicState(g) {
    if (!g) return null;
    const { id, status, path, mode, thought, savedAt, reason, count, missing } =
      g;
    return {
      id,
      status,
      path,
      mode,
      automatic: !!g.automatic,
      thought,
      savedAt,
      reason,
      count,
      missing,
    };
  }
  function discard(g) {
    chrome.tabs
      .sendMessage(
        g.tabId,
        { type: "organic.discard", id: g.id, epoch: g.epoch },
        { documentId: g.documentId },
      )
      .catch(() => {});
  }
  async function send(tabId, message, documentId) {
    let timer;
    try {
      const result = await Promise.race([
        chrome.tabs.sendMessage(
          tabId,
          message,
          documentId ? { documentId } : { frameId: 0 },
        ),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error("页面未响应，请刷新后重试")),
            9000,
          );
        }),
      ]);
      ensure(result?.ok, result?.error || "请先打开豆包网页版的普通对话");
      return result;
    } finally {
      clearTimeout(timer);
    }
  }
  function checkConflict(all, tabId, path) {
    if (permanent.test(path))
      ensure(
        !Object.values(all).some(
          (g) => g.tabId !== tabId && g.status !== "ended" && g.path === path,
        ),
        "另一标签页正在记录这段对话，请在原标签页继续或关闭原标签页",
        "conflict",
      );
  }
  function validateSender(sender) {
    const page = new URL(sender.url);
    ensure(
      sender.id === chrome.runtime.id &&
        sender.frameId === 0 &&
        sender.tab &&
        sender.documentId &&
        page.origin === ORIGIN &&
        (!sender.documentLifecycle || sender.documentLifecycle === "active"),
    );
  }

  // Keep summary rows small for pagination. Updating one answer writes only
  // its object, a search entry, and one summary/checkpoint, even on long chats.
  let database;
  function open() {
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("collector-organic", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("sessions", { keyPath: "id" }).createIndex(
          "recent",
          "savedAt",
        );
        db.createObjectStore("messages");
        db.createObjectStore("search");
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          database = null;
        };
        db.onclose = () => {
          database = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        database = null;
        reject(request.error);
      };
    });
    return database;
  }
  const resultOf = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  async function transaction(write, fn) {
    const db = await open();
    const tx = db.transaction(
      ["sessions", "messages", "search"],
      write ? "readwrite" : "readonly",
    );
    // Do not acknowledge a write before oncomplete, including quota errors.
    const committed = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || Error("随聊数据保存失败"));
    });
    try {
      const value = await fn(
        tx.objectStore("sessions"),
        tx.objectStore("messages"),
        tx.objectStore("search"),
      );
      await committed;
      return value;
    } catch (error) {
      try {
        tx.abort();
      } catch {}
      await committed.catch(() => {});
      throw error;
    }
  }
  const range = (id) => IDBKeyRange.bound([id], [id, []], false, true);

  function searchable(msg) {
    const parts = [msg.text];
    for (const link of msg.links) {
      parts.push(link.label, link.title, link.url);
      for (const item of link.targets || []) parts.push(item.title, item.url);
    }
    for (const step of msg.steps) {
      if (step.kind !== "search") continue;
      parts.push(step.title, ...(step.queries || []));
      for (const item of step.results || [])
        parts.push(item.url, item.title, item.snippet);
    }
    return parts.join("\n").toLowerCase();
  }
  async function list(m) {
    const query = String(m.query || "")
      .trim()
      .toLowerCase()
      .slice(0, 500);
    const offset =
      Number.isSafeInteger(m.offset) && m.offset > 0 ? m.offset : 0;
    const limit =
      Number.isSafeInteger(m.limit) && m.limit > 0
        ? Math.min(100, m.limit)
        : 20;
    const from = Number.isFinite(m.from) ? m.from : 0;
    const to = Number.isFinite(m.to) ? m.to : Number.MAX_SAFE_INTEGER;
    if (from >= to) return { items: [], total: 0 };
    return transaction(
      false,
      (sessions, _, search) =>
        new Promise((resolve, reject) => {
          const dates = IDBKeyRange.bound(from, to, false, true);
          const cursor = sessions.index("recent").openCursor(dates, "prev");
          const items = [];
          let total = 0;
          cursor.onerror = () => reject(cursor.error);
          cursor.onsuccess = async () => {
            try {
              const row = cursor.result;
              if (!row) return resolve({ items, total });
              const { id, title, path, mode, thought, savedAt, count } =
                row.value;
              if (
                !query ||
                title.toLowerCase().includes(query) ||
                (await resultOf(search.getAll(range(id)))).some((part) =>
                  part.includes(query),
                )
              ) {
                if (total >= offset && items.length < limit)
                  items.push({
                    id,
                    title,
                    path,
                    mode,
                    thought,
                    savedAt,
                    count,
                  });
                total++;
              }
              row.continue();
            } catch (e) {
              reject(e);
            }
          };
        }),
    );
  }
  async function get(id) {
    const active = Object.values(await grants()).find(
      (g) => g.id === id && g.status === "active",
    );
    const record = await transaction(false, async (sessions, messages) => {
      const info = await resultOf(sessions.get(id));
      ensure(info, "未找到这段随聊");
      const rows = await resultOf(messages.getAll(range(id)));
      rows.sort((a, b) => a.index - b.index);
      for (const row of rows)
        if (
          (!active || row.index < active.nextIndex) &&
          row.status === "generating"
        )
          row.status = "interrupted";
      if (!active && !info.endedAt)
        info.gaps.push("记录未正常结束，尾段可能缺失");
      const { epoch, seq, ...data } = info;
      return { ...data, messages: rows };
    });
    return { record };
  }

  // Rebuild an allowlisted record rather than persisting message payloads.
  function mask(value) {
    // Preserve the same UTF-16 offsets in the text, structured tree and index.
    return value.replace(
      /([?&](?:amp;)?[\w.-]*(?:token|key|auth|session|sign|cookie|password|secret)[\w.-]*=)([^&#\s"<>]+)/gi,
      (_, key, secret) => key + "*".repeat(secret.length),
    );
  }
  function pick(value, fields) {
    const out = {};
    for (const k of fields.split(" ")) {
      const v = value[k];
      if (typeof v === "string") out[k] = mask(v);
      else if (Number.isFinite(v) || typeof v === "boolean" || v === null)
        out[k] = v;
    }
    return out;
  }
  function strings(values) {
    return Array.isArray(values)
      ? values.filter((x) => typeof x === "string").map(mask)
      : [];
  }
  function urlOf(raw) {
    if (typeof raw !== "string" || raw.length > 16384) return "";
    try {
      const u = new URL(raw);
      if (!/^https?:$/.test(u.protocol)) return "";
      u.username = u.password = "";
      u.hash = collectorSafeHash(u.hash);
      for (const k of [...u.searchParams.keys()])
        if (
          /token|auth|session|sign|cookie|password|secret|key|^(utm_.*|code|did|iid|u_code|flow_extra|device_id|share_app_id|gclid|fbclid)$/i.test(
            k,
          )
        )
          u.searchParams.delete(k);
      return u.href;
    } catch {
      return "";
    }
  }
  function tree(node, depth = 0) {
    ensure(depth < 96, "内容层级过深，记录已暂停");
    if (!node || typeof node === "string") return node ? mask(node) : node;
    return {
      ...pick(node, "tag lang ref"),
      children: (node.children || []).map((n) => tree(n, depth + 1)),
    };
  }
  function card(r) {
    return {
      ...pick(
        r,
        "title snippet site date sourceId card displayRank explicitStreamRank observedOrder",
      ),
      url: urlOf(r.url),
    };
  }
  function link(l) {
    return {
      ...pick(l, "kind label title position anchorText blockId match"),
      url: urlOf(l.url),
      ...(Array.isArray(l.targets) && { targets: l.targets.map(card) }),
      ...(Array.isArray(l.path) && {
        path: l.path.filter(Number.isSafeInteger),
      }),
      ...(Array.isArray(l.sourceIds) && { sourceIds: strings(l.sourceIds) }),
    };
  }
  function step(s) {
    return {
      ...pick(
        s,
        "id kind title text expectedQueries expectedResults provenance observedAt supplementedAt order",
      ),
      ...(s.tree && { tree: tree(s.tree) }),
      ...(s.links && { links: s.links.map(link) }),
      ...(s.queries && { queries: strings(s.queries) }),
      ...(s.results && { results: s.results.map(card) }),
    };
  }
  function clean(row, thought) {
    ensure(
      typeof row.id === "string" &&
        row.id &&
        row.id.length <= 256 &&
        Number.isSafeInteger(row.index) &&
        row.index >= 0 &&
        ["user", "assistant"].includes(row.role) &&
        typeof row.text === "string",
      "消息标识或正文无效",
    );
    return {
      ...pick(row, "id index role turnId version parentId at text status"),
      ...(row.tree && { tree: tree(row.tree) }),
      gaps: strings(row.gaps),
      links: (row.links || []).map(link),
      steps: (row.steps || [])
        .filter((s) => s.kind === "search" || (thought && s.kind === "thought"))
        .map(step),
    };
  }

  // No content script can choose a destination conversation. In a resumed
  // segment even a repeated local identifier cannot overwrite a prior message.
  async function commit(g, m, path) {
    ensure(
      Array.isArray(m.messages) && Number.isSafeInteger(m.seq) && m.seq > 0,
      "无效的随聊增量",
    );
    ensure(
      m.messages.length <= 3000 && JSON.stringify(m).length < 12 * 1024 * 1024,
      "单次记录超出容量，请分段保存",
    );
    const rows = m.messages.map((r) => clean(r, g.thought));
    return transaction(true, async (sessions, messages, search) => {
      let info = await resultOf(sessions.get(g.id));
      if (!info) {
        ensure(!g.savedAt && rows.length, "本段没有可保存的消息");
        info = {
          id: g.id,
          mode: g.mode,
          automatic: !!g.automatic,
          thought: g.thought,
          title: "",
          count: 0,
          segments: [],
          aliases: [g.path],
          startedAt: g.startedAt,
          gaps: [],
          epoch: g.epoch,
          seq: 0,
          nextIndex: 0,
        };
      }
      if (info.epoch !== g.epoch) {
        ensure(info.epoch < g.epoch);
        info.epoch = g.epoch;
        info.seq = 0;
        info.gaps.push(
          g.automatic
            ? "第 " + info.count + " 条消息后重新连接，离开期间的消息可能缺失"
            : "第 " + info.count + " 条消息后暂停过，期间的消息未记录",
        );
        delete info.endedAt;
      }
      ensure(!info.endedAt);
      if (m.seq <= info.seq) return info;
      ensure(m.seq === info.seq + 1, "增量序号不连续，请重试");
      if (!info.seq) {
        info.segments ??= [];
        info.segments.push({ startIndex: g.nextIndex, startedAt: g.startedAt });
      }
      const existing = await Promise.all(
        rows.map((r) => resultOf(messages.get([g.id, r.id]))),
      );
      ensure(
        new Set(rows.map((r) => r.id)).size === rows.length,
        "消息编号重复",
      );
      for (const [i, row] of rows.entries()) {
        const old = existing[i];
        if (
          row.role === "assistant" &&
          row.index >= (info.latestAnswer ?? -1)
        ) {
          info.latestAnswer = row.index;
          info.missing = row.gaps.filter((gap) =>
            /核对|未展开|未匹配|截断|缺少|检索词/.test(gap),
          ).length;
        }
        if (old)
          ensure(
            row.index === old.index &&
              row.role === old.role &&
              row.index >= g.nextIndex,
          );
        else {
          ensure(row.index >= g.nextIndex);
          info.count++;
          info.nextIndex = Math.max(row.index + 1, info.nextIndex);
        }
        if (!info.title && row.role === "user")
          info.title = row.text.trim().replace(/\s+/g, " ").slice(0, 80);
        messages.put(row, [g.id, row.id]);
        search.put(searchable(row), [g.id, row.id]);
      }
      if (!info.aliases.includes(path)) info.aliases.push(path);
      info.path = path;
      info.savedAt = Date.now();
      info.seq = m.seq;
      info.gaps = [...new Set([...info.gaps, ...strings(m.gaps)])];
      sessions.put(info);
      return info;
    });
  }
  async function finish(all, g, status, reason, remember = true) {
    const closed = { ...g, status, reason };
    await setGrant(all, g.tabId, closed);
    try {
      await transaction(true, async (sessions) => {
        const info = await resultOf(sessions.get(g.id));
        if (info && !info.endedAt) {
          info.endedAt = Date.now();
          const segment = info.segments?.at(-1);
          if (segment) segment.endedAt = info.endedAt;
          if (reason) info.gaps.push(reason);
          sessions.put(info);
        }
      });
      // This index has no transcript and dies with the tab or browser.
      // Store the last issued epoch even if that segment had no writes.
      if (
        remember &&
        g.automatic &&
        g.savedAt &&
        permanent.test(g.path) &&
        status === "ended"
      ) {
        const index = await resumptions();
        (index[g.tabId] ??= {})[g.path] = { id: g.id, epoch: g.epoch };
        await chrome.storage.session.set({ [RESUMES]: index });
      }
    } finally {
      notify(g.id);
    }
    return { state: publicState(closed) };
  }
  async function write(m, sender) {
    validateSender(sender);
    const { [SESSION]: all = {}, queue } = await chrome.storage.session.get([
      SESSION,
      "queue",
    ]);
    const g = all[sender.tab.id];
    ensure(
      same(g, m) && g.status === "active" && g.documentId === sender.documentId,
    );
    if (m.type === "organic.sealed")
      return finish(all, g, "ended", String(m.reason || "").slice(0, 200));
    if (Number.isSafeInteger(m.seq) && m.seq > 0 && m.seq <= g.seq)
      return { seq: m.seq, savedAt: g.savedAt };
    try {
      checkAvailable(g.tabId, queue);
      if (g.automatic) {
        const p = await readPreferences();
        ensure(
          p.enabled && p.thought === g.thought,
          "自动记录设置已更改",
          "disabled",
        );
      }
      // Chrome can report the original document URL after SPA navigation.
      // Only a verified temporary -> permanent promotion may change the route.
      const path = pathOf(m.path);
      ensure(path);
      ensure(
        path === g.path ||
          (!permanent.test(g.path) &&
            (permanent.test(path) || g.path === "/chat")),
      );
      checkConflict(all, g.tabId, path);
      const info = await commit(g, m, path);
      await setGrant(all, g.tabId, {
        ...g,
        path: info.path,
        savedAt: info.savedAt,
        count: info.count,
        missing: info.missing,
        seq: info.seq,
      });
      notify(g.id);
      return { seq: m.seq, savedAt: info.savedAt };
    } catch (error) {
      if (error.message === "增量序号不连续，请重试") throw error;
      const reason =
        error.name === "QuotaExceededError"
          ? "本机空间不足，请清理后继续"
          : error.message || "本机写入失败，已停止记录";
      discard(g);
      await finish(all, g, "paused", reason).catch(() => {});
      throw Object.assign(Error(reason), { code: error.code || "storage" });
    }
  }

  async function issue(
    all,
    { tabId, documentId, path, mode, thought, automatic = false },
    previous,
  ) {
    let info = previous
      ? await transaction(false, (sessions) =>
          resultOf(sessions.get(previous.id)),
        )
      : null;
    if (
      automatic &&
      (!info ||
        !info.automatic ||
        info.path !== path ||
        info.thought !== thought)
    )
      previous = info = null;
    const state = {
      id: previous ? previous.id : crypto.randomUUID(),
      tabId,
      documentId,
      epoch: previous ? previous.epoch + 1 : 1,
      path,
      mode,
      thought,
      automatic,
      nextIndex: info?.nextIndex || 0,
      count: info?.count || 0,
      missing: info?.missing || 0,
      seq: 0,
      startedAt: Date.now(),
      savedAt: info?.savedAt || null,
      status: "active",
      reason: "",
    };
    await setGrant(all, tabId, state);
    return state;
  }

  // A claim follows an actual send, never a page visit. The page cannot
  // choose a record, a thought policy, or a different tab or document.
  async function claim(m, sender) {
    const tabId = sender.tab.id;
    const documentId = sender.documentId;
    const path = pathOf(m.path);
    ensure(path, "请打开豆包网页版的普通对话", "conflict");
    const preferences = await readPreferences();
    ensure(preferences.enabled, "自动记录已关闭", "disabled");
    const { [SESSION]: all = {}, queue } = await chrome.storage.session.get([
      SESSION,
      "queue",
    ]);
    checkAvailable(tabId, queue);
    const old = all[tabId];
    checkConflict(all, tabId, path);
    if (old && old.status !== "ended") {
      ensure(old.automatic, "当前标签页已有手动记录", "conflict");
      ensure(
        old.documentId !== documentId ||
          old.path !== path ||
          old.status === "paused",
        "当前对话正在记录",
        "conflict",
      );
      discard(old);
      await finish(all, old, "ended", "原页已离开，尾段可能缺失");
    }
    // A fresh /chat or local URL may represent a completely different chat.
    const resume = permanent.test(path) && (await resumptions())[tabId]?.[path];
    const next = await issue(
      all,
      {
        tabId,
        documentId,
        path,
        mode: "live",
        automatic: true,
        thought: preferences.thought,
      },
      resume,
    );
    const { id, epoch, mode, automatic, thought, nextIndex } = next;
    notify(id);
    return { grant: { id, epoch, mode, automatic, thought, path, nextIndex } };
  }

  async function start(m) {
    const tabId = m.tabId;
    const resume = m.type === "organic.resume";
    const target = await send(tabId, { type: "organic.handshake" });
    const path = pathOf(target.path);
    ensure(path && target.documentId, "请先打开豆包网页版的普通对话");
    if (!resume) {
      ensure(path === pathOf(m.path) && target.documentId === m.documentId);
      ensure(["live", "snapshot"].includes(m.mode));
    }
    const g = await exclusive(async () => {
      const { [SESSION]: all = {}, queue } = await chrome.storage.session.get([
        SESSION,
        "queue",
      ]);
      const old = all[tabId];
      if (resume)
        ensure(
          old?.status === "paused" &&
            !old.automatic &&
            old.mode === "live" &&
            old.path === path &&
            old.documentId === target.documentId,
          "原会话已切换，请重新开启随聊",
        );
      else
        ensure(
          !old ||
            old.status === "ended" ||
            (old.automatic && old.status === "paused"),
          "请先结束当前记录",
        );
      checkAvailable(tabId, queue);
      checkConflict(all, tabId, path);
      return issue(
        all,
        {
          tabId,
          documentId: target.documentId,
          path,
          mode: resume ? "live" : m.mode,
          thought: resume ? old.thought : m.thought === true,
        },
        resume ? old : null,
      );
    });
    // Never hold the mutation lock while waiting on a renderer. A snapshot
    // or a freeze can send a final write before acknowledging our command.
    try {
      const { id, epoch, mode, thought, nextIndex } = g;
      await send(
        tabId,
        { type: "organic.begin", id, epoch, mode, thought, path, nextIndex },
        g.documentId,
      );
      const current = (await grants())[tabId];
      ensure(same(current, g));
      notify(id);
      return { state: publicState(current) };
    } catch (e) {
      discard(g);
      await exclusive(async () => {
        const all = await grants();
        if (same(all[tabId], g) && all[tabId].status === "active")
          await finish(all, all[tabId], "ended", "未能开始随聊");
      });
      throw e;
    }
  }
  async function freeze(g) {
    if (g.status !== "active") return "";
    try {
      await send(
        g.tabId,
        { type: "organic.freeze", id: g.id, epoch: g.epoch },
        g.documentId,
      );
      return "";
    } catch {
      discard(g);
      return "页面未确认最后一次保存，尾段可能缺失";
    }
  }
  async function control(m) {
    const g = (await grants())[m.tabId];
    ensure(g && g.status !== "ended");
    const check = m.type === "organic.recheck";
    if (check) {
      ensure(g.status === "active");
      await send(
        g.tabId,
        { type: "organic.check", id: g.id, epoch: g.epoch },
        g.documentId,
      );
      return { state: publicState((await grants())[m.tabId]) };
    }
    const reason = await freeze(g);
    return exclusive(async () => {
      const all = await grants();
      const current = all[m.tabId];
      ensure(same(current, g));
      if (current.status === "ended") return { state: publicState(current) };
      return finish(
        all,
        current,
        m.type === "organic.stop" ? "ended" : "paused",
        reason,
      );
    });
  }
  async function remove(m) {
    const clear = m.type === "organic.clear";
    const erase = m.type === "organic.eraseThought";
    const id = m.id;
    if (!clear) {
      const index = await resumptions();
      for (const records of Object.values(index))
        for (const [path, record] of Object.entries(records))
          if (record.id === id) delete records[path];
      await chrome.storage.session.set({ [RESUMES]: index });
    }
    const all = await grants();
    for (const g of Object.values(all)) {
      if (!clear && g.id !== id) continue;
      if (g.status === "active") discard(g);
      await setGrant(all, g.tabId, null);
    }
    await transaction(true, async (sessions, messages, search) => {
      if (clear) {
        sessions.clear();
        messages.clear();
        search.clear();
      } else if (erase) {
        const info = await resultOf(sessions.get(id));
        ensure(info, "未找到这段随聊");
        info.thought = false;
        info.endedAt ??= Date.now();
        sessions.put(info);
        for (const row of await resultOf(messages.getAll(range(id)))) {
          row.steps = row.steps.filter((s) => s.kind !== "thought");
          messages.put(row, [id, row.id]);
          search.put(searchable(row), [id, row.id]);
        }
      } else {
        sessions.delete(id);
        messages.delete(range(id));
        search.delete(range(id));
      }
    });
    notify(clear ? null : id, { deleted: !erase, erased: erase });
    return {};
  }

  // Serialize global changes and new claims, but leave the write lock free
  // while freezing renderers. Their final flush needs that same lock.
  let configuring = Promise.resolve();
  async function configure(m) {
    const clear = m.type === "organic.clear";
    const previous = await readPreferences();
    const preferences = clear
      ? { ...previous, enabled: false }
      : { enabled: m.enabled, thought: m.thought };
    ensure(
      typeof preferences.enabled === "boolean" &&
        typeof preferences.thought === "boolean",
      "随聊选项无效",
    );
    const changed =
      previous.enabled !== preferences.enabled ||
      previous.thought !== preferences.thought;
    const targets =
      !clear && changed
        ? Object.values(await exclusive(grants)).filter((g) => g.automatic)
        : [];
    const reasons = await Promise.all(targets.map(freeze));
    await exclusive(async () => {
      await chrome.storage.local.set({ [PREFERENCES]: preferences });
      if (clear || changed) await chrome.storage.session.remove(RESUMES);
      if (clear) return remove(m);
      if (!targets.length) return;
      const all = await grants();
      for (const [i, g] of targets.entries()) {
        const latest = all[g.tabId];
        if (!same(latest, g)) continue;
        // A full database must not prevent revocation. get() already marks
        // an unfinalized record as interrupted after its grant disappears.
        if (latest.status !== "ended")
          await finish(all, latest, "ended", reasons[i], false).catch(() => {});
        await setGrant(all, g.tabId, null);
      }
    });
    const tabs = await chrome.tabs.query({ url: ORIGIN + "/*" });
    for (const tab of tabs)
      chrome.tabs
        .sendMessage(
          tab.id,
          { type: "organic.preferencesChanged", preferences },
          { frameId: 0 },
        )
        .catch(() => {});
    if (!clear) notify(null);
    return { preferences };
  }

  async function routeMessage(m, sender) {
    if (m.type === "organic.hello") {
      validateSender(sender);
      return { documentId: sender.documentId };
    }
    if (m.type === "organic.write" || m.type === "organic.sealed")
      return exclusive(() => write(m, sender));
    if (m.type === "organic.preferences" || m.type === "organic.claim") {
      validateSender(sender);
      if (m.type === "organic.preferences")
        return {
          preferences: await readPreferences(),
          patrol: patrol(
            sender.tab.id,
            (await chrome.storage.session.get("queue")).queue,
          ),
        };
      await configuring;
      return exclusive(() => claim(m, sender));
    }
    ensure(
      sender.id === chrome.runtime.id && sender.url?.split("#", 1)[0] === panel,
      "仅允许从扩展侧栏操作",
    );
    if (m.type === "organic.list") return list(m);
    if (m.type === "organic.clear" || m.type === "organic.configure") {
      const change = configuring.then(() => configure(m));
      configuring = change.catch(() => {});
      return change;
    }
    if (
      ["organic.get", "organic.delete", "organic.eraseThought"].includes(m.type)
    ) {
      ensure(typeof m.id === "string" && m.id.length > 0);
      return m.type === "organic.get" ? get(m.id) : exclusive(() => remove(m));
    }
    ensure(
      Number.isSafeInteger(m.tabId) && m.tabId > 0,
      "没有有效的目标标签页",
    );
    if (m.type === "organic.status") {
      const g = (await grants())[m.tabId];
      // Paused content has no observer. Recheck its document and route before
      // offering resume, including SPA changes with no visible tab URL event.
      if (g?.status === "paused") await reconcile(g);
      return {
        preferences: await readPreferences(),
        state: publicState(
          g?.status === "paused" ? (await grants())[m.tabId] : g,
        ),
      };
    }
    if (["organic.start", "organic.resume"].includes(m.type)) return start(m);
    ensure(
      ["organic.recheck", "organic.pause", "organic.stop"].includes(m.type),
    );
    return control(m);
  }
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (
      !m?.type?.startsWith?.("organic.") ||
      m.type === "organic.changed" ||
      m.type === "organic.connect"
    )
      return;
    routeMessage(m, sender).then(
      (value) => reply({ ok: true, ...value }),
      (error) =>
        reply({
          ok: false,
          error: error.message || "随聊操作失败",
          code:
            typeof error.code === "string"
              ? error.code
              : m.type === "organic.claim"
                ? "storage"
                : undefined,
        }),
    );
    return true;
  });
  async function closeTab(
    tabId,
    expected,
    reason = "原页已关闭或刷新，尾段可能缺失",
  ) {
    await exclusive(async () => {
      const all = await grants();
      const g = all[tabId];
      if (!expected) {
        const index = await resumptions();
        if (index[tabId]) {
          delete index[tabId];
          await chrome.storage.session.set({ [RESUMES]: index });
        }
      }
      if (!g || (expected && !same(g, expected))) return;
      if (g.status !== "ended") {
        if (expected && g.status === "active") discard(g);
        await finish(all, g, "ended", reason, !!expected);
      }
      if (!expected) await setGrant(all, tabId, null);
    });
  }
  async function reconcile(g) {
    const current = await send(
      g.tabId,
      { type: "organic.handshake" },
      g.documentId,
    ).catch(() => null);
    if (current?.documentId !== g.documentId) return closeTab(g.tabId, g);
    if (
      pathOf(current.path) !== g.path &&
      (g.status === "paused" || permanent.test(g.path))
    ) {
      // Flush only the already-frozen old scope. Never request a rescan on
      // the destination page, even if it shares the original document ID.
      if (g.status === "active")
        await send(
          g.tabId,
          { type: "organic.freeze", id: g.id, epoch: g.epoch },
          g.documentId,
        ).catch(() => null);
      return closeTab(
        g.tabId,
        g,
        g.automatic ? "已切换会话" : "已切换会话，请重新开启记录",
      );
    }
  }
  chrome.tabs.onRemoved.addListener((id) => {
    closeTab(id).catch(() => {});
  });
  chrome.tabs.onReplaced.addListener((_, id) => {
    closeTab(id).catch(() => {});
  });
  chrome.tabs.onUpdated.addListener(async (id, change) => {
    if (change.status !== "complete" && !change.discarded) return;
    const g = (await grants())[id];
    if (!g || g.status === "ended") return;
    if (change.discarded) await closeTab(id, g);
    else await reconcile(g);
  });
  return {
    async occupied(tabId) {
      const g = (await grants())[tabId];
      return !!g && g.status !== "ended";
    },
  };
})();
