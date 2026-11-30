"""Owner contributions affect capital only, with repeat-safe writes and retained corrections."""
from uuid import uuid4
from io import BytesIO
from zipfile import ZipFile
import pytest
from bson import json_util
from lib.ledger import today
from tests.test_operations import store, session, login


@pytest.mark.asyncio
async def test_capital_deposit_retry_void_profit_and_backup(store):
    async with session() as client:
        assert (await client.get('/api/admin/capital', params={'month': today()[:7]})).status_code == 401
        await login(client)
        body = {'request_id': str(uuid4()), 'deposit_date': today(), 'amount': '1234.56', 'bank_name': 'Business bank', 'reference': 'Example reference', 'notes': 'Owner contribution', 'source_name': 'Example contributor'}
        before = (await client.get('/api/admin/profit-loss', params={'month': today()[:7]})).json()
        created = await client.post('/api/admin/capital', json=body)
        assert created.status_code == 200, created.text
        entry = created.json()
        assert entry['amount'] == '1234.56' and entry['status'] == 'Active'
        assert entry['created_by'] == 'Owner' and entry['revision'] == 1
        assert entry['source_name'] == 'Example contributor' and entry['bank_name'] == 'Business bank'
        assert (await client.post('/api/admin/capital', json=body)).json()['id'] == entry['id']
        assert len(store.capital_contributions.records) == 1
        assert (await client.post('/api/admin/capital', json={**body, 'amount': '1500'})).status_code == 409
        report = (await client.get('/api/admin/capital', params={'month': today()[:7]})).json()
        assert report['month_total'] == report['all_time_total'] == '1234.56' and report['total'] == 1
        assert (await client.get('/api/admin/profit-loss', params={'month': today()[:7]})).json() == before
        assert store.expenses.records == [] and store.invoices.records == []
        backup = await client.get('/api/admin/backups/download')
        assert backup.status_code == 200, backup.text
        with ZipFile(BytesIO(backup.content)) as archive:
            records = json_util.loads(archive.read('capital_contributions.json'))
            assert records[0]['id'] == entry['id'] and records[0]['amount_paise'] == 123456
        # Round-trip restore validates and retains the capital contribution.
        store.capital_contributions.records = []
        upload = {'file': ('backup.zip', backup.content, 'application/zip')}
        inspection = await client.post('/api/admin/backups/inspect', files=upload)
        assert inspection.status_code == 200, inspection.text
        restored = await client.post('/api/admin/backups/restore', files=upload, data={'sha256': inspection.json()['sha256']})
        assert restored.status_code == 200, restored.text
        void = f"/api/admin/capital/{entry['id']}/void"
        assert (await client.post(void, json={'revision': 2, 'reason': 'Incorrect bank selected'})).status_code == 409
        changed = await client.post(void, json={'revision': 1, 'reason': 'Incorrect bank selected'})
        assert changed.status_code == 200, changed.text
        assert changed.json()['status'] == 'Voided' and changed.json()['revision'] == 2
        assert (await client.post(void, json={'revision': 2, 'reason': 'Incorrect bank selected'})).status_code == 409
        report = (await client.get('/api/admin/capital', params={'month': today()[:7]})).json()
        assert report['month_total'] == report['all_time_total'] == '0.00'
        assert report['items'][0]['void_reason'] == 'Incorrect bank selected'
        # A delayed retry of the original create must never reactivate a voided deposit.
        assert (await client.post('/api/admin/capital', json=body)).json()['status'] == 'Voided'
        assert (await client.get('/api/admin/profit-loss', params={'month': today()[:7]})).json() == before


@pytest.mark.asyncio
async def test_capital_validation_and_owner_only_access(store):
    async with session() as client, session() as finance:
        await login(client)
        body = {'request_id': str(uuid4()), 'deposit_date': today(), 'amount': '100', 'bank_name': 'Business bank'}
        for updates in ({'amount': '0'}, {'amount': '-1'}, {'amount': '1.001'}, {'bank_name': ' '}, {'deposit_date': '2999-01-01'}, {'deposit_date': 'not a date'}):
            response = await client.post('/api/admin/capital', json={**body, **updates})
            assert response.status_code == 422, response.text
        assert store.capital_contributions.records == []
        account = await client.post('/api/admin/team', json={'name': 'Example finance', 'username': 'example.finance', 'pin': '12345678', 'role': 'finance'})
        assert account.status_code == 200, account.text
        assert (await finance.post('/api/admin/login', json={'username': 'example.finance', 'pin': '12345678'})).status_code == 200
        assert (await finance.get('/api/admin/capital', params={'month': today()[:7]})).status_code == 403
        assert (await finance.get('/api/admin/balance-sheet?month=2026-10')).status_code == 403
        assert (await finance.post('/api/admin/capital', json=body)).status_code == 403
