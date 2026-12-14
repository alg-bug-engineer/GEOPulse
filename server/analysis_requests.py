"""Credit reservations shared by Chrome analysis and desktop jobs."""
import asyncio
import hashlib
import json
import re
import secrets
import sqlite3
import time

import httpx
from fastapi import HTTPException

import credit_ledger
from release_controls import check_enabled
from db import get_conn
from llm import MATRIX_STAGES_EN, MATRIX_STAGES_ZH, llm_call_ctx
from snapshot_access import SnapshotAccess, check_review, evidence_key

PRICE_VERSION = "cloud-v1"
COST = 1
LEGACY_WINDOW = 300
STALE_AFTER = 300


def _digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _balance(conn, user_id):
    return credit_ledger.balance(conn, user_id)["available"]


def outcome_unknown(exc):
    """Both clients use the underlying transport failure, even when wrapped
    in an HTTP error by the model adapter. Only pre-send faults are safe to retry."""
    cause = exc.__cause__ if isinstance(exc, HTTPException) and exc.__cause__ else exc
    if isinstance(cause, (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout)):
        return False
    return isinstance(cause, (httpx.HTTPError, TimeoutError)) or getattr(exc, "status_code", 0) == 504


def _status(conn, row):
    state = row["state"]
    if state == "reserved" and row["updated_at"] <= int(time.time()) - STALE_AFTER:
        # A worker may have stopped after sending. Never guess that it failed.
        state = "unknown"
    return {
        "requestId": row["request_id"], "state": state,
        "remainingCredits": _balance(conn, row["user_id"]),
        "points": row["points"], "priceVersion": row["price_version"],
        **(json.loads(row["result_json"]) if state == "settled" else {}),
    }


def _find(conn, user_id, request_id):
    return conn.execute("SELECT * FROM analysis_requests WHERE user_id=? AND request_id=?",
                        (user_id, request_id)).fetchone()


def status(user, request_id):
    with get_conn() as conn:
        conn.execute("BEGIN")
        row = _find(conn, user["id"], request_id)
        if not row or row["feature"].startswith("desktop_"):
            raise HTTPException(404, "Analysis request not found")
        if row["snapshot_id"]:
            SnapshotAccess(conn, user).get(row["snapshot_id"])
        return _status(conn, row)


def pending_reconciliation(after=0):
    # A support operator can locate interrupted calls even when the client
    # never received the generated request ID. Do not return prompts or results.
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT id, user_id AS userId, request_id AS requestId, feature, points,
                   price_version AS priceVersion, created_at AS createdAt, error_code AS errorCode
            FROM analysis_requests
            WHERE id>? AND (state='unknown' OR (state='reserved' AND updated_at<=?))
            ORDER BY id LIMIT 100
        """, (after, int(time.time()) - STALE_AFTER))
        return {"items": [dict(row) for row in rows]}


def _reserve(user, feature, payload, header_id, upstream):
    if header_id and payload.requestId and header_id != payload.requestId:
        raise HTTPException(400, "Conflicting request IDs")
    key = payload.requestId if payload.requestId is not None else header_id
    if key is not None and (key in (".", "..") or not re.fullmatch(r"[a-zA-Z0-9_.:-]{1,128}", key)):
        raise HTTPException(422, "Invalid request ID")
    uid = user["id"]
    snapshot = payload.snapshotId if feature == "review" else None
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        now = int(time.time())
        evidence = None
        if snapshot:
            row = SnapshotAccess(conn, user).get(snapshot)
            evidence = check_review(row, payload)
        # Reordering an array or its source chips is not an active redo.
        lang = "en" if payload.lang == "en" else "zh"
        digest = _digest([feature, lang, snapshot, evidence or upstream])
        if key:
            existing = _find(conn, uid, key)
            if existing:
                if existing["input_hash"] != digest:
                    raise HTTPException(409, "Request ID was already used for a different input.")
                return _replay(conn, existing)
        existing = conn.execute("""
            SELECT * FROM analysis_requests WHERE user_id=? AND feature=? AND input_hash=?
            AND (state IN ('reserved','unknown') OR
                 (? AND legacy=1 AND state='settled' AND updated_at>=?))
            ORDER BY id DESC LIMIT 1
        """, (uid, feature, digest, key is None, now - LEGACY_WINDOW)).fetchone()
        if existing:
            return _replay(conn, existing)
        check_enabled("hosted")
        request_id = key or secrets.token_urlsafe(20)
        credit_ledger.reserve(conn, uid, request_id, COST, now)
        conn.execute("""
            INSERT INTO analysis_requests
            (user_id, request_id, legacy, feature, input_hash, snapshot_id, evidence_key, attached,
             points, price_version, state, created_at, updated_at, matrix_lang)
            VALUES (?,?,?,?,?,?,?,?,?,?,'reserved',?,?,?)
        """, (uid, request_id, key is None, feature, digest, snapshot, evidence, bool(snapshot),
              COST, PRICE_VERSION, now, now, lang if feature == "matrix" else None))
    return request_id


def _replay(conn, row):
    data = _status(conn, row)
    if data["state"] == "settled":
        return data
    message = {
        "released": "This request failed. Use a new request ID to retry.",
        "reserved": "Analysis is already in progress.",
        "unknown": "Analysis outcome is pending reconciliation.",
    }[data["state"]]
    raise HTTPException(409, message, headers={
        "X-Request-ID": row["request_id"], "X-Analysis-State": data["state"]
    })


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _validate(feature, result, question):
    """Check all structured output used for billing or persisted as a task."""
    if not isinstance(result, dict) or not _text(result.get("model")):
        raise ValueError("Missing model")
    value = result.get("value")
    if not isinstance(value, dict):
        raise ValueError("Missing output")
    if feature == "matrix":
        items = value.get("questions")
        # The extension discards every question whose stage is not an exact
        # match. Only pre-migration reconciliations lack an original language.
        stages = question["stages"] if question else (*MATRIX_STAGES_ZH, *MATRIX_STAGES_EN)
        if not isinstance(items, list) or not items or any(
            not isinstance(q, dict) or q.get("stage") not in stages or not _text(q.get("prompt")) for q in items
        ):
            raise ValueError("Invalid questions")
    else:
        entities, actions = value.get("entities"), value.get("actions")
        if not isinstance(entities, list) or not entities or not isinstance(actions, list):
            raise ValueError("Invalid review")
        names = {question["target"], *question["competitors"]} - {""}
        answer = question["answer"]
        labels = {"推荐", "提及", "劝退", "未提及", "不确定",
                  "Recommended", "Mentioned", "Discouraged", "Not mentioned", "Uncertain"}
        for entity in entities:
            if (not isinstance(entity, dict) or entity.get("name") not in names
                    or entity.get("label") not in labels):
                raise ValueError("Unexpected entity")
            names.remove(entity["name"])
            quote = entity.get("quote", "")
            if entity["label"] in {"未提及", "Not mentioned"}:
                if quote or entity["name"].casefold() in answer.casefold():
                    raise ValueError("Invalid absence")
            elif not _text(quote) or quote not in answer:
                raise ValueError("Invalid entity excerpt")
        if names or len(actions) > 3:
            raise ValueError("Incomplete review")
        for action in actions:
            if (not isinstance(action, dict)
                    or not all(_text(action.get(k)) for k in ("quote", "target", "change", "retest"))
                    or action["quote"] not in answer):
                raise ValueError("Invalid action evidence")
    data = {"value": value, "model": result["model"]}
    json.dumps(data, allow_nan=False)
    return data


def _finish(conn, row, state, result=None, question=None, error=None):
    if row["state"] not in ("reserved", "unknown"):
        return _replay(conn, row)
    now = int(time.time())
    conn.execute("""
        UPDATE analysis_requests SET state=?, updated_at=?, error_code=?, result_json=? WHERE id=?
    """, (state, now, error, json.dumps(result, ensure_ascii=False) if result else None, row["id"]))
    credit_ledger.finish(conn, row, state, now)
    if state == "settled":
        if row["attached"] and row["snapshot_id"]:
            for act in result["value"]["actions"]:
                conn.execute("""
                    INSERT INTO action_items (user_id, brand, snapshot_id, target, quote, change_desc,
                        retest_prompt, created_at, updated_at, analysis_id) VALUES (?,?,?,?,?,?,?,?,?,?)
                """, (row["user_id"], question["target"], row["snapshot_id"], act["target"], act["quote"],
                      act["change"], act["retest"], now, now, row["id"]))
    return _status(conn, _find(conn, row["user_id"], row["request_id"]))


def _complete(user_id, request_id, *args, **kwargs):
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        return _finish(conn, _find(conn, user_id, request_id), *args, **kwargs)


async def run(user, feature, payload, header_id, instruction, upstream, call):
    key = _reserve(user, feature, payload, header_id, upstream)
    if isinstance(key, dict):
        return key
    uid = user["id"]
    token = llm_call_ctx.set({"user_id": uid, "user_email": user["email"], "feature": feature, "request_id": key})
    try:
        result = await call(instruction, upstream)  # No SQLite transaction spans a remote call.
        result = _validate(feature, result, upstream)
    except (HTTPException, TimeoutError, httpx.HTTPError) as exc:
        unknown = outcome_unknown(exc)
        state = "unknown" if unknown else "released"
        code = 504 if unknown else getattr(exc, "status_code", 502)
        if not unknown and code == 504:
            code = 502
        detail = "Cloud analysis outcome unknown." if unknown else (
            exc.detail if isinstance(exc, HTTPException) and exc.status_code == code else "Failed to reach upstream LLM"
        )
        _complete(uid, key, state, error=code)
        raise HTTPException(code, detail, headers={"X-Request-ID": key, "X-Analysis-State": state}) from exc
    except (ValueError, TypeError, KeyError, IndexError, AttributeError) as exc:
        _complete(uid, key, "released", error=502)
        raise HTTPException(502, "Invalid cloud analysis result.", headers={"X-Request-ID": key}) from exc
    except (Exception, asyncio.CancelledError):
        _complete(uid, key, "unknown", error=500)
        raise
    finally:
        llm_call_ctx.reset(token)
    try:
        return _complete(uid, key, "settled", result, upstream)
    except sqlite3.Error as exc:
        # The external call succeeded. Never release and resend if local
        # settlement failed. A persistent DB outage leaves a stale reservation.
        try:
            _complete(uid, key, "unknown", error=503)
        except sqlite3.Error:
            pass
        raise HTTPException(503, "Analysis outcome is pending reconciliation.", headers={
            "X-Request-ID": key, "X-Analysis-State": "unknown"
        }) from exc


def reconcile(user_id, request_id, outcome, result):
    """An administrator confirms provider evidence. Never invoke the provider here."""
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = _find(conn, user_id, request_id)
        if not row:
            raise HTTPException(404, "Analysis request not found")
        current = _status(conn, row)
        if current["state"] == outcome:
            return current
        if current["state"] != "unknown":
            raise HTTPException(409, "Only uncertain requests can be reconciled.")
        if outcome == "released":
            return _finish(conn, row, "released", error=row["error_code"])
        if row["feature"].startswith("desktop_"):
            from hosted_jobs import reconcile_result
            return _finish(conn, row, "settled", reconcile_result(conn,row,result))
        question = None
        if row["feature"] == "matrix" and row["matrix_lang"]:
            question = {"stages": MATRIX_STAGES_EN if row["matrix_lang"] == "en" else MATRIX_STAGES_ZH}
        if row["feature"] == "review":
            if not row["attached"]:
                raise HTTPException(409, "Original evidence is unavailable.")
            snap = conn.execute("SELECT * FROM snapshots WHERE user_id=? AND id=?",
                                (user_id, row["snapshot_id"])).fetchone()
            competitors = json.loads(snap["competitors_json"])
            for record in json.loads(snap["records_json"]):
                if evidence_key(snap["brand"], competitors, record) == row["evidence_key"]:
                    question = dict(target=snap["brand"], competitors=competitors, answer=record["answer"])
                    break
            if not question:
                raise HTTPException(409, "Original evidence has changed.")
        try:
            result = _validate(row["feature"], result, question)
        except (ValueError, TypeError) as exc:
            raise HTTPException(422, "Invalid reconciliation result.") from exc
        return _finish(conn, row, "settled", result, question)
