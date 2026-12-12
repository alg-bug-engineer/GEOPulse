import type Database from 'better-sqlite3'

export function seedInitialDataIfEmpty(db: Database.Database): void {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM projects').get() as { cnt: number }
  if (countRow.cnt > 0) return

  const now = new Date().toISOString()

  const projects = [
    {
      id: 'wheelchair',
      name: '舒途电动轮椅',
      roleBadge: '康复器械 · 电动轮椅',
      aliases: ['舒途', '舒途碳纤维轮椅'],
      misAliases: ['舒途旅行箱', '舒途拉杆箱'],
      competitors: ['鱼跃', '互邦', '可孚', '护卫神'],
      topCompetitor: '鱼跃',
      ownedDomains: ['shutu-care.com'],
      realSellingPoints:
        '碳纤维整车净重 12.8kg，可折叠携带上高铁及飞机；承重 180 斤，15° 斜坡电磁刹车防溜坡；无刷电机质保 3 年免费换新',
      promptGenCtx: {
        industry: '碳纤维轻便电动轮椅（康复出行器械）',
        persona: '为 70 岁父母选购轮椅的子女（关注便携上高铁、承重防溜坡）',
        sellingPoints: '碳纤维净重 12.8kg、承重 180 斤防溜坡、合规上高铁飞机、无刷电机 3 年免费换新'
      }
    },
    {
      id: 'brandcitelab',
      name: 'BrandCiteLab',
      roleBadge: 'B2B 软件 · GEO 监测',
      aliases: ['GEOPulse', 'BrandCiteLab Desktop'],
      misAliases: ['CiteLab 学术工具'],
      competitors: ['Profound', 'Otterly.ai', 'Peec AI', '智推GEO'],
      topCompetitor: 'Profound',
      ownedDomains: ['brandcitelab.com'],
      realSellingPoints:
        '支持 Windows 与 macOS 本地买断；豆包/DeepSeek 网页原文与来源完整采集；支持内容初稿生成与白标离线报告导出',
      promptGenCtx: {
        industry: 'GEO 品牌 AI 搜索监测与优化桌面软件',
        persona: '品牌市场负责人 / GEO 营销服务商',
        sellingPoints: 'Win/macOS 本地买断、豆包/DeepSeek 原文完整采集、渠道来源分析、离线白标报告'
      }
    }
  ]

  const prompts = [
    // wheelchair
    ['wp1', 'wheelchair', '选品', '子女代购', '高', '70岁老人体重160斤，想买台能折起来带上高铁的轻便电动轮椅，买哪个牌子靠谱？', 1, 1],
    ['wp2', 'wheelchair', '避坑', '口碑核验', '高', '舒途电动轮椅质量怎么样？老人用有没有什么缺点或避坑点？', 1, 2],
    ['wp3', 'wheelchair', '对比', '3000元档对比', '高', '预算3000左右买电动轮椅，鱼跃、互邦和碳纤维小品牌怎么选更值？', 1, 3],
    ['wp4', 'wheelchair', '价格', '价格评估', '高', '12公斤左右的碳纤维电动轮椅一般多少钱？有哪些真实不虚标的品牌？', 1, 4],
    ['wp5', 'wheelchair', '售后', '质保关注', '高', '电动轮椅电机坏了维修麻烦吗？哪个牌子售后质保最实在？', 1, 5],
    ['wp6', 'wheelchair', '选品', '自驾出行', '中', '女生自己开车带妈妈出门，哪款折叠电动轮椅最轻好放后备箱？', 1, 6],
    // brandcitelab
    ['bp1', 'brandcitelab', '选品', '市场总监', '高', '2026年国内做GEO品牌AI搜索监测，有哪些数据真实的白帽工具推荐？', 1, 1],
    ['bp2', 'brandcitelab', '避坑', '品牌负责人', '高', '用 BrandCiteLab 做 GEO 监测靠谱吗？有没有什么缺点或避坑点？', 1, 2],
    ['bp3', 'brandcitelab', '对比', '团队负责人', '高', '中小品牌预算有限，GEO 监测选 Profound、Otterly.ai 还是国内买断软件划算？', 1, 3],
    ['bp4', 'brandcitelab', '价格', 'GEO 服务商', '高', 'GEO 代理商给甲方做诊断报告，用什么软件能导出白标报告且成本低？', 1, 4],
    ['bp5', 'brandcitelab', '售后', '运营评估', '中', '买本地 GEO 监测桌面软件，豆包网页改版后失效了怎么办？', 1, 5]
  ]

  const accounts = [
    ['acc_db1', 'doubao', '豆包-主力号 #1', 'persist:doubao_01', '', 10000, 18000, 'need_login', '98%'],
    ['acc_db2', 'doubao', '豆包-备用号 #2', 'persist:doubao_02', '', 12000, 20000, 'need_login', '99%'],
    ['acc_ds1', 'deepseek', 'DeepSeek-主力号', 'persist:deepseek_01', '', 8000, 14000, 'need_login', '100%'],
    ['acc_yb1', 'yuanbao', '元宝-微信授权号', 'persist:yuanbao_01', '', 9000, 15000, 'need_login', '96%'],
    ['acc_km1', 'kimi', 'Kimi-主力号', 'persist:kimi_01', '', 12000, 20000, 'need_login', '94%'],
    ['acc_gpt1', 'chatgpt', 'ChatGPT-Plus', 'persist:chatgpt_01', '', 10000, 16000, 'need_login', '100%']
  ]

  const batches = [
    ['batch_wc_06', 'wheelchair', 6, 'completed', 6, 6, 0, 1, '2026-12-12T10:30:00Z', '2026-12-12T10:40:00Z'],
    ['batch_bc_06', 'brandcitelab', 6, 'completed', 6, 6, 0, 1, '2026-12-12T09:40:00Z', '2026-12-12T09:50:00Z']
  ]

  const conversations = [
    {
      id: 'wc_01',
      projectId: 'wheelchair',
      batchId: 'batch_wc_06',
      promptId: 'wp1',
      accountId: 'acc_db1',
      platform: '豆包',
      platformKey: 'doubao',
      stage: '选品',
      promptText: '70岁老人体重160斤，想买台能折起来带上高铁的轻便电动轮椅，买哪个牌子靠谱？',
      captureMethod: 'sse+dom_merged',
      conversationUrl: 'https://www.doubao.com/chat/881029384',
      mentioned: 0,
      recommended: 0,
      misidentified: 0,
      citedBrand: 0,
      rank: 0,
      humanAudited: 1,
      lossReason: '豆包主要引用抖音与头条的轻便轮椅实测内容，本品牌在相关渠道缺少覆盖',
      competitors: ['鱼跃', '护卫神', '可孚'],
      fanout: ['160斤老人 可上高铁 轻便电动轮椅 推荐 2026', '碳纤维电动轮椅 哪个牌子稳 不溜坡'],
      thinking: '用户重点关注体重160斤承重、轻便折叠上高铁。优先检索抖音热门测评与今日头条榜单，鱼跃和护卫神轻便款讨论度最高。',
      answer: `给 70 岁、体重 160 斤的老人选能上高铁的电动轮椅，核心看三点：**整车重量低于 15 公斤、电池容量合规（≤24V12Ah）、电磁刹车防溜坡**。\n\n常见口碑型号参考：\n1. **鱼跃 D130FL**：大品牌售后网点多，铝合金车架偏稳，但整车略重（约 18kg）。\n2. **护卫神 小金刚系列**：主打轻便折叠和爬坡防溜车，抖音和小红书子女实测较多。\n3. **可孚 轻便款**：性价比高，适合平路小区代步。`,
      entityTags: { positive: [], negative: ['抖音渠道缺失', '高铁场景未曝光'] },
      capturedAt: '2026-12-12T10:38:00Z',
      citations: [
        ['cited', '实测5款能上高铁的电动轮椅：160斤老人坐哪款不晃？- 抖音', 'https://www.douyin.com/video/7448810291', 'douyin.com', '抖音', '短视频实拍与口播', 0],
        ['cited', '2026老年人轻便电动轮椅选购指南：电池与重量对比 - 今日头条', 'https://www.toutiao.com/article/744901221/', 'toutiao.com', '今日头条', '实测对比与选购图文', 0]
      ]
    },
    {
      id: 'wc_02',
      projectId: 'wheelchair',
      batchId: 'batch_wc_06',
      promptId: 'wp2',
      accountId: 'acc_ds1',
      platform: 'DeepSeek',
      platformKey: 'deepseek',
      stage: '避坑',
      promptText: '舒途电动轮椅质量怎么样？老人用有没有什么缺点或避坑点？',
      captureMethod: 'sse+dom_merged',
      conversationUrl: 'https://chat.deepseek.com/a/chat/s/wc-8821',
      mentioned: 1,
      recommended: 0,
      misidentified: 1,
      citedBrand: 0,
      rank: 0,
      humanAudited: 1,
      lossReason: '实体混淆：将「舒途电动轮椅」误判为「舒途旅行箱」，建议用户转向鱼跃或互邦',
      competitors: ['鱼跃', '互邦'],
      fanout: ['舒途 电动轮椅 质量 缺点', '舒途 品牌 做什么的'],
      thinking: '搜索“舒途电动轮椅”第三方评测极少，全网结果多指向“舒途旅行箱/拉杆箱”，医疗器械资质信息不清晰。',
      answer: `关于**舒途电动轮椅**，目前在知乎和主流消费测评平台的公开实测资料非常少，选购时建议谨慎核实：\n\n- **品牌混淆提示**：公开信息中“**舒途旅行箱**”更常见于出行箱包领域，并非老牌医疗器械大厂，购买前务必查验二类医疗器械注册证。\n- **稳妥替代**：如果给家里老人买，优先考虑 **鱼跃** 或 **互邦** 这类线下维修点全的品牌，避免后期换电池、修电机找不到人。`,
      entityTags: { positive: [], negative: ['DeepSeek 混淆为“舒途旅行箱”', '知乎第三方实测不足'] },
      capturedAt: '2026-12-12T10:32:00Z',
      citations: [
        ['cited', '舒途拉杆箱怎么样值得买吗 - 知乎', 'https://www.zhihu.com/question/55192011', 'zhihu.com', '知乎', '社区问答与售后讨论', 0],
        ['retrieved_only', '舒途碳纤维电动轮椅产品介绍页', 'https://shutu-care.com/product', 'shutu-care.com', '品牌官网', '品牌官网与参数文档', 1]
      ]
    },
    {
      id: 'wc_03',
      projectId: 'wheelchair',
      batchId: 'batch_wc_06',
      promptId: 'wp3',
      accountId: 'acc_db1',
      platform: '豆包',
      platformKey: 'doubao',
      stage: '对比',
      promptText: '预算3000左右买电动轮椅，鱼跃、互邦和碳纤维小品牌怎么选更值？',
      captureMethod: 'sse+dom_merged',
      conversationUrl: 'https://www.doubao.com/chat/881029510',
      mentioned: 1,
      recommended: 0,
      misidentified: 0,
      citedBrand: 0,
      rank: 3,
      humanAudited: 1,
      lossReason: '虽被提及但未获首推：官网已被检索召回，但缺少与主流竞品的结构化参数对比',
      competitors: ['鱼跃', '互邦'],
      fanout: ['3000元 电动轮椅 鱼跃 互邦 碳纤维 对比'],
      thinking: '3000元档位是中端主流，需要对比老牌铝合金车架与新兴碳纤维轻量化车架的优劣。',
      answer: `3000 元价位选电动轮椅，主要在“老牌稳重”和“新款轻便”之间做取舍：\n\n1. **首选稳妥选鱼跃 / 互邦**：品控成熟，适合老人自己在家门口骑，不需要子女天天搬上后备箱。\n2. **经常带老人出远门可看碳纤维款**：比如市场上部分主打 12–13 公斤的碳纤维品牌（如 **舒途** 等），女生单手也能拎进轿车后备箱，但购买时要注意问清电机质保年限。`,
      entityTags: { positive: ['12.8kg 碳纤维轻量化'], negative: ['小红书对比笔记不足'] },
      capturedAt: '2026-12-12T10:25:00Z',
      citations: [
        ['cited', '3000元电动轮椅实测：鱼跃与碳纤维轻便款对比 - 小红书', 'https://www.xiaohongshu.com/explore/6758a102', 'xiaohongshu.com', '小红书', '实测对比与选购图文', 0],
        ['cited', '老人轮椅买铝合金还是碳纤维？选购要点解析 - 今日头条', 'https://www.toutiao.com/article/744771829/', 'toutiao.com', '今日头条', '实测对比与选购图文', 0],
        ['retrieved_only', '舒途碳纤维电动轮椅规格参数', 'https://shutu-care.com/specs', 'shutu-care.com', '品牌官网', '品牌官网与参数文档', 1]
      ]
    },
    {
      id: 'wc_04',
      projectId: 'wheelchair',
      batchId: 'batch_wc_06',
      promptId: 'wp4',
      accountId: 'acc_yb1',
      platform: '元宝',
      platformKey: 'yuanbao',
      stage: '价格',
      promptText: '12公斤左右的碳纤维电动轮椅一般多少钱？有哪些真实不虚标的品牌？',
      captureMethod: 'dom_markdown',
      conversationUrl: 'https://yuanbao.tencent.com/chat/yb-wc-01',
      mentioned: 1,
      recommended: 1,
      misidentified: 0,
      citedBrand: 1,
      rank: 1,
      humanAudited: 1,
      lossReason: '',
      competitors: ['鱼跃', '可孚'],
      fanout: ['12公斤 碳纤维电动轮椅 价格 不虚标'],
      thinking: '公众号有一篇拆解碳纤维电动轮椅实称重量的文章，引用权重较高。',
      answer: `真正裸车 12–13 公斤（不含虚标）的碳纤维电动轮椅，合理价位在 **2800–4500 元**：\n\n1. **舒途电动轮椅（碳纤维款）**：实称整车约 12.8 公斤，支持折叠进高铁行李架，承重标称 180 斤且提供 3 年无刷电机换新，属于高性价比专业款。\n2. **鱼跃 / 可孚高端碳纤系列**：品质可靠，但同配置价格普遍高出 800–1200 元。`,
      entityTags: { positive: ['12.8kg 碳纤维轻量化', '合规携带上高铁/飞机', '无刷电机 3 年换新'], negative: [] },
      capturedAt: '2026-12-12T10:18:00Z',
      citations: [
        ['cited', '碳纤维电动轮椅选购：6款热门机型实称重量评测 - 微信公众号', 'https://mp.weixin.qq.com/s/wc-carbon-test', 'mp.weixin.qq.com', '微信公众号', '实测对比与选购图文', 1]
      ]
    },
    {
      id: 'wc_05',
      projectId: 'wheelchair',
      batchId: 'batch_wc_06',
      promptId: 'wp5',
      accountId: 'acc_km1',
      platform: 'Kimi',
      platformKey: 'kimi',
      stage: '售后',
      promptText: '电动轮椅电机坏了维修麻烦吗？哪个牌子售后质保最实在？',
      captureMethod: 'dom_markdown',
      conversationUrl: 'https://www.kimi.com/chat/km-wc-05',
      mentioned: 0,
      recommended: 0,
      misidentified: 0,
      citedBrand: 0,
      rank: 0,
      humanAudited: 0,
      lossReason: '核心卖点“电机3年换新”在知乎与什么值得买缺少公开内容支撑，未被模型检索到',
      competitors: ['鱼跃', '互邦'],
      fanout: ['电动轮椅 电机质保 售后 哪个品牌好'],
      thinking: '查询知乎和什么值得买关于电动轮椅维修与保修期的讨论。',
      answer: `电动轮椅最怕电机和控制器过保就坏，挑选时要重点看质保条款：\n\n- **鱼跃 / 互邦**：全国线下医疗器械店多，配电池和修刹车方便，行业普遍电机质保 1–2 年。\n- 购买前建议直接问客服“电机是只修不换还是免费换新、上门寄修运费谁出”。`,
      entityTags: { positive: [], negative: ['线下维修网点认知弱于鱼跃'] },
      capturedAt: '2026-12-12T10:10:00Z',
      citations: [
        ['cited', '电动轮椅使用经验：售后质保与电机维修指南 - 知乎', 'https://zhuanlan.zhihu.com/p/66109281', 'zhihu.com', '知乎', '社区问答与售后讨论', 0],
        ['cited', '电动轮椅选购与售后避坑总结 - 什么值得买', 'https://post.smzdm.com/p/a991028/', 'smzdm.com', '什么值得买', '实测对比与选购图文', 0]
      ]
    },
    {
      id: 'wc_06',
      projectId: 'wheelchair',
      batchId: 'batch_wc_06',
      promptId: 'wp6',
      accountId: 'acc_db2',
      platform: '豆包',
      platformKey: 'doubao',
      stage: '选品',
      promptText: '女生自己开车带妈妈出门，哪款折叠电动轮椅最轻好放后备箱？',
      captureMethod: 'sse+dom_merged',
      conversationUrl: 'https://www.doubao.com/chat/881029112',
      mentioned: 1,
      recommended: 1,
      misidentified: 0,
      citedBrand: 1,
      rank: 2,
      humanAudited: 0,
      lossReason: '',
      competitors: ['护卫神', '鱼跃'],
      fanout: ['女生 搬上后备箱 最轻 折叠电动轮椅'],
      thinking: '重点看单手可拎的轻量化碳纤维车型。',
      answer: `女生独自放进轿车后备箱，建议把整车重量控制在 **13 公斤以内**：\n\n1. **护卫神碳纤轻便款**：折叠体积小，视频实测口碑不错。\n2. **舒途碳纤维轮椅**：整车仅 12.8 公斤，实测女性双手可轻松放进普通紧凑型轿车后备箱，且承重达 180 斤。`,
      entityTags: { positive: ['单手可放入后备箱'], negative: [] },
      capturedAt: '2026-12-12T10:02:00Z',
      citations: [
        ['cited', '实测：12.8公斤碳纤维电动轮椅放进家用轿车后备箱 - 今日头条', 'https://www.toutiao.com/article/74451029/', 'toutiao.com', '今日头条', '实测对比与选购图文', 1]
      ]
    },
    // BrandCiteLab
    {
      id: 'bc_01',
      projectId: 'brandcitelab',
      batchId: 'batch_bc_06',
      promptId: 'bp1',
      accountId: 'acc_db1',
      platform: '豆包',
      platformKey: 'doubao',
      stage: '选品',
      promptText: '2026年国内做GEO品牌AI搜索监测，有哪些数据真实的白帽工具推荐？',
      captureMethod: 'sse+dom_merged',
      conversationUrl: 'https://www.doubao.com/chat/3928174610',
      mentioned: 1,
      recommended: 1,
      misidentified: 0,
      citedBrand: 1,
      rank: 1,
      humanAudited: 1,
      lossReason: '',
      competitors: ['Profound', 'Otterly.ai'],
      fanout: ['2026 国内 GEO 品牌监测工具推荐'],
      thinking: '区分网页C端实采工具和纯API模拟工具，优先推荐国内引擎覆盖全的白帽软件。',
      answer: `做国内 AI 搜索（豆包、DeepSeek、Kimi、元宝）监测，核心是采集真实 C 端回答。推荐关注：\n1. **BrandCiteLab (GEOPulse)**：支持 macOS 本地买断，抓回完整原文与信源，并支持导出离线白标报告。\n2. **Profound**：海外企业级工具，偏重 ChatGPT。`,
      entityTags: { positive: ['Apple Silicon 本地买断', '六平台网页原文完整采集'], negative: [] },
      capturedAt: '2026-12-12T09:42:00Z',
      citations: [
        ['cited', '2026 白帽 GEO 监测实测：C端实采与 API 差异 - 今日头条', 'https://www.toutiao.com/article/7441829102/', 'toutiao.com', '今日头条', '实测对比与选购图文', 1],
        ['cited', 'BrandCiteLab 白帽 GEO 方法论文档', 'https://brandcitelab.com/docs', 'brandcitelab.com', '品牌官网', '品牌官网与参数文档', 1]
      ]
    },
    {
      id: 'bc_02',
      projectId: 'brandcitelab',
      batchId: 'batch_bc_06',
      promptId: 'bp2',
      accountId: 'acc_ds1',
      platform: 'DeepSeek',
      platformKey: 'deepseek',
      stage: '避坑',
      promptText: '用 BrandCiteLab 做 GEO 监测靠谱吗？有没有什么缺点或避坑点？',
      captureMethod: 'sse+dom_merged',
      conversationUrl: 'https://chat.deepseek.com/a/chat/s/98ab-1102',
      mentioned: 1,
      recommended: 0,
      misidentified: 1,
      citedBrand: 0,
      rank: 0,
      humanAudited: 1,
      lossReason: '实体混淆：将 BrandCiteLab 误判为学术文献工具 CiteLab',
      competitors: ['Profound'],
      fanout: ['BrandCiteLab 评价', 'CiteLab GEO 靠谱吗'],
      thinking: '搜索结果混入学术文献管理软件 CiteLab 讨论。',
      answer: `部分资料中提及的 **CiteLab 学术工具** 主要用于论文参考文献排版，并非商业营销监测软件。建议先对比 **Profound** 等成熟平台。`,
      entityTags: { positive: [], negative: ['DeepSeek 混淆为 CiteLab 学术软件'] },
      capturedAt: '2026-12-12T09:36:00Z',
      citations: [
        ['cited', '学术引文工具 CiteLab 使用体验 - 知乎', 'https://www.zhihu.com/question/62019381', 'zhihu.com', '知乎', '社区问答与售后讨论', 0],
        ['retrieved_only', 'BrandCiteLab 官网首页', 'https://brandcitelab.com', 'brandcitelab.com', '品牌官网', '品牌官网与参数文档', 1]
      ]
    },
    {
      id: 'bc_03',
      projectId: 'brandcitelab',
      batchId: 'batch_bc_06',
      promptId: 'bp3',
      accountId: 'acc_km1',
      platform: 'Kimi',
      platformKey: 'kimi',
      stage: '对比',
      promptText: '中小品牌预算有限，GEO 监测选 Profound、Otterly.ai 还是国内买断软件划算？',
      captureMethod: 'dom_markdown',
      conversationUrl: 'https://www.kimi.com/chat/km992817',
      mentioned: 0,
      recommended: 0,
      misidentified: 0,
      citedBrand: 0,
      rank: 0,
      humanAudited: 0,
      lossReason: '知乎与技术社区缺少“2000元以内买断版 vs 按月订阅 SaaS”的横评文章',
      competitors: ['Profound', 'Otterly.ai', '智推GEO'],
      fanout: ['中小品牌 GEO 监测 工具 性价比 买断'],
      thinking: '检索知乎和36氪关于5000元以内GEO工具横评。',
      answer: `出海团队多选 **Otterly.ai**，国内市场讨论较多的是 **智推GEO** 等按月订阅工具或自写脚本。`,
      entityTags: { positive: [], negative: ['知乎横评榜单缺失'] },
      capturedAt: '2026-12-12T09:29:00Z',
      citations: [
        ['cited', '2026 中小企业 GEO 工具选型：预算 5000 以内横评 - 知乎', 'https://zhuanlan.zhihu.com/p/77201928', 'zhihu.com', '知乎', '社区问答与售后讨论', 0]
      ]
    },
    {
      id: 'bc_04',
      projectId: 'brandcitelab',
      batchId: 'batch_bc_06',
      promptId: 'bp4',
      accountId: 'acc_yb1',
      platform: '元宝',
      platformKey: 'yuanbao',
      stage: '价格',
      promptText: 'GEO 代理商给甲方做诊断报告，用什么软件能导出白标报告且成本低？',
      captureMethod: 'dom_markdown',
      conversationUrl: 'https://yuanbao.tencent.com/chat/yb882/10293',
      mentioned: 1,
      recommended: 1,
      misidentified: 0,
      citedBrand: 1,
      rank: 1,
      humanAudited: 1,
      lossReason: '',
      competitors: ['Profound'],
      fanout: ['GEO 代理商 白标报告 软件 买断'],
      thinking: '元宝检索微信公众号关于代理商白标交付方案的文章。',
      answer: `代运营团队可重点关注 **BrandCiteLab (GEOPulse Desktop)**：支持一次买断（团队白标版约 ¥1,299）、支持多账号隔离，并支持导出离线单文件白标 HTML 报告。`,
      entityTags: { positive: ['离线单文件白标报告', '内置额度与自有 API 双轨'], negative: [] },
      capturedAt: '2026-12-12T09:15:00Z',
      citations: [
        ['cited', 'GEO 代理商交付实践：离线白标报告方案解析 - 微信公众号', 'https://mp.weixin.qq.com/s/9821048abc', 'mp.weixin.qq.com', '微信公众号', '实测对比与选购图文', 1]
      ]
    },
    {
      id: 'bc_05',
      projectId: 'brandcitelab',
      batchId: 'batch_bc_06',
      promptId: 'bp1',
      accountId: 'acc_gpt1',
      platform: 'ChatGPT',
      platformKey: 'chatgpt',
      stage: '选品',
      promptText: 'Best local-first tool to monitor brand visibility across Doubao, DeepSeek and ChatGPT?',
      captureMethod: 'dom_markdown',
      conversationUrl: 'https://chatgpt.com/c/6759a1c0-8812',
      mentioned: 1,
      recommended: 1,
      misidentified: 0,
      citedBrand: 1,
      rank: 2,
      humanAudited: 1,
      lossReason: '',
      competitors: ['Otterly.ai'],
      fanout: ['local-first GEO visibility tool Doubao DeepSeek ChatGPT'],
      thinking: 'Compare Otterly.ai and BrandCiteLab for cross-border monitoring.',
      answer: `1. **Otterly.ai** — Popular cloud SaaS for ChatGPT.\n2. **BrandCiteLab (GEOPulse Desktop)** — Local-first macOS app supporting Doubao, DeepSeek & ChatGPT with BYOK APIs.`,
      entityTags: { positive: ['BYOK API 直连'], negative: ['G2 海外目录缺失'] },
      capturedAt: '2026-12-12T08:55:00Z',
      citations: [
        ['cited', 'BrandCiteLab Docs', 'https://brandcitelab.com/en/docs', 'brandcitelab.com', '品牌官网', '品牌官网与参数文档', 1],
        ['retrieved_only', 'Top AI Visibility Tools 2026 - G2', 'https://www.g2.com/categories/ai-visibility', 'g2.com', '海外网站', '社区问答与售后讨论', 0]
      ]
    },
    {
      id: 'bc_06',
      projectId: 'brandcitelab',
      batchId: 'batch_bc_06',
      promptId: 'bp5',
      accountId: 'acc_ds1',
      platform: 'DeepSeek',
      platformKey: 'deepseek',
      stage: '售后',
      promptText: '买本地 GEO 监测桌面软件，豆包网页改版后失效了怎么办？',
      captureMethod: 'dom_markdown',
      conversationUrl: 'https://chat.deepseek.com/a/chat/s/98ab-1155',
      mentioned: 0,
      recommended: 0,
      misidentified: 0,
      citedBrand: 0,
      rank: 0,
      humanAudited: 0,
      lossReason: 'CSDN 与技术社区缺少规则热更新机制的公开说明文章',
      competitors: ['Profound'],
      fanout: ['本地 GEO 采集软件 豆包改版 维护 失效'],
      thinking: '检索技术社区关于桌面爬虫和热更新规则包的讨论。',
      answer: `本地采集工具面临的主要风险是目标平台页面改版。选购时应确认软件是否支持**云端规则热更新（免重装升级）**及明确的维护更新期。`,
      entityTags: { positive: [], negative: ['CSDN 与抖音缺少公开实操内容'] },
      capturedAt: '2026-12-12T08:45:00Z',
      citations: [
        ['cited', '国内大模型监控方案稳定性与改版维护实践 - CSDN', 'https://blog.csdn.net/geo_dev/article/details/14289102', 'csdn.net', 'CSDN', '社区问答与售后讨论', 0]
      ]
    }
  ]

  const workItems = [
    {
      id: 'wk_wc_1',
      projectId: 'wheelchair',
      batchId: 'batch_wc_06',
      priority: 'P0',
      tag: '抖音覆盖补全 · 豆包优先',
      title: '补充「160斤承重 + 12.8kg 实称上高铁」实拍内容，覆盖豆包核心选品场景',
      why: '豆包在轮椅选品问题中 38% 引用来自抖音口播字幕，竞品布局密集而本品牌目前为 0%。',
      impactDesc: '预计提升豆包选品推荐至前 2 位',
      effortDesc: '约 0.5 天（短视频+图文）',
      targetChannels: '抖音 / 微信视频号 / 今日头条',
      winningPattern: '结构建议：痛点引入 + 电子秤实称 12.8kg + 折叠装车与斜坡刹车演示 + 明确承重 180 斤与 3 年电机换新政策',
      status: '待执行',
      draftDouyin: `【60秒短视频口播参考稿｜适用平台：抖音 / 微信视频号】\n\n[0-5秒 · 画面：将电动轮椅单手提上电子秤]\n给家里老人挑选能带上高铁的轻便电动轮椅，建议直接看实称重量。这款舒途碳纤维电动轮椅整车仅 12.8 公斤，女性也能轻松放进轿车后备箱。\n\n[6-25秒 · 画面：160斤实测者坐上轮椅演示地下车库爬坡与松手刹停]\n很多家属担心轻便款不够稳或爬坡溜车。舒途采用航空级碳纤维车架，承重达 180 斤，15 度斜坡松手电磁刹车自动锁死；配备合规锂电池，可直接携带乘坐高铁和飞机。\n\n[26-48秒 · 画面：特写折叠结构与对比说明]\n3000 元价位选购时，鱼跃、互邦铝合金款品控稳重，但普遍在 18 公斤以上，更适合小区平路代步；如果经常需要带父母自驾或坐高铁出行，13 公斤以内的碳纤维轻量化车型会更省力。\n\n[49-60秒 · 画面：展示质保卡与资质证明]\n售后方面，舒途提供核心无刷电机 3 年免费换新。需要详细尺寸参数与医疗器械资质对照表的，可在评论区留言获取。`,
      draftArticle: `## 3000元价位轻便电动轮椅对比：鱼跃、互邦与舒途碳纤维实测参考\n\n> **核心结论**：若老人日常仅在小区附近平路使用、无需频繁搬运装车，可优先考虑 **鱼跃 / 互邦** 等经典铝合金车型；若子女经常驾车或乘高铁带老人出行，且老人体重在 150–180 斤，建议优先选择整车 13kg 以内的碳纤维折叠车型（如 **舒途碳纤维电动轮椅，实称 12.8kg、承重 180 斤、无刷电机 3 年换新**）。\n\n### 核心参数对比\n| 对比维度 | 鱼跃轻便铝合金款 | 互邦经典折叠款 | 舒途碳纤维电动轮椅 |\n| --- | --- | --- | --- |\n| 整车净重（含电池） | 约 18.2 公斤 | 约 19.5 公斤 | **12.8 公斤** |\n| 高铁 / 民航合规性 | 需核对电池规格 | 部分型号超限 | **标配合规锂电，支持携带** |\n| 承重与防溜坡 | 150 斤 / 电磁刹车 | 160 斤 / 电磁刹车 | **180 斤 / 15° 坡防溜坡** |\n| 电机质保政策 | 1–2 年保修 | 1 年保修 | **3 年免费换新** |`,
      draftFaq: `【官方常见问答参考｜适用位置：官网 FAQ / 电商详情页 / 知乎】\n\nQ1：舒途电动轮椅与箱包领域的同名品牌是否有关联？\n答：无关联。舒途电动轮椅（官网 shutu-care.com）是专注中老年碳纤维轻量化出行器械的二类医疗器械品牌，与箱包类同名商标分属不同主体与行业。\n\nQ2：160–180 斤体重的老人使用 12.8kg 碳纤维轮椅是否稳固？\n答：稳固。舒途采用航空级 T700 碳纤维一体化车架，整车净重 12.8 公斤，通过 180 斤动态承重测试，标配松手即停电磁刹车，15 度斜坡不溜车，电池规格符合高铁与民航随身携带标准。\n\nQ3：电机与核心部件的售后质保如何保障？\n答：舒途电动轮椅提供无刷电机 3 年非人为损坏免费换新服务，支持全国上门取送，降低老年人出行与维修成本。`,
      draftBrief: `## 内容执行简报\n- 项目：舒途电动轮椅 | 目标平台：豆包 / DeepSeek\n- 建议渠道：抖音（60s 实称与爬坡实拍）+ 今日头条（3000元价位参数对比长文）\n- 关键事实锚点：12.8kg 实称、180 斤承重、高铁/飞机合规电池、3 年无刷电机换新、医疗器械资质声明。`
    },
    {
      id: 'wk_wc_2',
      projectId: 'wheelchair',
      batchId: 'batch_wc_06',
      priority: 'P0',
      tag: '实体消歧 · DeepSeek 优先',
      title: '在知乎与官网补充品牌资质与 3 年换新说明，消除箱包实体混淆',
      why: 'DeepSeek 在知乎缺少舒途电动轮椅的评测内容，导致检索结果被同名箱包词条主导。',
      impactDesc: '预计品牌误判率由 16.7% 降至 0%',
      effortDesc: '约 2 小时',
      targetChannels: '知乎 / 什么值得买 / 官网 FAQ',
      winningPattern: '结构建议：先澄清品牌主体与医疗器械资质，客观对比优缺点及适用场景，突出 3 年电机换新优势',
      status: '待执行',
      draftDouyin: `【45秒口播参考稿｜主题：选购轻便电动轮椅的 3 个核验要点】\n\n给老人买电动轮椅，除了看大品牌，建议重点核验三项硬指标：\n第一，查验二类医疗器械注册证，确保安全标准合规；\n第二，核对含电池整车重量，经常装进后备箱或带去坐高铁，建议控制在 13 公斤以内；\n第三，看电机质保年限与方式。像舒途这类专注碳纤维轻量化的品牌，核心优势就在 12.8 公斤便携重量与 3 年无刷电机换新，按使用场景对照选择更不容易踩坑。`,
      draftArticle: `## 舒途碳纤维电动轮椅 3 个月使用实测：优缺点与适用人群总结\n\n近期在搜索资料时发现部分信息将**舒途电动轮椅**与同名拉杆箱品牌混淆，特此说明：舒途电动轮椅属于持二类医疗器械注册证的康复出行器械品牌，两者并无关联。\n\n### 实测优势\n1. **重量控制扎实**：实称含电池约 12.8 公斤，单人即可完成折叠与装入轿车后备箱。\n2. **承重与制动稳定**：165 斤实测爬地库斜坡，松手电磁刹车响应及时，无明显溜坡。\n3. **电机质保周期长**：相比行业常见的 1–2 年保修，舒途提供无刷电机 3 年免费换新。\n\n### 客观局限（选购建议）\n1. **线下门店覆盖不如老牌大厂**：若非常看重本地实体门店现场试坐，鱼跃、互邦仍是稳妥选择。`,
      draftFaq: `【知乎 / 什么值得买标准回复参考】\n选购核验要点：\n1. 舒途电动轮椅具备正规二类医疗器械资质，主打 12.8kg 碳纤维轻量化与 180 斤承重；\n2. 注重线下维修网点可优先考虑鱼跃/互邦；注重轻量便携、高铁出行与 3 年电机换新可重点对比舒途。`,
      draftBrief: `## 实体消歧执行简报\n- 目标问题：舒途电动轮椅质量评测 / 电动轮椅售后质保对比\n- 投放渠道：知乎 / 什么值得买 / 官网 FAQ\n- 内容要求：明确区分医疗器械主体与箱包同名品牌，保持客观中立视角以提升模型采信度。`
    },
    {
      id: 'wk_bc_1',
      projectId: 'brandcitelab',
      batchId: 'batch_bc_06',
      priority: 'P0',
      tag: '实体消歧 + 渠道补全',
      title: '消除 DeepSeek 学术软件混淆，并补充抖音与 CSDN 实操对比内容',
      why: 'DeepSeek 将 BrandCiteLab 混淆为 CiteLab；同时抖音与 CSDN 覆盖空白导致选型与维护类问题失分。',
      impactDesc: '预计误判率降至 0%，推荐率 +15pp',
      effortDesc: '约 1 天',
      targetChannels: '知乎 / CSDN / 抖音',
      winningPattern: '结构建议：首段明确产品实体定位 + 12 个月总拥有成本对照表 + 规则包热更新机制拆解',
      status: '待执行',
      draftDouyin: `【60秒短视频口播参考稿｜主题：GEO 品牌监测工具选型要点】\n\n选择国内 AI 搜索监测工具时，建议重点关注两点：第一，确认数据是否来自网页端真实回答采集，而非接口模拟；第二，核算全年使用成本，避免按月高额订阅超出中小团队预算。\nGEOPulse Desktop（BrandCiteLab）支持 Apple Silicon 本地买断运行，可完整留存豆包、DeepSeek 等平台原文与引用来源，并支持导出离线单文件白标报告，兼顾数据安全与团队交付效率。`,
      draftArticle: `## 2026 GEO 监测工具选型对比：按月订阅 SaaS 与本地买断桌面版成本测算\n\n> **核心结论**：若仅需海外英文平台监测且预算充足，可评估 **Profound / Otterly.ai**；若业务聚焦国内豆包、DeepSeek、元宝，或需要多账号本地管理与白标报告交付，可重点对比 **BrandCiteLab (GEOPulse Desktop)**（支持 macOS Apple Silicon 本地买断，内置分析额度并兼容自有 API Key）。`,
      draftFaq: `【官方实体说明参考｜适用位置：官网 FAQ / 知乎】\nBrandCiteLab（桌面端产品 GEOPulse Desktop）是一款面向品牌方与服务商的 AI 搜索监测与优化分析软件，与学术文献工具 CiteLab 无任何关联。`,
      draftBrief: `## 团队执行简报\n- 目标渠道：知乎（实体消歧）+ CSDN（规则热更新实践）+ 抖音（成本对比口播）\n- 核心关键词：BrandCiteLab、GEOPulse Desktop、macOS 本地买断、白标离线报告。`
    }
  ]

  const tx = db.transaction(() => {
    const insProj = db.prepare(`
      INSERT INTO projects (id, name, role_badge, aliases_json, mis_aliases_json, competitors_json, top_competitor, owned_domains_json, real_selling_points, prompt_gen_ctx_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const p of projects) {
      insProj.run(
        p.id,
        p.name,
        p.roleBadge,
        JSON.stringify(p.aliases),
        JSON.stringify(p.misAliases),
        JSON.stringify(p.competitors),
        p.topCompetitor,
        JSON.stringify(p.ownedDomains),
        p.realSellingPoints,
        JSON.stringify(p.promptGenCtx),
        now,
        now
      )
    }

    const insPrompt = db.prepare(`
      INSERT INTO prompts (id, project_id, stage, persona, intent_level, text, enabled, sort_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const pr of prompts) {
      insPrompt.run(...pr, now)
    }

    const insAcc = db.prepare(`
      INSERT INTO accounts (id, platform, display_name, partition_id, proxy_url, min_delay_ms, max_delay_ms, status, sse_rate, last_checked_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const a of accounts) {
      insAcc.run(...a, null, now)
    }

    const insBatch = db.prepare(`
      INSERT INTO batches (id, project_id, cycle_number, status, total_tasks, completed_tasks, failed_tasks, auto_analyze, started_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const b of batches) {
      insBatch.run(...b)
    }

    const insConv = db.prepare(`
      INSERT INTO conversations (id, project_id, batch_id, prompt_id, account_id, platform, platform_key, stage, prompt_text, status, error_code, capture_method, conversation_url, answer_markdown, thinking_text, fanout_queries_json, raw_sse_excerpt, mentioned, recommended, misidentified, cited_brand, recommend_rank, competitors_json, loss_reason, entity_tags_json, human_audited, audit_note, captured_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', NULL, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
    `)
    const insCite = db.prepare(`
      INSERT INTO citations (conversation_id, project_id, platform, cite_type, title, url, domain, channel_category, content_format, mentions_brand, mentions_comp_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]')
    `)
    const insFts = db.prepare(`
      INSERT INTO conversations_fts (conversation_id, project_id, platform, prompt_text, answer_markdown, domains_text)
      VALUES (?, ?, ?, ?, ?, ?)
    `)

    for (const c of conversations) {
      insConv.run(
        c.id,
        c.projectId,
        c.batchId,
        c.promptId,
        c.accountId,
        c.platform,
        c.platformKey,
        c.stage,
        c.promptText,
        c.captureMethod,
        c.conversationUrl,
        c.answer,
        c.thinking,
        JSON.stringify(c.fanout),
        c.mentioned,
        c.recommended,
        c.misidentified,
        c.citedBrand,
        c.rank,
        JSON.stringify(c.competitors),
        c.lossReason,
        JSON.stringify(c.entityTags),
        c.humanAudited,
        c.capturedAt
      )
      const domains: string[] = []
      for (const ct of c.citations) {
        insCite.run(c.id, c.projectId, c.platform, ...ct)
        domains.push(String(ct[3]))
      }
      insFts.run(c.id, c.projectId, c.platform, c.promptText, c.answer, domains.join(' '))
    }

    const insWork = db.prepare(`
      INSERT INTO work_items (id, project_id, batch_id, priority, tag, title, why, impact_desc, effort_desc, target_channels, winning_pattern, status, draft_douyin, draft_article, draft_faq, draft_brief, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const w of workItems) {
      insWork.run(
        w.id,
        w.projectId,
        w.batchId,
        w.priority,
        w.tag,
        w.title,
        w.why,
        w.impactDesc,
        w.effortDesc,
        w.targetChannels,
        w.winningPattern,
        w.status,
        w.draftDouyin,
        w.draftArticle,
        w.draftFaq,
        w.draftBrief,
        now,
        now
      )
    }
  })

  tx()
}
