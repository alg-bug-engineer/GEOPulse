import React, {useState} from 'react'
import {assessCopy} from '../../../../shared/metrics/copy-quality.js'

type Props = {
  text:string
  label?:string
  brand:string
  format:string
  style:string
  figure?:string
  min:number
  max:number
  facts:string
  urls:string[]
  onRevise?:(suggestions:string)=>void
}

function Suggestions({issues,onRevise}:{issues:string[];onRevise?:Props['onRevise']}){
  const [omitted,omit]=useState<string[]>([])
  const selected=issues.filter(line=>!omitted.includes(line))
  return <div className="pt-2 grid gap-1.5">
    {issues.map(line=><label key={line} className="flex items-start gap-2">
      {onRevise&&<input type="checkbox" className="mt-1 shrink-0" checked={!omitted.includes(line)}
        onChange={e=>omit(e.target.checked?omitted.filter(s=>s!==line):[...omitted,line])}/>}
      <span className="break-words">{line}</span>
    </label>)}
    {onRevise&&issues.length>0&&<button type="button" disabled={!selected.length}
      className="justify-self-start rounded bg-zinc-900 px-3 py-1.5 text-white dark:bg-zinc-100 dark:text-zinc-950 disabled:opacity-40"
      onClick={()=>onRevise(selected.join('\n'))}>加入改稿要求（{selected.length}）</button>}
  </div>
}

// Render alongside the manuscript. No review text goes into its copy or export DOM.
export function CopyReview({text,onRevise,label='当前稿',...options}:Props){
  if(!text.trim())return null
  const {count,issues,paragraphs,questionCount,spokenCount,sourceCount,structure}=assessCopy(text,options)
  const {format,min,max}=options
  const target=min&&max?' / '+(min===max?min:min+'–'+max):''
  const detail=format==='douyin'?'口播 '+spokenCount+' 字':format==='faq'?questionCount+' 个问题':paragraphs+' 段'
  return <details className="guide21 text-xs my-2">
    <summary className="cursor-pointer leading-5">
      <b>{label} · 本地审稿</b>
      <span>正文 {count}{target} 字 · {detail} · {sourceCount} 个来源链接
        {structure.total>0&&' · 结构覆盖 '+structure.covered+'/'+structure.total+' 节'}
      </span>
      <span className={issues.length?'text-amber-700 dark:text-amber-400':''}>
        {issues.length?issues.length+' 条建议':'未触发提醒'}
      </span>
    </summary>
    {structure.total>0&&<div className="grid gap-1 pt-2">
      {structure.sections.map(({title,units},index)=><div className="flex items-baseline gap-3" key={index}>
        <span className="shrink-0 tabular-nums text-zinc-500">{index+1}</span>
        <span className="truncate" title={title}>{title}</span>
        <span className={'ml-auto shrink-0 '+(units.length?'':'text-amber-700 dark:text-amber-400')}>{units.join(' · ')||'待补充'}</span>
      </div>)}
    </div>}
    <Suggestions key={JSON.stringify(issues)} issues={issues} onRevise={onRevise}/>
    <div className="pt-1 text-zinc-500 dark:text-zinc-400 leading-5">
      计入标点和表格文字，略去标题、空白、图解、网址与内部备注。仅按本地规则提示，未查证网页或事实。审稿建议不会随正文复制。
    </div>
  </details>
}
