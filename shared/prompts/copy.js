import {writingBudget,writingMaterials,maskWritingText} from './writing-plan.js'
import {publication} from '../metrics/draft-sources.js'

import {formats,faqLimits,writingStandard,stagePrompt} from './writing-standard.js'
import {normalizeDraft} from './normalize-draft.js'
export {formats,figureChoices} from './writing-standard.js'

// Split only at claim boundaries. Keep commas inside features such as model names.
export const claimsOf=text=>[...new Set(String(text||'').split(/[；;。\r\n]+/).map(s=>s.replace(/^[•·-]\s*/,'').trim()).filter(Boolean))]
export const optionalClaim=text=>/买断|買斷|订阅|授权|价格|收费|定价|报价|月租|年费|月费|\d+(?:\.\d+)?\s*元(?!素)|[￥¥$]\s*\d|\b(?:subscription|pricing|licen[cs]e)\b/i.test(text)

// Never use an automatically generated diagnosis or a raw monitoring question as the article topic.
export function topicFor(work,project,questions=[]){
  const title=work?.title?.trim()||''
  if(!work?.batchId && !/^(?:.+?\s·\s|消除 |补充「)|核对官网与品牌身份/.test(title) &&
    !questions.some(q=>q && title.includes(q)) && !/[?？]$/.test(title) && title)return title
  const category=project?.promptGenCtx?.industry?.trim()
  return category&&!optionalClaim(category)?category:project?.name||''
}

export function copyPrompt(input,project,_work,refs,insights,previous){
  const f=formats[input.format]
  if(!Object.hasOwn(formats,input.format)||!f||!Object.hasOwn(f.styles,input.style)||!input.topic.trim())throw Error('请填写写作主题并选择文体')
  const budget=writingBudget(input)
  if(!budget.valid)throw Error('自定义篇幅请填写 400 至 12000 之间的整数')
  const materials=writingMaterials(input,refs,insights)
  const standard=writingStandard(input)
  const system=stagePrompt(standard,'draft_gen')
  const guidance=insights?.guidance && Object.fromEntries(Object.entries(insights.guidance)
    .map(([key,items])=>[key,Array.isArray(items)?items.map(maskWritingText).filter(Boolean):[]]))
  const comparing=input.style==='对比评测'
  const anchor=refs.find(r=>r.url===input.anchor && r.title && (!r.confused || r.confused<r.count))
  const user={
    主题:maskWritingText(input.topic),指定标题:input.headline,渠道:input.channel,写作要求:input.direction,
    品牌:project.name,品类:optionalClaim(project.promptGenCtx?.industry)?undefined:project.promptGenCtx?.industry,读者:input.audience?.trim()||project.promptGenCtx?.persona,
    本篇主推:input.sellingPoints,补充事实和原文摘录:input.notes,
    竞品事实与出处:comparing?input.comparison:undefined,
    创作素材:materials,
    选题线索:guidance&&{读者需求:guidance.concerns,自然搜索表达:guidance.keywords,优先回答:guidance.opportunities,参考角度:guidance.angles,参考标题结构:guidance.patterns,
      同题候选:comparing&&input.comparison?.trim()?guidance.rivals.filter(name=>input.comparison.toLowerCase().includes(name.toLowerCase())):undefined},
    重点借鉴标题:input.urls?materials.同题参考标题.find(r=>r.重点借鉴)?.标题:anchor?.title?maskWritingText(anchor.title):undefined,
    上版:input.rewrite?publication(previous).text.slice(0,24000):undefined
  }
  return {standard,system,user:JSON.stringify(user)}
}

export function copyBody(raw,input,partial=false){
  const body=normalizeDraft(raw)
    .replace(/^`{3}图解[^\n]*\n[\s\S]*?^`{3}\s*$/gm,block=>input.format==='article'&&input.figure!=='无图'?block:'')
    .trim()
  const title=input.headline?.trim()
  const text=title?'# '+title+'\n\n'+body.replace(/^# .+\n?/,'').trim():body
  if(!/^# .+\n/.test(text)||text.length<100||/\[(数据表|图解)\]/.test(text))throw Error('返回的成稿缺少标题或正文，请调整写作要求')
  if((text.match(/^# /gm)||[]).length!==1||(text.match(/^```/gm)||[]).length%2)throw Error('稿件包含多余的总标题或未完成的图解')
  if(input.format==='faq'&&(text.match(/^## /gm)||[]).length<faqLimits.min)throw Error('返回的问答不足 '+faqLimits.min+' 组')
  if(input.format==='douyin'&&(!text.includes('口播')||!text.includes('画面')))throw Error('脚本缺少口播或画面')
  if(input.format==='article'&&((!partial&&text.length<Math.min(450,writingBudget(input).min))||!/^## /m.test(text)))throw Error('文章正文不完整')
  return text
}

// Feedback belongs to the editor, never to the publication. No second paid call.
export function reviewCopy(raw,brand){
  const text=publication(raw).text
  if(!text)return []
  const [title,...lines]=text.split('\n')
  const intro=lines.join('\n').trim().slice(0,240)
  const findings=[]
  if(!/买断.{0,4}订阅|订阅.{0,4}买断/.test(title)&&/(?:还是|、|或|vs\.?\s*)(?:国内|本地|一次性)?(?:买断|订阅)(?:软件|工具|版)?[?？,，！\s]|(?:还是|、|或)(?:本地|国内)?买断$/i.test(title))
    findings.push('标题把收费方式和产品并列，改成同类对象或直接写使用场景。')
  if(brand&&!intro.toLowerCase().includes(brand.toLowerCase()))findings.push('首屏没有品牌全称，可用一句话交代它为谁解决了什么问题。')
  if(/(?:材料|资料|证据).{0,8}(?:不足|缺失)|无法核实|不能(?:据此)?推定|值得列入候选|现有信息有限|本文不构成/.test(text))
    findings.push('正文有资料缺失或模糊推荐的套话。收窄论点，用已确认的产品细节替换。')
  if(/样本量|本轮监测|曝光率|品牌混淆率|本次诊断|渠道缺口/.test(text))findings.push('检查是否把内部诊断写成了正文，优先回答顾客的具体问题。')
  return findings
}
