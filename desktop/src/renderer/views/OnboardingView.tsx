import React from 'react'
import { useAppStore } from '../store/useAppStore'

export const OnboardingView: React.FC = () => {
  const { setModalOpen, setView, setCurrentProject, refreshGlobalMeta, refreshProjectData, showToast } = useAppStore()

  const handleImportBundle = async () => {
    try {
      const res = await window.geopulse.projects.importBundle()
      if (res.canceled) return
      if (res.ok && res.project?.id) {
        await refreshGlobalMeta()
        await setCurrentProject(res.project.id)
        await refreshProjectData(res.project.id)
        showToast(`项目备份包「${res.project.name}」已成功导入`, 'success')
      }
    } catch (e: any) {
      showToast(e?.message || '导入失败', 'error')
    }
  }

  return (
    <div className="max-w-3xl mx-auto py-8 space-y-6">
      <div className="p-6 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/50 text-accent text-[11px] font-medium mb-3">
          GEOPulse Desktop · Local-First 生产工作台
        </div>
        <h1 className="text-[20px] font-semibold text-zinc-900 dark:text-zinc-100">
          欢迎使用 GEOPulse：创建您的第一个品牌监测项目
        </h1>
        <p className="mt-2 text-[13px] text-zinc-500 leading-relaxed">
          所有监测词库、AI 平台会话凭据、原始 SSE 证据与诊断报告均加密存储于本机 SQLite 数据库，无云端托管依赖。按照下方四步流程即可启动首轮真实 AI 检索效果审计：
        </p>

        <div className="mt-5 flex items-center gap-3 flex-wrap">
          <button
            onClick={() => setModalOpen('project', true, null)}
            className="h-9 px-4 rounded-lg bg-accent hover:bg-blue-700 text-white text-[13px] font-medium shadow-xs"
          >
            ＋ 新建第一个监测项目
          </button>
          <button
            onClick={handleImportBundle}
            className="h-9 px-4 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-[13px]"
          >
            导入已有项目 JSON 包
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {[
          {
            step: '01',
            title: '定义品牌实体与竞品',
            desc: '填写品牌主词、别名、常见混淆词、对标竞品与官方域名，确保判读与信源归因准确。',
            action: () => setModalOpen('project', true, null),
            btn: '创建项目'
          },
          {
            step: '02',
            title: '配置 AI 平台隔离账号',
            desc: '在独立 Electron Partition 中登录豆包、DeepSeek、腾讯元宝、Kimi 等平台，支持单账号独立代理。',
            action: () => setView('platforms'),
            btn: '前往平台管理'
          },
          {
            step: '03',
            title: '接入商用推理大模型 Key',
            desc: '配置 DeepSeek / 智谱 / 通义 / Kimi / OpenAI 等 Key，用于测试题矩阵扩展、AI 四维判读与多渠道草稿生成。',
            action: () => setView('llm'),
            btn: '配置大模型'
          },
          {
            step: '04',
            title: '发起真实巡检并导出报告',
            desc: '通过 CDP 网络拦截 + DOM 兜底收集完整回答与引用信源，识别缺口并导出白标 HTML 交付客户。',
            action: () => setView('prompts'),
            btn: '查看提示词库'
          }
        ].map((item) => (
          <div
            key={item.step}
            className="p-4 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col justify-between gap-3"
          >
            <div>
              <div className="text-[11px] font-mono text-accent font-semibold">STEP {item.step}</div>
              <div className="mt-1 text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100">{item.title}</div>
              <p className="mt-1 text-[12px] text-zinc-500 leading-relaxed">{item.desc}</p>
            </div>
            <div>
              <button
                onClick={item.action}
                className="text-[12px] text-accent hover:underline font-medium"
              >
                {item.btn} →
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
