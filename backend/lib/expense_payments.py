"""Expense recognition and settlements are independent: paying never posts another cost."""
from calendar import monthrange
from decimal import Decimal
from lib.ledger import amount, money
from lib.statutory import statutory_type


def expense_month_query(month, *, through_month=False):
    """Fall back to the bill's month only on rows without a saved service month."""
    service_month = {"$lte": month, "$ne": ""} if through_month else month
    bill_date = {"$lte": f"{month}-31"} if through_month else {"$regex": f"^{month}-"}
    return {"$or": [{"month": service_month}, {"month": {"$in": [None, ""]}, "expense_date": bill_date}]}


def expense_recognition_date(doc):
    day = doc.get("expense_date") or ""
    month = doc.get("month") or day[:7]
    if day and day.startswith(month + "-"):
        return day
    year, number = map(int, month.split("-"))
    return f"{month}-{monthrange(year, number)[1]:02d}"


def active_expense_payments(doc, as_of=None):
    return (payment for payment in doc.get("payments", []) if not payment.get("voided_at")
            and (as_of is None or payment["payment_date"] <= as_of))


def expense_paid(doc, as_of=None):
    if not doc.get("payments_tracked"):
        return Decimal(doc["amount_paise"]) / 100
    return sum((amount(p["amount"]) for p in active_expense_payments(doc, as_of)), Decimal("0"))


def expense_balance(doc, as_of=None):
    return max(Decimal("0"), Decimal(doc["amount_paise"]) / 100 - expense_paid(doc, as_of))


def expense_status(doc):
    if not doc.get("payments_tracked"):
        return "Legacy paid"
    paid = expense_paid(doc)
    return "Paid" if paid >= Decimal(doc["amount_paise"]) / 100 else "Partially paid" if paid else "Unpaid"


def supplier_dues(rows, as_of):
    operating = [row for row in rows if row.get("cost_type") != "Payroll" and not statutory_type(row) and expense_recognition_date(row) <= as_of]
    return {"amount": money(sum((expense_balance(row, as_of) for row in operating if row.get("payments_tracked")), Decimal(0))),
            "legacy_count": sum(not row.get("payments_tracked") for row in operating)}
