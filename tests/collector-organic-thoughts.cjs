// Exercise the installed MV3 content scripts in a disposable Chromium profile.
// No network response or app state supplies any of the thought text.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const dir = path.resolve(__dirname, "../extension");
const sites = {
  doubao: "https://www.doubao.com/chat/801",
  deepseek: "https://chat.deepseek.com/a/chat/s/thoughts",
  chatgpt: "https://chatgpt.com/c/thoughts",
  gemini: "https://gemini.google.com/app/thoughts",
};

function install(site) {
  const audit = (window.audit = {
    opened: [],
    closed: [],
    sources: [],
    unexpected: [],
  });
  const main = document.querySelector("main");
  main.innerHTML = {
    doubao: "<textarea data-testid=chat_input_input></textarea>",
    deepseek:
      '<textarea name=search placeholder="给 DeepSeek 发送消息 "></textarea>',
    chatgpt:
      '<form><div class="ProseMirror" contenteditable="true" role="textbox"></div></form>',
    gemini:
      '<rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"></div></rich-textarea>',
  }[site];
  const editor = main.querySelector("textarea,[contenteditable]");
  const allowed = new WeakSet();
  document.addEventListener(
    "click",
    (event) => {
      if (!event.composedPath().some((el) => allowed.has(el))) {
        audit.unexpected.push(event.target.outerHTML.slice(0, 150));
        event.preventDefault();
      }
    },
    true,
  );

  // Both kinds of disclosure may be needed for a single answer. A source
  // is returned only while the site's own search list or chip is open.
  function source(answer, body) {
    const link = document.createElement("a");
    link.href = "https://source.invalid/one";
    link.innerHTML = '<span class="title">书目</span>';
    link.dataset.rank = "1";
    const record = (show) => audit.sources.push(show ? "open" : "close");
    if (site === "doubao") {
      answer.insertAdjacentHTML(
        "afterbegin",
        '<div data-plugin-identifier=search_query_result_block><div class="flex flex-col gap-2 w-full">' +
          "<div data-copy-ignore class=cursor-pointer><div class=text-dbx-text-secondary>搜索 1 个关键词，参考 1 篇资料</div></div></div></div>",
      );
      const toggle = answer.querySelector("[data-copy-ignore]");
      const list = document.createElement("div");
      list.className = "container-layout";
      list.innerHTML = "<span data-testid=search_query>文献</span>";
      list.append(link);
      allowed.add(toggle);
      toggle.onclick = () => {
        record(!list.isConnected);
        if (list.isConnected) list.remove();
        else toggle.after(list);
      };
    }
    if (site === "gemini") {
      const chip = document.createElement("source-inline-chip");
      chip.innerHTML =
        "<button aria-haspopup=dialog aria-expanded=false>书目</button>";
      const card = document.createElement("span");
      card.className = "hover-card-container";
      card.role = "dialog";
      card.append(document.createElement("inline-source-card"));
      card.firstChild.append(link);
      chip.onmouseenter = () => {
        chip.firstChild.setAttribute("aria-expanded", "true");
        chip.append(card);
        record(true);
      };
      chip.onmouseleave = () => {
        chip.firstChild.setAttribute("aria-expanded", "false");
        card.remove();
        record(false);
      };
      body.append(chip);
    }
  }

  function pair(text, opened = false) {
    const turn = document.createElement("section");
    turn.dataset.turnKey = "fixture-" + main.children.length;
    turn.innerHTML = {
      doubao: `
        <div data-testid=send_message><div data-testid=message_text_content class=q></div></div>
        <div data-testid=receive_message class=a>
          <div class=message-node-cot-summary>
            <div class="group/thinking-box-root">
              <div data-thinking-box=content>
                <div data-thinking-box=title>
                  <div class="group/thinking-title cursor-pointer select-none toggle" style="cursor:pointer">
                    <span data-thinking-box=title-icon><svg data-testid=expand-result-btn style="display:none"></svg></span>已完成思考
                  </div>
                </div>
                <div class=detail data-thinking-box=step-message></div>
              </div>
            </div>
          </div>
          <div data-testid=message_text_content class=body></div>
        </div>`,
      deepseek: `
        <div class=ds-message><div class=ds-collapsible-text><div class=q></div></div></div>
        <div class="ds-message a">
          <div>
            <div style="cursor:pointer"><div style="cursor:pointer">
              <div class=ds-icon><svg width=12 height=12></svg></div>
              <span class=toggle>已思考（用时 2 秒）</span>
              <div class=ds-icon><svg width=12 height=12></svg></div>
            </div></div>
            <div class="ds-think-content"><div class="ds-markdown detail"></div></div>
          </div>
          <div class="ds-assistant-message-main-content ds-markdown body"></div>
        </div>`,
      chatgpt: `
        <div data-user-message-bubble><div data-search-result-target><div dir=auto class=q></div></div></div>
        <div data-turn-recap=initial><div><button data-turn-disclosure-button class=toggle>思考了 16s</button></div></div>
        <div data-history-section="recap:initial" data-open=false>
          <div data-transcript-key=chatgpt-reasoning-group-0><div data-markdown-text-style class=detail></div></div>
        </div>
        <div data-turn-response class=a>
          <div data-chatgpt-assistant-response data-final-response>
            <div data-response-body class=body></div>
          </div>
        </div>`,
      gemini: `
        <user-query><div class="query-text q"></div></user-query>
        <model-response class=a>
          <model-thoughts>
            <button class=toggle>Show thinking</button>
            <div class="thoughts-content detail"></div>
          </model-thoughts>
          <message-content class=body></message-content>
        </model-response>`,
    }[site];
    if (site === "chatgpt") turn.dataset.talvtTurnState = "streaming";
    turn.querySelector(".q").textContent = text;
    const answer = turn.querySelector(".a");
    const body = turn.querySelector(".body");
    body.textContent = "回答 " + text;
    // Even if a page has a lookalike near the ordinary answer, do not
    // interact with it, a form control or an ordinary hyperlink.
    body.insertAdjacentHTML("beforeend", "<button>展开思考</button>");
    if (text === "首问") source(answer, body);
    const toggle = turn.querySelector(".toggle");
    const detail = turn.querySelector(".detail");
    const history = turn.querySelector("[data-history-section]");
    const fragment = site === "deepseek" ? detail.parentElement : detail;
    const container = fragment.parentElement;
    allowed.add(toggle);
    let complete = false;
    function setOpen(show) {
      if (site === "gemini" || site === "chatgpt")
        toggle.setAttribute("aria-expanded", String(show));
      if (site === "gemini")
        toggle.textContent = show ? "Hide thinking" : "Show thinking";
      if (history) history.dataset.open = String(show);
      if (!show) return fragment.remove();
      container.append(fragment);
      // The second paragraph and link arrive after the expansion.
      detail.dataset.question = text;
      detail.innerHTML = "<p>公开摘要 " + text + "</p><p hidden>PRIVATE</p>";
      setTimeout(() => {
        if (detail.isConnected)
          detail.insertAdjacentHTML(
            "beforeend",
            "<p>核对结果 " +
              text +
              '<a href="https://notes.invalid/' +
              turn.dataset.turnKey +
              '?token=PRIVATE">注记</a></p>',
          );
      }, 180);
    }
    toggle.onclick = () => {
      if (!complete) audit.unexpected.push("clicked while generating");
      const show = !detail.isConnected;
      audit[show ? "opened" : "closed"].push(text);
      setOpen(show);
      // A harmless repaint of the preceding reply must not cancel the
      // current job between opening the panel and the late paragraph.
      if (show && text === "追问")
        turn.previousElementSibling
          .querySelector(".body")
          .append(document.createElement("span"));
    };
    setOpen(opened);
    main.insertBefore(turn, main.lastElementChild);
    setTimeout(() => {
      complete = true;
      if (site === "chatgpt") turn.dataset.talvtTurnState = "complete";
      answer.dataset.status = "complete";
    }, 170);
  }
  editor.onkeydown = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const text = editor.isContentEditable ? editor.innerText : editor.value;
    if (editor.isContentEditable) editor.replaceChildren();
    else editor.value = "";
    pair(text, ["已展开", "关闭思考时已展开"].includes(text));
  };
  pair("HISTORY_PRIVATE");
}

async function send(page, text) {
  const editor = page.locator("textarea,[contenteditable]");
  await editor.fill(text);
  await editor.press("Enter");
}

async function configure(panel, site, enabled, thought) {
  const result = await panel.evaluate(
    async ({ site, enabled, thought, url }) => {
      const change = await chrome.runtime.sendMessage({
        type: "organic.configure",
        site,
        enabled,
        thought,
      });
      if (!change.ok) throw Error(change.error);
      const [tab] = await chrome.tabs.query({ url });
      const ready = await chrome.tabs.sendMessage(tab.id, {
        type: "organic.handshake",
      });
      return ready.preferences;
    },
    { site, enabled, thought, url: sites[site] },
  );
  assert.deepEqual(result, { enabled, thought });
}

async function records(panel, site) {
  return panel.evaluate(async (site) => {
    const { items } = await chrome.runtime.sendMessage({
      type: "organic.list",
      site,
    });
    return Promise.all(
      items.map(async ({ id }) => {
        const { record } = await chrome.runtime.sendMessage({
          type: "organic.get",
          id,
        });
        return record;
      }),
    );
  }, site);
}

async function exercise(page, site) {
  for (const text of ["首问", "追问"]) {
    await send(page, text);
    await page
      .waitForFunction((t) => window.audit.closed.includes(t), text)
      .catch(async () =>
        assert.fail(
          site + " " + JSON.stringify(await page.evaluate(() => window.audit)),
        ),
      );
    if (text === "首问" && ["doubao", "gemini"].includes(site))
      await page.waitForFunction(() => window.audit.sources.includes("close"));
    assert.ok(
      await page.evaluate(() =>
        document.activeElement.matches("textarea,[contenteditable]"),
      ),
    );
  }
  await send(page, "接管");
  const detail = page.locator('[data-question="接管"]');
  await detail.hover();
  await page.mouse.wheel(0, 2);
  await detail.locator("a").waitFor();
  await page.waitForTimeout(800);
  assert.ok(await detail.isVisible());
  await page.mouse.move(1100, 620);
  await send(page, "已展开");
  const manual = page.locator('[data-question="已展开"]');
  await manual.locator("a").waitFor();
  await page.waitForTimeout(800);
  assert.ok(await manual.isVisible());
}

async function verify(inspect, panelUrl, site) {
  const all = await records(inspect, site);
  assert.equal(all.length, 2, site);
  assert.doesNotMatch(JSON.stringify(all), /PRIVATE|版本关系待确认/);
  const off = all.find((r) => !r.thought);
  assert.equal(off.messages.length, 4);
  assert.doesNotMatch(JSON.stringify(off), /公开摘要|核对结果|notes.invalid/);
  assert.ok(
    off.messages.every((m) => m.steps.every((s) => s.kind !== "thought")),
  );
  const record = all.find((r) => r.thought);
  assert.equal(record.site, site);
  assert.ok(record.automatic);
  assert.equal(record.messages.length, 8);
  const panel = await inspect.context().newPage();
  await panel.goto(panelUrl + "#organic=" + encodeURIComponent(record.id));
  await panel.getByRole("button", { name: "过程视图" }).click();
  for (const [i, text] of ["首问", "追问", "接管", "已展开"].entries()) {
    const [q, a] = record.messages.slice(i * 2);
    assert.equal(q.text, text);
    assert.equal(a.parentId, q.id);
    assert.equal(a.status, "complete");
    const cited = site === "gemini" && !i;
    assert.equal(a.text, "回答 " + text + (cited ? "书目" : ""));
    assert.deepEqual(
      a.links.map((l) => l.url),
      cited ? ["https://source.invalid/one"] : [],
    );
    if (!i && ["doubao", "gemini"].includes(site))
      assert.deepEqual(
        a.steps
          .filter((s) => s.kind === "search")
          .flatMap((s) => s.results.map((r) => r.url)),
        ["https://source.invalid/one"],
      );
    assert.doesNotMatch(a.gaps.join(), /思考详情未展开|未观察到页面展示的思考/);
    const steps = a.steps.filter((s) => s.kind === "thought");
    const thought = steps.map((s) => s.text).join("\n");
    const article = panel.locator("article:not(.user)").nth(i);
    const replay = await article.innerText();
    for (const marker of ["公开摘要 " + text, "核对结果 " + text]) {
      assert.equal(thought.split(marker).length, 2, site + " " + thought);
      assert.ok(replay.includes(marker), site + " " + replay);
    }
    const expected = "https://notes.invalid/fixture-" + (i + 5);
    assert.deepEqual(
      steps.flatMap((s) => s.links.map((l) => l.url)),
      [expected],
    );
    await article.locator(".org-step .org-link").click();
    assert.equal(
      await article.locator(".org-target a").getAttribute("href"),
      expected,
    );
  }
  await panel.close();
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
  ctx.setDefaultTimeout(8500);
  const errors = [];
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  try {
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const panelUrl = new URL("sidepanel.html", worker.url()).href;
    await ctx.route(/^https?:/, (route) => {
      const req = route.request();
      if (req.isNavigationRequest() && Object.values(sites).includes(req.url()))
        return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><meta charset=utf-8>
         <style>user-query,model-response,message-content,model-thoughts,rich-textarea {display:block} [contenteditable] {min-height:32px}</style>
         <main></main>`,
        });
      errors.push("Unexpected navigation or request " + req.url());
      return route.abort();
    });
    for (const [site, url] of Object.entries(sites)) {
      const page = await ctx.newPage();
      await page.goto(url);
      await page.mouse.move(1100, 620);
      await page.evaluate(install, site);
      await send(page, "DISABLED_PRIVATE");
      const panel = await ctx.newPage();
      await page.bringToFront();
      await panel.goto(panelUrl);
      await configure(panel, site, true, false);
      await send(page, "关闭思考");
      await page.waitForTimeout(1200);
      await send(page, "关闭思考时已展开");
      await page.waitForTimeout(500);
      await configure(panel, site, true, true);
      await panel.close();
      await exercise(page, site);
      const inspect = await ctx.newPage();
      await page.bringToFront();
      await inspect.goto(panelUrl);
      await configure(inspect, site, false, true);
      await send(page, "OFF_PRIVATE");
      assert.equal(page.url(), url);
      assert.deepEqual(await page.evaluate(() => window.audit), {
        opened: ["首问", "追问", "接管"],
        closed: ["首问", "追问"],
        sources: ["doubao", "gemini"].includes(site) ? ["open", "close"] : [],
        unexpected: [],
      });
      await page.close();
      await verify(inspect, panelUrl, site);
      await inspect.close();
    }
    assert.deepEqual(errors, []);
    console.log(
      "Passed four-site opt-in thought expansion, capture, takeover and offline replay.",
    );
  } finally {
    await ctx.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
