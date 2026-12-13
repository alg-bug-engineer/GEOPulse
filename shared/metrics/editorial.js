const cell = s => String(s??'').replace(/[|\r\n]/g,' ').trim()
export function editorial(project,rows,mode='case',facts=''){
  const brand=cell(project.name)
  const competitors=(project.competitors||[]).filter(Boolean)
  const groups=[...new Set(rows.map(a=>a.platform))].map(p=>rows.filter(a=>a.platform===p))
  const count=(rs,f)=>rs.filter(f).length
  const mixed=count(rows,a=>a.misidentified)
  const named=count(rows,a=>a.mentioned&&!a.misidentified)
  let title,headers,values,method,issue=''
  if(mode==='compare'){
    const lines=facts.trim().split('\n').map(l=>l.split('|').map(cell))
    const rival=lines[0]?.[0]
    if(!competitors.includes(rival)||lines.length<2||lines.some(l=>l.length!==5||l.some(x=>!x)||l[0]!==rival||l[2]===l[3])||new Set(lines.map(l=>l[1])).size<2)
      issue='请填写同一家已配置竞品的至少两个不同维度，每行填写五列，两方事实及出处都需要提供。'
    title=brand+' 与 '+rival+' 对比：'+lines.slice(0,2).map(l=>l[1]).join('、')+'有何差异'
    headers=['比较项',brand,rival,'资料出处']
    values=lines.map(l=>l.slice(1))
    method='按所列产品资料对比，适用范围以表中版本为准。'
  }else if(mode==='share'){
    const names=[brand,...competitors.slice(0,4)]
    const blind=groups.map(g=>g.filter(a=>![...names,...(project.aliases||[])].some(n=>n&&a.promptText.toLowerCase().includes(n.toLowerCase())))).filter(g=>g.length)
    const total=blind.flat().length
    if(!total||names.length<2)issue='需要已配置的竞品和未点名对比品牌的有效回答。'
    title=total+' 条非点名回答中，'+brand+' 与 '+names[1]+' 各出现了几次？'
    headers=['平台','回答数',...names]
    values=blind.map(g=>[g[0].platform,g.length,...names.map(n=>count(g,a=>a.answerMarkdown.toLowerCase().includes(n.toLowerCase())))])
    method='排除问题中含表列品牌名称或本品牌别名的样本。按回答原文包含表列名称的条数计，不区分英文大小写；同条可命中多个品牌。名称出现不代表正确识别或推荐。'
  }else{
    title=brand+' 的 '+rows.length+' 条 AI 回答复盘：'+(mixed?mixed+' 条出现品牌混淆，问题出在哪？':named+' 条正确提及，哪些平台表现更好？')
    headers=['平台','有效回答','正确提及','疑似混淆','品牌引用标记']
    values=groups.map(g=>[g[0].platform,g.length,count(g,a=>a.mentioned&&!a.misidentified),count(g,a=>a.misidentified),count(g,a=>a.citedBrand)])
    method='样本未排除点名提问。正确提及排除了疑似混淆；各项按回答计数，不能相加。'
  }
  const table=[headers,headers.map(()=> '---'),...values].map(row=>'| '+row.map(cell).join(' | ')+' |').join('\n')
  return {mode,title,table,method,issue}
}

export function finalCopy(raw,plan){
  if(plan.issue)throw new Error(plan.issue)
  const draft=raw.replace(/^# +[^\n]+/m,'').trim()
  if(!draft.includes('[数据表]')||/统一验证方式|对比条件\s*\||值得列入候选|索取.*条款|无法确认时|没有这类材料|这只是验收任务示例/.test(draft))
    throw new Error('稿件缺少对照数据或退化为采购清单，未覆盖原稿')
  return '# '+plan.title+'\n\n'+draft.replace('[数据表]',()=> '\n\n'+plan.table+'\n\n'+plan.method+'\n\n')
}
