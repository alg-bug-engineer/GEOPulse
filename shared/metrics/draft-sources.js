import {readableTitle, sourceRows} from './coverage.js'
import {writingRanker} from './writing-insights.js'

// Only unambiguous, direct citations count. A frequent page from an unrelated
// question should not displace a source linked to the current reader need.
export function draftSources(rows,work) {
  const profile=writingRanker(work.project,work.title,{...work,task:work.task||work})
  const pages=new Map()
  const pool=rows.filter(a=>(!work.batchId||a.batchId===work.batchId) &&
    (!work.projectId||!a.projectId||a.projectId===work.projectId) &&
    (!a.status||a.status==='success') && !a.misidentified)
  const ranks=new Map(pool.map(a=>[a,profile.rank(a.promptText)]))
  for(const r of sourceRows(pool)){
    if(r.citeType!=='cited')continue
    const item=pages.get(r.key)||{url:r.url,title:'',domain:r.domain,channel:r.channelCategory,questions:[],count:0,weight:-Infinity,connected:false,aligned:false}
    item.title ||= readableTitle(r.title)
    item.count++
    const answer=r.answer.answerMarkdown||''
    const pos=answer.indexOf(r.url)
    if(!item.context && pos>=0){
      item.context=(answer.slice(Math.max(0,pos-120),pos)+answer.slice(pos+r.url.length,pos+r.url.length+80)).replace(/https?:\/\/\S+/g,'').trim()
    }
    const q=ranks.get(r.answer)
    const focused=!!work.focus && r.answer.promptText===work.focus
    item.connected ||= focused || q.eligible
    item.aligned ||= focused || !q.mismatch
    const score=q.score + (q.eligible?8:0) + (focused?15:0) - (q.mismatch&&!focused?15:0)
    const question={id:r.answer.id,platform:r.answer.platform,question:r.answer.promptText}
    if(score>item.weight)item.questions.unshift(question)
    else if(item.questions.length<3)item.questions.push(question)
    item.questions.length=Math.min(3,item.questions.length)
    item.weight=Math.max(item.weight,score)
    pages.set(r.key,item)
  }
  return [...pages.values()].map(({weight,connected,aligned,...page})=>{
    const title=profile.rank(page.title)
    const onChannel=page.channel && page.channel!=='其他' &&
      (work.channel||work.targetChannels||'').includes(page.channel)
    const rank=weight+title.score+(title.eligible?6:0)+Number(!!onChannel)*3+
      Math.min(5,page.count)+(page.title?4:0)
    return {page,rank,aligned,related:connected||title.eligible||!profile.terms.size}
  }).filter(({page,related})=>related&&profile.allowed(page.title))
    .sort((a,b)=>Number(!!b.page.title)-Number(!!a.page.title)||Number(b.aligned)-Number(a.aligned)||b.rank-a.rank||b.page.count-a.page.count)
    .slice(0,24).map(x=>x.page)
}

export function assembleArticle(parsed,sources){
  const clean=x=>typeof x==='string'?x.replace(/[`\r\n]/g,' ').trim():''
  let points=Array.isArray(parsed.graphic?.points)?parsed.graphic.points.map(clean).filter(Boolean).slice(0,4):[]
  const paths=parsed.graphic?.paths
  if(Array.isArray(paths)&&paths.length===2&&paths.every(p=>clean(p?.label)&&Array.isArray(p.steps)&&p.steps.length>=2&&p.steps.length<=4&&p.steps.every(x=>clean(x)))){
    points=['@'+clean(parsed.graphic.subtitle),...paths.flatMap(p=>['#'+clean(p.label),...p.steps.map(clean)])]
  }
  const title=clean(parsed.graphic?.title)
  const refs=[...new Set(Array.isArray(parsed.sources)?parsed.sources:[])].filter(n=>Number.isInteger(n)&&sources[n-1])
  if(!refs.length || !title || points.length<2)throw new Error('缺少有效参考编号或图解要点，请重新生成')
  const text=publication(parsed.article).text
  if(text.replace(/\s/g,'').length<450 || !/^## /m.test(text) || !/\|.+\|/.test(text))throw new Error('图文内容不完整，未覆盖原稿')

  const sentences=text.split(/[。！？!?\n]/).map(s=>s.trim()).filter(s=>s.length>=14)
  if(sentences.length>=5 && new Set(sentences).size<sentences.length*0.75)throw new Error('稿件存在大量重复内容，已保留原稿')
  const graphic=['```图解',title,...points,'```'].join('\n')
  const body=text.includes('[图解]')?text.replace('[图解]',graphic):text+'\n\n'+graphic
  return body+'\n\n## 选题参考\n'+refs.map(n=>{
    const s=sources[n-1]
    const label=(s.title||s.domain).replace(/[\[\]\\\r\n]/g,' ')
    return '- ['+label+'](<'+new URL(s.url).href+'>)'
  }).join('\n')
}

// Keep archived drafts intact. Only the publication surface excludes editorial instructions.
export function publication(raw){
  const notes=[],body=[]
  let section=false
  for(const line of (raw||'').split('\n')){
    if(/^\s*#{1,4}\s+/.test(line))section=false
    if(/^\s*(?:#{1,4}\s*|\*\*)?(?:选题参考|实测截图清单|编辑备注|内部备注|待补素材|发布前检查|给编辑的建议)/.test(line))section=true
    if(section && !line.trim() && !notes.some(x=>/选题参考|实测截图清单|内部备注/.test(x)))section=false
    if(section || /待(?:实际)?(?:测试|实测|核实)后插入|待插入|此处(?:请)?插入|不以示意图|当前未提供.*(?:截图|报价|现场记录)|这里不声称|作为AI|作为一个AI|以下是为您|(?:请|建议)人工复核|^\s*(?:下载配图 PNG|复制 Markdown)\s*$/.test(line)){
      notes.push(line)
    }else body.push(line)
  }
  return {text:body.join('\n').trim(),notes:notes.join('\n').trim()}
}

// Select comparable answers to the same question rather than concatenating unrelated hits.
export function writingExamples(rows,sources,project,work){
  const linked=new Set(sources.flatMap(s=>s.questions.map(q=>q.id)))
  const groups=new Map()
  for(const row of rows){
    const key=row.promptText.trim()
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(row)
  }
  const topic=work.title+' '+work.why
  const scored=[...groups.entries()].map(([question,answers])=>{
    const tokens=new Set(question.toLowerCase().match(/[a-z0-9]{3,}|[一-龥]{2}/g)||[])
    const score=(work.focus===question?1000:0)+[...tokens].filter(t=>topic.toLowerCase().includes(t)).length+
      4*Number(answers.some(a=>linked.has(a.id)))+new Set(answers.map(a=>a.platform)).size+
      2*Number(new Set(answers.map(a=>a.misidentified)).size>1)
    return {score,question,answers}
  }).sort((a,b)=>b.score-a.score)
  return scored.slice(0,4).map(({question,answers})=>({
    原题:question.slice(0,240),
    回答:[...new Map(answers.map(a=>[a.platform,a])).values()].slice(0,5).map(a=>{
      const text=(a.answerMarkdown||'').replace(/https?:\/\/\S+/g,'').replace(/\s+/g,' ')
      const start=Math.max(0,text.toLowerCase().indexOf(project.name.toLowerCase())-65)
      return {平台:a.platform,检索词:(a.fanoutQueries||[]).slice(0,3),回答节选:text.slice(start,start+300),
        信源记录数:a.citations?.length||0,正文引用记录数:(a.citations||[]).filter(c=>c.citeType==='cited').length,疑似混淆:a.misidentified,判读:a.lossReason?.slice(0,130),关联参考编号:sources.flatMap((s,i)=>s.questions.some(q=>q.id===a.id)?[i+1]:[])}
    })
  }))
}
