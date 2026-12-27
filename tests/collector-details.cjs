// Read real XLSX downloads from the unpacked extension in a temporary profile.
// All inputs are local snapshots. No platform page, account or network is used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright");

const readWorkbook = String.raw`
import json, posixpath, re, sys, zipfile
from xml.etree import ElementTree as ET

def text(node):
    return ''.join(t.text or '' for t in node.iterfind('.//{*}t'))

def cells(row):
    values = {}
    for cell in row.findall('{*}c'):
        col = re.match(r'[A-Z]+', cell.attrib['r'])[0]
        assert col not in values, cell.attrib['r']
        kind = cell.get('t', 'n')
        value = cell.findtext('{*}v', '')
        if kind == 'inlineStr':
            value = text(cell)
        elif kind == 's':
            value = strings[int(value)]
        value = re.sub(r'_[xX]([0-9a-fA-F]{4})_', lambda m: chr(int(m[1], 16)), value)
        if value.startswith(('=', '+', '@')):
            assert kind in ('inlineStr', 's', 'str'), (kind, value[:25])
        assert len(value.encode('utf-16-le')) <= 65534, cell.attrib['r']
        assert value.count('\n') <= 253, cell.attrib['r']
        values[col] = value
    return values

with zipfile.ZipFile(sys.argv[1]) as book:
    assert book.testzip() is None
    assert len(book.namelist()) == len(set(book.namelist()))
    for part in book.namelist():
        if part.endswith(('.xml', '.rels')):
            data = book.read(part)
            assert b'PRIVATE_CANARY' not in data, part
            xml = ET.fromstring(data)
            assert xml.find('.//{*}f') is None, 'Formula in ' + part
    def root(name):
        return ET.fromstring(book.read(name))
    root('[Content_Types].xml')
    root('_rels/.rels')
    strings = []
    if 'xl/sharedStrings.xml' in book.namelist():
        strings = [text(node) for node in root('xl/sharedStrings.xml')]
    rels = {r.get('Id'): posixpath.normpath(posixpath.join('xl', r.get('Target'))).lstrip('/')
            for r in root('xl/_rels/workbook.xml.rels')}
    sheets = root('xl/workbook.xml').findall('./{*}sheets/{*}sheet')
    assert [s.get('name') for s in sheets[:3]] == ['问答明细', '引用与链接', '搜索记录']
    result = []
    for sheet in sheets[:3]:
        rid = next(v for k, v in sheet.attrib.items() if k.endswith('}id'))
        rows = root(rels[rid]).findall('./{*}sheetData/{*}row')
        headers = cells(rows[0])
        assert len(set(headers.values())) == len(headers), headers
        records = []
        for row in rows[1:]:
            values = cells(row)
            records.append({key: values.get(col, '') for col, key in headers.items()})
        result.append([list(headers.values()), records])
    print(json.dumps(result, ensure_ascii=False))
`;
const columns = [
  ["平台", "问题", "回答", "轮次", "对话编号", "分段"],
  ["平台", "对话编号", "轮次", "网址", "标题"],
  ["平台", "对话编号", "搜索词", "网址", "摘要"],
];
async function download(page, button) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.click(button),
  ]);
  assert.match(file.suggestedFilename(), /\.xlsx$/i);
  const sheets = JSON.parse(
    execFileSync("python3", ["-c", readWorkbook, await file.path()], {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    }),
  );
  return sheets.map(([headers, rows], i) => {
    for (const name of columns[i]) assert.ok(headers.includes(name), name);
    if (i) assert.deepEqual(headers.slice(-2), ["网址提示", "分段"]);
    return rows;
  });
}

const base = Date.UTC(2026, 11, 20);
const citation = "https://example.org/source?id=42";
const secondSource = "https://example.org/appendix";
const candidate = "https://extra.example.org/article";
const result = "https://example.org/card";
const prompt = "=SUM(1,2)";
const oldAnswer = "早期命中 · 第二版";
const firstAnswer = '正式回答 <交通> & 道路 _x0041_\n"双引号"\t末列';
// Place an emoji across the writer's 32,000-unit boundary and add enough
// paragraphs to also exercise Excel's per-cell line-feed limit.
const longAnswer =
  "甲".repeat(31999) + "🚦\n" + "溢出&排队<示例>😀\n".repeat(3600) + "末尾";
const question = (text) => ({ role: "user", text, links: [] });
const reply = (text, links = []) => ({ role: "assistant", text, links });
const event = (offset, query, urls = [], results = []) => ({
  at: base + offset,
  queries: [query],
  urls,
  results,
});
const local = {
  platform: "豆包",
  batchId: "last",
  batchAt: base,
  batchOrder: 1,
  taskId: "shared",
  session: "first",
  page: "https://www.doubao.com/chat/local_123",
};
const records = {
  "capture:first": {
    ...local,
    at: base + 10,
    turns: [question(prompt), reply("早期命中 · 第一版")],
    evidence: [event(8, "首轮搜索")],
  },
  "capture:old": {
    ...local,
    at: base + 20,
    turns: [question(prompt), reply(oldAnswer)],
    evidence: [event(15, "早期补充"), event(40, "越界搜索")],
  },
  "capture:final": {
    ...local,
    at: base + 30,
    session: "restored",
    page: "https://www.doubao.com/chat/123456789?token=PRIVATE_CANARY",
    turns: [
      question(prompt),
      reply(firstAnswer, [
        {
          url: citation + "&did=PRIVATE_CANARY",
          title: "规范原文",
          citation: true,
        },
        { url: citation + "&utm_source=PRIVATE_CANARY" },
        { url: "javascript:alert(1)" },
      ]),
      question("+第二问"),
      reply(longAnswer, [
        { url: secondSource + "?session=PRIVATE_CANARY", title: "@附录" },
      ]),
    ],
    evidence: [
      event(
        25,
        "新快照搜索",
        [
          citation + "&iid=PRIVATE_CANARY",
          result + "?token=PRIVATE_CANARY",
          candidate + "?device_id=PRIVATE_CANARY",
          candidate,
        ],
        [
          {
            url: result + "?auth=PRIVATE_CANARY",
            title: "结果",
            snippet: "卡片摘要 & 补充",
          },
        ],
      ),
    ],
  },
  "capture:other": {
    platform: "DeepSeek",
    taskId: "shared",
    session: "other",
    page: "https://chat.deepseek.com/a/chat/s/42",
    at: base + 12,
    turns: [question("不同平台"), reply("早期命中 · 其他平台")],
    evidence: [event(9, "其他平台搜索")],
  },
};
for (let i = 0; i < 42; i++) {
  records["capture:page-" + i] = {
    ...local,
    batchId: "previous",
    batchAt: base - 900000,
    batchOrder: i + 1,
    taskId: "extra-" + i,
    page: "https://www.doubao.com/chat/" + (10000 + i),
    at: base - i,
    turns: [question("分页问题" + i), reply("逐条回答" + i)],
    evidence: [],
  };
}

function verifyLatest([answers, links, searches]) {
  const id = answers.find((r) => r.问题 === prompt)?.对话编号;
  assert.ok(id);
  const mine = answers.filter((r) => r.对话编号 === id);
  assert.ok(mine.every((r) => r.平台 === "豆包"));
  const first = mine.filter((r) => r.轮次 === "1");
  assert.equal(first.length, 1);
  assert.equal(first[0].回答, firstAnswer);
  const segments = mine.filter((r) => r.轮次 === "2");
  assert.ok(segments.length >= 3);
  assert.equal(segments[0].问题, "+第二问");
  segments.forEach((r, i) =>
    assert.equal(r.分段, i + 1 + "/" + segments.length),
  );
  assert.ok(
    segments.map((r) => r.回答).join("") === longAnswer,
    "Long answer changed",
  );
  assert.equal(mine.length, 1 + segments.length);
  assert.deepEqual(
    links.map((r) => [r.平台, r.对话编号, r.轮次, r.网址, r.标题]),
    [
      ["豆包", id, "1", citation, "规范原文"],
      ["豆包", id, "2", secondSource, "@附录"],
    ],
  );
  const events = searches.filter((r) => r.对话编号 === id);
  assert.ok(events.every((r) => r.平台 === "豆包"));
  assert.deepEqual(
    events
      .map((r) => r.网址)
      .filter(Boolean)
      .sort(),
    [candidate, result].sort(),
  );
  assert.equal(events.find((r) => r.网址 === result)?.摘要, "卡片摘要 & 补充");
  const text = JSON.stringify(events);
  for (const word of ["首轮搜索", "早期补充", "新快照搜索"])
    assert.ok(text.includes(word));
  assert.doesNotMatch(text, /其他平台搜索|越界搜索/);
  return mine.length;
}
function verifyEarly([answers, links, searches]) {
  assert.equal(answers.length, 1);
  assert.equal(answers[0].平台, "豆包");
  assert.equal(answers[0].问题, prompt);
  assert.equal(answers[0].回答, oldAnswer);
  assert.equal(links.length, 0);
  assert.deepEqual(
    searches.map((r) => r.搜索词).sort(),
    ["首轮搜索", "早期补充"].sort(),
  );
}

async function verifyPreview(page, workbook) {
  await page.setViewportSize({ width: 300, height: 650 });
  // Stub writes so this test cannot affect the system clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(text) {
          if (window.denyCopy) throw Error("Clipboard unavailable");
          window.lastWrite = text;
        },
      },
    });
  });
  await page.click("#previewDetails");
  assert.match(await page.innerText("#previewCaption"), /44 条对话/);
  const buttons = page.locator("#previewSheets button");
  assert.deepEqual(await buttons.allTextContents(), [
    "问答明细",
    "引用与链接",
    "搜索记录",
  ]);
  const text = page.locator("#previewText");
  assert.ok(await text.evaluate((el) => el.readOnly));
  for (let i = 0; i < workbook.length; i++) {
    await buttons.nth(i).click();
    assert.equal(await buttons.nth(i).getAttribute("aria-pressed"), "true");
    const tsv = await text.inputValue();
    const rows = JSON.parse(
      execFileSync(
        "python3",
        [
          "-c",
          "import csv,sys,json; print(json.dumps(list(csv.DictReader(sys.stdin, delimiter='\\t', strict=True))))",
        ],
        { input: tsv, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
      ),
    );
    assert.deepEqual(rows, workbook[i], "TSV must match XLSX sheet " + i);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await page.click("#copyPreview");
  assert.equal(
    await page.evaluate(() => window.lastWrite),
    await text.inputValue(),
  );
  await page.evaluate(() => (window.denyCopy = true));
  await page.click("#copyPreview");
  await page.locator("#toast").filter({ hasText: "已全选" }).waitFor();
  assert.ok(
    await text.evaluate(
      (t) =>
        document.activeElement === t &&
        t.selectionStart === 0 &&
        t.selectionEnd === t.value.length,
    ),
  );
  await page.keyboard.press("Escape");
  assert.ok(await page.isHidden("#detailPreview"));
  assert.equal(await text.inputValue(), "");
  await page.click("#previewDetails");
}

async function verifySearchLists(worker, page) {
  const task = { ...local, taskId: "search-test", batchId: "search" };
  const url = "https://example.org/document";
  const query = question("核对结果顺序");
  const source = {
    url: url + "?did=PRIVATE_CANARY#2",
    rank: 2,
    position: 0,
    anchorText: "第一句。",
    citation: true,
    title: "资料乙",
    occurrences: [
      { position: 0, anchorText: "第一句。" },
      { position: 4, anchorText: "第二句。" },
    ],
  };
  const earlier = {
    ...task,
    at: base + 50,
    turns: [
      query,
      {
        ...reply("准备中"),
        search: {
          queries: ["原页词"],
          summaries: ["列表摘要"],
          results: [{ rank: 1, url: url + "#page=1", title: "资料甲" }],
          kind: "搜索结果",
          expected: 4,
          complete: false,
        },
      },
    ],
    evidence: [],
  };
  const updated = {
    ...task,
    page: "https://www.doubao.com/chat/123456789",
    session: "new",
    at: base + 60,
    turns: [
      query,
      {
        ...reply("第一句。第二句。第三句。", [
          source,
          { url: url + "#2", position: 8, anchorText: "第三句。" },
        ]),
        search: {
          queries: ["原页词"],
          summaries: ["列表摘要"],
          results: [
            { rank: 2, url: source.url, title: "资料乙", snippet: "原页卡片" },
            { rank: 3, url: url + "#content#3", title: "资料丙" },
            { rank: 4, url: "javascript:forbidden", title: "缺少链接" },
          ],
          kind: "搜索结果",
          expected: 4,
          complete: true,
        },
      },
      question("下一轮没有展开"),
      {
        ...reply("没有展示"),
        search: { kind: "参考资料", expected: null, complete: false },
      },
    ],
    evidence: [
      {
        ...event(
          55,
          "原页词",
          [
            url + "#page=1",
            url + "#content#3",
            url + "#:~:text=abc",
            url + "/redact#access_token=PRIVATE_CANARY",
            url + "/redact#:~:text=token%253DPRIVATE_CANARY",
          ],
          [{ url: source.url, title: "被原页覆盖" }],
        ),
        summaries: ["列表摘要", "额外摘要"],
      },
      {
        ...event(56, "额外词"),
        stream: "xhr_1234_test",
        summaries: ["额外摘要"],
      },
    ],
  };
  await worker.evaluate((records) => chrome.storage.local.set(records), {
    "capture:list-old": earlier,
    "capture:list": updated,
  });
  await page.locator('#results [data-id="capture:list"]').waitFor();
  await page.fill("#search", "原页卡片");
  const [answers, links, searches] = await download(page, "#exportDetails");
  assert.equal(answers.length, 2);
  assert.equal(answers[0].原页结果数, "4");
  assert.equal(answers[0].实采结果数, "3");
  assert.equal(answers[0].缺失结果数, "1");
  assert.equal(answers[0].搜索词数, "2");
  assert.equal(answers[0].搜索词状态, "明确检索词");
  assert.match(answers[1].搜索列表状态, /未展示/);
  assert.equal(links.length, 1);
  assert.equal(links[0].搜索序号, "2");
  assert.equal(links[0].字符偏移, "0\n4\n8");
  assert.equal(links[0].位置说明, "");
  assert.equal(links[0].回答片段, "第一句。\n第二句。\n第三句。");
  const rows = (kind) => searches.filter((r) => r.类型 === kind);
  assert.equal(
    rows("搜索词").find((r) => r.搜索词 === "额外词")?.来源,
    "对话流 · XHR SSE",
  );
  assert.deepEqual(
    rows("搜索结果").map((r) => [r.轮次, r.搜索序号, r.网址]),
    [
      ["1", "1", url + "#page=1"],
      ["1", "2", url + "#2"],
      ["1", "3", url + "#content#3"],
    ],
  );
  assert.deepEqual(
    rows("搜索词").map((r) => r.搜索词),
    ["原页词", "额外词"],
  );
  assert.deepEqual(
    rows("搜索摘要").map((r) => r.摘要),
    ["列表摘要", "额外摘要"],
  );
  assert.deepEqual(
    rows("候选链接").map((r) => r.网址),
    [url + "#:~:text=abc", url + "/redact"],
  );
  await page.click("#results > button");
  assert.equal(await page.locator(".prose .ref").count(), 3);
  await page.locator(".prose .ref").nth(1).click();
  assert.equal(await page.locator(".sources").evaluate((el) => el.open), true);
  await page.click(".returnMark");
  const screen = await page.locator("section").textContent();
  const [md] = await Promise.all([
    page.waitForEvent("download"),
    page.click("#markdown"),
  ]);
  for (const text of [screen, fs.readFileSync(await md.path(), "utf8")]) {
    assert.match(text, /原页 4 条 · 实采 3 条 · 缺失 1 条/);
    assert.match(text, /字符偏移 0 · 第一句/);
    assert.match(text, /字符偏移 8 · 第三句/);
    assert.match(text, /资料甲/);
    assert.match(text, /本轮列表未记录搜索词，可另查对话流/);
    assert.equal(text.split("列表摘要").length, 2);
    assert.equal(text.split("额外摘要").length, 2);
    assert.doesNotMatch(text, /PRIVATE_CANARY|被原页覆盖/);
  }
  await page.selectOption("#versions", "capture:list-old");
  assert.doesNotMatch(
    await page.locator("section").textContent(),
    /原页卡片|资料丙|额外摘要/,
  );
  await page.click("#back");
  const [json] = await Promise.all([
    page.waitForEvent("download"),
    page.click("#download"),
  ]);
  const archive = fs.readFileSync(await json.path(), "utf8");
  assert.doesNotMatch(archive, /PRIVATE_CANARY|被原页覆盖/);
  const record = JSON.parse(archive).find((r) => r.at === updated.at);
  assert.equal(record.turns[1].search.complete, false);
  assert.deepEqual(
    record.turns[1].links[0].occurrences.map((p) => p.position),
    [0, 4, 8],
  );
  // A later complete list supersedes prior cards. Two ranks can share a URL.
  const complete = structuredClone(updated);
  complete.at += 10;
  complete.turns[1].search.results = [1, 2, 3, 4].map((rank) => ({
    rank,
    title: "完整结果" + rank,
    url: url + "#page=" + (rank === 4 ? 3 : rank),
  }));
  const wechat = "https://mp.weixin.qq.com/s";
  const signed =
    "已读取 " +
    wechat +
    "?src=11&signature=" +
    "ABC".repeat(40) +
    "PRIVATE_CANARY&new=1";
  const onlySummary = {
    ...task,
    taskId: "summary",
    at: base + 80,
    turns: [
      question("只有摘要"),
      reply(signed, [
        { url: wechat + "?src=11&signature=PRIVATE_CANARY", citation: true },
        {
          url: wechat + "/article?src=11",
          citation: true,
          position: signed.length,
          anchorText: signed.slice(-62),
        },
      ]),
    ],
    evidence: [
      {
        ...event(
          65,
          "",
          [wechat + "?id=42", "https://example.org/s?src=11"],
          [{ url: wechat + "?timestamp=123&signature=PRIVATE_CANARY" }],
        ),
        summaries: ["单独的摘要"],
      },
    ],
  };
  const empty = {
    ...onlySummary,
    taskId: "none",
    at: base + 90,
    turns: [question("没有搜索"), reply("无记录")],
    evidence: [],
  };
  await worker.evaluate((data) => chrome.storage.local.set(data), {
    "capture:complete": complete,
    "capture:summary": onlySummary,
    "capture:no-search": empty,
    "capture:counts": {
      ...empty,
      taskId: "counts",
      at: base + 95,
      turns: [question("搜索计数"), reply("只显示数量")],
      evidence: [
        {
          ...event(70, ""),
          summaries: ["已思考2次，搜索1次资料", "第 2 次 · 搜索到 21 个网页"],
        },
      ],
    },
  });
  await page.fill("#search", "");
  await page.locator('#results [data-id="capture:complete"]').waitFor();
  await page.selectOption("#batchFilter", "search");
  const [full, sources, log] = await download(page, "#exportDetails");
  const warning = "临时链接，签名已过滤，请从原对话打开";
  const sourceRows = sources.filter((r) => r.域名 === "mp.weixin.qq.com");
  const redacted = full.find((r) => r.问题 === "只有摘要").回答;
  assert.equal(redacted.length, signed.length);
  assert.match(redacted, /signature=\*+&new=1/);
  assert.doesNotMatch(sourceRows[1].回答片段, /ABC|PRIVATE_CANARY/);
  assert.equal(sourceRows[1].字符偏移, String(signed.length));
  assert.deepEqual(
    sourceRows.map((r) => [r.网址提示, r.位置说明]),
    [
      [warning, "未展示正文位置"],
      ["", ""],
    ],
  );
  assert.deepEqual(
    log.filter((r) => r.网址提示).map((r) => [r.网址, r.网址提示]),
    [[wechat + "?timestamp=123", warning]],
  );
  assert.equal(
    full.find((r) => r.问题 === "只有摘要").搜索词状态,
    "仅搜索摘要",
  );
  assert.equal(
    full.find((r) => r.问题 === "没有搜索").搜索词状态,
    "未观察到搜索词",
  );
  assert.equal(
    full.find((r) => r.问题 === "搜索计数").搜索词状态,
    "仅搜索计数",
  );
  assert.equal(log.filter((r) => r.类型 === "搜索计数").length, 2);
  const row = full.find((r) => r.问题 === "核对结果顺序");
  assert.equal(row.搜索列表状态, "已收全");
  assert.equal(row.实采结果数, "4");
  assert.deepEqual(
    log
      .filter((r) => r.类型 === "搜索结果" && r.来源 === "原页")
      .map((r) => r.标题),
    ["完整结果1", "完整结果2", "完整结果3", "完整结果4"],
  );
}

(async () => {
  const dir = path.resolve(__dirname, "../extension");
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromium.executablePath(),
    offline: true,
    acceptDownloads: true,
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
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(new URL("sidepanel.html", worker.url()).href);
    await page.click("#goLibrary");
    await page.locator("#empty").waitFor();
    assert.ok(await page.isDisabled("#exportDetails"));
    assert.ok(await page.isDisabled("#previewDetails"));
    await worker.evaluate((data) => chrome.storage.local.set(data), records);
    await page.waitForFunction(
      () => document.querySelector("#savedCount").textContent === "44",
    );
    assert.equal(await page.locator("#results > button").count(), 40);
    assert.ok(await page.isVisible("#showMore"));
    const all = await download(page, "#exportDetails");
    const primaryRows = verifyLatest(all);
    assert.equal(new Set(all[0].map((r) => r.对话编号)).size, 44);
    assert.equal(all[0].length, primaryRows + 43);
    assert.ok(
      all[0].some((r) => r.问题 === "分页问题41" && r.回答 === "逐条回答41"),
    );
    assert.ok(
      all[2].some((r) => r.平台 === "DeepSeek" && r.搜索词 === "其他平台搜索"),
    );
    // No session queue exists yet. A past batch must still be recoverable.
    await verifyPreview(page, all);
    await page.selectOption("#batchFilter", "previous");
    assert.ok(await page.isHidden("#detailPreview"));
    await page.setViewportSize({ width: 980, height: 780 });
    const previous = await download(page, "#exportDetails");
    assert.equal(previous[0].length, 42);
    assert.equal(previous[0].at(-1).批内序号, "42");
    assert.equal(previous[1].length + previous[2].length, 0);
    await page.selectOption("#batchFilter", "legacy");
    const legacy = await download(page, "#exportDetails");
    assert.equal(legacy[0].length, 1);
    assert.equal(legacy[0][0].平台, "DeepSeek");
    assert.equal(legacy[0][0].批次开始时间, "");
    await page.selectOption("#batchFilter", "");
    await page.fill("#search", "早期命中");
    assert.equal(await page.locator("#results > button").count(), 2);
    await page.selectOption("#platformFilter", "豆包");
    assert.equal(await page.locator("#results > button").count(), 1);
    verifyEarly(await download(page, "#exportDetails"));
    await page.click("#previewDetails");
    assert.match(await page.inputValue("#previewText"), /早期命中 · 第二版/);
    assert.doesNotMatch(
      await page.inputValue("#previewText"),
      /正式回答|其他平台/,
    );
    await page.click("#closePreview");
    await page.click("#results > button");
    assert.equal(await page.inputValue("#history"), "capture:old");
    verifyEarly(await download(page, "#exportOne"));
    await page.selectOption("#versions", "capture:final");
    const single = await download(page, "#exportOne");
    assert.equal(verifyLatest(single), single[0].length);
    assert.ok(single[2].every((r) => r.平台 === "豆包"));
    await page.click("#back");
    await page.fill("#search", "此关键词没有任何结果");
    await page.locator("#empty").waitFor();
    assert.ok(await page.isDisabled("#exportDetails"));
    // Completed-batch export uses the queue's batch ID independently of the
    // library's text/platform filters, including a filter with zero hits.
    await page.selectOption("#platformFilter", "DeepSeek");
    await worker.evaluate(() =>
      chrome.storage.session.set({
        queue: {
          items: [],
          batchId: "last",
          total: 1,
          completed: 1,
          running: false,
          events: [],
        },
      }),
    );
    await page.click("#goCollect");
    const batch = await download(page, "#exportBatch");
    assert.equal(verifyLatest(batch), batch[0].length);
    assert.ok(batch[2].every((r) => r.平台 === "豆包"));
    await page.click("#goLibrary");
    await page.click("#emptyAction");
    await page.selectOption("#batchFilter", "last");
    await worker.evaluate(() =>
      chrome.storage.local.remove([
        "capture:first",
        "capture:old",
        "capture:final",
      ]),
    );
    await page.locator("#empty").waitFor();
    assert.equal(await page.inputValue("#batchFilter"), "last");
    assert.ok(await page.isDisabled("#exportDetails"));
    await page.click("#emptyAction");
    assert.equal(await page.inputValue("#batchFilter"), "");
    assert.ok(await page.isEnabled("#exportDetails"));
    // Isolate search-list tests from the library filters and prior downloads.
    const reader = await ctx.newPage();
    reader.setDefaultTimeout(7500);
    reader.on("pageerror", (e) => errors.push(e.message));
    await reader.goto(new URL("sidepanel.html", worker.url()).href);
    await reader.click("#goLibrary");
    await verifySearchLists(worker, reader);
    assert.equal(requests, 0);
    assert.deepEqual(errors, []);
    console.log(
      "Passed offline XLSX, TSV preview and clipboard fallback, Markdown and JSON exports, pagination, filters, snapshots, completed batch, multi-turn joins, search order and coverage, repeated citations, URL cleanup, string safety and long answers.",
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
