"""Transactional retention for versioned removals. Restore is restricted to the owner."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4
from fastapi import HTTPException
from pymongo.results import DeleteResult

LABELS = {"invoices": "invoice_number", "expenses": "description", "payroll": "company_name",
          "quotations": "number", "shortlists": "name", "documents": "title"}


async def transact(db, operation):
    async with await db.client.start_session() as session:
        return await session.with_transaction(operation)


async def remove(db, name, selector):
    field = LABELS[name]

    async def move(session):
        row = await getattr(db, name).find_one_and_delete(selector, session=session)
        if row is None:
            return DeleteResult({"n": 0}, True)
        label = str(row.get(field) or name)[:160]
        if name == "payroll":
            label += " · " + row["month"]
        await db.recycle.insert_one({
            "id": str(uuid4()), "kind": name, "label": label, "data": row,
            "expires": datetime.now(timezone.utc) + timedelta(days=30),
        }, session=session)
        return DeleteResult({"n": 1}, True)

    return await transact(db, move)


async def prepare_restore(db, name, row, session):
    async def exists(collection, query):
        return await db[collection].find_one(query, {"_id": 1}, session=session)

    def reject(reason):
        raise HTTPException(409, reason)

    company = row.get("company_id")
    if company and not await exists("clients", {"id": company, "archived": {"$ne": True}}):
        reject("Restore the linked company first")
    if row.get("worker_id") and not await exists("workers", {"id": row["worker_id"]}):
        reject("Missing linked worker")
    if name == "shortlists":
        for worker in set(row.get("worker_ids", [])):
            if not await exists("workers", {"id": worker}):
                reject("Shortlist contains a missing worker")
    if name in {"payroll", "expenses", "invoices"}:
        month = row.get("service_month") or row.get("month") or str(
            row.get("invoice_date") or row.get("expense_date") or "")[:7]
        if not month or await exists("settings", {"id": "close:" + month, "closed": True}):
            reject("Check the financial month and reopen it before restoring")
    if name == "invoices" and row.get("locked_attendance_refs"):
        from routers.workforce_phase2 import validate_locked_refs
        period = await db.attendance_periods.find_one({"company_id": company, "month": month}, session=session)
        await validate_locked_refs(company, month, row["locked_attendance_refs"], period or {})
    if name == "payroll":
        if await exists(name, {"company_id": company, "month": month}):
            reject("Another register exists for this company and month")
        ids = {line["assignment_id"] for line in row["lines"]}
        count = await db.assignments.count_documents(
            {"id": {"$in": list(ids)}, "client_id": company}, session=session)
        if count != len(ids):
            reject("Restore linked assignments first")
        if row.get("attendance_refs"):
            sheets = db.attendance.find({"company_id": company, "attendance_date": {"$regex": "^" + month + "-"},
                                         "status": "Approved"}, {"id": 1, "revision": 1}, session=session)
            if row["attendance_refs"] != {s["id"]: s["revision"] async for s in sheets}:
                reject("Attendance changed. Prepare a new register instead")
    if "revision" in row:
        row["revision"] += 1
