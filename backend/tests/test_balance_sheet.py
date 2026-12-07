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
