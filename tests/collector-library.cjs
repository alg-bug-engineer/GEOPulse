// Real unpacked extension in an ephemeral browser. No site is contacted.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const dir = path.resolve(__dirname, "../extension");
const sites = ["豆包", "DeepSeek", "腾讯元宝", "Kimi"];
const hosts = [
  "www.doubao.com",
  "chat.deepseek.com",
  "yuanbao.tencent.com",
  "www.kimi.com",
];
const question = "交通工程中如何定义排队溢出？请附两个来源。";
const answer =
  "下游路段排队长度超过其可用的蓄车空间，排队向上游延伸并影响上游路口正常通行。";
const node = (tag, ...children) => ({ tag, children });
const tree = node(
  "div",
  node("h2", "排队溢出的判别"),
  node("p", answer, { tag: "span", children: ["1"], ref: 0 }),
  node("p", "判断时应结合路段条件与持续时间。", {
    tag: "span",
    children: [""],
    ref: 1,
  }),
  node("blockquote", "示例 · 排队尾部越过上游停止线。"),
  node(
    "table",
    node(
      "thead",
      node(
        "tr",
        ...["观测项", "上游进口道", "下游出口道", "交叉口间距"].map((v) =>
          node("th", v),
        ),
      ),
    ),
    node(
      "tbody",
      node(
        "tr",
        ...["示例记录", "通行受阻", "排队饱和", "180 米"].map((v) =>
          node("td", v),
        ),
      ),
    ),
  ),
  node(
    "pre",
    node(
      "code",
      "const sample = '仅供排版测试';\n  sample.repeat(12);\n" +
        "x".repeat(160),
    ),
  ),
);
const at = new Date("2026-12-26T01:25:40Z").getTime();
function record(i, offset = 0) {
  return {
    taskId: "task-" + i,
    batchId: "test-batch",
    batchAt: at - 300000,
    batchOrder: i + 1,
    session: "session-" + i,
    platform: sites[i],
    at: at - i * 60000 + offset,
    page: "https://" + hosts[i] + "/chat/1234",
    turns: [
      { role: "user", text: question, links: [] },
      {
        role: "assistant",
        text: answer,
        tree,
        links: [
          {
            url: "https://example.org/standard.pdf?utm_campaign=private",
            citation: true,
            title: "城市道路交通术语",
          },
          {
            url: "https://example.net/guide/queries",
            title: "路网运行观测指南",
          },
        ],
      },
    ],
    evidence: [
      {
        at: at - i * 60000 + offset - 300,
        queries: ["交通流 交叉口排队"],
        urls: ["https://example.com/info"],
        results: [],
      },
    ],
  };
}
(async () => {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    args: [
      "--disable-extensions-except=" + dir,
      "--load-extension=" + dir,
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  try {
    let requests = 0;
    await ctx.route(/^https?:/, (r) => {
      requests++;
      return r.abort();
    });
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const page = await ctx.newPage();
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = async (name, p = page) => {
      if (!process.env.COLLECTOR_PREVIEW) return;
      fs.mkdirSync(process.env.COLLECTOR_PREVIEW, { recursive: true });
      await p.screenshot({
        path: path.join(process.env.COLLECTOR_PREVIEW, name + ".png"),
      });
    };
    const fit = async (p = page) =>
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "page should fit " + p.viewportSize().width,
      );
    await page.setViewportSize({ width: 338, height: 760 });
    await page.goto(new URL("sidepanel.html", worker.url()).href);
    await page.click("#goLibrary");
    await page.locator("#empty").waitFor();
    await page.click("#emptyAction");
    await page.click("#domestic");
    await page.fill("#prompts", question + "\n示例问题");
    await page.waitForFunction(async () =>
      (
        await chrome.storage.session.get("collectorDraft")
      ).collectorDraft?.text.includes("示例问题"),
    );
    await page.reload();
    await page.getByText("2 个问题 × 4 个平台，共 8 项").waitFor();
    assert.deepEqual(
      await page
        .locator("#platforms input:checked")
        .evaluateAll((a) => a.map((b) => b.value)),
      sites,
    );
    await page.click("#goSettings");
    await page.locator("#schedule").waitFor();
    await fit();
    await page.locator("#preferences summary").click();
    const data = Object.fromEntries(
      sites.map((s, i) => ["capture:" + i, record(i)]),
    );
    data["capture:old"] = record(0, -120000);
    data["capture:old"].turns[1].text = "早期回答";
    const signals = Object.fromEntries(
      sites.map((s, i) => [
        "readiness:" + s,
        {
          account: "已识别登录",
          detail: "可输入",
          signal: "账户菜单",
          ok: true,
          at: at - i * 1000,
        },
      ]),
    );
    await worker.evaluate(
      async ({ data, signals }) => {
        await chrome.storage.session.set(signals);
        await chrome.storage.local.set(data);
      },
      { data, signals },
    );
    await page.waitForFunction(
      () => document.querySelector("#savedCount").textContent === "4",
    );
    await page.click("#goCollect");
    await page.evaluate(() => scrollTo(0, 0));
    await fit();
    await shot("collect");
    await page.click("#goLibrary");
    await shot("library");
    assert.equal(await page.locator("#results > button").count(), 4);
    if (process.env.COLLECTOR_PREVIEW) {
      const pending = page.waitForEvent("download");
      await page.click("#exportDetails");
      await (
        await pending
      ).saveAs(path.join(process.env.COLLECTOR_PREVIEW, "fixture.xlsx"));
      await page.locator("#toast").waitFor({ state: "hidden" });
    }
    await page.fill("#search", "不存在的关键词");
    await page.locator("#emptyAction").click();
    await page.fill("#search", "早期回答");
    assert.equal(await page.locator("#results > button").count(), 1);
    await page.click("#results > button");
    assert.equal(await page.inputValue("#history"), "capture:old");
    await page.click("#newer");
    assert.equal(await page.inputValue("#history"), "capture:0");
    await page.click("#back");
    await page.fill("#search", "观测指南");
    await page.selectOption("#platformFilter", "DeepSeek");
    assert.equal(await page.locator("#results > button").count(), 1);
    await page.click("#results > button");
    assert.equal(await page.innerText("#recordName"), "DeepSeek");
    await page.click("#goCollect");
    await page.locator(".recent button").first().click();
    await page.setViewportSize({ width: 380, height: 840 });
    await fit();
    await shot("reader");
    await page.getByRole("button", { name: "腾讯元宝", exact: true }).click();
    assert.equal(await page.innerText("#recordName"), "腾讯元宝");
    await page.getByRole("button", { name: "豆包", exact: true }).click();
    await page.locator(".ref").first().click();
    assert.equal(await page.locator(".sources").evaluate((e) => e.open), true);
    assert.equal(
      await page.locator(".sources a").first().getAttribute("href"),
      "https://example.org/standard.pdf",
    );
    await shot("sources");
    await page.click(".returnMark");
    assert.equal(
      await page
        .locator(".ref")
        .first()
        .evaluate((e) => document.activeElement === e),
      true,
    );
    await worker.evaluate(
      (r) => chrome.storage.local.set({ "capture:now": r }),
      record(0, 5000),
    );
    await page.locator("#newer").waitFor();
    assert.equal(await page.inputValue("#history"), "capture:0");
    assert.ok(await page.locator(".sources").evaluate((e) => e.open));
    await page.click("#newer");
    assert.equal(await page.inputValue("#history"), "capture:now");
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.setViewportSize({ width: 300, height: 625 });
    await fit();
    await shot("dark");
    const opened = ctx.waitForEvent("page");
    await page.click("#expand");
    const reader = await opened;
    await reader.setViewportSize({ width: 1120, height: 800 });
    await reader.waitForSelector("section table");
    assert.equal(await reader.inputValue("#history"), "capture:now");
    assert.ok(
      !reader.url().includes("capture:") && !reader.url().includes("read="),
    );
    await fit(reader);
    await reader.waitForFunction(
      () => document.querySelector("#history").value === "capture:now",
    );
    await reader.click("#goSettings");
    await reader.click("#schedule button[type=submit]");
    await reader.getByText("已保存", { exact: true }).waitFor();
    assert.equal(await reader.locator("#notice").textContent(), "");
    await reader.locator(".recent button").first().click();
    await reader.evaluate(() => document.activeElement.blur());
    await shot("wide", reader);
    await reader.close();
    await page.click("#goCollect");
    await page.evaluate(() => scrollTo(0, 0));
    await fit();
    await shot("narrow");
    // Simulate a lost probe acknowledgement. The stored result can arrive
    // first if safe tab cleanup stalls. Neither outcome is a send attempt.
    await page.evaluate(() => {
      const timer = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) =>
        timer(fn, ms === 35000 ? 120 : ms, ...args);
      chrome.runtime.sendMessage = (msg) => {
        if (msg.op !== "probe") throw Error("unexpected message");
        if (msg.platform === "豆包")
          chrome.storage.session.set({
            "readiness:豆包": {
              account: "已识别登录",
              detail: "只读检查完成",
              signal: "菜单",
              ok: true,
              at: Date.now() + 10000,
            },
          });
        return new Promise(() => {});
      };
    });
    await page.click("#probe");
    await page.waitForFunction(
      () => !document.querySelector("#probe").disabled,
    );
    const summary = await page.innerText("#platforms");
    assert.match(summary, /只读检查完成/);
    assert.equal(summary.match(/检查超时，未发送问题/g)?.length, 3);
    assert.doesNotMatch(summary, /勿重复发送/);
    assert.equal(requests, 0);
    assert.deepEqual(errors, []);
    console.log(
      "Passed session draft restore, four-site selection, local library, time and source search, marker navigation, non-disruptive snapshots, wide reader, narrow/dark layouts.",
    );
  } finally {
    await ctx.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
