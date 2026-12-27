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
const thoughtState = (page, index = 0) =>
  page.evaluate((index) => {
    const row = organicEvidence.rows()[index].el;
    const before = document.body.innerHTML;
    const state = organicEvidence.thoughtDisclosure(row);
    if (document.body.innerHTML !== before)
      throw Error("Disclosure lookup mutated the page");
    if (!state) return null;
    const { trigger, root, ...result } = state;
    return { ...result, contained: root.contains(trigger) };
  }, index);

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
    const disclosures = (message) =>
      page.evaluate((message) => {
        const row = organicEvidence.rows()[0].el;
        return organicEvidence
          .searchDisclosures(row, message)
          .map(({ trigger, root, ...state }) => ({
            ...state,
            trigger: trigger.id,
            root: root?.id || null,
          }));
      }, message);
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
    const sections = [
      "#accept#1",
      "#msg172651#1",
      "#respond#1",
      "#20210330#1",
      "#decline#1",
      "#modal-creditsSection#1",
      "#servicenavigation#1",
      "#main#1",
      "#content#1",
      "#:~:text=R%26D",
      "#:~:text=1%2B2%3D3",
      "#:~:text=1.5%20-%202%20%3D%20-0.5",
      "#:~:text=%E7%AC%AC%231%E9%A1%B9",
      "#:~:text=%E5%A2%9E%E9%95%BF20%25",
      "#part-1:~:text=R%26D&text=1%2B2%3d3&text=C%23",
    ];
    assert.deepEqual(
      await page.evaluate((items) => items.map(collectorSafeHash), sections),
      sections,
    );
    const unsafe = [
      "#access_token#1",
      "#state#1",
      "#authorization#1",
      "#code=PRIVATE#1",
      "#private#1",
      "#token%3DPRIVATE#1",
      "#access-token#1",
      "#opaque9251Xi#1",
      "#PHPSESSID#1",
      "#PHPSESSID=PRIVATE#1",
      "#:~:text=",
      "#:~:text=%20&text=second",
      "#:~:text=first&text=",
      "#:~:text=first&text=second&text=",
      "#:~:text=R&D",
      "#:~:text=1+2=3",
      "#:~:text=part#3",
      "#:~:text=ok&foo=bar",
      "#:~:text%3Dfirst",
      "#:~:text=one%26text%3Dtwo",
      "#:~:text=text%3Dtwo",
      "#:~:text=one%2526foo%253Dtwo",
      "#:~:text=one%23%3A~%3Atext%3Dtwo",
      "#:~:text=one%3Ffoo%3Dbar",
      "#:~:text=one%26foo%3Dbar",
      "#:~:text=one%23foo%3Dbar",
      "#:~:text=one&text=access_token%3DPRIVATE",
      "#:~:text=signature%3DPRIVATE",
      "#:~:text=credentials%3DPRIVATE",
      "#:~:text=pwd%3DPRIVATE",
      "#:~:text=state%5B0%5D%3DPRIVATE",
      "#:~:text=R%26D&text=unknown%3D123",
      "#:~:text=123%3D456",
      "#:~:text=1%2B2%3D3%26pwd%3DPRIVATE",
      "#:~:text=pwd%3D1%2B2%3D3",
      "#:~:text=state%3DPRIVATE",
      "#:~:text=one%3Dstate%3DPRIVATE",
      "#:~:text=https%3A%2F%2Fuser%40site.invalid",
      "#:~:text=https%3A%2F%2Fuser%3Apass%40site.invalid",
      "#:~:text=token%253DPRIVATE",
      "#:~:text=one%0D%0Atwo",
      "#:~:text=one%ZZ",
    ];
    assert.deepEqual(
      await page.evaluate((items) => items.map(collectorSafeHash), unsafe),
      unsafe.map(() => ""),
    );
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
    // Escaped superscripts in Doubao Markdown are text, not SUP nodes.
    // A repeated digit in the surrounding answer is still an ordinary link.
    const digit = (n) =>
      `<a href="https://docs.invalid/${n}?token=PRIVATE&ok=1#section2"><span>${n}</span></a>`;
    const supText = (body) => `&lt;sup&gt;${body}&lt;/sup&gt;`;
    await mount(
      reply(
        text(
          "普通" +
            digit(1) +
            "单个" +
            supText(digit(1)) +
            "多个" +
            supText(`[${digit(1)}, ${digit(2)}]`) +
            "分段" +
            supText(`["${digit(2)}", "${digit(11)}"]`) +
            digit(3),
        ) + copy,
      ),
    );
    const literalRefs = await read();
    assert.equal(
      literalRefs.text,
      '普通1单个<sup>1</sup>多个<sup>[1, 2]</sup>分段<sup>["2", "11"]</sup>3',
    );
    assert.deepEqual(
      literalRefs.links.map((l) => l.kind),
      [
        "link",
        "citation",
        "citation",
        "citation",
        "citation",
        "citation",
        "link",
      ],
    );
    for (const [i, l] of literalRefs.links.entries()) {
      assert.equal(l.match, "direct");
      assert.equal(l.url, `https://docs.invalid/${l.label}?ok=1#section2`);
      assert.equal(
        literalRefs.text.slice(l.position, l.position + l.label.length),
        l.label,
      );
      assert.equal(
        l.path.reduce((n, k) => n.children[k], literalRefs.tree).ref,
        i,
      );
    }
    assert.doesNotMatch(JSON.stringify(literalRefs), /PRIVATE|未匹配/);
    await mount(
      reply(
        text(
          `<code>${supText(digit(8))}</code><pre>${supText(digit(9))}</pre>` +
            `<code>&lt;sup&gt;</code>${digit(1)}<code>&lt;/sup&gt;</code>` +
            supText('<a href="https://docs.invalid/7"><code>7</code></a>') +
            supText(`[${digit(2)}, 3]`) +
            `[${digit(4)}]` +
            supText("说明" + digit(5)) +
            "&lt;sup&gt;" +
            digit(6),
        ) + copy,
      ),
    );
    const numericLinks = (await read()).links;
    assert.deepEqual(
      numericLinks.map((l) => l.label),
      ["1", "7", "2", "4", "5", "6"],
    );
    assert.ok(numericLinks.every((l) => l.kind === "link"));
    await mount(
      reply("<div class=markdown>" + supText(digit(1)) + "</div>" + copy),
    );
    assert.equal((await read()).links[0].kind, "link");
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
    assert.deepEqual(await disclosures(fake), []);

    // Resolve only a real search disclosure. An answer link or a disabled
    // lookalike must never become a candidate for an automatic click.
    const disclosure = (id, child = "") =>
      panel("搜索 1 个关键词，参考 2 篇资料")
        .replace(
          'cursor-pointer select-none"',
          'cursor-pointer select-none" id=' + id,
        )
        .replace("</div></div></div>", "</div></div>" + child + "</div>");
    const controls = (details) =>
      reply(
        disclosure("first", details) +
          disclosure("second") +
          disclosure("disabled").replace(
            "id=disabled",
            "id=disabled aria-disabled=true",
          ) +
          disclosure("link").replace(
            "id=link",
            "id=link data-url='https://invalid.invalid'",
          ) +
          text("回答<span data-citation>2</span>" + disclosure("prose")) +
          copy,
      );
    await mount(controls(""));
    const waiting = await read(false);
    assert.deepEqual(
      (await disclosures(waiting)).map((s) => [
        s.trigger,
        s.id,
        s.expanded,
        s.ready,
        s.expectedQueries,
        s.expectedResults,
      ]),
      [
        ["first", "search-1", false, false, 1, 2],
        ["second", "search-2", false, false, 1, 2],
      ],
    );
    const item =
      "<div data-testid=search_result data-rank=1><h3>标题</h3><div class=snippet>摘要</div><time>2025</time><span class=site>官网</span></div>";
    const resolved = item.replace(
      "data-rank=1",
      'data-rank=1 data-url="https://src.invalid/a"',
    );
    const details =
      '<div class="mb-8 text-sm text-dbx-neutral-400">“官网”</div><a href="https://src.invalid/b">2.<br>下一页</a><a href="https://private.invalid">3. PRIVATE</a>';
    await mount(controls(details + item));
    const loading = await read(false);
    const loadingState = (await disclosures(loading))[0];
    assert.equal(loadingState.expanded, true);
    assert.equal(loadingState.ready, false);
    assert.equal(loadingState.savedResults, 1);
    assert.equal(loadingState.savedQueries, 1);
    assert.doesNotMatch(JSON.stringify(loading), /PRIVATE|private.invalid/);
    await mount(controls(details + resolved + resolved));
    const hydrated = await merge(loading, await read(false));
    assert.deepEqual(
      hydrated.steps[0].results.map((r) => [r.displayRank, r.title, r.url]),
      [
        [1, "标题", "https://src.invalid/a"],
        [2, "下一页", "https://src.invalid/b"],
      ],
    );
    assert.deepEqual(
      [
        hydrated.steps[0].results[0].snippet,
        hydrated.steps[0].results[0].site,
        hydrated.steps[0].results[0].date,
      ],
      ["摘要", "官网", "2025"],
    );
    await mount(controls(""));
    const afterClosure = await merge(hydrated, await read(false));
    assert.deepEqual(
      (await disclosures(afterClosure)).map((s) => [
        s.expanded,
        s.ready,
        s.savedResults,
      ]),
      [
        [false, true, 2],
        [false, false, 0],
      ],
    );
    await mount(
      reply(
        `<div data-plugin-identifier="block_type:10025 | search_query_result_block.search_type:1">
      <div class="flex flex-col gap-2 w-full" id=panel><div data-copy-ignore class=cursor-pointer id=dropdown>
      <div class=text-dbx-text-secondary>搜索 2 个关键词，参考 11 篇资料</div><div>›</div>
      </div></div></div>` +
          text("回答<span data-citation>2</span>") +
          copy,
      ),
    );
    const beforeOpen = (await disclosures(await read(false)))[0];
    assert.equal(beforeOpen.trigger, "dropdown");
    assert.equal(beforeOpen.root, "panel");
    assert.equal(beforeOpen.expanded, false);
    await page.evaluate(() => {
      document.getElementById("panel").insertAdjacentHTML(
        "beforeend",
        `
        <div class=container-details>
        <div class="mb-8 text-sm text-dbx-neutral-400">“第一个词”、“第二个词”</div>
        ${Array.from({ length: 11 }, (_, i) => `<a data-thinking-box-tool-call=true data-tool-call-item-id="${i}" href="${i ? "https://src.invalid/" + (i + 1) : "sslocal://PRIVATE"}"><span class=whitespace-nowrap>${i + 1}.</span><div class="flex-1 truncate">文献${i + 1}</div></a>`).join("")}
        </div>`,
      );
    });
    const scoped = await read(false);
    assert.deepEqual(scoped.steps[0].queries, ["第一个词", "第二个词"]);
    assert.equal(scoped.steps[0].results.length, 11);
    assert.equal(scoped.steps[0].results[0].url, "");
    assert.equal(scoped.steps[0].results[0].displayRank, 1);
    assert.equal(scoped.links[0].url, "https://src.invalid/2");
    assert.match(scoped.gaps.join(), /缺少可用链接/);
    assert.match(scoped.gaps.join(), /资料 10\/11/);
    assert.equal(scoped.steps[0].results[0].title, "文献1");
    assert.doesNotMatch(JSON.stringify(scoped), /PRIVATE|sslocal/);
    const scopedState = (await disclosures(scoped))[0];
    assert.equal(scopedState.expanded, true);
    assert.equal(scopedState.ready, false);
    assert.equal(scopedState.savedResults, 10);
    assert.equal(scopedState.savedQueries, 2);
    assert.notEqual(scopedState.signature, beforeOpen.signature);
    assert.equal(
      (await disclosures(await read(false)))[0].signature,
      scopedState.signature,
    );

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
      '<div class="group/thinking-title cursor-pointer select-none"><span data-thinking-box="title-icon"><svg data-testid="expand-result-btn" hidden></svg></span>' +
      title +
      "</div></div>" +
      details
        .map((detail) =>
          typeof detail === "string"
            ? '<div data-thinking-box="step-message">' + detail + "</div>"
            : `<div data-thinking-box="step-message" data-message-id="${detail.id}">${detail.html}</div>`,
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
    const foldedThought = await thoughtState(page);
    assert.ok(foldedThought.contained);
    assert.equal(foldedThought.expanded, false);
    assert.equal(foldedThought.ready, false);
    assert.doesNotMatch(foldedThought.signature, /PRIVATE/);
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
    const openThought = await thoughtState(page);
    assert.equal(openThought.expanded, true);
    assert.equal(openThought.ready, true);
    assert.notEqual(foldedThought.signature, openThought.signature);
    assert.doesNotMatch(openThought.signature, /PRIVATE/);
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
    // A second, independent disclosure in an expert step mounts a tool
    // list. Keep the query and its ranked links separate from the prose.
    const expertSearch = (id, tools = "") => ({
      id,
      html: `<div class="group/thinking-title cursor-pointer select-none">
        <div><svg data-thinking-icon-image></svg></div>
        <div>搜索 2 个关键词，参考 2 篇资料</div>
      </div>${tools}`,
    });
    const expertList = (key) => `<div class="w-full pt-0">
      <div data-thinking-box=step-tool-call class="flex flex-col gap-2 w-full" data-testid=search_panel>
        <div class=text-dbx-neutral-400>“${key}词一”、“${key}词二”<span hidden>“PRIVATE”</span></div>
        ${[2, 1]
          .map(
            (
              i,
            ) => `<a data-thinking-box-tool-call=true data-tool-call-item-id="${i - 1}" href="https://src.invalid/${key}/${i}?token=PRIVATE&ok=1">
          <span>${i}.</span><div class="flex-1 truncate">${key}资料${i}</div></a>`,
          )
          .join("")}
        <a href="https://src.invalid/PRIVATE">1. 无关链接</a>
        <a data-thinking-box-tool-call=true data-tool-call-item-id=2 href="https://src.invalid/PRIVATE" hidden><span>1.</span><div class="flex-1 truncate">PRIVATE</div></a>
      </div></div>`;
    const expertRow = (...groups) =>
      reply(
        expert("已完成思考，参考 2 篇资料", ["先查证", ...groups, "再归纳"]) +
          text("原文<span data-citation>1</span>") +
          copy,
      );
    const nestedStates = () =>
      page.evaluate(() => {
        const row = organicEvidence.rows()[0].el;
        return organicEvidence
          .thoughtSearchDisclosures(row)
          .map(({ trigger, root, ...state }) => {
            if (trigger.parentElement !== root) throw Error("incorrect owner");
            return { ...state, owner: root.dataset.messageId };
          });
      });
    await mount(expertRow(expertSearch("source1")));
    const [foldedSearch] = await nestedStates();
    assert.equal(foldedSearch.owner, "source1");
    assert.equal(foldedSearch.expanded, false);
    assert.equal(foldedSearch.ready, false);
    const headingOnly = await read();
    assert.match(headingOnly.gaps.join(), /检索词 0\/2/);
    assert.match(headingOnly.gaps.join(), /资料 0\/2/);
    await mount(
      expertRow(expertSearch("source1", expertList("a").replace("a资料1", ""))),
    );
    const noTitle = await read();
    assert.match(noTitle.gaps.join(), /缺少标题/);
    assert.equal((await nestedStates())[0].ready, false);
    await mount(expertRow(expertSearch("source1", expertList("a"))));
    assert.deepEqual(await disclosures(), []);
    const [revealed] = await nestedStates();
    assert.equal(revealed.ready, true);
    assert.equal(revealed.expanded, true);
    assert.notEqual(revealed.signature, foldedSearch.signature);
    assert.doesNotMatch(revealed.signature, /PRIVATE/);
    assert.doesNotMatch(
      (await thoughtState(page)).signature,
      /a词一|a资料1|src.invalid/,
    );
    const completeSearch = await merge(
      await merge(headingOnly, noTitle),
      await read(),
    );
    assert.deepEqual(completeSearch.gaps, ["1 处引文来源未匹配"]);
    assert.equal(completeSearch.text, "原文1");
    assert.equal(completeSearch.links[0].url, ""); // no thought data in answer
    assert.deepEqual(
      completeSearch.steps.map((s) => s.text),
      ["已完成思考，参考 2 篇资料", "先查证", "", "再归纳"],
    );
    assert.deepEqual(
      completeSearch.steps[2].results.map((r) => [
        r.displayRank,
        r.title,
        r.url,
      ]),
      [
        [1, "a资料1", "https://src.invalid/a/1?ok=1"],
        [2, "a资料2", "https://src.invalid/a/2?ok=1"],
      ],
    );
    assert.doesNotMatch(JSON.stringify(completeSearch), /PRIVATE|无关链接/);
    assert.deepEqual((await read(false)).steps, []);
    await mount(
      expertRow(expertSearch("source1", expertList("a"))).replace(
        text("原文<span data-citation>1</span>"),
        panel("参考 1 篇资料", [], [[1, "public"]]) +
          text("原文<span data-citation>1</span>"),
      ),
    );
    for (const allow of [true, false]) {
      const ordinary = await read(allow);
      assert.equal(ordinary.links[0].url, "https://src.invalid/public?ok=1");
      assert.deepEqual(ordinary.gaps, allow ? [] : ["思考记录未开启"]);
      if (!allow)
        assert.doesNotMatch(
          JSON.stringify(ordinary),
          /a词一|a资料1|src.invalid\/a/,
        );
    }
    await mount(
      expertRow(
        expertSearch("source1"),
        expertSearch("source2", expertList("b")),
      ),
    );
    assert.deepEqual(
      (await nestedStates()).map((s) => [s.owner, s.expanded, s.ready]),
      [
        ["source1", false, false],
        ["source2", true, true],
      ],
    );
    const both = await merge(completeSearch, await read());
    assert.deepEqual(
      both.steps
        .filter((s) => s.kind === "search")
        .map((s) => [s.id, s.queries]),
      [
        ["search-thought-source1", ["a词一", "a词二"]],
        ["search-thought-source2", ["b词一", "b词二"]],
      ],
    );
    assert.equal(both.links[0].url, ""); // repeating rank, ambiguous groups
    assert.doesNotMatch(both.gaps.join(), /检索词|资料/);
    await mount(expertRow());
    assert.deepEqual((await merge(both, await read())).steps, both.steps);
    const auto = expertRow(expertSearch("source1"));
    for (const bad of [
      auto.replace("data-thinking-icon-image", "data-other-icon"),
      auto.replace('data-message-id="source1"', "hidden"),
      auto.replace("搜索 2 个关键词", "另一种操作"),
      auto.replace("搜索 2 个关键词", '<a href="/other">搜索 2 个关键词</a>'),
      auto.replace("搜索 2 个关键词", "<button>搜索 2 个关键词</button>"),
      auto.replace("已完成思考", "正在思考"),
      reply(text(auto) + copy),
    ]) {
      await mount(bad);
      assert.deepEqual(await nestedStates(), []);
    }
    const fakeThought = expert("已完成思考");
    for (const bad of [
      text(fakeThought),
      "<pre>" + fakeThought + "</pre>",
      fakeThought + fakeThought,
      fakeThought.replace("title-icon", "other"),
      fakeThought.replace("cursor-pointer", "not-clickable"),
      fakeThought.replace("已完成思考", "另一个操作"),
      fakeThought.replace("已完成思考", '<a href="/elsewhere">已完成思考</a>'),
      '<a href="/elsewhere">' + fakeThought + "</a>",
    ]) {
      await mount(reply(bad + original + copy));
      assert.equal(await thoughtState(page), null);
    }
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
    await deepSeek(browser);
    await webChat(browser, "ChatGPT");
    await webChat(browser, "Gemini");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

async function deepSeek(browser) {
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: "<main></main><section id=drawer></section>",
    }),
  );
  await page.goto("https://chat.deepseek.com/a/chat/s/offline");
  for (const name of ["evidence-url.js", "organic-evidence.js"])
    await page.addScriptTag({
      path: path.resolve(__dirname, "../extension", name),
    });
  await page.evaluate(() => {
    window.clicks = 0;
    document.addEventListener(
      "click",
      (event) => {
        clicks++;
        organicEvidence.onAction(event);
      },
      true,
    );
  });
  const mount = (html, selector = "main") =>
    page.evaluate(
      ([selector, html]) => {
        document.querySelector(selector).innerHTML = html;
      },
      [selector, html],
    );
  const read = (i, thought = false) =>
    page.evaluate(
      ([i, thought]) => {
        const before = document.body.innerHTML;
        const row = organicEvidence.rows()[i];
        const value = organicEvidence.read(row, { thought });
        if (before !== document.body.innerHTML)
          throw Error("DeepSeek reader changed the page");
        return value;
      },
      [i, thought],
    );
  const merge = (prev, next) =>
    page.evaluate(([a, b]) => organicEvidence.merge(a, b), [prev, next]);
  const drawer = (s) => mount(s, "#drawer");
  const begin = (id) =>
    page.evaluate(
      (id) =>
        organicEvidence.beginSearchDisclosure(document.getElementById(id)),
      id,
    );
  const disclosure = (saved) =>
    page.evaluate((saved) => {
      const row = organicEvidence.rows()[3].el;
      return organicEvidence
        .searchDisclosures(row, saved)
        .map(({ trigger, root, ...s }) => ({
          ...s,
          trigger: trigger.id,
          root: root?.id || null,
        }));
    }, saved);
  const card = (n, title) =>
    '<a href="https://source.invalid/' +
    n +
    '?token=PRIVATE#section-1"><span class=ds-markdown-cite>' +
    n +
    "</span><div class=search-view-card__title>" +
    title +
    "</div><div class=search-view-card__snippet>摘要" +
    n +
    "</div></a>";
  await mount(`
    <aside><div class=ds-message>PRIVATE</div></aside>
    <div class=ds-message data-message-id=q1>旧问题</div>
    <div class=ds-message><div class=ds-markdown>旧回答</div><span id=other>2 个网页</span></div>
    <div class=ds-message data-message-id=q2>真正提问<button>PRIVATE</button></div>
    <article class=ds-message data-message-id=a2>
      <div class=ds-think-header>已深度思考</div>
      <div class=ds-think-content><div class=ds-markdown>思考步骤<a href="https://thought.invalid/">注解</a><em aria-hidden=true>PRIVATE</em></div></div>
      <span>搜索到 2 个网页</span>
      <span class=ds-search-query>搜索词</span>
      <div class=ds-assistant-message-main-content><div class=ds-markdown>
        <p>第一处<a aria-label="1" href="https://source.invalid/1#section-1">1</a>第二处<span class=ds-markdown-cite>2</span></p>
        <p>重复<span class=ds-markdown-cite>2</span>普通链接<a href="https://plain.invalid/">资料</a></p>
        <table><tr><td>表格</td><td>123</td></tr></table>
        <code>2 个网页</code><span id=fake>999 个网页</span>
      </div></div>
      <span id=bottom>2 个网页</span><button aria-label="复制">复制</button>
    </article>
    <textarea id=chat-input>PRIVATE</textarea>
  `);
  assert.deepEqual(
    await page.evaluate(() =>
      organicEvidence.rows().map((r) => [r.role, r.key]),
    ),
    [
      ["user", "q1"],
      ["assistant", ""],
      ["user", "q2"],
      ["assistant", "a2"],
    ],
  );
  assert.equal((await read(2)).text, "真正提问");
  const off = await read(3);
  assert.equal(off.status, "complete");
  assert.doesNotMatch(
    JSON.stringify(off),
    /PRIVATE|已深度思考|思考步骤|注解|thought.invalid|旧回答/,
  );
  assert.doesNotMatch(off.text, /复制|搜索词|搜索到/);
  assert.match(off.text, /表格\t123/);
  assert.deepEqual(off.steps[0].queries, ["搜索词"]);
  assert.equal(off.steps[0].expectedResults, 2);
  assert.match(off.gaps.join(), /0\/2/);
  assert.deepEqual(
    off.links.map((l) => l.kind),
    ["citation", "citation", "citation", "link"],
  );
  assert.notEqual(off.links[1].position, off.links[2].position);
  assert.equal(await page.evaluate(() => clicks), 0);
  assert.deepEqual(await disclosure(off), [
    {
      trigger: "bottom",
      id: "search-deepseek",
      expanded: false,
      listed: false,
      ready: false,
      savedQueries: 1,
      savedResults: 0,
      expectedQueries: null,
      expectedResults: 2,
      root: null,
      signature: JSON.stringify([["搜索词"], []]),
    },
  ]);
  assert.equal(await begin("fake"), false);
  await drawer(card(1, "PRIVATE"));
  assert.equal(await begin("bottom"), false);
  const drawerRoot = (items, heading = "搜索结果") => `
    <div class="scrollable" aria-hidden=false><div id=searchRoot>
      <div><div role=heading>${heading}</div><div role=button class=ds-button><svg></svg></div></div>
      <div class=ds-scroll-area>${items}</div>
      <div>${card(1, "PRIVATE")}</div>
    </div></div>`;
  await drawer(drawerRoot(""));
  assert.equal(await begin("bottom"), false);
  await drawer("");
  assert.equal(await begin("bottom"), true);
  await drawer(card(1, "PRIVATE") + drawerRoot(card(2, "PRIVATE"), "其他回答"));
  assert.equal((await read(3)).steps[0].results.length, 0);
  const withSite = card(2, "乙").replace(
    "<span class=ds-markdown-cite>",
    "<div class=site_logo_back><img></div><span>资料站</span><span class=ds-markdown-cite>",
  );
  await drawer(card(1, "PRIVATE") + drawerRoot(withSite + card(2, "乙")));
  const automatic = await read(3);
  assert.equal(automatic.steps[0].results.length, 1);
  assert.equal(automatic.steps[0].results[0].site, "资料站");
  assert.doesNotMatch(JSON.stringify(automatic), /PRIVATE/);
  assert.equal((await disclosure(automatic))[0].root, "searchRoot");
  assert.equal((await disclosure(automatic))[0].ready, false);
  assert.equal((await disclosure(automatic))[0].expanded, true);
  assert.equal((await read(1)).steps[0].results.length, 0);
  await mount(card(1, "甲"), "#searchRoot .ds-scroll-area");
  const full = await merge(automatic, await read(3));
  assert.equal((await disclosure(full))[0].ready, true);
  assert.equal((await disclosure(full))[0].savedResults, 2);
  await drawer(drawerRoot(card(2, "PRIVATE")));
  assert.equal((await read(3)).steps[0].results.length, 0);
  assert.equal((await disclosure(full))[0].root, null);
  await page.evaluate(() =>
    organicEvidence.endSearchDisclosure(document.querySelector("#bottom")),
  );
  assert.equal((await read(3)).steps[0].results.length, 0);
  await drawer("");
  assert.equal(await begin("bottom"), true);
  await page.evaluate(() => {
    const row = document.querySelector("#bottom").closest(".ds-message");
    row.dataset.virtualListItemKey = "next-answer";
  });
  await drawer(drawerRoot(card(1, "PRIVATE")));
  assert.equal(await page.evaluate(() => !!organicEvidence.portalRow()), false);
  assert.equal((await read(3)).steps[0].results.length, 0);
  await drawer("");
  assert.equal(await page.evaluate(() => clicks), 0);
  const on = await read(3, true);
  const thought = on.steps.find((s) => s.text.includes("思考步骤"));
  assert.equal(thought.links[0].url, "https://thought.invalid/");
  assert.doesNotMatch(JSON.stringify(on), /PRIVATE/);
  await page.evaluate(
    () => (document.querySelector(".ds-think-content").hidden = true),
  );
  const collapsed = await merge(on, await read(3, true));
  assert.deepEqual(collapsed.steps, on.steps);

  await page.click("#fake");
  assert.equal(await page.evaluate(() => !!organicEvidence.portalRow()), false);
  await drawer(card(1, "PRIVATE"));
  await page.click("#bottom");
  assert.equal((await read(3)).steps[0].results.length, 0);
  await drawer("");
  await page.click("#bottom");
  assert.equal(
    await page.evaluate(() => organicEvidence.portalRow()?.dataset.messageId),
    "a2",
  );
  await drawer(
    card(2, "乙") +
      card(99, "PRIVATE") +
      "<span hidden>" +
      card(1, "PRIVATE") +
      "</span>",
  );
  const partial = await read(3);
  assert.equal((await read(1)).steps[0].results.length, 0);
  assert.match(partial.gaps.join(), /1\/2/);
  assert.doesNotMatch(JSON.stringify(partial), /PRIVATE/);
  await drawer(card(1, "甲") + card(2, "乙"));
  const complete = await merge(partial, await read(3));
  assert.deepEqual(
    complete.steps[0].results.map((r) => [r.displayRank, r.title, r.snippet]),
    [
      [1, "甲", "摘要1"],
      [2, "乙", "摘要2"],
    ],
  );
  assert.doesNotMatch(complete.gaps.join(), /未匹配|展开核对/);
  assert.equal(complete.links[0].title, "甲");
  assert.equal(complete.links[1].url, "https://source.invalid/2#section-1");
  await page.click("#other");
  assert.equal((await read(1)).steps[0].results.length, 0);
  assert.deepEqual(
    (await merge(complete, await read(3))).links,
    complete.links,
  );

  const stream = async (results) =>
    page.evaluate(
      ([row, results]) =>
        organicEvidence.finalize({
          ...row,
          steps: [
            ...row.steps,
            { kind: "search", provenance: "同源流", results },
          ],
        }),
      [off, results],
    );
  const source = {
    url: "https://stream.invalid/",
    title: "条目",
    explicitStreamRank: 2,
  };
  assert.equal(
    (await stream([{ ...source, explicitStreamRank: null, observedOrder: 2 }]))
      .links[1].url,
    "",
  );
  assert.equal((await stream([source])).links[1].url, source.url);
  assert.doesNotMatch((await stream([source])).gaps.join(), /未匹配/);
  assert.equal(
    (await stream([source, { ...source, url: "https://conflict.invalid/" }]))
      .links[1].url,
    "",
  );
  await mount(
    "<div class=ds-message><div class=ds-think-content><div class=ds-markdown>PRIVATE</div></div></div>",
  );
  const onlyThought = await read(0);
  assert.equal(onlyThought.role, "assistant");
  assert.equal(onlyThought.text, "");
  assert.equal(onlyThought.status, "generating");
  await mount(
    "<div class=ds-message><div class=ds-icon></div><div>搜索到 17 个网页</div></div>",
  );
  assert.equal((await read(0)).role, "assistant");
  await mount("<div class=ds-assistant-message-main-content>独立正文</div>");
  assert.equal((await read(0)).text, "独立正文");
  await mount(
    '<div class=ds-message>问题</div><div class=ds-message style="min-height:24px"></div>',
  );
  assert.deepEqual(
    await page.evaluate(() => organicEvidence.rows().map((row) => row.role)),
    ["user"],
  );
  await drawer("");
  await mount(
    "<div class=ds-message><span id=top>搜索到 21 个网页</span><span>搜索到 13 个网页</span>" +
      "<div class=ds-markdown>回答<span class=ds-markdown-cite>1</span></div>" +
      "<span id=bottom>30 个网页</span></div>",
  );
  await page.click("#top");
  await drawer(card(1, "PRIVATE"));
  const combined = await read(0);
  assert.equal(combined.steps[0].expectedResults, 30);
  assert.equal(combined.steps[0].text, "搜索到 21 个网页\n搜索到 13 个网页");
  assert.deepEqual(combined.steps[0].results, []);
  assert.equal(combined.links[0].url, "");
  await drawer("");
  await page.click("#bottom");
  await page.evaluate(() => history.pushState({}, "", "/a/chat/s/other"));
  await drawer(card(1, "PRIVATE"));
  assert.equal(await page.evaluate(() => !!organicEvidence.portalRow()), false);
  assert.deepEqual((await read(0)).steps[0].results, []);
  await drawer("");
  // Desktop DeepSeek mounts several reasoning blocks and tool calls before
  // the answer, with the answer actions in a sibling of the message.
  await mount(`
    <div class=ds-message><div><div class=ds-collapsible-text><div>测试提问</div></div><span>PRIVATE</span></div></div>
    <div class=ds-message>
      <div class=ds-think-block>
        <div class=ds-think-content><div class=ds-markdown><p>思考甲</p><p>甲的第二段</p></div></div>
        <div>搜索到 17 个网页</div>
        <div class="ds-think-content ds-markdown">思考乙<a href="https://thought.invalid/2">乙注解</a></div>
        <div><div class=ds-icon></div><div>
          <div>浏览 4 个页面</div>
          ${[1, 2, 3, 4].map((n) => '<div><a href="https://source.invalid/' + n + "?token=PRIVATE" + (n === 1 ? "#introduction#1" : "") + '">标题' + n + "</a><div class=ds-icon></div></div>").join("")}
          <a hidden href="https://private.invalid/">PRIVATE</a>
        </div></div>
        <div class=ds-think-content><p>思考丙</p><div hidden>PRIVATE</div></div>
      </div>
      <div class="ds-markdown ds-assistant-message-main-content">
        <p class=ds-markdown-paragraph><span>正文</span><span data-citation-group=1><a aria-label="3" href="https://www.cstm.org.cn/gy/bggk/index.html#1"><span class="ds-markdown-cite ds-markdown-cite-number"><span style="opacity:0">-</span><span style="position:absolute">3</span></span></a></span><a href="https://www.cstm.org.cn/">官网</a></p>
      </div>
      <div id=footer>17 个网页</div>
    </div>
    <div class=ds-flex><div class=ds-flex><div role=button class="ds-button ds-button--iconLabelTertiary" aria-label="朗读">朗读</div></div></div>
  `);
  const realQuestion = await read(0);
  assert.equal(realQuestion.role, "user");
  assert.equal(realQuestion.text, "测试提问");
  const redacted = await read(1);
  assert.equal(redacted.text, "正文3官网");
  assert.equal(redacted.status, "complete");
  assert.doesNotMatch(
    JSON.stringify(redacted),
    /PRIVATE|思考[甲乙丙]|甲的第二段|乙注解|thought.invalid/,
  );
  assert.deepEqual(
    redacted.links.map(({ kind, label, url }) => [kind, label, url]),
    [
      ["citation", "3", "https://www.cstm.org.cn/gy/bggk/index.html#1"],
      ["link", "官网", "https://www.cstm.org.cn/"],
    ],
  );
  const detailed = await read(1, true);
  assert.deepEqual(
    detailed.steps.map((s) => (s.kind === "thought" ? s.text : s.title)),
    [
      "思考甲\n甲的第二段",
      "17 个网页",
      "思考乙乙注解",
      "浏览 4 个页面",
      "思考丙",
    ],
  );
  assert.equal(detailed.steps[1].text, "搜索到 17 个网页");
  assert.equal(detailed.steps[2].links[0].url, "https://thought.invalid/2");
  assert.deepEqual(
    detailed.steps[3].results.map((r) => [r.title, r.url, r.displayRank]),
    [1, 2, 3, 4].map((n) => [
      "标题" + n,
      "https://source.invalid/" + n + (n === 1 ? "#introduction#1" : ""),
      undefined,
    ]),
  );
  assert.doesNotMatch(JSON.stringify(detailed), /PRIVATE|private.invalid|0\/4/);
  await page.evaluate(() =>
    document.querySelector(".ds-think-content").remove(),
  );
  assert.deepEqual(
    (await merge(detailed, await read(1, true))).steps,
    detailed.steps,
  );
  await page.click("#footer");
  await drawer(
    '<a href="https://www.cstm.org.cn/gy/bggk/index.html#1"><div><div><span class=ds-markdown-cite>3</span><div class=search-view-card__title>示例标题</div><div class=search-view-card__snippet>摘要</div></div></div></a>',
  );
  const enriched = await read(1);
  assert.equal(enriched.links[0].title, "示例标题");
  assert.equal(enriched.steps[0].results[0].displayRank, 3);
  await page.evaluate(
    () => (document.querySelector(".ds-think-block").hidden = true),
  );
  const retained = await merge(detailed, await read(1, true));
  assert.equal(retained.steps[1].text, "搜索到 17 个网页");
  assert.equal(retained.steps[3].results.length, 4);
  assert.equal(retained.steps[4].text, "思考丙");
  const timer =
    '<div class="ds-icon"><svg></svg></div><span style="cursor:pointer">已思考（用时 2 秒）</span><div class="ds-icon"><svg></svg></div>';
  const dsReasoned = (header, content = "") =>
    '<div class="ds-message"><div><div><div>' +
    header +
    "</div></div>" +
    content +
    '</div><div class="ds-assistant-message-main-content">答案</div></div>';
  await mount(dsReasoned(timer));
  assert.equal((await thoughtState(page)).expanded, false);
  assert.match((await read(0, true)).gaps.join(), /未展开/);
  assert.doesNotMatch(JSON.stringify(await read(0)), /用时|未展开/);
  await mount(
    dsReasoned(
      timer,
      "<div class=ds-think-content><div class=ds-markdown>甲</div></div><div class=ds-think-content>乙</div>",
    ),
  );
  const dsOpen = await thoughtState(page);
  assert.ok(dsOpen.expanded && dsOpen.ready);
  const dsLoaded = await read(0, true);
  assert.deepEqual(
    dsLoaded.steps.map((s) => s.text),
    ["甲", "乙"],
  );
  await mount(dsReasoned(timer));
  const dsRetained = await merge(dsLoaded, await read(0, true));
  assert.deepEqual(dsRetained.steps, dsLoaded.steps);
  assert.doesNotMatch(dsRetained.gaps.join(), /未展开/);
  // A middle block can finish after the next block is already present.
  // Re-rendering its Markdown can also change the earlier span spacing.
  const thoughtParagraph = (value) =>
    `<div class=ds-think-content><div class=ds-markdown><p>${value}</p></div></div>`;
  const streamedMiddle = (separator, tail) =>
    dsReasoned(
      timer,
      thoughtParagraph("第一段") +
        "<div>搜索到 3 个网页</div>" +
        thoughtParagraph(
          `<span>${("甲".repeat(10) + separator).repeat(21)}</span>` +
            "<span hidden>PRIVATE</span>" +
            `<span>${"乙 ".repeat(26) + "丙".repeat(466) + tail}</span>`,
        ) +
        thoughtParagraph("第三段"),
    );
  const thoughts = (message) =>
    message.steps.filter((s) => s.kind === "thought");
  const uninterrupted = "单".repeat(990) + "尾";
  await mount(
    dsReasoned(timer, thoughtParagraph(`<span>${uninterrupted}</span>`)),
  );
  const single = thoughts(await read(0, true))[0];
  assert.equal(single.text, uninterrupted);
  const leaves = (node) =>
    typeof node === "string" ? [node] : node.children.flatMap(leaves);
  assert.deepEqual(leaves(single.tree), [uninterrupted]);
  const tail = "末".repeat(26);
  await mount(streamedMiddle(" ", tail));
  const fullThoughts = await read(0, true);
  const completeMiddle = thoughts(fullThoughts)[1];
  assert.equal(completeMiddle.text.length, 775);
  assert.equal(completeMiddle.text.replace(/\s/g, "").length, 728);
  assert.ok(completeMiddle.text.endsWith(tail));
  assert.doesNotMatch(
    JSON.stringify(await read(0)),
    /PRIVATE|第一段|第三段|末/,
  );
  for (const separator of [" ", "\n", "    "]) {
    await mount(streamedMiddle(separator, ""));
    const partial = await read(0, true);
    assert.equal(thoughts(partial)[1].text.replace(/\s/g, "").length, 702);
    const updated = await merge(partial, fullThoughts);
    assert.equal(thoughts(updated).length, 3);
    assert.deepEqual(
      updated.steps.map((s) => s.id),
      partial.steps.map((s) => s.id),
    );
    assert.equal(thoughts(updated)[1].text, completeMiddle.text);
    assert.deepEqual(thoughts(updated)[1].tree, completeMiddle.tree);
    assert.deepEqual((await merge(updated, partial)).steps, updated.steps);
    await mount(dsReasoned(timer));
    assert.deepEqual(
      (await merge(updated, await read(0, true))).steps,
      updated.steps,
    );
  }
  await mount(streamedMiddle(" ", "另一结论"));
  assert.equal(
    thoughts(await merge(fullThoughts, await read(0, true))).length,
    4,
  );
  for (const fake of [
    timer.replace("cursor:pointer", "cursor:text"),
    timer.replace("已思考（用时 2 秒）", "13 个网页"),
    timer.replace("ds-icon", "other"),
    timer.replace("<span ", '<span aria-disabled="true" '),
    timer + timer,
  ]) {
    await mount(dsReasoned(fake));
    assert.equal(await thoughtState(page), null);
  }
  await page.close();
  console.log(
    "Passed organic DeepSeek row, visible thinking, portal isolation, citations and stream rank checks.",
  );
}

async function webChat(browser, site) {
  const gpt = site === "ChatGPT";
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: "<style>user-query,user-query-content,model-response,response-container,message-content,model-thoughts,source-card {display:block}</style><main></main><div id=drawer></div>",
    }),
  );
  await page.goto(
    gpt
      ? "https://chatgpt.com/c/offline"
      : "https://gemini.google.com/u/1/app/offline",
  );
  for (const name of ["evidence-url.js", "organic-evidence.js"])
    await page.addScriptTag({
      path: path.resolve(__dirname, "../extension", name),
    });
  await page.evaluate(() => {
    window.clicks = 0;
    document.addEventListener(
      "click",
      (event) => {
        clicks++;
        organicEvidence.onAction(event);
      },
      true,
    );
  });
  const mount = (html) =>
    page.evaluate(
      (html) => (document.querySelector("main").innerHTML = html),
      html,
    );
  const read = (index, thought = false) =>
    page.evaluate(
      ([index, thought]) => {
        const before = document.body.innerHTML;
        const message = organicEvidence.read(organicEvidence.rows()[index], {
          thought,
        });
        if (before !== document.body.innerHTML)
          throw Error("Reader modified the page");
        return message;
      },
      [index, thought],
    );
  const question = gpt
    ? "<section data-turn=user><h5 class=sr-only>PRIVATE</h5><div data-message-author-role=user data-message-id=q1><div class=whitespace-pre-wrap>测试问题</div></div><button>PRIVATE</button></section>"
    : "<user-query data-message-id=q1><user-query-content><div class=query-text><p class=query-text-line>测试问题</p></div><button>PRIVATE</button></user-query-content></user-query>";
  const reasoning =
    '<div class=markdown><p>可见思考<a href="https://notes.invalid/">思考链接</a></p><p hidden>PRIVATE</p><div data-testid=search-query>思考中的检索</div><button>PRIVATE</button></div>';
  const process = gpt
    ? "<div data-testid=thinking-block>" + reasoning + "</div>"
    : "<model-thoughts><message-content>" +
      reasoning +
      "</message-content></model-thoughts>";
  const chip = gpt
    ? '<span data-testid=webpage-citation-pill><a href="https://site.invalid/1?utm_source=chatgpt.com#section1">来源</a></span>'
    : '<sources-inline-chip><a href="https://site.invalid/1#section1">来源</a></sources-inline-chip>';
  const answer =
    "<p>资料" +
    chip +
    '普通<a href="https://site.invalid/2?auth=PRIVATE">链接</a><button data-citation-id=ref2>2</button><sup>123</sup></p>' +
    "<pre><div>PRIVATE<button>PRIVATE</button></div><div><code class=language-js>  const x = 2;\n  x += 1;</code></div></pre>" +
    '<button>PRIVATE</button><div role=button>PRIVATE</div><div class=suggestions>PRIVATE</div><p aria-hidden=true>PRIVATE</p><span style="opacity:0">PRIVATE</span>';
  const cards =
    '<div data-testid=search-query>可见检索词</div><div data-testid=search-result><h3>来源标题</h3><a href="https://site.invalid/1#section1">来源</a><span class=snippet>摘要</span></div>' +
    '<div hidden data-testid=search-result><a href="https://private.invalid/">PRIVATE</a></div>';
  const actions = gpt
    ? "<button data-testid=copy-turn-action-button>PRIVATE</button>"
    : "<message-actions><button data-test-id=copy-button>PRIVATE</button></message-actions>";
  const first = gpt
    ? "<section data-turn=assistant data-is-streaming=true id=current><div data-message-author-role=assistant data-message-id=a1>" +
      process +
      cards +
      "<div data-final-response><div data-markdown-text-style=assistant-message id=answer>" +
      answer +
      "</div></div></div>"
    : "<model-response data-response-id=a1 class=generating id=current><response-container>" +
      process +
      cards +
      '<message-content><div class="markdown markdown-main-panel" id=answer>' +
      answer +
      "</div></message-content></response-container>";
  const end = gpt ? "</section>" : "</model-response>";
  await mount(
    "<nav>" +
      question +
      "</nav><aside>" +
      question +
      "</aside><div hidden>" +
      question +
      "</div>" +
      question +
      first +
      "<button id=source aria-controls=popup aria-label=Sources>来源</button>" +
      actions +
      end,
  );
  assert.deepEqual(
    await page.evaluate(() =>
      organicEvidence.rows().map((r) => [r.role, r.key]),
    ),
    [
      ["user", "q1"],
      ["assistant", "a1"],
    ],
  );
  assert.equal(
    await page.evaluate(
      () =>
        document.getElementById("answer").closest(organicEvidence.rowSelector)
          .id,
    ),
    "current",
  );
  assert.equal((await read(0)).text, "测试问题");
  const off = await read(1);
  assert.equal(off.status, "generating");
  assert.equal(off.text, "资料来源普通链接2123\n  const x = 2;\n  x += 1;");
  assert.doesNotMatch(
    JSON.stringify(off),
    /PRIVATE|private.invalid|可见思考|思考中的检索|notes.invalid/,
  );
  assert.match(JSON.stringify(off.tree), /"lang":"js"/);
  assert.deepEqual(
    off.links.map((l) => [l.kind, l.url, l.match]),
    [
      ["citation", "https://site.invalid/1#section1", "direct"],
      ["link", "https://site.invalid/2", "direct"],
      ["citation", "", "unmatched"],
    ],
  );
  assert.equal(off.links[0].title, "来源标题");
  assert.deepEqual(off.steps[0].queries, ["可见检索词"]);
  assert.equal(off.steps[0].results[0].snippet, "摘要");
  await page.evaluate(() => {
    const row = document.getElementById("current");
    row.classList.remove("generating");
    row.removeAttribute("data-is-streaming");
  });
  const on = await read(1, true);
  assert.equal(on.status, "complete");
  assert.equal(on.steps[0].kind, "thought");
  assert.match(on.steps[0].text, /可见思考/);
  assert.equal(on.steps[0].links[0].url, "https://notes.invalid/");
  assert.doesNotMatch(JSON.stringify(on), /PRIVATE|private.invalid/);
  assert.equal(await page.evaluate(() => clicks), 0);
  await page.click("#source");
  await page.evaluate(() => {
    document.getElementById("drawer").innerHTML =
      '<div data-testid=sources-panel id=popup><source-card data-source-id=ref2><a href="https://site.invalid/reference">第二条资料</a></source-card></div>' +
      '<div data-testid=sources-panel><source-card data-source-id=ref2><a href="https://private.invalid/">PRIVATE</a></source-card></div>';
  });
  const withSources = await read(1);
  assert.equal(withSources.links[2].url, "https://site.invalid/reference");
  assert.equal(withSources.links[2].match, "unique");
  assert.doesNotMatch(
    JSON.stringify(withSources),
    /PRIVATE|private.invalid|未匹配/,
  );
  await page.evaluate(() => history.pushState({}, "", location.pathname + "2"));
  assert.equal((await read(1)).links[2].url, "");
  await mount(
    gpt
      ? "<div data-message-author-role=user>精简问题</div><div data-message-author-role=assistant><div class=markdown>精简回答</div></div>"
      : "<user-query-content><div class=query-text>精简问题</div></user-query-content><response-container><div class=markdown>精简回答</div></response-container>",
  );
  assert.equal((await read(0)).text, "精简问题");
  assert.equal((await read(1)).text, "精简回答");
  if (gpt) {
    // Both speakers and the expandable activity transcript share one turn.
    await mount(`
      <div data-turn-key="turn-42"><section data-talvt-turn-state="complete">
        <div data-user-message-bubble><span>PRIVATE</span><div data-search-result-target><div dir=auto>共同外层的问题</div></div></div>
        <div data-turn-recap=initial><div><button data-turn-disclosure-button aria-expanded=true>思考了 13 秒</button></div></div>
        <div data-history-section="recap:initial" data-open=true>
          <div data-transcript-key="chatgpt-reasoning-group-7"><h4 data-conversation-role=assistant>PRIVATE</h4><div data-markdown-text-style>展开思考<a href="https://notes.invalid/thought">内部注记</a></div><button aria-label="已搜索网页">仅在思考中</button></div>
        </div>
        <div data-history-section="recap:initial" data-open=true><div data-transcript-key="00000000-0000-0000-0000-000000000042">
          <div class="chatgpt-dil-tool-group"><div data-dil-response>
            <div class="citation-wrapper"><button data-d-component=pressable aria-label="已搜索网页">已搜索网页</button></div>
          </div></div>
          <a href="https://private.invalid/unrelated">PRIVATE</a>
        </div></div>
        <div data-history-section data-open=false><div data-transcript-key="chatgpt-reasoning-group-8">PRIVATE</div></div>
        <div data-turn-response><div data-chatgpt-assistant-response data-final-response>
          <div data-response-body><div data-markdown-text-style><p class=markdown-prose-text>回复<a data-inline-mention-interactive href="https://site.invalid/ordinary">官网</a><span data-chatgpt-copy-reference><span><a data-testid="chatgpt-citation" href="https://site.invalid/ref?utm_medium=PRIVATE"><img alt="" width=12 height=12>site.invalid<br>+1</a></span></span></p></div></div>
        </div></div>
      </section></div>
      <div data-turn-key="turn-43"><section data-talvt-turn-state="streaming">
        <div data-user-message-bubble><span data-search-result-target dir=auto>第二问</span></div>
        <div data-history-section data-open=true><div data-transcript-key="chatgpt-reasoning-group-9">PRIVATE</div></div>
        <div data-turn-response><div data-chatgpt-assistant-response><div data-response-body>生成中</div></div></div>
      </section></div>
    `);
    assert.deepEqual(
      await page.evaluate(() =>
        organicEvidence.rows().map((r) => [r.role, r.key]),
      ),
      [
        ["user", "turn-42"],
        ["assistant", "turn-42"],
        ["user", "turn-43"],
        ["assistant", "turn-43"],
      ],
    );
    assert.equal((await read(0)).text, "共同外层的问题");
    const modern = await read(1, true);
    const openState = await thoughtState(page, 1);
    assert.equal(openState.expanded, true);
    assert.equal(openState.ready, true);
    assert.doesNotMatch(openState.signature, /PRIVATE|仅在思考中/);
    assert.equal(await thoughtState(page, 0), null);
    assert.equal(await thoughtState(page, 3), null);
    assert.equal(modern.status, "complete");
    assert.equal(modern.text, "回复官网site.invalid\n+1");
    assert.deepEqual(
      modern.links.map((l) => [l.kind, l.url]),
      [
        ["link", "https://site.invalid/ordinary"],
        ["citation", "https://site.invalid/ref"],
      ],
    );
    assert.equal(modern.links[1].position, modern.text.indexOf("site.invalid"));
    assert.equal(modern.steps[0].text, "展开思考内部注记");
    assert.equal(modern.steps[1].text, "已搜索网页");
    assert.deepEqual(modern.steps[1].queries, []);
    assert.doesNotMatch(JSON.stringify(modern), /PRIVATE|13 秒/);
    const noThinking = await read(1);
    assert.equal(noThinking.steps.length, 1);
    assert.equal(noThinking.steps[0].text, "已搜索网页");
    assert.deepEqual(noThinking.steps[0].results, []);
    assert.doesNotMatch(
      JSON.stringify(noThinking),
      /展开思考|内部注记|notes.invalid|PRIVATE|13 秒/,
    );
    await page.evaluate(() =>
      document
        .querySelector("[data-dil-response]")
        .insertAdjacentHTML(
          "beforeend",
          '<a href="https://site.invalid/activity?token=PRIVATE">明确浏览</a><a hidden href="https://private.invalid/">PRIVATE</a><div data-markdown-text-style><a href="https://private.invalid/">PRIVATE</a></div>',
        ),
    );
    const activity = await read(1);
    assert.deepEqual(activity.steps[1].results, [
      {
        url: "https://site.invalid/activity",
        title: "明确浏览",
        observedOrder: 1,
      },
    ]);
    assert.doesNotMatch(
      JSON.stringify(activity),
      /展开思考|内部注记|notes.invalid|private.invalid|PRIVATE/,
    );
    await page.evaluate(() => {
      document
        .querySelector("[data-dil-response] button")
        .setAttribute("aria-label", "浏览 W3C 官方网站及其介绍");
      document
        .querySelector("[data-history-section]")
        .insertAdjacentHTML(
          "beforeend",
          '<button aria-label="浏览 PRIVATE" data-d-component=pressable>PRIVATE</button>',
        );
    });
    const custom = await read(1);
    assert.equal(custom.steps[0].text, "浏览 W3C 官方网站及其介绍");
    assert.deepEqual(custom.steps[0].queries, []);
    assert.deepEqual(custom.steps[1].results, activity.steps[1].results);
    assert.doesNotMatch(JSON.stringify(custom), /PRIVATE|展开思考/);
    await page.evaluate(() => {
      document
        .querySelector("[data-turn-disclosure-button]")
        .setAttribute("aria-expanded", "false");
      for (const section of document.querySelectorAll("[data-history-section]"))
        section.dataset.open = "false";
      document
        .querySelector("[data-turn-response]")
        .insertAdjacentHTML(
          "beforeend",
          '<a data-testid=source-card href="https://site.invalid/ref">后续资料</a>',
        );
    });
    const folded = await read(1, true);
    const foldedState = await thoughtState(page, 1);
    assert.equal(foldedState.expanded, false);
    assert.equal(foldedState.ready, false);
    assert.match(folded.gaps.join(), /思考详情未展开/);
    const merged = await page.evaluate(
      ([a, b]) => organicEvidence.merge(a, b),
      [modern, folded],
    );
    assert.doesNotMatch(merged.gaps.join(), /思考详情未展开/);
    assert.equal(merged.steps[0].text, "展开思考内部注记");
    assert.doesNotMatch(
      JSON.stringify(folded),
      /展开思考|内部注记|notes.invalid|已搜索网页/,
    );
    const preserved = await page.evaluate(
      ([a, b]) => organicEvidence.merge(a, b),
      [noThinking, folded],
    );
    assert.equal(preserved.steps[0].text, "已搜索网页");
    assert.equal(preserved.steps[0].results[0].title, "后续资料");
    assert.equal((await read(3)).text, "生成中");
    assert.equal((await read(3)).status, "generating");
    await page.evaluate(() => {
      const recap = document.querySelector("[data-turn-recap]");
      recap.after(recap.cloneNode(true));
    });
    assert.equal(await thoughtState(page, 1), null);

    // ChatGPT's citation carousel changes the trigger's href and text in
    // place. The occurrence in the answer is identified by its copy reference.
    const marker = (id, slug) =>
      `<span class="citation-wrapper" data-chatgpt-copy-reference="${id}"><span><a id="cite${id}" data-testid="chatgpt-citation" type="button" aria-haspopup="dialog" aria-expanded=false data-state=closed href="https://site.invalid/${slug}?utm_source=PRIVATE" aria-label="Science: ${slug} title, https://site.invalid/${slug}?utm_source=PRIVATE, 另外 2 个来源"><img width=10 height=10>Science<br>+2</a></span></span>`;
    await mount(
      `<div data-turn-key=turn-81><section data-talvt-turn-state=complete><div data-turn-response=answer><div data-chatgpt-assistant-response data-final-response><div data-response-body><div data-markdown-text-style><p>答复<sup class=citation><a class=citation data-inline-mention-interactive href="https://site.invalid/ordinary">网站</a></sup>${marker(0, "first")}继续${marker(1, "other")}</p></div></div></div></div></section></div>`,
    );
    const mergeRead = async (saved) =>
      page.evaluate(
        ([saved, next]) => organicEvidence.merge(saved, next),
        [saved, await read(0)],
      );
    const state = (saved, id = "cite0") =>
      page.evaluate(
        ([saved, id]) => {
          const value = organicEvidence.chatgptChipState(
            document.getElementById(id),
            saved,
          );
          return value && { ...value, dialog: value.dialog?.id || null };
        },
        [saved, id],
      );
    const show = (index, slug, id = "cite0") =>
      page.evaluate(
        ([index, slug, id]) => {
          const trigger = document.getElementById(id);
          const publisher = index === 1 ? "Science" : "Publisher " + index;
          trigger.href = "https://site.invalid/" + slug + "?utm_source=PRIVATE";
          const heading = slug + " title";
          const title = publisher + ": " + heading + ", " + trigger.href;
          trigger.setAttribute("aria-label", title + ", 另外 2 个来源");
          trigger.innerHTML = publisher + "<br>+2";
          trigger.dataset.state = "open";
          trigger.setAttribute("aria-expanded", "true");
          trigger.setAttribute("aria-controls", "radix-test");
          document.querySelector("#drawer").innerHTML =
            `<div role=dialog id="radix-test" data-state=open aria-label="${trigger.getAttribute("aria-label")}"><div><div><button aria-label="上一个来源">‹</button><span>${index}/3</span><button aria-label="下一个来源">›</button></div><a href="${trigger.href}" aria-label="${title}"><span><span aria-hidden=true>PRIVATE</span><span>${publisher}</span></span><span>${heading}</span><span>${slug} summary</span></a></div></div><div role=dialog data-state=open><a href="https://private.invalid">PRIVATE</a></div>`;
        },
        [index, slug, id],
      );
    const closed = await read(0);
    assert.deepEqual(
      closed.links.map((l) => [l.kind, l.title || ""]),
      [
        ["link", ""],
        ["citation", "first title"],
        ["citation", "other title"],
      ],
    );
    assert.equal(closed.text, "答复网站Science\n+2继续Science\n+2");
    assert.equal(closed.steps.length, 0);
    assert.ok(closed.gaps.includes("2 处引文缺少部分链接"));
    assert.deepEqual(await state(closed), {
      expanded: false,
      ready: false,
      dialog: null,
      index: 1,
      total: 3,
      url: "https://site.invalid/first",
      saved: 1,
    });
    await show(1, "first");
    const one = await mergeRead(closed);
    assert.equal(one.steps[0].title, "引用来源");
    assert.equal(one.steps[0].text, "");
    assert.deepEqual(one.steps[0].queries, []);
    assert.equal(one.steps[0].results[0].snippet, "first summary");
    await show(3, "third");
    assert.deepEqual(await state(one), {
      expanded: true,
      ready: true,
      dialog: "radix-test",
      index: 3,
      total: 3,
      url: "https://site.invalid/third",
      saved: 1,
    });
    const third = await mergeRead(one);
    assert.equal(third.text, closed.text);
    assert.deepEqual(third.tree, closed.tree);
    assert.equal((await state(third)).saved, 2);
    assert.equal((await state(third, "cite1")).saved, 1);
    await show(2, "second");
    const second = await mergeRead(third);
    assert.ok(second.gaps.includes("1 处引文缺少部分链接"));
    assert.equal((await state(second)).saved, 3);
    await show(1, "first");
    const restored = await mergeRead(second);
    await page.evaluate(() => {
      const trigger = document.querySelector("#cite0");
      trigger.dataset.state = "closed";
      trigger.setAttribute("aria-expanded", "false");
      trigger.removeAttribute("aria-controls");
      document.querySelector("#drawer").replaceChildren();
      document.querySelector("[data-response-body] p").append("补充");
    });
    const retained = await mergeRead(restored);
    assert.equal(retained.text, closed.text + "补充");
    assert.equal(retained.links[1].url, "https://site.invalid/first");
    assert.equal(retained.links[1].title, "first title");
    assert.equal(retained.links[2].targets, undefined);
    const slugs = ["first", "second", "third"];
    assert.deepEqual(
      retained.links[1].targets.map((t) => [t.url, t.title]),
      slugs.map((slug) => ["https://site.invalid/" + slug, slug + " title"]),
    );
    assert.deepEqual(
      retained.steps[0].results.map((t) => [
        t.url,
        t.title,
        t.snippet,
        t.observedOrder,
      ]),
      slugs.map((slug, i) => [
        "https://site.invalid/" + slug,
        slug + " title",
        slug + " summary",
        i + 1,
      ]),
    );
    assert.doesNotMatch(JSON.stringify(retained), /PRIVATE|private.invalid/);
    // A shared URL belongs to both inline groups, but only once in the
    // unranked list. A different first page must stay with the second group.
    await show(1, "other", "cite1");
    const other = await mergeRead(retained);
    await show(2, "second", "cite1");
    const shared = await mergeRead(other);
    assert.deepEqual(shared.links[1].targets, retained.links[1].targets);
    assert.deepEqual(
      shared.links[2].targets.map((t) => t.url),
      ["https://site.invalid/other", "https://site.invalid/second"],
    );
    assert.deepEqual(
      shared.steps[0].results.map((r) => r.url),
      [...slugs, "other"].map((slug) => "https://site.invalid/" + slug),
    );
    await show(1, "other", "cite1");
    await page.evaluate(() => {
      const trigger = document.querySelector("#cite1");
      trigger.dataset.state = "closed";
      trigger.setAttribute("aria-expanded", "false");
      trigger.removeAttribute("aria-controls");
      document.querySelector("#drawer").replaceChildren();
    });
    // Ignore stale pages during a transition and ambiguous aria-controls.
    await show(2, "second");
    await page.evaluate(() => {
      document.querySelector("#radix-test a").href = "https://private.invalid";
    });
    assert.equal((await state(retained)).ready, false);
    assert.equal((await read(0)).steps.length, 0);
    await show(2, "second");
    await page.evaluate(() => {
      document
        .querySelector("#cite1")
        .setAttribute("aria-controls", "radix-test");
    });
    assert.equal((await state(retained)).dialog, null);
    assert.equal((await read(0)).steps.length, 0);
  } else {
    await mount(`
      <user-query><user-query-content><div class="query-text gds-body-l query-text-animated">
        <h5 class="cdk-visually-hidden screen-reader-user-query-label">You said 第一行 第二行 PRIVATE</h5>
        <p class="query-text-line ng-star-inserted" dir=auto aria-hidden=true><span class=ng-star-inserted>第一行</span><span aria-hidden=true>PRIVATE</span></p>
        <p class="query-text-line ng-star-inserted" dir=auto aria-hidden=true><span class=ng-star-inserted>第二行</span><span hidden>PRIVATE</span></p>
        <p class=query-text-line dir=auto aria-hidden=true hidden>PRIVATE</p>
        <p class=query-text-line dir=auto aria-hidden=true inert>PRIVATE</p>
        <p class=query-text-line dir=auto aria-hidden=true style="opacity:0">PRIVATE</p>
        <p class=query-text-line dir=auto aria-hidden=true style="display:none">PRIVATE</p>
        <p dir=auto aria-hidden=true>PRIVATE</p>
      </div><div class=query-text aria-hidden=true>
        <h5 class="cdk-visually-hidden screen-reader-user-query-label">You said PRIVATE</h5>
        <p class=query-text-line dir=auto aria-hidden=true>PRIVATE</p>
      </div></user-query-content></user-query>
      <model-response><message-content><div class=query-text>
        <h5 class="cdk-visually-hidden screen-reader-user-query-label">You said PRIVATE</h5>
        <p class=query-text-line dir=auto aria-hidden=true>PRIVATE</p><p>回答</p>
      </div></message-content></model-response>
    `);
    const rendered = await read(0);
    assert.equal(rendered.text, "第一行\n第二行");
    assert.doesNotMatch(JSON.stringify(rendered), /PRIVATE|You said/);
    assert.equal((await read(1)).text, "回答");
    await mount(`
      <model-response>
        <thinking-overlay><span class=thinking-text>Searching the web</span></thinking-overlay>
        <thinking-overlay>Searching the web</thinking-overlay>
        <thinking-overlay hidden>已搜索网页</thinking-overlay>
        <message-content>回答</message-content>
      </model-response>
    `);
    const searching = await read(0);
    for (const snapshot of [searching, await read(0, true)]) {
      assert.equal(snapshot.text, "回答");
      assert.equal(snapshot.steps.length, 1);
      assert.equal(snapshot.steps[0].kind, "search");
      assert.equal(snapshot.steps[0].text, "Searching the web");
      assert.deepEqual(snapshot.steps[0].queries, []);
      assert.deepEqual(snapshot.steps[0].results, []);
    }
    await mount(
      '<model-response><thinking-overlay>Searching the web for PRIVATE</thinking-overlay><message-content>回答</message-content><a data-testid=source-card href="https://site.invalid/ref">来源</a></model-response>',
    );
    const later = await read(0);
    assert.doesNotMatch(JSON.stringify(later), /PRIVATE|Searching the web/);
    assert.equal((await read(0, true)).steps[0].kind, "thought");
    const history = await page.evaluate(
      ([a, b]) => organicEvidence.merge(a, b),
      [searching, later],
    );
    assert.equal(history.steps.length, 1);
    assert.equal(history.steps[0].text, "Searching the web");
    assert.equal(history.steps[0].results.length, 1);
    assert.equal(history.steps[0].title, "检索与来源");
    await mount(`<model-response>
      <thinking-overlay><div class="thinking-container"><div class="animated-thinking-content">
        <span>Searching the web</span><span id="summary">正在比较观测值</span>
        <span hidden>PRIVATE</span>
      </div></div></thinking-overlay>
      <message-content>正文</message-content>
    </model-response>`);
    const mixed = await read(0, true);
    assert.deepEqual(
      mixed.steps.map((s) => [s.kind, s.text]),
      [
        ["thought", "正在比较观测值"],
        ["search", "Searching the web"],
      ],
    );
    const privateOff = await read(0);
    assert.deepEqual(
      privateOff.steps.map((s) => s.kind),
      ["search"],
    );
    assert.doesNotMatch(JSON.stringify(privateOff), /PRIVATE|正在比较观测值/);
    let progress = mixed;
    for (const text of [
      "正在比较观测值与预测值",
      "正在核对单位",
      "正在核对",
      "正在核对单位",
    ]) {
      await page
        .locator("#summary")
        .evaluate((el, t) => (el.textContent = t), text);
      progress = await page.evaluate(
        ([prev, now]) => organicEvidence.merge(prev, now),
        [progress, await read(0, true)],
      );
    }
    assert.deepEqual(
      progress.steps.filter((s) => s.kind === "thought").map((s) => s.text),
      ["正在比较观测值与预测值", "正在核对单位"],
    );
    assert.equal(progress.steps.filter((s) => s.kind === "search").length, 1);
    await mount(`<model-response><thinking-overlay><div class="animated-thinking-content">
      <span>Mapping out schedule constraints</span><span>Verifying the logic manually</span>
      </div></thinking-overlay><message-content>正文</message-content></model-response>`);
    const initial = await read(0, true);
    let timeline = initial;
    for (const text of [
      "Verifying the logic manually",
      "Deducing the exact schedule",
      "",
    ]) {
      await page.locator(".animated-thinking-content").evaluate((el, t) => {
        el.innerHTML = "<span></span>";
        el.firstElementChild.textContent = t;
      }, text);
      timeline = await page.evaluate(
        ([prev, now]) => organicEvidence.merge(prev, now),
        [timeline, await read(0, true)],
      );
    }
    assert.deepEqual(
      timeline.steps.map((s) => s.text),
      [
        "Mapping out schedule constraints",
        "Verifying the logic manually",
        "Deducing the exact schedule",
      ],
    );
    assert.equal(new Set(timeline.steps.map((s) => s.id)).size, 3);
    const model = (
      open,
      detail,
      caption = open ? "Hide thinking" : "Show thinking",
    ) =>
      `<model-response>
        <model-thoughts>
          <button aria-expanded="${open}">${caption}</button>
          ${detail ? '<div class="thoughts-content"><message-content><div class="markdown">' + detail + "</div></message-content></div>" : ""}
        </model-thoughts>
        <message-content>回答</message-content>
      </model-response>`;
    await mount(model(false, ""));
    assert.equal((await thoughtState(page)).expanded, false);
    const waiting = await read(0, true);
    assert.match(waiting.gaps.join(), /思考详情未展开/);
    assert.equal(waiting.steps.length, 0);
    await mount(
      model(
        true,
        '<p>可见思考</p><p>二段<a href="https://note.invalid/help?token=PRIVATE">注释</a></p><span hidden>PRIVATE</span>',
      ),
    );
    const details = await thoughtState(page);
    assert.ok(details.expanded && details.ready);
    assert.doesNotMatch(details.signature, /PRIVATE/);
    assert.doesNotMatch(
      JSON.stringify(await read(0)),
      /注释|可见思考|note.invalid|PRIVATE/,
    );
    const loaded = await read(0, true);
    assert.equal(loaded.text, "回答");
    assert.equal(loaded.steps[0].text, "可见思考\n二段注释");
    assert.equal(loaded.steps[0].links[0].url, "https://note.invalid/help");
    const retainedThought = await page.evaluate(
      ([a, b]) => organicEvidence.merge(organicEvidence.merge(a, b), a),
      [waiting, loaded],
    );
    assert.deepEqual(retainedThought.steps, loaded.steps);
    assert.doesNotMatch(retainedThought.gaps.join(), /未展开/);
    await mount(model(false, "PRIVATE"));
    assert.doesNotMatch(JSON.stringify(await read(0, true)), /PRIVATE/);
    assert.doesNotMatch((await thoughtState(page)).signature, /PRIVATE/);
    await mount(
      "<model-response><thinking-overlay>同一阶段</thinking-overlay><message-content>回答</message-content></model-response>",
    );
    const brief = await read(0, true);
    await mount(model(true, '同一<a href="https://note.invalid/2">阶段</a>'));
    const richer = await page.evaluate(
      ([a, b]) => organicEvidence.merge(a, b),
      [brief, await read(0, true)],
    );
    assert.equal(richer.steps.length, 1);
    assert.equal(richer.steps[0].links[0].url, "https://note.invalid/2");
    for (const bad of [
      model(false, "", "Show actions"),
      model(false, "").replace('aria-expanded="false"', ""),
      model(false, "").replace("<button ", "<button disabled "),
      model(false, "").replace("model-thoughts", "thinking-overlay"),
      model(false, "").replace("<button ", "<button aria-disabled=true "),
    ]) {
      await mount(bad);
      assert.equal(await thoughtState(page), null);
    }
    // The Gemini follow-up widget disappears as soon as the user sends
    // again. Neither its host nor its cards form part of the answer.
    await mount(`<model-response><message-content>
      <p>回答<a href="https://site.invalid/body">正文</a></p>
      <div class=attachment-container><response-element>补充内容</response-element></div>
      <div class=attachment-container id=followup><response-element><elicitations>
        追问提示<div class=elicitations-container><a href="https://private.invalid/">PRIVATE</a></div>
        <div data-testid=search-result>PRIVATE<a href="https://private.invalid/">PRIVATE</a></div>
      </elicitations></response-element></div>
    </message-content>${actions}</model-response>`);
    const withPrompt = await read(0);
    assert.equal(withPrompt.text, "回答正文\n补充内容");
    assert.equal(withPrompt.links.length, 1);
    assert.equal(withPrompt.steps.length, 0);
    assert.doesNotMatch(
      JSON.stringify(withPrompt),
      /追问提示|PRIVATE|private.invalid/,
    );
    await page.evaluate(() => document.getElementById("followup").remove());
    assert.deepEqual(await read(0), withPrompt);
    await mount(`
      <user-query><user-query-content><span class=cdk-visually-hidden>PRIVATE</span><div class=query-text><p class=query-text-line>测试来源</p></div></user-query-content></user-query>
      <model-response><message-content><div class="markdown markdown-main-panel">
        <p><span class="citation-20 citation-end-20">正文</span><response-element><link-block><a href="https://site.invalid/ordinary"><span class="citation-20">官网</span></a></link-block></response-element><source-footnote style="display:inline-block;width:8px;height:8px"><sup></sup></source-footnote><sources-carousel-inline><source-inline-chip><button aria-haspopup=dialog aria-expanded=true><span class=source-title>参考</span></button></source-inline-chip></sources-carousel-inline></p>
        <div class=elicitations-container>PRIVATE</div>
      </div></message-content><message-actions><copy-button><button aria-label=Copy>PRIVATE</button></copy-button></message-actions></model-response>
    `);
    // The site mounts the card after rendering the paragraph. Parsing a
    // literal div inside a string of paragraph HTML would close that p.
    await page.evaluate(() =>
      document
        .querySelector("source-inline-chip")
        .insertAdjacentHTML(
          "beforeend",
          '<div role=dialog class=hover-card-container><inline-source-card><div><a href="https://site.invalid/source?token=PRIVATE#:~:text=first"><span class=title>真实标题</span><span class=snippet>资料摘要</span><span class=path-text>来源网站</span></a></div></inline-source-card></div>',
        ),
    );
    assert.equal((await read(0)).text, "测试来源");
    const opened = await read(1);
    assert.equal(opened.status, "complete");
    assert.equal(opened.text, "正文官网参考");
    assert.equal(opened.steps[0].title, "引用来源");
    assert.doesNotMatch(JSON.stringify(opened), /PRIVATE/);
    assert.deepEqual(
      opened.links.map((l) => [l.kind, l.url]),
      [
        ["link", "https://site.invalid/ordinary"],
        ["citation", "https://site.invalid/source#:~:text=first"],
      ],
    );
    assert.equal(opened.links[1].title, "真实标题");
    assert.equal(opened.steps[0].results[0].snippet, "资料摘要");
    assert.equal(opened.steps[0].results[0].site, "来源网站");
    await page.evaluate(() =>
      document
        .querySelector("source-inline-chip button")
        .setAttribute("aria-expanded", "false"),
    );
    const closed = await read(1);
    assert.equal(closed.links[1].url, "");
    assert.doesNotMatch(JSON.stringify(closed), /真实标题|资料摘要|来源网站/);
    const saved = await page.evaluate(
      ([a, b]) => organicEvidence.merge(a, b),
      [opened, closed],
    );
    assert.deepEqual(saved.links, opened.links);
    assert.deepEqual(saved.steps, opened.steps);

    const combine = (previous, next) =>
      page.evaluate(([a, b]) => organicEvidence.merge(a, b), [previous, next]);
    const firstURL = "https://site.invalid/source#:~:text=first";
    const nextURL = "https://site.invalid/source#:~:text=R%26D";
    const otherURL = "https://site.invalid/source#:~:text=1%2B2%3D3&text=C%23";
    await page.evaluate(() => {
      document.querySelector("message-content p").append("追加内容");
    });
    const appended = await combine(saved, await read(1));
    assert.equal(appended.links[1].url, firstURL);
    assert.match(appended.links[1].anchorText, /追加内容/);
    assert.doesNotMatch(appended.gaps.join(), /未匹配/);
    // One chip, two successively displayed cards. Reopening either card
    // must not reorder results or invent multiple citations in the prose.
    const reveal = (url, title) =>
      page.evaluate(
        ([url, title]) => {
          const chip = document.querySelector("source-inline-chip");
          chip.querySelector("button").setAttribute("aria-expanded", "true");
          chip.querySelector("a").href = url;
          chip.querySelector(".title").textContent = title;
        },
        [url, title],
      );
    await reveal(nextURL, "第二个来源");
    const rotated = await combine(appended, await read(1));
    await reveal(firstURL, "真实标题");
    const reopened = await combine(rotated, await read(1));
    for (const snapshot of [rotated, reopened]) {
      assert.equal(snapshot.links.length, 2);
      assert.equal(snapshot.links[1].url, firstURL);
      assert.deepEqual(snapshot.links[1].targets, [
        { url: firstURL, title: "真实标题" },
        { url: nextURL, title: "第二个来源" },
      ]);
      assert.deepEqual(
        snapshot.steps[0].results.map((r) => [r.url, r.observedOrder]),
        [
          [firstURL, 1],
          [nextURL, 2],
        ],
      );
    }
    // A second occurrence with the same label is independent of the first.
    await page.evaluate((url) => {
      const chip = document.querySelector("source-inline-chip");
      const second = chip.cloneNode(true);
      chip.querySelector("button").setAttribute("aria-expanded", "false");
      second.querySelector("a").href = url;
      second.querySelector(".title").textContent = "另一处引用";
      const carousel = document.createElement("sources-carousel-inline");
      carousel.append(second);
      chip.closest("p").append(carousel);
    }, otherURL);
    const secondChip = await combine(reopened, await read(1));
    await page.evaluate(() => {
      document
        .querySelectorAll("source-inline-chip button")[1]
        .setAttribute("aria-expanded", "false");
    });
    const bothClosed = await read(1);
    const retained = await combine(secondChip, bothClosed);
    assert.deepEqual(retained.links[1].targets, reopened.links[1].targets);
    assert.equal(retained.links[2].url, otherURL);
    assert.equal(retained.links[2].targets, undefined);
    assert.deepEqual(
      retained.steps[0].results.map((r) => [r.url, r.observedOrder]),
      [
        [firstURL, 1],
        [nextURL, 2],
        [otherURL, 3],
      ],
    );
    const changedVersion = await combine(
      { ...retained, version: 1 },
      { ...bothClosed, version: 2 },
    );
    assert.equal(changedVersion.links[1].url, "");
    assert.deepEqual(changedVersion.steps, []);
    // Both markers already exist. Open the first marker with two cards,
    // then the second with a new text fragment of the first URL.
    await page.evaluate((url) => {
      const first = document.querySelector("source-inline-chip");
      first.querySelector("button").setAttribute("aria-expanded", "true");
      const card = first.querySelector("inline-source-card");
      const another = card.cloneNode(true);
      another.querySelector("a").href = url;
      another.querySelector(".title").textContent = "第二个来源";
      card.after(another);
    }, nextURL);
    const pair = await read(1);
    await page.evaluate(() => {
      const buttons = document.querySelectorAll("source-inline-chip button");
      buttons[0].setAttribute("aria-expanded", "false");
      buttons[1].setAttribute("aria-expanded", "true");
    });
    const observed = await combine(pair, await read(1));
    assert.deepEqual(observed.links[1].targets, reopened.links[1].targets);
    assert.equal(observed.links[2].url, otherURL);
    assert.deepEqual(
      observed.steps[0].results.map((r) => [r.url, r.observedOrder]),
      [
        [firstURL, 1],
        [nextURL, 2],
        [otherURL, 3],
      ],
    );
    await page.evaluate(() => {
      document
        .querySelectorAll("source-inline-chip button")[1]
        .setAttribute("aria-expanded", "false");
      document.querySelector("source-inline-chip").dataset.sourceId =
        "another-id";
    });
    const changedId = await combine(retained, await read(1));
    assert.equal(changedId.links[1].url, "");
    assert.equal(changedId.links[2].url, otherURL);
    await page.evaluate(() => {
      delete document.querySelector("source-inline-chip").dataset.sourceId;
      document.querySelector("message-content p > span").textContent = "改写";
    });
    const rewritten = await combine(retained, await read(1));
    assert.equal(rewritten.links[1].url, "");
    assert.equal(rewritten.links[2].url, "");

    // Gemini inserts chips while streaming. Equal site names and a new
    // occurrence at a previous index must not transfer the original URLs.
    await mount(
      `<style>source-inline-chip,sources-carousel-inline{display:inline-block}</style><model-response><message-content><div>答案<sources-carousel-inline><source-inline-chip id="original"><div class="source-inline-chip-container"><button class="multiple-button" aria-haspopup=dialog aria-expanded=false><span class=source-title>site.invalid</span><div>+ 1</div></button></div></source-inline-chip></sources-carousel-inline>尾句</div></message-content></model-response>`,
    );
    const chipState = (id, message) =>
      page.evaluate(
        ([id, message]) =>
          organicEvidence.geminiChipState(document.getElementById(id), message),
        [id, message],
      );
    const show = (id, urls, busy = false) =>
      page.evaluate(
        ([id, urls, busy]) => {
          const chip = document.getElementById(id);
          chip.querySelector("button").setAttribute("aria-expanded", "true");
          chip.querySelector("[role=dialog]")?.remove();
          const card = document.createElement("div");
          card.className = "hover-card-container";
          card.setAttribute("role", "dialog");
          card.setAttribute("aria-busy", String(busy));
          card.innerHTML = urls
            .map(
              (url, i) =>
                '<inline-source-card><a href="' +
                url +
                '"><span class=title>' +
                id +
                i +
                "</span></a></inline-source-card>",
            )
            .join("");
          chip.append(card);
        },
        [id, urls, busy],
      );
    const unopened = await read(0);
    assert.doesNotMatch(unopened.gaps.join(), /缺少部分链接/);
    assert.deepEqual(await chipState("original", unopened), {
      expanded: false,
      ready: false,
      urls: [],
      expected: 2,
      saved: 0,
    });
    await show("original", [firstURL]);
    const partial = await combine(unopened, await read(0));
    assert.ok(partial.gaps.includes("1 处引文缺少部分链接"));
    assert.doesNotMatch(partial.gaps.join(), /未匹配/);
    assert.deepEqual(await chipState("original", partial), {
      expanded: true,
      ready: false,
      urls: [firstURL],
      expected: 2,
      saved: 1,
    });
    await show("original", [firstURL, nextURL], true);
    assert.equal((await chipState("original", partial)).ready, false);
    await page.evaluate(() =>
      document.querySelector("[role=dialog]").removeAttribute("aria-busy"),
    );
    const completePair = await combine(partial, await read(0));
    assert.doesNotMatch(completePair.gaps.join(), /缺少部分链接|未匹配/);
    assert.deepEqual(await chipState("original", completePair), {
      expanded: true,
      ready: true,
      urls: [firstURL, nextURL],
      expected: 2,
      saved: 2,
    });
    await page.evaluate(() => {
      const original = document.getElementById("original");
      original.querySelector("button").setAttribute("aria-expanded", "false");
      const earlier = original.cloneNode(true);
      earlier.id = "earlier";
      earlier.querySelector("[role=dialog]").remove();
      original.before(earlier);
    });
    const inserted = await combine(completePair, await read(0));
    assert.equal((await chipState("earlier", inserted)).saved, 0);
    assert.equal((await chipState("original", inserted)).saved, 2);
    assert.equal(inserted.links[0].url, "");
    assert.equal(inserted.links[0].targets, undefined);
    assert.deepEqual(inserted.links[1].targets, completePair.links[0].targets);
    assert.equal(
      inserted.links[1].position,
      inserted.text.lastIndexOf("site.invalid"),
    );
    await show("earlier", [otherURL, nextURL]);
    const filled = await combine(inserted, await read(0));
    assert.deepEqual(
      filled.links[0].targets.map((t) => t.url),
      [otherURL, nextURL],
    );
    assert.deepEqual(
      filled.links[1].targets.map((t) => t.url),
      [firstURL, nextURL],
    );
    assert.equal(filled.links[1].targets[1].title, "original1");
    assert.equal(filled.links[0].targets[1].title, "earlier1");
    assert.equal((await chipState("earlier", filled)).saved, 2);
    assert.equal((await chipState("original", filled)).saved, 2);
    assert.deepEqual(
      filled.steps[0].results.map((r) => r.url),
      [firstURL, nextURL, otherURL],
    );
    await page.evaluate(() => {
      document
        .querySelector("#earlier button")
        .setAttribute("aria-expanded", "false");
      for (const chip of document.querySelectorAll("source-inline-chip"))
        chip.replaceWith(chip.cloneNode(true));
    });
    const ambiguous = await combine(filled, await read(0));
    assert.deepEqual(
      ambiguous.links.map((l) => l.url),
      ["", ""],
    );
    await page.evaluate(() => document.getElementById("earlier").remove());
    const remounted = await combine(completePair, await read(0));
    assert.equal((await chipState("original", remounted)).saved, 2);
    assert.deepEqual(remounted.links[0].targets, completePair.links[0].targets);
  }
  await page.close();
  console.log(
    site +
      " passive rows, visible reasoning, controls, sources and citation isolation passed",
  );
}
