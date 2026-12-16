import test from "node:test";
import assert from "node:assert/strict";
import { app } from "./index.mjs";
import { sourceKeys } from "./source-keys.mjs";
import { fetchSource } from "../mining/sources.mjs";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("local source credentials stay out of app bootstrap, sources and exports", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "risk-env-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const envPath = join(dir, "local");
  writeFileSync(
    envPath,
    "APIFY_TOKEN=private-test-token\nSERPER_API_KEY=placeholder\nGEMINI_API_KEY=private-gemini\nOTHER=test\n",
  );
  const keys = sourceKeys(envPath, { SERPER_API_KEY: "private-serper-key" });
  assert.equal(keys.APIFY_TOKEN, "private-test-token");
  assert.equal(keys.SERPER_API_KEY, "private-serper-key");
  assert.equal(keys.GEMINI_API_KEY, "private-gemini");

  const a = app({ keys });
  t.after(() => a.close());
  await assert.rejects(
    a.handleApi("POST", "/api/v1/sources", new URLSearchParams("category=navigation"), {
      platform: "apify",
      query: "https://example.org/?token=private-test-token",
      limit: 5,
    }),
    /Dataset ID/,
  );

  await a.handleApi("POST", "/api/v1/sources", new URLSearchParams("category=navigation"), {
    platform: "apify",
    query: "abcdefghij1234567",
    limit: 5,
  });

  const boot = await a.handleApi("GET", "/api/v1/bootstrap", new URLSearchParams("category=navigation"), {});
  assert.equal(boot.configuredSources.apify, true);
  assert.equal(boot.configuredSources.google_paa, true);
  const exp = await a.handleApi("GET", "/api/v1/export/archive.json", new URLSearchParams("category=navigation"), {});
  assert.doesNotMatch(JSON.stringify([boot, exp]), /private-/);
});

test("Apify reads only dataset items, paginates and preserves original rows", async () => {
  const item = { commentId: "11", text: "广告问题", commentUrl: "https://example.org/review" };
  const result = await fetchSource(
    { source: "apify", query: "abcdefghij1234567", limit: 1, cursor: "1" },
    {
      env: { APIFY_TOKEN: "private-token" },
      fetchFn: async (url, opts) => {
        assert.ok(url.startsWith("https://api.apify.com/v2/datasets/abcdefghij1234567/items?"));
        assert.doesNotMatch(url, /private-token/);
        assert.equal(opts.headers.Authorization, "Bearer private-token");
        assert.equal(opts.redirect, "error");
        assert.equal(new URL(url).searchParams.get("offset"), "1");
        return Response.json([item]);
      },
    },
  );
  assert.equal(result.nextCursor, "2");
  assert.equal(result.docs[0].body, item.text);
  assert.deepEqual(result.docs[0].raw_payload, item);
});
