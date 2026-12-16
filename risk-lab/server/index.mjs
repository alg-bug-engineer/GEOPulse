import { sourceKeys } from "./source-keys.mjs";
import { evidenceCsv } from "../analysis/evidence.mjs";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { json, check, openStore } from "./db.mjs";
import { corpus } from "./corpus.mjs";
import { queue } from "./tasks.mjs";
import { fetchSource } from "../mining/index.mjs";
import { assist, modelInfo } from "./model.mjs";
const root = fileURLToPath(new URL("..", import.meta.url));
export function app({ path, drivers, keys = {} } = {}) {
  const pull = (input, options) => fetchSource(input, { ...options, env: keys });
  const clients = new Set();
  const notify = () => {
    for (const res of clients) res.write("data: refresh\n\n");
  };
  const store = openStore(path ?? ":memory:");
  const lib = corpus(store);
  const tasks = queue(store, lib, notify, { ...drivers, fetchSource: drivers?.fetchSource ?? pull });
  const readOnly = new Set([
    "state",
    "raw",
    "draft",
    "archive",
    "batch",
    "preview",
    "replayPreview",
    "export",
    "csv",
  ]);
  async function route(op, b) {
    const k = b.category || lib.categories()[0].key;
    const c = lib.config(k);
    switch (op) {
      case "state": {
        const docs = lib.docs(k);
        const groups = lib
          .groups(k, true, docs)
          .map(({ items, ...g }) => ({ ...g, ids: items.map((x) => x.id) }));
        return {
          configuredSources: {
            apify: !!keys.APIFY_TOKEN,
            google_paa: !!keys.SERPER_API_KEY,
            youtube: !!keys.YOUTUBE_API_KEY,
            reddit: !!keys.REDDIT_ACCESS_TOKEN,
          },
          categories: lib.categories(),
          config: c,
          yaml: lib.yaml(k),
          docs,
          groups,
          prompts: lib.prompts(k),
          ...tasks.list(k),
          model: modelInfo(),
          usage: store
            .all(
              "SELECT created,payload FROM history WHERE category=? AND action='modelCost' ORDER BY rowid DESC",
              k,
            )
            .map((r) => ({ ...JSON.parse(r.payload), created: r.created })),
        };
      }
      case "config": {
        const input = b.yaml ?? b.config;
        if (!b.create)
          check(
            (typeof input === "string" ? (await import("yaml")).parse(input, { maxAliasCount: 0 }) : input)
              .category_id === k,
            "更新时不能修改分类 ID",
          );
        return lib.save(input, b.create);
      }
      case "preview":
        return (await pull({ source: b.source, query: b.query, limit: 5 })).docs;
      case "feed":
        return store.atomic(() => {
          const pk = tasks.setFeed(k, b);
          return tasks.feedJob(k, pk);
        });
      case "fetch":
        return tasks.feedJob(k, b.id, b.more);
      case "schedule":
        return tasks.schedule(k, b.id, b.interval);
      case "ingest":
        return lib.ingest(k, b.docs);
      case "raw":
        return lib.raw(k, b.id);
      case "review":
        check(["discard", "restore", "verify", "replay"].includes(b.action), "未知复核操作");
        return lib.relabel(k, b.ids, b.action, b.patch);
      case "replayPreview":
        return lib.relabel(k, b.ids, "replay", {}, true);
      case "draft":
        return lib.drafts(k, b.key, b.ids);
      case "publish":
        return lib.publish(k, b.key, b.ids, b.edits);
      case "prompt":
        return lib.editPrompt(k, b.id, b.patch);
      case "batch":
        return lib.batch(k, b);
      case "dispatch":
        return tasks.dispatch(k, b);
      case "login": {
        check(
          ["doubao", "deepseek"].includes(b.platform) && ["isolated", "desktop"].includes(b.profile),
          "未知账号",
        );
        return tasks.record(k, "login", { platform: b.platform, profile: b.profile });
      }
      case "job":
        return tasks.action(k, b.id, b.action);
      case "reanalyze":
        return tasks.reanalyze(k);
      case "archive":
        return tasks.archive(k, b.id);
      case "csv":
        return evidenceCsv(
          tasks
            .list(k)
            .jobs.filter((j) => j.archived && j.status === "done")
            .map((j) => tasks.archive(k, j.id)),
        );
      case "export":
        return {
          ...tasks.list(k),
          duplicates: store
            .all("SELECT original,raw,created FROM duplicate_snapshots WHERE category=?", k)
            .map((r) => ({ ...r, raw: JSON.parse(r.raw) })),
          config: c,
          documents: lib.docs(k).map((d) => ({ labels: d, raw: lib.raw(k, d.id) })),
          prompts: lib.prompts(k),
          conversations: tasks
            .list(k)
            .jobs.filter((j) => j.archived)
            .map((j) => tasks.archive(k, j.id)),
          history: store.all("SELECT * FROM history WHERE category=?", k),
        };
      case "assist": {
        const rows = lib.docs(k).filter((d) => b.ids.includes(d.id));
        check(rows.length > 0 && rows.length <= 5, "请指定 1–5 条语料");
        if (b.mode === "tag") check(rows.length === 1 && !rows[0].is_locked, "请选择一条未锁定语料");
        const result = await assist(b.mode, c, rows, b.prompt);
        const { output, ...cost } = result;
        store.audit(k, rows[0].id, "modelCost", cost);
        if (b.mode === "tag") lib.relabel(k, b.ids, "model", output);
        return result;
      }
      default:
        throw new Error("未知操作");
    }
  }
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    const host = "127.0.0.1:" + req.socket.localPort;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== "http://" + host)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      const path = req.url.split("?")[0];
      if (req.method === "GET") {
        if (path === "/events") {
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          clients.add(res);
          res.write(": listening\n\n");
          const ping = setInterval(() => res.write(": live\n\n"), 20000);
          res.on("close", () => {
            clients.delete(res);
            clearInterval(ping);
          });
          return;
        }
        const name = path === "/" ? "/index.html" : path;
        if (
          !(/^\/assets\/[a-zA-Z0-9_-]+\.(js|css)$/.test(name) || name === "/index.html") ||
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
      check(
        req.method === "POST" &&
          path.startsWith("/api/") &&
          req.headers["content-type"] === "application/json",
        "无效请求",
      );
      const op = path.slice(5);
      let size = 0;
      const chunks = [];
      for await (const part of req) {
        size += part.length;
        check(size <= 16 * 1024 * 1024, "请求超过 16 MB");
        chunks.push(part);
      }
      const result = await route(op, JSON.parse(Buffer.concat(chunks).toString()));
      if (!readOnly.has(op)) {
        notify();
        tasks.kick();
      }
      res.setHeader("Content-Type", "application/json");
      res.end(json(result ?? null));
    } catch (e) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(json({ error: e.message }));
    }
  });
  return {
    server,
    route,
    tasks,
    store,
    lib,
    close() {
      for (const r of clients) r.end();
      server.close();
      const pending = tasks.close();
      if (pending) return pending.then(store.close);
      store.close();
    },
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const dir = resolve(process.env.RISK_DATA_DIR || root + ".data");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const port = Number(process.env.PORT || 5196);
  const instance = app({ keys: sourceKeys(), path: resolve(dir, "risk.sqlite") });
  for (const sig of ["SIGINT", "SIGTERM"])
    process.once(sig, async () => {
      await instance.close();
      process.exit(0);
    });
  instance.server.listen(port, "127.0.0.1", () => console.log("决策拦截研究室 http://127.0.0.1:" + port));
}
