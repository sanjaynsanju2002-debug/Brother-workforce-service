"""Owner-only operational diagnostics. Never return credentials or full connection URIs."""

import os
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from fastapi import APIRouter, Depends, Request, Response, HTTPException
from lib.auth import require_owner
from lib.client_assets import logo_coverage
from lib.integrity import integrity
from lib.db import db

router = APIRouter(prefix="/admin/system", dependencies=[Depends(require_owner)])


@router.get("/status")
async def system_status():
    host = urlsplit(os.environ.get("MONGO_URL", "")).hostname
    deliveries = (
        await db.attendance_report_deliveries.find(
            {},
            {
                "_id": 0,
                "report_date": 1,
                "status": 1,
                "updated_at": 1,
            },
        )
        .sort("updated_at", -1)
        .limit(10)
        .to_list(10)
    )
    cutoff = datetime.now(timezone.utc) - timedelta(days=365)
    return {
        "logo_coverage": await logo_coverage(db),
        "integrity": await integrity(db),
        "database_host": host or "Not available",
        "database_name": os.environ.get("DB_NAME", ""),
        "job_ids": [
            d["id"] for d in await db.jobs.find({}, {"id": 1, "_id": 0}).to_list(1000)
        ],
        "jobs_total": await db.jobs.count_documents({}),
        "release": os.environ.get("RENDER_GIT_COMMIT", "local"),
        "attendance_deliveries": deliveries,
        "recruitment_review_count": await db.workers.count_documents(
            {"created_at": {"$lt": cutoff}, "source": {"$ne": "Talent Bank"}}
        ),
        "review_note": "Review older recruitment profiles for continuing relevance. No automatic deletion is performed.",
        "backup_note": "Business ZIP restore adds missing records only. Verify database snapshots and attachment recovery separately.",
    }


# Only these counts are exposed. Never return device tokens, visitor paths or access records.
RECOVERY_COLLECTIONS = (
    "attendance_report_deliveries",
    "attendance_reminder_devices",
    "employee_portal_access",
    "invoice_counters",
    "visits",
    "journey_events",
)


@router.get("/recovery-counts")
async def recovery_counts():
    from fastapi import HTTPException

    try:
        counts = {
            name: await db[name].count_documents({}) for name in RECOVERY_COLLECTIONS
        }
    except Exception as exc:
        raise HTTPException(503, "Database counts unavailable. Try again.") from exc
    return {"checked_at": datetime.now(timezone.utc), "counts": counts}


@router.get("/security")
async def security_state(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    owner = await db.settings.find_one({"id": "admin"}) or {}
    sessions = await db.admin_sessions.find(
        {"role": "owner", "expires_at": {"$gt": datetime.now(timezone.utc)}}
    ).to_list(100)
    return {
        "enabled": bool(owner.get("totp_secret")),
        "remaining": len(owner.get("recovery_hashes", [])),
        "sessions": [
            {
                "current": s["token_hash"] == request.state.session_hash,
                "scope": s.get("scope", "admin"),
                "created": s["created_at"].replace(tzinfo=timezone.utc),
            }
            for s in sessions
        ],
    }


@router.post("/security/{action}")
async def change_security(
    action: str, request: Request, response: Response, body: dict
):
    from lib.owner_security import begin, confirm, recent

    response.headers["Cache-Control"] = "no-store"
    token = request.state.session_hash
    if action == "rotate":
        from lib.owner_security import rotate
        from lib.submission_limits import limit_submission
        await limit_submission(db, request, "rotate", limit=5)
        return await rotate(db, token, str(body.get("code", "")).strip())
    if action == "begin":
        return await begin(db, token)
    if action == "confirm":
        await confirm(db, token, str(body.get("code", "")).strip())
    elif action == "revoke":
        await recent(db, token)
        await db.admin_sessions.delete_many(
            {"role": "owner", "token_hash": {"$ne": token}}
        )
    else:
        raise HTTPException(404, "Unknown action")
    return {"ok": True}


from pydantic import BaseModel, Field


class Worksite(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    radius: int = Field(ge=50, le=5000)


@router.put("/worksite/{company}")
async def worksite(company: str, site: Worksite | None = None):
    if not await db.clients.find_one({"id": company}):
        raise HTTPException(404, "Unknown company")
    key = {"_id": "site:" + company}
    if site is None:
        await db.settings.delete_one(key)
    else:
        await db.settings.update_one(key, {"$set": {"site": site.model_dump(), "id": key["_id"]}}, upsert=True)
    return {"ok": True}


@router.get("/bin")
async def bin_list():
    rows = await db.recycle.find({"expires":{"$gt":datetime.now(timezone.utc)}},{"_id":0,"id":1,"kind":1,"label":1,"expires":1}).sort("expires",-1).to_list(500)
    return rows


@router.post("/bin/{kind}/{identifier}")
async def recycle(kind:str, identifier:str):
    from lib.recycle import LABELS, prepare_restore
    from uuid import uuid4
    from lib.workforce import sync_worker_status, check_employee_id
    from pymongo.errors import DuplicateKeyError
    if kind not in {"assignments","company_requests","restore"}:
        raise HTTPException(404,"Unknown record category")
    now=datetime.now(timezone.utc)
    async def move(session):
        if kind=="restore":
            saved=await db.recycle.find_one({"id":identifier,"expires":{"$gt":now}},session=session)
            if not saved or saved["kind"] not in {"assignments","company_requests",*LABELS}:
                raise HTTPException(404,"Record unavailable or expired")
            name=saved["kind"]
            doc=saved["data"]
            if await db[name].find_one({"id":doc["id"]},session=session):
                raise HTTPException(409,"An existing record has this ID")
            if name=="assignments":
                if not await db.clients.find_one({"id":doc["client_id"],"archived":{"$ne":True}},session=session):
                    raise HTTPException(409,"Restore the company first")
                if doc.get("worker_id") and not await db.workers.find_one({"id":doc["worker_id"]},session=session):
                    raise HTTPException(409,"Missing worker")
                await check_employee_id(db,doc["client_id"],doc.get("employee_id"))
                doc["attendance_access_enabled"]=False
                doc["attendance_access_version"]=doc.get("attendance_access_version",0)+1
            if name in LABELS:
                await prepare_restore(db,name,doc,session)
            await db[name].insert_one(doc,session=session)
            await db.recycle.delete_one({"_id":saved["_id"]},session=session)
        else:
            name=kind
            if kind=="assignments":
                for group,key in (("attendance","rows.assignment_id"),("payroll","lines.assignment_id"),("attendance_requests","assignment_id"),("employee_requests","assignment_id")):
                    if await db[group].find_one({key:identifier},{"_id":1},session=session):
                        raise HTTPException(409,"Assignment has history. Mark it completed instead.")
            doc=await db[name].find_one_and_delete({"id":identifier},session=session)
            if not doc:
                raise HTTPException(404,"Record no longer available")
            if name=="assignments":
                for key in ("attendance_pin_hash","attendance_pin_salt"):
                    doc.pop(key,None)
                await db.employee_attendance_sessions.delete_many({"assignment_id":identifier},session=session)
            await db.recycle.insert_one({"id":str(uuid4()),"kind":name,"label":doc.get("full_name") or doc.get("company_name") or "Enquiry","data":doc,"expires":now+timedelta(days=30)},session=session)
        return doc.get("worker_id") if name=="assignments" else None
    try:
        async with await db.client.start_session() as session:
            worker=await session.with_transaction(move)
    except DuplicateKeyError:
        raise HTTPException(409,"An existing record conflicts with this entry")
    if worker:
        await sync_worker_status(db,worker)
    return {"ok":True}
