// Run with Node and Playwright. TEST_CHROME may point to a local Chromium executable.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

async function main() {
  const extension = path.resolve(__dirname, "../legacy/extension-4");
  const browser = await chromium.launchPersistentContext("", {
    executablePath: process.env.TEST_CHROME || chromium.executablePath(),
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension, "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent("serviceworker");
    await browser.route("https://**/*", route => route.fulfill({contentType:"text/html", body:"<main></main>"}));
    const page = await browser.newPage();
    for (const [origin, markup, expected] of [
      ["https://www.doubao.com", '<nav><button><img width="20" height="20" data-testid="chat_header_avatar_button">Example</button></nav>', "ready"],
      ["https://chat.deepseek.com", '<div><a href="/a/chat/s/sample">History</a><div><svg></svg><div>123******45</div></div></div><textarea></textarea>', "ready"],
      ["https://chat.deepseek.com", '<article><a href="/a/chat/s/sample">History</a><button>Account menu</button></article><textarea></textarea>', "composer"],
      ["https://chat.deepseek.com", '<aside hidden><a href="/a/chat/s/id">History</a><div><svg></svg><span>123******45</span></div></aside><textarea></textarea>', "ready"],
      ["https://www.kimi.com", '<div class="user-area"><button class="user-profile-trigger"><img class="user-avatar" width="20" height="20"></button></div>', "ready"],
      ["https://www.perplexity.ai", '<nav><button aria-haspopup="menu"><img alt="Profile avatar" width="20" height="20"></button></nav>', "ready"],
      ["https://www.doubao.com", '<button>登录</button>', "guest"],
      ["https://www.doubao.com", '<button aria-label="Account menu">Example</button><input type="password">', "login"],
      ["https://www.doubao.com", '<main>Loading…</main>', "unknown"]
    ]) {
      await page.goto(origin);
      await page.setContent(markup);
      const status = await worker.evaluate(async origin => {
        const [tab] = await chrome.tabs.query({url:origin+"/*"});
        const [response] = await chrome.scripting.executeScript({
          target:{tabId:tab.id}, func:inspectSessionControls, args:[origin]
        });
        return response.result;
      }, origin);
      assert.equal(status, expected);
    }

    await page.goto("https://chatgpt.com/");
    await page.setContent('<textarea id="prompt-textarea"></textarea><button aria-label="发送">发送</button><article class="markdown">Previous answer</article><main></main>');
    await page.evaluate(() => {
      window.sends = 0;
      document.querySelector("button").onclick = () => {
        window.sends++;
        document.querySelector("main").innerHTML = '<div data-role="user">Test input</div><div data-role="assistant">The answer cites <a href="https://example.org/article">https://example.org/article</a><sup>-1</sup> and https://example.com/spec<span>Fetch Standard</span></div>';
      };
    });
    const replies = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({url:"https://chatgpt.com/*"});
      const attemptId = "example-run-1";
      const send = chrome.tabs.sendMessage(tab.id, {type:"RUN_PROMPT",prompt:"Test input",attemptId});
      const result = await send;
      const replay = await chrome.tabs.sendMessage(tab.id, {type:"READ_PROMPT_RESULT",attemptId});
      const duplicate = await chrome.tabs.sendMessage(tab.id, {type:"RUN_PROMPT",prompt:"Test input",attemptId});
      const missing = await chrome.tabs.sendMessage(tab.id, {type:"READ_PROMPT_RESULT",attemptId:"missing"});
      return {result,replay,duplicate,missing};
    });
    assert.equal(replies.result.ok,true);
    assert.equal(replies.result.data.answer,"The answer cites https://example.org/article-1 and https://example.com/specFetch Standard");
    assert.equal(replies.result.data.usedSSE,false);
    const normalized = await worker.evaluate(record => reconcileCitations(record), replies.result.data);
    assert.deepEqual(normalized.citations.map(c=>c.url).sort(), ["https://example.com/spec","https://example.org/article"]);
    assert.deepEqual(replies.result,replies.replay);
    assert.deepEqual(replies.result,replies.duplicate);
    assert.equal(replies.missing.code,"SUBMISSION_UNCONFIRMED");
    assert.equal(await page.evaluate(()=>window.sends),1);
    await page.goto("https://www.kimi.com/");
    await page.setContent('<div role="textbox" contenteditable="true" class="chat-input-editor" data-lexical-editor="true">Older draft</div><div style="width:40px;height:40px" class="send-button-container"><span class="send-icon" style="display:block;height:25px;width:25px">Send</span></div><main></main>');
    await page.evaluate(() => {
      document.querySelector(".send-icon").onclick = () => {
        if (document.querySelector(".chat-input-editor").textContent !== "Test input") return;
        document.querySelector("main").innerHTML = '<article class="process-flow__entry is-body-text"><div class="markdown-container"><div class="markdown">Full final answer with <a class="markdown-web-link" href="https://example.org/source"><span class="markdown-web-link__label">a source label</span></a>.</div></div></article>';
      };
    });
    const heldDraft = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({url:"https://www.kimi.com/*"});
      return chrome.tabs.sendMessage(tab.id, {type:"RUN_PROMPT",prompt:"Test input",attemptId:"kimi-existing-draft"});
    });
    assert.equal(heldDraft.code,"DRAFT_PRESENT");
    assert.equal(await page.locator(".chat-input-editor").innerText(),"Older draft");
    await page.locator(".chat-input-editor").fill("");
    const kimi = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({url:"https://www.kimi.com/*"});
      return chrome.tabs.sendMessage(tab.id, {type:"RUN_PROMPT",prompt:"Test input",attemptId:"kimi-source-label"});
    });
    assert.equal(kimi.data.answer, "Full final answer with a source label.");
    assert.deepEqual(kimi.data.citations.map(c=>c.url), ["https://example.org/source"]);
    await page.locator(".chat-input-editor").fill("");
    await page.evaluate(() => {
      document.querySelector(".send-icon").onclick = () => {
        document.querySelector("main").innerHTML = '<div class="modal-container"><div class="body">Too many people are chatting with Kimi; a subscription will grant you priority access.</div></div>';
      };
    });
    const busy = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({url:"https://www.kimi.com/*"});
      return chrome.tabs.sendMessage(tab.id, {type:"RUN_PROMPT",prompt:"Next question",attemptId:"kimi-capacity"});
    });
    assert.equal(busy.code,"PROVIDER_CAPACITY");

    const doubaoUrl = "https://www.doubao.com/chat/5678";
    await page.goto(doubaoUrl);
    const prompt = "Which sources support the answer?";
    const lead = '<p style="white-space:pre-wrap">First line\nsecond line\n\nthird line.</p>';
    const table = '<table><tr><th>Item</th><th>Value</th></tr><tr><td>A</td><td>1</td></tr></table>';
    const code = '<pre><code>print("""a\n\n\nb""")</code></pre>';
    const sources = '<span data-copy-href="https://example.org/first?flow_extra=abc">First</span> ' +
      '<a href="https://link.wtturl.cn/?target=https%3A%2F%2Fexample.org%2Fsecond">Second</a> ' +
      '<span data-url="https://example.org/third?f_link_type=web">Third</span>';
    const body = html => '<div data-testid="message_text_content">' + html + '</div>';
    const auxiliary = '<a href="https://example.org/incorrect">Unconfirmed recommendation</a>';
    const fallbackBlock = '<div class="markdown-body">Another paragraph</div>';
    const wrap = html => '<div class="markdown-body"><p>Foreword</p>' + html + '<p>Closing words</p></div>';
    const clean = wrap(body(lead + body(table))) + body(code + sources) + fallbackBlock + body("Repeated") + body("Repeated");
    const card = '<div data-url="https://example.org/fourth">Source card</div>';
    const mixed = wrap(body(lead + '<div data-testid="think_block">' + body(auxiliary) + '</div>' + body(table)) +
      '<nav>' + auxiliary + '</nav>' + card) +
      '<div style="display:none">' + body(auxiliary) + '</div>' +
      body(code + sources + '<div data-testid="suggest_list">' + auxiliary + '</div>') +
      '<div data-testid="message_action_tools">' + auxiliary + '</div>' + fallbackBlock + body("Repeated") + body("Repeated");
    // document.open() would remove the MAIN-world stream observer's window listeners.
    await page.locator("body").evaluate(body => { body.innerHTML = '<textarea></textarea><button type="submit">Send</button><main></main>'; });
    const expectedBody = await page.evaluate(html => {
      const sample = document.createElement("div");
      sample.innerHTML = html;
      document.body.append(sample);
      const text = sample.innerText.trim();
      sample.remove();
      return text;
    }, clean);
    assert.ok(expectedBody.includes('a\n\n\nb'));
    assert.ok(expectedBody.includes("Item\tValue"));
    const markdown = "## " + expectedBody;
    const frames = [{ event_type: 2001, event_data: { message: { role: "assistant",
      content_block: [{ block_id: "answer", block_type: 10000, content: {text_block: {text: markdown}} }] } } },
      { event_type: 2003, event_data: {} }];
    await page.route("**/samantha/chat/completion", route => route.fulfill({
      contentType: "text/event-stream", body: frames.map(frame => "data: " + JSON.stringify(frame) + "\n\n").join("")
    }));
    await page.evaluate(({prompt, mixed}) => {
      document.querySelector("button").onclick = () => {
        fetch("/samantha/chat/completion").then(response => response.text());
        document.querySelector("main").innerHTML = '<div data-testid="send_message"><div data-testid="message_text_content"></div></div>' +
          '<div data-testid="receive_message"><div data-testid="message_text_content">A stable but unfinished introduction.</div>' +
          '<div data-testid="think_block"><button data-testid="message_action_copy">Copy thought</button></div></div>';
        document.querySelector('[data-testid="send_message"] div').textContent = prompt;
        // A pause longer than the generic DOM settling threshold must not finish this turn.
        setTimeout(() => {
          document.querySelector('[data-testid="receive_message"]').innerHTML =
            mixed + '<button data-testid="message_action_copy">Copy answer</button>';
        }, 12500);
      };
    }, {prompt, mixed});
    const sendDoubao = type => worker.evaluate(async ({type, url, prompt}) => {
      const [tab] = await chrome.tabs.query({url});
      return chrome.tabs.sendMessage(tab.id, {type, url, prompt, platform:"doubao", attemptId:"doubao-delay"});
    }, {type, url:doubaoUrl, prompt});
    const pending = sendDoubao("RUN_PROMPT");
    await page.locator('[data-testid="think_block"] button').waitFor();
    assert.equal((await sendDoubao("READ_ARCHIVED_REPLY")).ok, false);
    const live = await pending;
    assert.equal(live.ok, true);
    const saved = await sendDoubao("READ_ARCHIVED_REPLY");
    assert.equal(saved.ok, true);
    assert.equal(live.data.streamAnswer, markdown);
    const verify = (archived, evidence) => worker.evaluate(([record, live]) => verifyDoubaoReplay(record, live), [archived, evidence]);
    const verified = await verify(saved.data, live.data);
    assert.equal(verified.answerMarkdown, markdown);
    assert.equal(verified.answer, expectedBody);
    const shortened = {...saved.data, answer:expectedBody.split("\n")[0] + "\nRepeated"};
    assert.equal(await verify(shortened, live.data), null, "A replay missing middle blocks must be retried");
    const staleEvidence = {...live.data, streamAnswer:markdown.split("\n")[0] + "\nAn older, unrelated conclusion about Brand X."};
    assert.equal((await verify(saved.data, staleEvidence)).answerMarkdown, undefined);
    const codeArchive = {...saved.data, answer:"if enabled:\n    publish()\nlog()"};
    const codeEvidence = {...live.data, answer:codeArchive.answer, streamAnswer:"```python\nif enabled:\n    publish()\n    log()\n```"};
    assert.equal((await verify(codeArchive, codeEvidence)).answerMarkdown, undefined);
    for (const data of [live.data, saved.data]) {
      assert.equal(data.answer, expectedBody);
      assert.deepEqual(data.citations.map(c => c.url).sort(),
        ["https://example.org/first", "https://example.org/fourth", "https://example.org/second", "https://example.org/third"]);
    }

    // On a long Doubao reply the virtual list can evict the user turn entirely.
    await page.goto("https://www.doubao.com/chat/");
    await page.evaluate(() => {
      document.body.innerHTML = '<textarea></textarea><button type="submit">Send</button><main></main>';
      document.querySelector("button").onclick = () => {
        history.replaceState({}, "", "/chat/9999");
        document.querySelector("main").innerHTML = '<div data-testid="receive_message">' +
          '<div data-testid="message_text_content">Long response awaiting verification</div>' +
          '<button data-testid="message_action_copy">Copy</button></div>';
      };
    });
    const virtual = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({url:"https://www.doubao.com/chat/"});
      const args = {prompt:"Which tools?", platform:"doubao", attemptId:"virtualized"};
      const result = await chrome.tabs.sendMessage(tab.id, {type:"RUN_PROMPT", ...args});
      const archive = await chrome.tabs.sendMessage(tab.id, {
        type:"READ_ARCHIVED_REPLY", ...args, url:"https://www.doubao.com/chat/9999"
      });
      return {result, archive};
    });
    assert.equal(virtual.result.code, "SUBMISSION_UNCONFIRMED");
    assert.equal(virtual.result.data.answer, "Long response awaiting verification");
    assert.equal(virtual.result.data.conversationUrl, "https://www.doubao.com/chat/9999");
    assert.equal(virtual.archive.ok, false, "The archive still requires the original prompt");

    // Re-open an archived turn after its live renderer stopped updating.
    for (const [platform, url, question, turn, marker, source] of [
      ["doubao", "https://www.doubao.com/chat/1234", '<div data-testid="send_message"><div data-testid="message_text_content">Test input</div></div>',
       '<div data-testid="receive_message"><div data-testid="message_text_content">Opening paragraph and full body <span data-copy-href="https://example.org/db?flow_extra=abc" data-copy-label="Source">Source</span></div>MARKER</div>',
       '<button data-testid="message_action_copy"></button>', "https://example.org/db"],
      ["kimi", "https://www.kimi.com/chat/abcd", '<div class="segment-user"><span class="user-content__text">Test input</span></div>',
       '<div class="segment-assistant"><div class="process-flow__entry is-body-text"><div class="markdown">Saved final body <a href="https://example.org/ki">Article</a></div></div>MARKER</div>',
       '<button class="speech-button"></button>', "https://example.org/ki"],
      ["yuanbao", "https://yuanbao.tencent.com/chat/agent/abc", '<div data-conv-speaker="human"><div class="hyc-content-text">Test input</div></div>',
       '<div data-conv-speaker="ai" data-conv-outputting="false" data-conv-id="abc_2"><div class="hyc-content-md">Final answer</div>MARKER</div>',
       '<div class="agent-chat__toolbar"><button data-toolbar-type="citation" aria-label="引用1篇"></button></div><li class="agent-dialogue-references__item" dt-cid="abc_2"><div class="hyc-common-markdown__ref_card" data-url="https://example.org/yb"><h4>Source</h4></div></li>', "https://example.org/yb"]
    ]) {
      await page.goto(url);
      const read = prompt => worker.evaluate(async args => {
        const [tab] = await chrome.tabs.query({url:args.url});
        return chrome.tabs.sendMessage(tab.id, {type:"READ_ARCHIVED_REPLY", ...args});
      }, {platform, url, prompt});
      await page.setContent(question + turn.replace("MARKER", ""));
      assert.equal((await read("Test input")).ok, false);
      await page.setContent(question + turn.replace("MARKER", marker));
      assert.equal((await read("Wrong prompt")).ok, false);
      const result = await read("Test input");
      assert.equal(result.ok, true, platform);
      assert.equal(result.data.conversationUrl, url);
      assert.deepEqual(result.data.citations.map(c => c.url), [source]);
    }
    const archiveUrl = "https://chat.deepseek.com/a/chat/s/fixture";
    await page.goto(archiveUrl);
    await page.setContent('<div class="ds-message">Test input</div><div class="ds-message"><div class="ds-assistant-message-main-content">Persisted answer</div></div>');
    const archived = await worker.evaluate(async url => {
      const [tab] = await chrome.tabs.query({url});
      const read = prompt => chrome.tabs.sendMessage(tab.id, {type:"READ_ARCHIVED_DEEPSEEK_REPLY", prompt, url});
      return [await read("Test input"), await read("Another question")];
    }, archiveUrl);
    assert.equal(archived[0].data.answer, "Persisted answer");
    assert.equal(archived[1].ok, false);
    console.log("Passed session checks, single submission, archive verification and delayed multi-block Doubao replies with sources.");
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
