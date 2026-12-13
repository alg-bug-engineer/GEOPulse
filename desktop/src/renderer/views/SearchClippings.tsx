import { useEffect, useMemo, useState } from 'react'
import { pageKey } from '../../../../shared/metrics/coverage.js'
import type { SearchRun } from '../../shared-types'

type Props = {
  projectId: string
  topic: string
  urls: string[]
  value: string
  onChange: (text: string) => void
}

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const generic = /^(?:ai|工具|平台|产品|推荐|软件|对比|服务|品牌|哪个好|选择|比较|如何|怎么|哪些|什么|评测|实测|国内|海外|\d+)$/
const tidy = (text: string) => text.replace(/<\/?(?:em|b|strong)>/gi, '').replace(/\s+/g, ' ').trim()

function relatedClips(runs: SearchRun[], topic: string, urls: string[]) {
  const selected = new Set(urls.map(pageKey))
  const words = [...new Set(Array.from(segmenter.segment(topic.toLowerCase()), x => x.segment)
    .filter(t => t.length >= 2 && /\p{L}/u.test(t)))]
  const terms = words.filter(t => !generic.test(t))
  const clips = new Map<string, { title: string; url: string; snippet: string; source: string; exact: boolean }>()
  for (const run of runs) {
    if (run.error || run.engine === 'local') continue
    for (const hit of run.hits) {
      const key = pageKey(hit.url)
      const excerpt = tidy(hit.snippet)
      if (!key || clips.has(key) || !excerpt) continue
      const exact = selected.has(key)
      const title = tidy(hit.title) || new URL(hit.url).hostname
      if (!exact) {
        const heading = title.toLowerCase()
        const text = heading + ' ' + excerpt.toLowerCase()
        const matches = terms.filter(t => text.includes(t))
        const distinctive = terms.length === 1 && (terms[0].length >= 4 ||
          words.some(t => generic.test(t) && heading.includes(t)))
        if (!matches.some(t => heading.includes(t)) || matches.length < (distinctive ? 1 : Math.max(2, Math.ceil(terms.length * 0.6)))) continue
      }
      const snippet = excerpt.length > 360 ? excerpt.slice(0, 360) + '…' : excerpt
      const source = '搜索摘要 · ' + run.engine + ' · ' + run.at.slice(0, 10)
      clips.set(key, { title, url: hit.url, snippet, source, exact })
    }
  }
  return [...clips.values()].sort((a, b) => Number(b.exact) - Number(a.exact)).slice(0, 8)
}

export function SearchClippings({ projectId, topic, urls, value, onChange }: Props) {
  const [history, setHistory] = useState<{ id: string; runs: SearchRun[] }>()
  useEffect(() => {
    let live = true
    setHistory(undefined)
    if (projectId) window.geopulse.search.recent(projectId)
      .then(runs => { if (live) setHistory({ id: projectId, runs }) })
      .catch(() => { if (live) setHistory(undefined) })
    return () => { live = false }
  }, [projectId])
  const clips = useMemo(() => history?.id === projectId ? relatedClips(history.runs, topic, urls) : [],
    [projectId, history, topic, urls])
  if (!clips.length) return null
  return <details className="my-2 text-xs">
    <summary className="cursor-pointer font-medium">搜索可见度 · {clips.length} 条相关摘要可摘录</summary>
    <div className="max-h-52 overflow-auto divide-y divide-zinc-200 dark:divide-zinc-700">
      {clips.map(({ title, url, snippet, source, exact }) => {
        const added = value.includes(url + '\n')
        const next = [value.trimEnd(), source + '《' + title + '》\n' + url + '\n' + snippet].filter(Boolean).join('\n\n')
        const full = next.length > 10000
        return <div key={url} className="py-2 space-y-1">
          <div className="flex items-center gap-2">
            <button type="button" className="truncate text-left hover:underline" title={url}
              onClick={() => window.geopulse.app.openExternal(url)}>{title} ↗</button>
            <button type="button" className="ml-auto shrink-0 underline disabled:no-underline disabled:opacity-60"
              disabled={added || full} onClick={() => onChange(next)}>
              {added ? '已摘录' : full ? '摘录空间不足' : '加入摘录'}
            </button>
          </div>
          <div className="text-zinc-500">{exact ? '已选网页' : '主题相关'} · {source}</div>
          <div className="leading-5 break-words">{snippet}</div>
        </div>
      })}
    </div>
  </details>
}
