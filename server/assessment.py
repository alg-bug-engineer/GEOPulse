"""Evidence-scoped assessments for private and shared snapshot views."""
import hashlib
import json
import re


def record_key(record):
    fields = [record.get(k) for k in ("platform", "promptIndex", "prompt", "answer", "citations")]
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def evaluate_records(brand, records, reviews):
    aliases = [s.strip().casefold() for s in re.split(r"[/|｜]", brand) if s.strip()]
    counts = dict(blind=0, natural=0, recommended=0, recommendationPending=0,
                  named=0, confused=0, identityPending=0, cited=0,
                  supported=0, unsupported=0, total=0)
    assessments = []
    for record in records:
        answer = str(record.get("answer") or "")
        question = str(record.get("prompt") or "")
        key = record_key(record)
        review = reviews.get(key, {})
        named = any(a in question.casefold() for a in aliases)
        mentioned = any(a in answer.casefold() for a in aliases)
        valid = bool(question.strip() and answer.strip() and aliases)
        links = [c for c in record.get("citations", []) if isinstance(c, dict) and c.get("url")]
        recommendation = review.get("recommendation", "pending") if mentioned else "no"
        identity = review.get("identity", "pending")
        evidence = review.get("evidence", "pending")
        if valid:
            counts["total"] += 1
            counts["cited"] += bool(links)
            counts["supported"] += evidence == "supported"
            counts["unsupported"] += evidence == "unsupported"
            if named:
                counts["named"] += 1
                counts["confused"] += identity == "confused"
                counts["identityPending"] += identity == "pending"
            else:
                counts["blind"] += 1
                counts["natural"] += mentioned
                counts["recommended"] += recommendation == "yes"
                counts["recommendationPending"] += recommendation == "pending"
        assessments.append({**review, "key": key, "named": named, "mentioned": mentioned,
                            "valid": valid, "recommendation": recommendation,
                            "identity": identity, "evidence": evidence})
    return counts, assessments
