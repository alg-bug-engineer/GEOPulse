"""Summarize a reviewed platform × prompt × repeat ledger (UTF-8 CSV)."""
import argparse
import csv
import json
from collections import Counter
from pathlib import Path


def ratio(numerator, denominator):
    return {"n": numerator, "N": denominator,
            "pct": round(100 * numerator / denominator, 1) if denominator else None}


def summarize(rows):
    seen = set()
    for row in rows:
        key = row["platform"], row["prompt_id"], row["repeat"]
        if key in seen:
            raise ValueError(f"Repeated observation {key}")
        seen.add(key)

    collected = [r for r in rows if r["snapshot_chars"] != ""]
    originals = [r for r in rows if r["original_chars"] != ""]
    paired = [r for r in collected if r["original_chars"] != ""]
    discovery = [r for r in originals if r["intent"] == "discovery"]
    branded = [r for r in originals if r["intent"] == "branded"]
    discovery = [r for r in discovery if r["brand_mentioned"] in {"0", "1"}]
    mentions = sum(r["brand_mentioned"] == "1" for r in discovery)
    rivals = Counter(name for r in discovery for name in set(filter(None, r["rivals"].split("|"))))
    positions = [int(r["recommendation_rank"]) for r in discovery if r["recommendation_rank"].isdigit()]
    ranked = [r for r in discovery if r["recommendation_rank"] != ""]
    identity = [r for r in branded if r["identity"]]
    links = [r for r in collected if r["snapshot_own_link"] in {"0", "1"}]
    checked_urls = [r for r in paired if r.get("url_overlap", "") != ""]
    overlap = sum(int(r["url_overlap"]) for r in checked_urls)
    anchors = sum(int(r["original_body_anchor_urls"]) for r in checked_urls)
    stored_urls = sum(int(r["snapshot_urls"]) for r in checked_urls)
    own_in_original = [r for r in originals if r.get("original_body_own_link") in {"0", "1"}]
    return {
        "collection": ratio(len(collected), len(rows)),
        "paired_originals": ratio(len(paired), len(rows)),
        "exact_text_among_pairs": ratio(sum(r["body_check"] == "exact" for r in paired), len(paired)),
        "exact_end_to_end": ratio(sum(r["body_check"] == "exact" for r in paired), len(rows)),
        "natural_visibility": ratio(mentions, len(discovery)),
        "tracked_brand_sov": ratio(mentions, mentions + sum(rivals.values())),
        "rival_answer_counts": dict(rivals.most_common()),
        "natural_recommendation_top1": ratio(positions.count(1), len(ranked)),
        "natural_recommendation_top3": ratio(sum(1 <= p <= 3 for p in positions), len(ranked)),
        "owned_url_in_snapshot": ratio(sum(r["snapshot_own_link"] == "1" for r in links), len(links)),
        "owned_url_in_original_body": ratio(sum(r["original_body_own_link"] == "1" for r in own_in_original), len(own_in_original)),
        "snapshot_urls_in_original_anchors": ratio(overlap, stored_urls),
        "original_anchors_in_paired_snapshots": ratio(overlap, anchors),
        "branded_name_present": ratio(sum(r["brand_mentioned"] == "1" for r in branded), len(branded)),
        "branded_identity_confirmed": ratio(sum(r["identity"] == "confirmed" for r in identity), len(identity)),
        "identity_labels": dict(Counter(r["identity"] for r in identity)),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ledger", type=Path)
    args = parser.parse_args()
    with args.ledger.open(encoding="utf-8-sig", newline="") as stream:
        observations = list(csv.DictReader(stream))
    print(json.dumps(summarize(observations), ensure_ascii=False, indent=2))
