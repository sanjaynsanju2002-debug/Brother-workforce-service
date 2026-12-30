"""Owner-only accounting journal and reports derived from posted vouchers."""
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pymongo.errors import DuplicateKeyError

from lib.accounting_chart import ACCOUNTS, COST_GROUPS, INCOME_GROUPS, BANK_POSTING_CODES
from lib.bank_accounting import bank_vouchers
from lib.auth import require_owner
from lib.db import db
from lib.expense_accounting import business_expense_activity
from lib.ledger import amount, money, today
from models.accounting import ACCOUNT_CODES, JournalVoucher, PostedVoucher

router = APIRouter(prefix="/admin/accounting", dependencies=[Depends(require_owner)])
PAGE_SIZE = 25
REPORT_GROUPS = ("Current assets", "Non-current assets", "Current liabilities", "Non-current liabilities", "Equity")
OPERATING_GROUPS = INCOME_GROUPS | COST_GROUPS
VOUCHER_ORDER = [("entry_date", 1), ("created_at", 1), ("id", 1)]


def check_cutoff(day: date) -> str:
    cutoff = day.isoformat()
    if cutoff > today():
        raise HTTPException(422, "Choose a date on or before today")
    return cutoff


def line_net(line):
    return amount(line["debit"]) - amount(line["credit"])


@router.get("/accounts")
async def list_accounts(for_bank: bool = False):
    return [{"code": code, "name": name, "group": group} for code, name, group in ACCOUNTS
            if not for_bank or code in BANK_POSTING_CODES]


@router.post("/vouchers", response_model=PostedVoucher)
async def post_voucher(payload: JournalVoucher, request: Request):
    check_cutoff(payload.entry_date)
    document = payload.model_dump(mode="json")
    for line in document["lines"]:
        for side in ("debit", "credit"):
            if line[side] is not None:
                line[side] = money(line[side])
    record = {**document, "posted_by": request.state.admin["name"],
              "created_at": datetime.now(timezone.utc).isoformat()}
    request.state.audit_subject = f"Accounting voucher {payload.id}"
    try:
        await db.accounting_vouchers.insert_one({"_id": payload.id, **record})
    except DuplicateKeyError:
        existing = await db.accounting_vouchers.find_one({"id": payload.id}, {"_id": 0})
        if not existing or any(existing[key] != value for key, value in document.items()):
            raise HTTPException(409, "This voucher number is already posted. Use a new voucher number.")
        return existing
    return record


@router.get("/vouchers")
async def list_vouchers(page: Annotated[int, Query(ge=1, le=10000)] = 1):
    cursor = db.accounting_vouchers.find({}, {"_id": 0}).sort(
        [(field, -direction) for field, direction in VOUCHER_ORDER]
    ).skip((page - 1) * PAGE_SIZE)
    rows = await cursor.to_list(PAGE_SIZE + 1)
    return {"items": rows[:PAGE_SIZE], "has_more": len(rows) > PAGE_SIZE}


@router.get("/ledger")
async def get_ledger(account_code: int, as_of: date, page: Annotated[int, Query(ge=1, le=10000)] = 1):
    cutoff = check_cutoff(as_of)
    if account_code not in ACCOUNT_CODES:
        raise HTTPException(422, "Choose a listed account")
    manual, expenses, bank = await accounting_activity(cutoff)
    activity = sorted((*manual, *expenses, *bank), key=lambda row: (row["entry_date"], row.get("created_at", ""), row["id"]))
    running = Decimal(0)
    rows = []
    seen = 0
    start = (page - 1) * PAGE_SIZE
    for voucher in activity:
        for line_number, line in enumerate(voucher["lines"], start=1):
            if line["account_code"] != account_code:
                continue
            running += line_net(line)
            if start <= seen < start + PAGE_SIZE:
                rows.append({
                    "id": f'{voucher["id"]}-{line_number}',
                    "voucher": voucher["id"], "entry_date": voucher["entry_date"],
                    "description": voucher["description"], "reference": voucher["reference"],
                    "debit": line["debit"], "credit": line["credit"], "running": money(running),
                })
            seen += 1
    return {"items": rows, "closing": money(running) if seen else None, "has_more": seen > start + PAGE_SIZE}


def report_values(vouchers, cutoff: str, start: str):
    voucher_count = 0
    balances = dict.fromkeys(ACCOUNT_CODES, Decimal(0))
    prior_earnings = Decimal(0)
    operating_codes = {code for code, _, group in ACCOUNTS if group in OPERATING_GROUPS}
    for voucher in vouchers:
        voucher_count += 1
        for line in voucher["lines"]:
            code = line["account_code"]
            net = line_net(line)
            balances[code] += net
            if code in operating_codes and voucher["entry_date"] < start:
                prior_earnings -= net

    def visible(value):
        return money(value) if voucher_count else None

    trial = [{"code": code, "name": name, "group": group,
              "debit": visible(max(Decimal(0), balances[code])),
              "credit": visible(max(Decimal(0), -balances[code]))} for code, name, group in ACCOUNTS]
    debits = sum((value for value in balances.values() if value > 0), Decimal(0))
    credits = -sum((value for value in balances.values() if value < 0), Decimal(0))
    groups = {group: [] for group in REPORT_GROUPS}
    for code, name, group in ACCOUNTS:
        if group in groups:
            net = balances[code] if group.endswith("assets") else -balances[code]
            groups[group].append((name, net))
    earnings = -sum((balances[code] for code in operating_codes), Decimal(0))
    groups["Equity"].extend([
        ("Earnings or losses from prior ledger years", prior_earnings),
        ("Current financial year profit or loss to date", earnings - prior_earnings),
    ])
    totals = {group: sum((value for _, value in rows), Decimal(0)) for group, rows in groups.items()}
    assets = totals["Current assets"] + totals["Non-current assets"]
    liabilities_equity = totals["Current liabilities"] + totals["Non-current liabilities"] + totals["Equity"]
    return {
        "as_of": cutoff, "voucher_count": voucher_count, "trial": trial,
        "trial_totals": {"debit": visible(debits), "credit": visible(credits), "difference": visible(debits - credits)},
        "balance": [{"group": group, "items": [{"name": name, "amount": visible(value)} for name, value in rows],
                     "subtotal": visible(totals[group])} for group, rows in groups.items()],
        "balance_totals": {"assets": visible(assets), "liabilities_equity": visible(liabilities_equity),
                           "difference": visible(assets - liabilities_equity)},
    }


async def accounting_activity(cutoff):
    manual = await db.accounting_vouchers.find(
        {"entry_date": {"$lte": cutoff}},
        {"_id": 0, "id": 1, "entry_date": 1, "created_at": 1, "description": 1, "reference": 1, "lines": 1},
    ).to_list(None)
    references = {row.get("reference") for row in manual if row.get("reference")}
    expenses = [row async for row in business_expense_activity(db, cutoff, references)]
    manual_bank_refs = references | {row["id"] for row in manual}
    bank = [row async for row in bank_vouchers(db, cutoff, manual_bank_refs)]
    return manual, expenses, bank


@router.get("/reports")
async def get_reports(as_of: date):
    cutoff = check_cutoff(as_of)
    year = as_of.year if as_of.month >= 4 else as_of.year - 1
    start = f"{year:04d}-04-01"
    manual, expenses, bank = await accounting_activity(cutoff)
    return {**report_values((*manual, *expenses, *bank), cutoff, start),
            "expense_posting_count": len(expenses), "bank_posting_count": len(bank)}
