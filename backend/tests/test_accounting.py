"""Accounting vouchers are posted atomically and feed dated financial reports."""
from io import BytesIO
from datetime import datetime, timezone
from uuid import uuid4
from zipfile import ZipFile

import pytest
from bson import json_util

from tests.test_operations import Collection, login, payment, session, store
from routers import accounting


class VoucherCollection(Collection):
    @classmethod
    def matches(cls, row, query):
        code = query.get("lines.account_code")
        if code is not None and not any(line["account_code"] == code for line in row["lines"]):
            return False
        return super().matches(row, {key: value for key, value in query.items() if key != "lines.account_code"})


BASE = "/api/admin/accounting"


def voucher(number, day, debit, credit, value):
    return {"id": str(number), "entry_date": day, "description": f"Voucher {number}", "reference": "source-ref",
            "lines": [{"account_code": debit, "debit": value}, {"account_code": credit, "credit": value}]}


@pytest.mark.asyncio
async def test_journal_reports_ledger_and_backup(store, monkeypatch):
    store.accounting_vouchers = VoucherCollection()
    monkeypatch.setattr(accounting, "db", store)
    async with session() as client:
        assert (await client.get(f"{BASE}/accounts")).status_code == 401
        await login(client)

        async def report(cutoff):
            response = await client.get(f"{BASE}/reports", params={"as_of": cutoff})
            assert response.status_code == 200, response.text
            return response.json()

        empty = await report("2025-06-30")
        assert empty["voucher_count"] == 0 and empty["trial_totals"]["difference"] is None
        assert empty["balance_totals"]["assets"] is None

        records = [
            voucher(1, "2025-03-31", 1010, 4010, "50.00"),
            voucher(2, "2025-04-01", 1010, 3010, "1000.00"),
            voucher(3, "2025-04-30", 1030, 4010, "500.01"),
            voucher(4, "2025-06-30", 5010, 2020, "200.00"),
            voucher(5, "2025-07-01", 2020, 1010, "200.00"),
        ]
        invalid = voucher(6, "2025-06-30", 1010, 4010, "30.00")
        invalid["lines"][1]["credit"] = "29.99"
        assert (await client.post(f"{BASE}/vouchers", json=invalid)).status_code == 422
        invalid["lines"][1] = {"account_code": 9999, "credit": "30.00"}
        assert (await client.post(f"{BASE}/vouchers", json=invalid)).status_code == 422
        assert (await client.post(f"{BASE}/vouchers", json=voucher(7, "2999-01-01", 1010, 4010, "5.00"))).status_code == 422
        for record in records:
            response = await client.post(f"{BASE}/vouchers", json=record)
            assert response.status_code == 200, response.text
        retry = (await client.post(f"{BASE}/vouchers", json=records[0])).json()
        assert retry["id"] == "1" and retry["posted_by"] == "Owner"
        assert (await client.post(f"{BASE}/vouchers", json={**records[0], "description": "Different entry"})).status_code == 409

        listing = (await client.get(f"{BASE}/vouchers")).json()
        assert [entry["id"] for entry in listing["items"]] == ["5", "4", "3", "2", "1"]

        june = await report("2025-06-30")
        assert june["voucher_count"] == 4
        assert june["trial_totals"] == {"debit": "1750.01", "credit": "1750.01", "difference": "0.00"}
        assert june["balance_totals"] == {"assets": "1550.01", "liabilities_equity": "1550.01", "difference": "0.00"}
        groups = {group["group"]: group for group in june["balance"]}
        assert groups["Current liabilities"]["subtotal"] == "200.00"
        assert [item["amount"] for item in groups["Equity"]["items"][-2:]] == ["50.00", "300.01"]
        july = await report("2025-07-31")
        assert july["balance_totals"]["assets"] == "1350.01"
        assert july["balance_totals"]["difference"] == "0.00"

        bank = (await client.get(f"{BASE}/ledger?as_of=2025-06-30&account_code=1010")).json()
        assert [row["running"] for row in bank["items"]] == ["50.00", "1050.00"]
        assert bank["closing"] == "1050.00"

        archive = await client.get("/api/admin/backups/download")
        assert archive.status_code == 200
        with ZipFile(BytesIO(archive.content)) as bundle:
            assert len(json_util.loads(bundle.read("accounting_vouchers.json"))) == 5
        store.accounting_vouchers.records = []
        upload = {"file": ("accounting.zip", archive.content, "application/zip")}
        preview = await client.post("/api/admin/backups/inspect", files=upload)
        assert preview.status_code == 200, preview.text
        restore = await client.post("/api/admin/backups/restore", files=upload, data={"sha256": preview.json()["sha256"]})
        assert restore.status_code == 200, restore.text
        assert (await report("2025-06-30")) == june

class ExpenseReportCollection(Collection):
    @classmethod
    def matches(cls, row, query):
        if "payments.payment_date" in query:
            return any(payment["payment_date"] <= query["payments.payment_date"]["$lte"]
                       for payment in row.get("payments", []))
        return super().matches(row, query)


@pytest.mark.asyncio
async def test_saved_expenses_flow_through_costs_and_both_statements(store, monkeypatch):
    store.expenses = ExpenseReportCollection()
    monkeypatch.setattr(accounting, "db", store)
    async with session() as client:
        await login(client)

        async def read(path, **params):
            response = await client.get("/api/admin/" + path, params=params)
            assert response.status_code == 200, response.text
            return response.json()

        async def save_expense(**fields):
            body = {"request_id": str(uuid4()), "description": "Supplier", "expense_date": "2026-11-02",
                    "service_month": "2026-10", "amount": "1000.50", "settlement": "unpaid", **fields}
            response = await client.post("/api/admin/expenses", data=body)
            assert response.status_code == 200, response.text
            return response.json(), body

        async def journal(cutoff):
            report = await read("accounting/reports", as_of=cutoff)
            assert report["balance_totals"]["difference"] == "0.00"
            assert report["trial_totals"]["difference"] == "0.00"
            return {item["name"]: item["amount"] for group in report["balance"] for item in group["items"]}

        supplier, _ = await save_expense()
        await save_expense(description="Advance on November services", amount="70", service_month="2026-11")
        advance_id = store.expenses.records[-1]["id"]
        advance = await client.post(f"/api/admin/expenses/{advance_id}/payments",
                                    json=payment(1, "30", payment_date="2026-10-20", method="Cash"))
        assert advance.status_code == 200, advance.text
        await save_expense(description="Salary cash entry", amount="10", cost_type="Payroll")
        store.expenses.records.append({
            "id": "legacy", "expense_date": "2026-10-03", "description": "Older bill",
            "amount_paise": 2000, "revision": 1, "created_at": datetime.now(timezone.utc),
        })
        store.bank_entries.records.append({
            "id": "bank-charge", "transaction_date": "2026-10-29", "month": "2026-10", "status": "Active",
            "category": "Bank charge", "description": "Bank fee", "amount_paise": -500,
            "revision": 1, "created_at": datetime.now(timezone.utc),
        })

        pnl = await read("profit-loss", month="2026-10")
        register = await read("expenses", month="2026-10")
        assert pnl["operating_expenses"] == register["operating_amount"] == "1025.50"
        assert pnl["profit_loss"] == "-1025.50" and pnl["salary_cash_expenses"] == "10.00"
        october = await journal("2026-10-31")
        assert october["Trade payables"] == "1000.50"
        assert october["Supplier advances and prepayments"] == "30.00"
        assert october["Cash in hand"] == "-30.00"
        assert october["Business bank"] == "-5.00"
        assert october["Expense payments awaiting account allocation"] == "-20.00"
        assert october["Current financial year profit or loss to date"] == "-1025.50"

        closing = await read("balance-sheet", month="2026-10")
        assert closing["add_tracked_expense_dues"] is True
        assert closing["supplier_dues"]["amount"] == "1000.50"
        assert closing["totals"]["liabilities"] == "1000.50"
        assert closing["accumulated_profit"] == "-1025.50"
        old_style = {"month": "2026-10", "source_fingerprint": closing["source_fingerprint"],
                     "balances": {"payables": "1000.50"}}
        saved = await client.put("/api/admin/balance-sheet", json=old_style)
        assert saved.status_code == 200, saved.text
        closing = await read("balance-sheet", month="2026-10")
        assert closing["add_tracked_expense_dues"] is False
        assert closing["totals"]["liabilities"] == "1000.50"
        converted = await client.put("/api/admin/balance-sheet", json={
            **old_style, "revision": 1, "add_tracked_expense_dues": True, "balances": {"payables": "0"},
        })
        assert converted.status_code == 200, converted.text
        closing = await read("balance-sheet", month="2026-10")
        assert closing["add_tracked_expense_dues"] is True
        assert closing["totals"]["liabilities"] == "1000.50"

        path = f"/api/admin/expenses/{supplier['id']}"
        settlement = payment(1, "400.25", payment_date="2026-11-10")
        response = await client.post(path + "/payments", json=settlement)
        assert response.status_code == 200, response.text
        assert (await client.post(path + "/payments", json=settlement)).status_code == 200
        assert (await read("profit-loss", month="2026-11"))["expenses"] == "70.00"
        november = await journal("2026-11-30")
        assert november["Trade payables"] == "640.25"
        assert november["Business bank"] == "-405.25"
        assert november["Supplier advances and prepayments"] == "0.00"
        due_ledger = await read("accounting/ledger", account_code=2010, as_of="2026-11-30")
        assert due_ledger["closing"] == "-640.25"
        assert len(due_ledger["items"]) == 3

        # An explicitly linked manual voucher is a replacement for its source entry.
        explicit = voucher(89, "2026-10-31", 6100, 2010, "1000.50")
        explicit["reference"] = f"expense:{supplier['id']}"
        response = await client.post(f"{BASE}/vouchers", json=explicit)
        assert response.status_code == 200, response.text
        assert (await journal("2026-11-30")) == november

        response = await client.post(path + f"/payments/{settlement['request_id']}/void",
                                     json={"revision": 2, "reason": "Duplicate transfer"})
        assert response.status_code == 200, response.text
        assert (await journal("2026-11-30"))["Trade payables"] == "1040.50"
        assert (await read("profit-loss", month="2026-10"))["operating_expenses"] == "1025.50"


@pytest.mark.asyncio
async def test_expense_edits_and_deletion_update_reports_without_generated_vouchers(store, monkeypatch):
    monkeypatch.setattr(accounting, "db", store)
    async with session() as client:
        await login(client)
        body = {"request_id": str(uuid4()), "expense_date": "2026-10-12", "description": "Travel",
                "service_month": "2026-10", "amount": "30.25", "settlement": "unpaid"}
        created = await client.post("/api/admin/expenses", data=body)
        assert created.status_code == 200, created.text
        path = "/api/admin/expenses/" + created.json()["id"]
        edit = {k: v for k, v in body.items() if k not in {"request_id", "settlement"}}
        response = await client.put(path, data={**edit, "revision": 1, "service_month": "2026-11", "amount": "31.55"})
        assert response.status_code == 200, response.text
        assert (await client.get("/api/admin/profit-loss?month=2026-10")).json()["expenses"] == "0.00"
        assert (await client.get(f"{BASE}/reports?as_of=2026-10-31")).json()["expense_posting_count"] == 0
        assert (await client.get("/api/admin/profit-loss?month=2026-11")).json()["expenses"] == "31.55"
        assert (await client.get(f"{BASE}/reports?as_of=2026-11-30")).json()["expense_posting_count"] == 1
        assert (await client.delete(path + "?revision=2")).status_code == 200
        assert (await client.get(f"{BASE}/reports?as_of=2026-11-30")).json()["expense_posting_count"] == 0
        assert not store.accounting_vouchers.records
