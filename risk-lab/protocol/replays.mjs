import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { normalizeCaptureResult } from "./schema.mjs";

// Completed script observations only. This channel never creates executable tasks.
export function replayRecord(row, study) {
  if (
    !row.prompt?.trim() ||
    !Number.isFinite(Date.parse(row.finishedAt)) ||
    !study.name ||
    !study.brand
  )
    throw Error("缺少回放信息");
  const id =
    "replay_" +
    createHash("sha256")
      .update(
        JSON.stringify([
          study.name,
          row.platform,
          row.conversationUrl,
          row.finishedAt,
          row.prompt,
        ]),
      )
      .digest("hex");
  const capture = normalizeCaptureResult({
    ...row,
    task_id: id,
    batch_id: study.name,
    prompt_id: id,
  });
  const elapsed = Date.parse(row.finishedAt) - Date.parse(row.startedAt);
  return {
    task_id: id,
    batch_id: study.name,
    batch_name: study.name,
    source_mode: "replay",
    ai_platform: capture.ai_platform,
    profile: "desktop",
    run_index: 1,
    status: "done",
    submitted: false,
    started_at: row.startedAt,
    finished_at: row.finishedAt,
    duration_ms: elapsed >= 0 ? elapsed : null,
    created_at: row.finishedAt,
    updated_at: row.finishedAt,
    prompt_snapshot: {
      prompt_id: id,
      prompt_text: row.prompt,
      target_brand: study.brand,
      case_polarity: row.arm,
      official_domains: study.domains,
    },
    capture,
  };
}
export function enqueueReplay(dir, row, study) {
  const record = replayRecord(row, study);
  const inbox = join(dir, "replay-inbox");
  mkdirSync(inbox, { recursive: true, mode: 0o700 });
  const dest = join(inbox, record.task_id + ".json");
  const tmp = dest + "." + process.pid + ".tmp";
  writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
  renameSync(tmp, dest);
}
