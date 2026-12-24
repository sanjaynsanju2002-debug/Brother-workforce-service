"""Owner-only work queue, review evidence and commercial quotations.

Reviews are attestations against a source snapshot, not ledger locks. Generating
an invoice draft never creates an invoice or records a payment.
"""
import calendar
import hashlib
import json
from datetime import date, timedelta
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from starlette.concurrency import run_in_threadpool
from lib.auth import require_owner
from lib.close import closed, contributions, register_checks
from lib.db import db
from lib.enquiries import due_enquiries
from lib.invoices import InvoiceInput, InvoiceLine, InvoiceProfile, InvoiceTotals, calculate_invoice
from lib.ledger import amount, money, received, salary_position, today
from lib.months import MONTH_PATTERN, month_label
from lib.quotation_exports import export_quotation_pdf
from models.workflows import WorkTaskInput, WorkTask, ReviewInput, MonthReview, QuoteInput, Quote
from routers import operations

router = APIRouter(prefix="/admin/workflows", dependencies=[Depends(require_owner)])
STEPS = {"attendance": ("Review attendance", "attendance"), "payroll": ("Review payroll", "payroll"),
         "billing": ("Review invoices", "invoices"), "payments": ("Review receipts and salary payments", "salary-payments"),
         "banking": ("Review bank reconciliation", "banking"), "reports": ("Review financial reports", "profit-loss")}


async def write(collection, record_id, values, revision):
    # Reuse the existing optimistic-write implementation with this module's DB.
    # In production both handles are identical; tests patch both explicitly.
    return await operations.write_record(collection, record_id, values, revision)


@router.get("/tasks")
async def tasks():
    return await db.work_tasks.find({}, {"_id": 0}).sort([("status", 1), ("due_date", 1)]).to_list(2000)


@router.put("/tasks/{task_id}", response_model=WorkTask)
async def save_task(task_id: UUID, payload: WorkTaskInput, request: Request):
    existing = await db.work_tasks.find_one({"id": str(task_id)})
    from datetime import datetime, timezone
    finished = payload.status == "Done"
    values = {**payload.model_dump(mode="json", exclude={"revision"}),
              "completed_at": ((existing or {}).get("completed_at") or datetime.now(timezone.utc).isoformat()) if finished else None,
              "completed_by": ((existing or {}).get("completed_by") or request.state.admin["name"]) if finished else None}
    return await write("work_tasks", str(task_id), values, payload.revision)


@router.get("/daily")
async def daily():
    o = await operations.overview()
    new_applications = await db.workers.count_documents({"source": {"$ne": "Talent Bank"}, "status": "New"})
    pending_enquiries = await db.company_requests.count_documents({"status": "Pending"})
    callbacks = await db.company_requests.count_documents(due_enquiries(o["date"]))
    generated = []
    for name, count, title, tab in (("new-applications", new_applications, "New worker applications", "workers"),
        ("pending-enquiries", pending_enquiries, "Pending company enquiries", "requests"),
        ("enquiry-callbacks", callbacks, "Company follow-ups due or overdue", "requests"),
        ("attendance", o["unmarked"] + o["draft_sheets"], "Review today’s attendance", "attendance"),
        ("staffing", o["shortages"], "Fill open workforce requirements", "requirements"),
        ("documents", o["missing_documents"], "Follow up missing documents", "documents")):
        if count:
            detail = "1 item needs attention" if count == 1 else f"{count} items need attention"
            generated.append({"id": name, "title": title, "detail": detail, "date": o["date"], "tab": tab})
    if amount(o["salary_balance"]) > 0:
        generated.append({"id": "salary", "title": "Review salary balances", "detail": f'{o["salary_balance"]} INR unpaid in this month’s saved registers', "date": o["date"], "tab": "salary-payments"})
    if amount(o.get("salary_unallocated")) or amount(o.get("salary_excess")):
        generated.append({"id": "reconcile-salary", "title": "Reconcile salary payments",
                          "detail": "Review overpayments or unlinked payments before issuing wages.",
                          "date": o["date"], "tab": "salary-payments"})
    pending_requests = await db.employee_requests.count_documents({"status": "Pending"})
    if pending_requests:
        generated.append({"id": "employee-requests", "title": "Review employee requests", "detail": f"{pending_requests} pending leave or query requests", "date": o["date"], "tab": "employee-services"})
    generated.extend({**item, "id": item["kind"] + ":" + item["id"], "detail": item["kind"]} for item in o["reminders"])
    return {"date": o["date"], "generated": generated, "tasks": await tasks()}


async def review_evidence(month):
    first = month + "-01"
    last = f"{month}-{calendar.monthrange(int(month[:4]), int(month[5:]))[1]:02d}"
    period = {"$gte": first, "$lte": last}
    source = {}
    source["assignments"] = await db.assignments.find({}, {"_id": 0, "attendance_pin_hash": 0, "attendance_pin_salt": 0}).to_list(None)
    source["clients"] = await db.clients.find({}, {"_id": 0}).to_list(None)
    source["attendance"] = await db.attendance.find({"attendance_date": period}, {"_id": 0}).to_list(None)
    source["payroll"] = await db.payroll.find({"month": month}, {"_id": 0}).to_list(None)
    all_invoices = await db.invoices.find({}, {"_id": 0}).to_list(None)
    source["invoices"] = [i for i in all_invoices if i.get("service_month") == month or any(p.get("payment_date", "").startswith(month) for p in i.get("payments", [])) or (not i.get("service_month") and i.get("invoice_date", "").startswith(month))]
    for collection, query in (("expenses", {"month": month}), ("bank_accounts", {}), ("bank_periods", {"month": month}),
        ("bank_statement_rows", {"month": month}), ("bank_entries", {"month": month}), ("bank_links", {}),
        ("balance_sheets", {"month": month}), ("capital_contributions", {"month": month})):
        source[collection] = await db[collection].find(query, {"_id": 0, "bill_data": 0}).to_list(None)
    # Stable sorted rows mean merely reordering database results never invalidates review.
    fingerprint = hashlib.sha256(json.dumps({"as_of": min(last, today()), "sources": {k: sorted(v, key=lambda row: str(row.get("id", ""))) for k, v in source.items()}}, sort_keys=True, default=str).encode()).hexdigest()
    active_companies = {c["id"] for c in source["clients"] if not c.get("archived")}
    roster = [a for a in source["assignments"] if a.get("client_id") in active_companies and not a.get("company_archived")]
    sheets = {(s["company_id"], s["attendance_date"]): s for s in source["attendance"]}
    missing = 0
    day = date.fromisoformat(first)
    cutoff = min(last, today())
    while day.isoformat() <= cutoff:
        d = day.isoformat()
        for a in roster:
            if not operations.active_on(a, d):
                continue
            sheet = sheets.get((a["client_id"], d))
            rows = {r["assignment_id"]: r for r in sheet.get("rows", [])} if sheet else {}
            if not sheet or sheet.get("status") != "Approved" or rows.get(a["id"], {}).get("status", "Unmarked") == "Unmarked":
                missing += 1
        day += timedelta(days=1)
    approved = [s for s in source["attendance"] if s.get("status") == "Approved"]
    linked = {c: {s["id"]: s["revision"] for s in approved if s["company_id"] == c} for c in {s["company_id"] for s in approved}}
    payrolls = source["payroll"]
    manual = sum(not p.get("attendance_refs") for p in payrolls)
    stale = sum(bool(p.get("attendance_refs")) and p["attendance_refs"] != linked.get(p["company_id"], {}) for p in payrolls)
    payroll_companies = {p["company_id"] for p in payrolls}
    needing_payroll = len(set(linked) - payroll_companies)
    period_invoices = [i for i in source["invoices"] if i.get("service_month") == month]
    legacy = sum(not i.get("service_month") for i in source["invoices"])
    receipts = sum((amount(p["amount"]) for i in all_invoices for p in i.get("payments", []) if not p.get("voided_at") and p.get("payment_date", "").startswith(month)), amount(0))
    wages = salary_position(p for p in payrolls if p.get("cost_responsibility") != "Client")
    balances = wages["salary_due"]
    warning = ""
    if amount(wages["salary_excess"]) or amount(wages["salary_unallocated"]):
        warning = f' Reconcile {wages["salary_excess"]} INR in overpayments and {wages["salary_unallocated"]} INR in unlinked payments before paying.'
    bank_periods = {p["account_id"]: p for p in source["bank_periods"]}
    accounts = [a for a in source["bank_accounts"] if a["opening_date"] <= last]
    unreviewed = sum(not bank_periods.get(a["id"], {}).get("reviewed") for a in accounts)
    # Bank source fingerprints are verified by the existing reconciliation editor.
    details = {
        "attendance": f"{len(source['attendance'])} saved days; {missing} employee-days without complete approved attendance through {cutoff}. Holidays and weekly offs also require an explicit status.",
        "payroll": f"{len(payrolls)} registers; {needing_payroll} companies with approved attendance but no register; {manual} manual registers; {stale} outdated attendance links. Review included employees and deductions.",
        "billing": f"{len(period_invoices)} invoices for this service month; {legacy} invoices dated this month have no service month. Check each client’s billing terms and quantities; a count alone cannot establish complete billing.",
        "payments": f"Client receipts dated this month: {money(receipts)} INR. Unpaid net wages in this month’s agency registers: {money(balances)} INR. Review receipt dates, advances and remaining balances.{warning}",
        "banking": f"{len(accounts)} bank accounts; {unreviewed} without a saved reviewed reconciliation. Open each bank reconciliation to check differences and transactions changed since its last review.",
        "reports": f"{len(source['expenses'])} expense records; {len(source['balance_sheets'])} saved balance sheets. Review profit, balances, opening amounts and supporting documents before completing the month review.",
    }
    saved = await db.month_reviews.find({"month": month}, {"_id": 0}).to_list(None)
    by_step = {r["step"]: r for r in saved}
    steps = [{"id": k, "title": title, "tab": tab, "detail": details[k], "record": by_step.get(k),
              "reviewed": by_step.get(k, {}).get("fingerprint") == fingerprint} for k, (title, tab) in STEPS.items()]
    return {"register_checks":register_checks(payrolls), "contributions":contributions(payrolls,period_invoices), "closed":await closed(month), "month": month, "fingerprint": fingerprint, "period_ended": last < today(), "steps": steps,
            "completed": last < today() and all(s["reviewed"] for s in steps)}


@router.get("/month-review")
async def month_review(month: str = Query(pattern=MONTH_PATTERN)):
    return await review_evidence(month)


@router.put("/month-review/{month}/{step}", response_model=MonthReview)
async def save_month_review(month: str, step: str, payload: ReviewInput, request: Request):
    import re
    if not re.fullmatch(MONTH_PATTERN, month) or step not in STEPS:
        raise HTTPException(422, "Choose a valid month and review step")
    evidence = await review_evidence(month)
    if evidence["fingerprint"] != payload.fingerprint:
        raise HTTPException(409, "Business records changed. Refresh the checklist and review the new figures before confirming.")
    return await write("month_reviews", operations.key("review", month, step), {
        "month": month, "step": step, "fingerprint": payload.fingerprint, "notes": payload.notes, "reviewed_by": request.state.admin["name"]}, payload.revision)


def quote_invoice(q: QuoteInput, c: dict, month: str, supplier=None):
    day = date.fromisoformat(today())
    billing_mode = q.billing_mode
    category = "Workforce services"
    fixed_fee = None
    if q.service_type == "one_time_recruitment":
        billing_mode = "placement_services"
        category = "Recruitment & placement"
    elif q.service_type == "managed_staffing":
        billing_mode = "managed_services"
        if q.service_fee_per_worker is not None:
            fixed_fee = q.service_fee_per_worker * sum(line.quantity for line in q.lines)
    return InvoiceInput(
        company_id=q.company_id, billing_mode=billing_mode, client_name=c["name"],
        client_address=c.get("billing_address") or c.get("address") or "", client_gstin=c.get("gstin") or "",
        invoice_date=day, due_date=day + timedelta(days=q.payment_days), service_month=month,
        billing_period=month_label(month), supplier=supplier or InvoiceProfile(),
        lines=[
            InvoiceLine(key=f"item_quote_{i}", category=category, description=f"{line.description} ({line.unit})",
                        quantity=line.quantity, rate=line.rate)
            for i, line in enumerate(q.lines)
        ],
        fixed_service_charge=fixed_fee, notes=q.terms,
        **q.model_dump(include={"service_percentage", "esi_percentage", "pf_percentage", "cgst_percentage", "sgst_percentage"}),
    )


@router.get("/quotations")
async def quotations():
    return await db.quotations.find({}, {"_id": 0}).sort("updated_at", -1).to_list(2000)


async def quotation_client(payload: QuoteInput):
    if payload.company_name:
        return {"name": payload.company_name}
    return await operations.company(payload.company_id)


@router.post("/quotations/preview", response_model=InvoiceTotals)
async def preview_quotation(payload: QuoteInput):
    c = await quotation_client(payload)
    return calculate_invoice(quote_invoice(payload, c, payload.quote_date.isoformat()[:7]))


@router.put("/quotations/{quote_id}", response_model=Quote)
async def save_quotation(quote_id: UUID, payload: QuoteInput):
    c = await quotation_client(payload)
    # Validate every saved pricing combination with the existing invoice engine.
    calculate_invoice(quote_invoice(payload, c, payload.quote_date.isoformat()[:7]))
    enquiry_reference = None
    if payload.enquiry_id:
        enquiry = await db.company_requests.find_one(
            {"id": payload.enquiry_id}, {"company_name": 1, "reference": 1},
        )
        if enquiry is None:
            # A saved quotation keeps its reference when the source enquiry is deleted.
            enquiry = await db.quotations.find_one(
                {"id": str(quote_id), "enquiry_id": payload.enquiry_id},
                {"company_name": 1, "enquiry_reference": 1},
            )
        if enquiry is None:
            raise HTTPException(422, "The selected company enquiry is no longer available. Choose another enquiry or remove the link.")
        if enquiry["company_name"].strip() != c["name"]:
            raise HTTPException(422, "The company name must match the linked enquiry. Select the enquiry again or remove the link.")
        enquiry_reference = enquiry.get("reference", enquiry.get("enquiry_reference"))
    return await write("quotations", str(quote_id), {**payload.model_dump(mode="json", exclude={"revision"}),
        "company_name": c["name"], "enquiry_reference": enquiry_reference,
        "number": "BWS-Q-" + quote_id.hex.upper()}, payload.revision)


@router.delete("/quotations/{quote_id}", status_code=204)
async def delete_quotation(quote_id: UUID, revision: int = Query(ge=1)):
    record_id = str(quote_id)
    from lib.recycle import remove
    result = await remove(db, "quotations", {"id": record_id, "revision": revision})
    if not result.deleted_count:
        if not await db.quotations.find_one({"id": record_id}, {"_id": 1}):
            raise HTTPException(404, "Quotation not found")
        raise HTTPException(409, "This quotation changed in another session. Review the current version before deleting it.")
    return Response(status_code=204)


@router.get("/quotations/{quote_id}/invoice-draft")
async def quotation_invoice(quote_id: UUID, month: str = Query(pattern=MONTH_PATTERN)):
    q = await db.quotations.find_one({"id": str(quote_id)})
    if not q:
        raise HTTPException(404, "Quotation not found")
    if q["status"] != "Approved" or q["valid_until"] < today():
        raise HTTPException(422, "Use an approved quotation within its validity period. Review expired terms before renewal.")
    first = month + "-01"
    last = f"{month}-{calendar.monthrange(int(month[:4]), int(month[5:]))[1]:02d}"
    if (q.get("contract_start") and q["contract_start"] > last) or (q.get("contract_end") and q["contract_end"] < first):
        raise HTTPException(422, "The service month is outside the recorded contract dates")
    c = await operations.company(q["company_id"]) if q.get("company_id") else {"name": q["company_name"]}
    profile = await db.settings.find_one({"id": "invoice_profile"})
    pricing = QuoteInput.model_validate({k: v for k, v in q.items() if k in QuoteInput.model_fields})
    draft = quote_invoice(pricing, c, month, InvoiceProfile(**profile["profile"]) if profile else None)
    review = "Review actual quantities and partial periods before saving."
    if pricing.service_type == "one_time_recruitment":
        review = "Confirm actual billable placements for this month before saving."
    elif pricing.service_fee_per_worker is not None:
        review += f" Adjust the fixed service charge at INR {money(pricing.service_fee_per_worker)} per worker if headcount changes."
    draft.notes = f"Quotation {q['number']} revision {q['revision']}. {review}\n{q['terms']}"[:1000]
    return draft.model_dump(mode="json")


@router.get("/quotations/{quote_id}/download/pdf")
async def quotation_pdf(quote_id: UUID):
    q = await db.quotations.find_one({"id": str(quote_id)})
    if not q:
        raise HTTPException(404, "Quotation not found")
    quote = Quote.model_validate({k: v for k, v in q.items() if k in Quote.model_fields})
    totals = calculate_invoice(quote_invoice(quote, {"name": quote.company_name}, quote.quote_date.isoformat()[:7]))
    content = await run_in_threadpool(export_quotation_pdf, quote, totals)
    return Response(content, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{q["number"]}.pdf"', "Cache-Control": "private, no-store"})


@router.put("/financial-close")
async def financial_close(request:Request, month:str=Query(pattern=MONTH_PATTERN), lock:bool=Query(), fingerprint:str=Query(min_length=64,max_length=64)):
    evidence=await review_evidence(month)
    if fingerprint!=evidence["fingerprint"] or (lock and not evidence["completed"]):
        raise HTTPException(409,"Refresh and complete the review for this ended month first.")
    key="close:"+month
    await db.settings.update_one({"id":key},{"$set":{"id":key,"closed":lock},
        "$push":{"history":{"at":today(),"actor":request.state.admin["name"],"closed":lock,"fingerprint":fingerprint}}},upsert=True)
    return {"closed":lock}


@router.get("/morning-reports")
async def morning_reports():
    return await db.management_reports.find({}, {"_id": 0}).sort("date", -1).to_list(31)
