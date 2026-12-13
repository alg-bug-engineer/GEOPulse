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
    assert.equal(res.retrievedUrls.length, 1)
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
    assert.equal(matrix.table[0][0], '自然提及率')
    assert.equal(matrix.table[0][1], '50%')
  })
})
