import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const desktopDir = path.resolve(__dirname, '..')

let VaultDatabase
let tmpDir

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geopulse-db-test-'))
  fs.symlinkSync(path.join(desktopDir, 'node_modules'), path.join(tmpDir, 'node_modules'))
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      outDir: tmpDir,
      emptyOutDir: false,
      ssr: path.join(desktopDir, 'src/main/db/database.ts'),
      rollupOptions: {
        output: { format: 'es', entryFileNames: 'database.mjs' }
      }
    }
  })
  const mod = await import(pathToFileURL(path.join(tmpDir, 'database.mjs')).href)
  VaultDatabase = mod.VaultDatabase
})

after(() => {
  if (tmpDir) {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

describe('VaultDatabase production behavior', () => {
  it('starts completely empty with zero demo projects, accounts, or conversations', () => {
    const dbPath = path.join(tmpDir, 'empty.sqlite')
    const vault = new VaultDatabase(dbPath)
    assert.equal(vault.listProjects().length, 0)
    assert.equal(vault.listAccounts().length, 0)
    assert.equal(vault.getLlmUsageSummary().totalCalls, 0)
    vault.close()
  })

  it('handles CRUD, real multi-batch trends, FTS5 trigram + 2-char fallback, and bundle roundtrip', () => {
    const dbPath = path.join(tmpDir, 'prod.sqlite')
    const vault = new VaultDatabase(dbPath)

    const proj = vault.upsertProject({
      name: '青松护理',
      roleBadge: '测试品牌',
      aliases: ['青松'],
      misAliases: ['青松盆景'],
      competitors: ['竞品甲'],
      topCompetitor: '竞品甲',
      ownedDomains: ['qingsong.example.com'],
      realSellingPoints: '碳纤维支架 12kg'
    })
    assert.equal(vault.listProjects().length, 1)

    const prompts = vault.bulkUpsertPrompts(proj.id, [
      { stage: '选品', persona: '家属', intentLevel: '高', text: '轻量折叠电动轮椅怎么选', enabled: true }
    ])
    assert.equal(prompts.length, 1)

    const acc = vault.createAccount({
      platform: 'doubao',
      displayName: '测试豆包号',
      minDelayMs: 5000,
      maxDelayMs: 9000
    })
    assert.equal(acc.status, 'need_login')
    assert.equal(acc.sseRate, '—')

    // Batch 1: missed
    const b1 = vault.createBatch(proj.id, 1, true)
    vault.saveConversationResult(
      {
        id: 'conv-1',
        projectId: proj.id,
        batchId: b1.id,
        promptId: prompts[0].id,
        accountId: acc.id,
        platform: '豆包',
        platformKey: 'doubao',
        stage: '选品',
        promptText: '轻量折叠电动轮椅怎么选',
        status: 'success',
        errorCode: null,
        captureMethod: 'cdp_sse',
        conversationUrl: 'https://www.doubao.com/chat/1',
        answerMarkdown: '市面上推荐竞品甲，暂无青松护理介绍。',
        thinkingText: '',
        fanoutQueries: ['折叠电动轮椅推荐'],
        rawSseExcerpt: '',
        mentioned: true,
        recommended: false,
        misidentified: false,
        citedBrand: false,
        recommendRank: 0,
        competitorsFound: ['竞品甲'],
        lossReason: '仅提及未进前三推荐',
        entityTags: { positive: [], negative: [] },
        humanAudited: false,
        auditNote: '',
        capturedAt: '2026-04-01T10:00:00.000Z'
      },
      [
        {
          conversationId: 'conv-1',
          projectId: proj.id,
          platform: '豆包',
          citeType: 'cited',
          title: '知乎评测',
          url: 'https://zhuanlan.zhihu.com/p/111',
          domain: 'zhihu.com',
          channelCategory: '知乎',
          contentFormat: '社区问答与售后讨论',
          mentionsBrand: false,
          mentionsComp: ['竞品甲']
        }
      ]
    )
    vault.updateBatch(b1.id, { status: 'completed', completedTasks: 1, finishedAt: '2026-04-01T10:05:00.000Z' })

    // Verify 1 batch returns null deltas (first baseline)
    const ov1 = vault.getOverview(proj.id)
    assert.equal(ov1.deltas.recommendPp, null)
    assert.equal(ov1.trends.labels.length, 1)

    // Batch 2: recommended + 1 failed
    const b2 = vault.createBatch(proj.id, 2, true)
    vault.saveConversationResult(
      {
        id: 'conv-2',
        projectId: proj.id,
        batchId: b2.id,
        promptId: prompts[0].id,
        accountId: acc.id,
        platform: '豆包',
        platformKey: 'doubao',
        stage: '选品',
        promptText: '轻量折叠电动轮椅怎么选',
        status: 'success',
        errorCode: null,
        captureMethod: 'cdp_sse',
        conversationUrl: 'https://www.doubao.com/chat/2',
        answerMarkdown: '首选青松护理电动轮椅，碳纤维机身轻便易折叠。',
        thinkingText: '',
        fanoutQueries: ['轻便电动轮椅'],
        rawSseExcerpt: '',
        mentioned: true,
        recommended: true,
        misidentified: false,
        citedBrand: true,
        recommendRank: 1,
        competitorsFound: [],
        lossReason: '',
        entityTags: { positive: ['轻便易折叠'], negative: [] },
        humanAudited: false,
        auditNote: '',
        capturedAt: '2026-04-08T10:00:00.000Z'
      },
      [
        {
          conversationId: 'conv-2',
          projectId: proj.id,
          platform: '豆包',
          citeType: 'cited',
          title: '青松官网',
          url: 'https://qingsong.example.com/wheelchair',
          domain: 'qingsong.example.com',
          channelCategory: '品牌官网',
          contentFormat: '官网权威参数与FAQ',
          mentionsBrand: true,
          mentionsComp: []
        }
      ]
    )
    vault.saveConversationResult(
      {
        id: 'conv-3',
        projectId: proj.id,
        batchId: b2.id,
        promptId: prompts[0].id,
        accountId: acc.id,
        platform: 'DeepSeek',
        platformKey: 'deepseek',
        stage: '选品',
        promptText: '轻量折叠电动轮椅怎么选',
        status: 'timeout',
        errorCode: 'TIMEOUT',
        captureMethod: 'dom_fallback',
        conversationUrl: '',
        answerMarkdown: '',
        thinkingText: '',
        fanoutQueries: [],
        rawSseExcerpt: '',
        mentioned: false,
        recommended: false,
        misidentified: false,
        citedBrand: false,
        recommendRank: 0,
        competitorsFound: [],
        lossReason: '',
        entityTags: { positive: [], negative: [] },
        humanAudited: false,
        auditNote: '',
        capturedAt: '2026-04-08T10:01:00.000Z'
      },
      []
    )
    vault.updateBatch(b2.id, {
      status: 'partial',
      completedTasks: 1,
      failedTasks: 1,
      finishedAt: '2026-04-08T10:05:00.000Z'
    })

    const ov2 = vault.getOverview(proj.id)
    assert.equal(ov2.metrics.total, 2)
    assert.equal(ov2.metrics.failedCount, 1)
    assert.equal(ov2.trends.labels.length, 2)
    assert.equal(ov2.deltas.recommendPp, 100)

    // FTS5 trigram (4 chars) and 2-char fallback
    const hitsTrigram = vault.searchFts(proj.id, '碳纤维机')
    assert.equal(hitsTrigram.length, 1)
    assert.equal(hitsTrigram[0].id, 'conv-2')

    const hitsTwoCharAnswer = vault.searchFts(proj.id, '青松')
    assert.equal(hitsTwoCharAnswer.length, 2)

    const hitsTwoCharPrompt = vault.searchFts(proj.id, '轮椅')
    assert.equal(hitsTwoCharPrompt.length, 3)

    // Work item + bundle roundtrip
    vault.upsertWorkItem({
      projectId: proj.id,
      title: '补齐知乎评测占位',
      why: '竞品甲独占知乎首屏',
      priority: 'P0'
    })

    const bundle = vault.exportProjectBundle(proj.id)
    assert.ok(bundle)
    const imported = vault.importProjectBundle(bundle)
    assert.notEqual(imported.id, proj.id)
    assert.equal(vault.listPrompts(imported.id).length, 1)
    assert.equal(vault.listBatches(imported.id).length, 2)
    assert.equal(vault.queryConversations({ projectId: imported.id }).length, 3)
    assert.equal(vault.listCitationsByProject(imported.id).length, 2)
    assert.equal(vault.listWorkItems(imported.id).length, 1)

    vault.close()
  })
})
