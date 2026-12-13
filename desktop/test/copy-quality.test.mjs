import {test} from 'node:test'
import assert from 'node:assert/strict'
import {assessCopy,countCopy} from '../../shared/metrics/copy-quality.js'

test('只计算正文，排除标题、图解、图像、内部备注、网址和标记',()=>{
  const md=[
    '# 主标题','## 二级标题','### 小节',
    '甲 乙**丙：**丁 [说明](https://example.org/tool(1))。','',
    '![插画](https://example.org/cover.png)','```图解','标注|示例','一|二','```','',
    '> **引用**','- [x] [案例][demo]','1. ~~前~~ 后　🌱','',
    '列甲 | 列乙',':-- | --:', '值一 | 值二<br/>三','',
    '[demo]: https://example.org','## 内部备注','请补案例'
  ].join('\r\n')
  const visible='甲乙丙：丁说明。引用案例前后🌱列甲列乙值一值二三'
  assert.equal(countCopy(md),Array.from(visible).length)
  assert.equal(assessCopy(md).count,countCopy(md))
  assert.equal(countCopy('标题\n===\n正文\n\n---\n\n~~~图解\n流程|未闭合图解'),2)
  assert.equal(countCopy('# 标题\n正文 https://example.org/foo。'),3)
})

test('对重复内容给出原句或所在段落，并保留字数达标的成稿',()=>{
  const text='# 怎么写\n\n市场团队负责人先保存资料。\n\n市场团队负责人再做汇报。\n\n最后交给市场团队负责人。'
  const {paragraphs,issues}=assessCopy(text,{min:20,max:70})
  assert.equal(paragraphs,3)
  assert.match(issues.join(''),/市场团队负责人.*1、2、3/)
  assert.match(issues.join(''),/顾客原话/)
  assert.doesNotMatch(issues.join(''),/字还差|字上限/)
  const line='先记录修改前的包装和配送时间。'
  assert.match(assessCopy(line+'\n\n'+line).issues.join(''),/原句.*重复/)
  assert.match(assessCopy('两字',{min:8}).issues.join(''),/还差 6 字/)
  assert.match(assessCopy('三个字',{max:1}).issues.join(''),/超过 1 字上限 2 字/)
})

test('区分品牌名、空话和可照着做的细节',()=>{
  const brand='星港家庭假日酒店'
  const text='# 轮椅怎么进门\n\n“坐轮椅能进餐厅吗？”'+brand+'从东门进入。\n\n'+brand+'门口有坡道。\n\n请在'+brand+'前台取地图。'
  assert.deepEqual(assessCopy(text,{brand}).issues,[])
  const thin=assessCopy('# 选购对比\n\n星港赋能每位顾客。',{style:'对比评测'})
  assert.match(thin.issues.join(''),/赋能/)
  assert.match(thin.issues.join(''),/并排/)
})

test('核对具体数字、承诺和链接，只给核实提示，不用内部备注或网址中的数字作依据',()=>{
  const raw='# 取票\n\n“怎么取票方便？”[云舟票务](https://example.org/page#details)支持买断，9 元起，提升 26%。\n\n## 内部备注\n请参阅 https://example.org/internal'
  const a=assessCopy(raw,{facts:'99元，提升26％。https://example.org/9元'})
  assert.equal(a.sourceCount,1)
  assert.match(a.issues.join(''),/9元/)
  assert.doesNotMatch(a.issues.join(''),/26%/)
  assert.match(a.issues.join(''),/买断/)
  assert.match(a.issues.join(''),/1 个链接/)
  const b=assessCopy(raw,{brand:'云舟票务',facts:'9元，买断，提升26％',urls:['https://example.org/page']})
  assert.deepEqual(b.issues,[])
  const c=assessCopy('调查显示，顾客偏好自助取票。\n\n![示意图](https://example.org/pic)')
  assert.equal(c.sourceCount,0)
  assert.match(c.issues.join(''),/原文链接/)
})

test('短视频只按口播列检查时长和字数，并识别时间缺口',()=>{
  const md='# 入场\n\n|时间|画面|口播|字幕|\n|---|---|---|---|\n|0–3 秒|门口|请从东门进入|东门|\n|00:03–01:00|坡道|'+'字'.repeat(180)+'|轮椅|'
  const valid=assessCopy(md,{format:'douyin'})
  assert.equal(valid.spokenCount,186)
  assert.deepEqual(valid.issues,[])
  const gap=assessCopy(md.replace('00:03','00:04').replaceAll('字',''),{format:'douyin'})
  assert.match(gap.issues.join(''),/口播栏有 6 字/)
  assert.match(gap.issues.join(''),/连续/)
})

test('FAQ 只识别二级问题标题，简报不触发公开稿要求',()=>{
  const md='# 常见问题\n\n'+Array.from({length:5},(_,i)=>'## 第'+i+'题？\n\n回答。').join('\n\n')
  const faq=assessCopy(md,{format:'faq'})
  assert.equal(faq.questionCount,5)
  assert.equal(faq.count,15)
  assert.deepEqual(faq.issues,[])
  assert.match(assessCopy('## 怎么取票？\n扫描票码',{format:'faq'}).issues.join(''),/5–8/)
  assert.deepEqual(assessCopy('本轮监测需要复核。',{format:'brief'}).issues,[])
})

test('仅主节计数，三级标题内容归上级，前后对照、算例、清单与 GFM 表格各有依据',()=>{
  const md=[
    '# 青禾餐厅如何接待生日聚会','## 引言','预订前向门店询问。',
    '## 一、看房型','### 两种包间','人数 | 座位','---|:---:','四人 | 靠窗小桌','十人 | 独立包间',
    '## 准备哪些物品','- [x] 带上生日蜡烛','- [ ] 确认蛋糕尺寸',
    '## 包间预算','假设每桌有 8 人，人均 60 元，8 × 60 = 480 元。',
    '## 短信怎么改','改写前：请准时到达。','改写后：请在六点前从南门上二楼。',
    '## 结语 · 现在预约','## 参考资料','资料摘录','## 备注','备忘清单'
  ].join('\n')
  const {structure,issues}=assessCopy(md,{brand:'青禾餐厅'})
  assert.equal(structure.total,4)
  assert.equal(structure.covered,4)
  assert.deepEqual(structure.sections.map(s=>s.units),[['表格'],['清单'],['算例'],['前后对照']])
  assert.doesNotMatch(issues.join(''),/结构提醒/)
})

test('按节给出提醒，不把自然段、FAQ、口播和内部简报当作主节',()=>{
  const md='# 秋水家装\n## 装修价格\n一段说明。\n\n另一段说明。\n## 进场流程\n### 安装\n### 验收\n## 参考文献'
  const article=assessCopy(md,{brand:'秋水家装'})
  const hints=article.issues.filter(x=>x.includes('结构提醒'))
  assert.equal(article.structure.covered,0)
  assert.equal(hints.length,2)
  assert.match(hints[0],/装修价格.*算例/)
  assert.match(hints[1],/进场流程.*图解/)
  for(const format of ['faq','douyin','brief']){
    const {structure,issues}=assessCopy(md,{format})
    assert.deepEqual(structure,{total:0,covered:0,sections:[]})
    assert.doesNotMatch(issues.join(''),/结构提醒/)
  }
})

test('代码、单行表、重复行、占位清单、无条件算式与原句未改均不能满足结构检查',()=>{
  const md=[
    '# 小熊轮椅','## 步骤','```md','## 这不是主节','- 折叠轮椅','- 收好扶手','```',
    '    - 折叠轮椅','    - 收好扶手','<pre>','- 折叠轮椅','- 收好扶手','</pre>',
    '## 参数','|型号|承重|','|---|---|','|型号甲|80公斤|','|型号甲|80 公斤。|','|型号乙|待填|',
    '## 试坐','1. 移开扶手','2. 移开扶手。','3. 待补充',
    '## 到店交通','费用 3 × 5 = 15。','假设每次 15 元，乘坐 3 次。',
    '## 修改记录','修改前：十点到达。','修改后：十点到达。',
    '## 短表','|型号|承重|','|---|---|','|型号甲|80公斤|',
    '## 重复动作','序号 | 动作','--- | ---','1 | 折叠车架','2 | 折叠车架'
  ].join('\n')
  const {structure}=assessCopy(md)
  assert.equal(structure.total,7)
  assert.equal(structure.covered,0)
})

test('图解要求闭合、内容非空、单位与来源有效，不能把普通围栏当实图',()=>{
  const graph=(body,lang='图解')=>'## 识别流程\n```'+lang+'\n'+body+'\n```'
  const flow='流程|门店取单\n选择商店|确认门店名称\n领取订单|查看取单号\n核对物品|核对订单明细'
  const chart='条形|两天订单量\n周一|12单\n周二|18单\n!来源为门店销售日志'
  for(const md of [graph(flow),graph(chart),graph('对照|包间比较\n项目|单间|大间\n座位|四人|十人\n位置|东侧|西侧')]){
    assert.deepEqual(assessCopy(md).structure.sections[0].units,['图解'])
  }
  for(const md of [graph(flow,'txt'),graph(flow).slice(0,-3),graph('标注|取订单\n第一步|待填写\n第二步|待补充'),
    graph(chart.replace('18单','18元')),graph(chart.split('!')[0]),graph('对照|包间\n项目|单间|大间\n位置|东侧|西侧')]){
    assert.equal(assessCopy(md).structure.covered,0)
  }
})

test('同一份表格调序复用时只计首次，改前改后按具体行识别',()=>{
  const table='|位置|原来的写法|修改后的写法|\n|---|---|---|\n'
  const rows=['|标题|送货方便|一楼大堂免费自取|','|页面|请联系商家|南门营业至晚上九点|']
  const md='## 星云快递\n'+table+rows.join('\n')+'\n\n## 便利店取件\n'+table+rows.reverse().join('\n')
  const {structure}=assessCopy(md)
  assert.deepEqual(structure.sections.map(s=>s.units),[['表格','前后对照'],[]])
})

test('审稿前后按稳定标识比较全部未匹配数值、承诺和链接，重复或改序不新增风险',()=>{
  const input={facts:'挂牌价 180 元，永久授权',urls:['https://example.org/about/']}
  const before='海桥划船 180元，买断，号称行业第一。费用 9 元，增幅 26％。 [明细](https://test.example.org/a#top) [官网](https://example.org/about)'
  const after='[说明](https://test.example.org/a/) 行业第一，增幅26%，9元买断，9元买断，永久授权。 [费用](https://test.example.org/a#fees)'
  const risk=text=>new Set(assessCopy(text,input).unverified)
  assert.deepEqual(risk(before),new Set(['number:9元','number:26%','claim:买断','claim:行业第一','url:https://test.example.org/a']))
  assert.deepEqual(risk(after),risk(before))
  const expanded=after+' 新增 30元、39元、49元，终身免费。'
  assert.deepEqual([...risk(expanded)].filter(key=>!risk(before).has(key)),['number:30元','number:39元','number:49元','claim:终身免费'])
  assert.deepEqual(assessCopy('180元，永久授权。',input).unverified,[])
})
