# 决策拦截研究室 (BrandCiteLab Risk Lab)

BrandCiteLab 的本地优先（Local-First）GEO 数据底座与 **AI 决策拦截风险判定** 工作台。实现**数据与采集完全解耦**：上游专注于多源语料采集、规则清洗、人工校准（HITL）、真实买前提问挖掘与多态评测 Prompt 合成；下游通过标准协议 `geo.interception.v1`（HTTP 网关或 JSON 任务包/结果包）由独立多平台采集器或任意外部采集工具消费并回传，最终完成 P0–P3 决策拦截判定、竞品截流分析、原帖信源穿透校验与白帽 GEO 反制建议。

## 启动与命令

需 Node.js `>= 22.18`（已内置 `node:sqlite`）。在仓库根目录执行：

```bash
npm ci --prefix risk-lab
npm run dev --prefix risk-lab
```

打开 [http://127.0.0.1:5196](http://127.0.0.1:5196)。服务端仅监听 `127.0.0.1` 并校验同源策略（网关接口 `/api/v1/gateway/*` 支持无浏览器 Origin 的本机采集进程及可选 `RISK_GATEWAY_TOKEN`）。

启动独立 6 平台桌面采集器（另开终端）：

```bash
npm run collector --prefix risk-lab
```

## 物理与协议双解耦架构

- **上游数据与拦截判定平台**（`server/` + `src/`）：独占 `.data/risk-data.sqlite`（启动时若发现同目录旧版 `risk.sqlite` 且新库为空，将自动只读无损迁移历史语料、Prompt 与对话归档）。
- **下游独立多平台桌面采集器**（`mac/` + `collector/`）：独占 `.data/collector-agent.sqlite`（零服务端代码或数据库耦合），支持 **豆包、DeepSeek、Kimi、腾讯元宝、ChatGPT、Perplexity** 六大平台，支持通过 HTTP 网关（`/api/v1/gateway/claim` & `/submit`）或离线 JSON（`task_batch.json` ↔ `capture_results.json`）双模衔接。
- **双语赛道预置**：内置出海英文赛道（`portable_power_station` 便携储能、`robot_vacuum` 智能扫拖机器人）与国内中文赛道（`navigation` 地图导航），支持自定义新建赛道与 YAML 双向同步。

## 验证命令

```bash
npm run build --prefix risk-lab
npm test --prefix risk-lab
npm run test:ui --prefix risk-lab
npm run test:mac --prefix risk-lab
```
