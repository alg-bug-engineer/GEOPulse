import {publication} from '../../../../shared/metrics/draft-sources.js'
import { diagnosis } from './diagnosis'
import { dialog } from 'electron'
import fs from 'fs'
import type { VaultDatabase } from '../db/database'
import type { ExportHtmlOptions } from '../../shared-types'

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function buildInlineTrendSvg(labels: string[], brandSeries: number[], compSeries: number[]): string {
  if (labels.length < 2 || !brandSeries.every(Number.isFinite)) return ''
  const w = 680
  const h = 180
  const padL = 36
  const padR = 20
  const padT = 18
  const padB = 26
  const plotW = w - padL - padR
  const plotH = h - padT - padB
  const xAt = (i: number) => padL + (i / (labels.length - 1)) * plotW
  const yAt = (v: number) => padT + plotH - (Math.max(0, Math.min(100, v)) / 100) * plotH
  const pts = (arr: number[]) => arr.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ')

  const grid = [0, 25, 50, 75, 100]
    .map((v) => {
      const y = yAt(v).toFixed(1)
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#e4e4e7" stroke-dasharray="2 3"/><text x="${padL - 6}" y="${Number(y) + 3}" text-anchor="end" font-size="10" fill="#71717a">${v}%</text>`
    })
    .join('')
  const xLabels = labels
    .map(
      (lb, i) =>
        `<text x="${xAt(i).toFixed(1)}" y="${h - 6}" text-anchor="middle" font-size="10.5" fill="#71717a">${esc(lb)}</text>`
    )
    .join('')
  const bDots = brandSeries
    .map((v, i) => `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(v).toFixed(1)}" r="3.5" fill="#0969da"/>`)
    .join('')
  const cDots = compSeries
    .map((v, i) => `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(v).toFixed(1)}" r="3" fill="#a1a1aa"/>`)
    .join('')

  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:680px;height:180px;display:block;margin:10px 0;">
    ${grid}${xLabels}
    <polyline fill="none" stroke="#a1a1aa" stroke-width="1.8" stroke-dasharray="4 3" points="${pts(compSeries)}"/>
    <polyline fill="none" stroke="#0969da" stroke-width="2.4" points="${pts(brandSeries)}"/>
    ${cDots}${bDots}
  </svg>`
}

export class ReportExporter {
  private readonly db: VaultDatabase

  constructor(db: VaultDatabase) {
    this.db = db
  }

  async generateWhiteLabelHtml(opts: ExportHtmlOptions): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> {
    const project = this.db.getProject(opts.projectId)
    if (!project) throw new Error('未找到项目')

    const cycle = opts.research && this.db.listBatches(project.id).find(b=>b.id===opts.batchId)
    const defaultFilename = `${project.name.replace(/[\\/:*?"<>|]/g,'_')}_AI搜索诊断报告_${cycle?'第'+cycle.cycleNumber+'轮_':''}${new Date().toLocaleDateString('sv-SE')}.html`
    const saveRes = await dialog.showSaveDialog({
      title: '导出单文件离线诊断报告',
      defaultPath: defaultFilename,
      filters: [{ name: 'HTML 离线报告', extensions: ['html'] }]
    })
    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: false, canceled: true }
    }

    if (opts.research) {
      fs.writeFileSync(saveRes.filePath, diagnosis(this.db,opts), {encoding:'utf8',mode:0o600})
      return {ok:true,filePath:saveRes.filePath}
    }
    const overview = this.db.getOverview(project.id, opts.batchId)
    const sourceGaps = this.db.getSourceGaps(project.id, 'ALL', opts.batchId)
    const workItems = this.db.listWorkItems(project.id).filter(w => !opts.batchId || w.batchId === opts.batchId)
    const convs = this.db.queryConversations({ projectId: project.id, batchId: opts.batchId })
      .filter((c) => c.status === 'success')
    const html = this.buildSingleFileHtml({
      opts,
      projectName: project.name,
      roleBadge: project.roleBadge,
      topCompetitor: project.topCompetitor,
      overview,
      sourceGaps,
      workItems,
      convs
    })

    fs.writeFileSync(saveRes.filePath, html, {encoding:'utf8',mode:0o600})
    return { ok: true, filePath: saveRes.filePath }
  }

  async exportCsv(projectId: string): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> {
    const project = this.db.getProject(projectId)
    if (!project) throw new Error('未找到项目')

    const convs = this.db.queryConversations({ projectId })
    const saveRes = await dialog.showSaveDialog({
      title: '导出问答记录 CSV',
      defaultPath: `${project.name}_问答记录_${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV 文件', extensions: ['csv'] }]
    })
    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: false, canceled: true }
    }

    const csvCell = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`
    const header = [
      'ID',
      '状态',
      '错误码',
      '平台',
      '阶段',
      '测试问题',
      '提及（含点名）',
      '实际推荐',
      '推荐位次',
      '品牌误判',
      '引用品牌信源',
      '失分归因',
      '会话链接',
      '采集时间',
      '批次 ID',
      '题位',
      '判读来源',
      '证据版本',
      '复核状态',
      '判读说明',
      '点名本品牌',
      '点名竞品',
      '官网正文引用',
      '官网检索命中',
      '指标版本'
    ]
    const rows = convs.map((c) =>
      [
        c.id,
        c.status,
        c.errorCode || '',
        c.platform,
        c.stage,
        c.promptText,
        c.mentioned && !c.misidentified ? '是' : '否',
        c.recommended ? '是' : '否',
        c.recommended && c.recommendRank > 0 ? c.recommendRank : '',
        c.misidentified ? '是' : '否',
        c.citedBrand ? '是' : '否',
        c.lossReason,
        c.conversationUrl,
        c.capturedAt,
        c.batchId,
        c.taskSlot===undefined ? '旧口径' : c.taskSlot+1,
        c.assessmentSource,
        c.evidenceRevision,
        c.humanAudited ? '已人工复核' : c.needsReview ? '待复核' : '未复核',
        c.fallbackReason,
        c.namedPrompt ? '是' : '否',
        c.competitorPrompt ? '是' : '否',
        c.officialCitation ? '是' : '否',
        c.retrievedOfficial ? '是' : '否',
        'monitoring-v1'
      ]
        .map(csvCell)
        .join(',')
    )

    const bom = '\uFEFF'
    fs.writeFileSync(saveRes.filePath, bom + [header.map(csvCell).join(','), ...rows].join('\n'), 'utf8')
    return { ok: true, filePath: saveRes.filePath }
  }

  private buildSingleFileHtml(data: {
    opts: ExportHtmlOptions
    projectName: string
    roleBadge: string
    topCompetitor: string
    overview: ReturnType<VaultDatabase['getOverview']>
    sourceGaps: ReturnType<VaultDatabase['getSourceGaps']>
    workItems: ReturnType<VaultDatabase['listWorkItems']>
    convs: ReturnType<VaultDatabase['queryConversations']>
  }): string {
    const { opts, projectName, roleBadge, topCompetitor, overview, sourceGaps, workItems, convs } = data
    const m = overview.metrics
    const counts = m.monitoring
    const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false })
    const trendSvg = buildInlineTrendSvg(
      overview.trends.labels,
      overview.trends.recommend.brand,
      overview.trends.recommend.comp
    )
    const platforms = [...new Set(convs.map((c) => c.platform))]

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(opts.title)} — ${esc(projectName)}</title>
<style>
  :root { --bg: #f4f4f5; --card: #ffffff; --border: #e4e4e7; --text: #18181b; --muted: #71717a; --accent: #0969da; --green: #059669; --amber: #d97706; --rose: #e11d48; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Inter", sans-serif; background: var(--bg); color: var(--text); line-height: 1.55; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 32px 20px 60px; }
  .header { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 24px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 5px; background: #f4f4f5; font-size: 12px; color: var(--muted); }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 18px; margin-bottom: 16px; }
  .kpi-num { font-size: 28px; font-weight: 700; font-variant-numeric: tabular-nums; margin: 6px 0; }
  h1 { margin: 0 0 6px; font-size: 20px; }
  h2 { margin: 0 0 12px; font-size: 15px; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12px; }
  .tag { display: inline-block; padding: 2px 7px; border-radius: 4px; font-size: 11px; font-weight: 600; }
  .tag-green { background: #ecfdf5; color: #065f46; }
  .tag-amber { background: #fffbeb; color: #92400e; }
  .tag-rose { background: #fff1f2; color: #9f1239; }
  .tag-zinc { background: #f4f4f5; color: #52525b; }
  pre { white-space: pre-wrap; font-family: inherit; background: #fafafa; border: 1px solid var(--border); border-radius: 6px; padding: 12px; font-size: 12.5px; margin: 8px 0 0; }
  .filters { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
  .filters select, .filters input { border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 12.5px; background: #fff; }
  .footer { text-align: center; font-size: 12px; color: var(--muted); margin-top: 28px; }
  a { color: var(--accent); text-decoration: none; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div>
      <div class="badge">${esc(roleBadge || '品牌 AI 搜索监测')} · 离线交互式诊断报告</div>
      <h1 style="margin-top:8px;">${esc(opts.title)}</h1>
      <div style="font-size:13px; color:var(--muted);">监测品牌：<strong>${esc(projectName)}</strong> · 参照竞品：${esc(topCompetitor || '未配置')} · 有效样本：${m.total} 题</div>
    </div>
    <div style="text-align:right; font-size:12px; color:var(--muted);">
      <div><strong>${esc(opts.orgName || projectName)}</strong></div>
      <div>生成时间：${esc(generatedAt)}</div>
    </div>
  </div>

  ${
    opts.includeOverview
      ? `<div class="card"><h2>一、核心表现与多周期趋势</h2><p style="margin:0 0 14px; font-size:13.5px;">${esc(overview.latestSummary)}</p><p>${esc(overview.headlineSummary)}</p>
         <p>${counts.metricVersion} · 有效回答 ${counts.ambiguous ? counts.total + ' 条，旧题位待核对' : counts.total + '/' + counts.planned} · 完全未点名时提及 ${counts.neutralMentions}/${counts.neutral} · 官网直接引用 ${counts.official}/${counts.total} · 待复核 ${counts.pending} 条</p>
         <p>按已复核回答计算，人工确认推荐 ${counts.confirmedRecommendationRate}，人工确认错认 ${counts.confirmedConfusionRate}。超时 ${counts.timeouts} 条，进度句 ${counts.progress} 条，登录阻断 ${counts.blocked} 条，提交待确认 ${counts.uncertain} 条，未执行 ${counts.unexecuted} 条。</p>
         <div class="kpis">
           <div class="card" style="margin:0;"><div style="font-size:12px;color:var(--muted);">未点名提及率</div><div class="kpi-num">${esc(m.mentionRate)}</div><div style="font-size:12px;color:var(--muted);">${counts.natural}/${counts.blind} 题 · 竞品 ${esc(overview.topCompetitorStats.mention)}</div></div>
           <div class="card" style="margin:0;"><div style="font-size:12px;color:var(--muted);">未点名推荐率</div><div class="kpi-num" style="color:var(--accent);">${esc(m.recommendRate)}</div><div style="font-size:12px;color:var(--muted);">${counts.recommended}/${counts.blind} 题 · 竞品 ${esc(overview.topCompetitorStats.recommend)}</div></div>
           <div class="card" style="margin:0;"><div style="font-size:12px;color:var(--muted);">点名后错认率</div><div class="kpi-num" style="color:${m.misidCount ? 'var(--rose)' : 'var(--green)'};">${esc(m.misidRate)}</div><div style="font-size:12px;color:var(--muted);">${counts.confused}/${counts.named} 题出现混淆</div></div>
           <div class="card" style="margin:0;"><div style="font-size:12px;color:var(--muted);">品牌信源引用率</div><div class="kpi-num">${esc(m.citeRate)}</div><div style="font-size:12px;color:var(--muted);">${m.citedCount}/${m.total} 题 · 竞品 ${esc(overview.topCompetitorStats.cite)}</div></div>
         </div>
         ${
           trendSvg
             ? `<div style="margin-top:12px;"><div style="font-size:12.5px;font-weight:600;">未点名推荐率多轮变化趋势（蓝线：本品牌 ｜ 灰虚线：头号竞品）</div>${trendSvg}</div>`
             : ''
         }</div>`
      : ''
  }

  ${
    opts.includeDiagnosis
      ? `<div class="card"><h2>二、引用来源渠道、内容形态与信源缺口</h2>
         <table><thead><tr><th>来源渠道</th><th>偏好形态</th><th>AI 引用占比</th><th>我方覆盖</th><th>状态与说明</th></tr></thead>
         <tbody>${sourceGaps.channels
           .map(
             (c) =>
               `<tr><td><strong>${esc(c.channel)}</strong></td><td>${esc(c.formatHint)}</td><td>${c.totalShare}%</td><td>${c.brandShare}%</td><td><span class="tag ${
                 c.gapLevel === '覆盖空白' ? 'tag-rose' : c.gapLevel === '优势渠道' ? 'tag-green' : 'tag-amber'
               }">${esc(c.gapLevel)}</span> ${esc(c.note)}</td></tr>`
           )
           .join('') || '<tr><td colspan="5" style="color:var(--muted);">暂无外部引用来源数据</td></tr>'}</tbody></table>
         <h3 style="font-size:13.5px;margin:18px 0 8px;">内容形态占比</h3>
         <table><thead><tr><th>内容形态</th><th>AI 引用占比</th><th>我方占比</th><th>状态</th></tr></thead>
         <tbody>${sourceGaps.formats
           .map((f) => `<tr><td><strong>${esc(f.format)}</strong></td><td>${f.aiShare}%</td><td>${f.myShare}%</td><td>${esc(f.status)}</td></tr>`)
           .join('')}</tbody></table>
         ${
           sourceGaps.citationGaps.length
             ? `<h3 style="font-size:13.5px;margin:18px 0 8px;">待核实引用（${sourceGaps.citationGaps.length} 条）</h3>
                <table><thead><tr><th>页面标题与域名</th><th>采信平台</th><th>缺口类型</th></tr></thead>
                <tbody>${sourceGaps.citationGaps
                  .map(
                    (g) =>
                      `<tr><td><a href="${esc(g.url)}" target="_blank">${esc(g.title)}</a><br/><span style="font-size:11px;color:var(--muted);">${esc(g.domain)}</span></td><td>${esc(g.platforms.join('、'))}</td><td>${esc(g.gapType)}</td></tr>`
                  )
                  .join('')}</tbody></table>`
             : ''
         }</div>`
      : ''
  }

  ${
    opts.includeStudio
      ? `<div class="card"><h2>三、优先级优化建议与参考初稿</h2>
         ${
           workItems.length
             ? workItems
                 .map(
                   (w) => `<div style="margin-bottom:18px; padding-bottom:14px; border-bottom:1px solid var(--border);">
               <div><span class="tag tag-rose">${esc(w.priority)} · ${esc(w.tag)}</span> <strong style="font-size:14px; margin-left:6px;">${esc(w.title)}</strong></div>
               <div style="font-size:12.5px; color:var(--muted); margin:6px 0;">诊断依据：${esc(w.why)} ｜ 建议渠道：${esc(w.targetChannels)}</div>
               ${w.draftArticle ? `<pre>${esc(publication(w.draftArticle).text)}</pre>` : ''}
             </div>`
                 )
                 .join('')
             : '<div style="color:var(--muted);font-size:13px;">当前项目暂无已沉淀的优化建议条目</div>'
         }</div>`
      : ''
  }

  ${
    opts.includeVault
      ? `<div class="card"><h2>四、全平台问答原文与会话依据（${convs.length} 条）</h2>
         <div class="filters">
           <input id="flt-kw" type="text" placeholder="筛选问题或回答关键词..." style="flex:1;min-width:180px;" />
           <select id="flt-plat"><option value="ALL">全部平台</option>${platforms
             .map((p) => `<option value="${esc(p)}">${esc(p)}</option>`)
             .join('')}</select>
           <select id="flt-st">
             <option value="ALL">全部状态</option>
             <option value="recommended">已推荐</option>
             <option value="mentioned">仅提及</option>
             <option value="misidentified">品牌误判</option>
             <option value="missed">未提及</option>
           </select>
         </div>
         <table id="conv-tbl"><thead><tr><th style="width:90px;">平台/阶段</th><th>提问与回答摘要</th><th style="width:110px;">判读状态</th></tr></thead>
         <tbody>${convs
           .map((c) => {
             const stKey = c.misidentified
               ? 'misidentified'
               : c.recommended
               ? 'recommended'
               : c.mentioned
               ? 'mentioned'
               : 'missed'
             const tag = c.misidentified
               ? '<span class="tag tag-rose">品牌误判</span>'
               : c.recommended
               ? `<span class="tag tag-green">已推荐${c.recommendRank ? ' #'+c.recommendRank : ''}</span>`
               : c.mentioned
               ? '<span class="tag tag-amber">仅提及</span>'
               : '<span class="tag tag-zinc">未提及</span>'
             return `<tr data-plat="${esc(c.platform)}" data-st="${stKey}"><td><strong>${esc(c.platform)}</strong><br/><span style="font-size:11px;color:var(--muted);">${esc(c.stage)}</span></td><td><div><strong>${esc(c.promptText)}</strong></div><div style="font-size:12px;color:var(--muted);margin-top:4px;">${esc(c.answerMarkdown.slice(0, 360))}${c.answerMarkdown.length > 360 ? '…' : ''}</div><div style="font-size:11px;margin-top:4px;"><a href="${esc(c.conversationUrl)}" target="_blank">${esc(c.conversationUrl)}</a></div></td><td>${tag}<br/>${c.humanAudited ? '人工复核' : c.needsReview ? '待复核' : c.assessmentSource==='model' ? '模型判读' : c.assessmentSource==='legacy' ? '历史判读' : '本地规则'}</td></tr>`
           })
           .join('')}</tbody></table></div>`
      : ''
  }

  <div class="footer">
    ${esc(opts.orgName || projectName)}${opts.hideWatermark ? '' : ' · Generated by BrandCiteLab Desktop'}
  </div>
</div>
<script>
(function(){
  var kw=document.getElementById('flt-kw'), pl=document.getElementById('flt-plat'), st=document.getElementById('flt-st'), tb=document.getElementById('conv-tbl');
  if(!tb) return;
  function apply(){
    var k=(kw.value||'').trim().toLowerCase(), p=pl.value, s=st.value;
    var rows=tb.querySelectorAll('tbody tr');
    for(var i=0;i<rows.length;i++){
      var r=rows[i], ok=true;
      if(p!=='ALL'&&r.getAttribute('data-plat')!==p) ok=false;
      if(s!=='ALL'&&r.getAttribute('data-st')!==s) ok=false;
      if(k&&r.innerText.toLowerCase().indexOf(k)===-1) ok=false;
      r.style.display=ok?'':'none';
    }
  }
  kw.oninput=apply; pl.onchange=apply; st.onchange=apply;
})();
</script>
</body>
</html>`
  }
}
