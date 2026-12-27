// Offline MV3 regression: the app rebuilds its unkeyed transcript on Send,
// a separate render from the later user echo. Only the latter may be saved.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const dir = path.resolve(__dirname, "../extension");
const sites = {
  doubao: ["https://www.doubao.com/chat/501", "/chat"],
  deepseek: ["https://chat.deepseek.com/a/chat/s/repaint", "/"],
  chatgpt: ["https://chatgpt.com/c/repaint", "/"],
  gemini: ["https://gemini.google.com/app/repaint", "/app"],
};

function install({ site, blank }) {
  const [composer, question, answer] = {
    doubao: [
      "<textarea data-testid=chat_input_input></textarea>",
      "<div data-testid=send_message><p data-testid=message_text_content></p></div>",
      "<div data-testid=receive_message><p data-testid=message_text_content></p></div>",
    ],
    deepseek: [
      "<textarea id=chat-input></textarea>",
      "<div class=ds-message><p class=ds-collapsible-text></p></div>",
      "<div class=ds-message><p class=ds-assistant-message-main-content></p></div>",
    ],
    chatgpt: [
      "<div id=prompt-textarea contenteditable=true></div>",
      "<div data-user-message-bubble><p data-search-result-target dir=auto></p></div>",
      "<div data-turn-response><p data-response-body></p></div>",
    ],
    gemini: [
      "<rich-textarea><div class=ql-editor contenteditable=true></div></rich-textarea>",
      "<user-query><p class=query-text></p></user-query>",
      "<model-response><message-content></message-content></model-response>",
    ],
  }[site];
  document.body.innerHTML = "<button>新对话</button><main></main>" + composer;
  const main = document.querySelector("main");
  const editor = document.querySelector("textarea,[contenteditable]");
  const next = location.pathname + "2";
  function pair(text, n) {
    const turn = document.createElement("section");
    turn.innerHTML = question + answer;
    turn.firstChild.firstChild.textContent = text;
    turn.lastChild.firstChild.textContent = "回答 " + n;
    turn.lastChild.dataset.status = "complete";
    main.append(turn);
  }
  pair("HISTORY_PRIVATE", 0);
  window.echoes = 0;
  document.querySelector("button").onclick = () => {
    // A SPA may keep the previous rows visible until the first new reply.
    history.pushState({}, "", blank);
  };
  editor.onkeydown = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const text = editor.isContentEditable ? editor.innerText : editor.value;
    if (editor.isContentEditable) editor.replaceChildren();
    else editor.value = "";
    main.replaceChildren(...main.cloneNode(true).children);
    if (!text) return;
    // A lazy prepend grows the list without advancing its tail.
    if (!window.echoes) {
      pair("LAZY_PRIVATE", 0);
      main.prepend(main.lastElementChild);
    }
    // Wait longer than the content script's 160 ms scan debounce.
    setTimeout(() => {
      if (location.pathname === blank) {
        main.replaceChildren();
        history.replaceState({}, "", next);
      }
      pair(text, ++window.echoes);
    }, 310);
  };
}

async function exercise(ctx, panel, site, [url, blank]) {
  const page = await ctx.newPage();
  await page.goto(url);
  await page.evaluate(install, { site, blank });
  await panel.evaluate(
    async ({ site, url }) => {
      const result = await chrome.runtime.sendMessage({
        type: "organic.configure",
        site,
        enabled: true,
        thought: true,
      });
      if (!result.ok) throw Error(result.error);
      const [tab] = await chrome.tabs.query({ url });
      const ready = await chrome.tabs.sendMessage(tab.id, {
        type: "organic.handshake",
      });
      if (!ready.preferences?.enabled) throw Error("Not enabled " + site);
    },
    { site, url },
  );
  const records = () =>
    panel.evaluate(async (site) => {
      const api = (args) => chrome.runtime.sendMessage({ site, ...args });
      const { items } = await api({ type: "organic.list" });
      return Promise.all(
        items.map(
          async ({ id }) => (await api({ type: "organic.get", id })).record,
        ),
      );
    }, site);
  const input = page.locator("textarea,[contenteditable]");
  await input.press("Enter"); // rejected empty send, old transcript repainted
  await input.fill("DRAFT_PRIVATE");
  await page.waitForTimeout(400);
  assert.deepEqual(await records(), [], site);

  const prompts = ["首问", "追问", "追问", "新会话首问"];
  for (const [i, prompt] of prompts.entries()) {
    // Send again immediately, before the usual debounced scan.
    if (i === 3) await page.getByRole("button", { name: "新对话" }).click();
    await input.fill(prompt);
    await input.press("Enter");
    await page.waitForFunction((n) => window.echoes === n, i + 1);
  }
  let saved;
  for (let i = 0; i < 50; i++) {
    saved = await records();
    if (saved.reduce((n, s) => n + s.messages.length, 0) >= 8) break;
    await page.waitForTimeout(80);
  }
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE/, site);
  assert.equal(saved.length, 2, site);
  const first = new URL(url).pathname;
  for (const [path, ids] of [
    [first, [0, 1, 2]],
    [first + "2", [3]],
  ]) {
    const record = saved.find((r) => r.path === path);
    assert.deepEqual(
      record?.messages.map((m) => m.text),
      ids.flatMap((i) => [prompts[i], "回答 " + (i + 1)]),
      site + " " + path,
    );
    for (const [i, message] of record.messages.entries())
      if (i) assert.equal(message.parentId, record.messages[i - 1].id);
  }
  await page.close();
}

(async () => {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    args: [
      "--disable-extensions-except=" + dir,
      "--load-extension=" + dir,
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  try {
    ctx.setDefaultTimeout(6000);
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const panel = await ctx.newPage();
    await panel.goto(new URL("sidepanel.html", worker.url()).href);
    await ctx.route(/^https?:/, (route) =>
      route.request().isNavigationRequest()
        ? route.fulfill({
            contentType: "text/html",
            body: "<!doctype html><style>user-query,model-response,message-content,[contenteditable]{display:block;min-height:32px}</style>",
          })
        : route.abort(),
    );
    for (const [site, settings] of Object.entries(sites))
      await exercise(ctx, panel, site, settings);
    console.log(
      "Passed four-site unkeyed redraw, repeated sends and chat isolation.",
    );
  } finally {
    await ctx.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
