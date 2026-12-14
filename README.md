# BrandCiteLab

BrandCiteLab 提供 Chrome 扩展、云端工作台和 BrandCiteLab Desktop 桌面版。扩展在已登录的浏览器中运行题库，云端工作台用于回放回答、核对引用和比较趋势。使用 Apple 芯片 Mac 的用户还可以在桌面端预约巡检、补采缺项、人工复核并导出报告。

[官网下载中心](https://brandcitelab.com/downloads)提供 Chrome 插件和 Apple 芯片 Mac 安装包，无需登录。Windows 桌面版尚未开放。

桌面项目默认保存在本机。受邀账号可绑定 BrandCiteLab，项目同步和托管任务分别授权。云端权益跟随账号，按免费版或 Pro 套餐管理。订阅、限期卡与增购额度以结账页实际开放的商品为准。安装桌面版不会自动开通 Pro，购买 Pro 也不等于获得桌面云功能邀请。

## 当前交付状态

官网、[BrandCiteLab Desktop 1.5.9](evaluations/2026-12-14/desktop-1.5.9-production.md) 和 Chrome 插件 4.8.10 已于 2026-12-14 上线。应用名称、下载文件、报告署名和导出文件使用 BrandCiteLab。旧版升级沿用原资料库。Apple 签名与公证、干净 Mac 首装、真实用户资料库升级和收费试点仍待验收。

[桌面开发与测试](desktop/README.md) · [V1.5 计划](DEVELOPMENT_PLAN_DESKTOP_V1.5.md) · [逐项进度](PROGRESS_DESKTOP_V1.5.csv)

### Chrome 扩展历史核验

2026-12-11 核对了扩展源码、本地发布包和官网下载包，三处版本均为 **4.8.6**。同题验收已完成 15/18 条，覆盖五个平台及 136 个逐题去重的链接。Kimi 的三题因平台容量限制待补采。官网分发状态与实测验收状态独立记录。

- [同题复测与看板结果](evaluations/2026-12-11/retest-4.8.6.md)
- [版本、下载包 SHA-256 与缺项清单](evaluations/2026-12-11/release-audit.json)
- [项目交接及历史记录](PROJECT_STATUS.md) · [部署和配置](DEPLOY_INFO.md) · [评估口径](evaluations/README.md)
- [桌面版发布规范](AGENTS.md) · [团队首装、发版和暂停操作](desktop/TEAM_UPDATES.md)

## 本地启动

从仓库根目录运行以下命令。服务使用 SQLite，本地测试可通过环境变量 BCL_DB_PATH 和 BCL_ANALYTICS_DB_PATH 指定独立路径。

```sh
python3 -m venv server/.venv
server/.venv/bin/python -m pip install -r server/requirements.txt
server/.venv/bin/python -m uvicorn app:app --app-dir server --host 127.0.0.1 --port 8000
```

在 Chrome 扩展管理页开启开发者模式，选择“加载已解压的扩展程序”，打开仓库的 `extension/`。云空间连接默认指向官网。在本地启动后端时，邮件、OAuth、支付等集成按需配置进程环境，变量名见 [示例配置](server/.env.example)。

## 测试与打包

```sh
server/.venv/bin/python -m pip install pytest
server/.venv/bin/python -m pytest -q server/tests
npm ci --prefix tests
(cd tests && npx playwright install chromium && npm test)
python3 evaluations/scorecard.py evaluations/2026-12-11/observations.csv
```

扩展回归测试使用隔离的浏览器资料和测试页面。六站实测的原始批次与判读依据见上方复测报告。

`python3 server/ops/build_english.py` 根据中文控制台与词典生成英文静态资源。`python3 server/ops/build_extension.py` 会覆盖仓库中的官网分发包。线上部署脚本也会重建并同步该包，单独发布网站前应检查该步骤和验收记录。

## 仓库内容

| 路径 | 用途 |
|---|---|
| desktop/ | BrandCiteLab Desktop 桌面应用、团队构建和自动更新 |
| extension/、tests/ | Chrome 扩展源码、商店素材和回归测试 |
| server/ | FastAPI 后端、SQLite 数据层、双语页面、内容、运维脚本和官网分发包 |
| evaluations/ | 测量口径、逐题数据、复核摘要与截图 |
| legacy/desktop-plus/ | 从历史 ZIP 恢复的 Electron 3.0.0 项目源码 |
| geo_pulse.html、geo_pulse_chrome.html | 历史单页原型 |

本地密钥、虚拟环境、运行数据库和缓存由 Git 忽略。两份独立 GEO 参考 PDF 及根目录历史 ZIP 保留在本机。当前交接范围按私有项目准备，部署文档包含运维信息。
