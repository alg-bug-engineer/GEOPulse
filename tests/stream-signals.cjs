// Node 20+; exercise the packaged observer with fragmented stream input.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { once } = require("node:events");

async function main() {
  const window = new EventTarget();
  const messages = [];
  const encoder = new TextEncoder();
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
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,"../extension/interceptor.js"), "utf8"), {window,URL,TextDecoder});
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
  console.log("Passed split URL, split completion signal, original response intact and no observation outside a patrol.");
}
main().catch(error=>{console.error(error);process.exitCode=1;});
