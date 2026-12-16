// Export archive, evidence CSV, prompts, and Markdown interception report from a running loopback instance.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const port = Number(process.env.PORT || 5196);
const category = process.argv[2] || "portable_power_station";
const q = `?category=${encodeURIComponent(category)}`;
const base = `http://127.0.0.1:${port}`;

async function getJson(path) {
  const res = await fetch(base + path, { redirect: "error" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const archive = await getJson(`/api/v1/export/archive.json${q}`);
const csv = await getJson(`/api/v1/export/csv${q}`);
const md = await getJson(`/api/v1/export/report.md${q}`);

const outDir = resolve(
  process.env.RISK_DATA_DIR || fileURLToPath(new URL("../.data/", import.meta.url)),
  "exports",
  archive.config.category_id,
  new Date().toISOString().replaceAll(":", "-"),
);
mkdirSync(outDir, { recursive: true, mode: 0o700 });

const write = (name, data) =>
  writeFileSync(resolve(outDir, name), typeof data === "string" ? data : JSON.stringify(data, null, 2), {
    flag: "wx",
    mode: 0o600,
  });

write("archive.json", archive);
write("prompts.json", archive.prompts);
write("evidence.csv", csv.content);
write("interception-report.md", md.content);

console.log(outDir);
console.log({
  docs: archive.documents.length,
  mined_queries: archive.mined_queries.length,
  prompts: archive.prompts.length,
  captures: archive.captures.length,
  interceptionRate: archive.report.interceptionRate,
});
