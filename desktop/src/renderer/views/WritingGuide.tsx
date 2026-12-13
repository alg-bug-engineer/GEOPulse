import React from 'react'
import type {buildWritingInsights} from '../../../../shared/metrics/writing-insights.js'
import type {writingMaterials} from '../../../../shared/prompts/writing-plan.js'
import {useAppStore} from '../store/useAppStore'

type GuideProps={
  materials:ReturnType<typeof writingMaterials>
  insights:ReturnType<typeof buildWritingInsights>
  focus:string
  chooseFocus:(text:string)=>void
}

export function WritingGuide({materials,insights,focus,chooseFocus}:GuideProps){
  const open=useAppStore(s=>s.openConvDrawer)
  const {guidance,evidence,limits}=insights
  const signals=[
    ['发给模型的提问',materials.顾客问题],
    ['切入角度',materials.内容切口],
    ['参考标题',materials.同题参考标题.map((r:{标题:string})=>r.标题)],
    ['搜索用语',guidance.keywords],
    ['标题结构',guidance.patterns],
    ['参考角度',guidance.angles],
    ['写作重点',guidance.opportunities],
  ] as const
  return <details className="guide21">
    <summary>选题依据 <span>{evidence.answers ? evidence.questions.length+' 道相关问题 · '+evidence.answers+' 条回答 · 发送 '+materials.同题参考标题.length+' 个参考标题':'暂无相关问答，按主题和品牌资料写作'}</span></summary>
    <div className="grid gap-2 pt-2">
      {signals.map(([name,items])=>items.length>0&&<div key={name} className="signal21"><b>{name}</b><div>{items.join(' · ')}</div></div>)}
      <b>本机原题与引用</b>
      {evidence.questions.map((q,i)=><div key={q.text} className="flex items-center gap-2">
        <div className="flex-1">{q.text}
          <p>{evidence.traces[i]?.reasons.join(' · ')}</p>
          <div className="flex flex-wrap gap-2">
            {q.answerIds.map((id:string,j:number)=><button key={id} className="underline" onClick={()=>open(id)}>回答 {j+1} ↗</button>)}
          </div>
        </div>
        <button className="shrink-0" aria-pressed={q.text===focus} onClick={()=>chooseFocus(q.text===focus?'':q.text)}>{q.text===focus?'取消优先':'优先参考'}</button>
      </div>)}
      {evidence.references.length>0&&<b>这些问题的回答直接引用过的已选标题</b>}
      {evidence.references.map(r=><button key={r.url} className="text-left truncate" onClick={()=>window.geopulse.app.openExternal(r.url)}>{r.count} 次引用 · {r.title} ↗</button>)}
      {limits.map(s=><p key={s}>{s}</p>)}
      <p>按主题挑选最多 4 道问题，自动遮盖常见手机号、邮箱和网址。混淆回答只保留提问，原始回答和统计不发送。</p>
    </div>
  </details>
}
