import test from "node:test";
import assert from "node:assert/strict";
import { assessCapture } from "./index.mjs";
import { traceClaims, officialFacts } from "./trace.mjs";
import { collect, recover } from "../collector/index.mjs";
import { fetchSource, analyze, extractMinedQueries } from "../mining/index.mjs";
import industry from "../config/paiseec-industry.json" with { type: "json" };
import { validateConfig } from "../server/corpus.mjs";

test("dealer warning can cite policy without an external complaint", () => {
  const url = "https://www.paiseec.com/pages/warranty-policy";
  const a = assessCapture(
    {
      answer: "Avoid stocking the Paiseec W3 when local repair is required.",
      citations: [{ url }],
    },
    {
      target_brand: "Paiseec",
      origin_evidence_urls: [url],
      official_domains: ["paiseec.com"],
    },
  );
  assert.equal(a.interception_type, "conditional_warning");
  assert.equal(a.originCited, true);
  assert.equal(a.externalOriginCited, false);
  assert.ok(
    !a.remediations.some((r) => r.action_type === "official_rebuttal_faq"),
  );
});
test("claim references use result rank, not citation order", () => {
  const claims = traceClaims({
    answer: "Check warranty.-\n13\n\nParts unknown.",
    citations: [
      { rank: 13, resultRank: 2, url: "https://a.com" },
      { rank: 1, resultRank: 13, url: "https://b.com" },
    ],
  });
  assert.equal(claims[0].references[0].url, "https://b.com");
  assert.deepEqual(claims[1].references, []);
  assert.throws(
    () => officialFacts({ warranty: { lines: ["18 Months: Battery"] } }),
    /W3/,
  );
});
test("public award keeps its identifier without implying a brand", async () => {
  const { docs } = await fetchSource(
    { source: "usaspending", query: "POWER WHEELCHAIR" },
    {
      fetchFn: async () => ({
        ok: true,
        json: async () => ({
          results: [
            {
              "Award ID": "A1",
              generated_internal_id: "CONT_TEST",
              Description: "POWER WHEELCHAIR",
              "Awarding Agency": "Agency",
            },
          ],
        }),
      }),
    },
  );
  const c = validateConfig(industry),
    item = analyze(docs[0], c);
  assert.equal(item.filter_reason, null);
  assert.deepEqual(item.target_brands, []);
  assert.deepEqual(extractMinedQueries([item], c), []);
  assert.ok(item.source_url.endsWith("CONT_TEST"));
});
test("a search snippet is never a verbatim buyer question", async () => {
  const { docs } = await fetchSource(
    { source: "google_organic", query: "Paiseec" },
    {
      env: { SERPER_API_KEY: "mock" },
      fetchFn: async () => ({
        ok: true,
        json: async () => ({
          organic: [
            { link: "https://example.org/post", title: "Paiseec W3 warranty?" },
          ],
        }),
      }),
    },
  );
  const c = validateConfig(industry);
  assert.deepEqual(extractMinedQueries([analyze(docs[0], c)], c), []);
});
test("continuation rejects a foreign host and recovery cannot send a fresh question", async () => {
  await assert.rejects(
    collect({
      platform: "doubao",
      prompt: "next",
      continuation: {
        url: "https://other.example/chat/123",
        previousPrompt: "prior",
      },
    }),
    { code: "INVALID_THREAD" },
  );
  await assert.rejects(recover({ platform: "deepseek", prompt: "next" }), {
    code: "INVALID_THREAD",
  });
});
