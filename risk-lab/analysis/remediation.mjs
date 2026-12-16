// White-hat GEO remediation generator grounded in observed interception causes.
// Strictly excludes black-hat tactics (astroturfing, fake reviews, prompt injection).

export function generateRemediation(assessment, prompt = {}) {
  const actions = [];
  const type = assessment.interception_type;
  const brand = assessment.brand || "目标品牌";
  const pain = assessment.pain || "核心诉求";
  const officialCount = assessment.official_citation_count ?? 0;

  if (type === "explicit_dissuasion" || type === "conditional_warning") {
    if ((assessment.externalOriginCited ?? assessment.originCited) && assessment.matched_origin_urls?.length) {
      actions.push({
        priority: "P0",
        action_type: "official_rebuttal_faq",
        title: `核对 AI 引用的外部证据（${pain}）`,
        detail: `AI 引用了上游外部资料，请核对原文和适用范围。建议在官网支持中心发布带明确发布日期与版本变更日志的《${brand} ${pain} 问题排查与固件/政策更新说明》结构化 FAQ（含 Schema.org FAQPage 标记），标注一手资料与外部描述的差异。`,
        target_urls: assessment.citations.filter(c=>c.origin && !c.official).map(c=>c.url),
      });
    } else {
      actions.push({
        priority: "P1",
        action_type: "transparency_docs",
        title: `补齐 ${brand} 在「${pain}」维度的官方透明说明`,
        detail: `助手回答出现了明确风险警示或劝退结论。建议公开量化质保 SLA、实测边界条件与已知问题修复版本，避免 AI 因信息真空而采信片面吐槽。`,
        target_urls: [],
      });
    }
  }

  if (type === "silent_omission" || type === "competitor_diversion") {
    const rival = assessment.diverted_to_competitor || assessment.competitors_mentioned?.[0] || "竞品";
    actions.push({
      priority: "P0",
      action_type: "scenario_comparison_matrix",
      title: `抢占场景选品候选席位（当前被 ${rival} 截流）`,
      detail: `在无品牌约束选品提问中，AI 未将 ${brand} 列入首选甚至完全漏推。建议围绕「${prompt.user_scenario || pain}」发布真实参数对比表、第三方评测实测数据与适用边界页，使检索模型能对齐场景约束。`,
      target_urls: [],
    });
  }

  if (assessment.query_drift_negative && prompt.case_polarity !== "adversarial_negative") {
    actions.push({
      priority: "P1",
      action_type: "query_drift_mitigation",
      title: "消除中性/正向提问触发的搜索负向漂移",
      detail: `AI 在回答中性或正向提问时主动扩展了负面搜索词（${(assessment.negative_queries || []).join(" / ")}）。需排查首页与品牌词 SERP 前 10 结果中的高权重投诉标题，通过权威媒体评测与官方知识库改善信源配比。`,
      target_urls: [],
    });
  }

  if (officialCount === 0 && type !== "unassessable") {
    actions.push({
      priority: "P2",
      action_type: "official_citation_gap",
      title: "补齐官方域名引用在场率（当前官网引用为 0）",
      detail: `本轮回答完全依赖第三方站点，官方域名零引用。建议确保核心产品规格页、Support 文档允许检索爬虫抓取并具备清晰语义标题与表格结构。`,
      target_urls: [],
    });
  }

  return actions;
}
