import { SearchBridge } from './Brief'
import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import type { SearchEngine, SearchRun, ArchiveFilter } from '../../shared-types'

const api = window.geopulse
const panel =
  'rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-3 min-w-0'
const line = 'flex items-center gap-2 flex-wrap'
const btn =
  'rounded-md border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 bg-transparent disabled:opacity-40 hover:border-blue-500'
const primary =
  'rounded-md px-4 py-2 bg-zinc-900 text-white dark:bg-white dark:text-black disabled:opacity-40'
const link = 'text-blue-600 dark:text-blue-400 hover:underline text-left'
const muted = 'text-zinc-500 dark:text-zinc-400'
const names: Record<SearchEngine, string> = {
  tavily: 'Tavily',
  baidu: '百度千帆',
  volcano: '火山 · 豆包搜索',
  deepseek: 'DeepSeek',
  wiki: '中文维基百科',
  local: '已有引用',
}
const guides = {
  tavily: [
    '每月 1,000 免费积分，基础搜索每次 1 积分',
    '注册后选择 Researcher，在首页 API Keys 创建并复制 tvly- 开头的密钥。',
    'https://app.tavily.com/home',
    'https://docs.tavily.com/documentation/api-reference/endpoint/search',
  ],
  baidu: [
    '每天约 50 次免费 · 每月 1,500 次按天发放',
    '登录百度智能云，完成认证并在千帆开通百度搜索服务。在 AI 应用开发者中心创建有百度搜索权限的 API Key，请勿填入 AK 或 SK。',
    'https://console.bce.baidu.com/qianfan/tools/toolsCenter',
    'https://cloud.baidu.com/doc/qianfan-api/s/wmwbk70bv',
  ],
  volcano: [
    '每月共享 500 次免费额度',
    '登录火山引擎，在联网搜索控制台开通豆包搜索 Custom 版，选择计费方式，在 API Key 管理中新建密钥。方舟模型密钥不能通用。',
    'https://console.volcengine.com/',
    'https://docs.volcengine.com/docs/networked-search/networked-search?lang=zh',
  ],
  deepseek: [
    '付费 · 每千次成功非空请求 5 元',
    '登录开放平台，确认余额并创建 API Key。这里调用独立的网页搜索接口，需单独保存密钥。',
    'https://platform.deepseek.com/api_keys',
    'https://api-docs.deepseek.com/zh-cn/api/search/',
  ],
}
const open = (url: string) => api.app.openExternal(url)
function summary(r: SearchRun) {
  if (r.error) return '未完成'
  const rank = r.hits.find((h) => h.match === '官网')?.rank
  return (
    (rank ? '官网第 ' + rank + ' 条' : '未匹配官网') +
    ' · 其他页面含品牌 ' +
    r.hits.filter((h) => h.match === '品牌文字').length +
    ' 条'
  )
}
export function SearchView() {
  const { projects, currentProjectId, prompts, openHosted, setView, showToast } = useAppStore()
  const p = projects.find((x) => x.id === currentProjectId)
  const [term, edit] = useState(() => sessionStorage.getItem('probe:'+currentProjectId) || p?.name || '')
  useEffect(() => { sessionStorage.removeItem('probe:'+currentProjectId) }, [currentProjectId])
  const [engine, choose] = useState<SearchEngine>('local')
  const [keys, setKeys] = useState<string[]>([])
  const [pwd, setPwd] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<SearchRun[]>([])
  const [result, select] = useState<SearchRun>()
  const guide = engine === 'wiki' || engine === 'local' ? null : guides[engine]
  const ready = !guide || keys.includes(engine)
  useEffect(() => {
    let live = true
    api.search.configured().then(setKeys)
    if (p)
      api.search.recent(p.id).then((rows) => {
        if (live) {
          setHistory(rows)
          const saved=rows.find(r=>r.engine!=='local'&&r.engine!=='wiki'&&!r.error&&r.query===term)
          if(saved){select(saved);choose(saved.engine)}
          else if(rows.some(r=>r.engine==='baidu'&&!r.error))choose('baidu')
        }
      })
    return () => {
      live = false
    }
  }, [p?.id])
  if (!p) return null
  const project = p
  const blind = prompts.find(
    (x) =>
      x.enabled &&
      x.text.length <= 128 &&
      ![p.name, ...p.aliases, ...p.ownedDomains, ...p.competitors].filter(Boolean).some((t) => x.text.toLowerCase().includes(t.toLowerCase())),
  )
  async function save(value: string) {
    try {
      setKeys(await api.search.key(engine, value))
      setPwd('')
      showToast(value ? '已加密保存，请搜索一次验证' : '已清除密钥')
    } catch {
      showToast('保存失败，请先解锁系统安全存储', 'error')
    }
  }
  async function search() {
    setBusy(true)
    try {
      const r = await api.search.run(project.id, engine, term)
      select(r)
      setHistory(await api.search.recent(project.id))
    } catch {
      showToast('未完成，请检查项目与搜索词', 'error')
    } finally {
      setBusy(false)
    }
  }
  const sample = Array.from(new Set([p.name, ...p.ownedDomains.slice(0,1), p.promptGenCtx.industry, blind?.text].filter((q):q is string=>!!q?.trim()&&q.length<=128)))
  async function probe(){
    if(!confirm('将向 '+names[engine]+' 发送以下 '+sample.length+' 次查询，可能消耗额度。\n\n'+sample.join('\n')))return
    setBusy(true)
    let completed=0,hits=0
    try{
      for(const q of sample){
        edit(q)
        const r=await api.search.run(project.id,engine,q)
        select(r)
        if(r.error)break
        completed++
        if(r.hits.some(h=>h.match==='官网'))hits++
      }
      setHistory(await api.search.recent(project.id))
      showToast('完成 '+completed+'/'+sample.length+' 次，官网命中 '+hits+' 次。可导出诊断研报查看明细',completed===sample.length?'success':'warning')
    }catch{showToast('查询中断，请查看全局记录','error')}
    finally{setBusy(false)}
  }
  const prior =
    result &&
    history.find(
      (r) => r.at < result.at && r.engine === result.engine && r.query === result.query && !r.error,
    )
  return (
    <div className="space-y-4 text-xs leading-relaxed">
      <div className={line}>
        <h1 className="text-[17px] font-semibold mr-auto">顾客搜得到 {p.name} 吗？</h1>
        <button className="text-accent hover:underline" onClick={()=>openHosted('search')}>使用平台额度搜索 →</button>
        <button className={link} onClick={() => setView('brand')}>
          官网与别名 · {p.ownedDomains.join('、') || '请补充官网域名'}
        </button>
      </div>
      <div className={panel}>
        <div className={line}>
          {(Object.keys(names) as SearchEngine[]).map((k) => (
            <button
              key={k}
              disabled={busy}
              aria-pressed={k === engine}
              className={k === engine ? primary : btn}
              onClick={() => {
                choose(k)
                setPwd('')
                select(undefined)
              }}
            >
              {names[k]}
              {k === 'local' || k === 'wiki' ? ' · 免费' : ''}
            </button>
          ))}
        </div>
        {guide ? (
          <div className="space-y-2 p-3 bg-zinc-50 dark:bg-zinc-800 rounded-md">
            <div className={line}>
              <b>{guide[0]}</b>
              <span className={muted}>以服务商为准，超额可能收费</span>
              <button className={link} onClick={() => open(guide[2])}>
                {engine==='baidu'?'工具中心 · 开通百度搜索':'开通服务'} ↗
              </button>
              {engine==='baidu'&&<button className={link} onClick={()=>open('https://console.bce.baidu.com/qianfan/ais/console/apiKey')}>创建 / 管理 API Key ↗</button>}
              <button className={link} onClick={() => open(guide[3])}>
                官方文档 ↗
              </button>
            </div>
            {engine==='baidu'&&<p>每次请求最多取 10 条网页、5 条视频。百度搜索结果与豆包实际引用分开统计。</p>}
            <p>① {guide[1]} ② 粘贴并保存。③ 点击下方搜索验证权限。</p>
            <div className={line}>
              <input
                type="password"
                autoComplete="off"
                className={btn + ' flex-1'}
                placeholder={
                  ready ? '已保存 · 输入新密钥可替换' : '搜索 API Key · 加密保存在本机，各项目共用'
                }
                value={pwd}
                onChange={(e) => setPwd(e.target.value)}
              />
              <button disabled={!pwd.trim() || busy} className={btn} onClick={() => save(pwd.trim())}>
                保存密钥
              </button>
              {ready && (
                <button
                  className={link}
                  disabled={busy}
                  onClick={() => window.confirm('清除该服务所有项目共用的密钥？') && save('')}
                >
                  清除密钥
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className={muted}>
            {engine === 'local'
              ? '离线检索本项目已引用页面的标题和网址，按网址去重。顺序仅代表本地记录。'
              : '免密钥联网查询，仅覆盖中文维基百科词条标题。'}
          </p>
        )}
        <div className={line}>
          <input
            className={btn + ' flex-1 text-sm'}
            disabled={busy}
            maxLength={128}
            value={term}
            onChange={(e) => edit(e.target.value)}
            placeholder="输入顾客可能搜索的词"
          />
          <button className={primary} disabled={busy || !term.trim() || !ready || !!pwd} onClick={search}>
            {busy ? '查询中…' : engine === 'local' ? '查已有引用' : '联网搜索一次'}
          </button>
          {guide&&<button className={btn} disabled={busy||!ready||!!pwd||!sample.length} onClick={probe}>品牌可见度检测 · {sample.length} 次</button>}
        </div>
        <div className={line}>
          <button className={link} onClick={() => edit(p.name)}>
            搜品牌名
          </button>
          {p.competitors.length>0 && <select aria-label="对比搜索" className={btn} value="" onChange={e=>edit(p.name+' 对比 '+e.target.value)}>
            <option value="" disabled>搜竞品对比</option>{p.competitors.map(c=><option key={c}>{c}</option>)}
          </select>}
          {p.promptGenCtx.industry && (
            <button className={link} onClick={() => edit(p.promptGenCtx.industry)}>
              搜品类
            </button>
          )}
          {blind && (
            <button className={link} onClick={() => edit(blind.text)}>
              试试不带品牌的问题
            </button>
          )}
        </div>
        <p className={muted}>
          联网时会将搜索词发给所选服务。品牌匹配在本机完成，仅反映本次返回的标题、摘要和域名，不能证明 AI
          推荐或全网收录情况。
        </p>
      </div>
      <SearchBridge run={result} edit={q=>{edit(q);select(undefined)}}/>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_270px]">
        <section className={panel}>
          {!result ? (
            <>
              <b>建议先搜品牌，再搜需求</b>
              <p>
                先确认官网能否被找到，再用顾客的日常问法检查自然曝光。更新官网后，点右侧历史记录，再用同一服务和搜索词复查。
              </p>
            </>
          ) : (
            <>
              <b className="break-all">
                {names[result.engine]} · {result.query} · {new Date(result.at).toLocaleString()}
              </b>
              {result.error ? (
                <p className="text-rose-500">{result.error}</p>
              ) : (
                <>
                  <p className="font-semibold">
                    共 {result.hits.length} 条 · {summary(result)}
                  </p>
                  {prior && (
                    <p className={muted}>
                      上次同词查询 · {new Date(prior.at).toLocaleString()} · {summary(prior)}
                    </p>
                  )}
                  <p className={muted}>视频 {result.hits.filter(h=>h.media?.includes('视频')).length} 条 · 抖音图文 {result.hits.filter(h=>h.media==='抖音图文').length} 条（仅统计已识别类型）</p>
                  <div key={result.at} className="max-h-[48vh] overflow-y-auto divide-y dark:divide-zinc-800">
                    {result.hits.map((h) => (
                      <article className="py-3 break-words space-y-1" key={h.rank}>
                        <div className={line}>
                          <span className={h.match === '其他' ? muted : 'text-emerald-600'}>
                            {h.rank} · {h.match} {h.media&&' · '+h.media}
                          </span>
                          <button
                            className={link + ' break-all'}
                            disabled={!/^https?:\/\//i.test(h.url)}
                            onClick={() => open(h.url)}
                          >
                            {h.title}
                          </button>
                        </div>
                        <p className={muted + ' truncate'}>{h.url}</p>
                        <p>{h.snippet}</p>
                      </article>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </section>
        <aside className={panel}>
          <div className={line}>
            <b className="mr-auto">最近 20 次</b>
            <button className={link} onClick={() => setView('archive')}>
              全局记录 →
            </button>
          </div>
          <div className="max-h-[48vh] overflow-auto">
            {!history.length && '搜索后自动保存'}
            {history.map((r) => (
              <button
                className="w-full text-left py-2 border-t dark:border-zinc-800 hover:text-blue-500"
                key={r.at}
                disabled={busy}
                onClick={() => {
                  select(r)
                  choose(r.engine)
                  setPwd('')
                  edit(r.query)
                }}
              >
                <p className="truncate font-medium">
                  {names[r.engine]} · {r.query}
                </p>
                <p className={muted}>{new Date(r.at).toLocaleString()}</p>
                {summary(r)}
              </button>
            ))}
          </div>
        </aside>
      </div>
    </div>
  )
}

const labels: Record<string, string> = {
  eval_answer: '回答分析',
  action_advice: 'AI 行动建议',
  draft_plan: '素材分析与提纲',
  draft_gen: '正文写作',
  draft_review: '编辑审稿',
  prompt_matrix: '生成问题',
  connectivity_test: '连通测试',
  models: '模型列表',
}
export function ArchiveView() {
  const { projects, showToast } = useAppStore()
  const [filter, set] = useState<ArchiveFilter>({})
  const [data, update] = useState<Awaited<ReturnType<typeof api.archive.list>>>({
    rows: [],
    providers: [],
    kinds: [],
    total: 0,
  })
  const [part,tab]=useState('all')
  const [detail, view] = useState('')
  const page = filter.page || 1
  const fail = () => showToast('记录操作未完成，请检查本地文件和磁盘空间', 'error')
  useEffect(() => {
    let live = true
    api.archive
      .list(filter)
      .then((d) => {
        if (live) update(d)
      })
      .catch(fail)
    return () => {
      live = false
    }
  }, [filter])
  function change(f: ArchiveFilter) {
    set({ ...filter, ...f, page: 1 })
  }
  async function download() {
    if (!confirm('导出所有符合筛选条件的输入和输出，可能包含客户信息。请妥善保管文件。')) return
    try {
      const n = await api.archive.export(filter)
      if (n !== null) showToast('已导出 ' + n + ' 条记录')
    } catch {
      fail()
    }
  }
  return (
    <div className="desk12 space-y-4 text-xs">
      <div className={line}>
        <h1 className="text-[17px] font-semibold mr-auto">全局记录</h1>
        <button className={btn} onClick={() => set({ ...filter })}>
          刷新
        </button>
        <button className={primary} disabled={!data.total} onClick={download}>
          导出筛选结果 · JSONL
        </button>
      </div>
      <p className={muted}>
        本机保存采集、模型和搜索的输入输出。一次任务可能包含多个请求。历史问答仅含原有数据。导出前请检查个人信息。
      </p>
      <div className="ledger12">
        <div className="tools12"><strong>请求记录</strong><span className="mr-auto">{data.total.toLocaleString()} 条</span>
          <select
            className={btn}
            value={filter.project || ''}
            onChange={(e) => change({ project: e.target.value })}
          >
            <option value="">所有项目</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            className={btn}
            value={filter.provider || ''}
            onChange={(e) => change({ provider: e.target.value })}
          >
            <option value="">所有平台</option>
            {data.providers.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select
            className={btn}
            value={filter.kind || ''}
            onChange={(e) => change({ kind: e.target.value })}
          >
            <option value="">全部类型</option>
            {data.kinds.map((x) => (
              <option key={x} value={x}>
                {labels[x] || x}
              </option>
            ))}
          </select>
          <input
            type="date"
            className={btn}
            value={filter.day || ''}
            onChange={(e) => change({ day: e.target.value })}
          />
          <button className={link} onClick={() => set({})}>
            重置
          </button>
        </div>
        <div className="scroll12">
          <table className="log12 w-full text-left whitespace-nowrap">
            <thead className="sticky top-0 bg-white dark:bg-zinc-900">
              <tr>
                {['平台 / 请求类型', '项目', '时间', '状态', '耗时', '压缩后', '详情'].map((x) => (
                  <th className="p-2" key={x}>
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-t dark:border-zinc-800">
                  <td><div className="provider12"><i>{r.provider.slice(0,1).toUpperCase()}</i><div><b>{r.provider}</b><small>{labels[r.kind]||r.kind}</small></div></div></td>
                  <td title={r.brand} className="truncate max-w-44">{r.brand||'全局'}</td>
                  <td>{new Date(r.started).toLocaleTimeString('zh-CN')}<small>{new Date(r.started).toLocaleDateString('zh-CN')}</small></td>
                  <td><span className="tag12" data-tone={/^(HTTP 2|成功|success)/i.test(r.status)?'green':/失败|异常|超时|HTTP [45]|failed|timeout/i.test(r.status)?'red':''}>{r.status}</span></td>
                  <td><div className="speed12">{r.elapsed==null?'—':r.elapsed<1000?r.elapsed+' ms':(r.elapsed/1000).toFixed(2)+' s'}<div><i style={{width:Math.min(100,100*(r.elapsed||0)/Math.max(1,...data.rows.map(x=>x.elapsed)))+'%'}}/></div></div></td>
                  <td>{(r.bytes/1024).toFixed(1)} KB</td>
                  <td>
                    <button
                      className={link}
                      onClick={() =>
                        api.archive
                          .detail(r.id)
                          .then((d) => {tab('all');view(JSON.stringify(d, null, 2))})
                          .catch(fail)
                      }
                    >
                      输入输出 ›
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.total && <p className="p-6 text-center">没有符合条件的记录</p>}
        </div>
        <div className={line}>
          <span className="mr-auto">共 {data.total} 条</span>
          <button className={btn} disabled={page === 1} onClick={() => set({ ...filter, page: page - 1 })}>
            上一页
          </button>
          {page} / {Math.max(1, Math.ceil(data.total / 20))}
          <button
            className={btn}
            disabled={page * 20 >= data.total}
            onClick={() => set({ ...filter, page: page + 1 })}
          >
            下一页
          </button>
        </div>
      </div>
      {detail && (
        <div className="fixed inset-0 bg-black/40 z-50 flex justify-end" onClick={() => view('')}>
          <section className={panel + ' w-[min(900px,90vw)] flex flex-col'} onClick={(e) => e.stopPropagation()}>
            <div className={line}>
              <b className="mr-auto">记录详情</b>
              <button
                className={link}
                onClick={() =>
                  navigator.clipboard
                    .writeText(detail)
                    .then(() => showToast('已复制'))
                    .catch(fail)
                }
              >
                复制全文
              </button>
              <button className={btn} onClick={() => view('')}>
                关闭
              </button>
            </div>
            <div className="segment12">{[['all','完整记录'],['input','输入'],['output','输出']].map(([k,l])=><button key={k} aria-pressed={part===k} onClick={()=>tab(k)}>{l}</button>)}</div>
            <pre className="overflow-auto select-text whitespace-pre-wrap break-all leading-relaxed bg-zinc-100 dark:bg-zinc-950 p-4 rounded-lg">
              {part==='all'?detail:JSON.stringify(JSON.parse(detail)?.[part]??'暂无数据',null,2)}
            </pre>
          </section>
        </div>
      )}
    </div>
  )
}
