import React from 'react'
import type { Conversation } from '../../shared-types'

export const StatusBadge: React.FC<{
  conv: Pick<Conversation, 'status' | 'errorCode' | 'misidentified' | 'recommended' | 'mentioned' | 'recommendRank'>
}> = ({ conv }) => {
  if (conv.status !== 'success') {
    return (
      <span className="px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 text-[10.5px] font-medium">
        {conv.status === 'timeout' ? '采集超时' : '采集失败'}
        {conv.errorCode === 'INCOMPLETE_ANSWER' ? ' · 未收到最终回答' : conv.errorCode ? ` · ${conv.errorCode}` : ''}
      </span>
    )
  }
  if (conv.misidentified) {
    return (
      <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10.5px] font-medium">
        品牌误判
      </span>
    )
  }
  if (conv.recommended) {
    return (
      <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10.5px] font-medium">
        已推荐{conv.recommendRank ? ' · #'+conv.recommendRank : ''}
      </span>
    )
  }
  if (conv.mentioned) {
    return (
      <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10.5px] font-medium">
        仅提及
      </span>
    )
  }
  return (
    <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-700 text-[10.5px] font-medium">
      未提及
    </span>
  )
}

export const GapBadge: React.FC<{ level: string }> = ({ level }) => {
  if (level === '覆盖空白') {
    return (
      <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[10.5px] font-medium">
        覆盖空白
      </span>
    )
  }
  if (level === '待加强' || level === '覆盖不足' || level === '待扩充') {
    return (
      <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10.5px] font-medium">
        {level}
      </span>
    )
  }
  if (level === '优势渠道') {
    return (
      <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10.5px] font-medium">
        优势渠道
      </span>
    )
  }
  return (
    <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 text-[10.5px] font-medium">
      {level}
    </span>
  )
}
