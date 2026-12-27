// Load only local records, without connecting to any platform.
const { chromium } = require("playwright");
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const origin = "https://www.doubao.com";
const pathA = "/chat/local_42",
  pathB = "/chat/12000887665443";
const citation = "https://example.org/source",
  result = "https://example.org/search",
  extra = "https://example.org/more";
const code = "line 1\n\n\n\nline 2";
const turns = [
  {
    role: "assistant",
    text: "中文回答",
    tree: {
      tag: "div",
      children: [
        {
          tag: "p",
          children: ["中文回答", { tag: "sup", ref: 0, children: ["1"] }],
        },
        { tag: "div", children: ["\n\n\n"] },
        { tag: "pre", children: [{ tag: "code", children: [code] }] },
      ],
    },
    links: [
      {
        url: citation + "?did=private",
        citation: true,
        label: "出处甲",
        title: "标题甲",
      },
    ],
  },
];
function event(at, path, q, urls = [], results = []) {
  return { at, path, queries: [q], urls, results };
}
function record(at, page, evidence, taskId = "job", session = "session2") {
  return {
    at,
    taskId,
    session,
    page: origin + page,
    platform: "豆包",
    evidence,
    turns,
  };
}
const records = {
  "capture:repeated": {
    ...record(
      4,
      pathB,
      [
        event(3, pathB, "分片搜索", [
          "http://www.webo",
          "https://example.org/",
        ]),
      ],
      "repeated",
    ),
    turns: [
      {
        role: "assistant",
        text: "参考",
        tree: {
          tag: "p",
          children: [0, 1, 2, 3, 4].map((ref) => ({
            tag: "span",
            ref,
            children: ["正文"],
          })),
        },
        links: [
          { url: citation + "?utm_source=abc" },
          { url: "https://example.org/a.pdf%EF%BC%9BDB4403/T" },
          { url: citation, citation: true, title: "引用甲" },
          { url: "javascript:alert(1)" },
          { url: "https://example.org/a.pdf?q=文；档" },
        ],
      },
    ],
  },
  "capture:early": record(
    10,
    pathA,
    [
      event(7, pathA, "最初搜索", [
        citation + "?iid=private",
        result + "?did=private",
        extra + "?iid=private",
      ]),
    ],
    "job",
    "session1",
  ),
  "capture:final": record(20, pathB, [
    event(
      18,
      pathB,
      "补充搜索",
      [extra + "?device_id=private", citation],
      [
        {
          url: result + "?flow_extra=private",
          title: "结果卡片",
          snippet: "卡片摘要",
        },
      ],
    ),
    event(21, pathB, "越界搜索"),
  ]),
  "capture:next": record(30, pathB, [event(23, pathB, "之后搜索")]),
  "capture:foreign": record(12, pathB, [event(11, pathB, "其他任务")], "other"),
  "capture:platform": {
    ...record(13, pathB, [event(12, pathB, "其他平台")]),
    platform: "DeepSeek",
    page: "https://chat.deepseek.com/a/chat/s/123",
  },
  "capture:manual": record(
    40,
    pathB,
    [event(37, pathB, "手动记录"), event(38, pathA, "其他路径")],
    null,
  ),
  "capture:manual-before": record(
    27,
    pathB,
    [event(26, pathB, "更早记录")],
    null,
  ),
  "capture:manual-other": record(
    28,
    pathB,
    [event(27, pathB, "其他会话")],
    null,
    "session3",
  ),
};
(async () => {
  const dir = path.resolve(__dirname, "../extension");
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    args: [
      "--disable-extensions-except=" + dir,
      "--load-extension=" + dir,
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  try {
    await ctx.route(/^https?:/, (r) => r.abort());
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    await worker.evaluate((data) => chrome.storage.local.set(data), records);
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(new URL("sidepanel.html", worker.url()).href);
    await page.click("#goLibrary");
    await page.click("#timeline summary");
    await page.selectOption("#history", "capture:final");
    assert.equal(await page.locator("#versions option").count(), 3);
    const shown = await page.locator("section").textContent();
    const pending = page.waitForEvent("download");
    await page.click("#markdown");
    const md = fs.readFileSync(await (await pending).path(), "utf8");
    for (const text of [shown, md]) {
      for (const value of [
        "最初搜索",
        "补充搜索",
        "出处甲",
        "标题甲",
        "结果卡片",
        citation,
        result,
        extra,
      ]) {
        assert.equal(text.split(value).length - 1, 1, value);
      }
      assert.equal(text.split("候选链接").length - 1, 1);
      assert.doesNotMatch(
        text,
        /private|越界搜索|之后搜索|其他任务|其他平台|手动记录/,
      );
    }
    assert.ok(md.includes(code));
    assert.doesNotMatch(md.replace(code, ""), /\n{3}/);
    await page.selectOption("#versions", "capture:early");
    assert.doesNotMatch(
      await page.locator("section").textContent(),
      /补充搜索/,
    );
    await page.click("#goLibrary");
    await page.selectOption("#history", "capture:manual");
    const manual = await page.locator("section").textContent();
    assert.match(manual, /更早记录/);
    assert.match(manual, /手动记录/);
    assert.doesNotMatch(manual, /其他路径|其他会话|补充搜索|之后搜索/);
    await page.click("#goLibrary");
    await page.selectOption("#history", "capture:repeated");
    const repeated = await page.locator("section").textContent();
    assert.match(repeated, /引用与链接 · 3/);
    assert.match(repeated, /1\. 引用 · 引用甲/);
    assert.doesNotMatch(repeated, /javascript:|utm_|DB4403|候选链接/);
    assert.deepEqual(await page.locator("section sup").allTextContents(), [
      "〔1〕",
      "〔2〕",
      "〔1〕",
      "〔3〕",
    ]);
    const links = await page
      .locator("section details a")
      .evaluateAll((anchors) => anchors.map((a) => [a.href, a.target, a.rel]));
    assert.deepEqual(
      links,
      [
        citation,
        "https://example.org/a.pdf",
        new URL("https://example.org/a.pdf?q=文；档").href,
      ].map((href) => [href, "_blank", "noopener noreferrer"]),
    );
    const [dedupMd] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#markdown"),
    ]);
    const text = fs.readFileSync(await dedupMd.path(), "utf8");
    assert.match(text, /正文 \[1\]正文 \[2\]正文 \[1\]正文正文 \[3\]/);
    assert.doesNotMatch(text, /javascript:|utm_|DB4403|候选链接/);
    await page.click("#back");
    const [json] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#download"),
    ]);
    const dump = JSON.parse(fs.readFileSync(await json.path(), "utf8"));
    const turn = dump.find((r) => r.taskId === "repeated").turns[0];
    assert.deepEqual(
      turn.tree.children.map((n) => n.ref),
      [0, 1, 0, undefined, 2],
    );
    assert.equal(turn.links.length, 3);
    const stored = await worker.evaluate(() =>
      chrome.storage.local.get("capture:repeated"),
    );
    assert.equal(stored["capture:repeated"].turns[0].links.length, 5);
    console.log(
      "Passed local evidence replay and Markdown across tasks, sessions, routes, timestamps and references.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
