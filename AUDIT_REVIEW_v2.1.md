# BrandCiteLab (GEOPulse) v2.1 全站回顾审计与下一阶段开发蓝图

截至 2026-12-11 18:42（UTC+8），官网与本地下载包均为 4.8.6。逐项比对包内文件与当前扩展源码一致。生产原批次共计划 18 题，保存 15 条，缺 Kimi 的 B01、B11、B08。官网版本已更新，六站验收仍待完成。 [本轮逐题复核](evaluations/2026-12-11/retest-4.8.6.md) · [发布核对记录](evaluations/2026-12-11/release-audit.json)

以下保留各阶段记录，商店、支付及基础设施状态以相应记录日期为准。

> 审计时间：2026-12-10  
> 适用范围：线上生产版 `v2.1.0`（`https://brandcitelab.com`）与 Chrome 扩展 `v4.7.0`  
> 关联文档：[PROJECT_STATUS.md](PROJECT_STATUS.md) | [DEPLOY_INFO.md](DEPLOY_INFO.md) | [PROJECT_STRATEGY.md](PROJECT_STRATEGY.md)

本次审计不修改产品代码，旨在从 **OPC 个人开发者现状**、**官网视觉与交互去“AI 模板味”**、**Chrome 插件可用性与过审隐患**、**全站自身 GEO 友好度与内容运营扩展性** 四个维度进行逐项代码级体检，为下一阶段开发（`v2.2 / v3.0`）确立明确执行清单。

---

## 一、 支付方案深度对比：从你的现状出发，哪条路线最合适？

### 1. 当前约束与业务画像
- **主体条件**：中国大陆个人开发者（OPC），暂无香港公司或美国 LLC。
- **目标客群**：中英双语同步测试——国内中小企业市场部 / 小型 SEO 与代运营工作室（习惯微信 / 支付宝 / 对公或个人转账）+ 出海独立站 / SaaS（习惯 Visa / Mastercard / Apple Pay）。
- **现有代码底座**：[billing.py](server/billing.py) 已内置 `subscriptions`、`orders`、`webhook_events` 幂等去重表、Pro 月度 200 次配额周期制，以及可立即使用的**兑换码（Redeem Code）**系统。

### 2. 主流收款方案横向对比

| 方案 | 模式 | 主体门槛 | 国际卡 / Apple Pay | 支付宝 / 微信支付 | 提现回国便利度 | 参考费率 | 大陆个人风控 / 限制现状 | 接入成本 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Waffo Pancake** | MoR（名义商户） | **大陆个人身份证可过 KYC** | ✅ 支持 | ✅ 支持支付宝与微信支付（注：微信通常限**单次买断**） | ✅ **支持提现至支付宝**或本地银行 | 国际卡约 3.9% + \$0.50；本地钱包约 3.9%；提现约 1% | 专门面向中国个人/AI 独立开发者；**严禁生产环境用自己卡刷单测试** | 低（REST Checkout + Webhook） |
| **Creem** | MoR | 个人开发者可申请（需 KYC 审核） | ✅ 支持 | ❌ 主要是卡/海外方式 | 需支持外币账户（Wise/Payoneer 等） | 约 3.9% + \$0.40 起 | 对中国国内买家不如 Waffo 友好 | **极低**（代码已写好） |
| **Lemon Squeezy** | MoR | 曾经门槛低 | ✅ 支持 | 部分支持 | 外币通道 | 5% + \$0.50（偏贵） | 被 Stripe 收购后**收紧了对中国大陆商户与付款的限制**，风险高 | **已写好**（建议降级） |
| **Paddle** | MoR | 审核严格，常需成熟英文官网/合规主体 | ✅ 支持 | 有限 | 外币电汇 / Payoneer | 5% + \$0.50 | 对早期个人小站过审率偏低 | 中 |
| **Stripe** | PSP（需自管全球税务） | **需香港/美国等境外公司** | ✅ 极佳 | ✅ 需企业资质开通 | 需境外对公户 | 2.9% + \$0.30 起 | 大陆个人无法直接开通 | 中 |
| **兑换码 + 人工收款码** | 自助激活 | **零门槛** | ❌ | ✅ 微信/支付宝个人收款 | ✅ 实时到账零手续费 | **0%** | 需手工发码，不适合纯海外自助转化 | **已上线可用** |

### 3. 结论与落地建议
1. **首选线上主通道：Waffo Pancake（替代 Lemon Squeezy）**
   - 对“大陆个人开发者 + 中英双语双收款（国际卡 + 支付宝 + 微信）”而言，**Waffo Pancake 是当前最贴合你现状的方案**（身份证 KYC、全球代缴税、支持提现至支付宝）。
   - **产品定价适配细节**：因为 Waffo 的微信支付通常仅支持**一次性购买**而非自动连续扣费，建议在套餐结构上同时提供两类 SKU（完全复用现有 [billing.py](server/billing.py) 周期逻辑）：
     - **连续包月 Pro（\$29 / ¥199）**：走国际卡 / 支付宝自动续费；
     - **单次时长卡与点数加油包（30 天体验卡 / 90 天季度卡 / 年付买断 + 100 点加油包）**：完美兼容**微信支付**单次结账，还能顺带提高客单价与现金流。
2. **建议放弃 / 降级 Lemon Squeezy**：虽然代码中已预留接口，但因其费率较高（5% + \$0.50）且对大陆链路限制较多，不建议作为主力投入。
3. **保留 Creem + 兑换码作为双保险**：
   - **Creem** 可保留作为海外信用卡备选通道；
   - **兑换码（`/admin/telemetry` 生成 + `/api/billing/redeem`）**继续用于国内种子用户、大客户年费对公/微信直转开通；
   - 等月流水稳定突破 ¥2–3 万后，再考虑注册香港公司或个体户对接 Stripe / 原生企业微信支付宝。
4. **合规与防封红线**：接入任何 MoR 平台后，务必使用平台**沙盒测试环境（Sandbox）**测试 Webhook，**绝对不要用自己的真实银行卡在生产环境反复下单自测**，否则极易触发反欺诈风控封号。

---

## 二、 官网 UI、配图、内容与交互升级方案（去“AI 模板味”）

### 1. 现状诊断（基于线上首页截图与 `landing.html` / `theme.css`）
结合你截图中展示的当前首页（[landing.html](server/static/landing.html) 与 [theme.css](server/static/assets/theme.css)），存在明显的“AI 自动生成 SaaS 模板感”，主要体现在 5 个方面：
1. **Hero 右侧配图空洞（核心痛点）**：[landing.html:408](server/static/landing.html#L408) 使用的 `hero-visual.png` 是一张典型的 AI 生成蓝色等距发光 3D 立方体，既看不出“AI 搜索品牌监测”是什么，也无法在首屏建立技术可信度。
2. **渐变与装饰元素过重**：大量使用蓝紫渐变文字（`.grad-text`）、大圆角渐变按钮、悬浮胶囊锚点栏（`.anchor-bar`）、超大半透明 `01 / 02 / 03` 背景水印以及宽字距英文副标题（`B R A N D C I T E L A B . C O M`），视觉重心分散、缺乏专业数据工具的克制感。
3. **真实产品证据藏在折叠区下方**：真正有说服力的“交互式 AI 对话回放与品牌高亮（`#demo-body`）”被压在页面中段的 02 卡片里，首屏访客一眼看不到真实产品界面和量化指标。
4. **中英文首页视觉与技术架构割裂**：中文首页 `/` 走的是静态 [landing.html](server/static/landing.html)（大量内容靠底部内联 JS 渲染），而英文首页 `/en/` 走的是 Jinja2 模板 [landing_en.html](server/templates/landing_en.html)，两边结构不一致；且 [landing.html:444](server/static/landing.html#L444) 仍写着旧版本号 `v4.6`。
5. **插件悬浮球全局污染**：如截图右侧边缘可见，[floating.js](extension/floating.js) 在包括自己官网在内的所有网页右侧都强行注入了紫粉渐变 `G` 悬浮球，与官网整体视觉冲突。

### 2. 双标杆对标设计策略（`taimeiai.com` + `peec.ai`）

| 维度 | 当前 BrandCiteLab | 对标国内：`taimeiai.com`（钛镁 AI） | 对标海外：`peec.ai`（Peec AI） | 升级改造落地方案 |
| :--- | :--- | :--- | :--- | :--- |
| **首屏视觉（Hero）** | 左侧标题+4个尖头Tab，右侧抽象 AI 3D 立方体图 | 强调“AI 品牌认知中心”定位，突出行业解决方案与客户成效数据 | **Dashboard-Forward Hero**：首屏直接展示真实高保真产品仪表盘（可见度趋势曲线 + 品牌色彩圆点徽章 + 引用来源明细） | **彻底删除 `hero-visual.png` 3D 图**，替换为可交互的 **Live GEO Cockpit 真实产品预览框**（左侧核心主张+CTA，右侧直接呈现“品牌提及率趋势 + 多引擎对比 + 可点击引用外链”） |
| **色彩与排版克制感** | 高饱和蓝紫渐变文字 + 发光阴影 + 装饰水印 | 极简科技感、重留白与结构化信息层级 | 严格的 `1200px` 网格容器、`#FFFFFF`/`#FAFAFA` 素净底色、`#0F172A` 深墨字色、`1px solid #E2E8F0` 细边框与等宽/表格数字 | 取消大面积渐变字和悬浮水印，改用**高对比中性色 + 单一品牌主色（克制蓝 `#2563EB`）+ 细边框 Bento 卡片**，数据字体全站使用 `tabular-nums` |
| **模块组织与交互** | 3 张高大 `feature-stage-card` 纵向堆叠，需长距离滚动 | 突出“Human + AI 双主体”理念：行业场景案例 + 标准化对比表 + 方法论背书 | **模块化 Bento Grid + 微交互 Tab**：拆解 Prompt 监测、多模型对比、情感极性、底层引用域名 | 改为 **1200px Bento Grid 架构**：上方 2 栏（监控矩阵 + 多引擎趋势）+ 下方 3 栏（逐句归因证据 / 信源域名榜 / 合规白帽 Playbook） |
| **信任背书与内容入口** | 仅顶部有 `公开赛道榜` 入口，缺少案例/报告/方法论入口 | 强调行业垂直案例（医药健康/SaaS/3C/B2B）、真实提升数据与机构级专业话术 | 强调数据采集真实性（UI 实采 vs API 差异对比）、清晰文档与免费试用转化流 | 首屏下方增加“**为什么本地真实会话采集 ≠ API 模拟**”对比块，并在顶部/正文突出行业观察报告、方法论文档与视频演示入口 |
| **中英架构一致性** | `/` 静态 HTML vs `/en/` Jinja2 SSR | 中文企业级叙事 | 国际化 SaaS 极简短句叙事 | 将中文首页 `/` 也统一迁入 Jinja2 SSR 模板（共享同一套布局与组件），确保中英文**首屏即出完整真实 HTML** |

### 3. 对标细化结论：钛镁首屏轮播与导航栏“取舍原则”

1. **首屏轮播（借魂不抄形）**：
   - **不照搬“全屏暗色图库 + 轮播（Carousel）”形式**：钛镁 AI 主打高客单企业级全案顾问服务，无自助操作台可展示，只能用商务图库大字报营造气场；而 BrandCiteLab 是 PLG 工具型 SaaS，用图库轮播反而削弱真实软件可信度，且轮播隐藏帧会拖累首屏加载（LCP）与点击转化。
   - **吸收其文案实体定义公式**：保留并移植它两屏文案的核心结构——**`主体 = 品类定义`**（首屏 H1 明确锚定 BrandCiteLab 与 GEO 实体关系）、**方法论实体词矩阵**（意图矩阵、对话原样溯源、竞品 SoV 归因、白帽信源优化）以及**研究报告钩子**（主 CTA「免费进入云空间」+ 次 CTA「阅读《AI 搜索引用行业观察》」），右侧直接搭配 `peec.ai` 式高保真可交互产品面板。
2. **融合版一级顶部导航规划（5 项核心导航 + 右侧 SaaS 转化区）**：
   - 钛镁顶栏的“常见问题 / 行业案例 / 新闻动态”天然契合大模型 RAG 检索与 E-E-A-T 时效性偏好；但不采用其偏传统官网的 7 项线索导向导航，而是融合为 **5+1 轻量 SaaS 导航架构**：
     - **`产品能力`**（`/#product`）：核心功能、插件 + 云端闭环与实时界面预览；
     - **`行业观察`**（`/benchmark` + `/reports`）：公开赛道榜 + 季度 GEO 行业报告（一手原始样本数据护城河）；
     - **`洞察与视频`**（`/insights`、`/videos`、`/events`）：白帽 GEO 方法论文章、视频教程（附逐字稿）、行业解读与活动动态；
     - **`常见问题`**（**独立为一级频道 `/faq`**）：从 `/docs` 底部独立出来，按「基础概念 / 白帽合规 / 监测原理 / 定价与隐私」分组并配 `FAQPage` JSON-LD，专吃 AI 问答引用流量；
     - **`定价`**（`/#pricing`）：透明 Free vs Pro 权益对比；
     - **右侧转化区**：`EN` 切换 + `登录` + **`免费进入云空间`**（保持工具 SaaS 自助转化低门槛）。

---

## 三、 Chrome 插件（`v4.7.0`）功能完整性与可用性代码级审计

### 总体结论
插件的底层核心架构非常扎实：**独立非聚焦小窗抗 Chrome 后台节流**（[background.js:155-177](extension/background.js#L155-L177)）、**MAIN 环境 `fetch` SSE 流式外链拦截**（[interceptor.js](extension/interceptor.js)）、**v4.7 网页一键写入 Token 桥接**（[web_bridge.js](extension/web_bridge.js)）均设计合理。  
但逐行代码审计后，发现 **8 个影响实际可用性或必然导致 Chrome Web Store 拒审的具体缺陷**，必须在正式上架与大规模内测前修复：

| 级别 | 问题分类 | 代码位置 | 问题描述与实际影响 | 修复方案 |
| :--- | :--- | :--- | :--- | :--- |
| **P0** | **商店过审硬伤：过度权限注入全网** | [manifest.json:58-65](extension/manifest.json#L58-L65)<br>[floating.js](extension/floating.js) | `floating.js` 配置了 `matches: ["http://*/*", "https://*/*"]`，向用户访问的**每一个网页**注入悬浮球。**必被 Chrome Web Store 以过度权限/注入无关页面拒审**，且与官网 `/privacy`“仅作用于 AI 网页与 brandcitelab.com”的承诺冲突。 | 收窄 `floating.js` 的 `matches` 仅限支持的 AI 引擎域名（豆包、DeepSeek、元宝等），从根源消除商店拒审风险与全网页面污染。 |
| **P0** | **商店过审硬伤：缺失扩展图标与通知图标兼容隐患** | [manifest.json](extension/manifest.json)<br>[background.js:382](extension/background.js#L382) | `manifest.json` 缺少必填的 `icons`（`16`/`48`/`128` PNG）及 `action.default_icon`；同时 `chrome.notifications.create` 使用 `data:image/svg+xml` 内联图，在部分系统/Chrome MV3 下会导致通知报错或图标空白。 | 补充正式 PNG 图标（`16/48/128`）并写入 `manifest.json`，通知 `iconUrl` 改为 `chrome.runtime.getURL("icons/icon128.png")`。 |
| **P0** | **自带 Key 模式模型 ID 错误导致必报错** | [model.js:4](extension/model.js#L4)<br>[sidepanel.html:122](extension/sidepanel.html#L122) | 自带 DeepSeek Key 默认模型写死为 **`deepseek-flash`**（DeepSeek 官方并无此模型 ID），用户不手动修改直接点击本地 AI 生成/归因会直接 404/400 失败。 | 默认模型修正为 `deepseek-chat`（并可在下拉/提示中补充 `deepseek-reasoner`）。 |
| **P0** | **多平台并行巡检存在存储竞态丢数据** | [background.js:103-108, 257-260, 359-361](extension/background.js#L103-L108) | `Promise.all` 同时跑豆包、DeepSeek、元宝 3 个异步流水线，均调用非原子的 `getStorage -> mutator -> setStorage`（`updateJobState`）。多个平台同时写入日志或结果时，后者会**静默覆盖前者刚写入的 `records` 和 `completedSteps`**。 | 将活跃任务状态保留在 Service Worker 内存对象中同步更新并节流落盘（或串行异步队列更新存储），彻底杜绝并行丢记录。 |
| **P1** | **“关面板后台跑”时云端自动同步失效** | [cloud.js:151-160](extension/cloud.js#L151-L160) | 巡检完成后自动同步云端的监听写在侧边栏脚本 `cloud.js` 中；而界面明确提示用户“可放心关闭本面板，关面板不中断”。**一旦用户关掉侧边栏，跑完后不会触发自动同步**！ | 将自动同步逻辑下沉到 [background.js](extension/background.js) `startBackgroundPatrol` 收尾阶段（读取 `bclCloudToken` 直接 POST `/api/sync/snapshot`）。 |
| **P1** | **插件端扣了云端付费额度却未持久化归因与行动清单** | [model.js:163-170](extension/model.js#L163-L170) | 插件调用 `POST /api/analyze/review` 时未传 `snapshotId` 与 `recordIdx`。后端虽然扣了 1 次额度，但跳过写入 `ai_reviews` 与 `action_items`（见 [app.py:694](server/app.py#L694)），结果只存在本地，**网页云空间与分享报告里完全看不到这次分析**。 | 调用 `/api/analyze/review` 时附带 `snapshotId: snap.id` 与 `recordIdx`，先确保快照已同步云端，使分析结果与 Playbook 行动项双端互通。 |
| **P1** | **默认数据、文案口径与品牌评估精度缺陷** | [sidepanel.html:137-149](extension/sidepanel.html#L137-L149)<br>[background.js:46-74, 404-411](extension/background.js#L46-L74)<br>[cloud.js:63](extension/cloud.js#L63) | 1. 表单和悬浮球快捷启动默认硬编码“九圆轮椅”测试数据，应改为 `placeholder` 和空配置引导；<br>2. `cloud.js:63` 仍显示“Pro 无限额度”，与服务端真实周期 200 次配额口径不一致；<br>3. `evaluateAnswer` 对英文品牌大小写敏感（`answerText.includes(brand)`），不支持别名（如“飞书 / Lark”），且负面词仅用局部距离判断；<br>4. 插件内混用“GEO Pulse”与“BrandCiteLab”命名。 | 清理硬编码测试词；对齐 `cloud.js` 配额展示；品牌匹配改为大小写不敏感 + 支持多别名；统一品牌名称与视觉样式。 |
| **P2** | **海外平台缺失 + 选择器硬编码易失效** | [content.js:9-57](extension/content.js#L9-L57)<br>[manifest.json:15-22](extension/manifest.json#L15-L22) | 1. 目前仅支持豆包、DeepSeek、腾讯元宝 3 个国内引擎，官网宣称出海/英文能力但插件尚未接入 ChatGPT、Perplexity、Kimi；<br>2. 输入框/发送按钮 CSS 选择器写死在包内，目标平台改版后必须重新提审 Chrome Web Store 才能修复。 | 下一步增加 ChatGPT / Perplexity / Kimi 适配器，并在服务端提供 `/api/extension/adapters` 下发选择器与规则热更新 JSON。 |

---

## 四、 整站“自身 GEO 友好度与内容运营扩展性”深度审计

### 1. 现有做得好的部分（已上线生效）
- **协议与索引闭环已跑通**：`/robots.txt` 明确放行主流 AI 搜索与训练爬虫；动态 `/sitemap.xml` 已被 GSC 抓取成功（`Success`，发现 20 页）；Bing Webmaster 已导入并提交；IndexNow 已推送并返回 `202`；`/llms.txt` 与 `/llms-full.txt` 已上线。
- **隐私分享保护到位**：`/r/{share_id}` 已配置 `noindex, nofollow` 元标签与 `X-Robots-Tag` 响应头，防止客户诊断报告被搜索引擎收录泄露。
- **爬虫可观测性已就绪**：独立 `analytics.db` + 实时中间件 + Caddy JSON 日志增量解析 + `/admin/telemetry` 后台，能直接观测后续“做自身 GEO”期间各大 AI 爬虫的抓取趋势与引流效果。

### 2. 当前阻断“用本站持续做自身 GEO”的 5 大短板

> 你后续希望在官网持续发布 **GEO 行业报告、GEO 视频、GEO 文章、GEO 活动**，以此反哺 BrandCiteLab 自身在 ChatGPT / DeepSeek / 豆包 / Perplexity 中的权威引用权重。对照当前代码，存在以下关键短板：

1. **核心内容频道完全缺失（仅靠静态文档不够吃 AI 权威权重）**
   - 目前公开可被 AI 引用的内容只有首页、4 个硬编码行业赛道页和 1 篇插件安装文档，**缺少真正能承接长尾问题与行业引用的五大内容形态**：
     - **独立常见问题中心（`/faq`）**：目前仅 3 条 FAQ 挤在 `/docs` 底部；应参考钛镁 AI 拆分为一级栏目，围绕用户向 AI 提问的高频问句建立标准 Q&A 语料块 + `FAQPage` JSON-LD。
     - **GEO 行业报告频道（`/reports`、`/reports/{slug}`）**：AI 搜索在回答“2026 GEO 行业数据/白皮书”时极度偏好带样本量、统计口径、方法论与结构化数据表的长篇研究报告，适合搭配 `Report` / `Dataset` JSON-LD 与公开摘要页。
     - **GEO 实战文章与术语库（`/insights`、`/insights/{slug}`、`/glossary`）**：用于系统拆解白帽 GEO 实操、AI 引擎引源机制、各行业案例复盘，需支持 `Article` + `Person`（作者 E-E-A-T）+ `BreadcrumbList` 结构化数据与内链互推。
     - **GEO 视频专栏（`/videos`、`/videos/{slug}`）**：**关键原则——AI 爬虫不解析 MP4 视频流，只读网页文本与 Schema！** 若只放视频播放器等于对 AI 隐身；每个视频页面必须采用 **“外部视频嵌入（B站/YouTube/对象存储，避免占用服务器 38GB 磁盘）+ 完整结构化文字逐字稿/字幕摘要 + 章节时间戳 + `VideoObject` JSON-LD”**。
     - **GEO 活动与公开课（`/events`、`/events/{slug}`）**：支持线上研讨会/直播预告、报名收集、回放归档，注入 `Event` JSON-LD。
2. **`public_benchmarks` 缺乏后台发布/更新机制**
   - 目前 [db.py](server/db.py) 仅在初始化空表时写入 4 条静态样本，没有运营录入、更新季度榜单数据、自动刷新 `updated_at` 的管理接口。
3. **中文首页 `/` 尚未真正“内容直出 + 双语对齐”**
   - 现状 [landing.html](server/static/landing.html) 的交互对话示例（`#demo-body`）和优势切换区由 JS 动态注入，纯静态抓包爬虫（`curl` / `GPTBot` / `PerplexityBot`）在未执行 JS 时看不到示例对话内容，而英文页 `/en/` 与之排版和信息量又不对称。
4. **内容发布 → GEO 自动分发链路尚未闭环**
   - 当前 `/sitemap.xml`、`/llms.txt`、`/llms-full.txt` 和 `submit_indexnow()` 只读取固定路由和 `public_benchmarks`。未来新增报告、文章、视频、活动后，必须**自动纳入这四个分发出口**，做到“一处发布、全站 `sitemap.xml` + `llms.txt` + IndexNow 秒级联动”。
5. **E-E-A-T 可信度与社交传播信号不足**
   - 缺少 `/about` 页面（阐明 BrandCiteLab 实验室背景、采样方法论、合规立场与联系方式）；
   - 缺少真正的 `og:image`（社交分享卡片封面图）；
   - Google OAuth 目前因 Branding 页未填首页与隐私链接仍处于 `Testing` 模式，需在外部后台补填并点击 **Publish app**。

### 3. 适配 2核2G 的轻量化自 GEO 内容架构建议（下期开发方案）
- **不要上 WordPress 或重型 CMS**（会大幅拉高内存并破坏现有 FastAPI 一体化结构）。
- **推荐方案：Markdown + Frontmatter 内容引擎 + Jinja2 SSR + SQLite 索引（零数据库迁移负担）**：
  - 在 `server/content/` 下按频道建目录：`reports/`、`articles/`、`videos/`、`events/`，每篇内容为一个 `.zh.md` / `.en.md` 文件，顶部 YAML Frontmatter 记录 `title`、`slug`、`summary`、`published_at`、`updated_at`、`author`、`tags`、`video_url`、`event_date`、`cover`、`draft` 等元信息。
  - 服务端启动或触发管理员“刷新内容索引 & 推送 IndexNow”按钮时，自动解析 Markdown 为干净语义 HTML，生成正文目录与 FAQ 区块，自动注入对应的 `Article` / `Report` / `VideoObject` / `Event` / `BreadcrumbList` JSON-LD，并同步更新 `/sitemap.xml`、`/llms.txt` 与 `/llms-full.txt`。
  - 配合已上线的 `/admin/telemetry` 看板，每次发完一篇报告或视频后，可直接观测 24–72 小时内 `OAI-SearchBot`、`PerplexityBot`、`ClaudeBot`、`Googlebot` 是否前来抓取及是否带来 AI Referer 转化。

---

## 五、 执行优先级路线图与落地状态（已于 v2.2.0 / 插件 v4.8.0 全部交付）

1. **Sprint A（P0 · 止血与过审）— ✅ 已开发并打包 `geo-pulse-chrome-4.8.zip`**：
   - 修复 Chrome 插件：收窄 `floating.js` 注入至 6 大 AI 引擎域名、补齐 `16/48/128` PNG 图标、修正 `deepseek-flash` -> `deepseek-chat`、修复 `background.js` 内存原子状态与串行存储队列、将云端自动同步下沉到 `background.js`、打通插件归因持久化到云端 `ai_reviews` & `action_items`、清理“九圆轮椅”硬编码并统一命名。
   - **待你操作**：上传 `geo-pulse-chrome-4.8.zip` 至 Chrome Web Store 提审。
2. **Sprint B（P1 · 官网质感与交互升级）— ✅ 已上线 `https://brandcitelab.com`**：
   - 删除 AI 3D 立方体配图，采用“实体定义+研究报告钩子”搭配首屏交互式真实 SSR GEO Cockpit 面板、高对比克制中性色系 + Bento Grid 布局，落地 5+1 顶部导航，统一中英双语 Jinja2 SSR 首页并补齐 `og-cover.png`。
3. **Sprint C（P1 · 自身 GEO 内容引擎上线）— ✅ 已上线并推送 34 个 URL 至 IndexNow**：
   - 上线 Markdown/Frontmatter 轻量内容系统，开通独立一级 `/faq`、`/reports`、`/insights`、`/videos`（含逐字稿与 `VideoObject`）、`/events`（含 `Event`）、`/about`，打通与 `sitemap.xml`、`llms.txt`、IndexNow 的全自动联动，并在 `/admin/telemetry` 与 `/api/admin/benchmarks/{sector_id}` 支持内容重载与赛道数据更新。
4. **Sprint D（P1/P2 · 商业化收款与海外引擎扩展）— ✅ 代码已上线**：
   - 在 [billing.py](server/billing.py) 接入 **Waffo Pancake**（支持包月订阅 + 单次 30/90 天卡 + 点数包及 `/api/webhooks/waffo`）；
   - 插件端新增 ChatGPT / Perplexity / Kimi 适配器，并接入 `/api/extension/adapters` 云端选择器下发。
   - **待你操作**：注册 Waffo 商户填入 `.env`；在 Google Cloud Console Branding 页补全链接后点 Publish 开放 Google 全员登录。
