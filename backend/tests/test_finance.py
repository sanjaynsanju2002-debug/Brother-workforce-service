"""Private bills, expense lifecycles, and revenue attribution across months."""

import copy
import os
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "bws_finance_test")

from lib import auth
from lib.months import parse_billing_period
from routers import expenses, finance, invoices, operations, payments
from server import app
from tests.test_admin_session_and_application import FakeDB
from tests.test_invoices import InvoiceCollection, payload


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def sort(self, keys, direction=None):
        for key, order in reversed(keys if isinstance(keys, list) else [(keys, direction)]):
            self.rows.sort(key=lambda row: row.get(key), reverse=order == -1)
        return self

    def skip(self, count):
        self.rows = self.rows[count:]
        return self

    def limit(self, count):
        self.rows = self.rows[:count]
        return self

    async def to_list(self, count):
        return self.rows[:count]

    def __aiter__(self):
        async def records():
            for row in self.rows:
                yield row
        return records()


class Collection(InvoiceCollection):
    @staticmethod
    def project(row, projection):
        row = copy.deepcopy(row)
        if not projection:
            return row
        included = {key for key, value in projection.items() if value == 1}
        return {key: value for key, value in row.items() if (key in included if included else projection.get(key) != 0)}

    async def find_one(self, query, projection=None):
        row = await super().find_one(query)
        return self.project(row, projection) if row is not None else None

    def find(self, query, projection=None):
        return Cursor([self.project(row, projection) for row in self.records if self.matches(row, query)])

    def aggregate(self, pipeline):
        rows = [row for row in self.records if self.matches(row, pipeline[0]["$match"])]
        if not rows:
            return Cursor([])
        result = {"_id": None}
        for key, expr in pipeline[1]["$group"].items():
            if key != "_id":
                value = expr["$sum"]
                result[key] = sum(row[value[1:]] if isinstance(value, str) else value for row in rows)
        return Cursor([result])

    async def find_one_and_update(self, query, changes, **kwargs):
        row = next((row for row in self.records if self.matches(row, query)), None)
        if row is None:
            if kwargs.get("upsert"):
                row = {**query, "number": 0}
                self.records.append(row)
            else:
                return None
        row.update(copy.deepcopy(changes.get("$set", {})))
        for key, value in changes.get("$inc", {}).items():
            row[key] = row.get(key, 0) + value
        return self.project(row, kwargs.get("projection"))


@pytest.fixture
def db(monkeypatch):
    fake = FakeDB()
    fake.expenses = Collection()
    fake.bank_entries = Collection()
    fake.payroll = Collection()
    fake.invoices = Collection()
    fake.invoice_counters = Collection()
    fake.invoice_companies = Collection()
    fake.clients = Collection()
    for module in (auth, expenses, finance, invoices, operations, payments):
        monkeypatch.setattr(module, "db", fake)
    return fake


@pytest.mark.asyncio
async def test_expense_bill_save_retry_month_total_edit_and_delete(db):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://brothersworkforcesolutions.in") as client:
        data = {"request_id": str(uuid4()), "expense_date": "2026-10-15", "description": "Office rent", "amount": "1000.50"}
        files = {"file": ("office-rent.pdf", b"%PDF-1.4\n%%EOF", "application/pdf")}
        assert (await client.post("/api/admin/expenses", data=data, files=files)).status_code == 401
        assert (await client.get("/api/admin/expenses?month=2026-10")).status_code == 401
        assert (await client.get("/api/admin/profit-loss?month=2026-10")).status_code == 401
        assert (await client.post("/api/admin/login", json={"pin": "123456"})).status_code == 200
        created = await client.post("/api/admin/expenses", data=data, files=files)
        assert created.status_code == 200, created.text
        entry = created.json()
        assert entry["amount"] == "1000.50"
        assert entry["bill_filename"] == "office-rent.pdf"
        assert "bill_data" not in entry
        retry = await client.post("/api/admin/expenses", data=data, files=files)
        assert retry.status_code == 200 and retry.json()["id"] == entry["id"]
        assert len(db.expenses.records) == 1
        assert (await client.post("/api/admin/expenses", data={**data, "amount": "999"}, files=files)).status_code == 409
        bill = await client.get(f"/api/admin/expenses/{entry['id']}/bill")
        assert bill.content == files["file"][1]
        assert bill.headers["content-type"] == "application/pdf"
        assert "no-store" in bill.headers["cache-control"]
        october = (await client.get("/api/admin/expenses?month=2026-10")).json()
        assert october["total"] == 1 and october["total_amount"] == "1000.50"
        assert (await client.get("/api/admin/expenses?month=2026-11")).json()["total_amount"] == "0.00"
        changes = {"expense_date": "2026-10-15", "description": "Office rent", "amount": "1100.25", "revision": 1}
        updated = await client.put(f"/api/admin/expenses/{entry['id']}", data=changes)
        assert updated.status_code == 200, updated.text
        assert updated.json()["revision"] == 2 and updated.json()["amount"] == "1100.25"
        assert (await client.put(f"/api/admin/expenses/{entry['id']}", data=changes)).status_code == 409
        assert (await client.get(f"/api/admin/expenses/{entry['id']}/bill")).content == files["file"][1]
        assert (await client.get("/api/admin/profit-loss?month=2026-10")).json()["profit_loss"] == "-1100.25"
        assert (await client.delete(f"/api/admin/expenses/{entry['id']}?revision=1")).status_code == 409
        assert (await client.delete(f"/api/admin/expenses/{entry['id']}?revision=2")).status_code == 200
        assert (await client.get(f"/api/admin/expenses/{entry['id']}/bill")).status_code == 404
        assert (await client.get("/api/admin/expenses?month=2026-10")).json()["total_amount"] == "0.00"
        assert (await client.get("/api/admin/profit-loss?month=2026-10")).json()["profit_loss"] == "0.00"
        client.cookies.clear()
        assert (await client.get(f"/api/admin/expenses/{entry['id']}/bill")).status_code == 401


@pytest.mark.asyncio
async def test_older_expense_dates_and_date_edits_move_month_totals_with_the_bill(db):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://brothersworkforcesolutions.in") as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        data = {"request_id": str(uuid4()), "expense_date": "2024-02-29", "description": "Historical office bill", "amount": "250.75"}
        bill = b"%PDF-1.4\n%%EOF"
        created = await client.post("/api/admin/expenses", data=data, files={"file": ("bill.pdf", bill, "application/pdf")})
        assert created.status_code == 200, created.text
        entry = created.json()
        assert entry["expense_date"] == "2024-02-29"
        assert (await client.get("/api/admin/expenses?month=2024-02")).json()["total_amount"] == "250.75"

        updated = await client.put(f"/api/admin/expenses/{entry['id']}", data={**data, "expense_date": "2023-12-31", "revision": entry["revision"]})
        assert updated.status_code == 200, updated.text
        assert updated.json()["expense_date"] == "2023-12-31"
        assert updated.json()["revision"] == 2
        old_month = (await client.get("/api/admin/expenses?month=2024-02")).json()
        new_month = (await client.get("/api/admin/expenses?month=2023-12")).json()
        assert old_month["total"] == 0 and old_month["total_amount"] == "0.00"
        assert new_month["total"] == 1 and new_month["items"][0]["id"] == entry["id"]
        assert new_month["total_amount"] == "250.75"
        assert (await client.get("/api/admin/profit-loss?month=2024-02")).json()["expenses"] == "0.00"
        assert (await client.get("/api/admin/profit-loss?month=2023-12")).json()["expenses"] == "250.75"
        assert (await client.get(f"/api/admin/expenses/{entry['id']}/bill")).content == bill


@pytest.mark.asyncio
async def test_saved_invoice_dates_can_be_corrected_without_changing_number_or_service_month(db):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://brothersworkforcesolutions.in") as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        company = (await client.post("/api/admin/invoices/companies", json={"name": "Historical invoice client"})).json()
        created = await client.post("/api/admin/invoices", json={**payload(), "company_id": company["id"]})
        assert created.status_code == 200, created.text
        invoice = created.json()
        changes = {key: value for key, value in invoice.items() if key in invoices.InvoiceUpdate.model_fields}
        changes.update(invoice_date="2024-02-29", due_date="2024-03-31")
        path = f"/api/admin/invoices/{invoice['id']}"
        updated = await client.put(path, json=changes)
        assert updated.status_code == 200, updated.text
        saved = updated.json()
        assert saved["invoice_date"] == "2024-02-29" and saved["due_date"] == "2024-03-31"
        for key in ("id", "invoice_number", "company_id", "service_month", "totals", "payment_status"):
            assert saved[key] == invoice[key]
        assert saved["revision"] == 2
        assert (await client.put(path, json=changes)).status_code == 409
        assert (await client.put(path, json={**changes, "revision": 2, "due_date": "2024-02-28"})).status_code == 422
        assert (await client.get(path)).json() == saved


@pytest.mark.asyncio
async def test_expense_validation_and_pagination_total_are_independent(db):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://brothersworkforcesolutions.in") as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        base = {"request_id": str(uuid4()), "expense_date": "2026-10-01", "description": "Travel", "amount": "1.50"}
        for change in ({"amount": "-1"}, {"amount": "NaN"}, {"amount": "1.001"}, {"amount": "0"}, {"expense_date": "2026-02-30"}, {"description": " "}):
            assert (await client.post("/api/admin/expenses", data={**base, **change})).status_code == 422
        assert (await client.post("/api/admin/expenses", data=base, files={"file": ("bad.pdf", b"not a PDF", "application/pdf")})).status_code == 422
        assert (await client.post("/api/admin/expenses", data=base, files={"file": ("script.html", b"<script/>", "text/html")})).status_code == 422
        assert (await client.post("/api/admin/expenses", data=base, files={"file": ("big.pdf", b"%PDF-" + b"x" * (5 * 1024 * 1024), "application/pdf")})).status_code == 413
        assert len(db.expenses.records) == 0
        for i in range(51):
            response = await client.post("/api/admin/expenses", data={**base, "request_id": str(uuid4()), "description": f"Cost {i}"})
            assert response.status_code == 200
        page = (await client.get("/api/admin/expenses?month=2026-10&page=2")).json()
        assert page["total"] == 51 and len(page["items"]) == 1 and page["total_amount"] == "76.50"
        for month in ("2026-13", "2026-00", "October 2026", "0000-10"):
            assert (await client.get(f"/api/admin/expenses?month={month}")).status_code == 422
            assert (await client.get(f"/api/admin/profit-loss?month={month}")).status_code == 422


@pytest.mark.asyncio
async def test_service_month_controls_revenue_and_payment_status_only_controls_receivables(db):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://brothersworkforcesolutions.in") as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        company = (await client.post("/api/admin/invoices/companies", json={"name": "Monthly client"})).json()
        data = payload()
        data.update(company_id=company["id"], invoice_date="2026-11-05", due_date=None, service_month="2026-10", billing_period="", cgst_percentage="9", sgst_percentage="9")
        for line in data["lines"]:
            line.update(quantity="0", rate="0")
        data["lines"][0].update(quantity="10", rate="10000")
        response = await client.post("/api/admin/invoices", json=data)
        assert response.status_code == 200, response.text
        invoice = response.json()
        assert invoice["billing_period"] == "October 2026" and invoice["service_month"] == "2026-10"
        assert (await client.get(f"/api/admin/invoices/{invoice['id']}")).json()["service_month"] == "2026-10"
        db.invoices.records.extend([
            {"invoice_date": "2026-10-01", "service_month": "2026-09", "totals": {"subtotal": "50000.00", "total": "59000.00"}, "payment_status": "Paid"},
            {"invoice_date": "2026-11-09", "billing_period": "Oct 2026", "totals": {"subtotal": "2000.00", "total": "2360.00"}, "payment_status": "Paid"},
            {"invoice_date": "2026-11-12", "billing_period": "Ad hoc", "totals": {"subtotal": "500.00", "total": "590.00"}},
            {"invoice_date": "2027-01-05", "service_month": "2026-12", "totals": {"subtotal": "123.45", "total": "123.45"}},
        ])
        for amount, month in (("100000", "2026-10"), ("1000", "2026-10"), ("999", "2026-11")):
            await client.post("/api/admin/expenses", data={"request_id": str(uuid4()), "expense_date": month + "-01", "description": "Monthly cost", "amount": amount})
        result = (await client.get("/api/admin/profit-loss?month=2026-10")).json()
        assert result["revenue"] == "112000.00"
        assert result["expenses"] == "101000.00" and result["profit_loss"] == "11000.00"
        assert result["invoice_count"] == 2 and result["expense_count"] == 2
        assert result["unpaid_invoice_count"] == 1 and result["unpaid_invoice_amount"] == "129800.00"
        assert result["unassigned_invoice_count"] == 1 and result["unassigned_invoice_revenue"] == "500.00"
        assert (await client.get("/api/admin/profit-loss?month=2026-09")).json()["revenue"] == "50000.00"
        assert (await client.get("/api/admin/profit-loss?month=2026-11")).json()["revenue"] == "0.00"
        assert (await client.get("/api/admin/profit-loss?month=2026-12")).json()["revenue"] == "123.45"
        receipt_id = str(uuid4())
        paid = await client.post(f"/api/admin/operations/invoices/{invoice['id']}/payments", json={
            "request_id": receipt_id, "revision": 1, "payment_date": "2026-11-05",
            "amount": invoice["totals"]["total"], "method": "Bank", "reference": "TEST-RECEIPT", "notes": ""})
        assert paid.status_code == 200, paid.text
        result = (await client.get("/api/admin/profit-loss?month=2026-10")).json()
        assert result["revenue"] == "112000.00" and result["unpaid_invoice_amount"] == "0.00"
        assert (await client.delete(f"/api/admin/invoices/{invoice['id']}?revision=2")).status_code == 409
        voided = await client.post(f"/api/admin/operations/invoices/{invoice['id']}/payments/{receipt_id}/void", json={"revision": 2, "reason": "Incorrect test receipt"})
        assert voided.status_code == 200, voided.text
        assert (await client.delete(f"/api/admin/invoices/{invoice['id']}?revision=3")).status_code == 409
        result = (await client.get("/api/admin/profit-loss?month=2026-10")).json()
        assert result["revenue"] == "112000.00" and result["unpaid_invoice_amount"] == "129800.00"



@pytest.mark.parametrize("period,expected", [("October 2026", "2026-10"), ("Oct-2026", "2026-10"), ("10/2026", "2026-10"), ("2026-10", "2026-10"), ("December 2026", "2026-12"), ("October", None), ("Service period", None), ("13/2026", None)])
def test_only_unambiguous_legacy_periods_are_assigned(period, expected):
    assert parse_billing_period(period) == expected


@pytest.mark.asyncio
@pytest.mark.parametrize("billing_mode", ["managed_services", "services_only"])
async def test_service_charge_income_follows_saved_invoice_lifecycle(db, billing_mode):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://brothersworkforcesolutions.in") as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        company = (await client.post("/api/admin/invoices/companies", json={"name": "Service income client"})).json()
        data = payload()
        data.update(company_id=company["id"], billing_mode=billing_mode, invoice_date="2026-11-05", due_date=None,
                    service_month="2026-10", billing_period="", service_percentage="10", cgst_percentage="9", sgst_percentage="9",
                    lines=[{"key": "item_service", "category": "Staffing", "description": "Monthly staffing", "quantity": "1", "rate": "100.01"}])

        async def reports(month="2026-10"):
            overall = await client.get(f"/api/admin/profit-loss?month={month}")
            companies = await client.get(f"/api/admin/operations/profitability?month={month}")
            assert overall.status_code == companies.status_code == 200
            return overall.json(), companies.json()

        # A form preview must never post income.
        preview = await client.post("/api/admin/invoices/preview", json={key: value for key, value in data.items() if key != "request_id"})
        assert preview.status_code == 200, preview.text
        assert (await reports())[0]["service_charge_income"] == "0.00"
        response = await client.post("/api/admin/invoices", json=data)
        assert response.status_code == 200, response.text
        invoice = response.json()
        report, company_report = await reports()
        assert report["service_charge_income"] == "10.00"
        # The fee is already in subtotal. Never add it twice or include GST as income.
        assert report["revenue"] == report["profit_loss"] == invoice["totals"]["subtotal"]
        assert company_report["items"][0]["service_charge_income"] == "10.00"
        assert report["service_charge_entries"] == company_report["service_charge_entries"]
        assert report["service_charge_entries"] == [{"invoice_id": invoice["id"], "invoice_number": invoice["invoice_number"],
            "company_id": company["id"], "company_name": company["name"], "invoice_date": "2026-11-05", "service_month": "2026-10", "revision": 1, "amount": "10.00"}]
        assert (await reports("2026-11"))[0]["service_charge_income"] == "0.00"
        # Retrying a successful create cannot duplicate its contribution.
        assert (await client.post("/api/admin/invoices", json=data)).status_code == 200
        assert (await reports())[0]["service_charge_income"] == "10.00"
        update = {key: value for key, value in data.items() if key != "request_id"}
        update.update(revision=1, service_percentage="12.5", lines=[{**data["lines"][0], "amount": "200.05"}])
        changed = await client.put(f"/api/admin/invoices/{invoice['id']}", json=update)
        assert changed.status_code == 200, changed.text
        report, company_report = await reports()
        assert report["service_charge_income"] == company_report["items"][0]["service_charge_income"] == "25.01"
        assert report["service_charge_entries"][0]["revision"] == 2 and len(report["service_charge_entries"]) == 1
        assert report["profit_loss"] == changed.json()["totals"]["subtotal"]
        # Stale edits leave both reports unchanged.
        assert (await client.put(f"/api/admin/invoices/{invoice['id']}", json=update)).status_code == 409
        assert (await reports())[0]["service_charge_income"] == "25.01"
        update.update(revision=2, service_month="2026-09", billing_period="September 2026")
        assert (await client.put(f"/api/admin/invoices/{invoice['id']}", json=update)).status_code == 200
        assert (await reports())[0]["service_charge_income"] == "0.00"
        assert (await reports())[0]["service_charge_entries"] == []
        assert (await reports("2026-09"))[0]["service_charge_income"] == "25.01"
        # Saving zero clears the old amount instead of leaving stale profit.
        update.update(revision=3, service_percentage="0")
        assert (await client.put(f"/api/admin/invoices/{invoice['id']}", json=update)).status_code == 200
        assert (await reports("2026-09"))[0]["service_charge_income"] == "0.00"
        assert (await reports("2026-09"))[0]["service_charge_entries"] == []
        update.update(revision=4, service_percentage="12.5")
        assert (await client.put(f"/api/admin/invoices/{invoice['id']}", json=update)).status_code == 200
        assert (await reports("2026-09"))[0]["service_charge_income"] == "25.01"
        assert (await client.delete(f"/api/admin/invoices/{invoice['id']}?revision=5")).status_code in (200, 204)
        assert (await reports("2026-09"))[0]["service_charge_income"] == "0.00"
        assert (await reports("2026-09"))[1]["items"] == []
        assert db.expenses.records == []  # No duplicate manual ledger entries.


@pytest.mark.asyncio
async def test_service_charge_totals_preserve_payroll_expenses_and_legacy_month_attribution(db):
    from lib.profitability import profit_report
    db.clients.records = [{"id": "agency", "name": "Agency payroll client"}, {"id": "client", "name": "Client pays wages"}]
    db.invoices.records = [
        {"id": "managed", "invoice_number": "M-1", "invoice_date": "2026-11-01", "company_id": "agency", "client_name": "Agency payroll client", "service_month": "2026-10", "totals": {"service_charge": "100.00", "subtotal": "1100.00", "total": "1298.00"}},
        {"id": "services", "invoice_number": "S-1", "invoice_date": "2026-11-01", "company_id": "client", "client_name": "Client pays wages", "billing_period": "Oct 2026", "totals": {"service_charge": "50.00", "subtotal": "50.00", "total": "59.00"}},
        {"id": "unassigned", "billing_period": "Ad hoc", "totals": {"service_charge": "999.00", "subtotal": "999.00", "total": "999.00"}},
    ]
    db.payroll.records = [
        {"month": "2026-10", "company_id": "agency", "company_name": "Agency payroll client", "totals": {"gross_wages": "1000.00"}},
        {"month": "2026-10", "company_id": "client", "company_name": "Client pays wages", "cost_responsibility": "Client", "totals": {"gross_wages": "1000.00"}},
    ]
    db.expenses.records = [
        {"month": "2026-10", "company_id": "agency", "cost_type": "Operating", "amount_paise": 2000},
        {"month": "2026-10", "company_id": "agency", "cost_type": "Payroll", "amount_paise": 100000},
    ]
    report = await profit_report(db, "2026-10")
    rows = {row["company_id"]: row for row in report["items"]}
    assert rows["agency"]["service_charge_income"] == "100.00" and rows["agency"]["profit"] == "80.00"
    assert rows["client"]["service_charge_income"] == rows["client"]["profit"] == "50.00"
    assert {entry["invoice_id"] for entry in report["service_charge_entries"]} == {"managed", "services"}
    assert report["unassigned_invoice_count"] == 1


@pytest.mark.asyncio
async def test_date_range_reports_payroll_shortfall_without_double_counting(db):
    from tests.test_operations import Collection as RangeCollection

    db.payroll = RangeCollection()
    db.expenses = RangeCollection()
    db.invoices.records = [
        {"id": "oct-invoice", "company_id": "factory", "service_month": "2026-10",
         "invoice_date": "2026-11-02", "totals": {"subtotal": "1150.00", "total": "1150.00", "service_charge": "150.00"}},
        {"id": "later-invoice", "company_id": "factory", "service_month": "2026-11",
         "invoice_date": "2026-11-12", "totals": {"subtotal": "2100.00", "total": "2100.00", "service_charge": "100.00"}},
    ]
    db.payroll.records = [
        {"company_id": "factory", "company_name": "Factory", "month": "2026-10",
         "totals": {"gross_wages": "1100.00"}, "salary_payments": [
             {"amount": "1050.00", "payment_date": "2026-10-31"},
             {"amount": "50.00", "payment_date": "2026-11-20"},
             {"amount": "100.00", "payment_date": "2026-10-30", "voided_at": "2026-10-30"},
         ]},
        {"company_id": "factory", "company_name": "Factory", "month": "2026-11",
         "totals": {"gross_wages": "1500.00"}},
    ]
    db.expenses.records = [
        {"expense_date": "2026-10-29", "month": "2026-10", "amount_paise": 2000},
        {"expense_date": "2026-10-28", "month": "2026-10", "amount_paise": 9000},
        {"expense_date": "2026-10-29", "month": "2026-10", "amount_paise": 105000, "cost_type": "Payroll"},
    ]
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test.invalid") as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        response = await client.get("/api/admin/profit-loss?start_date=2026-10-29&end_date=2026-11-05")
        assert response.status_code == 200, response.text
        report = response.json()
        assert report["service_charge_income"] == "150.00"
        assert report["payroll_shortfall"] == "100.00"
        assert report["service_charges_after_shortfall"] == "50.00"
        assert report["salary_payments_recorded"] == "1050.00"
        assert report["operating_expenses"] == "20.00"
        assert report["profit_loss"] == "30.00"
        assert (await client.get("/api/admin/profit-loss?start_date=2026-11-01&end_date=2026-10-31")).status_code == 422
        assert (await client.get("/api/admin/profit-loss?start_date=2026-10-01")).status_code == 422

        longer = await client.get("/api/admin/profit-loss?start_date=2026-10-01&end_date=2026-11-30")
        assert longer.status_code == 200, longer.text
        assert longer.json()["payroll_shortfall"] == "100.00"  # November billing does not hide October's shortfall.
