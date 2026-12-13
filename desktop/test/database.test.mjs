import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const desktopDir = path.resolve(__dirname, '..')

let diagnosis
let parseHits
let VaultDatabase
let LlmRouter
let tmpDir

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geopulse-db-test-'))
  fs.symlinkSync(path.join(desktopDir, 'node_modules'), path.join(tmpDir, 'node_modules'))
  const electronMockFile = path.join(tmpDir, 'electron-mock.mjs')
  fs.writeFileSync(
    electronMockFile,
    `export const net = { fetch: async (...args) => {const r=await globalThis.fetch(...args);return r instanceof Response ? r : Response.json(await r.json())} }; export const app = { getPath: () => ${JSON.stringify(tmpDir)} }\nexport const safeStorage = { isEncryptionAvailable: () => false, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString('utf8') }\n`
  )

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
  await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { electron: electronMockFile } },
    build: {
      outDir: tmpDir,
      emptyOutDir: false,
      ssr: path.join(desktopDir, 'src/main/llm/llm-router.ts'),
      rollupOptions: {
        output: { format: 'es', entryFileNames: 'llm-router.mjs' }
      }
    }
  })
  await build({configFile:false,logLevel:'silent',build:{outDir:tmpDir,emptyOutDir:false,
    ssr:path.join(desktopDir,'src/main/search.ts'),rollupOptions:{output:{format:'es',entryFileNames:'search.mjs'}}}})
  await build({configFile:false,logLevel:'silent',build:{outDir:tmpDir,emptyOutDir:false,
    ssr:path.join(desktopDir,'src/main/export/diagnosis.ts'),rollupOptions:{output:{format:'es',entryFileNames:'diagnosis.mjs'}}}})
  diagnosis=(await import(pathToFileURL(path.join(tmpDir,'diagnosis.mjs')).href)).diagnosis
  parseHits=(await import(pathToFileURL(path.join(tmpDir,'search.mjs')).href)).parseHits
  VaultDatabase = (await import(pathToFileURL(path.join(tmpDir, 'database.mjs')).href)).VaultDatabase
  LlmRouter = (await import(pathToFileURL(path.join(tmpDir, 'llm-router.mjs')).href)).LlmRouter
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

    const updated = vault.upsertProject({id:proj.id,name:proj.name,
      competitors:['碳纤维','竞品甲','C++'],topCompetitor:'碳纤维',realSellingPoints:'更新后的卖点'})
    assert.equal(updated.promptGenCtx.sellingPoints,'更新后的卖点')
    const comparison = vault.getOverview(proj.id).comparisons
    assert.deepEqual(comparison.map(c=>c.stats.mention),['50.0%','50.0%','0.0%'])
    assert.deepEqual(comparison[0].series.mention,[0,100])
    assert.equal(vault.getEntityMatrix(proj.id).table[0].length,5)
    assert.deepEqual(vault.queryConversations({projectId:proj.id}).find(x=>x.id==='conv-2').competitorsFound,[])
    vault.upsertProject({id:proj.id,name:proj.name,competitors:[],topCompetitor:''})
    assert.equal(vault.getOverview(proj.id).comparisons.length,0)
    assert.equal(vault.getEntityMatrix(proj.id).table[0].length,2)
    vault.upsertProject(proj)

    const report=diagnosis(vault,{projectId:proj.id,batchId:b2.id,includeVault:false,title:'<script>unsafe()</script>'})
    assert.ok(report.includes('1 条有效回答') && report.includes('共 1 条直接引用'))
    assert.ok(!report.includes('unsafe()</script>') && !report.includes('轻量折叠电动轮椅怎么选'))
    assert.throws(()=>diagnosis(vault,{projectId:proj.id,batchId:'missing'}))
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
    assert.equal(vault.queryConversations({ projectId: imported.id, platform: 'ALL', status: 'ALL' }).length, 3)
    assert.equal(vault.queryConversations({ projectId: imported.id, platform: 'all', status: 'all' }).length, 3)
    assert.equal(vault.listCitationsByProject(imported.id).length, 2)
    assert.equal(vault.listWorkItems(imported.id).length, 1)

    // Legacy seed cleanup test: insert legacy rows alongside user rows and verify selective purge
    vault.db
      .prepare(
        "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('proj_shutu', '舒途', '2026-01-01', '2026-01-01')"
      )
      .run()
    vault.db
      .prepare(
        "INSERT INTO accounts (id, platform, display_name, partition_id, created_at) VALUES ('acc_doubao_1', 'doubao', '豆包-主力', 'persist:doubao_01', '2026-01-01'), ('acc_doubao_2', 'doubao', '豆包-备用', 'persist:doubao_02', '2026-01-01')"
      )
      .run()
    assert.equal(vault.hasLegacySeedData(), true)
    const purged = vault.purgeLegacySeedData()
    assert.equal(purged.removedProjects, 1)
    assert.equal(purged.removedAccounts, 1)
    assert.equal(vault.hasLegacySeedData(), false)
    assert.ok(vault.getAccount('acc_doubao_1'))
    assert.equal(vault.getAccount('acc_doubao_2'), null)

    vault.close()
  })

  it('LlmRouter preserves existing API key, migrates retired gpt-5, and fetches live models', async () => {
    const dbPath = path.join(tmpDir, 'llm.sqlite')
    const vault = new VaultDatabase(dbPath)
    // Simulate older stored config with deprecated gpt-5 selected
    vault.setKv('llm_config', {
      selectedProviderId: 'openai',
      envBootstrapped: true,
      providers: [
        {
          id: 'openai',
          name: 'OpenAI API',
          vendor: 'OpenAI',
          baseUrl: 'https://api.openai.com/v1',
          models: ['gpt-5', 'gpt-4o-mini'],
          selectedModel: 'gpt-5',
          encryptedKeyB64: '',
          plainFallbackKey: '',
          priceHint: '',
          connected: false,
          latency: '—'
        }
      ]
    })
    const router = new LlmRouter(vault)
    let cfg = router.getConfig()
    let openai = cfg.providers.find((p) => p.id === 'openai')
    assert.ok(!openai.models.includes('gpt-5'))
    assert.equal(openai.selectedModel, 'gpt-5.4-mini')
    assert.ok(openai.models.includes('gpt-5.4'))

    router.saveProvider('openai', 'sk-test-1234567890abcd', 'gpt-4o-mini')
    cfg = router.getConfig()
    openai = cfg.providers.find((p) => p.id === 'openai')
    assert.equal(openai.hasKey, true)

    // Saving model change without re-entering key must preserve existing key!
    router.saveProvider('openai', '', 'gpt-5.4')
    router.saveProvider('openai', undefined, 'gpt-5.4-mini')
    cfg = router.getConfig()
    openai = cfg.providers.find((p) => p.id === 'openai')
    assert.equal(openai.hasKey, true)
    assert.equal(openai.selectedModel, 'gpt-5.4-mini')

    // fetchModels parses & filters /v1/models cleanly
    const origFetch = globalThis.fetch
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          { id: 'whisper-1' },
          { id: 'gpt-4o-mini' },
          { id: 'gpt-5.4' },
          { id: 'gpt-4o-mini-tts' },
          { id: 'gpt-5.4-mini' }
        ]
      })
    })
    try {
      const res = await router.fetchModels('openai')
      assert.equal(res.ok, true)
      assert.ok(res.config.providers.find(p => p.id === 'openai').listedAt)
      globalThis.fetch = async () => new Response('invalid', {status: 400})
      assert.equal((await router.testProvider('openai')).ok, false)
      router.saveProvider('openai', undefined, 'gpt-6-sol')
      assert.equal(router.getConfig().providers.find(p => p.id === 'openai').latency, '—')
      globalThis.fetch = async (_, options) => {
        const body = JSON.parse(options.body)
        assert.equal(body.reasoning_effort, 'none')
        assert.equal(body.max_tokens, undefined)
        assert.equal(body.temperature, undefined)
        return Response.json({choices: [{message: {content: 'OK'}}]})
      }
      assert.equal((await router.testProvider('openai')).ok, true)
      assert.deepEqual(res.models, ['gpt-5.4-mini', 'gpt-5.4', 'gpt-4o-mini'])
    } finally {
      globalThis.fetch = origFetch
    }

    // Explicit clearProviderKey clears it
    router.clearProviderKey('openai')
    cfg = router.getConfig()
    openai = cfg.providers.find((p) => p.id === 'openai')
    assert.equal(openai.hasKey, false)

    vault.close()
  })
})

it('runs different platforms concurrently, drains paused work and prevents overlapping batches', async () => {
  fs.writeFileSync(path.join(tmpDir, 'worker-mock.mjs'), 'export const BrowserWindow = {}, session = {}, Notification = {}')
  for (const name of ['patrol-engine', 'schedule']) {
    await build({
      configFile: false, logLevel: 'silent',
      resolve: { alias: { electron: path.join(tmpDir, 'worker-mock.mjs') } },
      build: {
        outDir: tmpDir, emptyOutDir: false,
        ssr: path.join(desktopDir, 'src/main/capture', name + '.ts'),
        rollupOptions: { output: { format: 'es', entryFileNames: name + '.mjs' } }
      }
    })
  }
  const { PatrolEngine, streamExcerpt } = await import(pathToFileURL(path.join(tmpDir, 'patrol-engine.mjs')).href)
  assert.equal(streamExcerpt(['data: {"access_token":"secret"}\ndata: {"delta":"hello"}']), 'data: {"delta":"hello"}')
  assert.equal(streamExcerpt(['{"unrelated":true}']), '')
  const { dueToday, createScheduler } = await import(pathToFileURL(path.join(tmpDir, 'schedule.mjs')).href)
  const vault = new VaultDatabase(path.join(tmpDir, 'parallel.sqlite'))
  const projectId = vault.upsertProject({name: '测试'}).id
  vault.bulkUpsertPrompts(projectId, ['问题一','问题二'].map(text => ({text, enabled: true})))
  const platforms = ['kimi', 'doubao', 'deepseek']
  for (const platform of platforms) {
    const account = vault.createAccount({platform, displayName: platform})
    vault.updateAccountStatus(account.id, 'ready')
  }
  const events = []
  const engine = new PatrolEngine(vault, {}, ev => events.push(ev))
  const options = {projectId, platforms, concurrency: 2, autoAnalyze: false, promptScope: 'all_enabled'}
  const scheduler = createScheduler(vault, engine)
  const now = new Date(2026, 11, 13, 9, 0)
  const plan = {options, time: '09:00', weekday: 0}
  scheduler.set(projectId, plan)
  assert.equal(dueToday(scheduler.get(projectId), now), true)
  assert.equal(dueToday({...plan, last: now.toDateString()}, now), false)
  assert.equal(dueToday({...plan, weekday: 1}, now), false)
  scheduler.set(projectId, null)
  assert.equal(scheduler.get(projectId), undefined)
  const calls = []
  engine.getOrCreateWorker = async account => {
    calls.push(account.platform)
    await new Promise(resolve => setImmediate(resolve))
    throw Error('offline fixture')
  }
  await assert.rejects(engine.startBatch({...options,promptScope:'fixed',sample:[{id:'missing',text:'x'}]}),/固定问题/)
  const sample=vault.listPrompts(projectId)
  vault.bulkUpsertPrompts(projectId,[{text:'新增题',enabled:true}])
  await engine.startBatch({...options,promptScope:'fixed',sample})
  assert.throws(() => engine.deleteProject(projectId))
  engine.pause()
  await assert.rejects(engine.startBatch(options))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['kimi', 'doubao'])
  assert.equal(events.at(-1).status, 'paused')
  engine.resume()
  for (let i = 0; i < 6 && engine.running; i++) await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(events.at(-1).failedTasks, 6)
  assert.equal(events.at(-1).status, 'partial')
  const rows = vault.queryConversations({projectId})
  assert.equal(rows.length, 6)
  assert.equal(vault.archive.list({project:projectId}).total,6)
  vault.deleteConversation(rows[0].id)
  assert.equal(vault.archive.list({project:projectId}).total,5)
  assert.equal(vault.queryConversations({projectId}).length, 5)
  scheduler.set(projectId, plan)
  engine.deleteProject(projectId)
  assert.equal(engine.getLatestProgress(), null)
  assert.equal(scheduler.get(projectId), undefined)
  assert.equal(vault.queryConversations({projectId}).length, 0)
  assert.equal(vault.listAccounts().length, 3)
  vault.close()
})

it('distinguishes brand evidence from lookalikes across providers',()=>{
  const p={name:'BrandCiteLab',aliases:['GEO+'],ownedDomains:['brandcitelab.com']}
  const rows=[{title:'BrandCited',url:'https://brandcitelab.com.other.net'},
    {title:'关于 BrandCiteLab',url:'https://x.com'},
    {title:'Docs',url:'https://docs.brandcitelab.com/'}]
  for(const [engine,data] of Object.entries({
    baidu:{references:rows},tavily:{results:rows},deepseek:{results:rows},
    volcano:{Result:{WebResults:rows.map(r=>({Title:r.title,Url:r.url}))}},
    wiki:['q',rows.map(r=>r.title),[],rows.map(r=>r.url)]
  }))assert.deepEqual(parseHits(engine,data,p).map(h=>h.match),['其他','品牌文字','官网'])
  assert.throws(()=>parseHits('tavily',{error:'no quota'},p))
  assert.throws(()=>parseHits('deepseek',{},p))
})

it('records activity, pages, redacts, exports and cascades project deletion',()=>{
  const db=new VaultDatabase(path.join(tmpDir,'activity.sqlite'))
  const {id}=db.upsertProject({name:'BrandCiteLab'})
  const f={project:id,kind:'测试'}
  for(let i=0;i<22;i++)db.archive.begin({...f,provider:'wiki'},{i,token:'never',query:'a?key=never'},'never')('成功',{text:'正文'.repeat(5000)+'never',tokens:42})
  assert.equal(db.archive.list({...f,page:2}).rows.length,2)
  assert.equal(db.archive.list({...f,provider:'missing'}).total,0)
  const file=path.join(tmpDir,'io.jsonl')
  assert.equal(db.archive.export(file,f),22)
  const data=fs.readFileSync(file,'utf8')
  assert.ok(!data.includes('never'))
  const records=data.trim().split('\n').map(s=>JSON.parse(s))
  assert.equal(records[0].output.tokens,42)
  assert.ok(records[0].output.text.startsWith('正文'.repeat(5000)))
  db.deleteProject(id)
  assert.equal(db.archive.list({}).total,0)
  db.close()
})

it('shows saved model status without accessing Keychain', () => {
  const vault = new VaultDatabase(path.join(tmpDir, 'no-prompt.sqlite'))
  const router = new LlmRouter(vault)
  router.getConfig()
  const cfg = vault.getKv('llm_config', {})
  cfg.providers[0].encryptedKeyB64 = 'fixture'
  vault.setKv('llm_config', cfg)
  router.decryptSecret = () => assert.fail('display must not decrypt')
  assert.equal(router.getConfig().providers[0].hasKey, true)
  assert.equal(router.getConfig().hasAnyKey, true)
  vault.close()
})

it('tracks published pages using valid post-publication web searches only',()=>{
  const db=new VaultDatabase(path.join(tmpDir,'report.sqlite'))
  const {id}=db.upsertProject({name:'Sample'})
  const publishedUrl='https://example.com/example'
  db.upsertWorkItem({projectId:id,title:'示例',why:'测试',publishedAt:'2026-12-11T01:00:00Z',publishedUrl})
  for(const [engine,at,error] of [['tavily','10'],['tavily','12'],['local','12'],['tavily','13','failed']]){
    db.archive.begin({project:id,provider:engine,kind:'搜索结论'},{})(error?'失败':'成功',{
      at:'2026-12-'+at+'T00:00:00Z',engine,query:'test',hits:[{title:'hello',url:publishedUrl+'?utm_source=a#x',rank:1,match:'官网'}],error
    })
  }
  const html=diagnosis(db,{projectId:id,title:'测试'})
  assert.ok(html.includes('2 次有效查询')&&html.includes('1 次失败')&&html.includes('1 / 1 · 100.0%'))
  db.close()
})

it('distinguishes Baidu video results, Douyin notes and ambiguous short links',()=>{
 const refs=[['https://www.douyin.com/note/123','web'],['https://www.douyin.com/video/123','web'],['https://v.douyin.com/a','web'],['https://www.zhihu.com/zvideo/1','video']]
 const hits=parseHits('baidu',{references:refs.map(([url,type])=>({url,type}))},{name:'BrandCiteLab',ownedDomains:[],aliases:[]})
 assert.deepEqual(hits.map(h=>h.media),['抖音图文','抖音视频','抖音链接','视频'])
})

it('stores the pre-review and edited drafts atomically and preserves the current publication',()=>{
  const vault=new VaultDatabase(path.join(tmpDir,'writing-versions.sqlite'))
  try{
    const project=vault.upsertProject({name:'纸舟'})
    const work=vault.upsertWorkItem({title:'儿童书桌选购',why:'升降',projectId:project.id})
    const field='draftArticle'
    const basis=JSON.stringify({篇幅:'标准图文',提纲:'先量高度',参考资料:[{title:'高度',url:'https://example.org'}]})
    const save=(draft,first)=>vault.saveWritingResult(work.id,field,draft,first,'AI 审稿',basis)
    const history=()=>vault.revisions(work.id,field)
    assert.equal(save('首篇终稿','首篇初稿')[field],'首篇终稿')
    assert.deepEqual(history().map(r=>r.body),['首篇终稿','首篇初稿'])
    vault.updateWorkItem(work.id,{draftArticle:'编辑修改'})
    assert.equal(save('第二篇终稿','第二篇初稿')[field],'编辑修改')
    assert.deepEqual(history().slice(0,2).map(r=>r.basis),[basis,basis])
    assert.deepEqual(history().slice(0,3).map(r=>r.body),['第二篇终稿','第二篇初稿','编辑修改'])
    assert.equal(vault.revisions(work.id,'draftFaq').length,0)
    assert.equal(save('编辑修改','与当前稿重合的另一版原文')[field],'编辑修改')
    assert.equal(history()[0].body,'编辑修改')
    const chosen=history().find(r=>r.body==='首篇初稿')
    assert.equal(vault.updateWorkItem(work.id,{[field]:chosen.body},'采用版本',chosen.basis)[field],'首篇初稿')
    vault.deleteWorkItem(work.id)
    const remaining=history().length
    assert.throws(()=>save('无效终稿','无效初稿'))
    assert.equal(history().length,remaining)
  }finally{vault.close()}
})

it('counts the requests sent before stopping and keeps the completed copy without an extra review call',async()=>{
  const vault=new VaultDatabase(path.join(tmpDir,'writing-stop.sqlite'))
  const original=globalThis.fetch
  let requests=0
  const article='# 桌子怎么调\n\n## 先看肘部\n\n'+'让孩子坐好，看手肘与桌沿的高度。'.repeat(110)
  globalThis.fetch=async()=>Response.json({choices:[{message:{content:++requests===1?'提纲':article}}]})
  try{
    const router=new LlmRouter(vault)
    router.saveProvider('openai','unit-test','gpt-4o-mini')
    const project=vault.upsertProject({name:'纸舟'})
    const work=vault.upsertWorkItem({title:'儿童书桌',why:'高度调节',projectId:project.id})
    const input={topic:'儿童书桌',format:'article',style:'实用教程',mode:'deep',provider:'openai',model:'gpt-4o-mini',urls:[]}
    const result=await router.writeCopy(project,work,input,progress=>{
      if(progress.step===3)throw Error('已停止后续调用')
    })
    assert.equal(result.used,2)
    assert.equal(requests,2)
    assert.equal(vault.getLlmUsageSummary().totalCalls,2)
    assert.equal(result.body,article)
    assert.match(result.warnings.join(' '),/已停止后续调用/)
    await assert.rejects(router.writeCopy(project,work,{...input,model:'different-model'}),/默认模型/)
    assert.equal(requests,2)
  }finally{globalThis.fetch=original;vault.close()}
})
