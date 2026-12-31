"""Client receipts and employee disbursements, with atomic revision checks."""
from datetime import date, datetime, timezone
from decimal import Decimal
from io import BytesIO
from typing import Literal
from uuid import UUID
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, ConfigDict
from starlette.concurrency import run_in_threadpool
from starlette.responses import StreamingResponse
from starlette.background import BackgroundTask

from lib.salary_slips import Slip, build_archive, payment_index, safe_name

from lib.auth import require_admin
from lib.db import db
from lib.ledger import PaymentInput, amount, money, payment_record, payment_state, received, salary_paid, today
from lib.months import MONTH_PATTERN
from lib.invoices import Invoice
from lib.payroll import Payroll

router = APIRouter(prefix="/admin/operations", dependencies=[Depends(require_admin)])
CONFLICT = "This record changed in another session. Reload before recording the payment."


class VoidInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=300)


class FollowUpInput(BaseModel):
    revision: int = Field(ge=1)
    follow_up_date: date | None = None


class SalaryPaymentInput(PaymentInput):
    assignment_id: str = Field(min_length=1, max_length=80)
    kind: Literal["Salary", "Advance"] = "Salary"


async def record(collection, record_id):
    doc = await db[collection].find_one({"id": record_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Saved invoice or payroll not found")
    model = Invoice if collection == "invoices" else Payroll
    return model.model_validate({k: v for k, v in doc.items() if k in model.model_fields}).model_dump(mode="json")


async def update(collection, doc, revision, values):
    result = await db[collection].update_one({"id": doc["id"], "revision": revision}, {"$set": {
        **values, "revision": revision + 1, "updated_at": datetime.now(timezone.utc).isoformat()}})
    if not result.matched_count:
        raise HTTPException(409, CONFLICT)
    return await record(collection, doc["id"])


def replay(doc, field, payload):
    prior = next((p for p in doc.get(field, []) if p["id"] == payload.request_id), None)
    if prior:
        values = payload.model_dump(mode="json", exclude={"request_id", "revision"})
        if any((amount(prior.get(k)) != amount(v)) if k == "amount" else prior.get(k) != v for k, v in values.items()):
            raise HTTPException(409, "This payment request was already used with different details. Reload the register.")
        return True
    return False


@router.post("/invoices/{invoice_id}/payments")
async def add_receipt(invoice_id: str, payload: PaymentInput, request: Request):
    doc = await record("invoices", invoice_id)
    if replay(doc, "payments", payload):
        return doc
    if len(doc.get("payments", [])) >= 5000:
        raise HTTPException(422, "This invoice has reached the payment entry limit")
    paid = received(doc)
    if paid + payload.amount > amount(doc["totals"]["total"]):
        raise HTTPException(422, "Payment exceeds the remaining invoice balance")
    opening = doc.get("opening_paid_amount")
    if opening is None:
        opening = money(paid)
    return await update("invoices", doc, payload.revision, {
        "payments": [*doc.get("payments", []), payment_record(payload, request.state.admin["name"])],
        "opening_paid_amount": opening, "payment_status": payment_state(doc["totals"]["total"], paid + payload.amount)})


@router.post("/invoices/{invoice_id}/payments/{payment_id}/void")
async def void_receipt(invoice_id: str, payment_id: str, payload: VoidInput, request: Request):
    doc = await record("invoices", invoice_id)
    payments = doc.get("payments", [])
    p = next((p for p in payments if p["id"] == payment_id), None)
    if not p:
        raise HTTPException(404, "Payment not found")
    if p.get("voided_at"):
        return doc
    paid = received(doc) - amount(p["amount"])
    opening = doc.get("opening_paid_amount") or "0.00"
    p.update(voided_at=datetime.now(timezone.utc).isoformat(), voided_by=request.state.admin["name"], void_reason=payload.reason.strip())
    return await update("invoices", doc, payload.revision, {"payments": payments, "opening_paid_amount": opening,
        "payment_status": payment_state(doc["totals"]["total"], paid)})


@router.put("/invoices/{invoice_id}/follow-up")
async def receipt_follow_up(invoice_id: str, payload: FollowUpInput):
    doc = await record("invoices", invoice_id)
    return await update("invoices", doc, payload.revision, {"follow_up_date": payload.follow_up_date.isoformat() if payload.follow_up_date else None})


@router.get("/salary-register")
async def salary_register(month: str = Query(pattern=MONTH_PATTERN), company_id: str | None = None):
    query = {"month": month}
    if company_id:
        query["company_id"] = company_id
    docs = await db.payroll.find(query, {"_id": 0}).sort("company_name", 1).to_list(None)
    rows = []
    for p in docs:
        for line in p["lines"]:
            payments = [entry for entry in p.get("salary_payments", []) if entry["assignment_id"] == line["assignment_id"]]
            paid = salary_paid(p, line["assignment_id"])
            advances = sum((amount(t["amount"]) for t in payments if t["kind"] == "Advance" and not t.get("voided_at")), Decimal("0"))
            rows.append({"payroll_id": p["id"], "revision": p["revision"], "company_id": p["company_id"], "company_name": p["company_name"],
                "month": month, "assignment_id": line["assignment_id"], "full_name": line["full_name"], "employee_id": line.get("employee_id"),
                "payable": line["payable"], "paid": money(paid), "advances": money(advances), "balance": money(amount(line["payable"]) - paid),
                "cost_responsibility": p.get("cost_responsibility", "Agency"), "payments": payments})
    return {"month": month, "items": rows}


@router.post("/payroll/{payroll_id}/payments")
async def add_salary_payment(payroll_id: str, payload: SalaryPaymentInput, request: Request):
    doc = await record("payroll", payroll_id)
    if replay(doc, "salary_payments", payload):
        return doc
    if doc.get("cost_responsibility", "Agency") != "Agency":
        raise HTTPException(422, "This register is marked Client pays salaries. Record only agency disbursements here.")
    line = next((r for r in doc["lines"] if r["assignment_id"] == payload.assignment_id), None)
    if not line:
        raise HTTPException(404, "Employee not found in the saved payroll")
    if salary_paid(doc, payload.assignment_id) + payload.amount > amount(line["payable"]):
        raise HTTPException(422, "Payment exceeds this employee's remaining salary balance")
    if len(doc.get("salary_payments", [])) >= 10000:
        raise HTTPException(422, "This payroll has reached the payment entry limit")
    return await update("payroll", doc, payload.revision, {
        "salary_payments": [*doc.get("salary_payments", []), payment_record(payload, request.state.admin["name"])]})


@router.post("/payroll/{payroll_id}/payments/{payment_id}/void")
async def void_salary_payment(payroll_id: str, payment_id: str, payload: VoidInput, request: Request):
    doc = await record("payroll", payroll_id)
    payments = doc.get("salary_payments", [])
    p = next((p for p in payments if p["id"] == payment_id), None)
    if not p:
        raise HTTPException(404, "Salary payment not found")
    if p.get("voided_at"):
        return doc
    p.update(voided_at=datetime.now(timezone.utc).isoformat(), voided_by=request.state.admin["name"], void_reason=payload.reason.strip())
    return await update("payroll", doc, payload.revision, {"salary_payments": payments})


def pdf_document(title, lines, supplier_name="Brothers Workforce Solutions"):
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer
    from reportlab.lib.pagesizes import A4
    buf = BytesIO()
    styles = getSampleStyleSheet()
    styles["Title"].textColor = colors.HexColor("#0F2444")
    blocks = [Paragraph(escape(supplier_name), styles["Title"]), Paragraph(escape(title), styles["Heading2"]), Spacer(1, 16)]
    for label, value in lines:
        blocks.extend([Paragraph(f'<b>{escape(str(label))}</b>: {escape(str(value))}', styles["Normal"]), Spacer(1, 8)])
    SimpleDocTemplate(buf, pagesize=A4, title=title, author="Brothers Workforce Solutions").build(blocks)
    return buf.getvalue()


@router.get("/invoices/{invoice_id}/payments/{payment_id}/receipt.pdf")
async def download_receipt(invoice_id: str, payment_id: str):
    doc = await record("invoices", invoice_id)
    p = next((p for p in doc.get("payments", []) if p["id"] == payment_id), None)
    if not p:
        raise HTTPException(404, "Payment not found")
    lines = [("Receipt ID", p["id"]), ("Client", doc["client_name"]), ("Invoice", doc["invoice_number"]),
             ("Payment date", p["payment_date"]), ("Amount (INR)", money(p["amount"])), ("Method", p["method"]),
             ("Reference", p.get("reference") or "Not supplied"), ("Recorded by", p["by"]),
             ("Status", "VOID - " + p.get("void_reason", "") if p.get("voided_at") else "Recorded"), ("Notes", p.get("notes") or "—")]
    content = await run_in_threadpool(pdf_document, "Client payment receipt", lines, doc.get("supplier", {}).get("name", "Brothers Workforce Solutions"))
    return Response(content, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="BWS-Receipt-{p["id"]}.pdf"', "Cache-Control": "private, no-store"})


@router.get("/payroll/slip-months")
async def slip_months(company_id: str = Query(min_length=1, max_length=80)):
    periods = await db.payroll.find({"company_id": company_id}, {"month": 1, "_id": 0}).sort("month", -1).to_list(None)
    return [item["month"] for item in periods]


@router.get("/payroll/slips")
async def slip_list(response: Response, company_id: str = Query(min_length=1, max_length=80),
                    month: str = Query(pattern=MONTH_PATTERN)):
    doc = await db.payroll.find_one({"company_id": company_id, "month": month},
                                    {"id": 1, "revision": 1, "lines": 1, "_id": 0})
    if not doc:
        raise HTTPException(404, "No saved payroll for this company and month. Refresh the list.")
    response.headers["Cache-Control"] = "private, no-store"
    return {"id": doc["id"], "revision": doc["revision"],
            "items": [{k: row.get(k) for k in ("assignment_id", "full_name", "employee_id", "role", "payable")}
                      for row in doc["lines"]]}


def check_revision(doc, revision):
    if revision is not None and doc["revision"] != revision:
        raise HTTPException(409, "Payroll changed. Refresh the employee list before downloading.")


@router.get("/payroll/{payroll_id}/payslip/{assignment_id}.pdf")
async def download_payslip(payroll_id: str, assignment_id: str, revision: int | None = Query(None, ge=1)):
    doc = await record("payroll", payroll_id)
    check_revision(doc, revision)
    return await payslip_response(doc, assignment_id)


INVALID_SLIP = "Could not reconcile the saved payroll. Review the register before downloading."


async def payslip_response(doc: dict, assignment_id: str):
    line = next((r for r in doc["lines"] if r["assignment_id"] == assignment_id), None)
    if not line:
        raise HTTPException(404, "Employee not found in this payroll")
    entries = payment_index(doc, today())[assignment_id]
    try:
        content = await run_in_threadpool(Slip().render, doc, line, entries)
    except ValueError as exc:
        raise HTTPException(422, INVALID_SLIP) from exc
    employee = safe_name(line.get("employee_id") or assignment_id)
    name = f'BWS-Payslip-{doc["month"]}-{employee}.pdf'
    return Response(content, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "private, no-store"})


@router.get("/payroll/{payroll_id}/payslips.zip")
async def download_all_payslips(payroll_id: str, revision: int = Query(ge=1)):
    doc = await record("payroll", payroll_id)
    check_revision(doc, revision)
    if not doc["lines"]:
        raise HTTPException(404, "No employees in this payroll")
    try:
        archive = await run_in_threadpool(build_archive, doc, today())
    except ValueError as exc:
        raise HTTPException(422, INVALID_SLIP) from exc
    name = f'BWS-Payslips-{safe_name(doc["company_name"])}-{doc["month"]}.zip'
    return StreamingResponse(iter(lambda: archive.read(65536), b""), media_type="application/zip",
                             headers={"Content-Disposition": f'attachment; filename="{name}"',
                                      "Cache-Control": "private, no-store"},
                             background=BackgroundTask(archive.close))
