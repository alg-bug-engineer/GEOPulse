import json
import os
from pathlib import Path

import markdown
import yaml

CONTENT_DIR = Path(__file__).resolve().parent / "content"

CHANNELS = {
    "reports": {
        "dir": "reports",
        "path": "/reports",
        "label_zh": "GEO 行业报告",
        "label_en": "Industry Report",
    },
    "articles": {
        "dir": "articles",
        "path": "/insights",
        "label_zh": "实战文章",
        "label_en": "GEO Article",
    },
    "videos": {
        "dir": "videos",
        "path": "/videos",
        "label_zh": "视频与逐字稿",
        "label_en": "Video & Transcript",
    },
    "events": {
        "dir": "events",
        "path": "/events",
        "label_zh": "活动与公开课",
        "label_en": "Event & Session",
    },
}

_CONTENT_CACHE: dict[str, dict] | None = None
_FAQ_CACHE: list[dict] | None = None


def _get_base_url() -> str:
    return os.getenv("SITE_BASE_URL", "https://brandcitelab.com").rstrip("/")


def _format_iso_datetime(val: str, default_tz: str = "+08:00") -> str:
    """Ensure a date or datetime string is valid ISO 8601 with a timezone."""
    s = (val or "").strip()
    if not s:
        return f"2026-12-10T00:00:00{default_tz}"
    if " " in s and "T" not in s:
        s = s.replace(" ", "T", 1)
    if len(s) == 10 and s[4] == "-" and s[7] == "-":
        return f"{s}T00:00:00{default_tz}"
    if "T" in s:
        time_part = s.split("T", 1)[1]
        if time_part.endswith("Z") or "+" in time_part or "-" in time_part:
            return s
        return f"{s}{default_tz}"
    return s


def _parse_markdown_file(path: Path, channel: str, lang: str) -> dict | None:
    raw = path.read_text(encoding="utf-8")
    meta: dict = {}
    body = raw
    if raw.startswith("---"):
        parts = raw.split("---", 2)
        if len(parts) == 3:
            meta = yaml.safe_load(parts[1]) or {}
            body = parts[2].lstrip()

    if meta.get("draft"):
        return None

    slug = str(meta.get("slug") or path.name.replace(f".{lang}.md", "")).strip()
    ch = CHANNELS[channel]
    url_path = f"{'/en' if lang == 'en' else ''}{ch['path']}/{slug}"
    html = markdown.markdown(
        body,
        extensions=["tables", "fenced_code", "toc", "nl2br"],
    )
    return {
        "channel": channel,
        "channelLabel": ch["label_en"] if lang == "en" else ch["label_zh"],
        "lang": lang,
        "slug": slug,
        "title": str(meta.get("title") or slug),
        "summary": str(meta.get("summary") or ""),
        "author": str(meta.get("author") or "BrandCiteLab Research"),
        "publishedAt": str(meta.get("published_at") or "2026-12-10"),
        "updatedAt": str(meta.get("updated_at") or meta.get("published_at") or "2026-12-10"),
        "tags": meta.get("tags") or [],
        "videoUrl": str(meta.get("video_url") or ""),
        "duration": str(meta.get("duration") or ""),
        "eventDate": str(meta.get("event_date") or ""),
        "eventLocation": str(meta.get("event_location") or "Online"),
        "url": url_path,
        "zhPath": f"{ch['path']}/{slug}",
        "enPath": f"/en{ch['path']}/{slug}",
        "html": html,
        "rawBody": body,
    }


def reload_content_cache() -> dict:
    global _CONTENT_CACHE, _FAQ_CACHE
    store: dict[str, dict] = {"zh": {}, "en": {}}
    for channel, cfg in CHANNELS.items():
        ch_dir = CONTENT_DIR / cfg["dir"]
        if not ch_dir.exists():
            continue
        for lang in ("zh", "en"):
            items = []
            for p in sorted(ch_dir.glob(f"*.{lang}.md")):
                parsed = _parse_markdown_file(p, channel, lang)
                if parsed:
                    items.append(parsed)
            items.sort(key=lambda x: x["publishedAt"], reverse=True)
            store[lang][channel] = items

    faq_path = CONTENT_DIR / "faq.yaml"
    if faq_path.exists():
        _FAQ_CACHE = yaml.safe_load(faq_path.read_text(encoding="utf-8")) or []
    else:
        _FAQ_CACHE = []

    _CONTENT_CACHE = store
    return {
        "zh": {k: len(v) for k, v in store["zh"].items()},
        "en": {k: len(v) for k, v in store["en"].items()},
        "faqGroups": len(_FAQ_CACHE),
    }


def _ensure_loaded() -> None:
    if _CONTENT_CACHE is None or _FAQ_CACHE is None:
        reload_content_cache()


def list_content(channel: str | None = None, lang: str = "zh") -> list[dict]:
    _ensure_loaded()
    lang_map = _CONTENT_CACHE.get("en" if lang == "en" else "zh", {})
    if channel and channel in CHANNELS:
        return list(lang_map.get(channel, []))
    merged = []
    for ch in ("reports", "articles", "videos", "events"):
        merged.extend(lang_map.get(ch, []))
    merged.sort(key=lambda x: x["publishedAt"], reverse=True)
    return merged


def get_content_item(channel: str, slug: str, lang: str = "zh") -> dict | None:
    for item in list_content(channel=channel, lang=lang):
        if item["slug"] == slug:
            return item
    return None


def list_all_content_pairs() -> list[tuple[str, str, str]]:
    """Return [(zh_path, en_path, lastmod)] for sitemap.xml & IndexNow."""
    _ensure_loaded()
    pairs: list[tuple[str, str, str]] = []
    seen = set()
    for ch in ("reports", "articles", "videos", "events"):
        for item in _CONTENT_CACHE["zh"].get(ch, []):
            key = (ch, item["slug"])
            seen.add(key)
            pairs.append((item["zhPath"], item["enPath"], item["updatedAt"]))
        for item in _CONTENT_CACHE["en"].get(ch, []):
            key = (ch, item["slug"])
            if key not in seen:
                pairs.append((item["zhPath"], item["enPath"], item["updatedAt"]))
    return pairs


def get_faq_groups(lang: str = "zh") -> list[dict]:
    _ensure_loaded()
    is_en = lang == "en"
    out = []
    for g in _FAQ_CACHE or []:
        items = []
        for q in g.get("items") or []:
            items.append(
                {
                    "q": q.get("q_en") if is_en else q.get("q_zh"),
                    "a": q.get("a_en") if is_en else q.get("a_zh"),
                }
            )
        out.append(
            {
                "id": g.get("id") or "general",
                "title": g.get("title_en") if is_en else g.get("title_zh"),
                "items": items,
            }
        )
    return out


def build_faq_jsonld(lang: str = "zh") -> str:
    groups = get_faq_groups(lang)
    entities = []
    for g in groups:
        for item in g["items"]:
            entities.append(
                {
                    "@type": "Question",
                    "name": item["q"],
                    "acceptedAnswer": {"@type": "Answer", "text": item["a"]},
                }
            )
    return json.dumps({"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": entities}, ensure_ascii=False)


def build_content_jsonld(item: dict, lang: str = "zh") -> str:
    base = _get_base_url()
    full_url = f"{base}{item['url']}"
    ch = item["channel"]
    ch_cfg = CHANNELS[ch]
    hub_url = f"{base}{'/en' if lang == 'en' else ''}{ch_cfg['path']}"

    breadcrumb = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "BrandCiteLab", "item": f"{base}{'/en/' if lang == 'en' else '/'}"},
            {"@type": "ListItem", "position": 2, "name": item["channelLabel"], "item": hub_url},
            {"@type": "ListItem", "position": 3, "name": item["title"], "item": full_url},
        ],
    }

    if ch == "videos":
        main_obj = {
            "@context": "https://schema.org",
            "@type": "VideoObject",
            "name": item["title"],
            "description": item["summary"],
            "thumbnailUrl": f"{base}/static/assets/img/og-cover.png",
            "uploadDate": _format_iso_datetime(item["publishedAt"]),
            "contentUrl": item["videoUrl"] or full_url,
            "embedUrl": item["videoUrl"] or full_url,
            "transcript": item["rawBody"][:4000],
            "publisher": {"@type": "Organization", "name": "BrandCiteLab", "url": base},
        }
    elif ch == "events":
        main_obj = {
            "@context": "https://schema.org",
            "@type": "Event",
            "name": item["title"],
            "description": item["summary"],
            "startDate": item["eventDate"] or item["publishedAt"],
            "eventAttendanceMode": "https://schema.org/OnlineEventAttendanceMode",
            "location": {"@type": "VirtualLocation", "url": full_url},
            "organizer": {"@type": "Organization", "name": "BrandCiteLab", "url": base},
        }
    elif ch == "reports":
        main_obj = {
            "@context": "https://schema.org",
            "@type": "Report",
            "name": item["title"],
            "headline": item["title"],
            "description": item["summary"],
            "datePublished": item["publishedAt"],
            "dateModified": item["updatedAt"],
            "author": {"@type": "Person", "name": item["author"]},
            "publisher": {"@type": "Organization", "name": "BrandCiteLab", "url": base},
            "mainEntityOfPage": full_url,
        }
    else:
        main_obj = {
            "@context": "https://schema.org",
            "@type": "Article",
            "headline": item["title"],
            "description": item["summary"],
            "datePublished": item["publishedAt"],
            "dateModified": item["updatedAt"],
            "author": {"@type": "Person", "name": item["author"]},
            "publisher": {"@type": "Organization", "name": "BrandCiteLab", "url": base},
            "mainEntityOfPage": full_url,
        }

    return json.dumps([main_obj, breadcrumb], ensure_ascii=False)
