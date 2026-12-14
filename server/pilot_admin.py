"""Protected operations for the desktop pilot. No report text or provider payloads."""
import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict

import credit_ledger
import release_controls as controls
import subscription_grants
from auth import require_admin
from db import get_conn


def private(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(prefix="/api/admin/pilot", dependencies=[Depends(require_admin), Depends(private)])


class Toggle(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    enabled: bool


def _rows(conn, sql, *params):
    return [dict(r) for r in conn.execute(sql,params)]


def _workspace(conn, row):
    uid, wid = row["userId"], row["workspaceId"]
    delivery = conn.execute("""SELECT min(first_run_at) firstRunAt, min(first_retest_at) firstRetestAt,
        coalesce(sum(runs),0) runs FROM pilot_run_totals WHERE workspace_id=?""", (wid,)).fetchone()
    # Publication history already survives revocation and source deletion.
    reports = conn.execute("""SELECT COUNT(*) reports, MIN(created_at) firstReportAt,
        MIN(CASE WHEN compare_run_id IS NOT NULL THEN created_at END) firstComparisonAt
        FROM report_versions WHERE workspace_id=?""", (wid,)).fetchone()
    payments = _rows(conn, """SELECT UPPER(o.currency) currency, SUM(o.amount_cents) grossCents,
            SUM(COALESCE(r.adjusted,0)) reversedCents, SUM(o.amount_cents-COALESCE(r.adjusted,0)) netCents
        FROM orders o LEFT JOIN (SELECT order_row,SUM(amount_cents) adjusted FROM payment_reversals
                                  GROUP BY order_row) r ON r.order_row=o.id
        WHERE o.user_id=? AND o.provider IN ('waffo','creem','lemonsqueezy') AND o.amount_cents>0
          AND o.status IN ('paid','refunded','chargeback') GROUP BY UPPER(o.currency)""",uid)
    gifts = conn.execute("""SELECT COALESCE(SUM(e.available),0) FROM credit_lots l
        JOIN credit_entries e ON e.lot_id=l.id WHERE l.kind='admin' AND l.user_id=? AND e.operation='grant'""",
                         (uid,)).fetchone()[0]
    usage = _rows(conn, """SELECT q.feature,q.provider,q.model, COUNT(*) jobs,
        SUM(r.state='settled') settled, SUM(r.state='released') released,
        SUM(r.state IN ('reserved','unknown')) pending,
        SUM(CASE WHEN r.state='settled' THEN r.points ELSE 0 END) points,
        SUM(q.cost_cny) costCny, SUM(q.cost_cny IS NULL) unpriced
        FROM usage_quotes q JOIN analysis_requests r ON r.id=q.analysis_id
        WHERE q.workspace_id=? GROUP BY q.feature,q.provider,q.model ORDER BY q.feature,q.provider,q.model""",wid)
    balance = credit_ledger.balance(conn, uid)
    return {**row, **delivery, **reports, "payments":payments, "usage":usage, "adminCredits":gifts,
            "available":balance["available"], "retained":balance["retained"], "reserved":balance["reserved"]}


@router.get("")
def overview(q: str=Query("", max_length=180), offset: int=Query(0,ge=0), limit: int=Query(30,ge=1,le=100)):
    now = int(time.time())
    with get_conn() as conn:
        conn.execute("BEGIN")
        rows = _rows(conn, """SELECT w.id workspaceId,w.owner_id userId,u.email,u.credits,
            COALESCE((SELECT enabled FROM pilot_access_events WHERE user_id=u.id ORDER BY id DESC LIMIT 1),0) invited
            FROM workspaces w JOIN users u ON u.id=w.owner_id
            WHERE instr(lower(u.email),lower(?)) OR w.id=? OR CAST(w.owner_id AS TEXT)=?
            ORDER BY invited DESC,w.owner_id DESC LIMIT ? OFFSET ?""", q.strip(),q.strip(),q.strip(),limit+1,offset)
        alerts = {
            "ledger":credit_ledger.discrepancies(conn),
            "payments":_rows(conn,"""SELECT reason, COUNT(*) count FROM webhook_events
                WHERE outcome='pending' GROUP BY reason ORDER BY count DESC"""),
            "jobs":conn.execute("""SELECT COUNT(*) FROM analysis_requests WHERE state='unknown'
                OR (state='reserved' AND updated_at<?)""",(now-600,)).fetchone()[0],
            "grants":conn.execute("""SELECT COUNT(*) FROM subscription_grants WHERE
                grant_at<=? AND posted_at IS NULL AND stopped_at IS NULL""",(now,)).fetchone()[0],
        }
        return dict(workspaces=[_workspace(conn,r) for r in rows[:limit]], hasMore=len(rows)>limit,
                    controls={key:{"enabled":controls.is_enabled(key),"locked":not controls.environment_enabled(key)}
                              for key in controls.CONTROLS},
                    alerts=alerts,pilotOnly=controls.pilot_only(),
                    checkoutInviteOnly=controls.pilot_only(desktop=False),generatedAt=now)


@router.get("/support")
def support(userId: int=Query(0,ge=0), before: int=Query(0,ge=0)):
    with get_conn() as conn:
        conn.execute("BEGIN")
        jobs = _rows(conn,"""SELECT request_id requestId,user_id userId,feature,points,state,updated_at updatedAt
            FROM analysis_requests WHERE state IN ('unknown','reserved') AND (?=0 OR user_id=?)
            ORDER BY updated_at LIMIT 100""",userId,userId)
        notices = _rows(conn,"""SELECT event_id eventId,user_id userId,provider,event_type eventType,
            order_id orderId,outcome,reason,processed_at processedAt FROM webhook_events
            WHERE ((?=0 AND outcome='pending') OR user_id=?) ORDER BY processed_at DESC LIMIT 100""",userId,userId)
        entries = _rows(conn,"""SELECT e.id,l.kind,e.operation,e.reference,e.available,e.reserved,e.created_at createdAt
            FROM credit_entries e JOIN credit_lots l ON e.lot_id=l.id
            WHERE l.user_id=? AND (?=0 OR e.id<?) ORDER BY e.id DESC LIMIT 100""",userId,before,before)
        return dict(jobs=jobs,payments=notices,entries=entries)


@router.put("/controls/{capability}")
def release(capability: Literal["writes","sharing","public_reads","hosted","checkout"], data: Toggle, admin=Depends(require_admin)):
    if data.enabled and not controls.environment_enabled(capability):
        raise HTTPException(409, "Service paused in deployment configuration.")
    with get_conn() as conn:
        conn.execute("INSERT INTO release_events(capability,enabled,actor,created_at) VALUES(?,?,?,?)",
                     (capability,data.enabled,admin["id"],int(time.time())))
    return {"enabled":controls.is_enabled(capability)}


@router.put("/members/{user_id}")
def access(user_id: int, data: Toggle, admin=Depends(require_admin)):
    with get_conn() as conn:
        if not conn.execute("SELECT 1 FROM workspaces WHERE owner_id=?", (user_id,)).fetchone():
            raise HTTPException(404, "Workspace not found.")
        conn.execute("INSERT INTO pilot_access_events(user_id,enabled,actor,created_at) VALUES(?,?,?,?)",
                     (user_id,data.enabled,admin["id"],int(time.time())))
    return {"invited":data.enabled}


@router.post("/settle-due")
def settle_due():
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        return {"posted":subscription_grants.post_due(conn,int(time.time()))}
