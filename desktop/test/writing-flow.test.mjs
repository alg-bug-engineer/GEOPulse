import { it } from 'node:test'
import assert from 'node:assert/strict'
import { buildWritingInsights } from '../../shared/metrics/writing-insights.js'
import { compose } from '../../shared/prompts/writing-flow.js'
import { writingBudget, writingMaterials } from '../../shared/prompts/writing-plan.js'

const defaults = {
  format: 'article', style: '实用教程', channel: '官网', topic: '怎么选儿童书桌',
  sellingPoints: '桌面可调高度', urls: [], figure: '无图', lengthPreset: 'standard', mode: 'quick'
}
const long = { mode: 'deep', lengthPreset: 'custom', targetWords: 4000 }
const outline = '先演示坐姿，再按身高调节桌面'
const section = (name, size) => '## ' + name + '\n\n' + name[0].repeat(size)
const article = (name, size) => '# 儿童书桌怎么选\n\n' + section(name, size)

// Replay model outputs in order. Record requests outside compose because a
// failed generation or review can intentionally be caught to salvage a draft.
function replay(overrides, replies, context = {}) {
  const requests = []
  const input = {...defaults, ...overrides}
  const run = () => compose({
    project: {name:'纸舟'}, work: {}, refs: [], insights: {}, previous: '', input, ...context,
    async generate({kind, step, total, user}) {
      const reply = replies[requests.length]
      requests.push({kind, step, total, data:JSON.parse(user)})
      if (reply instanceof Error) throw reply
      return reply
    }
  })
  return {run, requests}
}

it('长文调用预算随分段增长，深度模式另算一次提纲和每段审稿', () => {
  for (const [preset, targetWords, parts] of [
    ['short', 0, 1], ['standard', 0, 1], ['inDepth', 0, 2], ['comparison', 0, 2], ['feature', 0, 3],
    ['custom', 400, 1], ['custom', 2200, 1], ['custom', 2201, 2], ['custom', 12000, 6]
  ]) {
    const input = {...defaults, lengthPreset:preset, targetWords}
    const budget = writingBudget(input)
    assert.ok(budget.valid && budget.min <= budget.aim && budget.aim <= budget.max)
    assert.equal(budget.parts,parts)
    assert.equal(budget.calls,parts)
    assert.equal(writingBudget({...input,mode:'deep'}).calls,1 + parts * 2)
  }
})

it('非法字数、空选题、文体不对应时，在调用模型之前拒绝', async () => {
  for (const invalid of [{topic:' '},{style:'双人问答'},...[399, 12001, 400.5, NaN].map(targetWords => ({targetWords}))]) {
    const {run, requests} = replay({...long,...invalid}, [])
    await assert.rejects(run)
    assert.equal(requests.length,0)
  }
})

it('写作素材仅取已选的有效引用，用户没有选择的授权词、身份信息和原回答不发送', async () => {
  const urls = ['https://desk.example/post','https://wrong.example','https://missing.example']
  const refs = [
    {url:urls[0], title:'儿童书桌选购，永久授权', domain:'desk.example', count:4, confused:1, context:'整段回答'},
    {url:urls[1], title:'混淆资料',count:2,confused:2},
    {url:urls[2], title:'', count:5},
    {url:'https://elsewhere.example',title:'未选资料'}
  ]
  const insights = {
    evidence:{questions:[{text:'怎么调桌面？ contact@example.com 13900000000 https://elsewhere.example/card'},{text:'买断'}]},
    guidance:{subquestions:['哪种坐姿舒服？','哪种坐姿舒服？'], details:['滑轨位置'], rivals:[]}
  }
  const settings = {urls,anchor:urls[0],mode:'deep',notes:'顾客家中用的是同款升降椅'}
  const draft = article('坐姿',1800)
  const {run,requests} = replay(settings,[outline,draft,draft],{refs,insights,previous:'上次旧稿'})
  await run()
  assert.equal(requests.length,3)
  for (const {data} of requests) {
    const materials = data.创作素材
    assert.equal(materials.同题参考标题.length,1)
    assert.equal(materials.同题参考标题[0].重点借鉴,true)
    assert.match(data.重点借鉴标题,/儿童书桌/)
    assert.match(materials.顾客问题[0],/调桌面/)
    assert.equal(new Set(materials.内容切口).size,materials.内容切口.length)
    assert.equal(data.补充事实和原文摘录,settings.notes)
    assert.doesNotMatch(JSON.stringify(data),/混淆资料|未选资料|整段回答|上次旧稿|contact@|13900000000|elsewhere|买断|永久授权/)
  }
  const optedIn = writingMaterials({...settings, topic:'永久授权'},refs,insights)
  assert.match(optedIn.同题参考标题[0].标题,/永久授权/)
})

it('从原题提取的读者需求不能把已脱敏的号码重新带入任何一次调用', async () => {
  const project = {name:'纸舟'}
  const rows = [{id:'example', promptText:'怎么挑儿童书桌请联系13900000000？', citations:[]}]
  const insights = buildWritingInsights(rows,[],project,defaults.topic,'',{...defaults,project,task:{}})
  const draft = article('演示',1900)
  const {run, requests} = replay({mode:'deep'},[outline,draft,draft], {project,insights})
  await run()
  for (const {data} of requests) {
    assert.match(JSON.stringify(data.创作素材),/儿童书桌/)
    assert.doesNotMatch(JSON.stringify(data),/13900000000/)
  }
})

it('深度分段创作传递提纲、上文和实际字数，按段审稿，合并时只留一个总标题', async () => {
  const first = article('坐姿',1800), second = article('高度',2200)
  const {run, requests} = replay({...long,headline:'从坐姿选书桌',rewrite:true},
    [outline,first,second,article('坐垫',1850),section('调节',2150)], {previous:'原稿保留的段落'})
  const result = await run()
  assert.deepEqual(requests.map(r=>r.kind),['draft_plan','draft_gen','draft_gen','draft_review','draft_review'])
  assert.ok(requests.every((r,i)=>r.step===i+1 && r.total===result.budget.calls))
  assert.equal(result.used,requests.length)
  assert.equal(result.reviewed,2)
  assert.ok(result.complete)
  assert.equal(result.outline,outline)
  assert.ok(requests.slice(1).every(r=>r.data.内部提纲===outline))
  assert.equal(requests[1].data.上版,'原稿保留的段落')
  const tail = requests[2].data.衔接上文
  assert.ok(tail && tail.length < first.length && first.endsWith(tail))
  assert.deepEqual(requests.slice(3).map(r=>r.data.当前部分正文计数),[1800,2200])
  assert.deepEqual(requests.slice(3).map(r=>r.data.本部分目标),[2000,2200])
  assert.ok(requests.slice(3).every(({data})=>data.全文正文计数===4000 && !data.上版))
  assert.match(result.initial,/## 坐姿[\s\S]+## 高度/)
  assert.match(result.body,/^# 从坐姿选书桌[\s\S]+## 坐垫[\s\S]+## 调节/)
  assert.equal(result.body.match(/^# /gm).length,1)
  assert.ok(!result.body.includes(outline))
  assert.equal(result.report.count,4000)
})

it('快速模式直接生成到最大自定义篇幅，不额外调用策划或审稿', async () => {
  const {run,requests} = replay({...long,targetWords:12000,mode:'quick'},
    Array.from('甲乙丙丁戊己',name=>article(name,2000)))
  const result = await run()
  assert.equal(result.report.count,12000)
  assert.equal(result.used,6)
  assert.equal(result.reviewed,0)
  assert.ok(requests.every(r=>r.kind==='draft_gen' && r.total===6))
  assert.equal(result.body,result.initial)
})

it('篇幅不足保留正文且只提示编辑，不用图解、标题或来源网址补足字数', async () => {
  const raw = article('说明',700)+'\n\n[操作说明](https://guide.example/'+ 'a'.repeat(200)+')' +
    '\n\n```图解\n标注|调节高度\n准备|拉开抽屉\n查看|刻度\n```'
  const {run,requests} = replay({lengthPreset:'short',figure:'标注'},[raw])
  const result = await run()
  assert.equal(result.report.count,704)
  assert.equal(result.body,raw)
  assert.ok(result.warnings.length)
  assert.equal(requests.length,1)
})

it('无可保存正文时直接返回失败，不隐式重试或沿用旧稿', async () => {
  for (const replies of [[new Error('取消')],[outline,'   '],[outline,'只有一句话']]) {
    const {run,requests} = replay({...long,rewrite:true}, replies, {previous:article('旧稿',1900)})
    await assert.rejects(run)
    assert.equal(requests.length,replies.length)
  }
})

it('后续分段中断时保留有效正文，标记未完成，停止后续审稿', async () => {
  const first = article('坐姿',1800)
  for (const failed of [new Error('连接中断'), '无效片段', section('下一节',1700)+'\n\n```图解\n流程|错误']) {
    const {run,requests} = replay(long,[outline,first,failed])
    const result = await run()
    assert.equal(result.complete,false)
    assert.equal(result.body,first)
    assert.equal(result.report.count,1800)
    assert.ok(result.warnings.length>0)
    assert.equal(requests.length,3)
    assert.equal(result.reviewed,0)
  }
})

it('后段中断时可保留短首段，未完稿不受整篇最低长度限制', async () => {
  const first = article('坐姿',200)
  const result = await replay(long,[outline, first, new Error('中断')]).run()
  assert.equal(result.complete,false)
  assert.equal(result.body,first)
  assert.equal(result.report.count,200)
  assert.ok(result.warnings.length)
})

it('后段审稿夹入占位符时仍返回可用正文，成稿只允许一个一级标题', async () => {
  const first = article('坐姿',2000), second = section('高度',2000)
  for (const extra of ['[图解]', '[数据表]', '# 多余总标题']) {
    const result = await replay(long,[outline, first, second, first, second+'\n\n'+extra]).run()
    assert.ok(result.complete)
    assert.equal(result.body.match(/^# /gm).length,1)
    assert.doesNotMatch(result.body,/\[(图解|数据表)\]/)
    assert.ok(result.body.includes(second))
  }
})

it('审稿出错时已修订段落与未修订正文均保留', async () => {
  const second = section('高度',2000)
  const {run} = replay(long,[outline,article('坐姿',2000),second,article('座椅',2000),new Error('取消')])
  const result = await run()
  assert.ok(result.complete && result.warnings.length)
  assert.equal(result.body,article('座椅',2000)+'\n\n'+second)
  assert.equal(result.reviewed,1)
  assert.equal(result.used,5)
})

it('审稿后单段缩水或合并超出全篇范围，回退至篇幅更合适的初稿', async () => {
  for (const [input,replies,count] of [
    [{mode:'deep'},[outline,article('原始',1900),article('缩水',600)],1900],
    [long,[outline,article('甲',2000),section('乙',2000),article('丙',2300),section('丁',2300)],4000]
  ]) {
    const result = await replay(input,replies).run()
    assert.equal(result.body,result.initial)
    assert.equal(result.report.count,count)
    assert.ok(result.warnings.length)
  }
})

it('FAQ、短视频和简报采用各自交付格式，不继承文章篇幅或图解', async () => {
  const faq = Array.from('甲乙丙丁戊',name=>section(name+'怎么选？',30)).join('\n\n')
  const video = '|时间|镜头画面|口播|字幕|\n|---|---|---|---|\n|0–60|桌面|'+ '讲解'.repeat(100)+'|调节高度|'
  for (const [format,style,content] of [['faq','使用支持',faq],['douyin','实拍演示',video],['brief','团队协作','交付实物'.repeat(40)]]) {
    const raw = '# 产品介绍\n\n'+content+'\n\n```图解\n流程|多余图\n```'
    const input = {...long,format,style,figure:'自动'}
    const {run,requests} = replay(input,[outline,raw,raw])
    const result = await run()
    assert.equal(result.budget.aim,0)
    assert.equal(result.budget.parts,1)
    assert.equal(result.used,3)
    assert.equal(requests[0].data.文体,style)
    assert.doesNotMatch(result.body,/多余图/)
    if (format==='faq') assert.equal(result.report.questionCount,5)
    if (format==='douyin') assert.equal(result.report.spokenCount,200)
    if (format!=='brief') await assert.rejects(replay({format,style},[article('普通文章',600)]).run)
  }
})
