import React, { useEffect, useState } from 'react'
import type { PlatformKey, ViewId } from '../../shared-types'
import { useAppStore } from '../store/useAppStore'

const ModalShell: React.FC<{
  open: boolean
  title: string
  width?: string
  onClose: () => void
  children: React.ReactNode
}> = ({ open, title, width = 'max-w-[520px]', onClose, children }) => {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/45 backdrop-blur-[1px]" onClick={onClose} />
      <div
        className={`relative w-full ${width} bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl overflow-hidden`}
      >
        <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
          <button
            onClick={onClose}
            className="w-6 h-6 rounded flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            ✕
          </button>
        </div>
        <div className="p-5 max-h-[82vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  )
}

export const CommandPaletteModal: React.FC = () => {
  const { cmdkOpen, setModalOpen, setView, projects, currentProjectId, conversations, openConvDrawer } = useAppStore()
  const [kw, setKw] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setModalOpen('cmdk', !cmdkOpen)
      }
      if (e.key === 'Escape' && cmdkOpen) setModalOpen('cmdk', false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cmdkOpen, setModalOpen])

  if (!cmdkOpen) return null

  const navTargets: Array<{ label: string; view: ViewId; hint: string }> = [
    { label: '品牌与竞品', view:'brand', hint:'编辑官网、别名、客户、卖点及对比品牌' },
    { label: '跳转：效果总览', view: 'overview', hint: '核心指标与趋势对比' },
    { label: '跳转：差距诊断', view: 'diagnosis', hint: '信源矩阵与品牌心智' },
    { label: '跳转：策略与内容', view: 'studio', hint: '行动清单与多渠道草稿' },
    { label: '跳转：提示词库', view: 'prompts', hint: '测试矩阵与导入管理' },
    { label: '跳转：原始证据库', view: 'vault', hint: '对话与信源 FTS5 检索' },
    { label: '跳转：任务调度', view: 'missions', hint: '巡检批次与实时队列' },
    { label: '跳转：平台与账号', view: 'platforms', hint: '隔离登录与限速代理' },
    { label: '跳转：AI 模型配置', view: 'llm', hint: 'API Key 与 Token 用量' },
    { label: '跳转：系统与数据', view: 'settings', hint: '环境指纹、规则与备份' }
  ]

  const q = kw.trim().toLowerCase()
  const filteredNav = navTargets.filter((n) => !q || n.label.toLowerCase().includes(q) || n.hint.toLowerCase().includes(q))
  const filteredConvs = conversations
    .filter(
      (c) =>
        !q ||
        c.promptText.toLowerCase().includes(q) ||
        c.platform.toLowerCase().includes(q) ||
        c.answerMarkdown.toLowerCase().includes(q)
    )
    .slice(0, 6)

  const currentProject = projects.find((p) => p.id === currentProjectId)

  return (
    <ModalShell open={cmdkOpen} title="快速检索与导航 (⌘K)" width="max-w-[580px]" onClose={() => setModalOpen('cmdk', false)}>
      <div className="space-y-3">
        <input
          autoFocus
          value={kw}
          onChange={(e) => setKw(e.target.value)}
          placeholder={currentProject ? `搜索 ${currentProject.name} 的对话、页面或操作...` : '搜索功能页面或新建项目...'}
          className="w-full h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-[12.5px] outline-none focus:border-accent"
        />

        <div>
          <div className="text-[10.5px] font-medium text-zinc-400 uppercase mb-1.5">快捷动作与页面</div>
          <div className="space-y-1">
            {currentProject && (
              <button
                onClick={() => {
                  setModalOpen('cmdk', false)
                  setModalOpen('patrol', true)
                }}
                className="w-full px-3 py-2 rounded-lg text-left text-[12px] hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between"
              >
                <span className="font-medium text-accent">▶ 发起真实平台巡检</span>
                <span className="text-[11px] text-zinc-400">{currentProject.name}</span>
              </button>
            )}
            <button
              onClick={() => {
                setModalOpen('cmdk', false)
                setModalOpen('project', true, null)
              }}
              className="w-full px-3 py-2 rounded-lg text-left text-[12px] hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between"
            >
              <span>＋ 新建品牌监测项目</span>
              <span className="text-[11px] text-zinc-400">配置品牌词与竞品</span>
            </button>
            {filteredNav.map((n) => (
              <button
                key={n.view}
                onClick={() => {
                  setView(n.view)
                  setModalOpen('cmdk', false)
                }}
                className="w-full px-3 py-2 rounded-lg text-left text-[12px] hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between"
              >
                <span>{n.label}</span>
                <span className="text-[11px] text-zinc-400">{n.hint}</span>
              </button>
            ))}
          </div>
        </div>

        {filteredConvs.length > 0 && (
          <div>
            <div className="text-[10.5px] font-medium text-zinc-400 uppercase mb-1.5">匹配对话证据</div>
            <div className="space-y-1">
              {filteredConvs.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    setModalOpen('cmdk', false)
                    openConvDrawer(c.id)
                  }}
                  className="w-full px-3 py-2 rounded-lg text-left text-[12px] hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-between gap-2"
                >
                  <span className="truncate">{c.promptText}</span>
                  <span className="text-[11px] text-zinc-400 shrink-0">{c.platform}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  )
}

export const PatrolModal: React.FC = () => {
  const {
    patrolModalOpen,
    setModalOpen,
    accounts,
    prompts,
    currentProjectId,
    projects,
    llmConfig,
    setView,
    showToast
  } = useAppStore()
  const [selectedPlatforms, setSelectedPlatforms] = useState<PlatformKey[]>([])
  const [promptScope, setPromptScope] = useState<'all_enabled' | 'only_unrecommended' | 'fixed'>('all_enabled')
  const [autoAnalyze, setAutoAnalyze] = useState(false)
  const [useNewChat, setUseNewChat] = useState(true)
  const [concurrency, setConcurrency] = useState(0)
  const [frequency, setFrequency] = useState(-2)
  const [time, setTime] = useState('09:00')
  const [timeZone, setTimeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [launching, setLaunching] = useState(false)

  const readyAccounts = accounts.filter((a) => a.status === 'ready')
  const readyPlatforms = Array.from(new Set(readyAccounts.map((a) => a.platform)))

  useEffect(() => {
    if (patrolModalOpen) {
      setAutoAnalyze(false)
      setFrequency(-2)
      setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
      setPromptScope('all_enabled')
      setSelectedPlatforms(readyPlatforms)
    }
  }, [patrolModalOpen, accounts.length])

  const project = projects.find((p) => p.id === currentProjectId)
  const enabledPrompts = prompts.filter((p) => p.enabled)

  const [group, setGroup] = useState('通用')
  const sample = enabledPrompts.filter(p => {
    const mentions = (terms:string[]) => terms.some(t=>t.trim() && p.text.toLowerCase().includes(t.trim().toLowerCase()))
    if(p.stage==='视频') return group==='视频'||group==='全部'
    const category = project && mentions([project.name,...project.aliases,...project.ownedDomains]) ? '品牌' :
      project && mentions([...project.competitors,project.topCompetitor]) ? '竞品' : '通用'
    return group==='全部' || group===category
  }).map(({id,text})=>({id,text}))
  const handleStart = async () => {
    if (!currentProjectId) {
      showToast('请先创建监测项目', 'warning')
      return
    }
    if (selectedPlatforms.length === 0) {
      showToast('请至少选择一个状态就绪的平台', 'warning')
      return
    }
    if (enabledPrompts.length === 0) {
      showToast('当前项目暂无已启用的测试提示词，请先在「提示词库」添加', 'warning')
      return
    }
    setLaunching(true)
    try {
      const selected = autoAnalyze && llmConfig?.selectedHasKey
        ? llmConfig.providers.find(p => p.id === llmConfig.selectedProviderId) : undefined
      if (selected) {
        const url = new URL(selected.baseUrl)
        if (url.username || url.password || url.search || url.hash) {
          throw Error('模型端点含登录信息或额外参数，请修改端点或关闭自动判读')
        }
      }
      const options = {
        concurrency,
        projectId: currentProjectId,
        platforms: selectedPlatforms,
        promptScope,
        sample: promptScope==='fixed' ? sample : undefined,
        autoAnalyze: Boolean(selected),
        analysisTarget: selected ? {
          providerId: selected.id, model: selected.selectedModel, baseUrl: selected.baseUrl
        } : undefined,
        useNewChat
      }
      if (frequency === -2) await window.geopulse.patrol.startBatch(options)
      else await window.geopulse.schedule.set(currentProjectId, {options, time, timeZone, weekday: frequency})
      setModalOpen('patrol', false)
      setView('missions')
      showToast(frequency === -2 ? '已启动，可在「采集任务」查看进度' : '已保存定时检测', 'success')
    } catch (e: any) {
      showToast(e?.message || '启动巡检失败', 'error')
    } finally {
      setLaunching(false)
    }
  }

  return (
    <ModalShell open={patrolModalOpen} title="发起真实平台 AI 巡检" onClose={() => setModalOpen('patrol', false)}>
      <div className="space-y-4 text-[12px]">
        <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-zinc-500">监测项目</span>
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">{project?.name || '未选择'}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-zinc-500">已启用提示词</span>
            <span className="font-mono">{enabledPrompts.length} 条</span>
          </div>
        </div>

        <div>
          <div className="font-medium text-zinc-800 dark:text-zinc-200 mb-2">选择检测平台（需已登录且状态为就绪）</div>
          {accounts.length === 0 ? (
            <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
              <span>尚未添加任何 AI 平台账号。</span>
              <button
                onClick={() => {
                  setModalOpen('patrol', false)
                  setView('platforms')
                }}
                className="px-2.5 py-1 rounded bg-accent text-white text-[11px]"
              >
                去配置平台
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {accounts.map((acc) => {
                const isReady = acc.status === 'ready'
                const checked = selectedPlatforms.includes(acc.platform)
                return (
                  <label
                    key={acc.id}
                    className={`p-2.5 rounded-lg border flex items-center justify-between cursor-pointer ${
                      !isReady
                        ? 'border-zinc-200 dark:border-zinc-800 opacity-55 cursor-not-allowed'
                        : checked
                          ? 'border-accent bg-blue-50/50 dark:bg-blue-950/30'
                          : 'border-zinc-200 dark:border-zinc-800'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={!isReady}
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedPlatforms((prev) => Array.from(new Set([...prev, acc.platform])))
                          } else {
                            setSelectedPlatforms((prev) => prev.filter((p) => p !== acc.platform))
                          }
                        }}
                      />
                      <div>
                        <div className="font-medium">{acc.platformLabel}</div>
                        <div className="text-[10.5px] text-zinc-500">{acc.displayName}</div>
                      </div>
                    </div>
                    <span className={`text-[10.5px] ${isReady ? 'text-emerald-600' : 'text-amber-600'}`}>
                      {isReady ? '就绪' : '未登录'}
                    </span>
                  </label>
                )
              })}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap gap-3 items-center">
            <label>同时检测　<select value={concurrency} onChange={e => setConcurrency(Number(e.target.value))}>
              <option value={0}>按电脑配置自动选择</option>
              {[1,2,3,4,5,6].map(n => <option key={n} value={n}>{n} 个平台</option>)}
            </select></label>
            <label>运行时间　<select value={frequency} onChange={e => setFrequency(Number(e.target.value))}>
              <option value={-2}>立即</option><option value={-1}>每天</option>
              {Array.from('日一二三四五六').map((d,i) => <option key={i} value={i}>每周{d}</option>)}
            </select></label>
            {frequency !== -2 && <>
              <input aria-label="巡检时间" type="time" value={time} onChange={e => setTime(e.target.value)} />
              <select aria-label="计划时区" className="max-w-48" value={timeZone} onChange={e => setTimeZone(e.target.value)}>
                {[...new Set([Intl.DateTimeFormat().resolvedOptions().timeZone, 'UTC', ...Intl.supportedValuesOf('timeZone')])]
                  .map(zone => <option key={zone} value={zone}>{zone}</option>)}
              </select>
            </>}
          </div>
          {frequency !== -2 && <p className="text-zinc-500">保存会替换本项目的定时计划及尚未启动的排队任务。按所选时区执行，忙碌时自动排队。唤醒或重启后两小时内自动补跑，超时需在采集任务中确认。</p>}
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={promptScope === 'all_enabled'}
                onChange={() => setPromptScope('all_enabled')}
              />
              <span>全部启用提示词 ({enabledPrompts.length})</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={promptScope === 'only_unrecommended'}
                onChange={() => setPromptScope('only_unrecommended')}
              />
              <span>仅复测未推荐题</span>
            </label>
            <label><input type="radio" checked={promptScope==='fixed'} onChange={()=>setPromptScope('fixed')} /> 固定题组</label>
          </div>
          {promptScope==='fixed' && <div className="space-y-2">
            <select className="bg-transparent border rounded p-1" value={group} onChange={e=>setGroup(e.target.value)}>
              {['通用','品牌','竞品','视频','全部'].map(g=><option key={g}>{g}</option>)}
            </select>　{sample.length} 题 × {selectedPlatforms.length} 个平台
            <p>按项目名称、别名、域名与竞品文字分组，优先归入品牌题。请核对下方题目。定时执行时锁定题目，题目变更或停用会暂停本次检测。</p>
            <ol className="max-h-28 overflow-y-auto list-decimal list-inside">{sample.map(p=><li key={p.id}>{p.text}</li>)}</ol>
          </div>}
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={useNewChat} onChange={(e) => setUseNewChat(e.target.checked)} />
            <span>每条提示词开启独立新会话（推荐，避免上下文污染）</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" disabled={!llmConfig?.selectedHasKey} checked={autoAnalyze} onChange={(e) => setAutoAnalyze(e.target.checked)} />
            <span>
              使用自己的密钥自动判读
              {llmConfig?.selectedHasKey ? '（向 ' + llmConfig.providers.find(p=>p.id===llmConfig.selectedProviderId)?.baseUrl + ' 发送品牌资料、问题、直接引用及回答前 4000 字，可能收费。未勾选时只用本地规则）' : '（默认模型未配置密钥，仅使用本地规则）'}
            </span>
          </label>
          <p className="text-[12px] text-zinc-500">如需平台托管，请关闭自动判读。采集后在「托管与额度」选择原文、核对费用并确认。巡检本身不扣平台点数。</p>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <button
            onClick={() => setModalOpen('patrol', false)}
            className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300"
          >
            取消
          </button>
          <button
            disabled={launching || (promptScope==="fixed" && !sample.length) || selectedPlatforms.length === 0 || enabledPrompts.length === 0}
            onClick={handleStart}
            className="h-8 px-4 rounded bg-accent text-white font-medium disabled:opacity-50"
          >
            {launching ? '处理中…' : frequency === -2 ? '立即开始检测' : '保存定时检测'}
          </button>
        </div>
      </div>
    </ModalShell>
  )
}

export const CaptchaModal: React.FC = () => {
  const { captchaModalOpen, setModalOpen, patrolProgress, showToast } = useAppStore()
  if (!captchaModalOpen || !patrolProgress) return null
  const accId = patrolProgress.captchaAccountId
  const platformName = patrolProgress.captchaPlatform || '目标 AI 平台'

  return (
    <ModalShell open={captchaModalOpen} title="人机验证处理" onClose={() => setModalOpen('captcha', false)}>
      <div className="space-y-4 text-[12.5px]">
        <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 leading-relaxed">
          平台 <span className="font-semibold">{platformName}</span> 要求登录或验证，本轮已暂停。请打开验证窗口并完成平台步骤，再继续巡检。如果窗口已关闭，请到「平台账号」重新登录。
        </div>
        <div className="flex items-center justify-end gap-2">
          {accId && (
            <button
              onClick={async () => {
                const {ok} = await window.geopulse.patrol.openCaptchaWindow(accId)
                if (!ok) showToast('窗口已关闭，请到「平台账号」重新登录', 'warning')
              }}
              className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700"
            >
              打开验证窗口
            </button>
          )}
          <button
            onClick={async () => {
              if (!accId) return
              await window.geopulse.patrol.confirmCaptchaSolved(accId)
              setModalOpen('captcha', false)
              showToast('已通知调度队列恢复采集', 'success')
            }}
            className="h-8 px-4 rounded bg-accent text-white font-medium"
          >
            我已完成验证，继续巡检
          </button>
        </div>
      </div>
    </ModalShell>
  )
}

export const ReportModal: React.FC = () => {
  const { reportModalOpen, setModalOpen, projects, currentProjectId, systemStatus, showToast, batches } = useAppStore()
  const project = projects.find((p) => p.id === currentProjectId)
  const [title, setTitle] = useState('')
  const [orgName, setOrgName] = useState('')
  const [hideWatermark, setHideWatermark] = useState(false)
  const [research,setResearch]=useState(true)
  const [batchId,setBatchId]=useState('')
  const completed=batches.filter(b=>b.status==='completed'||b.status==='partial')
  const [includeOverview, setIncludeOverview] = useState(true)
  const [includeDiagnosis, setIncludeDiagnosis] = useState(true)
  const [includeStudio, setIncludeStudio] = useState(true)
  const [includeVault, setIncludeVault] = useState(false)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    if (reportModalOpen) {
      setBatchId('')
      setTitle(project ? `${project.name} GEO 诊断与优化交付报告` : 'GEO 品牌监测报告')
      setOrgName(systemStatus?.reportSettings.defaultOrgName || '')
      setHideWatermark(Boolean(systemStatus?.reportSettings.defaultHideWatermark))
    }
  }, [reportModalOpen, project, systemStatus])

  const handleExport = async () => {
    if (!currentProjectId) return
    setExporting(true)
    try {
      const res = await window.geopulse.export.generateWhiteLabelHtml({
        projectId: currentProjectId,
        title: title.trim() || `${project?.name || '项目'} GEO 报告`,
        orgName: orgName.trim(),
        hideWatermark,research,batchId:research ? batchId||completed[0]?.id : undefined,
        includeOverview,
        includeDiagnosis,
        includeStudio,
        includeVault
      })
      if (res.ok && res.filePath) {
        setModalOpen('report', false)
        showToast(`白标 HTML 报告已导出至 ${res.filePath}`, 'success')
      }
    } catch (e: any) {
      showToast(e?.message || '导出失败', 'error')
    } finally {
      setExporting(false)
    }
  }

  return (
    <ModalShell open={reportModalOpen} title="导出可交付白标 HTML 报告" onClose={() => setModalOpen('report', false)}>
      <div className="space-y-3.5 text-[12px]">
        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">报告主标题</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
          />
        </div>
        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">署名机构 / 团队名称（可选）</label>
          <input
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            placeholder="填写署名团队名，可在「系统与数据」配置全局默认值"
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
          />
        </div>
        <div className="flex gap-2 flex-wrap">
          <select className="border p-2 rounded bg-transparent" value={research?'research':'simple'} onChange={e=>setResearch(e.target.value==='research')}>
            <option value="research">品牌诊断研报 · 单轮与复测</option><option value="simple">历史汇总 · 自选章节</option>
          </select>
          {research&&<select className="border p-2 rounded bg-transparent" value={batchId||completed[0]?.id||''} onChange={e=>setBatchId(e.target.value)}>
            {!completed.length&&<option value="">仅搜索与优化任务</option>}
            {completed.map(b=><option key={b.id} value={b.id}>第 {b.cycleNumber} 轮 · {new Date(b.startedAt).toLocaleDateString()}</option>)}
          </select>}
        </div>
        {research?<div className="space-y-2"><p>包含搜索可见度、品牌覆盖、竞品、来源占比、优化建议、发布追踪与同题复测。搜索使用截至导出时最近 20 次联网查询，独立于检测轮次。离线打开可打印 PDF。</p>
          <label><input type="checkbox" checked={includeVault} onChange={e=>setIncludeVault(e.target.checked)}/> 附本轮问题及回答原文</label>
          <p className="text-zinc-500">含项目名称、搜索词、任务和公开链接，分享前请检查敏感信息。</p></div>:<div className="space-y-1.5 pt-1">
          <div className="font-medium text-zinc-700 dark:text-zinc-300">报告包含章节</div>
          {[
            { checked: includeOverview, set: setIncludeOverview, label: '效果总览与多轮真实趋势图' },
            { checked: includeDiagnosis, set: setIncludeDiagnosis, label: '差距诊断与信源引用缺口' },
            { checked: includeStudio, set: setIncludeStudio, label: '策略优化任务与交付清单' },
            { checked: includeVault, set: setIncludeVault, label: 'AI 问答明细与可筛选附录' }
          ].map((sec, idx) => (
            <label key={idx} className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={sec.checked} onChange={(e) => sec.set(e.target.checked)} />
              <span>{sec.label}</span>
            </label>
          ))}
        </div>}
        <label className="flex items-center gap-2 cursor-pointer pt-1">
          <input type="checkbox" checked={hideWatermark} onChange={(e) => setHideWatermark(e.target.checked)} />
          <span>隐藏 BrandCiteLab 工具底部标识（纯白标交付）</span>
        </label>
        <div className="flex justify-end gap-2 pt-3 border-t border-zinc-200 dark:border-zinc-800">
          <button
            onClick={() => setModalOpen('report', false)}
            className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700"
          >
            取消
          </button>
          <button
            disabled={exporting || !currentProjectId}
            onClick={handleExport}
            className="h-8 px-4 rounded bg-accent text-white font-medium disabled:opacity-50"
          >
            {exporting ? '生成中...' : '生成并保存 HTML'}
          </button>
        </div>
      </div>
    </ModalShell>
  )
}

export const ProjectModal: React.FC = () => {
  const { projectModalOpen, editingProject, setModalOpen, setCurrentProject, refreshGlobalMeta, refreshProjectData, showToast } =
    useAppStore()
  const [name, setName] = useState('')
  const [roleBadge, setRoleBadge] = useState('核心监测')
  const [aliases, setAliases] = useState('')
  const [misAliases, setMisAliases] = useState('')
  const [competitors, setCompetitors] = useState('')
  const [ownedDomains, setOwnedDomains] = useState('')
  const [realSellingPoints, setRealSellingPoints] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (editingProject) {
      setName(editingProject.name)
      setRoleBadge(editingProject.roleBadge || '核心监测')
      setAliases((editingProject.aliases || []).join(', '))
      setMisAliases((editingProject.misAliases || []).join(', '))
      setCompetitors((editingProject.competitors || []).join(', '))
      setOwnedDomains((editingProject.ownedDomains || []).join(', '))
      setRealSellingPoints(editingProject.realSellingPoints || '')
    } else {
      setName('')
      setRoleBadge('核心监测')
      setAliases('')
      setMisAliases('')
      setCompetitors('')
      setOwnedDomains('')
      setRealSellingPoints('')
    }
  }, [editingProject, projectModalOpen])

  const splitList = (s: string) =>
    s
      .split(/[,，\n]+/)
      .map((x) => x.trim())
      .filter(Boolean)

  const handleSave = async () => {
    if (!name.trim()) {
      showToast('请输入监测主体 / 品牌名称', 'warning')
      return
    }
    setSaving(true)
    try {
      const compList = splitList(competitors)
      const saved = await window.geopulse.projects.upsert({
        id: editingProject?.id,
        name: name.trim(),
        roleBadge: roleBadge.trim() || '核心监测',
        aliases: splitList(aliases),
        misAliases: splitList(misAliases),
        competitors: compList,
        topCompetitor: compList[0] || '',
        ownedDomains: splitList(ownedDomains),
        realSellingPoints: realSellingPoints.trim()
      })
      await refreshGlobalMeta()
      await setCurrentProject(saved.id)
      await refreshProjectData(saved.id)
      setModalOpen('project', false)
      showToast(editingProject ? '项目配置已保存' : `已创建监测项目「${saved.name}」`, 'success')
    } catch (e: any) {
      showToast(e?.message || '保存项目失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!editingProject) return
    await useAppStore.getState().deleteProject(editingProject.id)
  }

  return (
    <ModalShell
      open={projectModalOpen}
      title={editingProject ? `编辑监测项目：${editingProject.name}` : '新建监测项目'}
      width="max-w-[560px]"
      onClose={() => setModalOpen('project', false)}
    >
      <div className="space-y-3 text-[12px]">
        <div className="grid grid-cols-3 gap-2.5">
          <div className="col-span-2">
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">品牌 / 产品主名称 *</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="输入需要追踪的主品牌名"
              className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">分类标签</label>
            <input
              value={roleBadge}
              onChange={(e) => setRoleBadge(e.target.value)}
              placeholder="如 核心产品"
              className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
            />
          </div>
        </div>

        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">品牌别名 / 简称（逗号分隔）</label>
          <input
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
            placeholder="例如：英文名、产品系列简称、俗称"
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
          />
        </div>

        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">易混淆 / 误判词（逗号分隔）</label>
          <input
            value={misAliases}
            onChange={(e) => setMisAliases(e.target.value)}
            placeholder="同名不同行业的实体词或常见错别字，用于识别品牌误判"
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
          />
        </div>

        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">核心对标竞品（逗号分隔，首项为头号竞品）</label>
          <input
            value={competitors}
            onChange={(e) => setCompetitors(e.target.value)}
            placeholder="竞品A, 竞品B, 竞品C"
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
          />
        </div>

        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">官方自有域名 / 媒体域（逗号分隔）</label>
          <input
            value={ownedDomains}
            onChange={(e) => setOwnedDomains(e.target.value)}
            placeholder="example.com, docs.example.com"
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent font-mono"
          />
        </div>

        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">真实核心卖点与参数（用于生成内容草稿约束）</label>
          <textarea
            rows={3}
            value={realSellingPoints}
            onChange={(e) => setRealSellingPoints(e.target.value)}
            placeholder="填写经核实的产品参数、资质认证与核心优势，避免 AI 生成虚假夸大表述"
            className="w-full p-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
          />
        </div>

        <div className="flex items-center justify-between pt-3 border-t border-zinc-200 dark:border-zinc-800">
          <div>
            {editingProject && (
              <button
                onClick={handleDelete}
                className="h-8 px-3 rounded border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                删除该项目
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setModalOpen('project', false)}
              className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700"
            >
              取消
            </button>
            <button
              disabled={saving}
              onClick={handleSave}
              className="h-8 px-4 rounded bg-accent text-white font-medium disabled:opacity-50"
            >
              {saving ? '保存中...' : '保存项目'}
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  )
}

export const AccountModal: React.FC = () => {
  const { accountModalOpen, editingAccount, setModalOpen, refreshGlobalMeta, showToast } = useAppStore()
  const [platform, setPlatform] = useState<PlatformKey>('doubao')
  const [displayName, setDisplayName] = useState('')
  const [proxyUrl, setProxyUrl] = useState('')
  const [minDelayMs, setMinDelayMs] = useState(8000)
  const [maxDelayMs, setMaxDelayMs] = useState(14000)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (editingAccount) {
      setPlatform(editingAccount.platform)
      setDisplayName(editingAccount.displayName)
      setProxyUrl(editingAccount.proxyUrl || '')
      setMinDelayMs(editingAccount.minDelayMs)
      setMaxDelayMs(editingAccount.maxDelayMs)
    } else {
      setPlatform('doubao')
      setDisplayName('主账号')
      setProxyUrl('')
      setMinDelayMs(8000)
      setMaxDelayMs(14000)
    }
  }, [editingAccount, accountModalOpen])

  const handleSave = async () => {
    if (!displayName.trim()) {
      showToast('请输入账号标识名称', 'warning')
      return
    }
    setSaving(true)
    try {
      if (editingAccount) {
        await window.geopulse.accounts.updateProxy(editingAccount.id, {
          displayName: displayName.trim(),
          proxyUrl: proxyUrl.trim(),
          minDelayMs: Number(minDelayMs) || 8000,
          maxDelayMs: Math.max(Number(minDelayMs) || 8000, Number(maxDelayMs) || 14000)
        })
        showToast('账号配置已更新', 'success')
      } else {
        await window.geopulse.accounts.create({
          platform,
          displayName: displayName.trim(),
          proxyUrl: proxyUrl.trim(),
          minDelayMs: Number(minDelayMs) || 8000,
          maxDelayMs: Math.max(Number(minDelayMs) || 8000, Number(maxDelayMs) || 14000)
        })
        showToast('已创建隔离采集账号，请点击「登录」完成网页鉴权', 'success')
      }
      await refreshGlobalMeta()
      setModalOpen('account', false)
    } catch (e: any) {
      showToast(e?.message || '保存账号失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      open={accountModalOpen}
      title={editingAccount ? `编辑账号：${editingAccount.platformLabel}` : '新建隔离平台账号'}
      onClose={() => setModalOpen('account', false)}
    >
      <div className="space-y-3 text-[12px]">
        {!editingAccount && (
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">目标 AI 平台</label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as PlatformKey)}
              className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
            >
              <option value="doubao">豆包 (Doubao)</option>
              <option value="deepseek">DeepSeek</option>
              <option value="yuanbao">腾讯元宝</option>
              <option value="kimi">Kimi</option>
              <option value="chatgpt">ChatGPT</option>
              <option value="perplexity">Perplexity</option>
            </select>
          </div>
        )}
        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">账号别名</label>
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="例如：豆包主号 / 华东节点"
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent"
          />
        </div>
        <div>
          <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">独立代理 URL（可选）</label>
          <input
            value={proxyUrl}
            onChange={(e) => setProxyUrl(e.target.value)}
            placeholder="例如：http://127.0.0.1:7890 或 socks5://127.0.0.1:1080"
            className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent font-mono"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">最小间隔 (ms)</label>
            <input
              type="number"
              value={minDelayMs}
              onChange={(e) => setMinDelayMs(Number(e.target.value))}
              className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent font-mono"
            />
          </div>
          <div>
            <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">最大间隔 (ms)</label>
            <input
              type="number"
              value={maxDelayMs}
              onChange={(e) => setMaxDelayMs(Number(e.target.value))}
              className="w-full h-8 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 outline-none focus:border-accent font-mono"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-3 border-t border-zinc-200 dark:border-zinc-800">
          <button
            onClick={() => setModalOpen('account', false)}
            className="h-8 px-3 rounded border border-zinc-200 dark:border-zinc-700"
          >
            取消
          </button>
          <button
            disabled={saving}
            onClick={handleSave}
            className="h-8 px-4 rounded bg-accent text-white font-medium disabled:opacity-50"
          >
            {saving ? '保存中...' : '保存账号'}
          </button>
        </div>
      </div>
    </ModalShell>
  )
}
