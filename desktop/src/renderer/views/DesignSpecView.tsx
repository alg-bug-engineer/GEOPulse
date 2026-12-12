import React from 'react'

export const DesignSpecView: React.FC = () => {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[17px] font-semibold tracking-tight">GEOPulse Desktop 产品与视觉架构规范</h1>
        <p className="text-[12px] text-zinc-500 mt-0.5">
          macOS Apple Silicon 买断团队自用版桌面端架构与设计参考。
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[12px]">
        <div className="p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-2">
          <h2 className="text-[13px] font-semibold">1. 视觉与配色原则</h2>
          <ul className="space-y-1.5 text-zinc-600 dark:text-zinc-400 list-disc pl-4">
            <li>
              <strong>中性专业基底</strong>：浅色画布 <code className="font-mono">#F4F4F5</code> + 卡片{' '}
              <code className="font-mono">#FFFFFF</code> + 1px 细分割线 <code className="font-mono">#E4E4F7</code>；主操作钮使用炭黑{' '}
              <code className="font-mono">#18181B</code>。
            </li>
            <li>
              <strong>克制语义色</strong>：系统蓝 <code className="font-mono">#0969DA</code>（交互链接与趋势主线）、森林绿（推荐与在线）、琥珀色（仅提及与待加强）、砖红（品牌误判与覆盖空白）。
            </li>
            <li>
              <strong>数字对齐</strong>：所有百分比、计数、价格与时间戳强制启用 <code className="font-mono">tabular-nums</code> 与等宽字体。
            </li>
          </ul>
        </div>
        <div className="p-4 rounded-lg bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-800 space-y-2">
          <h2 className="text-[13px] font-semibold">2. 业务分层与本地引擎</h2>
          <ul className="space-y-1.5 text-zinc-600 dark:text-zinc-400 list-disc pl-4">
            <li>
              <strong>认知 → 诊断 → 行动闭环</strong>：概览看身位，来源分析看渠道与内容形态盲区，优化建议直接产出可编辑参考稿（白帽不代发），抽屉保留原文铁证与人工复核。
            </li>
            <li>
              <strong>离屏 CDP 采集</strong>：独立 <code className="font-mono">persist:</code> Partition 沙箱，关闭后台节流并拦截 2MB 原始 SSE 流，25 题自动轮换防泄漏。
            </li>
            <li>
              <strong>本地存储与密钥安全</strong>：SQLite WAL + FTS5 全文检索，商业 API Key 通过 macOS Keychain（safeStorage）加密保存。
            </li>
          </ul>
        </div>
      </div>
    </div>
  )
}
