// Dedicated Electron main process for 6-platform browser collection.
// Uses isolated or desktop Chromium partitions without ever opening the upstream server database.
const { app, session, BrowserWindow } = require("electron");
const { join } = require("node:path");
const { existsSync, mkdirSync } = require("node:fs");
const { setTimeout: sleep } = require("node:timers/promises");

const SUPPORTED = ["doubao", "deepseek", "kimi", "yuanbao", "chatgpt", "perplexity"];
const [profile, platform] = process.argv.slice(2);
const base = app.getPath("appData");
const desktop = existsSync(join(base, "GEOPulse Desktop")) ? "GEOPulse Desktop" : "BrandCiteLab Desktop";
const root = join(base, profile === "desktop" ? desktop : "BrandCiteLab Risk Lab");
const account = platform + "_01";
const fail = (code, error) => ({ ok: false, code, error });

let finishing = false;
let onCancel;
const done = (data) => {
  if (finishing) return;
  finishing = true;
  if (data.raw) require("./clean.cjs").clean(data.raw, platform);
  process.send(data, () => app.exit());
};

process.on("disconnect", () => app.exit());
process.on("message", (message) => {
  if (!message.cancel) return;
  if (onCancel) void onCancel();
  else done(fail("CANCELLED", "已取消"));
});
app.on("window-all-closed", () => {});

if (!SUPPORTED.includes(platform) || !["desktop", "isolated"].includes(profile)) {
  done(fail("INVALID_TARGET", "不支持的平台或会话"));
} else if (profile === "desktop" && !existsSync(join(root, "Partitions", account))) {
  done(fail("MISSING_PROFILE", "没有找到桌面版对应平台账号分区，请改用独立登录模式"));
} else {
  if (profile === "isolated") mkdirSync(root, { recursive: true, mode: 0o700 });
  app.setPath("userData", root);
  app.setPath("sessionData", root);
  if (!app.requestSingleInstanceLock()) {
    done(fail("PROFILE_BUSY", "桌面应用或其他采集任务正在使用该会话，请关闭后再试"));
  } else {
    process.once("message", (args) => {
      if (!args.cancel) run(args).then(done, () => done(fail("WORKER_ERROR", "无法启动采集窗口")));
    });
    process.send({ ready: true });
  }
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function run({ mode, scripts, rule, threadUrl, showWindow = false }) {
  await app.whenReady();
  const partition = session.fromPartition("persist:" + account);
  partition.setPermissionRequestHandler((_web, _permission, callback) => callback(false));
  const win = new BrowserWindow({
    show: mode === "login" || Boolean(showWindow),
    width: 1240,
    height: 900,
    title: `${rule.name} · ${profile === "desktop" ? "桌面版会话" : "独立会话"}`,
    webPreferences: {
      session: partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  const web = win.webContents;
  web.setWindowOpenHandler(() => ({ action: "deny" }));
  const exec = (script) => web.executeJavaScript(script);

  if (threadUrl && (!["collect","recover"].includes(mode) || !rule.archivePermalinkRegex || !new RegExp(rule.archivePermalinkRegex).test(threadUrl)))
    return fail("INVALID_THREAD","会话地址不匹配");
  const targetUrl = threadUrl || ( mode === "login" && platform === "chatgpt" ? "https://chatgpt.com/auth/login" : rule.url);
  let timer;
  try {
    await Promise.race([
      win.loadURL(targetUrl, { userAgent: UA }),
      new Promise((_, reject) => {
        timer = setTimeout(reject, 30000);
      }),
    ]);
  } catch {
    return fail("LOAD_FAILED", "打开 " + rule.name + " 失败，请检查网络或代理");
  } finally {
    clearTimeout(timer);
  }

  if (mode === "login") {
    if (!win.isDestroyed()) await new Promise((resolve) => win.once("closed", resolve));
    await partition.cookies.flushStore();
    partition.flushStorageData();
    return { ok: true, status: "closed" };
  }

  await sleep(2500);
  let status = await exec(scripts.inspect);
  for (let i = 0; i < 3 && ["unknown", "composer"].includes(status); i++) {
    await sleep(900);
    status = await exec(scripts.inspect);
  }

  const allowedOrigins = [new URL(rule.url).origin];
  if (Array.isArray(rule.altHosts)) {
    for (const h of rule.altHosts) allowedOrigins.push("https://" + h);
  }
  const currentOrigin = new URL(web.getURL()).origin;
  if (!allowedOrigins.includes(currentOrigin)) return fail("WRONG_ORIGIN", "已离开目标平台");
  if (mode === "inspect") return { ok: true, status };
  if (["login", "guest"].includes(status)) {
    return fail("LOGIN_REQUIRED", "请在登录窗口完成 " + rule.name + " 登录");
  }

  if(mode==="recover"){
    if(platform!=="deepseek" || !threadUrl || !scripts.recover) return fail("INVALID_THREAD","无法回读");
    const read = async()=>exec(`(()=>{
      const normalize=s=>s.replace(/\\s+/g," ").trim();
      if(location.origin+location.pathname!==${JSON.stringify(threadUrl)})return {reason:"wrong_url"};
      const turns=[...document.querySelectorAll(".ds-message")].filter(e=>e.getClientRects().length);
      const {prompt,previous}=${JSON.stringify(scripts.recover)};
      const matches=(i,s)=>normalize(turns.at(i)?.innerText||"")===normalize(s);
      if(!matches(-4,previous)||!matches(-2,prompt))return {reason:"turns="+turns.length+",previous="+matches(-4,previous)+",last="+matches(-2,prompt)+",original="+matches(-2,previous)};
      const answer=turns.at(-1).querySelector(".ds-assistant-message-main-content")?.innerText.trim();
      return {answer};
    })()`);
    const first=await read();
    await sleep(3000);
    const last=await read();
    if(!last.answer || first.answer!==last.answer) return fail("UNVERIFIED_THREAD",last.reason || "回答尚未稳定");
    return {ok:true,answer:last.answer,conversationUrl:threadUrl,streamComplete:false,queries:[],results:[],citations:[],warnings:["仅收到页面回答，历史会话回读，未验证流结束"],finishedAt:new Date().toISOString()};
  }

  const toggle = (state) =>
    exec(
      `(()=>{const el=[...document.querySelectorAll('.ds-toggle-button[aria-pressed]')].find(e=>e.getClientRects().length&&/^(智能搜索|联网搜索|Search)$/i.test(e.innerText.trim())); if(!el ||el.getAttribute('aria-pressed')==='${state}')return false;el.click();return true;})()`,
    );

  const staged = await exec(scripts.prepare);
  if (!staged.ok) return staged;
  const changed = platform === "deepseek" && (await toggle(true));
  const raw = {};

  const snapshot = async () => {
    if (web.isDestroyed()) return;
    const url = new URL(web.getURL());
    if (rule.archivePermalinkRegex && new RegExp(rule.archivePermalinkRegex, "i").test(url.origin + url.pathname)) {
      raw.conversationUrl = url.origin + url.pathname;
    } else {
      raw.conversationUrl = url.origin + url.pathname;
    }
    if (!allowedOrigins.includes(url.origin)) return;

    const selectors = JSON.stringify(rule.messageSelectors || [".markdown"]);
    const dom = await exec(`(()=>{
      const sels = ${selectors};
      let last = null;
      for (const s of sels) {
        const nodes = document.querySelectorAll(s);
        if (nodes.length) { last = nodes[nodes.length - 1]; break; }
      }
      const data = { fetchSseBodies: window.__GP_SSE_BODIES__ || [] };
      if (!last) return data;
      const clone = last.cloneNode(true);
      clone.querySelectorAll('style,script,svg,img,iframe,video,audio,object,embed').forEach(el => el.remove());
      for (const el of clone.querySelectorAll('*')) {
        for (const key of el.getAttributeNames()) {
          if (!['href','data-testid','data-copy-href','data-copy-label','data-url','class','title','aria-label','aria-hidden'].includes(key)) {
            el.removeAttribute(key);
          }
        }
      }
      return { ...data, text: last.innerText, html: clone.innerHTML };
    })()`);
    raw.dom = dom;
  };

  let readCapture;
  try {
    readCapture = await observe(web.debugger, rule, allowedOrigins);
    await exec(scripts.watch);
    const sent = await exec(scripts.submit);
    if (!sent.ok) return sent;
    if (sent.enter && platform==="deepseek" && threadUrl && web.getURL().split(/[?#]/)[0]===threadUrl) {
      web.sendInputEvent({type:"keyDown",keyCode:"Enter"});
      web.sendInputEvent({type:"keyUp",keyCode:"Enter"});
    }
    onCancel = async () => {
      await snapshot().catch(() => {});
      done({ ...fail("CANCELLED", "已停止采集，请核对平台原会话"), raw });
    };
    const reply = await exec(scripts.read);
    raw.page = reply.data;
    raw.cdpBodies = await readCapture();
    await snapshot();
    if (raw.dom?.fetchSseBodies?.length) delete raw.page?.fetchSseBodies;
    if (!reply.ok) return { ...fail(reply.code, reply.error), raw };
    return { ok: true, raw };
  } catch {
    await snapshot().catch(() => {});
    raw.cdpBodies ??= await readCapture?.().catch(() => []);
    return { ...fail("CAPTURE_INTERRUPTED", "采集中断，请核对平台原会话"), raw };
  } finally {
    onCancel = null;
    if (changed && !web.isDestroyed() && allowedOrigins.includes(new URL(web.getURL()).origin)) {
      await toggle(false).catch(() => {});
      await sleep(300);
    }
  }
}

async function observe(dbg, rule, allowedOrigins) {
  const active = new Set(),
    pending = [];
  try {
    dbg.attach("1.3");
    await dbg.sendCommand("Network.enable", {
      maxResourceBufferSize: 33554432,
      maxTotalBufferSize: 67108864,
    });
    dbg.on("message", (_event, name, params) => {
      const id = params.requestId;
      if (name === "Network.requestWillBeSent") {
        const url = URL.parse(params.request.url);
        if (!url) return;
        const patterns = rule.sseUrlPatterns || [];
        if (
          params.request.method === "POST" &&
          allowedOrigins.includes(url.origin) &&
          patterns.some((p) => url.pathname.includes(p))
        ) {
          active.add(id);
        }
      }
      if (name === "Network.loadingFinished" && active.delete(id)) {
        pending.push(
          dbg
            .sendCommand("Network.getResponseBody", { requestId: id })
            .then((r) => (r.base64Encoded ? Buffer.from(r.body, "base64").toString("utf8") : r.body))
            .catch(() => null),
        );
      }
      if (name === "Network.loadingFailed") active.delete(id);
    });
  } catch {
    /* fetch observer remains available */
  }
  return async () => {
    for (let i = 0; i < 100 && active.size; i++) await sleep(300);
    const copies = await Promise.all(pending);
    if (dbg.isAttached()) dbg.detach();
    return copies.filter(Boolean);
  };
}
