"""Shared accrued-profit calculation; salary cash records never duplicate payroll costs."""
from calendar import monthrange
from collections import defaultdict
from decimal import Decimal
from lib.bank_accounting import ACCOUNT_POSTING, bank_profit_effect
from lib.accounting_chart import ACCOUNTS, INCOME_GROUPS
from lib.expense_payments import expense_month_query, expense_recognition_date
from lib.ledger import amount, money, received, salary_paid
from lib.months import service_month
from lib.statutory import statutory_type


def payroll_cost(payroll):
    """Agency cost, shared by Expenses and both profit reports."""
    if payroll.get("cost_responsibility", "Agency") != "Agency":
        return Decimal("0")
    return sum((amount(payroll["totals"].get(k)) for k in (
        "gross_wages", "esi_employer_contribution", "pf_employer_contribution",
    )), Decimal("0"))


def period_close(month):
    year, number = map(int, month.split("-"))
    return f"{month}-{monthrange(year, number)[1]:02d}"


def invoice_recognition_date(invoice, month):
    # Use the invoice date in the service month, otherwise recognize at service month-end.
    day = str(invoice.get("invoice_date") or "")
    return day if day.startswith(month + "-") else period_close(month)


async def profit_report(db, month, *, through_month=False, start_date=None, end_date=None):
    def in_period(day):
        return (not start_date or day >= start_date) and (not end_date or day <= end_date)

    wage_recovery = defaultdict(Decimal)
    agency_costs = defaultdict(Decimal)
    paid_salaries = Decimal(0)
    payroll_by_month = set()
    billed_by_month = set()
    month_filter = {"$lte": month} if through_month else month
    companies = await db.clients.find({}, {"id": 1, "name": 1, "archived": 1}).to_list(None)
    rows = {c["id"]: {"company_id": c["id"], "company_name": c["name"], "archived": c.get("archived", False),
            "revenue": Decimal("0"), "other_income": Decimal("0"), "service_charge_income": Decimal("0"), "payroll_cost": Decimal("0"), "unpaid": Decimal("0"), "unpaid_count": 0, "expense_count": 0, "operating_expenses": Decimal("0"), "salary_cash_expenses": Decimal("0"), "payroll_registers": 0, "invoice_count": 0} for c in companies}
    def row_for(cid, name):
        return rows.setdefault(cid or "unassigned", {"company_id": cid, "company_name": name if cid else "Unassigned company", "archived": False,
            "revenue": Decimal("0"), "other_income": Decimal("0"), "service_charge_income": Decimal("0"), "payroll_cost": Decimal("0"), "unpaid": Decimal("0"), "unpaid_count": 0, "expense_count": 0, "operating_expenses": Decimal("0"), "salary_cash_expenses": Decimal("0"), "payroll_registers": 0, "invoice_count": 0})
    service_charge_entries = []
    unassigned_month = Decimal("0")
    unassigned_count = 0
    async for inv in db.invoices.find({}, {"id": 1, "invoice_number": 1, "invoice_date": 1, "revision": 1, "company_id": 1, "client_name": 1, "totals": 1, "service_month": 1, "billing_period": 1, "payments": 1, "opening_paid_amount": 1, "payment_status": 1}):
        attributed = service_month(inv)
        if attributed is None:
            unassigned_month += amount(inv["totals"]["subtotal"])
            unassigned_count += 1
        elif (attributed <= month if through_month else attributed == month) and in_period(invoice_recognition_date(inv, attributed)):
            company_id = inv.get("company_id")
            billed_by_month.add((company_id, attributed))
            r = row_for(inv.get("company_id"), inv.get("client_name", "Company"))
            r["revenue"] += amount(inv["totals"]["subtotal"])
            # The saved service charge is already part of subtotal. Expose its
            # contribution without posting a second income entry or counting GST.
            service_charge = amount(inv["totals"].get("service_charge"))
            r["service_charge_income"] += service_charge
            if company_id:
                wage_recovery[company_id, attributed] += amount(inv["totals"]["subtotal"]) - service_charge
            if service_charge and inv.get("id"):
                service_charge_entries.append({
                    "invoice_id": inv["id"], "invoice_number": inv.get("invoice_number", ""),
                    "company_id": inv.get("company_id"), "company_name": r["company_name"],
                    "invoice_date": inv.get("invoice_date", ""), "service_month": attributed,
                    "revision": inv.get("revision", 1), "amount": money(service_charge),
                })
            r["invoice_count"] += 1
            balance = max(Decimal("0"), amount(inv["totals"]["total"]) - received(inv))
            r["unpaid"] += balance
            r["unpaid_count"] += int(balance > 0)
    async for p in db.payroll.find({"month": month_filter}, {"month": 1, "company_id": 1, "company_name": 1, "totals": 1, "cost_responsibility": 1, "salary_payments": 1}):
        if not in_period(period_close(p["month"])):
            continue
        key = (p["company_id"], p["month"])
        payroll_by_month.add(key)
        r = row_for(p["company_id"], p["company_name"])
        r["payroll_registers"] += 1
        cost = payroll_cost(p)
        r["payroll_cost"] += cost
        agency_costs[key] += cost
        if p.get("cost_responsibility", "Agency") == "Agency":
            paid_salaries += salary_paid(p, as_of=end_date)
    async for e in db.expenses.find(expense_month_query(month, through_month=through_month), {"month": 1, "expense_date": 1, "company_id": 1, "company_name": 1, "amount_paise": 1, "cost_type": 1, "description": 1, "statutory_type": 1}):
        if (start_date or end_date) and not in_period(expense_recognition_date(e)):
            continue
        if statutory_type(e):
            continue
        r = row_for(e.get("company_id"), e.get("company_name", "Company"))
        r["salary_cash_expenses" if e.get("cost_type") == "Payroll" else "operating_expenses"] += Decimal(e["amount_paise"]) / 100
        r["expense_count"] += 1
    categorized = defaultdict(Decimal)
    async for entry in db.bank_entries.find({"month": month_filter, "status": "Active"}):
        if entry.get("status") != "Active" or not in_period(entry.get("transaction_date") or period_close(entry["month"])):
            continue
        r = row_for(None, "General overhead")
        income, expense = bank_profit_effect(entry)
        r["other_income"] += Decimal(income) / 100
        r["revenue"] += Decimal(income) / 100
        r["operating_expenses"] += Decimal(expense) / 100
        r["expense_count"] += int(bool(expense))
        if entry["category"] == ACCOUNT_POSTING and (income or expense):
            categorized[entry["account_code"]] += Decimal(income or expense) / 100
    data = []
    for r in rows.values():
        r["profit"] = r["revenue"] - r["payroll_cost"] - r["operating_expenses"]
        if r["other_income"] or r["invoice_count"] or r["payroll_registers"] or r["operating_expenses"] or r["salary_cash_expenses"]:
            data.append({k: money(v) if isinstance(v, Decimal) else v for k, v in r.items()})
    shortfall = sum((max(Decimal(0), cost - wage_recovery[key]) for key, cost in agency_costs.items()), Decimal(0))
    return {
        "month": month,
        "items": sorted(data, key=lambda r: r["company_name"].casefold()),
        "service_charge_entries": sorted(service_charge_entries, key=lambda entry: (entry["invoice_date"], entry["invoice_number"], entry["invoice_id"])),
        "unassigned_month_revenue": money(unassigned_month),
        "unassigned_invoice_count": unassigned_count,
        "missing_payroll_companies": len({cid for cid, _ in billed_by_month - payroll_by_month}),
        "salary_payments_recorded": money(paid_salaries),
        "bank_categories": [
            {"code": code, "name": name, "group": group, "kind": "Income" if group in INCOME_GROUPS else "Expense",
             "amount": money(categorized[code])}
            for code, name, group in ACCOUNTS if code in categorized
        ],
        "payroll_shortfall": money(shortfall),
        "service_charges_after_shortfall": money(sum((r["service_charge_income"] for r in rows.values()), Decimal(0)) - shortfall),
    }
