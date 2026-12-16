import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Keep local source & model keys out of Vite, Electron client code, and database records.
export function sourceKeys(path = new URL("../../.env.risk-lab", import.meta.url), env = process.env) {
  let local = {};
  try {
    local = parseEnv(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const pick = (k) => env[k] || local[k] || undefined;
  return {
    APIFY_TOKEN: pick("APIFY_TOKEN"),
    SERPER_API_KEY: pick("SERPER_API_KEY"),
    YOUTUBE_API_KEY: pick("YOUTUBE_API_KEY"),
    REDDIT_ACCESS_TOKEN: pick("REDDIT_ACCESS_TOKEN"),
    GEMINI_API_KEY: pick("GEMINI_API_KEY"),
    OPENAI_API_KEY: pick("OPENAI_API_KEY"),
    DEEPSEEK_API_KEY: pick("DEEPSEEK_API_KEY"),
    RISK_GATEWAY_TOKEN: pick("RISK_GATEWAY_TOKEN"),
    RISK_LLM_URL: pick("RISK_LLM_URL"),
    RISK_LLM_MODEL: pick("RISK_LLM_MODEL"),
    RISK_LLM_KEY: pick("RISK_LLM_KEY"),
    RISK_PRICE_IN: pick("RISK_PRICE_IN"),
    RISK_PRICE_OUT: pick("RISK_PRICE_OUT"),
  };
}
