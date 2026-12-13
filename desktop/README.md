# GEOPulse Desktop（macOS Apple Silicon 买断生产版）

基于 Electron 45 + Vite + React 19 + TypeScript + Tailwind CSS v4 + better-sqlite3（WAL + FTS5 trigram）构建的本地优先（Local-First）AI 搜索品牌监测与优化工作台。

- **目标平台**：`macOS Apple Silicon (darwin-arm64)`
- **运行模式**：纯本地生产交付（零演示种子数据、零云端绑定、零虚拟余额消耗）；内部团队小范围使用，未启用 Apple 公证与代码签名。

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

1. **纯净冷启动引导（Onboarding）**：首次打开时本机 SQLite 资产库为空（`0` 项目、`0` 账号、`0` 对话），可直接新建监测项目或导入已有项目 JSON 包。
2. **商业大模型 API Key 配置**：在「AI 模型配置」接入 DeepSeek / 通义 / 智谱 / Kimi / OpenAI / Anthropic 兼容 / 自定义 Base URL 模型；API Key 通过 Electron `safeStorage`（macOS Keychain）加密落盘，并在面板真实记录每次调用的 `llm_usage_logs` Token 与耗时。未配置 Key 时也可运行本地规则四维判读。
3. **双通道采集与适配器规则热更新**：通过 CDP 与 `window.fetch` 双通道捕获 AI 回答、思考链与联网引用信源；当平台前端改版时，可在「系统与数据」直接导入更新后的适配器规则 JSON 无需重编译客户端。

---

## 本地开发与测试

```bash
cd desktop
npm install
npm test        # 运行 shared 单测（node --test）及 VaultDatabase/FTS5 测试（Electron Node ABI）
npm run typecheck
npm run dev     # 启动 Electron 热更新开发窗口
```

## 无签名打包（macOS arm64）

```bash
cd desktop
npm run build
npm run dist    # 输出 release/GEOPulse-1.0.0-arm64.dmg 与 GEOPulse-1.0.0-arm64.zip
```

### 团队成员首次安装提示（无签名版本）

由于团队内部自用版未配置 Apple 开发者签名与公证，首次把 `GEOPulse Desktop.app` 拖入「应用程序」打开时，macOS Gatekeeper 可能提示“无法验证开发者”或“文件已损坏”。在终端执行以下命令清除隔离属性即可正常打开：

```bash
xattr -cr "/Applications/GEOPulse Desktop.app"
```
