// Chromium DOM integration with a private, in-memory extension message peer.
// No external web requests or platform accounts are used.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

(async () => {
  const browser = await chromium.launch({
    executablePath: chromium.executablePath(),
  });
  try {
    const page = await browser.newPage();
    let body;
    await page.route("**/*", (r) =>
      r.fulfill({ contentType: "text/html; charset=utf-8", body }),
    );
    const question = "交通中如何定义溢出？";
    const rich =
      '<div data-testid="chat_input_input"><div><div class="tiptap ProseMirror" contenteditable="true" autofocus><p class="is-editor-empty" data-placeholder="发消息..."><br class="ProseMirror-trailingBreak"></p></div></div><span>其他工具</span></div>';
    const send =
      '<button data-testid="chat_input_send_button" id="flow-end-msg-send">发送</button>';
    async function load(html, host = "www.doubao.com") {
      body = html;
      await page.goto("https://" + host + "/chat/");
      await page.evaluate((prompt) => {
        const channels = [];
        window.clicks = 0;
        window.log = [];
        window.authorize = () => true;
        window.send = (msg) =>
          new Promise((resolve) => channels[0](msg, {}, resolve));
        chrome.runtime = {
          onMessage: { addListener: (fn) => channels.push(fn) },
          async sendMessage(m) {
            log.push(m);
            if (m.type === "authorizeClick") return authorize();
            if (m.type === "cadence") return 30;
            return true;
          },
        };
        window.promptText = prompt;
        document.addEventListener("click", (e) => {
          if (
            e.target.closest(
              "button,[role=button],[data-testid=chat_input_send_button]",
            )
          )
            clicks++;
        });
      }, question);
      for (const name of [
        "adapters",
        "evidence-url",
        "search-dom",
        "search-panels",
        "content",
      ])
        await page.addScriptTag({
          path: path.resolve(__dirname, "../extension/" + name + ".js"),
        });
      return page.evaluate(async () => {
        const probe = await send({ op: "probe", prompt: promptText });
        window.task = {
          op: "send",
          id: "task",
          managed: true,
          prompt: promptText,
          path: location.pathname,
          documentId: probe.documentId,
        };
        window.begin = () => send({ ...task, op: "begin" });
        return probe;
      });
    }
    async function submit() {
      return page.evaluate(async () => {
        const started = await begin();
        if (!started?.active) throw Error("begin failed");
        return send(task);
      });
    }
    const probe = await load(rich + send);
    assert.deepEqual(probe.editor, {
      kind: "contenteditable",
      focused: true,
      draftLength: 0,
      sameDraft: false,
      attachment: false,
      readOnly: false,
      disabled: false,
    });
    await page.evaluate(() => {
      document.querySelector("button").onclick = () => {
        history.pushState({}, "", "/chat/local_pending");
        document.body.insertAdjacentHTML(
          "beforeend",
          '<div data-testid="send_message"><span>我</span><div data-testid="message_text_content"></div><button>复制</button></div><div data-testid="receive_message">OK</div>',
        );
        document.querySelector(
          "[data-testid=message_text_content]",
        ).textContent = document.querySelector(".ProseMirror").textContent;
      };
    });
    assert.ok((await submit()).waiting);
    assert.equal(await page.locator(".ProseMirror p").textContent(), question);
    assert.equal(await page.evaluate(() => clicks), 1);
    assert.ok(
      await page.evaluate(() =>
        log.some((m) => m.type === "progress" && m.received),
      ),
    );
    assert.ok(
      await page.evaluate(() =>
        log.some(
          (m) => m.type === "snapshot" && m.record.turns[0].text === promptText,
        ),
      ),
    );
    await page.evaluate(() => send(task));
    assert.equal(await page.evaluate(() => clicks), 1);
    const pending = await page.evaluate(async () => {
      const check = () => send({ ...task, op: "check", stable: 0 });
      const results = [await check(), await check()];
      history.replaceState({}, "", "/chat/123456");
      return results;
    });
    assert.ok(pending.every((r) => r.waiting));
    // replaceState by itself should persist the stable conversation path.
    await page.waitForFunction(
      () =>
        log.some(
          (m) =>
            m.type === "snapshot" && m.record.page.endsWith("/chat/123456"),
        ),
      undefined,
      { timeout: 2500 },
    );
    const answer = await page.evaluate(async () => {
      const reply = document.querySelector('[data-testid="receive_message"]');
      reply.innerHTML =
        '<div data-testid="message_text_content">开头</div><div data-testid="think_block"><div data-testid="message_text_content">推理</div><button data-testid="message_action_copy">复制</button></div>';
      const check = () => send({ ...task, op: "check", stable: 0 });
      const pending = [await check(), await check()];
      reply.insertAdjacentHTML(
        "beforeend",
        '<div data-testid="message_text_content">末段</div><button data-testid="message_action_copy">复制回答</button>',
      );
      await check();
      const done = await check();
      const last = log.filter((m) => m.type === "snapshot").at(-1);
      return { pending, done, answer: last.record.turns[1].text };
    });
    assert.ok(answer.pending.every((r) => r.waiting));
    assert.equal(answer.done.done, true);
    assert.equal(answer.answer, "开头\n末段");
    const textarea =
      '<textarea data-testid="chat_input_input" autofocus></textarea>';
    // A storage acknowledgement for stale text must never mark the task done.
    await load(textarea + send);
    await page.evaluate(() => {
      document.querySelector("button").onclick = () => {
        history.pushState({}, "", "/chat/654321");
        document.body.insertAdjacentHTML(
          "beforeend",
          '<div data-testid="send_message"></div><div data-testid="receive_message">第一版</div>',
        );
        document.querySelector('[data-testid="send_message"]').textContent =
          promptText;
      };
    });
    assert.ok((await submit()).waiting);
    const changed = await page.evaluate(async () => {
      const check = () => send({ ...task, op: "check", stable: 0 });
      await check();
      const original = chrome.runtime.sendMessage;
      chrome.runtime.sendMessage = async (m) => {
        if (m.type === "snapshot")
          document.querySelector(
            '[data-testid="receive_message"]',
          ).textContent = "第二版";
        return original(m);
      };
      // New evidence forces a real write even if the first answer is unchanged.
      window.postMessage(
        { source: "GEO_PULSE_SSE", type: "SEARCH", queries: ["测试"] },
        location.origin,
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      const stale = await check();
      chrome.runtime.sendMessage = original;
      const updating = await check();
      const complete = await check();
      return {
        stale,
        updating,
        complete,
        latest: log.filter((m) => m.type === "snapshot").at(-1).record.turns[1]
          .text,
      };
    });
    assert.ok(changed.stale.waiting);
    assert.ok(changed.updating.waiting);
    assert.ok(changed.complete.done);
    assert.equal(changed.latest, "第二版");
    // Both platforms can defer mounting a transcript for a background tab.
    // A late transcript must finish the original task without sending again.
    const dsComposer = `<div>
      <div><textarea id="chat-input" autofocus></textarea></div>
      <div>
        <div role="button" id="attachment"><svg width="16" height="16"><path d="M2 1L6 2L6 8Z"/></svg></div>
        <div role="button" id="arrow"><svg width="16" height="16"><path d="M8.3125 0.980206C8.66767 1 8.9 2 9 3V15.0417H7V3.95579Z"/></svg></div>
      </div>
    </div>`;
    // A hidden page can render the question but no assistant turn. Anchor the
    // fake clock at the final click grant so the 60-second boundary is exact.
    await load(dsComposer, "chat.deepseek.com");
    await page.evaluate(() => {
      authorize = () => {
        window.clickTime = Date.now();
        Date.now = () => clickTime;
        return true;
      };
      document.querySelector("#arrow").onclick = () => {
        history.pushState({}, "", "/a/chat/s/echo-only");
        const question = document.createElement("div");
        question.className = "ds-message";
        question.textContent = document.querySelector("textarea").value;
        document.body.append(question);
      };
    });
    assert.ok((await submit()).waiting);
    const echoed = await page.evaluate(async () => {
      let hidden = true;
      Object.defineProperty(document, "hidden", { get: () => hidden });
      const check = (ms) => {
        Date.now = () => clickTime + ms;
        return send({ ...task, op: "check", stable: 25 });
      };
      const early = await check(59999);
      const stalled = await check(60000);
      hidden = false;
      const foreground = await check(61000);
      hidden = true;
      const stop = document.createElement("button");
      stop.setAttribute("aria-label", "停止生成");
      document.body.append(stop);
      const generating = await check(62000);
      stop.remove();
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div class="ds-message"><div class="ds-assistant-message-main-content"><div class="ds-markdown">半段</div></div></div>',
      );
      const partial = await check(63000);
      document.querySelector(".ds-markdown").textContent = "完整回答";
      const changed = await check(88000);
      const done = await check(113000);
      return {
        early,
        stalled,
        foreground,
        generating,
        partial,
        changed,
        done,
        clicks,
        authorizations: log.filter((m) => m.type === "authorizeClick").length,
        received: log.some((m) => m.type === "progress" && m.received),
        latest: log.filter((m) => m.type === "snapshot").at(-1)?.record.turns,
      };
    });
    assert.equal(echoed.received, true);
    for (const key of [
      "early",
      "foreground",
      "generating",
      "partial",
      "changed",
    ]) {
      assert.equal(echoed[key].waiting, true, key);
      assert.ok(!echoed[key].delayed && !echoed[key].answerDelayed, key);
    }
    assert.deepEqual(echoed.stalled, {
      waiting: true,
      delayed: true,
      answerDelayed: true,
      hidden: true,
    });
    assert.equal(echoed.done.done, true);
    assert.deepEqual(
      echoed.latest.map((turn) => turn.text),
      [question, "完整回答"],
    );
    assert.equal(echoed.clicks, 1);
    assert.equal(echoed.authorizations, 1);
    for (const [host, composer, path, transcript] of [
      [
        "www.doubao.com",
        textarea + send,
        "/chat/123123",
        '<div data-testid="send_message"><div data-testid="message_text_content" id="question"></div></div><div data-testid="receive_message"><div data-testid="message_text_content">迟到的回答</div><button data-testid="message_action_copy">复制</button></div>',
      ],
      [
        "chat.deepseek.com",
        dsComposer,
        "/a/chat/s/a1b2-c3",
        '<div class="ds-message" id="question"></div><div class="ds-message"><div class="ds-think-header">思考中</div><div class="ds-assistant-message-main-content"><div class="ds-markdown">迟到的回答</div></div></div>',
      ],
    ]) {
      await load(composer, host);
      await page.evaluate(() => {
        window.actions = [];
        document.addEventListener("click", (event) =>
          actions.push(event.target.closest("button,[role=button]")?.id),
        );
      });
      const sent = await submit();
      assert.ok(sent.waiting, sent.error);
      const late = await page.evaluate(
        async ({ path, transcript }) => {
          let time = Date.now();
          Date.now = () => time;
          const check = () => send({ ...task, op: "check", stable: 25 });
          time += 31000;
          const delay = await check();
          time += 30000;
          const retry = await check();
          history.pushState({}, "", path);
          document.body.insertAdjacentHTML("beforeend", transcript);
          document.querySelector("#question").textContent =
            document.querySelector("textarea").value;
          const mounted = await check();
          time += 26000;
          const done = await check();
          const snapshot = log.filter((m) => m.type === "snapshot").at(-1);
          return {
            delay,
            retry,
            mounted,
            done,
            clicks,
            actions,
            authorizations: log.filter((m) => m.type === "authorizeClick")
              .length,
            record: snapshot?.record,
          };
        },
        { path, transcript },
      );
      assert.ok(late.delay.waiting && late.delay.delayed, host);
      assert.ok(late.retry.waiting && late.mounted.waiting, host);
      assert.ok(late.done.done, late.done.error || host);
      assert.equal(late.clicks, 1);
      assert.equal(late.authorizations, 1);
      assert.deepEqual(late.actions, [
        host === "chat.deepseek.com" ? "arrow" : "flow-end-msg-send",
      ]);
      assert.equal(late.record.page, "https://" + host + path);
      assert.deepEqual(
        late.record.turns.map((t) => [t.role, t.text]),
        [
          ["user", question],
          ["assistant", "迟到的回答"],
        ],
      );
    }
    // Yuanbao can still show the assistant landing URL while the answer and
    // the sources drawer expose the live conversation ID and turn number.
    const yuanbao =
      '<div class="ql-editor" contenteditable="true"><p><br></p></div><div role="button" id="yuanbao-send-btn">发送</div>';
    for (const example of [
      {
        route: "/chat/agent-42",
        id: "conv-abc_12",
        expected: "/chat/agent-42/conv-abc",
        open: true,
      },
      {
        route: "/chat/agent-42",
        id: "conv-history_2",
        expected: "/chat/agent-42/conv-history",
        countOnly: true,
      },
      {
        route: "/chat/agent-42/stable-url",
        id: "conv-different_2",
        expected: "/chat/agent-42/stable-url",
      },
      {
        route: "/chat/agent-42",
        id: "../untrusted_5",
        expected: "/chat/agent-42",
      },
    ]) {
      await load(yuanbao, "yuanbao.tencent.com");
      await page.evaluate(({ route, id, open, countOnly }) => {
        history.replaceState({}, "", route);
        task.path = route;
        window.sent = window.opened = window.followed = 0;
        const addCard = (where, turn, url, title) => {
          const row = document.createElement("li");
          row.className = "agent-dialogue-references__item";
          row.setAttribute("dt-cid", turn);
          row.innerHTML =
            '<div class="hyc-common-markdown__ref_card"><h4></h4></div>';
          row.firstElementChild.dataset.url = url;
          row.querySelector("h4").textContent = title;
          row.onclick = () => followed++;
          where.append(row);
        };
        document.getElementById("yuanbao-send-btn").onclick = () => {
          sent++;
          document.body.insertAdjacentHTML(
            "beforeend",
            '<div data-conv-speaker="human"><span class="hyc-content-text"></span><button>复制</button></div>' +
              '<div data-conv-speaker="ai" data-conv-outputting="false"><div class="hyc-content-md">本轮回答</div>' +
              '<div class="agent-chat__toolbar"><button data-toolbar-type="citation">引用 2 篇</button></div></div>' +
              "<aside><ul></ul></aside>",
          );
          document.querySelector(".hyc-content-text").textContent =
            document.querySelector(".ql-editor").textContent;
          const answer = document.querySelector('[data-conv-speaker="ai"]');
          answer.dataset.convId = id;
          // All sources are present but the process details have only a
          // counter. Reopening the landing URL would lose this exact turn.
          if (countOnly)
            answer.insertAdjacentHTML(
              "afterbegin",
              '<div role="button" class="agent-process-timeline_groupHeader_abc" aria-expanded="true">已思考2次，搜索1次资料</div>',
            );
          const drawer = document.querySelector("aside ul");
          // The platform can leave a previous turn's drawer under the
          // current message. The generic link walker must not adopt it.
          addCard(
            answer,
            id.replace(/_\d+$/, "_1"),
            "https://stale.invalid/nested",
            "旧轮次嵌套卡片",
          );
          addCard(
            drawer,
            id.replace(/_\d+$/, "_1"),
            "https://stale.invalid/previous",
            "同一会话旧轮次",
          );
          addCard(
            drawer,
            "other_12",
            "https://stale.invalid/unrelated",
            "另一会话",
          );
          addCard(drawer, "", "https://stale.invalid/unknown", "未绑定来源");
          const appendMatched = () => {
            addCard(
              drawer,
              id,
              "https://source.invalid/a?token=redact",
              "来源甲",
            );
            if (!countOnly)
              addCard(drawer, id, "https://source.invalid/a", "来源甲（重复）");
            addCard(drawer, id, "https://source.invalid/b", "来源乙");
          };
          if (!open) appendMatched();
          answer.querySelector("[data-toolbar-type]").onclick = () => {
            opened++;
            appendMatched();
          };
        };
      }, example);
      assert.ok((await submit()).waiting);
      const outcome = await page.evaluate(async () => {
        const check = () => send({ ...task, op: "check", stable: 0 });
        const results = [];
        for (let i = 0; i < 3; i++) {
          const status = await check();
          results.push(status);
          if (!status.waiting) break;
        }
        const snapshots = log
          .filter((m) => m.type === "snapshot")
          .map((m) => m.record);
        return { sent, opened, followed, results, snapshots };
      });
      assert.ok(outcome.results.at(-1).done, JSON.stringify(outcome.results));
      assert.equal(outcome.sent, 1);
      assert.equal(outcome.opened, example.open ? 1 : 0);
      assert.equal(outcome.followed, 0);
      assert.doesNotMatch(
        JSON.stringify(outcome.snapshots),
        /stale\.invalid|redact/,
      );
      const record = outcome.snapshots.at(-1);
      assert.equal(
        record.page,
        "https://yuanbao.tencent.com" + example.expected,
      );
      if (example.countOnly) {
        const done = outcome.results.at(-1);
        assert.equal(done.resultCount, 2);
        assert.equal(done.expected, 2);
        assert.equal(done.incomplete, true);
        assert.equal(done.path, example.route);
        assert.equal(done.needsHistory, true);
        assert.equal(done.historyPath, new URL(record.page).pathname);
      }
      assert.deepEqual(
        record.turns.map((t) => t.text),
        [question, "本轮回答"],
      );
      assert.deepEqual(
        record.turns[1].links.map((l) => [l.kind, l.url, l.title]),
        [
          ["citation", "https://source.invalid/a", "来源甲"],
          ["citation", "https://source.invalid/b", "来源乙"],
        ],
      );
    }
    for (const [markup, error] of [
      [textarea.replace("</textarea>", question + "</textarea>"), /已包含本题/],
      [rich.replace("<br", "其他草稿<br"), /已有草稿/],
      [rich.replace("<br", '<img alt="附件"><br'), /附件/],
    ]) {
      const check = await load(markup + send);
      assert.match(check.reason, error);
      assert.match((await submit()).error, error);
      assert.equal(await page.evaluate(() => clicks), 0);
    }
    await load(textarea + send);
    await page.evaluate(() => {
      authorize = () => false;
    });
    assert.equal((await submit()).unsent, true);
    assert.equal(await page.evaluate(() => clicks), 0);
    await load(textarea + send);
    await page.evaluate(() => {
      authorize = () => {
        document.querySelector("textarea").value = "其他草稿";
        return true;
      };
    });
    assert.match((await submit()).error, /草稿/);
    assert.equal(await page.evaluate(() => clicks), 0);
    await load(textarea + send);
    await page.evaluate(async () => {
      await begin();
    });
    await page.locator("textarea").click();
    assert.match((await page.evaluate(() => send(task))).error, /人工操作/);
    assert.equal(await page.evaluate(() => clicks), 0);
    await load(textarea + send.replace("<button", "<button disabled"));
    await page.evaluate(async () => {
      await begin();
      window.result = send(task);
    });
    await page.waitForFunction(() =>
      log.some((m) => m.stage?.includes("启用")),
    );
    const stop = await page.evaluate(() => send({ ...task, op: "cancel" }));
    assert.equal(stop.cancelled, true);
    assert.equal((await page.evaluate(() => result)).unsent, true);
    await page.evaluate(() => {
      document.querySelector("button").disabled = false;
    });
    assert.equal((await page.evaluate(() => send("status"))).active, false);
    assert.equal(await page.evaluate(() => clicks), 0);
    await load(textarea + send);
    await page.evaluate(async () => {
      await begin();
      authorize = () =>
        new Promise((resolve) => {
          window.allow = resolve;
        });
      window.result = send(task);
    });
    await page.waitForFunction(() => !!window.allow);
    await page.evaluate(async () => {
      await send({ ...task, op: "cancel" });
      allow(true);
    });
    assert.equal((await page.evaluate(() => result)).unsent, true);
    assert.equal(await page.evaluate(() => clicks), 0);
    console.log(
      "Passed autofocus, Doubao ProseMirror wrapper, receipt, DeepSeek arrow, Yuanbao conversation IDs and turn-specific citations, the 60-second hidden-answer threshold, delayed replies, no retries, draft and attachment safety, cancellation and authorization races.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
