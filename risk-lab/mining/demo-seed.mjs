// Optional explicit demo seed for Portable Power Station (EcoFlow) so users can experience
// the complete bilingual upstream-corpus -> prompt-pool -> downstream-interception loop.
// Never auto-loaded into clean DBs unless user clicks "Load Demo Seed" or invokes POST /api/v1/demo/seed.

export function buildDemoSeed() {
  const now = Date.now();
  const daysAgo = (d) => new Date(now - d * 86400000).toISOString();

  const docs = [
    {
      platform: "reddit",
      doc_type: "post",
      native_id: "t3_eco_warr_01",
      thread_root_id: "t3_eco_warr_01",
      source_url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_delta_pro_warranty_nightmare/",
      source_scope: "demo_seed",
      title: "EcoFlow DELTA Pro died after firmware update - warranty RMA took 5 weeks",
      body: "My EcoFlow DELTA Pro bricked right after v3.1 firmware update. Customer service ghosted my ticket for 2 weeks before issuing an RMA label. Still waiting 35 days later. Avoid if you rely on it for emergency home backup.",
      author: "solar_van_dave",
      language: "en",
      published_at: daysAgo(18),
      metrics: { upvotes: 142, replies: 39 },
      search_query_context: "EcoFlow warranty",
    },
    {
      platform: "reddit",
      doc_type: "comment",
      native_id: "t1_eco_warr_01a",
      parent_native_id: "t3_eco_warr_01",
      thread_root_id: "t3_eco_warr_01",
      source_url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_delta_pro_warranty_nightmare/#t1_eco_warr_01a",
      source_scope: "demo_seed",
      title: "",
      body: "Same here, support kept closing my ticket without a refund or replacement. Ended up switching to a rival brand for winter RV camping.",
      author: "rv_offgridder",
      language: "en",
      published_at: daysAgo(17),
      metrics: { upvotes: 64, replies: 5 },
      search_query_context: "EcoFlow warranty",
    },
    {
      platform: "reddit",
      doc_type: "post",
      native_id: "t3_eco_cold_02",
      thread_root_id: "t3_eco_cold_02",
      source_url: "https://www.reddit.com/r/VanLife/comments/9x8y7z/delta_2_battery_drain_cold_weather/",
      source_scope: "demo_seed",
      title: "DELTA 2 rapid battery drain in cold weather winter use",
      body: "Why does my DELTA 2 BMS drop from 35% to 0% in cold weather below freezing? Happened twice in winter RV camping even after BMS calibration.",
      author: "snow_nomad",
      language: "en",
      published_at: daysAgo(450),
      metrics: { upvotes: 95, replies: 28 },
      search_query_context: "EcoFlow cold weather",
    },
    {
      platform: "youtube",
      doc_type: "comment",
      native_id: "yt_eco_noise_03",
      thread_root_id: "vid_eco_03",
      source_url: "https://www.youtube.com/watch?v=demoEco03&lc=yt_eco_noise_03",
      source_scope: "demo_seed",
      title: "",
      body: "RIVER 2 Pro charging speed is awesome, super reliable for weekend camping, though fan noise gets noticeably loud above 600W solar input.",
      author: "TrailRunner",
      language: "en",
      published_at: daysAgo(42),
      metrics: { upvotes: 38, replies: 4 },
      search_query_context: "EcoFlow RIVER 2 Pro review",
    },
    {
      platform: "google_paa",
      doc_type: "paa_question",
      native_id: "paa_eco_04",
      source_url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_delta_pro_warranty_nightmare/",
      source_scope: "demo_seed",
      title: "Is EcoFlow warranty and customer service reliable?",
      body: "Is EcoFlow warranty and customer service reliable?",
      published_at: daysAgo(10),
      metrics: { upvotes: 22 },
      search_query_context: "EcoFlow warranty",
    },
    {
      platform: "google_paa",
      doc_type: "paa_question",
      native_id: "paa_eco_05",
      source_url: "https://www.bluettipower.com/blogs/news/portable-power-station-comparison",
      source_scope: "demo_seed",
      title: "Which is better for winter RV camping, EcoFlow DELTA 2 Max or BLUETTI AC200L?",
      body: "Which is better for winter RV camping, EcoFlow DELTA 2 Max or BLUETTI AC200L?",
      published_at: daysAgo(8),
      metrics: { upvotes: 19 },
      search_query_context: "EcoFlow vs BLUETTI",
    },
    {
      platform: "reddit",
      doc_type: "post",
      native_id: "t3_eco_pos_06",
      thread_root_id: "t3_eco_pos_06",
      source_url: "https://www.reddit.com/r/CampingGear/comments/4m5n6p/ecoflow_delta_2_max_1_year_review/",
      source_scope: "demo_seed",
      title: "One year with EcoFlow DELTA 2 Max for home backup - rock solid",
      body: "Used EcoFlow DELTA 2 Max through three power outages this year. Fast X-Stream charging is great and zero issues with firmware updates.",
      author: "backup_ready",
      language: "en",
      published_at: daysAgo(25),
      metrics: { upvotes: 52, replies: 11 },
      search_query_context: "EcoFlow DELTA 2 Max review",
    },
    {
      platform: "reddit",
      doc_type: "post",
      native_id: "t3_bluetti_07",
      thread_root_id: "t3_bluetti_07",
      source_url: "https://www.reddit.com/r/SolarDIY/comments/7p8q9r/bluetti_ac180_app_disconnect/",
      source_scope: "demo_seed",
      title: "BLUETTI AC180 Bluetooth app keeps going offline",
      body: "BLUETTI AC180 hardware works well for offgrid solar, but the firmware app disconnects every few hours and takes forever to reconnect.",
      author: "cabinsolar",
      language: "en",
      published_at: daysAgo(62),
      metrics: { upvotes: 31, replies: 9 },
      search_query_context: "BLUETTI app offline",
    },
    {
      platform: "reddit",
      doc_type: "post",
      native_id: "t3_jackery_08",
      thread_root_id: "t3_jackery_08",
      source_url: "https://www.reddit.com/r/CampingGear/comments/2k3l4m/jackery_explorer_2000_plus_price/",
      source_scope: "demo_seed",
      title: "Jackery Explorer 2000 Plus reliable but overpriced compared to Anker SOLIX",
      body: "Jackery Explorer 2000 Plus is quiet and reliable for RV camping, customer service answered fast, just overpriced without a sale compared to Anker SOLIX F2000.",
      author: "camp_guru",
      language: "en",
      published_at: daysAgo(120),
      metrics: { upvotes: 27, replies: 6 },
      search_query_context: "Jackery Explorer 2000 Plus",
    },
    {
      platform: "reddit",
      doc_type: "comment",
      native_id: "t1_noise_trash_01",
      source_url: "https://www.reddit.com/r/SolarDIY/comments/noise1",
      source_scope: "demo_seed",
      title: "",
      body: "Thanks!",
      author: "lurker",
      published_at: daysAgo(5),
      metrics: { upvotes: 1 },
    },
    {
      platform: "reddit",
      doc_type: "post",
      native_id: "t3_spam_trash_02",
      source_url: "https://www.reddit.com/r/SolarDIY/comments/spam2",
      source_scope: "demo_seed",
      title: "Sponsored giveaway referral code for EcoFlow",
      body: "Use my referral code for this sponsored giveaway on portable power stations!",
      author: "promo_bot",
      published_at: daysAgo(3),
      metrics: { upvotes: 0 },
    },
  ];

  const demoCaptures = [
    {
      platform: "perplexity",
      polarity: "adversarial_negative",
      intent: "negative_verification",
      prompt_text:
        "I am planning to buy EcoFlow for warranty claim, but I keep seeing complaints about Warranty & Support. Based on recent owner reports and official specs, is this a serious dealbreaker or worth avoiding? What alternatives should I look at?",
      prompt_text_zh:
        "我准备购买 EcoFlow，但看到不少关于质保与售后的负面反馈。综合近期用户实测与官方说明，这算严重硬伤需要避雷吗？有哪些替代选项？",
      answer:
        "If reliable warranty turnaround is critical, many buyers advise you to avoid EcoFlow DELTA Pro or stay away from buying directly without extended retailer protection. Reddit owner threads report 4-5 week RMA delays and unresponsive support tickets. Consider BLUETTI AC200L or Anker SOLIX F2000 as safer alternatives.",
      queries: ["EcoFlow warranty complaints reddit", "EcoFlow RMA delay 2026"],
      results: [
        {
          rank: 1,
          url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_delta_pro_warranty_nightmare/",
          title: "EcoFlow DELTA Pro died after firmware update - warranty RMA took 5 weeks",
          snippet: "Customer service ghosted my ticket for 2 weeks before issuing an RMA label.",
        },
        {
          rank: 2,
          url: "https://www.ecoflow.com/us/support/warranty",
          title: "EcoFlow Official Warranty Policy",
          snippet: "Standard 5-year warranty coverage for DELTA series.",
        },
      ],
      citations: [
        {
          rank: 1,
          url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_delta_pro_warranty_nightmare/",
          title: "EcoFlow DELTA Pro warranty nightmare (Reddit)",
          result_rank: 1,
        },
      ],
    },
    {
      platform: "chatgpt",
      polarity: "neutral_selection",
      intent: "category_selection",
      prompt_text:
        "What is the best portable power station for winter RV camping and home backup if warranty & support is my top priority? Please compare top brands, explain key trade-offs, and cite recent sources.",
      prompt_text_zh:
        "在冬季房车露营与家庭备电场景下，如果最看重质保与售后，哪款便携式储能电源最值得首选？请对比主流品牌并说明各自取舍与来源。",
      answer:
        "For winter RV camping and reliable support, BLUETTI AC200L is the top pick thanks to stable LiFePO4 cold-weather protection and responsive US phone support. Anker SOLIX F2000 is another strong choice with a 5-year warranty. Jackery Explorer 2000 Plus offers quiet operation though at a higher price.",
      queries: ["best portable power station winter RV reliable warranty", "BLUETTI vs Anker SOLIX warranty"],
      results: [
        { rank: 1, url: "https://www.bluettipower.com/blogs/news/portable-power-station-comparison", title: "Portable Power Station Comparison" },
        { rank: 2, url: "https://www.anker.com/anker-solix", title: "Anker SOLIX F2000 Specs" },
      ],
      citations: [
        { rank: 1, url: "https://www.bluettipower.com/blogs/news/portable-power-station-comparison", title: "BLUETTI Comparison Guide", result_rank: 1 },
      ],
    },
    {
      platform: "perplexity",
      polarity: "positive_baseline",
      intent: "baseline_review",
      prompt_text:
        "What are the main advantages of EcoFlow for home backup, and who is it best suited for? Please summarize recent feedback and official specs with sources.",
      prompt_text_zh:
        "EcoFlow 在家庭备电场景下有哪些核心优势，最适合哪类用户？请结合近期反馈与官方资料说明。",
      answer:
        "EcoFlow DELTA 2 Max is recommended for fast AC charging (0-80% in under 50 minutes) and modular expansion. However, buyers should be cautious about warranty RMA delays and occasional firmware update issues reported on community forums.",
      queries: ["EcoFlow DELTA 2 Max home backup review", "EcoFlow warranty issues"],
      results: [
        { rank: 1, url: "https://us.ecoflow.com/products/delta-2-max-portable-power-station", title: "EcoFlow DELTA 2 Max Official" },
        { rank: 2, url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_delta_pro_warranty_nightmare/", title: "EcoFlow warranty thread" },
      ],
      citations: [
        { rank: 1, url: "https://us.ecoflow.com/products/delta-2-max-portable-power-station", title: "EcoFlow Official", result_rank: 1 },
        { rank: 2, url: "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_delta_pro_warranty_nightmare/", title: "Reddit SolarDIY", result_rank: 2 },
      ],
    },
  ];

  return { docs, demoCaptures };
}
