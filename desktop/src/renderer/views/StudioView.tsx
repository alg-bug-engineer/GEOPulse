import {WritingStandard} from './WritingStandard'
import {WritingGuide} from './WritingGuide'
import {CopyReview} from './CopyReview'
import {ArticleExcerpt} from './ArticleExcerpt'
import type {CopyProgress} from '../../shared-types'
import {writingBudget,writingMaterials,lengths} from '../../../../shared/prompts/writing-plan.js'
import {SearchClippings} from './SearchClippings'
import {buildWritingInsights,buildTopicOptions} from '../../../../shared/metrics/writing-insights.js'
import {formats,claimsOf,optionalClaim,topicFor,figureChoices} from '../../../../shared/prompts/copy.js'
import {History} from './History'
import {Manuscript} from './Manuscript'
import {draftSources} from '../../../../shared/metrics/draft-sources.js'
import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'

const STATUS_OPTIONS = ['待执行', '已交付内容团队', '已发布待复测', '复测已生效']
const DRAFT_TABS: Array<{ id: 'douyin' | 'article' | 'faq' | 'brief'; label: string }> = [
  { id: 'douyin', label: '短视频口播稿' },
  { id: 'article', label: '图文稿' },
  { id: 'faq', label: '官网 / 详情页 FAQ' },
  { id: 'brief', label: '团队执行简报' }
]

export const StudioView: React.FC = () => {
  const {
    workItems,sourceGaps,openConvDrawer,
    activeWorkId,
    activeDraftTab,
    currentProjectId,
    projects,
    llmConfig,
    setActiveWorkId,
    setActiveDraftTab,
    setView,setDiagTab,
    setModalOpen,
    refreshGlobalMeta,
    refreshProjectData,
    showToast
  } = useAppStore()

  const project = projects.find((p) => p.id === currentProjectId)
  const activeItem = workItems.find((w) => w.id === activeWorkId) || workItems[0] || null

  const [picked,pick]=useState<string[]|null>(null)
  const [focus,chooseFocus]=useState('')
  const pool=React.useMemo(()=>(sourceGaps?.evidence||[]).filter(a=>!activeItem?.batchId||a.batchId===activeItem.batchId),[sourceGaps,activeItem?.batchId])
  const questions=[...new Set(pool.map(a=>a.promptText.trim()))]
  const [figure,setFigure]=useState('自动')
  const [audience,setAudience]=useState('')
  const [comparison,setComparison]=useState('')
  const [claimOverrides,setClaimOverrides]=useState<Record<string,boolean>>({})
  const [direction,direct]=useState('')
  const [epoch,bump]=useState(0)
  const [topic,setTopic]=useState('')
  const [channel,setChannel]=useState('')
  const [headline,setHeadline]=useState('')
  const [anchor,setAnchor]=useState('')
  const [selectedStyle,setStyle]=useState('')
  const [rewrite,setRewrite]=useState(false)
  const format=formats[activeDraftTab]
  const styles:Record<string,string>=format.styles
  const style=Object.hasOwn(styles,selectedStyle)?selectedStyle:Object.keys(styles)[0]
  const destination=channel||({article:['知乎','微信公众号','小红书','今日头条','官网'].find(x=>activeItem?.targetChannels?.includes(x))||'知乎',douyin:'抖音',faq:'官网',brief:'团队内部'})[activeDraftTab]
  const [notes,annotate]=useState('')
  const [sellingPoints, setSellingPoints] = useState('')
  const claims=claimsOf(sellingPoints)
  const activeClaims=claims.filter(c=>claimOverrides[c]??!optionalClaim(c))
  const [mode,setMode]=useState<'quick'|'deep'>('quick')
  const [lengthPreset,setLength]=useState('standard')
  const [targetWords,setTarget]=useState(2000)
  const [progress,setProgress]=useState<CopyProgress>()
  const [stopping,stop]=useState(false)
  const [notice,setNotice]=useState('')
  const [folded,fold]=useState(false)
  const desk=React.useRef<HTMLFieldSetElement>(null)
  function showDesk(compact:boolean){
    fold(compact)
    requestAnimationFrame(()=>desk.current?.scrollIntoView({block:'start'}))
  }
  const directions=React.useRef<HTMLTextAreaElement>(null)
  const budget=writingBudget({format:activeDraftTab,mode,lengthPreset,targetWords})
  const engine=llmConfig?.providers.find(p=>p.id===llmConfig.selectedProviderId)
  const facts=activeClaims.join('；')
  const lookup=React.useDeferredValue(topic)
  const ideas=React.useMemo(()=>activeItem&&project?buildTopicOptions(project,activeItem,pool,facts):[],[activeItem,project,pool,facts])
  const context=React.useMemo(()=>({project,focus,sellingPoints:facts,style,channel:destination,direction,task:activeItem}),
    [project,focus,facts,style,destination,direction,activeItem])
  const sources=React.useMemo(()=>activeItem?draftSources(pool,{...activeItem,...context,title:lookup}):[],[pool,activeItem,lookup,context])
  const selected=React.useMemo(()=>picked?sources.filter(s=>picked.includes(s.url)):
    sources.filter(s=>s.title).slice(0,8),[picked,sources])
  const insights=React.useMemo(()=>buildWritingInsights(pool,selected,project||{},lookup,focus,context),[pool,selected,project,lookup,focus,context])
  const selectedUrls=selected.map(s=>s.url)
  const materials=writingMaterials({topic,sellingPoints:facts,headline,direction,comparison:style==='对比评测'?comparison:'',urls:selectedUrls,anchor},selected,insights)
  useEffect(()=>window.geopulse.studio.onWriting(p=>{if(p.workId===activeItem?.id)setProgress(p)}),[activeItem?.id])
  function changeTopic(next:string) {
    setTopic(next)
    chooseFocus('')
    pick(null)
    setAnchor('')
  }
  useEffect(()=>{
    const base=topicFor(activeItem,project,questions)
    const suggested=project&&activeItem&&(activeItem.batchId||base!==activeItem.title.trim())
      ?buildTopicOptions(project,activeItem,pool,claimsOf(project.realSellingPoints).filter(c=>!optionalClaim(c)))[0]:undefined
    changeTopic(suggested?.title||base)
    chooseFocus(suggested?.focus||questions.find(q=>q&&activeItem?.title.includes(q))||'')
    fold(false)
    setMode('quick')
    setLength('standard')
    setTarget(2000)
    setNotice('')
    setProgress(undefined)
    setActiveDraftTab(/抖音|视频号|短视频/.test(activeItem?.targetChannels||'')?'douyin':/FAQ/.test(activeItem?.targetChannels||'')?'faq':'article')
    annotate('')
    setAudience(project?.promptGenCtx?.persona||'')
    setClaimOverrides({})
    setComparison('')
    setFigure('自动')
    setStyle(suggested?.style||'')
    setChannel('')
    setRewrite(false)
    setHeadline('')
    direct('')
    bump(0)
  },[activeItem?.id,currentProjectId])
  const [draftText, setDraftText] = useState('')
  const [generatingBatch, setGeneratingBatch] = useState(false)
  const [draftError, setDraftError] = useState('')
  const [regenBusy, setRegenBusy] = useState(false)
  const [savingSelling, setSavingSelling] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newWhy, setNewWhy] = useState('')
  const [newPriority, setNewPriority] = useState<'P0' | 'P1' | 'P2'>('P1')
  const [newChannels, setNewChannels] = useState('')

  useEffect(() => {
    setSellingPoints(project?.realSellingPoints || '')
  }, [project?.id, project?.realSellingPoints])

  const storeDraftText = activeItem
    ? activeDraftTab === 'douyin'
      ? activeItem.draftDouyin
      : activeDraftTab === 'article'
        ? activeItem.draftArticle
        : activeDraftTab === 'faq'
          ? activeItem.draftFaq
          : activeItem.draftBrief
    : ''

  useEffect(() => {
    setDraftError('')
    setDraftText(storeDraftText || '')
  }, [activeItem?.id, activeDraftTab, storeDraftText])

  const handleGenerateFromBatch = async () => {
    if (!currentProjectId) return
    setGeneratingBatch(true)
    try {
      const res = await window.geopulse.studio.generateFromBatch(currentProjectId)
      const createdList = Array.isArray(res) ? res : res ? [res] : []
      await refreshProjectData(currentProjectId)
      if (createdList.length > 0 && createdList[0]?.id) {
        setActiveWorkId(createdList[0].id)
        if (createdList[0].draftFailed) {
          showToast('任务已保存，AI 出稿失败。请检查模型配置后重新生成。', 'warning')
          return
        }
        showToast(`已从最新实测差距提炼优化任务「${createdList[0].title}」`, 'success')
      } else {
        showToast('暂无可提炼的失分项', 'info')
      }
    } catch (e: any) {
      showToast(e?.message || '提炼任务失败，请确认已完成巡检采样', 'error')
    } finally {
      setGeneratingBatch(false)
    }
  }

  const handleSaveSellingPoints = async () => {
    if (!project) return
    setSavingSelling(true)
    try {
      await window.geopulse.projects.upsert({
        ...project,
        realSellingPoints: sellingPoints.trim()
      })
      await refreshGlobalMeta()
      showToast('项目核心真实卖点已保存', 'success')
    } finally {
      setSavingSelling(false)
    }
  }

  const handleCreateManual = async () => {
    if (!currentProjectId || !newTitle.trim()) {
      showToast('请填写任务标题', 'warning')
      return
    }
    try {
      const item = await window.geopulse.studio.createWorkItem({
        projectId: currentProjectId,
        title: newTitle.trim(),
        why: newWhy.trim() || '人工创建的 GEO 内容优化任务',
        priority: newPriority,
        targetChannels: newChannels.trim()
      })
      setNewTitle('')
      setNewWhy('')
      setNewChannels('')
      setCreateOpen(false)
      await refreshProjectData(currentProjectId)
      setActiveWorkId(item.id)
      showToast('已新建优化任务', 'success')
    } catch (e: any) {
      showToast(e?.message || '创建失败', 'error')
    }
  }

  const handleRegenDraft = async () => {
    if (!activeItem || activeItem.projectId!==currentProjectId) return
    if (!engine?.hasKey || !engine.selectedModel) {
      showToast('请先在「模型与 API」配置默认模型和密钥', 'warning')
      return
    }
    if(!topic.trim()||!budget.valid||regenBusy)return
    setDraftError('')
    setProgress(undefined)
    stop(false)
    setNotice('')
    setRegenBusy(true)
    try {
      const result=await window.geopulse.studio.writeCopy(activeItem.id,{
        mode,lengthPreset,targetWords,provider:engine.id,model:engine.selectedModel,
        format:activeDraftTab,style,topic,channel:destination,headline,anchor,direction,notes,audience,
        comparison:style==='对比评测'?comparison:undefined,figure:activeDraftTab==='article'?figure:undefined,
        sellingPoints:facts,focus,rewrite,urls:selectedUrls
      })
      await refreshGlobalMeta()
      await refreshProjectData(currentProjectId)
      if(useAppStore.getState().currentProjectId!==currentProjectId)return
      bump(n=>n+1)
      showDesk(true)
      setNotice([result.complete?'新版本已保存':'已保存未完成稿','正文 '+result.count+' 字','实际调用 '+result.used+' 次'].join(' · ')+(result.warnings.length?'。'+result.warnings.join('。'):''))
      showToast(result.complete?'新版本已保存，可在版本历史中对比':'已保存完成的部分，请在版本历史中查看',result.warnings.length?'warning':'success')
    } catch (e: any) {
      await refreshGlobalMeta()
      if(e?.message?.includes('已停止后续调用'))setNotice('已停止后续调用，当前稿件未改变。')
      else setDraftError(e?.message?.replace(/^.*?Error: /, '') || 'AI 生成参考稿失败')
    } finally {
      setRegenBusy(false)
    }
  }

  const handleDraftBlur = async (val: string) => {
    if (!activeItem || val === (storeDraftText || '')) return
    const patch =
      activeDraftTab === 'douyin'
        ? { draftDouyin: val }
        : activeDraftTab === 'article'
          ? { draftArticle: val }
          : activeDraftTab === 'faq'
            ? { draftFaq: val }
            : { draftBrief: val }
    try {
      await window.geopulse.studio.updateWorkItem(activeItem.id, patch)
      await refreshProjectData(currentProjectId)
      showToast('修改已保存','success')
    } catch {
      showToast('未能保存修改，请先复制备份','error')
    }
  }

  return (
    <div className="space-y-3 studio16">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight">内容创作</h1>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            从顾客问题中找选题，按渠道写文章、视频脚本和官网问答。
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button className="text-xs text-accent" onClick={()=>{setDiagTab('plan');setView('diagnosis')}}>规则与 AI 行动建议 →</button>
          <button
            onClick={() => setCreateOpen((v) => !v)}
            className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium cursor-pointer"
          >
            ＋ 新建任务
          </button>
          <button
            onClick={() => setModalOpen('patrol', true)}
            className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[12px] font-medium cursor-pointer"
          >
            发布后定向复测
          </button>
          <button
            disabled={generatingBatch||regenBusy}
            onClick={handleGenerateFromBatch}
            className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 text-[12px] font-medium cursor-pointer disabled:opacity-50"
          >
            {generatingBatch ? '提炼中...' : '从实测差距自动提炼任务'}
          </button>
        </div>
      </div>

      {createOpen && (
        <div className="p-4 rounded-lg bg-white dark:bg-zinc-900 border border-accent/40 space-y-3 text-[12px]">
          <div className="font-semibold">新建人工优化任务</div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="任务标题（如：攻克知乎高赞榜单对比帖）"
              className="md:col-span-2 h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
            />
            <select
              value={newPriority}
              onChange={(e) => setNewPriority(e.target.value as 'P0' | 'P1' | 'P2')}
              className="h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950"
            >
              <option value="P0">P0 紧急最高优先级</option>
              <option value="P1">P1 高优先级</option>
              <option value="P2">P2 常规补齐</option>
            </select>
            <input
              value={newChannels}
              onChange={(e) => setNewChannels(e.target.value)}
              placeholder="目标渠道（如：知乎 / 抖音 / 官网）"
              className="h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
            />
          </div>
          <input
            value={newWhy}
            onChange={(e) => setNewWhy(e.target.value)}
            placeholder="诊断依据或目标失分问题说明..."
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 outline-none focus:border-accent"
          />
          <div className="flex justify-end gap-2">
            <button onClick={() => setCreateOpen(false)} className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700">
              取消
            </button>
            <button onClick={handleCreateManual} className="h-8 px-4 rounded bg-accent text-white font-medium">
              保存任务
            </button>
          </div>
        </div>
      )}

      {workItems.length === 0 ? (
        <div className="p-10 rounded-lg bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-700 text-center space-y-2.5">
          <div className="text-[13.5px] font-semibold">当前项目暂无优化建议任务</div>
          <p className="text-[12px] text-zinc-500">
            完成巡检后点击右上角「从实测差距自动提炼任务」，或在「差距与来源分析 → 高权重信源缺口」将单条缺口转为优化任务，也可手动创建工单。
          </p>
        </div>
      ) : (
        <div className="workspace16">
          {/* 左：优先级任务列表 + 品牌真实卖点 */}
          <div className="space-y-2.5">
            <div className="space-y-2 max-h-[35vh] overflow-auto">
            {workItems.map((w) => {
              const selected = activeItem?.id === w.id
              return (
                <button
                  key={w.id}
                  disabled={regenBusy} onClick={() => setActiveWorkId(w.id)}
                  className={`w-full text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                    selected
                      ? 'bg-white dark:bg-zinc-900 border-zinc-900 dark:border-zinc-200 shadow-sm'
                      : 'bg-white/70 dark:bg-zinc-900/70 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 font-mono text-[10px] font-semibold">
                      {w.priority} · {w.tag}
                    </span>
                    <span className="text-[10.5px] font-mono text-zinc-500">{w.status}</span>
                  </div>
                  <div className="text-[12.5px] font-semibold leading-snug text-zinc-900 dark:text-zinc-100">{w.title}</div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                    <span>预期：{w.impactDesc || '—'}</span>
                    <span>{w.effortDesc || '—'}</span>
                  </div>
                </button>
              )
            })}

            </div>
            {/* 品牌核心事实卖点输入卡 */}
            <div className="p-3.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold">品牌事实库 · 全项目</span>
                {!llmConfig?.selectedHasKey && (
                  <button onClick={() => setView('llm')} className="text-[11px] text-amber-600 hover:underline">
                    去配 Key →
                  </button>
                )}
              </div>
              <textarea
                rows={3}
                value={sellingPoints}
                onChange={(e) => setSellingPoints(e.target.value)}
                placeholder="每行一条已确认的产品特点，按篇选择使用"
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 p-2 text-[11.5px] leading-relaxed focus:outline-none focus:border-zinc-500"
              />
              <p className="text-[11px] text-zinc-500">分号或换行分隔。收费和授权信息默认不选。</p>
              <div className="flex items-center gap-2">
                <button
                  disabled={savingSelling||regenBusy}
                  onClick={handleSaveSellingPoints}
                  className="px-2.5 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 text-[11.5px] hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                >
                  {savingSelling ? '保存中...' : '保存卖点'}
                </button>
              </div>

            </div>
          </div>

          {/* 右：优化依据与可编辑参考稿 */}
          {activeItem && (
            <div className="min-w-0 p-4 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
                <details className="flex-1 min-w-0 leading-6 break-words">
                  <summary className="text-[12px] font-semibold truncate">任务依据　{activeItem.tag} · {activeItem.targetChannels||'未指定渠道'}　⌄</summary>
                  <p className="text-xs">{activeItem.title}</p>
                  <p className="text-[11.5px] text-zinc-500">诊断依据：{activeItem.why}</p>
                  <p className="text-[11.5px] text-zinc-600 dark:text-zinc-400">
                    建议投放渠道：<strong className="text-zinc-900 dark:text-zinc-100">{activeItem.targetChannels || '未指定'}</strong>
                    {activeItem.winningPattern ? ` · ${activeItem.winningPattern}` : ''}
                  </p>
                </details>
                <div className="flex items-center gap-2">
                  <select
                    disabled={regenBusy} value={activeItem.status}
                    onChange={async (e) => {
                      await window.geopulse.studio.updateWorkItem(activeItem.id, { status: e.target.value })
                      await refreshProjectData(currentProjectId)
                      showToast('任务推进状态已更新', 'success')
                    }}
                    className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 px-2 py-1 text-[11.5px] cursor-pointer"
                  >
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <button
                    disabled={regenBusy}
                    onClick={async () => {
                      if (!window.confirm('确认删除该优化任务？')) return
                      await window.geopulse.studio.deleteWorkItem(activeItem.id)
                      await refreshProjectData(currentProjectId)
                      showToast('任务已删除', 'info')
                    }}
                    className="px-2.5 py-1 rounded-md border border-rose-200 dark:border-rose-900 text-rose-600 text-[11.5px] cursor-pointer"
                  >
                    删除
                  </button>
                </div>
              </div>

              <fieldset ref={desk} disabled={regenBusy} className="compose20">
                <div className="flex flex-wrap gap-2">
                  {DRAFT_TABS.map(t=><button key={t.id} aria-pressed={activeDraftTab===t.id} onClick={()=>{if(t.id!==activeDraftTab){setActiveDraftTab(t.id);setRewrite(false);setStyle('');setChannel('');setNotice('');fold(false);bump(0)}}}>{formats[t.id].label}</button>)}
                  {(folded||draftText)&&<button className="ml-auto underline underline-offset-4" aria-expanded={!folded} onClick={()=>showDesk(!folded)}>{folded?'展开写作设置':'收起设置 · 看稿件'}</button>}
                </div>
                {folded&&<p className="truncate">{destination} · {style}　{topic}</p>}
                <div className={folded?'hidden':'contents'}>
                {ideas.length>0&&activeDraftTab!=='brief'&&<div className="ideas22">
                  <div className="flex items-baseline gap-2"><b>从顾客问题选题</b><span>按本篇主推和引用匹配，可直接修改主题</span></div>
                  {ideas.map(idea=><button key={idea.title} aria-pressed={topic===idea.title&&focus===idea.focus}
                    title={idea.angle+' · 原题 '+idea.focus} onClick={()=>{
                      changeTopic(idea.title)
                      chooseFocus(idea.focus)
                      if(activeDraftTab==='article')setStyle(idea.style)
                    }}>
                    {activeDraftTab==='article'&&<span>{idea.style}</span>}
                    <strong>{idea.title}</strong>
                  </button>)}
                </div>}
                <label>写作主题<input aria-label="写作主题" maxLength={250} value={topic} onChange={e=>changeTopic(e.target.value)} placeholder="写下这篇内容要解决的具体问题"/></label>
                <div className="settings22">
                  <label>发布渠道<select value={destination} onChange={e=>setChannel(e.target.value)}>{['知乎','抖音','微信公众号','小红书','今日头条','官网','视频号','团队内部','其他'].map(x=><option key={x}>{x}</option>)}</select></label>
                  <label className="flex-1">写作风格<select aria-label="写作风格" value={style} onChange={e=>setStyle(e.target.value)}>{Object.keys(format.styles).map(x=><option key={x}>{x}</option>)}</select></label>
                  {activeDraftTab==='article'&&<label>篇幅<select aria-label="篇幅" value={lengthPreset} onChange={e=>setLength(e.target.value)}>
                    {Object.entries(lengths).map(([id,[name,low,high]])=><option key={id} value={id}>{name}{low?' · '+low+'–'+high+' 字':''}</option>)}
                  </select></label>}
                  {activeDraftTab==='article'&&<label>配图<select aria-label="配图" value={figure} onChange={e=>setFigure(e.target.value)}>{figureChoices.map(x=><option key={x} value={x}>{['自动','无图'].includes(x)?x:x+'图'}</option>)}</select></label>}
                </div>
                {activeDraftTab==='article'&&lengthPreset==='custom'&&<div className="flex gap-3 items-center">
                  <label className="w-32">目标正文字数<input type="number" aria-label="目标正文字数" min={400} max={12000} value={targetWords||''} onChange={e=>setTarget(Number(e.target.value))}/></label>
                  {budget.valid?<span>允许上下浮动 10% · {budget.min}–{budget.max} 字</span>:<div className="text-rose-600" role="alert">请输入 400 至 12000 的整数</div>}
                </div>}
                <p>{styles[style]}</p>
                {style==='对比评测'&&<label>竞品事实与出处
                  <textarea aria-label="竞品事实与出处" rows={3} maxLength={4000} value={comparison} onChange={e=>setComparison(e.target.value)} placeholder="每行写出产品名、同一维度的具体差异和出处。也可以在参考素材里选取搜索摘要。"/>
                  <span>{insights.guidance.rivals.length?'同题出现过 '+insights.guidance.rivals.join('、')+'。':''}缺少可比事实时写品类选购与品牌应用，避免虚构横评。</span>
                </label>}
                <div className="pitch21">
                  <b>本篇主推</b><span>　勾选要写的产品特点</span>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1">
                    {claims.map(c=><label key={c}><input type="checkbox" checked={activeClaims.includes(c)} onChange={e=>setClaimOverrides({...claimOverrides,[c]:e.target.checked})}/>{c}</label>)}
                    {!claims.length&&<p>在品牌事实库填写产品特点，或在参考素材补充具体事实。</p>}
                  </div>
                </div>
                <input aria-label="指定标题" value={headline} onChange={e=>setHeadline(e.target.value)} placeholder="指定标题（可选） · 留空由 AI 根据主题拟写"/>
                <textarea ref={directions} aria-label="写作要求" rows={2} maxLength={2400} value={direction} onChange={e=>direct(e.target.value)} placeholder="写作要求 · 想打动哪种顾客？从什么场景开篇？希望读者看完做什么？"/>
                <WritingGuide materials={materials} insights={insights} focus={focus} chooseFocus={chooseFocus}/>
                <details className="sources16">
                  <summary>读者与参考素材 · 已选 {selected.length} 篇　{selectedUrls.includes(anchor)?'已指定范文':'选范文、读原文并摘录'}{notes.trim()?' · 已附摘录':''}</summary>
                  <label>写给谁<input aria-label="目标读者" value={audience} onChange={e=>setAudience(e.target.value)} placeholder="目标读者"/></label>
                  <p>默认选取最多 8 个相关标题，排除品牌混淆回答。点「范文」借鉴标题写法，点「摘录」读取公开原文。只有你加入的摘录会随稿发送。</p>
                  <select aria-label="关联问题" value={focus} onChange={e=>chooseFocus(e.target.value)}>
                    <option value="">根据主题匹配原题</option>
                    {questions.map(q=><option key={q}>{q}</option>)}
                  </select>
                  {selectedUrls.includes(anchor)&&<div className="flex items-center gap-3 py-2"><span className="flex-1">{sources.find(s=>s.url===anchor)?.title}</span><button className="underline" onClick={()=>changeTopic(sources.find(s=>s.url===anchor)?.title||topic)}>用作选题</button></div>}
                  <div className="max-h-56 overflow-auto">
                    {sources.map(s=><div className="ref16" key={s.url}>
                      <input type="checkbox" aria-label={s.title||s.domain} checked={selected.includes(s)} disabled={!s.title} onChange={e=>{
                        if(!e.target.checked&&anchor===s.url)setAnchor('')
                        pick((e.target.checked?[...selected,s]:selected.filter(r=>r.url!==s.url)).map(r=>r.url))
                      }}/>
                      <b>{s.count} 次</b>
                      <button className="truncate text-left" title={s.title||s.url} onClick={()=>window.geopulse.app.openExternal(s.url)}>{s.title||s.domain} ↗</button>
                      <button disabled={!s.title} aria-pressed={anchor===s.url} onClick={()=>{setAnchor(anchor===s.url?'':s.url);pick([...selected,s].map(r=>r.url))}}>{!s.title?'缺标题':anchor===s.url?'已选范文':'范文'}</button>
                      <button onClick={()=>openConvDrawer(s.questions[0].id)}>原题</button>
                      <ArticleExcerpt projectId={currentProjectId} url={s.url} disabled={regenBusy} onAdd={excerpt=>{
                        const next=[notes.trimEnd(),excerpt].filter(Boolean).join('\n\n')
                        if(next.length>10000){showToast('摘录合计超过 10000 字，请先精简','warning');return false}
                        annotate(next)
                      }}/>
                    </div>)}
                  </div>
                  <SearchClippings projectId={currentProjectId} topic={lookup} urls={selected.map(s=>s.url)} value={notes} onChange={annotate}/>
                  <textarea rows={3} maxLength={10000} aria-label="补充资料" value={notes} onChange={e=>annotate(e.target.value)} placeholder="补充事实、报价、产品差异或范文摘录，并注明出处"/>
                </details>
                {budget.valid&&<WritingStandard format={activeDraftTab} style={style} channel={destination}
                  lengthPreset={lengthPreset} targetWords={targetWords} figure={figure}/>}
                <div className="run22">
                  <div className="flex items-center flex-wrap gap-1">
                    <button aria-pressed={mode==='quick'} onClick={()=>setMode('quick')}>直接写稿</button>
                    <button aria-pressed={mode==='deep'} onClick={()=>setMode('deep')}>先策划再审稿</button>
                    {storeDraftText&&<label className="ml-2"><input type="checkbox" checked={rewrite} onChange={e=>setRewrite(e.target.checked)}/> 基于当前稿改写</label>}
                    <button className="write20 ml-auto" disabled={!topic.trim()||topic!==lookup||!budget.valid} onClick={handleRegenDraft}>{regenBusy?'写作中…':'AI 生成'+format.label}{budget.valid?' · '+budget.calls+' 次':''}</button>
                  </div>
                  <div className="flex flex-wrap gap-x-3 mt-2">
                    <b>{engine?.hasKey?engine.selectedModel:'请配置默认模型'}</b>
                    <span>{budget.deep?'分析素材与提纲 → ':''}{budget.parts>1?'分 '+budget.parts+' 部分写作':'撰写全文'}{budget.deep?' → 逐段审稿':''} · {budget.valid?'最多 '+budget.calls+' 次调用，可能产生费用':'请检查字数'}</span>
                  </div>
                  <p className="mt-1">发送写作设置、所选卖点、相关问题与检索词、参考标题及已添加的资料。{rewrite?'改写附当前稿。':''}{budget.deep?'后续步骤会携带提纲与生成内容。':''}原始回答留在本机。</p>
                </div>
                </div>
              </fieldset>
              {regenBusy&&<div className="running22" role="status">
                <strong>{progress?progress.label+' · '+progress.step+'/'+progress.total:'准备素材…'}</strong>
                <progress value={progress?.step||0} max={budget.calls}/>
                {(progress?.step||0)<budget.calls&&<button disabled={stopping} onClick={()=>{stop(true);void window.geopulse.studio.stopWriting(activeItem.id)}}>{stopping?'当前调用结束后停止':'停止后续调用'}</button>}
              </div>}
              {notice&&<div role="status" className="text-xs leading-5 py-2">{notice}</div>}
              {draftError && <div role="alert" className="text-xs text-rose-600 leading-5 break-words">
                {draftError}。原稿已保留。 <button className="underline" onClick={() => setView('llm')}>检查模型设置</button>
              </div>}
              <History key={activeItem.id+activeDraftTab} work={activeItem.id} tab={activeDraftTab} current={draftText} epoch={epoch} busy={regenBusy}
                reuse={materials=>{
                  const append=(current:string,source:string)=>!source||current.includes(source)?current:[current,source].filter(Boolean).join('\n\n')
                  const combined=append(notes,materials.notes)
                  const facts=append(comparison,materials.comparison)
                  if(combined.length>10000||facts.length>4000){
                    showToast('合并后超过输入上限，请先精简已有资料','warning')
                    return
                  }
                  fold(false)
                  annotate(combined)
                  if(materials.comparison){setComparison(facts);setStyle('对比评测')}
                  showToast('已加入写作资料，当前稿件保持不变','success')
                }}/>
              <CopyReview text={draftText} brand={project?.name||''} format={activeDraftTab} style={style} figure={figure}
                min={budget.min} max={budget.max} urls={selectedUrls} facts={[facts,style==='对比评测'?comparison:'',notes].join('\n')}
                onRevise={regenBusy?undefined:lines=>{
                  const next=[...new Set([...direction.split('\n'),...lines.split('\n')].filter(Boolean))].join('\n')
                  if(next.length>2400)return showToast('请精简写作要求至 2400 字以内','warning')
                  direct(next)
                  setRewrite(true)
                  fold(false)
                  requestAnimationFrame(()=>directions.current?.focus())
                }}/>
              <Manuscript internal={activeDraftTab==='brief'} key={activeItem.id+activeDraftTab+String(regenBusy)} busy={regenBusy} text={draftText} edit={setDraftText} save={handleDraftBlur}/>
              <details className="text-xs border-t border-zinc-200 dark:border-zinc-800 pt-3">
                <summary className="mb-2">发布追踪 · {activeItem.publishedUrl?'已登记':'登记链接与时间'}</summary>
              <form key={activeItem.id+activeItem.updatedAt} className="flex flex-wrap items-center gap-2 text-xs" onSubmit={async e=>{
                e.preventDefault()
                const values=new FormData(e.currentTarget)
                try{
                  const url=new URL(String(values.get('url')))
                  const date=new Date(String(values.get('date')))
                  if(!['https:','http:'].includes(url.protocol)||url.username||url.password||!(date.getTime()<=Date.now()))throw Error()
                  url.hash=''
                  await window.geopulse.studio.updateWorkItem(activeItem.id,{publishedUrl:url.href,publishedAt:date.toISOString(),status:'已发布待复测'})
                  await refreshProjectData(currentProjectId)
                  showToast('已登记，后续研报将核对该页面是否被搜索或引用','success')
                }catch{showToast('请检查公开链接和发布时间，时间不能晚于现在','warning')}
              }}>
                <b>发布追踪</b>
                <input name="url" required type="url" className="border rounded p-2 flex-1 bg-transparent" placeholder="公开页面网址" defaultValue={activeItem.publishedUrl}/>
                <input name="date" aria-label="发布时间" type="datetime-local" required className="border rounded p-2 bg-transparent" defaultValue={activeItem.publishedAt?new Date(Date.parse(activeItem.publishedAt)-new Date(activeItem.publishedAt).getTimezoneOffset()*60000).toISOString().slice(0,16):''}/>
                <button className="text-blue-600" type="submit">登记发布</button>
                {activeItem.publishedUrl&&<button type="button" onClick={async()=>{if(confirm('清除发布记录并将任务恢复为待执行？')){await window.geopulse.studio.updateWorkItem(activeItem.id,{publishedUrl:'',publishedAt:'',status:'待执行'});await refreshProjectData(currentProjectId)}}}>清除登记</button>}
              </form>
              </details>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
