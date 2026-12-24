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
