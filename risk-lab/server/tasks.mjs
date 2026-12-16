import { normalize } from "../collector/normalize.mjs";
import { collect, login } from "../collector/index.mjs";
import { fetchSource, validateDatasetId } from "../mining/sources.mjs";
import { analyzeRun, summarize } from "../analysis/index.mjs";
import { id, json, now, check } from "./db.mjs";
export function queue(store, library, notify, overrides = {}) {
  const drivers = { collect, login, fetchSource, ...overrides };
  const { all, one, run, atomic } = store;
  let busy = false,
    timer,
    live,
    closed = false,
    nextAt = 0,
    onIdle;
  run(
    "UPDATE jobs SET status='interrupted',finished=?,error='服务已重启，未自动重发。请先检查平台会话。' WHERE status IN ('running','queued')",
    now(),
  );
  function record(k, kind, input, retryOf = null) {
    const pk = id();
    run(
      "INSERT INTO jobs(id,category,kind,status,input,created,retry_of) VALUES(?,?,?,'queued',?,?,?)",
      pk,
      k,
      kind,
      json(input),
      now(),
      retryOf,
    );
    return pk;
  }
  function feedJob(k, feedId, more = false) {
    const f = one("SELECT * FROM feeds WHERE category=? AND id=?", k, feedId);
    check(f, "数据源不存在");
    check(!more || f.cursor, "没有后续页");
    check(
      !one(
        "SELECT 1 FROM jobs WHERE status IN ('queued','running','paused') AND json_extract(input,'$.feedId')=?",
        feedId,
      ),
      "该来源正在采集",
    );
    return record(k, "fetch", { ...JSON.parse(f.options), feedId, cursor: more ? f.cursor : null });
  }
  function setFeed(k, { source, query, limit, interval }) {
    check(
      ["github", "appstore", "youtube", "reddit", "google_paa", "apify"].includes(source) &&
        typeof query === "string" &&
        query.trim(),
      "请检查来源与关键词",
    );
    check(Number.isInteger(limit) && limit >= 1 && limit <= 50, "单次抓取 1–50 条");
    if (source === "apify") validateDatasetId(query.trim());
    const pk = id();
    run(
      "INSERT INTO feeds VALUES (?,?,?,NULL,0,NULL,NULL)",
      pk,
      k,
      json({ source, query: query.trim(), limit }),
    );
    schedule(k, pk, interval);
    return pk;
  }
  function schedule(k, pk, h) {
    check([0, 1, 6, 12, 24, 168].includes(h), "间隔无效");
    run(
      "UPDATE feeds SET interval_hours=?, next_at=? WHERE id=? AND category=?",
      h,
      h ? new Date(Date.now() + 3600000 * h).toISOString() : null,
      pk,
      k,
    );
  }
  function tick() {
    for (const f of all("SELECT * FROM feeds WHERE next_at<=?", now())) {
      schedule(f.category, f.id, f.interval_hours);
      if (
        !one(
          "SELECT 1 FROM jobs WHERE status IN ('queued','running','paused') AND json_extract(input,'$.feedId')=?",
          f.id,
        )
      )
        feedJob(f.category, f.id);
    }
    kick();
  }
  function dispatch(k, options) {
    const batch = library.batch(k, options);
    const { profile } = options;
    check(["isolated", "desktop"].includes(profile), "请指定登录方式");
    check(batch.tasks.length * options.repeats * options.platforms.length <= 60, "每批最多 60 次对话");
    return atomic(() => {
      for (let n = 1; n <= options.repeats; n++) {
        for (const prompt of batch.tasks) {
          for (const platform of options.platforms) {
            record(k, "capture", { platform, profile, prompt, batch_id: batch.batch_id, run_index: n });
          }
        }
      }
      return batch.batch_id;
    });
  }
  function finish(pk, status, summary, error, payload) {
    atomic(() => {
      if (payload) run("INSERT INTO captures VALUES(?,?)", pk, json(payload));
      run(
        "UPDATE jobs SET status=?,finished=?,summary=?,error=? WHERE id=?",
        status,
        now(),
        json(summary),
        error,
        pk,
      );
    });
  }
  function storeCapture(pk, prompt, capture) {
    check(capture?.prompt === prompt.prompt_text && capture.answer?.trim(), "回答为空或与提问不符");
    const analysis = analyzeRun(capture, prompt, prompt.brand);
    finish(pk, "done", { analysis }, null, capture);
  }
  function kick() {
    if (closed || busy || timer) return;
    timer = setTimeout(
      () => {
        timer = null;
        void work();
      },
      Math.max(20, nextAt - Date.now()),
    );
  }
  async function work() {
    if (closed || busy) return;
    const job = one("SELECT * FROM jobs WHERE status='queued' ORDER BY rowid LIMIT 1");
    if (!job) return;
    busy = true;
    const controller = new AbortController(),
      signal = controller.signal;
    live = { id: job.id, controller };
    const input = JSON.parse(job.input),
      k = job.category;
    run("UPDATE jobs SET status='running',started=? WHERE id=?", now(), job.id);
    notify();
    let result;
    try {
      if (job.kind === "fetch") {
        const { source, query, limit, cursor } = input;
        const { docs, nextCursor } = await drivers.fetchSource(
          { source, query, limit, cursor },
          {
            fetchFn: (url, opts) =>
              fetch(url, { ...opts, signal: AbortSignal.any([signal, opts.signal].filter(Boolean)) }),
          },
        );
        signal.throwIfAborted();
        atomic(() => atomicFetch(k, job, input, docs, nextCursor));
      } else if (job.kind === "login") {
        await drivers.login({ ...input, signal });
        finish(job.id, "done", {}, null);
      } else {
        const current = library.batch(k, { ids: [input.prompt.id], platforms: [input.platform], repeats: 1 })
          .tasks[0];
        check(current.prompt_text === input.prompt.prompt_text, "排队后题目已改，请重新创建任务");
        result = await drivers.collect({
          platform: input.platform,
          profile: input.profile,
          prompt: input.prompt.prompt_text,
          signal,
        });
        check(result?.platform === input.platform, "采集平台与任务不符");
        storeCapture(job.id, input.prompt, result);
      }
    } catch (e) {
      if (
        job.kind === "capture" &&
        [
          "LOGIN_REQUIRED",
          "CAPTCHA_REQUIRED",
          "PROFILE_BUSY",
          "MISSING_PROFILE",
          "MISSING_ELECTRON",
        ].includes(e.code)
      ) {
        run(
          "UPDATE jobs SET status='paused',error=? WHERE kind='capture' AND status='queued' AND json_extract(input,'$.platform')=? AND json_extract(input,'$.profile')=?",
          e.message,
          input.platform,
          input.profile,
        );
      }
      finish(
        job.id,
        signal.aborted ? "cancelled" : "failed",
        {},
        signal.aborted ? "已停止，已提交的问题可能仍保留在平台" : e.message || "处理失败",
        e.partial || result,
      );
    } finally {
      busy = false;
      live = null;
      notify();
      nextAt = Date.now() + (drivers.delayMs ?? (job.kind === "capture" ? 11000 : 1000));
      if (closed) onIdle?.();
      else if (one("SELECT 1 FROM jobs WHERE status='queued'")) kick();
    }
  }
  function atomicFetch(k, job, input, docs, nextCursor) {
    const counts = docs.length ? library.ingest(k, docs) : { added: 0, duplicates: 0, filtered: 0 };
    run(
      "UPDATE feeds SET cursor=?, last_at=? WHERE category=? AND id=?",
      nextCursor == null ? null : String(nextCursor),
      now(),
      k,
      input.feedId,
    );
    finish(job.id, "done", { ...counts, received: docs.length }, null);
  }
  function action(k, pk, method) {
    const job = one("SELECT * FROM jobs WHERE id=? AND category=?", pk, k);
    check(job, "任务不存在");
    if (method === "cancel") {
      if (live?.id === pk) live.controller.abort();
      else
        run(
          "UPDATE jobs SET status='cancelled', finished=? WHERE id=? AND status IN ('queued','paused')",
          now(),
          pk,
        );
    } else if (method === "retry") {
      check(["interrupted", "failed", "cancelled"].includes(job.status), "只允许重试异常任务");
      check(!one("SELECT 1 FROM jobs WHERE retry_of=?", pk), "已创建重试任务，请在最新一条记录上操作");
      const input = JSON.parse(job.input);
      if (job.kind === "capture") {
        const current = library.batch(k, { ids: [input.prompt.id], platforms: [input.platform], repeats: 1 })
          .tasks[0];
        check(current.prompt_text === input.prompt.prompt_text, "题目已改，请从提示词库发起新任务");
      }
      record(k, job.kind, input, pk);
    } else if (method === "pause" || method === "resume") {
      const [from, to] = method === "pause" ? ["queued", "paused"] : ["paused", "queued"];
      run("UPDATE jobs SET status=?, error=NULL WHERE category=? AND status=?", to, k, from);
    } else throw new Error("未知任务操作");
  }
  function list(k) {
    const jobs = all(
      "SELECT jobs.*, EXISTS(SELECT 1 FROM captures WHERE job_id=jobs.id) archived FROM jobs WHERE category=? ORDER BY rowid DESC",
      k,
    ).map((j) => ({ ...j, summary: JSON.parse(j.summary), input: JSON.parse(j.input) }));
    const feeds = all("SELECT * FROM feeds WHERE category=? ORDER BY rowid", k).map((f) => ({
      ...f,
      ...JSON.parse(f.options),
    }));
    const runs = jobs.filter((j) => j.status === "done" && j.kind === "capture");
    return { jobs, feeds, report: summarize(runs.map((j) => j.summary)) };
  }
  function reanalyze(k) {
    return atomic(() => {
      let n = 0;
      for (const row of all("SELECT id FROM jobs WHERE category=? AND kind='capture' AND status='done'", k)) {
        const { capture, prompt, analysis: prev } = archive(k, row.id);
        const analysis = analyzeRun(capture, prompt, prompt.brand);
        store.audit(k, row.id, "reanalysis", prev);
        run("UPDATE jobs SET summary=? WHERE id=?", json({ analysis }), row.id);
        n++;
      }
      return n;
    });
  }
  function archive(k, pk) {
    const row = one(
      "SELECT jobs.*,payload FROM jobs JOIN captures ON jobs.id=captures.job_id WHERE jobs.category=? AND jobs.id=?",
      k,
      pk,
    );
    check(row, "未找到记录");
    const input = JSON.parse(row.input);
    const original = JSON.parse(row.payload);
    const capture = original.raw ? normalize(original) : original;
    return {
      id: pk,
      ...input,
      status: row.status,
      error: row.error,
      analysis: JSON.parse(row.summary)?.analysis,
      capture,
      original: json(capture) === row.payload ? undefined : original,
      evidence: input.prompt.origin_insight_ids.map((id) => library.raw(k, id)),
    };
  }
  const interval = setInterval(tick, 15000).unref();
  function close() {
    closed = true;
    clearInterval(interval);
    clearTimeout(timer);
    if (!busy) return;
    const wait = new Promise((resolve) => {
      onIdle = resolve;
    });
    live.controller.abort();
    return wait;
  }
  return {
    reanalyze,
    dispatch,
    record,
    action,
    setFeed,
    schedule,
    feedJob,
    list,
    archive,
    storeCapture,
    kick,
    close,
  };
}
