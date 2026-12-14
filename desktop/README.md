# BrandCiteLab Desktop（macOS Apple Silicon 团队版）

[官网下载中心](https://brandcitelab.com/downloads)提供 Chrome 插件和 Apple 芯片 Mac 安装包，无需登录。Windows 桌面版尚未开放。

桌面项目默认保存在本机。受邀账号可绑定 BrandCiteLab，项目同步和托管任务分别授权。云端权益跟随账号，按免费版或 Pro 套餐管理。订阅、限期卡与增购额度以结账页实际开放的商品为准。安装桌面版不会自动开通 Pro，购买 Pro 也不等于获得桌面云功能邀请。

[1.5.9 团队版核验](../evaluations/2026-12-14/desktop-1.5.9-production.md) · [剩余验收](../PROGRESS_DESKTOP_V1.5.csv)。历史 Pilot 需手动安装团队版。

基于 Electron 45 + Vite + React 19 + TypeScript + Tailwind CSS v4 + better-sqlite3（WAL + FTS5 trigram）构建的本地优先（Local-First）AI 搜索品牌监测与优化工作台。

- **目标平台**：`macOS Apple Silicon (darwin-arm64)`
- **运行模式**　项目和资料库保存在本机。团队包每次启动会检查应用更新，无需登录云账号。云空间、托管及采集规则各自独立。
- **团队分发**　见[团队版首装、更新与撤回](TEAM_UPDATES.md)。只有内置团队更新公钥的版本会检查整包更新。团队构建还会核对独立的采集规则公钥。可用 `bash server/ops/publish_desktop.sh --probe` 从仓库根目录匿名检查线上更新路由，预期返回 401。

---

## 目录结构

```text
../shared/                # 共享纯 JS 核心逻辑（豆包 SSE 解析、URL 清洗、渠道分类、四维判读、差距聚合）
src/
  main/
    db/                   # SQLite WAL + FTS5 Schema、自动迁移、LLM 调用日志与完整项目备份包导入导出
    capture/              # 离屏 Electron Partition 沙箱 + CDP/fetch 双通道 SSE 拦截 + 验证码前台接管
    llm/                  # Commercial OpenAI-compatible 路由（safeStorage 钥匙串加密 + Token 计量）
    system/               # macOS IOPlatformUUID 硬件指纹、白标默认配置与自定义适配器规则热更新
    export/               # 离线可筛选白标 HTML 报告（含多轮真实趋势 SVG）与 CSV 导出器
    ipc/                  # 全量 IPC 处理器
  preload/                # contextBridge 安全白名单暴露 window.geopulse
  renderer/               # React 19 + Zustand + Tailwind v4 工作台（冷启动引导、9 大视图、抽屉、⌘K 检索）
```

---

## 首次启动与核心能力

1. **巡检与交付**：为项目预约巡检，按批次补采缺项，复核回答后本地导出。受邀账号可在「云空间与报告」选择同步范围，核对报告版本后分享或撤销。
2. **纯净冷启动引导（Onboarding）**：首次打开时本机 SQLite 资产库为空（`0` 项目、`0` 账号、`0` 对话），可直接新建监测项目或导入已有项目 JSON 包。
3. **商业大模型 API Key 配置**：在「AI 模型配置」接入 DeepSeek / 通义 / 智谱 / Kimi / OpenAI / Anthropic 兼容 / 自定义 Base URL 模型；API Key 通过 Electron `safeStorage`（macOS Keychain）加密落盘，并在面板真实记录每次调用的 `llm_usage_logs` Token 与耗时。未配置 Key 时也可运行本地规则四维判读。
4. **双通道采集与适配器规则热更新**：通过 CDP 与 `window.fetch` 双通道捕获 AI 回答、思考链与联网引用信源；当平台前端改版时，可在「系统与数据」直接导入更新后的适配器规则 JSON 无需重编译客户端。

---

## 本地开发与测试

```bash
cd desktop
npm install
npm test        # 运行 shared 单测（node --test）及 VaultDatabase/FTS5 测试（Electron Node ABI）
npm run typecheck
npm run dev     # 启动 Electron 热更新开发窗口
```

## 本地构建（macOS arm64）

```bash
cd desktop
npm run build
npm run dist    # 输出 release/BrandCiteLab-1.0.0-arm64.dmg 与 BrandCiteLab-1.0.0-arm64.zip
```

`npm run dist` 用于本地核验，没有更新通道。给团队分发时请用 [team:build](TEAM_UPDATES.md)。内部包没有 Apple 开发者签名和公证，若系统阻止安装，请使用已签名和公证的构建。
