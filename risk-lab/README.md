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

## 扫拖机器人开源项目实采

在仓库根目录执行 `npm run open-projects --prefix risk-lab`。运行时通过 GitHub 公开搜索接口读取 [Python Roborock](https://github.com/Python-roborock/python-roborock)、[Home Assistant Core](https://github.com/home-assistant/core) 和 [Valetudo](https://github.com/Hypfer/Valetudo) 的 Issue。每个项目取最近更新的至多 20 条标题匹配记录，排除 PR。检索模板在 `config/open-projects.json`，工作台的智能扫拖机器人赛道选择 GitHub Issues 后可选用相同模板。

命令使用独立的 `.data/open-projects.sqlite`，保留原文及来源。每次更新 `.data/open-projects-audit.json`，记录查询、时间、链接、品牌和过滤结果。若部分请求失败，命令以非零状态退出，成功项目仍保留。工作台中可通过数据源页面单独采集到当前库。公开 Issue 可能含日志和个人信息，原始库仅供本地使用。

Issue 反映集成和设备使用问题，不能据此推断企业采购意图或故障率。自动提问挖掘跳过 GitHub Issue。无品牌采购问题保留在挖掘池，品牌词库外的英文首选按候选处理，需复核后再维护词库。历史数据可通过重新判读刷新，已锁定记录跳过。

报告按批次、平台、问题和运行序号统计已回传的独立观测。明确未完成的流排除在有效分母外，仅有页面回答时依据采集器的页面提示保留。外部结果未声明流状态时沿用协议默认值，无法独立证明完整性。

## 美国经销商实采样例 · Paiseec W3

在 risk-lab 目录使用 Node 22.18 或更高版本。独立研究库在 `.data/paiseec/study.sqlite`，不会改写日常数据库。各脚本按已有文件断点续跑，同一目录代表同一次研究。需要新实验时先将整个目录另存归档。

1. `npm run study:sources` 读取仓库根目录本地 .env.risk-lab 中的 SERPER_API_KEY，检索美国英文页面，访问 USAspending、YouTube oEmbed、openFDA 和品牌官网。搜索摘要、视频元数据、合同、官网说明分开保存。仅采集公开页面，不将品类合同归因给品牌。网络依赖系统代理时可使用 Node 的 NODE_USE_ENV_PROXY=1 和本机 HTTPS_PROXY。
2. 确认已关闭原桌面应用，且桌面账号分区已登录豆包与 DeepSeek。`npm run study:collect` 将三个相同场景的英文问题分别发送到两个平台的独立会话。需要登录或验证时停止该平台，失败后先核对会话是否已发送。
3. `npm run study:collect -- --follow` 在两条中性会话进行同题追问。仅支持已归档的原平台地址，并核对上一轮问题。`npm run study:collect -- --follow --recover` 只读回查缺失的 DeepSeek 追问，无重新发送。续问独立归档，不纳入单轮分母。
4. `npm run study:report` 将六条独立回答通过本地网关入库并重判未锁定记录，导出 report.md、answers.md、evidence.json。后者按正文 URL 或检索序号关联段落，不能自动证明每个陈述正确。人工比对产品页、保修页和经销商页面。使用 `RISK_DB="$PWD/.data/paiseec/study.sqlite" PORT=5197 npm start` 查看独立库中的折叠电动轮椅赛道。

### 回看独立采集与连续追问

- Collector Studio 的「任务中心与领单」顶部可进入「采集归档与穿透」。选择「脚本回放」或搜索批次名称。脚本回放只读，支持筛选导出，不会加入执行队列或自动回传网关。
- Paiseec 采集和报告脚本通过 `.data/replay-inbox` 原子投递已完成的快照。采集器启动和运行中自动接收，按平台、会话、时间及提问去重。两端若自定义 RISK_DATA_DIR，需使用同一目录。使用自定义 RISK_COLLECTOR_DB 时需显式指定 RISK_DATA_DIR 才开启接收。
- 历史文件补录可在 risk-lab 下运行 `node --input-type=module -e 'import {syncPaiseec} from "./scripts/paiseec-archive.mjs"; syncPaiseec()'`。不会发起新提问。
- 数据工作台访问 `/?category=folding_power_chair#replay`，选择中性选型的「回放与归因」。执行 study:report 后，追问作为首轮的关联记录存入 capture_followups，保留原始存档及独立回答分母。当前每条首轮支持一条关联追问。
