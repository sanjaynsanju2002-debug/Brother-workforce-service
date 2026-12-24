"""Monthly business expenses and private bills, using the existing admin session."""

import hashlib
import json
import re
from calendar import monthrange
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from uuid import UUID
from typing import Literal

from bson.binary import Binary
from lib.close import editable
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from lib.expense_payments import expense_month_query, expense_paid, expense_balance, expense_status
from lib.ledger import Payment, PaymentInput, amount as decimal_amount, payment_record, today
from lib.auth import require_admin
from lib.db import db
from lib.months import MONTH_PATTERN
from lib.profitability import payroll_cost
from lib.statutory import statutory_type
from lib.ledger import money as decimal_money
from models.bws import Ok

router = APIRouter(prefix="/admin/expenses", dependencies=[Depends(require_admin)])
MAX_BILL_BYTES = 5 * 1024 * 1024
PAGE_SIZE = 50
MEDIA_TYPES = {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}


class Expense(BaseModel):
    id: str
    expense_date: str
    description: str
    amount: str
    bill_filename: str | None = None
    company_id: str | None = None
    company_name: str | None = None
    cost_type: Literal["Operating", "Payroll"] = "Operating"
    statutory_type: Literal["GST", "ESIC", "Other"] | None = None
    source: Literal["Manual", "Payroll", "Bank"] = "Manual"
    payroll_id: str | None = None
    month: str = ""
    vendor_name: str = ""
    due_date: str | None = None
    payments_tracked: bool = False
    payments: list[Payment] = Field(default_factory=list)
    paid_amount: str = "0.00"
    balance_due: str = "0.00"
    payment_status: str = "Legacy paid"
    revision: int
    created_at: datetime


class ExpensePage(BaseModel):
    items: list[Expense]
    month: str
    total_amount: str
    total: int
    page: int
    page_size: int = PAGE_SIZE
    payroll_amount: str = "0.00"
    operating_amount: str = "0.00"
    salary_cash_amount: str = "0.00"
    unpaid_amount: str = "0.00"
    unpaid_count: int = 0
    overdue_count: int = 0
    legacy_count: int = 0


def money(paise: int) -> str:
    return f"{Decimal(paise) / 100:.2f}"


def expense_record(doc: dict) -> Expense:
    return Expense(**{**doc, "amount": money(doc["amount_paise"]), "month": doc.get("month") or doc["expense_date"][:7],
                     "statutory_type": statutory_type(doc), "paid_amount": decimal_money(expense_paid(doc)), "balance_due": decimal_money(expense_balance(doc)), "payment_status": expense_status(doc)})


def expense_values(expense_date: str, description: str, amount: str) -> dict:
    try:
        parsed = date.fromisoformat(expense_date)
        if parsed.isoformat() != expense_date:
            raise ValueError
    except ValueError:
        raise HTTPException(422, "Choose a valid expense date")
    description = description.strip()
    if not description or len(description) > 200 or any(ord(c) < 32 for c in description):
        raise HTTPException(422, "Enter an expense description of up to 200 characters")
    amount = amount.strip()
    if not re.fullmatch(r"\d{1,10}(?:\.\d{1,2})?", amount) or Decimal(amount) <= 0:
        raise HTTPException(422, "Enter a positive amount in rupees, with at most two decimal places")
    return {"expense_date": expense_date, "month": expense_date[:7], "description": description,
            "amount_paise": int(Decimal(amount) * 100)}


async def attribution(company_id, cost_type):
    if not company_id:
        return {"company_id": None, "company_name": None, "cost_type": cost_type}
    company = await db.clients.find_one({"id": company_id})
    if not company:
        raise HTTPException(404, "Company not found")
    return {"company_id": company_id, "company_name": company["name"], "cost_type": cost_type}


async def bill_values(file: UploadFile | None) -> dict:
    if file is None:
        return {}
    ext = Path(file.filename or "").suffix.lower()
    if ext not in MEDIA_TYPES:
        raise HTTPException(422, "Bills must be PDF, JPG or PNG files")
    contents = await file.read(MAX_BILL_BYTES + 1)
    if len(contents) > MAX_BILL_BYTES:
        raise HTTPException(413, "Bill must be 5 MB or smaller")
    valid = (ext == ".pdf" and contents.startswith(b"%PDF-")) or (ext == ".png" and contents.startswith(b"\x89PNG\r\n\x1a\n")) or (ext in {".jpg", ".jpeg"} and contents.startswith(b"\xff\xd8\xff"))
    if not valid:
        raise HTTPException(422, "Choose a valid, non-empty PDF, JPG or PNG bill")
    filename = re.sub(r"[^A-Za-z0-9._-]", "_", Path(file.filename or "bill").name)[-150:]
    return {"bill_data": Binary(contents), "bill_filename": filename, "bill_content_type": MEDIA_TYPES[ext]}


def settlement_values(values, mode, payment_date, method, reference, request_id, actor):
    if mode is None:
        return {}
    payments = []
    if mode == "paid":
        try:
            payment = PaymentInput(request_id=str(request_id), revision=1, amount=money(values["amount_paise"]),
                                   payment_date=payment_date or values["expense_date"], method=method, reference=reference)
        except ValidationError:
            raise HTTPException(422, "Enter a valid payment date no later than today and a reference up to 150 characters")
        payments.append(payment_record(payment, actor))
    return {"payments_tracked": True, "payments": payments}


async def expense_form(expense_date: str = Form(), description: str = Form(), amount: str = Form(),
                       file: UploadFile | None = File(default=None), company_id: str | None = Form(default=None),
                       cost_type: Literal["Operating", "Payroll"] = Form(default="Operating"), service_month: str | None = Form(default=None),
                       vendor_name: str = Form(default=""), due_date: str | None = Form(default=None),
                       settlement: Literal["paid", "unpaid"] | None = Form(default=None), payment_date: str | None = Form(default=None),
                       payment_method: Literal["Bank", "UPI", "Cash", "Other"] = Form(default="Bank"), payment_reference: str = Form(default=""),
                       statutory_type: Literal["GST", "ESIC", "Other"] | None = Form(default=None)):
    values = {**expense_values(expense_date, description, amount), **await attribution(company_id, cost_type)}
    if statutory_type is not None:
        if cost_type == "Payroll" and statutory_type != "Other":
            raise HTTPException(422, "Record GST and ESIC under Operating expense")
        values["statutory_type"] = statutory_type
    if service_month is not None or vendor_name or due_date or settlement is not None:
        month = service_month or expense_date[:7]
        if not re.fullmatch(MONTH_PATTERN, month):
            raise HTTPException(422, "Choose a valid service month")
        vendor_name = vendor_name.strip()
        if len(vendor_name) > 150 or any(ord(c) < 32 for c in vendor_name):
            raise HTTPException(422, "Enter a vendor name up to 150 characters")
        if due_date:
            try:
                if date.fromisoformat(due_date).isoformat() != due_date or due_date < expense_date:
                    raise ValueError
            except ValueError:
                raise HTTPException(422, "Due date must be on or after the bill date")
        values.update(month=month, vendor_name=vendor_name, due_date=due_date or None)
    return {"values": values, "bill": await bill_values(file), "settlement": settlement,
            "payment_date": payment_date, "payment_method": payment_method, "payment_reference": payment_reference}


@router.get("", response_model=ExpensePage)
async def list_expenses(month: str = Query(pattern=MONTH_PATTERN), page: int = Query(1, ge=1)):
    docs = await db.expenses.find(expense_month_query(month), {"_id": 0, "bill_data": 0}).to_list(None)
    payrolls = await db.payroll.find({"month": month, "cost_responsibility": {"$ne": "Client"}}, {
        "id": 1, "company_id": 1, "company_name": 1, "totals": 1, "revision": 1, "created_at": 1, "cost_responsibility": 1,
    }).to_list(None)
    year, number = map(int, month.split("-"))
    period_end = f"{month}-{monthrange(year, number)[1]:02d}"
    linked = [Expense(id=f"payroll:{p['id']}", expense_date=period_end, month=month,
        description=f"Payroll · {p['company_name']} · {month}", amount=decimal_money(payroll_cost(p)),
        company_id=p["company_id"], company_name=p["company_name"], cost_type="Payroll", source="Payroll",
        payroll_id=p["id"], revision=p["revision"], created_at=p["created_at"]) for p in payrolls]
    bank_costs = await db.bank_entries.find({"month": month, "category": "Bank charge", "status": "Active"}, {"_id": 0}).to_list(None)
    linked.extend(Expense(id=f"bank:{b['id']}", expense_date=b["transaction_date"], month=month,
        description=b["description"], amount=money(abs(b["amount_paise"])), source="Bank",
        vendor_name=b.get("account_name", "Bank"), payments_tracked=True, paid_amount=money(abs(b["amount_paise"])),
        payment_status="Paid", revision=b["revision"], created_at=b["created_at"]) for b in bank_costs)
    operating = sum(d["amount_paise"] for d in docs if d.get("cost_type") != "Payroll" and not statutory_type(d)) + sum(abs(b["amount_paise"]) for b in bank_costs)
    salary_cash = sum(d["amount_paise"] for d in docs if d.get("cost_type") == "Payroll")
    payroll_total = sum((payroll_cost(p) for p in payrolls), Decimal("0"))
    entries = [expense_record(doc) for doc in docs] + linked
    entries.sort(key=lambda e: e.id)
    entries.sort(key=lambda e: (e.expense_date, e.created_at.timestamp()), reverse=True)
    operating_docs = [d for d in docs if d.get("cost_type") != "Payroll"]
    due = [d for d in operating_docs if expense_balance(d) > 0]
    end = page * PAGE_SIZE
    return ExpensePage(items=entries[end - PAGE_SIZE:end], month=month,
        total_amount=decimal_money(Decimal(operating) / 100 + payroll_total), total=len(entries), page=page,
        payroll_amount=decimal_money(payroll_total), operating_amount=money(operating), salary_cash_amount=money(salary_cash),
        unpaid_amount=decimal_money(sum((expense_balance(d) for d in due), Decimal("0"))), unpaid_count=len(due),
        overdue_count=sum(bool(d.get("due_date") and d["due_date"] < today()) for d in due),
        legacy_count=sum(not d.get("payments_tracked") for d in operating_docs))


@router.post("", response_model=Expense)
async def create_expense(request: Request, request_id: UUID = Form(), form: dict = Depends(expense_form)):
    await editable(form["values"]["month"])
    values, bill = form["values"], form["bill"]
    tracked = settlement_values(values, form["settlement"], form["payment_date"], form["payment_method"], form["payment_reference"], request_id, request.state.admin["name"])
    hash_values = {**values, **{key: form[key] for key in ("settlement", "payment_date", "payment_method", "payment_reference")}} if form["settlement"] is not None else values
    digest = hashlib.sha256(json.dumps(hash_values, sort_keys=True).encode() + bytes(bill.get("bill_data", b""))).hexdigest()
    expense_id = str(request_id)
    existing = await db.expenses.find_one({"_id": expense_id}, {"bill_data": 0})
    if existing:
        if existing.get("request_hash") != digest:
            raise HTTPException(409, "This expense was already saved with different details. Refresh the list to edit it.")
        return expense_record(existing)
    now = datetime.now(timezone.utc)
    doc = {"_id": expense_id, "id": expense_id, **values, **bill, **tracked,
           "revision": 1, "created_at": now, "updated_at": now, "request_hash": digest}
    try:
        await db.expenses.insert_one(doc)
    except DuplicateKeyError:
        existing = await db.expenses.find_one({"_id": expense_id}, {"bill_data": 0})
        if existing and existing.get("request_hash") == digest:
            return expense_record(existing)
        raise HTTPException(409, "This expense was already saved. Refresh the list before trying again.")
    request.state.audit_subject = f"Expense · {expense_id} · {values['month']}"
    return expense_record(doc)


@router.put("/{expense_id}", response_model=Expense)
async def update_expense(expense_id: UUID, request: Request, revision: int = Form(ge=1), form: dict = Depends(expense_form)):
    await editable(form["values"]["month"])
    old = await db.expenses.find_one({"id": str(expense_id)}, {"bill_data": 0})
    if old: await editable(old.get("month") or old["expense_date"][:7])
    if not old:
        raise HTTPException(404, "Expense not found")
    values = form["values"]
    if old.get("payments_tracked") and form["settlement"] is not None:
        raise HTTPException(422, "Use the payment register to change payments on a tracked expense")
    if old.get("payments_tracked") and Decimal(values["amount_paise"]) / 100 < expense_paid(old):
        raise HTTPException(422, "Expense amount cannot be less than payments already recorded")
    changes = {**values, **form["bill"], "updated_at": datetime.now(timezone.utc)}
    if not old.get("payments_tracked"):
        changes.update(settlement_values(values, form["settlement"], form["payment_date"], form["payment_method"], form["payment_reference"], expense_id, request.state.admin["name"]))
    doc = await db.expenses.find_one_and_update({"_id": str(expense_id), "revision": revision},
        {"$set": changes, "$inc": {"revision": 1}}, return_document=ReturnDocument.AFTER, projection={"_id": 0, "bill_data": 0})
    if not doc:
        raise HTTPException(409, "This expense changed or was removed. Refresh the list before editing it.")
    request.state.audit_subject = f"Expense · {expense_id} · {values['month']}"
    return expense_record(doc)


class ExpenseVoidInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    revision: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=300)


@router.post("/{expense_id}/payments", response_model=Expense)
async def add_expense_payment(expense_id: UUID, payload: PaymentInput, request: Request):
    doc = await db.expenses.find_one({"id": str(expense_id)}, {"_id": 0, "bill_data": 0})
    if not doc:
        raise HTTPException(404, "Expense not found")
    if not doc.get("payments_tracked"):
        raise HTTPException(422, "Review this legacy expense as paid or unpaid before recording payments")
    prior = next((p for p in doc.get("payments", []) if p["id"] == payload.request_id), None)
    if prior:
        expected = payload.model_dump(mode="json", exclude={"request_id", "revision"})
        if any((decimal_amount(prior.get(k)) != decimal_amount(v)) if k == "amount" else prior.get(k) != v for k, v in expected.items()):
            raise HTTPException(409, "This payment request was already used with different details")
        return expense_record(doc)
    if len(doc.get("payments", [])) >= 5000 or payload.amount > expense_balance(doc):
        raise HTTPException(422, "Payment exceeds the unpaid expense balance or payment-entry limit")
    result = await db.expenses.update_one({"id": str(expense_id), "revision": payload.revision}, {"$set": {
        "payments": [*doc.get("payments", []), payment_record(payload, request.state.admin["name"])],
        "revision": payload.revision + 1, "updated_at": datetime.now(timezone.utc)}})
    if not result.matched_count:
        raise HTTPException(409, "This expense changed. Reload before recording the payment.")
    return expense_record(await db.expenses.find_one({"id": str(expense_id)}, {"_id": 0, "bill_data": 0}))


@router.post("/{expense_id}/payments/{payment_id}/void", response_model=Expense)
async def void_expense_payment(expense_id: UUID, payment_id: str, payload: ExpenseVoidInput, request: Request):
    doc = await db.expenses.find_one({"id": str(expense_id)}, {"_id": 0, "bill_data": 0})
    if not doc:
        raise HTTPException(404, "Expense not found")
    payments = doc.get("payments", [])
    payment = next((p for p in payments if p["id"] == payment_id), None)
    if not payment:
        raise HTTPException(404, "Expense payment not found")
    if payment.get("voided_at"):
        return expense_record(doc)
    payment.update(voided_at=datetime.now(timezone.utc).isoformat(), voided_by=request.state.admin["name"], void_reason=payload.reason.strip())
    result = await db.expenses.update_one({"id": str(expense_id), "revision": payload.revision}, {"$set": {
        "payments": payments, "revision": payload.revision + 1, "updated_at": datetime.now(timezone.utc)}})
    if not result.matched_count:
        raise HTTPException(409, "This expense changed. Reload before voiding the payment.")
    return expense_record(await db.expenses.find_one({"id": str(expense_id)}, {"_id": 0, "bill_data": 0}))


@router.get("/{expense_id}/bill")
async def download_bill(expense_id: UUID):
    doc = await db.expenses.find_one({"_id": str(expense_id)}, {"bill_data": 1, "bill_filename": 1, "bill_content_type": 1})
    if not doc or not doc.get("bill_data"):
        raise HTTPException(404, "No bill is attached to this expense")
    return Response(bytes(doc["bill_data"]), media_type=doc["bill_content_type"], headers={
        "Content-Disposition": f'attachment; filename="{doc["bill_filename"]}"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.delete("/{expense_id}", response_model=Ok)
async def delete_expense(expense_id: UUID, revision: int = Query(ge=1)):
    doc = await db.expenses.find_one({"id": str(expense_id)}, {"payments": 1,"month":1,"expense_date":1})
    if doc: await editable(doc.get("month") or doc["expense_date"][:7])
    if doc and doc.get("payments"):
        raise HTTPException(409, "Keep expenses with payment history. Void incorrect payments instead.")
    from lib.recycle import remove
    result = await remove(db, "expenses", {"_id": str(expense_id), "revision": revision})
    if not result.deleted_count:
        raise HTTPException(409, "This expense changed or was removed. Refresh the list before deleting it.")
    return Ok(ok=True)
