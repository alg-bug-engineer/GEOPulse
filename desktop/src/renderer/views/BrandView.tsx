import React, { useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import type { Project } from '../../shared-types'

const panel =
  'rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 space-y-4 min-w-0'
const input =
  'block w-full bg-transparent border border-zinc-300 dark:border-zinc-700 rounded-md py-2 px-2.5 focus:ring-2 focus:ring-blue-500 outline-none font-normal'
const btn =
  'px-3 py-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 hover:border-blue-500 disabled:opacity-40'
const hint = 'text-zinc-500 dark:text-zinc-400 text-xs leading-5'
const row = 'flex flex-wrap gap-2 items-center'
function split(s: string) {
  const entries = s
    .split(/[,，、\n]+/)
    .map((x) => x.trim())
    .filter(Boolean)
  return Array.from(new Map(entries.map((x) => [x.toLowerCase(), x])).values())
}
function domain(raw: string) {
  const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw)
  if (!url.hostname.includes('.') || url.username || url.password)
    throw Error('请填写有效的官网域名，例如 example.com')
  return url.hostname.replace(/^www\./, '').replace(/\.$/, '')
}
function load(p: Project) {
  return {
    name: p.name,
    roleBadge: p.roleBadge,
    aliases: p.aliases.join('，'),
    misAliases: p.misAliases.join('，'),
    ownedDomains: p.ownedDomains.join('，'),
    industry: p.promptGenCtx.industry,
    persona: p.promptGenCtx.persona,
    realSellingPoints: p.realSellingPoints || p.promptGenCtx.sellingPoints,
    competitors: Array.from(new Set([p.topCompetitor, ...p.competitors].filter(Boolean))),
  }
}
// In-memory draft only. Discard it if the project was changed elsewhere.
const drafts = new Map<string, { version: string; form: ReturnType<typeof load>; entry: string }>()
export function BrandView() {
  const { projects, currentProjectId } = useAppStore()
  const p = projects.find((x) => x.id === currentProjectId)
  return p ? <Editor project={p} /> : null
}
function Editor({ project }: { project: Project }) {
  const {
    overview,
    setView,
    refreshGlobalMeta,
    refreshProjectData,
    showToast,
    setGeneratedPrompts,
    prompts,
  } = useAppStore()
  const pending = drafts.get(project.id)
  const draft = pending?.version === project.updatedAt ? pending : undefined
  const [form, set] = useState(() => draft?.form ?? load(project))
  const [entry, type] = useState(draft?.entry ?? '')
  const [saving, busy] = useState(false)
  const dirty = JSON.stringify(form) !== JSON.stringify(load(project)) || !!entry.trim()
  React.useEffect(() => {
    if (dirty) drafts.set(project.id, { version: project.updatedAt, form, entry })
    else drafts.delete(project.id)
  }, [form, entry, dirty, project.id, project.updatedAt])
  const competitors = form.competitors
  function field(label: string, k: Exclude<keyof typeof form, 'competitors'>, placeholder: string) {
    return (
      <label className="block space-y-1.5 font-medium">
        {label}
        <input
          className={input}
          value={form[k]}
          placeholder={placeholder}
          onChange={(e) => set({ ...form, [k]: e.target.value })}
        />
      </label>
    )
  }
  function merge(value: string) {
    const next = split([...competitors, value].join(','))
    const own = [form.name, ...split(form.aliases)].map((x) => x.trim().toLowerCase())
    if (next.some((x) => own.includes(x.toLowerCase())))
      throw Error('竞品中包含了自己的品牌或别名，请移除后保存。')
    return next
  }
  function add(value: string) {
    try {
      const next = merge(value)
      if (next.length === competitors.length) return showToast('请填写新的竞品名称', 'warning')
      set({ ...form, competitors: next })
      if (value === entry) type('')
    } catch (e) {
      showToast((e as Error).message, 'warning')
    }
  }
  async function save() {
    if (!form.name.trim()) return showToast('请填写品牌名称', 'warning')
    busy(true)
    try {
      const list = merge(entry)
      const points = form.realSellingPoints.trim()
      const domains = Array.from(new Set(split(form.ownedDomains).map(domain)))
      const saved = await window.geopulse.projects.upsert({
        id: project.id,
        name: form.name.trim(),
        roleBadge: form.roleBadge.trim(),
        aliases: split(form.aliases),
        misAliases: split(form.misAliases),
        ownedDomains: domains,
        realSellingPoints: points,
        promptGenCtx: { industry: form.industry.trim(), persona: form.persona.trim(), sellingPoints: points },
        competitors: list,
        topCompetitor: list[0] || '',
      })
      set(load(saved))
      type('')
      if (useAppStore.getState().currentProjectId === project.id) setGeneratedPrompts([])
      await refreshGlobalMeta()
      await refreshProjectData(project.id)
      showToast('已保存，概览已更新。已有题目和历史回答保持原样。', 'success')
    } catch (e) {
      showToast(e instanceof TypeError ? '请检查官网域名格式' : (e as Error).message, 'error')
    } finally {
      busy(false)
    }
  }
  const ideas =
    overview?.suggestions.filter((x) => !competitors.some((c) => c.toLowerCase() === x.name.toLowerCase())) ||
    []
  return (
    <div className="space-y-4 text-xs">
      <div className={row}>
        <div className="mr-auto">
          <h1 className="text-[17px] font-semibold">品牌与竞品</h1>
          <p className={hint}>
            正在编辑 {project.name} ·{' '}
            {dirty ? '有未保存修改 · 保存后其他页面才会更新' : '资料仅适用于当前项目'}
          </p>
        </div>
        <button
          className={btn}
          disabled={!dirty || saving}
          onClick={() => {
            set(load(project))
            type('')
          }}
        >
          撤销修改
        </button>
        <button
          className="bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 rounded-md font-semibold px-4 py-2 disabled:opacity-40"
          disabled={saving || !dirty}
          onClick={save}
        >
          {saving ? '保存中…' : '保存品牌资料'}
        </button>
      </div>
      <fieldset
        disabled={saving}
        className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-start"
      >
        <div className="space-y-4 min-w-0">
          <section className={panel}>
            <h2 className="text-sm font-semibold">品牌身份</h2>
            <div className="grid grid-cols-2 gap-3">
              {field('品牌或产品名 *', 'name', '顾客熟悉的名称')}
              {field('项目标签', 'roleBadge', '例：国内业务')}
            </div>
            {field('官网域名', 'ownedDomains', '粘贴官网链接，保存时自动提取域名')}
            {field('别名与简称', 'aliases', '英文名、常用简称，用逗号分隔')}
            {field('容易混淆的名称', 'misAliases', '同名产品、相似品牌，用逗号分隔')}
            <p className={hint}>官网和别名用于搜索匹配与回答判读。把常被认错的名字单独填写，避免误算曝光。</p>
          </section>
          <section className={panel}>
            <h2 className="text-sm font-semibold">顾客与卖点</h2>
            {field('做什么生意', 'industry', '例：为小公司提供 AI 搜索监测工具')}
            {field('主要顾客', 'persona', '例：小公司老板、市场负责人')}
            <label className="block space-y-1.5 font-medium">
              真实卖点与参数
              <textarea
                className={input}
                rows={4}
                value={form.realSellingPoints}
                onChange={(e) => set({ ...form, realSellingPoints: e.target.value })}
                placeholder="写清能解决什么问题、服务范围和已核实的参数。"
              />
            </label>
            <p className={hint}>
              生成问题与参考稿时使用。启用在线模型后，相关资料会随生成请求发送给所选服务商。
            </p>
          </section>
        </div>
        <div className="space-y-4 min-w-0">
          <section className={panel}>
            <div className={row}>
              <h2 className="text-sm font-semibold mr-auto">对比品牌</h2>
              <span className={hint}>{competitors.length} 个竞品</span>
            </div>
            <div className="flex gap-2">
              <input
                className={input + ' min-w-0'}
                placeholder="输入竞品名称，多个用逗号分开"
                value={entry}
                onChange={(e) => type(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) add(entry)
                }}
              />
              <button className={btn + ' shrink-0'} disabled={!entry.trim()} onClick={() => add(entry)}>
                ＋ 添加
              </button>
            </div>
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 max-h-72 overflow-auto">
              {!competitors.length && <p className={hint}>暂不对比，概览只显示本品牌。</p>}
              {competitors.map((name, i) => (
                <div className={row + ' py-3'} key={name}>
                  <b className="mr-auto break-all">{name}</b>
                  {i === 0 ? (
                    <span className="rounded bg-blue-50 text-blue-700 px-2 py-1">默认对比</span>
                  ) : (
                    <button
                      className="text-blue-600"
                      onClick={() =>
                        set({ ...form, competitors: [name, ...competitors.filter((c) => c !== name)] })
                      }
                    >
                      设为默认
                    </button>
                  )}
                  <button
                    aria-label={'移除 ' + name}
                    className="text-rose-600"
                    onClick={() => set({ ...form, competitors: competitors.filter((c) => c !== name) })}
                  >
                    移除
                  </button>
                </div>
              ))}
            </div>
            <p className={hint}>
              默认竞品用于概览和免费对比题。移除后保留原有问答。概览可以单独切换对比对象。
            </p>
            {ideas.length > 0 && (
              <>
                <h3 className="font-semibold">历史回答中还出现过</h3>
                <div className={row}>
                  {ideas.map((x) => (
                    <button key={x.name} className={btn} onClick={() => add(x.name)}>
                      ＋ {x.name} · {x.count} 条
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>
          <section className={panel}>
            <h2 className="font-semibold text-sm">保存后可以做什么</h2>
            {(
              [
                ['overview', '看竞品表现', '按历史回答与引用标题重新匹配竞品'],
                [
                  'prompts',
                  '生成测试问题',
                  '当前有 ' + prompts.filter((x) => x.enabled).length + ' 道启用题，已有题目不会自动改写',
                ],
                ['search', '搜索品牌', '试搜品牌、品类或竞品对比'],
                ['studio', '准备参考稿', '使用最新卖点生成新稿'],
              ] as const
            ).map(([id, title, desc]) => (
              <button
                key={id}
                disabled={dirty}
                onClick={() => setView(id)}
                className="flex items-center w-full text-left disabled:opacity-50 hover:text-blue-600"
              >
                <span className="mr-auto">
                  <b>{title}</b>
                  <span className={'block ' + hint}>{desc}</span>
                </span>
                →
              </button>
            ))}
            <p className={hint}>
              新检测按更新后的资料分组。已保存的固定题组、历史品牌判读和稿件不会自动改变。
            </p>
          </section>
        </div>
      </fieldset>
    </div>
  )
}
