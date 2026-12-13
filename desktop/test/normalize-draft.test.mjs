import assert from 'node:assert/strict'
import { it } from 'node:test'
import { normalizeDraft } from '../../shared/prompts/normalize-draft.js'

const draft = '# 三项调整，让儿童书桌更合身\n\n## 先看坐姿\n\n坐下后让脚掌平放。'
const wrap = (name, content, fence = '```') => [fence + name,content,fence].join('\n')

it('解开完整 Markdown 包装与单一 JSON 正文，嵌套时仍保留真实标题',()=>{
  for (const tag of ['md','Markdown','markdown','',' MD']) {
    for (const fence of ['```','~~~~','````']) {
      const wrapped = wrap(tag,draft,fence)
      assert.equal(normalizeDraft(wrapped),draft)
      for (const key of ['article','markdown','content']) {
        const json = JSON.stringify({title:'包装信息',[key]:wrapped})
        assert.equal(normalizeDraft(json),draft)
        assert.equal(normalizeDraft(wrap('json',json)),draft)
      }
    }
  }
})

it('只去掉完整闭合的前置思考块和明确的引导语，后续段落可以从二级标题开始',()=>{
  const section = '## 先看坐姿\n\n坐下后让脚掌平放。'
  for (const tag of ['think','analysis','thinking','reasoning']) {
    const hidden = '<'+tag+'>内部文字\n# 错误标题\n</'+tag+'>'
    assert.equal(normalizeDraft('\uFEFF'+hidden+'\r\n好的，以下是正文：\r\n'+draft),draft)
    assert.equal(normalizeDraft(wrap('markdown',hidden+'\n＃＃先看坐姿\n\n坐下后让脚掌平放。')),section)
  }
  for (const prefix of ['当然可以！\n以下是文章：','以下是根据您的要求撰写的完整文章：','Here is your draft:']) {
    assert.equal(normalizeDraft(prefix+'\n\n'+wrap('md',draft)),draft)
  }
  assert.equal(normalizeDraft(draft+'\n\n好的，以下是正文：'),draft+'\n\n好的，以下是正文：')
  const authored = '以下是顾客手写的便签。\n\n'+draft
  assert.equal(normalizeDraft(authored),authored)
})

it('修复全角或缺空格标题和转义加粗，不改章节层级、品牌和数字',()=>{
  const raw = '＃**C# 入门**\n\n##安装\n\n＃＃＃　\\\\*\\\\*配置\\\\*\\\\*\n\n价格为 **29** 元。'
  assert.equal(normalizeDraft(raw),'# C# 入门\n\n## 安装\n\n### 配置\n\n价格为 29 元。')
  assert.equal(normalizeDraft('#2026 工具选型\n##费用\n\\*\\*示例\\*\\*'),'# 2026 工具选型\n## 费用\n示例')
  const tags = draft+'\n\n#家庭教育 #儿童书桌'
  assert.equal(normalizeDraft(tags),tags)
})

it('全角竖线仅转换可信表格分列，链接、行内代码、公式和普通文字不受影响',()=>{
  const source = '# 甲｜乙\n\n| 时间 ｜ 画面 |\n｜:---｜---:｜\n｜0–3 秒｜`a｜b`、$｜x｜$｜\n\n名称｜用途'
  const expected = '# 甲｜乙\n\n| 时间 | 画面 |\n|:---|---:|\n|0–3 秒|`a｜b`、$｜x｜$|\n\n名称｜用途'
  assert.equal(normalizeDraft(source),expected)
  assert.equal(normalizeDraft('项目｜说明\n---｜---\n链接｜[文档](https://site.example/page?a=7#id)'),
    '项目|说明\n---|---\n链接|[文档](https://site.example/page?a=7#id)')
  const ambiguous = '# 标题\n\n甲｜乙｜丙\n---｜---\n时间｜地点'
  assert.equal(normalizeDraft(ambiguous),ambiguous)
})

it('图解、技术示例和公式按原文保留，不因内部井号或星号被改写',()=>{
  const blocks = [
    wrap('图解','标注｜两类结果\n# 原标题\n原文｜**一项**\n !参考说明'),
    wrap('typescript','const id = "**ID**"\n# 测试\n<think>variable</think>','~~~'),
    wrap('','const x = 3 ** 2 + 4 ** 2'),
    '$$\nx ** 2 + y ** 2\n$$',
    '行内 `<think>不要改</think> **原文**`、2**3 + 3**2、a ** 2 + b ** 2，139****1234，C:\\data\\raw',
    '    ＃＃示例代码 **标记**',
    '特殊字符\uFDD0后还有 `literal`'
  ]
  const text = [draft,...blocks].join('\n\n')
  assert.equal(normalizeDraft(wrap('markdown',text)),text)
  assert.equal(normalizeDraft(blocks[1]),blocks[1])
  assert.equal(normalizeDraft(blocks[2]),blocks[2])
  assert.equal(normalizeDraft(normalizeDraft(text)),text)
})

it('不选多稿、不拼接未闭合思考和代码，异常中不暴露原文',()=>{
  const secret = '未公开的模拟内容'
  for (const raw of [
    '<think>'+secret+'\n'+draft,
    '<think>'+secret+'</analysis>\n'+draft,
    draft+'\n<thinking>'+secret,
    draft+'\n</reasoning>'+secret,
    draft+'\n\n# 第二篇\n'+secret,
    draft+'\n\n＃第二篇\n'+secret,
    JSON.stringify({article:draft,content:secret}),
    '{"article":"甲","article":"乙"}',
    JSON.stringify([{markdown:draft},{markdown:secret}]),
    '{"article":"'+secret,
    '```md\n'+draft,
    draft+'\n\n```图解\n流程|未完成'
  ]) assert.throws(()=>normalizeDraft(raw), error=>error instanceof Error && !error.message.includes(secret))
  assert.equal(normalizeDraft('## 一段内容\n没有主标题。'),'## 一段内容\n没有主标题。')
  assert.equal(normalizeDraft(''), '')
})
