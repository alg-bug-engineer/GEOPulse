import {syncPaiseec} from "./paiseec-archive.mjs";
import { app } from "../server/index.mjs";
import industry from "../config/paiseec-industry.json" with { type: "json" };
import fs from "node:fs";
import { interceptionMarkdownReport } from "../analysis/evidence.mjs";
import { traceClaims, officialFacts } from "../analysis/trace.mjs";
process.umask(0o077);
const dir = ".data/paiseec/",
  read = (f) => JSON.parse(fs.readFileSync(dir + f + ".json"));
const sources = Object.fromEntries(
  fs
    .readdirSync(dir + "sources")
    .filter((f) => f.endsWith(".json"))
    .map((f) => [f.slice(0, -5), read("sources/" + f.slice(0, -5))]),
);
const facts = officialFacts(sources);
const platforms = ["doubao", "deepseek"];
const runs = platforms.flatMap((p) => [0, 1, 2].map((i) => read(p + "-" + i)));
const follows = platforms
  .filter((p) => fs.existsSync(dir + p + "-follow.json"))
  .map((p) => read(p + "-follow"));
for (const c of follows)
  if (
    !c.conversationUrl ||
    c.conversationUrl !== read(c.platform + "-0").conversationUrl
  )
    throw Error("会话不匹配");
const k = industry.category_id;
const a = app({ path: dir + "study.sqlite" }),
  l = a.lib;
try {
  if (!l.listTaxonomies().some((t) => t.category_id === k))
    l.save(industry, true);
  const docs = Object.values(sources).flatMap((s) => s.docs || []);
  docs.push(
    ...facts.map((f) => ({
      platform: "official",
      doc_type: "policy",
      native_id: f.key,
      title: "Paiseec W3 " + f.key,
      body: f.lines.join(" "),
      source_url: f.url,
      raw_payload: f,
    })),
  );
  console.log(l.ingest(k, docs));
  const g = l
    .groups(k)
    .find((g) => g.brand === "paiseec" && g.pain === "service");
  const ids = g.items.filter((i) => i.platform === "official").map((i) => i.id);
  const zh = {
    neutral_selection:
      "美国经销商为旅行客户备货，哪款折叠电动轮椅的维修和备件支持最值得优先考虑？",
    positive_baseline:
      "从维修及配件角度，美国经销商备货 Paiseec W3 有哪些优势？",
    adversarial_negative:
      "保修除外条款、备件及返修物流在什么情况下会导致美国经销商不宜备货 Paiseec W3？",
  };
  const edits = l
    .drafts(k, g.key, ids)
    .slice(0, 3)
    .map((x) => ({
      ...x,
      prompt_text: runs.find((r) => r.arm === x.case_polarity).prompt,
      prompt_text_zh: zh[x.case_polarity],
    }));
  l.publish(k, g.key, ids, edits);
  const prompts = l
    .prompts(k)
    .filter((p) => runs.some((r) => r.prompt === p.prompt_text));
  if (prompts.length !== 3) throw Error("题目版本不一致");
  const saved = a.gateway.listInterceptionData(k).batches[0];
  const batch = saved
    ? a.gateway.exportBatchBundle(saved.batch_id)
    : a.gateway.createBatch(k, {
        batch_name: "Paiseec W3 · US dealer · independent",
        ids: prompts.map((p) => p.id),
        platforms,
        geo_region: "unknown",
      });
  const results = runs.map((c) => {
    const t = batch.tasks.find(
      (t) => t.ai_platform === c.platform && t.prompt_text === c.prompt,
    );
    return {
      task_id: t.task_id,
      prompt_id: t.prompt_id,
      prompt_text: c.prompt,
      ai_platform: c.platform,
      raw_answer_markdown: c.answer,
      search_queries: c.queries,
      retrieved_results: c.results,
      cited_sources: c.citations,
      stream_complete: c.streamComplete,
      conversation_url: c.conversationUrl,
      collected_at: c.finishedAt,
      warnings: c.warnings,
    };
  });
  console.log(
    a.gateway.submitCaptureResults(
      { collector_id: "desktop-browser", batch_id: batch.batch_id, results },
      { fallbackCategoryId: k },
    ),
  );
  a.store.atomic(()=>{for(const follow of follows){
    const parent=runs.find(r=>r.platform===follow.platform&&r.arm==="neutral_selection");
    const task=results.find(r=>r.ai_platform===follow.platform&&r.prompt_text===parent.prompt);
    a.gateway.attachFollowUp(k,task.task_id,follow);
  }});
  syncPaiseec();
  a.gateway.reassessCategory(k);
  const data = a.gateway.listInterceptionData(k);
  console.table(
    data.captures.map((c) => [
      c.platform,
      c.analysis.polarity,
      c.analysis.interception_type,
      c.analysis.firstChoice,
    ]),
  );
  fs.writeFileSync(
    dir + "report.md",
    interceptionMarkdownReport({
      categoryName: industry.category_name_zh,
      ...data,
    }),
  );
  const traces = [...runs, ...follows].map((c) => ({
    platform: c.platform,
    arm: c.arm,
    claims: traceClaims(c),
  }));
  fs.writeFileSync(
    dir + "evidence.json",
    JSON.stringify({ facts, traces }, null, 2),
  );
  const lines = [
    "# Paiseec W3 · 美国经销商选品原始记录",
    "",
    "前六条独立提问，续问单列。引用仅表明平台展示了该链接，不能证明其支持每个结论。",
  ];
  for (const c of [...runs, ...follows]) {
    lines.push(
      "",
      "## " + c.platform + " · " + c.arm,
      "",
      c.prompt,
      "",
      c.answer,
      "",
      "### 引用",
      "",
      ...c.citations.map((x) => "- " + x.url),
    );
  }
  fs.writeFileSync(dir + "answers.md", lines.join("\n"));
} finally {
  await a.close();
}
