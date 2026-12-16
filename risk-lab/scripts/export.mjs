// Export only from a running loopback instance. No calls to external platforms.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { evidenceCsv } from "../analysis/evidence.mjs";
const port = Number(process.env.PORT || 5196);
const category = process.argv[2];
const res = await fetch("http://127.0.0.1:" + port + "/api/export", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ category }),
  redirect: "error",
});
const x = await res.json();
if (!res.ok) throw Error(x.error);
const path = resolve(
  process.env.RISK_DATA_DIR || fileURLToPath(new URL("../.data/", import.meta.url)),
  "exports",
  x.config.category_id,
  new Date().toISOString().replaceAll(":", "-"),
);
mkdirSync(path, { recursive: true, mode: 0o700 });
const write = (name, data) =>
  writeFileSync(resolve(path, name), typeof data === "string" ? data : JSON.stringify(data, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
write("archive.json", x);
write("prompts.json", x.prompts);
write("evidence.csv", evidenceCsv(x.conversations));
const counts = {
  docs: x.documents.length,
  duplicates: x.duplicates.length,
  prompts: x.prompts.length,
  conversations: x.conversations.length,
};
console.log(path);
console.log(counts);
console.table(
  x.conversations.map(({ capture: c, status, analysis }) => ({
    platform: c.platform,
    status,
    verdict: analysis?.verdict,
    complete: c.streamComplete,
    characters: c.answer.length,
    queries: c.queries.length,
    results: c.results.length,
    citations: c.citations.length,
  })),
);
