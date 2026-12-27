// Offline Chromium fixtures. No browser profile, credentials or real submissions.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const doubao = "www.doubao.com";
const deepseek = "chat.deepseek.com";
const yuanbao = "yuanbao.tencent.com";
const kimi = "www.kimi.com";

(async () => {
  const browser = await chromium.launch({
    executablePath: chromium.executablePath(),
    args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  try {
    const page = await browser.newPage({ serviceWorkers: "block" });
    let html, url;
    await page.route("**/*", (route) =>
      route.request().url() === url &&
      route.request().resourceType() === "document"
        ? route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: "<!doctype html><body>" + html,
          })
        : route.abort(),
    );
    const prompt = "这是一道仅在本机写入的测试题";
    async function load(host, markup) {
      html = markup;
      url = "https://" + host + "/chat/";
      await page.goto(url);
      await page.evaluate(() => {
        const channels = [];
        window.activity = { clicks: [], writes: [], keys: [], authorized: 0 };
        window.request = (msg) =>
          new Promise((resolve) => channels[0](msg, {}, resolve));
        chrome.runtime = {
          onMessage: { addListener: (listener) => channels.push(listener) },
          async sendMessage(m) {
            if (m.type === "authorizeClick") {
              activity.authorized++;
              window.duringAuthorization?.();
            }
            return m.type === "cadence" ? 30 : true;
          },
        };
        document.addEventListener("input", (e) =>
          activity.writes.push(e.target.id),
        );
        document.addEventListener("keydown", (e) => activity.keys.push(e.key));
        document.addEventListener("click", (e) => {
          e.preventDefault();
          activity.clicks.push(e.target.id);
        });
      });
      for (const name of ["adapters", "content"])
        await page.addScriptTag({
          path: path.resolve(__dirname, "../extension/" + name + ".js"),
        });
      return page.evaluate(async (prompt) => {
        const probe = await request({ op: "probe", prompt });
        window.task = {
          op: "send",
          id: "test",
          managed: true,
          documentId: probe.documentId,
          path: location.pathname,
          prompt,
        };
        return probe;
      }, prompt);
    }
    async function send(timeout = 2000) {
      return page.evaluate(async (timeout) => {
        if (!(await request({ ...task, op: "begin" }))?.active)
          throw Error("unexpected begin failure");
        return request({ ...task, expires: Date.now() + timeout });
      }, timeout);
    }
    const events = () => page.evaluate(() => activity);
    const decoys = `
      <aside><textarea placeholder="请输入问题"></textarea><button>发送</button></aside>
      <div role="search"><textarea aria-label="消息"></textarea><button>发送</button></div>
      <div class="feedback"><textarea placeholder="问问"></textarea><button>发送</button></div>
      <textarea placeholder="输入问题" style="opacity:0"></textarea>
      <textarea placeholder="评论这条消息"></textarea>
      <button aria-label="发送消息">其他区域</button>`;
    const yuan =
      '<div id="editor" role="textbox" contenteditable="true" aria-label="输入问题"><br></div>';
    const button = '<button id="send" aria-label="发送消息"></button>';
    const composer = (input, send) => `<section class="composer">${input}
      <div class="toolbar"><button aria-label="上传附件" class="send-button">+</button>
      <button hidden>发送</button><button style="opacity:0">发送</button>${send}</div></section>`;
    const fixtures = [
      [
        doubao,
        composer(
          '<div id="editor" contenteditable="true"><p data-placeholder="问豆包…"><br></p></div>',
          '<button data-chat-action="send" id="send">↑</button>',
        ),
      ],
      [
        deepseek,
        composer(
          '<textarea id="editor" placeholder="给 DeepSeek 发送消息"></textarea>',
          '<div role="button" id="send" title="发送 (Enter)">↑</div>',
        ),
      ],
      [
        yuanbao,
        composer(
          yuan,
          '<button id="send" data-testid="composer-send">↑</button>',
        ),
      ],
      [
        kimi,
        composer(
          '<div contenteditable="true" role="textbox" id="editor" data-lexical-editor="true"><p><br></p></div>',
          '<div role="button" id="send">发送消息</div>',
        ),
      ],
      // Legacy Kimi listeners are attached to the icon itself.
      [
        kimi,
        '<div class="chat-input-editor" id="editor" contenteditable="true"><p><br></p></div><div class="send-button-container"><span id="send" class="send-icon">Send</span></div>',
      ],
      [
        doubao,
        '<form><div data-testid="chat_input_input"><div id="editor" contenteditable="true"><br></div></div><div id="send" data-testid="chat_input_send_button">↑</div></form>',
      ],
      [
        deepseek,
        '<main><div><textarea id="chat-input"></textarea></div><div role="button"><svg><path d="M0 1V2"></path></svg></div><div id="send" role="button"><svg><path d="M8.3125 0.980206C8.66767 1 8.9 2 9 3V15.0417H7V3.95579Z"></path></svg></div></main>',
      ],
      [
        yuanbao,
        composer(
          '<div class="ql-editor" id="editor" contenteditable="true"><p><br></p></div>',
          '<div id="yuanbao-send-btn" role="button">发送</div>',
        ),
      ],
    ];
    for (const [host, markup] of fixtures) {
      const probe = await load(host, decoys + markup);
      assert.equal(probe.ready, true, host + " " + probe.reason);
      const result = await send();
      assert.equal(result.waiting, true, host + " " + result.error);
      const id = markup.includes('id="chat-input"') ? "chat-input" : "editor";
      assert.equal(
        await page
          .locator("#" + id)
          .evaluate((el) => el.value ?? el.textContent),
        prompt,
      );
      assert.deepEqual(
        await events(),
        {
          clicks: [
            markup.includes('id="yuanbao-send-btn"')
              ? "yuanbao-send-btn"
              : "send",
          ],
          writes: [id],
          keys: [],
          authorized: 1,
        },
        host,
      );
    }
    // Captured component hierarchies, without account or transcript data. In
    // particular, neither .chat-input nor #search-bar owns the send button.
    const native = [
      {
        host: yuanbao,
        markup: `<section id="searchbar-editor" class="relative">
          <div class="relative"><div class="new-framework-input_searchContent__YopMv app-search-bar">
            <div class="flex"><div><div class="flex [&>#search-bar]:!pl-0">
              <div id="search-bar"><div class="chat-command-editor-specail InputTextArea_hightLightTextAreaNew__aKxTD ql-container">
                <div class="ql-editor ql-blank" contenteditable="true" data-placeholder="发送消息"><p><br></p></div>
              </div></div>
            </div></div></div>
            <div><div><div><div id="yuanbao-send-btn"
              class="SendButton_sendButton__g3Lcb SendButton_disabled__v1PnQ SendButton_sendNot__sUMPk">
              <svg width="20" height="20"></svg>
            </div></div></div></div>
          </div></div>
        </section>`,
        editor: ".ql-editor",
        gate: "#yuanbao-send-btn",
        target: "yuanbao-send-btn",
      },
      {
        host: kimi,
        markup: `<div class="chat-editor-content">
          <div class="chat-editor-input-wrap"><div class="chat-input">
            <div class="chat-input-editor-container"><div class="kimi-scroll-fade__scroll">
              <div class="chat-input-editor-content">
                <div class="chat-input-editor" data-lexical-editor="true" role="textbox" contenteditable="true"><p><br></p></div>
              </div>
            </div></div>
          </div></div>
          <div class="chat-editor-action"><div class="right-area">
            <div class="send-button-container disabled"><svg class="send-icon" id="kimi-icon" width="20" height="20"></svg></div>
          </div></div>
        </div>`,
        editor: ".chat-input-editor",
        gate: ".send-button-container",
        target: "kimi-icon",
      },
      {
        host: deepseek,
        markup: `<div class="_020ab5b">
          <div class="_24fad49"><textarea name="search" class="_27c9245 ds-scroll-area" placeholder="给 DeepSeek 发送消息 "></textarea></div>
          <div role="button" id="file"><svg width="16" height="16"><path d="M2 1L6 2L6 8Z"/></svg></div>
          <div role="button" id="arrow" class="ds-button ds-button--disabled">
            <svg width="16" height="16"><path d="M8.3125 0.980206C8.66767 1 8.9 2 9 3V15.0417H7V3.95579Z"/></svg>
          </div>
        </div>`,
        editor: ".ds-scroll-area",
        gate: "#arrow",
        target: "arrow",
      },
    ];
    for (const { host, markup, editor, gate, target } of native) {
      for (const enable of [false, true]) {
        const probe = await load(host, decoys + markup);
        assert.equal(probe.ready, true, host + " " + probe.reason);
        assert.equal(probe.editor.draftLength, 0, host);
        if (enable) {
          // Delay enabling past the normal click stability interval. A disabled
          // control must neither be clicked early nor redirect to a decoy.
          await page.evaluate(
            ({ editor, gate }) => {
              const control = document.querySelector(gate);
              window.enabled = false;
              document.addEventListener("click", () => {
                window.enabledAtClick = window.enabled;
              });
              document.querySelector(editor).addEventListener(
                "input",
                () => {
                  setTimeout(() => {
                    control.classList.remove(
                      "disabled",
                      "ds-button--disabled",
                      "SendButton_disabled__v1PnQ",
                      "SendButton_sendNot__sUMPk",
                    );
                    control.removeAttribute("aria-disabled");
                    window.enabled = true;
                  }, 550);
                },
                { once: true },
              );
            },
            { editor, gate },
          );
        }
        const result = await send(enable ? 3000 : 700);
        if (enable) {
          assert.equal(result.waiting, true, host + " " + result.error);
          assert.equal(
            await page.evaluate(() => window.enabledAtClick),
            true,
            host,
          );
        } else {
          assert.equal(result.unsent, true, host);
          assert.match(result.error, /启用发送按钮/, host);
        }
        assert.equal(
          await page
            .locator(editor)
            .evaluate((el) => el.value ?? el.textContent),
          prompt,
          host,
        );
        assert.deepEqual(
          await events(),
          {
            clicks: enable ? [target] : [],
            writes: [""],
            keys: [],
            authorized: enable ? 1 : 0,
          },
          host,
        );
      }
    }
    // A platform-specific exception for the app-search-bar wrapper must not
    // make actual history searches eligible for task submission.
    const historySearch = native[0].markup.replace("发送消息", "搜索历史消息");
    for (const markup of [
      native[2].markup.replace("发送消息", "搜索历史消息"),
      native[2].markup.replace("M8.3125", "M0.0000"),
      '<div role="search">' + native[2].markup + "</div>",
      native[2].markup.replace("给 DeepSeek 发送消息", "发送消息"),
    ]) {
      const state = await load(deepseek, markup);
      assert.equal(state.ready, false);
      assert.deepEqual(await events(), {
        clicks: [],
        writes: [],
        keys: [],
        authorized: 0,
      });
    }
    const ignored = await load(yuanbao, historySearch);
    assert.equal(ignored.ready, false);
    assert.deepEqual(await events(), {
      clicks: [],
      writes: [],
      keys: [],
      authorized: 0,
    });

    for (const [input, error] of [
      [
        '<textarea id="chat-input" placeholder="搜索 DeepSeek 历史"></textarea>',
        /找不到/,
      ],
      [
        '<div role="comment"><textarea id="chat-input"></textarea></div>',
        /找不到/,
      ],
      ['<div hidden><textarea id="chat-input"></textarea></div>', /找不到/],
      [
        '<textarea placeholder="输入问题"></textarea><textarea aria-label="发送消息"></textarea>',
        /多个/,
      ],
      ['<textarea id="chat-input"></textarea><textarea></textarea>', /多个/],
      [
        '<textarea placeholder="输入问题" aria-readonly="true"></textarea>',
        /只读/,
      ],
      ['<textarea id="chat-input" disabled></textarea>', /禁用/],
    ]) {
      const probe = await load(deepseek, composer(input, button));
      assert.equal(probe.ready, false);
      assert.match(probe.reason, error);
      assert.deepEqual(await events(), {
        clicks: [],
        writes: [],
        keys: [],
        authorized: 0,
      });
    }
    for (const [markup, error] of [
      [
        composer(yuan, button + '<div role="button" title="发送">↑</div>'),
        /多个发送按钮/,
      ],
      [
        composer(
          yuan,
          button.replace("<button", '<button aria-disabled="true"'),
        ),
        /启用发送按钮/,
      ],
      [
        composer(
          yuan,
          '<button class="SendButton_sendButton__g SendButton_disabled__g">发送</button>',
        ),
        /启用发送按钮/,
      ],
      [
        composer(yuan, '<button type="submit">保存</button>') + button,
        /找不到发送按钮/,
      ],
      [
        '<div id="app"><div>' +
          yuan +
          "</div><section>" +
          button +
          "</section></div>",
        /找不到发送按钮/,
      ],
      [composer(yuan, "<form>" + button + "</form>"), /找不到发送按钮/],
      [
        composer(
          yuan,
          '<button data-action="send" aria-label="发送附件">↑</button>',
        ),
        /找不到发送按钮/,
      ],
      [
        composer(
          yuan,
          '<div data-testid="attachment-preview">照片</div>' + button,
        ),
        /已有附件/,
      ],
    ]) {
      await load(yuanbao, markup);
      const result = await send(700);
      assert.equal(result.unsent, true);
      assert.match(result.error, error);
      const { clicks, keys, writes, authorized } = await events();
      assert.deepEqual(clicks, []);
      assert.deepEqual(keys, []);
      assert.equal(authorized, 0);
      if (markup.includes("attachment-preview")) assert.deepEqual(writes, []);
    }
    await load(yuanbao, composer(yuan, button));
    await page.evaluate(() => {
      window.duringAuthorization = () =>
        document
          .querySelector(".toolbar")
          .insertAdjacentHTML("beforeend", "<button>发送</button>");
    });
    assert.match((await send()).error, /多个发送按钮/);
    assert.deepEqual((await events()).clicks, []);
    console.log(
      "Passed offline domestic composer fallbacks, nested Yuanbao/Kimi/DeepSeek controls, delayed enablement, legacy send targets, search/comment exclusion, duplicate, disabled, hidden and attachment controls, scope and final authorization.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
