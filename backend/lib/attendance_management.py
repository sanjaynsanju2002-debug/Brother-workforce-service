"""Shared attendance mutation protection and audit history."""
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import uuid4, uuid5, NAMESPACE_URL

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError


def period_id(company, month):
    return str(uuid5(NAMESPACE_URL, f"bws:attendance-period:{company}:{month}"))


def utcnow():
    return datetime.now(timezone.utc).isoformat()


@asynccontextmanager
async def period_guard(db, company, month, *, allow_locked=False):
    """Serialize all register and period changes, including concurrent API workers.

    A crashed writer fails closed; it must be investigated before resetting the guard.
    """
    coll = db["attendance_periods"]
    pid = period_id(company, month)
    if not await coll.find_one({"_id": pid}):
        try:
            await coll.insert_one({"_id": pid, "id": pid, "company_id": company, "month": month,
                                   "locked": False, "writer": None, "history": []})
        except DuplicateKeyError:
            pass
    writer = str(uuid4())
    query = {"_id": pid, "writer": None}
    if not allow_locked:
        query["locked"] = {"$ne": True}
    result = await coll.update_one(query, {"$set": {"writer": writer}})
    if not result.matched_count:
        record = await coll.find_one({"_id": pid})
        if record and record.get("locked") and not allow_locked:
            raise HTTPException(409, "This attendance month is locked. Ask the owner to unlock it.")
        raise HTTPException(409, "Attendance month is being updated. Retry shortly; contact support if this persists.")
    try:
        yield await coll.find_one({"_id": pid})
    finally:
        await coll.update_one({"_id": pid, "writer": writer}, {"$set": {"writer": None}})


def audit_event(existing, values, actor, action, reason="", request_id=None):
    fields = ("status", "shift", "overtime_hours", "check_in_at", "check_out_at",
              "attendance_auto_approved_at", "attendance_manager_approved_at")
    old = {r["assignment_id"]: r for r in (existing or {}).get("rows", [])}
    new = {r["assignment_id"]: r for r in values.get("rows", [])}
    changes = []
    for aid in sorted(old.keys() | new.keys()):
        before, after = old.get(aid, {}), new.get(aid, {})
        delta = {field: {"before": before.get(field), "after": after.get(field)}
                 for field in fields if before.get(field) != after.get(field)}
        if delta:
            changes.append({"assignment_id": aid, "employee_id": (after or before).get("employee_id"),
                            "full_name": (after or before).get("full_name"), "fields": delta})
    return {"timestamp": utcnow(), "actor": actor, "action": action, "reason": reason,
            "request_id": request_id, "revision": (existing or {}).get("revision", 0) + 1,
            "sheet_status_before": (existing or {}).get("status"), "sheet_status_after": values.get("status"),
            "notes_before": (existing or {}).get("notes"), "notes_after": values.get("notes"), "changes": changes}
