# GEOPulse Desktop V1.5 内部核验

当前团队版已更新到 [1.5.8](evaluations/2026-12-14/desktop-1.5.8-production.md)。以下保留此前各阶段的验收结果。

> **2026-12-14 更新**　本文保留独立 Pilot 的历史结果。官网与团队版 1.5.7 已完成配套部署，[生产核验记录](evaluations/2026-12-14/desktop-1.5.7-production.md)列出实际升级结果和余下验收项。独立 Pilot 仍须手动安装团队版才能接收后续整包更新。

2026-12-14 · Apple Silicon · 本机预览版 1.5.4-preview.1

[原开发计划](DEVELOPMENT_PLAN_DESKTOP_V1.5.md)共 46 项。[S1 验收](ACCEPTANCE_DESKTOP_V1.5.0.md)覆盖前 11 项，本轮推进 S2–S6 的 35 项。[逐项进度表](PROGRESS_DESKTOP_V1.5.csv)保留每项的核验依据与剩余条件，原始计划及导入副本未改动。

**目前可开始内部实测。** 新功能已在本机实现，实际支付、真实服务、干净 Mac 安装和两平台真实复测均未放行。未发布服务端、上传安装包、使用客户数据或提交 Git。

## 先用这份预览版

打开 [GEOPulse Pilot.app](desktop/release/preview-1.5.4-pilot/mac-arm64/GEOPulse%20Pilot.app) 可测本地巡检、审核、导出和首跑。另有 [DMG](desktop/release/preview-1.5.4-pilot/GEOPulse-1.5.4-preview.1-arm64.dmg)、[ZIP](desktop/release/preview-1.5.4-pilot/GEOPulse-1.5.4-preview.1-arm64.zip) 及 [SHA-256](desktop/release/preview-1.5.4-pilot/SHA256SUMS)。为便于区分现有桌面版，构建副本使用独立名称、应用标识和预览版本号，项目原版号保留。未用开发者证书签名或向 Apple 提交公证，仅供内部核验。遇到系统拦截时，待正式签名公证后再验证安装。

本机用新的临时资料目录启动了打包应用，确认首次引导、本地模式和空资料库。正常使用前请先备份已有资料。旧库升级会在资料目录下的 `backups` 留存升级前副本并检查完整性和各表行数。SQLite 和备份未整体加密，旧库可能包含旧凭据，勿将整库或原始日志交给外部人员。

**服务端仍需配套部署。** 打包客户端固定连接 `https://brandcitelab.com`，线上尚未因本次开发更新。核验本地功能无需登录云空间。授权、在线报告和计费联调可在本地服务已启动时使用未打包的开发客户端，例如 `GEOPULSE_API_ORIGIN=http://127.0.0.1:8000 npm run dev --prefix desktop`。只有未打包的客户端接受回环地址。独立自动化入口 `npm run test:pilot --prefix tests` 自建临时库，使用合成账号和模拟上游，无需在线账号。

## 最终实测顺序

1. 准备一个授权品牌、官网域名、固定的 5 道题和两台或两份独立的测试会话。为豆包、DeepSeek 分别登录并检查状态。首轮先用本地规则，固定题目顺序、平台和新会话设置。记录规则版本。
2. 每个平台采 5 条。逐条核对平台原题、完整回答、正文直接引用和检索来源。在问答记录中人工更正一条后重跑判读，确认人工结论保留。缺失或未确认的题目单独登记。提交结果未知时，先核对原会话。
3. 云空间只对授权项目绑定。绑定前的批次需要手动补传。完整复测需同意回答原文与来源，并按需要开启发布登记和搜索网址。未授权的内容不能参与相应证据核验。把第一轮同步成私有版本，导出相同版本的本地 HTML。进入网页工作台，选择摘录、直接引用和机构署名，先预览再发布第一版。
4. 在内容优化中登记实际发布网址和时间。发布后用同一组 5 题再跑两平台，确认前后时间窗、问题版本和采集条件。比对桌面、私有看板及第二版报告的有效分母。检索命中单列，不能当作正文引用。只在批次时间窗内进行希望计入该轮的检索。
5. 用独立浏览器打开两份报告，复核中英文、手机及打印。检查第一版保持原样、内部备注与未选原文不可见。撤销旧链接，确认返回 404，第二版仍可读。断网换号、撤销设备，确认积压不会串传。
6. 用[20 条实测记录](REAL_CHECK_T21.csv)登记结果，避免在表内粘贴原文、登录信息或私人会话链接。按计划建议，每个平台两轮至少 9/10 条有效，报告中的每条回答和直接引用均需吻合。任一核心平台未通过时继续内测。

## 本地验收记录

| 阶段 | 已验证的结果 | 仍需外部核验 |
|---|---|---|
| S2 · T10–T12 | 临时 FastAPI 和两账号验证断网、回执丢失、解绑、跨空间拒绝、异机冲突与设备撤销。旧 Chrome 4.8.9 三种同步均成功，只保留一份。留有[实际请求字段清单](output/playwright/desktop-v1.5-pilot/sync-fields.json) | 真实邮件、Google 登录、部署后的旧账号迁移与权限 |
| S3 · T13–T14 | 两轮合成数据各 9/10 有效，8 组同题可比，正文直接引用 1/8 → 3/8，独立搜索 0/2 → 1/2。另用 Electron 主进程和 FastAPI 验证 1 组配对，离线 HTML 与在线预览一致。过时预览拒绝，撤销后 404 | 两轮真实交付、实际用户权限和客户侧显示 |
| S4 · T15–T16 | 验签、断网、坏包、批次锁版和回退通过。临时密钥下从 2027.01.01.1 回退到内置 2026.12.12.1，最近一次本机回退 1.2 毫秒。旧账 7 可用、2 冻结，迁移两次不变，释放 1 笔并结算 1 笔后 8 可用、0 冻结，差额为零 | 生产验签公钥、灰度和撤回，实际账本并行核对 |
| S5 · T17–T19 | 在关闭同步时，Electron 经临时服务出题与搜索各扣 1 点，余额 12 → 11 → 10。查原单不重复扣点。明确失败释放，响应未知留待核对。模拟 Waffo 12 期、月末、闰年、停机补发、退款和拒付 | 上游模型、Tavily 授权和单价，支付渠道真实沙箱通知、取消与退款 |
| S6 · T20–T21 | 实测保留隐藏窗口时重新打开主窗口。临时库覆盖升级备份、账号分区清理、唤醒、退出待发和诊断脱敏。已检查应用、ZIP、DMG 的包内容及原生 SQLite 模块，打包应用可启动 | 正式签名、公证、干净 Mac、真实旧库副本、关停与恢复演练，真实双平台 20 条核验 |

[中文报告样例](output/playwright/desktop-v1.5.0-q3/sample-zh.pdf) · [英文报告样例](output/playwright/desktop-v1.5.0-q3/sample-en.pdf) · [手机页面](output/playwright/desktop-v1.5.0-q3/sample-zh-390.png) · [打包应用首跑](output/playwright/desktop-v1.5-pilot/packaged.png) · [托管发送确认](output/playwright/desktop-v1.5-pilot/confirm.png)

## 试点前的实际配置

- **准入与关停**　按[试点开通和回退说明](server/ops/PILOT.md)执行。试点明确设置 `BCL_PILOT_ONLY=1`，在 `/admin/pilot` 添加受邀账号。新版服务端缺省或空值时桌面新能力仅限受邀账号，旧渠道保留原购买条件。常规暂停新分享时旧链接保持可读，紧急停读使用 `BCL_PAUSE_PUBLIC_READS=1` 并验证公开页面和 JSON 均已关停。复核撤销、查账和支付回调。补发、对账与告警脚本已提供，生产定时调度尚未接入。
- **规则**　历史 Pilot 和 1.5.5 团队包未带规则公钥。1.5.6 起团队构建按[发布手册](desktop/TEAM_UPDATES.md)检查独立的 Ed25519 公钥。私钥由发布方离线保管，用 [sign_adapters.py](server/ops/sign_adapters.py) 生成签名包。服务端配置 `BCL_ADAPTER_PUBLIC_KEY`、`BCL_ADAPTER_RELEASE`、`BCL_ADAPTER_ROLLOUT`，灰度默认 0。撤回版本通过 `BCL_ADAPTER_WITHDRAWN` 登记。验证下一批采用新规则、在途批次仍用原规则，撤回一个平台的更新后另一平台仍能使用原有规则。
- **费用**　示例单价为出题、判读、搜索各 1 点。按 2 个品牌 × 10 道题 × 3 个平台 × 4 轮全量判读，预计 240 点，比每期 200 点多 40 点，另加出题与搜索。可仅选择疑似错认、待复核及本地规则判读样本。模型成本依令牌用量和服务端参考价估算，搜索成本未配置时须核价。真实结算以渠道账单为准。BYOK 与本地规则不扣平台点数。
- **支付**　年付和托管搜索显式开启前保持关闭。月付、年付、续订、部分退款与拒付需完成 Waffo 沙箱对账。争议交易和已消费额度冲正保留人工核对。退款中英文历史边界不一致，本轮按中文统一为首次 Pro 购买后 7 天内且用量不超过 20 点，发布前需业务确认。
- **正式 Mac 版**　由发布方准备 `GEOPULSE_MAC_IDENTITY` 证书指纹和 `APPLE_KEYCHAIN_PROFILE` 钥匙串配置，沿用团队发布密钥，按[项目发布规范](AGENTS.md)和[团队更新说明](desktop/TEAM_UPDATES.md)核定新版本号后执行带版本的签名构建。该命令会向 Apple 提交公证，本轮未执行。正式结果需再核验 Gatekeeper、干净安装和旧版升级。
- **放行**　真实双平台、月付、白标报告与 Mac 分发通过后，再邀请 3–5 家团队。分别记录首次交付、D+7 同题复测、D+14 第二次交付和实际续费。人工赠额与收入分开。

## 复跑

在仓库根目录执行。桌面 156 项、服务端 131 项、扩展 4 组、两个 TypeScript 工程及两套端到端流程均通过。服务端有一条 Starlette TestClient 依赖弃用提示。英文资源在临时目录重新生成后与工作区一致。

```sh
npm run typecheck --prefix desktop
npm test --prefix desktop
server/.venv/bin/python -B -m pytest -q -p no:cacheprovider server/tests
npm test --prefix tests
npm run test:pilot --prefix tests
npm run verify:mac --prefix desktop -- release/preview-1.5.4-pilot/mac-arm64/'GEOPulse Pilot.app' release/preview-1.5.4-pilot/GEOPulse-1.5.4-preview.1-arm64.{zip,dmg}
```

