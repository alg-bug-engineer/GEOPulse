import { dialog } from 'electron'
import fs from 'fs'
import type { VaultDatabase } from '../db/database'
import type { LicenseManager } from '../license/license-manager'
import type { ExportHtmlOptions } from '../../shared-types'

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export class ReportExporter {
  private readonly db: VaultDatabase
  private readonly licenseManager: LicenseManager

  constructor(db: VaultDatabase, licenseManager: LicenseManager) {
    this.db = db
    this.licenseManager = licenseManager
  }

  async generateWhiteLabelHtml(opts: ExportHtmlOptions): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> {
    if (!this.licenseManager.isExecutionAllowed()) {
      throw new Error('当前授权校验未通过，无法导出离线白标报告')
    }

    const project = this.db.getProject(opts.projectId)
    if (!project) throw new Error('未找到项目')

    const license = this.licenseManager.getStatus()
    const canHideWatermark = license.whiteLabel && opts.hideWatermark

    const overview = this.db.getOverview(project.id)
    const sourceGaps = this.db.getSourceGaps(project.id, 'ALL')
    const workItems = this.db.listWorkItems(project.id)
    const convs = this.db.queryConversations({ projectId: project.id })

    const defaultFilename = `${project.name}_AI搜索诊断报告_${new Date().toISOString().slice(0, 10)}.html`
    const saveRes = await dialog.showSaveDialog({
      title: '导出单文件离线诊断报告',
      defaultPath: defaultFilename,
      filters: [{ name: 'HTML 离线报告', extensions: ['html'] }]
    })
    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: false, canceled: true }
    }

    const html = this.buildSingleFileHtml({
      opts,
      canHideWatermark,
      projectName: project.name,
      roleBadge: project.roleBadge,
      topCompetitor: project.topCompetitor,
      overview,
      sourceGaps,
      workItems,
      convs
    })

    fs.writeFileSync(saveRes.filePath, html, 'utf8')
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
    const header = ['ID', '平台', '阶段', '测试问题', '自然提及', '实际推荐', '推荐位次', '品牌误判', '引用品牌信源', '失分归因', '会话链接', '采集时间']
    const rows = convs.map((c) =>
      [
        c.id,
        c.platform,
        c.stage,
        c.promptText,
        c.mentioned ? '是' : '否',
        c.recommended ? '是' : '否',
        c.recommendRank || 0,
        c.misidentified ? '是' : '否',
        c.citedBrand ? '是' : '否',
        c.lossReason,
        c.conversationUrl,
        c.capturedAt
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
    canHideWatermark: boolean
    projectName: string
    roleBadge: string
    topCompetitor: string
    overview: ReturnType<VaultDatabase['getOverview']>
    sourceGaps: ReturnType<VaultDatabase['getSourceGaps']>
    workItems: ReturnType<VaultDatabase['listWorkItems']>
    convs: ReturnType<VaultDatabase['queryConversations']>
  }): string {
    const { opts, canHideWatermark, projectName, roleBadge, topCompetitor, overview, sourceGaps, workItems, convs } = data
    const m = overview.metrics
    const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false })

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
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-bottom: 20px; }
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
  .footer { text-align: center; font-size: 12px; color: var(--muted); margin-top: 28px; }
  a { color: var(--accent); text-decoration: none; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div>
      <div class="badge">${esc(roleBadge)} · 离线交互式诊断报告</div>
      <h1 style="margin-top:8px;">${esc(opts.title)}</h1>
      <div style="font-size:13px; color:var(--muted);">监测品牌：<strong>${esc(projectName)}</strong> · 参照竞品：${esc(topCompetitor || '行业头部')} · 样本量：${m.total} 题</div>
    </div>
    <div style="text-align:right; font-size:12px; color:var(--muted);">
      <div><strong>${esc(opts.orgName || '品牌增长分析组')}</strong></div>
      <div>生成时间：${esc(generatedAt)}</div>
    </div>
  </div>

  ${
    opts.includeOverview
      ? `<div class="card"><h2>一、核心表现与诊断摘要</h2><p style="margin:0 0 14px; font-size:13.5px;">${esc(overview.headlineSummary)}</p>
         <div class="kpis">
           <div class="card" style="margin:0;"><div style="font-size:12px;color:var(--muted);">自然提及率</div><div class="kpi-num">${esc(m.mentionRate)}</div><div style="font-size:12px;color:var(--muted);">${m.mentionedCount}/${m.total} 题 · 竞品 ${esc(overview.topCompetitorStats.mention)}</div></div>
           <div class="card" style="margin:0;"><div style="font-size:12px;color:var(--muted);">实际推荐率</div><div class="kpi-num" style="color:var(--accent);">${esc(m.recommendRate)}</div><div style="font-size:12px;color:var(--muted);">${m.recommendedCount}/${m.total} 题 · 竞品 ${esc(overview.topCompetitorStats.recommend)}</div></div>
           <div class="card" style="margin:0;"><div style="font-size:12px;color:var(--muted);">品牌误判率</div><div class="kpi-num" style="color:${m.misidCount ? 'var(--rose)' : 'var(--green)'};">${esc(m.misidRate)}</div><div style="font-size:12px;color:var(--muted);">${m.misidCount} 题出现混淆</div></div>
           <div class="card" style="margin:0;"><div style="font-size:12px;color:var(--muted);">品牌信源引用率</div><div class="kpi-num">${esc(m.citeRate)}</div><div style="font-size:12px;color:var(--muted);">${m.citedCount}/${m.total} 题 · 竞品 ${esc(overview.topCompetitorStats.cite)}</div></div>
         </div></div>`
      : ''
  }

  ${
    opts.includeDiagnosis
      ? `<div class="card"><h2>二、引用来源渠道分布与覆盖短板</h2>
         <table><thead><tr><th>来源渠道</th><th>偏好形态</th><th>AI 引用占比</th><th>我方覆盖</th><th>状态与说明</th></tr></thead>
         <tbody>${sourceGaps.channels
           .map(
             (c) =>
               `<tr><td><strong>${esc(c.channel)}</strong></td><td>${esc(c.formatHint)}</td><td>${c.totalShare}%</td><td>${c.brandShare}%</td><td><span class="tag ${
                 c.gapLevel === '覆盖空白' ? 'tag-rose' : c.gapLevel === '优势渠道' ? 'tag-green' : 'tag-amber'
               }">${esc(c.gapLevel)}</span> ${esc(c.note)}</td></tr>`
           )
           .join('')}</tbody></table></div>`
      : ''
  }

  ${
    opts.includeStudio
      ? `<div class="card"><h2>三、优先级优化建议与参考初稿</h2>
         ${workItems
           .map(
             (w) => `<div style="margin-bottom:18px; padding-bottom:14px; border-bottom:1px solid var(--border);">
               <div><span class="tag tag-rose">${esc(w.priority)} · ${esc(w.tag)}</span> <strong style="font-size:14px; margin-left:6px;">${esc(w.title)}</strong></div>
               <div style="font-size:12.5px; color:var(--muted); margin:6px 0;">诊断依据：${esc(w.why)} ｜ 建议渠道：${esc(w.targetChannels)}</div>
               ${w.draftArticle ? `<pre>${esc(w.draftArticle)}</pre>` : ''}
             </div>`
           )
           .join('')}</div>`
      : ''
  }

  ${
    opts.includeVault
      ? `<div class="card"><h2>四、全平台问答原文与会话依据（${convs.length} 条）</h2>
         <table><thead><tr><th style="width:90px;">平台/阶段</th><th>提问与回答摘要</th><th style="width:110px;">判读状态</th></tr></thead>
         <tbody>${convs
           .map((c) => {
             const tag = c.misidentified
               ? '<span class="tag tag-rose">品牌误判</span>'
               : c.recommended
               ? `<span class="tag tag-green">已推荐 #${c.recommendRank || 1}</span>`
               : c.mentioned
               ? '<span class="tag tag-amber">仅提及</span>'
               : '<span class="tag tag-zinc">未提及</span>'
             return `<tr><td><strong>${esc(c.platform)}</strong><br/><span style="font-size:11px;color:var(--muted);">${esc(c.stage)}</span></td><td><div><strong>${esc(c.promptText)}</strong></div><div style="font-size:12px;color:var(--muted);margin-top:4px;">${esc(c.answerMarkdown.slice(0, 320))}${c.answerMarkdown.length > 320 ? '…' : ''}</div><div style="font-size:11px;margin-top:4px;"><a href="${esc(c.conversationUrl)}" target="_blank">${esc(c.conversationUrl)}</a></div></td><td>${tag}</td></tr>`
           })
           .join('')}</tbody></table></div>`
      : ''
  }

  <div class="footer">
    ${esc(opts.orgName || '品牌 AI 搜索监测报告')}${canHideWatermark ? '' : ' · Generated by GEOPulse Desktop'}
  </div>
</div>
</body>
</html>`
  }
}
