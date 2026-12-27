// Exercise the actual side panel and downloads. The organic service is mocked
// in an isolated Chromium profile; no account, chat history or site is needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

const at = Date.UTC(2026, 11, 22);
const fixtures = {
  doubao: {
    name: "豆包",
    url: "https://www.doubao.com/chat/123",
    stream: true,
  },
  deepseek: {
    name: "DeepSeek",
    url: "https://chat.deepseek.com/a/chat/s/test-1",
    stream: true,
  },
  chatgpt: {
    name: "ChatGPT",
    url: "https://chatgpt.com/c/a0b1-2345",
    stream: false,
  },
  gemini: {
    name: "Gemini",
    url: "https://gemini.google.com/u/2/app/a0b12345",
    stream: false,
  },
};
const node = (tag, children, ref) => ({ tag, children, ref });
const url =
  "https://example.org/reference?token=PRIVATE_CANARY&PHPSESSID=PRIVATE_CANARY";
const longSource =
  "http://example.net/report#:~:text=R%26D&text=" +
  encodeURIComponent("原页定位".repeat(70)) +
  "&text=C%23";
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
    { url: longSource, title: "资料乙", displayRank: 2 },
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
const longThought = "PREVIOUS_CANARY" + "阅读原文🌱".repeat(220);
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
  steps: [{ ...thought, text: longThought, tree: node("div", [longThought]) }],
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
        { url: longSource, title: "甲乙" },
        { url: "https://example.edu/", title: "乙丙" },
      ],
    },
  ],
  steps: [
    thought,
    { ...search, id: "search-thought-7", queries: ["NESTED_CANARY"] },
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

// Reuse the same tab ID to model navigation in the time between Chrome
// committing a new document and delivering onUpdated to the side panel.
async function checkSiteSwitch(page) {
  await page.evaluate(() => {
    const target = { id: 102, url: "https://www.doubao.com/chat/123" };
    const settings = {
      doubao: { enabled: true, thought: true },
      deepseek: { enabled: false, thought: false },
      chatgpt: { enabled: false, thought: false },
      gemini: { enabled: false, thought: false },
    };
    const changes = [];
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.tabs.query = async () => [{ ...target }];
    chrome.tabs.sendMessage = async () => {
      const site = organicSites.fromURL(target.url);
      return site
        ? {
            ok: true,
            rows: 2,
            site: site.id,
            path: new URL(target.url).pathname,
          }
        : { ok: false, code: "other" };
    };
    chrome.runtime.sendMessage = async (m) => {
      if (m.type === "organic.status")
        return {
          ok: true,
          site: m.site,
          preferences: settings[m.site] || settings.doubao,
        };
      if (m.type === "organic.configure") {
        changes.push(m.site);
        settings[m.site] = { enabled: m.enabled, thought: m.thought };
        return { ok: true, preferences: settings[m.site] };
      }
      return send(m);
    };
    window.switchTest = { target, changes, settings };
    document.getElementById("goOrganic").click();
  });
  const wait = (name, state) =>
    page.waitForFunction(
      ([name, state]) =>
        document.querySelector("#organicHeading").textContent.includes(name) &&
        document.querySelector("#organicState").textContent === state,
      [name, state],
    );
  await wait("豆包", "等待发送");
  assert.ok(await page.isChecked("#organicThought"));
  const expected = [];
  for (const site of ["deepseek", "chatgpt", "gemini"]) {
    const { name, url } = fixtures[site];
    await page.evaluate((url) => {
      window.switchTest.target.url = url;
      document.getElementById("organicStart").click();
    }, url);
    await wait(name, "已连接");
    assert.deepEqual(
      await page.evaluate(() => window.switchTest.changes),
      expected,
    );
    assert.equal(await page.isChecked("#organicStart"), false);
    assert.equal(await page.isChecked("#organicThought"), false);
    await page.click("#organicStart");
    await wait(name, "等待发送");
    expected.push(site);
  }
  const { changes, settings } = await page.evaluate(() => window.switchTest);
  assert.deepEqual(changes, expected);
  for (const site of expected)
    assert.deepEqual(settings[site], { enabled: true, thought: false });
  assert.deepEqual(settings.doubao, { enabled: true, thought: true });
  await page.evaluate(() => {
    window.switchTest.target.url = "https://chat.deepseek.com.example.org/";
    document.getElementById("goOrganic").click();
  });
  await wait("网页随聊", "未打开对话页");
  assert.equal(await page.isVisible("#organicPreferences"), false);
  assert.ok(await page.isVisible("#organicOpen"));
  assert.ok(await page.isVisible("#organicOpenDeepSeek"));
  assert.ok(await page.isVisible("#organicOpenChatGPT"));
  assert.ok(await page.isVisible("#organicOpenGemini"));
}

async function download(page, name, site = "doubao") {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page
      .locator(".org-export")
      .getByRole("button", { name, exact: true })
      .click(),
  ]);
  const ext = { Excel: "xlsx", Markdown: "md", JSON: "json" }[name];
  assert.equal(file.suggestedFilename(), site + "-" + at + "." + ext);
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
    platform, url, stream = argv[2], argv[3], argv[4] == 'true'
    for data in xml:
        assert '平台' in data and platform in data
        assert 'CANARY' not in data and 'thought.example' not in data
        sheet = ET.fromstring(data)
        assert sheet.find('.//{*}f') is None
        rows = sheet.findall('.//{*}row')
        assert ''.join(rows[0][-2].itertext()) == "平台"
        for row in rows[1:]:
            assert ''.join(row[-2].itertext()) == platform
            assert '/' in ''.join(row[-1].itertext())
    assert url in xml[0]
    assert '第一稿中断' not in xml[0] and '2/' in xml[0]
    assert '普通链接' in xml[1] and '引用' in xml[1]
    assert xml[2].count('A 价格') == (2 if stream else 1)
    assert ('同源流' in xml[2]) == stream
    assert '资料 2/3' in xml[3]
`,
      filepath,
      fixtures[site].name,
      fixtures[site].url,
      String(fixtures[site].stream),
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
    const fixtureData = { data: record, fixtures };
    await ctx.addInitScript(({ data, fixtures }) => {
      if (location.protocol !== "chrome-extension:") return;
      const records = new Map();
      for (const [site, { name, url, stream }] of Object.entries(fixtures)) {
        if (site === "doubao") continue; // untagged legacy record
        const record = {
          ...structuredClone(data),
          site,
          id: site,
          title: name + " 问答",
          path: new URL(url).pathname,
        };
        if (!stream)
          for (const m of record.messages)
            m.steps = m.steps.filter((s) => s.provenance !== "同源流");
        records.set(site, record);
      }
      const ds = records.get("deepseek");
      let exists = true;
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async (m) => {
        if (m.type === "organic.list") {
          const item = records.get(m.site) || data;
          const found =
            (item !== data || exists) &&
            (!m.site || m.site === (item.site || "doubao")) &&
            (!m.query || item.title.includes(m.query)) &&
            (!m.from || m.from <= item.savedAt);
          const { messages, ...info } = item;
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
        if (m.type === "organic.get" && records.has(m.id))
          return { ok: true, record: records.get(m.id) };
        if (m.type === "organic.get" && m.id === "cross-site")
          return { ok: true, record: { ...ds, path: "/chat/123" } };
        if (m.type === "organic.get" && m.id === "invalid")
          return {
            ok: true,
            record: { ...ds, path: "//example.org/a/chat/s/test-1" },
          };
        if (m.type === "organic.get" && m.id === "foreign")
          return {
            ok: true,
            record: { ...records.get("chatgpt"), path: "/app/123" },
          };
        if (m.type === "organic.get" && m.id === "invalid-prefix")
          return {
            ok: true,
            record: { ...records.get("gemini"), path: "/u/private/app/123" },
          };
        if (m.type === "organic.get") return { ok: true, record: data };
        if (m.type === "organic.eraseThought") {
          data.thought = false;
          for (const row of data.messages)
            row.steps = row.steps.filter((s) => !organicSites.thoughtOnly(s));
          return { ok: true };
        }
        if (m.type === "organic.delete") {
          exists = false;
          return { ok: true };
        }
        return send(m);
      };
    }, fixtureData);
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
    assert.match(await panel.locator(".org-entry small").innerText(), /豆包/);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    const siteFilter = panel.getByLabel("按随聊站点筛选");
    assert.deepEqual(await siteFilter.locator("option").allTextContents(), [
      "全部站点",
      "豆包",
      "DeepSeek",
      "ChatGPT",
      "Gemini",
    ]);
    await siteFilter.selectOption("deepseek");
    await panel
      .locator(".org-entry small")
      .filter({ hasText: /DeepSeek/ })
      .waitFor();
    const confirmation = page.waitForEvent("dialog");
    const cancelClear = click("清空随聊库");
    const dialog = await confirmation;
    const message = dialog.message();
    await dialog.dismiss();
    await cancelClear;
    assert.match(message, /所有站点.+筛选范围之外/);
    await siteFilter.selectOption("doubao");
    await panel
      .locator(".org-entry small")
      .filter({ hasText: /豆包/ })
      .waitFor();
    const query = panel.getByRole("searchbox");
    await query.fill("不存在");
    await panel.getByText(/没有匹配的记录/).waitFor();
    await query.fill("比较");
    await panel.locator(".org-entry").click();
    await panel.getByText("资料缺失 1 篇").waitFor();
    assert.equal(
      await panel.getByText("在豆包打开原对话 ↗").getAttribute("href"),
      "https://www.doubao.com/chat/123",
    );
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
    assert.equal(await panel.locator(".org-step[open]").count(), 4);
    assert.match(await panel.innerText(), /资料 2\/3，缺 1/);
    assert.match(await panel.innerText(), /THOUGHT_CANARY/);
    assert.match(await panel.innerText(), /页面思考 · 原页 · 14 字符/);
    for (const section of [".org-step", ".sources"]) {
      const view = panel.locator(section + " .org-address").first();
      await view.locator("summary").click();
      assert.equal(await view.locator("code").textContent(), longSource);
      assert.equal(
        await view.evaluate((el) => el.previousElementSibling.href),
        longSource,
      );
      const parts = await view.locator("code span").allTextContents();
      assert.equal(parts.join(""), longSource);
      assert.ok(parts.length > 6 && parts.every((part) => part.length <= 400));
      assert.equal(
        await view.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        true,
      );
    }
    const version = panel.getByLabel("第 1 轮回答版本");
    await version.selectOption("old");
    assert.match(await panel.innerText(), /第一稿中断/);
    const longBody = panel.locator(".org-step .prose");
    assert.equal(await longBody.textContent(), longThought);
    assert.ok((await longBody.locator("span").count()) >= 3);
    assert.doesNotMatch(await panel.innerText(), /资料缺失 1 篇/);
    await version.selectOption("new");
    await panel.locator(".org-export summary").click();
    const json = await download(page, "JSON");
    assert.doesNotMatch(json, /CANARY|thought.example|javascript:|第一稿中断/);
    const out = JSON.parse(json);
    assert.equal(out.schemaVersion, 1);
    assert.equal(out.platform, "豆包");
    assert.equal(out.site, "doubao");
    assert.equal(out.messages.length, 2);
    assert.equal(out.messages[1].links[0].position, 3);
    assert.equal(out.messages[1].links[2].kind, "link");
    assert.equal(out.messages[1].links[4].targets.length, 2);
    assert.equal(out.messages[1].links[4].targets[0].url, longSource);
    assert.equal(out.messages[1].steps[0].results[1].url, longSource);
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
    assert.match(all, /NESTED_CANARY/);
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
    // The shared library and exports must follow the saved record, even
    // with the original website closed and only the local reader open.
    const original = panel.getByRole("link", { name: /打开原对话/ });
    for (const site of ["deepseek", "chatgpt", "gemini"]) {
      const { name, url, stream } = fixtures[site];
      await query.fill(name);
      await siteFilter.selectOption(site);
      await panel
        .locator(".org-entry small")
        .filter({ hasText: name })
        .waitFor();
      await panel.locator(".org-entry").click();
      assert.equal(await original.getAttribute("href"), url);
      assert.ok((await original.innerText()).includes(name));
      assert.ok((await panel.innerText()).includes(name + " · 已完成"));
      await click("过程视图");
      assert.match(await panel.innerText(), /THOUGHT_CANARY/);
      await panel.locator(".org-export summary").click();
      const exported = JSON.parse(await download(page, "JSON", site));
      assert.equal(exported.site, site);
      assert.equal(exported.platform, name);
      assert.equal(exported.path, new URL(url).pathname);
      assert.doesNotMatch(
        JSON.stringify(exported),
        /CANARY|thought.example|javascript:/,
      );
      const md = await download(page, "Markdown", site);
      assert.ok(md.startsWith("# " + name + "随聊"));
      assert.ok(md.includes(url));
      assert.equal(md.includes("同源流"), stream);
      assert.doesNotMatch(md, /CANARY|thought.example|javascript:|doubao/);
      await download(page, "Excel", site);
      await click("← 随聊库");
    }
    for (const id of ["cross-site", "invalid", "foreign", "invalid-prefix"]) {
      await page.evaluate((id) => window.organicReader.open(id), id);
      assert.equal(await original.count(), 0);
    }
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
    await checkSiteSwitch(page);
    assert.equal(requests, 0);
    assert.deepEqual(errors, []);
    console.log(
      "Passed four-site controls and replay, source jumps, disclosure, private exports, layout and deletion.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
