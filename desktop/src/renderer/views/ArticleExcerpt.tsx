import React, { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type Props = {
  projectId: string
  url: string
  disabled: boolean
  onAdd: (text: string) => void | false
}

const limit = 1500
type Page = {title: string; text: string; url: string}
type Request = {projectId: string; url: string; page?: Page; error?: string}

export function ArticleExcerpt(props: Props) {
  // Closing or switching projects discards the fetched page. Only an explicit
  // confirmation passes the edited excerpt back into the writing materials.
  const [active, setActive] = useState<Request>()
  const {projectId, url} = props
  useEffect(() => { setActive(undefined) }, [projectId, url])
  const open = async () => {
    const request = {projectId, url}
    setActive(request)
    try {
      const page = await window.geopulse.studio.readArticle(projectId, url)
      setActive(prev => prev === request ? {...request, page} : prev)
    } catch (e) {
      const error = e instanceof Error ? e.message.replace(/^.*?Error: /, '') : '未能读取原文。'
      setActive(prev => prev === request ? {...request, error} : prev)
    }
  }
  return <>
    <button type="button" disabled={props.disabled} title="读取公开网页，选择段落加入写作素材"
      onClick={open}>摘录</button>
    {active && active.projectId === projectId && active.url === url &&
      createPortal(<Reader {...props} {...active} close={() => setActive(undefined)}/>, document.body)}
  </>
}

function Reader({url, disabled, onAdd, close, page, error}: Props & Request & {close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLTextAreaElement>(null)
  const titleId = useId()
  const [selection, setSelection] = useState('')
  const [clip, setClip] = useState('')

  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    const el = preview.current
    if (!el) return
    const selected = () => setSelection(el.value.slice(el.selectionStart, el.selectionEnd).trim())
    el.addEventListener('select', selected)
    return () => el.removeEventListener('select', selected)
  }, [page])

  const source = page?.url || url
  const title = page?.title || ''
  const next = [clip.trimEnd(), selection].filter(Boolean).join('\n\n')
  const duplicate = !!selection && clip.includes(selection)
  const add = () => {
    if (!clip.trim() || clip.length > limit || disabled) return
    const direct = page && clip.trim().split(/\n{2,}/).every(line => page.text.includes(line))
    const label = direct ? '原文摘录' : page ? '原文整理' : '手动摘录'
    const added=onAdd(label + (title ? '《' + title + '》' : '') + '\n' + source + '\n' + clip.trim())
    if(added!==false)close()
  }

  const field = 'w-full rounded-md border border-zinc-200 bg-white p-3 text-sm leading-6 dark:border-zinc-700 dark:bg-zinc-900'
  return <dialog ref={dialog} aria-labelledby={titleId} onClose={close}
    className="m-auto w-[min(720px,92vw)] max-h-[90vh] rounded-xl bg-white p-5 text-xs text-zinc-900 shadow-xl backdrop:bg-black/35 dark:bg-zinc-900 dark:text-zinc-100">
    <div className="flex items-start gap-4">
      <h3 id={titleId} className="grow text-base font-semibold">{title || '摘录公开网页'}</h3>
      <button type="button" className="shrink-0 cursor-pointer hover:underline" onClick={close}>关闭</button>
    </div>
    <button type="button" className="mb-3 mt-1 block max-w-full cursor-pointer truncate text-zinc-500 hover:underline dark:text-zinc-400"
      title={source} onClick={() => window.geopulse.app.openExternal(source)}>{source} ↗</button>
    {page ? <>
      <textarea ref={preview} readOnly aria-label="原网页正文" value={page.text} className={field + ' h-[34vh] resize-none'}/>
      <div className="my-2 flex items-center gap-3">
        <button type="button" disabled={!selection || next.length > limit || duplicate}
          className="cursor-pointer rounded-md border border-zinc-300 px-3 py-1.5 font-medium disabled:cursor-default disabled:opacity-50 dark:border-zinc-700"
          onClick={() => setClip(next)}>{duplicate ? '已提取' : clip ? '追加选段' : '提取选段'}</button>
        <span className="text-zinc-500 dark:text-zinc-400">{selection ? '已选 ' + selection.length + ' 字' + (!duplicate && next.length > limit ? '，摘录总长请控制在 1500 字内' : '') : '划选正文中的关键段落，或在下方直接填写。'}
          {page.text.length === 24000 && ' 仅展示前 24000 字。'}</span>
      </div>
    </> : <p className="my-3 rounded-md bg-zinc-100 p-3 leading-5 dark:bg-zinc-800" role="status">
      {error ? error + ' 可点击上方链接查看原网页，在下方手动摘录。' : '正在读取公开网页…'}
    </p>}
    <label className="mt-3 block font-medium">加入写作素材的内容
      <textarea aria-label="摘录内容" className={field + ' mt-2 min-h-24 font-normal'} rows={4}
        placeholder="摘录关键事实、案例或写法，支持编辑。标题与链接会随摘录保留。"
        value={clip} onChange={e => setClip(e.target.value)}/>
    </label>
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <span className="grow text-zinc-500 dark:text-zinc-400">生成时只提交已加入的摘录及出处。</span>
      <span className={clip.length > limit ? 'text-red-600' : ''}>{clip.length} / {limit} 字</span>
      <button type="button" className="cursor-pointer rounded-md bg-zinc-900 px-3 py-2 font-medium text-white disabled:cursor-default disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
        disabled={!clip.trim() || clip.length > limit || disabled} onClick={add}>加入素材</button>
    </div>
  </dialog>
}
