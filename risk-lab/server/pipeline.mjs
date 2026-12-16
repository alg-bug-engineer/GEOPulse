import { fetchSource, testConnection, validateDatasetId } from "../mining/sources.mjs";
import { extractMinedQueries } from "../mining/index.mjs";
import { id, json, now, check, boolInt, sealSecret, unsealSecret, maskSecret } from "./db.mjs";

export function createPipeline(store, library, modelService, emit, overrides = {}) {
  const { all, one, run, atomic } = store;
  const drivers = {
    fetchSource,
    testConnection,
    ...overrides,
  };

  let busy = false;
  let closed = false;
  let timer = null;
  let liveRun = null;
  let onIdle = null;

  // Mark interrupted runs on clean startup (never auto-resume paid LLM runs unexpectedly)
  run(
    "UPDATE pipeline_runs SET status='interrupted', finished_at=?, error_message='服务已重启，运行中的流水线已安全中断。' WHERE status IN ('running','queued')",
    now(),
  );

  function listSources(categoryId) {
    return all("SELECT * FROM data_source_configs WHERE category_id=? ORDER BY rowid", categoryId).map((s) => {
      const plainCred = unsealSecret(s.credentials_enc);
      const plainProxy = unsealSecret(s.proxy_url_enc);
      return {
        id: s.id,
        category_id: s.category_id,
        name: s.name,
        platform: s.platform,
        query_config: JSON.parse(s.query_config),
        has_credentials: Boolean(plainCred),
        credentials_masked: maskSecret(plainCred),
        proxy_masked: maskSecret(plainProxy),
        rate_limit_rpm: s.rate_limit_rpm,
        max_items_per_run: s.max_items_per_run,
        interval_hours: s.interval_hours,
        is_enabled: Boolean(s.is_enabled),
        last_test_status: s.last_test_status,
        last_test_latency_ms: s.last_test_latency_ms,
        last_test_at: s.last_test_at,
        updated_at: s.updated_at,
      };
    });
  }

  function listCheckpoints(categoryId) {
    return all("SELECT * FROM ingestion_checkpoints WHERE category_id=? ORDER BY updated_at DESC", categoryId);
  }

  function saveSource(categoryId, input) {
    check(
      ["appstore", "github", "reddit", "youtube", "google_paa", "google_organic", "usaspending", "apify"].includes(input.platform),
      "不支持的数据源平台",
    );
    const qText = String(input.query_config?.query || input.query || "").trim();
    check(qText.length > 0 && qText.length <= 400, "请填写检索词或来源 ID");
    if (input.platform === "apify") validateDatasetId(qText);
    const limit = Number(input.max_items_per_run ?? input.limit ?? 50);
    check(Number.isInteger(limit) && limit >= 1 && limit <= 50, "单次抓取条数须为 1–50");
    const interval = Number(input.interval_hours ?? 0);
    check([0, 1, 6, 12, 24, 168].includes(interval), "定时周期无效");

    const pk = input.id || id();
    const prev = one("SELECT credentials_enc, proxy_url_enc FROM data_source_configs WHERE id=?", pk);
    const credEnc = input.credentials ? sealSecret(input.credentials) : prev?.credentials_enc || "";
    const proxyEnc = input.proxy_url !== undefined ? sealSecret(input.proxy_url) : prev?.proxy_url_enc || "";
    const ts = now();
    const nextRun = interval ? new Date(Date.now() + interval * 3600000).toISOString() : null;

    atomic(() => {
      run(
        `INSERT INTO data_source_configs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, platform=excluded.platform, query_config=excluded.query_config,
           credentials_enc=excluded.credentials_enc, proxy_url_enc=excluded.proxy_url_enc,
           rate_limit_rpm=excluded.rate_limit_rpm, max_items_per_run=excluded.max_items_per_run,
           interval_hours=excluded.interval_hours, is_enabled=excluded.is_enabled, updated_at=excluded.updated_at`,
        pk,
        categoryId,
        (input.name || `${input.platform} · ${qText}`).trim(),
        input.platform,
        json({ query: qText, limit }),
        credEnc,
        proxyEnc,
        Number(input.rate_limit_rpm) || 30,
        limit,
        interval,
        boolInt(input.is_enabled !== false),
        null,
        null,
        null,
        ts,
      );
      const cpKey = `${categoryId}:${input.platform}:${qText}`;
      run(
        `INSERT OR IGNORE INTO ingestion_checkpoints VALUES(?,?,?,?,?,NULL,NULL,0,0,?,?)`,
        cpKey,
        pk,
        categoryId,
        input.platform,
        qText,
        nextRun,
        ts,
      );
      run("UPDATE ingestion_checkpoints SET next_run_at=?, updated_at=? WHERE source_config_id=?", nextRun, ts, pk);
    });
    return pk;
  }

  function deleteSource(categoryId, sourceId) {
    run("DELETE FROM data_source_configs WHERE category_id=? AND id=?", categoryId, sourceId);
  }

  function resetCheckpoint(categoryId, checkpointKey) {
    run(
      "UPDATE ingestion_checkpoints SET last_cursor=NULL, updated_at=? WHERE category_id=? AND checkpoint_key=?",
      now(),
      categoryId,
      checkpointKey,
    );
  }

  async function testSourceConn(categoryId, { sourceId, platform }) {
    const src = sourceId ? one("SELECT * FROM data_source_configs WHERE id=? AND category_id=?", sourceId, categoryId) : null;
    const plat = src?.platform || platform;
    try {
      const result = await drivers.testConnection({ source: plat });
      if (src) {
        run(
          "UPDATE data_source_configs SET last_test_status=?, last_test_latency_ms=?, last_test_at=? WHERE id=?",
          result.ok ? "ok" : "error",
          result.latency_ms || 0,
          now(),
          src.id,
        );
      }
      return result;
    } catch (e) {
      if (src) {
        run(
          "UPDATE data_source_configs SET last_test_status='error', last_test_at=? WHERE id=?",
          now(),
          src.id,
        );
      }
      throw e;
    }
  }

  async function dryRunSource({ source, query }) {
    const res = await drivers.fetchSource({ source, query, limit: 5 });
    return res.docs;
  }

  function listSchedules(categoryId) {
    return all("SELECT * FROM scheduled_jobs WHERE category_id=? ORDER BY rowid DESC", categoryId).map((s) => ({
      ...s,
      pipeline_steps: JSON.parse(s.pipeline_steps),
      source_config_ids: JSON.parse(s.source_config_ids),
      is_enabled: Boolean(s.is_enabled),
    }));
  }

  function saveSchedule(categoryId, input) {
    const pk = input.id || id();
    const interval = Number(input.interval_hours || 24);
    const nextAt = input.is_enabled !== false ? new Date(Date.now() + interval * 3600000).toISOString() : null;
    run(
      `INSERT INTO scheduled_jobs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         job_name=excluded.job_name, pipeline_steps=excluded.pipeline_steps,
         source_config_ids=excluded.source_config_ids, cron_expression=excluded.cron_expression,
         interval_hours=excluded.interval_hours, max_cost_usd=excluded.max_cost_usd,
         is_enabled=excluded.is_enabled, next_run_at=excluded.next_run_at, updated_at=excluded.updated_at`,
      pk,
      categoryId,
      (input.job_name || "增量采集与清洗计划").trim(),
      json(Array.isArray(input.pipeline_steps) && input.pipeline_steps.length ? input.pipeline_steps : ["ingest", "clean", "mine"]),
      json(Array.isArray(input.source_config_ids) ? input.source_config_ids : []),
      input.cron_expression || "0 2 * * *",
      interval,
      input.timezone || "Asia/Singapore",
      Number(input.max_cost_usd ?? 5),
      boolInt(input.is_enabled !== false),
      null,
      nextAt,
      now(),
    );
    return pk;
  }

  function triggerRun(categoryId, { run_name, steps, source_ids = [], mode = "incremental", max_cost_usd = 5, doc_ids = [], trigger_type = "manual", scheduled_job_id = null }) {
    const validSteps = (Array.isArray(steps) && steps.length ? steps : ["ingest", "clean", "mine"]).filter((s) =>
      ["ingest", "clean", "extract", "mine"].includes(s),
    );
    check(validSteps.length > 0, "请至少选择一个流水线阶段");
    const pk = id();
    const ts = now();
    run(
      `INSERT INTO pipeline_runs VALUES(?,?,?,?,?,?,'queued',NULL,0,0,'{}',0,0,0,?,'[]',NULL,NULL,NULL,?)`,
      pk,
      categoryId,
      scheduled_job_id,
      (run_name || `${categoryId} · 增量流水线`).trim(),
      trigger_type,
      json(validSteps),
      Number(max_cost_usd) || 5,
      ts,
    );
    run(
      "UPDATE pipeline_runs SET metrics_summary=? WHERE id=?",
      json({ mode, source_ids, doc_ids, fetched: 0, added: 0, duplicates: 0, filtered: 0, extracted: 0, mined: 0, failed: 0 }),
      pk,
    );
    emit("state_changed", { category_id: categoryId });
    kick();
    return pk;
  }

  function appendLog(runId, level, module, msg) {
    const row = one("SELECT logs FROM pipeline_runs WHERE id=?", runId);
    const logs = row ? JSON.parse(row.logs) : [];
    const entry = { ts: new Date().toISOString().slice(11, 19), level, module, msg };
    const next = [entry, ...logs].slice(0, 80);
    run("UPDATE pipeline_runs SET logs=? WHERE id=?", json(next), runId);
    emit("pipeline_log", { run_id: runId, ...entry });
  }

  function pushDeadLetter(runId, categoryId, stepName, targetRecordId, payload, error) {
    run(
      `INSERT INTO pipeline_failed_items VALUES(?,?,?,?,?,?,?,?,0,0,?)`,
      id(),
      runId,
      categoryId,
      stepName,
      targetRecordId || null,
      json(payload || {}),
      error?.code || "STEP_ERROR",
      error?.message || String(error),
      now(),
    );
  }

  async function executeRun(jobRow) {
    const runId = jobRow.id;
    const categoryId = jobRow.category_id;
    const steps = JSON.parse(jobRow.steps);
    const summary = JSON.parse(jobRow.metrics_summary);
    const mode = summary.mode || "incremental";
    const controller = new AbortController();
    liveRun = { id: runId, controller };

    run("UPDATE pipeline_runs SET status='running', started_at=? WHERE id=?", now(), runId);
    emit("pipeline_progress", { run_id: runId, status: "running", current_step: steps[0] });

    try {
      let totalIn = 0;
      let totalOut = 0;
      let totalUsd = 0;
      let failedCount = 0;

      for (const step of steps) {
        if (controller.signal.aborted) break;
        const latestState = one("SELECT status FROM pipeline_runs WHERE id=?", runId)?.status;
        if (latestState === "paused" || latestState === "cancelled") break;

        run("UPDATE pipeline_runs SET current_step=? WHERE id=?", step, runId);
        appendLog(runId, "INFO", step, `开始执行阶段 [${step}] (${mode})`);

        if (step === "ingest") {
          const sources = listSources(categoryId).filter(
            (s) => s.is_enabled && (!summary.source_ids?.length || summary.source_ids.includes(s.id)),
          );
          run("UPDATE pipeline_runs SET progress_current=0, progress_total=? WHERE id=?", sources.length, runId);
          let done = 0;
          for (const src of sources) {
            if (controller.signal.aborted) break;
            const query = src.query_config?.query;
            const cpKey = `${categoryId}:${src.platform}:${query}`;
            const cp = one("SELECT * FROM ingestion_checkpoints WHERE checkpoint_key=?", cpKey);
            const cursor = mode === "backfill" ? cp?.last_cursor || null : null;
            try {
              const { docs, nextCursor } = await drivers.fetchSource(
                { source: src.platform, query, limit: src.max_items_per_run, cursor },
                {
                  fetchFn: (url, opts) =>
                    fetch(url, { ...opts, signal: AbortSignal.any([controller.signal, opts?.signal].filter(Boolean)) }),
                },
              );
              const res = docs.length ? library.ingest(categoryId, docs) : { added: 0, duplicates: 0, filtered: 0, mined: 0 };
              summary.fetched += docs.length;
              summary.added += res.added;
              summary.duplicates += res.duplicates;
              summary.filtered += res.filtered;
              summary.mined += res.mined || 0;
              run(
                `UPDATE ingestion_checkpoints SET last_cursor=?, last_published_at=?, total_fetched_count=total_fetched_count+?, duplicate_count=duplicate_count+?, updated_at=? WHERE checkpoint_key=?`,
                nextCursor == null ? null : String(nextCursor),
                now(),
                res.added,
                res.duplicates,
                now(),
                cpKey,
              );
              appendLog(runId, "INFO", src.platform, `${query} 抓取 ${docs.length} 条 · 新增 ${res.added} · 重复 ${res.duplicates}`);
            } catch (err) {
              failedCount++;
              summary.failed = failedCount;
              pushDeadLetter(runId, categoryId, "ingest", src.id, { source_id: src.id, platform: src.platform, query, cursor }, err);
              appendLog(runId, "ERROR", src.platform, `抓取失败: ${err.message}`);
            }
            done++;
            run(
              "UPDATE pipeline_runs SET progress_current=?, metrics_summary=? WHERE id=?",
              done,
              json(summary),
              runId,
            );
            emit("pipeline_progress", { run_id: runId, step, current: done, total: sources.length, summary });
          }
        } else if (step === "clean") {
          const unlocked = library.docs(categoryId).filter((d) => !d.is_locked).map((d) => d.id);
          if (unlocked.length) {
            const res = library.relabel(categoryId, unlocked, "replay_rules");
            appendLog(runId, "INFO", "rule_filter", `规则重算 ${res.changed} 条 · 过滤 ${res.filtered} 条 · 跳过锁定 ${res.locked} 条`);
          } else {
            appendLog(runId, "INFO", "rule_filter", "无可重算的未锁定语料");
          }
          run("UPDATE pipeline_runs SET progress_current=1, progress_total=1 WHERE id=?", runId);
        } else if (step === "extract") {
          const allDocs = library.docs(categoryId);
          const candidates = allDocs.filter(
            (d) =>
              !d.filter_reason &&
              !d.is_locked &&
              (!summary.doc_ids?.length || summary.doc_ids.includes(d.id)),
          );
          const cfg = library.config(categoryId);
          run("UPDATE pipeline_runs SET progress_current=0, progress_total=? WHERE id=?", candidates.length, runId);
          let done = 0;
          for (const doc of candidates) {
            if (controller.signal.aborted) break;
            if (totalUsd >= jobRow.max_cost_usd) {
              appendLog(runId, "WARN", "cost_guard", `达到费用硬熔断上限 $${jobRow.max_cost_usd.toFixed(2)}，已安全暂停`);
              run("UPDATE pipeline_runs SET status='paused', error_message=? WHERE id=?", `触发费用熔断上限 $${jobRow.max_cost_usd}`, runId);
              return;
            }
            try {
              const res = await modelService.assist("tag", cfg, [doc]);
              library.relabel(categoryId, [doc.id], "model", res.output);
              summary.extracted++;
              totalIn += res.usage?.prompt_tokens || 0;
              totalOut += res.usage?.completion_tokens || 0;
              totalUsd += res.usd || 0;
            } catch (err) {
              failedCount++;
              summary.failed = failedCount;
              pushDeadLetter(runId, categoryId, "extract", doc.id, { doc_id: doc.id }, err);
              appendLog(runId, "ERROR", "llm_extractor", `doc=${doc.id.slice(0, 8)} 失败: ${err.message}`);
            }
            done++;
            run(
              "UPDATE pipeline_runs SET progress_current=?, tokens_input=?, tokens_output=?, estimated_cost_usd=?, metrics_summary=? WHERE id=?",
              done,
              totalIn,
              totalOut,
              Number(totalUsd.toFixed(6)),
              json(summary),
              runId,
            );
            emit("pipeline_progress", { run_id: runId, step, current: done, total: candidates.length, cost_usd: totalUsd });
          }
        } else if (step === "mine") {
          const cfg = library.config(categoryId);
          const survived = library.docs(categoryId).filter((d) => !d.filter_reason);
          const mined = extractMinedQueries(survived, cfg);
          let added = 0;
          const ts = now();
          for (const mq of mined) {
            const r = run(
              `INSERT OR IGNORE INTO mined_queries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
              id(),
              categoryId,
              mq.raw_doc_id,
              mq.platform,
              mq.source_url,
              mq.raw_question,
              mq.question_zh,
              mq.target_brand_id,
              json(mq.compared_brand_ids),
              mq.pain_point_category,
              mq.intent_type,
              mq.suggested_polarity,
              mq.heat_score,
              null,
              "pending",
              ts,
            );
            if (r.changes > 0) added++;
          }
          summary.mined += added;
          appendLog(runId, "INFO", "query_miner", `新挖掘高意图买前提问 ${added} 条`);
          run("UPDATE pipeline_runs SET progress_current=1, progress_total=1, metrics_summary=? WHERE id=?", json(summary), runId);
        }
      }

      const finalStatus = controller.signal.aborted
        ? "cancelled"
        : failedCount > 0 && summary.added === 0 && summary.extracted === 0 && steps.length === 1
          ? "failed"
          : "completed";
      run("UPDATE pipeline_runs SET status=?, finished_at=?, metrics_summary=? WHERE id=?", finalStatus, now(), json(summary), runId);
      appendLog(runId, "INFO", "dag_runner", `流水线结束 (${finalStatus})`);
      emit("pipeline_done", { run_id: runId, status: finalStatus, summary });
    } catch (e) {
      run("UPDATE pipeline_runs SET status='failed', finished_at=?, error_message=? WHERE id=?", now(), e.message, runId);
      appendLog(runId, "ERROR", "dag_runner", e.message);
      emit("pipeline_done", { run_id: runId, status: "failed", error: e.message });
    } finally {
      liveRun = null;
      emit("state_changed", { category_id: categoryId });
    }
  }

  function kick() {
    if (closed || busy || timer) return;
    timer = setTimeout(async () => {
      timer = null;
      if (closed || busy) return;
      const next = one("SELECT * FROM pipeline_runs WHERE status='queued' ORDER BY rowid LIMIT 1");
      if (!next) return;
      busy = true;
      try {
        await executeRun(next);
      } finally {
        busy = false;
        if (closed) onIdle?.();
        else if (one("SELECT 1 FROM pipeline_runs WHERE status='queued'")) kick();
      }
    }, 25);
  }

  function runAction(categoryId, runId, action) {
    const r = one("SELECT * FROM pipeline_runs WHERE id=? AND category_id=?", runId, categoryId);
    check(r, "运行记录不存在");
    if (action === "cancel") {
      if (liveRun?.id === runId) liveRun.controller.abort();
      run("UPDATE pipeline_runs SET status='cancelled', finished_at=? WHERE id=? AND status IN ('queued','paused','running')", now(), runId);
    } else if (action === "pause") {
      if (liveRun?.id === runId) liveRun.controller.abort();
      run("UPDATE pipeline_runs SET status='paused' WHERE id=? AND status IN ('queued','running')", runId);
    } else if (action === "resume") {
      run("UPDATE pipeline_runs SET status='queued', error_message=NULL WHERE id=? AND status='paused'", runId);
      kick();
    } else if (action === "retry_failed") {
      const failed = all("SELECT * FROM pipeline_failed_items WHERE pipeline_run_id=? AND resolved=0", runId);
      check(failed.length > 0, "没有待重试的失败项");
      return retryFailedItems(categoryId, failed);
    } else {
      throw new Error("未知操作");
    }
  }

  async function retryFailedItems(categoryId, failedRows) {
    let resolved = 0;
    const cfg = library.config(categoryId);
    for (const item of failedRows) {
      const pay = JSON.parse(item.payload || "{}");
      try {
        if (item.step_name === "ingest" && pay.platform && pay.query) {
          const { docs, nextCursor } = await drivers.fetchSource({ source: pay.platform, query: pay.query, limit: 20, cursor: pay.cursor || null });
          const res = docs.length ? library.ingest(categoryId, docs) : { added: 0, duplicates: 0 };
          const cpKey = `${categoryId}:${pay.platform}:${pay.query}`;
          run(
            `UPDATE ingestion_checkpoints SET last_cursor=?, last_published_at=?, total_fetched_count=total_fetched_count+?, duplicate_count=duplicate_count+?, updated_at=? WHERE checkpoint_key=?`,
            nextCursor == null ? null : String(nextCursor),
            now(),
            res.added,
            res.duplicates,
            now(),
            cpKey,
          );
        } else if (item.step_name === "extract" && pay.doc_id) {
          const doc = library.docs(categoryId).find((d) => d.id === pay.doc_id);
          if (doc && !doc.is_locked) {
            const res = await modelService.assist("tag", cfg, [doc]);
            library.relabel(categoryId, [doc.id], "model", res.output);
          }
        }
        run("UPDATE pipeline_failed_items SET resolved=1, retry_count=retry_count+1 WHERE id=?", item.id);
        resolved++;
      } catch (e) {
        run("UPDATE pipeline_failed_items SET retry_count=retry_count+1, error_detail=? WHERE id=?", e.message, item.id);
      }
    }
    emit("state_changed", { category_id: categoryId });
    return { total: failedRows.length, resolved };
  }

  function listRuns(categoryId) {
    return all("SELECT * FROM pipeline_runs WHERE category_id=? ORDER BY rowid DESC LIMIT 40", categoryId).map((r) => ({
      ...r,
      steps: JSON.parse(r.steps),
      metrics_summary: JSON.parse(r.metrics_summary),
      logs: JSON.parse(r.logs),
    }));
  }

  function listFailedItems(categoryId) {
    return all("SELECT * FROM pipeline_failed_items WHERE category_id=? AND resolved=0 ORDER BY rowid DESC LIMIT 80", categoryId).map((x) => ({
      ...x,
      payload: JSON.parse(x.payload),
    }));
  }

  const schedulerTimer = setInterval(() => {
    if (closed) return;
    const ts = now();
    for (const cp of all("SELECT * FROM ingestion_checkpoints WHERE next_run_at IS NOT NULL AND next_run_at<=?", ts)) {
      const src = cp.source_config_id ? one("SELECT * FROM data_source_configs WHERE id=? AND is_enabled=1", cp.source_config_id) : null;
      if (!src || !src.interval_hours) continue;
      const nextAt = new Date(Date.now() + src.interval_hours * 3600000).toISOString();
      run("UPDATE ingestion_checkpoints SET next_run_at=? WHERE checkpoint_key=?", nextAt, cp.checkpoint_key);
      triggerRun(cp.category_id, {
        run_name: `定时增量 · ${src.name}`,
        steps: ["ingest", "clean", "mine"],
        source_ids: [src.id],
        mode: "incremental",
        trigger_type: "cron",
      });
    }
    for (const sch of all("SELECT * FROM scheduled_jobs WHERE is_enabled=1 AND next_run_at IS NOT NULL AND next_run_at<=?", ts)) {
      const nextAt = new Date(Date.now() + (sch.interval_hours || 24) * 3600000).toISOString();
      run("UPDATE scheduled_jobs SET last_run_at=?, next_run_at=? WHERE id=?", ts, nextAt, sch.id);
      triggerRun(sch.category_id, {
        run_name: sch.job_name,
        steps: JSON.parse(sch.pipeline_steps),
        source_ids: JSON.parse(sch.source_config_ids),
        mode: "incremental",
        max_cost_usd: sch.max_cost_usd,
        trigger_type: "cron",
        scheduled_job_id: sch.id,
      });
    }
  }, 15000).unref();

  return {
    listSources,
    saveSource,
    deleteSource,
    listCheckpoints,
    resetCheckpoint,
    testSourceConn,
    dryRunSource,
    listSchedules,
    saveSchedule,
    triggerRun,
    runAction,
    listRuns,
    listFailedItems,
    retryFailedItemById: async (categoryId, failedId) => {
      const row = one("SELECT * FROM pipeline_failed_items WHERE id=? AND category_id=?", failedId, categoryId);
      check(row, "失败记录不存在");
      return retryFailedItems(categoryId, [row]);
    },
    kick,
    close() {
      closed = true;
      clearInterval(schedulerTimer);
      clearTimeout(timer);
      if (!busy) return;
      const wait = new Promise((r) => {
        onIdle = r;
      });
      liveRun?.controller.abort();
      return wait;
    },
  };
}
