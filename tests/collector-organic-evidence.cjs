// Offline fixtures only. Exercise the same read mode as an authorized
// single-row capture without modifying the original chat page.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const path = require("node:path");
const panel = (title, terms = [], results = []) =>
  '<div class="flex flex-col gap-2 w-full"><div class="cursor-pointer select-none">' +
  '<div class="overflow-hidden text-sm">' +
  title +
  "</div></div>" +
  (terms.length
    ? '<div class="mb-8 text-sm text-dbx-neutral-400">' +
      terms.map((t) => "“" + t + "”").join("、") +
      "</div>"
    : "") +
  results
    .map(
      ([n, k]) =>
        '<a href="https://src.invalid/' +
        k +
        '?token=PRIVATE&ok=1">' +
        n +
        ".<div>资料" +
        k +
        "</div></a>",
    )
    .join("") +
  "</div>";
const text = (s) => '<div data-testid="message_text_content">' + s + "</div>";
const reply = (s) =>
  '<article data-testid="receive_message" data-message-id="r1">' +
  s +
  "</article>";
const copy = '<button data-testid="message_action_copy">复制</button>';

(async () => {
  const browser = await chromium.launch({
    executablePath: chromium.executablePath(),
  });
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent("<main></main>");
    for (const name of ["evidence-url.js", "organic-evidence.js"])
      await page.addScriptTag({
        path: path.resolve(__dirname, "../extension", name),
      });
    await page.evaluate(() => {
      window.clicks = 0;
      document.addEventListener("click", () => clicks++, true);
    });
    const mount = (markup) =>
      page.evaluate(
        (html) => (document.querySelector("main").innerHTML = html),
        markup,
      );
    const read = (thought = true) =>
      page.evaluate((allow) => {
        const root = document.querySelector("main");
        const before = root.innerHTML;
        const message = organicEvidence.read(organicEvidence.rows()[0], {
          thought: allow,
        });
        if (before !== root.innerHTML || clicks)
          throw Error("non-passive read");
        return message;
      }, thought);
    const merge = (old, current) =>
      page.evaluate(([a, b]) => organicEvidence.merge(a, b), [old, current]);
    const route = "https://museum.invalid/cn/";
    await mount(
      reply(
        panel(
          "搜索 1 个关键词，参考 1 篇资料",
          ["馆藏"],
          [[1, "overview"]],
        ).replace(
          "https://src.invalid/overview?token=PRIVATE&ok=1",
          route + "#/Survey",
        ) +
          text(
            '<a data-copy-href="' +
              route +
              '#/" href="https://redirect.invalid/">' +
              route +
              "#/</a>" +
              '<span data-copy-href="' +
              route +
              '#/Survey" data-copy-label="资料">资料</span>',
          ) +
          copy,
      ),
    );
    const routed = await read();
    assert.equal(routed.steps[0].results[0].url, route + "#/Survey");
    assert.equal(routed.links[0].url, route + "#/");
    assert.equal(routed.links[1].url, route + "#/Survey");
    assert.ok(routed.text.includes(route + "#/"));
    assert.deepEqual(
      await page.evaluate(() =>
        [
          "#/login",
          "#/Survey?access_token=PRIVATE",
          "#/auth/PRIVATE",
          "#/Survey%3Fsecret%3DPRIVATE",
          "#/PRIVATE",
        ].map(collectorSafeHash),
      ),
      ["", "", "", "", ""],
    );
    const thought =
      '<div data-testid="think_block"><button aria-expanded="true">已思考 12 秒</button>' +
      text(
        '<p>可见思考</p><ul><li>细节<a href="https://notes.invalid/">原注</a></li></ul>',
      ) +
      '<span hidden>PRIVATE</span><i aria-hidden="true">PRIVATE</i><span style="opacity:0">PRIVATE</span>' +
      '<div style="display:none">PRIVATE</div><div style="visibility:hidden">PRIVATE</div>' +
      "<details><summary>收起</summary>PRIVATE</details>" +
      copy +
      "</div>";
    const first = panel(
      "搜索 2 个关键词，参考 3 篇资料",
      ["A", "B"],
      [
        [1, "a"],
        [2, "b"],
        [3, "c"],
      ],
    );
    const second = panel(
      "搜索 1 个关键词，参考 2 篇资料",
      ["A"],
      [
        [1, "a"],
        [2, "d"],
      ],
    );
    const cite =
      '<sup><a href="https://src.invalid/a?token=PRIVATE&ok=1">[1]</a></sup>';
    const answer = text(
      "<h2>比较😀</h2><table><tr><td>版本一" +
        cite +
        "</td><td>版本二" +
        cite +
        "</td></tr></table>" +
        '<a href="https://src.invalid/a?ok=1">普通链接</a>' +
        '<pre><code class="language-js">  let x = 2;\n    call(x);</code></pre>' +
        '<a href="javascript:alert(123)">失效链接</a><br>https://user:PRIVATE@docs.invalid/a?token=PRIVATE&ok=1' +
        '<div hidden>PRIVATE</div><span style="opacity:0">PRIVATE</span>',
    );
    await mount(
      "<aside>" +
        reply("PRIVATE") +
        "</aside>" +
        reply(thought + first + second + answer + copy) +
        '<div data-testid="send_message" data-msg-id="q2"><span>我</span>' +
        text("第二问") +
        "</div>",
    );
    assert.deepEqual(
      await page.evaluate(() =>
        organicEvidence.rows().map(({ role, key }) => [role, key]),
      ),
      [
        ["assistant", "r1"],
        ["user", "q2"],
      ],
    );
    const q = await page.evaluate(() =>
      organicEvidence.read(organicEvidence.rows()[1]),
    );
    assert.equal(q.text, "第二问");
    assert.equal(q.steps.length, 0);
    const off = await read(false);
    assert.doesNotMatch(
      JSON.stringify(off),
      /可见思考|原注|已思考 12 秒|PRIVATE|notes.invalid/,
    );
    const got = await read();
    assert.equal(got.status, "complete");
    assert.doesNotMatch(JSON.stringify(got), /PRIVATE|javascript:|alert\(/);
    assert.doesNotMatch(got.text, /思考|细节|资料|复制|原注/);
    assert.match(got.text, /  let x = 2;\n    call\(x\);/);
    assert.match(JSON.stringify(got.tree), /"lang":"js"/);
    assert.equal(got.steps.length, 3);
    assert.equal(got.steps[0].title, "已思考 12 秒");
    assert.match(got.steps[0].text, /可见思考/);
    assert.equal(got.steps[0].links[0].url, "https://notes.invalid/");
    assert.deepEqual(
      got.steps
        .slice(1)
        .map((s) => [
          s.queries,
          s.expectedQueries,
          s.expectedResults,
          s.results.map((r) => r.displayRank),
        ]),
      [
        [["A", "B"], 2, 3, [1, 2, 3]],
        [["A"], 1, 2, [1, 2]],
      ],
    );
    assert.equal(
      new Set(got.steps.slice(1).flatMap((s) => s.results.map((r) => r.url)))
        .size,
      4,
    );
    assert.deepEqual(
      got.links.map((l) => l.kind),
      ["citation", "citation", "link", "link"],
    );
    assert.equal(got.links[0].url, got.links[2].url);
    assert.equal(got.links[3].url, "");
    assert.notEqual(got.links[0].position, got.links[1].position);
    for (const [i, link] of got.links.entries()) {
      assert.equal(
        got.text.slice(link.position, link.position + link.label.length),
        link.label,
      );
      assert.equal(
        link.path.reduce((node, idx) => node.children[idx], got.tree).ref,
        i,
      );
    }
    assert.deepEqual(await merge(got, await read()), got);
    await page.evaluate(() =>
      document.querySelector("main > article .flex").remove(),
    );
    const removed = await merge(got, await read());
    assert.deepEqual(removed.steps, got.steps);

    await mount(reply(answer + copy));
    const closed = await merge(got, await read());
    assert.deepEqual(closed.steps, got.steps);
    assert.deepEqual(closed.gaps, []);

    // The expanded list repeats the outer selector on a generic layout div.
    // The nested named panel must keep its own query and result, however.
    const queries = ["两馆官网链接", "甲馆官网", "乙馆官网"];
    const ranks = Array.from({ length: 16 }, (_, i) => i + 1);
    const expanded = `<div data-testid="message_content">
      <div class="flex flex-col gap-2 w-full">
        <div class="cursor-pointer select-none">
          <div class="overflow-hidden">搜索 3 个关键词，参考 16 篇资料</div>
        </div>
        <div class="container-layout"><div class="flex w-full min-w-0 flex-col gap-2">
          <div class="mb-8 text-sm text-dbx-neutral-400">${queries.map((q) => "“" + q + "”").join("、")}</div>
          <div class="flex flex-col">${ranks.map((n) => `<div><a href="https://src.invalid/${n}">${n}.<div>展馆${n}</div></a></div>`).join("")}</div>
          <div hidden><a href="https://src.invalid/PRIVATE">17. PRIVATE</a></div>
          <div data-testid="think_block"><a href="https://src.invalid/PRIVATE">18. PRIVATE</a></div>
          <div data-testid="search_panel"><div data-testid="search_query">另一次</div>
            <a href="https://src.invalid/extra">1. 其他馆</a>
          </div>
        </div></div>
      </div>
      ${text('<a href="https://src.invalid/1">官网</a><span data-copy-href="https://src.invalid/1" data-copy-label="引用">引用</span>')}
    </div>`;
    await mount(reply(expanded + copy));
    const nested = await read(false);
    assert.equal(nested.steps.length, 2);
    assert.deepEqual(nested.steps[0].queries, queries);
    assert.deepEqual(
      nested.steps[0].results.map((r) => r.displayRank),
      ranks,
    );
    assert.deepEqual(
      nested.steps[0].results.map((r) => r.title),
      ranks.map((n) => "展馆" + n),
    );
    assert.deepEqual(nested.steps[1].queries, ["另一次"]);
    assert.deepEqual(
      nested.steps[1].results.map((r) => r.title),
      ["其他馆"],
    );
    assert.deepEqual(
      nested.links.map((l) => l.kind),
      ["link", "citation"],
    );
    assert.equal(nested.text, "官网引用");
    assert.doesNotMatch(JSON.stringify(nested), /PRIVATE/);
    assert.doesNotMatch(nested.gaps.join(""), /检索词|资料/);

    const partial = panel(
      "参考 8 篇资料",
      [],
      [
        [1, "a"],
        [2, "b"],
        [3, "c"],
        [4, "d"],
        [5, "e"],
      ],
    );
    await mount(reply(partial + text("第二版") + copy));
    const initial = await read();
    assert.match(initial.gaps.join(""), /5\/8/);
    assert.equal(initial.steps[0].expectedQueries, null);
    await mount(
      reply(
        panel(
          "参考 8 篇资料",
          [],
          [
            [6, "f"],
            [7, "g"],
            [8, "h"],
          ],
        ) +
          text("第二版") +
          copy,
      ),
    );
    const full = await merge(initial, await read());
    assert.equal(full.steps[0].results.length, 8);
    assert.doesNotMatch(full.gaps.join(""), /资料/);
    assert.deepEqual(await merge(full, await read()), full);
    await mount(
      reply(panel("参考 8 篇资料", [], [[1, "z"]]) + text("第二版") + copy),
    );
    const conflict = await merge(full, await read());
    assert.equal(conflict.steps.length, 2);
    assert.equal(conflict.steps[0].results.length, 8);
    assert.equal(conflict.steps[1].results.length, 1);
    assert.deepEqual(await merge(conflict, await read()), conflict);

    // Explicit multi-source IDs, duplicate rank in separate groups, and a
    // plain superscript must never be treated as equivalent.
    const card = (id, ext) =>
      '<div data-testid="reference_card" data-source-id="' +
      id +
      '" data-url="https://docs.invalid/' +
      ext +
      '"><h4>' +
      ext +
      "</h4></div>";
    await mount(
      reply(
        card("c1", "one") +
          card("c2", "two") +
          text('<span data-citation-ids="c1,c2">[1,2]</span>x<sup>2</sup>') +
          copy,
      ),
    );
    const multi = await read();
    assert.equal(multi.links.length, 1);
    assert.deepEqual(
      multi.links[0].targets.map((t) => t.url),
      ["https://docs.invalid/one", "https://docs.invalid/two"],
    );
    await mount(
      reply(first + second + text('<span data-citation="">[1]</span>') + copy),
    );
    const ambiguous = await read();
    assert.equal(ambiguous.links[0].url, "");
    assert.match(ambiguous.gaps.join(""), /未匹配/);
    await mount(
      reply(first + text('<span data-citation="">[1]</span>') + copy),
    );
    assert.equal((await read()).links[0].url, "https://src.invalid/a?ok=1");
    await mount(
      reply(
        text(
          "回答" + first + '<span data-testid="think_block">PRIVATE</span>',
        ) +
          '<div data-testid="suggestion">' +
          second +
          "</div>",
      ),
    );
    const fake = await read();
    assert.equal(fake.steps.length, 0);
    assert.doesNotMatch(JSON.stringify(fake), /PRIVATE/);

    await mount(reply(thought + text("生成中")));
    assert.equal((await read()).status, "generating");
    await mount(
      reply('<div data-testid="message_stopped">已停止</div>' + copy),
    );
    assert.equal((await read()).status, "stopped");
    await mount(reply('<div data-testid="message_error">错误</div>' + copy));
    assert.equal((await read()).status, "failed");

    // Minimal redacted markup for the observed Doubao expert-mode UI.
    const expert = (title, details = []) =>
      '<div class="message-node-cot-summary">' +
      '<div class="relative"><div class="group/thinking-box-root">' +
      '<div data-thinking-box="content"><div data-thinking-box="title">' +
      title +
      "</div>" +
      '<button data-testid="expand-result-btn">展开</button>' +
      details
        .map(
          (detail) =>
            '<div data-thinking-box="step-message">' + detail + "</div>",
        )
        .join("") +
      '<div data-thinking-box="step-message" hidden>PRIVATE</div></div></div></div></div>';
    const original = text(
      '<a href="https://src.invalid/a" data-copy-href="https://src.invalid/a">普通链接</a>' +
        '<span data-copy-href="https://src.invalid/a" data-copy-label="资料标题">资料标题</span>',
    );
    await mount(reply(expert("求解问题", ["第一步", "第"]) + original));
    const start = await read();
    assert.deepEqual(
      start.steps.map((s) => s.text),
      ["求解问题", "第一步", "第"],
    );
    assert.deepEqual(
      start.links.map((l) => l.kind),
      ["link", "citation"],
    );
    assert.doesNotMatch(
      JSON.stringify(await read(false)),
      /求解问题|第一步|PRIVATE/,
    );
    await mount(reply(expert("求解问题", ["第一步", "第二步"]) + original));
    const during = await merge(start, await read());
    assert.deepEqual(
      during.steps.map((s) => s.text),
      ["求解问题", "第一步", "第二步"],
    );
    await mount(reply(expert("已完成思考") + original + copy));
    const end = await merge(during, await read());
    assert.deepEqual(
      end.steps.map((s) => s.text),
      ["求解问题", "第一步", "第二步", "已完成思考"],
    );
    assert.doesNotMatch(JSON.stringify(end), /PRIVATE|未展开/);
    assert.match((await read()).gaps.join(""), /未展开/);
    await mount(
      reply(
        expert("已完成思考", ["第一步", "第二步", "第三步"]) + original + copy,
      ),
    );
    const latest = await merge(end, await read());
    assert.equal(latest.steps.at(-1).text, "第三步");
    assert.deepEqual(await merge(latest, await read()), latest);
    await mount(
      reply(expert("已完成思考", ["第一步" + first]) + original + copy),
    );
    assert.deepEqual(
      (await read(false)).steps.map((s) => s.queries),
      [["A", "B"]],
    );
    assert.doesNotMatch(JSON.stringify(await read(false)), /第一步|已完成思考/);
    const badge = '<span data-citation="" aria-describedby="hover">[2]</span>';
    const tooltip =
      '<div id="hover" role="tooltip"><a href="https://hover.invalid/">资料二</a></div>';
    await mount(reply(text("摘要<br>资料" + badge) + copy) + tooltip);
    const hover = await read();
    assert.equal(hover.text, "摘要\n资料[2]");
    assert.equal(hover.links[0].url, "https://hover.invalid/");
    await mount(reply(text("摘要<br>资料" + badge) + copy));
    assert.deepEqual((await merge(hover, await read())).links, hover.links);
    await mount(reply(text("摘要<br>资料" + badge + badge) + copy) + tooltip);
    assert.deepEqual(
      (await read()).links.map((l) => l.url),
      ["", ""],
    );
    const ten = panel(
      "搜索 1 个关键词，参考 10 篇资料",
      ["重复词"],
      Array.from({ length: 10 }, (_, i) => [i + 1, "site" + i]),
    );
    await mount(
      Array.from(
        { length: 100 },
        (_, i) =>
          "<div data-testid=send_message>问题 " +
          i +
          "</div>" +
          "<article data-testid=receive_message>" +
          ten +
          text("回答 " + i) +
          copy +
          "</article>",
      ).join(""),
    );
    const stats = await page.evaluate(() => {
      const t = performance.now();
      const rows = organicEvidence.rows(),
        u = performance.now();
      const records = rows.map((r) =>
        organicEvidence.read(r, { thought: true }),
      );
      const v = performance.now();
      for (let i = 0; i < 30; i++)
        organicEvidence.read(rows.at(-1), { thought: true });
      const w = performance.now();
      return {
        messages: records.length,
        results: records.flatMap((r) => r.steps.flatMap((s) => s.results))
          .length,
        scanMs: Math.round(u - t),
        initialParseMs: Math.round(v - u),
        lastRowParseMs: Number(((w - v) / 30).toFixed(2)),
      };
    });
    assert.equal(stats.messages, 200);
    assert.equal(stats.results, 1000);
    console.log("Organic DOM parser only, 100 synthetic turns", stats);
    console.log(
      "Passed organic Doubao row parsing, visible thought isolation, search recovery, repeated and ambiguous citations, structured text and source safety.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
