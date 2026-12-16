import { createServer } from "node:http";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { sourceKeys } from "./source-keys.mjs";
import { openStore, check, json } from "./db.mjs";
import { corpus } from "./corpus.mjs";
import { createModelService } from "./model.mjs";
import { createPipeline } from "./pipeline.mjs";
import { createGateway } from "./gateway.mjs";
import { evidenceCsv, interceptionMarkdownReport } from "../analysis/evidence.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

export function app({ path, drivers, keys = {} } = {}) {
  const pull = (input, options) =>
    import("../mining/index.mjs").then((m) => m.fetchSource(input, { ...options, env: keys }));
  const testConn = (input) =>
    import("../mining/index.mjs").then((m) => m.testConnection({ ...input, env: keys }));

  const clients = new Set();
  const emit = (eventName, payload = {}) => {
    const frame = `event: ${eventName}\ndata: ${json(payload)}\n\n`;
    for (const res of clients) {
      res.write(frame);
    }
  };

  const store = openStore(path ?? ":memory:");
  const lib = corpus(store);
  const modelService = createModelService(store, keys);
  const pipeline = createPipeline(
    store,
    lib,
    modelService,
    emit,
    {
      fetchSource: drivers?.fetchSource ?? pull,
      testConnection: drivers?.testConnection ?? testConn,
      ...drivers,
    },
  );
  const gateway = createGateway(store, lib, emit);

  function defaultCategory(requested) {
    const cats = lib.listTaxonomies();
    if (requested && cats.some((c) => c.category_id === requested)) return requested;
    return cats[0]?.category_id || "portable_power_station";
  }

  function bootstrapPayload(categoryId) {
    const k = defaultCategory(categoryId);
    const config = lib.config(k);
    const docs = lib.docs(k);
    const groups = lib
      .groups(k, true, docs)
      .map(({ items, ...g }) => ({ ...g, ids: items.map((x) => x.id) }));
    const interception = gateway.listInterceptionData(k);

    return {
      database: path ?? ":memory:",
      configuredSources: {
        appstore: true,
        github: true,
        apify: Boolean(keys.APIFY_TOKEN),
        usaspending:true,
        google_organic: Boolean(keys.SERPER_API_KEY),
        google_paa: Boolean(keys.SERPER_API_KEY),
        youtube: Boolean(keys.YOUTUBE_API_KEY),
        reddit: Boolean(keys.REDDIT_ACCESS_TOKEN),
      },
      taxonomies: lib.listTaxonomies(),
      config,
      yaml: lib.yaml(k),
      docs,
      groups,
      minedQueries: lib.minedQueries(k),
      prompts: lib.prompts(k),
      sources: pipeline.listSources(k),
      checkpoints: pipeline.listCheckpoints(k),
      schedules: pipeline.listSchedules(k),
      runs: pipeline.listRuns(k),
      failedItems: pipeline.listFailedItems(k),
      providers: modelService.listProviders(),
      routes: modelService.listRoutes(),
      templates: modelService.listTemplates(),
      usage: modelService.usageLogs(k),
      gatewayStatus: gateway.gatewayStatus(),
      ...interception,
    };
  }

  async function readBody(req) {
    let size = 0;
    const chunks = [];
    for await (const part of req) {
      size += part.length;
      check(size <= 16 * 1024 * 1024, "请求超过 16 MB 上限");
      chunks.push(part);
    }
    const text = Buffer.concat(chunks).toString("utf8").trim();
    return text ? JSON.parse(text) : {};
  }

  async function handleApi(method, pathname, queryParams, body) {
    const k = defaultCategory(queryParams.get("category") || body?.category_id || body?.category);

    // Bootstrap
    if (method === "GET" && pathname === "/api/v1/bootstrap") {
      return bootstrapPayload(k);
    }

    // Taxonomies & Brands
    if (method === "POST" && pathname === "/api/v1/taxonomies") {
      const createdId = lib.save(body.config ?? body, true);
      emit("state_changed", { category_id: createdId });
      return { category_id: createdId };
    }
    if (method === "PUT" && pathname.startsWith("/api/v1/taxonomies/")) {
      const catId = decodeURIComponent(pathname.slice("/api/v1/taxonomies/".length));
      const payload = body.config ?? body;
      check(payload.category_id === catId, "更新时不能修改赛道 ID");
      lib.save(payload, false);
      emit("state_changed", { category_id: catId });
      return { category_id: catId };
    }
    if (method === "POST" && pathname === "/api/v1/taxonomies/yaml") {
      const targetId = lib.save(body.yaml, Boolean(body.create));
      emit("state_changed", { category_id: targetId });
      return { category_id: targetId };
    }
    if (method === "GET" && pathname === "/api/v1/brands/history") {
      return lib.brandHistory(k, queryParams.get("brand_id") || "");
    }
    if (method === "POST" && pathname === "/api/v1/demo/seed") {
      const res = lib.seedDemoData();
      emit("state_changed", { category_id: res.category_id });
      return res;
    }

    // Corpus & HITL Workbench
    if (method === "GET" && pathname === "/api/v1/corpus/raw") {
      return lib.raw(k, queryParams.get("id") || "");
    }
    if (method === "POST" && pathname === "/api/v1/corpus/import") {
      const res = lib.ingest(k, body.docs);
      emit("state_changed", { category_id: k });
      return res;
    }
    if (method === "POST" && pathname === "/api/v1/corpus/review") {
      check(["verify", "edit", "discard", "restore", "unlock", "replay_rules", "replay"].includes(body.action), "未知复核操作");
      const res = lib.relabel(k, body.ids, body.action, body.patch || {});
      emit("state_changed", { category_id: k });
      return res;
    }
    if (method === "POST" && pathname === "/api/v1/corpus/batch-llm-estimate") {
      const allDocs = lib.docs(k);
      const selected = Array.isArray(body.ids) && body.ids.length ? allDocs.filter((d) => body.ids.includes(d.id)) : allDocs.filter((d) => !d.filter_reason);
      return modelService.estimateBatchCost(selected, "stage_b_extract", body.provider_id);
    }
    if (method === "POST" && pathname === "/api/v1/corpus/batch-llm-tag") {
      const runId = pipeline.triggerRun(k, {
        run_name: "LLM 语义打标批处理",
        steps: ["extract"],
        doc_ids: body.ids || [],
        max_cost_usd: Number(body.max_cost_usd) || 5,
      });
      return { run_id: runId };
    }
    if (method === "POST" && pathname === "/api/v1/corpus/assist-tag") {
      const rows = lib.docs(k).filter((d) => d.id === body.id);
      check(rows.length === 1 && !rows[0].is_locked, "请选择一条未锁定语料");
      const res = await modelService.assist("tag", lib.config(k), rows, "", body.provider_id);
      lib.relabel(k, [rows[0].id], "model", res.output);
      emit("state_changed", { category_id: k });
      return res;
    }

    // Mined Queries & Prompt Studio
    if (method === "POST" && pathname === "/api/v1/mined-queries/promote") {
      const promptId = lib.promoteMinedQuery(k, body.id, body.prompt_text);
      emit("state_changed", { category_id: k });
      return { prompt_id: promptId };
    }
    if (method === "POST" && pathname === "/api/v1/mined-queries/dismiss") {
      lib.dismissMinedQuery(k, body.id);
      emit("state_changed", { category_id: k });
      return { ok: true };
    }
    if (method === "POST" && pathname === "/api/v1/prompts/drafts") {
      return lib.drafts(k, body.cluster_key, body.ids);
    }
    if (method === "POST" && pathname === "/api/v1/prompts/llm-rewrite") {
      const rows = lib.docs(k).filter((d) => (body.ids || []).includes(d.id));
      check(rows.length >= 1 && rows.length <= 5, "请选择 1–5 条证据");
      return modelService.assist("rewrite", lib.config(k), rows, body.prompt, body.provider_id);
    }
    if (method === "POST" && pathname === "/api/v1/prompts/publish") {
      const saved = lib.publish(k, body.cluster_key, body.ids, body.edits);
      emit("state_changed", { category_id: k });
      return saved;
    }
    if (method === "PATCH" && pathname.startsWith("/api/v1/prompts/")) {
      const pid = decodeURIComponent(pathname.slice("/api/v1/prompts/".length));
      lib.editPrompt(k, pid, body.patch ?? body);
      emit("state_changed", { category_id: k });
      return { ok: true };
    }

    // Sources, Checkpoints, LLM Routing & Cleaning Rules
    if (method === "POST" && pathname === "/api/v1/sources") {
      const sid = pipeline.saveSource(k, body);
      emit("state_changed", { category_id: k });
      return { id: sid };
    }
    if (method === "DELETE" && pathname.startsWith("/api/v1/sources/")) {
      const sid = decodeURIComponent(pathname.slice("/api/v1/sources/".length));
      pipeline.deleteSource(k, sid);
      emit("state_changed", { category_id: k });
      return { ok: true };
    }
    if (method === "POST" && pathname === "/api/v1/sources/test") {
      const res = await pipeline.testSourceConn(k, body);
      emit("state_changed", { category_id: k });
      return res;
    }
    if (method === "POST" && pathname === "/api/v1/sources/dry-run") {
      return pipeline.dryRunSource(body);
    }
    if (method === "POST" && pathname === "/api/v1/checkpoints/reset") {
      pipeline.resetCheckpoint(k, body.checkpoint_key);
      emit("state_changed", { category_id: k });
      return { ok: true };
    }
    if (method === "POST" && pathname === "/api/v1/llm/providers") {
      const pid = modelService.saveProvider(body);
      emit("state_changed", { category_id: k });
      return { id: pid };
    }
    if (method === "PUT" && pathname === "/api/v1/llm/routes") {
      modelService.saveRoute(body);
      emit("state_changed", { category_id: k });
      return { ok: true };
    }
    if (method === "POST" && pathname === "/api/v1/llm/templates") {
      const tid = modelService.saveTemplate(body);
      emit("state_changed", { category_id: k });
      return { id: tid };
    }
    if (method === "POST" && pathname === "/api/v1/llm/playground") {
      const rows = body.doc_id
        ? lib.docs(k).filter((d) => d.id === body.doc_id)
        : [{ title: body.title || "", body: body.body || "", parent_context: null }];
      return modelService.assist(body.mode || "tag", lib.config(k), rows, body.prompt || "", body.provider_id);
    }
    if (method === "POST" && pathname === "/api/v1/rules/cleaning/simulate") {
      const ids = lib.docs(k).slice(0, Number(body.sample_limit) || 500).map((d) => d.id);
      if (!ids.length) return { total: 0, before_survived: 0, after_survived: 0, locked: 0, samples: [] };
      const allDocs = lib.docs(k).filter((d) => ids.includes(d.id));
      const beforeSurvived = allDocs.filter((d) => !d.filter_reason).length;
      const sim = lib.relabel(k, ids, "replay_rules", {}, true, {
        min_length: Number(body.min_length) || 8,
        inherit_parent: Boolean(body.inherit_parent),
        blacklist: Array.isArray(body.blacklist) ? body.blacklist : [],
      });
      return {
        total: ids.length,
        before_survived: beforeSurvived,
        after_survived: sim.changed - sim.filtered,
        locked: sim.locked,
        filtered: sim.filtered,
        restored: sim.restored,
        samples: sim.samples,
      };
    }
    if (method === "PUT" && pathname === "/api/v1/rules/cleaning") {
      const cfg = lib.config(k);
      lib.save({
        ...cfg,
        min_length: Number(body.min_length) || cfg.min_length,
        inherit_parent: Boolean(body.inherit_parent),
        blacklist: Array.isArray(body.blacklist) ? body.blacklist : cfg.blacklist,
      });
      if (body.replay_now && lib.docs(k).length) {
        lib.relabel(k, lib.docs(k).map((d) => d.id), "replay_rules");
      }
      emit("state_changed", { category_id: k });
      return { ok: true };
    }

    // Pipeline & Scheduler
    if (method === "POST" && pathname === "/api/v1/pipeline/trigger") {
      const runId = pipeline.triggerRun(k, body);
      return { run_id: runId };
    }
    if (method === "POST" && pathname === "/api/v1/pipeline/action") {
      const res = await pipeline.runAction(k, body.run_id, body.action);
      emit("state_changed", { category_id: k });
      return res ?? { ok: true };
    }
    if (method === "POST" && pathname === "/api/v1/pipeline/retry-item") {
      return pipeline.retryFailedItemById(k, body.failed_id);
    }
    if (method === "POST" && pathname === "/api/v1/schedules") {
      const sid = pipeline.saveSchedule(k, body);
      emit("state_changed", { category_id: k });
      return { id: sid };
    }

    // Batches & Decoupled Gateway Protocol
    if (method === "POST" && pathname === "/api/v1/batches") {
      return gateway.createBatch(k, body);
    }
    if (method === "GET" && pathname.startsWith("/api/v1/batches/") && pathname.endsWith("/export")) {
      const batchId = decodeURIComponent(pathname.slice("/api/v1/batches/".length, -"/export".length));
      return gateway.exportBatchBundle(batchId);
    }
    if (method === "GET" && pathname === "/api/v1/gateway/status") {
      return gateway.gatewayStatus();
    }
    if (method === "GET" && pathname === "/api/v1/gateway/batches") {
      return gateway.listGatewayBatches();
    }
    if (method === "POST" && pathname === "/api/v1/gateway/claim") {
      return gateway.claimTasks(body);
    }
    if (method === "POST" && pathname === "/api/v1/gateway/heartbeat") {
      return gateway.heartbeatTask(body);
    }
    if (method === "POST" && pathname === "/api/v1/gateway/submit") {
      return gateway.submitCaptureResults(body, { fallbackCategoryId: k });
    }

    // Interception Assessment, Calibration & Exports
    if (method === "POST" && pathname === "/api/v1/interception/import-results") {
      return gateway.submitCaptureResults(body.payload ?? body, { fallbackCategoryId: k });
    }
    if (method === "POST" && pathname === "/api/v1/interception/live-probe") {
      const prompt = lib.prompts(k).find((p) => p.id === body.prompt_id);
      check(prompt, "请选择有效的评测问题");
      const res = await modelService.liveSearchProbe(prompt, body.provider_id);
      const saved = gateway.submitCaptureResults(
        {
          collector_id: "live-search-probe",
          results: [
            {
              prompt_id: prompt.id,
              prompt_code: prompt.prompt_code,
              prompt_text: prompt.prompt_text,
              ai_platform: res.ai_platform,
              raw_answer_markdown: res.raw_answer_markdown,
              search_queries: res.search_queries,
              retrieved_results: res.retrieved_results,
              cited_sources: res.cited_sources,
            },
          ],
        },
        { fallbackCategoryId: k },
      );
      return { ...res, ...saved };
    }
    if (method === "POST" && pathname === "/api/v1/interception/reassess") {
      return gateway.reassessCategory(k);
    }
    if (method === "PATCH" && pathname.startsWith("/api/v1/interception/assessments/")) {
      const capId = decodeURIComponent(pathname.slice("/api/v1/interception/assessments/".length));
      return gateway.calibrateAssessment(k, capId, body);
    }
    if (method === "GET" && pathname.startsWith("/api/v1/interception/captures/")) {
      const capId = decodeURIComponent(pathname.slice("/api/v1/interception/captures/".length));
      return gateway.getCaptureDetail(k, capId);
    }

    // Exports
    if (method === "GET" && pathname === "/api/v1/export/csv") {
      const data = gateway.listInterceptionData(k);
      const archives = data.captures.map((c) => gateway.getCaptureDetail(k, c.capture_id));
      return { content: evidenceCsv(archives) };
    }
    if (method === "GET" && pathname === "/api/v1/export/report.md") {
      const cfg = lib.config(k);
      const data = gateway.listInterceptionData(k);
      return {
        content: interceptionMarkdownReport({
          categoryName: cfg.category_name_zh,
          report: data.report,
          captures: data.captures,
        }),
      };
    }
    if (method === "GET" && pathname === "/api/v1/export/archive.json") {
      const data = gateway.listInterceptionData(k);
      return {
        config: lib.config(k),
        documents: lib.docs(k).map((d) => ({ labels: d, raw: lib.raw(k, d.id) })),
        mined_queries: lib.minedQueries(k),
        prompts: lib.prompts(k),
        batches: data.batches,
        captures: data.captures.map((c) => gateway.getCaptureDetail(k, c.capture_id)),
        report: data.report,
        history: store.all("SELECT * FROM audit_history WHERE category_id=?", k),
      };
    }

    throw new Error("未知接口: " + method + " " + pathname);
  }

  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );

    const host = "127.0.0.1:" + req.socket.localPort;
    const localHost = "localhost:" + req.socket.localPort;
    const reqUrl = new URL(req.url, "http://" + host);
    const isGateway = reqUrl.pathname.startsWith("/api/v1/gateway/");

    const validHost = req.headers.host === host || req.headers.host === localHost;
    const validOrigin =
      !req.headers.origin ||
      req.headers.origin === "http://" + host ||
      req.headers.origin === "http://" + localHost;

    if (!validHost || !validOrigin) {
      res.writeHead(403);
      res.end();
      return;
    }

    if (isGateway && keys.RISK_GATEWAY_TOKEN) {
      if (req.headers.authorization !== `Bearer ${keys.RISK_GATEWAY_TOKEN}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(json({ error: "网关鉴权失败" }));
        return;
      }
    }

    try {
      if (req.method === "GET" && reqUrl.pathname === "/api/v1/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", Connection: "keep-alive" });
        clients.add(res);
        res.write(": listening\n\n");
        const ping = setInterval(() => res.write(": ping\n\n"), 20000);
        req.on("close", () => {
          clients.delete(res);
          clearInterval(ping);
        });
        return;
      }

      if (reqUrl.pathname.startsWith("/api/v1/")) {
        if (req.method !== "GET" && req.method !== "POST" && req.method !== "PUT" && req.method !== "PATCH" && req.method !== "DELETE") {
          res.writeHead(405);
          res.end();
          return;
        }
        const body = req.method === "GET" || req.method === "DELETE" ? {} : await readBody(req);
        const result = await handleApi(req.method, reqUrl.pathname, reqUrl.searchParams, body);
        res.setHeader("Content-Type", "application/json");
        res.end(json(result ?? null));
        return;
      }

      if (req.method === "GET") {
        const name = reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname;
        if (
          !(/^\/assets\/[a-zA-Z0-9_.-]+\.(js|css|svg|png|woff2?)$/.test(name) || name === "/index.html") ||
          !existsSync(root + "dist" + name)
        ) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.setHeader(
          "Content-Type",
          name.endsWith(".js")
            ? "application/javascript"
            : name.endsWith(".css")
              ? "text/css"
              : "text/html; charset=utf-8",
        );
        res.end(readFileSync(root + "dist" + name));
        return;
      }

      res.writeHead(404);
      res.end();
    } catch (e) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(json({ error: e.message }));
    }
  });

  return {
    server,
    handleApi,
    store,
    lib,
    modelService,
    pipeline,
    gateway,
    async close() {
      for (const r of clients) r.end();
      server.close();
      await pipeline.close();
      store.close();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const dir = resolve(process.env.RISK_DATA_DIR || root + ".data");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const port = Number(process.env.PORT || 5196);
  const instance = app({
    keys: sourceKeys(),
    path: resolve(process.env.RISK_DB || resolve(dir, "risk-data.sqlite")),
  });
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.once(sig, async () => {
      await instance.close();
      process.exit(0);
    });
  }
  instance.server.listen(port, "127.0.0.1", () =>
    console.log("BrandCiteLab 决策拦截研究室 http://127.0.0.1:" + port),
  );
}
