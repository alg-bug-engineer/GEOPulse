import {it} from 'node:test'
import assert from 'node:assert/strict'
import {writingStandard,standardVersion,formats,stagePrompt} from '../../shared/prompts/writing-standard.js'
import {compose} from '../../shared/prompts/writing-flow.js'

const settings={topic:'家庭成员如何记录两只猫的用餐',format:'article',style:'实用教程',channel:'微信公众号',
  sellingPoints:'可以按名字记录喂食时间和克数',figure:'无图',mode:'deep',lengthPreset:'custom',targetWords:500,urls:[]}
const first='# 两只猫的用餐记录\n\n碗边记可以按名字记录。\n\n## 谁吃了早饭\n\n'
const list='1. 打开对应名字的记录。\n2. 记下时间和克数。'
const draft=first+'记录。'.repeat(145)+'\n\n'+list
function run(replies,overrides={}){
  const calls=[]
  const result=compose({input:{...settings,...overrides},project:{name:'碗边记'},refs:[],work:{},insights:{},previous:'',
    async generate(req){calls.push(req);return replies[calls.length-1]}})
  return {calls,result}
}

it('按体裁选用规则，所有阶段沿用版本，不携带其他品牌、参考标题或私有素材',()=>{
  for(const [format,f] of Object.entries(formats))for(const style of Object.keys(f.styles)){
    const rule=writingStandard({...settings,format,style})
    for(const phase of ['draft_plan','draft_gen','draft_review']){
      const prompt=stagePrompt(rule,phase)
      assert.ok(prompt.includes(rule.text))
      assert.ok(prompt.includes(f.styles[style]))
      assert.doesNotMatch(prompt,/碗边记|BrandCiteLab|按名字记录|本地买断|流程\|图题/)
      assert.equal(prompt.includes('每个主体二级小节'),format==='article')
      assert.equal(prompt.includes('60 秒可拍'),format==='douyin')
      assert.equal(prompt.includes('5 至 8 组'),format==='faq')
      assert.equal(prompt.includes('仅供团队内部'),format==='brief')
    }
  }
})

it('策划、成稿、审稿与历史快照同源，局部结构提醒只在审稿传递',async()=>{
  const raw=first+'没有步骤。'.repeat(96)
  const {result,calls}=run(['内部提纲',raw,JSON.stringify({markdown:draft})])
  const out=await result
  assert.deepEqual(calls.map(c=>c.kind),['draft_plan','draft_gen','draft_review'])
  assert.equal(out.standard.version,standardVersion)
  assert.equal(out.standard.text,writingStandard(settings).text)
  for(const c of calls)assert.ok(c.system.includes(out.standard.text))
  assert.match(JSON.parse(calls[2].user).本机检查建议.join(''),/谁吃了早饭/)
  assert.equal(out.report.structure.covered,1)
  assert.equal(out.body,draft)
  assert.doesNotMatch(out.body,/内部提纲|写作标准|结构提醒/)
})

it('换模型回放 Markdown、中文引导语和 JSON 时得到同一正文。直接写稿仅一次',async()=>{
  const raw=[draft,'以下是正文：\n```markdown\n'+draft+'\n```',JSON.stringify({content:draft.replaceAll('#','＃')})]
  for(const [i,text] of raw.entries()){
    const {result,calls}=run([text],{mode:'quick',model:'fixture-'+i})
    assert.equal((await result).body,draft)
    assert.equal(calls.length,1)
  }
})

it('即使篇幅合格，终审也不能无声删除结构或新增资料外的链接、价格和承诺',async()=>{
  for(const next of [draft.replace(list,'早饭时间需要核对。'),draft+'\n[活动](https://example.org/offer)', draft+'\n月费只需39元。',draft+'\n终身免费。']){
    const out=await run(['提纲',draft,next]).result
    assert.equal(out.body,draft)
    assert.match(out.warnings.join(''),/保留原稿/)
    assert.equal(out.used,3)
  }
})

it('修订可引用已选的来源，缺结构不补造事实、不加调用',async()=>{
  const url='https://example.org/cats'
  const next=draft+'\n[说明]('+url+')'
  assert.equal((await run(['提纲',draft,next],{urls:[url]}).result).body,next)
  const raw=draft.replace(list,'核对记录。')
  const output=await run([raw],{mode:'quick'}).result
  assert.equal(output.body,raw)
  assert.equal(output.used,1)
  assert.match(output.warnings.join(''),/1 个小节/)
})

it('多段写作沿用单份规范，按段核对，不把别节缺口发给当前段',async()=>{
  const a=first+'甲'.repeat(1900)
  const b='## 谁喂了晚饭\n\n'+'乙'.repeat(1900)+'\n\n'+list
  const {result,calls}=run(['提纲',JSON.stringify({article:a}),'好的，以下是正文：\n```markdown\n'+b+'\n```',a+'\n\n'+list,b],{targetWords:4000})
  const output=await result
  assert.equal(calls.length,5)
  assert.ok(calls.every(c=>c.system.includes(output.standard.text)))
  assert.match(JSON.parse(calls[3].user).本机检查建议.join(''),/谁吃了早饭/)
  assert.doesNotMatch(JSON.parse(calls[4].user).本机检查建议.join(''),/谁吃了早饭/)
  assert.equal(output.report.structure.covered,2)
})

it('文本分块拼接到正文，推理内容不传到策划、成稿与审稿',async()=>{
  const {result,calls}=run(['<think>内部文字</think>先介绍记录方法',[
    {type:'reasoning',text:'内部文字'},{type:'text',text:first},{type:'output_text',text:draft.slice(first.length)}
  ],draft])
  const out=await result
  assert.equal(out.outline,'先介绍记录方法')
  assert.equal(out.initial,draft)
  assert.doesNotMatch(JSON.stringify([calls,out]),/内部文字/)
  await assert.rejects(run(['<think>未闭合',draft,draft]).result,/思考区块/)
})

it('无图时缺失流程结构只建议清单。终审新增 FAQ 的表格问题则回退',async()=>{
  const raw=draft.replace('谁吃了早饭','记录流程').replace(list,'记住时间。')
  const {result,calls}=run(['提纲',raw,raw])
  await result
  const issues=JSON.parse(calls[2].user).本机检查建议.join('')
  assert.match(issues,/清单/)
  assert.doesNotMatch(issues,/图解/)
  const faq='# 碗边记常见问题\n\n'+Array.from('甲乙丙丁戊',name=>'## '+name+'怎么记录？\n\n按名字分档，分别记录用餐时间和克数。').join('\n\n')
  const revised=faq+'\n\n|记录|用量|\n|---|---|\n|早餐|一份|'
  const {body,warnings}=await run(['提纲',faq,revised],{format:'faq',style:'使用支持'}).result
  assert.equal(body,faq)
  assert.match(warnings.join(''),/稿型问题/)
})
