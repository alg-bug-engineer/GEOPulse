# 团队版首装与发布

[2026-12-14 发布核验](../evaluations/2026-12-14/desktop-1.5.9-production.md) · 当前团队版 1.5.9，后续先核对服务端状态及已构建、已分发版本。

适用于 macOS Apple Silicon。发布前先读[项目发布规范](../AGENTS.md)。以下本机命令从仓库根目录执行。团队通道固定使用 `https://brandcitelab.com`。应用更新与采集规则更新各自独立。

## 成员怎么用

从 1.5.9 起，桌面应用显示为 BrandCiteLab Desktop。升级时先退出旧版。由于应用改名，访达可能同时显示两个应用。确认新版能看到原项目后，再移除旧版应用。保留原资料目录，勿手动重命名或删除。已有安装继续使用原目录和更新通道，新安装使用新名称。

1. 先备份已有资料。首次从[官网下载中心](https://brandcitelab.com/downloads)下载最新 DMG 并核对 SHA-256，退出旧版，将 `BrandCiteLab Desktop.app` 拖到「应用程序」，从那里启动。1.5.5 之前的版本和 Pilot 没有整包更新功能，都要手动装一次。团队包沿用 Desktop 的应用标识。Pilot 使用独立标识，请保留原资料，有需要时通过项目导出、导入核对，不会自动合并两个资料库。
2. 每次彻底退出再启动时，应用在后台检查一次。新开窗口或从 Dock 回到前台不会重复下载。在「系统与数据 → 桌面应用更新」可随时检查、看进度和重试。网络中断不影响使用当前版本，下次检查同一文件时可续传。
3. 发现新版就自动下载并核验。现在的内部包点「打开安装包」，保存工作、退出应用、拖入替换并重开即可。「稍后」会收起本次启动的提示。遇到巡检或写作等任务正在执行时，先等任务结束。系统若拦截内部包，请联系发布人提供 Apple 已签名、公证的版本。

## 首次启用云端

- 发布机使用 Node 22 和已安装依赖的 `desktop/`。首装包的 Ed25519 密钥保存在 `~/.config/geopulse/team-release/`，目录权限 0700，私钥 0600。将密钥做加密离线备份。所有后续版本必须使用同一对密钥。只有第一次创建全新通道才运行 `npm run team:init --prefix desktop`，已有通道切勿重建。丢失或更换密钥需要重新分发可信首装包。
- 在现有 FastAPI 部署中加入 `server/desktop_updates.py`、`server/ops/desktop_release.py` 和 `server/app.py` 中的 `from desktop_updates import router as desktop_updates_router`、`app.include_router(desktop_updates_router)`。沿用服务现有 Python 依赖及 HTTPS 反向代理，重启 `brandcitelab.service`。只启用更新时无需同步其余网站、扩展或业务代码。不要将更新目录挂为静态文件。
- 在服务机执行下列无凭据探测。正确挂载时应返回 **401**。遇到 404 应检查服务版本、路由及反向代理，重定向会被客户端拒绝。

```sh
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8000/api/v1/desktop-updates/team/darwin/arm64/latest
```

发布脚本沿用 `SSH_KEY`、`REMOTE_HOST`、`REMOTE_DIR`，首次连接前核对 SSH 主机指纹。默认在服务用户可读写的 `/opt/brandcitelab/data/desktop-updates` 存放公钥、清单和包。若设置 `BCL_DESKTOP_UPDATE_DIR`，请在发布终端和服务进程中都设置同一绝对路径，选择部署目录的 `data/` 内部或部署目录外部，防止全站同步清理。脚本不会读取远程 `.env`。

在发布机从公网核对同一条路由。该命令只发匿名 GET，不发送通道标识或登录信息，不连接 SSH。返回 401 仅代表通过匿名检查。还要使用同通道客户端检查未发布或暂停时的 204，以及已发布时的 200、签名和下载结果。

```sh
bash server/ops/publish_desktop.sh --probe
```

最初的团队首装基线为 `1.5.5`，已有整包更新公钥，缺少规则公钥。保留原包用于升级验证，禁止重打或覆盖。选择已核验且高于已分发和已发布版本的候选包。已有合格产物时，核对第 1 步及测试记录后直接做第 3 步预演。

**2026-12-14 上线记录**　`1.5.6` 已隔离，禁止分发或复用版本号。网站和更新服务已上线，团队通道已发布 `1.5.7`。已用 `1.5.5` 从公网自动下载，见[发布核验](../evaluations/2026-12-14/desktop-1.5.7-production.md)。下次发布仍以服务机查询为准。

## 构建前核对采集规则密钥

- 整包与规则分别签名。只有首次建立全新规则通道时才运行一次 `npm run adapter:init --prefix desktop`，生成 `~/.config/geopulse/adapter-release/adapter-public.pem` 和 `adapter-private.pem`。已有规则密钥时沿用原密钥，缺失时从加密离线备份恢复。两套私钥均留在发布方，不得上传。
- 内部包与 Apple 签名包依次从 `--adapter-public` 参数、`GEOPULSE_ADAPTER_PUBLIC_KEY` 环境变量、已有的 `desktop/resources/adapter-public.pem`、上述默认目录选择第一项。参数和环境变量均填写公钥文件路径。缺失、格式不合规或与整包公钥相同时构建停止。构建会将规则公钥写入临时项目并在成品中核对。
- 用 [sign_adapters.py](../server/ops/sign_adapters.py) 离线签署规则。服务端 `BCL_ADAPTER_PUBLIC_KEY` 应指向同一份规则公钥，`BCL_ADAPTER_RELEASE` 指向已签名规则包。核对后再按 [试点手册](../server/ops/PILOT.md) 灰度。仅构建桌面版不会发布规则。

## 后续每次发版

先核对本次桌面变更依赖的网站功能。涉及网页、云端接口、数据库或运行配置时，同步安排网站部署并优先验证旧客户端。按[部署说明](../DEPLOY_INFO.md)核对线上差异、备份和恢复路径，在受限副本预演迁移，保护已有 `.env`、`data/`、更新目录、定时任务和未涉及的扩展包。上线后实测官网、工作台、权限、健康检查与更新接口。网站验证通过后再发布团队包。只有桌面端改动时可复用已核验的兼容网站。

### 1. 确定版本与构建方式

在目标服务器的应用目录，使用服务用户查询通道。自定义存储位置时在 `status` 前指定 `--root /绝对路径`，确保检查与发布指向同一目录。

```sh
.venv/bin/python ops/desktop_release.py status
```

核对 `version`、`signed`、`paused` 和已分发的最高版本。状态缺失或与历史不符时，先核对目录和发布记录。按三段数字比较版本，每段为 0 到 999999 的整数，不含前导零。使用高于已有版本且未占用的版本号，保留 `desktop/package.json` 的开发版号。

在发布机的同一终端填写下方两个空值。后续所有步骤都使用这一次确定的版本。切换终端、构建目录或密钥目录后重新核对。

```sh
VERSION=''  # 填写本次 x.y.z
NOTES=''    # 填写本次实际改动，最多 1000 个字符
```

### 2. 测试与构建

在发布机运行以下检查，失败时先修复。涉及更新机制、打包或发布流程的改动，还要执行文末的双版本联调。

```sh
npm run typecheck --prefix desktop &&
npm test --prefix desktop &&
server/.venv/bin/python -B -m pytest -q server/tests/test_desktop_updates.py
```

内部包使用下方命令。首次切换或已经切换到 Apple 签名版时，改用[签名构建](#切换到重启安装)。每个版本只构建一种模式。

```sh
npm run team:build --prefix desktop -- "${VERSION:?请填写新版本号}" --notes "${NOTES:?请填写更新说明}"
```

### 3. 本地预演

```sh
bash server/ops/publish_desktop.sh --dry-run "${VERSION:?请核对待发布版本}"
```

预演校验本地公钥、签名清单、版本和两份安装包的大小及 SHA-256。对照输出确认目标主机与目录，记录 DMG 和 ZIP 文件名中的摘要。预演不连接服务器，不检查远端版本、部署状态或 SSH 权限。

上传前执行上文的 `--probe`。真实发布在连接 SSH 前还会自动重复该检查。出现 404、重定向、连接失败或其他非 401 结果时停止发布，先排查公网与服务机探测的差异。

### 4. 确认发布结果

仅在本次已授权上线、预演通过且产物未变动时执行下方上传命令。若已经发起过上传但结果不明，先查询远端状态。若线上已经是该版本，核对清单和摘要，禁止再次上传。

```sh
bash server/ops/publish_desktop.sh "${VERSION:?请核对待发布版本}"
```

网络不稳定时，可在两端已安装 rsync 的情况下选择下方命令，和上方上传命令二选一。SSH 密钥路径须为绝对路径且只含英文字母、数字、下划线、点、斜线和短横线。

```sh
BCL_DESKTOP_RSYNC=1 bash server/ops/publish_desktop.sh "${VERSION:?请核对待发布版本}"
```

该选项并行传输两个包。每路在同一临时目录最多尝试三次，复用已传数据。传输全部完成后才调用服务端发布命令，签名、摘要校验和暂停策略不变。脚本结束会清理暂存目录。脚本异常退出时须先核对远端状态再决定是否重试。

对照返回的 `version`、`signed`、`paused` 和服务进程的暂停设置核实结果。暂停期间上传成功的版本仍不可下载。记录发布时间、版本、更新说明、两份摘要、签名模式、暂停状态和真机升级结果。未实测的项目标注待核验。

### 产物与更新请求

- 构建会在临时目录打包，检查成品及内置公钥，将签名清单和按 SHA-256 命名的 DMG、ZIP 放在 `desktop/release/team/<版本>/`。可用绝对路径环境变量 `GEOPULSE_TEAM_KEY_DIR`、`GEOPULSE_TEAM_RELEASE_DIR` 同步修改构建和发布位置。普通 `npm run dist` 没有团队更新配置。
- 发布仅上传公钥、清单和两个安装包。服务端固定首次公钥，重新验证清单签名、文件大小及 SHA-256，成功后原子切换版本。发布保留暂停状态，无需重启服务。官网公开提供当前团队通道的 DMG。发布新版后所有访客都可以下载，暂停分发也会暂停官网首装下载。已有客户端仍通过更新接口拉取新版。
- 更新请求只带由公钥派生的通道标识，不带账号、设备标识、项目或问答。持有安装包者可提取通道标识，无法按成员撤销授权。若必须限制在组织内，需在服务端配合内网或访问控制。发布私钥不进入仓库、客户端或服务器。
- 客户端只接受固定域名、通道、应用标识和架构匹配的签名清单，按本机模式选择一个文件。下载完成及交给系统前会校验本地文件，打开前再确认该版本仍在发布。未发布或暂停时清单返回 204。

## 暂停和修复

在服务机用服务用户执行，按需选择一条。自定义目录可在子命令前加 `--root /绝对路径`。

```sh
cd /opt/brandcitelab
.venv/bin/python ops/desktop_release.py status
.venv/bin/python ops/desktop_release.py pause
.venv/bin/python ops/desktop_release.py resume
```

暂停立即阻止新的下载请求和应用内打开前的复核，不能收回已交给系统或手动复制的文件。需要修复时先暂停，再以更高版本发布修复内容，检查后恢复。切勿将用户资料库降级。若服务进程设置 `BCL_DESKTOP_UPDATES_PAUSED=1`，需单独解除并重启服务。CLI 显示的是当前终端可见的环境。

## 切换到重启安装

[Electron 的 macOS 自动更新](https://www.electronjs.org/docs/latest/api/auto-updater)要求应用具备 Apple 代码签名。发布人准备 Developer ID Application 证书、`GEOPULSE_MAC_IDENTITY` 证书指纹和 `APPLE_KEYCHAIN_PROFILE` 钥匙串配置后，使用下面的命令替代内部构建，明确版本号。该命令会把应用和 DMG 提交给 Apple 公证。

```sh
npm run dist:signed --prefix desktop -- --confirm-notarization "${VERSION:?请填写新版本号}" --notes "${NOTES:?请填写更新说明}"
```

通过公证和成品核验后，沿用同一发布脚本。现有内部包会下载签名版 DMG，成员需要最后一次拖入替换。此后签名版使用 ZIP，成员确认「重启安装」后才交给系统。交给系统后，即使延后主动重启，下次退出再启动时系统也可能应用更新。该通道一旦发布 Apple 签名版就拒绝回退到内部包。正式放行前应在干净 Mac 上用两个同一开发者身份签名的版本实测安装与升级。

## 核验

- 本地执行 `npm run test:updates --prefix tests`。测试在临时目录生成独立密钥和两版安装包，用编译后的 Electron 主进程、预加载、界面及本机 FastAPI 验证同版不下载、新版自动下载、暂停、重试、缓存复用与稍后提示。测试拦截最后的 Finder 调用，不替换本机应用。
- 上线后先用一台测试 Mac 安装首版，记录版本和测试项目。发布高一版，完全退出后重开，确认看到下载完成，选择「稍后」并在设置中重新打开。安装后核对版本号、项目和历史记录，再次启动应没有重复下载。
