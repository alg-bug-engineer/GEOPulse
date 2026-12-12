# GEOPulse Desktop（macOS Apple Silicon 团队自用版）

基于 Electron + Vite + React 19 + TypeScript + Tailwind CSS v4 + better-sqlite3（FTS5）构建的本地优先 AI 搜索品牌监测与优化工作台。

- **当前目标平台**：`macOS Apple Silicon (darwin-arm64)`
- **运行模式**：Local-First 本地优先（SQLite 资产库 + Keychain 密钥加密 + 离屏多账号 CDP 采集），小范围团队自用，暂未启用 Apple 公证与代码签名。

---

## 目录结构

```text
../shared/                # 共享纯 JS 核心逻辑（豆包 SSE 解析、URL 清洗、渠道分类、四维打标、差距聚合）
src/
  main/
    db/                   # SQLite + FTS5 Schema、迁移、示例种子数据与快照备份
    capture/              # 离屏 Partition 沙箱 + 原生 CDP SSE 拦截 + 验证码前台接管
    llm/                  # 双轨模型路由（内置额度 / safeStorage 加密自有商业 API Key）
    license/              # macOS IOPlatformUUID 硬件指纹绑定与本地授权校验
    export/               # 离线单文件白标 HTML 报告与 CSV 导出器
    ipc/                  # 10 个命名空间 IPC 处理器
  preload/                # contextBridge 安全白名单暴露 window.geopulse
  renderer/               # React + Zustand + Tailwind v4 工作台（9 大视图 + 抽屉 + ⌘K 检索）
```

---

## 本地开发与验证

```bash
cd desktop
npm install
npm test        # 运行 shared 核心模块单元测试
npm run typecheck
npm run dev     # 启动 Electron 热更新开发窗口
```

## 无签名打包（macOS arm64）

```bash
cd desktop
npm run build
npm run dist    # 输出 release/GEOPulse-1.0.0-arm64.dmg 与 .zip
```

### 团队成员首次安装提示（无签名版本）

由于小范围自用版未配置 Apple 开发者签名与公证，首次把 `GEOPulse Desktop.app` 拖入「应用程序」打开时，macOS Gatekeeper 可能提示“无法验证开发者”或“文件已损坏”。在终端执行以下命令清除隔离属性即可正常打开：

```bash
xattr -cr "/Applications/GEOPulse Desktop.app"
```
