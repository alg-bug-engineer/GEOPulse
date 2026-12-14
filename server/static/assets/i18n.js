window.BCL_I18N = {
  zh: {
    navProduct: "产品能力",
    navBenchmark: "公开赛道榜",
    navDocs: "插件与文档",
    navPricing: "定价方案",
    navLogin: "登录",
    navWorkspace: "进入云空间",
    navLogout: "退出登录",
    downloadExt: "下载 Chrome 插件",
    enterCloud: "免费进入云空间",
    heroKicker: "AI 搜索品牌引用与白帽 GEO 实验室",
    heroTitle: "在 AI 成为首选搜索入口的时代，量化你的品牌可见度",
    heroSub: "不再猜测大模型是否推荐了你。通过轻量浏览器插件实现零风控本地采集，在 BrandCiteLab 云空间原样回放 AI 问答、追踪竞品声量（SoV）并获得逐句归因与白帽优化指令。",
    previewLabel: "交互式实时对话还原示例（切换引擎查看真实采集形态）",
    flowTitle: "三步构建白帽 GEO 可验证闭环",
    flowSub: "轻端采集、重云分析、私有数据与公开榜单严格物理隔离。",
    enginesTitle: "AI 引擎覆盖矩阵",
    privacyTitle: "数据安全与双轨隔离承诺",
    pricingTitle: "透明方案 · 先免费验证，按需升级",
    benchPageTitle: "Public Benchmark · 公开行业赛道观察",
    benchPageSub: "由 BrandCiteLab 使用自建公开通用词库定期跑批生成，完全独立于任何用户私有云空间。",
    docsPageTitle: "Chrome 插件安装与云端同步指南",
    loginTitle: "登录 BrandCiteLab 云空间",
    loginSub: "输入邮箱获取 6 位验证码即可免密进入，新账号默认赠送 5 次云端 AI 诊断额度。",
    sendCode: "发送验证码",
    verifyBtn: "登录并进入控制台",
    sbOverview: "数据概览",
    sbBrands: "品牌与题库",
    sbRuns: "巡检与对话回放",
    sbPlaybook: "优化行动清单",
    sbShares: "分享报告管理",
    sbSettings: "账户与插件绑定",
    shareBadge: "只读诊断报告 · Powered by BrandCiteLab",
    printReport: "打印 / 导出 PDF",
    kpiMention: "品牌提及率",
    kpiTop1: "首位推荐率 (Top-1)",
    kpiSov: "声量份额 (SoV)",
    kpiSamples: "有效样本数",
  },
  en: {
    navProduct: "Capabilities",
    navBenchmark: "Public Benchmark",
    navDocs: "Extension & Docs",
    navPricing: "Pricing",
    navLogin: "Sign In",
    navWorkspace: "Cloud Console",
    navLogout: "Sign Out",
    downloadExt: "Download Chrome Extension",
    enterCloud: "Open Cloud Workspace",
    heroKicker: "AI Search Citation & White-Hat GEO Intelligence",
    heroTitle: "Quantify How AI Search Engines Cite & Rank Your Brand",
    heroSub: "Stop guessing what LLMs recommend. Capture authentic responses via our zero-block Chrome extension, replay full conversations with source citations, track competitor SoV, and execute white-hat GEO fixes.",
    previewLabel: "Interactive Chat Replay Preview (Switch engines to inspect)",
    flowTitle: "Three-Step White-Hat GEO Loop",
    flowSub: "Zero-block browser capture, cloud attribution, and strict private vault isolation.",
    enginesTitle: "Supported AI Engines",
    privacyTitle: "Two-Track Data Isolation Guarantee",
    pricingTitle: "Transparent Pricing · Start Free, Scale Anytime",
    benchPageTitle: "Public Benchmark · Open Industry Index",
    benchPageSub: "Generated exclusively from BrandCiteLab open prompt sets. Zero user private data is ever included.",
    docsPageTitle: "Chrome Extension Installation & Cloud Sync Guide",
    loginTitle: "Sign In to BrandCiteLab",
    loginSub: "Passwordless 6-digit email verification. New accounts receive 5 free cloud AI diagnostic credits.",
    sendCode: "Send Code",
    verifyBtn: "Enter Cloud Console",
    sbOverview: "Overview",
    sbBrands: "Brands & Prompts",
    sbRuns: "Runs & Chat Replays",
    sbPlaybook: "GEO Playbook",
    sbShares: "Shared Reports",
    sbSettings: "Account & Token",
    shareBadge: "Read-Only GEO Report · Powered by BrandCiteLab",
    printReport: "Print / Save PDF",
    kpiMention: "Mention Rate",
    kpiTop1: "Top-1 Rate",
    kpiSov: "Share of Voice",
    kpiSamples: "Total Samples",
  }
};

window.bclLang = document.documentElement.lang.startsWith("en") ? "en" : "zh";

window.t = function (key) {
  return (window.BCL_I18N[window.bclLang] && window.BCL_I18N[window.bclLang][key]) || key;
};

window.applyI18n = function () {
  document.documentElement.lang = window.bclLang === "zh" ? "zh-CN" : "en";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.dataset.i18n;
    const val = window.t(k);
    if (val) el.textContent = val;
  });
  const langBtn = document.getElementById("btn-lang");
  if (langBtn) {
    const labelEl = langBtn.querySelector("span") || langBtn;
    labelEl.textContent = window.bclLang === "zh" ? "EN" : "中文";
  }
};

window.toggleLang = function () {
  const url = new URL(location.href);
  url.searchParams.set("lang", window.bclLang === "en" ? "zh" : "en");
  location.assign(url);
};

// Migrate preferences saved by earlier console versions.
const requestedLang = new URL(location.href).searchParams.get("lang");
if (!requestedLang && !document.cookie.split("; ").some(c => c.startsWith("bcl_lang="))
    && localStorage.getItem("bcl_lang") === "en" && window.bclLang !== "en") {
  const url = new URL(location.href);
  url.searchParams.set("lang", "en");
  location.replace(url);
} else {
  localStorage.setItem("bcl_lang", window.bclLang);
}

const serviceMessagesZh = {
  "Invalid email address": "请输入有效的邮箱地址。",
  "Disposable email addresses are not supported": "请使用长期有效的邮箱地址。",
  "Invalid or expired verification code": "验证码有误或已过期。",
  "Verification code invalidated after too many failed attempts. Please request a new code.": "验证失败次数过多，请重新获取验证码。",
  "Too many code requests, please try later": "验证码请求过于频繁，请稍后再试。",
  "Daily free registration limit reached for this IP": "今天的免费注册次数已达上限。",
  "Session expired or invalid": "登录已失效，请重新登录。",
  "Missing Bearer token": "请先登录。",
  "Admin privileges required": "此操作需要管理员权限。",
  "Report not found": "找不到该报告。",
  "Report sharing requires Pro.": "分享报告需要 Pro 权限。",
  "Previous report is unverified. Revoke it before sharing again.": "旧版本无法核验，请撤销后重新分享。",
  "Free history is limited to one brand.": "免费版仅支持一个品牌的云端历史。",
  "Free history is limited to one brand and the latest 20 runs in 7 days.": "免费版仅保留一个品牌最近 7 天内的最新 20 批云端历史。",
  "Analysis outcome is pending reconciliation.": "云端结果待核对，额度已预占。请稍后再查询。",
  "Cloud analysis outcome unknown.": "云端结果待核对，额度已预占。请稍后再查询。",
  "Upstream LLM timeout": "模型请求超时，额度已预占。请稍后再查询。",
  "Analysis is already in progress.": "这一请求正在处理中。",
  "Invalid cloud analysis result.": "模型返回的内容未通过校验，已退还预占额度。",
  "Evidence changed. Refresh the snapshot.": "回答或来源已变化，请刷新巡检快照。",
  "This request failed. Use a new request ID to retry.": "上次请求失败，已退还预占额度。可重新提交。",
  "Brand profile not found": "找不到该品牌档案。",
  "Snapshot not found": "找不到该巡检快照。",
  "Action item not found": "找不到该行动项。",
  "Invalid redeem code": "兑换码无效。",
  "Redeem code has expired": "兑换码已过期。",
  "Redeem code has reached its usage limit": "该兑换码的使用次数已达上限。",
  "You have already redeemed this code": "你已经使用过此兑换码。",
  "Free plan allows up to 1 brand profile. Upgrade to Pro for multi-brand tracking.": "免费版支持一个品牌档案。升级 Pro 可监测多个品牌。",
  "Cloud AI credits exhausted.": "云端 AI 额度已用完。",
  "Cloud AI credits exhausted. Upgrade to Pro, redeem a code, or use local API key mode.": "云端 AI 额度已用完，可兑换额度或使用本地 API Key。",
  "Waffo Pancake checkout is not configured yet. Please use a Redeem Code.": "在线支付暂未开放，请使用兑换码。"
};
window.serviceMessage = function (message) {
  if (window.bclLang !== "zh" || typeof message !== "string") return message;
  const wait = message.match(/^Please wait (\d+)s before requesting another verification code$/);
  if (wait) return `请等待 ${wait[1]} 秒后重新获取验证码。`;
  return Object.hasOwn(serviceMessagesZh, message) ? serviceMessagesZh[message] : message;
};
