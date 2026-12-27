// Offline integration test for the DOM-only chat sites. A fresh Chromium
// profile runs the shipped MV3 worker, side panel and content scripts.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const dir = path.resolve(__dirname, "../extension");
const sites = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    origin: "https://chatgpt.com",
    blank: "/",
    prefix: "/c/",
  },
  {
    id: "gemini",
    name: "Gemini",
    origin: "https://gemini.google.com",
    blank: "/u/2/app",
    prefix: "/u/2/app/",
  },
];

function fixture({ id, blank, prefix }) {
  const gpt = id === "chatgpt";
  const composer = gpt
    ? '<form><fieldset><div class="ProseMirror" contenteditable="true" role="textbox" aria-label="询问 ChatGPT"></div><button type=button id=send aria-label="发送"><span>↑</span></button></fieldset></form>'
    : '<input-area-v2><rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"></div></rich-textarea><button id=send aria-label="Send message"><span>↑</span></button></input-area-v2>';
  const turn = gpt
    ? `<section data-talvt-turn-state="complete">
      <div data-user-message-bubble=true><span>PRIVATE</span><div data-search-result-target><div dir=auto class=question></div></div></div>
      <div data-history-section data-open=true><div data-transcript-key="chatgpt-reasoning-group-1">页面思考</div></div>
      <div data-turn-response=answer><div data-chatgpt-assistant-response data-final-response>
        <div data-response-body><div data-markdown-text-style><p><strong></strong><a class=plain>官网</a><a class=cite data-testid="chatgpt-citation">引用</a></p></div></div>
      </div></div>
    </section>`
    : `<user-query><user-query-content><div class="query-text gds-body-l query-text-animated" dir=ltr><h5 class="cdk-visually-hidden screen-reader-user-query-label">You said PRIVATE</h5><p class="query-text-line ng-star-inserted" dir=auto aria-hidden=true><span class="question ng-star-inserted"></span></p></div></user-query-content></user-query>
      <model-response>
        <model-thoughts>页面思考</model-thoughts>
        <message-content><div class="markdown markdown-main-panel">
          <p><span class="citation-21 citation-end-21"><strong></strong></span><a class=plain>官网</a><source-footnote><source-inline-chip>
            <button aria-haspopup=dialog aria-expanded=true>引用</button>
            <span role=dialog class=hover-card-container><inline-source-card><a class=cite><span class=title>来源标题</span></a></inline-source-card></span>
          </source-inline-chip></source-footnote></p>
        </div></message-content>
        <message-actions><copy-button><button aria-label=Copy>PRIVATE</button></copy-button></message-actions>
      </model-response>`;
  return `<!doctype html><meta charset="utf-8">
    <style>user-query,model-response,message-content,model-thoughts,rich-textarea{display:block}
    [contenteditable]{min-height:32px}</style>
    <aside><input placeholder="搜索历史"></aside>
    <button id=new>新对话</button>
    <main><div id=chat></div>${composer}</main>
    <template>${turn}</template>
    <script>
      const chat = document.querySelector("#chat");
      const editor = document.querySelector("[contenteditable]");
      const blank = "${blank}", prefix = "${prefix}";
      const origin = "https://${id}.invalid/";
      let session = 0, turn = 0;
      function pair(text) {
        const row = document.createElement("div");
        row.dataset.turnKey = "turn-" + ++turn;
        row.append(document.querySelector("template").content.cloneNode(true));
        row.querySelector(".question").textContent = text;
        row.querySelector("strong").textContent = "回答 " + text;
        for (const key of ["plain", "cite"])
          row.querySelector("." + key).href = origin + key + "/" + turn + "?token=PRIVATE";
        if (turn === 2) {
          row.querySelector("[data-talvt-turn-state]")?.setAttribute("data-talvt-turn-state", "streaming");
          row.querySelector("[data-history-section]")?.setAttribute("data-open", "false");
          row.querySelector("model-response")?.setAttribute("aria-busy", "true");
        }
        chat.append(row);
      }
      function send() {
        const text = editor.innerText.trim();
        if (!text) return;
        editor.replaceChildren();
        if (location.pathname !== blank) return pair(text);
        const url = prefix + "fixture-" + ++session;
        if (session === 1) {
          const pending = "${id}" === "chatgpt";
          history.pushState({}, "", pending ? "/c/local-chatgpt%3Afixture" : url);
          // SPA routing can notify listeners about its own pushState.
          if (pending) {
            dispatchEvent(new PopStateEvent("popstate"));
            pair("PROVISIONAL_PRIVATE");
            window.promote = () => {
              chat.replaceChildren();
              turn--;
              history.replaceState({}, "", url);
              setTimeout(showQuestion, 60);
            };
          }
          function showQuestion() {
            // The new wrapper can become visible after the last row
            // mutation, with no change to the message element itself.
            chat.style.opacity = 0;
            pair(text);
            setTimeout(() => chat.style.opacity = 1, 430);
          }
          if (!pending) setTimeout(showQuestion, 60);
        } else if ("${id}" === "gemini" && session === 2) {
          pair(text);
          const answer = chat.querySelector('model-response');
          answer.dataset.responseId = "temporary";
          answer.setAttribute("aria-busy", "true");
          answer.replaceChildren();
          chat.querySelector("user-query").dataset.messageId = "temp-question";
          setTimeout(() => {
            chat.replaceChildren();
            history.replaceState({}, "", url);
            dispatchEvent(new PopStateEvent("popstate"));
            setTimeout(() => {
              turn--;
              pair(text);
              chat.querySelector("user-query").dataset.messageId = "final-question";
              chat.querySelector("model-response").dataset.responseId = "final-answer";
            }, 180);
          }, 15500);
        } else {
          pair(text);
          setTimeout(() => history.replaceState({}, "", url), 60);
        }
      }
      editor.onkeydown = event => {
        if (event.key === "Enter" && !event.shiftKey) {event.preventDefault(); send();}
      };
      document.querySelector("#send").onclick = send;
      document.querySelector("#new").onclick = () => {
        chat.replaceChildren();
        history.pushState({}, "", blank);
      };
      pair("HISTORY_PRIVATE");
    </script>`;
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
  ctx.setDefaultTimeout(6500);
  const errors = [];
  ctx.on("page", (page) => page.on("pageerror", (e) => errors.push(e.message)));
  const worker =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  const panelUrl = new URL("sidepanel.html", worker.url()).href;
  const sessionData = () =>
    worker.evaluate(() =>
      chrome.storage.session.get(["queue", "organic.tabs"]),
    );
  let panel;
  async function state(site, value) {
    await panel.locator("#organicControl").waitFor({ state: "visible" });
    await panel
      .waitForFunction(
        ({ name, value }) =>
          document.querySelector("#organicHeading").textContent ===
            name + " 网页随聊" &&
          document.querySelector("#organicState").textContent === value,
        { name: site.name, value },
      )
      .catch(async () =>
        assert.fail(await panel.locator("#organicControl").innerText()),
      );
  }
  async function open(site, status) {
    panel = await ctx.newPage();
    await site.page.bringToFront();
    // Never click the navigation tab. These sites should open the organic
    // view automatically, including on a fresh install with capture off.
    await panel.goto(panelUrl);
    await state(site, status);
    assert.match(
      await panel.locator("#organicAdvice").innerText(),
      /仅支持随聊/,
    );
  }
  async function toggle(name, value) {
    const input = panel.locator("#organic" + name);
    assert.equal(await input.isChecked(), !value);
    await input.evaluate((el) => el.click());
    await panel.waitForFunction(
      ({ name, value }) => {
        const input = document.getElementById("organic" + name);
        return !input.disabled && input.checked === value;
      },
      { name, value },
    );
  }
  async function send(page, text, click = false) {
    const editor = page.locator("[contenteditable]");
    await editor.fill(text);
    if (click) await page.locator("#send span").click();
    else await editor.press("Enter");
  }
  // The panel can be closed. Wait for the worker's persisted state before
  // switching conversations.
  async function saved(site, n, count, after = 0) {
    const path = site.prefix + "fixture-" + n;
    let states;
    for (let i = 0; i < 85; i++) {
      states = Object.values((await sessionData())["organic.tabs"] || {});
      const committed = states.find(
        (g) =>
          g.site === site.id &&
          g.path === path &&
          g.count === count &&
          g.seq > after &&
          g.savedAt,
      );
      if (committed) return committed.seq;
      await new Promise((resolve) => setTimeout(resolve, 70));
    }
    assert.fail(JSON.stringify({ path, count, states, errors }));
  }
  async function records(site) {
    return panel.evaluate(async (site) => {
      const call = (type, args) =>
        chrome.runtime.sendMessage({ type: "organic." + type, ...args });
      const { items } = await call("list", { site });
      return Promise.all(
        items.map(async ({ id }) => (await call("get", { id })).record),
      );
    }, site);
  }
  try {
    await worker.evaluate(() => {
      // Catch even a short-lived task that is removed before the last assertion.
      globalThis.batchActivity = false;
      chrome.storage.onChanged.addListener((changes, area) => {
        if (
          (area === "session" && changes.queue?.newValue?.items?.length) ||
          (area === "local" &&
            Object.keys(changes).some((k) => k.startsWith("capture:")))
        )
          globalThis.batchActivity = true;
      });
    });
    await ctx.route(/^https?:/, (route) => {
      const request = route.request();
      const site = sites.find(
        (s) => request.url() === s.origin + s.prefix + "old",
      );
      if (site && request.isNavigationRequest())
        return route.fulfill({ contentType: "text/html", body: fixture(site) });
      errors.push(request.url());
      return route.abort();
    });
    await ctx.addInitScript(() => {
      window.streamEvents = [];
      for (const kind of ["organic", "patrol"])
        for (const action of ["begin", "end"])
          window.addEventListener("bcl-" + kind + "-stream-" + action, (e) =>
            window.streamEvents.push(e.type),
          );
    });
    for (const site of sites) {
      const page = await ctx.newPage();
      site.page = page;
      await page.goto(site.origin + site.prefix + "old");
      await open(site, "已连接");
      assert.equal(await panel.locator("#organicStart").isChecked(), false);
      assert.equal(await panel.locator("#organicThought").isChecked(), false);
      if (site.id === "chatgpt") await toggle("Thought", true);
      await toggle("Start", true);
      await state(site, "等待发送");
      await panel.close();

      const editor = page.locator("[contenteditable]");
      await editor.fill("DRAFT_PRIVATE");
      await editor.press("Shift+Enter");
      await page.locator("aside input").press("Enter");
      assert.ok(
        !Object.values((await sessionData())["organic.tabs"] || {}).some(
          (g) => g.site === site.id,
        ),
      );
      await page.locator("#new").click();
      await send(page, site.name + " 首问");
      if (site.id === "chatgpt") {
        // Chrome can report a complete page load for the provisional URL.
        // The worker must still recognize the document without reading it.
        const pending = await worker.evaluate(async () => {
          const [tab] = await chrome.tabs.query({
            url: "https://chatgpt.com/*",
          });
          return chrome.tabs.sendMessage(tab.id, { type: "organic.handshake" });
        });
        assert.ok(pending.ok && pending.pending && pending.documentId);
        assert.equal(pending.rows, 0);
        assert.equal(pending.path, "/");
        await page.evaluate(() => window.promote());
      }
      const first = await saved(site, 1, 2);
      // The text already exists when the model finishes. ChatGPT marks
      // the surrounding turn complete and reveals a sibling transcript.
      await page.evaluate(() => {
        document
          .querySelector("[data-talvt-turn-state]")
          ?.setAttribute("data-talvt-turn-state", "complete");
        document
          .querySelector("[data-history-section]")
          ?.setAttribute("data-open", "true");
        document
          .querySelector("model-response")
          ?.setAttribute("aria-busy", "false");
      });
      let seq = await saved(site, 1, 2, first);
      if (site.id === "chatgpt") {
        for (const value of ["回", "回答 ChatGPT 首问"]) {
          await page
            .locator("#chat strong")
            .evaluate((node, text) => (node.textContent = text), value);
          seq = await saved(site, 1, 2, seq);
        }
      }
      await send(page, site.name + " 追问", true);
      await saved(site, 1, 4);
      await page.locator("#new").click();
      await send(page, site.name + " 新问题", true);
      if (site.id === "gemini") {
        // Wait past the draft timeout in a background tab. Only the
        // confirmed first question can survive the DOM and URL change.
        await sites[0].page.bringToFront();
        await page.waitForURL(site.origin + site.prefix + "fixture-2", {
          timeout: 24000,
        });
      }
      await saved(site, 2, 2);

      await open(site, "记录中");
      const items = await records(site.id);
      assert.equal(items.length, 2);
      assert.doesNotMatch(JSON.stringify(items), /PRIVATE|同源流/);
      for (const [i, label] of ["首问", "追问", "新问题"].entries()) {
        const topic = items.find(
          (r) => r.path === site.prefix + "fixture-" + (i === 2 ? 2 : 1),
        );
        assert.equal(topic.site, site.id);
        assert.equal(topic.messages.length, i === 2 ? 2 : 4);
        const [q, a] = topic.messages.slice(i === 1 ? 2 : 0);
        assert.equal(q.text, site.name + " " + label);
        assert.equal(a.parentId, q.id);
        assert.equal(a.status, "complete");
        assert.ok(a.text.startsWith("回答 " + q.text));
        assert.equal(
          JSON.stringify(a).includes("页面思考"),
          site.id === "chatgpt",
        );
        assert.deepEqual(
          a.links.map((l) => [l.kind, l.url]),
          [
            ["link", "https://" + site.id + ".invalid/plain/" + (i + 2)],
            ["citation", "https://" + site.id + ".invalid/cite/" + (i + 2)],
          ],
        );
      }
      const library = panel.locator("#organicLibrary");
      await library
        .locator(".org-entry")
        .filter({ hasText: site.name + " 首问" })
        .evaluate((el) => el.click());
      await library.getByText(site.name + " 追问", { exact: true }).waitFor();
      assert.ok(
        (await library.innerText()).includes("回答 " + site.name + " 首问"),
      );
      assert.equal(
        await library
          .getByRole("link", { name: /打开原对话/ })
          .getAttribute("href"),
        site.origin + site.prefix + "fixture-1",
      );
      for (const [marker, key] of [
        [".ref", "cite"],
        [".org-link", "plain"],
      ]) {
        await library
          .locator(".prose " + marker)
          .first()
          .evaluate((el) => el.click());
        assert.equal(
          await library.locator(".org-target a").getAttribute("href"),
          "https://" + site.id + ".invalid/" + key + "/2",
        );
      }
      await panel.close();
    }
    const [gpt, gemini] = sites;
    await open(gpt, "记录中");
    // Query-only navigation must also end the previous live turn. Render a
    // real echo on the same path while the temporary-chat flag is present.
    await gpt.page.evaluate(() =>
      history.pushState({}, "", "?temporary-chat=true"),
    );
    await state(gpt, "临时聊天");
    await send(gpt.page, "TEMPORARY_PRIVATE");
    await gpt.page.evaluate(() =>
      history.replaceState({}, "", location.pathname),
    );
    await state(gpt, "等待发送");
    await toggle("Start", false);
    await state(gpt, "已连接");
    await send(gpt.page, "DISABLED_PRIVATE");
    await gemini.page.bringToFront();
    await state(gemini, "记录中");
    await send(gemini.page, "Gemini 仍在记录");
    await saved(gemini, 2, 4);
    const all = await records();
    assert.equal(all.length, 4);
    assert.doesNotMatch(JSON.stringify(all), /PRIVATE/);
    await gemini.page.evaluate(() => {
      const stop = document.createElement("button");
      stop.setAttribute("aria-label", "Stop response");
      stop.textContent = "Stop";
      document.querySelector("input-area-v2").append(stop);
      document.querySelector("#send").addEventListener("click", () => {
        document
          .querySelector("#chat > :last-child model-response")
          .setAttribute("aria-busy", "true");
      });
    });
    await send(gemini.page, "Gemini 中止回复", true);
    const beforeStop = await saved(gemini, 2, 6);
    await gemini.page.getByRole("button", { name: "Stop response" }).click();
    await saved(gemini, 2, 6, beforeStop);
    assert.equal(
      (await records("gemini"))
        .find((r) => r.path.endsWith("fixture-2"))
        .messages.at(-1).status,
      "stopped",
    );
    for (const site of sites) {
      assert.deepEqual(await site.page.evaluate(() => window.streamEvents), []);
      assert.equal(
        await site.page.evaluate(() => !!window.__GEO_PULSE_SSE_INTERCEPTOR__),
        false,
      );
    }
    assert.equal((await sessionData()).queue?.items?.length || 0, 0);
    assert.equal(await worker.evaluate(() => globalThis.batchActivity), false);
    assert.equal(
      await worker.evaluate(async () =>
        Object.keys(await chrome.storage.local.get(null)).some((k) =>
          k.startsWith("capture:"),
        ),
      ),
      false,
    );
    assert.deepEqual(errors, []);
    console.log(
      "Passed DOM-only ChatGPT and Gemini automatic capture, isolation and linked offline replay.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
