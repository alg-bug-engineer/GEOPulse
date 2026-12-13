import {faqLimits,scriptLimits} from '../prompts/writing-standard.js'
import {publication} from './draft-sources.js'
import {publicationMarkdown} from './manuscript.js'
import {reviewCopy} from '../prompts/copy.js'
import {checkSections} from './section-checks.js'

// Count publication characters, including punctuation and visible table cells.
// Keep this module DOM-free so the main process and preview use the same rules.
const size = s => Array.from(s.replace(/[\s\u200b]/gu,'')).length
const link = /https?:\/\/(?:[^\s<>"'()[\]，。；！？、“”）（】]|\([^()\s]*\))+/gi
const urlsIn = text => [...new Set((text.match(link)||[]).map(s=>s.replace(/[.,;]+$/,'')))]
const images = /!\[[^\]]*\](?:\((?:[^()\n]|\([^()]*\))*\)|\[[^\]]*\])/g
const cells = row => row.trim().replace(/^\||(?<!\\)\|$/g,'').split(/(?<!\\)\|/).map(visible)
function visible(line){
  return line
    .replace(images,'')
    .replace(/\[([^\]]+)\](?:\((?:[^()\n]|\([^()]*\))*\)|\[[^\]]*\])/g,'$1')
    .replace(/<[^>\n]+>|\[\^[^\]]+\]/g,'')
    .replace(link,'')
    .replace(/(\*{1,3}|~~|__)(.+?)\1/g,'$2')
    .replace(/(?<!\w)_([^_\n]+)_(?!\w)/g,'$1')
    .replace(/`+/g,'').replace(/\\([|*_~[\]()])/g,'$1')
    .replace(/&(?:amp|nbsp|gt|lt|quot|apos);/g,s=>s==='&nbsp;'?' ':'·').trim()
}

function parse(raw){
  const source=publication(publicationMarkdown(String(raw||''),true)).text
    .replace(/<!--[\s\S]*?-->/g,'')
  const text=source.replace(/^[ \t]*((?:`{3,}|~{3,}))[ \t]*图解[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm,'')
  const lines=text.split('\n')
  const paragraphs=[],titles=[],tables=[],body=[]
  let paragraph=[]
  const flush=()=>{
    if(paragraph.length)paragraphs.push(paragraph.join(' '))
    paragraph=[]
  }
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim()
    const next=lines[i+1]?.trim()||''
    if(!line||/^(?:`{3,}|~{3,}|(?:[-*_]\s*){3,}$|\[[^\]]+\]:\s*)/.test(line)){
      flush()
      continue
    }
    const heading=line.match(/^(#{1,6})\s+(.+)/)
    if(heading||/^(?:=+|-+)$/.test(next)){
      flush()
      titles.push({level:heading?heading[1].length:next[0]==='='?1:2,text:visible(heading?.[2]||line)})
      if(!heading)i++
      continue
    }
    if(line.includes('|') && next.includes('|') && cells(next).every(s=>/^:?-+:?$/.test(s))){
      flush()
      const headers=cells(line), rows=[]
      i++
      while(lines[i+1]?.includes('|'))rows.push(cells(lines[++i]))
      tables.push({headers,rows})
      body.push(headers.join(' '),...rows.map(row=>row.join(' ')))
      continue
    }
    const value=visible(line.replace(/^(?:>\s*)+/,'').replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s*)?/,''))
    if(value){
      body.push(value)
      paragraph.push(value)
    }
  }
  flush()
  const plain=body.join('\n')
  return {source,plain,paragraphs,titles,tables,links:urlsIn(text.replace(images,'')),count:size(plain)}
}

export const countCopy = text => parse(text).count

// Prefer exact repeated sentences. Also catch repeated fragments across otherwise
// distinct paragraphs. Ignore the brand itself, which naturally recurs in copy.
function repetition(paragraphs,brand){
  const sentences=new Set(), phrases=new Map()
  for(const [i,p] of paragraphs.entries()){
    for(const sentence of p.split(/[。！？!?；\n]/).map(s=>s.trim())){
      if(size(sentence)<10)continue
      if(sentences.has(sentence))return '原句「'+sentence.slice(0,24)+(sentence.length>24?'…':'')+'」重复出现。保留一次，把另一处改成具体结果。'
      sentences.add(sentence)
    }
    const source=brand?p.replaceAll(brand,' '):p
    for(const part of source.match(/[\p{Script=Han}]{6,}/gu)||[]){
      for(let j=0;j+6<=part.length;j++){
        const key=part.slice(j,j+6)
        if(!phrases.has(key))phrases.set(key,new Set())
        phrases.get(key).add(i+1)
      }
    }
  }
  let top=''
  for(const [key,ids] of phrases){
    if(ids.size<3||ids.size<=(phrases.get(top)?.size||0))continue
    top=key
  }
  if(!top)return ''
  const ids=[...phrases.get(top)]
  const first=paragraphs[ids[0]-1]
  const start=first.indexOf(top)
  while(top.length<16&&start+top.length<first.length){
    const candidate=first.slice(start,start+top.length+1)
    if(!ids.every(id=>paragraphs[id-1].includes(candidate)))break
    top=candidate
  }
  return '「'+top+'」出现在第 '+ids.slice(0,4).join('、')+(ids.length>4?' 等':'')+' 段。合并相同说法，腾出一段写前后差异。'
}

function scriptChecks(tables,issues){
  const {min,max,seconds}=scriptLimits
  const table=tables.find(t=>t.headers.some(h=>/口播|台词|旁白/.test(h)))
  if(!table||!table.headers.some(h=>/镜头|画面/.test(h))){
    issues.push('脚本按时间、镜头画面、逐字口播、屏幕字幕分列。每句台词对应一个看得见的动作。')
    return 0
  }
  const spoken=table.headers.findIndex(h=>/口播|台词|旁白/.test(h))
  const timing=table.headers.findIndex(h=>/时间|时段|秒/.test(h))
  const count=table.rows.reduce((n,r)=>n+size(r[spoken]||''),0)
  if(count<min||count>max)issues.push('口播栏有 '+count+' 字，'+seconds+' 秒建议 '+min+'–'+max+' 字。'+(count<min?'补一句观众追问和回应。':'删去重复字幕或镜头说明。'))
  let end=0,continuous=true
  for(const row of table.rows){
    const times=(row[timing]||'').match(/\d+(?::\d+|\.\d+)?/g)||[]
    const [a,b]=times.map(t=>t.split(':').reduce((n,v)=>n*60+Number(v),0))
    if(times.length!==2||end!==a||b<=a)continuous=false
    end=b
  }
  if(!continuous||end!==seconds)issues.push('时间段应从 0 秒连续排到 '+seconds+' 秒。检查空档、重叠和最后一镜。')
  if(!table.headers.some(h=>/字幕|屏显/.test(h)))issues.push('补上屏幕字幕，突出关键信息，静音播放也能看懂。')
  return count
}

function hasExample(text){
  // A specific reader quote, a before/after rewrite, or an action and outcome.
  return /[“「"][^”」"\n]{4,}[？?][”」"]|《[^》]+》[\s\S]*《[^》]+》|(?:改为|改成|换成|改写成)[“「《]/.test(text)
    || /(?:打开|输入|点击|按下|点开|拿起|拍摄|拉开|设置|勾选).{1,75}(?:屏幕|显示|变成|得到|出现|可以看到|找到|生成|拿到)/.test(text)
}

const quantities=s=>s.normalize('NFKC').replace(/[\s,]/g,'')
  .match(/(?:[¥$]\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:%|倍|万元|元(?!素)|万家|万人|家门店|家客户|天免费|年质保))/g)||[]

/**
 * Textual signals only. A new risk can prevent an automatic revision, never a manual edit.
 * @param {string} raw
 * @param {{min?:number,max?:number,brand?:string,format?:string,style?:string,figure?:string,facts?:string,urls?:string[]}} [options]
 */
export function assessCopy(raw,{min=0,max=0,brand='',format='article',style='',figure='自动',facts='',urls=[]}={}){
  const {source,plain,paragraphs,titles,tables,links,count}=parse(raw)
  const questionCount=format==='faq'?titles.filter(t=>t.level===2).length:0
  const issues=[]
  /** @type {Set<string>} */
  const unverified=new Set()
  let spokenCount=0
  if(min>0&&count<min)issues.push('正文距 '+min+' 字还差 '+(min-count)+' 字。补一个读者追问及具体做法，避免重复开头。')
  if(max>0&&count>max)issues.push('正文超过 '+max+' 字上限 '+(count-max)+' 字。先删图表复述和重复结论。')
  const priorIssues=issues.length
  if(format==='douyin')spokenCount=scriptChecks(tables,issues)
  if(format==='faq'){
    if(questionCount<faqLimits.min||questionCount>faqLimits.max)issues.push('识别到 '+questionCount+' 个二级问题标题，建议写 '+faqLimits.min+'–'+faqLimits.max+' 组独立问答，每题用 ## 开头。')
    if(tables.length)issues.push('把表格拆到相应问题下，每题第一句话直接回答顾客。')
  }
  const formatIssues=issues.length-priorIssues
  if(format==='article'){
    const duplicate=repetition(paragraphs,brand)
    if(duplicate)issues.push(duplicate)
    if(!hasExample(plain)){
      issues.push('检查例子能否照做。写出顾客原话、一个具体操作和操作前后能看到的差别。')
    }
    if(style==='对比评测'&&/对比|横评|评测|怎么选|哪款/.test(titles[0]?.text||'')&&!tables.some(t=>t.headers.length>=3&&t.rows.length>=2)&&!/(?:适合|用于).{1,80}[\s\S]+(?:适合|用于)/.test(plain)){
      issues.push('对比缺少可并排看的差异。用同一场景列出各款产品的做法与结果，缺少依据时收窄为单品应用。')
    }
  }
  if(format!=='brief'){
    const copy=[...titles.map(t=>t.text),plain].join('\n')
    const boilerplate=copy.match(/赋能|全方位助力|随着.{1,12}不断发展|众所周知|在当今.{0,8}时代|降本增效|一站式解决方案|值得一提的是|不难发现|毋庸置疑/)
    if(boilerplate)issues.push('把「'+boilerplate[0]+'」换成顾客遇到的具体麻烦，说明产品解决了哪一步。')
    const record=new Set(quantities(facts.replace(link,'')))
    const missing=[...new Set(quantities(copy))].filter(n=>!record.has(n))
    if(missing.length)issues.push('所填事实中未匹配到「'+missing.slice(0,3).join('、')+'」。核对数值、单位和出处，缺依据时删掉数字。')
    const claims=copy.match(/行业第一|全国首创|全网最低|唯一指定|永久授权|买断|终身免费|保证.{0,8}(?:排名|收录|推荐)/g)||[]
    const unsupported=claims.filter(item=>!facts.includes(item))
    const claim=unsupported[0]
    if(claim)issues.push('「'+claim+'」未在所填事实中匹配到。补充适用范围和出处，或改写为有依据的功能。')
    const key=s=>s.split('#')[0].replace(/\/$/,'')
    const selected=new Set([...urls,...urlsIn(facts)].map(key))
    const unmatched=links.filter(url=>!selected.has(key(url)))
    // Compare all unsupported items across drafts, not just the first few examples
    // shown in the editor. The key is independent of position or repeated mentions.
    for(const value of missing)unverified.add('number:'+value)
    for(const value of unsupported)unverified.add('claim:'+value)
    for(const url of unmatched)unverified.add('url:'+key(url))
    if(unmatched.length){
      const host=URL.canParse(unmatched[0])?new URL(unmatched[0]).hostname:''
      issues.push('有 '+unmatched.length+' 个链接未匹配到所选资料和所填事实。'+(host?'先核对 '+host+' 的原页。':'逐个核对原页。')+'删除无法溯源的链接。')
    }
    if(!links.length&&/调查显示|研究表明|数据显示|实测发现|市场占有率/.test(copy)){
      issues.push('调查或实测结论缺少原文链接。就近注明来源、时间和适用范围，无法追溯时删掉结论。')
    }
    issues.push(...reviewCopy('# '+(titles[0]?.text||'')+'\n'+plain,brand))
  }
  const structure=format==='article'?checkSections(source,issues,{cells,visible,figure}):{total:0,covered:0,sections:[]}
  return {count,issues,formatIssues,paragraphs:paragraphs.length,sourceCount:links.length,spokenCount,questionCount,structure,unverified:[...unverified]}
}
