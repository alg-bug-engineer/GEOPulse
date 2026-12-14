# 服务器与域名信息

**2026-12-14 品牌统一**　[网站、Chrome 4.8.10 和 BrandCiteLab Desktop 1.5.9 核验](evaluations/2026-12-14/desktop-1.5.9-production.md)。网站文件备份在服务器 `backups/brand-q35spWEA/previous.tgz`。从官网下载的 Mac 安装包改用 `/downloads/brandcitelab-mac.dmg`，旧链接继续兼容。

**2026-12-14 下载中心上线**　[官网下载中心](https://brandcitelab.com/downloads)及[英文版](https://brandcitelab.com/en/downloads)提供 Chrome 4.8.9 和 Apple 芯片 Mac 1.5.8 匿名下载，Windows 按钮禁用。Mac 安装包跟随团队通道，云端绑定仍需邀请。已核验完整 DMG 摘要、分段下载、更新接口匿名 401 和中英文页面在五种宽度下的显示。

网站备份位于服务器 `backups/downloads-qumEov7a/`。如需撤回，先核对线上文件与本次部署清单，恢复 `previous.tgz` 中的原文件，移除本次新增的 `templates/downloads.html` 和 `static/assets/downloads.css`，重启网站服务并复查健康检查和更新接口。此次无数据库结构变动，桌面包未重发。

**2026-12-14 官网内容下架**　将 `chrome-extension-geo-walkthrough` 中英文分镜稿标记为草稿。公网详情均返回 404，首页、洞察、视频列表、sitemap.xml 和 llms.txt 均已核对。仅变更两份内容文件，桌面与扩展版本未变。 服务器原稿备份位于 `backups/unlist-walkthrough-UbJv9iLQ/`。

**2026-12-14 第二次网站更新**　[文案与团队版 1.5.8 上线记录](evaluations/2026-12-14/desktop-1.5.8-production.md)。更新了中英文展示文案，未更改数据库结构、计费、邀请范围或扩展下载包。

**2026-12-14**　官网、桌面云工作台、更新路由和发布工具已配套部署。团队版 `1.5.7` 已上线，已验证旧版启动公网下载。[上线核验及恢复说明](evaluations/2026-12-14/desktop-1.5.7-production.md) · [团队发布规范](AGENTS.md)

桌面团队通道与 Chrome 下载包独立。桌面云功能按账号邀请开放，套餐与额度由服务端管理。

截至 2026-12-11 18:42（UTC+8），官网与本地下载包均为 4.8.6。逐项比对包内文件与当前扩展源码一致。生产原批次共计划 18 题，保存 15 条，缺 Kimi 的 B01、B11、B08。官网版本已更新，六站验收仍待完成。 [本轮逐题复核](evaluations/2026-12-11/retest-4.8.6.md) · [发布核对记录](evaluations/2026-12-11/release-audit.json)

以下保留各阶段记录，商店、支付及基础设施状态以相应记录日期为准。

> 初次记录：2026-12-09  
> 最后更新：2026-12-14
> 项目状态总览见：[PROJECT_STATUS.md](PROJECT_STATUS.md)

## 1. 域名信息

- **域名**：`brandcitelab.com`
- **购买与 DNS 平台**：腾讯云（DNSPod）
- **当前状态**：✅ 审核已通过，已绑定解析至服务器 `43.160.211.17`（含 `www` 301 重定向、Caddy 自动 HTTPS 及 Resend / GSC / IndexNow 全部验证记录）

## 2. 服务器与生产运行规范（腾讯云轻量应用服务器）

- **公网 IPv4**：`43.160.211.17`（内网 `10.3.0.6`，IPv6 已开启）
- **操作系统与规格**：`Ubuntu Server 26.04 LTS 64bit`（2 核 / 2 GB 内存 / 38.74 GB 系统盘 / 无限流量）
- **安全防护**：DDoS 基础防护（2 Gbps）/ 主机安全基础版（防护中）
- **生产部署路径与进程（均已验证 `active`）**：
  - 应用目录：`/opt/brandcitelab`（环境变量 `/opt/brandcitelab/.env`，`chmod 600`）
  - [全站脚本](server/ops/deploy.sh) 会重建扩展包并删除未排除的远端文件。更新网站前先核对差异，备份和验证恢复，按[迁移说明](server/ops/PILOT.md)预演。本次从受限暂存区按校验清单同步，保留生产环境变量、独立数据和既有扩展包。
  - 桌面版本依赖网页、API 或运行配置时，先部署配套网站并验收。团队包单独使用 [publish_desktop.sh](server/ops/publish_desktop.sh)，按[项目规范](AGENTS.md)和[操作手册](desktop/TEAM_UPDATES.md)核验。规则公钥由服务的 `adapter-verification.conf` 指向 `data/adapter-release/adapter-public.pem`，并未启用规则灰度。
  - 线上服务：`brandcitelab.service`（FastAPI `v2.2.0`，Uvicorn `127.0.0.1:8000` + Caddy 反向代理）
  - 定时任务：`brandcitelab-backup.timer`（SQLite 每日备份）、`brandcitelab-telemetry.timer`（Caddy JSON 日志增量遥测）
- **标准生产数据库文件（严格勿混用其它库名）**：
  - 业务主库：`/opt/brandcitelab/data/brandcitelab.db`（WAL 模式；含 `users`、`brands`、`snapshots`、`ai_reviews`、`action_items`、`subscriptions`、`orders`、`webhook_events`、`redeem_codes`、`public_benchmarks`、`system_settings`）
  - 遥测与成本库：`/opt/brandcitelab/data/analytics.db`（WAL 模式；含 `crawler_hits`、`ai_referrals`、`ingest_offsets`、`llm_usage_logs`）
  - ⚠️ **注意**：切勿通过临时设置 `BCL_DB_PATH=.../bcl.db` 操作线上数据，默认路径即为 `brandcitelab.db`。
- **超管与后台入口**：
  - 超管邮箱白名单（`ADMIN_EMAILS`）：`zhangqilai682@gmail.com`（生产库 `id=5`，已设为 `Pro` 365 天 + `2005` 额度，并预置自测品牌 `BrandCiteLab` 含 12 条题词与 6 大引擎）
  - 用户云空间：`https://brandcitelab.com/app`（所有登录用户可用；仅超管在左侧底栏可见 `ADMIN` 入口）
  - 平台运营后台：`https://brandcitelab.com/admin/telemetry`（仅超管可访问，非管理员 403/401；含「用户与付费订阅」「官网 AI 爬虫遥测」「大模型配置与成本」「全站兑换码管理」4 大模块）

## 3. SSH 登录方式

- **认证方式**：SSH 个人密钥
- **密钥文件**：`.secrets/tencentgeo.pem`（权限 `600`，已在 `.gitignore` 中忽略）
- **连接命令示例**：

```bash
ssh -i .secrets/tencentgeo.pem ubuntu@43.160.211.17
```

## 4. 外部账号、凭证清单与第三方服务状态

> 敏感密钥与环境变量统一存放在 `.secrets/credentials.env`（权限 `600`，已在 `.gitignore` 中忽略），**严禁将明文密钥写入任何 Markdown 或代码文件**。

- **`.secrets/credentials.env` 已托管变量名（仅索引，不含值）**：
  - 邮件与推送：`RESEND_API_KEY`、`RESEND_FROM`、`INDEXNOW_KEY`
  - Google 登录：`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`
  - Waffo Pancake（Test）：`WAFFO_API_BASE`、`WAFFO_MERCHANT_ID`、`WAFFO_STORE_ID`、`WAFFO_STORE_SLUG`、`WAFFO_EXPECTED_MODE`、`WAFFO_PRIVATE_KEY`、`WAFFO_WEBHOOK_PUBLIC_KEY`、`WAFFO_PASS_30D_ID`、`WAFFO_PRO_MONTHLY_ID`
- **Google 主力账号**：`zhangqilai682@gmail.com`（统一管理 Google Cloud OAuth、GSC、Bing 导入、Chrome Web Store、Waffo Pancake 支持邮箱）
- **事务邮件（Resend）**：
  - 状态：✅ `brandcitelab.com`（Tokyo `ap-northeast-1`）已在 Resend 与腾讯云 DNSPod 完成 SPF/DKIM/DMARC 验证；线上 `ALLOW_DEV_CODE=0` 已启用，实测验证码发送正常
- **Google OAuth 登录（Google Cloud Console）**：
  - 项目：`BrandCiteLab`（`xenon-hub-517310-k7` / `539941001504`），客户端：`BrandCiteLab Web`（回调 `https://brandcitelab.com/api/auth/google/callback`）
  - 状态：✅ 已补全 Branding 首页、隐私政策、服务条款链接及授权域名 `brandcitelab.com`，Publishing status 已正式发布为 **`In production`（`External`）**，实测 `/api/auth/google/login` 返回 `302` 正常跳转
- **站长与搜索引擎平台（GEO/SEO）**：
  - **Google Search Console (GSC)**：✅ `brandcitelab.com` 网域属性已完成 DNS TXT 验证，`https://brandcitelab.com/sitemap.xml` 状态为 `Success`（已发现 20 页）
  - **Bing Webmaster Tools & IndexNow**：✅ 已通过 GSC 导入并提交 `sitemap.xml`，IndexNow 已推送 34 个 URL（`200`）；实测 `Googlebot` / `Bingbot` / `Applebot` / `YandexBot` / `ChatGPT-User` 均已到访抓取
  - **百度搜索资源平台（`ziyuan.baidu.com`）**：✅ 服务端已部署文件验证路由 `https://brandcitelab.com/baidu_verify_codeva-glk93AKvqw.html`（返回 `200` + `d2aa209b68ccf8174623ecb7f7623a27`），供站长验证与提交 `sitemap.xml`
- **云端大模型（LLM）与成本核算**：
  - 支持 5 家通道（实现见 [llm.py](server/llm.py)）：**火山方舟 Ark**（`.env` 默认配置 `ARK_API_KEY` + `doubao-seed-evolving`）、**DeepSeek**、**阿里云百炼 Qwen**、**OpenAI (ChatGPT)**、**OpenRouter 聚合网关**
  - 在线切换与成本监控：可在 `/admin/telemetry`「大模型配置与成本」面板在线切换生效通道/模型/替换 API Key（写入 `system_settings`，仅回显脱敏掩码），并由 `analytics.db` 的 `llm_usage_logs` 自动核算每次调用的 Token、耗时及 CNY/USD 成本
- **Chrome Web Store 开发者账号**：
  - 账号：`zhangqilai682@gmail.com` · Publisher ID：`0f261117-d202-4448-b398-35787001d408`（Display Name：`BrandCiteLab`，已完成 \$5 注册缴费）
  - 扩展条目：`BrandCiteLab - AI 搜索品牌引用监测`（Item ID：`doghglhkjkglhocnhephfedmmmpkgcpi`，版本 `4.8.0`）
  - 状态：⏳ **审核中（`Under Review`）** — 已完成联系邮箱验证、上传 [icon128.png](extension/icons/icon128.png) 与 [cws-screenshot-1.png](extension/cws-assets/cws-screenshot-1.png)，并已按 `Yellow Argon` 合规要求移除描述中的第三方 AI 商标列举后重新提交审核
  - ⚠️ **上架防坑规范**：Store listing Description 严禁列举第三方 AI 品牌名（仅在后台 `Privacy` 权限说明中说明访问宿主域名），否则必触发 `Yellow Argon` 机审拒审
  - 控制台入口：`https://chrome.google.com/webstore/devconsole`
- **Waffo Pancake 收款与个人 KYC（主力，MoR 模式）**：
  - 控制台入口：`https://pancake.waffo.ai/merchant/dashboard`（支持中国大陆 18 位个人身份证直签与人民币银行卡/支付宝提现，无需注册公司）
  - 商户与商店标识（非敏 ID）：
    - `WAFFO_MERCHANT_ID`：`环境变量 WAFFO_MERCHANT_ID`
    - `WAFFO_STORE_ID`：`环境变量 WAFFO_STORE_ID`（Slug：`环境变量 WAFFO_STORE_SLUG`）
    - Test SKU 1（30 天单次卡 CNY ¥199，支持微信/支付宝/卡）：`环境变量 WAFFO_PASS_30D_ID`
    - Test SKU 2（月度订阅 USD \$29/月，支持卡/钱包）：`环境变量 WAFFO_PRO_MONTHLY_ID`
  - 联调与审核状态：✅ 域名所有权（`/.well-known/waffo-verify.txt`）、Support email、Website Self-Check（已补充 `/terms` 免责与责任限制、全站页脚公开 `zhangqilai682@gmail.com`）、Test API 下单与 `/api/webhooks/waffo` RSA-SHA256 验签均已通过并上线；⏳ 店铺当前处于 **`Under Review`（1–3 个工作日）**，待个人身份证 KYC、提现账户绑定及过审后切 Live 密钥
