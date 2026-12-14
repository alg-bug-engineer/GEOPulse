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
          BrandCiteLab Desktop · 本机工作台
        </div>
        <h1 className="text-[20px] font-semibold text-zinc-900 dark:text-zinc-100">
          创建第一个品牌监测项目
        </h1>
        <p className="mt-2 text-[13px] text-zinc-500 leading-relaxed">
          项目和问答默认保存在本机，数据库未整体加密。平台登录会话按账号隔离。巡检会将问题发给所选平台，启用外部模型或搜索时会向对应服务商发送所需内容。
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
            title: '填写品牌和竞品信息',
            desc: '添加品牌名称、别名、容易混淆的名称和官网，帮助区分同名产品和竞品。',
            action: () => setModalOpen('project', true, null),
            btn: '创建项目'
          },
          {
            step: '02',
            title: '登录要监测的 AI 平台',
            desc: '选择豆包或 DeepSeek，打开独立登录窗口，完成登录后点击检测状态。每个账号独立保存会话。',
            action: () => setView('platforms'),
            btn: '前往平台管理'
          },
          {
            step: '03',
            title: '按需配置模型密钥',
            desc: '首轮可直接用本地规则。可选自备密钥，也可登录云空间后按次确认托管出题、判读或搜索费用。',
            action: () => setView('llm'),
            btn: '配置大模型'
          },
          {
            step: '04',
            title: '运行巡检并导出报告',
            desc: '在题库选好问题，点击运行并选择已登录的平台。核对回答和引用后，可将报告导出到本机。',
            action: () => setView('prompts'),
            btn: '查看测试问题库'
          },
          {
            step: '05',
            title: '按需发布在线报告',
            desc: '登录后选择允许同步的字段。同步后，在云端工作台预览报告，选择可公开的证据再发布。',
            action: () => setView('cloud'),
            btn: '查看云空间'
          },
          {
            step: '06',
            title: '排查采集问题',
            desc: '登录失效请重新登录。页面识别失败请检查规则版本。仍有问题时，可导出不含问答原文的诊断文件。',
            action: () => setView('settings'),
            btn: '查看系统与数据'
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
