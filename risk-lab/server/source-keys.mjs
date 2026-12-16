import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Keep local source keys out of process.env, Vite, Electron and database records.
export function sourceKeys(path = new URL("../../.env.risk-lab", import.meta.url), env = process.env) {
  let local = {};
  try {
    local = parseEnv(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return {
    APIFY_TOKEN: env.APIFY_TOKEN || local.APIFY_TOKEN,
    SERPER_API_KEY: env.SERPER_API_KEY || local.SERPER_API_KEY,
    YOUTUBE_API_KEY: env.YOUTUBE_API_KEY,
    REDDIT_ACCESS_TOKEN: env.REDDIT_ACCESS_TOKEN,
  };
}
