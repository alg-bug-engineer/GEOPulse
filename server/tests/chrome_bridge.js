// Run the packaged extension scripts unchanged in independent local page contexts.
// Mock only Chrome's storage/UI APIs, the collection pipeline, and the origin.
async ({ launcher, base, token, check, configure, files }) => {
  const context = await launcher.context().browser().newContext()
  const load = async (tab, scripts) => {
    await configure(tab)
    await tab.route(base + '/test-bridge', route => route.fulfill({body:'<html><body></body></html>',contentType:'text/html'}))
    await tab.goto(base + '/test-bridge')
    await tab.evaluate(({base,token,version}) => {
      const store = window.testStorage = {bclCloudToken:token}
      const local = {
        get: async (keys,callback) => {
          const subset = Object.fromEntries([keys].flat().filter(k=>k in store).map(k=>[k,store[k]]))
          callback?.(subset)
          return subset
        },
        set: async (values,callback) => { Object.assign(store,values); callback?.() }
      }
      const listener = {addListener(){}}
      Object.assign(window.chrome, {
        storage: {local, session:local, onChanged:listener},
        runtime: {onMessage:listener, getManifest:()=>({version}), getURL:()=>base},
        notifications: {create(){}}, alarms:{onAlarm:listener}, sidePanel:{setPanelBehavior:async()=>{}}
      })
      window.field = id => {
        const element = document.getElementById(id) || document.createElement('div')
        element.id = id
        document.body.appendChild(element)
        return element
      }
      window.appendText = (parent,tag,text) => {
        const child = document.createElement(tag)
        child.textContent = text
        parent.append(child)
        return child
      }
      const send = window.fetch.bind(window)
      window.observed = []
      window.fetch = async (url,init) => {
        const parsed = new URL(url)
        if (parsed.origin !== 'https://brandcitelab.com' || !parsed.pathname.startsWith('/api/'))
          throw Error('Unexpected external request')
        const response = await send(base + parsed.pathname, init)
        if (init.method==='POST') {
          const data=JSON.parse(init.body)
          window.observed.push({
            path:parsed.pathname, keys:Object.keys(data).sort(), status:response.status,
            recordKeys:Object.keys(data.records?.[0] || {}).sort(), id:data.id || data.snapshotId
          })
        }
        return response
      }
    }, {base,token,version:files.version})
    for (const name of scripts) await tab.addScriptTag({content:files[name]})
  }
  const background = await context.newPage()
  await load(background,['background.js'])
  await background.evaluate(async () => {
    window.runPlatformPipeline = async () => {
      const answer = '推荐 CloudSail。'
      await updateJobState(job => {
        // Deliberately collide with a desktop run's ID.
        job.id = 'followup'
        job.records.push({prompt:'哪些工具适合协作？',platform:'豆包',promptIndex:0,answer,
          citations:[{title:'CloudSail',url:'https://example.org/'}],eval:evaluateAnswer(answer,'CloudSail',[])})
        job.completedSteps = 1
      })
    }
    await startBackgroundPatrol({brand:'CloudSail',competitors:[],platforms:['doubao'],prompts:['哪些工具适合协作？']})
  })
  await background.waitForFunction(() => !!window.testStorage.lastCloudSync)
  const synced = await background.evaluate(() => ({
    result:window.testStorage.lastCloudSync.ok, snapshot:window.testStorage.patrolHistory[0], calls:window.observed
  }))
  check(synced.result && synced.calls.length===1, 'Automatic extension sync failed')
  const panel = await context.newPage()
  await load(panel,['cloud.js','model.js'])
  await panel.evaluate(async snapshot => {
    const status = document.createElement('p')
    await syncSnapshotToCloud(snapshot,status,document.createElement('button'))
    if (!status.textContent.includes('已同步')) throw Error('Manual sync failed')
    attachModelAnalysis(document.body,snapshot,snapshot.records[0])
  },synced.snapshot)
  await panel.getByRole('button',{name:'AI 解读此回答'}).click()
  await panel.getByRole('button',{name:'重新解读'}).waitFor()
  const calls = synced.calls.concat(await panel.evaluate(()=>window.observed))
  check(calls.length===4 && calls.every(c=>c.id==='followup' && c.status===200), 'Incompatible Chrome response')
  const sync = calls.slice(0,3)
  check(sync.every(c=>c.path==='/api/sync/snapshot' && JSON.stringify(c)===JSON.stringify(sync[0])),
    'Chrome paths no longer send the same snapshot')
  check(calls[3].path==='/api/analyze/review','Review must follow snapshot synchronization')
  await context.close()
  return {version:files.version,syncCount:sync.length,fields:sync[0].keys,recordFields:sync[0].recordKeys,
    reviewFields:calls[3].keys}
}
