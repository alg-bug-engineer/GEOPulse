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
              const final = chat.querySelector("model-response");
              const partial = final.cloneNode(false);
              partial.dataset.responseId = "partial";
              partial.setAttribute("aria-busy","true");
              partial.innerHTML = "<message-content><p>回答 Gemini</p></message-content>";
              final.replaceWith(partial);
              window.remount = mode => {
                const next = final.cloneNode(true);
                next.dataset.responseId = mode;
                chat.querySelector(".question").textContent = mode === "other-question" ? "OTHER_PRIVATE" : text;
                if (mode === "wrong-prefix") next.querySelector("strong").textContent = "OTHER_PRIVATE";
                if (mode === "other-question") next.querySelector("strong").textContent = "回答 Gemini OTHER_PRIVATE";
                if (mode === "final") {
                  next.style.opacity = 0;
                  setTimeout(() => next.style.opacity = 1, 330);
                }
                chat.querySelector("model-response").replaceWith(next);
                next.dataset.status = "complete";
              };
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

// ChatGPT changes the original citation anchor as its portalled source
// carousel moves. The enclosing copy-reference index stays the same.
function nativeChatGPTCards(groups) {
  const audit = (window.cardAudit = {
    opened: [],
    closed: [],
    visited: [],
    interactions: [],
  });
  const editor = document.querySelector("[contenteditable]");
  let active = false,
    serial = 0;
  // Same controls in an unrelated portal must not be read or clicked.
  document.body.insertAdjacentHTML(
    "beforeend",
    '<div role="dialog" data-state="open" id="radix-unrelated"><button aria-label="下一个来源">›</button><a href="https://example.invalid/PRIVATE">PRIVATE</a></div>',
  );
  document.addEventListener(
    "click",
    (event) => {
      if (
        !event.target.closest(
          "[role=dialog][id^=radix-source-] button:is([aria-label=上一个来源],[aria-label=下一个来源])",
        )
      )
        audit.interactions.push("unexpected click");
    },
    true,
  );
  for (const type of ["pointerover", "mouseover", "mouseenter"])
    document.addEventListener(
      type,
      (event) => {
        if (event.target.closest?.("a:not([data-testid=chatgpt-citation])"))
          audit.interactions.push("link hover");
      },
      true,
    );
  editor.addEventListener("blur", () => {
    if (active) audit.interactions.push("blur");
  });
  function citation(cards, index, scope) {
    const wrapper = document.createElement("span");
    wrapper.dataset.chatgptCopyReference = String(index);
    wrapper.innerHTML =
      '<span><a data-testid="chatgpt-citation" type="button" aria-haspopup="dialog" aria-expanded="false" data-state="closed"></a></span>';
    const trigger = wrapper.querySelector("a");
    const identity = scope + index;
    let selected = 0,
      dialog;
    function render() {
      const [site, title, url] = cards[selected];
      const suffix = cards.length - 1;
      trigger.href = url + "?utm_source=chatgpt.com";
      const name = site + ": " + title + ", " + trigger.href;
      trigger.setAttribute(
        "aria-label",
        name + (suffix ? ", 另外 " + suffix + " 个来源" : ""),
      );
      trigger.textContent = site;
      if (suffix) trigger.append(document.createElement("br"), "+" + suffix);
      if (!dialog) return;
      dialog.setAttribute("aria-label", trigger.getAttribute("aria-label"));
      if (suffix)
        dialog.querySelector(".page").textContent =
          selected + 1 + "/" + cards.length;
      const link = dialog.querySelector("a");
      link.href = trigger.href;
      link.setAttribute("aria-label", name);
      link.children[0].lastChild.textContent = site;
      link.children[1].textContent = title;
      link.children[2].textContent = "摘要 " + title;
      audit.visited.push(url);
    }
    function move(delta) {
      selected = (selected + delta + cards.length) % cards.length;
      render();
    }
    render();
    trigger.addEventListener("pointerover", (event) => {
      if (!event.bubbles || event.pointerType !== "mouse" || dialog) return;
      audit.opened.push(identity);
      dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.id = "radix-source-" + ++serial;
      dialog.dataset.state = "open";
      dialog.innerHTML =
        "<div><div></div><a><span><span aria-hidden=true></span><span></span></span><span></span><span></span></a></div>";
      if (cards.length > 1) {
        const controls = dialog.querySelector(":scope > div > div");
        controls.innerHTML =
          '<button aria-label="上一个来源">‹</button><span class="page"></span><button aria-label="下一个来源">›</button>';
        controls.firstChild.onclick = () => move(-1);
        controls.lastChild.onclick = () => move(1);
      }
      trigger.setAttribute("aria-expanded", "true");
      trigger.setAttribute("aria-controls", dialog.id);
      trigger.dataset.state = "open";
      document.body.append(dialog);
      render();
    });
    // A live popover can stay open until movement outside the corridor
    // between the card and its trigger. Simulate that on the middle group.
    let leaving = false;
    trigger.addEventListener("pointerout", (event) => {
      if (!event.bubbles || event.pointerType !== "mouse" || !dialog) return;
      if (index === 1) leaving = true;
      else closeCard();
    });
    document.addEventListener("pointermove", (event) => {
      if (leaving && event.target === document.body) closeCard();
    });
    function closeCard() {
      leaving = false;
      audit.closed.push([identity, selected]);
      dialog.remove();
      dialog = null;
      trigger.setAttribute("aria-expanded", "false");
      trigger.removeAttribute("aria-controls");
      trigger.dataset.state = "closed";
    }
    return wrapper;
  }
  function replace(scope) {
    const row = document.querySelector(
      "#chat > :last-child [data-talvt-turn-state]",
    );
    row.dataset.talvtTurnState = "complete";
    row
      .querySelector(".cite")
      .replaceWith(...groups.map((cards, i) => citation(cards, i, scope)));
  }
  replace("history-");
  document.addEventListener("keydown", (event) => {
    if (event.target !== editor || event.key !== "Enter") return;
    active =
      document.querySelector("#chat > :last-child .question").textContent ===
      "分组引用";
    replace(active ? "sent-" : "disabled-");
  });
}

// Gemini may rebuild the whole follow-up at an already permanent URL.
// Some builds preserve a container ID. Others assign one only after
// replacing a temporary response-container with the real model-response.
function geminiFollowUp({
  path,
  keyed,
  empty,
  provisional,
  missingHref,
  remountChip,
}) {
  history.replaceState({}, "", path);
  const chat = document.querySelector("#chat");
  chat.replaceChildren();
  const editor = document.querySelector("[contenteditable]");
  editor.onkeydown = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const text = editor.innerText;
    editor.replaceChildren();
    const first = chat.firstElementChild;
    window.pair(text);
    const turn = chat.lastElementChild;
    delete turn.dataset.turnKey;
    turn.className = "conversation-container";
    turn.id = first ? "ba9876543210fedc" : "a123456789abcdef";
    const answer = turn.querySelector("model-response");
    answer.removeAttribute("aria-busy");
    if (!first) {
      if (remountChip) {
        const chip = answer.querySelector("source-inline-chip");
        chip.querySelector("button").setAttribute("aria-expanded", "false");
        chip.querySelector("[role=dialog]").hidden = true;
      }
      return;
    }
    first.querySelector("message-actions").remove();
    const template = turn.cloneNode(true);
    if (keyed) {
      turn.querySelector("user-query").dataset.messageId = "provisional";
      answer.dataset.responseId = "partial";
    }
    answer.setAttribute("aria-busy", "true");
    answer.style.minHeight = "24px";
    answer.innerHTML = empty
      ? ""
      : "<message-content>追问答复</message-content>";
    if (provisional) {
      turn.removeAttribute("id");
      const holder = document.createElement("div");
      holder.innerHTML =
        '<response-container style="display:block;min-height:24px"></response-container>';
      answer.replaceWith(holder);
      // Gemini drops its chip and renders the ordinary link as plain text
      // for a few frames while rebuilding the previous turn.
      const chip = first.querySelector("source-inline-chip");
      const parent = chip.parentElement;
      const link = first.querySelector("a.plain");
      const href = link.href;
      link.removeAttribute("href");
      chip.remove();
      setTimeout(() => {
        // The chip can come back before the unlinked ordinary label becomes
        // clickable again. A later card must not take over the link's slot.
        if (!missingHref) link.href = href;
        parent.append(remountChip ? chip.cloneNode(true) : chip);
      }, 500);
      setTimeout(() => (window.readyToReplace = true), 1000);
    }
    window.replaceFollowUp = (mode) => {
      const next = template.cloneNode(true);
      const response = next.querySelector("model-response");
      if (keyed) {
        next.querySelector("user-query").dataset.messageId = "question-" + mode;
        response.dataset.responseId = "answer-" + mode;
      }
      if (mode === "other-question")
        next.querySelector(".question").textContent = "OTHER_PRIVATE";
      if (mode === "other-turn") next.id = "c123456789abcdef";
      if (mode === "other-route") history.pushState({}, "", path + "-other");
      if (mode === "no-prior") first.remove();
      if (mode === "other-prior") first.id = "f123456789abcdef";
      const complete = mode === "final";
      next.querySelector("strong").textContent = complete
        ? "追问答复已完成"
        : mode === "wrong-prefix"
          ? "WRONG_PRIVATE"
          : "追问答复 OTHER_PRIVATE";
      if (complete) {
        const actions = response.querySelector("message-actions");
        const cite = response.querySelector("source-footnote");
        const thought = response.querySelector("model-thoughts");
        actions.remove();
        cite.remove();
        thought.remove();
        // A remounted answer can fade in after its matching question.
        // The intervening scan must not classify the question as history.
        if (empty) {
          response.style.opacity = "0";
          setTimeout(() => (response.style.opacity = "1"), 280);
        }
        thought.textContent = "追问思考摘要";
        cite
          .querySelector(".cite")
          .insertAdjacentHTML(
            "beforeend",
            "<span class=snippet>追问资料摘要</span>",
          );
        // No more answer tokens or data-status hints after this render.
        setTimeout(() => {
          response.prepend(thought);
          response.querySelector(".plain").after(cite);
          response.append(actions);
        }, 380);
      }
      chat.lastElementChild.replaceWith(next);
    };
  };
}

// The page supplies URLs only after its native hover handler runs. Like
// Gemini, it removes the entire dialog again on mouseleave.
function nativeGeminiCards(urls) {
  const audit = (window.cardAudit = {
    opens: {},
    closes: {},
    interactions: [],
  });
  const editor = document.querySelector("[contenteditable]");
  for (const name of ["click", "focusin"])
    document.addEventListener(
      name,
      (event) => {
        if (event.target.closest("source-inline-chip"))
          audit.interactions.push(name);
      },
      true,
    );
  editor.addEventListener("blur", () => audit.interactions.push("blur"));
  function chip(label, sources, delay = 0, opened = false) {
    const node = document.createElement("source-inline-chip");
    node.innerHTML =
      '<div class="source-inline-chip-container"><button aria-haspopup="dialog" aria-expanded="false"><span class="source-title"></span></button></div>';
    const button = node.querySelector("button");
    button.setAttribute(
      "aria-label",
      "View source details for citation from " + label,
    );
    button.firstChild.textContent = label;
    let dialog, timers;
    function show() {
      button.setAttribute("aria-expanded", "true");
      dialog = document.createElement("span");
      dialog.className = "hover-card-container";
      dialog.setAttribute("role", "dialog");
      button.after(dialog);
      // Each card can arrive separately, or the dialog can stay empty.
      timers = sources.map((i, index) =>
        setTimeout(
          () => {
            const card = document.createElement("inline-source-card");
            card.innerHTML =
              '<a><span class="title"></span><span class="snippet"></span></a>';
            card.firstChild.href = urls[i];
            card.querySelector(".title").textContent = "标题" + i;
            card.querySelector(".snippet").textContent = "摘要" + i;
            dialog.append(card);
          },
          delay + index * 520,
        ),
      );
    }
    for (const target of [node, button]) {
      target.addEventListener("mouseenter", () => {
        if (dialog) return;
        audit.opens[label] = (audit.opens[label] || 0) + 1;
        show();
      });
      target.addEventListener("mouseleave", () => {
        if (!dialog) return;
        audit.closes[label] = (audit.closes[label] || 0) + 1;
        timers.forEach(clearTimeout);
        dialog.remove();
        dialog = null;
        button.setAttribute("aria-expanded", "false");
      });
    }
    if (opened) show();
    return node;
  }
  function replace(...chips) {
    const row = document.querySelector("#chat > :last-child model-response");
    row.removeAttribute("aria-busy");
    const carousel = document.createElement("sources-carousel-inline");
    carousel.append(...chips);
    row.querySelector("source-footnote").replaceWith(carousel);
  }
  replace(chip("历史", [0]));
  window.appendUnsent = () => {
    window.pair("UNRECORDED_PRIVATE");
    replace(chip("未记录", [1]));
  };
  document.addEventListener("keydown", (event) => {
    if (event.target !== editor || event.key !== "Enter") return;
    if (
      document.querySelector("#chat > :last-child .question").textContent ===
      "自动补全"
    )
      replace(
        chip("多来源 + 1", [0, 1]),
        chip("延迟来源", [2], 350),
        chip("无效卡", []),
      );
    else replace(chip("用户已开", [3], 0, true));
  });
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
  async function checkGeminiFollowUp(gemini, mode) {
    const page = await ctx.newPage();
    const site = { ...gemini, page };
    const path = site.prefix + "fixture-" + mode;
    await page.goto(site.origin + site.prefix + "old");
    const wrongPrior = mode === "no-prior" || mode === "other-prior";
    const remountChip = mode === "remount-chip";
    const missingHref = mode === "plain-text" || remountChip;
    const lateURL = "https://gemini.invalid/late#:~:text=R%26D";
    const provisional = mode === "provisional" || wrongPrior || missingHref;
    const empty = mode === "empty" || provisional;
    await page.evaluate(geminiFollowUp, {
      path,
      keyed: mode !== "unkeyed" && !provisional,
      empty,
      provisional,
      missingHref,
      remountChip,
    });
    await open(site, "等待发送");
    if (!(await panel.locator("#organicThought").isChecked()))
      await toggle("Thought", true);
    const current = async () =>
      (await records("gemini")).find((r) => r.path === path);
    // Same prompt twice. Only the second answer may be rebound.
    await send(page, "同文提问");
    await saved(site, mode, 2);
    const firstReply = (await current()).messages[1];
    if (remountChip) assert.ok(!firstReply.links[1].url);
    if (missingHref && !remountChip)
      await page.evaluate(() => {
        const chip = document.querySelector("source-inline-chip");
        chip.querySelector("button").setAttribute("aria-expanded", "false");
        chip.querySelector("[role=dialog]").hidden = true;
      });
    await send(page, "同文提问");
    await saved(site, mode, 4);
    const original = (await current()).messages;
    assert.equal(original[1].status, "complete");
    assert.equal(original[3].status, "generating");
    assert.equal(original[3].text, empty ? "" : "追问答复");
    const attempts = [];
    if (provisional) {
      await page.waitForFunction(() => window.readyToReplace);
      if (missingHref)
        await page.evaluate((href) => {
          const first = document.querySelector("model-response");
          if (first.querySelector(".plain").hasAttribute("href"))
            throw Error("expected plain label");
          const chip = first.querySelector("source-inline-chip");
          chip.querySelector(".cite").href = href;
          chip.querySelector("button").setAttribute("aria-expanded", "true");
          chip.querySelector("[role=dialog]").hidden = false;
        }, lateURL);
      if (wrongPrior) attempts.push(mode);
    } else if (mode === "leave") attempts.push("other-route");
    else {
      attempts.push("other-turn", "other-question");
      if (!empty) attempts.push("wrong-prefix");
    }
    for (const attempt of attempts) {
      await page.evaluate((name) => window.replaceFollowUp(name), attempt);
      await page.waitForTimeout(300);
      const interim = await current();
      assert.equal(interim.messages.length, 4, attempt);
      assert.equal(interim.messages[3].text, original[3].text, attempt);
      if (wrongPrior)
        assert.equal(interim.messages[3].status, "generating", attempt);
      assert.doesNotMatch(JSON.stringify(interim), /PRIVATE/, attempt);
    }
    if (mode === "leave") {
      assert.ok(
        !(await records("gemini")).some((r) => r.path === path + "-other"),
      );
    } else if (!wrongPrior) {
      await page.evaluate(() => window.replaceFollowUp("final"));
      let messages;
      for (let n = 0; n < 60; n++) {
        messages = (await current()).messages;
        if (messages[3].status === "complete" && messages[3].links.length === 2)
          break;
        await page.waitForTimeout(80);
      }
      const [, first, question, final] = messages;
      assert.deepEqual(
        messages.map((m) => m.id),
        original.map((m) => m.id),
      );
      assert.equal(first.status, "complete");
      assert.equal(first.id, firstReply.id);
      assert.equal(first.version, 1);
      assert.equal(first.text, firstReply.text);
      if (missingHref) {
        assert.deepEqual(first.links[0], firstReply.links[0]);
        assert.equal(first.links.length, 2);
        assert.equal(first.links[1].kind, "citation");
        if (remountChip) assert.equal(first.links[1].url, lateURL);
        else
          assert.deepEqual(
            first.links[1].targets.map((t) => t.url),
            [firstReply.links[1].url, lateURL],
          );
      } else assert.deepEqual(first.links, firstReply.links);
      assert.equal(
        first.steps.find((s) => s.kind === "search")?.results[0]?.url,
        remountChip ? lateURL : "https://gemini.invalid/cite/2",
      );
      assert.deepEqual(
        first.steps.filter((s) => s.kind === "thought").map((s) => s.text),
        ["页面思考"],
      );
      assert.equal(question.parentId, first.id);
      assert.equal(final.parentId, question.id);
      assert.equal(final.status, "complete", mode);
      assert.match(final.text, /^追问答复已完成/);
      assert.doesNotMatch(JSON.stringify(messages), /PRIVATE|版本关系待确认/);
      assert.doesNotMatch(JSON.stringify(first), /追问/);
      const url = "https://gemini.invalid/cite/3";
      assert.deepEqual(
        final.links.map((l) => [l.kind, l.url]),
        [
          ["link", "https://gemini.invalid/plain/3"],
          ["citation", url],
        ],
      );
      const card = final.steps.find((s) => s.kind === "search")?.results[0];
      assert.equal(card?.url, url);
      assert.equal(card?.snippet, "追问资料摘要");
      assert.ok(
        final.steps.some(
          (s) => s.kind === "thought" && s.text.includes("追问思考摘要"),
        ),
      );
      const replay = await ctx.newPage();
      await replay.goto(
        panelUrl + "#organic=" + encodeURIComponent((await current()).id),
      );
      await replay.getByText("过程视图", { exact: true }).click();
      if (missingHref) {
        const prior = replay.locator("article:not(.user)").first();
        await prior.locator(".org-link").click();
        assert.equal(
          await prior.locator(".org-target a").getAttribute("href"),
          firstReply.links[0].url,
        );
        await prior.locator(".ref").click();
        assert.deepEqual(
          await prior
            .locator(".org-target a")
            .evaluateAll((links) => links.map((l) => l.href)),
          remountChip ? [lateURL] : [firstReply.links[1].url, lateURL],
        );
      }
      const row = replay.locator("article:not(.user)").nth(1);
      await row.getByText("追问思考摘要", { exact: true }).waitFor();
      assert.equal(await row.locator(".evidence a").getAttribute("href"), url);
      await replay.close();
    }
    await panel.close();
    await page.close();
  }
  async function checkChatGPTCards(gpt) {
    const groups = [
      [
        [
          "NASA Science",
          "Webb FAQs",
          "https://science.nasa.gov/mission/webb/faqs-full/",
        ],
        ["Webb Team", "Webb Mirrors", "https://webb.invalid/mirrors"],
      ],
      [
        ["ESA", "Webb Launch", "https://esa.invalid/launch"],
        ["ESA Science", "Webb Science", "https://esa.invalid/science"],
        ["ESA Archive", "Webb Archive", "https://esa.invalid/archive"],
      ],
      [["JPL", "Webb Orbit", "https://jpl.invalid/orbit"]],
    ];
    const urls = groups.map((group) => group.map(([, , url]) => url));
    const page = await ctx.newPage();
    const site = { ...gpt, page };
    const path = gpt.prefix + "old";
    await page.goto(gpt.origin + path);
    await page.mouse.move(850, 560);
    await page.evaluate(nativeChatGPTCards, groups);
    await open(site, "已连接");
    await send(page, "DISABLED_PRIVATE");
    await toggle("Start", true);
    await state(site, "等待发送");
    await panel.close();
    await page.bringToFront();
    await send(page, "分组引用");
    await page
      .waitForFunction(() => window.cardAudit.closed.length >= 3, null, {
        timeout: 20000,
      })
      .catch(async () =>
        assert.fail(
          JSON.stringify(await page.evaluate(() => window.cardAudit)),
        ),
      );
    const audit = await page.evaluate(() => window.cardAudit);
    assert.deepEqual(audit.interactions, []);
    assert.deepEqual(audit.opened, ["sent-0", "sent-1", "sent-2"]);
    assert.deepEqual(
      audit.closed,
      audit.opened.map((id) => [id, 0]),
    );
    assert.deepEqual([...new Set(audit.visited)], urls.flat());
    assert.equal(page.url(), gpt.origin + path);
    assert.deepEqual(
      await page
        .locator("[role=dialog]")
        .evaluateAll((nodes) => nodes.map((n) => n.id)),
      ["radix-unrelated"],
    );
    assert.ok(
      await page.evaluate(() =>
        document.activeElement.matches("[contenteditable]"),
      ),
    );
    await open(site, "记录中");
    let saved;
    for (let i = 0; i < 60; i++) {
      saved = (await records("chatgpt")).find((r) => r.path === path);
      if (
        saved?.messages[1]?.steps.some((step) =>
          step.results?.some((r) => r.url === urls[2][0]),
        )
      )
        break;
      await page.waitForTimeout(100);
    }
    assert.equal(saved.messages.length, 2);
    assert.doesNotMatch(JSON.stringify(saved), /PRIVATE|utm_source/);
    const message = saved.messages[1];
    assert.doesNotMatch(message.gaps.join(), /版本关系待确认|缺少部分链接/);
    assert.equal(message.status, "complete");
    assert.match(message.text, /^回答 分组引用官网/);
    assert.doesNotMatch(message.text, /Webb Team|ESA Science|ESA Archive|摘要/);
    const [plain, ...refs] = message.links;
    assert.equal(plain.kind, "link");
    assert.equal(plain.url, "https://chatgpt.invalid/plain/3");
    assert.deepEqual(
      refs.map((l) => l.kind),
      ["citation", "citation", "citation"],
    );
    assert.deepEqual(
      refs.map((l) => l.label),
      ["NASA Science\n+1", "ESA\n+2", "JPL"],
    );
    assert.deepEqual(
      refs.map((l) => (l.targets || [l]).map((item) => item.url)),
      urls,
    );
    const cards = message.steps.flatMap((step) => step.results || []);
    assert.deepEqual(
      cards.map((r) => r.url),
      urls.flat(),
    );
    assert.deepEqual(
      cards.map((r) => [r.observedOrder, r.title, r.site, r.snippet]),
      groups
        .flat()
        .map(([site, title], i) => [i + 1, title, site, "摘要 " + title]),
    );
    const replay = await ctx.newPage();
    await replay.goto(panelUrl + "#organic=" + encodeURIComponent(saved.id));
    const hrefs = (selector) =>
      replay.locator(selector).evaluateAll((nodes) => nodes.map((a) => a.href));
    for (const [i, group] of urls.entries()) {
      await replay.locator(".prose .ref").nth(i).click();
      assert.deepEqual(await hrefs(".org-target a"), group);
    }
    await replay.getByText("过程视图", { exact: true }).click();
    await replay
      .locator(".evidence a")
      .nth(cards.length - 1)
      .waitFor();
    assert.deepEqual(await hrefs(".evidence a"), urls.flat());
    await replay.close();
    return site;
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
      const second = await saved(site, 2, 2);
      await open(site, "记录中");
      if (site.id === "gemini") {
        const partial = (await records(site.id)).find((r) =>
          r.path.endsWith("fixture-2"),
        ).messages[1];
        assert.equal(partial.text, "回答 Gemini");
        assert.equal(partial.status, "generating");
        // A different response ID must not take over the slot unless its
        // text continues the already saved answer to this very question.
        await page.evaluate(() => window.remount("wrong-prefix"));
        await page.evaluate(() => window.remount("other-question"));
        await page.evaluate(() => window.remount("final"));
        await saved(site, 2, 2, second);
        const final = (await records(site.id)).find((r) =>
          r.path.endsWith("fixture-2"),
        ).messages[1];
        assert.equal(final.id, partial.id);
        assert.equal(final.status, "complete");
      }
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
    const beforeChips = await saved(gemini, 2, 4);
    // Gemini can show a complete answer with an ordinary link, then insert
    // a citation in front of that link. This is not a new reply version.
    // Its text fragment can span thousands of characters. Verify the actual
    // destination, independently of the length of the accessible label.
    const quick =
      "https://gemini.invalid/quick#:~:text=" +
      encodeURIComponent("引用原文".repeat(100));
    await gemini.page.evaluate((url) => {
      const row = document.querySelector("#chat > :last-child model-response");
      const extra = row.querySelector("source-footnote").cloneNode(true);
      extra.className = "extra";
      extra.querySelector("a").href = url;
      extra.querySelector("button").textContent = "补充来源";
      extra.querySelector("button").setAttribute("aria-expanded", "false");
      extra.querySelector("[role=dialog]").hidden = true;
      row.querySelector(".plain").before(extra);
    }, quick);
    await saved(gemini, 2, 4, beforeChips);
    const latest = async () =>
      (await records("gemini")).find((r) => r.path.endsWith("fixture-2"));
    const inserted = await latest();
    assert.equal(inserted.messages.length, 4);
    assert.deepEqual(
      inserted.messages[3].links.map((l) => l.url),
      ["", "https://gemini.invalid/plain/5", "https://gemini.invalid/cite/5"],
    );
    // In the previous row a card only becomes visible after a CSS fade.
    // The new row's card opens and closes inside the 160ms debounce period.
    // Each must be read while visible and stay attached to its own reply.
    await gemini.page.evaluate(() => {
      const [first, second] = document.querySelectorAll("model-response");
      const slow = first.querySelector("source-inline-chip");
      const fast = second.querySelector(".extra source-inline-chip");
      const dialog = slow.querySelector("[role=dialog]");
      dialog.style.opacity = 0;
      slow.querySelector("a").href = "https://gemini.invalid/slow";
      setTimeout(() => {
        dialog.style.opacity = 1;
      }, 330);
      fast.querySelector("button").setAttribute("aria-expanded", "true");
      fast.querySelector("[role=dialog]").hidden = false;
      setTimeout(() => {
        fast.querySelector("button").setAttribute("aria-expanded", "false");
        fast.querySelector("[role=dialog]").hidden = true;
      }, 90);
    });
    await panel.waitForFunction(
      async ({ id, quick }) => {
        const { record } = await chrome.runtime.sendMessage({
          type: "organic.get",
          id,
        });
        return (
          record.messages[1].links[1].url === "https://gemini.invalid/slow" &&
          record.messages[3].links[0].url === quick
        );
      },
      { id: inserted.id, quick },
    );
    const enriched = await latest();
    assert.equal(enriched.messages.length, 4);
    assert.ok(!JSON.stringify(enriched.messages[1]).includes("/quick"));
    assert.ok(!JSON.stringify(enriched.messages[3]).includes("/slow"));
    assert.ok(!JSON.stringify(enriched).includes("版本关系待确认"));
    const replay = await ctx.newPage();
    await replay.goto(panelUrl + "#organic=" + encodeURIComponent(inserted.id));
    await replay.getByRole("button", { name: "补充来源" }).click();
    assert.equal(
      await replay.locator(".org-target a").getAttribute("href"),
      quick,
    );
    await replay.getByText("过程视图", { exact: true }).click();
    // Very long links expose their full destination in a local disclosure
    // next to the origin, independently of the accessible link name.
    const quickCard = replay.locator(".evidence").filter({
      has: replay.locator('a[href^="https://gemini.invalid/quick#"]'),
    });
    assert.equal(await quickCard.locator("a").getAttribute("href"), quick);
    await quickCard.locator(".org-address summary").click();
    assert.equal(
      await quickCard.locator(".org-address code").textContent(),
      quick,
    );
    await replay.close();
    await gemini.page.bringToFront();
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
    // A distinct answer in the same slot must remain a separate version,
    // even with identical citation markup during the completion window.
    await send(gemini.page, "版本核验");
    await saved(gemini, 2, 8);
    await gemini.page.evaluate(() => {
      document.querySelector(
        "#chat > :last-child model-response strong",
      ).textContent = "另一份答复";
    });
    await saved(gemini, 2, 9);
    const versions = (await latest()).messages.slice(-2);
    assert.match(versions[0].text, /^回答 版本核验/);
    assert.match(versions[1].text, /^另一份答复/);
    assert.equal(versions[1].version, 2);
    assert.ok(versions[1].gaps.includes("版本关系待确认"));

    // A fresh tab inherits the preference. Keep the panel closed throughout
    // the automatic hover pass, without clicking a citation or opening a URL.
    await panel.close();
    const auto = { ...gemini, page: await ctx.newPage() };
    await auto.page.goto(auto.origin + auto.prefix + "old");
    await auto.page.mouse.move(850, 560);
    const urls = [
      "https://source.invalid/a",
      "https://source.invalid/b",
      "https://source.invalid/c#:~:text=" +
        encodeURIComponent("长引用".repeat(150)),
      "https://source.invalid/user",
    ];
    await auto.page.evaluate(nativeGeminiCards, urls);
    await open(auto, "等待发送");
    await panel.close();
    await auto.page.bringToFront();
    await send(auto.page, "自动补全");
    // An echoed question added without a trusted send after capture has
    // started is not a recorded turn either.
    await auto.page.waitForFunction(() => window.cardAudit.opens["多来源 + 1"]);
    await auto.page.evaluate(() => window.appendUnsent());
    await auto.page.waitForFunction(
      () => {
        const { closes } = window.cardAudit;
        return closes["多来源 + 1"] && closes["延迟来源"] && closes["无效卡"];
      },
      null,
      { timeout: 16000 },
    );
    // A permanently empty dialog must settle, even if opening and closing it
    // generates more mutations. Allow one retry and a second timeout.
    await auto.page.waitForTimeout(2800);
    const audit = await auto.page.evaluate(() => window.cardAudit);
    assert.deepEqual(audit.interactions, []);
    assert.ok([1, 2].includes(audit.opens["无效卡"]));
    assert.deepEqual(audit.opens, {
      "多来源 + 1": 1,
      延迟来源: 1,
      无效卡: audit.opens["无效卡"],
    });
    assert.deepEqual(audit.closes, audit.opens);
    assert.equal(
      await auto.page
        .locator("source-inline-chip [aria-expanded=true]")
        .count(),
      0,
    );
    assert.ok(
      await auto.page.evaluate(() =>
        document.activeElement.matches("[contenteditable]"),
      ),
    );
    await send(auto.page, "手动查看");
    await auto.page
      .locator("#chat > :last-child inline-source-card a")
      .waitFor();
    await open(auto, "记录中");
    let automatic;
    for (let i = 0; i < 60; i++) {
      automatic = (await records("gemini")).find(
        (r) => r.path === auto.prefix + "old",
      );
      if (automatic?.messages[3]?.links.some((l) => l.url === urls[3])) break;
      await auto.page.waitForTimeout(100);
    }
    assert.equal(automatic.messages.length, 4);
    assert.equal(automatic.messages[3].links.at(-1).url, urls[3]);
    assert.doesNotMatch(JSON.stringify(automatic), /PRIVATE|版本关系待确认/);
    const answer = automatic.messages[1];
    const refs = answer.links.filter((l) => l.kind === "citation");
    assert.deepEqual(
      refs.map((l) => l.url),
      [urls[0], urls[2], ""],
    );
    assert.deepEqual(
      refs[0].targets.map((t) => t.url),
      urls.slice(0, 2),
    );
    assert.equal(refs[2].match, "unmatched");
    assert.doesNotMatch(answer.text, /标题|摘要/);
    const cards = answer.steps.find((s) => s.kind === "search").results;
    assert.deepEqual(
      cards.map((r) => r.url),
      urls.slice(0, 3),
    );
    assert.deepEqual(
      cards.map((r) => r.snippet),
      ["摘要0", "摘要1", "摘要2"],
    );
    const frozen = await ctx.newPage();
    await frozen.goto(
      panelUrl + "#organic=" + encodeURIComponent(automatic.id),
    );
    const hrefs = (selector) =>
      frozen.locator(selector).evaluateAll((nodes) => nodes.map((a) => a.href));
    await frozen
      .getByRole("button", { name: "多来源 + 1", exact: true })
      .click();
    assert.deepEqual(await hrefs(".org-target a"), urls.slice(0, 2));
    await frozen.getByRole("button", { name: "延迟来源", exact: true }).click();
    assert.deepEqual(await hrefs(".org-target a"), [urls[2]]);
    await frozen.getByText("过程视图", { exact: true }).click();
    await frozen.locator(".evidence a").nth(3).waitFor();
    assert.deepEqual(await hrefs(".evidence a"), urls);
    await frozen.close();
    // A popover already open when the row appears belongs to the user.
    assert.equal(
      await auto.page
        .locator("#chat > :last-child button[aria-haspopup=dialog]")
        .getAttribute("aria-expanded"),
      "true",
    );
    assert.deepEqual(
      await auto.page.evaluate(() => window.cardAudit.closes),
      audit.closes,
    );
    await panel.close();
    for (const mode of [
      "unkeyed",
      "keyed",
      "empty",
      "leave",
      "provisional",
      "plain-text",
      "remount-chip",
      "no-prior",
      "other-prior",
    ])
      await checkGeminiFollowUp(gemini, mode);
    const carousel = await checkChatGPTCards(gpt);
    for (const site of [...sites, auto, carousel]) {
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
