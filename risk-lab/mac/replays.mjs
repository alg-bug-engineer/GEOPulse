import { readdirSync, readFileSync, unlinkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { normalizeCaptureResult } from "../protocol/schema.mjs";

export function drainReplays(store, dir) {
  const inbox = join(dir, "replay-inbox");
  let files;
  try {
    files = readdirSync(inbox);
  } catch (e) {
    if (e.code === "ENOENT") return 0;
    throw e;
  }
  let added = 0;
  for (const name of files.filter((x) =>
    /^replay_[a-f0-9]{64}\.json$/.test(x),
  )) {
    const path = join(inbox, name);
    let row;
    try {
      row = JSON.parse(readFileSync(path, "utf8"));
      if (
        row.task_id + ".json" !== name ||
        row.source_mode !== "replay" ||
        row.capture.task_id !== row.task_id ||
        !row.prompt_snapshot.prompt_text
      )
        throw Error("回放标识不匹配");
      row.capture = normalizeCaptureResult(row.capture);
    } catch (e) {
      renameSync(path, path + ".invalid");
      store.appendLog({
        level: "error",
        scope: "replay",
        message: "回放文件校验失败 " + name,
      });
      continue;
    }
    added += Number(
      store.run(
        "INSERT OR IGNORE INTO script_replays VALUES(?,?,?)",
        row.task_id,
        row.finished_at,
        JSON.stringify(row),
      ).changes,
    );
    unlinkSync(path);
  }
  return added;
}
