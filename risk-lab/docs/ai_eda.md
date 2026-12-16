# AI 决策拦截诊断数据平台：全栈界面、交互、EDA 与运维详细设计文档

> **文档版本**：v1.0（与 `ai_interception_data_spec.md` 配套使用）  
> **定位**：面向一人公司（OPC）的本地优先（Local-First）全栈 GEO 数据工程工作台，支持无缝部署至腾讯云新加坡节点。  
> **核心目标**：将“数据源配置 → 定时采集 → 规则清洗 → LLM 打标与人工校准 → 数据 EDA 洞察 → Prompt 多态重写 → 进度监控与下游分发”整合为一个高杠杆、可视化的闭环数据平台。

---

## 1. 全栈技术选型（OPC 极简高杠杆栈）

为兼顾**丰富交互体验（表格、抽屉、图表、实时进度条）**与**单人维护低成本**，放弃简陋的纯脚本/Streamlit 方案，采用前后端分离的现代轻量化栈：

| 层级 | 推荐选型 | 选型理由（OPC 视角） |
| :--- | :--- | :--- |
| **前端框架** | **Next.js (App Router) / Vite + React + TypeScript** | AI 辅助编码生态最强，组件复用率高，后期可直接抽出部分页面做客户 SaaS 看板。 |
| **UI 与样式** | **Tailwind CSS + shadcn/ui + Lucide Icons** | 代码完全自有、无黑盒依赖，天然呈现高密度的现代数据工程控制台质感。 |
| **表格与图表** | **TanStack Table v8 + ECharts (or Recharts)** | 支持万级数据虚拟滚动、多条件筛选、列固定；ECharts 擅长漏斗图、热力矩阵、时序图。 |
| **后端服务** | **FastAPI (Python 3.11+) + Pydantic v2** | 与采集 Adapter、规则引擎、LLM SDK 天然同语言，自带 Swagger 接口文档，异步并发好。 |
| **数据库与队列** | **PostgreSQL 16 + APScheduler (本地) / ARQ+Redis (上云)** | 本地零额外中间件即可跑定时调度与后台任务；任务量上来后切 Redis+ARQ 仅需改一行配置。 |
| **实时进度通信** | **SSE (Server-Sent Events)** | 比 WebSocket 轻量得多，FastAPI 原生支持，完美胜任任务进度条与实时日志流推送。 |

---

## 2. 视觉样式与设计系统（Design System）

整体视觉对标 **Linear / Vercel / Raycast** 风格：**克制、高信息密度、极低视觉噪音、强语义反馈**。绝不使用花哨的大面积渐变或营销风大圆角卡片。

### 2.1 色彩规范（默认浅色专业模式，支持一键切换暗黑模式）

| 语义角色 | 浅色模式 HEX | 暗黑模式 HEX | 使用场景 |
| :--- | :--- | :--- | :--- |
| **应用画布背景** | `#F8FAFC` | `#09090B` | 整体页面底色 |
| **卡片/面板背景** | `#FFFFFF` | `#18181B` | 表格、图表、配置面板容器 |
| **边框/分割线** | `#E2E8F0` | `#27272A` | 统一 `1px solid`，用细线而非重阴影区分层级 |
| **主文本 / 次文本** | `#0F172A` / `#64748B` | `#F4F4F5` / `#A1A1AA` | 标题、正文与辅助时间戳/元数据 |
| **主交互强调色** | `#2563EB` | `#3B82F6` | 主按钮、激活导航、链接、正在运行的任务进度 |
| **高危负面 / 拦截风险** | `#DC2626` (底 `#FEF2F2`) | `#F87171` (底 `#450A0A`) | 严重度 4–5、负面极性、`adversarial_negative`、任务报错 |
| **警告 / 中性 / 待审** | `#D97706` (底 `#FFFBEB`) | `#FBBF24` (底 `#451A03`) | 混合极性、反讽标记、待人工复核、队列排队中 |
| **正向 / 已通过 / 成功** | `#059669` (底 `#ECFDF5`) | `#34D399` (底 `#064E3B`) | 正向基准、人工已确认、连通性测试通过、任务完成 |
| **AI 模型加工专属色** | `#7C3AED` (底 `#F5F3FF`) | `#A78BFA` (底 `#2E1065`) | 标识由 LLM 生成/打标/重写的字段与操作按钮 |

### 2.2 字体与排版规范
* **界面无衬线字体**：`Inter, "PingFang SC", "Microsoft YaHei", sans-serif`
* **数据/代码等宽字体**：`JetBrains Mono, ui-monospace, monospace`（强制用于：`prompt_code`、Token 计数、费用金额、Cron 表达式、HTTP 状态码、JSON 原始负载、URL）。
* **数字对齐**：所有 KPI 指标卡和表格数值统一启用 CSS `font-variant-numeric: tabular-nums`，避免进度刷新时数字左右抖动。

### 2.3 布局与交互铁律
1. **全局三段式框架**：左侧固定可折叠导航栏（展开 `220px` / 收起 `64px`）+ 顶部粘性上下文栏（`52px`：左侧当前品类切换器，右侧全局运行中任务胶囊 + 快速运行按钮）+ 主内容区。
2. **绝不跳页打断心流（Drawer First）**：在表格中点击任何一条原始语料、痛点洞察或 Prompt，均从右侧滑出 **详情抽屉（`560px–680px` 宽）** 进行查看、打标或重写，关闭后主表格筛选条件和滚动条位置原封不动。
3. **高危操作与成本透明**：任何批量调用 LLM 的操作按钮，点击后弹出二次确认弹窗，明确展示 **“待处理条数 + 预估消耗 Token + 预估美元成本”**，防止误操作烧钱。

---

## 3. 平台信息架构（Navigation IA）

```text
[左侧导航栏]
├── 📊 数据概览与 EDA          (/eda)            # 语料漏斗、品牌×痛点热力矩阵、时效分布、高危信源排行
├── 🧹 清洗与打标工作台        (/workbench)      # 原始库 / AI打标校准(HITL) / 规则回收站审计
├── ✨ Prompt 重写与任务池     (/prompts)        # 痛点聚类、多态 Prompt 合成沙盒、正反例配比、下游导出
├── ──────────────────────────────────────
├── 🏷️ 品牌与词库中心          (/brands)         # 品类/品牌/型号/竞品管理、YAML 双向导入导出
├── 🔌 数据源配置中心          (/sources)        # Reddit / YouTube / Google PAA 模块化适配器与试抓
├── 🤖 大模型与规则引擎        (/ai-rules)       # 模型供应商、分阶段路由、System Prompt 版本、清洗规则
└── ⏱️ 定时调度与进度监控      (/jobs)           # Pipeline 编排、Cron 调度、SSE 实时进度条、日志与死信重试
```

---

## 4. 核心模块界面、交互与功能详细设计

### 模块一：数据探索性分析（Data EDA Dashboard）

EDA 的核心目标不是做花哨大屏，而是回答三个工程与业务问题：**① 清洗规则有没有误杀？② 哪个品牌的哪个痛点最致命？③ 社区负面是过时旧账还是近期爆发？**

```text
+---------------------------------------------------------------------------------------------------+
| [品类: Portable Power Station v]  [时间范围: 近180天 v]  [平台: 全部 v]              [刷新统计]    |
+---------------------------------------------------------------------------------------------------+
| 原始入库总量      | 规则留存率        | 有效痛点洞察      | 高危劝退项(4-5分) | 就绪 Prompt 池     |
| 12,480 条         | 23.4% (2,920条)   | 1,640 条          | 318 条 (↑12%)    | 245 条 (已锁 48)   |
+---------------------------------------------------------------------------------------------------+
| [图1: 语料加工转化漏斗 (Funnel)]              | [图2: 品牌 × 痛点类别 负面风险热力矩阵 (Heatmap)]   |
|  Raw Docs        ██████████████ 12,480       |                电池  质保  固件  噪音  发热       |
|  Rule Survived   ████ 2,920 (23.4%)          |  EcoFlow       [18] [92*] [45]  [12]  [21]       |
|  LLM Actionable  ███  1,640 (56.2%)          |  BLUETTI       [34] [41]  [19]  [28]  [14]       |
|  Prompt Linked   █    245 Clusters           |  Jackery       [09] [11]  [04]  [06]  [08]       |
|  *点击任意阶段直接跳转对应列表审计*           |  *颜色越深代表风险权重越高，点击格子直接下钻语料*   |
+---------------------------------------------------------------------------------------------------+
| [图3: 负面语料发布时效分布 (直方图)]           | [图4: 高频外部引用域名 & 原始平台占比]              |
|  <30天  30-90天  3-12月  1-2年  >2年(陈旧)    |  Reddit (58%) | YouTube (26%) | Google PAA (16%)  |
|  *识别哪些品牌正在被1年前的旧帖持续鞭尸*       |  Top 提及外链: reddit.com/r/SolarDIY, trustpilot..|
+---------------------------------------------------------------------------------------------------+
```

**关键交互与计算指标**：
* **热力矩阵单元格风险分公式**：用于衡量单个品牌在某一痛点维度上的拦截威胁度，按下列公式计算：
  $$RiskScore_{b,p} = \sum_{i \in (b,p)} \left( Severity_i \times \ln(1 + Upvotes_i) \times Decay(Age_i) \right)$$
  其中 $Severity_i \in [1, 5]$ 为模型判定的严重度，$Upvotes_i$ 为原帖点赞互动量，$Decay(Age_i)$ 为时间衰减因子（可在右上角切换“不衰减/看陈旧风险”或“近90天爆发模式”）。
* **下钻联动（Click-to-Filter）**：点击热力矩阵中 `EcoFlow × 质保 [92*]`，自动带着筛选参数 `brand=ecoflow&pain=warranty&sentiment=negative` 跳转到【清洗与打标工作台】，立刻查看这 92 条原帖。
* **语料均衡度监测**：单独展示各品牌在 `prompt_pool` 中的 `adversarial_negative` / `neutral_selection` / `positive_baseline` 三类用例比例条，防止评测集完全失衡。

---

### 模块二：清洗、打标与人工校准工作台（Corpus & HITL Workbench）

这是日常使用频率最高的核心页面，采用 **三视图切换 + 主从抽屉 + 键盘快捷键** 设计。

#### 1. 顶部三视图 Tab（形成可审计的数据血缘）
* **Tab 1：`打标校准池 (Extracted Insights)`**（默认）：展示已完成 LLM 解析的洞察数据，支持人工复核。
* **Tab 2：`原始语料库 (Raw Documents)`**：查看所有未经删减的原始入库记录，可查看每条记录当前的 `process_status`。
* **Tab 3：`规则回收站 (Filtered Out Audit)`**：专门存放被阶段 A 清洗规则过滤掉的记录，显示具体命中哪条过滤规则（如 `len < 20`、`no_brand_match`），支持一键“捞回并强制送审”，防止规则误杀黄金差评。

#### 2. 筛选栏与批量操作
* **多维组合筛选**：平台、品牌、情感极性（负面/混合/正面/中性）、严重度滑块（1–5）、反讽标记（仅看反讽）、人工复核状态（`未复核 / 已确认 / 已修正 / 已废弃`）、关键词全文搜索。
* **批量操作浮条**（勾选多行后底部浮现）：
  * `[批量标记为已确认]`
  * `[批量废弃]`
  * `[重新执行清洗规则]`
  * `[✨ 用指定 LLM/模板重跑打标]`（支持选定新 Prompt 版本覆写旧结果）
  * `[➡️ 送入 Prompt 重写室]`

#### 3. 右侧详情与校准抽屉（Slide-over Drawer）

```text
+-------------------------------------------------------+
| [Reddit Comment]  r/SolarDIY  •  2025-11-04   [↗ 原链] |
| 复核状态: [待复核]   快捷键: [J/K上下条] [A通过] [X废弃]|
+-------------------------------------------------------+
| 📂 父帖上下文 (自动继承品牌: EcoFlow)                  |
| > Title: "EcoFlow DELTA Pro died right after v3.1..." |
+-------------------------------------------------------+
| 📝 原始正文 (已高亮品牌词与痛点词)                     |
| "Same here! Waited 32 days for an RMA label and their |
|  [customer service] just kept closing my ticket..."   |
| [展开查看完整原始 raw_payload JSON]                    |
+-------------------------------------------------------+
| 🤖 LLM 结构化打标结果 (model: gemini-2.5-flash-lite)   |
|  目标品牌:   [EcoFlow x] [+添加]                       |
|  对比竞品:   [BLUETTI x]                              |
|  具体型号:   [DELTA Pro x]                            |
|  情感极性:   (●)负面  ( )混合  ( )正面  [ ]反讽吐槽    |
|  痛点维度:   [customer_service_warranty v]            |
|  严重度:     [1] [2] [3] [4] [★5 致命劝退]            |
|  英文摘要:   [Warranty replacement takes >4 weeks...] |
|  中文摘要:   [质保换新耗时超4周且客服关闭工单...]       |
|  人工备注:   [____________________________________]   |
+-------------------------------------------------------+
|  [废弃该条 (X)]   [单条重跑 LLM]   [保存并确认 (A)]    |
+-------------------------------------------------------+
```

* **防覆盖保护机制**：一旦用户点击 `[保存并确认]`，该条记录的 `review_status` 变为 `human_verified` 且 `is_locked = TRUE`。后续定时任务批量重跑 LLM 打标时，**默认跳过已锁定记录**，保护人工校准成果。

---

### 模块三：Prompt 重写、多态合成与任务导出室（Prompt Studio）

专门用于将零散的痛点洞察转化为高保真的 GEO 测试 Prompt，并维护正反例平衡与溯源锚点。

#### 1. 左右分栏交互布局
* **左栏（痛点聚类视图，占 35%）**：
  * 系统按 `(target_brand, pain_point_category)` 自动聚合 `extracted_insights`，按 `RiskScore` 降序排列。
  * 每张聚类卡片显示：痛点名称、涉及原帖数（如 `14 条证据`）、平均严重度、已关联 Prompt 数（若为 `0`，标红提示“待合成”）。
  * 点击某聚类，可预览其背后 Top 5 代表性原帖引文和 URL，点击 `[✨ 一键多态合成 Prompt]` 唤起右侧生成沙盒。
* **右栏（Prompt 任务池与重写沙盒，占 65%）**：
  * **列表模式**：展示所有已生成的 Prompt，核心列包含：`prompt_code`、英文提问文本（悬停/次行显示中文翻译）、`intent_type`、`case_polarity`（色块标签区分反例/中性/正例）、`persona_level`、挂载的 `origin_evidence_urls` 数量、锁定状态、启用开关。
  * **交互式重写沙盒（Drawer / Modal）**：
    * 输入：选中的痛点聚类 + 勾选要挂载的 1–5 条原始证据 URL。
    * 控制项：选择重写模型、选择重写模板版本、勾选要生成的极性与人设组合（如一键同时生成 1 条 `adversarial_negative/排雷质疑者` + 1 条 `neutral_selection/带条件买家` + 1 条 `positive_baseline/正例基准`）。
    * 输出区：模型实时流式输出候选 Prompt，支持**直接内联编辑英文句式**、点击 `[微调重写]`（如指令：“更口语化一些，像真实美国 RV 车主提问”）、勾选确认后正式入库 `prompt_pool`。

#### 2. 下游采集任务导出面板（解耦出口）
* 点击右上角 `[📤 生成下游采集任务包]`：
  * 勾选筛选条件（品牌、仅启用、按极性配额抽样、选择目标 AI 平台 `ChatGPT / Perplexity / Gemini`、设置 `runs_per_prompt`）。
  * 支持两种导出方式：**① 下载标准 `task_batch.json` 文件**（本地阶段直接喂给下游采集脚本）；**② Webhook / REST 推送**（上云后直推下游 AI 采集服务队列）。

---

### 模块四：品牌词库与模块化数据源配置中心

#### 1. 品牌与品类词库管理（`/brands`）
* **双模式维护**：支持可视化表单增删改（品牌标准名、别名 Tag 输入框、产品型号 Tag 输入框、官方域名列表、竞品多选关联），同时提供右上角 **`[导入 YAML]` / `[导出同步至 Git YAML]`**，确保代码仓库与数据库双向一致。
* **种子排雷词管理**：按品类维护 `seed_pain_keywords`（如 `warranty, bricked, battery drain`），实时联动数据源抓取与规则初筛。

#### 2. 数据源适配器配置中心（`/sources`）
采用插件化卡片墙设计，每个数据源独立配置、独立启停：

| 配置区块 | 核心表单项 | 交互特色 |
| :--- | :--- | :--- |
| **基础连接与鉴权** | Adapter 类型（Reddit / YouTube / Google PAA / 预留扩展）、API Key / Client Secret（前端脱敏 `sk-****`，后端 Fernet 对称加密入库）、代理配置开关（直连 / 自定义 HTTP/SOCKS5 代理 URL）。 | **`[⚡ 测试连通性]`**：实时发一次轻量验证请求，返回延迟毫秒数和当前剩余配额。 |
| **采集范围规则** | **Reddit**：目标 Subreddit 列表、搜索词模板、排序方式（`hot/new/top`）、抓取评论最大深度（默认 2 层）与每帖最大评论数。<br>**YouTube**：搜索查询模板、发布时间窗口、每视频抓取高赞评论上限、是否拉取字幕开关。<br>**Google PAA**：种子检索词生成规则（如自动笛卡尔积 `[品牌] + [seed_pain]`）、国家/地区（`gl=us`）、语言（`hl=en`）、最大展开深度。 | **`[🔍 试抓 5 条 (Dry-Run)]`**：不写入正式库，直接在弹窗展示抓回的 5 条标准化 `RawDocumentDTO` 预览，确认字段无误再开启正式调度。 |
| **限流与防封策略** | 每分钟最大请求数（RPM）、请求间隔抖动（如 `1.5s – 3.0s`）、单次任务最大抓取上限（防失控跑光额度）。 | 自动计算预计耗时与 API 额度消耗。 |

---

### 模块五：大模型路由、Prompt 模板与清洗规则配置（`/ai-rules`）

将所有“会随业务演进频繁调优的逻辑”全部配置化，避免每次调 Prompt 或换模型都要改代码重启。

#### 1. 模型供应商与成本账本（LLM Providers）
* 支持兼容 OpenAI 协议的任意接口配置：Google Gemini、DeepSeek、OpenAI、OpenRouter、本地 Ollama。
* 每条供应商配置记录：`provider_name`、`base_url`、`api_key (encrypted)`、`model_id`、最大并发数（Concurrency）、输入/输出单价（`$/1M tokens`，用于实时核算每次任务花费）。
* **分阶段路由表（Stage Routing）**：
  * `Stage B: 语料语义打标` → 主模型（如 `gemini-2.5-flash-lite`），降级备选模型（如 `deepseek-chat`），`temperature = 0.1`，强制 JSON Schema 输出。
  * `Stage C: 多态 Prompt 重写` → 主模型（如 `gemini-2.5-pro` 或 `gpt-4o`），`temperature = 0.6`，兼顾真实感与句式多样性。
  * `翻译辅助 (EN → ZH)` → 轻量低价模型，供出海品牌中文看板展示。

#### 2. System Prompt 模板版本管理与沙盒（Prompt Playground）
* 管理系统中各 AI 环节自身的 System Prompt（如 `insight_extractor_v1.2`、`prompt_synthesizer_v1.0`），每次修改生成新版本号，支持一键回滚。
* **内置沙盒试跑**：在编辑界面右侧，可直接从 `raw_documents` 随机抽 1 条（或粘贴任意测试文本），点击 `[▶ 沙盒试跑]`，实时查看模型返回的 JSON 结构校验是否通过、耗时及单条 Token 成本。

#### 3. 确定性清洗规则配置（Cleaning Rules）
可视化开关与阈值配置，修改后自动递增 `rule_version`：
* 文本最小有效长度阈值（默认 `20` 字符）；
* 过滤黑名单作者（如 `AutoModerator`、品牌官方 Bot 账号列表）；
* 垃圾/广告正则过滤库（支持在线测试正则）；
* **楼中楼品牌上下文继承开关**（开启后，无品牌词的子评论自动继承父帖单一品牌）；
* 规则回放测试：输入样本量（如最近 500 条原始数据），试算新规则下的留存率变化，确认无大面积误杀再发布生效。

---

### 模块六：定时调度与实时进度监控（`/jobs`）

让单人开发者一眼看清系统此刻在干什么、卡在哪里、花了多少钱。

#### 1. 流水线编排与定时调度（Scheduler）
* **支持单步执行与全链路 DAG 串联**：
  * 可配置独立定时任务，也可配置串联流水线：`[1.多源增量采集] → [2.规则初筛清洗] → [3.LLM 语义打标] → [4.痛点聚类更新]`（Prompt 合成支持设为“自动生成草稿”或“手动触发”，保证产出质量）。
* **Cron 可视化配置**：提供快捷预设（每日凌晨 2 点、每周一早 8 点、每 6 小时）与自定义 Cron 表达式，实时翻译成人类可读的“下次运行时间（本地/新加坡时区）”。
* **容错与熔断**：设置单任务失败自动重试次数（指数退避）、单次任务 Token 费用硬熔断上限（例如 `max_cost_usd = $5.00`，超出自动暂停任务并告警）。

#### 2. 实时进度监控中心（Real-Time Progress via SSE）

顶部全局导航栏常驻运行态胶囊（如 `🔄 运行中: EcoFlow 每日增量 (64%)`），点击进入监控主面板：

```text
+---------------------------------------------------------------------------------------------------+
| 🟢 正在运行: [Pipeline] Portable Power 每日增量更新   Run ID: #run_20261215_0830    [⏸ 暂停] [⏹ 终止]|
+---------------------------------------------------------------------------------------------------+
| 阶段进度条:                                                                                        |
|  [✓ 1.采集 100%] ──▶ [✓ 2.清洗 100%] ──▶ [🔄 3.LLM打标 64.2%] ──▶ [○ 4.聚类汇总 0%]                |
|                                                                                                   |
| 当前阶段明细 (3. LLM 语义打标):                                                                    |
|  █████████████████████░░░░░░░░░░░  642 / 1,000 条  | 速率: 8.4 条/秒 | 预计剩余: 42 秒             |
|  成功: 638  |  跳过(已锁): 2  |  失败(进入重试队列): 2  |  本次累计 Token: 412K ($0.074)            |
+---------------------------------------------------------------------------------------------------+
| 📜 实时结构化日志流 (SSE Live Tail)                          [级别: 全部 v] [仅看错误] [自动滚动 ✓] |
|  16:24:01 [INFO ] [reddit_adapter] r/SolarDIY fetched 120 posts, 430 comments (new: 85, dup: 465) |
|  16:24:08 [INFO ] [rule_filter   ] processed 85 raw_docs -> 24 survived, 61 filtered_out          |
|  16:24:15 [WARN ] [llm_extractor ] doc_id=a91f.. JSON parse retry #1 (switching to fallback)      |
|  16:24:16 [ERROR] [llm_extractor ] doc_id=c04e.. RateLimit 429 -> pushed to dead_letter_queue     |
+---------------------------------------------------------------------------------------------------+
```

#### 3. 历史运行记录与死信重试（Dead-Letter Queue）
* 历史表记录每次 Run 的触发方式（定时/手动）、各阶段耗时、入库增量、拦截过滤量、LLM 费用与最终状态。
* 任何因网络抖动、429 限流或模型输出非法 JSON 失败的单条记录，统一进入 `failed_items` 列表，支持展开查看具体错误堆栈与原始输入，点击 **`[↻ 仅重试失败项]`** 即可精准断点续跑，无需重跑全量任务。

---

## 5. 平台扩展数据库建模（补充 DDL）

在 `ai_interception_data_spec.md` 已定义的 5 张核心业务表基础上，补充以下 **平台配置、人工校准与调度监控表**，以及两张核心表的字段增强。

```sql
-- ============================================================================
-- A. 对既有核心表增补“人工校准与防覆盖锁”字段
-- ============================================================================
ALTER TABLE extracted_insights
    ADD COLUMN IF NOT EXISTS review_status VARCHAR(24) NOT NULL DEFAULT 'auto_pending',
    -- auto_pending | human_verified | human_edited | rejected
    ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS human_notes TEXT,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

ALTER TABLE prompt_pool
    ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS human_notes TEXT;

-- ============================================================================
-- B. 模块化数据源配置表
-- ============================================================================
CREATE TABLE data_source_configs (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                VARCHAR(128) NOT NULL,            -- 如 'Reddit 储能核心板块监控'
    platform            VARCHAR(32) NOT NULL,             -- reddit | youtube | google_paa
    category_id         VARCHAR(64) NOT NULL,
    credentials_enc     TEXT,                             -- Fernet 加密存储的 API Keys JSON
    proxy_url_enc       TEXT,                             -- 可选代理配置（加密）
    query_config        JSONB NOT NULL DEFAULT '{}'::jsonb, -- Subreddits / 查询模板 / 最大深度
    rate_limit_rpm      INTEGER NOT NULL DEFAULT 30,
    max_items_per_run   INTEGER NOT NULL DEFAULT 500,
    is_enabled          BOOLEAN NOT NULL DEFAULT TRUE,
    last_test_status    VARCHAR(24),                      -- ok | error
    last_test_at        TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- C. 大模型供应商与分阶段路由表
-- ============================================================================
CREATE TABLE llm_providers (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_name           VARCHAR(64) UNIQUE NOT NULL,  -- gemini_flash, deepseek_v3, openai_4o
    protocol                VARCHAR(32) NOT NULL DEFAULT 'openai_compatible', -- openai_compatible | google_genai
    base_url                TEXT NOT NULL,
    api_key_enc             TEXT NOT NULL,
    model_id                VARCHAR(128) NOT NULL,
    max_concurrency         INTEGER NOT NULL DEFAULT 5,
    input_price_per_1m_usd  NUMERIC(10,4) NOT NULL DEFAULT 0.0000,
    output_price_per_1m_usd NUMERIC(10,4) NOT NULL DEFAULT 0.0000,
    is_enabled              BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE llm_stage_routes (
    stage_key               VARCHAR(64) PRIMARY KEY,      -- stage_b_extract | stage_c_rewrite | translate_zh
    primary_provider_id     UUID NOT NULL REFERENCES llm_providers(id),
    fallback_provider_id    UUID REFERENCES llm_providers(id),
    temperature             NUMERIC(3,2) NOT NULL DEFAULT 0.10,
    max_tokens              INTEGER NOT NULL DEFAULT 2048,
    active_template_id      UUID,                         -- 指向当前生效的 prompt_templates.id
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- D. System Prompt 模板与清洗规则版本表
-- ============================================================================
CREATE TABLE prompt_templates (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    stage_key           VARCHAR(64) NOT NULL,             -- stage_b_extract | stage_c_rewrite
    version_tag         VARCHAR(32) NOT NULL,             -- v1.0, v1.1
    system_prompt       TEXT NOT NULL,
    user_prompt_tpl     TEXT NOT NULL,
    output_json_schema  JSONB,                            -- 严格结构化输出 Schema
    notes               TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_stage_tpl_version UNIQUE (stage_key, version_tag)
);

CREATE TABLE cleaning_rule_sets (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id         VARCHAR(64) NOT NULL,
    version_tag         VARCHAR(32) NOT NULL,
    rules_config        JSONB NOT NULL,                   -- {min_chars: 20, inherit_parent_brand: true, blacklist_authors: [], regex_drops: []}
    is_active           BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- E. 定时调度与任务执行进度监控表
-- ============================================================================
CREATE TABLE scheduled_jobs (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_name            VARCHAR(128) NOT NULL,
    category_id         VARCHAR(64) NOT NULL,
    pipeline_steps      TEXT[] NOT NULL,                  -- ['ingest', 'clean', 'extract', 'cluster']
    source_config_ids   UUID[] NOT NULL DEFAULT '{}',
    cron_expression     VARCHAR(64) NOT NULL,             -- 如 '0 2 * * *'
    timezone            VARCHAR(64) NOT NULL DEFAULT 'Asia/Singapore',
    max_cost_usd        NUMERIC(8,2) NOT NULL DEFAULT 5.00, -- 费用硬熔断上限
    is_enabled          BOOLEAN NOT NULL DEFAULT TRUE,
    last_run_at         TIMESTAMPTZ,
    next_run_at         TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE job_runs (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scheduled_job_id    UUID REFERENCES scheduled_jobs(id) ON DELETE SET NULL,
    trigger_type        VARCHAR(24) NOT NULL,             -- cron | manual | retry
    status              VARCHAR(24) NOT NULL DEFAULT 'queued', -- queued | running | paused | completed | failed | cancelled
    current_step        VARCHAR(32),
    progress_current    INTEGER NOT NULL DEFAULT 0,
    progress_total      INTEGER NOT NULL DEFAULT 0,
    metrics_summary     JSONB NOT NULL DEFAULT '{}'::jsonb, -- {fetched: 120, survived: 30, extracted: 28, failed: 2}
    tokens_input        BIGINT NOT NULL DEFAULT 0,
    tokens_output       BIGINT NOT NULL DEFAULT 0,
    estimated_cost_usd  NUMERIC(10,4) NOT NULL DEFAULT 0.0000,
    error_message       TEXT,
    started_at          TIMESTAMPTZ,
    finished_at         TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_job_runs_status ON job_runs (status, created_at DESC);

CREATE TABLE job_failed_items (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_run_id          UUID NOT NULL REFERENCES job_runs(id) ON DELETE CASCADE,
    step_name           VARCHAR(32) NOT NULL,
    target_record_id    UUID,                             -- 失败的 raw_doc_id 或 insight_id
    error_code          VARCHAR(64),
    error_detail        TEXT NOT NULL,
    retry_count         SMALLINT NOT NULL DEFAULT 0,
    resolved            BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 6. 核心 API 与实时进度推送（SSE）契约

### 6.1 后端 REST API 模块划分（FastAPI `/api/v1`）

* **EDA 统计**：`GET /eda/summary`、`GET /eda/funnel`、`GET /eda/brand-pain-heatmap`、`GET /eda/age-distribution`
* **语料与打标**：`GET /corpus/raw`、`GET /corpus/insights`、`PATCH /corpus/insights/{id}`（人工校准并自动加锁）、`POST /corpus/insights/batch-retag`（返回预估成本或直接入队）
* **Prompt 重写室**：`GET /prompts/clusters`、`POST /prompts/synthesize-preview`（沙盒流式预览）、`POST /prompts/batch-save`、`POST /prompts/export-task-bundle`
* **配置中心**：`CRUD /brands`、`POST /brands/sync-yaml`、`CRUD /sources`、`POST /sources/{id}/dry-run`、`CRUD /llm/providers`、`POST /llm/playground`、`CRUD /rules/cleaning`、`POST /rules/cleaning/simulate`
* **调度与进度**：`CRUD /scheduler/jobs`、`POST /jobs/trigger`、`POST /jobs/{run_id}/pause`、`POST /jobs/{run_id}/retry-failed`、`GET /jobs/{run_id}/stream`（SSE）

### 6.2 SSE 实时进度事件协议（`GET /api/v1/jobs/{run_id}/stream`）

前端打开监控面板或全局胶囊展开时建立 EventSource 连接，后端按秒级节流推送三类轻量事件：

```text
event: progress
data: {"run_id":"run_0830","step":"extract","current":642,"total":1000,"percent":64.2,"rate_per_sec":8.4,"eta_sec":42,"cost_usd":0.0742,"failed":2}

event: log
data: {"ts":"2026-12-15T16:24:15Z","level":"WARN","module":"llm_extractor","msg":"doc_id=a91f JSON retry #1"}

event: done
data: {"run_id":"run_0830","status":"completed","summary":{"fetched":550,"survived":124,"extracted":122,"failed":2,"cost_usd":0.118}}
```

---

## 7. 全栈项目目录与 OPC 四周敏捷落地路线

### 7.1 单仓（Monorepo）本地优先目录结构

```text
geo-data-platform/
├── docker-compose.yml            # PostgreSQL 16 (+ 后续上云可一键加 Redis & Caddy 反向代理)
├── .env                          # DB_URL, FERNET_SECRET_KEY (用于加密库内 API Keys)
├── config/                       # 初始品牌 YAML 种子文件
├── backend/                      # FastAPI + 数据管线引擎
│   ├── app/
│   │   ├── api/v1/               # REST 路由与 SSE 接口
│   │   ├── core/                 # 加密工具、配置加载、数据库连接池
│   │   ├── models/               # SQLAlchemy ORM & Pydantic Schemas
│   │   ├── adapters/             # 模块化平台适配器 (reddit / youtube / google_paa)
│   │   ├── pipeline/             # rule_filter / llm_extractor / prompt_synthesizer
│   │   └── scheduler/            # APScheduler 封装与 DAG 执行器
│   └── migrations/               # 001_data_layer.sql & 002_platform_ops.sql
└── frontend/                     # Next.js / Vite + React + Tailwind + shadcn/ui
    └── src/
        ├── app/                  # 6 大模块页面 (/eda, /workbench, /prompts, /brands, /sources, /ai-rules, /jobs)
        ├── components/           # Drawer 抽屉、ECharts 封装、SSE 全局进度胶囊、JSON 查看器
        └── lib/                  # API Client & TypeScript 类型定义
```

### 7.2 务实的 4 周单人交付节奏（避免一口吃成胖子）

* **第 1 周：底座与配置跑通（闭环数据进来）**
  * 启动本地 Docker PostgreSQL 并执行两份建表脚本；
  * 实现后端 `brands`、`sources`、`llm_providers` 接口与前端最小表单；
  * 跑通 **Google PAA + Reddit** 两个 Adapter 与基础 `job_runs` 进度条，确保原始数据稳定落盘 `raw_documents`。
* **第 2 周：清洗、打标与人工校准工作台（数据变干净）**
  * 上线规则清洗引擎 + `规则回收站` 审计视图；
  * 接入 LLM 路由与 `Stage B` 语义提取，完成【清洗与打标工作台】的表格、右侧校准抽屉与防覆盖锁；
  * 跑完 1 个出海垂直品类（约 2,000–5,000 条原始语料）的真实清洗与人工抽检。
* **第 3 周：EDA 看板与 Prompt 重写室（产出核心资产）**
  * 开发【数据 EDA】漏斗图与 `品牌 × 痛点` 热力矩阵，打通点击下钻；
  * 完成【Prompt 重写室】痛点聚类、正反例多态合成沙盒与 `task_batch.json` 标准导出；
  * 拿到首批 100–200 条高质量带溯源 URL 的 Prompt，正式喂给下游 AI 采集工具验证业务闭环。
* **第 4 周：定时调度、成本熔断与腾讯云新加坡迁移**
  * 补齐 `APScheduler` Cron 编排、死信队列断点重试与费用硬熔断；
  * 打包 `docker-compose.prod.yml`（前端静态构建 + FastAPI + Postgres + Caddy HTTPS），通过 `pg_dump` 将本地清洗好的数据连同全部配置一键迁入腾讯云新加坡节点，开启持续增量自动采集。