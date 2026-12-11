# BrandCiteLab（GEOPulse）

BrandCiteLab 使用 Chrome 扩展在已登录的 AI 平台执行品牌题库巡检，在云空间回放回答、核对引用、复核品牌身份和推荐依据。

## 当前交付状态

2026-12-11 核对了扩展源码、本地发布包和官网下载包，三处版本均为 **4.8.6**。同题验收已完成 15/18 条，覆盖五个平台及 136 个逐题去重的链接。Kimi 的三题因平台容量限制待补采。官网分发状态与实测验收状态独立记录。

- [同题复测与看板结果](evaluations/2026-12-11/retest-4.8.6.md)
- [版本、下载包 SHA-256 与缺项清单](evaluations/2026-12-11/release-audit.json)
- [项目交接及历史记录](PROJECT_STATUS.md) · [部署和配置](DEPLOY_INFO.md) · [评估口径](evaluations/README.md)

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
| extension/、tests/ | Chrome 扩展源码、商店素材和回归测试 |
| server/ | FastAPI 后端、SQLite 数据层、双语页面、内容、运维脚本和官网分发包 |
| evaluations/ | 测量口径、逐题数据、复核摘要与截图 |
| legacy/desktop-plus/ | 从历史 ZIP 恢复的 Electron 3.0.0 项目源码 |
| geo_pulse.html、geo_pulse_chrome.html | 历史单页原型 |

本地密钥、虚拟环境、运行数据库和缓存由 Git 忽略。两份独立 GEO 参考 PDF 及根目录历史 ZIP 保留在本机。当前交接范围按私有项目准备，部署文档包含运维信息。
