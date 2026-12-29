"""Project categorized bank rows into the ledger and operating reports."""
from collections import defaultdict
from decimal import Decimal

from lib.accounting_chart import ACCOUNTS, ACCOUNT_GROUP, BUSINESS_BANK, COST_GROUPS, INCOME_GROUPS
from lib.ledger import money

ACCOUNT_POSTING = "Chart of accounts"


def bank_profit_effect(entry):
    """Return signed (income, expense) in paise, including legacy adjustments."""
    value = entry["amount_paise"]
    category = entry["category"]
    if category == "Bank charge":
        return 0, abs(value)
    if category == "Interest income":
        return value, 0
    if category == ACCOUNT_POSTING:
        group = ACCOUNT_GROUP.get(entry.get("account_code"))
        if group in INCOME_GROUPS:
            return value, 0
        if group in COST_GROUPS:
            return 0, -value
    return 0, 0


def posting_lines(entry):
    value = Decimal(abs(entry["amount_paise"])) / 100
    debit, credit = (BUSINESS_BANK, entry["account_code"]) if entry["amount_paise"] > 0 else (entry["account_code"], BUSINESS_BANK)
    return [
        {"account_code": debit, "debit": money(value), "credit": None},
        {"account_code": credit, "debit": None, "credit": money(value)},
    ]


async def bank_vouchers(db, cutoff):
    async for entry in db.bank_entries.find(
        {"category": ACCOUNT_POSTING, "status": "Active", "transaction_date": {"$lte": cutoff}},
        {"_id": 0},
    ):
        yield {
            "id": "bank:" + entry["id"],
            "entry_date": entry["transaction_date"],
            "created_at": entry["created_at"],
            "description": entry["description"],
            "reference": " · ".join(value for value in (entry.get("reference"), entry.get("notes")) if value),
            "lines": posting_lines(entry),
        }


def balance_movements(entries, cutoff):
    """Signed debit minus credit movements from categorized rows through cutoff."""
    balances = defaultdict(int)
    for entry in entries:
        if entry["category"] != ACCOUNT_POSTING or entry["status"] != "Active" or entry["transaction_date"] > cutoff:
            continue
        balances[BUSINESS_BANK] += entry["amount_paise"]
        balances[entry["account_code"]] -= entry["amount_paise"]
    return [
        {"code": code, "name": name, "group": group, "movement": money(Decimal(balances[code]) / 100)}
        for code, name, group in ACCOUNTS
        if balances.get(code) and group not in INCOME_GROUPS | COST_GROUPS
    ]
