import React from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {diagramText, poster} from './diagram'
import {publication} from '../../../../shared/metrics/draft-sources.js'
import {plainManuscript, publicationMarkdown, publicationTypography} from './manuscript-text.mjs'
import {useAppStore} from '../store/useAppStore'

const style=`.paper16{margin:auto;max-width:780px;font:15px/1.85 system-ui;overflow-wrap:anywhere}
.paper16 h1{font-size:24px;line-height:1.4;font-weight:700}
.paper16 h2,.paper16 h3{font-weight:650;margin:1.35em 0 .45em;font-size:18px;line-height:1.55}
.paper16 h3{font-size:16px}.paper16 strong{font-weight:650}
.paper16 p,.paper16 ul,.paper16 ol,.paper16 table{margin:12px 0}
.paper16 ul{list-style:disc;padding-left:22px}.paper16 ol{list-style:decimal;padding-left:22px}
.paper16 table{width:100%;border-collapse:collapse;font-size:14px;line-height:1.65}
.paper16 td,.paper16 th{padding:9px;border:1px solid #aaa6;text-align:left;vertical-align:top}
.paper16 th,.paper16 blockquote{background:#8881}.paper16 blockquote{padding:10px 14px;border-left:3px solid #aaa6}
.paper16 figure{margin:22px 0;break-inside:avoid}.paper16 img{display:block;width:100%}
.paper16 a{color:#3977cb;text-decoration:underline}.paper16 pre{white-space:pre-wrap}`

export const Body = React.memo(function Body({text}:{text:string}) {
  return <Markdown remarkPlugins={[gfm, publicationTypography]} skipHtml components={{
    img:()=>null,
    a:({href,children})=>href && /^https?:\/\//i.test(href)
      ? <a href={href} onClick={e=>{e.preventDefault();void window.geopulse.app.openExternal(href)}}>{children}</a>
      : <span>{children}</span>,
    pre:({children})=>{
      const child=React.Children.toArray(children)[0]
      if(!React.isValidElement<{className?:string;children?:string}>(child)||child.props.className!=='language-图解')
        return <pre>{children}</pre>
      const content=String(child.props.children)
      const url=poster(content)
      return url ? <figure><img src={url} alt={diagramText(content)}/></figure> : null
    }
  }}>{publicationMarkdown(text)}</Markdown>
})

export function DraftPreview({text}:{text:string}) {
  return <><style>{style}</style><article className="paper16"><Body text={publication(text).text}/></article></>
}

export function Manuscript({text:raw,edit,save,busy,internal}:{internal:boolean;text:string;edit:(s:string)=>void;save:(s:string)=>void;busy:boolean}) {
  const {text,notes}=internal?{text:raw,notes:''}:publication(raw)
  const toast=useAppStore(s=>s.showToast)
  const [editing,toggle]=React.useState(false)
  const [buffer,setBuffer]=React.useState('')
  const [images,setImages]=React.useState(0)
  const originalNotes=React.useRef('')
  const page=React.useRef<HTMLElement>(null)
  React.useLayoutEffect(()=>{
    setImages(page.current?.querySelectorAll('figure img').length || 0)
  },[text,editing])

  // Keep controls outside the article, even when the user selects and copies manually.
  function cleanPage(){
    const doc=page.current!.cloneNode(true) as HTMLElement
    doc.querySelectorAll('img').forEach(img=>{img.style.maxWidth='100%';img.style.height='auto'})
    doc.querySelectorAll('table').forEach(t=>{t.style.borderCollapse='collapse';t.style.width='100%'})
    doc.querySelectorAll('td,th').forEach(cell=>cell.setAttribute('style','border:1px solid #ccc;padding:8px;text-align:left;vertical-align:top'))
    return doc
  }
  async function copy(rich:boolean){
    try{
      const doc=cleanPage()
      const plain=plainManuscript(doc)
      if(rich)await navigator.clipboard.write([new ClipboardItem({
        'text/html':new Blob([doc.outerHTML],{type:'text/html'}),
        'text/plain':new Blob([plain],{type:'text/plain'})
      })])
      else await navigator.clipboard.writeText(plain)
      toast(rich?'已复制排版内容':'已复制纯文本','success')
    }catch{toast('复制失败，请导出 HTML','error')}
  }
  function download(){
    const doc=cleanPage()
    const heading=doc.querySelector('h1')?.textContent || '图文稿'
    const blob=new Blob(['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>',
      heading.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
      '</title><style>body{margin:28px 18px;color:#202124}',style,'</style>',doc.outerHTML,'</html>'],{type:'text/html'})
    const a=document.createElement('a')
    a.href=URL.createObjectURL(blob)
    a.download=heading.slice(0,72).replace(/[\\/:*?"<>|]/g,'-')+'.html'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  function downloadImage(i:number){
    const image=page.current?.querySelectorAll('figure img')[i] as HTMLImageElement | undefined
    if(!image)return
    const a=document.createElement('a')
    a.href=image.src
    a.download=images>1?'图解-'+(i+1)+'.png':'图解.png'
    a.click()
  }

  return <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3">
    <style>{style}</style>
    <div className="flex flex-wrap items-center gap-4 text-xs mb-3">
      {!editing && !!text && <>
        <button className="rounded bg-zinc-900 text-white dark:bg-white dark:text-black px-3 py-2" onClick={()=>copy(true)}>{internal?'复制内部简报':'复制图文'}</button>
        <button onClick={()=>copy(false)}>复制纯文本</button>
      </>}
      <button disabled={busy} onClick={()=>{
        if(!editing){setBuffer(text);originalNotes.current=notes}
        toggle(!editing)
      }}>{editing?'预览排版':'编辑稿件'}</button>
      {editing && <span>编辑 Markdown 正文，切回预览时保存。图解可按需修改或整段删除。</span>}
      {!editing && !!text && <>
        <button onClick={download}>导出图文 HTML</button>
        {Array.from({length:images},(_,i)=><button key={i} onClick={()=>downloadImage(i)}>下载配图{images>1?' '+(i+1):''} PNG</button>)}
      </>}
    </div>
    {notes && <details className="text-xs text-zinc-500 mb-3"><summary>内部参考与编辑备注 · 不随正文复制或导出</summary><div className="whitespace-pre-wrap break-all py-2">{notes}</div></details>}
    {editing?<textarea aria-label="编辑稿件" className="w-full h-[38vh] p-3 text-sm leading-6 border border-zinc-300 rounded bg-transparent" value={buffer} onChange={e=>setBuffer(e.target.value)} onBlur={e=>{
      const value=e.target.value
      if(value===text)return
      const next=value+(originalNotes.current?'\n\n## 内部备注\n'+originalNotes.current.replace(/^## 内部备注\n/,''):'')
      edit(next)
      save(next)
    }} disabled={busy}/>:
    !text?<p className="text-xs text-zinc-500">{busy?'正在写稿…':'填写主题后生成初稿，或点「编辑稿件」自行撰写。'}</p>:
    <article ref={page} className="paper16"><Body text={text}/></article>}
  </div>
}
