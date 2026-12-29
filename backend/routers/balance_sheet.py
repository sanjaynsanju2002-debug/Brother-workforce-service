"""Owner-reviewed closing balances; missing bank balances are never invented."""
import calendar
import hashlib
import json
from datetime import date, datetime, timezone
from types import SimpleNamespace
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from lib.accounting_chart import ACCOUNTS, CAPITAL_CONTRIBUTIONS, COST_GROUPS
from lib.bank_accounting import balance_movements
from lib.auth import require_owner
from lib.db import db
from lib.ledger import LedgerAmount, amount, money, opening_receipt, today
from lib.months import MONTH_PATTERN, service_month
from lib.bank_reconciliation import reconciled_bank_balances
from lib.expense_accounting import PAYMENT_REVIEW, TRADE_PAYABLES
from lib.expense_payments import expense_month_query, supplier_dues
from lib.profitability import period_close, profit_report
from lib.settled_activity import dated_invoice_receipts, management_activity
from lib.statutory import statutory_type
from routers.operations import write_record

router = APIRouter(prefix="/admin/balance-sheet", dependencies=[Depends(require_owner)])
EXPENSE_SETTLEMENT_ACCOUNTS = {PAYMENT_REVIEW, TRADE_PAYABLES}
EXPENSE_ACCOUNTS = {code for code, _, group in ACCOUNTS if group in COST_GROUPS}
EXPENSE_CAPITAL_ACCOUNTS = {CAPITAL_CONTRIBUTIONS} | EXPENSE_SETTLEMENT_ACCOUNTS | EXPENSE_ACCOUNTS


class ClosingBalances(BaseModel):
    model_config = ConfigDict(extra="forbid")
    bank: LedgerAmount | None = None
    cash: LedgerAmount | None = None
    receivables: LedgerAmount | None = None
    fixed_assets: LedgerAmount | None = None
    other_assets: LedgerAmount | None = None
    loans: LedgerAmount | None = None
    payables: LedgerAmount | None = None
    tax_payable: LedgerAmount | None = None
    other_liabilities: LedgerAmount | None = None
    opening_capital: LedgerAmount | None = None
    opening_retained_earnings: Decimal | None = Field(default=None, ge=-100_000_000_000_000, le=100_000_000_000_000, decimal_places=2, allow_inf_nan=False)
    drawings: LedgerAmount | None = None


class BalanceSheetInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    month: str = Field(pattern=MONTH_PATTERN)
    revision: int | None = Field(default=None, ge=1)
    source_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    balances: ClosingBalances
    add_tracked_expense_dues: bool = False
    reviewed: bool = False
    notes: str = Field(default="", max_length=1000)


class BalanceSheetRecord(BaseModel):
    id: str
    month: str = Field(pattern=MONTH_PATTERN)
    revision: int = Field(ge=1)
    source_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    balances: ClosingBalances
    add_tracked_expense_dues: bool = False
    reviewed: bool
    notes: str = ""
    reviewed_by: str | None = None
    reviewed_at: str | None = None
    created_at: str
    updated_at: str


def closing_date(month, *, allow_current=False):
    year, number = map(int, month.split("-"))
    day = f"{month}-{calendar.monthrange(year, number)[1]:02d}"
    if day > today() and not (allow_current and month == today()[:7]):
        raise HTTPException(422, "Choose a completed month for the balance sheet")
    return day


def calculate(balances, capital, profit, tracked_expense_dues=0, tracked_receivables=None):
    values = balances.model_dump()
    total = lambda fields: sum((amount(values[field]) for field in fields), Decimal("0"))
    assets = total(("bank", "cash", "fixed_assets", "other_assets")) + amount(
        tracked_receivables if values["receivables"] is None else values["receivables"])
    liabilities = total(("loans", "payables", "tax_payable", "other_liabilities")) + amount(tracked_expense_dues)
    equity = amount(capital) + amount(profit) + total(("opening_capital", "opening_retained_earnings")) - amount(values["drawings"])
    return {"assets": money(assets), "liabilities": money(liabilities), "equity": money(equity),
            "liabilities_and_equity": money(liabilities + equity), "difference": money(assets - liabilities - equity),
            "missing_balances": [key for key, value in values.items() if value is None]}


def invoice_balances(rows, cutoff):
    receivable = Decimal(0)
    count = 0
    for row in rows:
        month = service_month(row)
        day = row.get("invoice_date") or (period_close(month) if month else None)
        if not day or day > cutoff:
            continue
        received = opening_receipt(row) + sum((amount(p["amount"]) for p in dated_invoice_receipts(row, cutoff)), Decimal(0))
        receivable += max(Decimal(0), amount(row["totals"]["total"]) - received)
        count += 1
    return {"amount": money(receivable), "invoice_count": count}


def expense_capital_credit(voucher):
    # These vouchers settle an existing expense with owner capital. An expense
    # reclassification may accompany settlement, but must leave total costs unchanged.
    capital_credit = settlement_debit = expense_net = Decimal(0)
    for line in voucher["lines"]:
        code = line["account_code"]
        if code not in EXPENSE_CAPITAL_ACCOUNTS:
            return Decimal(0)
        net = amount(line["debit"]) - amount(line["credit"])
        if code == CAPITAL_CONTRIBUTIONS:
            capital_credit -= net
        elif code in EXPENSE_SETTLEMENT_ACCOUNTS:
            settlement_debit += net
        else:
            expense_net += net
    return capital_credit if settlement_debit == capital_credit and expense_net == 0 else Decimal(0)


async def sources(month, *, allow_current=False, through_today=False):
    day = closing_date(month, allow_current=allow_current)
    if through_today:
        day = min(day, today())
    capital = await db.capital_contributions.find({"status": "Active", "deposit_date": {"$lte": day}}, {"_id": 0}).to_list(None)
    registered_capital = sum((amount(row["amount"]) for row in capital), Decimal(0))
    source_data = {"capital": capital}
    expense_capital = Decimal(0)
    capital_vouchers = []
    async for voucher in db.accounting_vouchers.find(
        {"entry_date": {"$lte": day}}, {"_id": 0, "id": 1, "entry_date": 1, "lines": 1},
    ):
        credit = expense_capital_credit(voucher)
        if credit:
            expense_capital += credit
            capital_vouchers.append(voucher)
    if capital_vouchers:
        source_data["expense_capital_vouchers"] = capital_vouchers
    invoice_rows = await db.invoices.find({}, {"_id": 0}).to_list(None)
    source_data["invoices"] = [row for row in invoice_rows if service_month(row) is None or service_month(row) <= month
                               or row.get("invoice_date") and row["invoice_date"] <= day]
    source_data["expenses"] = await db.expenses.find(
        expense_month_query(month, through_month=True), {"_id": 0, "bill_data": 0},
    ).to_list(None)
    for collection in ("payroll", "bank_entries"):
        source_data[collection] = await db[collection].find({"month": {"$lte": month}}, {"_id": 0, "bill_data": 0}).to_list(None)
    class Cursor:
        def __init__(self, rows): self.rows = rows
        async def to_list(self, count): return self.rows if count is None else self.rows[:count]
        def __aiter__(self):
            async def iterate():
                for row in self.rows: yield row
            return iterate()
    def collection(rows):
        return SimpleNamespace(find=lambda *args, **kwargs: Cursor(rows))
    clients = await db.clients.find({}, {"id": 1, "name": 1, "archived": 1}).to_list(None)
    snapshot = SimpleNamespace(clients=collection(clients), **{name: collection(source_data[name]) for name in ("invoices", "payroll", "expenses", "bank_entries")})
    report = await profit_report(snapshot, month, through_month=True, end_date=day if through_today else None)
    receivables = invoice_balances(source_data["invoices"], day)
    def total(field):
        return sum((amount(row[field]) for row in report["items"]), Decimal("0"))

    profit = total("profit")
    # Include revisions, receipts and details, so review becomes stale even when a
    # source edit happens to leave the aggregate profit unchanged.
    canonical = {key: sorted(rows, key=lambda row: str(row.get("id", ""))) for key, rows in source_data.items()}
    banks = await reconciled_bank_balances(db, month)
    dues = supplier_dues(source_data["expenses"], day)
    canonical["bank_review"] = banks
    if any(statutory_type(row) for row in source_data["expenses"]):
        canonical["statutory_classification"] = {row["id"]: statutory_type(row) for row in source_data["expenses"] if statutory_type(row)}
    fingerprint = hashlib.sha256(json.dumps(canonical, sort_keys=True, default=str).encode()).hexdigest()
    warnings = []
    if report["unassigned_invoice_count"]:
        warnings.append("Some invoices have no service month and are excluded from accumulated profit. Assign their months before reconciling.")
    invoice_months = {(row.get("company_id"), service_month(row)) for row in source_data["invoices"] if service_month(row)}
    payroll_months = {(row.get("company_id"), row.get("month")) for row in source_data["payroll"]}
    missing_payroll = invoice_months - payroll_months
    if missing_payroll:
        warnings.append("Some invoiced companies have no saved payroll. Confirm whether salary costs are missing or client-paid.")
    activity = {
        "revenue": money(total("revenue")),
        "service_charge_income": money(total("service_charge_income")),
        "operating_expenses": money(total("operating_expenses")),
        "payroll_cost": money(total("payroll_cost")),
        "payroll_shortfall": report["payroll_shortfall"],
    }
    return {"as_of": day, "recorded_capital": money(registered_capital + expense_capital),
            "expense_capital": money(expense_capital), "accumulated_profit": money(profit), "activity": activity,
            "source_fingerprint": fingerprint, "bank_balances": banks,
            "bank_account_movements": balance_movements(source_data["bank_entries"], day),
            "supplier_dues": dues, "invoice_balances": receivables, "warnings": warnings, "unassigned_invoice_count": report["unassigned_invoice_count"]}


@router.get("")
async def get_balance_sheet(month: str = Query(pattern=MONTH_PATTERN), preview: bool = False, through_today: bool = False,
                            include_management: bool = False, activity_start: date | None = None):
    if preview and month != today()[:7]:
        raise HTTPException(422, "The current-month preview is available for this month only")
    if through_today and not preview:
        raise HTTPException(422, "Today's cutoff is available for the current preview")
    source = await sources(month, allow_current=preview, through_today=through_today)
    if include_management:
        end = min(source["as_of"], today())
        start = activity_start.isoformat() if activity_start else None
        if start and start > end:
            raise HTTPException(422, "The activity start date must be on or before the cutoff")
        source["management"] = await management_activity(db, start, end, include_invoices=False)
    saved = await db.balance_sheets.find_one({"id": f"balance-sheet-{month}"}, {"_id": 0})
    balances = ClosingBalances(**(saved or {}).get("balances", {}))
    add_expense_dues = (saved or {}).get("add_tracked_expense_dues", saved is None)
    totals = calculate(balances, source["recorded_capital"], source["accumulated_profit"],
                       source["supplier_dues"]["amount"] if add_expense_dues else 0, source["invoice_balances"]["amount"])
    stale = bool(saved and saved["source_fingerprint"] != source["source_fingerprint"])
    reconciled = bool(saved and saved.get("reviewed") and not stale and not totals["missing_balances"] and totals["difference"] == "0.00")
    return {"month": month, "preview": preview, **source, "saved": BalanceSheetRecord(**saved) if saved else None, "totals": totals,
            "sources_changed": stale, "add_tracked_expense_dues": add_expense_dues, "status": "Reconciled" if reconciled else "Review needed" if stale else "Draft"}


@router.put("", response_model=BalanceSheetRecord)
async def save_balance_sheet(payload: BalanceSheetInput, request: Request):
    source = await sources(payload.month)
    if payload.source_fingerprint != source["source_fingerprint"]:
        raise HTTPException(409, "Invoices, payroll, expenses or capital changed. Reload the source figures and review closing balances before saving.")
    totals = calculate(payload.balances, source["recorded_capital"], source["accumulated_profit"],
                       source["supplier_dues"]["amount"] if payload.add_tracked_expense_dues else 0, source["invoice_balances"]["amount"])
    if payload.reviewed and (totals["missing_balances"] or totals["difference"] != "0.00" or source["unassigned_invoice_count"]):
        raise HTTPException(422, "Enter every closing balance (zero if none), assign invoice months and reconcile the difference before marking reviewed.")
    request.state.audit_subject = f"Balance sheet · {payload.month}"
    return await write_record("balance_sheets", f"balance-sheet-{payload.month}", {
        "month": payload.month, "source_fingerprint": payload.source_fingerprint,
        "balances": payload.balances.model_dump(mode="json"), "reviewed": payload.reviewed, "notes": payload.notes,
        "add_tracked_expense_dues": payload.add_tracked_expense_dues,
        "reviewed_by": request.state.admin["name"] if payload.reviewed else None,
        "reviewed_at": datetime.now(timezone.utc).isoformat() if payload.reviewed else None,
    }, payload.revision)
