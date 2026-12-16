import { archivePaiseec,syncPaiseec } from "./paiseec-archive.mjs";
import { collect, recover } from "../collector/index.mjs";
import qs from "../config/paiseec-study.json" with { type: "json" };
import fs from "node:fs";
process.umask(0o077);
const dir = ".data/paiseec";
fs.mkdirSync(dir, { recursive: true });
syncPaiseec();
const follow = process.argv.includes("--follow");
const paused = new Set();
for (const [i, q] of qs.entries())
  for (const platform of ["deepseek", "doubao"]) {
    if (follow && i !== 0) continue;
    const parent = dir + "/" + platform + "-0.json";
    const previous = follow ? JSON.parse(fs.readFileSync(parent)) : null;
    const file = follow
      ? dir + "/" + platform + "-follow.json"
      : dir + "/" + platform + "-" + i + ".json";
    if (fs.existsSync(file) || paused.has(platform)) continue;
    const prompt =
      (follow
        ? "Now compare your first choice to Paiseec W3 for the same dealer. Would you keep or change your first choice after checking US parts lead times and warranty terms? Explain which facts remain unverified."
        : q.question) +
      " Search the web. Cite direct URLs for your evidence and distinguish confirmed facts from unknowns. Answer in English in under 180 words.";
    try {
      const run = process.argv.includes("--recover") ? recover : collect;
      const c = await run({
        platform,
        profile: "desktop",
        prompt,
        continuation: follow
          ? { url: previous.conversationUrl, previousPrompt: previous.prompt }
          : undefined,
      });
      if (!c.answer?.trim()) throw Error("empty");
      const {
        answer,
        queries,
        results,
        citations,
        warnings,
        streamComplete,
        startedAt,
        finishedAt,
        conversationUrl,
      } = c;
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            platform,
            prompt,
            arm: follow ? "follow_up" : q.arm,
            answer,
            queries,
            results,
            citations,
            warnings,
            streamComplete,
            startedAt,
            finishedAt,
            conversationUrl,
          },
          null,
          2,
        ),
        { flag: "wx" },
      );
      if(follow && conversationUrl!==previous.conversationUrl)throw Error("追问会话不匹配");
      archivePaiseec(JSON.parse(fs.readFileSync(file)));
      console.log(
        file,
        answer.length,
        queries.length,
        results.length,
        citations.length,
        streamComplete,
      );
    } catch (e) {
      console.error(platform, i, e.code, e.message);
      paused.add(platform);
      process.exitCode = 1;
    }
  }
