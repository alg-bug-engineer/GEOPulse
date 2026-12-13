import React from 'react'
import {DraftPreview} from './Manuscript'
import {CopyReview} from './CopyReview'
import {cleanExcerpt} from './manuscript-text.mjs'
import type {Revision,DraftKey} from '../../shared-types'
import {useAppStore} from '../store/useAppStore'
import {publication} from '../../../../shared/metrics/draft-sources.js'
import {countCopy} from '../../../../shared/metrics/copy-quality.js'

type Extracts={notes:string;comparison:string}
type HistoryProps={
  work:string;tab:string;current:string;epoch:number;busy:boolean
  reuse:(extracts:Extracts)=>void
}

// Never apply today's selected sources, style or word target to an older draft.
function snapshot(raw:string){
  let data:Record<string,unknown>={}
  let legacy=''
  if(raw){
    try{
      const parsed=JSON.parse(raw)
      if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))data=parsed
      else if(typeof parsed==='string')legacy=parsed
    }catch{legacy=raw}
  }
  const value=(key:string)=>typeof data[key]==='string'?data[key].trim():''
  const list=(key:string)=>Array.isArray(data[key])?[...new Set(data[key].filter((s):s is string=>typeof s==='string'&&!!s.trim()))]:[]
  const target=(key:string)=>Number.isSafeInteger(data[key])&&Number(data[key])>0?Number(data[key]):0
  const notes=value('摘录'),comparison=value('竞品资料')
  return {
    titles:new Map((Array.isArray(data.参考资料)?data.参考资料:[]).filter(item=>
      typeof item?.url==='string'&&typeof item?.title==='string').map(item=>[item.url,item.title] as [string,string])),
    legacy,value,notes,comparison,outline:value('提纲'),answers:list('相关回答'),
    review:{
      style:value('文体'),figure:value('配图'),min:target('目标下限'),max:target('目标上限'),
      facts:[value('本篇主推'),notes,comparison].filter(Boolean).join('\n'),
      urls:list('参考链接').filter(url=>/^https?:\/\//i.test(url))
    }
  }
}

function VersionMaterials({basis,busy,reuse}:{basis:ReturnType<typeof snapshot>;busy:boolean;reuse:HistoryProps['reuse']}){
  const open=useAppStore(s=>s.openConvDrawer)
  const {value,outline,notes,comparison,answers,review:{urls,style}}=basis
  const keys=['主题','渠道','标题','读者','本篇主推','配图','写作要求','原题','摘录','竞品资料'].filter(key=>value(key))
  const meta=[style,value('规范版本')&&'规范 v'+value('规范版本'),value('篇幅'),[value('服务商'),value('模型')].filter(Boolean).join(' / '),urls.length?urls.length+' 篇参考':'',answers.length?answers.length+' 条回答':''].filter(Boolean)
  if(basis.legacy)return <details><summary>版本备注</summary><div className="whitespace-pre-wrap break-words">{basis.legacy}</div></details>
  return <>
    {outline&&<details><summary>查看本版提纲</summary>
      <div className="max-h-52 overflow-auto whitespace-pre-wrap break-words py-2">{cleanExcerpt(outline)}</div>
    </details>}
    {(keys.length>0||meta.length>0)&&<details>
      <summary>写作设置与素材 <span className="text-zinc-500">{meta.join(' · ')}</span></summary>
      <div className="grid gap-2 max-h-64 overflow-auto pt-2">
        {value('写作规范')&&<details><summary className="cursor-pointer">查看生成时的规范</summary>
          <div className="max-h-64 overflow-auto whitespace-pre-wrap leading-5 pt-2">{value('写作规范')}</div></details>}
        {keys.map(key=><div className="signal21 whitespace-pre-wrap" key={key}><b>{key}</b><div>{value(key)}</div></div>)}
        {(notes||comparison)&&<button type="button" className="text-left underline" disabled={busy} onClick={()=>reuse({notes,comparison})}>复用此版摘录与竞品资料</button>}
        {urls.map(url=><button type="button" key={url} title={url} className="truncate text-left underline" onClick={()=>window.geopulse.app.openExternal(url)}>{value('重点参考')===url?'范文 · ':''}{basis.titles.get(url)||url} ↗</button>)}
        {!!answers.length&&<div className="flex gap-2 flex-wrap">相关回答 {answers.map((id,i)=><button type="button" key={id} className="underline" onClick={()=>open(id)}>第 {i+1} 条</button>)}</div>}
      </div>
    </details>}
  </>
}

function Comparison({left,label,right,internal}:{left:string;label:string;right:string;internal:boolean}){
  const lines=(text:string):string[]=>cleanExcerpt(internal?text:publication(text).text).split('\n').map((s:string)=>s.trim()).filter(Boolean)
  const pair=[lines(left),lines(right)]
  return <div className="grid grid-cols-2 gap-3 mt-2">
    {[left,right].map((text,i)=>{
      const remaining=new Map<string,number>()
      for(const line of pair[1-i])remaining.set(line,(remaining.get(line)||0)+1)
      return <div className="min-w-0" key={i}>
        <b>{i?'所选版本':label} · 正文 {countCopy(text)} 字</b>
        <div className="max-h-64 overflow-auto break-words">{pair[i].map((line,j)=>{
          const matches=remaining.get(line)||0
          if(matches)remaining.set(line,matches-1)
          return <p className={matches?'':'bg-amber-100 dark:bg-amber-950'} key={j}>{line}</p>
        })}</div>
      </div>
    })}
  </div>
}

// The transaction may archive a previously unversioned original in between.
function beforeReview(rows:Revision[],chosen:Revision){
  if(!chosen.basis||!/^(?:AI 审稿|部分审稿|AI 初稿)/.test(chosen.label))return
  const index=rows.indexOf(chosen)+1
  const previous=rows[index]?.label==='原稿'?rows[index+1]:rows[index]
  if(previous?.basis===chosen.basis&&previous.label.startsWith('审稿前')&&previous.body!==chosen.body)return previous
}

export function History({work,tab,current,epoch,busy,reuse}:HistoryProps){
  const {showToast,refreshProjectData,currentProjectId,projects}=useAppStore()
  const brand=projects.find(p=>p.id===currentProjectId)?.name||''
  const field=({article:'draftArticle',brief:'draftBrief',faq:'draftFaq',douyin:'draftDouyin'} as Record<string,DraftKey>)[tab]
  const [list,set]=React.useState<Revision[]>([])
  const [id,pick]=React.useState(0)
  const [open,expand]=React.useState(false)
  const [saving,setSaving]=React.useState(false)
  const [diff,toggleDiff]=React.useState<'current'|'before'|null>(null)
  React.useEffect(()=>{
    let live=true
    window.geopulse.studio.history(work,field).then(rows=>{
      if(!live)return
      set(rows)
      pick(0)
      toggleDiff(null)
      if(rows[0]&&rows[0].body!==current&&epoch)expand(true)
    }).catch(()=>{if(live)showToast('无法加载稿件历史','error')})
    return ()=>{live=false}
  },[work,field,current,epoch])
  const v=list.find(x=>x.id===id)||list[0]
  if(!v)return null
  const same=v.body===current
  const basis=snapshot(v.basis)
  const before=beforeReview(list,v)
  const source=diff==='before'?before?.body:diff==='current'&&!same?current:undefined
  async function adopt(){
    setSaving(true)
    try{
      const result=await window.geopulse.studio.restore(work,field,v.id)
      if(result===null)throw Error('版本不可用')
      await refreshProjectData(currentProjectId)
      expand(false)
      showToast('已采用所选版本，原稿可在历史中恢复','success')
    }catch{showToast('采用失败，请刷新后核对当前版本','error')}
    finally{setSaving(false)}
  }
  return <div className="history19">
    <button type="button" className="font-semibold" aria-expanded={open} onClick={()=>expand(!open)}>版本历史 · {list.length}　{open?'收起':'对比与恢复'}</button>
    {list[0].body!==current&&<span>　最新版本尚未采用</span>}
    {open&&<>
      <div className="flex flex-wrap gap-3 mt-3 items-center">
        <select aria-label="稿件版本" className="p-1 bg-transparent border rounded max-w-full" disabled={saving} value={v.id} onChange={e=>{pick(+e.target.value);toggleDiff(null)}}>
          {list.map(r=><option key={r.id} value={r.id}>#{r.id} · {r.label} · {new Date(r.created).toLocaleString()} {r.body===current?'（与当前稿相同）':''}</option>)}
        </select>
        {!same&&<button type="button" aria-pressed={diff==='current'} onClick={()=>toggleDiff(diff==='current'?null:'current')}>{diff==='current'?'返回排版预览':'与当前稿逐段对比'}</button>}
        {before&&<button type="button" aria-pressed={diff==='before'} onClick={()=>toggleDiff(diff==='before'?null:'before')}>{diff==='before'?'返回排版预览':'对比审稿前后'}</button>}
        <button type="button" disabled={busy||same||saving} className="bg-zinc-900 text-white rounded px-3 py-1 disabled:opacity-40" onClick={adopt}>{same?'当前稿':'采用此版'}</button>
      </div>
      <VersionMaterials key={v.id} basis={basis} busy={busy||saving} reuse={reuse}/>
      {field!=='draftBrief'?<CopyReview label={"版本 #"+v.id} key={v.id} text={v.body} brand={brand} format={tab} {...basis.review}/>:<div>正文 {countCopy(v.body)} 字</div>}
      {source===undefined?<div className="mt-3 max-h-[52vh] overflow-y-auto p-2"><DraftPreview text={v.body}/></div>:
        <Comparison left={source} label={diff==='before'?'审稿前':'当前稿'} right={v.body} internal={field==='draftBrief'}/>}
    </>}
  </div>
}
