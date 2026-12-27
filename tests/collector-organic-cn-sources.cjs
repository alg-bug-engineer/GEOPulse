// Use a disposable Chromium profile, the unpacked MV3 extension and two
// local page fixtures. Any request outside the fixture documents fails.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const dir = path.resolve(__dirname, "../extension");
const sites = {
  doubao: "https://www.doubao.com/chat/700",
  deepseek: "https://chat.deepseek.com/a/chat/s/sources",
};

function install(site) {
  const ds = site === "deepseek";
  const main = document.querySelector("main");
  const editor = document.createElement("textarea");
  if (ds) {
    editor.name = "search";
    editor.placeholder = "给 DeepSeek 发送消息 ";
  } else editor.dataset.testid = "chat_input_input";
  document.body.append(editor);
  const audit = (window.audit = { opened: [], closed: [], unexpected: [] });
  const allowed = new WeakSet();
  document.addEventListener(
    "click",
    (event) => {
      if (!event.composedPath().some((n) => allowed.has(n))) {
        audit.unexpected.push(
          event.target.tagName + " " + event.target.innerText,
        );
        event.preventDefault();
      }
    },
    true,
  );
  document.addEventListener(
    "pointerover",
    (event) => {
      if (!event.isTrusted && event.target.closest?.("a"))
        audit.unexpected.push("link hover");
    },
    true,
  );
  const div = (html) => {
    const node = document.createElement("div");
    node.innerHTML = html;
    return node;
  };
  function pair(text) {
    const q = div(
      ds
        ? '<div class="ds-collapsible-text"><div></div></div>'
        : "<div data-testid=message_text_content></div>",
    );
    const a = div("");
    if (ds) q.className = a.className = "ds-message";
    else {
      q.dataset.testid = "send_message";
      a.dataset.testid = "receive_message";
    }
    (ds ? q.firstChild.firstChild : q.firstChild).textContent = text;
    const body = div("");
    if (ds) body.className = "ds-markdown ds-assistant-message-main-content";
    else body.dataset.testid = "message_text_content";
    body.textContent = "回答 " + text;
    a.append(body);
    main.append(q, a);
    const n = main.querySelectorAll(
      ds
        ? ".ds-assistant-message-main-content"
        : "[data-testid=receive_message]",
    ).length;
    const count = text === "首问" ? (ds ? 31 : 11) : 3;
    const url = (rank) =>
      "https://" +
      site +
      ".invalid/" +
      n +
      "/" +
      rank +
      (rank === 2
        ? "?auther=&author=Li&keyword=web&api_key=PRIVATE&authorization=PRIVATE&PHPSESSID=PRIVATE&sid=PRIVATE&topic=147&"
        : "?") +
      "token=PRIVATE" +
      (rank === 2
        ? "#decline#1"
        : rank === 3
          ? "#msg172651#1"
          : "#access_token=PRIVATE#1");
    const cite = ds
      ? "<span class=ds-markdown-cite>2</span>"
      : '<span class="citation">2</span>';
    body.insertAdjacentHTML(
      "beforeend",
      cite + '<a href="' + url("plain") + '">官网</a>',
    );
    const trigger = ds ? deepseek(a, count, n) : doubao(a, count);
    allowed.add(trigger);
    let list;
    function open() {
      list = ds ? drawer(close) : div("");
      list.dataset.list = text;
      if (ds) document.body.append(list);
      else {
        list.className = "container-layout";
        list.innerHTML =
          '<div class="mb-8 text-sm text-dbx-neutral-400">“中国' +
          n +
          "”、“故宫" +
          n +
          "”</div>";
        trigger.after(list);
      }
      const current = ds ? list.querySelector(".ds-scroll-area") : list;
      const add = (rank) => {
        const title = "资料" + n + "-" + rank;
        const link = document.createElement("a");
        link.href = url(rank);
        if (ds) {
          link.innerHTML =
            '<div><div><div class="site_logo_back"><img class="site_logo_img"></div>' +
            '<span>中国国家博物馆</span><span class="ds-markdown-cite">' +
            rank +
            "</span>" +
            '<div class="search-view-card__title">' +
            title +
            "</div>" +
            '<div class="search-view-card__snippet">摘要' +
            n +
            "-" +
            rank +
            "</div></div></div>";
        } else {
          link.dataset.thinkingBoxToolCall = "true";
          link.dataset.toolCallItemId = "tool-" + n + "-" + rank;
          if (count === 11 && rank === 1)
            link.href = "sslocal://article/PRIVATE";
          link.innerHTML =
            '<span class="whitespace-nowrap">' +
            rank +
            '.</span><div class="flex-1 truncate">' +
            title +
            "</div>";
        }
        current.append(link);
      };
      // Rankings, rather than DOM order, determine which result is cited.
      add(count);
      setTimeout(() => {
        for (let rank = count - 1; rank > 0; rank--) add(rank);
      }, 390);
    }
    function close() {
      audit.closed.push(text);
      list.remove();
      list = null;
    }
    trigger.onclick = () => {
      if (list) return close();
      audit.opened.push(text);
      open();
    };
    if (text === "已展开") open();
    // Do not expose completion until the final answer action appears.
    setTimeout(() => {
      if (ds) {
        const actions = div(
          '<div class="ds-flex"><div role=button class="ds-button ds-button--iconLabelTertiary" aria-label="朗读">朗读</div></div>',
        );
        actions.className = "ds-flex";
        a.after(actions);
      } else
        a.insertAdjacentHTML(
          "beforeend",
          "<button data-testid=message_action_copy>复制</button>",
        );
    }, 180);
  }
  function doubao(row, count) {
    const plugin = div(
      '<div class="flex flex-col gap-2 w-full"><div data-copy-ignore class="cursor-pointer"><div class="text-dbx-text-secondary">搜索 2 个关键词，参考 ' +
        count +
        " 篇资料</div><div>›</div></div></div>",
    );
    plugin.dataset.pluginIdentifier =
      "block_type:10025 | search_query_result_block.search_type:1";
    row.prepend(plugin);
    return plugin.firstChild.firstChild;
  }
  function deepseek(row, count, n) {
    const wrapper = div("");
    wrapper.dataset.virtualListItemKey = "reply-" + n;
    row.replaceWith(wrapper);
    wrapper.append(row);
    row.insertAdjacentHTML(
      "afterbegin",
      "<span>搜索到 " + count + " 个网页</span>",
    );
    row.insertAdjacentHTML(
      "beforeend",
      '<div class="f93f59e4" style="cursor:pointer"><div class="_287b564"><div class="site_logo_back"><img class="site_logo_img"></div></div><span class="_669a677">' +
        count +
        " 个网页</span></div>",
    );
    return row.lastChild;
  }
  function drawer(close) {
    const host = div(
      '<div><div><div role="heading">搜索结果</div><div role="button" class="ds-button" tabindex="0">' +
        '<div class="ds-button__icon"><svg width="16" height="16" viewBox="0 0 16 16">' +
        '<path d="M14.1871 13.1265L13.1265 14.1872L1.81275 2.87347L2.87341 1.81281L14.1871 13.1265Z"></path>' +
        '<path d="M13.1265 1.81282L14.1871 2.87348L2.8734 14.1872L1.81274 13.1265L13.1265 1.81282Z"></path>' +
        '</svg></div></div></div><div class="ds-scroll-area"></div></div>',
    );
    host.className = "scrollable";
    host.setAttribute("aria-hidden", "false");
    const button = host.querySelector("[role=button]");
    allowed.add(button);
    button.onclick = close;
    return host;
  }
  editor.onkeydown = (event) => {
    if (event.key !== "Enter" || !editor.value) return;
    event.preventDefault();
    pair(editor.value);
    editor.value = "";
  };
  pair("HISTORY_PRIVATE");
}

async function send(page, question) {
  const editor = page.locator("textarea");
  await editor.fill(question);
  await editor.press("Enter");
}

async function configure(panel, site, enabled) {
  const result = await panel.evaluate(
    async ({ site, enabled, url }) => {
      const change = await chrome.runtime.sendMessage({
        type: "organic.configure",
        site,
        enabled,
        thought: false,
      });
      if (!change.ok) throw Error(change.error);
      const [tab] = await chrome.tabs.query({ url });
      const ready = await chrome.tabs.sendMessage(tab.id, {
        type: "organic.handshake",
      });
      return ready.preferences;
    },
    { site, enabled, url: sites[site] },
  );
  assert.deepEqual(result, { enabled, thought: false });
}

async function archive(panel, site) {
  return panel.evaluate(async (site) => {
    const { items } = await chrome.runtime.sendMessage({
      type: "organic.list",
      site,
    });
    if (items.length !== 1)
      throw Error("Expected a single " + site + " conversation");
    const { record } = await chrome.runtime.sendMessage({
      type: "organic.get",
      id: items[0].id,
    });
    return record;
  }, site);
}

async function exercise(page, site) {
  for (const question of ["首问", "追问"]) {
    await send(page, question);
    await page
      .waitForFunction((text) => window.audit.closed.includes(text), question)
      .catch(async () =>
        assert.fail(
          site + " " + JSON.stringify(await page.evaluate(() => window.audit)),
        ),
      );
    assert.ok(
      await page.evaluate(() => document.activeElement.matches("textarea")),
    );
  }
  // A real wheel gesture in an automatically opened list hands it over to
  // the user. It should remain open after the last late card arrives.
  await send(page, "接管");
  const userList = page.locator('[data-list="接管"]');
  await userList.hover();
  await page.mouse.wheel(0, 1);
  await userList.locator("a").nth(2).waitFor();
  await page.waitForTimeout(800);
  assert.ok(await userList.isVisible());
  await userList.evaluate((el) => el.remove());
  await page.mouse.move(1100, 620);
  await send(page, "已展开");
  const manual = page.locator('[data-list="已展开"]');
  await manual.locator("a").nth(2).waitFor();
  await page.waitForTimeout(800);
  assert.ok(await manual.isVisible());
}

async function verify(ctx, panelUrl, site, record) {
  assert.equal(record.site, site);
  assert.equal(record.automatic, true);
  assert.equal(record.messages.length, 8);
  assert.doesNotMatch(JSON.stringify(record), /PRIVATE|版本关系待确认/);
  const replay = await ctx.newPage();
  await replay.goto(panelUrl + "#organic=" + encodeURIComponent(record.id));
  await replay.getByRole("button", { name: "过程视图" }).click();
  for (const [i, question] of ["首问", "追问"].entries()) {
    const n = i + 3;
    const base = "https://" + site + ".invalid/" + n + "/";
    const count = i ? 3 : site === "deepseek" ? 31 : 11;
    const ranks = Array.from({ length: count }, (_, i) => i + 1);
    const urls = ranks.map((rank) =>
      count === 11 && rank === 1
        ? ""
        : base +
          rank +
          (rank === 2
            ? "?auther=&author=Li&keyword=web&topic=147#decline#1"
            : rank === 3
              ? "#msg172651#1"
              : ""),
    );
    const [q, a] = record.messages.slice(i * 2);
    assert.equal(q.text, question);
    assert.equal(a.parentId, q.id);
    assert.equal(a.status, "complete");
    assert.doesNotMatch(a.text, /资料|网页|摘要/);
    const search = a.steps.find(
      (s) => s.kind === "search" && s.provenance === "原页",
    );
    assert.equal(search.expectedResults, count);
    assert.deepEqual(
      search.results.map((r) => r.displayRank),
      ranks,
    );
    assert.deepEqual(
      search.results.map((r) => r.url),
      urls,
    );
    assert.deepEqual(
      search.results.map((r) => r.title),
      ranks.map((rank) => "资料" + n + "-" + rank),
    );
    if (site === "doubao")
      assert.deepEqual(search.queries, ["中国" + n, "故宫" + n]);
    else
      assert.deepEqual(
        search.results.map((r) => r.snippet),
        ranks.map((rank) => "摘要" + n + "-" + rank),
      );
    assert.deepEqual(
      a.links.map((l) => [l.kind, l.url]),
      [
        ["citation", urls[1]],
        ["link", base + "plain"],
      ],
    );
    const article = replay.locator("article:not(.user)").nth(i);
    const web = urls.filter(Boolean);
    await article
      .locator(".evidence a")
      .nth(web.length - 1)
      .waitFor();
    const summary = await article.locator(".org-step summary").innerText();
    if (web.length < count) {
      assert.match(a.gaps.join(), /第 1 组资料 10\/11/);
      assert.ok(a.gaps.includes("第 1 组有资料缺少可用链接"));
      assert.match(summary, /检索词 2\/2 · 资料 10\/11，缺 1/);
      const missing = article.locator(".evidence").first();
      assert.match(await missing.innerText(), /原页未提供可用的网页链接/);
      assert.equal(await missing.locator("a").count(), 0);
    } else {
      assert.doesNotMatch(a.gaps.join(), /资料 \d+\/|未匹配|缺少可用链接/);
      assert.ok(summary.includes("资料 " + count + "/" + count));
      assert.equal(
        await article.locator(".evidence .sourceWarning").count(),
        0,
      );
    }
    assert.deepEqual(
      await article
        .locator(".evidence a")
        .evaluateAll((nodes) => nodes.map((el) => el.href)),
      web,
    );
    await article.locator(".prose .ref").click();
    assert.equal(
      await article.locator(".org-target a").getAttribute("href"),
      urls[1],
    );
  }
  await replay.close();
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
  ctx.setDefaultTimeout(8000);
  const errors = [];
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  try {
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const panelUrl = new URL("sidepanel.html", worker.url()).href;
    await ctx.route(/^https?:/, (route) => {
      const request = route.request();
      if (
        request.isNavigationRequest() &&
        Object.values(sites).includes(request.url())
      )
        return route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><meta charset=utf-8><main></main>",
        });
      errors.push("Unexpected navigation or request " + request.url());
      return route.abort();
    });
    for (const [site, url] of Object.entries(sites)) {
      const page = await ctx.newPage();
      await page.goto(url);
      await page.mouse.move(1100, 620);
      await page.evaluate(install, site);
      await send(page, "DISABLED_PRIVATE");
      const controls = await ctx.newPage();
      await page.bringToFront();
      await controls.goto(panelUrl);
      await configure(controls, site, true);
      await controls.close();
      await page.bringToFront();
      await exercise(page, site);
      assert.equal(page.url(), url);
      const panel = await ctx.newPage();
      await page.bringToFront();
      await panel.goto(panelUrl);
      await configure(panel, site, false);
      await send(page, "OFF_PRIVATE");
      const record = await archive(panel, site);
      await verify(ctx, panelUrl, site, record);
      assert.deepEqual(await page.evaluate(() => window.audit), {
        opened: ["首问", "追问", "接管"],
        closed: ["首问", "追问"],
        unexpected: [],
      });
      await panel.close();
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log(
      "Doubao and DeepSeek automatic sources, isolation and replay passed.",
    );
  } finally {
    await ctx.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
