// Repair supported chat documents that were already open when Chrome loaded/updated
// this extension. No page reload, no editor interactions, no batch injection.
(() => {
  const matches = organicSites.all.map((s) => s.origin + "/*");
  const supported = organicSites.all.map((s) => s.name).join("、");
  const panel = chrome.runtime.getURL("sidepanel.html");
  const repairs = new Map();
  const loading = new Set();
  const unavailable = (code, error) => ({ ok: false, code, error });
  const access = (site) =>
    unavailable(
      "access",
      "请在扩展的网站访问权限中允许 " +
        (site ? new URL(site.origin).hostname : "当前对话网站") +
        "，然后重试连接。",
    );
  async function connect(tabId) {
    const tab = await chrome.tabs.get(tabId);
    const site = organicSites.fromURL(tab.url);
    if (!tab.url && !(await chrome.permissions.contains({ origins: matches })))
      return access();
    if (!site)
      return unavailable(
        "other",
        "请切换到支持随聊的网页对话（" + supported + "）。",
      );
    const { origin, name } = site;
    if (!(await chrome.permissions.contains({ origins: [origin + "/*"] })))
      return access(site);
    if (tab.discarded || tab.status === "loading") {
      if (!tab.discarded) loading.add(tabId);
      return unavailable("loading", name + " 页面正在加载，稍后会自动重连。");
    }
    const alive = await chrome.tabs
      .sendMessage(tabId, { type: "organic.probe" }, { frameId: 0 })
      .catch(() => null);
    if (alive?.ok) return alive;
    // Pin every injection to the checked document, even across a rapid
    // redirect. DOM-only sites never need a script in the main world.
    try {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        func: () => location.origin,
      });
      if (frame?.result !== origin || !frame.documentId)
        return unavailable("other", "标签页已切换，请重新选择对话。");
      const target = { tabId, documentIds: [frame.documentId] };
      if (site.stream)
        await chrome.scripting.executeScript({
          target,
          world: "MAIN",
          files: ["interceptor.js"],
        });
      await chrome.scripting.executeScript({
        target,
        world: "ISOLATED",
        files: [
          "organic-sites.js",
          "evidence-url.js",
          "organic-evidence.js",
          "organic-session.js",
        ],
      });
      const res = await chrome.tabs.sendMessage(
        tabId,
        { type: "organic.probe" },
        { documentId: frame.documentId },
      );
      if (res?.ok) return res;
    } catch (error) {
      if (/permission|cannot access|not allowed/i.test(error.message))
        return access(site);
    }
    return unavailable(
      "invalid",
      "无法连接当前页面，请重试连接。仍未恢复时，请刷新对话标签页。",
    );
  }
  function repair(tabId) {
    if (!repairs.has(tabId))
      repairs.set(
        tabId,
        connect(tabId)
          .catch(() =>
            unavailable(
              "invalid",
              "原标签页已关闭或发生变化，请切换到支持随聊的对话页。",
            ),
          )
          .finally(() => repairs.delete(tabId)),
      );
    return repairs.get(tabId);
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (
      message?.type !== "organic.connect" ||
      sender.id !== chrome.runtime.id ||
      sender.url?.split("#", 1)[0] !== panel ||
      !Number.isInteger(message.tabId)
    )
      return;
    repair(message.tabId).then(reply);
    return true;
  });
  async function restore() {
    const tabs = await chrome.tabs.query({ url: matches });
    await Promise.all(
      tabs.filter((t) => !t.discarded).map((t) => repair(t.id)),
    );
  }
  chrome.runtime.onInstalled.addListener(restore);
  chrome.runtime.onStartup.addListener(restore);
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (change.status === "complete" && loading.delete(id)) repair(id);
  });
  chrome.tabs.onRemoved.addListener((id) => loading.delete(id));
  chrome.permissions.onAdded.addListener((p) => {
    if (p.origins?.some((origin) => matches.includes(origin))) restore();
  });
})();
