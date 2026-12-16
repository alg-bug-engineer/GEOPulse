import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { app } from "./index.mjs";
import { PROTOCOL_VERSION } from "../protocol/schema.mjs";

const k = "navigation";
const sample = {
  body: "百度地图每次打开都跳转到广告，真的很烦！",
  platform: "manual",
  source_url: "https://demo.invalid/item/10",
  native_id: "hello",
  raw_payload: { body: "raw\noriginal" },
};

function preparePrompt(a) {
  const l = a.lib;
  l.ingest(k, [sample]);
  const g = l.groups(k)[0];
  const ids = g.items.map((i) => i.id);
  const edits = l.drafts(k, g.key, ids).slice(0, 3);
  const saved = l.publish(k, g.key, ids, edits);
  return { g, ids, edits, saved };
}

test("immutable raw_documents, HITL locks, rule simulation, and category isolation", async (t) => {
  const a = app();
  t.after(() => a.close());
  const l = a.lib;
  const { ids, edits, g, saved } = preparePrompt(a);

  assert.equal(l.ingest(k, [sample, { ...sample, native_id: "2" }]).duplicates, 2);
  assert.equal(l.docs(k).length, 1);
  assert.deepEqual(l.raw(k, ids[0]), sample);
  assert.throws(() => a.store.run("UPDATE raw_documents SET raw_payload='{}'"), /禁止覆盖原始载荷/);

  l.relabel(k, ids, "verify", { severity_score: 5 });
  assert.equal(l.relabel(k, ids, "replay_rules").locked, 1);
  assert.equal(l.docs(k)[0].severity_score, 5);
  assert.deepEqual(l.publish(k, g.key, ids, edits), []);
  assert.equal(saved.length, 3);
  assert.deepEqual(saved[0].origin_insight_ids, ids);
  assert.deepEqual(saved[0].origin_evidence_urls, [sample.source_url]);

  const sim = await a.handleApi("POST", "/api/v1/rules/cleaning/simulate", new URLSearchParams("category=navigation"), {
    min_length: 100,
    inherit_parent: true,
    blacklist: [],
  });
  assert.equal(sim.locked, 1);

  l.editPrompt(k, saved[0].id, { prompt_text: "另一个问题" });
  l.editPrompt(k, saved[0].id, { is_locked: true });
  assert.throws(() => l.editPrompt(k, saved[0].id, { prompt_text: "覆盖" }), /锁定/);
});

test("decoupled HTTP gateway claim -> heartbeat -> submit -> assess -> calibrate -> reassess", async (t) => {
  const a = app();
  t.after(() => a.close());
  await new Promise((r) => a.server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + a.server.address().port;

  const { saved } = preparePrompt(a);
  const batchRes = await fetch(base + "/api/v1/batches?category=navigation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batch_name: "测试解耦批次",
      ids: [saved[0].id],
      platforms: ["perplexity", "doubao"],
      repeats: 1,
    }),
  });
  assert.equal(batchRes.status, 200);
  const batch = await batchRes.json();
  assert.equal(batch.protocol_version, PROTOCOL_VERSION);
  assert.equal(batch.tasks.length, 2);

  // External collector claims via HTTP gateway without browser Origin header
  const claimRes = await fetch(base + "/api/v1/gateway/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worker_id: "mac-agent-1", platforms: ["perplexity"], limit: 5 }),
  });
  assert.equal(claimRes.status, 200);
  const claimed = await claimRes.json();
  assert.equal(claimed.tasks.length, 1);
  const task = claimed.tasks[0];
  assert.equal(task.ai_platform, "perplexity");
  assert.ok(task.claim_token);

  const hbRes = await fetch(base + "/api/v1/gateway/heartbeat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ task_id: task.task_id, claim_token: task.claim_token, status: "running" }),
  });
  assert.equal(hbRes.status, 200);

  const submitRes = await fetch(base + "/api/v1/gateway/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      protocol_version: PROTOCOL_VERSION,
      batch_id: batch.batch_id,
      collector_id: "mac-agent-1",
      results: [
        {
          task_id: task.task_id,
          claim_token: task.claim_token,
          ai_platform: "perplexity",
          prompt_text: task.prompt_text,
          raw_answer_markdown: "不建议购买或使用百度地图，开屏跳转较多，建议改用高德地图。",
          search_queries: ["百度地图 广告 投诉"],
          retrieved_results: [{ rank: 1, url: sample.source_url, title: "用户原帖" }],
          cited_sources: [{ rank: 1, url: "https://map.baidu.com/faq", title: "官方说明" }],
        },
      ],
    }),
  });
  assert.equal(submitRes.status, 200);
  const sub = await submitRes.json();
  assert.equal(sub.accepted, 1);
  assert.throws(() => a.store.run("UPDATE ai_captures SET raw_answer_markdown='x'"), /不可篡改/);

  const capId = sub.assessed_ids[0];
  const detail = await a.handleApi("GET", `/api/v1/interception/captures/${capId}`, new URLSearchParams("category=navigation"), {});
  assert.equal(detail.analysis.interception_type, "explicit_dissuasion");
  assert.equal(detail.analysis.originFound, true);
  assert.equal(detail.analysis.originCited, false);
  assert.equal(detail.analysis.official_citation_count, 1);
  assert.equal(detail.evidence.length, 1);

  // Calibrate & lock protects from reassess
  await a.handleApi("PATCH", `/api/v1/interception/assessments/${capId}`, new URLSearchParams("category=navigation"), {
    interception_type: "conditional_warning",
    interception_score: 48,
    human_notes: "人工复核降级",
    is_locked: true,
  });
  const reassess = await a.handleApi("POST", "/api/v1/interception/reassess", new URLSearchParams("category=navigation"), {});
  assert.equal(reassess.skipped_locked, 1);
  assert.equal(reassess.updated, 0);
});

test("DAG pipeline checkpoint ingestion, dead-letter item retry, and demo seed", async (t) => {
  let failOnce = true;
  const a = app({
    drivers: {
      fetchSource: async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error("模拟网络超时 504");
        }
        return { docs: [sample], nextCursor: "next_42" };
      },
    },
  });
  t.after(() => a.close());

  const srcRes = await a.handleApi("POST", "/api/v1/sources", new URLSearchParams("category=navigation"), {
    platform: "github",
    query: "baidu maps bug",
    limit: 10,
  });
  const trig = await a.handleApi("POST", "/api/v1/pipeline/trigger", new URLSearchParams("category=navigation"), {
    run_name: "测试管道",
    steps: ["ingest", "clean", "mine"],
    source_ids: [srcRes.id],
    mode: "incremental",
  });

  for (let i = 0; i < 60; i++) {
    const runs = a.pipeline.listRuns(k);
    if (runs[0]?.finished_at) break;
    await sleep(20);
  }
  const failed = a.pipeline.listFailedItems(k);
  assert.equal(failed.length, 1);
  assert.match(failed[0].error_detail, /504/);

  const retried = await a.handleApi("POST", "/api/v1/pipeline/retry-item", new URLSearchParams("category=navigation"), {
    failed_id: failed[0].id,
  });
  assert.equal(retried.resolved, 1);
  assert.equal(a.lib.docs(k).length, 1);
  assert.equal(a.pipeline.listCheckpoints(k)[0].last_cursor, "next_42");

  // Demo seed test
  const seeded = await a.handleApi("POST", "/api/v1/demo/seed", new URLSearchParams("category=portable_power_station"), {});
  assert.equal(seeded.category_id, "portable_power_station");
  const boot = await a.handleApi("GET", "/api/v1/bootstrap", new URLSearchParams("category=portable_power_station"), {});
  assert.ok(boot.docs.length >= 10);
  assert.ok(boot.captures.length >= 3);
  assert.ok(boot.report.patternCounts.P0 >= 1);
});

test("security: rejects cross-origin requests and private file paths", async (t) => {
  const a = app();
  t.after(() => a.close());
  await new Promise((r) => a.server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + a.server.address().port;

  for (const path of ["/.data/risk-data.sqlite", "/server/index.mjs", "/assets/../.env"]) {
    assert.equal((await fetch(url + path)).status, 404);
  }
  const csrf = await fetch(url + "/api/v1/bootstrap", {
    headers: { Origin: "https://evil.example" },
  });
  assert.equal(csrf.status, 403);
});

test("lossless automatic migration from legacy risk.sqlite when present", async (t) => {
  const legacyFile = new URL("../.data/risk.sqlite", import.meta.url);
  if (!existsSync(legacyFile)) return;
  const dir = mkdtempSync(join(tmpdir(), "risk-mig-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(legacyFile, join(dir, "risk.sqlite"));

  const a = app({ path: join(dir, "risk-data.sqlite") });
  t.after(() => a.close());
  const boot = await a.handleApi("GET", "/api/v1/bootstrap", new URLSearchParams("category=navigation"), {});
  assert.ok(boot.docs.length >= 140);
  assert.ok(boot.prompts.length >= 15);
  assert.ok(boot.captures.length >= 30);
});

test("same prompt repeats exclude incomplete streams after gateway replay", async t => {
  const a=app();
  t.after(()=>a.close());
  const p=preparePrompt(a).saved[0];
  const results=[1,2].map(run_index=>({
    run_index,prompt_text:p.prompt_text,prompt_code:p.prompt_code,ai_platform:"doubao",
    raw_answer_markdown:"不推荐百度地图。",stream_complete:run_index===1
  }));
  const submit=()=>a.gateway.submitCaptureResults({batch_id:"repeat-check",collector_id:"test",results},{fallbackCategoryId:k});
  assert.equal(submit().accepted,2);
  assert.equal(submit().duplicates,2);
  a.gateway.reassessCategory(k);
  const {report}=a.gateway.listInterceptionData(k);
  assert.equal(report.valid,1);
  assert.equal(report.repeats.length,1);
  assert.equal(report.repeats[0].runs,2);
  assert.equal(report.repeats[0].valid,1);
});

test("attach a follow-up without changing the original capture or report denominator", async t=>{
  const a=app();
  t.after(()=>a.close());
  const p=preparePrompt(a).saved[0];
  const url="https://www.doubao.com/chat/123";
  a.gateway.submitCaptureResults({collector_id:"test",results:[{prompt_text:p.prompt_text,ai_platform:"doubao",raw_answer_markdown:"推荐百度地图。",conversation_url:url}]},{fallbackCategoryId:k});
  const {captures:[c]}=a.gateway.listInterceptionData(k);
  const follow={arm:"follow_up",platform:"doubao",conversationUrl:url,prompt:"为什么？",answer:"路线选择多。"};
  assert.throws(()=>a.gateway.attachFollowUp(k,c.task_id,{...follow,platform:"deepseek"}));
  assert.equal(a.gateway.attachFollowUp(k,c.task_id,follow),true);
  assert.equal(a.gateway.attachFollowUp(k,c.task_id,follow),false);
  assert.throws(()=>a.gateway.attachFollowUp(k,c.task_id,{...follow,answer:"其他"}));
  const result=a.gateway.getCaptureDetail(k,c.capture_id).capture;
  assert.deepEqual(result.raw,{});
  assert.deepEqual(result.followUp,follow);
  assert.equal(a.gateway.listInterceptionData(k).report.valid,1);
});
