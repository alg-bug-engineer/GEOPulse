import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createDoubaoSseParser } from '../../shared/adapters/doubao-sse-parser.js'
import { normalizeCitationUrl, dedupeCitations } from '../../shared/parsers/citation-normalizer.js'
import { classifyCitation } from '../../shared/parsers/channel-classifier.js'
import { heuristicEvaluateAnswer, computeOverviewMetrics } from '../../shared/metrics/four-dim-scorer.js'
import {
  aggregateSourceChannels,
  aggregateFormatStats,
  aggregateCitationGaps,
  aggregateEntityMatrix
} from '../../shared/metrics/gap-aggregator.js'

describe('doubao-sse-parser', () => {
  it('reconstructs markdown blocks, thinking text, fanout queries and retrieved urls', () => {
    const parser = createDoubaoSseParser()
    const frames = [
      {
        event_type: 2001,
        event_data: JSON.stringify({
          message_id: 'm1',
          patch_op: [
            {
              patch_type: 1,
              patch_value: {
                content_block: [
                  { block_type: 10040, block_id: 't1', content: { thinking_block: { text: '检索轻便电动轮椅' } } },
                  {
                    block_type: 10040,
                    block_id: 's1',
                    content: {
                      search_block: {
                        queries: ['12.8kg 碳纤维轮椅'],
                        video_results:[{video:{share_url:'https://www.douyin.com/video/456',title:'测评'}}],
                        results: [{ url: 'https://www.douyin.com/video/123', title: '抖音实测' }]
                      }
                    }
                  },
                  { block_type: 10000, block_id: 'b1', content: { text_block: { text: '第一段：' } } }
                ]
              }
            }
          ]
        })
      },
      {
        event_type: 2001,
        event_data: JSON.stringify({
          message_id: 'm1',
          patch_op: [
            {
              patch_type: 1,
              patch_value: {
                content_block: [
                  { block_type: 10000, block_id: 'b1', content: { text_block: { text: '舒途碳纤维轮椅仅 12.8kg。' } } },
                  { block_type: 10000, block_id: 'b2', content: { text_block: { text: '第二段：可上高铁。' } } }
                ]
              }
            }
          ]
        })
      },
      { event_type: 2003, event_data: '{}' }
    ]

    const raw = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('')
    const res = parser.parseFullSseBody(raw)
    assert.equal(res.isDoneToken, true)
    assert.equal(res.valid, true)
    assert.equal(res.answerText, '第一段：舒途碳纤维轮椅仅 12.8kg。\n\n第二段：可上高铁。')
    assert.equal(res.thinkingText, '检索轻便电动轮椅')
    assert.deepEqual(res.fanoutQueries, ['12.8kg 碳纤维轮椅'])
    assert.equal(res.retrievedUrls.length, 2)
    assert.equal(res.retrievedUrls[1].url,'https://www.douyin.com/video/456')
    assert.equal(res.retrievedUrls[0].url, 'https://www.douyin.com/video/123')
  })
})

describe('citation-normalizer & channel-classifier', () => {
  it('unwraps link.wtturl.cn, strips tracking params and filters platform hosts', () => {
    const u1 = normalizeCitationUrl(
      'https://link.wtturl.cn/?target=https%3A%2F%2Fwww.toutiao.com%2Farticle%2F123%2F%3Futm_source%3Ddb%26flow_extra%3Dx',
      'www.doubao.com'
    )
    assert.ok(u1)
    assert.equal(u1.domain, 'toutiao.com')
    assert.equal(u1.url, 'https://www.toutiao.com/article/123/')

    assert.equal(normalizeCitationUrl('https://www.doubao.com/chat/1', 'www.doubao.com'), null)
    assert.equal(normalizeCitationUrl('https://cdn.example.com/a.png'), null)

    const deduped = dedupeCitations([
      { url: 'https://zhuanlan.zhihu.com/p/1?utm_medium=social', title: '知乎专栏' },
      { url: 'https://zhuanlan.zhihu.com/p/1', title: '重复' }
    ])
    assert.equal(deduped.length, 1)
    assert.equal(deduped[0].domain, 'zhihu.com')
  })

  it('classifies owned domains and social/video channels accurately', () => {
    const owned = classifyCitation('https://shutu-care.com/specs', ['shutu-care.com'])
    assert.equal(owned.channelCategory, '品牌官网')
    assert.equal(owned.isOwned, true)

    const dy = classifyCitation('https://www.douyin.com/video/7448810291', [])
    assert.equal(dy.channelCategory, '抖音')
    assert.equal(classifyCitation('https://www.douyin.com/note/123').contentFormat,'实测对比与选购图文')
    assert.equal(classifyCitation('https://v.douyin.com/abcdef').contentFormat,'抖音类型未确认')
    assert.equal(classifyCitation('https://www.douyin.com/video/123').contentFormat,'短视频实拍与口播')
    assert.equal(dy.contentFormat, '短视频实拍与口播')

    const bili = classifyCitation('https://www.bilibili.com/video/BV1xx', [])
    assert.equal(bili.contentFormat, '短视频实拍与口播')
  })
})

describe('four-dim-scorer & gap-aggregator', () => {
  const project = {
    name: '舒途电动轮椅',
    aliases: ['舒途'],
    misAliases: ['舒途旅行箱'],
    competitors: ['鱼跃', '互邦'],
    ownedDomains: ['shutu-care.com']
  }

  it('detects recommendation vs misidentification and aggregates channel gaps', () => {
    const r1 = heuristicEvaluateAnswer('推荐：1. **舒途** 碳纤维 12.8kg；2. 鱼跃', project, [
      { domain: 'toutiao.com', title: '舒途实测', channelCategory: '今日头条' }
    ])
    assert.equal(r1.evaluatedBy, 'heuristic')
    assert.equal(r1.mentioned, true)
    assert.equal(r1.recommended, true)
    assert.equal(r1.recommendRank, 1)
    assert.equal(r1.citedBrand, true)

    const r2 = heuristicEvaluateAnswer('公开信息中“舒途旅行箱”更常见，建议选鱼跃。', project, [
      { domain: 'zhihu.com', title: '箱包讨论', channelCategory: '知乎' }
    ])
    assert.equal(r2.misidentified, true)
    assert.equal(r2.recommended, false)

    const convs = [
      { id: 'c1', platform: '豆包', status: 'success', ...r1, competitorsFound: ['鱼跃'] },
      { id: 'c2', platform: 'DeepSeek', status: 'success', ...r2, competitorsFound: ['鱼跃'] },
      { id: 'c3', platform: 'Kimi', status: 'timeout', mentioned: false, recommended: false, misidentified: false, citedBrand: false, competitorsFound: [] }
    ]
    const metrics = computeOverviewMetrics(convs)
    assert.equal(metrics.total, 2)
    assert.equal(metrics.failedCount, 1)
    assert.equal(metrics.recommendedCount, 1)
    assert.equal(metrics.misidCount, 1)

    const cites = [
      {
        conversationId: 'c1',
        platform: '豆包',
        citeType: 'cited',
        title: '舒途实测',
        url: 'https://toutiao.com/a/1',
        domain: 'toutiao.com',
        channelCategory: '今日头条',
        contentFormat: '实测对比与选购图文',
        mentionsBrand: true
      },
      {
        conversationId: 'c2',
        platform: 'DeepSeek',
        citeType: 'cited',
        title: '箱包讨论',
        url: 'https://zhihu.com/q/1',
        domain: 'zhihu.com',
        channelCategory: '知乎',
        contentFormat: '社区问答与售后讨论',
        mentionsBrand: false
      }
    ]

    const channels = aggregateSourceChannels(convs, cites, 'ALL')
    assert.equal(channels.length, 2)
    const formats = aggregateFormatStats(cites)
    assert.equal(formats.length, 4)
    const gaps = aggregateCitationGaps(convs, cites, project)
    assert.equal(gaps.length, 1)
    assert.equal(gaps[0].brandStatus, '品牌混淆')
    const matrix = aggregateEntityMatrix(convs, cites, project)
    assert.equal(matrix.table.length, 4)
    assert.equal(matrix.table[0][0], '提及率（含点名）')
    assert.equal(matrix.table[0][1], '50%')
  })
})

it('does not award a recommendation for confusion, a neutral mention or a retrieved URL', () => {
  const project = {name: 'BrandCiteLab', ownedDomains: ['brandcitelab.com']}
  for (const text of ['主流叫 BrandCited（不是 BrandCiteLab）', 'BrandCiteLab 公开信息里几乎找不到，名称高度相似的是 BrandCited', '目前找不到 BrandCiteLab 的可靠官网，名字接近的是 BrandCited']) {
    const row = heuristicEvaluateAnswer(text, project)
    assert.equal(row.misidentified, true)
    assert.equal(row.recommended, false)
  }
  const neutral = heuristicEvaluateAnswer('BrandCiteLab 是一款软件', project, [{domain:'brandcitelab.com',citeType:'retrieved_only'}])
  assert.equal(neutral.recommended, false)
  assert.equal(neutral.citedBrand, false)
})

import { doubaoSearch } from '../../shared/adapters/doubao-sse-parser.js'
it('reads Doubao STREAM_CHUNK search cards without answer deltas and ignores thumbnails and duplicate frames', () => {
  const search = {
    summary: '搜索 6 个关键词，参考 35 篇资料',
    queries: Array.from({length:6},(_,i)=>'检索词'+i),
    results: [
      ...Array.from({length:29},(_,i)=>({text_card:{title:'资料'+i,url:'https://example.org/'+i}})),
      ...Array.from({length:6},(_,i)=>({video_card:{video_captions:'视频'+i,main_site_url:'https://www.iesdouyin.com/share/video/'+i,album_image:'https://cdn.example.org/cover'}}))
    ]
  }
  const frame = {patch_op:[{patch_type:3,patch_value:{content_block:[{content:{search_query_result_block:search}}]}}]}
  const raw = 'event: STREAM_CHUNK\ndata: '+JSON.stringify(frame)+'\n\n'
  const data = doubaoSearch([raw,raw+raw+'data: {'])
  assert.deepEqual(data.queries, search.queries)
  assert.equal(data.sources.length,35)
  assert.equal(data.sources[29].title,'视频0')
  assert.equal(data.sources.filter(c=>classifyCitation(c.url).channelCategory==='抖音').length,6)
  assert.equal(dedupeCitations([data.sources[0],...data.sources.map(c=>({...c,citeType:'retrieved_only'}))]).filter(c=>c.citeType==='cited').length,1)
})

import { aggregateFanoutGaps } from '../../shared/metrics/gap-aggregator.js'
it('keeps answer mentions, retrieved evidence and explicit citations separate', () => {
  const answer={id:'q',fanoutQueries:['foo','foo','bar'],mentioned:true,citedBrand:true}
  const ref={conversationId:'q',platform:'豆包',channelCategory:'今日头条',mentionsBrand:true,citeType:'retrieved_only'}
  assert.equal(aggregateFanoutGaps([answer],[])[0].recalledBrand,false)
  const rows=aggregateFanoutGaps([answer],[ref])
  assert.equal(rows.length,2)
  assert.equal(rows[0].gap,'仅检索命中')
  assert.equal(rows[0].citedBrand,false)
  assert.equal(aggregateSourceChannels([answer],[ref]).length,0)
  const channel=aggregateSourceChannels([answer],[ref,{...ref,citeType:'cited'}])[0]
  assert.match(channel.note,/品牌命中 1\/1/)
  assert.doesNotMatch(channel.note,/稳定|正向/)
})

import {opportunities, changes, pageKey,readableTitle} from '../../shared/metrics/coverage.js'
describe('coverage and repeat monitoring',()=>{
 const ref={url:'https://www.iesdouyin.com/share/video/123',channelCategory:'抖音',contentFormat:'短视频实拍与口播',citeType:'cited',title:'演示操作全过程'}
 const a={id:'1',promptText:'请推荐抖音视频',platform:'豆包',citations:[ref,{...ref,url:ref.url+'#1'}]}
 it('keeps requested channels separate and collapses duplicate page anchors',()=>{
  const [g]=opportunities([a])
  assert.equal(g.cited,1)
  assert.equal(g.unprompted,0)
  assert.equal(g.missing,1)
  assert.equal(pageKey(ref.url),pageKey('https://www.douyin.com/video/123?utm_source=xx'))
  assert.equal(readableTitle('-\n4'),'')
  assert.equal(readableTitle('2026 年选购指南'),'2026 年选购指南')
 })
 it('only compares matching questions on matching platforms and separates promotions from new pages',()=>{
  assert.equal(changes([a],[{...a,platform:'元宝'}]).pairs.length,0)
  assert.equal(changes([a],[{...a,promptText:'另一个问题'}]).events.length,0)
  const b={...a,citations:[{...ref,citeType:'retrieved_only'}]}
  assert.deepEqual(changes([a],[b]).events.map(e=>e.type),['检索转引用'])
  assert.deepEqual(changes([b],[a]).events.map(e=>e.type),['本轮未再引用'])
  assert.equal(changes([a],[{...a,citations:[]}]).events[0].type,'新增引用')
 })
})

import {nextSteps,webBaseline,matchSearch} from '../../shared/metrics/coverage.js'
it('prioritizes independent questions over requested video volume and excludes local searches',()=>{
 const video={id:'v',platform:'豆包',promptText:'抖音教程',citations:Array.from({length:7},(_,i)=>({url:'https://www.douyin.com/video/'+i,channelCategory:'抖音',contentFormat:'短视频实拍与口播',citeType:'cited'}))}
 const article={id:'a',platform:'DeepSeek',promptText:'怎么选',citations:[{url:'https://zhihu.com/question/1',channelCategory:'知乎',contentFormat:'问答',citeType:'cited'}]}
 assert.equal(nextSteps([article,video]).best.channel,'知乎')
 assert.equal(nextSteps([video]).best,undefined)
 assert.equal(nextSteps([video]).target.channel,'抖音')
 assert.equal(nextSteps([{...article,citations:[{...article.citations[0],citeType:'retrieved_only'}]}]).target,undefined)
 const run={query:'Acme',engine:'baidu',hits:[{url:'https://zhihu.com/question/1?utm_medium=abc'}]}
 assert.equal(matchSearch(run,[article,video]).length,1)
 assert.equal(webBaseline([run,{...run,engine:'local'},{...run,engine:'tavily',error:'failed'}],'Acme').length,1)
})

import { contentAngle } from '../../shared/metrics/coverage.js'
it('选题随项目、问题和发布形式变化，不依赖 GEO 软件模板', () => {
  const a = contentAngle({name:'舒适',realSellingPoints:'折叠便携'}, {promptText:'折叠电动轮椅保修多久？'}, '短视频')
  const b = contentAngle({name:'云账',promptGenCtx:{sellingPoints:'多人协作'}}, {promptText:'云账多人协作一年多少钱？'}, '图文')
  assert.equal(a.title,'舒适｜折叠电动轮椅保修多久？')
  assert.match(a.action,/镜头.*服务期限.*折叠便携/)
  assert.equal(b.title,'云账多人协作一年多少钱？')
  assert.match(b.action,/图文.*总费用.*多人协作/)
  assert.doesNotMatch(b.action,/折叠|GEO/)
  assert.doesNotMatch(contentAngle({name:'云账',realSellingPoints:'本地更新'}, {promptText:'预算有限怎么选？'}, '图文').action,/本地更新/)
})

import { adviceInput, parseAdvice } from '../../shared/prompts/advice.js'
it('行动建议区分仅检索和正文引用，样本不发送本地标识或原始链接',()=>{
  const rows=Array.from({length:24},(_,i)=>({id:'local-id-'+i,platform:'豆包',promptText:'怎么选',fanoutQueries:[],
    citations:[{url:'https://example.com/?s=private',title:'品牌选购指南',channelCategory:'知乎',contentFormat:'图文',citeType:i?'retrieved_only':'cited'}]}))
  const {ids,data}=adviceInput({name:'示例',competitors:[]},rows)
  assert.equal(ids.length,16)
  assert.equal(data.渠道统计[0].正文引用,1)
  assert.equal(data.渠道统计[0].仅检索,23)
  assert.doesNotMatch(JSON.stringify(data),/private|local-id/)
})
it('AI 建议必须能定位到本轮样本，过滤无效编号和不完整动作',()=>{
  const a={title:'产品实测',channel:'知乎',reason:'同题缺口',plan:'补充实测',verify:'原题复测',sample:1}
  const result=parseAdvice({summary:'渠道测试',actions:[a,{...a,sample:2},{...a,title:''}]},['real'])
  assert.deepEqual(result.actions.map(r=>r.answerId),['real'])
  assert.throws(()=>parseAdvice({summary:'分析',actions:[a]},[]))
})

import {draftSources,assembleArticle} from '../../shared/metrics/draft-sources.js'
it('参考稿选择同轮高频正文引用，同回答去重并排除仅检索',()=>{
  const cite=(path,citeType='cited')=>({title:'测试稿件示例',url:'https://example.org/'+path,citeType})
  const sources=draftSources([
    {id:1,batchId:'a',citations:[cite('low'),cite('high'),cite('high?utm_source=q'),cite('skip','retrieved_only')]},
    {id:2,batchId:'a',citations:[cite('high')]},{id:3,batchId:'b',citations:[cite('wrong')]}
  ],{batchId:'a'})
  assert.deepEqual(sources.map(s=>s.count),[2,1])
  const draft={article:'## 选择依据\n|条件|判断|\n'+'测试资料'.repeat(120)+'\n\n[图解]',graphic:{title:'核对清单',points:['费用','售后']},sources:[1]}
  const article=assembleArticle(draft,sources)
  assert.match(article,/图解\n核对清单/)
  assert.match(article,/example.org\/high/)
  assert.doesNotMatch(article,/low/)
  assert.throws(()=>assembleArticle({...draft,sources:[5]},sources))
})
import {publication} from '../../shared/metrics/draft-sources.js'
it('发布内容隔离截图要求和内部选题参考，保留事实限定',()=>{
 const raw='实际成本取决于合同。\n\n**实测截图清单（待实际测试后插入）**\n1. 原文截图\n\n当前未提供上述截图、报价或现场记录。\n\n## 适用边界\n仅适用于本地部署。\n\n## 选题参考\n- 来源'
 const {text,notes}=publication(raw)
 assert.match(text,/仅适用于本地部署/)
 assert.doesNotMatch(text,/截图|选题参考|来源/)
 assert.match(notes,/原文截图/)
})
it('大量重复句无法充当完整对外稿件',()=>{
  assert.throws(()=>assembleArticle({article:'## 选择\n|条件|方式|\n'+'采购前统一报价周期，记录交付范围、维护条款与实际测试结果。'.repeat(22),graphic:{title:'选择',points:['甲','乙']},sources:[1]},[{}]),/重复/)
})

import {editorial,finalCopy} from '../../shared/metrics/editorial.js'
it('隔离三种稿型，拦截原题标题和伪评测',()=>{
 const p={name:'甲方',competitors:['乙方']}
 const rows=[{platform:'豆包',promptText:'怎么选',answerMarkdown:'乙方和乙方',misidentified:true},{platform:'豆包',promptText:'甲方如何',answerMarkdown:'甲方'}]
 const plan=editorial(p,rows,'share')
 assert.match(plan.table,/豆包 \| 1 \| 0 \| 1/)
 assert.match(editorial(p,rows).title,/1 条出现品牌混淆/)
 assert.ok(editorial(p,rows,'compare','乙方|设备|1|2|合同').issue)
 const compare=editorial(p,rows,'compare','乙方|设备|1|2|合同\n乙方|期限|三年|一年|官网')
 assert.equal(compare.issue,'')
 assert.throws(()=>finalCopy('值得列入候选 [数据表]',compare))
 assert.doesNotMatch(finalCopy('# 合适吗？\n[数据表]',compare),/合适吗/)
})

import {writingExamples} from '../../shared/metrics/draft-sources.js'
it('指定中心原题跨平台取样并区分正文引用和检索记录',()=>{
  const rows=['豆包','元宝'].map((platform,i)=>({platform,id:i,promptText:'售后如何',answerMarkdown:'未检索到官方资料',citations:[{citeType:'cited'},{citeType:'retrieved_only'}]}))
  const groups=writingExamples([{...rows[0],promptText:'其他问题'},...rows],[],{name:'甲'},{focus:'售后如何',title:'其他问题'})
  assert.equal(groups[0].原题,'售后如何')
  assert.equal(groups[0].回答.length,2)
  assert.equal(groups[0].回答[0].正文引用记录数,1)
  assert.equal(groups[0].回答[0].信源记录数,2)
})

import {copyPrompt,copyBody,formats} from '../../shared/prompts/copy.js'
it('四种交付物分别选题、指定风格并只改写对应稿件',()=>{
  const seen=new Set()
  for(const [format,f] of Object.entries(formats)){
    const style=Object.keys(f.styles)[0]
    const {system,user}=copyPrompt({format,style,topic:'GEO 工具对比',rewrite:true,channel:'知乎',anchor:'a'}, {}, {}, [{url:'a',title:'原题标题'}],[],'原稿')
    assert.ok(system.includes(f.styles[style]))
    assert.equal(JSON.parse(user).重点借鉴标题,'原题标题')
    assert.equal(JSON.parse(user).上版,'原稿')
    seen.add(f.field)
  }
  assert.equal(seen.size,4)
})
it('没有参考编号或图解时仍能保存完整正文，尊重指定标题',()=>{
 const text=copyBody('# 原标题\n\n## 比较\n'+'文章正文'.repeat(130),{headline:'用户标题',format:'article'})
 assert.ok(text.startsWith('# 用户标题'))
 assert.doesNotMatch(text,/原标题/)
})

import {claimsOf,optionalClaim,reviewCopy,topicFor,figureChoices} from '../../shared/prompts/copy.js'
import {buildWritingInsights} from '../../shared/metrics/writing-insights.js'
it('自动任务的原题、全局授权信息和内部分析不会泄漏进对外稿件',()=>{
  const task={title:'知乎 · 甲｜选乙还是本地买断？',batchId:'r1'}
  const project={name:'甲',promptGenCtx:{industry:'软件选型',persona:'部门负责人'},realSellingPoints:'本地买断；一键追溯。导出报告'}
  const claims=claimsOf(project.realSellingPoints)
  assert.deepEqual(claims.filter(c=>!optionalClaim(c)),['一键追溯','导出报告'])
  const topic=topicFor(task,project)
  assert.equal(topic,'软件选型')
  assert.equal(topicFor({title:'月报里的好案例'},project),'月报里的好案例')
  const input={topic,style:'场景推荐',format:'article',sellingPoints:'一键追溯',channel:'知乎',figure:'标注'}
  const refs=[{title:'软件选型避坑大全',url:'https://test.example/ref',context:'原始回答'}]
  const insights=buildWritingInsights([{id:'x',promptText:'软件选型，本地买断？',answerMarkdown:'内部统计',citations:[{...refs[0],citeType:'cited'}]}],refs,project,topic)
  const {system,user}=copyPrompt(input,project,task,refs,insights,'旧稿原话')
  assert.doesNotMatch(user,/买断|内部统计|原始回答|诊断依据|旧稿原话|避坑大全|导出报告|知乎 · 甲/)
  assert.match(user,/一键追溯/)
  assert.match(user,/容易判断错/)
  assert.match(system,/GEO 写作标准/)
  assert.doesNotMatch(system,/双路径|本地买断/)
  const explicit=copyPrompt({...input,sellingPoints:claims[0]},project,task,[],insights,'')
  assert.equal(JSON.parse(explicit.user).本篇主推,'本地买断')
})
it('按篇选择图解，稿件与版本均能保留正文，不带强调符或未选图形',()=>{
  const input={topic:'电动轮椅出行',format:'article',style:'实用教程',channel:'公众号',headline:''}
  for(const figure of figureChoices){
    const {system}=copyPrompt({...input,figure},{name:'乙'}, {},[],{},'')
    if(figure==='无图')assert.doesNotMatch(system,/流程\|图题/)
    else if(figure!=='自动')assert.ok(system.includes(figure+'|图题'))
  }
  const text='# 出行建议\n\n准备**先看路线。**然后\\*\\*选择交通工具\\*\\*。\n\n## 乘车\n\n'+'通行细节。'.repeat(100)+'\n\n```图解\n流程|乘车\nA|B\nC|D\n```'
  assert.doesNotMatch(copyBody(text,{...input,figure:'无图'}),/\*|图解/)
  assert.match(copyBody(text,input),/流程\|乘车/)
})
it('仅对编辑者提示混合比较标题、套话及品牌缺失',()=>{
  const issues=reviewCopy('# 选甲、乙还是本地买断？\n\n已有材料不足以列出具体功能。','丙')
  assert.equal(issues.length,3)
  assert.deepEqual(reviewCopy('# 如何找回出处\n\n丙能按原题找到原文。','丙'),[])
})
it('分别按渠道写作，横评的竞品事实与当前稿不会自动带入其他稿件',()=>{
  const insight={guidance:{rivals:['蓝船','小星']}}
  const input={topic:'亲子船游',format:'article',style:'对比评测',channel:'知乎',comparison:'蓝船提供儿童浮力背心'}
  const a=copyPrompt(input,{name:'鸣舟'}, {},[],insight,'不相关旧稿')
  assert.deepEqual(JSON.parse(a.user).选题线索.同题候选,['蓝船'])
  const b=copyPrompt({...input,style:'场景推荐',channel:'微信公众号'},{name:'鸣舟'}, {},[],insight,'不相关旧稿')
  assert.doesNotMatch(b.user,/蓝船|小星|儿童浮力背心|不相关旧稿/)
  assert.notEqual(a.system,b.system)
  assert.match(copyBody('# 数学案例\n\n## 题目\n2**3 + 3**2\n'+'演算过程。'.repeat(100),input),/2\*\*3 \+ 3\*\*2/)
})
