"""Owner-only preparation worksheets. No tax filings or accounting postings."""

from datetime import date, timedelta
from typing import Literal
from fastapi import Depends, APIRouter, Query, HTTPException, Request, Response
from pydantic import BaseModel, Field, ConfigDict
from lib.auth import require_owner
from lib.db import db
from lib.ledger import amount, money, today, LedgerAmount
from lib.months import MONTH_PATTERN
from routers import operations

router = APIRouter(prefix="/admin/compliance", dependencies=[Depends(require_owner)])
Month = Query(pattern=MONTH_PATTERN)


class Entry(BaseModel):
    model_config = ConfigDict(
        extra="forbid", str_strip_whitespace=True, validate_default=True
    )
    kind: Literal[
        "PF", "ESI", "GSTR-1", "GSTR-3B", "Payroll", "Credit note", "Input credit"
    ]
    reference: str = Field(default="", max_length=80)
    source: str = Field(default="", max_length=80)
    due: date | None = None
    completed: date | None = None
    amount: LedgerAmount = 0
    taxable: LedgerAmount = 0
    portal_tax: LedgerAmount | None = None
    invoice_tax: LedgerAmount | None = None
    revision: int | None = Field(default=None, ge=1)
    cancelled: bool = False


@router.put("/entry")
async def save(entry: Entry, request: Request, month: str = Month):
    adjustment = entry.kind in ("Credit note", "Input credit")
    if entry.kind == "Input credit" and not entry.cancelled:
        if (
            entry.portal_tax is None
            or entry.invoice_tax is None
            or entry.amount > min(entry.portal_tax, entry.invoice_tax)
        ):
            raise HTTPException(422, "Only claim credit supported by both records")
    if adjustment:
        if (
            not entry.reference
            or not entry.source
            or not entry.amount
            or not entry.completed
            or entry.completed.isoformat()[:7] != month
        ):
            raise HTTPException(
                422, "Enter document, source, tax and date within this month"
            )
        if entry.kind == "Credit note" and not entry.cancelled:
            others = await db.compliance_entries.find(
                {"kind": entry.kind, "source": entry.source, "cancelled": False}
            ).to_list(None)
            others = [
                r
                for r in others
                if r["month"] != month
                or r["reference"].casefold() != entry.reference.casefold()
            ]
            inv = await db.invoices.find_one({"invoice_number": entry.source})
            if (
                not inv
                or entry.amount + sum(amount(r["amount"]) for r in others)
                > amount(inv["totals"]["gst_amount"])
                or entry.taxable + sum(amount(r["taxable"]) for r in others)
                > amount(inv["totals"]["subtotal"])
            ):
                raise HTTPException(422, "Check original invoice and amounts")
    elif not entry.due or (entry.completed and not entry.reference):
        raise HTTPException(422, "Enter due date and reference for completed items")
    if entry.completed and entry.completed.isoformat() > today():
        raise HTTPException(422, "Completion cannot be in the future")
    uid = operations.key(
        "compliance",
        month,
        entry.kind,
        entry.reference.casefold() if adjustment else "",
    )
    if entry.cancelled and not entry.revision:
        raise HTTPException(422)
    return await operations.write_record(
        "compliance_entries",
        uid,
        {
            **entry.model_dump(mode="json", exclude={"revision"}),
            "month": month,
            "by": request.state.admin["name"],
        },
        entry.revision,
    )


def prepare(invoices, payrolls, entries, verified):
    rows = []
    for i in invoices:
        t = i["totals"]
        rows.append(
            dict(
                number=i["invoice_number"],
                date=i["invoice_date"],
                client=i.get("client_name", ""),
                gstin=i.get("client_gstin", ""),
                taxable=money(t["subtotal"]),
                cgst=money(t.get("cgst_amount")),
                sgst=money(t.get("sgst_amount")),
                gst=money(t["gst_amount"]),
                unclassified=money(
                    amount(t["gst_amount"])
                    - amount(t.get("cgst_amount"))
                    - amount(t.get("sgst_amount"))
                ),
            )
        )

    def total(items, key):
        return sum((amount(x.get(key)) for x in items), amount(0))

    notes = [
        e for e in entries if e["kind"] == "Credit note" and not e.get("cancelled")
    ]
    credit = total(
        [e for e in entries if e["kind"] == "Input credit" and not e.get("cancelled")],
        "amount",
    )
    output = total(rows, "gst") - total(notes, "amount")
    workers = []
    for p in payrolls:
        for line in p["lines"]:
            emp = line["assignment_id"]
            status = verified.get((p["company_id"], emp), "Missing")
            esi = amount(line.get("esi_deduction")) + amount(
                line.get("esi_employer_contribution")
            )
            workers.append(
                dict(
                    company=p["company_name"],
                    employee=line["full_name"],
                    code=line.get("employee_id") or "",
                    assignment=emp,
                    eligibility="Pending review",
                    employeeESI=money(line.get("esi_deduction")),
                    employerESI=money(line.get("esi_employer_contribution")),
                    responsibility=p.get("cost_responsibility", "Agency"),
                    registration=status,
                    screen=(
                        "Check wage basis and contribution period"
                        if not line.get("base_salary")
                        or amount(line.get("base_salary")) <= 0
                        else (
                            "Within standard 21000 screen"
                            if amount(line["base_salary"]) <= 21000
                            else "Check continuation or special eligibility"
                        )
                    ),
                    gross=money(line["gross_wages"]),
                    esi=money(esi),
                    pf=money(
                        amount(line.get("pf_deduction"))
                        + amount(line.get("pf_employer_contribution"))
                    ),
                    review=(
                        "Check registration"
                        if esi and status != "Verified"
                        else (
                            "Review eligibility" if not esi else "Contribution recorded"
                        )
                    ),
                )
            )
    agency = [w for w in workers if w["responsibility"] != "Client"]
    totals = {
        "Taxable after notes": money(total(rows, "taxable") - total(notes, "taxable")),
        "CGST before notes": money(total(rows, "cgst")),
        "SGST before notes": money(total(rows, "sgst")),
        "Unclassified before notes": money(total(rows, "unclassified")),
        "Credit note tax": money(total(notes, "amount")),
        "Output GST": money(output),
        "Reviewed ITC": money(credit),
        "GST less ITC": money(output - credit),
        "ESI": money(total(agency, "esi")),
        "PF": money(total(agency, "pf")),
    }
    for kind in ("ESI", "PF"):
        filed = next(
            (
                e
                for e in entries
                if e["kind"] == kind and not e.get("cancelled") and e.get("completed")
            ),
            None,
        )
        totals[kind + " contribution less recorded payment"] = money(
            amount(totals[kind]) - amount(filed["amount"] if filed else 0)
        )
    return dict(invoices=rows, workers=workers, totals=totals)


@router.get("/month")
async def report(response: Response, month: str = Month):
    response.headers["Cache-Control"] = "private, no-store"
    invoices = (
        await db.invoices.find(
            {"invoice_date": {"$gte": month + "-01", "$lt": month + "-32"}}, {"_id": 0}
        )
        .sort("invoice_date", 1)
        .to_list(None)
    )
    payrolls = await db.payroll.find({"month": month}, {"_id": 0}).to_list(None)
    entries = await db.compliance_entries.find({"month": month}, {"_id": 0}).to_list(
        None
    )
    verified = {
        (r["company_id"], r["assignment_id"]): r["status"]
        async for r in db.employee_proofs.find({"kind": "ESI"}, {"sealed": 0})
    }
    result = prepare(invoices, payrolls, entries, verified)
    cases = {
        c["assignment"]: c
        async for c in db.esi_reviews.find({"month": month}, {"_id": 0})
    }
    for row in result["workers"]:
        case = cases.get(row["assignment"])
        if case:
            row["eligibility"] = case["decision"]
            if case["decision"] == "Covered" and not amount(row["esi"]):
                row["review"] = "Check missing contribution or exemption"
            elif case["decision"] == "Excluded" and amount(row["esi"]):
                row["review"] = "Review contribution against exclusion"
    return {**result, "entries": entries, "cases": cases}


class Review(BaseModel):
    assignment: str = Field(min_length=1, max_length=90)
    decision: Literal["Covered", "Excluded", "Pending review"]
    basis: str = Field(min_length=4, max_length=180)
    revision: int | None = Field(None, ge=1)


@router.put("/eligibility")
async def eligibility(payload: Review, request: Request, month: str = Month):
    if not await db.payroll.find_one(
        {"month": month, "lines.assignment_id": payload.assignment}, {"id": 1}
    ):
        raise HTTPException(404)
    return await operations.write_record(
        "esi_reviews",
        operations.key("esi", month, payload.assignment),
        {
            **payload.model_dump(exclude={"revision"}),
            "month": month,
            "by": request.state.admin["name"],
        },
        payload.revision,
    )


@router.get("/alerts")
async def alerts():
    end = (date.fromisoformat(today()) + timedelta(days=7)).isoformat()
    return [
        dict(month=e["month"], kind=e["kind"], due=e["due"])
        async for e in db.compliance_entries.find(
            {
                "cancelled": False,
                "completed": None,
                "due": {"$type": "string", "$lte": end},
            }
        ).sort("due", 1)
    ]
