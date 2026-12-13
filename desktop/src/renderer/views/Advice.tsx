import React from 'react'
import type {AdviceResult,Project,SourceGapsData} from '../../shared-types'
import { useAppStore } from '../store/useAppStore'

type Rows=SourceGapsData['evidence']
const cache=new Map<string,AdviceResult>()
const pending=new Map<string,Promise<AdviceResult>>()

export function Advice({project,rows}:{project:Project;rows:Rows}) {
  const config=useAppStore(s=>s.llmConfig)
  const provider=config?.providers.find(p=>p.id===config.selectedProviderId)
  const scope=JSON.stringify([project.id,project.updatedAt,provider?.id,provider?.selectedModel,
    rows.map(a=>[a.id,a.recommended,a.mentioned,a.misidentified,a.lossReason,a.citations?.length])])
  return <AdvicePanel key={scope} scope={scope} project={project} rows={rows} provider={provider}/>
}

function AdvicePanel({scope,project,rows,provider}:{scope:string;project:Project;rows:Rows;provider?:import('../../shared-types').LlmProviderView}) {
  const {setView,openConvDrawer,refreshProjectData,setActiveWorkId,workItems,showToast,refreshGlobalMeta}=useAppStore()
  const [result,setResult]=React.useState(cache.get(scope))
  const [busy,setBusy]=React.useState(pending.has(scope))
  const [error,setError]=React.useState('')
  const [saving,save]=React.useState(false)
  const batchId=rows[0]?.batchId
  React.useEffect(()=>{
    let live=true
    pending.get(scope)?.then(r=>{if(live)setResult(r)},()=>{if(live)setError('生成失败，请重试')}).finally(()=>{if(live)setBusy(false)})
    return ()=>{live=false}
  },[scope])
  async function generate(){
    if (!provider?.hasKey || !batchId || pending.has(scope)) return
    setBusy(true)
    setError('')
    try {
      const request=window.geopulse.studio.advice({projectId:project.id,batchId,ids:rows.map(a=>a.id),provider:provider.id,model:provider.selectedModel})
      pending.set(scope,request)
      const next=await request
      if(cache.size>=12)cache.delete(cache.keys().next().value!)
      cache.set(scope,next)
      setResult(next)
    } catch(e) {
      setError(String(e).replace(/^.*Error: /,'').slice(0,180))
    } finally {
      pending.delete(scope)
      setBusy(false)
      void refreshGlobalMeta()
    }
  }
  async function create(a:AdviceResult['actions'][number]){
    const row=rows.find(r=>r.id===a.answerId)
    if(!row || saving)return
    save(true)
    try{
      const title=a.channel+' · '+a.title
      const item=workItems.find(w=>w.batchId===batchId && w.title===title && w.why.includes(row.promptText)) ||
        await window.geopulse.studio.createWorkItem({projectId:project.id,batchId,title,tag:'AI 行动建议',
          targetChannels:a.channel,priority:'P1',why:a.reason+' ｜ '+row.platform+' · '+row.promptText,
          winningPattern:a.plan,impactDesc:a.verify,effortDesc:'先做一次验证'})
      await refreshProjectData(project.id)
      if(useAppStore.getState().currentProjectId===project.id){setActiveWorkId(item.id);setView('studio')}
    }catch(e){showToast(String(e),'error')}finally{save(false)}
  }
  return <div className="advice15">
    {!rows.length ? <p>当前范围没有有效回答，请切换平台或完成检测。</p> :
      !provider?.hasKey ? <p>请先配置默认模型。 <button className="proof13" onClick={()=>setView('llm')}>配置模型与 API →</button></p> :
      <div className="flex gap-4 items-center justify-between">
        <div><b>{provider.name} · {provider.selectedModel}</b>　<button className="proof13" onClick={()=>setView('llm')}>更换模型</button>
        <p>生成时发送品牌与竞品资料、引用统计、抽样原题、检索词、来源标题和判读，可能产生费用。</p></div>
        <button disabled={busy} className="primary15" onClick={generate}>{busy?'分析中…':result?'重新生成':'生成 AI 建议'}</button>
      </div>}
    {error && <div role="alert" className="text-amber-700 dark:text-amber-400">{error}。{result?'保留上次建议。':'可切回本地规则。'}</div>}
    {result && <><h3>{result.summary}</h3>
      {result.actions.map((a,i)=>{
        const row=rows.find(r=>r.id===a.answerId)
        return row && <article key={i}>
          <b>{i+1}　{a.channel} · {a.title}</b>
          <p><strong>依据</strong>{a.reason}</p><p><strong>执行</strong>{a.plan}</p><p><strong>复测</strong>{a.verify}</p>
          <div className="flex items-center gap-4 justify-between">
            <button className="proof13 min-w-0" onClick={()=>openConvDrawer(row.id)}>{row.platform} · {row.promptText} ↗</button>
            <button disabled={saving} className="proof13 shrink-0" onClick={()=>create(a)}>转为优化任务 →</button>
          </div>
        </article>
      })}</>}
  </div>
}
