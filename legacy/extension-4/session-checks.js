const sessionChecks = new Map();
const loginDestinations = new Map(Array.from(document.querySelectorAll("#platform-logins a"),
  a => [a.dataset.platform, a.href]));
const sessionLabels = {
  pending: "检测中…", ready: "会话可复用", login: "需要登录", guest: "页面有登录入口", composer: "可尝试提问 · 登录待确认", unknown: "未能确认"
};
const checkLifetime = 120000;

function paintSessionChecks() {
  const wrap = document.getElementById("session-checks");
  let checking = false, warning = false;
  for (const cb of document.querySelectorAll("#plat-grid input")) {
    const chip = cb.closest("label");
    const state = sessionChecks.get(cb.value);
    const row = document.getElementById("session-" + cb.value);
    if (!cb.checked) {
      delete chip.dataset.session;
      row?.remove();
      continue;
    }
    const status = state?.status || "pending";
    checking ||= status === "pending";
    warning ||= status === "login" || status === "guest";
    chip.dataset.session = status;
    const item = row || document.createElement("div");
    if (!row) {
      item.id = "session-" + cb.value;
      item.className = "session-row";
      const name = document.createElement("strong");
      name.textContent = chip.innerText.trim();
      const label = document.createElement("span");
      label.className = "session-state";
      const login = document.createElement("a");
      login.href = loginDestinations.get(cb.value);
      login.target = "_blank";
      login.rel = "noopener noreferrer";
      login.textContent = "去登录 ↗";
      login.onclick = () => { stateForLogin.add(cb.value); };
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "mini-btn";
      retry.textContent = "重新检测";
      retry.onclick = () => checkSession(cb, true);
      item.append(name, label, login, retry);
      wrap.append(item);
    }
    item.dataset.status = status;
    item.querySelector("span").textContent = sessionLabels[status];
    item.querySelector("a").hidden = !["login","guest","unknown","composer"].includes(status);
    item.querySelector("a").textContent = ["login","guest"].includes(status) ? "去登录 ↗" : "查看页面 ↗";
    item.querySelector("button").disabled = status === "pending";
  }
  document.getElementById("session-warning").hidden = !warning;
  const start = document.getElementById("btn-start");
  start.disabled = checking;
  start.textContent = checking ? "正在检测平台…" : warning ? "仍按所选平台巡检" : "启动并行巡检";
}

const stateForLogin = new Set();
async function checkSession(cb, force = false) {
  const key = cb.value;
  const prior = sessionChecks.get(key);
  if (prior?.status === "pending" || (!force && prior && Date.now() - prior.at < checkLifetime)) return;
  sessionChecks.set(key, {status:"pending"});
  paintSessionChecks();
  let status = "unknown";
  try {
    const { id:windowId } = await chrome.windows.getCurrent();
    const result = await chrome.runtime.sendMessage({type:"CHECK_PLATFORM_SESSION", platform:key, windowId});
    if (["ready","login","composer","guest"].includes(result?.status)) status = result.status;
  } catch { /* A worker restart leaves the check inconclusive. */ }
  sessionChecks.set(key, {status, at:Date.now()});
  paintSessionChecks();
}

function updateSessionChecks() {
  for (const cb of document.querySelectorAll("#plat-grid input:checked")) checkSession(cb);
  paintSessionChecks();
}

window.addEventListener("focus", () => {
  for (const key of stateForLogin) {
    const cb = document.querySelector('#plat-grid input[value="' + key + '"]');
    if (cb?.checked) checkSession(cb, true);
  }
  stateForLogin.clear();
});
