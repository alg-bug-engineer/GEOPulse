import {pageKey, readableTitle, sourceRows} from './coverage.js'

const clean = value => String(value ?? '').replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim()
const norm = value => clean(value).normalize('NFKC').toLowerCase()
const buyout = /买断|買斷|永久(?:许可|授[权權])|\b(buyout|perpetual)\b/i
const license = /授权|许可|订阅|年费|月费|月租|按月|\b(license|subscription)\b/i
const commerce = /\d+(?:\.\d+)?\s*元(?!素)|[￥¥$]\s*\d|收费|定价|报价|费用|价格|成本|预算|便宜|划算|多少钱|付费|免费|\b(price|pricing|cost|budget)\b/i
const comparison = /对比|比较|横评|优缺点|相比|评测|怎么选|哪个好|还是|差异|区别|\b(vs|versus|compar\w+)\b/i
const generic = /^(?:第一|第一次|其中|确认|信息|介绍|真的|通过|还有|有关|应用|方法|容易|内容|哪些是|用户|能否|能不能|会不会|常见|根据|怎么选|工具|平台|软件|产品|品牌|行业|服务|推荐|选择|对比|比较|区别|实测|测评|评测|怎么|如何|哪些|什么|提供|可以|有没有|支持|需要|是否|应该|关注|使用|看重|能够|关于|适合|真实|一般|请问|问题|缺点|best|tools?|the|how|and|for|with|vs|which|compare|what|ai|\d+)$/
const segmenter = new Intl.Segmenter('zh', {granularity:'word'})
// ICU sometimes splits two-character words such as 售后 into two single Han characters.
const tokens = text => {
  const segments = Array.from(segmenter.segment(norm(text)), x=>x.segment)
  const han = s => /^\p{Script=Han}$/u.test(s) && !/^[和与的了在为以是用]$/.test(s)
  const words = segments.map((x,i)=>han(x)&&han(segments[i+1])?x+segments[i+1]:x)
  return new Set(words.filter(x=>x.length>=2 && /\p{L}/u.test(x) && !generic.test(x)))
}
const sorted = map => [...map].sort((a,b) => b[1]-a[1]).map(([key]) => key)
const increment = (map,key,n=1) => map.set(key,(map.get(key)||0)+n)

function titleAngle(title) {
  if (comparison.test(title)) return '围绕一个共同使用场景比较具体选项，先给选择建议，再解释差异'
  if (/避坑|误区|陷阱|骗局|风险|揭秘|踩坑|真相/.test(title)) return '从容易判断错的地方切入，给出反例和更可靠的做法'
  if (/教程|步骤|演示|实操|上手|攻略|怎么用|how to/i.test(title)) return '用一个完成后的成果开篇，逐步展示关键操作'
  if (/清单|盘点|合集|推荐|排行|指南/.test(title)) return '按使用情境整理选择清单，每种选择给出适用条件'
  if (/案例|经验|复盘|亲测|实测|体验/.test(title)) return '从一项具体任务切入，讲清操作过程及能观察到的结果'
  if (commerce.test(title)) return '给出统一的计算条件，解释费用构成和差额'
  if (/[?？]|为什么|什么是/.test(title)) return '将用户的疑问写成标题，开篇直接给出依据和结论'
  return ''
}

// Recover a headline's editorial structure without forwarding unsolicited claims or names.
function headlinePattern(title) {
  const hook = /怎么选|哪个好|如何选|怎样选/.test(title) ? '品类选购提问'
    : /怎么|如何|怎样|为什么|[?？]/.test(title) ? '具体读者疑问'
    : /避坑|误区|陷阱|踩坑|套路/.test(title) ? '读者常踩的坑'
    : /实测|体验|案例|演示/.test(title) ? '实际使用情境' : ''
  const payoff = /对比|横评|盘点|排行/.test(title) ? '可比较的选项'
    : /清单|步骤|方法|攻略|教程|指南/.test(title) ? '能照做的方法'
    : /揭秘|真相|原因/.test(title) ? '具体原因' : ''
  return [hook,payoff].filter(Boolean).join(' + ')
}

const claimList = value => [...new Set((Array.isArray(value) ? value : [value])
  .flatMap(s => String(s||'').split(/[；;。\r\n]/)).map(clean).filter(Boolean))]
const has = (text,term) => {
  if (!term || !text.includes(term)) return false
  // A short Latin acronym should not match in the middle of another word.
  if (!/^[a-z0-9]+$/.test(term)) return true
  return new RegExp('(?<![a-z0-9])'+term+'(?![a-z0-9])').test(text)
}
const hits = (text, terms) => [...terms].filter(t => has(text,t))
const unique = items => [...new Set(items.filter(Boolean))]
const video = /视频|口播|抖音|录屏|直播|分镜|实拍|作者/
const risk = /踩坑|避坑|风险|缺点|失效|影响|误区|问题|容易|漏|异常|失败/
const how = /怎么做|步骤|过程|教程|演示|方法|怎样|操作|如何|流程/
const scene = /场景|适合|场合|适用|上班|出行|通勤|给.+做|能不能|有没有|能否/
const taskWords = task => [task?.title,task?.why,task?.targetChannels].filter(Boolean).join(' ')

// A project-wide category repeated verbatim in every generated test question
// carries little information. Prefer the action a reader wants to complete.
export function writingRanker(project, topic, context={}) {
  const subject = norm(topic)
  const industry = norm(project?.promptGenCtx?.industry)
  const broad = !!industry && industry===subject
  const terms = tokens(subject)
  const claims = claimList(context.sellingPoints).map(text=>({text,terms:tokens(text)}))
  const anchors = [...terms].filter(t=>claims.some(c=>c.terms.has(t)))
  const focused = !broad && anchors.length>=2
  const direction = tokens(context.direction)
  const task = tokens(taskWords(context.task))
  const videoWanted = video.test([subject,context.direction,context.channel,context.style].join(' '))
  const allowed = text => [buyout,license,commerce].every(kind=>!kind.test(text)||kind.test(subject))
  const style = context.style || ''
  const intents = [comparison,how,risk,scene].filter(re=>re.test(subject+' '+style+' '+(context.direction||'')))
  if(style==='深度拆解')intents.push(risk)
  const channel=context.channel||context.task?.targetChannels||''
  const rank = raw => {
    const text=norm(raw)
    const topical=hits(text,terms)
    const matched=claims.map(c=>({claim:c.text,words:hits(text,c.terms)}))
      .filter(c=>c.words.length).sort((a,b)=>b.words.length-a.words.length)
    const found=unique(matched.flatMap(c=>c.words))
    const requested=hits(text,direction)
    const assignment=hits(text,task)
    const shared=found.length
    const exact=subject && text.includes(subject)
    const linked=topical.length>=Math.max(1,Math.min(broad?2:Infinity,Math.ceil(terms.size*.55)))
    // An unrelated explicit topic cannot recruit the whole project's questions
    // through an incidental mention of a selling point, brand or task.
    const aligned=focused?topical.length>=2 && topical.some(w=>anchors.includes(w)):topical.length>0
    const eligible=!!exact || linked || ((broad || !terms.size || aligned) &&
      (shared>=2 || requested.length>=2 || (topical.length>0 && shared+requested.length>0)))
    const fit=intents.some(re=>re.test(text))
    const score=(broad ? Math.min(3,topical.length) : Math.min(6,topical.length)*2 + (exact?2:0))
      + Math.min(6,shared)*3 + Math.min(4,requested.length)*4 + Math.min(2,assignment.length)
      + (fit?4:0) + (video.test(text)?videoWanted?4:-7:0) - (allowed(text)?0:10)
    const mismatch=!allowed(text)||(!videoWanted&&video.test(text))
    return {score,eligible,matched,requested,assignment,topical,fit,mismatch}
  }
  return {rank,claims,broad,allowed,videoWanted,subject,terms,focused,channel}
}

function rankGroups(rows, refs, project, focus, profile) {
  const {rank,allowed,videoWanted}=profile
  const selected=refs && new Set(refs.map(r=>pageKey(r.url)).filter(Boolean))
  const groups=new Map()
  const usable=rows.filter(a=>(!a.status||a.status==='success') && clean(a.promptText) &&
    (!project.id || !a.projectId || project.id===a.projectId))
  for (const a of usable) {
    const key=norm(a.promptText)
    if(!groups.has(key))groups.set(key,{text:clean(a.promptText),rows:[],links:[]})
    groups.get(key).rows.push(a)
  }
  for (const link of sourceRows(usable)) groups.get(norm(link.answer.promptText)).links.push(link)

  const matches=[]
  for(const [key,g] of groups) {
    const pinned=key===norm(focus)
    const safeRows=g.rows.filter(a=>!a.misidentified)
    const cited=g.links.filter(r=>r.citeType==='cited'&&!r.answer.misidentified&&(!selected||selected.has(r.key)))
    const queries=unique(safeRows.flatMap(a=>a.fanoutQueries||[]).map(clean))
    const direct=rank(key)
    const titles=unique(cited.map(r=>readableTitle(clean(r.title)))).filter(allowed)
    const bestTitle=Math.max(0,...titles.map(t=>rank(t)).filter(t=>t.eligible).map(t=>t.score))
    const related=queries.filter(allowed).map(rank).filter(x=>x.eligible).sort((a,b)=>b.score-a.score)[0]
    if(!pinned && !(direct.eligible || related || (bestTitle && direct.topical.length && !profile.focused)))continue
    const onChannel=cited.some(r=>r.channelCategory && r.channelCategory!=='其他' && profile.channel.includes(r.channelCategory))
    const weight=direct.score + Math.min(6,bestTitle) + Math.min(4,(related?.score||0)/2) + (onChannel?3:0)
      + (safeRows.length?2:-4) + Number(cited.length>0)
    matches.push({...g,safeRows,cited,queries,weight,pinned,mismatch:direct.mismatch,direct,onChannel,editorial:titles.some(headlinePattern)})
  }
  return matches.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||Number(a.mismatch)-Number(b.mismatch)||b.weight-a.weight)
}

// Balance a concrete customer need with editorial examples from cited articles.
// Repeated questions about one feature need not consume all four slots.
function chooseGroups(matches,profile) {
  const picked=[]
  const add=g=>{ if(g&&!picked.includes(g)&&picked.length<4)picked.push(g) }
  const targets=matches.filter(g=>!g.mismatch)
  add(matches.find(g=>g.pinned))
  add(targets[0])
  for(const claim of profile.claims.slice(0,2)) {
    const linked=targets.filter(g=>g.direct.matched.some(c=>c.claim===claim.text && c.words.length>=2))
    add(linked.find(g=>g.safeRows.length)||linked[0])
  }
  for(const g of targets.filter(g=>g.editorial).slice(0,profile.broad?2:1))add(g)
  for(const g of [...targets.filter(g=>g.safeRows.length), ...targets])add(g)
  if(profile.focused)for(const g of matches.filter(g=>g.direct.topical.length>=3 && g.cited.length))add(g)
  if(!picked.length)add(matches[0])
  return picked
}

const questionWord=/如何|哪些|什么|怎么|能否|能不能|是否|谁|为什么|怎么样|会不会|哪种|好不好|哪个|哪里|多久|多少|有没有|[吗呢]$/
const testInstruction=/^(?:请(?:给出|提供|核对|列出|区分|说明|标明|指出|附)|找不到|缺少证据|附原|关于「|选择.+时应该关注什么)/
const scrub = s=>s.replace(/^[「」“”\s]+|[「」“”\s]+$/g,'').replace(/^(?:请问|想了解|想看|如果|关于)/,'').trim()
function readerNeeds(group,project,profile) {
  const industry=project.promptGenCtx?.industry || ''
  const brands=[project.name,...(project.aliases||[]),...(project.competitors||[])].filter(Boolean)
  const parts=group.text.split(/[，。！？；：,?!;]/).map(scrub)
  const clauses=[]
  for (let part of parts) {
    if(!part || testInstruction.test(part)) continue
    if(industry && industry.length>10)part=part.replace(industry,'').trim()
    if(project.name && part.startsWith(project.name))part=part.slice(project.name.length).replace(/^\s*的?\s*/,'')
    part=part.replace(/^(?:再|此外|还有|另外)/,'').replace(/(?:且|而且|同时)(?:成本低|便宜|免费)$/,'')
    if(part.length<4 || part.length>34 || brands.some(b=>norm(part).includes(norm(b))) ||
      !profile.allowed(part) || (!profile.videoWanted&&video.test(part)) || !tokens(part).size ||
      /^(?:第一次选|最容易踩哪些坑|有哪些口碑好的选择|为什么推荐|有什么优缺点|合适吗|怎么样)$/.test(part))continue
    const rank=profile.rank(part)
    const ask=questionWord.test(part)
    const score=rank.score + (ask?3:0)
    clauses.push({text:part,ask,score})
  }
  return clauses.sort((a,b)=>b.score-a.score)
}

function collectGuidance(top,project,profile) {
  const pages=new Map(),angles=new Map(),patterns=new Map(),queries=new Map(),rivals=new Map()
  const concerns=[],subquestions=[],details=[],contrasts=[],traces=[]
  const known=[project.name,...(project.aliases||[]),...(project.competitors||[])].map(norm).filter(Boolean)
  for(const g of top) {
    const urls=[]
    const reasons=[]
    if(g.pinned)reasons.push('已指定原题')
    const needs=readerNeeds(g,project,profile)
    const claim=g.direct.matched.find(c=>profile.allowed(c.claim))
    const keywords=claim?.words.filter(w=>profile.allowed(w)).slice(0,4)||[]
    if(keywords.length)reasons.push('主推特点匹配「'+keywords.join('、')+'」')
    if(g.direct.requested.length)reasons.push('符合写作要求「'+g.direct.requested.slice(0,3).join('、')+'」')
    if(g.direct.assignment.length)reasons.push('与任务相关「'+g.direct.assignment.slice(0,2).join('、')+'」')
    if(g.direct.fit)reasons.push('符合本篇写法')
    if(g.onChannel)reasons.push('有目标渠道的正文引用')
    if(g.rows.length!==g.safeRows.length)reasons.push(g.safeRows.length?'已排除混淆回答':'仅参考读者原题')
    const linkedTerms=[]
    for(const r of g.cited) {
      const title=readableTitle(clean(r.title))
      if(!title || !profile.allowed(title))continue
      if(!pages.has(r.key))pages.set(r.key,{title,url:r.url,angle:titleAngle(title),count:0})
      const entry=pages.get(r.key)
      entry.count++
      urls.push(entry.url)
      if(entry.angle)increment(angles,entry.angle)
      const pattern=headlinePattern(title)
      if(pattern)increment(patterns,pattern)
      const words=hits(norm(title),tokens(g.text)).filter(w=>!known.includes(w)&&profile.allowed(w))
      linkedTerms.push(...words)
    }
    if(urls.length)reasons.push('已选正文引用 '+new Set(urls).size+' 篇')
    const ask=needs.find(x=>x.ask)
    const best=ask && !claim ? ask.text : needs[0]?.text
    if(best)concerns.push(best)
    for(const question of needs.filter(n=>n.ask && (n===ask || keywords.some(k=>norm(n.text).includes(k)))).slice(0,2))
      subquestions.push(question.text+'？')
    if(best && claim && keywords.length>=2 && keywords.some(w=>norm(best).includes(w))) {
      details.push('围绕「'+best+'」说明「'+claim.claim.slice(0,55)+'」具体怎么用')
    }else if(best && linkedTerms.length>=2) {
      const frame=unique(g.cited.map(r=>profile.allowed(r.title)&&headlinePattern(r.title)))[0]
      if(frame)details.push('借鉴「'+frame+'」的写法回应「'+best+'」')
    }
    if(best&&needs[1]&&claim&&keywords.length>=2) {
      const second=needs.find(c=>c.text!==best && (risk.test(c.text)||keywords.some(w=>norm(c.text).includes(w))))
      if(second)contrasts.push('区分「'+best+'」和「'+second.text+'」各自要解决的问题')
    }
    for(const q of g.queries) {
      if(!profile.allowed(q) || q.length<3 || q.length>32 || /[?？!！]/.test(q) ||
        (!profile.videoWanted&&video.test(q)) || known.some(n=>norm(q).includes(n)))continue
      const rank=profile.rank(q)
      const words=tokens(q)
      const shared=hits(norm(g.text),words)
      if(rank.eligible && shared.length && shared.length>=words.size-1)increment(queries,q,rank.score+shared.length)
    }
    for(const name of project.competitors||[]) {
      if(!profile.allowed(name)||!norm(name)||norm(name)===norm(project.name))continue
      const mentions=g.safeRows.filter(a=>(a.competitorsFound||[]).some(x=>norm(x)===norm(name))
        || (!a.competitorsFound && norm(a.answerMarkdown).includes(norm(name))))
      if(mentions.length)increment(rivals,name,1+Number(!norm(g.text).includes(norm(name))))
    }
    traces.push({question:g.text,answerIds:g.rows.map(a=>a.id),urls:unique(urls),reasons})
  }
  return {
    guidance:{
      concerns:unique(concerns),subquestions:unique(subquestions),details:unique(details),contrasts:unique(contrasts),
      keywords:sorted(queries).slice(0,5),angles:sorted(angles).slice(0,3),
      patterns:sorted(patterns).slice(0,2),rivals:sorted(rivals).slice(0,3)
    },
    references:[...pages.values()].sort((a,b)=>b.count-a.count).slice(0,6),traces
  }
}

// The editor keeps answer links and counts locally. writingMaterials filters what goes to the model.
export function buildWritingInsights(rows,refs,project,topic,focus='',context={}) {
  const profile=writingRanker(project,topic,context)
  const batchId=context.task?.batchId
  const scope=batchId ? rows.filter(a=>!a.batchId||a.batchId===batchId) : rows
  const matches=rankGroups(scope,refs,project,focus,profile)
  const top=chooseGroups(matches,profile)
  const {guidance,references,traces}=collectGuidance(top,project,profile)
  const links=top.flatMap(g=>g.links)
  const all=top.flatMap(g=>g.rows)
  const cleanRows=top.flatMap(g=>g.safeRows)
  const cited=links.filter(r=>r.citeType==='cited')
  const opportunities=[]
  if (all.some(a=>a.misidentified)) opportunities.push('首次提及时写全品牌、品类和实际用途，明确服务的对象')
  if (cleanRows.some(a=>!a.mentioned)) opportunities.push('从读者要做的事切入，在关键步骤写出品牌能提供的具体帮助')
  if (cleanRows.some(a=>a.mentioned&&!a.recommended)) opportunities.push('说明什么情况下适合选用，给一个会改变决定的条件')
  if (cited.some(r=>!r.answer.misidentified) && !cited.some(r=>!r.answer.misidentified&&r.brand))
    opportunities.push('补充能独立引用的具体答案，有对应的一手资料时注明出处')
  const limits=[]
  if (!all.length) limits.push('当前主题没有匹配到相关问答')
  if (all.some(a=>a.misidentified)) limits.push('混淆回答只用于识别风险，已排除其检索词、竞品和引用标题')
  if (!references.length&&refs?.length) limits.push('以上原题没有直接引用已选标题，这些标题只用于参考写法。')
  if (guidance.rivals.length) limits.push('同题出现的竞品只作候选，具体能力需要另有事实依据')
  return {
    guidance:{...guidance,opportunities},
    evidence:{
      questions:top.map(g=>({text:g.text,answerIds:g.rows.map(a=>a.id),platforms:[...new Set(g.rows.map(a=>a.platform))]})),
      references,traces,answers:all.length,cited:cited.length,retrieved:links.filter(r=>r.citeType==='retrieved_only').length,
      confused:all.length-cleanRows.length
    },limits
  }
}

// The suggested headline is only an entry point. Its focus always points at
// a real question so the editor can inspect the gap before choosing to write.
export function buildTopicOptions(project,work,rows,claims) {
  const industry=project.promptGenCtx?.industry||''
  const profile=writingRanker(project,industry,{sellingPoints:claims,task:work})
  const scope=rows.filter(a=>!work.batchId||!a.batchId||a.batchId===work.batchId)
  const matches=rankGroups(scope,null,project,'',profile)
  const byStyle=new Map()
  // A cited category question supplies the subject, not a verdict about any
  // competitor. The selection criterion must also occur in a reader question.
  const category=matches.filter(g=>!g.mismatch).flatMap(g=>g.cited).map(r=>{
    const title=readableTitle(clean(r.title))
    const stem=title.match(/^([\p{L}\p{N} .-]{2,18}?)(?:怎么选|哪个好|如何选|怎样选)/u)?.[1]?.trim()
    return stem && profile.allowed(stem) && hits(norm(stem),profile.terms).length
      ? {stem,focus:r.answer.promptText} : null
  }).find(Boolean)
  function propose(option,score) {
    const {title,angle,style}=option
    if(!title || title.length>42 || !profile.allowed(title) || !profile.allowed(angle))return
    const old=byStyle.get(style)
    if(!old || old.score<score || (old.score===score && title<old.title))
      byStyle.set(style,{...option,score})
  }
  for(const g of matches) {
    if(g.mismatch || !g.rows.some(a=>a.misidentified||!a.recommended||!a.mentioned))continue
    const needs=readerNeeds(g,project,profile)
    const lead=needs[0]?.text
    if(!lead || lead.length<6 || lead.length>32)continue
    const claim=g.direct.matched.find(c=>profile.allowed(c.claim) && c.words.length>=2)
    const scenario=needs.find(n=>n.text!==lead && /^(?:给|为|做|用|带|去|在|上|到|从)/.test(n.text) && !n.ask && n.text.length<=16)?.text
    const action=lead.match(/^(.*?)(?:能不能|能否|可不可以)(.+)$/)
    const issue=needs.find(n=>n.ask&&risk.test(n.text))
    const assignment=claim?.claim||''
    const fit=Math.min(6,claim?.words.length||0)
    const reliable=g.safeRows.length>0
    const signal=fit + Math.min(3,g.safeRows.length) + Number(g.cited.length>0)
    let title,style,angle
    if(scenario && !needs[0].ask && claim) {
      title=scenario+'，如何'+lead+'？'
      style='实用教程'
      angle='从「'+scenario+'」开始，写清「'+lead+'」的关键步骤和读者最终拿到的成果'
    } else if(action && claim && action[2].length>=4) {
      const context=action[1]||scenario||project.name
      title=context+'，如何'+action[2]+'？'
      style='场景推荐'
      angle='以「'+action[2]+'」为主线，展示「'+assignment+'」能帮上的具体环节'
      if(category && action[2].length<=16 && reliable){
        propose({title:category.stem+'怎么选？以'+action[2]+'为例',style:'对比评测',
          angle:'围绕「'+action[2]+'」比较选择条件，用「'+assignment+'」解释具体差异',focus:category.focus},30+signal)
      }
    } else if(issue && issue.text.length>=8 && issue.text===lead) {
      title=lead+'？'
      style='深度拆解'
      angle='解释「'+lead+'」背后的实际顾虑'+(claim?'，交代「'+assignment+'」能解决的部分':'，给出读者能观察到的判断依据')
    } else if(needs[0].ask && (comparison.test(lead)||how.test(lead))) {
      title=lead+'？'
      style=comparison.test(lead)?'对比评测':'实用教程'
      angle='回应「'+lead+'」'+(claim?'，把「'+assignment+'」放进具体使用场景':'，用读者关心的实际结果组织内容')
    } else continue
    // Positive uses supported by both selected claims and non-confused answers
    // take precedence over a frequently repeated failure or a generic question.
    const priority=style==='深度拆解'?0 : !claim?10 : !reliable?20 : style==='场景推荐'?50:40
    propose({title,style,angle,focus:g.text},priority+signal)
  }
  return [...byStyle.values()].sort((a,b)=>b.score-a.score).slice(0,3)
    .map(({title,style,angle,focus})=>({title,style,angle,focus}))
}
