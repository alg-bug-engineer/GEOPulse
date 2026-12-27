// No accounts, remote pages or real submissions. Load the packaged content
// scripts in a temporary Chromium profile and serve only these static pages.
const { chromium } = require("playwright");
const path = require("node:path");
const assert = require("node:assert/strict");

const sites = [
  {
    platform: "豆包",
    url: "https://www.doubao.com/chat/",
    editor:
      '<div data-testid="chat_input_input"><div class="tiptap ProseMirror" contenteditable="true"><p data-placeholder="发消息"><br></p></div></div>',
    history: "/chat/12345678901234567",
    empty: "/chat/",
  },
  {
    platform: "DeepSeek",
    url: "https://chat.deepseek.com/",
    editor: '<textarea id="chat-input"></textarea>',
    history: "/a/chat/s/abc123",
    empty: "/a/chat/s/",
  },
  {
    platform: "腾讯元宝",
    url: "https://yuanbao.tencent.com/",
    editor: '<div class="ql-editor" contenteditable="true"><p><br></p></div>',
    history: "/chat/naQivTmsDa/abc123",
    empty: "/chat/naQivTmsDa/",
  },
  {
    platform: "Kimi",
    url: "https://www.kimi.com/",
    editor: '<div class="chat-input-editor" contenteditable="true"><br></div>',
    profile: '<button class="user-profile">测试账号</button>',
  },
];
const link = (href) => '<a href="' + href + '">历史会话</a>';
const login = "<button>登录</button>";
const challenge = '<div role="dialog">请完成安全验证</div>';
const signature = () => ({
  html: document.body.innerHTML,
  values: [...document.querySelectorAll("textarea,input")].map((e) => e.value),
  events: window.activity,
  href: location.href,
});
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
    const unexpected = [];
    await ctx.route(/^https?:/, (route) => {
      const request = route.request();
      if (
        !request.isNavigationRequest() ||
        request.method() !== "GET" ||
        !sites.some((s) => s.url === request.url())
      ) {
        if (!request.url().endsWith("/favicon.ico"))
          unexpected.push(request.url());
        return route.abort();
      }
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><body><script>
        window.activity=[];
        for(const event of ["click","submit","input","beforeinput","keydown","bcl-patrol-stream-begin"])
          addEventListener(event,()=>activity.push(event),true);
      </script></body>`,
      });
    });
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const page = await ctx.newPage();
    const tab = await worker.evaluate(
      async () => (await chrome.tabs.query({ active: true }))[0].id,
    );
    const probe = () => worker.evaluate((id) => sendTab(id, "probe"), tab);
    const mismatches = [];
    let count = 0;
    for (const { platform, url, editor, history, empty, profile } of sites) {
      await page.goto(url);
      // document_idle may follow the load event by a few milliseconds.
      await worker.evaluate(
        async ({ tab, platform }) => {
          const deadline = Date.now() + 3000;
          do {
            if (
              (await sendTab(tab, "probe").catch(() => null))?.platform ===
              platform
            )
              return;
            await new Promise((resolve) => setTimeout(resolve, 50));
          } while (Date.now() < deadline);
          throw Error("Missing content script for " + platform);
        },
        { tab, platform },
      );
      const account = profile || link(history);
      const sidebar = "<aside>" + account + "</aside>";
      const cases = [
        ["empty nav", "<nav></nav>" + editor, true, false, false],
        ["nav", "<nav>" + account + "</nav>" + editor, true, false, true],
        ["aside", sidebar + editor, true, false, true],
        [
          "hidden history",
          "<aside hidden>" + account + "</aside>" + editor,
          true,
          false,
          false,
        ],
        [
          "body decoys",
          "<main><article>" +
            account +
            '<button aria-label="Account" data-testid="profile-button">个人账户</button></article></main>' +
            editor,
          true,
          false,
          false,
        ],
        [
          "login overrides stale history",
          sidebar + login + editor,
          true,
          true,
          false,
        ],
        [
          "verification overrides stale history",
          sidebar + challenge + editor,
          true,
          true,
          false,
        ],
        ["guest login only", login, false, true, false],
        ["account without composer", sidebar, false, false, true],
        [
          "unrelated sidebar links",
          '<aside><a href="/help">帮助</a></aside>' + editor,
          true,
          false,
          false,
        ],
      ];
      if (history)
        cases.push([
          "empty route",
          "<nav>" + link(empty) + "</nav>" + editor,
          true,
          false,
          false,
        ]);
      for (const [name, html, ...expected] of cases) {
        await page.evaluate((html) => {
          document.body.innerHTML = html;
        }, html);
        const before = await page.evaluate(signature);
        const result = await probe();
        const label = platform + " / " + name;
        assert.equal(result.platform, platform, label);
        const actual = [result.ready, result.login, result.account];
        if (actual.some((v, i) => v !== expected[i]))
          mismatches.push({ label, expected, actual });
        assert.deepEqual(
          await page.evaluate(signature),
          before,
          label + " changed the page",
        );
        count++;
      }
      assert.deepEqual(await page.evaluate(() => window.activity), []);
      assert.equal(page.url(), url);
    }
    assert.deepEqual(unexpected, []);
    assert.equal(
      await worker.evaluate(async () =>
        (await chrome.storage.local.getKeys()).some((k) =>
          k.startsWith("capture:"),
        ),
      ),
      false,
    );
    assert.equal(
      mismatches.length,
      0,
      "Incorrect [ready, login, account] states: " + JSON.stringify(mismatches),
    );
    console.log(
      "Passed " +
        count +
        " read-only editor and login checks across " +
        sites.map((s) => s.platform).join(", ") +
        ".",
    );
  } finally {
    await ctx.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
