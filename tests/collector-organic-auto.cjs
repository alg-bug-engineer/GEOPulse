// Isolated Chrome profile. Every Doubao page and reply is synthesized offline.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");

const base = "https://www.doubao.com";
const dir = path.resolve(__dirname, "../extension");
const fixture = `<!doctype html><meta charset=utf-8><main></main>
<button id="new">新对话</button>
<button id="old">旧对话</button>
<button data-testid=suggest_message_item>推荐问题</button>
<textarea data-testid=chat_input_input></textarea>
<button data-testid=chat_input_send_button>发送</button>
<script>
const main = document.querySelector("main"), editor = document.querySelector("textarea");
let next = 100;
function pair(text) {
  const q = document.createElement("div"), a = document.createElement("div");
  q.dataset.testid = "send_message";
  q.innerHTML = '<div data-testid=message_text_content></div>';
  q.firstChild.textContent = text;
  a.dataset.testid = "receive_message";
  a.dataset.status = "complete";
  a.innerHTML = '<div class="group/thinking-box-root"><div data-thinking-box=content><span data-thinking-box=title>已完成思考</span><div data-thinking-box=step-message>可见思考</div></div></div><div data-testid=message_text_content></div>';
  a.lastChild.textContent = "答 " + text;
  main.append(q, a);
}
function send(text = editor.value) {
  if (!text) return;
  editor.value = "";
  if (location.pathname !== "/chat") return pair(text);
  // The SPA may update both temporary and permanent addresses before
  // rendering the first user bubble. No editor reads can resolve this.
  const id = ++next;
  history.pushState({}, "", "/chat/local_" + id);
  // Some pages mount an optimistic question first, then replace the entire
  // row (without stable message IDs) as the permanent route arrives.
  if (text === "推荐问题") {
    pair(text);
    // Live Doubao mounts an answer placeholder *before* assigning the ID.
    // It can re-create both message rows and then replace the answer again.
    const placeholder = () => {
      main.lastChild.removeAttribute("data-status");
      main.lastChild.innerHTML = "<div> </div>";
      main.lastChild.style.minHeight = "24px";
    };
    placeholder();
    setTimeout(() => {
      history.replaceState({}, "", "/chat/" + id);
      main.replaceChildren();
      pair(text);
      placeholder();
      setTimeout(() => {
        const previousQuestion = main.firstChild;
        main.replaceChildren();
        pair(text);
        main.firstChild.replaceWith(previousQuestion);
      }, 220);
    }, 70);
    return;
  }
  requestAnimationFrame(() => {
    history.replaceState({}, "", "/chat/" + id);
    setTimeout(() => pair(text), 100);
  });
}
document.querySelector("#new").onclick = () => {
  history.pushState({}, "", "/chat");
  main.replaceChildren();
};
document.querySelector("#old").onclick = () => {
  history.pushState({}, "", "/chat/300");
  main.replaceChildren();
  pair("OLD_PRIVATE");
};
document.querySelector("[data-testid=chat_input_send_button]").onclick = () => send();
document.querySelector("[data-testid=suggest_message_item]").onclick = e => send(e.target.textContent);
editor.onkeydown = e => {if (e.key === "Enter") {e.preventDefault(); send();}};
if (location.pathname !== "/chat") pair("HISTORY_PRIVATE");
</script>`;

// Read committed data while no side panel is running. This must never open
// a new database before the worker has created its schema.
async function readArchive(worker) {
  return worker.evaluate(async () => {
    const name = "collector-organic";
    if (!(await indexedDB.databases()).some((db) => db.name === name))
      return [];
    const result = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await result(indexedDB.open(name));
    try {
      const tx = db.transaction(["sessions", "messages"]);
      const sessions = await result(tx.objectStore("sessions").getAll());
      return await Promise.all(
        sessions.map(async ({ id, path }) => {
          const range = IDBKeyRange.bound([id], [id, []]);
          const messages = await result(
            tx.objectStore("messages").getAll(range),
          );
          return { path, messages: messages.sort((a, b) => a.index - b.index) };
        }),
      );
    } finally {
      db.close();
    }
  });
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "organic-auto-"));
  const errors = [];
  let ctx, worker;
  async function launch({ reloadTest = false } = {}) {
    ctx = await chromium.launchPersistentContext(profile, {
      executablePath: chromium.executablePath(),
      args: [
        "--disable-extensions-except=" + dir,
        "--load-extension=" + dir,
        "--host-resolver-rules=MAP * ~NOTFOUND",
        // Chromium's Extensions.loadUnpacked test API runs over Playwright's
        // private pipe, only on the first disposable, offline browser launch.
        ...(reloadTest ? ["--enable-unsafe-extension-debugging"] : []),
      ],
    });
    ctx.setDefaultTimeout(6000);
    ctx.on("page", (page) =>
      page.on("pageerror", (e) => errors.push(e.message)),
    );
    await ctx.route(/^https?:/, (route) => {
      const url = route.request().url();
      if (url.startsWith(base + "/chat"))
        return route.fulfill({ contentType: "text/html", body: fixture });
      errors.push("Unexpected request " + url);
      return route.abort();
    });
    worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  }
  async function openChat(suffix = "") {
    const page = await ctx.newPage();
    await page.goto(base + "/chat" + suffix);
    await page.bringToFront();
    return page;
  }
  async function reloadExtension() {
    const cdp = await ctx.browser().newBrowserCDPSession();
    const [replacement] = await Promise.all([
      ctx.waitForEvent("serviceworker"),
      cdp.send("Extensions.loadUnpacked", { path: dir }),
    ]);
    await cdp.detach();
    worker = replacement;
  }
  async function openPanel(target) {
    const panel = await ctx.newPage();
    await panel.goto(new URL("sidepanel.html", worker.url()).href);
    await target.bringToFront();
    // A background extension tab stands in for Chrome's native side panel.
    // Its controls must not take active-tab focus away from the target.
    await panel.evaluate(() => document.getElementById("goOrganic").click());
    return panel;
  }
  async function expectState(panel, state) {
    await panel
      .waitForFunction(
        (s) => document.getElementById("organicState").textContent === s,
        state,
      )
      .catch(async () => {
        assert.fail(
          "Expected " +
            state +
            " in " +
            (await panel.locator("#organicControl").innerText()),
        );
      });
  }
  async function toggle(panel, id, enabled) {
    const selector = "#organic" + id;
    await panel.waitForFunction(
      (s) => !document.querySelector(s).disabled,
      selector,
    );
    const input = panel.locator(selector);
    assert.equal(await input.isChecked(), !enabled);
    await input.evaluate((el) => el.click());
    await panel.waitForFunction(
      async ({ selector, enabled, key }) => {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        const status = await chrome.runtime.sendMessage({
          type: "organic.status",
          tabId: tab.id,
        });
        const input = document.querySelector(selector);
        return (
          status.preferences?.[key] === enabled &&
          !input.disabled &&
          input.checked === enabled
        );
      },
      { selector, enabled, key: id === "Start" ? "enabled" : "thought" },
    );
  }
  async function send(page, text, button = false) {
    const editor = page.locator("textarea");
    await editor.fill(text);
    if (button) await page.getByTestId("chat_input_send_button").click();
    else await editor.press("Enter");
  }
  async function saved(id, text, thought = true) {
    let archive;
    for (let i = 0; i < 80; i++) {
      archive = await readArchive(worker);
      const record = archive.find(
        (r) =>
          r.path === "/chat/" + id &&
          r.messages.some((m) => m.text === "答 " + text),
      );
      if (record) {
        const answer = record.messages.find((m) => m.text === "答 " + text);
        assert.equal(JSON.stringify(answer).includes("可见思考"), thought);
        assert.ok(
          record.messages.some(
            (m) =>
              m.role === "user" && m.text === text && m.id === answer.parentId,
          ),
        );
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
    const grants = await worker.evaluate(() =>
      chrome.storage.session.get("organic.tabs"),
    );
    assert.fail(
      "Missing " + text + " " + JSON.stringify({ archive, grants, errors }),
    );
  }
  try {
    await launch({ reloadTest: true });
    const chat = await openChat("/200");
    const initial = await openPanel(chat);
    await expectState(initial, "已连接");
    await chat.evaluate(() => history.pushState({}, "", "/other"));
    await expectState(initial, "非对话页");
    await chat.evaluate(() => {
      const prompt = document.createElement("div");
      prompt.id = "challenge-stage";
      prompt.textContent = "验证";
      document.body.append(prompt);
      history.pushState({}, "", "/chat/200");
    });
    await expectState(initial, "验证中");
    await chat.locator("#challenge-stage").evaluate((el) => el.remove());
    await initial.evaluate(() =>
      document.getElementById("organicRetry").click(),
    );
    await expectState(initial, "已连接");
    const elsewhere = await ctx.newPage();
    await elsewhere.bringToFront();
    await expectState(initial, "未打开对话页");
    await elsewhere.close();
    await chat.bringToFront();
    await expectState(initial, "已连接");
    await initial.close();
    await chat.locator("textarea").fill("DRAFT_PRIVATE");

    // Reinstall the same unpacked build without refreshing the old document.
    // A missing receiver must recover automatically and keep the unsent draft.
    await reloadExtension();
    await chat.evaluate(() => {
      const button = document.createElement("button");
      button.dataset.testid = "to_login_button";
      button.textContent = "登录";
      document.body.append(button);
    });
    const panel = await openPanel(chat);
    await expectState(panel, "请先登录");
    assert.equal(await panel.locator("#organicRetry").isVisible(), true);
    await chat.getByTestId("to_login_button").evaluate((el) => el.remove());
    await expectState(panel, "已连接");
    assert.equal(await chat.locator("textarea").inputValue(), "DRAFT_PRIVATE");
    assert.equal(await panel.locator("#organicSave").isEnabled(), true);
    assert.equal(
      await panel.locator("#organicStart").getAttribute("role"),
      "switch",
    );
    await send(chat, "DISABLED_PRIVATE");
    await toggle(panel, "Thought", true);
    await toggle(panel, "Start", true);
    await expectState(panel, "等待发送");
    await chat.locator("textarea").fill("DRAFT_PRIVATE");
    await chat.evaluate(() => pair("LAZY_HISTORY_PRIVATE"));
    assert.deepEqual(await readArchive(worker), []);

    // Keep the panel open for the exact ended-on-navigation regression.
    await chat.locator("#new").click();
    await send(chat, "新问题");
    await saved(101, "新问题");
    await expectState(panel, "记录中");
    await panel.locator("#organicLibrary .org-entry").first().waitFor();
    assert.equal(await panel.locator("#savedCount").isVisible(), false);
    await chat.locator("#new").click();
    await chat.getByTestId("suggest_message_item").click();
    await saved(102, "推荐问题");
    await expectState(panel, "记录中");
    assert.doesNotMatch(
      await panel.locator("#organicControl").innerText(),
      /请重新开启记录/,
    );
    await panel.close();

    // A send attempt without an echo must never authorize a row in the old
    // conversation that opens next. No extension page is open from here.
    await chat.locator("#new").click();
    await chat.getByTestId("chat_input_send_button").click();
    await chat.locator("#old").click();
    await chat.waitForTimeout(400);
    assert.doesNotMatch(JSON.stringify(await readArchive(worker)), /PRIVATE/);

    // Automatic reinjection after an extension update, with no panel open.
    // Probe only for readiness. Do not invoke the panel's repair operation.
    await reloadExtension();
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      for (let i = 0; i < 50; i++) {
        const probe = await chrome.tabs
          .sendMessage(tab.id, { type: "organic.probe" })
          .catch(() => null);
        if (probe?.ok) return;
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      throw Error("No automatic reinjection after extension reload");
    });
    assert.equal(
      await chat.getByTestId("send_message").innerText(),
      "OLD_PRIVATE",
    );
    await send(chat, "旧对话中的新问题", true);
    await saved(300, "旧对话中的新问题");
    await chat.reload();
    await send(chat, "刷新后的问题");
    await saved(300, "刷新后的问题");
    const other = await openChat("/400");
    await send(other, "另一个标签页");
    await saved(400, "另一个标签页");
    await chat.bringToFront();
    await send(chat, "切回继续");
    await saved(300, "切回继续");

    // Simulate native panel opening while Doubao remains the active tab.
    // The switch is already on. We must land on the recorder without any
    // click on the navigation bar or interception of a subsequent choice.
    const controls = await ctx.newPage();
    await chat.bringToFront();
    await controls.goto(new URL("sidepanel.html", worker.url()).href);
    await controls.locator("#organicControl").waitFor({ state: "visible" });
    await expectState(controls, "记录中");
    await toggle(controls, "Start", false);
    await toggle(controls, "Thought", false);
    await controls.close();
    await send(chat, "STOPPED_PRIVATE");
    await other.bringToFront();
    await send(other, "OTHER_STOPPED_PRIVATE");
    await other.waitForTimeout(450);
    assert.doesNotMatch(JSON.stringify(await readArchive(worker)), /PRIVATE/);
    await ctx.close();

    await launch();
    const after = await openChat("/500");
    const settings = await openPanel(after);
    await expectState(settings, "已连接");
    await send(after, "OFF_ON_RESTART_PRIVATE");
    assert.equal(await settings.locator("#organicThought").isChecked(), false);
    await toggle(settings, "Start", true);
    await settings.close();
    await ctx.close();

    // No panel has ever been opened since this browser startup.
    await launch();
    const fresh = await openChat("/600");
    await send(fresh, "重启后的问题");
    await saved(600, "重启后的问题", false);
    const archive = await readArchive(worker);
    assert.doesNotMatch(JSON.stringify(archive), /PRIVATE/);
    // Refreshing /300 and returning to its tab must append in order to the
    // same local record. The two new chats must never share a record.
    assert.deepEqual(archive.map((r) => r.path).sort(), [
      "/chat/101",
      "/chat/102",
      "/chat/300",
      "/chat/400",
      "/chat/600",
    ]);
    assert.deepEqual(
      archive.find((r) => r.path === "/chat/300").messages.map((m) => m.text),
      [
        "旧对话中的新问题",
        "答 旧对话中的新问题",
        "刷新后的问题",
        "答 刷新后的问题",
        "切回继续",
        "答 切回继续",
      ],
    );
    assert.equal(archive.flatMap((r) => r.messages).length, 14);
    assert.deepEqual(errors, []);
    console.log(
      "Organic automatic recording, panel state, SPA navigation, tabs, restart and privacy passed",
    );
  } finally {
    await ctx?.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
