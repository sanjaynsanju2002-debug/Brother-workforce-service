"""Closing balances reconcile to recorded capital and cumulative, not monthly, profit."""
import io
from zipfile import ZipFile
from bson import json_util
import pytest
from tests.test_operations import store, session, login
from routers.balance_sheet import ClosingBalances


def zero_balances(**changes):
    return {**{key: '0.00' for key in ClosingBalances.model_fields}, **changes}


@pytest.mark.asyncio
async def test_owner_funded_expenses_add_only_equity_to_monthly_balances(store, monkeypatch):
    monkeypatch.setattr("routers.balance_sheet.today", lambda: "2026-12-28")
    store.capital_contributions.records = [
        {"id": "deposit", "status": "Active", "deposit_date": "2026-11-01", "amount": "11111.00"},
    ]
    store.expenses.records = [
        {"id": key, "month": month, "expense_date": day, "amount_paise": paise, "cost_type": "Operating"}
        for key, month, day, paise in [
            ("hosting", "2026-11", "2026-12-03", 65000), ("office", "2026-12", "2026-12-11", 850000),
            ("nov-ads", "2026-11", "2026-11-30", 50000), ("dec-ads", "2026-12", "2026-12-28", 50000),
        ]
    ]

    def voucher(key, day, debits, credits):
        return {"id": key, "entry_date": day, "lines": [
            {"account_code": code, "debit": value, "credit": None} for code, value in debits
        ] + [
            {"account_code": code, "debit": None, "credit": value} for code, value in credits
        ]}

    bank_deposit = voucher("bank-deposit", "2026-11-01", [(1010, "11111.00")], [(3010, "11111.00")])
    store.accounting_vouchers.records = [bank_deposit]
    async with session() as client:
        await login(client)

        async def report(query):
            response = await client.get(f"/api/admin/balance-sheet?{query}")
            assert response.status_code == 200, response.text
            return response.json()

        november = "month=2026-11"
        before = await report(november)
        assert before["recorded_capital"] == "11111.00"
        saved = await client.put("/api/admin/balance-sheet", json={
            "month": "2026-11", "source_fingerprint": before["source_fingerprint"],
            "balances": zero_balances(bank="9961.00"), "reviewed": True,
        })
        assert saved.status_code == 200, saved.text

        def ads(key, day):
            return voucher(key, day, [(6030, "500.00"), (1065, "500.00")],
                           [(6100, "500.00"), (3010, "500.00")])

        store.accounting_vouchers.records += [
            ads("nov-ads", "2026-11-30"), ads("dec-ads", "2026-12-28"),
            voucher("hosting", "2026-12-03", [(2010, "650.00")], [(3010, "650.00")]),
            voucher("office", "2026-12-13", [(2010, "8500.00")], [(3010, "8500.00")]),
            voucher("unrelated", "2026-12-20", [(6050, "999.00")], [(3010, "999.00")]),
            voucher("later", "2027-01-05", [(2010, "100.00")], [(3010, "100.00")]),
        ]
        current = await report("month=2026-12&preview=true&through_today=true")
        assert current["expense_capital"] == "10150.00"
        assert current["recorded_capital"] == "21261.00"
        assert current["accumulated_profit"] == "-10150.00"
        assert current["activity"]["operating_expenses"] == "10150.00"
        assert current["bank_balances"]["bank_assets"] == "0.00"
        assert current["totals"]["equity"] == "11111.00"
        reviewed = await report(november)
        assert reviewed["expense_capital"] == "500.00" and reviewed["recorded_capital"] == "11611.00"
        assert reviewed["accumulated_profit"] == "-1150.00"
        assert reviewed["saved"]["balances"]["bank"] == "9961.00"
        assert reviewed["sources_changed"] and reviewed["status"] == "Review needed"

        store.accounting_vouchers.records.append(
            voucher("reversal", "2026-12-28", [(3010, "650.00")], [(2010, "650.00")]),
        )
        corrected = await report("month=2026-12&preview=true&through_today=true")
        assert corrected["expense_capital"] == "9500.00"
        assert corrected["accumulated_profit"] == current["accumulated_profit"]


@pytest.mark.asyncio
async def test_balance_sheet_capital_profit_reconciliation_edits_and_backup(store):
    async with session() as client:
        await login(client)
        co = 'example'
        store.clients.records = [{'id': co, 'name': 'Example client'}]
        store.invoices.records = [
            {'id': 'prior', 'company_id': co, 'client_name': 'Example client', 'service_month': '2026-09', 'revision': 1, 'totals': {'subtotal': '100.00', 'total': '118.00', 'service_charge': '100.00'}},
            {'id': 'current', 'company_id': co, 'client_name': 'Example client', 'service_month': '2026-10', 'revision': 1, 'totals': {'subtotal': '200.00', 'total': '236.00', 'service_charge': '200.00'}},
            {'id': 'future', 'company_id': co, 'client_name': 'Example client', 'service_month': '2026-11', 'revision': 1, 'totals': {'subtotal': '900.00', 'total': '1062.00', 'service_charge': '900.00'}},
        ]
        # Ordinary operating costs reduce accumulated earnings. Payroll-tagged
        # cash entries cannot deduct the same wage cost twice.
        store.expenses.records = [
            {'id': 'cost', 'month': '2026-10', 'amount_paise': 2000, 'cost_type': 'Operating'},
            {'id': 'salary-cash', 'month': '2026-10', 'amount_paise': 10000, 'cost_type': 'Payroll'},
        ]
        store.capital_contributions.records = [
            {'id': 'capital', 'status': 'Active', 'deposit_date': '2026-10-01', 'amount': '1000.00'},
            {'id': 'void', 'status': 'Voided', 'deposit_date': '2026-10-01', 'amount': '999.00'},
            {'id': 'future', 'status': 'Active', 'deposit_date': '2026-11-01', 'amount': '500.00'},
        ]
        async def report():
            response = await client.get('/api/admin/balance-sheet?month=2026-10')
            assert response.status_code == 200, response.text
            return response.json()
        initial = await report()
        assert initial['recorded_capital'] == '1000.00' and initial['accumulated_profit'] == '280.00'
        assert initial['status'] == 'Draft' and len(initial['totals']['missing_balances']) == 12
        body = {'month': '2026-10', 'revision': None, 'source_fingerprint': initial['source_fingerprint'], 'balances': zero_balances(bank='1280.00'), 'reviewed': True}
        response = await client.put('/api/admin/balance-sheet', json={**body, 'balances': zero_balances(bank='999.00')})
        assert response.status_code == 422
        assert (await client.put('/api/admin/balance-sheet', json={**body, 'balances': {'bank': '1280.00'}})).status_code == 422
        # A reconciled statement is explicitly owner-reviewed, never plugged.
        saved = await client.put('/api/admin/balance-sheet', json=body)
        assert saved.status_code == 200, saved.text
        assert saved.json()['reviewed_by'] == 'Owner'
        result = await report()
        assert result['status'] == 'Reconciled' and result['totals']['difference'] == '0.00'
        assert (await client.put('/api/admin/balance-sheet', json=body)).status_code == 409
        # Invoice edits refresh profit and invalidate the prior review.
        store.invoices.records[1]['totals']['subtotal'] = '210.00'
        store.invoices.records[1]['revision'] = 2
        result = await report()
        assert result['sources_changed'] and result['status'] == 'Review needed'
        assert result['accumulated_profit'] == '290.00' and result['totals']['difference'] == '-10.00'
        assert (await client.put('/api/admin/balance-sheet', json={**body, 'revision': 1})).status_code == 409
        # Disabling reviewed allows an incomplete draft without claiming balance.
        fresh = {**body, 'revision': 1, 'source_fingerprint': result['source_fingerprint'], 'balances': {'bank': '1290.00'}, 'reviewed': False}
        assert (await client.put('/api/admin/balance-sheet', json=fresh)).status_code == 200
        assert (await report())['status'] == 'Draft'


@pytest.mark.asyncio
async def test_balance_sheet_access_dates_and_backup_validation(store):
    async with session() as client:
        assert (await client.get('/api/admin/balance-sheet?month=2026-10')).status_code == 401
        await login(client)
        assert (await client.get('/api/admin/balance-sheet?month=2999-01')).status_code == 422
        report = (await client.get('/api/admin/balance-sheet?month=2026-10')).json()
        body = {'month': '2026-10', 'source_fingerprint': report['source_fingerprint'], 'balances': zero_balances(), 'reviewed': True, 'notes': 'Reviewed zero opening position'}
        assert (await client.put('/api/admin/balance-sheet', json=body)).status_code == 200
        archive = await client.get('/api/admin/backups/download')
        assert archive.status_code == 200, archive.text
        with ZipFile(io.BytesIO(archive.content)) as saved:
            records = json_util.loads(saved.read('balance_sheets.json'))
            assert records[0]['month'] == '2026-10' and records[0]['reviewed']
        store.balance_sheets.records = []
        upload = {'file': ('backup.zip', archive.content, 'application/zip')}
        inspection = await client.post('/api/admin/backups/inspect', files=upload)
        assert inspection.status_code == 200, inspection.text
        restore = await client.post('/api/admin/backups/restore', files=upload, data={'sha256': inspection.json()['sha256']})
        assert restore.status_code == 200, restore.text
        assert len(store.balance_sheets.records) == 1


@pytest.mark.asyncio
async def test_current_month_preview_shows_business_activity_without_saving(store, monkeypatch):
    monkeypatch.setattr("routers.balance_sheet.today", lambda: "2026-10-10")
    company = "factory"
    store.invoices.records = [
        {"id": "invoice", "company_id": company, "service_month": "2026-10",
         "totals": {"subtotal": "1150.00", "total": "1150.00", "service_charge": "150.00"}},
    ]
    store.payroll.records = [
        {"company_id": company, "company_name": "Factory", "month": "2026-10", "totals": {"gross_wages": "1100.00"}},
    ]
    store.expenses.records = [
        {"id": "expense", "expense_date": "2026-10-01", "month": "2026-10", "amount_paise": 2000},
    ]
    async with session() as client:
        await login(client)
        response = await client.get("/api/admin/balance-sheet?month=2026-10&preview=true")
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["preview"] and result["saved"] is None
        assert result["activity"] == {"revenue": "1150.00", "service_charge_income": "150.00",
                                      "payroll_cost": "1100.00", "payroll_shortfall": "100.00", "operating_expenses": "20.00"}
        assert result["accumulated_profit"] == "30.00"
        assert (await client.put("/api/admin/balance-sheet", json={
            "month": "2026-10", "source_fingerprint": result["source_fingerprint"], "balances": {},
        })).status_code == 422
        assert store.balance_sheets.records == []


@pytest.mark.asyncio
async def test_paid_invoice_view_and_balance_sheet_reconcile_at_the_requested_cutoff(store, monkeypatch):
    monkeypatch.setattr("routers.finance.today", lambda: "2026-11-15")
    monkeypatch.setattr("routers.balance_sheet.today", lambda: "2026-11-15")
    invoice = {"service_month": "2026-10", "invoice_date": "2026-10-14", "invoice_number": "BWS-07",
               "totals": {"subtotal": "1000.00", "total": "1180.00", "esi_amount": "30.00", "service_charge": "90.00"}}
    store.invoices.records = [
        {**invoice, "id": "settled", "opening_paid_amount": "0", "totals": {**invoice["totals"], "gst_amount": "180.00"}, "payments": [
            {"payment_date": "2026-10-28", "amount": "500"}, {"payment_date": "2026-11-05", "amount": "680"}]},
        {**invoice, "id": "partial", "payments": [
            {"payment_date": "2026-11-02", "amount": "300"},
            {"payment_date": "2026-11-03", "amount": "880", "voided_at": "2026-11-05T12:00:00Z"},
            {"payment_date": "2026-11-20", "amount": "880"}]},
        {**invoice, "id": "undated", "payment_status": "Paid"},
    ]
    store.expenses.records = [
        {"id": "gst", "description": "State tax challan", "statutory_type": "GST", "expense_date": "2026-10-31",
         "month": "2026-10", "amount_paise": 20000, "payments_tracked": True,
         "payments": [{"payment_date": "2026-11-04", "amount": "170", "reference": "TX-1", "method": "Bank"},
                      {"payment_date": "2026-11-06", "amount": "30", "voided_at": "2026-11-07T12:00:00Z"}]},
        {"id": "esic", "description": "ESIC payment for October", "expense_date": "2026-11-02", "amount_paise": 2500},
        {"id": "manual", "description": "GST filing fee", "expense_date": "2026-11-04", "amount_paise": 6700},
        {"id": "future", "description": "Future expense", "expense_date": "2026-11-18", "amount_paise": 9900},
    ]
    store.bank_entries.records = [
        {"id": "gst-recorded-twice", "category": "GST payment", "amount_paise": -17000, "status": "Active", "reference": "tx-1", "transaction_date": "2026-11-04", "month": "2026-11"},
        {"id": "bank-esic", "category": "ESIC payment", "amount_paise": -800, "status": "Active", "transaction_date": "2026-11-04", "month": "2026-11"},
    ]
    store.payroll.records = [{"month": "2026-10", "company_id": "client", "company_name": "Client", "totals": {},
                              "salary_payments": [{"payment_date": "2026-11-04", "amount": "700"}]}]
    async with session() as client:
        await login(client)
        oct_report = await client.get("/api/admin/profit-loss?month=2026-10&include_management=true")
        assert oct_report.status_code == 200, oct_report.text
        assert oct_report.json()["management"]["fully_paid_invoices"] == "0.00"
        response = await client.get("/api/admin/profit-loss?start_date=2026-11-01&end_date=2026-11-15&include_management=true")
        assert response.status_code == 200, response.text
        data = response.json()
        result = data["management"]
        assert result["fully_paid_invoices"] == "1180.00" and result["received_in_period"] == "980.00"
        assert result["invoice_gst"] == "180.00" and result["invoice_esic"] == "30.00"
        assert result["gst_paid"] == "170.00" and result["esic_paid"] == "33.00"
        assert result["manual_expenses"] == "67.00" and result["salaries_paid"] == "700.00"
        assert result["total_expenses"] == "977.00" and result["result"] == "203.00"
        assert result["undated_paid_invoices"] == 1 and result["invoices"][0]["paid_on"] == "2026-11-05"
        assert data["operating_expenses"] == "67.00"
        closing = await client.get("/api/admin/balance-sheet?month=2026-11&preview=true&through_today=true&include_management=true")
        assert closing.status_code == 200, closing.text
        sheet = closing.json()
        assert sheet["as_of"] == "2026-11-15"
        assert sheet["invoice_balances"]["amount"] == sheet["totals"]["assets"] == "880.00"
        assert sheet["management"]["gst_paid"] == "170.00" and sheet["management"]["manual_expenses"] == "67.00"
        assert sheet["management"]["invoice_gst"] == "180.00" and sheet["management"]["invoice_esic"] == "30.00"
        assert sheet["activity"]["revenue"] == "3000.00" and sheet["accumulated_profit"] == "2933.00"
