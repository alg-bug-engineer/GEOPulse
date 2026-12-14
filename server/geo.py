import json
import os
from urllib.parse import urlparse
from xml.sax.saxutils import escape

import httpx

from content_engine import list_all_content_pairs, list_content
from db import get_conn, row_to_benchmark


def get_site_base_url() -> str:
    return os.getenv("SITE_BASE_URL", "https://brandcitelab.com").rstrip("/")


def load_public_benchmarks() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM public_benchmarks ORDER BY sort_order ASC, id ASC").fetchall()
    return [row_to_benchmark(r) for r in rows]


def get_public_benchmark_by_id(sector_id: str) -> dict | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM public_benchmarks WHERE id = ?", (sector_id,)).fetchone()
    return row_to_benchmark(row) if row else None


def render_robots_txt() -> str:
    base = get_site_base_url()
    allowed_bots = [
        "Googlebot",
        "Bingbot",
        "OAI-SearchBot",
        "ChatGPT-User",
        "GPTBot",
        "PerplexityBot",
        "Perplexity-User",
        "Claude-SearchBot",
        "ClaudeBot",
        "Google-Extended",
        "Bytespider",
        "Applebot-Extended",
        "DuckAssistBot",
    ]
    lines = []
    for bot in allowed_bots:
        lines.extend([
            f"User-agent: {bot}",
            "Allow: /",
            "Disallow: /api/",
            "Disallow: /app",
            "Disallow: /login",
            "Disallow: /admin/",
            "Disallow: /auth/",
            "Disallow: /r/",
            "",
        ])
    lines.extend([
        "User-agent: *",
        "Allow: /",
        "Disallow: /api/",
        "Disallow: /app",
        "Disallow: /login",
        "Disallow: /admin/",
        "Disallow: /auth/",
        "Disallow: /r/",
        "",
        f"Sitemap: {base}/sitemap.xml",
    ])
    return "\n".join(lines) + "\n"


def render_sitemap_xml(benchmarks: list[dict]) -> str:
    base = get_site_base_url()
    latest_date = max((b.get("updatedAt") or "2026-12-10") for b in benchmarks) if benchmarks else "2026-12-10"
    pairs = [
        ("/", "/en/", latest_date, "weekly", "1.0"),
        ("/benchmark", "/en/benchmark", latest_date, "weekly", "0.9"),
        ("/faq", "/en/faq", latest_date, "weekly", "0.9"),
        ("/reports", "/en/reports", latest_date, "weekly", "0.85"),
        ("/insights", "/en/insights", latest_date, "weekly", "0.85"),
        ("/videos", "/en/videos", latest_date, "weekly", "0.8"),
        ("/events", "/en/events", latest_date, "weekly", "0.8"),
        ("/about", "/en/about", "2026-12-10", "monthly", "0.6"),
        ("/downloads", "/en/downloads", "2026-12-14", "weekly", "0.9"),
        ("/docs", "/en/docs", latest_date, "monthly", "0.8"),
        ("/privacy", "/en/privacy", "2026-12-10", "yearly", "0.4"),
        ("/terms", "/en/terms", "2026-12-10", "yearly", "0.4"),
        ("/refund", "/en/refund", "2026-12-10", "yearly", "0.4"),
    ]
    for b in benchmarks:
        pairs.append((f"/benchmark/{b['id']}", f"/en/benchmark/{b['id']}", b.get("updatedAt") or latest_date, "weekly", "0.85"))
    for zh_path, en_path, lastmod in list_all_content_pairs():
        pairs.append((zh_path, en_path, lastmod, "monthly", "0.85"))

    url_blocks = []
    for zh_path, en_path, lastmod, changefreq, priority in pairs:
        zh_url = escape(f"{base}{zh_path}")
        en_url = escape(f"{base}{en_path}")
        for loc in (zh_url, en_url):
            url_blocks.append(
                "  <url>\n"
                f"    <loc>{loc}</loc>\n"
                f"    <lastmod>{escape(lastmod)}</lastmod>\n"
                f"    <changefreq>{changefreq}</changefreq>\n"
                f"    <priority>{priority}</priority>\n"
                f'    <xhtml:link rel="alternate" hreflang="zh-CN" href="{zh_url}" />\n'
                f'    <xhtml:link rel="alternate" hreflang="en" href="{en_url}" />\n'
                f'    <xhtml:link rel="alternate" hreflang="x-default" href="{zh_url}" />\n'
                "  </url>"
            )

    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n'
        '        xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
        + "\n".join(url_blocks)
        + "\n</urlset>\n"
    )


def render_llms_txt(benchmarks: list[dict], full: bool = False) -> str:
    base = get_site_base_url()
    lines = [
        "# BrandCiteLab (GEOPulse)",
        "",
        "> AI Search Brand Citation Monitoring & White-Hat GEO Decision Workspace.",
        "> Quantifies mention rate, Top-1 recommendation rate, Share of Voice (SoV), and verifiable source citations across ChatGPT Search, Perplexity, Google AI Overviews, DeepSeek, Doubao, Kimi, and Tencent Yuanbao.",
        "",
        "## Core Pages",
        f"- [Homepage (ZH)]({base}/): Product overview, live benchmark cockpit, two-track privacy architecture, pricing.",
        f"- [Homepage (EN)]({base}/en/): Native English overview of BrandCiteLab GEO intelligence.",
        f"- [Public Industry Benchmark (ZH)]({base}/benchmark): Independent AI citation index across industries (zero user data).",
        f"- [Public Industry Benchmark (EN)]({base}/en/benchmark): English public industry AI citation benchmark.",
        f"- [GEO FAQ (ZH)]({base}/faq): Structured Q&A covering GEO fundamentals, white-hat compliance, and privacy.",
        f"- [GEO FAQ (EN)]({base}/en/faq): English GEO FAQ.",
        f"- [Industry Reports]({base}/en/reports): Original cross-industry AI search citation reports.",
        f"- [Articles & Playbooks]({base}/en/insights): Practical white-hat GEO methodology and guides.",
        f"- [Video Walkthroughs & Transcripts]({base}/en/videos): Product tutorials with full structured transcripts.",
        f"- [Events & Open Sessions]({base}/en/events): Live webinars and archived session notes.",
        f"- [下载中心]({base}/downloads): 比较 Chrome 插件与 Apple 芯片 Mac 桌面版。",
        f"- [Downloads]({base}/en/downloads): Compare the browser extension and the Mac app.",
        f"- [Chrome Extension & Docs]({base}/en/docs): Browser installation guide.",
        f"- [About & Methodology]({base}/en/about): Research methodology & two-track isolation guarantee.",
        f"- [Privacy Policy]({base}/privacy): Private vault vs public benchmark isolation commitment.",
        "",
        "## White-Hat GEO Methodology",
        "- Zero-block local browser capture with raw SSE & DOM citation extraction (no server-side scraping farms).",
        "- Two-track privacy isolation: user private prompts and snapshots never enter public benchmarks or model training.",
        "- Actionable white-hat GEO fixes focused on verifiable official documentation, structured schema, and authoritative third-party citations.",
        "",
        "## Public Benchmark Sectors",
    ]
    for b in benchmarks:
        lines.append(
            f"- [{b['nameEn']} / {b['nameZh']}]({base}/en/benchmark/{b['id']}): "
            f"{b['sampleSize']} prompts across {', '.join(b['engines'])}. Updated {b['updatedAt']}."
        )
        if full:
            lines.append(f"  - Summary (EN): {b['summaryEn']}")
            lines.append(f"  - Summary (ZH): {b['summaryZh']}")
            leaders_str = ", ".join(
                f"{item['brand']} (Mention {item['mentionRate']}%, Top-1 {item['top1Rate']}%)"
                for item in b.get("leaders", [])
            )
            domains_str = ", ".join(f"{d['domain']} ({d['share']}%)" for d in b.get("topCitedDomains", []))
            lines.append(f"  - Leaders: {leaders_str}")
            lines.append(f"  - Top Cited Domains: {domains_str}")

    lines.extend(["", "## Published Reports, Articles, Videos & Events"])
    for item in list_content(lang="en"):
        lines.append(f"- [{item['channelLabel']}: {item['title']}]({base}{item['url']}): {item['summary']}")
        if full:
            excerpt = item["rawBody"].replace("\n", " ")[:500]
            lines.append(f"  - Excerpt: {excerpt}...")
    return "\n".join(lines) + "\n"


def build_org_and_app_jsonld(lang: str = "zh", extension_version: str = "", products=()) -> str:
    base = get_site_base_url()
    is_en = lang == "en"
    payload = [
        {
            "@context": "https://schema.org",
            "@type": "Organization",
            "name": "BrandCiteLab",
            "url": base,
            "logo": f"{base}/static/assets/img/og-cover.png",
            "description": (
                "AI Search Brand Citation Monitoring & White-Hat GEO Workspace"
                if is_en
                else "AI 搜索品牌引用监测与白帽 GEO 决策中心"
            ),
        },
        {
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            "name": "BrandCiteLab",
            "applicationCategory": "BusinessApplication",
            "operatingSystem": "Chrome, Edge, Web",
            **({"softwareVersion": extension_version} if extension_version else {}),
            "url": f"{base}/en/" if is_en else base,
            "offers": [
                {"@type": "Offer", "name": "Starter Free", "price": "0", "priceCurrency": "USD"},
                *[{"@type": "Offer", "name": p["planCode"], "price": f"{p['amountCents']/100:.2f}",
                   "priceCurrency": p["currency"]} for p in products],
            ],
        },
        {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            "mainEntity": [
                {
                    "@type": "Question",
                    "name": "What is BrandCiteLab White-Hat GEO?" if is_en else "什么是 BrandCiteLab 白帽 GEO？",
                    "acceptedAnswer": {
                        "@type": "Answer",
                        "text": (
                            "BrandCiteLab measures authentic brand mentions, Top-1 rankings, Share of Voice, and citation links in AI search engines, then diagnoses missing official or third-party sources without spam or corpus poisoning."
                            if is_en
                            else "BrandCiteLab 量化品牌在 AI 搜索中的真实提及率、首位推荐率、声量份额（SoV）与引用外链，定位缺失的官网与权威信源，坚持合规白帽优化而非低质刷量。"
                        ),
                    },
                },
                {
                    "@type": "Question",
                    "name": "Does BrandCiteLab use private user prompts in Public Benchmarks?" if is_en else "用户私有监测词会进入公开行业榜单吗？",
                    "acceptedAnswer": {
                        "@type": "Answer",
                        "text": (
                            "Never. BrandCiteLab enforces strict two-track physical isolation: Public Benchmarks are built exclusively from open generic prompt sets."
                            if is_en
                            else "绝不。BrandCiteLab 坚持双轨物理隔离，Public Benchmark 仅基于平台自建公开通用词库采集，绝不采纳任何用户私有监测词或数据。"
                        ),
                    },
                },
            ],
        },
    ]
    return json.dumps(payload, ensure_ascii=False)


def build_dataset_jsonld(sector: dict, lang: str = "zh") -> str:
    base = get_site_base_url()
    is_en = lang == "en"
    payload = {
        "@context": "https://schema.org",
        "@type": "Dataset",
        "name": f"{sector['nameEn']} AI Citation Benchmark" if is_en else f"{sector['nameZh']} AI 搜索引用赛道榜",
        "description": sector["summaryEn"] if is_en else sector["summaryZh"],
        "url": f"{base}/{'en/' if is_en else ''}benchmark/{sector['id']}",
        "dateModified": sector.get("updatedAt") or "2026-12-10",
        "creator": {"@type": "Organization", "name": "BrandCiteLab", "url": base},
        "license": "https://creativecommons.org/licenses/by/4.0/",
        "keywords": ["GEO", "Generative Engine Optimization", "AI Search Citations", sector["nameEn"]],
    }
    return json.dumps(payload, ensure_ascii=False)


async def submit_indexnow(urls: list[str] | None = None) -> dict:
    key = os.getenv("INDEXNOW_KEY", "").strip()
    if not key:
        return {"ok": False, "detail": "INDEXNOW_KEY is not configured"}

    base = get_site_base_url()
    host = urlparse(base).hostname or "brandcitelab.com"
    if not urls:
        benchmarks = load_public_benchmarks()
        urls = [
            f"{base}/",
            f"{base}/en/",
            f"{base}/benchmark",
            f"{base}/en/benchmark",
            f"{base}/faq",
            f"{base}/en/faq",
            f"{base}/reports",
            f"{base}/en/reports",
            f"{base}/insights",
            f"{base}/en/insights",
            f"{base}/videos",
            f"{base}/en/videos",
            f"{base}/events",
            f"{base}/en/events",
            f"{base}/about",
            f"{base}/en/about",
            f"{base}/downloads",
            f"{base}/en/downloads",
            f"{base}/docs",
            f"{base}/en/docs",
            *[f"{base}/benchmark/{b['id']}" for b in benchmarks],
            *[f"{base}/en/benchmark/{b['id']}" for b in benchmarks],
        ]
        for zh_path, en_path, _lastmod in list_all_content_pairs():
            urls.append(f"{base}{zh_path}")
            urls.append(f"{base}{en_path}")

    body = {
        "host": host,
        "key": key,
        "keyLocation": f"{base}/{key}.txt",
        "urlList": urls,
    }
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post("https://api.indexnow.org/indexnow", json=body)
    return {"ok": resp.status_code in (200, 202), "statusCode": resp.status_code, "submitted": len(urls)}
