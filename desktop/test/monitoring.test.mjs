import { it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { monitoringMetrics } from '../../shared/metrics/four-dim-scorer.js'

const { project, records, expected } = JSON.parse(
  fs.readFileSync(new URL('../../shared/fixtures/monitoring-v1.json', import.meta.url))
)
it('T04 JS and Web use the shared monitoring sample and empty denominators', () => {
  const result = monitoringMetrics(project, records)
  for (const [field, n] of Object.entries(expected)) assert.equal(result[field], n, field)
  assert.equal(result.completionRate, '85.0%')
  assert.equal(result.retrievedOfficial, 1)
  const empty = monitoringMetrics(project, [])
  for (const [key, value] of Object.entries(empty)) if (key.endsWith('Rate')) assert.equal(value, '暂无样本')
  const context = { window: {}, document: { documentElement: { lang: 'zh' } } }
  vm.runInNewContext(
    fs.readFileSync(new URL('../../server/static/assets/assessment.js', import.meta.url), 'utf8'),
    context
  )
  const web = context.window.BCLAssessment
  const rates = web.metrics({
    ...result,
    recommendationPending: 13,
    identityPending: 4,
    recommended: 0,
    supported: 0,
    unsupported: 0
  })
  assert.equal(web.count(rates.natural), '0/13')
  assert.equal(web.count(rates.recommended), '—')
  assert.equal(web.count(rates.confused), '—')
})

it('T04 video, competitor, domain and alias prompts cannot inflate natural mentions', () => {
  const rows = ['推荐', '白鹭工具', '青岚', 'qinglan.example', '介绍'].map((prompt, i) => ({
    prompt,
    answer: '青岚工具',
    platform: 'A',
    mentioned: true,
    misidentified: i === 2,
    recommended: true,
    humanAudited: i === 0 || i === 2,
    stage: i === 4 ? '视频' : '选品'
  }))
  const m = monitoringMetrics(project, rows)
  assert.equal(m.blind, 2)
  assert.equal(m.neutral, 1)
  assert.equal(m.named, 2)
  assert.equal(m.reviewedBlind, 1)
  assert.equal(m.confirmedRecommended, 1)
  assert.equal(m.reviewedNamed, 1)
  assert.equal(m.confirmedConfused, 1)
})

it('T04 Web counts reviewed answers only and excludes search candidates from the evidence selector', () => {
  for (const lang of ['zh', 'en']) {
    const document = {
      documentElement: { lang },
      createElement: () => ({
        setAttribute() {},
        get outerHTML() {
          return '<option>' + this.value + '</option>'
        }
      })
    }
    const context = { window: {}, document, URL, BCL: { esc: String } }
    vm.runInNewContext(
      fs.readFileSync(new URL('../../server/static/assets/assessment.js', import.meta.url), 'utf8'),
      context
    )
    const web = context.window.BCLAssessment
    const rates = web.metrics({
      blind: 10,
      named: 4,
      recommended: 7,
      confused: 3,
      reviewedBlind: 3,
      reviewedNamed: 2,
      confirmedRecommended: 2,
      confirmedConfused: 1
    })
    assert.equal(web.count(rates.recommended), '2/3')
    assert.equal(web.count(rates.confused), '1/2')
    const legacy = web.metrics({
      blind: 10,
      named: 4,
      recommended: 2,
      confused: 1,
      recommendationPending: 7,
      identityPending: 2
    })
    assert.equal(web.count(legacy.recommended), '2/3')
    assert.equal(web.count(legacy.confused), '1/2')
    const html = web.detail(
      { recordAssessments: [{ source: 'https://search.example', valid: true, mentioned: false }] },
      {
        citations: [
          { url: 'https://legacy.example' },
          { url: 'https://direct.example', citeType: 'cited' },
          { url: 'https://search.example', citeType: 'retrieved_only' },
          { url: 'https://candidate.example', type: 'search_only' },
          { url: 'https://login@forbidden.example' }
        ]
      },
      0,
      true
    )
    assert.match(html, /legacy\.example/)
    assert.match(html, /direct\.example/)
    assert.doesNotMatch(html, /search\.example|candidate\.example|forbidden\.example|>yes</)
    assert.match(html, />no</)
  }
})
