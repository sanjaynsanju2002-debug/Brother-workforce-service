"""Expense recognition and settlements are independent: paying never posts another cost."""
from decimal import Decimal
from lib.ledger import amount


def expense_paid(doc, as_of=None):
    if not doc.get("payments_tracked"):
        return Decimal(doc["amount_paise"]) / 100
    return sum((amount(p["amount"]) for p in doc.get("payments", [])
                if not p.get("voided_at") and (as_of is None or p["payment_date"] <= as_of)), Decimal("0"))


def expense_balance(doc, as_of=None):
    return max(Decimal("0"), Decimal(doc["amount_paise"]) / 100 - expense_paid(doc, as_of))


def expense_status(doc):
    if not doc.get("payments_tracked"):
        return "Legacy paid"
    paid = expense_paid(doc)
    return "Paid" if paid >= Decimal(doc["amount_paise"]) / 100 else "Partially paid" if paid else "Unpaid"
