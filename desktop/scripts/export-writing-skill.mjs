import {readFileSync,writeFileSync} from 'node:fs'
import {formats,channelVoice,writingStandard,standardVersion} from '../../shared/prompts/writing-standard.js'
import {lengths} from '../../shared/prompts/writing-plan.js'

// Reference material is generated, never hand-copied from a single task.
// Keep the skill usable in any Markdown reader, without a Node dependency.
function reference(){
  const sample=(format,style)=>Object.fromEntries(writingStandard({format,style,figure:'自动',lengthPreset:'inDepth'}).rules)
  const article=sample('article','实用教程')
  const brief=sample('brief','团队协作')
  const items=obj=>Object.entries(obj).map(([name,body])=>'- '+name+' · '+body).join('\n')
  const formatsDoc=Object.entries(formats).map(([key,f])=>[
    '## '+f.label,key==='brief'?brief.写作对象:'',f.spec,items(f.styles)
  ].filter(Boolean).join('\n\n')).join('\n\n')
  return [
    '# GEO 写作标准 v'+standardVersion,
    '## 通用规则',article.选题与证据,article.成稿排版,
    '## 面向顾客的成稿',article.写作对象,
    '## 渠道表达',items(channelVoice),
    formatsDoc,
    '## 图文的逐节检查',article.章节结构,
    '按用户指定篇幅写作。未指定时参考标准图文。各档均按正文计字。',
    Object.values(lengths).filter(([,min])=>min).map(([label,min,max])=>'- '+label+' '+min+'–'+max+' 字').join('\n'),
    '深度文章的安排示例',article.篇幅.replace(/本篇分 .+?。/,''),
    '## 支持图解的图文编辑器',article.配图
  ].join('\n\n')+'\n'
}
const path=new URL('../../skills/geo-brand-writing/references/standard.md',import.meta.url)
if(process.argv.includes('--check')){
  if(readFileSync(path,'utf8')!==reference())throw Error('写作技能与内置规则不一致，运行 npm run skill:sync')
}else writeFileSync(path,reference())
