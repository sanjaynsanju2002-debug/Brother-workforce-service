"""Owner's live settlement estimates and recovery schedules, without posting payments."""

from collections import defaultdict
from fastapi import HTTPException, Request, Response
from pydantic import BaseModel, Field, ConfigDict
from lib.db import db
from lib.ledger import amount, money, salary_paid, today, LedgerAmount
from lib.profitability import profit_report
from lib.months import MONTH_PATTERN
from routers import operations
from routers.compliance import router, Month


class Terms(BaseModel):
    model_config = ConfigDict(extra="forbid")
    assignment_id: str = Field(min_length=1, max_length=90)
    start: str = Field(pattern=MONTH_PATTERN)
    principal: LedgerAmount
    installment: LedgerAmount
    benefits: LedgerAmount
    deductions: LedgerAmount
    revision: int | None = Field(None, ge=1)


@router.put("/terms")
async def terms(payload: Terms, request: Request):
    person = await db.assignments.find_one({"id": payload.assignment_id})
    if not person:
        raise HTTPException(404)
    if payload.installment > payload.principal:
        raise HTTPException(422, "Instalment exceeds principal")
    return await operations.write_record(
        "settlement_terms",
        operations.key("settlement", person["client_id"], person["id"]),
        {
            **payload.model_dump(mode="json", exclude={"revision"}),
            "company_id": person["client_id"],
            "by": request.state.admin["name"],
        },
        payload.revision,
    )


def balances(registers):
    wages = defaultdict(lambda: amount(0))
    recovered = defaultdict(list)
    for p in registers:
        if p.get("cost_responsibility") == "Client":
            continue
        for line in p["lines"]:
            aid = line["assignment_id"]
            key = (p["company_id"], aid)
            wages[key] += amount(line["payable"]) - salary_paid(p, aid, as_of=today())
            if line.get("calculation_method") == "Monthly":
                recovered[key].append((p["month"], amount(line.get("salary_advance"))))
    return wages, recovered


def estimate(term, wage, recoveries, month):
    principal = amount(term.get("principal"))
    start = term.get("start", month)
    done = (
        sum((v for m, v in recoveries if start <= m <= month), amount(0))
        if principal
        else amount(0)
    )
    outstanding = max(principal - done, amount(0))
    due = (
        min(outstanding, amount(term.get("installment")) or outstanding)
        if month >= start
        else amount(0)
    )
    net = (
        wage
        + amount(term.get("benefits"))
        - amount(term.get("deductions"))
        - (outstanding if month >= start else 0)
    )
    return dict(
        wages=money(wage),
        recovered=money(done),
        outstanding=money(outstanding),
        excess=money(max(done - principal, 0)),
        suggested=money(due),
        settlement=money(net),
    )


async def plans(month, company=None):
    query = {"month": {"$lte": month}}
    if company:
        query["company_id"] = company
    registers = await db.payroll.find(
        query,
        {
            "lines": 1,
            "month": 1,
            "company_id": 1,
            "salary_payments": 1,
            "cost_responsibility": 1,
        },
    ).to_list(None)
    wages, recovered = balances(registers)
    terms = {
        (t["company_id"], t["assignment_id"]): t
        async for t in db.settlement_terms.find(
            {"company_id": company} if company else {}, {"_id": 0}
        )
    }
    results = []
    async for a in db.assignments.find(
        {"client_id": company} if company else {},
        {
            "id": 1,
            "client_id": 1,
            "full_name": 1,
            "company_name": 1,
            "employee_id": 1,
            "status": 1,
        },
    ):
        key = (a["client_id"], a["id"])
        term = terms.get(key, {})
        results.append(
            dict(
                id=a["id"],
                company=a.get("company_name", ""),
                name=a["full_name"],
                code=a.get("employee_id") or "",
                status=a.get("status", ""),
                term=term,
                **estimate(term, wages[key], recovered[key], month)
            )
        )
    return sorted(results, key=lambda r: (r["company"], r["name"]))


@router.get("/workbook")
async def workbook(response: Response, month: str = Month):
    response.headers["Cache-Control"] = "private, no-store"
    profit = await profit_report(db, month)
    total = lambda k: money(sum((amount(r[k]) for r in profit["items"]), amount(0)))
    receipts = amount(0)
    async for inv in db.invoices.find(
        {"payments.payment_date": {"$gte": month + "-01", "$lt": month + "-32"}},
        {"payments": 1},
    ):
        receipts += sum(
            (
                amount(p["amount"])
                for p in inv.get("payments", [])
                if not p.get("voided_at") and p["payment_date"].startswith(month)
            ),
            amount(0),
        )
    return dict(
        people=await plans(month),
        summary={
            "Revenue": total("revenue"),
            "Payroll cost": total("payroll_cost"),
            "Operating expenses": total("operating_expenses"),
            "Recorded collections": money(receipts),
            "Uncollected invoices": total("unpaid"),
            "Profit": total("profit"),
        },
        missing=profit["missing_payroll_companies"],
        unassigned=profit["unassigned_invoice_count"],
        pending=await db.employee_requests.count_documents({"status": "Pending"}),
        proofs=await db.employee_proofs.count_documents({"status": "Pending"}),
    )
