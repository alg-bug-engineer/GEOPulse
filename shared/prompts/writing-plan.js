// One shared budget for the editor, model calls, and saved revisions.
export const lengths = {
  short: ['短篇推广',800,1200],
  standard: ['标准图文',1500,2500],
  inDepth: ['深度文章',2500,4000],
  comparison: ['产品横评',3000,5000],
  feature: ['行业专题',5000,8000],
  custom: ['自定义',0,0]
}

export function writingBudget(input) {
  const article=input.format==='article'
  const key=Object.hasOwn(lengths,input.lengthPreset)?input.lengthPreset:'standard'
  const [label,low,high]=lengths[key]
  const target=Number(input.targetWords)
  const custom=article&&key==='custom'
  const valid=!custom||(Number.isInteger(target)&&target>=400&&target<=12000)
  const min=!article?0:custom&&valid?Math.round(target*.9):low
  const max=!article?0:custom&&valid?Math.round(target*1.1):high
  const aim=Math.round((min+max)/2)
  const parts=Math.max(1,Math.ceil(aim/2200))
  const deep=input.mode==='deep'
  const calls=parts+(deep?1+parts:0)
  return {label:article?label:'',min,max,aim,parts,deep,calls,valid}
}

// Only the selected, de-identified reader questions and source metadata cross
// the boundary. A model's own answer is not product documentation.
export function maskWritingText(text) {
  return String(text||'').replace(/https?:\/\/\S+/gi,'')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[邮箱]')
    .replace(/(?:\+?86[ -]?)?1[3-9]\d{9}\b|\b\d{15,19}[xX]?\b/g,'[号码]')
    .replace(/(?:bce-v3\/|sk-|Bearer\s+|tvly-)[\w./+-]{6,}/gi,'[已隐藏]')
    .replace(/\s+/g,' ').trim().slice(0,240)
}

export function writingMaterials(input,refs,insights){
  const intention=[input.topic,input.sellingPoints,input.direction,input.headline,input.comparison].join(' ')
  function safe(value) {
    return maskWritingText(value).split(/[，,；;。]/).filter(part=>
      !/价格|费用|成本低|定价|订阅|收费|授权|买断|買斷|永久授权|\b(?:buyout|perpetual)\b/i.test(part)||/价格|费用|成本|定价|订阅|收费|授权|买断|買斷|永久授权|\b(?:buyout|perpetual)\b/i.test(intention)
    ).join('，').trim()
  }
  const titles=refs.filter(r=>input.urls?.includes(r.url)&&r.title&&(!r.confused||r.confused<r.count))
    .map(r=>({标题:safe(r.title),网站:r.domain||'',重点借鉴:r.url===input.anchor||undefined})).filter(r=>r.标题)
  const g=insights?.guidance||{}
  const questions=(insights?.evidence?.questions||[]).map(q=>safe(q.text)).filter(Boolean)
  const clean=items=>[...new Set((items||[]).map(safe).filter(Boolean))]
  return {
    顾客问题:clean(questions),
    内容切口:clean([...(g.subquestions||[]),...(g.details||[]),...(g.contrasts||[])]).slice(0,12),
    同题参考标题:titles,
  }
}

export function lengthSpec(budget) {
  const {min,max,aim,parts}=budget
  if(!min)return ''
  return `正文要求 ${min}–${max} 字，目标约 ${aim} 字。标题、图解、链接网址和空白不计，表格只计读者看到的文字。全篇约 ${aim>=2500&&aim<=3500?'4–6':Math.max(2,Math.round(aim/540))} 个有独立价值的小节。${parts>1?'本篇分 '+parts+' 段创作，按本轮分段指令输出。':''}
篇幅用于写透具体例子、做法、判断条件和结果。每一节都要给读者一件新东西，例如一段能直接套用的文案、改前改后的对照、一个有出处的差异或一条会改变决定的细节。不要用同义改写凑字数。`
}
