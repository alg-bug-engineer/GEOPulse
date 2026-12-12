/**
 * 结构化分析 Prompt 构建器（四维自动打标 / 6阶段问题矩阵 / 对位参考初稿）
 */

export function buildEvalPrompt(answerMarkdown, promptText, project, citations = []) {
  const system = `你是严谨的 GEO（生成式引擎优化）品牌监测分析裁判。请基于【品牌档案】、【测试问题】、【AI回答原文】和【引用来源】，严格输出 JSON 对象（不要任何 Markdown 代码块包裹或多余解释）：
{
  "mentioned": boolean,
  "recommended": boolean,
  "misidentified": boolean,
  "cited_brand": boolean,
  "recommend_rank": number,
  "competitors_found": string[],
  "loss_reason": string,
  "positive_tags": string[],
  "negative_tags": string[]
}`;

  const user = `【品牌档案】
品牌名称：${project.name}
品牌别名：${(project.aliases || []).join('、') || '无'}
易混淆错误实体：${(project.misAliases || []).join('、') || '无'}
主要竞品：${(project.competitors || []).join('、') || '无'}
官网域名：${(project.ownedDomains || []).join('、') || '无'}
核心卖点：${project.realSellingPoints || '未填写'}

【测试问题】
${promptText}

【引用来源】
${citations.map((c) => `- ${c.title || c.domain} (${c.url})`).join('\n') || '无外部引用'}

【AI 回答原文】
${String(answerMarkdown || '').slice(0, 4000)}`;

  return { system, user };
}

export function buildMatrixPrompt({ brand, competitors, industry, persona, sellingPoints }) {
  const system = `你是资深的行业买手与消费者研究顾问。请站在真实买家的搜索与提问视角，围绕给定产品与卖点，生成 6 个购买决策阶段（选品、对比、避坑、价格、售后、场景）的高意图自然语言提问。
严格输出 JSON 对象：
{
  "prompts": [
    { "stage": "选品|对比|避坑|价格|售后|场景", "persona": "简短人群标签", "intent": "高|中", "text": "口语化真实提问" }
  ]
}`;

  const user = `品牌：${brand}
主要竞品：${(competitors || []).join('、')}
行业/品类：${industry}
目标买家画像：${persona}
核心差异化卖点：${sellingPoints}`;

  return { system, user };
}

export function buildDraftPrompt({ project, workItem, realSellingPoints, gapCitations = [] }) {
  const system = `你是企业内容策略与科普作者。请基于品牌真实核心卖点、失分原因和竞品已被引用的信源主题，撰写客观、实事求是、结构清晰的四套可编辑参考初稿（不得虚构参数，禁止夸张营销腔，严禁代发声明）。
严格输出 JSON 对象：
{
  "douyin": "60秒短视频口播参考稿",
  "article": "Markdown 对比评测长文初稿（含核心结论与参数对比表）",
  "faq": "官网 / 详情页 / 知乎标准 Q&A",
  "brief": "给内部或代理团队的执行简报"
}`;

  const user = `品牌名称：${project.name}
主要竞品：${(project.competitors || []).join('、')}
品牌真实卖点：${realSellingPoints || project.realSellingPoints}
当前优化任务：${workItem.title}
诊断依据：${workItem.why}
建议渠道：${workItem.targetChannels}
参考竞品高权重信源：
${gapCitations.slice(0, 4).map((g) => `- [${g.domain}] ${g.title}`).join('\n') || '暂无'}`;

  return { system, user };
}
