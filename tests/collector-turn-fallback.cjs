// Use the real content script in an isolated Chromium tab with local fixtures.
// Read-only recovery exercises prompt binding, the completion gate and storage.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

const source =
  '<sup><a href="https://source.invalid/p?token=secret">1</a></sup>';
const body =
  "正文" +
  source +
  '<span class="reasoning-panel">旧推理<a href="https://wrong.invalid/">x</a></span>' +
  "<nav>导航</nav><span hidden>隐藏</span><button>复制</button>";
const finish = '<button data-testid="message_action_copy">复制</button>';
const cases = [
  {
    url: "https://www.doubao.com/chat/12345",
    role: "data-role",
    native:
      '<div data-testid="send_message"><span data-testid="message_text_content">问题</span></div>' +
      '<div data-testid="receive_message"><div class="thinking"><div class="markdown">早期草稿</div></div>' +
      '<div class="markdown">' +
      body +
      "</div>" +
      finish +
      "</div>",
  },
  {
    url: "https://chat.deepseek.com/a/chat/s/a1",
    role: "data-message-author-role",
    native:
      '<div class="ds-message">问题</div>' +
      '<div class="ds-message"><div class="ds-think-content"><div class="ds-markdown">推理</div></div>' +
      '<div class="ds-markdown">' +
      body +
      "</div></div>",
  },
  {
    url: "https://yuanbao.tencent.com/chat/agent/123",
    role: "data-turn",
    native:
      '<div class="hyc-content-text">问题</div><div class="hyc-content-md">' +
      body +
      "</div>",
  },
  {
    url: "https://www.kimi.com/chat/thread",
    role: "data-author",
    native:
      '<div class="user-content__text">问题</div>' +
      '<article class="process-flow__entry is-thinking"><div class="markdown">早期草稿</div></article>' +
      '<article class="process-flow__entry is-body-text"><div class="markdown">' +
      body +
      "</div></article>",
  },
];

(async () => {
  const browser = await chromium.launch({
    executablePath: chromium.executablePath(),
  });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: "<main></main>",
      }),
    );
    async function read(url, html, managed = false) {
      await page.goto(url);
      await page.evaluate((markup) => {
        document.querySelector("main").innerHTML = markup;
        window.snapshots = [];
        chrome.runtime = {
          onMessage: {
            addListener(fn) {
              window.ask = (msg) =>
                new Promise((resolve) => fn(msg, {}, resolve));
            },
          },
          async sendMessage(m) {
            if (m.type === "snapshot") snapshots.push(m.record);
            return true;
          },
        };
      }, html);
      for (const name of [
        "adapters",
        "evidence-url",
        "search-dom",
        "search-panels",
        "content",
      ]) {
        await page.addScriptTag({
          path: path.resolve(__dirname, "../extension/" + name + ".js"),
        });
      }
      return page.evaluate(async (managed) => {
        const { platform, empty } = await ask("probe");
        const req = {
          platform,
          managed,
          id: "local",
          page: location.href,
          stable: 0,
          seconds: 60,
          prompt: "问题",
        };
        const restored = await ask({ ...req, op: "recover" });
        if (!restored) return { empty, done: false };
        const check = () => ask({ ...req, op: "check", ...restored });
        let result,
          rounds = 0;
        do {
          result = await check();
          rounds++;
        } while (result.waiting && rounds < 4);
        return { empty, rounds, done: !!result.done, record: snapshots.at(-1) };
      }, managed);
    }
    for (const { url, role, native } of cases) {
      const prompt = "<div " + role + '="user">问题</div>';
      const answer =
        "<div " +
        role +
        '="assistant"><div class="markdown">' +
        body +
        "</div>" +
        finish +
        "</div>";
      const noise =
        "<aside>" +
        prompt +
        answer +
        '</aside><div style="display:none">' +
        prompt +
        answer +
        "</div>";
      for (const html of [native, prompt + answer]) {
        const result = await read(url, noise + html);
        assert.ok(result.done, url + " " + JSON.stringify(result));
        assert.deepEqual(
          result.record.turns.map((t) => [t.role, t.text]),
          [
            ["user", "问题"],
            ["assistant", "正文1"],
          ],
        );
        const reply = result.record.turns[1];
        assert.deepEqual(
          reply.links.map((l) => [l.kind, l.url]),
          [["citation", "https://source.invalid/p"]],
        );
        assert.ok(JSON.stringify(reply.tree).includes('"ref":0'));
        assert.doesNotMatch(
          JSON.stringify(result.record),
          /推理|草稿|复制|导航|隐藏|wrong|secret/,
        );
      }
      for (const bad of [
        prompt + answer + answer,
        prompt + answer.replace(role, "data-unknown-role"),
        "<article>" + prompt + "</article><article>" + answer + "</article>",
        prompt + '<div class="markdown">无关旧文本</div>',
        prompt.replace("问题", "旧题") + answer,
        "<aside>" + native + "</aside>",
        prompt +
          "<div " +
          role +
          '="assistant"><div class="thinking">私有推理</div></div>',
        native + prompt + answer,
      ]) {
        const result = await read(url, bad);
        assert.equal(result.done, false, url + " accepted " + bad);
      }
      assert.equal((await read(url, prompt + answer + answer)).empty, false);
    }
    const doubao = await read(
      cases[0].url,
      '<div data-testid="send_message">问题</div><div data-testid="receive_message">' +
        '<div data-testid="message_text_content">正文</div>' +
        '<div data-testid="source_card_list">' +
        '<div data-testid="source_card" data-url="https://source.invalid/article?token=secret">' +
        '<h4>来源</h4><a href="https://wrong.invalid/action">操作</a></div>' +
        '<div data-testid="reference_card"><a href="https://source.invalid/cited">引用</a></div></div>' +
        '<div data-testid="source_card"><a href="https://wrong.invalid/1">一</a><a href="https://wrong.invalid/2">二</a></div>' +
        '<a href="https://wrong.invalid/share">分享</a><div data-url="https://wrong.invalid/extra">无关内容</div>' +
        '<div class="thinking"><div data-testid="source_card" data-url="https://wrong.invalid/reason">推理</div></div>' +
        finish +
        "</div>",
      true,
    );
    assert.equal(doubao.done, true);
    assert.equal(doubao.record.turns[1].text, "正文");
    assert.deepEqual(
      doubao.record.turns[1].links.map((l) => [l.kind, l.url]),
      [
        ["result", "https://source.invalid/article"],
        ["citation", "https://source.invalid/cited"],
      ],
    );
    assert.doesNotMatch(JSON.stringify(doubao.record), /wrong|secret/);
    const row = (id) =>
      '<li class="agent-dialogue-references__item" dt-cid="' +
      id +
      '"><div class="hyc-common-markdown__ref_card" data-url="https://source.invalid/same"><h4>来源</h4></div></li>';
    for (const [label, cards, missing] of [
      ["引用 2 篇", 0, 2],
      ["引用2篇", 1, 1],
      ["引用（2）", 2, undefined],
      ["查看引用", 0, undefined],
    ]) {
      const result = await read(
        cases[2].url,
        '<div data-conv-speaker="human">问题</div><div data-conv-speaker="ai" data-conv-id="test_2" data-conv-outputting="false">' +
          '<div class="hyc-content-md">正文<a href="https://source.invalid/inline">链接</a></div>' +
          '<div class="agent-chat__toolbar"><button data-toolbar-type="citation" aria-label="' +
          label +
          '">引用</button></div></div>' +
          "<aside><ul>" +
          row("test_1") +
          row("test_2").repeat(cards) +
          "</ul></aside>",
        true,
      );
      assert.ok(result.done);
      assert.equal(result.rounds, 2);
      const reply = result.record.turns[1];
      assert.equal(reply.text, "正文链接");
      assert.equal(reply.links.length, cards ? 2 : 1);
      assert.equal(reply.missingSources, missing);
    }
    const grouped = await read(
      cases[2].url,
      '<div data-conv-speaker="human">问题</div><div data-conv-speaker="ai" data-conv-id="test_2">' +
        '<div class="hyc-content-md">这是排队溢出的直接判断依据<span class="hyc-common-markdown__ref-list__trigger" data-idx-list="1,3"></span>。https://source.invalid/comment#similar#1</div>' +
        '<div class="agent-chat__toolbar"><button data-toolbar-type="citation" aria-label="引用2篇资料作为参考">源</button></div></div>' +
        "<aside><ul>" +
        row("test_1").replace("data-url", "data-idx=1 data-url") +
        row("test_2").replace("data-url", "data-idx=1 data-url") +
        row("test_2")
          .replace("data-url", "data-idx=3 data-url")
          .replace("/same", "/comment#similar#1") +
        "</ul></aside>",
      true,
    );
    const marked = grouped.record.turns[1];
    assert.equal(marked.links[0].position, marked.text.indexOf("。"));
    assert.equal(marked.links[1].position, marked.links[0].position);
    assert.equal(
      marked.links[1].occurrences.at(-1).position,
      marked.text.indexOf("https"),
    );
    assert.equal(marked.search.complete, true);
    assert.match(marked.links[1].url, /#similar#1$/);
    console.log(
      "Passed citation drawer gaps, duplicate cards and detached source filtering.",
    );
    console.log(
      "Passed four domestic turn variants, role-bound fallback, citation positions and ambiguous/stale content checks.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
