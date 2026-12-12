import React, { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import type { Conversation, PlatformKey } from '../../shared-types'

export const Modals: React.FC = () => {
  const store = useAppStore()
  const currentProject = store.projects.find((p) => p.id === store.currentProjectId)

  return (
    <>
      {store.cmdkOpen && <CmdKModal />}
      {store.captchaModalOpen && <CaptchaModal />}
      {store.patrolModalOpen && <NewPatrolModal />}
      {store.reportModalOpen && currentProject && <ReportModal projectName={currentProject.name} />}
      {store.projectModalOpen && <ProjectModal />}
      {store.accountModalOpen && <AccountModal />}
    </>
  )
}

const CmdKModal: React.FC = () => {
  const { currentProjectId, setModalOpen, openConvDrawer } = useAppStore()
  const [kw, setKw] = useState('')
  const [hits, setHits] = useState<Conversation[]>([])

  useEffect(() => {
    let cancelled = false
    void window.geopulse.vault.searchFts(currentProjectId, kw).then((rows) => {
      if (!cancelled) setHits(rows)
    })
    return () => {
      cancelled = true
    }
  }, [currentProjectId, kw])

  return (
    <div className="fixed inset-0 bg-black/35 z-50 flex items-start justify-center pt-[10vh] px-4">
      <div className="w-full max-w-[580px] bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800">
          <svg className="w-4 h-4 text-zinc-400 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
          </svg>
          <input
            autoFocus
            type="text"
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder="FTS5 搜索测试问题、回答原文或引用来源域名..."
            className="flex-1 bg-transparent text-[13px] focus:outline-none"
          />
          <button
            onClick={() => setModalOpen('cmdk', false)}
            className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500 cursor-pointer"
          >
            ESC
          </button>
        </div>
        <div className="max-h-[380px] overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800">
          {hits.length ? (
            hits.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  setModalOpen('cmdk', false)
                  void openConvDrawer(c.id)
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium truncate">{c.promptText}</div>
                  <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                    {c.platform} · {c.stage}
                  </div>
                </div>
                <span className="text-[11px] text-accent shrink-0">查看详情 →</span>
              </button>
            ))
          ) : (
            <div className="py-6 text-center text-[12px] text-zinc-400">未找到匹配记录</div>
          )}
        </div>
      </div>
    </div>
  )
}

const CaptchaModal: React.FC = () => {
  const { accounts, patrolProgress, setModalOpen, refreshGlobalMeta, showToast } = useAppStore()
  const captchaAcc =
    accounts.find((a) => a.id === patrolProgress?.captchaAccountId) ||
    accounts.find((a) => a.status === 'captcha_required')

  const handleOpenWindow = async () => {
    if (!captchaAcc) return
    const res = await window.geopulse.patrol.openCaptchaWindow(captchaAcc.id)
    if (!res.ok) {
      await window.geopulse.accounts.openLoginWindow(captchaAcc.id)
    }
  }

  const handleConfirm = async () => {
    if (!captchaAcc) {
      setModalOpen('captcha', false)
      return
    }
    await window.geopulse.patrol.confirmCaptchaSolved(captchaAcc.id)
    await refreshGlobalMeta()
    setModalOpen('captcha', false)
    showToast('安全验证已完成，已恢复后台采集', 'success')
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-[500px] bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div>
            <h3 className="text-[13.5px] font-semibold">
              平台安全验证 — {captchaAcc?.platformLabel || '豆包'}
            </h3>
            <p className="text-[11px] text-zinc-500">当前账号任务已暂停等待验证，完成后自动恢复后台采集</p>
          </div>
          <button
            onClick={() => setModalOpen('captcha', false)}
            className="text-zinc-400 hover:text-zinc-700 cursor-pointer text-[16px] px-1"
          >
            ✕
          </button>
        </div>
        <div className="p-4 space-y-3 text-[12px]">
          <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>账号：{captchaAcc?.displayName || '待验证账号'}</span>
              <span className="text-amber-700 dark:text-amber-400 font-medium">等待安全验证</span>
            </div>
            <div className="h-28 rounded bg-zinc-200/70 dark:bg-zinc-800 border border-dashed border-zinc-400 dark:border-zinc-600 flex flex-col items-center justify-center text-center px-4">
              <div className="text-[12.5px] font-medium text-zinc-800 dark:text-zinc-200">网页验证窗口接管</div>
              <div className="text-[11px] text-zinc-500 mt-1">
                点击下方「打开验证窗口」完成滑块或登录验证，完成后点击恢复采集
              </div>
              <button
                onClick={() => void handleOpenWindow()}
                className="mt-2 px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-[11px] font-medium cursor-pointer"
              >
                打开验证窗口
              </button>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setModalOpen('captcha', false)}
              className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 cursor-pointer"
            >
              稍后处理
            </button>
            <button
              onClick={() => void handleConfirm()}
              className="px-3 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
            >
              已完成验证，继续采集
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

const NewPatrolModal: React.FC = () => {
  const { currentProjectId, prompts, accounts, setModalOpen, setView, pushPatrolProgress, showToast } = useAppStore()
  const [selected, setSelected] = useState<PlatformKey[]>(['doubao', 'deepseek', 'kimi', 'yuanbao'])
  const [scope, setScope] = useState<'all_enabled' | 'only_unrecommended'>('all_enabled')
  const [autoAnalyze, setAutoAnalyze] = useState(true)

  const enabledPrompts = prompts.filter((p) => p.enabled).length
  const estCount = enabledPrompts * selected.length

  const togglePlat = (p: PlatformKey) => {
    setSelected((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]))
  }

  const handleLaunch = async () => {
    if (selected.length === 0) {
      showToast('请至少选择一个目标平台', 'warning')
      return
    }
    try {
      const progress = await window.geopulse.patrol.startBatch({
        projectId: currentProjectId,
        platforms: selected,
        promptScope: scope,
        autoAnalyze
      })
      pushPatrolProgress(progress)
      setModalOpen('patrol', false)
      setView('missions')
      showToast('检测任务已启动，正在后台静默运行', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : '启动失败', 'error')
    }
  }

  const platChoices: Array<{ key: PlatformKey; label: string }> = [
    { key: 'doubao', label: `豆包（${accounts.filter((a) => a.platform === 'doubao').length}账号）` },
    { key: 'deepseek', label: 'DeepSeek' },
    { key: 'kimi', label: 'Kimi' },
    { key: 'yuanbao', label: '腾讯元宝' },
    { key: 'chatgpt', label: 'ChatGPT' },
    { key: 'perplexity', label: 'Perplexity' }
  ]

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-[520px] bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div>
            <h3 className="text-[13.5px] font-semibold">新建检测任务</h3>
            <p className="text-[11px] text-zinc-500">任务将在离屏沙箱后台静默执行，不占用鼠标与键盘焦点</p>
          </div>
          <button
            onClick={() => setModalOpen('patrol', false)}
            className="text-zinc-400 hover:text-zinc-700 cursor-pointer text-[16px] px-1"
          >
            ✕
          </button>
        </div>
        <div className="p-4 space-y-3 text-[12px]">
          <div>
            <div className="text-[11px] text-zinc-500 mb-1.5">目标平台</div>
            <div className="grid grid-cols-3 gap-2">
              {platChoices.map((pc) => {
                const hasAccount = accounts.some((a) => a.platform === pc.key)
                return (
                  <label
                    key={pc.key}
                    className={`flex items-center gap-1.5 p-2 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 ${
                      hasAccount ? 'cursor-pointer' : 'opacity-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={!hasAccount}
                      checked={selected.includes(pc.key)}
                      onChange={() => togglePlat(pc.key)}
                      className="accent-zinc-900"
                    />
                    <span>{pc.label}</span>
                  </label>
                )
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <div className="text-[11px] text-zinc-500 mb-1">问题范围</div>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as 'all_enabled' | 'only_unrecommended')}
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2 py-1.5"
              >
                <option value="all_enabled">全部启用问题（每题新建会话）</option>
                <option value="only_unrecommended">仅复测未获推荐问题</option>
              </select>
            </div>
            <div>
              <div className="text-[11px] text-zinc-500 mb-1">采集后处理</div>
              <select
                value={autoAnalyze ? 'auto' : 'manual'}
                onChange={(e) => setAutoAnalyze(e.target.value === 'auto')}
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2 py-1.5"
              >
                <option value="auto">自动执行归因与指标分析</option>
                <option value="manual">仅采集原文，稍后手动分析</option>
              </select>
            </div>
          </div>
          <div className="p-2.5 rounded bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex justify-between text-[11.5px] text-zinc-500">
            <span>
              预计提问次数：<strong className="text-zinc-900 dark:text-zinc-100 font-mono">{estCount} 次</strong>
            </span>
            <span>
              随机间隔防限流 · 预计消耗 <strong className="font-mono">¥{(estCount * 0.01).toFixed(2)}</strong>
            </span>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={() => setModalOpen('patrol', false)}
              className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 cursor-pointer"
            >
              取消
            </button>
            <button
              onClick={() => void handleLaunch()}
              className="px-3.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
            >
              启动检测
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

const ReportModal: React.FC<{ projectName: string }> = ({ projectName }) => {
  const { currentProjectId, setModalOpen, showToast } = useAppStore()
  const [title, setTitle] = useState(`${projectName} AI 搜索表现诊断与优化报告`)
  const [orgName, setOrgName] = useState('星火增长咨询 · AI 搜索优化组')
  const [includeOverview, setIncludeOverview] = useState(true)
  const [includeDiagnosis, setIncludeDiagnosis] = useState(true)
  const [includeStudio, setIncludeStudio] = useState(true)
  const [includeVault, setIncludeVault] = useState(true)
  const [hideWatermark, setHideWatermark] = useState(true)

  const handleExport = async () => {
    try {
      const res = await window.geopulse.export.generateWhiteLabelHtml({
        projectId: currentProjectId,
        title,
        orgName,
        hideWatermark,
        includeOverview,
        includeDiagnosis,
        includeStudio,
        includeVault
      })
      setModalOpen('report', false)
      if (res.ok && res.filePath) {
        showToast(`离线白标报告已导出：${res.filePath.split('/').pop()}`, 'success')
      }
    } catch (err) {
      setModalOpen('report', false)
      showToast(err instanceof Error ? err.message : '导出失败', 'error')
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-[600px] bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div>
            <h3 className="text-[13.5px] font-semibold">导出诊断报告（离线单文件 HTML）</h3>
            <p className="text-[11px] text-zinc-500">支持浏览器直接打开交互查看，团队版可自定义落款并隐藏软件水印</p>
          </div>
          <button
            onClick={() => setModalOpen('report', false)}
            className="text-zinc-400 hover:text-zinc-700 cursor-pointer text-[16px] px-1"
          >
            ✕
          </button>
        </div>
        <div className="p-4 space-y-3 text-[12px]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">报告标题</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">落款机构（白标配置）</label>
              <input
                type="text"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
              />
            </div>
          </div>
          <div className="p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-1.5 text-[11.5px]">
            <div className="font-semibold text-zinc-800 dark:text-zinc-200">包含模块</div>
            <div className="grid grid-cols-2 gap-1.5 text-zinc-600 dark:text-zinc-400">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={includeOverview} onChange={(e) => setIncludeOverview(e.target.checked)} className="accent-zinc-900" />
                <span>核心指标总览与竞品对比</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={includeDiagnosis} onChange={(e) => setIncludeDiagnosis(e.target.checked)} className="accent-zinc-900" />
                <span>引用渠道与内容形态分析</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={includeStudio} onChange={(e) => setIncludeStudio(e.target.checked)} className="accent-zinc-900" />
                <span>优先级优化建议与参考初稿</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={includeVault} onChange={(e) => setIncludeVault(e.target.checked)} className="accent-zinc-900" />
                <span>问答原文与原始会话链接</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={hideWatermark} onChange={(e) => setHideWatermark(e.target.checked)} className="accent-zinc-900" />
                <span>隐藏 GEOPulse 品牌标识</span>
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={() => setModalOpen('report', false)}
              className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 cursor-pointer"
            >
              取消
            </button>
            <button
              onClick={() => void handleExport()}
              className="px-3.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
            >
              导出 HTML 报告
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

const ProjectModal: React.FC = () => {
  const { editingProject, setModalOpen, refreshGlobalMeta, setCurrentProject, showToast } = useAppStore()
  const [name, setName] = useState(editingProject?.name || '')
  const [roleBadge, setRoleBadge] = useState(editingProject?.roleBadge || '')
  const [competitors, setCompetitors] = useState((editingProject?.competitors || []).join(', '))
  const [misAliases, setMisAliases] = useState((editingProject?.misAliases || []).join(', '))
  const [ownedDomains, setOwnedDomains] = useState((editingProject?.ownedDomains || []).join(', '))
  const [sellingPoints, setSellingPoints] = useState(editingProject?.realSellingPoints || '')

  const splitList = (s: string) =>
    s
      .split(/[，,;；\s]+/)
      .map((x) => x.trim())
      .filter(Boolean)

  const handleSave = async () => {
    if (!name.trim()) {
      showToast('请输入品牌项目名称', 'warning')
      return
    }
    const compArr = splitList(competitors)
    const saved = await window.geopulse.projects.upsert({
      id: editingProject?.id,
      name: name.trim(),
      roleBadge: roleBadge.trim() || '品牌监测项目',
      competitors: compArr,
      topCompetitor: compArr[0] || '',
      misAliases: splitList(misAliases),
      ownedDomains: splitList(ownedDomains),
      realSellingPoints: sellingPoints.trim(),
      promptGenCtx: {
        industry: roleBadge.trim() || name.trim(),
        persona: '目标购买决策者',
        sellingPoints: sellingPoints.trim()
      }
    })
    await refreshGlobalMeta()
    await setCurrentProject(saved.id)
    setModalOpen('project', false)
    showToast(`已保存项目「${saved.name}」`, 'success')
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-[540px] bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-[13.5px] font-semibold">{editingProject ? '编辑品牌项目' : '新建品牌监测项目'}</h3>
          <button
            onClick={() => setModalOpen('project', false)}
            className="text-zinc-400 hover:text-zinc-700 cursor-pointer text-[16px] px-1"
          >
            ✕
          </button>
        </div>
        <div className="p-4 space-y-3 text-[12px]">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">品牌名称 *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：舒途电动轮椅"
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">行业 / 品类标签</label>
              <input
                type="text"
                value={roleBadge}
                onChange={(e) => setRoleBadge(e.target.value)}
                placeholder="如：康复器械 · 电动轮椅"
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">参照竞品（逗号分隔）</label>
              <input
                type="text"
                value={competitors}
                onChange={(e) => setCompetitors(e.target.value)}
                placeholder="鱼跃, 互邦, 可孚"
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">品牌官网域名（逗号分隔）</label>
              <input
                type="text"
                value={ownedDomains}
                onChange={(e) => setOwnedDomains(e.target.value)}
                placeholder="example.com"
                className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">易混淆错误实体（触发误判警报）</label>
            <input
              type="text"
              value={misAliases}
              onChange={(e) => setMisAliases(e.target.value)}
              placeholder="如：同名箱包 / 同名软件"
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">品牌真实核心卖点</label>
            <textarea
              rows={3}
              value={sellingPoints}
              onChange={(e) => setSellingPoints(e.target.value)}
              placeholder="用于注入参考稿生成与语义打标..."
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 p-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={() => setModalOpen('project', false)}
              className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 cursor-pointer"
            >
              取消
            </button>
            <button
              onClick={() => void handleSave()}
              className="px-3.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
            >
              保存项目
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

const AccountModal: React.FC = () => {
  const { setModalOpen, refreshGlobalMeta, showToast } = useAppStore()
  const [platform, setPlatform] = useState<PlatformKey>('doubao')
  const [displayName, setDisplayName] = useState('')
  const [proxyUrl, setProxyUrl] = useState('')

  const handleAdd = async () => {
    if (!displayName.trim()) {
      showToast('请输入账号名称', 'warning')
      return
    }
    await window.geopulse.accounts.create({
      platform,
      displayName: displayName.trim(),
      proxyUrl: proxyUrl.trim()
    })
    await refreshGlobalMeta()
    setModalOpen('account', false)
    showToast('已创建独立沙箱账号', 'success')
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-[440px] bg-surface-light dark:bg-surface-dark border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-[13.5px] font-semibold">新增平台沙箱账号</h3>
          <button
            onClick={() => setModalOpen('account', false)}
            className="text-zinc-400 hover:text-zinc-700 cursor-pointer text-[16px] px-1"
          >
            ✕
          </button>
        </div>
        <div className="p-4 space-y-3 text-[12px]">
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">目标平台</label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as PlatformKey)}
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
            >
              <option value="doubao">豆包</option>
              <option value="deepseek">DeepSeek</option>
              <option value="yuanbao">腾讯元宝</option>
              <option value="kimi">Kimi</option>
              <option value="chatgpt">ChatGPT</option>
              <option value="perplexity">Perplexity</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">账号别名</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="如：豆包-运营号 #3"
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">独立代理（可选，留空为本机直连）</label>
            <input
              type="text"
              value={proxyUrl}
              onChange={(e) => setProxyUrl(e.target.value)}
              placeholder="http://127.0.0.1:7890"
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5 font-mono"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={() => setModalOpen('account', false)}
              className="px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 cursor-pointer"
            >
              取消
            </button>
            <button
              onClick={() => void handleAdd()}
              className="px-3.5 py-1.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-medium cursor-pointer"
            >
              创建沙箱
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
