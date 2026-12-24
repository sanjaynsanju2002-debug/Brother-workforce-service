"""Owner directory. Resolve related records by stable IDs, never by display name."""
import re
from decimal import Decimal
from fastapi import HTTPException
from lib.ledger import amount, money, received, salary_paid, salary_position


async def search(db, term, page=None):
    if len(term.strip()) < 2:
        return [] if page is None else {"items": [], "more": False}
    more = False
    size = 12
    pattern = {"$regex": re.escape(term.strip()), "$options": "i"}
    results = []
    for collection, kind, label, fields in (
        (db.clients, "company", "name", ["name"]),
        (db.assignments, "assignment", "full_name", ["full_name", "employee_id", "mobile"]),
        (db.workers, "worker", "full_name", ["full_name", "mobile"]),
    ):
        query = {"$or": [{field: pattern} for field in fields]}
        cursor = collection.find(query, {"id": 1, label: 1, "employee_id": 1, "company_name": 1, "status": 1})
        rows = await cursor.sort("id", 1).skip(((page or 1) - 1) * size).to_list(size + 1)
        more = more or len(rows) > size
        for row in rows[:size]:
            if row.get("id"):
                results.append({"kind": kind, "id": row["id"], "label": row.get(label) or "Unnamed",
                                "detail": " · ".join(filter(None, [row.get("employee_id"), row.get("company_name"), row.get("status")]))})
    docs = await db.invoices.find({"$or":[{field:pattern} for field in ["invoice_number","payments.reference"]],"company_id":{"$ne":None}},
        {"company_id":1,"invoice_number":1,"client_name":1}).sort("id",1).skip(((page or 1)-1)*size).to_list(size+1)
    more=more or len(docs)>size
    for doc in docs[:size]:
        company_id=doc.get("company_id")
        if company_id and not any(r["kind"]=="company" and r["id"]==company_id for r in results):
            results.append({"kind":"company","id":company_id,"label":doc.get("client_name") or "Company","detail":"Invoice "+str(doc.get("invoice_number",""))})
    return results if page is None else {"items": results, "more": more}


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

    if kind=="worker":
        add("Profile", person.get("education"), person.get("skills"), person.get("experience"), person.get("status"))
        add("Resume", "On file" if person.get("resume_filename") else "No attachment")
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
    if not company and ids:
        for collection, label in (("attendance_requests", "Attendance requests"),
                                  ("employee_requests", "Employee requests")):
            fields = {"_id": 0, "kind": 1, "status": 1, "state": 1, "attendance_date": 1,
                      "created_at": 1, "approved_status": 1, "category": 1}
            for row in await db[collection].find({"assignment_id": {"$in": list(ids)}}, fields).to_list(None):
                add(label, row.get("attendance_date") or str(row.get("created_at") or "")[:10],
                    row.get("kind") or row.get("category"), row.get("state") or row.get("status"),
                    row.get("approved_status"))
    for (approval, status), count in attendance.items():
        add("Attendance", approval, status, f"{count} staff-days")
    return {"name": person.get("name" if company else "full_name"), "sections": sections}


async def month_summary(db, company_id, month):
    """Read-only handoff report. Never infer rates or change an attendance lock."""
    from lib.months import service_month
    if not await db.clients.find_one({"id": company_id}):
        raise HTTPException(404, "Company unavailable")
    match = {"company_id": company_id}
    cycle = {**match, "month": month}
    period = await db.attendance_periods.find_one(cycle)
    sheets = await db.attendance.find({**match, "attendance_date": {"$regex": "^" + re.escape(month) + "-"}}).to_list(None)
    approved = {s["id"]: s["revision"] for s in sheets if s["status"] == "Approved"}
    registers = await db.payroll.find(cycle).to_list(None)
    invoices = [i for i in await db.invoices.find(match).to_list(None) if service_month(i) == month]
    checks = []
    if len(registers) > 1:
        checks.append("Multiple saved payroll registers found. Reconcile before payment.")
    for register in registers:
        lines = register.get("lines", [])
        if lines and sum((amount(line["payable"]) for line in lines), Decimal(0)) != amount(register["totals"]["payable"]):
            checks.append("Salary lines do not match the register total. Check payroll before payment.")
        if any(salary_paid(register, line["assignment_id"]) > amount(line["payable"]) for line in lines):
            checks.append("Payments exceed a salary line. Review advances and payments.")
    if any(received(i) > amount(i["totals"]["total"]) for i in invoices):
        checks.append("Receipts exceed an invoice total. Review credits before collecting balances.")
    if not approved:
        checks.append("No approved attendance.")
    if len(sheets) != len(approved):
        checks.append("Some attendance is still in draft.")
    if not period or not period.get("locked"):
        checks.append("Attendance is not locked.")
    if not registers:
        checks.append("No payroll register saved.")
    if any(not p.get("attendance_refs") for p in registers):
        checks.append("Manual payroll needs an attendance comparison.")
    if any(p.get("attendance_refs") and p["attendance_refs"] != approved for p in registers):
        checks.append("Payroll references an earlier attendance revision.")
    if any(i.get("locked_attendance_refs") and i["locked_attendance_refs"] != approved for i in invoices):
        checks.append("An invoice references an earlier attendance revision.")
    if invoices:
        checks.append("Review existing invoices before preparing another for this month.")
    else:
        checks.append("No invoice linked to this service month.")
    agency = [p for p in registers if p.get("cost_responsibility", "Agency") == "Agency"]
    billed = sum((amount(i["totals"]["total"]) for i in invoices), Decimal(0))
    collected = sum((received(i) for i in invoices), Decimal(0))
    payable = sum((amount(p["totals"]["payable"]) for p in agency), Decimal(0))
    paid = sum((salary_paid(p) for p in agency), Decimal(0))
    balances = [amount(i["totals"]["total"]) - received(i) for i in invoices]
    wages = salary_position(agency)
    if amount(wages["salary_unallocated"]):
        checks.append("Some payments are not linked to a salary line. Reconcile before paying.")
    return {"approved": len(approved), "saved": len(sheets), "checks": checks,
            "invoices": [i["invoice_number"] for i in invoices], "registers": len(registers),
            "billed": money(billed), "received": money(collected), "outstanding": money(sum(max(b, 0) for b in balances)),
            "client_credit": money(sum(max(-b, 0) for b in balances)),
            "payable": money(payable), "paid": money(paid), **wages}
