import {copyPrompt,copyBody,formats} from './copy.js'
import {normalizeDraft,responseText,outlineText} from './normalize-draft.js'
import {stagePrompt} from './writing-standard.js'
import {assessCopy,countCopy} from '../metrics/copy-quality.js'
import {writingBudget} from './writing-plan.js'

function taskFor(budget, index, previous) {
  const {aim,min,max,parts}=budget
  if(parts===1)return {min,max,aim,instruction:''}
  const prior=countCopy(previous)
  const left=parts-index
  const target=Math.max(Math.round(aim/parts*.65),Math.min(2700,Math.round((aim-prior)/left)))
  const headings=previous.match(/^#{1,3} .+$/gm)||[]
  const instruction=`现在只写全文的第 ${index+1}/${parts} 部分，本部分目标约 ${target} 字。全篇字数范围只用于合并稿。
${index===0?'先写唯一的 # 总标题、引子和第一部分。':'直接从 ## 小标题开始，不重复文章标题、引子、品牌介绍和上文内容。'}
${index===parts-1?'在此部分收尾，给出读者可以立刻使用的成果。':'写完本部分就结束，不提前总结，不预告下文。'}
有提纲时按分配内容展开，无提纲时根据已写小标题继续推进，不写“第几部分”等拼接痕迹。已写小标题：${headings.join(' / ')}`
  return {aim:target,min:Math.floor(target*.8),max:Math.ceil(target*1.2),instruction}
}

function cleanPart(raw,index,input,parts){
  if(parts===1)return copyBody(raw,input)
  const text=normalizeDraft(raw)
  const part=index?text.replace(/^# [^\n]*\n/,'').trim():text
  if(/\[(数据表|图解)\]/.test(part)||(part.match(/^# /gm)||[]).length!==(index?0:1))
    throw Error('分段中含未填写的占位或多余的总标题')
  if(!/^## /m.test(part)||(!index&&!/^# /m.test(part))||countCopy(part)<100)
    throw Error('分段正文缺少小标题或有效内容')
  if((part.match(/^```/gm)||[]).length%2)throw Error('分段中的图解未完成')
  return part
}

function expectations(input,project,budget){
  return {min:budget.min,max:budget.max,style:input.style,format:input.format,figure:input.figure,brand:project.name,
    facts:[input.sellingPoints,input.comparison,input.notes].filter(Boolean).join('\n'),urls:input.urls||[]}
}

// Compare before and after using the same scope. Higher coverage in one
// section must not mask the deletion of useful material in another part.
function regression(before,after,scope){
  if(after.unverified.some(key=>!before.unverified.includes(key)))return '新增了未匹配到依据的数字、承诺或链接'
  if(after.formatIssues>before.formatIssues)return '增加了稿型问题'
  const a=before.structure,b=after.structure
  if(a.covered>0&&(b.covered<a.covered||b.covered*a.total<a.covered*b.total))return '有效结构覆盖减少'
  const deviation=n=>Math.max(scope.min-n,n-scope.max,0)
  if(scope.aim&&deviation(after.count)>deviation(before.count))return '篇幅偏差扩大'
  return ''
}

// A transport callback makes call limits, interruption and revision fallback
// testable without API credentials. No implicit paid retries.
export async function compose({input,project,work,refs,insights,previous,generate}){
  const budget=writingBudget(input)
  const {parts,deep,calls}=budget
  const base=copyPrompt(input,project,work,refs,insights,previous)
  const material=JSON.parse(base.user)
  const format=formats[input.format]
  const options=expectations(input,project,budget)
  let used=0, outline=''
  const warnings=[]
  async function ask(kind,label,system,data){
    if(used>=calls)throw Error('已达到本次写作约定的调用上限')
    const raw=await generate({kind,label,step:++used,total:calls,system,user:JSON.stringify(data)})
    return responseText(raw)
  }
  if(deep){
    outline=await ask('draft_plan','素材分析与提纲',stagePrompt(base.standard,'draft_plan'),{
      ...material,交付:format.label,文体:input.style,要求:format.styles[input.style],
      篇幅:budget.aim?{目标:budget.aim,分段数:parts}:format.spec,配图:input.figure
    })
    outline=outlineText(outline)
  }
  const segments=[]
  const instructions=[]
  for(let index=0;index<parts;index++){
    const written=segments.join('\n\n')
    const scope=taskFor(budget,index,written)
    instructions.push(scope)
    try{
      const raw=await ask('draft_gen',parts===1?'撰写'+format.label:'撰写正文 '+(index+1)+'/'+parts,
        base.system+'\n'+scope.instruction,{
          ...material,内部提纲:outline||undefined,衔接上文:written.slice(-950)||undefined,
          分段安排:parts===1?undefined:scope.instruction
        })
      segments.push(cleanPart(raw,index,input,parts))
    }catch(error){
      if(!segments.length)throw error
      warnings.push('已保存前 '+segments.length+' 部分，全文尚未写完。'+error.message)
      break
    }
  }
  const join=items=>copyBody(items.join('\n\n'),input,items.length<parts)
  const initial=join(segments)
  const firstReview=assessCopy(initial,options)
  const edited=[...segments]
  let reviewed=0
  if(deep&&segments.length===parts){
    for(let i=0;i<parts;i++){
      const scope=instructions[i]
      const partReport=parts===1?firstReview:assessCopy(segments[i],{...options,min:scope.min,max:scope.max,brand:i?'':project.name})
      const issues=partReport.issues.slice(0,16)
      const review=stagePrompt(base.standard,'draft_review')+'\n'+scope.instruction
      try {
        const raw=await ask('draft_review',parts===1?'编辑审稿与修订':'分段审稿 '+(i+1)+'/'+parts,review,{
          ...material,上版:undefined,内部提纲:outline,待审稿件:segments[i],当前部分正文计数:countCopy(segments[i]),
          本部分目标:scope.aim||undefined,全文正文计数:firstReview.count,本机检查建议:issues,
          其他章节:parts>1?edited.filter((_,j)=>j!==i).map(t=>t.match(/^#{1,3} .+$/gm)):undefined
        })
        const next=cleanPart(raw,i,input,parts)
        const candidate=assessCopy(next,options)
        const problem=regression(partReport,candidate,scope)
        if(problem){
          warnings.push('审稿后'+problem+'，保留'+(parts===1?'原稿':'第 '+(i+1)+' 部分原文'))
        }else{
          edited[i]=next
        }
        reviewed++
      }catch(error){
        warnings.push('审稿中断，已保留可用正文。'+error.message)
        break
      }
    }
  }
  let body=join(edited)
  let report=assessCopy(body,options)
  const distance=n=>Math.max(budget.min-n,n-budget.max,0)
  const mergedProblem=parts>1&&regression(firstReview,report,budget)
  if(mergedProblem){
    warnings.push('合并稿'+mergedProblem+'，已保留初稿')
    body=initial
    report=firstReview
  }
  if(budget.aim&&distance(report.count))warnings.push('正文 '+report.count+' 字，未达到所选 '+budget.min+'–'+budget.max+' 字范围。可在本地审稿中选择改稿要求。')
  if(report.unverified.length)warnings.push('有 '+report.unverified.length+' 项数值、承诺或链接需要核对出处。')
  const {covered,total}=report.structure
  if(covered<total)warnings.push('有 '+(total-covered)+' 个小节缺少具体对照、步骤或示例。可在本地审稿中逐节查看。')
  const {text,version}=base.standard
  return {standard:{text,version},body,initial,outline,warnings,used,budget,report,reviewed,complete:segments.length===parts}
}
