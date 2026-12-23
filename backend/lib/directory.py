"""Owner directory. Resolve related records by stable IDs, never by display name."""
import re
from decimal import Decimal
from fastapi import HTTPException
from lib.ledger import amount, money, received, salary_paid


async def search(db, term):
    if len(term.strip()) < 2:
        return []
    pattern = {"$regex": re.escape(term.strip()), "$options": "i"}
    results = []
    for collection, kind, label, fields in (
        (db.clients, "company", "name", ["name"]),
        (db.assignments, "assignment", "full_name", ["full_name", "employee_id", "mobile"]),
        (db.workers, "worker", "full_name", ["full_name", "mobile"]),
    ):
        query = {"$or": [{field: pattern} for field in fields]}
        for row in await collection.find(query, {"id": 1, label: 1, "employee_id": 1, "company_name": 1, "status": 1}).to_list(12):
            if row.get("id"):
                results.append({"kind": kind, "id": row["id"], "label": row.get(label) or "Unnamed",
                                "detail": " · ".join(filter(None, [row.get("employee_id"), row.get("company_name"), row.get("status")]))})
    return results


async def profile(db, kind, identifier, month):
    if kind == "assignment":
        assignment = await db.assignments.find_one({"id": identifier})
        if not assignment:
            raise HTTPException(404, "Assignment unavailable")
        if assignment.get("worker_id"):
            kind, identifier = "worker", assignment["worker_id"]
    company = kind == "company"
    collection = {"company": db.clients, "worker": db.workers, "assignment": db.assignments}[kind]
    person = await collection.find_one({"id": identifier})
    if not person:
        raise HTTPException(404, "Record unavailable")
    match = {"company_id" if company else "worker_id": identifier}
    selector = {"client_id": identifier} if company else match if kind == "worker" else {"id": identifier}
    assignments = await db.assignments.find(selector, {"_id": 0}).to_list(None)
    ids = {row["id"] for row in assignments}
    companies = {identifier} if company else {a["client_id"] for a in assignments}
    sections = {}

    def add(group, *values):
        sections.setdefault(group, []).append(" · ".join(str(v) for v in values if v is not None and v != ""))

    for a in assignments:
        add("Assignments", a.get("full_name") if company else a.get("company_name"), a.get("employee_id"),
            a.get("role"), a.get("shift"), a.get("status"), a.get("start_date"), a.get("end_date"))
    if kind != "assignment":
        for name, title, fields in [
            ("documents", "Documents", ["title", "status", "expiry_date"]),
            ("recruitment", "Hiring history", ["worker_name" if company else "company_name", "job_title", "stage", "joining_date"]),
        ]:
            for row in await db[name].find(match, {k: 1 for k in fields}).to_list(None):
                add(title, *(row.get(k) for k in fields))
    if company:
        for row in await db.quotations.find(match, {"_id": 0}).to_list(None):
            add("Quotations", row.get("title") or row.get("id"), row.get("status"), row.get("valid_until"))
        for inv in await db.invoices.find(match, {"_id": 0}).to_list(None):
            total = amount(inv["totals"]["total"])
            paid = received(inv)
            add("Invoices and receipts", inv.get("invoice_number"), inv.get("invoice_date"), "Billed ₹" + money(total),
                "Received ₹" + money(paid), "Balance ₹" + money(total - paid))
    attendance = {}
    for cid in companies:
        sheets = await db.attendance.find({"company_id": cid, "attendance_date": {"$regex": "^" + re.escape(month) + "-"}}).to_list(None)
        for sheet in sheets:
            for row in sheet.get("rows", []):
                if not company and row.get("assignment_id") not in ids:
                    continue
                key = (sheet.get("status"), row.get("status"))
                attendance[key] = attendance.get(key, 0) + 1
        registers = await db.payroll.find({"company_id": cid, "month": month}).to_list(None)
        for register in registers:
            for row in register["lines"]:
                aid = row["assignment_id"]
                if not company and aid not in ids:
                    continue
                paid = salary_paid(register, aid)
                advances = sum((amount(p["amount"]) for p in register.get("salary_payments", [])
                                if p["assignment_id"] == aid and p["kind"] == "Advance" and not p.get("voided_at")), Decimal(0))
                add("Salary and advances", row.get("full_name") if company else register.get("company_name"),
                    row.get("employee_id"), "Payable ₹" + money(amount(row["payable"])), "Paid ₹" + money(paid),
                    "Advances included ₹" + money(advances), "Balance ₹" + money(amount(row["payable"]) - paid))
    for (approval, status), count in attendance.items():
        add("Attendance", approval, status, f"{count} staff-days")
    return {"name": person.get("name" if company else "full_name"), "sections": sections}
