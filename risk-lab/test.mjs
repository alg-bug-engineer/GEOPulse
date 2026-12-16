import { chromium } from "playwright";
const b = await chromium.launch();
try {
  const p = await b.newPage();
  p.setDefaultTimeout(2500);
  p.on("pageerror", (e) => {
    console.log(e.message);
    process.exitCode = 1;
  });
  await p.goto("http://127.0.0.1:5186/");
  await p.waitForSelector("main");
  for (const t of [
    "数据概览",
    "清洗与打标",
    "Prompt 挖掘",
    "AI 拦截调测",
    "行业细分与品牌",
    "数据源与增量",
    "大模型与规则",
    "定时调度",
  ]) {
    await p.locator("aside button").filter({ hasText: t }).first().click();
    console.log((await p.locator("main").innerText()).slice(0, 42));
    if (t.startsWith("Prompt")) {
      await p.getByText("一键多态合成").first().click();
      await p.getByText("保存至任务池").click();
    }
  }
} finally {
  await b.close();
}
