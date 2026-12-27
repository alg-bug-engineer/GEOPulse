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
const regular = ["首问", "追问", "接管", "已展开"];
const rapid = ["首问", "追问", "再问", "补问"];
const extra = (site) => (site === "doubao" ? ["嵌套检索"] : []);

function install({ site, next, rapid }) {
  const audit = (window.audit = {
    opened: [],
    closed: [],
    sources: [],
    nested: [],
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
  const reset = document.createElement("button");
  reset.textContent = "新对话";
  allowed.add(reset);
  document.body.prepend(reset);
  let fresh = false;
  reset.onclick = () => {
    history.pushState(
      {},
      "",
      { doubao: "/chat", deepseek: "/", chatgpt: "/", gemini: "/app" }[site],
    );
    for (const turn of main.querySelectorAll("section")) turn.remove();
    fresh = true;
  };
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
  function source(answer, body, key) {
    const link = document.createElement("a");
    link.href = "https://source.invalid/" + key + "?token=PRIVATE";
    link.innerHTML = '<span class="title">书目</span>';
    link.dataset.rank = "1";
    const record = (show) =>
      audit.sources.push((show ? "open " : "close ") + key);
    if (site === "doubao") {
      answer.insertAdjacentHTML(
        "afterbegin",
        '<div data-plugin-identifier=search_query_result_block><div class="flex flex-col gap-2 w-full">' +
          "<div data-copy-ignore class=cursor-pointer><div class=text-dbx-text-secondary>搜索 1 个关键词，参考 1 篇资料</div></div></div></div>",
      );
      const toggle = answer.querySelector("[data-copy-ignore]");
      const list = document.createElement("div");
      list.className = "container-layout";
      list.innerHTML = "<span data-testid=search_query>文献" + key + "</span>";
      list.append(link);
      allowed.add(toggle);
      toggle.onclick = () => {
        record(!list.isConnected);
        if (list.isConnected) list.remove();
        else toggle.after(list);
      };
    }
    if (site === "deepseek") {
      answer.insertAdjacentHTML(
        "beforeend",
        '<div style="cursor:pointer"><div class=site_logo_back>◉</div><span>1 个网页</span></div>',
      );
      const toggle = answer.lastChild.lastChild;
      const drawer = document.createElement("div");
      drawer.className = "scrollable";
      drawer.setAttribute("aria-hidden", "false");
      drawer.innerHTML =
        "<div><div><div role=heading>搜索结果</div></div><div class=ds-scroll-area></div></div>";
      link.innerHTML =
        "<span class=ds-markdown-cite>1</span><div class=search-view-card__title>书目</div>";
      drawer.querySelector(".ds-scroll-area").append(link);
      allowed.add(toggle);
      toggle.onclick = () => {
        record(!drawer.isConnected);
        if (drawer.isConnected) drawer.remove();
        else document.body.append(drawer);
      };
    }
    if (site === "doubao" || site === "deepseek")
      body.insertAdjacentHTML(
        "beforeend",
        site === "doubao"
          ? '<span class="citation">1</span>'
          : '<span class="ds-markdown-cite">1</span>',
      );
    if (site === "chatgpt") {
      body.insertAdjacentHTML(
        "beforeend",
        '<span data-chatgpt-copy-reference="0"><a data-testid="chatgpt-citation" aria-haspopup="dialog" aria-expanded="false">书目</a></span>',
      );
      const marker = body.lastChild.firstChild;
      marker.href = link.href;
      marker.setAttribute("aria-label", "书目: 标题, " + link.href);
      const card = document.createElement("div");
      card.role = "dialog";
      card.dataset.state = "open";
      card.id = "source-" + key;
      link.innerHTML = "<span>书目</span><span>标题</span>";
      card.append(link);
      marker.onpointerover = () => {
        marker.setAttribute("aria-expanded", "true");
        marker.setAttribute("aria-controls", card.id);
        document.body.append(card);
        record(true);
      };
      marker.onpointerout = () => {
        marker.setAttribute("aria-expanded", "false");
        card.remove();
        record(false);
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
    body.insertAdjacentHTML(
      "beforeend",
      '<a href="https://plain.invalid/' + key + '?token=PRIVATE">官网</a>',
    );
  }

  // Doubao expert mode keeps the actual results behind a second disclosure.
  function nestedSearch() {
    const step = document.createElement("div");
    step.dataset.thinkingBox = "step-message";
    step.dataset.messageId = "q1";
    step.innerHTML = `<div class="group/thinking-title cursor-pointer select-none" style="cursor:pointer">
      <div><svg width=12 height=12 data-thinking-icon-image></svg></div>
      <div>搜索 2 个关键词，参考 4 篇资料</div>
    </div>`;
    const toggle = step.firstChild;
    const panel = document.createElement("div");
    panel.className = "w-full pt-0";
    panel.innerHTML = `<div data-thinking-box=step-tool-call>
      <div class=text-dbx-neutral-400>“合成词甲”、“合成词乙”</div>
    </div>`;
    for (let i = 1; i <= 4; i++)
      panel.firstChild.insertAdjacentHTML(
        "beforeend",
        `<a data-thinking-box-tool-call=true data-tool-call-item-id="${i - 1}" href="https://nested.invalid/${i}?token=PRIVATE">
          <span>${i}.</span><div class="flex-1 truncate">嵌套文献${i}</div>
        </a>`,
      );
    allowed.add(toggle);
    toggle.onclick = () => {
      audit.nested.push(panel.isConnected ? "close" : "open");
      if (panel.isConnected) panel.remove();
      else step.append(panel);
    };
    return step;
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
    if (rapid.includes(text)) source(answer, body, turn.dataset.turnKey);
    const toggle = turn.querySelector(".toggle");
    const detail = turn.querySelector(".detail");
    const history = turn.querySelector("[data-history-section]");
    const fragment = site === "deepseek" ? detail.parentElement : detail;
    const container = fragment.parentElement;
    const nested = text === "嵌套检索" ? nestedSearch() : null;
    allowed.add(toggle);
    let complete = false;
    function setOpen(show) {
      if (site === "gemini" || site === "chatgpt")
        toggle.setAttribute("aria-expanded", String(show));
      if (site === "gemini")
        toggle.textContent = show ? "Hide thinking" : "Show thinking";
      if (history) history.dataset.open = String(show);
      if (!show) {
        nested?.remove();
        return fragment.remove();
      }
      container.append(fragment);
      if (nested) container.append(nested);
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
    if (fresh) {
      history.replaceState({}, "", next);
      fresh = false;
    }
    // The site remounts its last row before it renders the new question.
    // The old row predates opt-in and must not consume the send.
    if (text === "关闭思考") {
      const tail = main.querySelector("section:last-of-type");
      tail.replaceWith(tail.cloneNode(true));
      setTimeout(() => pair(text), 350);
      return;
    }
    pair(text, ["已展开", "关闭思考时已展开"].includes(text));
  };
  pair("HISTORY_PRIVATE");
}

async function send(page, text) {
  const editor = page.locator("textarea,[contenteditable]");
  await editor.fill(text);
  await editor.press("Enter");
}

async function configure(panel, site, enabled, thought, url = sites[site]) {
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
    { site, enabled, thought, url },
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

async function settled(page, site, count, panels = count) {
  await page
    .waitForFunction(
      ([thoughts, panels]) =>
        window.audit.closed.length === thoughts &&
        window.audit.sources.filter((x) => x.startsWith("close ")).length ===
          panels,
      [count, panels],
    )
    .catch(async () =>
      assert.fail(
        site + " " + JSON.stringify(await page.evaluate(() => window.audit)),
      ),
    );
  assert.ok(
    await page.evaluate(() =>
      document.activeElement.matches("textarea,[contenteditable]"),
    ),
  );
}

async function exercise(page, site) {
  for (const [i, text] of regular.slice(0, 2).entries()) {
    await send(page, text);
    await settled(page, site, i + 1);
  }
  await send(page, "接管");
  const detail = page.locator('[data-question="接管"]');
  await detail.hover();
  await page.mouse.wheel(0, 2);
  await detail.locator("a").waitFor();
  await page.waitForTimeout(800);
  assert.ok(await detail.isVisible());
  await page.mouse.move(1100, 2);
  await send(page, "已展开");
  const manual = page.locator('[data-question="已展开"]');
  await manual.locator("a").waitFor();
  await page.waitForTimeout(800);
  assert.ok(await manual.isVisible());
  if (site === "doubao") {
    await send(page, "嵌套检索");
    await settled(page, site, 3, 2);
  }
}

async function followUp(page, site) {
  // Reuse the same first two prompts and citation ranks on a new route.
  // The next send can arrive before expansion, during a thought disclosure,
  // or while the extension still owns a source panel.
  await page.getByRole("button", { name: "新对话" }).click();
  await send(page, rapid[0]);
  await page.locator('section .a[data-status="complete"]').waitFor();
  await page.waitForTimeout(90);
  await send(page, rapid[1]);
  await page.locator('[data-question="追问"]').waitFor();
  await send(page, rapid[2]);
  await page.waitForFunction(
    () => window.audit.sources.at(-1) === "open fixture-3",
  );
  await send(page, rapid[3]);
  await settled(page, site, 6 + extra(site).length, 6);
}

async function verify(inspect, panelUrl, site) {
  const all = await records(inspect, site);
  assert.equal(all.length, 3, site);
  assert.doesNotMatch(JSON.stringify(all), /PRIVATE|版本关系待确认/);
  const off = all.find((r) => !r.thought);
  assert.deepEqual(
    off.messages.map((m) => m.text),
    ["关闭思考", "回答 关闭思考", "关闭思考时已展开", "回答 关闭思考时已展开"],
  );
  assert.doesNotMatch(JSON.stringify(off), /公开摘要|核对结果|notes.invalid/);
  assert.ok(
    off.messages.every((m) => m.steps.every((s) => s.kind !== "thought")),
  );
  for (const second of [false, true]) {
    const path = new URL(sites[site] + (second ? "2" : "")).pathname;
    const record = all.find((r) => r.thought && r.path === path);
    assert.ok(record, site + " " + path);
    assert.equal(record.site, site);
    assert.ok(record.automatic);
    const prompts = second ? rapid : [...regular, ...extra(site)];
    assert.equal(record.messages.length, prompts.length * 2);
    const panel = await inspect.context().newPage();
    await panel.goto(panelUrl + "#organic=" + encodeURIComponent(record.id));
    await panel.getByRole("button", { name: "过程视图" }).click();
    for (const [i, text] of prompts.entries()) {
      const [q, a] = record.messages.slice(i * 2);
      assert.equal(q.text, text);
      assert.equal(q.parentId, i ? record.messages[i * 2 - 1].id : null);
      assert.equal(a.parentId, q.id);
      assert.equal(a.status, "complete");
      const cited = rapid.includes(text);
      const key = "fixture-" + (i + (second ? 1 : 5));
      const src = "https://source.invalid/" + key,
        plain = "https://plain.invalid/" + key;
      const marker = site === "gemini" || site === "chatgpt" ? "书目" : "1";
      assert.equal(
        a.text,
        "回答 " + text + (cited ? marker + "官网" : ""),
        site,
      );
      assert.deepEqual(
        a.links.map((l) => [l.kind, l.url]),
        cited
          ? [
              ["citation", src],
              ["link", plain],
            ]
          : [],
      );
      if (cited)
        assert.deepEqual(
          a.steps
            .filter((s) => s.kind === "search")
            .flatMap((s) => s.results.map((r) => r.url)),
          [src],
        );
      assert.doesNotMatch(
        a.gaps.join(),
        /思考详情未展开|未观察到页面展示的思考/,
      );
      const steps = a.steps.filter((s) => s.kind === "thought");
      const thought = steps.map((s) => s.text).join("\n");
      const article = panel.locator("article:not(.user)").nth(i);
      const replay = await article.innerText();
      assert.equal(
        await panel.locator("article.user .prose").nth(i).innerText(),
        text,
      );
      assert.ok(replay.includes("回答 " + text), site + " " + replay);
      for (const marker of ["公开摘要 " + text, "核对结果 " + text]) {
        assert.equal(thought.split(marker).length, 2, site + " " + thought);
        assert.ok(replay.includes(marker), site + " " + replay);
      }
      if (text === "嵌套检索") {
        const searches = a.steps.filter((s) => s.kind === "search");
        const urls = [1, 2, 3, 4].map((i) => "https://nested.invalid/" + i);
        assert.equal(searches.length, 1);
        assert.deepEqual(searches[0].queries, ["合成词甲", "合成词乙"]);
        assert.deepEqual(
          searches[0].results.map((r) => r.url),
          urls,
        );
        for (const q of searches[0].queries) assert.ok(replay.includes(q));
        const links = article.locator(".evidence a");
        await links.last().waitFor();
        assert.deepEqual(
          await links.evaluateAll((els) => els.map((el) => el.href)),
          urls,
        );
      }
      if (cited) {
        if (site === "doubao") assert.ok(replay.includes("文献" + key));
        assert.equal(
          await article.locator(".evidence a").getAttribute("href"),
          src,
        );
        for (const [selector, url] of [
          [".ref", src],
          [".org-link", plain],
        ]) {
          await article
            .locator(".prose " + selector)
            .last()
            .click();
          assert.equal(
            await article.locator(".org-target a").getAttribute("href"),
            url,
          );
        }
      }
      const expected = "https://notes.invalid/" + key;
      assert.deepEqual(
        steps.flatMap((s) => s.links.map((l) => l.url)),
        [expected],
      );
      await article.locator(".org-step .org-link").click();
      assert.equal(
        await article.locator(".org-step .org-target a").getAttribute("href"),
        expected,
      );
    }
    await panel.close();
  }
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
      // Keep the pointer clear of full-width disclosures as the page grows.
      await page.mouse.move(1100, 2);
      const next = url + "2";
      await page.evaluate(install, { site, next, rapid });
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
      await followUp(page, site);
      const inspect = await ctx.newPage();
      await page.bringToFront();
      await inspect.goto(panelUrl);
      await configure(inspect, site, false, true, next);
      await send(page, "OFF_PRIVATE");
      assert.equal(page.url(), next);
      assert.deepEqual(await page.evaluate(() => window.audit), {
        opened: ["首问", "追问", "接管", ...extra(site), ...rapid],
        closed: ["首问", "追问", ...extra(site), ...rapid],
        sources: [5, 6, 1, 2, 3, 4].flatMap((i) => [
          "open fixture-" + i,
          "close fixture-" + i,
        ]),
        nested: site === "doubao" ? ["open", "close"] : [],
        unexpected: [],
      });
      await page.close();
      await verify(inspect, panelUrl, site);
      await inspect.close();
    }
    assert.deepEqual(errors, []);
    console.log(
      "Passed four-site multi-chat thought, search, link capture, takeover and offline replay.",
    );
  } finally {
    await ctx.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
