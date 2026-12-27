// Site-wide preferences survive tab changes. A snapshot always targets a
// freshly verified document and route in the current window.
(() => {
  const requested = new URLSearchParams(location.hash.slice(1)).get("organic");
  if (requested) history.replaceState(null, "", location.pathname);
  const msg = $("organicFeedback");
  const enabled = $("organicStart");
  const thought = $("organicThought");
  const save = $("organicSave");
  const check = $("organicCheck");
  const retry = $("organicRetry");
  const reload = $("organicReload");
  const label = $("organicState");
  const scope = $("organicScope");
  const links = [
    [$("organicOpen"), organicSites.doubao],
    [$("organicOpenDeepSeek"), organicSites.deepseek],
  ];
  for (const [anchor, site] of links) anchor.href = site.home;
  function issue(code) {
    const name = shownSite?.name || "豆包或 DeepSeek";
    const host = shownSite
      ? new URL(shownSite.origin).hostname
      : "www.doubao.com 或 chat.deepseek.com";
    const messages = {
      other: [
        "未打开对话页",
        "请打开豆包或 DeepSeek 网页对话。两个站点分别设置，记录都保存在下方随聊库。",
      ],
      route: ["非对话页", "请在" + name + "打开普通对话，或新建一个对话。"],
      login: ["请先登录", "请在" + name + "网页登录，登录后会自动连接。"],
      verify: ["验证中", "请在" + name + "网页完成验证，随后会自动连接。"],
      patrol: [
        "采集任务中",
        "当前标签页正在执行采集任务。请另开" + name + "对话，或等待任务结束。",
      ],
      loading: ["正在连接", "正在等待" + name + "页面就绪…"],
      slow: [
        "页面响应较慢",
        "尚未收到" +
          name +
          "页面的响应，扩展会继续重试。请检查网页是否能正常操作。",
      ],
      access: [
        "需要网站权限",
        "请在 Chrome 扩展设置中允许本扩展访问 " + host + "，再点「重新连接」。",
      ],
      invalid: ["连接失败", "请先重新连接，仍未响应时请刷新" + name + "网页。"],
      background: [
        "连接失败",
        "扩展后台未响应。请重新连接，或关闭侧栏后重新打开。",
      ],
    };
    return messages[code] || messages.invalid;
  }
  let busy = false,
    init,
    refreshNo = 0,
    shownTab,
    shownSite,
    recovery,
    timer,
    saved;

  function feedback(text, error = false) {
    msg.textContent = text;
    msg.dataset.error = String(error);
  }
  // Chrome can serve new unpacked panel files while the registered worker
  // and manifest still belong to the previous version.
  const loadedVersion = chrome.runtime.getManifest?.().version;
  const installedFiles = (async () => {
    if (!loadedVersion || location.protocol !== "chrome-extension:") return;
    try {
      const manifest = await fetch(chrome.runtime.getURL("manifest.json"), {
        cache: "no-store",
      });
      return (await manifest.json()).version;
    } catch {
      return undefined;
    }
  })();
  async function needsReload(incompatible = false) {
    const next = await installedFiles;
    if (!incompatible && (!next || next === loadedVersion)) return false;
    label.dataset.ready = "false";
    label.dataset.error = "true";
    label.textContent = "版本未同步";
    enabled.disabled = thought.disabled = true;
    retry.hidden = check.hidden = save.hidden = true;
    for (const [anchor] of links) anchor.hidden = true;
    reload.hidden = false;
    reload.disabled = false;
    const detail =
      next && next !== loadedVersion
        ? "Chrome 正在运行 " + loadedVersion + "，本地文件为 " + next + "。"
        : "当前扩展 " + (loadedVersion || "") + " 的后台与侧栏不匹配。";
    scope.textContent =
      detail + "请重新加载扩展，再打开侧栏。已保存的对话和设置会保留。";
    return true;
  }
  reload.onclick = async () => {
    reload.disabled = true;
    try {
      const state = await chrome.storage.session.get(["queue", "organic.tabs"]);
      if (
        state.queue?.running ||
        state.queue?.items?.length ||
        Object.values(state["organic.tabs"] || {}).some(
          (g) => g.status === "active" || g.status === "paused",
        )
      ) {
        feedback(
          "仍有采集任务或随聊正在进行。请在任务和记录结束后重试。",
          true,
        );
        reload.disabled = false;
        return;
      }
      chrome.runtime.reload();
    } catch {
      feedback("无法重新加载，请在 Chrome 扩展管理页重新加载对话采集。", true);
      reload.disabled = false;
    }
  };
  async function call(action, tabId, data = {}) {
    const res = await chrome.runtime.sendMessage({
      type: "organic." + action,
      tabId,
      ...data,
    });
    if (!res?.ok) throw Error(res?.error || "随聊后台没有响应");
    return res;
  }
  const activeTab = async () =>
    (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  async function target() {
    const tab = await activeTab();
    if (!tab?.id)
      throw Error("找不到当前标签页，请切换到豆包或 DeepSeek 网页对话");
    return { tabId: tab.id, site: organicSites.fromURL(tab.url) };
  }
  async function verifyTarget() {
    // A navigation may reuse a tab ID. Never apply the visible switch or
    // thought setting to the site that replaced it during the click.
    const { tabId, site } = await target();
    if (!site || site !== shownSite || shownTab !== tabId || !saved)
      throw Error("标签页已切换，请重新确认目标页");
    return tabId;
  }
  function showTarget(tabId, site) {
    shownTab = tabId;
    shownSite = site;
    saved = recovery = null;
    enabled.disabled = thought.disabled = true;
    enabled.checked = thought.checked = false;
    const name = site?.id === "deepseek" ? "DeepSeek " : site?.name || "";
    $("organicHeading").textContent = name + "网页随聊";
    $("organicPreferences").hidden = !site;
    $("organicAdvice").textContent = site
      ? "开启后，所有" +
        (site.id === "deepseek" ? " DeepSeek " : site.name) +
        "网页对话都会自动记录，关闭侧栏也生效。只存本机，不记录草稿，不自动补录历史。"
      : "";
    feedback("");
    render(null, { code: "loading" });
  }
  // Only bound read/repair calls. Never time out and re-run an operation
  // that could save a snapshot or change recording settings twice.
  async function response(promise, fallback) {
    let timer;
    try {
      return await Promise.race([
        promise,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(fallback), 3500);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  function handshake(tabId) {
    return response(
      chrome.tabs
        .sendMessage(tabId, { type: "organic.handshake" }, { frameId: 0 })
        .catch(() => null),
      { code: "slow" },
    );
  }
  async function connect(tabId, id) {
    let page = await handshake(tabId);
    if (page || id !== refreshNo) return page;
    // Give the manifest script a chance to load before repairing an older tab.
    if (recovery?.tabId === tabId) return recovery.problem;
    await new Promise((resolve) => setTimeout(resolve, 220));
    if (id !== refreshNo) return;
    page = await handshake(tabId);
    if (page || id !== refreshNo) return page;
    const attempt = { tabId, problem: { code: "loading" } };
    recovery = attempt;
    const result = await response(
      chrome.runtime
        .sendMessage({ type: "organic.connect", tabId })
        .catch(() => ({ code: "background" })),
      { code: "slow" },
    );
    attempt.problem = result?.ok
      ? { code: "invalid" }
      : result || { code: "background" };
    if (
      ["loading", "slow"].includes(attempt.problem.code) &&
      recovery === attempt
    )
      recovery = null;
    return (result?.ok && (await handshake(tabId))) || attempt.problem;
  }
  function render(state, page) {
    reload.hidden = true;
    if ((state?.site || "doubao") !== shownSite?.id) state = null;
    const ready = !!page?.ok && !!shownSite;
    const sameChat = !state?.path || !page?.path || page.path === state.path;
    const running =
      state?.status === "active" &&
      (sameChat || !shownSite.permanent.test(state.path));
    const code = page?.code;
    const [title, help] = issue(code);
    const failure =
      ready &&
      enabled.checked &&
      (page.failure?.error ||
        (sameChat && state?.status === "paused" && state.reason) ||
        (sameChat &&
          state?.status === "ended" &&
          /失败|不足|异常/.test(state.reason) &&
          state.reason));
    const error =
      !!failure ||
      (!ready &&
        ![
          "other",
          "route",
          "login",
          "verify",
          "patrol",
          "loading",
          "slow",
        ].includes(code));
    label.dataset.ready = String(ready);
    label.dataset.error = String(error);
    label.textContent = !ready
      ? title
      : failure
        ? "保存异常"
        : running
          ? "记录中"
          : enabled.checked
            ? "等待发送"
            : "已连接";
    retry.hidden = ready || ["other", "route", "loading"].includes(code);
    retry.disabled = busy;
    for (const [anchor, site] of links)
      anchor.hidden =
        ready ||
        !["other", "route", "patrol"].includes(code) ||
        (!!shownSite && site !== shownSite);
    check.hidden = !running;
    check.disabled = busy || !ready;
    save.hidden = running || !ready || !page.rows;
    save.disabled = busy || save.hidden;
    if (!ready || failure) {
      scope.textContent = failure || (code === "access" && page?.error) || help;
      return;
    }
    const stamp = state?.savedAt
      ? "最近保存 " +
        new Date(state.savedAt).toLocaleTimeString("zh-CN", { hour12: false })
      : "";
    scope.textContent = running
      ? [
          state.count ? "已存 " + state.count + " 条消息" : "正在保存新消息",
          stamp,
          state.missing &&
            "有 " +
              state.missing +
              " 项待核对，请在原页展开资料或思考后重新核对",
        ]
          .filter(Boolean)
          .join(" · ")
      : [
          enabled.checked ? "自动记录已开启" : "自动记录已关闭",
          page.rows && "已加载 " + page.rows + " 条消息",
        ]
          .filter(Boolean)
          .join(" · ");
  }
  function sync(preferences) {
    saved = preferences;
    enabled.checked = preferences.enabled;
    thought.checked = preferences.thought;
    enabled.disabled = thought.disabled = false;
  }
  async function refresh(attempt = 0) {
    if (busy || $("organic").hidden || $("organicControl").hidden) return;
    clearTimeout(timer);
    const id = ++refreshNo;
    try {
      const { tabId, site } = await target();
      if (id !== refreshNo) return;
      if (shownTab !== tabId || shownSite !== site) showTarget(tabId, site);
      const status = await response(
        call("status", tabId, { site: site?.id || "doubao" }),
        null,
      );
      if (!status) throw Error("后台未响应");
      const { state, preferences } = status;
      if (id !== refreshNo) return;
      // A 5.10 worker can return valid Doubao preferences even when asked
      // for DeepSeek. Do not expose a toggle until the site is confirmed.
      const mismatch =
        typeof preferences?.enabled !== "boolean" ||
        (site && (status.site || "doubao") !== site.id);
      if (await needsReload(mismatch)) return;
      if (id !== refreshNo) return;
      if (site) sync(preferences);
      let page = await connect(tabId, id);
      if (id !== refreshNo) return;
      if (page?.ok && (page.site || "doubao") !== site?.id) {
        if (attempt < 2) return refresh(attempt + 1);
        enabled.disabled = thought.disabled = true;
        page = { code: "invalid" };
      }
      if (page?.code === "loading" && attempt >= 5) page = { code: "slow" };
      render(state, page);
      if (page?.ok) recovery = null;
      // An empty chat may still be hydrating. Once ready, tab changes and
      // recorder notifications are enough. Avoid polling the message list.
      const pending = ["login", "verify", "patrol", "loading", "slow"].includes(
        page?.code,
      );
      if (pending || (page?.ok && !page.rows && attempt < 2)) {
        const delay =
          attempt < 2 && (page?.ok || page?.code === "loading") ? 900 : 2500;
        timer = setTimeout(() => refresh(attempt + 1), delay);
      }
    } catch {
      if (id !== refreshNo) return;
      if (await needsReload()) return;
      if (saved) sync(saved);
      render(null, { code: "background" });
    }
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    ++refreshNo;
    clearTimeout(timer);
    for (const b of $("organicControl").querySelectorAll("button,input"))
      b.disabled = true;
    feedback("");
    try {
      const tabId = await verifyTarget();
      const site = shownSite.id;
      if (action === "configure") {
        const { preferences } = await call("configure", tabId, {
          site,
          enabled: enabled.checked,
          thought: thought.checked,
        });
        const changedThought = saved.thought !== preferences.thought;
        sync(preferences);
        if (changedThought && preferences.enabled)
          feedback("思考设置从下一条消息起生效。");
        return;
      }
      if (action === "save") {
        const page = await handshake(tabId);
        if (!page?.ok) throw Error(issue(page?.code)[1]);
        if ((page.site || "doubao") !== site)
          throw Error("对话站点已切换，请重新确认目标页");
        const { path, documentId, rows } = page;
        if (!rows) throw Error("当前没有已加载的消息。");
        if (
          !confirm(
            "保存当前已加载的 " +
              rows +
              " 条消息及搜索、引用" +
              (thought.checked ? "和已展示的思考" : "") +
              "？更早的内容可能尚未加载。本次保存不改变自动记录设置。",
          )
        )
          return;
        await verifyTarget();
        await call("start", tabId, {
          site,
          path,
          documentId,
          mode: "snapshot",
          thought: thought.checked,
        });
        feedback("已保存当前可见内容，请在下方核对。");
      } else {
        await call("recheck", tabId, { site });
        feedback("已核对当前已加载内容。");
      }
    } catch (error) {
      feedback(error.message, true);
    } finally {
      busy = false;
      await refresh();
    }
  }
  enabled.onchange = thought.onchange = () => run("configure");
  save.onclick = () => run("save");
  check.onclick = () => run("recheck");
  retry.onclick = () => {
    recovery = null;
    feedback("");
    render(null, { code: "loading" });
    refresh();
  };
  async function show(record) {
    view("organic");
    $("organicControl").hidden = !!record;
    if (!init) init = Promise.resolve(organicReader.init($("organicLibrary")));
    else if (!record) organicReader.refresh();
    refresh();
    await init;
    if (record) await organicReader.open(record);
  }
  // Choose an initial view once. Never follow tab changes or interrupt
  // navigation while we wait for preferences and restored batch work.
  async function initialView() {
    if (
      location.hash ||
      (typeof requestedRecord !== "undefined" && requestedRecord)
    )
      return;
    const guard = new AbortController();
    const opts = { capture: true, signal: guard.signal };
    for (const type of ["pointerdown", "keydown", "click"])
      document.addEventListener(type, () => guard.abort(), opts);
    try {
      const tab = await activeTab();
      if (!tab?.id || !tab.url || guard.signal.aborted) return;
      const site = organicSites.fromURL(tab.url);
      if (!site?.path(new URL(tab.url).pathname)) return;
      const { preferences } = await call("status", tab.id, { site: site.id });
      if (!preferences?.enabled || guard.signal.aborted) return;
      // The worker may still be restoring a paused queue after a restart.
      await restoredQueue;
      const current = await activeTab();
      if (
        guard.signal.aborted ||
        current?.id !== tab.id ||
        current.url !== tab.url ||
        queue?.running ||
        queue?.items?.length ||
        $("liveStatus").dataset.busy === "true" ||
        $("notice").textContent ||
        $("collect").hidden
      )
        return;
      await show();
    } catch {
      // Unavailable tab details or a sleeping worker leave the normal view intact.
    } finally {
      guard.abort();
    }
  }
  $("goOrganic").onclick = () => show();
  chrome.tabs.onActivated.addListener(() => refresh());
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (id === recovery?.tabId && change.status === "loading") recovery = null;
    if (id === shownTab && (change.status === "complete" || change.url))
      refresh();
  });
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === "organic.changed") {
      if (!busy && msg.dataset.error !== "true") feedback("");
      refresh();
    }
  });
  if (requested) show(requested);
  else initialView();
})();
