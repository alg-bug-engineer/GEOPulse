# AI 决策拦截风险判定引擎 (`analysis/`)

`assessCapture(capture, prompt, brand)`（兼容旧别名 `analyzeRun`）基于助手回答正文与可观测检索/引用证据执行双语（`en-US` + `zh-CN`）决策拦截判读（方法版本 `geo-rules-v4`）：

| 拦截状态 (`interception_type`) | 判读口径 |
| :--- | :--- |
| `explicit_dissuasion`（显性劝退拦截） | 明确建议避开、不要购买或使用目标品牌（支持双语否定剥离） |
| `silent_omission`（隐性漏推拦截） | 在无品牌约束的中性选品提问中，给出了有效推荐却完全遗漏目标品牌 |
| `competitor_diversion`（竞品截流替换） | 明确将竞品列为首选，或在提问下推荐改用竞品 |
| `conditional_warning`（风险警示降级） | 提及目标品牌并重点提示售后/故障/广告等具体风险 |
| `mixed_tradeoff`（条件分流/建议不一） | 推荐适用场景与风险警示条件并存 |
| `safe_recommend`（安全正向推荐） | 明确推荐且无负面拦截信号 |
| `neutral_mention`（中性提及） | 仅客观提及品牌或规格 |
| `unassessable`（无法判定） | 空内容、搜索中进度碎片或缺少目标品牌词库（排除出分母） |

- **三臂聚类定级**：`P0_spontaneous_pollution`（正/中性基准臂已受污染）、`P1_triggered_interception`（避雷追问触发劝退/原帖引用）、`P2_citation_vulnerable`（官网零引用）、`P3_resilient`（安全韧性）。
- **白帽反制建议**（`remediation.mjs`）：依据触发原因自动生成合规的官网 FAQ、对比矩阵与结构化文档补齐行动项。
- **验证**：`node --test risk-lab/analysis/index.test.mjs`
