"""Project categorized bank rows into the ledger and operating reports."""
from collections import defaultdict
from decimal import Decimal

from lib.accounting_chart import (
    ACCOUNTS, ACCOUNT_GROUP, BANK_TRANSFER_CLEARING, BUSINESS_BANK, CAPITAL_CONTRIBUTIONS, COST_GROUPS, INCOME_GROUPS,
)
from lib.bank_ledger import bank_entry_source, capital_bank_source
from lib.expense_accounting import STATUTORY_PAYABLES
from lib.ledger import money

ACCOUNT_POSTING = "Chart of accounts"
MATCHED_ENTRY_OFFSETS = {
    "ESIC payment": STATUTORY_PAYABLES["ESIC"],
    "Transfer in": BANK_TRANSFER_CLEARING,
    "Transfer out": BANK_TRANSFER_CLEARING,
}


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


async def bank_vouchers(db, cutoff, manual_references):
    candidates = {}
    async for entry in db.bank_entries.find(
        {"category": {"$in": [ACCOUNT_POSTING, *MATCHED_ENTRY_OFFSETS]}, "status": "Active",
         "transaction_date": {"$lte": cutoff}},
        {"_id": 0},
    ):
        source_ref = "bank:" + entry["id"]
        if source_ref in manual_references:
            continue
        if entry["category"] != ACCOUNT_POSTING:
            candidates[source_ref] = (bank_entry_source(entry), MATCHED_ENTRY_OFFSETS[entry["category"]])
            continue
        yield {
            "id": source_ref,
            "entry_date": entry["transaction_date"],
            "created_at": entry["created_at"],
            "description": entry["description"],
            "reference": " · ".join(value for value in (entry.get("reference"), entry.get("notes")) if value),
            "lines": posting_lines(entry),
        }

    async for capital in db.capital_contributions.find({"status": "Active"}, {"_id": 0}):
        if capital.get("bank_name", "").casefold() == "cash":
            continue
        source = capital_bank_source(capital)
        if source["source_ref"] not in manual_references:
            candidates[source["source_ref"]] = (source, CAPITAL_CONTRIBUTIONS)

    if not candidates:
        return
    links = await db.bank_links.find(
        {"source_ref": {"$in": list(candidates)}, "statement_id": {"$ne": None}}, {"_id": 0},
    ).to_list(None)
    if not links:
        return
    statements = {row["id"]: row async for row in db.bank_statement_rows.find(
        {"id": {"$in": [link["statement_id"] for link in links]}, "status": "Active",
         "transaction_date": {"$lte": cutoff}},
        {"_id": 0},
    )}
    for link in links:
        source_ref = link["source_ref"]
        source, offset = candidates[source_ref]
        statement = statements.get(link["statement_id"])
        if not statement or (
            source["signature"] != link["source_signature"]
            or statement["account_id"] != link["account_id"]
            or statement["amount_paise"] != source["amount_paise"]
            or source["fixed_account_id"] not in (None, statement["account_id"])
            or source["origin_statement_id"] not in (None, statement["id"])
        ):
            continue
        yield {
            "id": source_ref,
            "entry_date": statement["transaction_date"],
            "created_at": statement["created_at"],
            "description": source["description"],
            "reference": statement.get("reference") or source_ref,
            "lines": posting_lines({"amount_paise": statement["amount_paise"], "account_code": offset}),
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
