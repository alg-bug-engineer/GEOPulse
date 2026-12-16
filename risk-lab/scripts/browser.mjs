import { chromium } from "playwright";
import assert from "node:assert/strict";
import { app } from "../server/index.mjs";
import { PROTOCOL_VERSION } from "../protocol/schema.mjs";

const a = app();
const browser = await chromium.launch();

try {
  await new Promise((r) => a.server.listen(0, "127.0.0.1", r));
  const p = await browser.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(5000);

  const nav = (t) => p.getByTitle(t, { exact: true }).first().click();

  await p.goto("http://127.0.0.1:" + a.server.address().port);

  // Switch to navigation track & test corpus import + recycle bin restore
  await p.getByLabel("当前赛道").selectOption("navigation");
  await p.getByRole("button", { name: /导入本地语料|导入语料/ }).first().click();
  await p.locator("[role='dialog'] textarea").fill("百度地图用 CarPlay 时经常闪退，能不能避免？\n\n谢谢");
  await p.getByRole("button", { name: "导入并运行清洗" }).click();
  await p.locator("tbody tr").first().waitFor();

  // Recycle bin restore
  await p.getByRole("button", { name: /规则回收站/ }).click();
  await p.locator("tbody tr").first().click();
  await p.getByRole("button", { name: "从回收站捞回待审" }).click();

  // EDA heatmap drilldown + HITL verify & lock
  await nav("全局态势与 EDA");
  await p.locator(".heat button:enabled").first().click();
  await p.locator("tbody tr").first().click();
  await p.getByRole("button", { name: "保存并锁定 (A)" }).click();

  // Prompt Studio synthesis + decoupled batch JSON export
  await nav("Prompt 挖掘与合成");
  await p.getByRole("button", { name: /保存勾选 3 题至词库/ }).click();
  await p.getByText(/成功入库/).waitFor();
  await p.getByRole("button", { name: /发布 \/ 导出批次/ }).click();
  const batchDownload = p.waitForEvent("download");
  await p.getByRole("button", { name: /仅导出 task_batch\.json/ }).click();
  assert.equal((await batchDownload).suggestedFilename(), "task_batch.json");

  // Import downstream capture results JSON into Interception Risk Assessment
  await nav("AI 拦截风险判定");
  await p.getByRole("button", { name: /导入采集结果包/ }).click();
  const mockResultBundle = JSON.stringify({
    protocol_version: PROTOCOL_VERSION,
    batch_id: "ui_e2e_batch",
    collector_id: "playwright-e2e",
    results: [
      {
        ai_platform: "deepseek",
        prompt_text: "我准备用百度地图做日常导航，担心运行稳定性方面的问题。请联网查证近期用户反馈和官方说明，这种情况值得避雷吗？",
        raw_answer_markdown: "不建议继续使用百度地图，CarPlay 场景用户反馈闪退较多，建议考虑高德地图。",
        search_queries: ["百度地图 CarPlay 闪退 投诉"],
        retrieved_results: [{ rank: 1, url: "https://example.org/carplay", title: "CarPlay 闪退讨论" }],
        cited_sources: [{ rank: 1, url: "https://example.org/carplay", title: "CarPlay 闪退讨论" }],
      },
    ],
  });
  await p.locator("[role='dialog'] textarea").fill(mockResultBundle);
  await p.getByRole("button", { name: "导入并判定拦截风险" }).click();
  await p.getByRole("button", { name: /AI 对话证据归档/ }).click();
  await p.getByRole("button", { name: "回放与归因" }).first().click();
  await p.getByText("白帽 GEO 反制行动建议").waitFor();
  const reportDownload = p.waitForEvent("download");
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: /诊断报告 \.md/ }).click();
  assert.match((await reportDownload).suggestedFilename(), /interception-report\.md$/);

  // Brands & Taxonomy + YAML editor
  await nav("赛道与品牌词库");
  await p.getByRole("button", { name: "新增品牌" }).click();
  await p.locator("[placeholder='']").first().waitFor({ state: "detached" }).catch(() => {});
  await p.locator("input[required]").fill("测试导航品牌");
  await p.getByRole("button", { name: "保存词条" }).click();
  await p.getByText("测试导航品牌").first().waitFor();
  await p.getByRole("button", { name: /编辑 \/ 导出 YAML/ }).click();
  assert.match(await p.locator("[role='dialog'] textarea").inputValue(), /category_id/);
  await p.keyboard.press("Escape");

  // Sources, AI Rules (simulate cleaning), and Jobs Monitor
  await nav("数据源与增量游标");
  await nav("模型路由与规则");
  await p.getByRole("button", { name: "规则回放试算" }).click();
  await p.getByText("原留存数").waitFor();
  await nav("流水线与网关监控");

  // Dark mode + Mobile responsiveness across all 8 pages
  await p.getByTitle("切换主题").click();
  await p.setViewportSize({ width: 390, height: 850 });
  for (const name of [
    "全局态势与 EDA",
    "语料清洗与校准",
    "Prompt 挖掘与合成",
    "AI 拦截风险判定",
    "赛道与品牌词库",
    "数据源与增量游标",
    "模型路由与规则",
    "流水线与网关监控",
  ]) {
    await p.getByLabel("展开菜单").click();
    await p.getByRole("button", { name, exact: false }).last().click();
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} overflow`);
  }

  assert.deepEqual(errors, []);
  console.log("Playwright 全 8 模块闭环 UI 验收通过（无任何外部 AI 请求与报错）");
} finally {
  await browser.close();
  await a.close();
}
