"""Evidence-scoped assessments for private and shared snapshot views."""
import hashlib
import json
import re
from decimal import Decimal, ROUND_HALF_UP
from urllib.parse import urlsplit


def legacy_record_key(record):
    fields = [record.get(k) for k in ("platform", "promptIndex", "prompt", "answer", "citations")]
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def canonical_citations(citations):
    # Source type and ownership belong to the evidence, display order does not.
    return sorted(citations or [], key=lambda item: json.dumps(item, sort_keys=True))


def record_key(record):
    fields = [record.get(k) for k in ("platform", "promptIndex", "prompt", "answer")]
    fields += [canonical_citations(record.get("citations")), record.get("recordId"), record.get("sampleIndex")]
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def _host(raw):
    if not isinstance(raw, str):
        return ""
    try:
        url = urlsplit(raw)
        if (url.scheme in ("https", "http") and url.hostname and not url.username and not url.password
                and not re.search(r"\s", url.hostname)):
            return url.hostname.casefold()
    except ValueError:
        pass
    return ""


def _direct(citation):
    kind = citation.get("citeType")
    if kind is None:
        kind = citation.get("type")
    return kind in (None, "cited") and citation.get("type") not in ("search", "search_only", "retrieved_only")


def direct_citations(record):
    """Chrome's untyped links predate citeType. Ignore search candidates on both paths."""
    return [
        c for c in record.get("citations") or []
        if isinstance(c, dict) and _host(c.get("url")) and _direct(c)
    ]


def _progress_only(text):
    # Same short, single-progress-sentence rule as shared/metrics/four-dim-scorer.js.
    return (len(text) < 100
            and re.match(r"^(我先|让我先|我来先|正在)(联网|查询|核对|搜索|检索|查一查|查一下)", text)
            and not re.search(r"[。！？]\S", text))


def _text(value):
    return value.strip().casefold() if isinstance(value, str) else ""


def _facts(record, aliases, domains=()):
    question = _text(record.get("prompt", record.get("promptText")))
    answer = _text(record.get("answer", record.get("answerMarkdown")))
    progress = bool(_progress_only(answer)) or record.get("errorCode") == "INCOMPLETE_ANSWER"
    valid = bool(question and answer and aliases and not progress
                 and record.get("status") in (None, "", "success"))
    named = any(a in question for a in (*aliases, *domains))
    mentioned = any(a in answer for a in aliases)
    return valid, named, mentioned, progress


def _percentage(count, denominator):
    if denominator <= 0:
        return "暂无样本"
    # JS Number.toFixed(1) rounds ties up on the binary floating-point value.
    return f"{Decimal(count * 100 / denominator).quantize(Decimal('0.1'), rounding=ROUND_HALF_UP)}%"


def monitoring_metrics(project, records, planned=None):
    """Aggregate effective task results, keeping automatic and confirmed labels separate."""
    aliases = [term for term in map(_text, [project.get("name"), *project.get("aliases", [])]) if term]
    domains = [term for term in map(_text, project.get("ownedDomains", [])) if term]
    rivals = [term for term in map(_text, project.get("competitors", [])) if term]
    planned = len(records) if planned is None else planned
    counts = dict(metricVersion="monitoring-v1", planned=planned, total=0, blind=0, natural=0,
                  neutral=0, neutralMentions=0, named=0, confused=0, official=0, citedBrand=0,
                  commonQuestions=0, timeouts=0, progress=0, recommended=0, reviewedBlind=0,
                  confirmedRecommended=0, reviewedNamed=0, confirmedConfused=0, pending=0, ambiguous=0, uncertain=0,
                  retrievedOfficial=0, titleMatches=0, blocked=0, unexecuted=max(0, planned - len(records)))
    platforms = {}
    questions = {}
    for record in records:
        batch = record.get("batchId") or ""
        platform = _text(record.get("platformKey") or record.get("platform"))
        platforms.setdefault(batch, set()).add(platform)
        valid, named, mentioned, progress = _facts(record, aliases, domains)
        counts["ambiguous"] += record.get("ambiguousLegacy") is True
        counts["uncertain"] += record.get("status") == "uncertain"
        counts["timeouts"] += record.get("status") == "timeout"
        counts["blocked"] += record.get("errorCode") in ("LOGIN_REQUIRED", "CAPTCHA_REQUIRED")
        counts["progress"] += progress
        if not valid:
            continue
        counts["total"] += 1
        slot = next((record[k] for k in ("taskSlot", "promptIndex", "promptId") if record.get(k) is not None), None)
        if slot is not None:
            key = (batch, slot, record.get("sampleIndex") or 1)
            questions.setdefault(key, set()).add(platform)
        confused = record.get("misidentified") is True
        reviewed = record.get("humanAudited") is True
        counts["pending"] += record.get("needsReview") is True and not reviewed
        if named:
            counts["named"] += 1
            counts["confused"] += confused
            counts["reviewedNamed"] += reviewed
            counts["confirmedConfused"] += reviewed and confused
        elif record.get("stage") != "视频":
            counts["blind"] += 1
            correct = record.get("mentioned", mentioned) is True and not confused
            recommended = correct and record.get("recommended") is True
            counts["natural"] += correct
            counts["recommended"] += recommended
            counts["reviewedBlind"] += reviewed
            counts["confirmedRecommended"] += reviewed and recommended
            question = _text(record.get("prompt", record.get("promptText")))
            if not any(rival in question for rival in rivals):
                counts["neutral"] += 1
                counts["neutralMentions"] += correct

        official = retrieved = title_match = False
        for citation in record.get("citations") or []:
            host = _host(citation.get("url")) if isinstance(citation, dict) else ""
            if not host:
                continue
            owned = any(host == domain or host.endswith("." + domain) for domain in domains)
            if _direct(citation):
                official |= owned
                title_match |= any(term in _text(citation.get("title")) for term in aliases)
            else:
                retrieved |= owned
        counts["official"] += official
        counts["citedBrand"] += official or title_match
        counts["titleMatches"] += title_match
        counts["retrievedOfficial"] += retrieved

    counts["commonQuestions"] = sum(group == platforms[key[0]] for key, group in questions.items())
    for rate, numerator, denominator in (
        ("completionRate", "total", "planned"), ("naturalRate", "natural", "blind"),
        ("recommendationRate", "recommended", "blind"), ("confusionRate", "confused", "named"),
        ("confirmedRecommendationRate", "confirmedRecommended", "reviewedBlind"),
        ("confirmedConfusionRate", "confirmedConfused", "reviewedNamed"),
    ):
        counts[rate] = _percentage(counts[numerator], counts[denominator])
    if counts["ambiguous"]:
        counts["completionRate"] = "旧题位待核对"
    return counts


def evaluate_records(brand, records, reviews):
    """Chrome review counts. Pending decisions never enter a confirmed-rate denominator."""
    aliases = [s.strip().casefold() for s in re.split(r"[/|｜]", brand) if s.strip()]
    counts = dict(blind=0, natural=0, recommended=0, recommendationPending=0,
                  named=0, confused=0, identityPending=0, cited=0,
                  supported=0, unsupported=0, total=0)
    assessments = []
    for record in records:
        valid, named, mentioned, _ = _facts(record, aliases)
        key = record_key(record)
        review = reviews.get(key, {})
        links = {c["url"] for c in direct_citations(record)}
        recommendation = review.get("recommendation", "pending")
        identity = review.get("identity", "pending")
        if recommendation == "yes" and (not mentioned or identity == "confused"):
            recommendation = "pending"
        evidence = review.get("evidence", "pending") if review.get("source") in links else "pending"
        if valid:
            counts["total"] += 1
            counts["cited"] += bool(links)
            counts["supported"] += evidence == "supported"
            counts["unsupported"] += evidence == "unsupported"
            if named:
                counts["named"] += 1
                counts["confused"] += identity == "confused"
                counts["identityPending"] += identity not in ("confused", "correct")
            elif record.get("stage") != "视频":
                counts["blind"] += 1
                counts["natural"] += mentioned and identity != "confused"
                counts["recommended"] += recommendation == "yes"
                counts["recommendationPending"] += recommendation == "pending"
        assessments.append({**review, "key": key, "named": named, "mentioned": mentioned,
                            "valid": valid, "recommendation": recommendation,
                            "identity": identity, "evidence": evidence})
    return counts, assessments
