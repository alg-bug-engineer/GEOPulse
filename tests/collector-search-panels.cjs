// No account or network. All navigation is fulfilled by the fixture in this
// process. Mount one panel layer between calls to model delayed portal renders.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const routes = {
  DeepSeek: "https://chat.deepseek.com/a/chat/s/offline",
  Kimi: "https://www.kimi.com/chat/offline",
};
const source = "https://source.invalid/article";
const pdf = "https://source.invalid/report.pdf";
const deepSeek = (control = '<span id="bottom">2 个网页</span>') =>
  '<article class="ds-message" id="reply">' +
  '<div class="ds-assistant-message-main-content"><div class="ds-markdown">' +
  '<span>搜索到 99 个网页</span>第一处引用<a aria-label="1" href="' +
  source +
  '#section-1">1</a>，第二处引用<a aria-label="2" href="' +
  source +
  '#section-2">2</a>。</div></div>' +
  control +
  "</article>";
const dsCard = (rank, title, url) =>
  '<a href="' +
  url +
  '"><span class="ds-markdown-cite">' +
  rank +
  '</span><div class="search-view-card__title">' +
  title +
  '</div><div class="search-view-card__snippet">摘要' +
  rank +
  "</div></a>";
const card1 = dsCard(1, "第一段", source + "#section-1");
const card2 = dsCard(2, "第二段", source + "#section-2");

const ref =
  '<div class="segment-assistant-actions"><button id="ref" class="ref-action">参考资料</button></div>';
const processToggle =
  '<button id="process" class="process-flow__header" aria-expanded="false">思考过程</button>';
const kimi = (answer, tools = processToggle + ref) =>
  '<article class="segment-assistant" id="reply">' +
  tools +
  '<div class="process-flow__entry is-body-text"><div class="markdown">' +
  answer +
  "</div></div></article>";
const group = (id, count) =>
  '<div class="toolcall-container toolcall-web_search">' +
  '<div role="button" class="toolcall-trigger" aria-expanded="false" id="' +
  id +
  '">' +
  count +
  "</div></div>";
const searchItem = (url, title) =>
  '<a href="' +
  url +
  '" class="search-tool-detail-item"><span class="search-tool-detail-title">' +
  title +
  "</span></a>";
const cite = (url, title, site) =>
  '<a href="' +
  url +
  '" class="site-item"><span class="site-title">' +
  title +
  '</span><span class="site-name">' +
  site +
  "</span></a>";
const panel = (count, cards) =>
  '<aside class="side-panel"><div class="generic-header__title">参考资料 ' +
  count +
  '</div><div class="sites">' +
  cards +
  "</div></aside>";
const pdfLabel =
  '<span id="badge" class="pua-ref-cite-tag" data-label="PDF | 交通研究"></span>';

(async () => {
  const browser = await chromium.launch({
    executablePath: chromium.executablePath(),
  });
  try {
    const page = await browser.newPage({ offline: true });
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: '<!doctype html><style>.pua-ref-cite-tag::before {content: attr(data-label)}</style><main></main><div id="portal"></div>',
      }),
    );
    async function load(platform, html) {
      await page.goto(routes[platform]);
      for (const source of ["evidence-url", "search-panels"])
        await page.addScriptTag({
          path: path.resolve(__dirname, "../extension/" + source + ".js"),
        });
      await page.evaluate(
        ({ platform, html }) => {
          document.querySelector("main").innerHTML = html;
          const turn = document.getElementById("reply");
          const clean = (raw) => {
            const url = new URL(raw);
            if (!/^https?:$/.test(url.protocol)) return;
            url.searchParams.delete("token");
            url.hash = collectorSafeHash(url.hash);
            return url.href;
          };
          window.actions = [];
          document.addEventListener(
            "click",
            (event) => {
              event.preventDefault();
              actions.push(event.target.id);
            },
            true,
          );
          window.sample = (allow) =>
            collectorSearch.sample(platform, turn, clean, allow);
          window.attach = () => {
            const blocks = [...turn.querySelectorAll(".ds-markdown,.markdown")];
            const text = blocks.map((el) => el.innerText).join("\n");
            const links = [];
            const refs = new Map();
            for (const block of blocks)
              for (const el of block.querySelectorAll("a[href]")) {
                refs.set(el, links.length);
                links.push({
                  url: clean(el.href),
                  kind: "link",
                  label: el.innerText.trim(),
                });
              }
            const extras = collectorSearch.attach(
              platform,
              turn,
              blocks,
              links,
              refs,
              text,
            );
            return {
              ...extras,
              text,
              links,
              marks: [...refs].map(([el, index]) => [el.id, index]),
            };
          };
        },
        { platform, html },
      );
    }
    const sample = (allow = true) =>
      page.evaluate((v) => window.sample(v), allow);
    const attach = () => page.evaluate(() => window.attach());
    const actions = () => page.evaluate(() => window.actions);
    const portal = (html) =>
      page.evaluate((html) => {
        document.querySelector("#portal").innerHTML = html;
      }, html);
    const expand = (id, html) =>
      page.evaluate(
        ({ id, html }) => {
          const button = document.getElementById(id);
          button.setAttribute("aria-expanded", "true");
          button.innerText = "已展开";
          button.insertAdjacentHTML("afterend", html);
        },
        { id, html },
      );

    await load(
      "DeepSeek",
      deepSeek().replace(
        '<div class="ds-assistant-message-main-content">',
        '<span id="top">搜索到 2 个网页</span><div class="ds-assistant-message-main-content">',
      ),
    );
    assert.equal((await sample(false)).expected, 2);
    assert.deepEqual(await actions(), []);
    assert.equal((await sample()).waiting, true);
    await sample();
    await portal(
      card2 +
        '<div class="ds-message">' +
        card1 +
        "</div>" +
        "<div hidden>" +
        card1 +
        "</div>" +
        dsCard(3, "超出总数", source) +
        dsCard(1, "无效链接", "javascript:void(0)"),
    );
    const partial = await sample();
    assert.equal(partial.complete, false);
    assert.deepEqual(
      partial.results.map((r) => r.rank),
      [2],
    );
    await portal(card2 + card1);
    assert.equal((await sample()).complete, true);
    const ds = await attach();
    assert.deepEqual(ds.search.results, [
      {
        title: "第一段",
        snippet: "摘要1",
        rank: 1,
        url: source + "#section-1",
      },
      {
        title: "第二段",
        snippet: "摘要2",
        rank: 2,
        url: source + "#section-2",
      },
    ]);
    assert.deepEqual(
      ds.links.map((l) => [l.rank, l.citation, l.title, l.position]),
      [
        [1, true, "第一段", ds.text.indexOf("1")],
        [2, true, "第二段", ds.text.indexOf("2")],
      ],
    );
    for (const link of ds.links) assert.equal(link.anchorText, ds.text);
    await portal("");
    await sample();
    assert.deepEqual((await attach()).search, ds.search);
    assert.deepEqual(await actions(), ["bottom"]);

    const steps =
      '<span id="step1">搜索到 21 个网页</span>' +
      '<span id="step2">搜索到 13 个网页</span>' +
      "<span hidden>搜索到 42 个网页</span>";
    await load(
      "DeepSeek",
      deepSeek(steps + '<span id="total">30 个网页</span>'),
    );
    assert.equal((await sample()).expected, 30);
    await portal(
      Array.from({ length: 30 }, (_, i) =>
        dsCard(i + 1, "网页 " + (i + 1), source + "?n=" + i),
      ).join(""),
    );
    const merged = await sample();
    assert.equal(merged.complete, true);
    assert.deepEqual(merged.summaries, [
      "搜索到 21 个网页",
      "搜索到 13 个网页",
    ]);
    assert.deepEqual(merged.queries, []);
    assert.deepEqual(await actions(), ["total"]);
    await load("DeepSeek", deepSeek(steps));
    assert.equal((await sample()).expected, null);
    assert.deepEqual(await actions(), []);

    // A source list opened on another reply cannot be associated with us.
    await load("DeepSeek", deepSeek());
    await portal(card1 + card2);
    assert.deepEqual((await sample()).results, []);
    assert.deepEqual(await actions(), []);
    for (const block of [
      '<a href="https://wrong.invalid/"><span>2 个网页</span></a>',
      "<pre><span>2 个网页</span></pre>",
      "<div hidden><span>2 个网页</span></div>",
      '<div class="ds-markdown"><span>2 个网页</span></div>',
      '<div aria-disabled="true"><span>2 个网页</span></div>',
    ]) {
      await load("DeepSeek", deepSeek(block));
      await sample();
      assert.deepEqual(await actions(), [], block);
    }
    await load("DeepSeek", deepSeek());
    await page.evaluate(() => document.getElementById("reply").remove());
    assert.equal(await sample(), null);
    assert.deepEqual(await actions(), []);

    const answer =
      "路口观察数据" +
      pdfLabel +
      "，路口说明" +
      '<a class="pua-ref-cite-tag" data-label="来源 | 报道" href="' +
      source +
      '?f_link_type=ref#section-1">详情</a>。';
    await load("Kimi", kimi(answer));
    await sample(false);
    assert.deepEqual(await actions(), []);
    assert.equal((await sample()).waiting, true);
    await sample();
    assert.deepEqual((await actions()).sort(), ["process", "ref"]);
    const pdfCard = cite(pdf, "交叉口调查", "交通研究");
    await portal(panel(2, pdfCard));
    await expand(
      "process",
      group("group1", "搜索 2 个网页") + group("group2", "1 result"),
    );
    assert.equal((await sample()).expected, 3);
    assert.equal((await attach()).missingSources, 1);
    await sample();
    await portal(
      panel(2, pdfCard + cite(source + "#section-1", "说明页", "报道")),
    );
    await expand(
      "group1",
      searchItem(pdf, "调查报告") + searchItem(source + "#section-1", "说明"),
    );
    assert.equal((await sample()).complete, false);
    await expand("group2", searchItem(source + "#section-2", "另一个段落"));
    const final = await sample();
    assert.equal(final.complete, true);
    assert.equal(final.waiting, false);
    assert.deepEqual(
      final.results.map((r) => [r.rank, r.title]),
      [
        [1, "调查报告"],
        [2, "说明"],
        [3, "另一个段落"],
      ],
    );
    const result = await attach();
    assert.equal(result.missingSources, undefined);
    assert.deepEqual(result.marks, [
      ["", 0],
      ["badge", 1],
    ]);
    const badge = result.links[1];
    assert.deepEqual(
      [badge.label, badge.rank, badge.url, badge.title, badge.position],
      ["PDF | 交通研究", 1, pdf, "交叉口调查", "路口观察数据".length],
    );
    assert.equal(badge.anchorText, result.text);
    assert.equal(result.links[0].title, "说明页");
    assert.equal(result.links[0].position, result.text.indexOf("详情"));
    assert.equal(result.links[0].citation, true);
    assert.deepEqual((await actions()).sort(), [
      "group1",
      "group2",
      "process",
      "ref",
    ]);

    const segment = (id, label = "Expand tool calls", open = false) =>
      '<div class="process-flow__segment-content"><button class="process-segment-header" id="' +
      id +
      '" aria-label="' +
      label +
      '" aria-expanded="' +
      open +
      '">工具</button></div>';
    await load("Kimi", kimi(segment("body"), processToggle));
    await sample();
    await expand(
      "process",
      segment("segment1") +
        segment("segment2") +
        segment("open", "Collapse tool calls", true) +
        segment("wrong", "Expand reasoning") +
        "<div hidden>" +
        segment("hidden") +
        "</div>" +
        '<a href="https://wrong.invalid/">' +
        segment("link") +
        "</a>",
    );
    await sample(false);
    assert.deepEqual(await actions(), ["process"]);
    assert.equal((await sample()).waiting, true);
    await sample();
    assert.deepEqual(await actions(), ["process", "segment1", "segment2"]);
    await expand("segment2", group("web2", "Found 1 web page"));
    await sample();
    await expand("web2", searchItem(pdf, "最后一条"));
    await expand("segment1", group("web1", "Found 18 web pages"));
    assert.equal((await sample()).expected, 19);
    await expand(
      "web1",
      Array.from({ length: 18 }, (_, i) =>
        searchItem(source + "?n=" + i, "检索结果 " + (i + 1)),
      ).join(""),
    );
    const toolResults = await sample();
    assert.equal(toolResults.complete, true);
    assert.equal(toolResults.results[17].title, "检索结果 18");
    assert.equal(toolResults.results[18].rank, 19);
    assert.equal(toolResults.results[18].title, "最后一条");
    assert.deepEqual(await actions(), [
      "process",
      "segment1",
      "segment2",
      "web2",
      "web1",
    ]);

    await load("Kimi", kimi("报告" + pdfLabel, ref));
    await portal(panel(1, pdfCard));
    await sample();
    assert.deepEqual(await actions(), []);
    assert.deepEqual((await attach()).links, []);
    await load("Kimi", kimi("报告" + pdfLabel, ref));
    await sample();
    await portal(
      panel(2, pdfCard + cite(source, "另一篇同名站点文章", "交通研究")),
    );
    await sample();
    const ambiguous = await attach();
    assert.deepEqual(ambiguous.marks, []);
    assert.equal(ambiguous.links.length, 2);
    assert.ok(ambiguous.links.every((l) => l.position == null));

    await load(
      "Kimi",
      kimi("正文", processToggle + ref + group("disabled", "3 个网页")),
    );
    await sample(false);
    await sample(false);
    assert.deepEqual(await actions(), []);
    await page.evaluate(() => document.getElementById("reply").remove());
    assert.equal(await sample(), null);
    assert.deepEqual(await actions(), []);

    // Two anchors on one URL can designate distinct source cards. The site
    // adds f_link_type only to the link embedded in the answer.
    const anchored = ["section-1", "section-2"]
      .map(
        (fragment, i) =>
          '<a class="pua-ref-cite-tag" href="' +
          source +
          "?f_link_type=ref#" +
          fragment +
          '">证据' +
          (i + 1) +
          "</a>",
      )
      .join("，");
    await load("Kimi", kimi(anchored, ref + group("web", "2 个结果")));
    await sample();
    await portal(
      panel(
        2,
        cite(source + "#section-1", "第一段", "报道") +
          cite(source + "#section-2", "第二段", "报道"),
      ),
    );
    await expand(
      "web",
      searchItem(source + "#section-1", "说明一") +
        searchItem(source + "#section-2", "说明二"),
    );
    assert.equal((await sample()).complete, true);
    assert.deepEqual(
      (await attach()).links.map((l) => [l.rank, l.title]),
      [
        [1, "第一段"],
        [2, "第二段"],
      ],
    );

    await load("Kimi", kimi("正文", ref));
    await sample();
    await portal(
      panel(
        2,
        cite(source + "#section-1", "第一段", "报道") +
          cite(source + "#section-2", "第二段", "报道"),
      ),
    );
    await sample();
    assert.deepEqual(
      (await attach()).links.map((l) => [l.url, l.title]),
      [
        [source + "#section-1", "第一段"],
        [source + "#section-2", "第二段"],
      ],
    );

    // The message handler owns the route and managed-task checks. Even a
    // still-connected SPA turn must not open UI once its route has changed.
    for (const [platform, transcript] of [
      ["DeepSeek", '<div class="ds-message">问题</div>' + deepSeek()],
      ["Kimi", '<div class="segment-user">问题</div>' + kimi("正文")],
    ]) {
      await load(platform, transcript);
      await page.evaluate(() => {
        chrome.runtime = {
          onMessage: {
            addListener(fn) {
              window.ask = (message) =>
                new Promise((resolve) => fn(message, {}, resolve));
            },
          },
          async sendMessage() {
            return true;
          },
        };
      });
      for (const name of ["adapters", "content"])
        await page.addScriptTag({
          path: path.resolve(__dirname, "../extension/" + name + ".js"),
        });
      const status = await page.evaluate(async (platform) => {
        const request = {
          platform,
          id: "fixture",
          page: location.href,
          prompt: "问题",
          stable: 0,
          seconds: 60,
          op: "recover",
        };
        const wrong = await ask({ ...request, page: location.href + "-old" });
        const matched = await ask(request);
        const check = { ...request, ...matched, op: "check" };
        const readOnly = await ask({ ...check, managed: false });
        history.replaceState({}, "", location.pathname + "-other");
        const changed = await ask({ ...check, managed: true });
        return { wrong, readOnly, changed };
      }, platform);
      assert.equal(status.wrong, false);
      assert.equal(status.readOnly.waiting, true, JSON.stringify(status));
      assert.match(status.changed.error, /切换了对话/);
      assert.deepEqual(await actions(), []);
    }
    console.log(
      "Passed DeepSeek and Kimi search portals, staged disclosures, inline PDF badges and citation positions.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
