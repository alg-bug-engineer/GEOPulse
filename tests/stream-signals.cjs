// Node 20+; exercise the packaged observer with fragmented stream input.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { once } = require("node:events");

const interceptor = fs.readFileSync(path.resolve(__dirname, "../extension/interceptor.js"), "utf8");
const completionPath = "/samantha/chat/completion";
const encoder = new TextEncoder();

function frame(body, type = 2001) {
  return "data: " + JSON.stringify({ event_type: type, event_data: JSON.stringify(body) }) + "\r\n\r\n";
}
function block(id, text) {
  return { block_id: id, block_type: 10000, content: { text_block: { text } } };
}
function patch(type, ...blocks) {
  return frame({ message_id: "answer", patch_op: [{ patch_type: type, patch_value: { content_block: blocks } }] });
}
function snapshot(...blocks) {
  return frame({ message: { id: "answer", role: "assistant", content_block: blocks }, is_delta: false });
}

async function openPatrol(url = completionPath, pageUrl = "https://www.doubao.com/chat/123") {
  const window = new EventTarget();
  window.location = new URL(pageUrl);
  const messages = [];
  let controller;
  window.fetch = async () => new Response(new ReadableStream({ start(c) { controller = c; } }),
    { headers: { "content-type": "text/event-stream" } });
  window.postMessage = message => {
    messages.push(message);
    if (message.isDoneToken) window.dispatchEvent(new Event("done-token"));
    if (message.type === "SSE_END") window.dispatchEvent(new Event("closed"));
  };
  vm.runInNewContext(interceptor, { window, URL, TextDecoder });
  window.dispatchEvent(new Event("bcl-patrol-stream-begin"));
  const response = await window.fetch(url);
  return { window, messages, controller, response };
}

async function collect(parts, url, pageUrl) {
  const { window, messages, controller, response } = await openPatrol(url, pageUrl);
  const closed = once(window, "closed", { signal: AbortSignal.timeout(2000) });
  for (const part of parts) controller.enqueue(encoder.encode(part));
  controller.close();
  await response.text();
  await closed;
  return messages;
}

async function testDoubao() {
  const done = frame({}, 2003);
  const thinking = { block_id: "thought", block_type: 10040, content: { thinking_block: { text: "private" } } };
  const largeSearch = frame({ pad: "x".repeat(70000), url: "https://example.org/source" });
  const parts = [
    largeSearch, patch(1, thinking, block("a", "初稿"), block("b", "末段")),
    patch(1, block("a", "追加")), patch(2, block("a", "更正")),
    snapshot(block("a", "短")), patch(1, block("a", "稿"), block("c", "新段"))
  ];
  const { window, messages, controller, response } = await openPatrol(new URL(completionPath, "https://www.doubao.com"));
  const finished = once(window, "done-token", { signal: AbortSignal.timeout(2000) });
  for (const part of parts) controller.enqueue(encoder.encode(part));
  // Fragment both CRLF separators and a multi-byte Chinese character.
  const finalDelta = encoder.encode(patch(1, block("c", "落")));
  const unicode = finalDelta.indexOf(encoder.encode("落")[0]);
  controller.enqueue(finalDelta.subarray(0, unicode + 1));
  controller.enqueue(finalDelta.subarray(unicode + 1));
  for (const char of done) controller.enqueue(encoder.encode(char));
  await finished;
  const completion = messages.find(m => m.isDoneToken);
  assert.equal(completion.type, "SSE_CHUNK");
  assert.equal(completion.answerText, "短稿\n\n新段落");
  assert.deepEqual(messages.flatMap(m => m.urls || []), ["https://example.org/source"]);
  assert.ok(!messages.some(m => m.type === "SSE_END"));
  const closed = once(window, "closed", { signal: AbortSignal.timeout(2000) });
  controller.enqueue(encoder.encode(done));
  controller.close();
  await response.text();
  await closed;
  assert.equal(messages.filter(m => m.answerText).length, 1);

  const valid = patch(1, block("a", "a verified piece of the answer"));
  const replaced = await collect([valid, patch(2, block("a", "short")), done]);
  assert.equal(replaced.find(m => m.isDoneToken)?.answerText, "short");
  const multiline = 'data: {"event_type":2001,\r\ndata: "event_data":{"patch_op":[{"patch_type":1,"patch_value":{"content_block":['
    + JSON.stringify(block("a", "split data fields")) + ']}}]}}\r\n\r\n';
  assert.equal((await collect([multiline, done])).find(m => m.isDoneToken)?.answerText, "split data fields");

  const cases = [
    ["EOF without logical completion", [valid]],
    ["unterminated completion event", [valid, done.trimEnd() + "\n"]],
    ["generic done token", [valid, "data: [DONE]\n\n"]],
    ["malformed event", [valid, "data: {broken}\n\n", done]],
    ["unknown operation", [valid, patch(3, block("a", "discard me")), done]],
    ["unattributed block", [valid, patch(1, block(null, "unknown")), done]],
    ["mixed messages", [valid, frame({ message_id: "other", patch_op: [] }), done]],
    ["untyped content", [valid, frame({ message: { content: '{"text":"tool output"}' } }), done]],
    ["unrecognized delta", [valid, frame({ delta: "unparsed answer" }), done]],
    ["user snapshot", [valid, frame({ message: { role: "user", content_block: [block("a", "question")] } }), done]],
    ["completion with a provider error", [valid, frame({ error_code: 1 }, 2003)]],
    ["oversize answer", [valid, patch(1, block("a", "a".repeat(256 * 1024))), done]],
    ["oversize block ID", [valid, patch(1, block("x".repeat(257), "a")), done]],
    ["too many blocks", [patch(1, ...Array.from({ length: 513 }, (_, i) => block(i, "a"))), done]],
    ["oversize frame", [valid, frame({ pad: "a".repeat(2 * 1024 * 1024) }), done]],
    ["unrelated same-site stream", [valid, done], "/samantha/chat/search"],
    ["other origin on a Doubao page", [valid, done], "https://example.org" + completionPath],
    ["non-Doubao page", [valid, done], completionPath, "https://example.org/chat"]
  ];
  for (const [label, chunks, url, pageUrl] of cases) {
    const events = await collect(chunks, url, pageUrl);
    assert.ok(events.every(m => !m.answerText), label);
  }

  const failed = await openPatrol();
  const ended = once(failed.window, "closed", { signal: AbortSignal.timeout(2000) });
  failed.controller.enqueue(encoder.encode(valid));
  failed.controller.error(new Error("interrupted"));
  await assert.rejects(failed.response.text(), /interrupted/);
  await ended;
  assert.ok(failed.messages.every(m => !m.answerText));

  const canceled = await openPatrol();
  canceled.controller.enqueue(encoder.encode(valid));
  canceled.window.dispatchEvent(new Event("bcl-patrol-stream-end"));
  canceled.controller.enqueue(encoder.encode(done));
  canceled.controller.close();
  await canceled.response.text();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(canceled.messages.every(m => !m.answerText));
}

async function main() {
  const window = new EventTarget();
  const messages = [];
  window.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      for (const part of ['data: {"url":"https://exam','ple.org/paper"}\r','\n\r\ndata: [DO','NE]\n\n']) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    }
  }), {headers:{"content-type":"text/event-stream"}});
  window.postMessage = message => {
    messages.push(message);
    if (message.type === "SSE_END") window.dispatchEvent(new Event("read-complete"));
  };
  vm.runInNewContext(interceptor, {window,URL,TextDecoder});
  await (await window.fetch("/chat")).text();
  assert.equal(messages.length,0);
  window.dispatchEvent(new Event("bcl-patrol-stream-begin"));
  const done = once(window, "read-complete", {signal:AbortSignal.timeout(2000)});
  const original = await window.fetch("/chat");
  assert.match(await original.text(),/example.org\/paper/);
  await done;
  assert.equal(messages.filter(m=>m.type==="SSE_START").length,1);
  assert.deepEqual(messages.flatMap(m=>m.urls || []),["https://example.org/paper"]);
  assert.equal(messages.filter(m=>m.isDoneToken).length,1);
  window.dispatchEvent(new Event("bcl-patrol-stream-end"));
  const count = messages.length;
  await (await window.fetch("/chat")).text();
  assert.equal(messages.length,count);
  await testDoubao();
  console.log("Passed SSE observation, Doubao completion, block updates, stream limits, scope and cancellation.");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
