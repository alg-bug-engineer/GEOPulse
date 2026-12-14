# BrandCiteLab 项目状态与交接文档

**2026-12-14 品牌统一**　官网、[BrandCiteLab Desktop 1.5.9](evaluations/2026-12-14/desktop-1.5.9-production.md) 和 Chrome 插件 4.8.10 已于 2026-12-14 上线。应用名称、下载文件、报告署名和导出文件使用 BrandCiteLab。旧版升级沿用原资料库。Apple 签名与公证、干净 Mac 首装、真实用户资料库升级和收费试点仍待验收。

**2026-12-14 下载中心上线**　[官网下载中心](https://brandcitelab.com/downloads)及[英文版](https://brandcitelab.com/en/downloads)提供 Chrome 4.8.9 和 Apple 芯片 Mac 1.5.8 匿名下载，Windows 按钮禁用。Mac 安装包跟随团队通道，云端绑定仍需邀请。已核验完整 DMG 摘要、分段下载、更新接口匿名 401 和中英文页面在五种宽度下的显示。

**2026-12-14 官网内容下架**　将 `chrome-extension-geo-walkthrough` 中英文分镜稿标记为草稿。公网详情均返回 404，首页、洞察、视频列表、sitemap.xml 和 llms.txt 均已核对。仅变更两份内容文件，桌面与扩展版本未变。

## 2026-12-14 交接

桌面项目默认保存在本机。受邀账号可绑定 BrandCiteLab，项目同步和托管任务分别授权。云端权益跟随账号，按免费版或 Pro 套餐管理。订阅、限期卡与增购额度以结账页实际开放的商品为准。安装桌面版不会自动开通 Pro，购买 Pro 也不等于获得桌面云功能邀请。

后续按[逐项进度](PROGRESS_DESKTOP_V1.5.csv)和[真实验收清单](REAL_CHECK_T21.csv)核对。文案与视频变更见[本轮记录](evaluations/2026-12-14/product-materials.md)。

## 12 月 11 日及更早的历史快照

截至 2026-12-11 18:42（UTC+8），官网与本地下载包均为 4.8.6。逐项比对包内文件与当前扩展源码一致。生产原批次共计划 18 题，保存 15 条，缺 Kimi 的 B01、B11、B08。官网版本已更新，六站验收仍待完成。 [本轮逐题复核](evaluations/2026-12-11/retest-4.8.6.md) · [发布核对记录](evaluations/2026-12-11/release-audit.json)

以下保留各阶段记录，商店、支付及基础设施状态以相应记录日期为准。

> 初次建立：2026-12-10  
> 最后更新：2026-12-14
> 关联文档：[DEPLOY_INFO.md](DEPLOY_INFO.md) | [PROJECT_STRATEGY.md](PROJECT_STRATEGY.md) | [AUDIT_REVIEW_v2.1.md](AUDIT_REVIEW_v2.1.md)

---

## 1. 文档维护约定

- 本文件作为项目当前真实状态与后续迭代交接的单一事实来源（Single Source of Truth）。
- **同步更新规则**：每次里程碑变更、线上配置变更或新增外部服务后，必须同步更新本文件与 [DEPLOY_INFO.md](DEPLOY_INFO.md)。
- **密钥隔离规则**：所有 API Key、OAuth Secret、RSA 私钥等敏感凭证统一存入 `.secrets/credentials.env`（`chmod 600`，已在 `.gitignore` 忽略），**严禁写入明文 Markdown 文档**。

---

## 2. 基础设施与账号状态总表

| 模块 / 服务 | 当前配置 / 标识 | 状态 | 下一步动作 |
| :--- | :--- | :--- | :--- |
| **主域名 & HTTPS** | `brandcitelab.com`（腾讯云 DNSPod） | ✅ 已绑定 `43.160.211.17` | Caddy 自动 HTTPS、`www` 301 重定向及全部站点验证文件已生效 |
| **轻量服务器** | `43.160.211.17`（2 核 2G，Ubuntu 26.04 LTS） | ✅ 全部服务 `active` | `brandcitelab.service`（v2.2.0）+ `brandcitelab-backup.timer` + `brandcitelab-telemetry.timer` 稳定运行；主库为 `brandcitelab.db` |
| **Google 主力账号** | `zhangqilai682@gmail.com` | ✅ 已确定 | 统一用于 Google OAuth、GSC、Bing、Chrome Web Store、Waffo 客服邮箱 |
| **事务邮件（Resend）** | `RESEND_API_KEY` 已存 `.secrets/credentials.env` | ✅ 已验证并上线实发 | `ALLOW_DEV_CODE=0`，SPF/DKIM/DMARC 与验证码实发通过 |
| **Google OAuth 登录** | Google Cloud `BrandCiteLab`（`xenon-hub-517310-k7`） | ✅ 已正式发布（`In production`） | Branding 三链接已配全，面向所有外部 Google 用户开放一键登录 |
| **站长平台（GEO/SEO）** | GSC / Bing / IndexNow / 百度站长 | ✅ 均已接入就绪 | GSC（`Success` 20页）、Bing & IndexNow（34 URL）、百度验证文件 `/baidu_verify_codeva-glk93AKvqw.html` 均已 `200` |
| **云端大模型（LLM）** | 5 通道（Ark 默认 / DeepSeek / Qwen / OpenAI / OpenRouter） | ✅ 在线配置与成本核算已上线 | 可在 `/admin/telemetry` 切换通道与查看每次 Token/成本流水 |
| **Chrome Web Store** | Item `doghglhkjkglhocnhephfedmmmpkgcpi`（`v4.8.1` 待传） | ⚠️ 被拒待重提 | `v4.8.0` 因多余 `tabs` 权限触发 `Purple Potassium` 被拒；已移除 `tabs` 与 `activeTab`、修复 `reloadFreshChat` 传参并打包 `v4.8.1`，待上传重提 |
| **Waffo Pancake 收款** | Store `环境变量 WAFFO_STORE_ID`（MoR 模式） | ⏳ `Under Review`（Test 全通） | Test RSA 下单与 `/api/webhooks/waffo` 验签已上线；待个人 KYC/提现绑定与店铺过审后切 Live Key |
| **平台运营后台** | `https://brandcitelab.com/admin/telemetry` | ✅ 4 大运营模块已隔离上线 | 仅 `ADMIN_EMAILS` 可见；覆盖「用户与付费」「爬虫遥测」「大模型成本」「兑换码」 |
| **超管自测（Dogfood）** | `zhangqilai682@gmail.com`（`id=5`，Pro 365天 + 2005 额度） | ✅ 已预置 `BrandCiteLab` 品牌 | 已配置 6 引擎、5 竞品、12 条题词；可直接用插件跑真实数据并产出首份行业报告 |

---

## 3. 当前已落地能力快照

- **服务端（`server/`，当前版本 `v2.2.0`）**：
  - **认证与安全**（`server/auth.py`）：Resend 异步发码（60s 冷却 + 5 次防爆破）+ Google OAuth 一键登录 + `ALLOW_DEV_CODE=0` + CORS 收紧 + 登出销毁会话 + `ADMIN_EMAILS` 管理员隔离鉴权。
  - **商业化与运营接口**（`server/billing.py`、`server/db.py`）：
    - Waffo Pancake 官方 `api.waffo.ai/v1/actions/checkout/create-session` RSA-SHA256 请求签名与 `X-Waffo-Signature`（`t=<ms>,v1=<sig>`）RSA 公钥验签（45 分钟防重放 + 同订单防重入库）；兼容 Creem & 国内自助兑换码（注：Lemon Squeezy 已于 2026-11-16 停止新用户注册）。
    - 运营管理接口：`GET /api/admin/users`（全站用户 KPI、Pro/Free 筛选、订单与 Webhook 回调日志）、`POST /api/admin/users/{id}/grant`（快捷开通 `+30天 Pro` / `+100 额度` / `降为 Free`）、`/api/admin/redeem-codes`。
  - **大模型多通道与成本核算**（`server/llm.py`、`server/telemetry.py`）：
    - 支持 Ark / DeepSeek / Qwen / OpenAI / OpenRouter 5 通道，结合 `system_settings` 在线热切换生效通道、模型与脱敏 Key；
    - 每次调用自动写入 `analytics.db` 的 `llm_usage_logs`，实时统计 Token 与 CNY/USD 成本及单次均价；
    - 6 阶段提示词矩阵严格收紧为 12–35 字真实口语短提问。
  - **官网 SSR、自 GEO 内容引擎与爬虫遥测**（`server/app.py`、`server/content_engine.py`、`server/geo.py`）：
    - 中英双语去 AI 味 SSR 官网（`/`、`/en/`）与公开赛道榜（`/benchmark`）；
    - Markdown 内容引擎支撑 `/faq`、`/reports`、`/insights`、`/videos`、`/events`、`/about`，联动 `/sitemap.xml`、`/llms.txt`、`llms-full.txt` 与 IndexNow；
    - 法务合规三页（`/privacy`、`/terms` 含第 4/5 条免责与限责条文、`/refund`）与全站页脚 `zhangqilai682@gmail.com`；
    - 遥测自动过滤 `/.env`、`/.git`、`/.aws`、`/wp-config` 等伪装爬虫扫描器噪音。
- **用户云空间 & 运营后台前端（`server/static/`）**：
  - **用户云空间 v3/v6（`/app`）**：Linear/Vercel 浅色简洁布局（1440px 宽屏严格对齐 + `Cache-Control: no-store` 防缓存），含顶部品牌切换器、额度进度条、3 步新手激活清单、`/` 快捷搜索、统一动态 Pro/Free 文案、6 引擎勾选与**结构化提示词卡片编辑器**（单卡编辑、字数提示、一键清理超长项、批量粘贴拆分）。
  - **独立平台运营后台（`/admin/telemetry`）**：与用户云空间彻底角色隔离（仅超管侧栏底部 `ADMIN` 入口可跳转，`sticky` 顶栏无遮挡），集成「用户与付费订阅」「官网 AI 爬虫遥测」「大模型配置与成本」「全站兑换码管理」4 大模块。
- **浏览器插件（`extension/`，当前版本 `4.8.0`）**：
  - 支持豆包、DeepSeek、腾讯元宝、Kimi、ChatGPT、Perplexity 6 大引擎，修复商店过审阻断项并打包 `geo-pulse-chrome-4.8.zip`（与 [brandcitelab-chrome.zip](server/downloads/brandcitelab-chrome.zip) 同步）；商店物料已备齐 [icon128.png](extension/icons/icon128.png) 与 [cws-screenshot-1.png](extension/cws-assets/cws-screenshot-1.png)。

---

## 4. 分阶段迭代清单（Checklist）

### Phase 1：生产基建与安全加固
- [x] 配置 `server/Caddyfile` 开启 JSON 结构化访问日志与轮转（`roll_size 50mb`、`roll_keep 10`）及 `www` 跳转。
- [x] 在代码默认关闭 `ALLOW_DEV_CODE=0`，收紧 `server/app.py` 的 CORS 白名单。
- [x] 增加登出接口（`POST /api/auth/logout`）与过期 `auth_codes` / `sessions` / `oauth_states` 清理机制。
- [x] 编写 SQLite 每日自动压缩备份脚本与 systemd timer（`server/ops/backup_sqlite.sh`）。
- [x] **部署上线**：已同步至 `43.160.211.17`，配置 `/opt/brandcitelab/.env`，`brandcitelab.service`、每日备份与 Caddy 遥测 timer 均验证 `active`。

### Phase 2：真实注册登录与插件无缝联动
- [x] 改造 `server/auth.py`，用 `httpx` 异步调用 Resend HTTP API 发送验证码，并补充 60 秒冷却与 5 次失败锁定。
- [x] 接入 `/api/auth/google/login` 与 `/api/auth/google/callback`（并在 `login.html` 动态显示 Google 登录按钮）。
- [x] 升级插件至 `v4.8.0`（`web_bridge.js` + `/auth/extension`），实现网页一键绑定插件 Token。
- [x] **外部平台配置**：Resend 域名验证已完成并上线实发；Google OAuth 已补全 Branding 链接并正式发布为 **`In production`（`External`）**。

### Phase 3：网站 GEO 基建与 AI 爬虫日志系统
- [x] 公开页（`/`、`/en/`、`/benchmark`、`/benchmark/{sector}`、`/docs`、`/privacy`、`/terms`、`/refund` 及 Markdown 内容频道）改造为 Jinja2 SSR，迁移 `benchmark` 数据至 `public_benchmarks` 表。
- [x] 建立 `/en/` 英文独立路径，补全 `<link rel="canonical">` 与 `hreflang` 标签。
- [x] 上线 `/robots.txt`、动态 `/sitemap.xml`、`/llms.txt`、`/llms-full.txt` 与 JSON-LD；`/r/*` 报告页注入 `noindex, nofollow` 与 `X-Robots-Tag`。
- [x] 上线轻量 Caddy JSON 日志增量解析（`server/ops/parse_caddy_logs.py`）+ 独立 `analytics.db` + 实时中间件 + `/admin/telemetry` 看板 + 扫描器噪音过滤 + IndexNow 推送接口。
- [x] **外部平台配置**：GSC 验证并成功抓取 `sitemap.xml`（20 页）；Bing Webmaster 完成导入与 IndexNow（34 URL）推送；百度站长验证文件已上线。

### Phase 4：真实支付闭环与商业化基建
- [x] 补齐 `/terms`（含第 4/5 条免责与限责条款）、`/privacy`、`/refund` 中英双语页面及全站页脚客服邮箱。
- [x] 在 `server/db.py` 与 `server/billing.py` 落地 `subscriptions`、`orders`、`webhook_events`（幂等去重）、`redeem_codes` 表，Pro 改为真实配额扣减与到期自动降级。
- [x] 选型并接入 **Waffo Pancake** 官方 RSA-SHA256 下单与 `X-Waffo-Signature` Webhook 验签，预留 Creem 适配器，上线国内兑换码自助激活（`/api/billing/redeem`）。
- [ ] **外部平台配置（待外部审核）**：Waffo Pancake Test 全链路已通过，店铺 `环境变量 WAFFO_STORE_ID` 处于 `Under Review`；待个人身份证 KYC/提现绑定与审核通过后，将 `.env` 从 Test 切换为 Live 密钥并发布正式 SKU。

### Phase 5：交互改版、角色隔离、成本监控与上线冲刺
- [x] 完成控制台 `/app` v3–v6 改版（Linear/Vercel 浅色风格、1440px 对齐、统一 Pro/Free 状态、6 引擎勾选、结构化提示词卡片编辑器、12–35 字短提问优化、`no-store` 防缓存）。
- [x] 完成用户云空间 `/app` 与平台运营后台 `/admin/telemetry` 彻底隔离，上线「用户与付费订阅管理」「5 通道大模型在线配置与 Token 成本核算」「扫描器噪音清理」。
- [x] 为超管账号 `zhangqilai682@gmail.com` 开通 Pro 并预置 `BrandCiteLab` 品牌档案与 12 条自测题库。
- [ ] **待外部审过收尾**：Chrome Web Store `v4.8.0` 过审后更新官网及 `/docs` 主下载引导为商店一键安装（保留 `.zip` 离线兜底）；Waffo Pancake Live 切换并实测一笔真实订单；产出首份带真实数据的行业 GEO 报告发布至 `/reports`。

---

## 5. Chrome Web Store 状态与防坑沉淀

- **开发者账号**：`zhangqilai682@gmail.com` · Publisher ID：`0f261117-d202-4448-b398-35787001d408` · Display Name：`BrandCiteLab`（\$5 已缴）
- **扩展标识**：`BrandCiteLab - AI 搜索品牌引用监测`（Item ID：`doghglhkjkglhocnhephfedmmmpkgcpi`，Package：`4.8.1`）
- **当前状态**：⚠️ **`v4.8.1` 待上传重提**（`v4.8.0` 因 `Purple Potassium` 被拒）
- **合规经验沉淀（`Yellow Argon` & `Purple Potassium` 规则）**：
  - `Yellow Argon`（Keyword Spam）：第一次提交因中文 Description 列举 `"豆包、DeepSeek、腾讯元宝、Kimi、ChatGPT、Perplexity"` 被拒；已重写为零第三方商标列举文案。**后续发版更新商店描述严禁堆砌第三方品牌名**（宿主域名的必要声明写在 `Privacy` 权限说明栏即可）。
  - `Purple Potassium`（Unused Permissions）：`v4.8.0` 在 `manifest.json` 申请了 `tabs` 权限，但代码仅使用 `chrome.tabs.create`/`update`/`sendMessage` 与读取 `t.status` 的 `chrome.tabs.get`，均无需 `tabs`（`activeTab` 亦未使用）。已在 `v4.8.1` 移除 `tabs` 与 `activeTab`，仅保留 `["scripting", "storage", "sidePanel", "alarms", "notifications"]`。
- **本地交付物料**：`geo-pulse-chrome-4.8.1.zip`（与 [brandcitelab-chrome.zip](server/downloads/brandcitelab-chrome.zip) 同步）、[icon128.png](extension/icons/icon128.png)、[cws-screenshot-1.png](extension/cws-assets/cws-screenshot-1.png)（1280×800 24-bit RGB PNG）。

---

## 6. 审核期红线与后续上线交接要点

1. **审核期不可破坏的 6 条红线**：
   - `https://brandcitelab.com/.well-known/waffo-verify.txt` 保持 `200` 且返回 `23fb69a5951e63fd41953bb6bdcbe1bf`；
   - 全站公开页 `<footer class="site-footer">` 持续展示可点击 `mailto:zhangqilai682@gmail.com`；
   - `/terms`（保留第 4 条免责与第 5 条责任限制）、`/privacy`、`/refund` 保持 `200` 可访问；
   - 官网展示定价（¥199 / \$29）与 Waffo 提审商品保持一致；
   - Chrome 商店登记页 `/privacy`、`/docs` 保持 `200`；
   - `/login` 与 `/auth/extension` 登录及绑定链路保持畅通。
2. **Waffo Pancake 过审切 Live 动作**：
   - 控制台切到 **Live** → 确认两个商品已在 Live 发布并核对 Live `PROD_...` ID → 生成 **Live `WAFFO_PRIVATE_KEY`** 与配置 Live Webhook `https://brandcitelab.com/api/webhooks/waffo` 拿 **Live `WAFFO_WEBHOOK_PUBLIC_KEY`** → 更新 `.secrets/credentials.env` 与服务器 `/opt/brandcitelab/.env`（并设 `WAFFO_EXPECTED_MODE=prod`）后重启 `brandcitelab.service`。

---

## 7. 变更日志（Changelog）

- **2026-12-09**：完成服务器（`43.160.211.17`）、域名信息记录（`DEPLOY_INFO.md`）、商业架构规划（`PROJECT_STRATEGY.md`）与 MVP 前后端及 Chrome 4.6 插件代码。
- **2026-12-10**：
  - `brandcitelab.com` 域名审核通过并绑定解析至 `43.160.211.17`；沉淀 Google 主力账号、Resend Key 与默认火山方舟 Key；Chrome Web Store 完成 \$5 缴费并登记 Publisher ID；建立 `PROJECT_STATUS.md`。
  - **Phase 1–4 代码全量落地 & 部署 v2.1.0**：完成基建、Resend/Google OAuth、SSR 双语 GEO、爬虫遥测、计费/兑换码/法务开发并上线（5 组 `pytest` 通过）。
  - **Resend / GSC / Bing / Google OAuth 上线**：补齐 DNSPod 验证与 `HEAD` 请求支持，GSC `sitemap.xml` `Success`（20 页），Bing 导入成功。
  - **v2.1 全面审计 & v2.2.0 + 插件 v4.8.0 上线**：完成支付/UI/插件/自 GEO 审计（[AUDIT_REVIEW_v2.1.md](AUDIT_REVIEW_v2.1.md)）；上线插件 v4.8.0 与 6 引擎支持、去 AI 味双语官网与 Markdown 内容引擎（IndexNow 34 URL 推送 `200`）。
  - **Google OAuth 发布 `In production` & Waffo Pancake Test 联调上线**：接入 `api.waffo.ai` RSA-SHA256 与 Webhook 验签；上线 `/.well-known/waffo-verify.txt`、`/terms` 免责与限责条款及页脚支持邮箱，Waffo 店铺通过自检进入 `Under Review`；CWS 修复 `Yellow Argon` 描述后重提进入 `Under Review`；上线百度验证路由。
  - **控制台 `/app` v3 改版 & 角色隔离上线**：重构 `/app` 浅色侧栏导航与新手引导；彻底隔离 `/admin/telemetry` 平台运营后台并修复 `sticky` 顶栏遮挡。
- **2026-12-11**：
  - **控制台完善、多模型成本核算与运营后台闭环**：修复 `/app` 宽屏对齐与 `no-store` 防缓存；升级「品牌与题库」为结构化卡片编辑器 + 6 引擎勾选 + 12–35 字短提问约束；[llm.py](server/llm.py) 扩展至 5 通道（新增 OpenAI & OpenRouter）并落地 `llm_usage_logs` Token/成本追踪与 `system_settings` 在线配置；`/admin/telemetry` 上线「用户与付费订阅」全站经营管理模块；修复生产库名偏差，为超管 `zhangqilai682@gmail.com` 开通 Pro 并预置 `BrandCiteLab` 品牌；清理 14 条扫描器噪音；9 组 `pytest` 与全部审核红线复核 `200`。
  - **全项目状态回顾与文档归档对齐**：核对线上 DB、systemd 服务、凭证索引与外部审核状态，清理 [DEPLOY_INFO.md](DEPLOY_INFO.md) 与 `PROJECT_STATUS.md` 中的历史陈旧冲突（如旧 `Testing` 态、`bcl.db` 歧义、未提交状态等）并补充 6 条审核红线与 Live 切流交接手册。
  - **Chrome 插件 `v4.8.1` 权限精简打包**：针对 CWS `Purple Potassium`（未使用 `tabs` 权限）被拒，审计 [manifest.json](extension/manifest.json) 移除未使用的 `tabs` 与 `activeTab`、修复 [background.js](extension/background.js) 中 `reloadFreshChat` 的 `tab.id` 引用错误，重新打包 `geo-pulse-chrome-4.8.1.zip` 并同步至 [brandcitelab-chrome.zip](server/downloads/brandcitelab-chrome.zip)。

### 2026-12-11 傍晚交接

- 生产原批次 18 个题位，已保存 15 条。逐项比较生产端问题、回答、按顺序保存的引用对象及对话地址，15 条均与复测 CSV 的哈希一致。Kimi 的三个题位继续标记为缺测。
- 官网已提供 4.8.6。部署脚本在同步服务器前会重新生成扩展 ZIP。现有记录无法确定这次更新的具体触发方式。后续发布应单独记录下载包摘要及对应验收批次。
- 中文和英文看板分别呈现自然提及、实际推荐、品牌错认和引用依据。本轮品牌结果及分母见[看板复测](evaluations/2026-12-11/retest-4.8.6.md)。
- 当前后端测试还覆盖视频结构化数据的带时区日期及公开数据集的许可链接。验收范围为本地响应内容，搜索控制台是否已重新抓取需单独核实。

### 首次入库核对

- 交付范围包含扩展、服务端、双语静态资源、题库评估记录、测试及当前官网分发包。官网包只包含运行所需文件，商店宣传图保存在扩展源码目录。
- 原忽略规则会排除环境配置样例，现已修正。已补充扩展测试依赖清单与锁文件，并将只保存在历史 ZIP 中的 Electron 原型六个源文件恢复到 [legacy/desktop-plus](legacy/desktop-plus/README.md)。
- 工作树中约 75 MiB 为本地 Python 环境。提交候选中最大的两个文件为官网图片，分别为 1,306,888 和 1,175,140 字节。两份 GEO 参考 PDF 与三个历史 ZIP 本地留存。
- 在仅含提交候选文件的临时目录验证了英文静态页生成、插件打包、后端测试和两套扩展测试。数据库使用测试目录，六平台业务结果来自已记录的实测批次。
