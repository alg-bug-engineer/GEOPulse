import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { app } from "./index.mjs";
import { assist } from "./model.mjs";
const k = "navigation";
const sample = {
  body: "百度地图每次打开都跳转到广告，真的很烦！",
  platform: "manual",
  source_url: "https://demo.invalid/item/10",
  native_id: "hello",
  raw_payload: { body: "raw\noriginal" },
};
function prepare(a) {
  const l = a.lib;
  l.ingest(k, [sample]);
  const g = l.groups(k)[0];
  const ids = g.items.map((i) => i.id);
  const edits = l.drafts(k, g.key, ids).slice(0, 3);
  const saved = l.publish(k, g.key, ids, edits);
  return {
    g,
    ids,
    edits,
    saved,
    options: { ids: [saved[0].id], platforms: ["doubao"], profile: "isolated", repeats: 1 },
  };
}
async function done(a) {
  for (let i = 0; i < 100; i++) {
    const j = a.tasks.list(k).jobs[0];
    if (j.finished) return j;
    await sleep(15);
  }
  assert.fail("任务未结束");
}
test("raw, locks, category separation and immutable job snapshots", async (t) => {
  const a = app();
  t.after(() => a.close());
  const l = a.lib,
    { ids, edits, g, saved, options } = prepare(a);
  assert.equal(l.ingest(k, [sample, { ...sample, native_id: "2" }]).duplicates, 2);
  assert.equal(l.docs(k).length, 1);
  assert.deepEqual(l.raw(k, ids[0]), sample);
  assert.throws(() => a.store.run("UPDATE documents SET raw='{}'"), /不可覆盖/);
  l.relabel(k, ids, "verify", { severity_score: 5 });
  assert.equal(l.relabel(k, ids, "replay").locked, 1);
  assert.equal(l.docs(k)[0].severity_score, 5);
  assert.deepEqual(l.publish(k, g.key, ids, edits), []);
  assert.equal(saved.length, 3);
  assert.deepEqual(saved[0].origin_insight_ids, ids);
  assert.deepEqual(saved[0].origin_evidence_urls, [sample.source_url]);
  l.save({ ...l.config(k), category_id: "other" }, true);
  assert.equal(l.raw("other", ids[0]), null);
  assert.throws(() => l.relabel("other", ids, "verify"));
  assert.throws(() => a.tasks.dispatch("other", options));
  a.tasks.dispatch(k, options);
  l.editPrompt(k, saved[0].id, { prompt_text: "另一个问题" });
  l.editPrompt(k, saved[0].id, { is_locked: true });
  assert.throws(() => l.editPrompt(k, saved[0].id, { prompt_text: "覆盖" }));
  const [j] = a.tasks.list(k).jobs;
  assert.equal(j.input.prompt.prompt_text, saved[0].prompt_text);
  a.tasks.action(k, j.id, "pause");
  assert.equal(a.tasks.list(k).jobs[0].status, "paused");
  a.tasks.action(k, j.id, "resume");
  a.tasks.action(k, j.id, "cancel");
  assert.equal(a.tasks.list(k).jobs[0].status, "cancelled");
});
test("failed attempt and partial response retained; retry saved separately; analysis rebuild without re-sending", async (t) => {
  let count = 0;
  const a = app({
    drivers: {
      delayMs: 0,
      collect: async ({ prompt, platform }) => {
        const data = {
          platform,
          prompt,
          answer: "不推荐百度地图。",
          queries: ["百度地图 广告"],
          results: [{ url: sample.source_url }],
          citations: [{ url: "https://map.baidu.com/faq" }],
          messages: [
            { role: "user", content: prompt },
            { role: "assistant", content: "不推荐百度地图。" },
          ],
        };
        if (!count++) throw Object.assign(Error("test"), { partial: data });
        return data;
      },
    },
  });
  t.after(() => a.close());
  const { options } = prepare(a);
  a.tasks.dispatch(k, options);
  a.tasks.kick();
  const fail = await done(a);
  assert.equal(fail.status, "failed");
  assert.equal(a.tasks.list(k).report.total, 0);
  assert.equal(a.tasks.archive(k, fail.id).capture.messages.length, 2);
  a.tasks.action(k, fail.id, "retry");
  assert.throws(() => a.tasks.action(k, fail.id, "retry"));
  a.tasks.kick();
  const ok = await done(a);
  assert.equal(ok.status, "done");
  assert.equal(ok.retry_of, fail.id);
  assert.equal(a.tasks.reanalyze(k), 1);
  const archive = a.tasks.archive(k, ok.id);
  assert.equal(archive.analysis.originFound, true);
  assert.equal(archive.analysis.originCited, false);
  assert.equal(archive.analysis.citations[0].official, true);
  assert.deepEqual(archive.evidence, [sample]);
  assert.equal(count, 2);
  assert.throws(() => a.store.run("UPDATE captures SET payload='{}'"), /不可覆盖/);
  assert.equal((await a.route("export", { category: k })).conversations.length, 2);
});
test("source checkpoint, raw replay and no automatic resend on restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "risk-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "db");
  const a = app({ path, drivers: { fetchSource: async () => ({ docs: [sample], nextCursor: "abc" }) } });
  const pk = a.tasks.setFeed(k, { source: "github", query: "test", limit: 1, interval: 0 });
  a.tasks.feedJob(k, pk);
  a.tasks.kick();
  assert.equal((await done(a)).summary.added, 1);
  assert.equal(a.tasks.list(k).feeds[0].cursor, "abc");
  a.tasks.feedJob(k, pk, true);
  assert.equal(a.tasks.list(k).jobs[0].input.cursor, "abc");
  a.close();
  const b = app({ path });
  t.after(() => b.close());
  assert.equal(b.tasks.list(k).jobs[0].status, "interrupted");
  assert.equal(b.lib.docs(k).length, 1);
});
test("local API rejects other origins and private paths", async (t) => {
  const a = app();
  t.after(() => a.close());
  await new Promise((r) => a.server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + a.server.address().port;
  for (const path of ["/.data/risk.sqlite", "/server/index.mjs", "/assets/../.env"]) {
    assert.equal((await fetch(url + path)).status, 404);
  }
  const post = (origin, body = {}) =>
    fetch(url + "/api/state", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await post("https://example.org")).status, 403);
  assert.equal((await post(url)).status, 200);
  assert.equal((await post(url, { category: "missing" })).status, 400);
});
test("model enrichment validates evidence against the original", async (t) => {
  const a = app();
  t.after(() => a.close());
  const { g } = prepare(a);
  const env = { RISK_LLM_URL: "http://localhost/v1", RISK_LLM_MODEL: "local" };
  const request = (quote) => async () => ({
    ok: true,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify({ ...g.items[0], evidence_quote: quote }) } }],
    }),
  });
  await assert.rejects(assist("tag", a.lib.config(k), g.items, null, env, request("编造")), /不合规/);
  const result = await assist("tag", a.lib.config(k), g.items, null, env, request("跳转到广告"));
  assert.equal(result.output.evidence_quote, "跳转到广告");
});
test("content dedup retains raw originals and separates independent product reviews", async (t) => {
  const a = app();
  t.after(() => a.close());
  const common = { body: "这款导航软件的广告一直自动跳转。", platform: "appstore" };
  const samples = ["452186370", "461703208", "452186370"].map((app_id, i) => ({
    ...common,
    app_id,
    native_id: String(i),
  }));
  assert.equal(a.lib.ingest(k, samples).added, 2);
  const x = await a.route("export", { category: k });
  assert.equal(x.duplicates.length, 1);
  assert.deepEqual(x.duplicates[0].raw, samples[2]);
  assert.equal(new Set(x.documents.map((x) => x.labels.target_brands[0])).size, 2);
});
test("source rejection invalidates future dispatch, but leaves the original prompt traceable", async (t) => {
  const a = app();
  t.after(() => a.close());
  const { ids, options } = prepare(a);
  await assert.rejects(a.route("review", { category: k, action: "model", ids, patch: { body: "假的" } }));
  a.lib.relabel(k, ids, "discard");
  assert.throws(() => a.tasks.dispatch(k, options), /失效/);
  assert.deepEqual(a.lib.raw(k, ids[0]), sample);
});
test("one database owner and no task mutation by duplicate starts", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lab-lock-"));
  const path = join(dir, "test.sqlite");
  const a = app({ path });
  t.after(() => {
    a.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { options } = prepare(a);
  a.tasks.dispatch(k, options);
  assert.throws(() => app({ path }), /已有服务/);
  assert.equal(a.tasks.list(k).jobs[0].status, "queued");
});
test("login challenge pauses remaining account requests", async (t) => {
  let calls = 0;
  const a = app({
    drivers: {
      delayMs: 0,
      collect: async () => {
        calls++;
        throw Object.assign(Error("登录"), { code: "LOGIN_REQUIRED" });
      },
    },
  });
  t.after(() => a.close());
  const { options } = prepare(a);
  a.tasks.dispatch(k, { ...options, repeats: 3 });
  a.tasks.kick();
  await sleep(120);
  assert.equal(calls, 1);
  assert.deepEqual(
    a.tasks.list(k).jobs.map((j) => j.status),
    ["paused", "paused", "failed"],
  );
});
test("stopping a running worker persists cancellation before close", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "lab-stop-"));
  const path = join(dir, "test.sqlite");
  let release;
  const started = new Promise((resolve) => {
    release = resolve;
  });
  const a = app({
    path,
    drivers: {
      collect: ({ signal }) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(Error("abort")));
          release();
        }),
    },
  });
  const { options } = prepare(a);
  a.tasks.dispatch(k, options);
  a.tasks.kick();
  await started;
  await a.close();
  const b = app({ path });
  t.after(() => {
    b.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(b.tasks.list(k).jobs[0].status, "cancelled");
});
