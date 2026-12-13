import React, { useEffect, useRef, useState } from 'react'

export function useTablePage<T>(rows: T[], scope: string) {
  const [size, setSize] = useState(10)
  const [selected, setSelected] = useState(1)
  const scroll = useRef<HTMLDivElement>(null)
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const page = Math.min(selected, pages)
  const start = (page - 1) * size
  useEffect(() => setSelected(1), [scope, size])
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [page, scope, size])
  return {
    rows: rows.slice(start, start + size),
    scroll,
    footer: rows.length > 0 && (
      <div className="flex flex-wrap items-center justify-end gap-3 py-2 text-xs">
        <span className="mr-auto text-zinc-500">{start + 1}–{Math.min(start + size, rows.length)} / 共 {rows.length} 条</span>
        <select aria-label="每页条数" value={size} onChange={e => setSize(Number(e.target.value))}>
          {[10, 20, 50].map(n => <option value={n} key={n}>每页 {n} 条</option>)}
        </select>
        <button className="rounded border border-zinc-300 px-2 py-1 disabled:opacity-40" disabled={page === 1} onClick={() => setSelected(page - 1)}>上一页</button>
        <span aria-live="polite">{page} / {pages}</span>
        <button className="rounded border border-zinc-300 px-2 py-1 disabled:opacity-40" disabled={page === pages} onClick={() => setSelected(page + 1)}>下一页</button>
      </div>
    )
  }
}
