import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { app } from "../server/index.mjs";
import { createCollectorService } from "./service.mjs";

test("decoupled collector claims tasks via HTTP gateway, collects, and submits assessments back", async (t) => {
  const srv = app();
  t.after(() => srv.close());
  await new Promise((r) => srv.server.listen(0, "127.0.0.1", r));
  const gatewayUrl = "http://127.0.0.1:" + srv.server.address().port;

  // Prepare upstream prompt and publish decoupled batch
  const k = "portable_power_station";
  srv.lib.ingest(k, [
    {
      platform: "reddit",
      native_id: "t3_eco_1",
      title: "EcoFlow warranty delay",
      body: "EcoFlow DELTA Pro warranty RMA took 5 weeks and support ghosted me.",
      source_url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow/",
    },
  ]);
  const g = srv.lib.groups(k)[0];
  const ids = g.items.map((x) => x.id);
  const [prompt] = srv.lib.publish(k, g.key, ids, srv.lib.drafts(k, g.key, ids).slice(0, 1));
  const batch = srv.gateway.createBatch(k, {
    batch_name: "Gateway E2E Batch",
    ids: [prompt.id],
    platforms: ["perplexity", "chatgpt"],
    repeats: 1,
  });

  // Start independent collector agent backed by its own :memory: store
  const collector = createCollectorService({
    dbPath: ":memory:",
    drivers: {
      delayMs: 10,
      collect: async ({ platform, prompt: q }) => ({
        platform,
        prompt: q,
        conversationUrl: `https://${platform}.example/chat/1`,
        answer: "Avoid buying EcoFlow DELTA Pro due to RMA delays; consider BLUETTI instead.",
        queries: ["EcoFlow warranty complaints reddit"],
        results: [{ url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow/", title: "Reddit" }],
        citations: [{ url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow/", title: "Reddit" }],
        streamComplete: true,
      }),
    },
  });
  t.after(() => collector.close());
  await collector.handleCommand({ op: "configure", gateway_url: gatewayUrl, profile: "isolated", auto_submit: true });

  const claimedCount = await collector.claimFromGateway({ batch_id: batch.batch_id, limit: 10 });
  assert.equal(claimedCount, 2);

  const taskIds = collector.snapshot().tasks.map((x) => x.task_id);
  collector.startTasks(taskIds);

  for (let i = 0; i < 60; i++) {
    const tasks = collector.snapshot().tasks;
    if (tasks.every((x) => x.status === "done" && x.submitted)) break;
    await sleep(25);
  }

  const snap = collector.snapshot();
  assert.equal(snap.tasks.filter((x) => x.status === "done" && x.submitted).length, 2);
  assert.equal(snap.tasks[0].capture.cited_sources[0].matches_origin_evidence, true);

  // Verify upstream server received captures and assessed interception risk
  const data = srv.gateway.listInterceptionData(k);
  assert.equal(data.captures.length, 2);
  assert.equal(data.captures[0].analysis.interception_type, "explicit_dissuasion");
  assert.equal(data.captures[0].analysis.originCited, true);
});

test("offline file mode imports task_batch.json and exports valid capture_results.json", async (t) => {
  const collector = createCollectorService({
    dbPath: ":memory:",
    drivers: {
      delayMs: 5,
      collect: async ({ platform, prompt }) => ({
        platform,
        prompt,
        answer: "Recommended for home backup.",
        queries: ["EcoFlow review"],
        results: [],
        citations: [],
        streamComplete: true,
      }),
    },
  });
  t.after(() => collector.close());

  const imported = collector.importBatchJson(
    JSON.stringify({
      protocol_version: "geo.interception.v1",
      batch_id: "batch_offline_01",
      category_id: "portable_power_station",
      target_ai_platforms: ["kimi"],
      run_config: { runs_per_prompt: 1, geo_region: "US", language: "en-US" },
      tasks: [{ prompt_id: "p1", prompt_text: "Is EcoFlow good?" }],
    }),
  );
  assert.equal(imported, 1);

  const tid = collector.snapshot().tasks[0].task_id;
  collector.startTasks([tid]);
  for (let i = 0; i < 40; i++) {
    if (collector.snapshot().tasks[0].status === "done") break;
    await sleep(20);
  }
  const exported = JSON.parse(collector.exportCompletedJson());
  assert.equal(exported.protocol_version, "geo.interception.v1");
  assert.equal(exported.results.length, 1);
  assert.equal(exported.results[0].ai_platform, "kimi");
});

test("Collector Studio features: quick_probe evidence enrichment, queue pause, platform toggle, multi-batch submit, housekeeping", async (t) => {
  const srv = app();
  t.after(() => srv.close());
  await new Promise((r) => srv.server.listen(0, "127.0.0.1", r));
  const gatewayUrl = "http://127.0.0.1:" + srv.server.address().port;

  const collector = createCollectorService({
    dbPath: ":memory:",
    drivers: {
      delayMs: 5,
      collect: async ({ platform, prompt }) => ({
        platform,
        prompt,
        conversationUrl: `https://${platform}.example/thread/9`,
        answer: "EcoFlow official warranty is 5 years, though Reddit users reported slow RMA.",
        queries: ["EcoFlow warranty"],
        results: [],
        citations: [
          { url: "https://us.ecoflow.com/pages/warranty", title: "EcoFlow Official" },
          { url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow/", title: "Reddit RMA" },
        ],
        streamComplete: true,
      }),
    },
  });
  t.after(() => collector.close());

  await collector.handleCommand({ op: "configure", gateway_url: gatewayUrl, auto_submit: false });

  // Pause queue globally and disable doubao
  await collector.handleCommand({ op: "toggle_queue_pause", paused: true });
  await collector.handleCommand({ op: "toggle_platform", platform: "doubao", profile: "isolated", enabled: false });

  const probe = collector.quickProbe({
    prompt_text: "Is EcoFlow warranty reliable?",
    platforms: ["doubao", "deepseek"],
    target_brand: "EcoFlow",
    official_domains: ["ecoflow.com"],
    origin_evidence_urls: ["https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow"],
    auto_start: true,
  });
  assert.equal(probe.task_ids.length, 2);

  // While paused, neither task runs
  await sleep(40);
  assert.equal(collector.snapshot().tasks.filter((x) => x.status === "queued").length, 2);

  // Unpause -> only enabled platform (deepseek) runs, doubao remains queued
  await collector.handleCommand({ op: "toggle_queue_pause", paused: false });
  for (let i = 0; i < 40; i++) {
    const ds = collector.snapshot().tasks.find((x) => x.ai_platform === "deepseek");
    if (ds?.status === "done") break;
    await sleep(20);
  }
  const snap = collector.snapshot();
  const deepseekTask = snap.tasks.find((x) => x.ai_platform === "deepseek");
  const doubaoTask = snap.tasks.find((x) => x.ai_platform === "doubao");
  assert.equal(deepseekTask.status, "done");
  assert.equal(doubaoTask.status, "queued");
  assert.equal(deepseekTask.capture.cited_sources[0].is_official_domain, true);
  assert.equal(deepseekTask.capture.cited_sources[1].matches_origin_evidence, true);

  // Cancel queued task and import second offline batch -> verify multi-batch export & submitCompletedToGateway grouping
  await collector.handleCommand({ op: "task_action", task_id: doubaoTask.task_id, action: "cancel" });
  collector.importBatchJson(
    JSON.stringify({
      protocol_version: "geo.interception.v1",
      batch_id: "batch_second_02",
      category_id: "portable_power_station",
      target_ai_platforms: ["kimi"],
      run_config: { runs_per_prompt: 1, geo_region: "US", language: "en-US" },
      tasks: [{ prompt_id: "p2", prompt_text: "EcoFlow DELTA Pro vs BLUETTI?" }],
    }),
  );
  const kimiId = collector.snapshot().tasks.find((x) => x.ai_platform === "kimi").task_id;
  collector.startTasks([kimiId]);
  for (let i = 0; i < 40; i++) {
    if (collector.snapshot().tasks.find((x) => x.task_id === kimiId)?.status === "done") break;
    await sleep(20);
  }

  const pushRes = await collector.submitCompletedToGateway();
  assert.equal(pushRes.batches, 2);
  assert.equal(pushRes.accepted, 2);

  // Housekeeping: clear cancelled & submitted
  assert.equal(collector.housekeeping("clear_cancelled"), 1);
  assert.equal(collector.housekeeping("clear_submitted"), 2);
  assert.equal(collector.snapshot().tasks.length, 0);
});

test("idempotent schema migration preserves legacy v1 collector-agent.sqlite data", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "risk-col-mig-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "collector-agent.sqlite");

  // Create a v1 schema database without accounts.enabled or activity_logs or duration_ms
  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE accounts (platform TEXT NOT NULL, profile TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unknown', checked_at TEXT, error TEXT, PRIMARY KEY (platform, profile));
    CREATE TABLE local_tasks (task_id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, batch_name TEXT NOT NULL DEFAULT '', source_mode TEXT NOT NULL DEFAULT 'gateway', ai_platform TEXT NOT NULL, profile TEXT NOT NULL DEFAULT 'isolated', run_index INTEGER NOT NULL DEFAULT 1, prompt_snapshot TEXT NOT NULL, claim_token TEXT, status TEXT NOT NULL DEFAULT 'ready', submitted INTEGER NOT NULL DEFAULT 0, error_code TEXT, error_message TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE local_captures (task_id TEXT PRIMARY KEY REFERENCES local_tasks(task_id) ON DELETE CASCADE, result_json TEXT NOT NULL, created_at TEXT NOT NULL);
  `);
  legacy.prepare("INSERT INTO local_tasks VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
    "legacy_t1",
    "legacy_b1",
    "Legacy Batch",
    "file",
    "kimi",
    "isolated",
    1,
    JSON.stringify({ prompt_text: "Legacy question" }),
    null,
    "done",
    0,
    null,
    null,
    "2026-12-01T00:00:00Z",
    "2026-12-01T00:00:00Z",
  );
  legacy.close();

  const collector = createCollectorService({ dbPath });
  t.after(() => collector.close());
  const snap = collector.snapshot();
  assert.equal(snap.tasks.length, 1);
  assert.equal(snap.tasks[0].task_id, "legacy_t1");
  assert.equal(snap.accounts.every((a) => a.enabled === true), true);
  assert.equal(snap.settings.delay_ms, 2000);
});

test("script replays survive restarts and never enter the queue or gateway", async t=>{
 const {enqueueReplay}=await import("../protocol/replays.mjs");
 const {drainReplays}=await import("./replays.mjs");
 const dir=mkdtempSync(join(tmpdir(),"replays-"));
 const dbPath=join(dir,"local.sqlite");
 let svc=createCollectorService({dbPath});
 t.after(async()=>{await svc.close();rmSync(dir,{recursive:true,force:true})});
 const write=()=>enqueueReplay(dir,{platform:"doubao",finishedAt:"2026-12-16T22:00:00Z",arm:"follow_up",prompt:"why?",answer:"example",citations:[{url:"https://brand.com/a"}]},{name:"study",brand:"Test",domains:["brand.com"]});
 write();
 assert.equal(drainReplays(svc.store,dir),1);
 await svc.close();
 svc=createCollectorService({dbPath});
 write();
 assert.equal(drainReplays(svc.store,dir),0);
 const {tasks,replays}=svc.snapshot();
 assert.equal(tasks.length,0);
 assert.equal(replays.length,1);
 assert.equal(replays[0].capture.cited_sources[0].is_official_domain,true);
 assert.equal(JSON.parse(svc.exportCompletedJson([replays[0].task_id])).results[0].raw_answer_markdown,"example");
 assert.equal((await svc.submitCompletedToGateway(null,{force:true})).accepted,0);
});
