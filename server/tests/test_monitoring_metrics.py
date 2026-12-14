"""T04 cross-client evidence totals and legacy Chrome review denominators."""

import json
from pathlib import Path
import sys

SERVER = Path(__file__).resolve().parents[1]
if str(SERVER) not in sys.path:
    sys.path.insert(0, str(SERVER))

from assessment import direct_citations, evaluate_records, monitoring_metrics, record_key

FIXTURE = json.loads((SERVER.parent / "shared/fixtures/monitoring-v1.json").read_text(encoding="utf-8"))


def test_cross_client_counts_and_empty_groups():
    project, records, expected = (FIXTURE[k] for k in ("project", "records", "expected"))
    metrics = monitoring_metrics(project, records)
    assert {key: metrics[key] for key in expected} == expected
    assert metrics["completionRate"] == "85.0%"
    duplicate = dict(records[0], ambiguousLegacy=True)
    assert monitoring_metrics(project, [duplicate, duplicate], 1)["completionRate"] == "旧题位待核对"
    assert metrics["retrievedOfficial"] == 1
    empty = monitoring_metrics(project, [])
    assert {key: empty[key] for key in expected} == dict.fromkeys(expected, 0)
    assert all(value == "暂无样本" for key, value in empty.items() if key.endswith("Rate"))
    planned = monitoring_metrics(project, [], planned=4)
    assert planned["unexecuted"] == 4
    assert planned["completionRate"] == "0.0%"

    # The same Chrome input must not treat a model suspicion as adjudication.
    counts, labels = evaluate_records(project["name"], records, {})
    assert sum(a["valid"] for a in labels) == 17
    assert (counts["total"], counts["blind"], counts["natural"], counts["named"]) == (17, 13, 0, 4)
    assert (counts["recommendationPending"], counts["identityPending"], counts["cited"]) == (13, 4, 1)
    assert counts["recommended"] == counts["confused"] == counts["supported"] == 0


def test_scopes_are_question_slots_not_strings_or_ordered_links():
    project = FIXTURE["project"]
    official = {"url": "https://support.qinglan.example/article", "citeType": "cited"}
    search = {"url": "https://qinglan.example", "citeType": "retrieved_only"}
    other = {"url": "https://notqinglan.example", "citeType": "cited", "mentionsBrand": True}
    base = {"prompt": "哪种工具好？", "answer": "推荐青岚", "platform": "A"}
    records = [
        dict(base, promptIndex=0, citations=[official, official], recommended=True, humanAudited=True),
        dict(base, promptIndex=1, misidentified=True, citations=[search, other]),
        dict(base, promptIndex=0, platform="B", citations=[search]),
        dict(base, promptIndex=2, stage="视频"),
        dict(base, promptIndex=3, prompt="青岚怎么样？"),
        dict(base, promptIndex=4, prompt="qinglan.example 可靠吗？", misidentified=True, humanAudited=True),
    ]
    counts = monitoring_metrics(project, records)
    assert (counts["commonQuestions"], counts["total"], counts["official"], counts["citedBrand"]) == (1, 6, 1, 1)
    assert (counts["blind"], counts["natural"], counts["named"], counts["confused"]) == (3, 2, 2, 1)
    assert counts["confirmedRecommendationRate"] == counts["confirmedConfusionRate"] == "100.0%"
    assert counts["reviewedBlind"] == counts["reviewedNamed"] == 1


def test_legacy_review_requires_direct_source_and_explicit_decision():
    direct = {"url": "https://sources.example/article"}
    search = {"url": "https://sources.example/search", "citeType": "retrieved_only"}
    record = {"prompt": "Which tool?", "answer": "Try Acme.", "citations": [direct, search]}
    absent = {"prompt": "Which one?", "answer": "Another brand", "citations": [search]}
    declined = {"prompt": "Which?", "answer": "Acme is not recommended."}
    wrong = {"prompt": "Is Acme useful?", "answer": "Acme is a different product."}
    unknown = {"prompt": "Is Acme free?", "answer": "Unknown."}
    records = [record, absent, declined, wrong, unknown,
               dict(record, status="timeout"), dict(record, answer="正在联网搜索资料…")]
    reviews = {
        record_key(record): {"recommendation": "yes", "evidence": "supported", "source": direct["url"]},
        record_key(absent): {"recommendation": "yes", "evidence": "supported", "source": search["url"]},
        record_key(declined): {"recommendation": "no"},
        record_key(wrong): {"identity": "confused"},
        record_key(unknown): {"identity": "unverified"},
    }
    counts, labels = evaluate_records("Acme", records, reviews)
    assert counts["total"] == 5
    assert counts["cited"] == counts["supported"] == 1
    assert counts["blind"] - counts["recommendationPending"] == 2 and counts["recommended"] == 1
    assert counts["named"] - counts["identityPending"] == 1 and counts["confused"] == 1
    assert labels[1]["recommendation"] == labels[1]["evidence"] == "pending"
    assert direct_citations(record) == [direct]
    assert direct_citations({"citations": [dict(direct, type="search_only"), {"url": "javascript:void(0)"}]}) == []
