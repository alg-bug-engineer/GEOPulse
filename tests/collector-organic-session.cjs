// Full packaged extension with isolated Chromium and synthetic, offline Doubao pages.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const base = "https://www.doubao.com";
const fixture = `<!doctype html><meta charset=utf-8><main>
<div data-testid=send_message><div data-testid=message_text_content>OLD_PRIVATE</div></div>
<div data-testid=receive_message data-status=complete><p data-testid=message_text_content>HISTORY</p></div>
</main>
<textarea data-testid=chat_input_input></textarea>
<button data-testid=chat_input_send_button>发送</button>
<script>
const main=document.querySelector('main');
const input=document.querySelector('textarea');
let sent=0;
function add(role,html) {
 const el=document.createElement("div");
 el.dataset.testid=role+"_message";
 el.innerHTML=html;
 main.append(el);
 return el;
}
function send() {
 sent++;
 const text=input.value; input.value="";
 const q=add('send','<div data-testid=message_text_content></div>');
 q.firstChild.textContent=text;
 if(text==='F25') {
   const answer=add('receive','<div data-testid=message_text_content>|</div><button data-testid=message_action_copy>复制</button>');
   answer.dataset.status="complete";
   return;
 }
 const answer=add('receive','<div class="group/thinking-box-root"><div data-thinking-box=content><span data-thinking-box=title>已完成思考</span><div data-thinking-box=step-message>展开后可见的过程</div></div></div><div data-testid=message_text_content>初稿</div>');
 if(location.pathname==='/chat') history.pushState({},'', '/chat/local_test');
 fetch('/samantha/chat/completion').then(r=>r.text());
}
document.querySelector('button').onclick=send;
input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();send();}};
</script>`;
(async () => {
  const dir = path.resolve(__dirname, "../extension");
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  });
  const issues = [],
    requests = [];
  ctx.on("page", (page) => page.on("pageerror", (e) => issues.push(e.message)));
  try {
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const panelUrl = new URL("sidepanel.html", worker.url()).href;
    await ctx.route("https://**/*", (r) => {
      const url = r.request().url();
      requests.push(url);
      if (url === base + "/samantha/chat/completion")
        return r.fulfill({
          contentType: "text/event-stream",
          body: 'data: {"search_queries":["合成检索"],"search_results":[{"title":"资料","url":"https://example.org/doc?token=SECRET","rank":7}]}\n\ndata: {"thinking_block":{"text":"PRIVATE_STREAM"}}\n\n',
        });
      if (url.startsWith(base + "/chat"))
        return r.fulfill({ contentType: "text/html", body: fixture });
      return r.abort();
    });
    const chat = await ctx.newPage();
    const panel = await ctx.newPage();
    await panel.goto(panelUrl);
    await chat.goto(base + "/chat");
    await chat.bringToFront();
    panel.setDefaultTimeout(4500);
    const tabId = await worker.evaluate(
      async () =>
        (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id,
    );
    const api = (type, args = {}) =>
      panel.evaluate((m) => chrome.runtime.sendMessage(m), {
        type: "organic." + type,
        tabId,
        ...args,
      });
    const state = async () => (await api("status")).state;
    const wait = async (fn, label) => {
      for (let i = 0; i < 65; i++) {
        if (await fn()) return;
        await new Promise((r) => setTimeout(r, 75));
      }
      throw Error(
        label +
          " " +
          JSON.stringify({
            state: panel.isClosed() ? null : await state(),
            issues,
            feedback: panel.isClosed()
              ? ""
              : await panel.locator("#organicFeedback").textContent(),
          }),
      );
    };
    const get = async (id) => (await api("get", { id })).record;
    const send = async (text, button = false) => {
      await chat.locator("textarea").fill(text);
      if (button)
        await chat
          .locator("button[data-testid=chat_input_send_button]")
          .click();
      else await chat.locator("textarea").press("Enter");
    };
    await panel.evaluate(() => document.querySelector("#goOrganic").click());
    const handshake = () =>
      worker.evaluate(
        (id) => chrome.tabs.sendMessage(id, { type: "organic.handshake" }),
        tabId,
      );
    // Exercise the original explicit one-document protocol separately from
    // the persistent switch covered in collector-organic-auto.cjs.
    const initial = await handshake();
    const live = await api("start", {
      documentId: initial.documentId,
      path: initial.path,
      mode: "live",
      thought: true,
    });
    assert.ok(live.ok, JSON.stringify(live));
    await wait(async () => (await state())?.status === "active", "start");
    const id = (await state()).id;
    const record = () => get(id);
    await chat.locator("textarea").fill("DRAFT_PRIVATE");
    await chat.evaluate(() =>
      main.prepend(main.firstElementChild.cloneNode(true)),
    );
    await api("recheck");
    assert.equal((await api("list")).total, 0);
    assert.equal(
      await worker.evaluate(
        (id) => chrome.tabs.sendMessage(id, "start"),
        tabId,
      ),
      false,
    );
    await send("一问");
    await wait(
      async () => (await record())?.messages.length === 2,
      "first pair",
    );
    await chat.evaluate(() => {
      history.replaceState({}, "", "/chat/123456");
      const a = main.lastElementChild;
      a.querySelector("[data-thinking-box=step-message]").remove();
      a.querySelector("[data-testid=message_text_content]").innerHTML =
        '定稿 <a href="https://example.org/" data-copy-href="https://example.org/">主页</a> <span data-copy-href="https://example.org/" data-copy-label="来源">来源</span>';
      a.insertAdjacentHTML(
        "beforeend",
        "<button data-testid=message_action_copy>复制</button><button data-testid=message_action_regenerate>再试</button>",
      );
    });
    await wait(
      async () => (await record())?.messages[1].status === "complete",
      "completion",
    );
    assert.equal((await api("recheck")).ok, true);
    const first = await record();
    assert.equal(first.path, "/chat/123456");
    assert.deepEqual(
      first.messages[1].links.map((l) => l.kind),
      ["link", "citation"],
    );
    assert.match(JSON.stringify(first), /展开后可见的过程/);
    assert.match(JSON.stringify(first), /合成检索/);
    assert.equal(
      first.messages[1].steps.find((s) => s.provenance === "同源流").results[0]
        .explicitStreamRank,
      7,
    );
    assert.equal(
      first.messages[1].steps.find((s) => s.provenance === "同源流").results[0]
        .observedOrder,
      1,
    );
    assert.doesNotMatch(
      JSON.stringify(first),
      /OLD_PRIVATE|HISTORY|DRAFT_PRIVATE|SECRET|PRIVATE_STREAM/,
    );
    await chat.locator("[data-testid=message_action_regenerate]").click();
    await chat.evaluate(() => {
      main.lastElementChild.innerHTML =
        "<div data-testid=message_text_content>第二版</div><button data-testid=message_action_copy>复制</button>";
    });
    await wait(
      async () => (await record()).messages.length === 3,
      "regenerate",
    );
    const v = (await record()).messages;
    assert.equal(v[1].version, 1);
    assert.equal(v[2].version, 2);
    assert.equal(v[2].turnId, v[1].turnId);
    assert.equal(v[2].steps.length, 0);
    assert.equal((await api("pause")).state.status, "paused");
    await send("PAUSED_PRIVATE");
    assert.equal((await api("resume")).state.status, "active");
    await send("一问", true);
    await wait(async () => (await record()).messages.length === 5, "resume");
    const latest = await record();
    assert.notEqual(latest.messages[3].turnId, latest.messages[0].turnId);
    assert.doesNotMatch(JSON.stringify(latest), /PAUSED_PRIVATE/);
    await chat.evaluate(() => {
      history.pushState({}, "", "/chat/999");
      main.innerHTML = "<div data-testid=send_message>OTHER_PRIVATE</div>";
    });
    await wait(async () => (await state()).status === "ended", "SPA stop");
    assert.doesNotMatch(JSON.stringify(await record()), /OTHER_PRIVATE/);
    assert.equal((await record()).messages[4].status, "interrupted");
    await chat.reload();
    await chat.bringToFront();
    await wait(
      async () => (await handshake().catch(() => null))?.ok,
      "handshake",
    );
    const { documentId, path: current } = await handshake();
    const save = await api("start", {
      documentId,
      path: current,
      mode: "snapshot",
      thought: false,
    });
    assert.ok(save.ok, JSON.stringify(save));
    assert.equal(save.state.status, "ended");
    assert.equal((await get(save.state.id)).messages.length, 2);
    // F25: copy controls appear before Doubao converts a Markdown prefix
    // into a table. Force a checkpoint for each intermediate DOM frame.
    const tableRun = await api("start", {
      documentId,
      path: current,
      mode: "live",
      thought: false,
    });
    assert.ok(tableRun.ok, JSON.stringify(tableRun));
    await send("F25");
    const tableMessages = async () => (await get(tableRun.state.id)).messages;
    const render = async (html) => {
      await chat.evaluate((html) => {
        main.lastElementChild.firstElementChild.innerHTML = html;
      }, html);
      assert.ok((await api("recheck")).ok);
    };
    assert.ok((await api("recheck")).ok);
    const prefix = (await tableMessages())[1];
    assert.equal(prefix.text, "|");
    await render("| 颜色 | 数量 |\n| --- | --- |");
    const firstRow =
      "<table><tr><th>颜色</th><th>数量</th></tr><tr><td>紫色</td><td>7</td></tr>";
    await render(firstRow + "</table>");
    await render(firstRow + "<tr><td>橙色</td><td>12</td></tr></table>");
    const table = await tableMessages();
    assert.equal(table.length, 2);
    assert.equal(table[1].id, prefix.id);
    assert.equal(table[1].version, 1);
    assert.equal(table[1].status, "complete");
    assert.equal(table[1].text, "颜色\t数量\n紫色\t7\n橙色\t12");
    assert.match(JSON.stringify(table[1].tree), /"tag":"table"/);
    assert.ok(!table[1].gaps.includes("版本关系待确认"));
    // A conflicting replacement still needs its own version.
    await render("<p>完全不同的答复</p>");
    const replaced = await tableMessages();
    assert.equal(replaced.length, 3);
    assert.equal(replaced[1].text, table[1].text);
    assert.equal(replaced[2].version, 2);
    assert.equal(replaced[2].text, "完全不同的答复");
    assert.ok(replaced[2].gaps.includes("版本关系待确认"));
    await api("delete", { id: tableRun.state.id });
    const start = await api("start", {
      documentId,
      path: current,
      mode: "live",
      thought: false,
    });
    assert.ok(start.ok, JSON.stringify(start));
    await send("关闭思考");
    await wait(
      async () => (await get(start.state.id))?.messages.length === 2,
      "opt out",
    );
    assert.doesNotMatch(
      JSON.stringify(await get(start.state.id)),
      /展开后可见的过程/,
    );
    await chat.evaluate(() => {
      const answer = main.lastElementChild;
      const question = answer.previousElementSibling;
      question.insertAdjacentHTML(
        "beforeend",
        "<button data-testid=message_action_edit>编辑</button>",
      );
      answer.insertAdjacentHTML(
        "afterend",
        "<button data-testid=chat_input_local_break_button>停止</button><button data-testid=message_edit_confirm>确认编辑</button>",
      );
      document.querySelector("[data-testid=message_edit_confirm]").onclick =
        () => {
          question.firstElementChild.textContent = "编辑后的问题";
          answer.innerHTML =
            "<p data-testid=message_text_content>编辑后的答案</p><button data-testid=message_action_copy>复制</button>";
        };
    });
    await chat.locator("[data-testid=chat_input_local_break_button]").click();
    await chat.locator("[data-testid=message_action_edit]").click();
    await chat.locator("[data-testid=message_edit_confirm]").click();
    await wait(
      async () => (await get(start.state.id)).messages.length === 4,
      "edited branch",
    );
    const edited = (await get(start.state.id)).messages;
    assert.equal(edited[1].status, "stopped");
    assert.deepEqual(
      edited.map((m) => m.text),
      ["关闭思考", "初稿", "编辑后的问题", "编辑后的答案"],
    );
    assert.notEqual(edited[0].turnId, edited[2].turnId);
    assert.equal(edited[3].parentId, edited[2].id);
    await api("delete", { id: start.state.id });
    await send("AFTER_DELETE");
    await chat.waitForTimeout(320);
    assert.equal((await api("get", { id: start.state.id })).ok, false);
    assert.equal((await api("list")).total, 2);
    assert.equal(
      (
        await worker.evaluate(async () =>
          Object.keys(await chrome.storage.local.get(null)).filter((x) =>
            x.startsWith("capture:"),
          ),
        )
      ).length,
      0,
    );
    assert.equal(requests.filter((u) => u.endsWith("/completion")).length, 5);
    assert.ok(
      requests.every((u) => u.startsWith(base + "/")),
      "unexpected external request",
    );
    // Simulate a longer conversation with the side panel CLOSED. The only
    // extension page used below is opened after all user actions.
    const run = await api("start", {
      documentId,
      path: current,
      mode: "live",
      thought: true,
    });
    assert.ok(run.ok, JSON.stringify(run));
    await panel.close();
    const delays = [];
    const verifyCount = async (n) => {
      const size = await worker.evaluate(async (id) => {
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open("collector-organic");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        try {
          return await new Promise((resolve, reject) => {
            const req = db
              .transaction("sessions")
              .objectStore("sessions")
              .get(id);
            req.onsuccess = () => resolve(req.result?.count || 0);
            req.onerror = () => reject(req.error);
          });
        } finally {
          db.close();
        }
      }, run.state.id);
      return size === n;
    };
    let count = 0;
    for (let i = 0; i < 30; i++) {
      const t = performance.now();
      await send("合成问 " + i, i % 2 === 0);
      await chat.evaluate((i) => {
        const a = main.lastElementChild;
        a.innerHTML =
          (i >= 20
            ? '<div class="group/thinking-box-root"><div data-thinking-box=title>已完成思考</div><div data-thinking-box=step-message>合成过程 ' +
              i +
              "</div></div>"
            : "") +
          (i >= 10 && i < 20
            ? '<div data-testid="search_panel"><button>搜索 1 个关键词，参考 1 篇资料</button><div data-testid="search_query">合成词 ' +
              i +
              '</div><a href="https://example.org/' +
              i +
              '">1. 资料</a></div>'
            : "") +
          '<div data-testid="message_text_content">合成答 ' +
          i +
          '</div><button data-testid="message_action_copy">复制</button><button data-testid="message_action_regenerate">再生成</button>';
      }, i);
      count += 2;
      await wait(() => verifyCount(count), "30-turn acknowledgement");
      delays.push(performance.now() - t);
      if (i % 6 === 0) {
        await chat
          .locator("[data-testid=message_action_regenerate]")
          .last()
          .click();
        await chat.evaluate((i) => {
          main.lastElementChild.innerHTML =
            "<div data-testid=message_text_content>改写 " +
            i +
            "</div><button data-testid=message_action_copy>复制</button>";
        }, i);
        count++;
        await wait(() => verifyCount(count), "new version");
      }
    }
    const review = await ctx.newPage();
    await review.goto(panelUrl);
    const op = (type) =>
      review.evaluate((m) => chrome.runtime.sendMessage(m), {
        type: "organic." + type,
        tabId,
        id: run.state.id,
      });
    assert.ok((await op("recheck")).ok);
    assert.ok((await op("stop")).ok);
    const { record: sample } = await op("get");
    assert.equal(sample.messages.length, 65);
    const q = sample.messages.filter((m) => m.role === "user");
    assert.equal(q.length, 30);
    for (const [i, user] of q.entries()) {
      const answers = sample.messages.filter(
        (m) => m.turnId === user.turnId && m.role === "assistant",
      );
      assert.equal(user.text, "合成问 " + i);
      assert.equal(answers.length, i % 6 === 0 ? 2 : 1);
      assert.equal(answers[0].text, "合成答 " + i);
      if (i % 6 === 0) assert.equal(answers[1].text, "改写 " + i);
      if (i >= 20)
        assert.ok(
          answers[0].steps.some(
            (s) => s.kind === "thought" && s.text === "合成过程 " + i,
          ),
        );
      if (i >= 10 && i < 20)
        assert.ok(
          answers[0].steps.some(
            (s) => s.queries?.includes("合成词 " + i) && s.results.length === 1,
          ),
        );
    }
    const p95 = Math.round(delays.sort((a, b) => a - b)[28]);
    console.log(
      "30 synthetic turns, 5 rerolls with panel closed, echo-to-pair check incl. automation P95",
      p95,
      "ms",
    );
    assert.ok(p95 < 3000);
    assert.deepEqual(issues, []);
    console.log(
      "Passed real extension organic protocol, baseline, SPA promotion, streams, visible thought, versions, pause/resume, deletion and snapshots.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
