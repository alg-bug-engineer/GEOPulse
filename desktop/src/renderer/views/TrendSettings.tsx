import React from 'react'

export function TrendSettings() {
  return <section className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-4 text-xs space-y-2">
    <label className="flex items-center gap-2">
      <input type="checkbox" defaultChecked={localStorage.getItem('questionGuides') === 'on'}
        onChange={e => localStorage.setItem('questionGuides', e.target.checked ? 'on' : 'off')} />
      启用官网免费行业指南 · 在本机匹配餐饮、上门服务、软件、培训、摄影、家具家电的常见顾虑
    </label>
    <p className="text-zinc-500">题库优先展示本项目的品牌、行业和竞品选题。选中后才用于出题。</p>
  </section>
}
