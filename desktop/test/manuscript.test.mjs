import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {publicationMarkdown,publicationTypography,cleanExcerpt,plainManuscript} from '../src/renderer/views/manuscript-text.mjs'
import {publication} from '../../shared/metrics/draft-sources.js'

const html = raw => renderToStaticMarkup(createElement(Markdown,
  {remarkPlugins:[gfm,publicationTypography],skipHtml:true},publicationMarkdown(publication(raw).text)))

test('中文强调紧邻标点、连续出现及富文本转义时正确排版',()=>{
  const raw = '# GEO 选型\\\n\\\n预算。**主做国内市场。**如果和**海外：**有区别。\\\n\\\n\\*\\*最终选择：\\*\\*国内业务。'
  assert.equal(html(raw),'<h1>GEO 选型</h1>\n<p>预算。<strong>主做国内市场。</strong>如果和<strong>海外：</strong>有区别。</p>\n<p><strong>最终选择：</strong>国内业务。</p>')
  assert.equal(cleanExcerpt(raw),'GEO 选型\n\n预算。主做国内市场。如果和海外：有区别。\n\n最终选择：国内业务。')
  assert.equal(html('阅读**《[测试](https://example.org)》。**继续'),
    '<p>阅读<strong>《<a href="https://example.org">测试</a>》。</strong>继续</p>')
})

test('表格中的强调和换行可用，编辑提示和原始 HTML 不发布',()=>{
  const text=html('| 项目 | 说明 |\n| --- | --- |\n| 国内 | **来源：**豆包<br>原回答 |\n\n<script>x()</script>\n\n## 内部备注\n给编辑的建议')
  assert.match(text,/<td><strong>来源：<\/strong>豆包<br\/>\n原回答<\/td>/)
  assert.doesNotMatch(text,/备注|建议|script|\*\*|\u200a/)
})

test('代码示例、公式、Windows 路径和脱敏号码保留原文',()=>{
  const text='2**3 和 3**2、3*4，139****1234，C:\\data\\raw'
  assert.equal(html(text),'<p>'+text+'</p>')
  assert.equal(cleanExcerpt(text),text)
  assert.match(html('`**code**`\n\n```js\n**code**\n```'),/<code>\*\*code\*\*<\/code>[\s\S]+<code class="language-js">\*\*code\*\*/)
})

test('纯文本保留表头、编号、链接和图解说明，排除按钮',()=>{
  const el=(nodeName,...args)=>({nodeName,nodeType:1,getAttribute:()=>null,
    childNodes:args.map(c=>typeof c==='string'?{nodeType:3,nodeValue:c}:c)})
  const root={children:[
    el('TABLE',el('THEAD',el('TR',el('TH','来源'),el('TH','内容'))),
      el('TBODY',el('TR',el('TD','豆包'),el('TD','原文',el('BR'),'链接')))),
    el('FIGURE',{...el('IMG'),getAttribute:()=> '资料核对\n原题 · 回答'},el('BUTTON','下载配图')),
    el('OL',el('LI','第一项'),el('LI',{...el('A','文档'),getAttribute:()=> 'https://example.org'}))
  ]}
  assert.equal(plainManuscript(root),'来源\t内容\n豆包\t原文\n链接\n\n资料核对\n原题 · 回答\n\n1. 第一项\n2. 文档（https://example.org）')
})
