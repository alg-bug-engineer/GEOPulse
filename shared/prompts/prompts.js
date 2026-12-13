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
${citations.filter(c => c.citeType !== 'retrieved_only').map((c) => `- ${c.title || c.domain} (${c.url})`).join('\n') || '无外部引用'}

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
