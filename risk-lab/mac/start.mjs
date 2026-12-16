import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const electron = createRequire(import.meta.url)("electron");
spawn(electron, [fileURLToPath(new URL("main.cjs", import.meta.url))], {
  stdio: "inherit",
  env: { ...process.env, RISK_NODE: process.execPath },
}).on("exit", (code) => (process.exitCode = code ?? 1));
