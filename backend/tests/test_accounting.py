"""Accounting vouchers are posted atomically and feed dated financial reports."""
from io import BytesIO
from zipfile import ZipFile

import pytest
from bson import json_util

from tests.test_operations import Collection, login, session, store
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
