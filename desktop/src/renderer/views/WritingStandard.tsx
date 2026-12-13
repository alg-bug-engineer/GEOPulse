import React, {useState} from 'react'
import {writingStandard} from '../../../../shared/prompts/writing-standard.js'

type Props = {
  format:string
  style:string
  channel:string
  figure:string
  lengthPreset:string
  targetWords:number
}

export function WritingStandard(props:Props) {
  const {text,rules,version}=writingStandard(props)
  const [status,setStatus]=useState({text:'',hint:''})
  async function copy(){
    try{
      await navigator.clipboard.writeText(text)
      setStatus({text,hint:'已复制'})
    }catch{
      setStatus({text,hint:'复制失败，可选中下方文字复制'})
    }
  }
  return <details className="guide21" data-writing-standard={version}>
    <summary><b>GEO 写作规范 v{version}</b><span>{props.style} · {props.channel} · 换模型沿用</span></summary>
    <div className="my-2 flex gap-2 items-center flex-wrap">
      <span>仅复制规则，不含品牌及素材。</span>
      <button type="button" className="ml-auto underline underline-offset-4" onClick={copy}>复制本篇规范</button>
      {status.text===text&&<span role="status">{status.hint}</span>}
    </div>
    <dl className="grid gap-3 max-h-72 overflow-y-auto pr-2 leading-5 select-text" tabIndex={0} aria-label="本篇写作规范">
      {rules.map(([key,body])=><div key={key}>
        <dt className="font-semibold">{key}</dt>
        <dd className="whitespace-pre-line">{body}</dd>
      </div>)}
    </dl>
  </details>
}
