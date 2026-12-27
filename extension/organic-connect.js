// Repair Doubao documents that were already open when Chrome loaded/updated
// this extension. No page reload, no editor interactions, no batch injection.
(() => {
  const origin = "https://www.doubao.com";
  const match = origin + "/*";
  const panel = chrome.runtime.getURL("sidepanel.html");
  const repairs = new Map();
  const loading = new Set();
  const unavailable = (code, error) => ({ ok: false, code, error });
  const access = () =>
    unavailable(
      "access",
      "请在扩展的网站访问权限中允许 www.doubao.com，然后重试连接。",
    );
  async function connect(tabId) {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url && !(await chrome.permissions.contains({ origins: [match] })))
      return access();
    if (!tab.url?.startsWith(origin + "/"))
      return unavailable("other", "请切换到豆包网页版的对话标签页。");
    if (tab.discarded || tab.status === "loading") {
      if (!tab.discarded) loading.add(tabId);
      return unavailable("loading", "豆包页面正在加载，稍后会自动重连。");
    }
    const alive = await chrome.tabs
      .sendMessage(tabId, { type: "organic.probe" }, { frameId: 0 })
      .catch(() => null);
    if (alive?.ok) return alive;
    // Pin both injections to the checked document, even across a rapid
    // redirect. Only this host is declared in host_permissions.
    try {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        func: () => location.origin,
      });
      if (frame?.result !== origin || !frame.documentId)
        return unavailable("other", "标签页已切换，请重新选择豆包对话。");
      const target = { tabId, documentIds: [frame.documentId] };
      await chrome.scripting.executeScript({
        target,
        world: "MAIN",
        files: ["interceptor.js"],
      });
      await chrome.scripting.executeScript({
        target,
        world: "ISOLATED",
        files: ["evidence-url.js", "organic-evidence.js", "organic-session.js"],
      });
      const res = await chrome.tabs.sendMessage(
        tabId,
        { type: "organic.probe" },
        { documentId: frame.documentId },
      );
      if (res?.ok) return res;
    } catch (error) {
      if (/permission|cannot access|not allowed/i.test(error.message))
        return access();
    }
    return unavailable(
      "invalid",
      "无法连接豆包页面，请重试连接。仍未恢复时，请刷新豆包标签页。",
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
              "原标签页已关闭或发生变化，请切换到豆包对话。",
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
    const tabs = await chrome.tabs.query({ url: match });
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
    if (p.origins?.includes(match)) restore();
  });
})();
