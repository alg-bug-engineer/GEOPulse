import type { Project, SearchEngine, SearchHit } from '../shared-types'

export const endpoints = {
  tavily: 'https://api.tavily.com/search',
  deepseek: 'https://api.deepseek.com/v1/tools/search',
  baidu: 'https://qianfan.baidubce.com/v2/ai_search/web_search',
  volcano: 'https://open.feedcoopapi.com/search_api/web_search',
}

export function searchPayload(engine: keyof typeof endpoints, query: string) {
  switch (engine) {
    case 'tavily':
      return { query, search_depth: 'basic', max_results: 10, include_answer: false }
    case 'deepseek':
      return { query, count: 10, need_content: false }
    case 'baidu':
      return {
        messages: [{ role: 'user', content: query }],
        search_source: 'baidu_search_v2',
        edition: 'standard',
        resource_type_filter: [{ type: 'web', top_k: 10 }, { type: 'video', top_k: 5 }],
      }
    case 'volcano':
      return {
        Query: query,
        SearchType: 'web',
        Count: 10,
        Filter: { NeedContent: false, NeedUrl: true },
        QueryControl: { QueryRewrite: false },
      }
  }
}

function hostname(value: string) {
  try {
    return new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value).hostname
      .replace(/^www\./, '')
      .replace(/\.$/, '')
  } catch {
    return ''
  }
}

export function parseHits(engine: SearchEngine, data: any, project: Project): SearchHit[] {
  if (!data || data.error || data.error_code || data.ResponseMetadata?.Error)
    throw Error('服务商拒绝请求，请检查密钥、接口权限和剩余额度')
  const rows =
    engine === 'baidu'
      ? data.references
      : engine === 'volcano'
        ? data.Result?.WebResults
        : engine === 'wiki'
          ? data[1]?.map((title: string, i: number) => ({ title, url: data[3]?.[i], snippet: data[2]?.[i] }))
          : data.results
  if (!Array.isArray(rows)) throw Error('服务商未返回标准结果，请在全局记录中查看响应')
  const domains = project.ownedDomains.map((d) => hostname(d.trim())).filter(Boolean)
  const terms = [project.name, ...project.aliases].map((t) => t.trim().toLowerCase()).filter(Boolean)
  return rows.map((item, i) => {
    const url = String(item.url || item.Url || item.URL || item.Link || '')
    const title = String(item.title || item.Title || url)
    const snippet = String(item.snippet || item.Snippet || item.Summary || item.summary || item.content || '')
    const host = hostname(url)
    const owned = domains.some((d) => host === d || host.endsWith('.' + d))
    const text = (title + ' ' + snippet).toLowerCase()
    const named = terms.some((t) => {
      const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return new RegExp(
        (/^[a-z0-9]/.test(t) ? '(?<![a-z0-9])' : '') + escaped + (/[a-z0-9]$/.test(t) ? '(?![a-z0-9])' : ''),
      ).test(text)
    })
    const media = resultMedia(url,item.type)
    return { rank: i + 1, title, url, snippet, media, match: owned ? '官网' : named ? '品牌文字' : '其他' }
  })
}

export function resultMedia(url:string,type?:string){
 const host=hostname(url)
    const douyin = host==='douyin.com'||host.endsWith('.douyin.com')||host.endsWith('.iesdouyin.com')
    const media = douyin ? (/\/note\//.test(url)?'抖音图文': /\/video\//.test(url)||type==='video'?'抖音视频':'抖音链接') : type==='video'?'视频':undefined
 return media
}
