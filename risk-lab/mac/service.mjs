import { drainReplays } from "./replays.mjs";
import { collect, inspect, login, COLLECTOR_PLATFORMS, COLLECTOR_PLATFORM_META } from "../collector/index.mjs";
import { PROTOCOL_VERSION } from "../protocol/schema.mjs";
import { openCollectorStore, now } from "./store.mjs";
import { createGatewayClient, parseBatchFileContent, buildExportBundle } from "./client.mjs";

function normHost(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
}

function normUrlKey(rawUrl) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    const params = new URLSearchParams(u.search);
    for (const k of [...params.keys()]) {
      if (k.startsWith("utm_") || k === "ref") params.delete(k);
    }
    const qs = params.toString();
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return `${normHost(u.hostname)}${path}${qs ? `?${qs}` : ""}`;
  } catch {
    return String(rawUrl || "").trim().replace(/\/+$/, "");
  }
}

function extractDomain(rawUrl) {
  try {
    return normHost(new URL(String(rawUrl || "")).hostname);
  } catch {
    return "";
  }
}

function enrichCaptureWithEvidence(capture, snap) {
  if (!capture || typeof capture !== "object") return capture;
  const officialDomains = (Array.isArray(snap?.official_domains) ? snap.official_domains : [])
    .map(normHost)
    .filter(Boolean);
  const originKeys = new Set(
    (Array.isArray(snap?.origin_evidence_urls) ? snap.origin_evidence_urls : [])
      .map(normUrlKey)
      .filter(Boolean),
  );

  const annotate = (list) =>
    (Array.isArray(list) ? list : []).map((item) => {
      const domain = item?.domain ? normHost(item.domain) : extractDomain(item?.url);
      const isOfficial =
        typeof item?.is_official_domain === "boolean"
          ? item.is_official_domain
          : Boolean(domain && officialDomains.some((d) => domain === d || domain.endsWith(`.${d}`)));
      const matchesOrigin =
        item?.matches_origin_evidence === true ||
        Boolean(item?.url && originKeys.has(normUrlKey(item.url)));
      return {
        ...item,
        domain,
        is_official_domain: isOfficial,
        matches_origin_evidence: matchesOrigin,
      };
    });

  return {
    ...capture,
    retrieved_results: annotate(capture.retrieved_results),
    cited_sources: annotate(capture.cited_sources),
  };
}

export function createCollectorService({ dbPath, drivers = {}, emit = () => {} } = {}) {
  const store = openCollectorStore(dbPath);
  const drv = { collect, inspect, login, fetchFn: fetch, ...drivers };

  const recovered = store.run(
    "UPDATE local_tasks SET status='interrupted', error_message='采集器已重启，请先核对平台会话再决定是否重试', updated_at=? WHERE status IN ('running','queued')",
    now(),
  );
  if (recovered.changes > 0) {
    store.appendLog({
      level: "warn",
      scope: "queue",
      message: `检测到上次退出时有 ${recovered.changes} 条未完成任务，已安全标记为中断等待核对`,
    });
  }

  let busy = false;
  let closed = false;
  let timer = null;
  let live = null;
  let onIdle = null;
  let gatewayBatches = [];
  let gatewayStatus = null;
  let gatewayError = "";
  let gatewayLatencyMs = null;
  let gatewayCheckedAt = null;

  function client() {
    return createGatewayClient(store.getSetting("gateway_url"), store.getSetting("gateway_token"), drv.fetchFn);
  }

  function snapshot(extraError = null) {
    const rawTasks = store.all(
      `SELECT t.*, c.result_json FROM local_tasks t
       LEFT JOIN local_captures c ON c.task_id=t.task_id
       ORDER BY t.rowid DESC`,
    );

    const tasks = rawTasks.map((t) => {
      const snap = JSON.parse(t.prompt_snapshot);
      const cap = t.result_json ? enrichCaptureWithEvidence(JSON.parse(t.result_json), snap) : null;
      return {
        ...t,
        prompt_snapshot: snap,
        capture: cap,
        submitted: Boolean(t.submitted),
      };
    });

    const accounts = store.all("SELECT * FROM accounts ORDER BY platform, profile").map((a) => {
      const matching = tasks.filter((t) => t.ai_platform === a.platform && t.profile === a.profile);
      const durations = matching.map((t) => t.duration_ms).filter((n) => typeof n === "number" && n > 0);
      return {
        ...a,
        enabled: a.enabled !== 0,
        ready_count: matching.filter((t) => t.status === "ready").length,
        running_count: matching.filter((t) => t.status === "running" || t.status === "queued").length,
        done_count: matching.filter((t) => t.status === "done").length,
        failed_count: matching.filter((t) => ["failed", "interrupted"].includes(t.status)).length,
        avg_duration_ms: durations.length
          ? Math.round(durations.reduce((s, n) => s + n, 0) / durations.length)
          : null,
      };
    });

    const rawToken = store.getSetting("gateway_token");
    const settings = {
      gateway_url: store.getSetting("gateway_url"),
      gateway_token: rawToken ? "******" : "",
      has_gateway_token: Boolean(rawToken),
      profile: store.getSetting("profile") || "isolated",
      auto_submit: store.getSetting("auto_submit") === "1",
      worker_id: store.getSetting("worker_id") || "mac-collector-01",
      delay_ms: Number(store.getSetting("delay_ms") || 2000),
      show_window: store.getSetting("show_window") === "1",
      queue_paused: store.getSetting("queue_paused") === "1",
    };

    const logs = store.all("SELECT * FROM activity_logs ORDER BY id DESC LIMIT 120");

    return {
      dbPath: dbPath || ":memory:",
      platforms: COLLECTOR_PLATFORMS,
      platformMeta: COLLECTOR_PLATFORM_META,
      settings,
      accounts,
      tasks,
      replays: store.all("SELECT record FROM script_replays ORDER BY finished_at DESC").map(({record})=>{
        const row=JSON.parse(record);
        return {...row,capture:enrichCaptureWithEvidence(row.capture,row.prompt_snapshot)};
      }),
      liveRunner: {
        busy,
        queue_paused: settings.queue_paused,
        active_task_id: live?.task_id || null,
        active_platform: live?.platform || null,
        active_prompt: live?.prompt || null,
        started_at: live?.started_at || null,
      },
      gatewayStatus,
      gatewayBatches,
      gatewayLatencyMs,
      gatewayCheckedAt,
      gatewayError: extraError ?? gatewayError,
      logs,
    };
  }

  function pushState(err = null) {
    emit(snapshot(err));
  }

  async function refreshGateway({ logPing = false } = {}) {
    const started = Date.now();
    try {
      const c = client();
      const [status, batches] = await Promise.all([c.getStatus(), c.listBatches()]);
      gatewayStatus = status;
      gatewayBatches = batches;
      gatewayLatencyMs = Date.now() - started;
      gatewayCheckedAt = now();
      gatewayError = "";
      if (logPing) {
        store.appendLog({
          level: "success",
          scope: "gateway",
          message: `网关连通正常（${gatewayLatencyMs} ms），远端待领 ${status.pending_count ?? 0} 条`,
        });
      }
    } catch (e) {
      gatewayLatencyMs = null;
      gatewayCheckedAt = now();
      gatewayError = e.message;
      if (logPing) {
        store.appendLog({ level: "error", scope: "gateway", message: `网关连接失败: ${e.message}` });
      }
    }
    pushState();
  }

  async function claimFromGateway({ batch_id = null, platforms = [], limit = 20 } = {}) {
    const profile = store.getSetting("profile") || "isolated";
    let targetPlatforms = Array.isArray(platforms) ? platforms.filter(Boolean) : [];
    if (!targetPlatforms.length) {
      const enabledRows = store.all(
        "SELECT platform FROM accounts WHERE profile=? AND enabled=1",
        profile,
      );
      if (enabledRows.length > 0 && enabledRows.length < COLLECTOR_PLATFORMS.length) {
        targetPlatforms = enabledRows.map((r) => r.platform);
      }
    }

    const res = await client().claimTasks({
      worker_id: store.getSetting("worker_id") || "mac-collector-01",
      platforms: targetPlatforms,
      batch_id,
      limit,
    });
    const ts = now();
    const list = res.tasks || [];
    for (const t of list) {
      store.run(
        `INSERT OR REPLACE INTO local_tasks(
          task_id, batch_id, batch_name, source_mode, ai_platform, profile, run_index,
          prompt_snapshot, claim_token, status, submitted, error_code, error_message,
          created_at, updated_at, started_at, finished_at, duration_ms
        ) VALUES(?,?,?,?,?,?,?,?,?,'ready',0,NULL,NULL,?,?,NULL,NULL,NULL)`,
        t.task_id,
        t.batch_id,
        t.batch_name || t.batch_id,
        "gateway",
        t.ai_platform,
        profile,
        t.run_index || 1,
        JSON.stringify(t),
        t.claim_token || null,
        ts,
        ts,
      );
    }
    store.appendLog({
      level: list.length ? "success" : "info",
      scope: "gateway",
      message: list.length
        ? `已从 HTTP 网关领取 ${list.length} 条任务${batch_id ? `（批次 ${batch_id}）` : ""}`
        : "网关当前没有符合条件的可领取任务",
    });
    await refreshGateway();
    return list.length;
  }

  function importBatchJson(jsonText) {
    const bundle = parseBatchFileContent(jsonText);
    const profile = store.getSetting("profile") || "isolated";
    const ts = now();
    let inserted = 0;
    for (const t of bundle.tasks) {
      const res = store.run(
        `INSERT OR IGNORE INTO local_tasks(
          task_id, batch_id, batch_name, source_mode, ai_platform, profile, run_index,
          prompt_snapshot, claim_token, status, submitted, error_code, error_message,
          created_at, updated_at, started_at, finished_at, duration_ms
        ) VALUES(?,?,?,?,?,?,?,?,?,'ready',0,NULL,NULL,?,?,NULL,NULL,NULL)`,
        t.task_id,
        bundle.batch_id,
        bundle.batch_name,
        "file",
        t.ai_platform || bundle.target_ai_platforms[0],
        profile,
        t.run_index || 1,
        JSON.stringify(t),
        null,
        ts,
        ts,
      );
      inserted += res.changes || 0;
    }
    store.appendLog({
      level: "success",
      scope: "batch",
      message: `导入离线任务包 ${bundle.batch_name}（共展开 ${bundle.tasks.length} 条，新增入队 ${inserted} 条）`,
    });
    pushState();
    return bundle.tasks.length;
  }

  function exportCompletedJson(taskIds = null) {
    let rows;
    if (Array.isArray(taskIds) && taskIds.length) {
      const placeholders = taskIds.map(() => "?").join(",");
      rows = store.all(
        `SELECT result_json FROM local_captures WHERE task_id IN (${placeholders}) ORDER BY rowid DESC`,
        ...taskIds,
      );
      rows.push(...store.all(`SELECT json_extract(record,'$.capture') AS result_json FROM script_replays WHERE task_id IN (${placeholders})`,...taskIds));
    } else {
      rows = store.all("SELECT result_json FROM local_captures ORDER BY rowid DESC");
    }
    if (!rows.length) throw new Error("暂无已完成的本地采集记录可导出");
    return JSON.stringify(
      buildExportBundle(rows, store.getSetting("worker_id") || "mac-collector-01"),
      null,
      2,
    );
  }

  async function submitCompletedToGateway(taskIds = null, { force = false } = {}) {
    const rows = store
      .all(
        `SELECT t.task_id, t.batch_id, c.result_json FROM local_tasks t
         JOIN local_captures c ON c.task_id=t.task_id
         ${force ? "" : "WHERE t.submitted=0"}`,
      )
      .filter((r) => !taskIds?.length || taskIds.includes(r.task_id));

    if (!rows.length) return { accepted: 0, duplicates: 0, batches: 0 };

    const byBatch = new Map();
    for (const r of rows) {
      const list = byBatch.get(r.batch_id) || [];
      list.push(r);
      byBatch.set(r.batch_id, list);
    }

    let accepted = 0;
    let duplicates = 0;
    const workerId = store.getSetting("worker_id") || "mac-collector-01";
    const gw = client();

    for (const [batchId, batchRows] of byBatch.entries()) {
      const bundle = {
        protocol_version: PROTOCOL_VERSION,
        batch_id: batchId,
        collector_id: workerId,
        results: batchRows.map((r) => JSON.parse(r.result_json)),
      };
      const ack = await gw.submitResults(bundle);
      accepted += Number(ack.accepted || 0);
      duplicates += Number(ack.duplicates || 0);
      for (const r of batchRows) {
        store.run("UPDATE local_tasks SET submitted=1, updated_at=? WHERE task_id=?", now(), r.task_id);
      }
    }

    store.appendLog({
      level: "success",
      scope: "gateway",
      message: `已回传 ${rows.length} 条采集结果到网关（新增 ${accepted}，去重 ${duplicates}，涉及 ${byBatch.size} 个批次）`,
    });
    await refreshGateway();
    return { accepted, duplicates, batches: byBatch.size };
  }

  async function checkAccount(platform, profile) {
    try {
      const res = await drv.inspect({ platform, profile });
      const status = res.status || "unknown";
      store.run(
        "UPDATE accounts SET status=?, checked_at=?, error=NULL WHERE platform=? AND profile=?",
        status,
        now(),
        platform,
        profile,
      );
      store.appendLog({
        level: ["ready", "composer"].includes(status) ? "success" : "warn",
        scope: "session",
        platform,
        message: `会话巡检完成：状态=${status} (${profile})`,
      });
    } catch (e) {
      store.run(
        "UPDATE accounts SET status='error', checked_at=?, error=? WHERE platform=? AND profile=?",
        now(),
        e.message,
        platform,
        profile,
      );
      store.appendLog({
        level: "error",
        scope: "session",
        platform,
        message: `会话巡检失败 (${profile}): ${e.message}`,
      });
    }
    pushState();
  }

  async function inspectAllAccounts(platforms, profile) {
    const list = (Array.isArray(platforms) && platforms.length ? platforms : COLLECTOR_PLATFORMS).filter((p) =>
      COLLECTOR_PLATFORMS.includes(p),
    );
    store.appendLog({
      level: "info",
      scope: "session",
      message: `开始批量巡检 ${list.length} 个平台会话 (${profile})`,
    });
    for (const p of list) {
      if (closed) break;
      await checkAccount(p, profile);
    }
  }

  async function loginAccount(platform, profile) {
    store.appendLog({
      level: "info",
      scope: "session",
      platform,
      message: `已打开 ${platform} (${profile}) 人工登录窗口，等待用户完成登录后关闭窗口`,
    });
    pushState();
    try {
      const res = await drv.login({ platform, profile });
      store.run(
        "UPDATE accounts SET status=?, checked_at=?, error=NULL WHERE platform=? AND profile=?",
        res.status || "ready",
        now(),
        platform,
        profile,
      );
      store.appendLog({
        level: "success",
        scope: "session",
        platform,
        message: `登录态验证成功：${res.status || "ready"}`,
      });
    } catch (e) {
      store.run(
        "UPDATE accounts SET status='login_required', checked_at=?, error=? WHERE platform=? AND profile=?",
        now(),
        e.message,
        platform,
        profile,
      );
      store.appendLog({
        level: "warn",
        scope: "session",
        platform,
        message: `登录未完成: ${e.message}`,
      });
    }
    pushState();
  }

  function startTasks(taskIds) {
    if (!Array.isArray(taskIds) || !taskIds.length) return;
    const ts = now();
    let count = 0;
    for (const id of taskIds) {
      const res = store.run(
        "UPDATE local_tasks SET status='queued', error_code=NULL, error_message=NULL, updated_at=? WHERE task_id=? AND status IN ('ready','paused','failed','interrupted','cancelled')",
        ts,
        id,
      );
      count += res.changes || 0;
    }
    if (count > 0) {
      store.appendLog({
        level: "info",
        scope: "queue",
        message: `已将 ${count} 条任务加入本地执行队列`,
      });
    }
    pushState();
    kick();
  }

  function taskAction(taskId, action) {
    if (action === "cancel") {
      if (live?.task_id === taskId) live.controller.abort();
      store.run(
        "UPDATE local_tasks SET status='cancelled', updated_at=? WHERE task_id=? AND status IN ('ready','queued','paused')",
        now(),
        taskId,
      );
      store.appendLog({ level: "warn", scope: "queue", task_id: taskId, message: `已取消任务 ${taskId}` });
    } else if (action === "pause") {
      store.run(
        "UPDATE local_tasks SET status='paused', updated_at=? WHERE task_id=? AND status='queued'",
        now(),
        taskId,
      );
      store.appendLog({ level: "info", scope: "queue", task_id: taskId, message: `已暂停任务 ${taskId}` });
    } else if (action === "resume") {
      store.run(
        "UPDATE local_tasks SET status='queued', error_message=NULL, updated_at=? WHERE task_id=? AND status='paused'",
        now(),
        taskId,
      );
      store.appendLog({ level: "info", scope: "queue", task_id: taskId, message: `已恢复任务 ${taskId}` });
      kick();
    } else if (action === "retry") {
      store.run(
        "UPDATE local_tasks SET status='queued', error_code=NULL, error_message=NULL, updated_at=? WHERE task_id=? AND status IN ('failed','interrupted','cancelled','uncertain')",
        now(),
        taskId,
      );
      store.appendLog({ level: "info", scope: "queue", task_id: taskId, message: `正在重试任务 ${taskId}` });
      kick();
    }
    pushState();
  }

  function quickProbe({
    prompt_text,
    platforms = [],
    target_brand = "",
    competitors = [],
    official_domains = [],
    origin_evidence_urls = [],
    case_polarity = "adversarial_negative",
    auto_start = true,
    show_window,
  }) {
    const q = String(prompt_text || "").trim();
    if (!q) throw new Error("请输入需要测试的提问内容");
    const targetPlatforms = (Array.isArray(platforms) ? platforms : []).filter((p) =>
      COLLECTOR_PLATFORMS.includes(p),
    );
    if (!targetPlatforms.length) throw new Error("请至少选择一个目标 AI 平台");

    if (typeof show_window === "boolean") {
      store.setSetting("show_window", show_window ? "1" : "0");
    }

    const profile = store.getSetting("profile") || "isolated";
    const batchId = `probe_${Date.now().toString(36)}`;
    const batchName = `即时快测 · ${String(target_brand || "自定义探针").trim()}`;
    const promptId = `prb_${Date.now().toString(36)}`;
    const ts = now();
    const createdIds = [];

    for (const p of targetPlatforms) {
      const taskId = `tsk_prb_${Date.now().toString(36)}_${p}_${Math.random().toString(36).slice(2, 6)}`;
      const snapshotPayload = {
        task_id: taskId,
        batch_id: batchId,
        prompt_id: promptId,
        prompt_code: `probe_${p}`,
        ai_platform: p,
        run_index: 1,
        prompt_text: q,
        prompt_text_zh: q,
        case_polarity: ["adversarial_negative", "neutral_selection", "positive_baseline"].includes(case_polarity)
          ? case_polarity
          : "adversarial_negative",
        intent_type: "negative_verification",
        target_brand: String(target_brand || "").trim(),
        competitors: Array.isArray(competitors) ? competitors : [],
        official_domains: Array.isArray(official_domains) ? official_domains : [],
        origin_evidence_urls: Array.isArray(origin_evidence_urls) ? origin_evidence_urls : [],
      };
      store.run(
        `INSERT INTO local_tasks(
          task_id, batch_id, batch_name, source_mode, ai_platform, profile, run_index,
          prompt_snapshot, claim_token, status, submitted, error_code, error_message,
          created_at, updated_at, started_at, finished_at, duration_ms
        ) VALUES(?,?,?,?,?,?,?,?,NULL,'ready',0,NULL,NULL,?,?,NULL,NULL,NULL)`,
        taskId,
        batchId,
        batchName,
        "probe",
        p,
        profile,
        1,
        JSON.stringify(snapshotPayload),
        ts,
        ts,
      );
      createdIds.push(taskId);
    }

    store.appendLog({
      level: "info",
      scope: "probe",
      message: `创建单题快测（${targetPlatforms.join(", ")}）: ${q.slice(0, 60)}${q.length > 60 ? "…" : ""}`,
    });

    if (auto_start !== false) {
      startTasks(createdIds);
    } else {
      pushState();
    }
    return { batch_id: batchId, task_ids: createdIds };
  }

  function deleteTasks(taskIds) {
    if (!Array.isArray(taskIds) || !taskIds.length) return 0;
    let deleted = 0;
    for (const id of taskIds) {
      const res = store.run("DELETE FROM local_tasks WHERE task_id=? AND status!='running'", id);
      deleted += res.changes || 0;
    }
    if (deleted > 0) {
      store.appendLog({ level: "info", scope: "queue", message: `已移除 ${deleted} 条本地任务记录` });
    }
    pushState();
    return deleted;
  }

  function housekeeping(action) {
    let changes = 0;
    if (action === "clear_submitted") {
      changes = store.run("DELETE FROM local_tasks WHERE submitted=1 AND status='done'").changes || 0;
      store.appendLog({ level: "info", scope: "system", message: `清理已回传历史任务 ${changes} 条` });
    } else if (action === "clear_cancelled") {
      changes = store.run("DELETE FROM local_tasks WHERE status='cancelled'").changes || 0;
      store.appendLog({ level: "info", scope: "system", message: `清理已取消任务 ${changes} 条` });
    } else if (action === "reset_interrupted") {
      changes =
        store.run(
          "UPDATE local_tasks SET status='ready', error_code=NULL, error_message=NULL, updated_at=? WHERE status IN ('interrupted','failed')",
          now(),
        ).changes || 0;
      store.appendLog({ level: "info", scope: "queue", message: `已重置 ${changes} 条中断/失败任务为待启动` });
    } else if (action === "clear_logs") {
      changes = store.run("DELETE FROM activity_logs").changes || 0;
    }
    pushState();
    return changes;
  }

  function kick() {
    if (closed || busy || timer) return;
    if (store.getSetting("queue_paused") === "1") return;
    timer = setTimeout(async () => {
      timer = null;
      if (closed || busy || store.getSetting("queue_paused") === "1") return;
      const task = store.one(
        `SELECT t.* FROM local_tasks t
         LEFT JOIN accounts a ON a.platform=t.ai_platform AND a.profile=t.profile
         WHERE t.status='queued' AND COALESCE(a.enabled, 1)=1
         ORDER BY t.rowid LIMIT 1`,
      );
      if (!task) return;

      busy = true;
      const startedIso = now();
      const startedMs = Date.now();
      const controller = new AbortController();
      const snap = JSON.parse(task.prompt_snapshot);
      live = {
        task_id: task.task_id,
        platform: task.ai_platform,
        prompt: snap.prompt_text || "",
        started_at: startedIso,
        controller,
      };

      store.run(
        "UPDATE local_tasks SET status='running', started_at=?, finished_at=NULL, duration_ms=NULL, updated_at=? WHERE task_id=?",
        startedIso,
        startedIso,
        task.task_id,
      );
      store.appendLog({
        level: "info",
        scope: "runner",
        task_id: task.task_id,
        platform: task.ai_platform,
        message: `开始采集 [${task.ai_platform}] #${task.run_index}: ${(snap.prompt_text || "").slice(0, 48)}`,
      });
      pushState();

      if (task.source_mode === "gateway" && task.claim_token) {
        await client()
          .heartbeat({ task_id: task.task_id, claim_token: task.claim_token, status: "running" })
          .catch(() => {});
      }

      const showWindow = store.getSetting("show_window") === "1";

      try {
        const cap = await drv.collect({
          platform: task.ai_platform,
          profile: task.profile,
          prompt: snap.prompt_text,
          showWindow,
          signal: controller.signal,
        });
        const finishedIso = cap.finishedAt || now();
        const durationMs = Math.max(1, Date.now() - startedMs);
        const resultItem = enrichCaptureWithEvidence(
          {
            task_id: task.task_id,
            claim_token: task.claim_token || undefined,
            batch_id: task.batch_id,
            prompt_id: snap.prompt_id || snap.id,
            prompt_code: snap.prompt_code,
            prompt_text: snap.prompt_text,
            ai_platform: task.ai_platform,
            run_index: task.run_index,
            collected_at: finishedIso,
            conversation_url: cap.conversationUrl || "",
            raw_answer_markdown: cap.answer || cap.answerMarkdown || "",
            thinking_text: cap.thinking || "",
            search_summary: cap.searchSummary || "",
            search_queries: cap.queries || [],
            retrieved_results: cap.results || [],
            cited_sources: cap.citations || [],
            stream_complete: Boolean(cap.streamComplete !== false),
            warnings: cap.warnings || [],
            raw_archive: cap.raw || {},
          },
          snap,
        );

        store.run(
          "INSERT OR REPLACE INTO local_captures VALUES(?,?,?)",
          task.task_id,
          JSON.stringify(resultItem),
          finishedIso,
        );
        store.run(
          "UPDATE local_tasks SET status='done', finished_at=?, duration_ms=?, updated_at=? WHERE task_id=?",
          finishedIso,
          durationMs,
          finishedIso,
          task.task_id,
        );
        store.appendLog({
          level: "success",
          scope: "runner",
          task_id: task.task_id,
          platform: task.ai_platform,
          message: `采集完成 (${(durationMs / 1000).toFixed(1)}s) · 搜索词 ${resultItem.search_queries.length} · 引用 ${resultItem.cited_sources.length}`,
        });

        if (task.source_mode === "gateway" && store.getSetting("auto_submit") === "1") {
          await submitCompletedToGateway([task.task_id]).catch((e) => {
            gatewayError = "结果已缓存在本地，回传网关失败: " + e.message;
            store.appendLog({
              level: "error",
              scope: "gateway",
              task_id: task.task_id,
              message: gatewayError,
            });
          });
        }
      } catch (e) {
        const finishedIso = now();
        const durationMs = Math.max(1, Date.now() - startedMs);
        if (["LOGIN_REQUIRED", "CAPTCHA_REQUIRED", "PROFILE_BUSY", "MISSING_PROFILE"].includes(e.code)) {
          store.run(
            "UPDATE accounts SET status=?, checked_at=?, error=? WHERE platform=? AND profile=?",
            e.code === "CAPTCHA_REQUIRED" ? "captcha_required" : "login_required",
            finishedIso,
            e.message,
            task.ai_platform,
            task.profile,
          );
          store.run(
            "UPDATE local_tasks SET status='paused', error_code=?, error_message=?, updated_at=? WHERE status='queued' AND ai_platform=? AND profile=?",
            e.code,
            e.message,
            finishedIso,
            task.ai_platform,
            task.profile,
          );
        }
        const status = controller.signal.aborted ? "cancelled" : "failed";
        store.run(
          "UPDATE local_tasks SET status=?, error_code=?, error_message=?, finished_at=?, duration_ms=?, updated_at=? WHERE task_id=?",
          status,
          e.code || "COLLECT_ERROR",
          e.message || "采集失败",
          finishedIso,
          durationMs,
          finishedIso,
          task.task_id,
        );
        store.appendLog({
          level: "error",
          scope: "runner",
          task_id: task.task_id,
          platform: task.ai_platform,
          message: `[${e.code || "COLLECT_ERROR"}] ${e.message || "采集失败"}`,
        });
        if (task.source_mode === "gateway" && task.claim_token) {
          await client()
            .heartbeat({
              task_id: task.task_id,
              claim_token: task.claim_token,
              status: "failed",
              error_code: e.code || "COLLECT_ERROR",
              error_message: e.message,
            })
            .catch(() => {});
        }
      } finally {
        busy = false;
        live = null;
        pushState();
        if (closed) onIdle?.();
        else if (
          store.getSetting("queue_paused") !== "1" &&
          store.one(
            `SELECT 1 FROM local_tasks t
             LEFT JOIN accounts a ON a.platform=t.ai_platform AND a.profile=t.profile
             WHERE t.status='queued' AND COALESCE(a.enabled, 1)=1`,
          )
        ) {
          const cfgDelay = Number(store.getSetting("delay_ms") || 2000);
          setTimeout(kick, drv.delayMs ?? cfgDelay);
        }
      }
    }, 20);
  }

  async function handleCommand(m) {
    try {
      if (m.op === "init" || m.op === "refresh_gateway" || m.op === "ping_gateway") {
        await refreshGateway({ logPing: m.op === "ping_gateway" });
      } else if (m.op === "configure") {
        if (typeof m.gateway_url === "string") store.setSetting("gateway_url", m.gateway_url.trim());
        if (m.clear_token) store.setSetting("gateway_token", "");
        else if (typeof m.gateway_token === "string") store.setSetting("gateway_token", m.gateway_token.trim());
        if (["isolated", "desktop"].includes(m.profile)) store.setSetting("profile", m.profile);
        if (typeof m.auto_submit === "boolean") store.setSetting("auto_submit", m.auto_submit ? "1" : "0");
        if (typeof m.worker_id === "string" && m.worker_id.trim()) store.setSetting("worker_id", m.worker_id.trim());
        if (m.delay_ms !== undefined) {
          const d = Math.max(0, Math.min(60000, Number(m.delay_ms) || 0));
          store.setSetting("delay_ms", String(d));
        }
        if (typeof m.show_window === "boolean") store.setSetting("show_window", m.show_window ? "1" : "0");
        await refreshGateway({ logPing: Boolean(m.log_ping) });
      } else if (m.op === "claim_gateway") {
        await claimFromGateway(m);
      } else if (m.op === "import_file") {
        importBatchJson(m.content);
      } else if (m.op === "push_gateway") {
        await submitCompletedToGateway(m.ids);
      } else if (m.op === "repush_tasks") {
        await submitCompletedToGateway(m.ids, { force: true });
      } else if (m.op === "inspect_account") {
        await checkAccount(m.platform, m.profile || store.getSetting("profile"));
      } else if (m.op === "inspect_all_accounts") {
        await inspectAllAccounts(m.platforms, m.profile || store.getSetting("profile"));
      } else if (m.op === "login_account") {
        await loginAccount(m.platform, m.profile || store.getSetting("profile"));
      } else if (m.op === "toggle_platform") {
        const profile = m.profile || store.getSetting("profile") || "isolated";
        const nextEnabled = m.enabled ? 1 : 0;
        store.run(
          "UPDATE accounts SET enabled=? WHERE platform=? AND profile=?",
          nextEnabled,
          m.platform,
          profile,
        );
        store.appendLog({
          level: "info",
          scope: "session",
          platform: m.platform,
          message: `${m.platform} (${profile}) 已${nextEnabled ? "启用队列调度" : "暂停队列调度"}`,
        });
        pushState();
        if (nextEnabled) kick();
      } else if (m.op === "toggle_queue_pause") {
        const paused = Boolean(m.paused);
        store.setSetting("queue_paused", paused ? "1" : "0");
        store.appendLog({
          level: paused ? "warn" : "info",
          scope: "queue",
          message: paused ? "已全局暂停本地执行队列调度" : "已恢复本地执行队列调度",
        });
        pushState();
        if (!paused) kick();
      } else if (m.op === "quick_probe") {
        quickProbe(m);
      } else if (m.op === "start_tasks") {
        startTasks(m.ids);
      } else if (m.op === "task_action") {
        taskAction(m.task_id, m.action);
      } else if (m.op === "delete_tasks") {
        deleteTasks(m.ids);
      } else if (m.op === "housekeeping") {
        housekeeping(m.action);
      }
    } catch (e) {
      store.appendLog({ level: "error", scope: "system", message: e.message });
      pushState(e.message);
    }
  }

  return {
    store,
    snapshot,
    handleCommand,
    refreshGateway,
    claimFromGateway,
    importBatchJson,
    exportCompletedJson,
    submitCompletedToGateway,
    startTasks,
    quickProbe,
    deleteTasks,
    housekeeping,
    async close() {
      closed = true;
      clearTimeout(timer);
      if (busy) {
        await new Promise((r) => {
          onIdle = r;
        });
      }
      store.close();
    },
  };
}

// Child process IPC entrypoint spawned by mac/main.cjs
if (process.send && !process.env.RISK_COLLECTOR_LIBRARY_ONLY) {
  const { resolve } = await import("node:path");
  const { mkdirSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const dir = resolve(process.env.RISK_DATA_DIR || fileURLToPath(new URL("../.data", import.meta.url)));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dbPath = resolve(process.env.RISK_COLLECTOR_DB || resolve(dir, "collector-agent.sqlite"));

  const svc = createCollectorService({
    dbPath,
    emit: (data) => {
      if (process.connected) process.send(data);
    },
  });

  const syncReplays=()=>{
    try{
      if(drainReplays(svc.store,dir)>0 && process.connected)process.send(svc.snapshot());
    }catch(e){if(process.connected)process.send(svc.snapshot(e.message))}
  };
  if(!process.env.RISK_COLLECTOR_DB || process.env.RISK_DATA_DIR){
    syncReplays();
    const poll=setInterval(syncReplays,2000);
    process.once("disconnect",()=>clearInterval(poll));
  }
  process.on("message", (msg) => {
    if (msg?.op === "request_export") {
      try {
        const json = svc.exportCompletedJson(msg.ids);
        if (process.connected) {
          process.send({ __exportJson: json, defaultName: msg.defaultName || "capture_results.json" });
        }
      } catch (e) {
        if (process.connected) process.send(svc.snapshot(e.message));
      }
      return;
    }
    void svc.handleCommand(msg);
  });
  process.on("disconnect", async () => {
    await svc.close();
    process.exit(0);
  });
  void svc.refreshGateway();
}
