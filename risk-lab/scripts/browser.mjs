import { chromium } from "playwright";
import assert from "node:assert/strict";
import { app } from "../server/index.mjs";
const a = app();
const browser = await chromium.launch();
try {
  await new Promise((r) => a.server.listen(0, "127.0.0.1", r));
  const p = await browser.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(3500);
  const click = (text) => p.getByRole("button", { name: text, exact: true }).first().click();
  const nav = (t) => p.getByTitle(t, { exact: true }).click();
  await p.goto("http://127.0.0.1:" + a.server.address().port);
  await click("导入语料");
  await p.locator("dialog textarea").fill("百度地图用 CarPlay 时经常闪退，能不能避免？\n\n谢谢");
  await click("导入并清洗");
  await p.locator("tbody tr").first().waitFor();
  await click("回收站");
  await p.locator("tbody tr").first().click();
  await click("捞回待审");
  await nav("风险概览");
  await p.locator(".heat button:enabled").first().click();
  await p.locator("tbody tr").first().click();
  await click("保存并锁定 A");
  await nav("提示词库");
  await p.getByTitle("合成问题").first().click();
  await click("保存 3 题至词库");
  await p.getByText("全选已启用").click();
  await click("采集或导出 · 3");
  const file = p.waitForEvent("download");
  await click("仅导出任务包");
  assert.equal((await file).suggestedFilename(), "task_batch.json");
  await p.keyboard.press("Escape");
  await nav("品牌与规则");
  await click("编辑 YAML");
  assert.match(await p.locator("textarea").inputValue(), /category_id/);
  await nav("数据来源");
  await nav("任务记录");
  await nav("对话与归因");
  await nav("风险概览");
  await p.getByTitle("切换主题").click();
  await p.setViewportSize({ width: 390, height: 850 });
  for (const name of [
    "用户语料",
    "提示词库",
    "对话与归因",
    "品牌与规则",
    "任务记录",
    "数据来源",
    "风险概览",
  ]) {
    await nav(name);
    assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth), name);
  }
  assert.deepEqual(errors, []);
  console.log("浏览器流程通过，未向真实平台发送问题");
} finally {
  await browser.close();
  a.close();
}
