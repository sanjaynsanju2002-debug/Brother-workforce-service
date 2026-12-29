"""Management reporting from dated receipts, remittances and saved costs."""
from collections import defaultdict
from decimal import Decimal
from lib.bank_accounting import ACCOUNT_POSTING, bank_profit_effect

from lib.expense_payments import active_expense_payments, expense_recognition_date
from lib.ledger import amount, money, opening_receipt
from lib.statutory import statutory_type


def dated_invoice_receipts(invoice, cutoff):
    return (receipt for receipt in invoice.get("payments", []) if not receipt.get("voided_at")
            and receipt.get("payment_date") and receipt["payment_date"] <= cutoff)


def invoice_value(invoice):
    totals = invoice["totals"]
    gross = amount(totals["total"])
    saved_gst = totals.get("gst_amount")
    gst = amount(saved_gst) if saved_gst is not None else gross - amount(totals["subtotal"])
    return gross, gst, amount(totals.get("esi_amount"))


def settled_invoices(invoices, start, end):
    undated = Decimal(0)
    undated_count = 0
    entries = []
    for invoice in invoices:
        gross, gst, esic = invoice_value(invoice)
        if gross <= 0:
            continue
        settled_amount = opening_receipt(invoice)
        if settled_amount >= gross:
            # A migrated Paid flag has no reliable deposit date. Keep it visible
            # for review without assigning it to an arbitrary report period.
            if not invoice.get("invoice_date") or invoice["invoice_date"] <= end:
                undated += gross
                undated_count += 1
            continue
        for receipt in sorted(dated_invoice_receipts(invoice, end), key=lambda row: row["payment_date"]):
            settled_amount += amount(receipt["amount"])
            if settled_amount < gross:
                continue
            if not start or receipt["payment_date"] >= start:
                entries.append({"invoice_id": invoice.get("id", ""), "invoice_number": invoice.get("invoice_number", ""),
                                "company_name": invoice.get("client_name", ""), "paid_on": receipt["payment_date"],
                                "invoice_total": money(gross), "gst_billed": money(gst), "esic_billed": money(esic),
                                "service_charge": money(amount(invoice["totals"].get("service_charge")))})
            break
    entries.sort(key=lambda row: (row["paid_on"], row["invoice_number"], row["invoice_id"]))
    return entries, undated, undated_count


async def management_activity(db, start, end, *, include_invoices=True):
    def in_period(day):
        return bool(day and day <= end and (not start or day >= start))

    invoice_fields = {key: 1 for key in ("id", "invoice_number", "client_name", "invoice_date", "totals", "payment_status", "opening_paid_amount", "payments")}
    invoices = await db.invoices.find({}, invoice_fields).to_list(None)
    entries, undated, undated_count = settled_invoices(invoices, start, end)
    recorded_receipts = sum((amount(p["amount"]) for doc in invoices for p in dated_invoice_receipts(doc, end)
                             if in_period(p["payment_date"])), Decimal(0))
    statutory = defaultdict(Decimal)
    manual_outflows = set()
    manual_expenses = bank_charges = categorized_expenses = other_income = salaries_paid = Decimal(0)
    expense_fields = {key: 1 for key in ("statutory_type", "description", "expense_date", "month", "amount_paise", "cost_type", "payments_tracked", "payments")}
    async for row in db.expenses.find({}, expense_fields):
        if row.get("cost_type") == "Payroll":
            continue
        kind = statutory_type(row)
        value = Decimal(row["amount_paise"]) / 100
        if kind:
            if row.get("payments_tracked"):
                for payment in active_expense_payments(row, end):
                    day = payment["payment_date"]
                    if not in_period(day):
                        continue
                    paid = amount(payment["amount"])
                    statutory[kind] += paid
                    ref = (payment.get("reference") or "").strip().casefold()
                    if ref and payment.get("method") != "Cash":
                        manual_outflows.add((kind, day, paid, ref))
            elif in_period(row.get("expense_date")):
                statutory[kind] += value
        elif (row.get("month") or row.get("expense_date")) and in_period(expense_recognition_date(row)):
            manual_expenses += value
    async for row in db.bank_entries.find({"status": "Active", "transaction_date": {"$lte": end}}):
        day = row["transaction_date"]
        if not in_period(day):
            continue
        value = Decimal(row["amount_paise"]) / 100
        income, cost = bank_profit_effect(row)
        other_income += Decimal(income) / 100
        if row["category"] == "Bank charge" or row.get("account_code") == 6070:
            bank_charges += Decimal(cost) / 100
        else:
            categorized_expenses += Decimal(cost) / 100
        if row["category"] in {"Tax / statutory payment", "GST payment", "ESIC payment"}:
            kind = (statutory_type({"description": row["category"]}) or statutory_type(row)
                    or statutory_type({"description": row.get("notes")}))
            ref = (row.get("reference") or "").strip().casefold()
            if kind and (kind, day, abs(value), ref) not in manual_outflows:
                statutory[kind] += abs(value)
        elif row["category"] == ACCOUNT_POSTING and value < 0 and row.get("account_code") in {2040, 2060}:
            kind = "GST" if row["account_code"] == 2060 else "ESIC"
            ref = (row.get("reference") or "").strip().casefold()
            if (kind, day, abs(value), ref) not in manual_outflows:
                statutory[kind] += abs(value)
    async for payroll in db.payroll.find({}, {"cost_responsibility": 1, "salary_payments": 1}):
        if payroll.get("cost_responsibility", "Agency") == "Agency":
            salaries_paid += sum((amount(p["amount"]) for p in payroll.get("salary_payments", [])
                                  if not p.get("voided_at") and in_period(p.get("payment_date"))), Decimal(0))
    gross = sum((amount(entry["invoice_total"]) for entry in entries), Decimal(0))
    invoice_gst = sum((amount(entry["gst_billed"]) for entry in entries), Decimal(0))
    invoice_esic = sum((amount(entry["esic_billed"]) for entry in entries), Decimal(0))
    expenses = invoice_gst + invoice_esic + manual_expenses + bank_charges + categorized_expenses + salaries_paid
    return {"start_date": start, "end_date": end, "fully_paid_invoices": money(gross), "fully_paid_count": len(entries),
            "invoice_gst": money(invoice_gst), "invoice_esic": money(invoice_esic),
            "received_in_period": money(recorded_receipts), "other_income": money(other_income),
            "gst_paid": money(statutory["GST"]), "esic_paid": money(statutory["ESIC"]), "salaries_paid": money(salaries_paid),
            "manual_expenses": money(manual_expenses), "bank_charges": money(bank_charges), "categorized_expenses": money(categorized_expenses), "total_income": money(gross + other_income),
            "total_expenses": money(expenses), "result": money(gross + other_income - expenses),
            "undated_paid_invoices": undated_count, "undated_paid_total": money(undated),
            "invoices": entries if include_invoices else []}
