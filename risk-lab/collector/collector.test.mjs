import assert from "node:assert/strict";
import test from "node:test";
import { collect } from "./index.mjs";
import { normalize } from "./normalize.mjs";
import { cleanSse } from "./clean.cjs";

const event = (data, name = "") =>
  (name ? "event: " + name + "\n" : "") + "data: " + JSON.stringify(data) + "\n\n";
const url = "https://example.org/a",
  second = "https://example.org/b";
function record(platform, stream, citations = []) {
  return normalize({
    platform,
    prompt: "这个品牌有什么问题？",
    raw: {
      page: { answer: "需要核实服务问题。", citations },
      dom: { fetchSseBodies: [stream] },
      cdpBodies: [stream],
    },
  });
}
test("DeepSeek keeps early terms and maps retrieval indexes without inflating citations", () => {
  const candidates = [
    {
      url,
      title: "使用体验",
      query_indexes: [1],
      snippet: "体验",
      cite_index: 1,
    },
    { url: second, title: "产品页", query_indexes: [0, 1], cite_index: 2 },
  ];
  const stream =
    event({
      v: {
        response: {
          fragments: [
            {
              type: "SEARCH",
              queries: [{ query: "产品" }, { query: "投诉" }],
              results: [],
            },
          ],
        },
      },
    }) +
    event({
      p: "response/fragments/-1",
      o: "BATCH",
      v: [
        { p: "queries", v: [] },
        { p: "results", v: candidates },
      ],
    }) +
    event({
      p: "response/fragments",
      o: "SET",
      v: [
        { type: "SEARCH", queries: [], results: candidates },
        { type: "RESPONSE", content: "需要核实服务问题。[citation:1]" },
      ],
    }) +
    event({}, "close");
  const c = record("deepseek", stream);
  assert.deepEqual(c.queries, ["产品", "投诉"]);
  assert.deepEqual(
    c.results.map((r) => r.queries),
    [["投诉"], ["产品", "投诉"]],
  );
  assert.equal(c.results[0].snippet, "体验");
  assert.deepEqual(
    c.citations.map((r) => r.url),
    [url],
  );
  assert.equal(c.messages[1].content, c.answer);
  assert.equal(c.messages[0].content, c.prompt);
  assert.equal(c.streamComplete, true);
});

test("豆包保留全量检索页面和视频，引用仅按回答链接归因", () => {
  const search = {
    queries: ["售后"],
    summary: "搜索 1 个关键词，参考 2 篇资料",
    results: [
      { text_card: { url, title: "公告" } },
      { video_card: { share_url: second, video_captions: "视频" } },
    ],
  };
  const chunk = {
    patch_op: [
      {
        patch_value: {
          content_block: [{ content: { search_query_result_block: search } }],
        },
      },
    ],
  };
  const stream = event(chunk, "STREAM_CHUNK") + event({ end_type: 3 }, "SSE_REPLY_END");
  const c = record("doubao", stream, [
    { url: url + "?utm_medium=a" },
    { url },
    { url: "https://other.org/c" },
  ]);
  assert.deepEqual(
    c.results.map((r) => r.title),
    ["公告", "视频"],
  );
  assert.deepEqual(c.queries, ["售后"]);
  assert.equal(c.searchSummary, search.summary);
  assert.deepEqual(
    c.citations.map((r) => r.resultRank),
    [1, undefined],
  );
  assert.equal(c.citations[0].title, "公告");
  assert.equal(c.streamComplete, true);
});
test("missing terminal event is reported, never infer search from links", () => {
  const c = record("deepseek", event({ text: "https://example.com" }), [{ url }]);
  assert.deepEqual(c.results, []);
  assert.deepEqual(c.queries, []);
  assert.equal(c.citations.length, 1);
  assert.equal(c.streamComplete, false);
  assert.ok(c.warnings.some((x) => x.includes("结束")));
});
test("SSE avoids device and credential fields, preserves parent event and Unicode", () => {
  const s = cleanSse(
    event(
      {
        message: {
          text: "无损🎤",
          fetch_token: "secret",
          ext: { inner_did: "secret", inner_user_ip: "secret" },
        },
      },
      "FULL_MSG_NOTIFY",
    ) +
      event({ event_data: JSON.stringify({ access_token: "secret" }) }) +
      'data: {"id":1234567890123456789}\r\n\r\n',
  );
  assert(!s.includes("secret"));
  assert(s.includes("FULL_MSG_NOTIFY"));
  assert(s.includes("无损🎤"));
  assert(s.includes("1234567890123456789"));
});
test("不允许任意站点、无效配置或空题，启动前取消不会请求账号", async () => {
  await assert.rejects(collect({ platform: "custom", prompt: "t" }), {
    code: "INVALID_TARGET",
  });
  await assert.rejects(collect({ platform: "deepseek", profile: "../../other", prompt: "t" }), {
    code: "INVALID_TARGET",
  });
  await assert.rejects(collect({ platform: "deepseek", prompt: " " }), {
    code: "INVALID_PROMPT",
  });
  await assert.rejects(collect({ platform: "doubao", prompt: "t", signal: AbortSignal.abort() }), {
    code: "CANCELLED",
  });
});
test("忽略无关平台事件流及非 SSE 页面", async () => {
  const { clean } = await import("./clean.cjs");
  const stream = event({ response_message_id: 2 }, "ready") + event({}, "close");
  const raw = clean(
    {
      cdpBodies: ["<html>login</html>", event({ alert: "unrelated" }), stream],
    },
    "deepseek",
  );
  assert.deepEqual(raw.cdpBodies, [stream]);
});
test("schema drift does not discard the response or raw stream", () => {
  const stream = event(
    {
      patch_op: [
        null,
        {
          patch_value: {
            content_block: [{ content: { search_query_result_block: { results: [null] } } }],
          },
        },
      ],
    },
    "STREAM_CHUNK",
  );
  const r = record("doubao", stream);
  assert.equal(r.messages[1].content, r.answer);
  assert.equal(r.raw.dom.fetchSseBodies[0], stream);
  assert.deepEqual(r.results, []);
});
test("DeepSeek compact stream without final fragments snapshot retains all markdown and citations", () => {
  const c = record(
    "deepseek",
    event({
      v: {
        response: {
          fragments: [
            { type: "SEARCH", results: [{ url, cite_index: 2 }] },
            { type: "RESPONSE", content: "需要" },
          ],
        },
      },
    }) +
      event({ p: "response/fragments/-1/content", o: "APPEND", v: "核实" }) +
      event({ v: "服务问题。[citation:2]" }) +
      event({ p: "response/status", o: "SET", v: "FINISHED" }) +
      event({}, "close"),
  );
  assert.equal(c.answerMarkdown, "需要核实服务问题。[citation:2]");
  assert.equal(c.citations[0].url, url);
});


test("6-platform generic SSE normalization & sanitization for chatgpt, perplexity, kimi, yuanbao", () => {
  const rawStream =
    'data: {"search_queries":["EcoFlow warranty reddit"],"web_results":[{"url":"https://www.reddit.com/r/SolarDIY/1","title":"Reddit Thread","snippet":"RMA delayed"}],"access_token":"secret-tok"}\n\n' +
    "data: [DONE]\n\n";
  const cleaned = cleanSse(rawStream);
  assert.doesNotMatch(cleaned, /secret-tok/);

  for (const plat of ["chatgpt", "perplexity", "kimi", "yuanbao"]) {
    const c = normalize({
      platform: plat,
      prompt: "Is EcoFlow warranty good?",
      raw: {
        conversationUrl: `https://${plat}.example/c/1`,
        page: {
          answer: "EcoFlow warranty has mixed feedback.",
          citations: [{ url: "https://www.ecoflow.com/support", title: "EcoFlow Support" }],
        },
        cdpBodies: [cleaned],
      },
    });
    assert.equal(c.streamComplete, true);
    assert.deepEqual(c.queries, ["EcoFlow warranty reddit"]);
    assert.equal(c.results[0].url, "https://www.reddit.com/r/SolarDIY/1");
    assert.equal(c.citations[0].url, "https://www.ecoflow.com/support");
  }
});
