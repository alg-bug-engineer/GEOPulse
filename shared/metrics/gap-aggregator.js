import { heuristicEvaluateAnswer } from './four-dim-scorer.js';
/**
 * 差距与来源渠道聚合分析引擎
 * 从本地存储的 conversations + citations 真实聚合计算：
 * - 来源渠道分布与覆盖短板
 * - 内容形态占比
 * - 高权重竞品引用页面清单（信源缺口）
 * - 实体认知标签与竞品感知矩阵
 * - 平台内部检索改写词承接分析
 */

const CHANNEL_FORMAT_HINTS = {
  抖音: '短视频口播/实拍',
  今日头条: '实测图文对比',
  知乎: '选购问答/长文',
  小红书: '用户实测笔记',
  CSDN: '技术拆解文章',
  微信公众号: '深度图文',
  什么值得买: '评测攻略',
  品牌官网: '产品参数页',
  海外网站: '海外软件目录',
  其他: '综合网页'
};

const FORMAT_EXAMPLES = {
  短视频实拍与口播: '抖音 / 视频号 / YouTube（实拍与口播）',
  实测对比与选购图文: '今日头条 / 小红书 / 公众号 / 什么值得买',
  社区问答与售后讨论: '知乎 / CSDN / 社区问答与售后帖',
  品牌官网与参数文档: '官网产品页、参数对照表与资质 FAQ'
};

export function aggregateSourceChannels(conversations = [], citations = [], platformFilter = 'ALL') {
  const cited = citations.filter(
    (c) => c.citeType === 'cited' && (platformFilter === 'ALL' || c.platform === platformFilter)
  );
  const totalCited = cited.length || 1;
  const brandTotal = cited.filter((c) => c.mentionsBrand).length;

  const byChannel = new Map();
  for (const c of cited) {
    const ch = c.channelCategory || '其他';
    if (!byChannel.has(ch)) {
      byChannel.set(ch, { channel: ch, total: 0, brand: 0, domains: new Set() });
    }
    const row = byChannel.get(ch);
    row.total += 1;
    if (c.mentionsBrand) row.brand += 1;
    if (c.domain) row.domains.add(c.domain);
  }

  const rows = [...byChannel.values()].map((r) => {
    const totalShare = Math.round((r.total / totalCited) * 100);
    const brandShare = brandTotal > 0 ? Math.round((r.brand / r.total) * 100) : 0;
    const gapLevel = !r.brand ? '未命中' : '有品牌线索';
    const note = `正文引用 ${r.total}/${cited.length} · 品牌命中 ${r.brand}/${r.total}`;
    const domStr = [...r.domains].slice(0, 2).join('/');
    return {
      channel: domStr ? `${r.channel} (${domStr})` : r.channel,
      rawChannel: r.channel,
      formatHint: CHANNEL_FORMAT_HINTS[r.channel] || '综合内容',
      totalShare,
      brandShare,
      gapLevel,
      note
    };
  });

  rows.sort((a, b) => b.totalShare - a.totalShare);
  return rows;
}

export function aggregateFormatStats(citations = []) {
  const cited = citations.filter((c) => c.citeType === 'cited');
  const total = cited.length || 1;
  const brandCited = cited.filter((c) => c.mentionsBrand);
  const brandTotal = brandCited.length || 1;

  const formats = ['短视频实拍与口播', '实测对比与选购图文', '社区问答与售后讨论', '品牌官网与参数文档'];
  if (cited.some(c => c.contentFormat === '抖音类型未确认')) formats.push('抖音类型未确认');
  return formats.map((fmt) => {
    const aiCount = cited.filter((c) => c.contentFormat === fmt).length;
    const myCount = brandCited.filter((c) => c.contentFormat === fmt).length;
    const aiShare = cited.length ? Math.round((aiCount / total) * 100) : 0;
    const myShare = brandCited.length ? Math.round((myCount / brandTotal) * 100) : 0;

    let status = '基本匹配';
    let insight = '当前内容形态占比与 AI 采信偏好基本匹配';
    if (!aiCount) {
      status = '暂无样本';
      insight = '未观察到直接引用，不能据此判断平台没有使用该类来源';
    } else if (aiShare > 0 && myShare === 0) {
      status = '覆盖空白';
      insight = `AI 引用占比 ${aiShare}%，当前样本未发现品牌命中`;
    } else if (aiShare - myShare >= 15) {
      status = '覆盖不足';
      insight = '带清晰参数对照与真实结论的内容更容易进入正文引用';
    } else if (fmt === '品牌官网与参数文档' && myShare >= 40) {
      status = '渠道单一';
      insight = '仅依赖官网难以建立第三方可信度，需与外部社区内容协同';
    }

    return {
      format: fmt,
      examples: FORMAT_EXAMPLES[fmt] || '',
      aiShare,
      myShare,
      status,
      insight
    };
  });
}

export function aggregateCitationGaps(conversations = [], citations = [], project = {}) {
  const convMap = new Map(conversations.map((c) => [c.id, c]));
  const grouped = new Map();

  for (const cite of citations) {
    if (cite.citeType !== 'cited' || cite.mentionsBrand) continue;
    const conv = convMap.get(cite.conversationId);
    if (!conv || (conv.recommended && !conv.misidentified)) continue;

    if (!grouped.has(cite.url)) {
      grouped.set(cite.url, {
        domain: cite.domain,
        title: cite.title || cite.url,
        url: cite.url,
        platforms: new Set([cite.platform]),
        competitorsPresent: new Set(conv.competitorsFound || []),
        brandStatus: conv.misidentified ? '品牌混淆' : '待核实',
        gapType: conv.misidentified
          ? '需主体消歧'
          : cite.contentFormat === '短视频实拍与口播'
          ? '核对视频内容'
          : '核对引用内容'
      });
    } else {
      const g = grouped.get(cite.url);
      g.platforms.add(cite.platform);
      for (const comp of conv.competitorsFound || []) g.competitorsPresent.add(comp);
    }
  }

  return [...grouped.values()].map((g) => ({
    domain: g.domain,
    title: g.title,
    url: g.url,
    platforms: [...g.platforms],
    competitorsPresent: [...g.competitorsPresent].slice(0, 3),
    brandStatus: g.brandStatus,
    gapType: g.gapType
  }));
}

export function aggregateEntityMatrix(conversations = [], citationsOrProject = [], maybeProject = {}) {
  const citations = Array.isArray(citationsOrProject) ? citationsOrProject : [];
  const project = Array.isArray(citationsOrProject) ? maybeProject : citationsOrProject || {};

  const valid = conversations.filter((c) => !c.status || c.status === 'success');
  const pos = new Set();
  const neg = new Set();
  for (const conv of valid) {
    for (const t of conv.entityTags?.positive || []) pos.add(t);
    for (const t of conv.entityTags?.negative || []) neg.add(t);
  }

  const comps = project?.competitors || [];


  const total = valid.length;
  const pct = (count) => (total ? `${Math.round((count / total) * 100)}%` : '—');

  const brandMention = valid.filter((c) => c.mentioned && !c.misidentified).length;
  const brandRec = valid.filter((c) => c.recommended && !c.misidentified).length;
  const brandCites = citations.filter((ct) => ct.citeType === 'cited' && ct.mentionsBrand).length;

  const compStats = (compName) => {
    if (!compName || !total) return { mention: '—', lead: '—', cites: '—' };
    const low = compName.toLowerCase();
    const mentionedList = valid.filter((c) =>
      (c.competitorsFound || []).some((x) => String(x).toLowerCase() === low)
    );
    const leadCount = mentionedList.filter((c) => heuristicEvaluateAnswer(c.answerMarkdown, {name: compName}).recommended).length;
    const citeCount = citations.filter(
      (ct) =>
        ct.citeType === 'cited' &&
        (ct.mentionsComp || []).some((x) => String(x).toLowerCase() === low)
    ).length;
    return {
      mention: pct(mentionedList.length),
      lead: pct(leadCount),
      cites: `${citeCount} 条`
    };
  };

  const rivals = comps.map(compStats);
  const misCount = valid.filter((c) => c.misidentified).length;

  return {
    positive: [...pos].slice(0, 10),
    negative: [...neg].slice(0, 10),
    table: [
      ['提及率（含点名）', total ? pct(brandMention) : '—', ...rivals.map(r => r.mention)],
      ['核心推荐 / 领先占比', total ? pct(brandRec) : '—', ...rivals.map(r => r.lead)],
      ['信源引用次数', total ? `${brandCites} 条` : '—', ...rivals.map(r => r.cites)],
      [
        '实体识别准确度',
        total ? (misCount > 0 ? `出现 ${misCount} 处混淆` : '识别清晰') : '—',
        ...comps.map(() => '未评估')
      ]
    ],
    competitors: comps
  };
}

export function aggregateFanoutGaps(conversations = [], citations = []) {
  const rows = [];
  for (const conv of conversations) {
    const queries = Array.isArray(conv.fanoutQueries) ? conv.fanoutQueries : [];
    const convCites = citations.filter((c) => c.conversationId === conv.id);
    const recalledBrand = convCites.some(c => c.mentionsBrand);
    const citedBrand = convCites.some(c => c.mentionsBrand && c.citeType === 'cited');
    const cited = convCites.filter(c => c.citeType === 'cited').length;
    const gap = conv.misidentified ? '实体混淆' : citedBrand ? '正文引用命中' :
      recalledBrand ? '仅检索命中' : conv.mentioned ? '仅回答提及' :
      convCites.length ? '未见品牌线索' : '缺少信源明细';
    for (const q of new Set(queries.filter(q=>typeof q === 'string').map(q=>q.trim()).filter(Boolean))) {
      rows.push({
        conversationId:conv.id, batchId:conv.batchId, stage:conv.stage,
        platform:conv.platform, userPrompt:conv.promptText, internalQuery:q,
        recalledBrand, citedBrand, mentioned:conv.mentioned, cited,
        retrieved:convCites.length-cited, gap
      });
    }
  }
  return rows;
}
