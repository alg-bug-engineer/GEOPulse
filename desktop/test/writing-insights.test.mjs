import assert from 'node:assert/strict'
import test from 'node:test'
import {buildWritingInsights} from '../../shared/metrics/writing-insights.js'

const project = {name:'云岚', aliases:['云岚服务'], competitors:['星河', '未提及', '错误品牌']}
const url = 'https://example.com/a'
const row = {id:'A',platform:'豆包',promptText:'电动轮椅怎么选？',mentioned:false, competitorsFound:['星河'],
  fanoutQueries:['电动轮椅选购']}
const citation = {url,title:'电动轮椅怎么选？',citeType:'cited'}

test('限于选中的正文引用，按每个回答中的网页去重，保留可回查的问答信息', () => {
  const first = {...row,citations:[{...citation,url:url+'#1'}, citation,
    {...citation,url:url+'/b',title:'未勾选的文章'},
    {...citation,url:url+'/c',title:'检索资料选购教程',citeType:'retrieved_only'}]}
  const second = {...row,id:'B',platform:'元宝',citations:[{...citation,url:url+'?utm_source=test'}]}
  const rows = [first, second, {...first,id:'C',status:'error'}, {...first,id:'D',promptText:'奶粉怎么选？',fanoutQueries:[]}]
  const {guidance,evidence} = buildWritingInsights(rows,[{url},{url:url+'/c'}],project,'电动轮椅比较')
  assert.equal(evidence.answers,2)
  assert.equal(evidence.cited,3)
  assert.equal(evidence.retrieved,1)
  assert.deepEqual(evidence.questions,[{text:row.promptText,answerIds:['A','B'],platforms:['豆包','元宝']}])
  assert.equal(evidence.references.length,1)
  assert.equal(evidence.references[0].count,2)
  assert.equal(evidence.references[0].title,citation.title)
  assert.deepEqual(guidance.angles,[evidence.references[0].angle])
  assert.deepEqual(guidance.rivals,['星河'])
  assert.ok(guidance.opportunities.length)
  assert.ok(!JSON.stringify(guidance).includes(url))
})

test('混淆回答与仅检索标题都不能贡献竞品或选题角度', () => {
  const mistaken = {...row,misidentified:true,citations:[citation],competitorsFound:['错误品牌']}
  const clean = {...row,id:'B',competitorsFound:[],fanoutQueries:[],
    citations:[{...citation,citeType:'retrieved_only'}, {...citation,title:''}]}
  const {guidance,evidence,limits} = buildWritingInsights([mistaken,clean],[{url}],project,'电动轮椅')
  assert.equal(evidence.confused,1)
  assert.equal(evidence.references.length,0)
  assert.deepEqual(guidance.rivals,[])
  assert.deepEqual(guidance.angles,[])
  assert.deepEqual(guidance.keywords,[])
  assert.ok(limits.some(x=>x.includes('混淆')))
})

test('非目标的价格、授权、买断等词不会变成写作要求，保留用户主动选的方向', () => {
  const rows = [{...row,promptText:'GEO 工具预算怎么选，本地买断与订阅授权哪个划算？',
    fanoutQueries:['GEO 预算 买断','GEO 预算 订阅','GEO 预算 费用','GEO 买断'],
    citations:[{...citation,title:'GEO 工具买断的价格'}]}]
  const guidance = topic => buildWritingInsights(rows,[{url}],project,topic).guidance
  assert.doesNotMatch(JSON.stringify(guidance('GEO 工具对比')), /买断|订阅|授权|预算|价格|费用|划算/)
  assert.doesNotMatch(JSON.stringify(guidance('GEO 预算比较')), /买断|订阅|授权/)
  assert.ok(guidance('GEO 预算比较').keywords.includes('GEO 预算 费用'))
  assert.ok(guidance('GEO 买断').keywords.includes('GEO 买断'))
})

test('本地服务保留地理语义，能处理未匹配的主题及用户指定的原题', () => {
  const local = {...row,promptText:'本地家政怎么选？',fanoutQueries:['本地家政选购']}
  const {guidance} = buildWritingInsights([row,local],[],project,'本地家政')
  assert.ok(guidance.concerns.some(x=>x.includes('本地家政')))
  const none = buildWritingInsights([row,local],[],project,'游泳培训')
  assert.equal(none.evidence.answers,0)
  assert.deepEqual(none.guidance.rivals,[])
  const pinned = buildWritingInsights([row,local],[],project,'游泳培训',local.promptText)
  assert.deepEqual(pinned.evidence.questions.map(q=>q.text),[local.promptText])
})

test('从有正文引用的标题提炼结构，不复制原题、定价说法或检索结果',()=>{
  const rows=[{...row,citations:[
    {...citation,title:'电动轮椅哪个好？通勤车型对比盘点'},
    {...citation,url:url+'/b',title:'电动轮椅买断避坑教程'},
    {...citation,url:url+'/c',title:'电动轮椅实测指南',citeType:'retrieved_only'}
  ]}]
  const {guidance}=buildWritingInsights(rows,rows[0].citations,project,'电动轮椅')
  assert.deepEqual(guidance.patterns,['品类选购提问 + 可比较的选项'])
  assert.doesNotMatch(JSON.stringify(guidance),/买断|通勤车型对比盘点|实测指南/)
})

import { buildTopicOptions } from '../../shared/metrics/writing-insights.js'
import { draftSources } from '../../shared/metrics/draft-sources.js'

const category='城市通勤户外折叠电动轮椅'
const mobility={...project,promptGenCtx:{industry:category}}
const task={batchId:'b',title:'消除品牌混淆，补足通勤出行场景',why:'顾客咨询上下地铁',targetChannels:'知乎'}
const features=['上下地铁可单手折叠车架','支持拆卸电池与分开搬运']
const scenario={...row,batchId:'b',id:'ride',promptText:'云岚的通勤轮椅能不能单手折叠车架？上下地铁时会不会需要其他人帮忙？',fanoutQueries:[]}
const delivery={...scenario,id:'lift',promptText:'给长辈搬运轮椅，云岚能不能拆卸电池，再分开搬运电池和车架？',misidentified:true,
  citations:[{...citation,url:url+'/bad',title:'错误品牌出行攻略'}],fanoutQueries:['错误品牌使用步骤'],competitorsFound:['错误品牌']}
const selection={...scenario,id:'guide',promptText:'电动轮椅怎么选？',fanoutQueries:['电动轮椅推荐'],citations:[citation]}
const boilerplate=Array.from({length:5},(_,i)=>({...row,batchId:'b',id:'extra'+i,promptText:'想了解'+category+'，有哪些抖音视频'+i+'？',fanoutQueries:[]}))
const pool=[...boilerplate,scenario,delivery,selection]
const context={sellingPoints:features,style:'场景推荐',channel:'知乎',direction:'上下地铁',task}

test('同一品类看所选特点与具体追问，混淆样本只保留原题，编辑能回溯正文链接',()=>{
  const x=buildWritingInsights(pool,[citation],mobility,category,'',context)
  assert.ok(x.guidance.subquestions.some(t=>t.includes('折叠车架')))
  assert.ok(x.guidance.details.some(t=>t.includes('电池')))
  assert.ok(x.guidance.contrasts.length)
  assert.ok(x.evidence.traces.find(t=>t.answerIds.includes('ride')).reasons.some(t=>t.includes('地铁')))
  assert.ok(x.evidence.traces.find(t=>t.answerIds.includes('lift')).reasons.some(t=>t.includes('仅参考')))
  assert.deepEqual(x.evidence.traces.find(t=>t.answerIds.includes('guide')).urls,[url])
  assert.doesNotMatch(JSON.stringify(x.guidance),/抖音|错误品牌|户外折叠电动轮椅/)
  assert.ok(!x.evidence.questions.some(q=>q.text.includes('抖音')))
  const y=buildWritingInsights(pool,[],mobility,category,'',{sellingPoints:features[1]})
  assert.equal(y.evidence.questions[0].text,delivery.promptText)
  const z=buildWritingInsights(pool,[citation],mobility,'游泳培训','',context)
  assert.equal(z.evidence.answers,0)
})

test('从原题与可靠标题提炼不同写法，原题可回查，跨轮、混淆回答和外加收费词不会污染选题',()=>{
  const options=buildTopicOptions(mobility,task,[...pool,{...scenario,batchId:'old',promptText:'买断这种设备多少钱？'}],features)
  assert.ok(options.length>=2)
  assert.equal(new Set(options.map(x=>x.style)).size,options.length)
  assert.ok(options.every(x=>x.angle&&x.title&&pool.some(a=>a.promptText===x.focus)))
  assert.ok(options.some(x=>x.style==='对比评测' && x.title.includes('单手折叠')))
  assert.doesNotMatch(JSON.stringify(options), /错误品牌|买断|抖音|GEO|本地授权/)
})

test('参考文章按已选特点和题意排序，不能从仅检索、失败、混淆或其他项目借标题',()=>{
  const battery={...delivery,misidentified:false,citations:[{...citation,url:url+'/battery',title:'轮椅分开搬运，怎么拆卸电池？'}]}
  const tall={...scenario,citations:[{...citation,url:url+'/fold',title:'上下地铁只需单手折叠车架'}]}
  const rows=[...Array.from({length:8},(_,i)=>({...selection,id:'general'+i})),battery,tall,delivery,
    {...tall,status:'failed',id:'failed'},
    {...tall,projectId:'another',id:'elsewhere'},
    {...tall,citations:[{...citation,citeType:'retrieved_only',url:url+'/secret'}]}]
  const refs=sellingPoints=>draftSources(rows,{...task,projectId:'this',title:category,sellingPoints,project:mobility})
  assert.equal(refs(features[0])[0].url,url+'/fold')
  assert.equal(refs(features[1])[0].url,url+'/battery')
  const chosen=refs(features[0])
  assert.equal(chosen[0].count,1)
  assert.ok(chosen.every(r=>r.url!==url+'/bad' && r.url!==url+'/secret'))
})

test('具体主题在多个已选特点中只保留相关材料，优先给出同渠道题目并限定任务轮次',()=>{
  const sheets=[
    {...scenario,id:'common',promptText:'给家人搬轮椅，电池和车架为什么需要分开搬运？',citations:[{...citation,url:url+'/phone',title:'分开搬运电池和车架的方法',channelCategory:'公众号'}]},
    {...scenario,id:'zhihu',promptText:'乘车途中，如何分开搬运电池和车架？',citations:[{...citation,url:url+'/zhihu',title:'分开搬运电池和车架的方法',channelCategory:'知乎'}]},
    {...delivery,id:'previous',batchId:'old'},scenario,
  ]
  const refs=sheets.flatMap(a=>a.citations||[])
  const result=buildWritingInsights(sheets,refs,mobility,'分开搬运电池和车架','',{...context,direction:''})
  assert.deepEqual(result.evidence.questions[0].answerIds,['zhihu'])
  assert.ok(result.evidence.traces[0].reasons.some(t=>t.includes('目标渠道')))
  assert.equal(result.evidence.answers,2)
  assert.doesNotMatch(JSON.stringify(result.guidance),/单手折叠|地铁|买断/)
})
