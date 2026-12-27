// Exercise the isolated-world parser with local DOM fixtures only.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({
    executablePath: chromium.executablePath(),
  });
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent("<main></main>");
    await page.addScriptTag({
      path: path.resolve(__dirname, "../extension/search-dom.js"),
    });
    await page.evaluate(() => {
      window.clicks = [];
      document.addEventListener(
        "click",
        (event) => {
          clicks.push(event.target.id);
          event.preventDefault();
        },
        true,
      );
      window.cleanTestUrl = (raw) => {
        const url = new URL(raw);
        if (!/^https?:$/.test(url.protocol)) return;
        url.hash = "";
        url.searchParams.delete("token");
        return url.href;
      };
    });
    const mount = (html) =>
      page.evaluate((markup) => {
        document.querySelector("main").innerHTML = markup;
        clicks.length = 0;
      }, html);
    const collect = (platform, canClick = false) =>
      page.evaluate(
        ({ platform, canClick }) =>
          collectCnSearch(
            platform,
            document.getElementById("reply"),
            cleanTestUrl,
            canClick,
          ),
        { platform, canClick },
      );
    const clicks = () => page.evaluate(() => window.clicks);

    for (const platform of ["腾讯元宝", "豆包"]) {
      await mount(
        '<article id="reply"><a href="https://wrong.invalid/">引用 2 篇</a>' +
          "<button>查看搜索结果</button><div>搜索了 2 个网页</div></article>",
      );
      assert.equal(await collect(platform, true), null);
      assert.deepEqual(await clicks(), []);
    }
    const doubao = (details = "", attributes = "") =>
      '<div class="flex flex-col gap-2 w-full">' +
      '<div id="details" class="cursor-pointer select-none" ' +
      attributes +
      '><div class="overflow-hidden text-sm">搜索 2 个关键词，参考 2 篇资料</div></div>' +
      details +
      "</div>";
    const terms =
      '<div class="mb-8 text-sm text-dbx-neutral-400">“路口排队溢出判断方法 交通 公开来源”、“信号交叉口排队溢出判定标准”</div>';
    const first =
      '<a href="https://source.invalid/a?token=secret#anchor">1.<div>来源一</div></a>';
    const second = '<a href="https://source.invalid/b">2.<br>来源二</a>';
    const reply = (html) =>
      '<article id="reply" data-testid="receive_message">' +
      html +
      "</article>";
    const db = (click) => collect("豆包", click);
    await mount(
      '<article data-testid="receive_message">' +
        doubao(terms + first + second) +
        "</article>" +
        reply(
          doubao() +
            '<div data-testid="message_text_content">' +
            doubao(terms + second) +
            "</div>",
        ),
    );
    const closed = await db(false);
    assert.equal(closed.expected, 2);
    assert.equal(closed.complete, false);
    assert.deepEqual(closed.results, []);
    assert.deepEqual(await clicks(), []);
    assert.equal((await db(true)).waiting, true);
    // The framework replaces the disclosure before mounting the list.
    await page.evaluate(() => {
      const node = document.querySelector("#reply #details");
      node.replaceWith(node.cloneNode(true));
    });
    await db(true);
    await page.evaluate((html) => {
      document
        .querySelector("#reply #details")
        .insertAdjacentHTML("afterend", html);
    }, terms + second);
    assert.equal((await db(true)).waiting, true);
    await page.evaluate((html) => {
      document
        .querySelector("#reply #details")
        .insertAdjacentHTML("afterend", html);
    }, first);
    assert.deepEqual(await db(true), {
      kind: "参考资料",
      expected: 2,
      complete: true,
      summaries: [],
      queries: [
        "路口排队溢出判断方法 交通 公开来源",
        "信号交叉口排队溢出判定标准",
      ],
      results: [
        {
          rank: 1,
          title: "来源一",
          url: "https://source.invalid/a",
          snippet: "",
        },
        {
          rank: 2,
          title: "来源二",
          url: "https://source.invalid/b",
          snippet: "",
        },
      ],
    });
    assert.deepEqual(await clicks(), ["details"]);
    for (const html of [
      doubao(terms + first),
      doubao(first + second),
      doubao(terms + first + first),
      doubao(terms + first + '<a href="javascript:void(0)">2. 无效链接</a>'),
      doubao("", 'aria-expanded="true"'),
      doubao("", 'aria-disabled="true"'),
      doubao("", 'role="link"'),
      "<pre>" + doubao() + "</pre>",
      "<nav>" + doubao() + "</nav>",
      '<a href="https://wrong.invalid/">' + doubao() + "</a>",
      doubao() + doubao(),
    ]) {
      await mount(reply(html));
      assert.ok(!(await db(true))?.complete, html);
      assert.deepEqual(await clicks(), [], html);
    }

    const yb = (click) => collect("腾讯元宝", click);
    const header =
      '<div class="hyc-component-deep-search-agent__think__header">' +
      '<div class="hyc-component-deep-search-agent__think__header__title">' +
      '<span id="process">已处理</span></div></div>';
    const group =
      '<div role="button" id="group" class="agent-process-timeline_groupHeader_abc" aria-expanded="false">已思考2次，搜索1次资料</div>';
    const child =
      '<div role="button" class="agent-process-timeline_childHead_abc">已搜索排队溢出判断标准及来源</div>' +
      '<div role="button" class="agent-process-timeline_childHead_abc">已思考私有推理</div>' +
      '<div class="markdown">已搜索正文里的描述</div>';
    const citation =
      '<button data-toolbar-type="citation" aria-label="引用2篇资料作为参考">引用</button>';
    const card = (
      id,
      title,
      href = "https://source.invalid/article?token=secret",
    ) =>
      '<li class="agent-dialogue-references__item" dt-cid="' +
      id +
      '"><a href="https://wrong.invalid/">无关操作</a>' +
      '<div class="hyc-common-markdown__ref_card" data-url="' +
      href +
      '"><h4>' +
      title +
      "</h4><p>资料摘要</p></div></li>";
    const yuanbao = (html, id = "c_2") =>
      '<article id="reply" data-conv-id="' +
      id +
      '" data-conv-speaker="ai">' +
      html +
      "</article>";
    const portal =
      "<aside><ul>" +
      card("c_1", "同会话中的旧来源") +
      card("x_2", "旧对话来源") +
      card("c_2", "文章一") +
      card("c_2", "文章二") +
      "</ul></aside>";
    await mount(yuanbao(header + citation) + portal);
    assert.equal((await yb(false)).expected, 2);
    assert.deepEqual(await clicks(), []);
    assert.equal((await yb(true)).waiting, true);
    await page.evaluate(() => {
      document
        .querySelector("#process")
        .parentElement.parentElement.classList.add(
          "hyc-component-deep-search-agent__think--expand",
        );
    });
    assert.equal((await yb(true)).waiting, true);
    assert.deepEqual(await clicks(), ["process"]);
    await page.evaluate(
      (markup) =>
        document
          .querySelector("#reply")
          .insertAdjacentHTML("beforeend", markup),
      group,
    );
    await yb(false);
    assert.deepEqual(await clicks(), ["process"]);
    assert.equal((await yb(true)).waiting, true);
    await yb(true);
    await page.evaluate((markup) => {
      const node = document.querySelector("#group");
      node.setAttribute("aria-expanded", "true");
      node.insertAdjacentHTML("afterend", markup);
    }, child);
    assert.deepEqual(await yb(true), {
      kind: "引用来源",
      expected: 2,
      complete: true,
      queries: [],
      summaries: ["已搜索排队溢出判断标准及来源"],
      results: ["文章一", "文章二"].map((title, i) => ({
        title,
        url: "https://source.invalid/article",
        rank: i + 1,
        snippet: "资料摘要",
      })),
    });
    assert.deepEqual(await clicks(), ["process", "group"]);
    const multiple =
      group
        .replace('aria-expanded="false"', 'aria-expanded="true"')
        .replace("搜索1次", "搜索2次") +
      child +
      child.replace("判断标准及来源", "现场调查");
    await mount(yuanbao(header + multiple + citation) + portal);
    const steps = await yb(true);
    assert.deepEqual(steps.summaries, [
      "已搜索排队溢出判断标准及来源",
      "已搜索排队溢出现场调查",
    ]);
    assert.equal(steps.complete, true);
    assert.deepEqual(await clicks(), []);
    await mount(
      yuanbao(citation) +
        card("c_2", "资料") +
        card("c_2", "无效", "javascript:void(0)"),
    );
    const short = await yb(true);
    assert.equal(short.complete, false);
    assert.equal(short.results.length, 1);
    assert.deepEqual(await clicks(), []);
    await mount(yuanbao("") + portal);
    const unknown = await yb(false);
    assert.equal(unknown.expected, null);
    assert.equal(unknown.complete, false);
    await mount(yuanbao(header + citation, "") + portal);
    assert.equal(await yb(true), null);
    assert.deepEqual(await clicks(), []);
    for (const markup of [
      header + group.replace('aria-expanded="false"', 'aria-expanded="true"'),
      '<div class="hyc-component-deep-search-agent__think--expand">' +
        header +
        "</div>",
      '<div class="hyc-content-md">' + header + group + "</div>",
      header + group.replace("，搜索1次资料", ""),
      "<code>" + header + group + "</code>",
      '<div aria-hidden="true">' + header + "</div>",
      '<a href="https://wrong.invalid/">' + header + "</a>",
      header + child,
    ]) {
      await mount(yuanbao(markup));
      await yb(true);
      assert.deepEqual(await clicks(), [], markup);
    }

    // The first expansion is lost on a slow render. The replacement title
    // accepts the next worker check, but no immediate repeat or read-only click.
    await page.clock.install();
    const nextCheck = () => page.clock.fastForward(3100);
    const titled = group.replace(
      "已思考2次，搜索1次资料",
      '<span id="title" class="agent-process-timeline_groupTitle_abc">已思考2次，搜索1次资料</span>',
    );
    await mount(yuanbao(group + citation) + portal);
    assert.equal((await yb(true)).waiting, true);
    await page.evaluate(
      ({ titled, child }) => {
        document.getElementById("group").outerHTML = titled;
        document.getElementById("title").addEventListener("click", (event) => {
          const parent = event.currentTarget.parentElement;
          parent.setAttribute("aria-expanded", "true");
          parent.insertAdjacentHTML(
            "afterend",
            '<div class="agent-process-timeline_groupBody_abc">' +
              child +
              "</div>",
          );
        });
      },
      { titled, child },
    );
    await yb(true);
    assert.deepEqual(await clicks(), ["group"]);
    await nextCheck();
    await yb(false);
    assert.deepEqual(await clicks(), ["group"]);
    assert.equal((await yb(true)).waiting, true);
    const recovered = await yb(true);
    assert.deepEqual(recovered.summaries, ["已搜索排队溢出判断标准及来源"]);
    assert.deepEqual(recovered.queries, []);
    assert.equal(recovered.complete, true);
    await nextCheck();
    await yb(true);
    assert.deepEqual(await clicks(), ["group", "title"]);

    // A permanently unresponsive timeline gets one retry, not one per poll.
    await mount(yuanbao(titled + citation) + portal);
    for (let i = 0; i < 2; i++) {
      assert.equal((await yb(true)).waiting, true);
      await yb(true);
      await nextCheck();
    }
    for (let i = 0; i < 3; i++) {
      const stalled = await yb(true);
      assert.ok(!stalled.waiting);
      assert.equal(stalled.complete, false);
      assert.deepEqual(stalled.summaries, ["已思考2次，搜索1次资料"]);
      assert.deepEqual(stalled.queries, []);
      assert.equal(stalled.results.length, 2);
      await nextCheck();
    }
    assert.deepEqual(await clicks(), ["title", "title"]);

    // The timeline's keyboard fallback must leave the focused editor alone.
    const accessible = titled
      .replace('id="group"', 'id="group" tabindex="0"')
      .replace(
        "groupHeader_abc",
        "groupHeader_abc agent-process-timeline_groupHeaderClickable_abc",
      )
      .replace(
        "</div>",
        '<svg class="agent-process-timeline_groupChevron_abc"></svg></div>',
      );
    await page.evaluate(() => {
      window.keys = [];
      document.addEventListener("keydown", (event) =>
        keys.push(["bubbled", event.target.id]),
      );
      document.addEventListener(
        "keydown",
        (event) =>
          keys.push([event.target.id, event.key, event.code, event.bubbles]),
        true,
      );
    });
    const monitor = async (markup, respond = false) => {
      await mount(
        yuanbao(markup + citation) +
          portal +
          '<textarea id="editor">保留草稿</textarea>',
      );
      await page.evaluate(
        ({ respond, child }) => {
          keys.length = 0;
          const input = document.getElementById("editor");
          input.focus();
          for (const type of ["input", "beforeinput", "keydown", "blur"])
            input.addEventListener(type, () => keys.push(["editor", type]));
          if (!respond) return;
          const group = document.getElementById("group");
          group.addEventListener("keydown", (event) => {
            if (event.key === "Enter" && event.target === group) {
              group.setAttribute("aria-expanded", "true");
              group.insertAdjacentHTML("afterend", child);
            }
          });
        },
        { respond, child },
      );
    };
    const keys = () => page.evaluate(() => window.keys);
    // A disclosure that opens on press must not be closed by a follow-up
    // click. Its nested search step is the only public summary to keep.
    await monitor(accessible);
    await page.evaluate((markup) => {
      const group = document.getElementById("group");
      group.addEventListener("mousedown", () => {
        group.setAttribute("aria-expanded", "true");
        group.insertAdjacentHTML("afterend", markup);
      });
    }, child);
    await yb(true);
    await nextCheck();
    const pressed = await yb(true);
    assert.equal(pressed.complete, true);
    assert.deepEqual(pressed.summaries, ["已搜索排队溢出判断标准及来源"]);
    assert.deepEqual(await clicks(), []);
    assert.deepEqual(await keys(), []);
    await monitor(accessible, true);
    await yb(true);
    await yb(true);
    await nextCheck();
    await yb(false);
    assert.deepEqual(await keys(), []);
    assert.deepEqual(await clicks(), ["title"]);
    await yb(true);
    const keyboard = await yb(true);
    assert.deepEqual(keyboard.summaries, ["已搜索排队溢出判断标准及来源"]);
    assert.equal(keyboard.complete, true);
    await nextCheck();
    await yb(true);
    assert.deepEqual(await keys(), [["group", "Enter", "Enter", false]]);
    assert.deepEqual(await clicks(), ["title"]);
    assert.deepEqual(
      await page.evaluate(() => [
        document.activeElement.id,
        document.activeElement.value,
      ]),
      ["editor", "保留草稿"],
    );
    await monitor(accessible);
    for (let i = 0; i < 5; i++) {
      await yb(true);
      await nextCheck();
    }
    assert.deepEqual(await keys(), [["group", "Enter", "Enter", false]]);
    assert.deepEqual(await clicks(), ["title"]);
    for (const markup of [
      accessible.replace('tabindex="0"', 'tabindex="-1"'),
      accessible.replace('role="button"', 'role="note"'),
      accessible.replace("groupHeaderClickable", "plain"),
      accessible.replace("groupChevron", "other"),
    ]) {
      await monitor(markup);
      await yb(true);
      await nextCheck();
      await yb(true);
      assert.deepEqual(await keys(), [], markup);
    }
    for (const nested of [
      '<a href="https://wrong.invalid/"><svg></svg></a>',
      '<span role="link"></span>',
      '<input value="保留草稿">',
      '<span contenteditable="true"></span>',
    ]) {
      await monitor(accessible.replace("</div>", nested + "</div>"));
      await yb(true);
      await nextCheck();
      await yb(true);
      assert.deepEqual(await keys(), [], nested);
      assert.deepEqual(await clicks(), [], nested);
    }
    console.log(
      "Passed Doubao search details and Yuanbao process summaries, turn-bound cards and disclosure guards.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
