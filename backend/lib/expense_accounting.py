"""Read-only accounting entries derived from expenses and their settlements."""
from decimal import Decimal

from lib.expense_payments import active_expense_payments, expense_month_query, expense_recognition_date
from lib.ledger import amount, money
from lib.statutory import statutory_type

BANK = 1010
CASH = 1020
PREPAYMENTS = 1060
PAYMENT_REVIEW = 1065
TRADE_PAYABLES = 2010
STATUTORY_PAYABLES = {"ESIC": 2040, "GST": 2060}
BANK_CHARGES = 6070
BUSINESS_EXPENSES = 6100


def posting(source_id, date, description, debit, credit):
    return {
        "id": source_id, "entry_date": date, "description": description, "reference": source_id,
        "lines": [
            {"account_code": code, "debit": money(value), "credit": None} for code, value in debit if value
        ] + [
            {"account_code": code, "debit": None, "credit": money(value)} for code, value in credit if value
        ],
    }


def payment_account(method):
    return {"Bank": BANK, "UPI": BANK, "Cash": CASH}.get(method, PAYMENT_REVIEW)


def expense_postings(doc, cutoff):
    source = "expense:" + doc["id"]
    description = doc["description"]
    incurred = expense_recognition_date(doc)
    total = Decimal(doc["amount_paise"]) / 100
    statutory_account = STATUTORY_PAYABLES.get(statutory_type(doc))
    if statutory_account:
        if not doc.get("payments_tracked") and doc["expense_date"] <= cutoff:
            yield posting(source, doc["expense_date"], description, [(statutory_account, total)], [(PAYMENT_REVIEW, total)])
        for payment in active_expense_payments(doc, cutoff):
            paid = amount(payment["amount"])
            yield posting(f"{source}:{payment['id']}", payment["payment_date"], description,
                          [(statutory_account, paid)], [(payment_account(payment.get("method")), paid)])
        return
    if not doc.get("payments_tracked"):
        if incurred <= cutoff:
            yield posting(source, incurred, description, [(BUSINESS_EXPENSES, total)], [(PAYMENT_REVIEW, total)])
        return
    paid_early = Decimal(0)
    for payment in active_expense_payments(doc, cutoff):
        paid = amount(payment["amount"])
        paid_on = payment["payment_date"]
        is_advance = paid_on < incurred
        if is_advance:
            paid_early += paid
        yield posting(f"{source}:{payment['id']}", paid_on, "Payment for " + description,
                      [(PREPAYMENTS if is_advance else TRADE_PAYABLES, paid)],
                      [(payment_account(payment.get("method")), paid)])
    if incurred <= cutoff:
        yield posting(source, incurred, description, [(BUSINESS_EXPENSES, total)],
                      [(PREPAYMENTS, paid_early), (TRADE_PAYABLES, total - paid_early)])


async def business_expense_activity(db, cutoff, manual_references):
    criteria = expense_month_query(cutoff[:7], through_month=True)
    query = {"cost_type": {"$ne": "Payroll"}, "$or": [
        criteria, {"payments.payment_date": {"$lte": cutoff}},
    ]}
    projection = {"_id": 0, "id": 1, "month": 1, "expense_date": 1, "description": 1,
                  "amount_paise": 1, "payments_tracked": 1, "payments": 1, "statutory_type": 1}
    async for doc in db.expenses.find(query, projection):
        for row in expense_postings(doc, cutoff):
            if row["id"] not in manual_references:
                yield row
    async for doc in db.bank_entries.find(
        {"status": "Active", "category": "Bank charge", "transaction_date": {"$lte": cutoff}},
        {"id": 1, "transaction_date": 1, "description": 1, "amount_paise": 1},
    ):
        source = "bank:" + doc["id"]
        if source not in manual_references:
            value = abs(Decimal(doc["amount_paise"])) / 100
            yield posting(source, doc["transaction_date"], doc["description"], [(BANK_CHARGES, value)], [(BANK, value)])
