/**
 * BrandCiteLab v4.8 Background Service Worker
 * - 独立非聚焦小窗抗休眠巡检
 * - 内存原子任务状态 + 串行持久化队列（消除并行写存储竞态）
 * - 后台直连云端自动同步（关闭侧边栏不漏同步）
 * - 云端选择器热更新缓存 + 大小写/别名智能品牌识别
 */
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error("SidePanel 初始化失败:", error));

const ALARM_NAME = "geo_pulse_scheduled_patrol";
const BCL_API_BASE = "https://brandcitelab.com";
const ADAPTER_CACHE_TTL_MS = 24 * 3600 * 1000;

const PLATFORMS = {
  doubao: { name: "豆包", host: "doubao.com", url: "https://www.doubao.com/chat/" },
  deepseek: { name: "DeepSeek", host: "deepseek.com", url: "https://chat.deepseek.com/" },
  yuanbao: { name: "腾讯元宝", host: "yuanbao.tencent.com", url: "https://yuanbao.tencent.com/" },
  kimi: { name: "Kimi", host: "www.kimi.com", url: "https://www.kimi.com/" },
  chatgpt: { name: "ChatGPT", host: "chatgpt.com", url: "https://chatgpt.com/" },
  perplexity: { name: "Perplexity", host: "perplexity.ai", url: "https://www.perplexity.ai/" }
};

let abortFlag = false;
let keepAliveTimer = null;
let activeJob = null;
let persistQueue = Promise.resolve();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startKeepAlive() {
  stopKeepAlive();
  keepAliveTimer = setInterval(() => {
    chrome.runtime.getPlatformInfo(() => {});
  }, 20000);
}

function stopKeepAlive() {
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

async function getStorage(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

async function setStorage(obj) {
  return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}

function enqueueJobPersist() {
  if (!activeJob) return persistQueue;
  const snapshotCopy = JSON.parse(JSON.stringify(activeJob));
  persistQueue = persistQueue.then(() => setStorage({ currentJob: snapshotCopy })).catch(() => {});
  return persistQueue;
}

function splitAliases(raw) {
  return String(raw || "")
    .split(/[/|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function findFirstMatchIndex(lowerText, aliases) {
  let best = -1;
  for (const alias of aliases) {
    const idx = lowerText.indexOf(alias.toLowerCase());
    if (idx !== -1 && (best === -1 || idx < best)) {
      best = idx;
    }
  }
  return best;
}

function evaluateAnswer(answerText, brand, competitors) {
  const lower = String(answerText || "").toLowerCase();
  const brandAliases = splitAliases(brand);
  const brandIndex = brandAliases.length ? findFirstMatchIndex(lower, brandAliases) : -1;
  const mentioned = brandIndex !== -1;

  const hitCompetitors = [];
  const beforeCompetitors = [];

  (competitors || []).forEach((comp) => {
    const compAliases = splitAliases(comp);
    if (!compAliases.length) return;
    const idx = findFirstMatchIndex(lower, compAliases);
    if (idx !== -1) {
      hitCompetitors.push(comp);
      if (mentioned && idx < brandIndex) beforeCompetitors.push(comp);
    }
  });

  const rank = mentioned ? beforeCompetitors.length + 1 : null;
  const negWords = ["不推荐", "避坑", "质量差", "投诉", "谨慎", "not recommended", "avoid"];
  const isNegative = mentioned && negWords.some((w) => {
    const pos = lower.indexOf(w);
    return pos !== -1 && Math.abs(pos - brandIndex) < 48;
  });

  return {
    mentioned,
    rank,
    beforeCompetitors,
    sentiment: !mentioned ? "未提及" : isNegative ? "负面风险" : "正面/中性",
    hitCompetitors
  };
}

function pingTab(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: "PING_ADAPTER" }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) resolve(null);
      else resolve(res.platform);
    });
  });
}

function waitForTabComplete(tabId, timeoutMs = 18000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const timer = setInterval(async () => {
      try {
        const t = await chrome.tabs.get(tabId);
        if (t.status === "complete" || Date.now() - start > timeoutMs) {
          clearInterval(timer);
          resolve();
        }
      } catch {
        clearInterval(timer);
        resolve();
      }
    }, 350);
  });
}

// Runs in the isolated world and returns only a status, never account identifiers.
function inspectSessionControls(expectedOrigin) {
  if (location.origin !== expectedOrigin) return "unknown";
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden"
    && (!el.checkVisibility || el.checkVisibility({checkOpacity:true, checkVisibilityCSS:true}));
  const outsideAnswer = el => !el.closest('article, [data-message-author-role], [data-testid="receive_message"], [data-markdown-text-style], .markdown, .prose, .ds-markdown');
  const matches = selector => [...document.querySelectorAll(selector)].filter(el => visible(el) && outsideAnswer(el));
  const controls = matches('button, a, [role="button"]');
  const label = el => (el.getAttribute("aria-label") || el.innerText || el.title || "").trim();
  const loginLabel = /^(?:log in|sign in|sign up|登录|立即登录|登录\s*[/／或]\s*注册|注册并登录)$/i;
  if (/\/(?:login|sign-in|signin)(?:\/|$)/i.test(location.pathname)
      || matches('input[autocomplete="one-time-code"], input[type="password"], input[placeholder="Verification code"]').length
      || matches('dialog[open],[role="dialog"]').some(el => /扫码登录|手机登录|wechat qr login|sign in to continue/i.test(el.innerText))) return "login";

  if (location.hostname === "www.doubao.com") {
    const avatar = matches('nav [data-testid="chat_header_avatar_button"], #flow_chat_sidebar [data-testid="chat_header_avatar_button"]')[0];
    const button = avatar?.closest('button,[role="button"]');
    if (button && button.innerText.trim() && !/登录|注册|log in|sign in|guest|游客/i.test(label(button) + button.innerText)) return "ready";
  }
  if (location.hostname === "yuanbao.tencent.com" && !controls.some(el => loginLabel.test(label(el)))) {
    const avatar = matches(".yb-common-nav__ft__avatar")[0];
    const name = avatar?.querySelector(".nick-info-name")?.textContent.trim();
    if (avatar?.querySelector("img[src]") && name && !/登录|游客|guest|log in|sign in/i.test(name)) return "ready";
  }
  if (location.hostname === "www.kimi.com" && matches(".user-area .user-profile-trigger img.user-avatar").length) return "ready";
  if (location.hostname === "www.perplexity.ai" && matches('nav button[aria-haspopup="menu"] img[alt="Profile avatar"]').length) return "ready";
  if (location.hostname === "chat.deepseek.com" && !controls.some(el => loginLabel.test(label(el)))) {
    // Walk only the sidebar around a history link. Keep identity text in the page.
    const historyLink = [...document.querySelectorAll('a[href^="/a/chat/s/"]')].find(outsideAnswer);
    for (let box = historyLink?.parentElement; box && box !== document.body; box = box.parentElement) {
      if (box.querySelector('textarea, [contenteditable="true"], main')) break;
      if ([...box.querySelectorAll('span,div')].some(el => !el.childElementCount && outsideAnswer(el)
          && /^\+?\d{2,5}[*•]{2,}\d{2,4}$/.test(el.textContent.trim()) && el.parentElement.querySelector('svg,img'))) return "ready";
    }
  }
  if (matches('[data-testid="accounts-profile-button"], [data-testid="user-menu-button"], [data-testid="profile-button"], [data-testid="profile-menu-button"], [data-testid="user-profile-button"]').length
      || controls.some(el => /^(?:(?:open |your |my )?(?:account|profile|user)(?: menu| settings)?|log out|sign out|个人中心|(?:打开)?(?:个人资料|用户|账户|账号)菜单|个人资料|账号设置|账户设置|退出登录)$/i.test(label(el)))) return "ready";
  if (controls.some(el => loginLabel.test(label(el)))) return "guest";
  if (matches('textarea:not(:disabled):not([readonly]), [contenteditable="true"][role="textbox"], #prompt-textarea[contenteditable="true"]').length) return "composer";
  return "unknown";
}

const sessionProbes = new Map();
async function probePlatformSession(platformKey, windowId) {
  const cfg = PLATFORMS[platformKey];
  const origin = new URL(cfg.url).origin;
  let temporary;
  try {
    const current = await chrome.windows.get(windowId);
    const all = await chrome.tabs.query({ url: origin + "/*" });
    const eligible = all.filter(t => t.incognito === current.incognito && !t.discarded && !t.frozen);
    let tab = eligible.find(t => t.windowId === current.id && t.active)
      || eligible.sort((a,b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    if (!tab) {
      temporary = await chrome.tabs.create({ url: cfg.url, active: false, windowId: current.id });
      tab = temporary;
    }
    const otherTabs = eligible.filter(t => t.id !== tab.id).slice(0, 3);
    let checkedAlternates = false;
    const until = Date.now() + 12000;
    let previous, since;
    const deadline = sleep(12000).then(() => []);
    while (Date.now() < until) {
      try {
        const [result] = await Promise.race([deadline, chrome.scripting.executeScript({
          target: { tabId: tab.id }, injectImmediately: true,
          func: inspectSessionControls, args: [origin]
        })]);
        const status = result?.result;
        if (status === "ready" || status === "login") return status;
        // An onboarding or standalone chat tab can omit the account menu entirely.
        // Consult other live tabs of the same origin/profile for a positive signal.
        if (!checkedAlternates && otherTabs.length && status !== "guest") {
          checkedAlternates = true;
          const alternates = await Promise.race([deadline, Promise.all(otherTabs.map(async other => {
            const evidence = await chrome.scripting.executeScript({target:{tabId:other.id}, injectImmediately:true,
              func:inspectSessionControls, args:[origin]}).catch(() => []);
            return evidence[0]?.result;
          }))]);
          if (alternates.includes("ready")) return "ready";
        }
        if (status !== previous) { previous = status; since = Date.now(); }
        if (["guest","composer"].includes(status) && Date.now() - since >= 2100) return status;
      } catch { /* The document may still be navigating. */ }
      await sleep(700);
    }
    return "unknown";
  } finally {
    if (temporary) {
      const tab = await chrome.tabs.get(temporary.id).catch(() => null);
      if (tab && !tab.active) await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
}

async function updateJobState(mutator) {
  if (!activeJob) return;
  mutator(activeJob);
  await enqueueJobPersist();
}

async function appendJobLog(msg, level = "info") {
  const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  await updateJobState((job) => {
    job.logs.push({ time, msg, level });
    if (job.logs.length > 1500) {
      job.logs.shift();
      job.omittedLogs = (job.omittedLogs || 0) + 1;
    }
  });
}

async function getAdapterOverrides() {
  try {
    const { bclAdapterCache } = await getStorage(["bclAdapterCache"]);
    if (bclAdapterCache && Date.now() - bclAdapterCache.fetchedAt < ADAPTER_CACHE_TTL_MS) {
      return bclAdapterCache.adapters || {};
    }
    const resp = await fetch(`${BCL_API_BASE}/api/extension/adapters`, { signal: AbortSignal.timeout(5000) });
    if (resp.ok) {
      const data = await resp.json();
      const adapters = data.adapters || {};
      await setStorage({ bclAdapterCache: { fetchedAt: Date.now(), adapters } });
      return adapters;
    }
  } catch {
    // 离线或接口不可达时使用内置默认选择器
  }
  return {};
}

async function syncSnapshotFromBackground(snapshot) {
  const { bclCloudToken } = await getStorage(["bclCloudToken"]);
  const token = (bclCloudToken || "").trim();
  if (!token || !snapshot) return;
  try {
    const resp = await fetch(`${BCL_API_BASE}/api/sync/snapshot`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify(snapshot)
    });
    if (resp.ok) {
      await setStorage({
        lastCloudSync: {
          ok: true,
          snapshotId: snapshot.id,
          at: Date.now(),
          message: `已自动同步「${snapshot.brand} · ${snapshot.dateLabel}」至云空间！`
        }
      });
    } else {
      const errData = await resp.json().catch(() => ({}));
      await setStorage({
        lastCloudSync: {
          ok: false,
          snapshotId: snapshot.id,
          at: Date.now(),
          message: `自动同步失败：${errData.detail || resp.status}`
        }
      });
    }
  } catch (err) {
    await setStorage({
      lastCloudSync: {
        ok: false,
        snapshotId: snapshot.id,
        at: Date.now(),
        message: `自动同步网络异常：${err.message}`
      }
    });
  }
}

async function ensureScriptsInjected(tabId, pName) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["interceptor.js"],
      world: "MAIN"
    });
  } catch {
    // 忽略已注入或受限情况
  }

  let platName = await pingTab(tabId);
  if (!platName) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content.js"]
      });
    } catch {
      throw new Error(`${pName} 页面未能正常加载，请打开平台网页检查登录状态后重试`);
    }
    for (let i = 0; i < 15; i++) {
      await sleep(450);
      platName = await pingTab(tabId);
      if (platName) break;
    }
  }
  if (!platName) {
    throw new Error(`等待 ${pName} 就绪超时，请确认网页已登录`);
  }
}

async function patrolWindowContext(preferredWindowId) {
  const preferred = preferredWindowId == null ? null : await chrome.windows.get(preferredWindowId).catch(() => null);
  const incognito = preferred?.incognito ?? chrome.extension.inIncognitoContext;
  if (preferred?.type === "normal") return { host: preferred, incognito };
  const options = { windowTypes: ["normal"] };
  const last = await chrome.windows.getLastFocused(options).catch(() => null);
  if (last?.incognito === incognito && last?.type === "normal") return { host: last, incognito };
  const windows = await chrome.windows.getAll(options);
  return { host: windows.find(win => win.incognito === incognito), incognito };
}

// Two platform workers can start together when an alarm fires with no window.
const openingMacWindows = new Map();
async function openPatrolPage(url, preferredWindowId, popupOptions, preferTab = false) {
  const [context, platform] = await Promise.all([
    patrolWindowContext(preferredWindowId), chrome.runtime.getPlatformInfo()
  ]);
  let { host, incognito } = context;
  const onMac = platform.os === "mac";
  if (!host && onMac && openingMacWindows.has(incognito)) host = await openingMacWindows.get(incognito);
  const active = popupOptions.focused;
  if (host && (onMac || preferTab || host.state === "fullscreen" || host.state === "locked-fullscreen")) {
    const tab = await chrome.tabs.create({ url, active, windowId: host.id });
    return { tabId: tab.id };
  }
  const opening = chrome.windows.create({
    url, type: onMac ? "normal" : "popup", ...popupOptions, incognito
  });
  if (onMac) openingMacWindows.set(incognito, opening);
  const win = await opening.finally(() => { if (onMac) openingMacWindows.delete(incognito); });
  const initialTab = win.tabs?.[0] ?? (await chrome.tabs.query({ windowId: win.id }))
    .find(tab => tab.url === url || tab.pendingUrl === url);
  if (initialTab?.id == null) throw new Error("创建巡检页面失败");
  const page = { winId: win.id, tabId: initialTab.id };
  try {
    if (popupOptions.state === "minimized" && win.state !== "minimized") {
      await chrome.windows.update(win.id, { state: "minimized" });
    }
    return page;
  } catch (err) {
    await closePatrolPage(page);
    throw err;
  }
}

async function closePatrolPage(page) {
  // Closing the last tab also closes its window. Other tabs can have been
  // opened there, or the patrol tab can have moved since we created it.
  await chrome.tabs.remove(page.tabId).catch(() => {});
}

// Compare the whole rendered answer. Unknown Markdown stays literal so it
// cannot silently disappear from the comparison. The stored transcript always
// comes from the verified conversation, including its original whitespace.
function doubaoSourceText(source, citations) {
  const links = new Set(citations.map(c => c.url));
  const lines = source.split(/\r?\n/);
  let fenced = false, table = false;
  const visible = [];
  const tableDivider = /^\s*\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|\s*$/;
  for (const [index, line] of lines.entries()) {
    if (/^`{3}(?:[\w.+#-]+)?\s*$/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) { visible.push(line); continue; }
    const row = line.trim();
    if (!row.startsWith("|") || !row.endsWith("|")) table = false;
    else if (tableDivider.test(lines[index + 1] || "")) table = true;
    if (table && tableDivider.test(row)) continue;
    const text = table ? row.slice(1, -1).split("|").map(cell => cell.trim()).join("\t")
      : line.replace(/^ {0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, "");
    visible.push(text.replace(/\[([^\[\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (match, label, url) => links.has(url) ? label : match)
      .replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/`([^`\n]+)`/g, "$1"));
  }
  return visible.join("\n").trim();
}

function verifyDoubaoReplay(record, live) {
  if (!live || record.prompt !== live.prompt || record.conversationUrl !== live.conversationUrl) return record;
  const compact = text => text.replace(/\s+/g, " ").trim();
  const archived = compact(record.answer);
  const raw = live.streamAnswer;
  const source = raw ? doubaoSourceText(raw, record.citations) : "";
  // For fenced code, even a blank line can change a string literal. Otherwise
  // the renderer may add blank lines between paragraphs. Keep indentation.
  const layout = text => raw?.includes("```") ? text : text.replace(/\n{2,}/g, "\n");
  const streamAgrees = Boolean(raw && (raw === record.answer || layout(source) === layout(record.answer)));
  // A copy toolbar can already be present on a partly hydrated archive. Check
  // for missing middle blocks as well as lost introductions and conclusions.
  const parts = record.answer.split(/\n+/).map(compact).filter(Boolean);
  function looksPartial(longer) {
    const full = compact(longer);
    if (full.length <= archived.length) return false;
    let offset = 0;
    return parts.every(part => {
      const at = full.indexOf(part, offset);
      if (at < 0) return false;
      offset = at + part.length;
      return true;
    });
  }
  // Source Markdown can contain markers and destinations absent from innerText.
  // Count an extra source paragraph only when whole replay lines also match.
  let matched = 0, extraParagraph = false;
  for (const line of source.split(/\n+/).map(compact).filter(Boolean)) {
    if (line === parts[matched]) matched++;
    else if (/\p{L}/u.test(line) && !/^(?:https?:\/\/|\[[^\]]+\]:)/i.test(line)) extraParagraph = true;
  }
  const sourceHasMore = matched === parts.length && extraParagraph;
  if (!streamAgrees && (looksPartial(live.answer || "") || sourceHasMore)) return null;
  return {
    ...record,
    ...(streamAgrees && raw !== record.answer ? { answerMarkdown: raw } : {}),
    usedSSE: streamAgrees,
    retrievedSourceCount: live.retrievedSourceCount
  };
}

async function recoverArchivedReply(workerTabId, platform, prompt, liveUrl, liveData) {
  const patterns = {
    deepseek: /^https:\/\/chat\.deepseek\.com\/a\/chat\/s\/[a-z0-9-]+$/,
    kimi: /^https:\/\/(?:www\.kimi\.com|kimi\.moonshot\.cn)\/chat\/[a-zA-Z0-9-]+$/,
    doubao: /^https:\/\/www\.doubao\.com\/chat\/\d+$/,
    yuanbao: /^https:\/\/yuanbao\.tencent\.com\/chat\/[a-zA-Z0-9-]+\/[a-zA-Z0-9-]+$/
  };
  const tab = await chrome.tabs.get(workerTabId);
  const url = [liveUrl, tab.url].map(value => value?.split(/[?#]/)[0]).find(value => patterns[platform]?.test(value));
  if (!url) return null;
  const replay = await openPatrolPage(url, tab.windowId, { width: 880, height: 650, focused: false });
  const id = replay.tabId;
  try {
    const end = Date.now() + 110000;
    // An archive first opened mid-generation may only contain a partial turn.
    // Reopen the same permalink if the platform has since persisted its reply.
    for (let pass = 0; pass < 3 && !abortFlag; pass++) {
      if (pass) await chrome.tabs.reload(id);
      await waitForTabComplete(id);
      await ensureScriptsInjected(id, PLATFORMS[platform].name);
      const until = Math.min(end, Date.now() + 34000);
      let previous, since;
      while (Date.now() < until && !abortFlag) {
        const type = platform === "deepseek" ? "READ_ARCHIVED_DEEPSEEK_REPLY" : "READ_ARCHIVED_REPLY";
        const result = await chrome.tabs.sendMessage(id, {type, platform, prompt, url}).catch(() => null);
        const current = result?.ok ? JSON.stringify([result.data.answer, result.data.citations]) : null;
        if (current && current === previous && Date.now() - since >= 8000) {
          if (platform !== "doubao" || !liveData) return result;
          const data = verifyDoubaoReplay(result.data, liveData);
          if (data) return { ok: true, data };
          break; // Retry after reloading the permalink.
        }
        if (!current || current !== previous) since = Date.now();
        previous = current;
        await sleep(900);
      }
    }
    return null;
  } finally {
    await closePatrolPage(replay);
  }
}

async function createPlatformWorkerWindow(platformKey, indexOffset, silentMode, preferredWindowId, preferTab = false) {
  const cfg = PLATFORMS[platformKey];
  const options = silentMode ? { state: "minimized", focused: false } : {
    width: 980, height: 740, left: 50 + indexOffset * 40, top: 50 + indexOffset * 40, focused: true
  };
  const worker = await openPatrolPage(cfg.url, preferredWindowId, options, preferTab);
  try {
    await appendJobLog(`[${cfg.name}] 正在准备${worker.winId == null ? "巡检标签页" : "巡检窗口"}（${silentMode ? "后台" : "前台"}）`, "info");
    await waitForTabComplete(worker.tabId);
    await sleep(1500);
    await ensureScriptsInjected(worker.tabId, cfg.name);
    return worker;
  } catch (err) {
    if (silentMode) await closePatrolPage(worker);
    throw err;
  }
}

async function reloadFreshChat(tabId, platformKey) {
  const cfg = PLATFORMS[platformKey];
  await chrome.tabs.update(tabId, { url: cfg.url });
  await waitForTabComplete(tabId);
  await sleep(1500);
  await ensureScriptsInjected(tabId, cfg.name);
}

async function sendPromptToTab(tabId, prompt, adapterOverride, attemptId) {
  function request(message) {
    return new Promise(resolve => chrome.tabs.sendMessage(tabId, message, response => {
      const transportError = chrome.runtime.lastError?.message;
      resolve(transportError || !response ? {transportError:transportError || "页面未返回结果"} : response);
    }));
  }
  const result = await request({type:"RUN_PROMPT", prompt, adapterOverride, attemptId});
  if (!result.transportError) return result;
  if (/receiving end does not exist/i.test(result.transportError)) {
    return {ok:false, code:"NO_RECEIVER", error:"页面尚未准备好接收提问"};
  }
  const recovered = await request({type:"READ_PROMPT_RESULT", attemptId});
  if (!recovered.transportError) return recovered;
  return {ok:false, code:"SUBMISSION_UNCONFIRMED", error:"发送后连接中断，无法确认结果。可核对原对话后补采。"};
}

async function runPlatformPipeline(platformKey, indexOffset, config, adapterOverride, preferredWindowId) {
  const pName = PLATFORMS[platformKey].name;
  await updateJobState((job) => {
    job.platformStatus[platformKey] = { cls: "running", text: "打开巡检页面..." };
  });

  const remaining = config.prompts.map((_, i) => i);
  for (const r of activeJob.records.filter(r => r.platformKey === platformKey || r.platform === pName)) {
    const slot = remaining.findIndex(i => r.promptIndex == null ? config.prompts[i] === r.prompt : i === r.promptIndex);
    if (slot >= 0) remaining.splice(slot, 1);
  }
  if (!remaining.length) {
    await updateJobState(job => { job.platformStatus[platformKey] = { cls: "done", text: "已采集" }; });
    return;
  }
  let worker = null;
  try {
    worker = await createPlatformWorkerWindow(platformKey, indexOffset, config.silentMode, preferredWindowId);
  } catch (err) {
    await appendJobLog(`[${pName}] 巡检页面启动失败：${err.message}`, "err");
    if (config.silentMode) {
      try {
        worker = await createPlatformWorkerWindow(platformKey, indexOffset, true, preferredWindowId, true);
      } catch (fallbackError) {
        await appendJobLog(`[${pName}] 后台巡检重试失败：${fallbackError.message}`, "err");
      }
    }
    if (!worker) {
      await updateJobState(job => { job.platformStatus[platformKey] = { cls:"err", text:"启动失败" }; });
      return;
    }
  }

  let successful = config.prompts.length - remaining.length;
  try {
    for (const i of remaining) {
      if (abortFlag) {
        await updateJobState((job) => {
          job.platformStatus[platformKey] = { cls: "err", text: "已停止" };
        });
        return;
      }

      const prompt = config.prompts[i];
      await updateJobState((job) => {
        job.platformStatus[platformKey] = { cls: "running", text: `${i + 1}/${config.prompts.length}` };
      });

      if (config.useNewChat && i !== remaining[0]) {
        await appendJobLog(`[${pName}] #${i + 1} 重载首页开启干净新对话...`, "info");
        await reloadFreshChat(worker.tabId, platformKey);
      }

      await appendJobLog(`[${pName}] #${i + 1} 准备提问：${prompt}`, "info");
      const attemptId = [activeJob.id, platformKey, i, Date.now()].join(":");
      let res = await sendPromptToTab(worker.tabId, prompt, adapterOverride, attemptId);

      if (!res?.ok && ["NO_RECEIVER", "INPUT_UNAVAILABLE"].includes(res?.code) && !abortFlag) {
        await appendJobLog(`[${pName}] #${i + 1} 首次异常(${res?.error})，自动重载重试...`, "err");
        try {
          await reloadFreshChat(worker.tabId, platformKey);
          if (abortFlag) break;
          res = await sendPromptToTab(worker.tabId, prompt, adapterOverride, attemptId);
        } catch (retryErr) {
          res = { ok: false, error: retryErr.message };
        }
      }

      if (abortFlag) break;
      const archiveRequired = ["doubao", "kimi", "yuanbao"].includes(platformKey);
      const recoverable = ["RESPONSE_TIMEOUT", "SUBMISSION_UNCONFIRMED"].includes(res?.code);
      if (!abortFlag && ((archiveRequired && (res?.ok || recoverable)) || (platformKey === "deepseek" && recoverable))) {
        await appendJobLog(`[${pName}] #${i + 1} 正在回放原对话，核对题目、最终正文与引用。`, "info");
        const verified = await recoverArchivedReply(worker.tabId, platformKey, prompt, res?.data?.conversationUrl, res?.data).catch(() => null);
        res = verified || {ok:false, code:"ARCHIVE_UNCONFIRMED", error:"原对话或最终回复尚未核实，本题可补采"};
      }

      if (res?.ok) {
        successful++;
        const evaluation = evaluateAnswer(res.data.answer, config.brand, config.competitors);
        const record = reconcileCitations({ ...res.data, platformKey, platform: pName, promptIndex: i, eval: evaluation });
        await updateJobState((job) => {
          job.records.push(record);
          job.completedSteps += 1;
        });
        const summary = evaluation.mentioned
          ? (evaluation.rank === 1 ? "最先出场" : `排在${evaluation.beforeCompetitors.join("/")}后(第${evaluation.rank}位)`)
          : "未提及";
        const modeTag = res.data.usedSSE ? "页面正文和流式回答" : "页面正文";
        await appendJobLog(`[${pName}] #${i + 1} 完成(${modeTag})：${summary} | 外链 ${record.citations.length} 条`, evaluation.mentioned ? "ok" : "info");
      } else {
        await appendJobLog(`[${pName}] #${i + 1} 采集失败：${res?.error || "未知错误"}`, "err");
        if (res?.code === "PROVIDER_CAPACITY") {
          await appendJobLog(`[${pName}] 平台暂时满载，已暂停本平台的剩余题目。其他平台继续，稍后可只补采缺项。`, "info");
          await updateJobState(job => { job.platformStatus[platformKey] = {cls:"err", text:"平台繁忙 · 待补采"}; });
          return;
        }
        if (["INPUT_UNAVAILABLE", "LOGIN_REQUIRED", "DRAFT_PRESENT"].includes(res?.code)) {
          await appendJobLog(`[${pName}] 请打开该平台确认可以手动输入，再单独重跑该平台。已跳过剩余题目。`, "err");
          if (res.code === "LOGIN_REQUIRED") {
            await updateJobState(job => { job.platformStatus[platformKey] = { cls: "err", text: "待登录" }; });
            return;
          }
          break;
        }
      }

      if (i < config.prompts.length - 1 && !abortFlag) {
        await sleep(1800 + Math.floor(Math.random() * 1200));
      }
    }

    await updateJobState((job) => {
      const complete = successful === config.prompts.length;
      job.platformStatus[platformKey] = { cls: complete ? "done" : "err", text: `采集 ${successful}/${config.prompts.length}` };
    });
    await appendJobLog(`[${pName}] 采集 ${successful}/${config.prompts.length} 条`, successful === config.prompts.length ? "ok" : "err");
  } finally {
    if (config.silentMode) {
      await closePatrolPage(worker);
      await appendJobLog(`[${pName}] 已自动关闭临时巡检页面`, "info");
    }
  }
}

// Reconcile visible URLs with anchor destinations. Search candidates stay separate.
function reconcileCitations(record) {
  if (!record.conversationUrl) return record;
  const links = new Map();
  function add(raw, title) {
    try {
      let url = new URL(raw);
      if (url.hostname === "link.wtturl.cn" && url.searchParams.has("target")) url = new URL(url.searchParams.get("target"));
      if (!["http:", "https:"].includes(url.protocol) || url.hostname === new URL(record.conversationUrl).hostname) return;
      const key = new URL(url.href);
      for (const name of [...key.searchParams.keys()]) if (name.startsWith("utm_")) key.searchParams.delete(name);
      if (!links.has(key.href)) links.set(key.href, { url: url.href, title: title || url.hostname });
    } catch { /* Incomplete URL in a rendered answer. */ }
  }
  for (const c of record.citations || []) add(c.url, c.title);
  // Flattened answer text can join a URL with an adjacent source chip or footnote.
  if (!record.citationExtraction && !links.size) for (const raw of record.answer.match(/https?:\/\/[^\s<>"'，。；）】]+/gi) || []) add(raw.replace(/[.,;!?]+$/, ""));
  return { ...record, citations: [...links.values()] };
}

function summarizeRun(job) {
  const total = job.records.length;
  const hit = job.records.filter((r) => r.eval.mentioned).length;
  const top1 = job.records.filter((r) => r.eval.rank === 1).length;
  const citationCount = job.records.reduce((acc, r) => acc + r.citations.length, 0);

  const compCounts = {};
  job.config.competitors.forEach((c) => { compCounts[c] = 0; });
  job.records.forEach((r) => {
    r.eval.hitCompetitors.forEach((c) => {
      compCounts[c] = (compCounts[c] || 0) + 1;
    });
  });

  const totalCompHits = Object.values(compCounts).reduce((a, b) => a + b, 0);
  const sov = hit + totalCompHits > 0 ? Math.round((hit / (hit + totalCompHits)) * 100) : 0;

  const d = new Date(job.startedAt);
  const dateLabel = `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

  return {
    id: job.id,
    startedAt: job.startedAt,
    finishedAt: Date.now(),
    dateLabel,
    brand: job.config.brand,
    competitors: job.config.competitors,
    platforms: job.config.platforms.map((k) => PLATFORMS[k]?.name || k),
    plannedSteps: job.totalSteps,
    totalRecords: total,
    mentionCount: hit,
    mentionRate: total ? Math.round((hit / total) * 100) : 0,
    top1Rate: total ? Math.round((top1 / total) * 100) : 0,
    sov,
    citationCount,
    compCounts,
    records: job.records
  };
}

// Recover locally persisted answers when Chrome restarts the service worker.
const recovery = (async () => {
  const { currentJob, patrolHistory = [] } = await getStorage(["currentJob", "patrolHistory"]);
  if (!currentJob?.running) return;
  currentJob.running = false;
  currentJob.finishedAt = Date.now();
  currentJob.logs.push({ time: new Date().toLocaleTimeString(), level: "err",
    msg: `上次任务已中断。已保留 ${currentJob.records.length} 条结果，可导出或同步。` });
  if (currentJob.records.length && !patrolHistory.some(s => s.id === currentJob.id)) {
    patrolHistory.unshift(summarizeRun(currentJob));
  }
  await setStorage({ currentJob, patrolHistory: patrolHistory.slice(0, 60) });
})();

async function startBackgroundPatrol(config, triggerSource = "manual", previous = null, preferredWindowId = null) {
  if (activeJob?.running) {
    return { ok: false, error: "已有巡检任务正在后台运行中" };
  }
  await recovery;
  if (activeJob?.running) return { ok: false, error: "已有巡检任务正在后台运行中" };


  const validPlatforms = (config.platforms || []).filter((k) => Boolean(PLATFORMS[k]));
  if (!validPlatforms.length) {
    return { ok: false, error: "请至少选择 1 个受支持的 AI 平台" };
  }

  abortFlag = false;
  startKeepAlive();

  const normalizedConfig = { ...config, platforms: validPlatforms };
  const totalSteps = validPlatforms.length * normalizedConfig.prompts.length;
  activeJob = {
    id: "run_" + Date.now(),
    running: true,
    triggerSource,
    startedAt: Date.now(),
    totalSteps,
    completedSteps: 0,
    config: normalizedConfig,
    platformStatus: {},
    records: [],
    logs: [{
      time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
      msg: `BrandCiteLab v${chrome.runtime.getManifest().version} 巡检启动 (${triggerSource === "alarm" ? "定时触发" : "手动触发"})：网页巡检，自动核对正文与引用。`,
      level: "info"
    }]
  };

  if (previous) {
    activeJob.id = previous.id;
    activeJob.startedAt = previous.startedAt;
    activeJob.records = previous.records.map(reconcileCitations);
    activeJob.completedSteps = previous.records.length;
    activeJob.logs = previous.logs.concat(activeJob.logs);
  } else if (!(await getStorage(["savedConfig"])).savedConfig) {
    await setStorage({ savedConfig: normalizedConfig });
  }
  await enqueueJobPersist();

  (async () => {
    try {
      const adapterOverrides = await getAdapterOverrides();
      const pending = validPlatforms.entries();
      async function runNextPlatforms() {
        for (const [idx, key] of pending) {
          if (abortFlag) break;
          try {
            await runPlatformPipeline(key, idx, normalizedConfig, adapterOverrides[key], preferredWindowId);
          } catch (err) {
            await updateJobState(job => {
              job.platformStatus[key] = { cls: "err", text: "中途停止" };
            });
            await appendJobLog(`[${PLATFORMS[key].name}] 平台中止：${err.message}，已采集结果保留`, "err");
          }
        }
      }
      await Promise.all([runNextPlatforms(), runNextPlatforms()]);

      if (activeJob.records.length > 0) {
        const { patrolHistory = [] } = await getStorage(["patrolHistory"]);
        const snapshot = summarizeRun(activeJob);
        const others = patrolHistory.filter(item => item.id !== snapshot.id);
        await setStorage({ patrolHistory: [snapshot, ...others].slice(0, 60) });
        await syncSnapshotFromBackground(snapshot);

        chrome.notifications.create({
          type: "basic",
          iconUrl: chrome.runtime.getURL("icons/icon128.png"),
          title: `BrandCiteLab 巡检完成 (${snapshot.brand})`,
          message: `共采集 ${snapshot.totalRecords} 条 | 提及率 ${snapshot.mentionRate}% | 首位出场 ${snapshot.top1Rate}% | 声量 ${snapshot.sov}%`
        });
      }
    } catch (err) {
      await appendJobLog(`收尾异常：${err.message}。可从当前结果导出 CSV。`, "err");
    } finally {
      const count = activeJob.records.length;
      activeJob.running = false;
      activeJob.finishedAt = Date.now();
      await appendJobLog(`${abortFlag ? "已停止" : "巡检结束"}：成功采集 ${count}/${totalSteps} 条，未采集 ${totalSteps - count} 条。`, count === totalSteps ? "ok" : "err");
      stopKeepAlive();
    }
  })();

  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "CHECK_PLATFORM_SESSION" && sender.url === chrome.runtime.getURL("sidepanel.html")) {
    const key = msg.platform;
    if (!Object.hasOwn(PLATFORMS, key)) return false;
    const probeKey = key + ":" + msg.windowId;
    if (!sessionProbes.has(probeKey)) {
      sessionProbes.set(probeKey, probePlatformSession(key, msg.windowId).catch(() => "unknown").finally(() => sessionProbes.delete(probeKey)));
    }
    sessionProbes.get(probeKey).then(status => sendResponse({ status, url: PLATFORMS[key].url }));
    return true;
  }
  if (msg.type === "SAVE_SELECTED_ANSWER" && sender.tab) {
    (async () => {
      await recovery;
      const platform = Object.entries(PLATFORMS).find(([, cfg]) => {
        const hostname = new URL(sender.tab.url || sender.url).hostname;
        return hostname === cfg.host || hostname.endsWith("." + cfg.host);
      });
      if (!platform || !msg.question?.trim() || !msg.answer?.trim()) throw new Error("缺少问题或选中的回答");
      const { savedConfig, patrolHistory = [] } = await getStorage(["savedConfig", "patrolHistory"]);
      if (!savedConfig?.brand) throw new Error("请先在侧栏配置品牌");
      if (activeJob?.running) throw new Error("请等当前巡检结束后再保存");
      const record = reconcileCitations({ platform: platform[1].name, prompt: msg.question.trim(), answer: msg.answer.trim(),
        citations: msg.citations, citationExtraction: "dom", captureMethod: "selection", timestamp: new Date().toISOString(),
        conversationUrl: (sender.tab.url || sender.url).split(/[?#]/)[0],
        eval: evaluateAnswer(msg.answer, savedConfig.brand, savedConfig.competitors) });
      const snap = summarizeRun({ id: "selection_" + crypto.randomUUID(), startedAt: Date.now(), totalSteps: 1,
        records: [record], config: { ...savedConfig, platforms: [platform[0]] } });
      await setStorage({ patrolHistory: [snap, ...patrolHistory].slice(0, 60) });
      await syncSnapshotFromBackground(snap);
      return { ok: true };
    })().then(sendResponse, e => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === "RESUME_PATROL") {
    getStorage(["currentJob"]).then(({ currentJob }) => {
      if (!currentJob || currentJob.running || currentJob.completedSteps >= currentJob.totalSteps) {
        return { ok: false, error: "当前没有可补采的任务" };
      }
      return startBackgroundPatrol(currentJob.config, "resume", currentJob, sender.tab?.windowId ?? msg.windowId);
    }).then(sendResponse);
    return true;
  }
  if (msg.type === "START_PATROL") {
    startBackgroundPatrol(msg.config, "manual", null, sender.tab?.windowId ?? msg.windowId).then(sendResponse);
    return true;
  }

  if (msg.type === "START_QUICK_PATROL") {
    getStorage(["savedConfig"]).then(({ savedConfig }) => {
      if (!savedConfig || !savedConfig.brand || !savedConfig.prompts?.length) {
        const winId = sender.tab?.windowId;
        if (winId && chrome.sidePanel?.open) {
          chrome.sidePanel.open({ windowId: winId }).catch(() => {});
        }
        sendResponse({ ok: false, error: "请先在侧边栏填写品牌与题词后再启动巡检" });
        return;
      }
      startBackgroundPatrol(savedConfig, "manual", null, sender.tab?.windowId).then(sendResponse);
    });
    return true;
  }

  if (msg.type === "STOP_PATROL") {
    abortFlag = true;
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "OPEN_SIDEPANEL") {
    const winId = sender.tab?.windowId;
    if (winId && chrome.sidePanel?.open) {
      chrome.sidePanel.open({ windowId: winId }).catch(() => {});
    }
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "SET_SCHEDULE") {
    const hours = Number(msg.intervalHours) || 0;
    chrome.alarms.clear(ALARM_NAME, () => {
      if (hours > 0) {
        chrome.alarms.create(ALARM_NAME, { periodInMinutes: hours * 60 });
        setStorage({ scheduleHours: hours });
        sendResponse({ ok: true, message: `已开启每 ${hours} 小时后台自动巡检` });
      } else {
        setStorage({ scheduleHours: 0 });
        sendResponse({ ok: true, message: "已关闭定时巡检" });
      }
    });
    return true;
  }

  if (msg.type === "GET_SCHEDULE") {
    chrome.alarms.get(ALARM_NAME, (alarm) => {
      getStorage(["scheduleHours"]).then((res) => {
        sendResponse({
          ok: true,
          hours: res.scheduleHours || 0,
          nextRun: alarm ? alarm.scheduledTime : null
        });
      });
    });
    return true;
  }

  if (msg.type === "BCL_SAVE_CLOUD_TOKEN") {
    const allowedPrefixes = [
      "https://brandcitelab.com/",
      "https://www.brandcitelab.com/",
      "http://127.0.0.1:8000/",
      "http://localhost:8000/"
    ];
    const senderUrl = sender?.url || "";
    const token = typeof msg.token === "string" ? msg.token.trim() : "";
    if (!allowedPrefixes.some((p) => senderUrl.startsWith(p)) || !token.startsWith("bcl_")) {
      sendResponse({ ok: false });
      return true;
    }
    setStorage({ bclCloudToken: token }).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "DELETE_HISTORY") {
    getStorage(["patrolHistory"]).then(({ patrolHistory = [] }) => {
      const next = patrolHistory.filter((item) => item.id !== msg.id);
      setStorage({ patrolHistory: next }).then(() => sendResponse({ ok: true }));
    });
    return true;
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  const { savedConfig } = await getStorage(["savedConfig"]);
  if (savedConfig && savedConfig.platforms?.length && savedConfig.prompts?.length) {
    startBackgroundPatrol({ ...savedConfig, silentMode: true }, "alarm");
  }
});
