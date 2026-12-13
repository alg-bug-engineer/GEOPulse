// Local editing hints. Coverage also helps detect regressions during automatic revision.
const key=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
const useful=s=>key(s).length>0&&!/待(?:补|填|完善|定)|占位|暂无|稍后补|todo|^(?:略|无|空白|未知|未提供|tbd|na|xxx|内容|示例|数据|文字|说明|省略|步骤|项目|表项)[一二三四五六\dabc]*$/i.test(key(s))
const identity=s=>key(s.replace(/^(?:第?[一二三四五六\d]+项?|步骤[一二三四五六\d]+)[.、:：)）]\s*/,''))
const notBody=/^(?:引言|序言|前言|开篇|导言|导语|写在前面|结语|结论|小结|总结|结尾|写在最后|参考(?:文献|资料|链接|来源)?(?:与注释)?|资料来源|出处|附注|备注|编辑备注|内部备注|intro(?:duction)?|conclusion|references|notes)(?:$|[：:—｜|·\s])/i
function isBody(title){
  return !notBody.test(title.replace(/^(?:第?[一二三四五六七八九十\d]+[章节.、:：)）]?)[ \t]*/,''))
}

// Use the renderer's editable 图解 protocol. Require unique, populated rows;
// prose in an arbitrary code block is not a figure. Legacy grouped paths remain valid.
function validFigure(lines){
  if(lines.join('\n').length>6000)return false
  const [first,...data]=lines.map(s=>s.replace(/\*\*|__|`/g,'').trim()).filter(Boolean)
  if(!first)return false
  const heading=first.match(/^(流程|标注|对照|条形)图?\s*[|｜]\s*(.*)$/)
  const title=heading?heading[2]:first
  if(!useful(title)||title.length>120)return false
  if(data[0]?.startsWith('@'))data.shift()
  const note=data.at(-1)?.startsWith('!')?data.pop().slice(1).trim():''
  if(data.length>24)return false
  const kind=heading?.[1]
  const groups=[[]]
  for(const line of data){
    if(!kind&&line.startsWith('#')){
      if(groups[0].length)groups.push([])
      continue
    }
    const row=line.split(/[|｜]/).map(cell=>cell.trim())
    const header=kind==='对照'&&!groups[0].length
    if(row.length!==(kind==='对照'?3:2)||!row.every(header?Boolean:useful))return false
    groups.at(-1).push(row)
  }
  const rows=groups[0]
  if(kind==='对照')rows.shift()
  if(rows.length<2||groups.some(g=>!g.length||new Set(g.map(r=>key(r[0]))).size<g.length))return false
  if(kind!=='条形')return true
  if(!useful(note)||note.includes('无来源'))return false
  const values=rows.map(r=>r[1].match(/^(\d+(?:\.\d+)?)\s*([%％]|[a-zA-Z\u4e00-\u9fff]+(?:\/[a-zA-Z\u4e00-\u9fff]+)?)$/))
  return values.every(v=>v&&v[2]===values[0][2]&&Number.isFinite(Number(v[1])))&&values.some(v=>Number(v[1])>0)
}

function calculation(line,i,lines){
  const s=line.normalize('NFKC').replace(/\s+/g,'')
  const context=(lines[i-1]||'').slice(-100)+s
  if(!/(?:假设|假如|如果|以.{1,28}为例|若|按|每|当|其中|单价|\d+(?:元|人|份|个|次|小时|分钟|天|件|台|箱))/.test(context))return false
  return /\d(?:\.\d+)?[\p{L}%]{0,6}[×x*÷/+\-]\d[\d.]*[\p{L}%]{0,6}(?:=|等于|得到|约为)\d/u.test(s)
    || /\d+.{1,35}\d+.{1,20}(?:共计|合计|总计|一共|算得|应付|实付|总价|折合|平均)(?:为|约|:)?\d+/.test(s)
}

const before=/^(?:原句|原写法|原稿|原文|原标题|改前|修改前|优化前|调整前|改写前|旧版|原来的写法|before)/i
const after=/^(?:新句|新写法|新标题|改为|改后|修改后|优化后|调整后|改写后|新版|修改后的写法|after)/i
const different=(a,b)=>useful(a)&&useful(b)&&key(a)!==key(b)&&key(a).length>=3&&key(b).length>=3
function contrast(lines){
  let prior=''
  for(const line of lines){
    const rewrite=line.match(/[“「《"]([^”」》"\n]{3,150})[”」》"]\s*(?:改成|改为|换成|改写为|替换为)\s*[“「《"]([^”」》"\n]{3,150})[”」》"]/)
    if(rewrite&&different(rewrite[1],rewrite[2]))return true
    for(const part of line.split(/[；;，,。]\s*(?=(?:改后|修改后|改写后|优化后|调整后|新版|改为|新句|新标题|after))/i)){
      if(prior&&after.test(part)&&different(prior,part.replace(after,'')))return true
      prior=before.test(part)?part.replace(before,''):''
    }
  }
  return false
}

function advice(title,hint,figure){
  if(hint==='表格')return '检查表格分隔行，补齐各列，至少写两条内容不同的记录。'
  if(figure!=='无图'&&hint==='图解')return '检查图解围栏、图题和项目，条形图需统一单位并附出处。'
  if(hint==='清单')return '把操作拆成至少两项具体、不同的清单条目。'
  if(/费用|预算|价格|成本|算|比例|收益|金额|费率/.test(title))return '补一个算例，写明适用条件、计算过程和结果。'
  if(/改写|改动|改哪|怎么改|修改|优化|调整/.test(title))return '并排给出改前和改后的具体写法，让读者看见差异。'
  if(figure!=='无图'&&/流程|路径|原理|结构|机制/.test(title))return '用一幅图解标出关键步骤和对应结果。'
  if(/操作|步骤|准备|检查|排查|如何|怎么做|流程|路径|原理|结构|机制/.test(title))return '列一份可照做的清单，至少写出两步及各自要看到的结果。'
  return '可用表格并排呈现两个场景、各自的做法和结果，或列出一份操作清单。'
}

/** @returns {{total:number,covered:number,sections:Array<{title:string,units:string[]}>}} */
export function checkSections(text,issues,{cells,visible,figure='自动'}){
  const sections=[],seenTables=new Set()
  const lines=text.replace(/<(pre|code|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'\n').split('\n')
  let section,fence
  let prose=[],items=[],marker='',hint=''
  const add=unit=>{if(!section.units.includes(unit))section.units.push(unit)}
  function endList(){
    if(items.length){
      if(new Set(items.filter(s=>useful(s)&&key(s).length>=3).map(identity)).size>=2)add('清单')
      else hint||='清单'
    }
    items=[]
    marker=''
  }
  function endBlock(){
    endList()
    if(prose.some(calculation))add('算例')
    if(contrast(prose))add('前后对照')
    prose=[]
  }
  function finish(){
    endBlock()
    if(section&&!section.units.length)issues.push('结构提醒 · 「'+section.title+'」'+advice(section.title,hint,figure))
    hint=''
  }
  for(let i=0;i<lines.length;i++){
    const line=lines[i]
    const mark=line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if(fence){
      if(mark&&mark[1].startsWith(fence.mark)&&!mark[2].trim()){
        if(section&&fence.diagram&&validFigure(fence.rows))add('图解')
        fence=null
      }else if(fence.diagram)fence.rows.push(line)
      continue
    }
    if(mark){
      endBlock()
      fence={mark:mark[1],diagram:mark[2].trim()==='图解',rows:[]}
      if(fence.diagram)hint='图解'
      continue
    }
    const heading=line.match(/^ {0,3}(#{1,6})\s+(.+)/)
    if(heading){
      if(heading[1].length>2){endBlock();continue}
      finish()
      const title=visible(heading[2].replace(/\s+#+\s*$/,''))
      section=heading[1]==='##'&&title&&isBody(title)?{title,units:[]}:null
      if(section)sections.push(section)
      continue
    }
    if(!section||!line.trim())continue
    if(/^(?: {4}|\t)/.test(line)){endBlock();continue}
    const next=lines[i+1]||''
    if(line.includes('|')&&next.includes('|')&&cells(next).every(s=>/^:?-+:?$/.test(s))){
      endBlock()
      hint='表格'
      const headers=cells(line)
      const rows=[]
      i++
      while(lines[i+1]?.includes('|')&&!/^ *(?:#|`{3}|~{3})/.test(lines[i+1])){
        const row=cells(lines[++i])
        if(row.length===headers.length&&row.every(useful)&&key(row.join('')).length>=3)rows.push(row)
      }
      // Changing an ordinal alone does not add a second example.
      const offset=/^(序号|编号|项次|行号|#)$/.test(headers[0])?1:0
      const keys=new Set(rows.map(row=>row.slice(offset).map(identity).join('|')))
      const signature=[...keys].sort().join('\n')
      if(headers.length>=2&&headers.every(Boolean)&&headers.length===cells(next).length&&keys.size>=2&&!seenTables.has(signature)){
        seenTables.add(signature)
        add('表格')
        const a=headers.findIndex(h=>before.test(h)),b=headers.findIndex(h=>after.test(h))
        if(a>=0&&b>=0&&rows.some(row=>different(row[a],row[b])))add('前后对照')
      }
      continue
    }
    const item=line.match(/^ {0,3}([-+*]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s*)?(.+)/)
    if(item){
      const kind=item[1].slice(-1)
      if(marker!==kind)endList()
      marker=kind
      items.push(visible(item[2]))
    }else endList()
    prose.push(visible(item?.[2]||line))
  }
  finish()
  return {total:sections.length,covered:sections.filter(s=>s.units.length).length,sections}
}
