// Exercise the actual side panel and downloads. The organic service is mocked
// in an isolated Chromium profile; no account, chat history or site is needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

const at = Date.UTC(2026, 11, 22);
const node = (tag, children, ref) => ({ tag, children, ref });
const url = "https://example.org/reference?token=PRIVATE_CANARY";
const search = {
  id: "search-1",
  kind: "search",
  title: "搜索 2 个关键词，参考 3 篇资料",
  expectedQueries: 2,
  expectedResults: 3,
  queries: ["A 价格", "B 价格"],
  provenance: "原页",
  observedAt: at,
  results: [
    { url, title: "页面资料", displayRank: 1 },
    { url: "https://example.net/", title: "资料乙", displayRank: 2 },
  ],
};
const thought = {
  id: "thought-1",
  kind: "thought",
  title: "页面思考",
  observedAt: at,
  provenance: "原页",
  text: "THOUGHT_CANARY",
  links: [
    { kind: "link", title: "思考出处", url: "https://thought.example.org/" },
  ],
};
const question = {
  id: "q",
  role: "user",
  turnId: "t",
  index: 0,
  text: "比较 A 和 B",
  at,
  links: [],
  steps: [],
};
const previous = {
  id: "old",
  role: "assistant",
  turnId: "t",
  parentId: "q",
  index: 1,
  at,
  version: 1,
  status: "stopped",
  text: "第一稿中断",
  links: [],
  steps: [{ ...thought, text: "PREVIOUS_CANARY" }],
};
const citation = {
  url,
  kind: "citation",
  label: "[1]",
  title: "资料甲",
  position: 3,
};
const current = {
  id: "new",
  role: "assistant",
  turnId: "t",
  parentId: "q",
  index: 2,
  at,
  version: 2,
  status: "complete",
  text:
    "😀A[1]\nB[1] 普通链接 [2] [3]\n" +
    "代码\n".repeat(300) +
    "x".repeat(34000),
  tree: node("div", [
    node("table", [
      node("tr", [
        node("td", ["😀A", node("sup", ["[1]"], 0)]),
        node("td", ["B", node("sup", ["[1]"], 1)]),
        ...Array.from({ length: 8 }, () => node("td", ["横向列表"])),
      ]),
    ]),
    node("span", ["普通链接"], 2),
    node("sup", ["[2]"], 3),
    node("sup", ["[3]"], 4),
    node("pre", [
      {
        tag: "code",
        lang: "js",
        children: ["const code = 5;\n\n" + "y".repeat(900)],
      },
    ]),
    node("script", ["<img src='https://example.org/evil'>"]),
  ]),
  links: [
    citation,
    { ...citation, position: 8 },
    { url, kind: "link", label: "普通链接", position: 12 },
    { kind: "citation", url: "javascript:alert(1)", label: "[2]" },
    {
      kind: "citation",
      url: "https://example.net/",
      label: "[3]",
      targets: [
        { url: "https://example.net/", title: "甲乙" },
        { url: "https://example.edu/", title: "乙丙" },
      ],
    },
  ],
  steps: [
    thought,
    search,
    {
      ...search,
      id: "search-2",
      provenance: "同源流",
      title: "",
      expectedQueries: null,
      expectedResults: null,
      queries: ["A 价格"],
      results: [{ url, title: "流资料", observedOrder: 1 }],
    },
  ],
  gaps: ["资料缺失 1 篇"],
};
const record = {
  id: "reader-test",
  title: question.text,
  savedAt: at,
  mode: "live",
  path: "/chat/123",
  thought: true,
  gaps: ["从中途开始"],
  messages: [question, previous, current],
};

async function download(page, name) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page
      .locator(".org-export")
      .getByRole("button", { name, exact: true })
      .click(),
  ]);
  const filepath = await file.path();
  if (name === "Excel") {
    execFileSync("python3", [
      "-c",
      `
from sys import argv
from zipfile import ZipFile
from xml.etree import ElementTree as ET
with ZipFile(argv[1]) as archive:
    xml = [archive.read('xl/worksheets/sheet%d.xml'%i).decode() for i in range(1,5)]
    for data in xml:
        assert 'CANARY' not in data and 'thought.example' not in data
        assert ET.fromstring(data).find('.//{*}f') is None
    assert '第一稿中断' not in xml[0] and '2/' in xml[0]
    assert '普通链接' in xml[1] and '引用' in xml[1]
    assert xml[2].count('A 价格') == 2 and '同源流' in xml[2]
    assert '资料 2/3' in xml[3]
`,
      filepath,
    ]);
    return;
  }
  return fs.readFileSync(filepath, "utf8");
}

(async () => {
  const dir = path.resolve(__dirname, "../extension");
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    offline: true,
    acceptDownloads: true,
    viewport: { width: 310, height: 680 },
    colorScheme: "dark",
    args: [
      "--disable-extensions-except=" + dir,
      "--load-extension=" + dir,
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  try {
    let requests = 0;
    await ctx.route(/^https?:/, (route) => {
      requests++;
      return route.abort();
    });
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(7000);
    await ctx.addInitScript((data) => {
      if (location.protocol !== "chrome-extension:") return;
      let exists = true;
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async (m) => {
        if (m.type === "organic.list") {
          const found =
            exists &&
            (!m.query || data.title.includes(m.query)) &&
            (!m.from || m.from <= data.savedAt);
          const { messages, ...info } = data;
          return {
            ok: true,
            items: found ? [{ ...info, count: messages.length }] : [],
            total: found ? 1 : 0,
          };
        }
        if (m.type === "organic.get" && m.id === "long") {
          const messages = [];
          for (let i = 1; i <= 100; i++) {
            const turnId = "t" + i;
            const step = {
              id: "search",
              kind: "search",
              provenance: "原页",
              expectedResults: 10,
              results: Array.from({ length: 10 }, (_, j) => ({
                title: "结果 " + i + "-" + (j + 1),
                displayRank: j + 1,
                url: "https://example.org/" + i + "/" + j,
              })),
            };
            messages.push(
              { id: "q" + i, role: "user", text: "问题 " + i, turnId },
              {
                id: "a" + i,
                role: "assistant",
                version: 1,
                text: "回答 " + i,
                turnId,
                steps: [step],
              },
            );
          }
          return { ok: true, record: { ...data, id: m.id, messages } };
        }
        if (m.type === "organic.get") return { ok: true, record: data };
        if (m.type === "organic.eraseThought") {
          data.thought = false;
          for (const row of data.messages)
            row.steps = row.steps.filter((s) => s.kind !== "thought");
          return { ok: true };
        }
        if (m.type === "organic.delete") {
          exists = false;
          return { ok: true };
        }
        return send(m);
      };
    }, record);
    await page.goto(new URL("sidepanel.html", worker.url()).href);
    await page.click("#goOrganic");
    const panel = page.locator(".organic-reader");
    const click = (name) =>
      panel.getByRole("button", { name, exact: true }).click();
    await panel.getByText("按保存日期筛选").click();
    await panel.getByLabel("从", { exact: true }).fill("2040-01-01");
    await panel.getByText(/没有匹配的记录/).waitFor();
    await panel.getByLabel("从", { exact: true }).fill("");
    await panel.locator(".org-entry").waitFor();
    const query = panel.getByRole("searchbox");
    await query.fill("不存在");
    await panel.getByText(/没有匹配的记录/).waitFor();
    await query.fill("比较");
    await panel.locator(".org-entry").click();
    await panel.getByText("资料缺失 1 篇").waitFor();
    assert.equal(await panel.locator("script,img,iframe").count(), 0);
    assert.equal(await panel.locator("a[href^=javascript]").count(), 0);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    assert.equal(await panel.locator("article .ref").count(), 4);
    await panel.locator(".ref").first().click();
    const active = panel.locator(".sources .org-target");
    assert.equal(await active.count(), 1);
    assert.equal(await active.locator("button").count(), 2);
    await active.getByRole("button", { name: "返回原文 2" }).click();
    assert(
      await panel
        .locator(".ref")
        .nth(1)
        .evaluate((el) => document.activeElement === el),
    );
    await panel.locator(".ref").last().click();
    assert.equal(await active.count(), 2);
    await click("过程视图");
    assert.equal(await panel.locator(".org-step[open]").count(), 3);
    assert.match(await panel.innerText(), /资料 2\/3，缺 1/);
    assert.match(await panel.innerText(), /THOUGHT_CANARY/);
    const version = panel.getByLabel("第 1 轮回答版本");
    await version.selectOption("old");
    assert.match(await panel.innerText(), /第一稿中断/);
    assert.doesNotMatch(await panel.innerText(), /资料缺失 1 篇/);
    await version.selectOption("new");
    await panel.locator(".org-export summary").click();
    const json = await download(page, "JSON");
    assert.doesNotMatch(json, /CANARY|thought.example|javascript:|第一稿中断/);
    const out = JSON.parse(json);
    assert.equal(out.schemaVersion, 1);
    assert.equal(out.messages.length, 2);
    assert.equal(out.messages[1].links[0].position, 3);
    assert.equal(out.messages[1].links[2].kind, "link");
    assert.equal(out.messages[1].links[4].targets.length, 2);
    assert.deepEqual(
      out.messages[1].steps.map((s) => s.queries[0]),
      ["A 价格", "A 价格"],
    );
    const md = await download(page, "Markdown");
    assert.doesNotMatch(
      md,
      /CANARY|thought.example|javascript:|第一稿中断|(?<!\\)<img/,
    );
    assert.match(md, /\[\^1\]: 引用/);
    assert.match(md, /const code = 5;\n\n/);
    await download(page, "Excel");
    await panel.getByLabel("导出版本范围").selectOption("all");
    await panel.getByLabel("包含可见思考及相关链接").check();
    const all = await download(page, "JSON");
    assert.match(all, /PREVIOUS_CANARY/);
    assert.match(all, /THOUGHT_CANARY/);
    assert.doesNotMatch(all, /PRIVATE_CANARY/);
    await page.setViewportSize({ width: 1100, height: 780 });
    await page.emulateMedia({ colorScheme: "light" });
    const scroll = await page.evaluate(() => {
      window.scrollTo(0, 250);
      return window.scrollY;
    });
    await page.evaluate(() =>
      window.organicReader.refresh({ id: "reader-test" }),
    );
    assert.equal(await page.evaluate(() => window.scrollY), scroll);
    const largeView = ctx.waitForEvent("page");
    await click("大屏阅读 ↗");
    const large = await largeView;
    await large
      .locator(".organic-reader .ref")
      .first()
      .waitFor({ timeout: 6000 });
    assert.equal(await large.locator("#organicControl").isVisible(), false);
    assert(!large.url().includes("reader-test"));
    await large.close();
    page.on("dialog", (d) => d.accept());
    await click("删除已存思考");
    await panel.getByText("删除已存思考").waitFor({ state: "detached" });
    assert.doesNotMatch(await panel.textContent(), /CANARY|thought.example/);
    await click("删除整段随聊");
    await panel.getByText(/没有匹配的记录/).waitFor();
    await page.evaluate(() => window.organicReader.open("long"));
    assert.equal(await panel.locator(".org-step").count(), 100);
    assert.equal(await panel.locator(".evidence").count(), 0);
    const group = panel.locator(".org-step").last();
    await group.locator("summary").click();
    await group.getByText(/结果 100-10/).waitFor();
    assert.equal(await panel.locator(".evidence").count(), 10);
    await click("过程视图");
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".organic-reader .evidence").length === 1000,
    );
    assert.equal(requests, 0);
    assert.deepEqual(errors, []);
    console.log(
      "Passed organic version replay, source jumps, disclosure, private exports, layout and deletion.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
