import assert from "node:assert/strict";
import { _electron } from "playwright";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { app } from "../server/index.mjs";

const dir = mkdtempSync(join(tmpdir(), "risk-mac-"));
const serverDb = join(dir, "risk-data.sqlite");
const collectorDb = join(dir, "collector-agent.sqlite");

const srv = app({ path: serverDb });
let mac;

try {
  await new Promise((r) => srv.server.listen(0, "127.0.0.1", r));
  const port = srv.server.address().port;
  const gatewayUrl = `http://127.0.0.1:${port}`;

  const k = "navigation";
  srv.lib.ingest(k, [
    {
      platform: "manual",
      native_id: "demo",
      body: "百度地图每次打开都跳转到广告，真的很烦！",
    },
  ]);
  const g = srv.lib.groups(k)[0];
  const ids = g.items.map((x) => x.id);
  const [p] = srv.lib.publish(k, g.key, ids, srv.lib.drafts(k, g.key, ids).slice(0, 1));
  srv.gateway.createBatch(k, {
    batch_name: "Mac 网关烟雾测试批次",
    ids: [p.id],
    platforms: ["doubao", "deepseek"],
    repeats: 1,
  });

  mac = await _electron.launch({
    executablePath: createRequire(import.meta.url)("electron"),
    args: ["mac/main.cjs"],
    env: {
      ...process.env,
      RISK_NODE: process.execPath,
      RISK_GATEWAY_URL: gatewayUrl,
      RISK_COLLECTOR_DB: collectorDb,
    },
    timeout: 15000,
  });

  const win = await mac.firstWindow();
  win.setDefaultTimeout(7000);

  const pageErrors = [];
  win.on("pageerror", (e) => pageErrors.push(e.message));
  win.on("console", (msg) => {
    if (msg.type() === "error") pageErrors.push(msg.text());
  });

  // 1. Dashboard renders with Collector Studio shell & gateway connected
  await win.getByText("Collector Studio").waitFor();
  await win.getByText("6 大 AI 平台节点健康矩阵").waitFor();
  await win.getByText(/网关在线/).waitFor();

  // 2. Navigate to Sessions & verify all 6 AI platform cards grouped across zh-CN / en-US
  await win.locator('[data-nav="sessions"]').click();
  await win.getByText("国内 AI 搜索平台 (zh-CN · 4)").waitFor();
  await win.getByText("海外 AI 搜索平台 (en-US · 2)").waitFor();
  assert.equal(await win.locator("[data-platform-card]").count(), 6);

  // 3. Navigate to Batches & claim upstream batch via HTTP gateway
  await win.locator('[data-nav="batches"]').click();
  await win.getByText("Mac 网关烟雾测试批次").waitFor();
  await win.locator("#btn-claim-all").click();
  await win.getByText("本地已接入批次汇总（1）").waitFor();

  // 4. Navigate to Queue Console, select ready tasks, verify confirm modal & TaskDetailDrawer
  await win.locator('[data-nav="queue"]').click();
  await win.locator("[data-task-row]").nth(1).waitFor();
  await win.locator("#btn-select-ready").click();
  await win.getByText("开始采集 · 2").waitFor();
  await win.locator("#btn-start").click();
  await win.getByText("确认启动多平台真实采集调度").waitFor();
  await win.getByRole("dialog", { name: "确认启动多平台真实采集调度" }).getByRole("button", { name: "取消", exact: true }).click();

  await win.locator("[data-task-row]").first().click();
  await win.getByRole("dialog").waitFor();
  await win.getByRole("button", { name: "关闭抽屉" }).click();

  // 5. Exercise remaining workspaces & dark mode
  await win.locator('[data-nav="quick-probe"]').click();
  await win.getByText("单题即时快测与跨平台对比台").waitFor();
  await win.locator('[data-nav="archives"]').click();
  await win.getByText("暂无匹配的采集归档证据").waitFor();
  await win.locator('[data-nav="settings"]').click();
  await win.getByText("ZERO_SERVER_IMPORTS").waitFor();

  const wasDark = await win.evaluate(() => document.documentElement.classList.contains("dark"));
  await win.locator(`[aria-label="${wasDark ? "切换浅色模式" : "切换暗黑模式"}"]`).click();
  assert.equal(await win.evaluate(() => document.documentElement.classList.contains("dark")), !wasDark);

  assert.deepEqual(pageErrors, []);
  console.log("Collector Studio（7 工作区 + 6 平台会话舱 + HTTP 网关拉取 + 详情抽屉 + 暗黑模式）烟雾测试通过");
} finally {
  await mac?.close();
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
}
