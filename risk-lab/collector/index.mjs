import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import rules from "../../shared/adapters/default-rules.json" with { type: "json" };
import { normalize } from "./normalize.mjs";

const worker = fileURLToPath(new URL("./worker.cjs", import.meta.url));
const problem = (code, message) => Object.assign(new Error(message), { code });

async function start(
  mode,
  { platform, prompt = "", profile = "desktop", signal },
) {
  if (
    !["doubao", "deepseek"].includes(platform) ||
    !["desktop", "isolated"].includes(profile)
  )
    throw problem("INVALID_TARGET", "不支持的平台或会话");
  if (mode === "collect" && (typeof prompt !== "string" || !prompt.trim()))
    throw problem("INVALID_PROMPT", "请提供非空问题");
  if (signal?.aborted) throw problem("CANCELLED", "已取消");
  const startedAt = new Date().toISOString();
  let executable;
  try {
    executable = createRequire(import.meta.url)(
      "../../desktop/node_modules/electron",
    );
  } catch {
    throw problem(
      "MISSING_ELECTRON",
      "未安装采集依赖，请先在仓库根目录执行 npm ci --prefix desktop",
    );
  }
  const {
    buildPromptRunnerScript,
    buildSessionInspectScript,
    buildFetchSseObserverScript,
    submitPromptScript,
    collectAnswerScript,
  } = await import("../../desktop/src/main/capture/page-scripts.ts");
  const rule = rules.platforms[platform];
  const scripts = {
    inspect: buildSessionInspectScript(new URL(rule.url).origin),
    prepare: buildPromptRunnerScript(rule, prompt, true),
    submit: submitPromptScript,
    read: collectAnswerScript,
    watch: buildFetchSseObserverScript(rule.sseUrlPatterns),
  };
  const reply = await new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(executable, [worker, profile, platform], {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env,
    });
    let data;
    const send = () => child.send({ mode, scripts, rule }, () => {});
    child.on("message", (msg) => {
      if (msg.ready) send();
      else data = msg;
    });
    let killTimer;
    const abort = () => {
      if (child.connected) child.send({ cancel: true }, () => {});
      if (!killTimer) killTimer = setTimeout(() => child.kill("SIGTERM"), 2000);
    };
    const timeout = setTimeout(abort, mode === "login" ? 600000 : 255000);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    child.once("error", reject);
    child.once("close", () => {
      clearTimeout(killTimer);
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted)
        return resolve({
          ok: false,
          code: "CANCELLED",
          error: "已中止采集，已提交的提问请先在平台核对",
          raw: data?.raw,
        });
      if (!data)
        return reject(
          problem("WORKER_EXIT", "桌面采集进程中断，请先核对平台会话"),
        );
      resolve(data);
    });
  });
  const capture =
    reply.raw &&
    normalize({
      platform,
      prompt,
      startedAt,
      finishedAt: new Date().toISOString(),
      raw: reply.raw,
    });
  if (!reply.ok)
    throw Object.assign(problem(reply.code, reply.error), { partial: capture });
  return capture || reply;
}
export const collect = (options) => start("collect", options);
export async function login(options) {
  await start("login", options);
  const state = await inspect(options);
  if (!["ready", "composer"].includes(state.status))
    throw problem(
      "LOGIN_REQUIRED",
      "关闭窗口后未检测到可用的输入框，请重新登录",
    );
  return state;
}
export const inspect = (options) => start("inspect", options);
