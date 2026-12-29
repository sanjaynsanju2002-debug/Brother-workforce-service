"""Monthly revenue and expenses from saved business records."""

from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from lib.auth import require_admin
from lib.db import db
from lib.ledger import today
from lib.months import MONTH_PATTERN
from lib.profitability import period_close
from lib.settled_activity import management_activity

router = APIRouter(prefix="/admin", dependencies=[Depends(require_admin)])


class ServiceChargeEntry(BaseModel):
    invoice_id: str
    invoice_number: str
    company_id: str | None
    company_name: str
    invoice_date: str
    service_month: str
    revision: int
    amount: str


class ProfitLoss(BaseModel):
    month: str
    start_date: str | None = None
    end_date: str | None = None
    invoice_revenue: str = "0.00"
    other_income: str = "0.00"
    revenue: str
    service_charge_income: str = "0.00"
    service_charge_entries: list[ServiceChargeEntry] = Field(default_factory=list)
    expenses: str
    profit_loss: str
    invoice_count: int
    expense_count: int
    unpaid_invoice_amount: str
    unpaid_invoice_count: int
    unassigned_invoice_count: int
    unassigned_invoice_revenue: str
    payroll_cost: str = "0.00"
    operating_expenses: str = "0.00"
    salary_cash_expenses: str = "0.00"
    missing_payroll_companies: int = 0
    salary_payments_recorded: str = "0.00"
    payroll_shortfall: str = "0.00"
    service_charges_after_shortfall: str = "0.00"
    management: dict | None = None
    bank_categories: list[dict] = Field(default_factory=list)


@router.get("/profit-loss", response_model=ProfitLoss)
async def monthly_profit_loss(
    month: str | None = Query(default=None, pattern=MONTH_PATTERN),
    start_date: date | None = None,
    end_date: date | None = None,
    include_management: bool = False,
):
    from lib.profitability import profit_report
    if start_date or end_date:
        if month or not start_date or not end_date or start_date > end_date or end_date.isoformat() > today():
            raise HTTPException(422, "Choose a valid start and end date through today")
        if start_date.year < 1000:
            raise HTTPException(422, "Choose a start year of 1000 or later")
        start, end = start_date.isoformat(), end_date.isoformat()
        month = end[:7]
        report = await profit_report(db, month, through_month=True, start_date=start, end_date=end)
    elif month:
        start = end = None
        report = await profit_report(db, month)
    else:
        raise HTTPException(422, "Choose a month or date range")
    rows = report["items"]
    def total(field):
        return sum((Decimal(str(r[field])) for r in rows), Decimal("0"))
    costs = total("payroll_cost") + total("operating_expenses")
    management = await management_activity(db, start or f"{month}-01", end or min(period_close(month), today())) if include_management else None
    return ProfitLoss(month=month, start_date=start, end_date=end, invoice_revenue=f"{total('revenue') - total('other_income'):.2f}", other_income=f"{total('other_income'):.2f}", revenue=f"{total('revenue'):.2f}",
        service_charge_income=f"{total('service_charge_income'):.2f}", service_charge_entries=report["service_charge_entries"], expenses=f"{costs:.2f}",
        profit_loss=f"{total('profit'):.2f}", invoice_count=sum(r["invoice_count"] for r in rows),
        expense_count=sum(r["expense_count"] for r in rows), unpaid_invoice_amount=f"{total('unpaid'):.2f}",
        unpaid_invoice_count=sum(r["unpaid_count"] for r in rows),
        unassigned_invoice_count=report["unassigned_invoice_count"], unassigned_invoice_revenue=report["unassigned_month_revenue"],
        payroll_cost=f"{total('payroll_cost'):.2f}", operating_expenses=f"{total('operating_expenses'):.2f}",
        salary_cash_expenses=f"{total('salary_cash_expenses'):.2f}",
        missing_payroll_companies=report["missing_payroll_companies"],
        salary_payments_recorded=report["salary_payments_recorded"],
        payroll_shortfall=report["payroll_shortfall"], service_charges_after_shortfall=report["service_charges_after_shortfall"],
        management=management, bank_categories=report["bank_categories"])
