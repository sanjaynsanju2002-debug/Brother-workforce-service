"""Accrual, repeated imports, exclusive matching and stale review protection."""
import io
from uuid import uuid4
from zipfile import ZipFile
import pytest
from fastapi import HTTPException
from lib.bank_csv import parse_csv
from tests.test_operations import store, session, login, payment
BASE = '/api/admin/banking'

async def post(c, path, body):
    r = await c.post(BASE + path, json=body)
    assert r.status_code == 200, r.text
    return r.json()
async def account(c, name='Test bank'):
    return await post(c, '/accounts', {'request_id': str(uuid4()), 'name': name, 'opening_date': '2026-10-01', 'opening_balance': '0'})
async def report(c, a):
    r = await c.get(BASE + '/reconciliation', params={'account_id': a['id'], 'month': '2026-10'})
    assert r.status_code == 200, r.text
    return r.json()
async def expense(c, **changes):
    data = {'request_id': str(uuid4()), 'expense_date': '2026-11-02', 'service_month': '2026-10', 'description': 'Test supplier bill', 'amount': '1000.50', 'settlement': 'unpaid', 'due_date': '2026-11-20', **changes}
    r = await c.post('/api/admin/expenses', data=data)
    assert r.status_code == 200, r.text
    return r.json(), data
async def match(c, a, source, row=None):
    return await post(c, '/links', {'account_id': a['id'], 'source_ref': source['source_ref'], 'source_signature': source['signature'], 'statement_id': row and row['id'], 'revision': (source.get('link') or {}).get('revision')})

@pytest.mark.asyncio
async def test_expense_partial_payments_retries_and_legacy_review(store):
    async with session() as c:
        await login(c); e, data = await expense(c)
        assert e['balance_due'] == '1000.50' and e['payment_status'] == 'Unpaid'
        assert (await c.post('/api/admin/expenses', data=data)).json() == e
        assert (await c.get('/api/admin/profit-loss?month=2026-10')).json()['profit_loss'] == '-1000.50'
        assert (await c.get('/api/admin/profit-loss?month=2026-11')).json()['profit_loss'] == '0.00'
        path = '/api/admin/expenses/' + e['id']; p = payment(1, '400.25', payment_date='2026-11-10')
        paid = await c.post(path + '/payments', json=p)
        assert paid.status_code == 200, paid.text
        assert paid.json()['balance_due'] == '600.25'
        assert (await c.post(path + '/payments', json=p)).json() == paid.json()
        assert (await c.post(path + '/payments', json=payment(2, '700'))).status_code == 422
        assert (await c.put(path, data={**{k:v for k,v in data.items() if k != 'settlement'}, 'revision': 2, 'amount': '399'})).status_code == 422
        assert (await c.delete(path + '?revision=2')).status_code == 409
        void = await c.post(path + '/payments/' + p['request_id'] + '/void', json={'revision': 2, 'reason': 'Duplicate payment'})
        assert void.status_code == 200 and void.json()['balance_due'] == '1000.50'
        legacy = {'request_id': str(uuid4()), 'expense_date': '2026-10-01', 'description': 'Old cost', 'amount': '20'}
        old = (await c.post('/api/admin/expenses', data=legacy)).json()
        assert old['payment_status'] == 'Legacy paid'
        assert (await c.post('/api/admin/expenses/' + old['id'] + '/payments', json=payment(1, '1'))).status_code == 422
        reviewed = await c.put('/api/admin/expenses/' + old['id'], data={**legacy, 'revision': 1, 'settlement': 'unpaid'})
        assert reviewed.status_code == 200 and reviewed.json()['balance_due'] == '20.00'

@pytest.mark.asyncio
async def test_bank_import_uncleared_payment_profit_balance_sheet_and_backup(store):
    async with session() as c:
        await login(c); a = await account(c)
        capital = await c.post('/api/admin/capital', json={'request_id': str(uuid4()), 'deposit_date': '2026-10-01', 'amount': '1000', 'source_name': 'Test owner', 'bank_name': 'Test bank'})
        assert capital.status_code == 200, capital.text
        await expense(c, expense_date='2026-10-02', amount='50', settlement='paid', payment_date='2026-10-02', due_date='2026-10-20')
        csv = 'Date,Particulars,Debit,Credit,Reference\n01/10/2026,Capital,,1000,CAP-1\n03/10/2026,Bank fees,10,,FEE-1\n04/10/2026,Interest,,5,INT-1\n'
        body = {'account_id': a['id'], 'month': '2026-10', 'csv_text': csv}
        assert len((await post(c, '/statement/preview', body))['items']) == 3 and not store.bank_statement_rows.records
        assert await post(c, '/statement/import', body) == {'imported': 3, 'skipped': 0}
        assert await post(c, '/statement/import', body) == {'imported': 0, 'skipped': 3}
        r = await report(c, a)
        await match(c, a, next(s for s in r['unassigned_items'] if s['source_ref'].startswith('expenses:')))
        await match(c, a, next(s for s in r['unassigned_items'] if s['source_ref'].startswith('capital:')), next(row for row in r['statement_rows'] if row['reference'] == 'CAP-1'))
        for ref, cat in [('FEE-1', 'Bank charge'), ('INT-1', 'Interest income')]:
            r = await report(c, a); row = next(row for row in r['statement_rows'] if row['reference'] == ref)
            entry = await post(c, '/entries', {'statement_id': row['id'], 'category': cat})
            assert await post(c, '/entries', {'statement_id': row['id'], 'category': cat}) == entry
            r = await report(c, a)
            await match(c, a, next(s for s in r['book_items'] if s['source_ref'] == 'bank:' + entry['id']), row)
        r = await report(c, a)
        assert r['totals']['book_closing_paise'] == '94500' and r['totals']['uncleared_closing_paise'] == '-5000'
        save = {'account_id': a['id'], 'month': '2026-10', 'source_fingerprint': r['source_fingerprint'], 'statement_opening': '0', 'statement_closing': '995', 'reviewed': True}
        response = await c.put(BASE + '/reconciliation', json=save)
        assert response.status_code == 200, response.text
        assert (await report(c, a))['status'] == 'Reconciled'
        pnl = (await c.get('/api/admin/profit-loss?month=2026-10')).json()
        assert pnl['other_income'] == '5.00' and pnl['expenses'] == '60.00' and pnl['profit_loss'] == '-55.00'
        rows = (await c.get('/api/admin/expenses?month=2026-10')).json()
        assert rows['operating_amount'] == '60.00' and sum(r['source'] == 'Bank' for r in rows['items']) == 1
        bs = (await c.get('/api/admin/balance-sheet?month=2026-10')).json()
        assert bs['bank_balances']['available'] and bs['bank_balances']['bank_assets'] == '945.00'
        backup = await c.get('/api/admin/backups/download')
        with ZipFile(io.BytesIO(backup.content)) as archive:
            assert all(n + '.json' in archive.namelist() for n in ('bank_accounts', 'bank_links', 'bank_periods', 'bank_entries', 'bank_statement_rows'))
        inspected = await c.post('/api/admin/backups/inspect', files={'file': ('backup.zip', backup.content)})
        assert inspected.status_code == 200, inspected.text
        store.expenses.records[0]['payments'][0]['amount'] = '49.00'
        assert (await report(c, a))['status'] == 'Review needed'
        assert (await c.put(BASE + '/reconciliation', json={**save, 'revision': 1})).status_code == 409

@pytest.mark.asyncio
async def test_bank_permissions_and_exclusive_assignments(store):
    async with session() as c, session() as other:
        assert (await other.get(BASE + '/accounts')).status_code == 401
        await login(c); a = await account(c); b = await account(c, 'Second bank')
        for _ in range(2): await expense(c, expense_date='2026-10-02', amount='10', settlement='paid', payment_date='2026-10-02', due_date='2026-10-20')
        csv = 'Date,Description,Debit,Credit\n02/10/2026,Cost,10,\n'
        await post(c, '/statement/import', {'account_id': a['id'], 'month': '2026-10', 'csv_text': csv})
        r = await report(c, a); one, two = r['unassigned_items']; row = r['statement_rows'][0]
        await match(c, a, one, row)
        for body in [dict(account_id=b['id'], source_ref=one['source_ref'], source_signature=one['signature']), dict(account_id=a['id'], source_ref=two['source_ref'], source_signature=two['signature'], statement_id=row['id'])]:
            assert (await c.post(BASE + '/links', json=body)).status_code == 409
        assert (await c.post(BASE + '/entries', json={'statement_id': row['id'], 'category': 'Bank charge'})).status_code == 409
        assert (await c.post('/api/admin/team', json={'name': 'Finance test', 'username': 'finance.test', 'pin': '12345678', 'role': 'finance'})).status_code == 200
        assert (await other.post('/api/admin/login', json={'username': 'finance.test', 'pin': '12345678'})).status_code == 200
        assert (await other.get(BASE + '/accounts')).status_code == 403


@pytest.mark.asyncio
async def test_bank_accounts_report_latest_imported_statement_month(store):
    async with session() as c:
        await login(c)
        bank = await account(c)
        empty = await account(c, 'Unimported bank')
        for month in ('2026-11', '2026-10'):
            await post(c, '/statement/import', {
                'account_id': bank['id'], 'month': month,
                'csv_text': f'Date,Description,Amount\n{month}-05,Example payment,-10\n',
            })
        result = await c.get(BASE + '/accounts')
        assert result.status_code == 200, result.text
        months = {record['id']: record['latest_statement_month'] for record in result.json()}
        assert months == {bank['id']: '2026-11', empty['id']: None}


def test_csv_validation_exact_money_and_duplicates():
    a = {'id': str(uuid4()), 'opening_date': '2026-10-01'}
    rows = parse_csv('Date,Description,Debit,Credit,Reference\n01/10/2026,Test,"1,234.56",,R1\n', a, '2026-10')
    assert rows[0]['amount_paise'] == -123456
    for csv in ['Date,Description,Debit,Credit\n01/10/2026,Same,10,\n01/10/2026,Same,10,', 'Date,Description,Amount\n01/11/2026,Wrong,1', 'Date,Description,Amount\n01/10/2026,Invalid,1.001']:
        with pytest.raises(HTTPException): parse_csv(csv, a, '2026-10')

@pytest.mark.asyncio
async def test_bank_adjustment_correction_and_unmatched_review_protection(store):
    async with session() as c:
        await login(c); a = await account(c)
        body = {'account_id': a['id'], 'month': '2026-10', 'csv_text': 'Date,Description,Amount\n03/10/2026,Debit,-10\n'}
        await post(c, '/statement/import', body); r = await report(c, a); row = r['statement_rows'][0]
        save = {'account_id': a['id'], 'month': '2026-10', 'source_fingerprint': r['source_fingerprint'], 'statement_opening': '0', 'statement_closing': '-10', 'reviewed': True}
        assert (await c.put(BASE + '/reconciliation', json=save)).status_code == 422
        entry = await post(c, '/entries', {'statement_id': row['id'], 'category': 'Owner drawings'})
        r = await report(c, a); link = await match(c, a, r['book_items'][0], row)
        void = {'revision': entry['revision'], 'status': 'Voided', 'reason': 'Incorrect category'}
        assert (await c.post(BASE + '/entries/' + entry['id'] + '/void', json=void)).status_code == 409
        assert (await c.delete(BASE + '/links/' + link['id'], params={'revision': link['revision']})).status_code == 200
        voided = await post(c, '/entries/' + entry['id'] + '/void', void)
        r = await report(c, a); assert not r['book_items']
        corrected = await post(c, '/entries', {'statement_id': row['id'], 'category': 'Bank charge', 'revision': voided['revision']})
        assert len(corrected['corrections']) == 1 and corrected['corrections'][0]['category'] == 'Owner drawings'
        assert (await c.get('/api/admin/profit-loss?month=2026-10')).json()['expenses'] == '10.00'
        backup = await c.get('/api/admin/backups/download')
        for name in ('bank_accounts', 'bank_statement_rows', 'bank_entries', 'bank_links', 'bank_periods'):
            getattr(store, name).records = []
        inspected = await c.post('/api/admin/backups/inspect', files={'file': ('test.zip', backup.content)})
        assert inspected.status_code == 200, inspected.text
        restored = await c.post('/api/admin/backups/restore', files={'file': ('test.zip', backup.content)}, data={'sha256': inspected.json()['sha256']})
        assert restored.status_code == 200, restored.text
        assert (await report(c, a))['adjustments'][0]['corrections'][0]['category'] == 'Owner drawings'

@pytest.mark.asyncio
async def test_future_clearing_preserves_prior_month_review(store):
    async with session() as c:
        await login(c); a = await account(c)
        await expense(c, expense_date='2026-10-02', amount='10', settlement='paid', payment_date='2026-10-02', due_date='2026-10-20')
        r = await report(c, a); assignment = await match(c, a, r['unassigned_items'][0]); r = await report(c, a)
        save = {'account_id': a['id'], 'month': '2026-10', 'source_fingerprint': r['source_fingerprint'], 'statement_opening': '0', 'statement_closing': '0', 'reviewed': True}
        assert (await c.put(BASE + '/reconciliation', json=save)).status_code == 200
        assert (await report(c, a))['status'] == 'Reconciled'
        await post(c, '/statement/import', {'account_id': a['id'], 'month': '2026-11', 'csv_text': 'Date,Description,Amount\n03/11/2026,Payment,-10\n'})
        nov = (await c.get(BASE + '/reconciliation', params={'account_id': a['id'], 'month': '2026-11'})).json()
        await match(c, a, nov['book_items'][0], nov['statement_rows'][0])
        assert (await report(c, a))['status'] == 'Reconciled'

@pytest.mark.asyncio
async def test_voided_bank_cost_is_removed_from_profit_and_balance_sheet(store):
    async with session() as c:
        await login(c); a = await account(c)
        await post(c, '/statement/import', {'account_id': a['id'], 'month': '2026-10', 'csv_text': 'Date,Description,Amount\n03/10/2026,Fee,-10\n'})
        row = (await report(c, a))['statement_rows'][0]
        entry = await post(c, '/entries', {'statement_id': row['id'], 'category': 'Bank charge'})
        assert (await c.get('/api/admin/balance-sheet?month=2026-10')).json()['accumulated_profit'] == '-10.00'
        await post(c, '/entries/' + entry['id'] + '/void', {'revision': 1, 'status': 'Voided', 'reason': 'Incorrect posting'})
        assert (await c.get('/api/admin/profit-loss?month=2026-10')).json()['profit_loss'] == '0.00'
        assert (await c.get('/api/admin/balance-sheet?month=2026-10')).json()['accumulated_profit'] == '0.00'


@pytest.mark.asyncio
async def test_categorized_rows_post_once_and_update_reports_and_reconciliation(store, monkeypatch):
    monkeypatch.setattr("routers.accounting.db", store)
    async with session() as c:
        await login(c)
        bank = await account(c)
        csv = ('Date,Description,Amount\n03/10/2026,Worker advance,-6000\n'
               '04/10/2026,Training income,8000\n05/10/2026,Tools,-900.50\n'
               '06/10/2026,Advance recovery,2000\n07/10/2026,Tax remittance,-25\n')
        await post(c, '/statement/import', {'account_id': bank['id'], 'month': '2026-10', 'csv_text': csv})
        trial_url = '/api/admin/accounting/reports?as_of=2026-10-31'
        profit_url = '/api/admin/profit-loss?month=2026-10&include_management=true'
        assert (await c.get(trial_url)).json()['bank_posting_count'] == 0
        assert (await c.get(profit_url)).json()['profit_loss'] == '0.00'
        bank_rows = {row['description']: row for row in (await report(c, bank))['statement_rows']}
        entries = {}
        for description, code in [('Worker advance', 1050), ('Training income', 4030), ('Tools', 6140),
                                  ('Advance recovery', 1050), ('Tax remittance', 2060)]:
            body = {'statement_id': bank_rows[description]['id'], 'category': 'Chart of accounts', 'account_code': code}
            assert (await c.post(BASE + '/entries', json={**body, 'account_code': 1010})).status_code == 422
            entries[description] = await post(c, '/entries', body)
            assert entries[description]['transaction_date'] == bank_rows[description]['transaction_date']
            assert await post(c, '/entries', body) == entries[description]

        ledger = (await c.get(trial_url)).json()
        by_code = {row['code']: row for row in ledger['trial']}
        assert ledger['bank_posting_count'] == 5 and ledger['trial_totals']['difference'] == '0.00'
        assert by_code[1050]['debit'] == '4000.00'
        assert by_code[4030]['credit'] == '8000.00'
        assert by_code[6140]['debit'] == '900.50'
        assert ledger['balance_totals']['difference'] == '0.00'
        pnl = (await c.get(profit_url)).json()
        assert pnl['profit_loss'] == '7099.50' and pnl['management']['result'] == '7099.50'
        assert pnl['management']['gst_paid'] == '25.00'
        assert {item['code'] for item in pnl['bank_categories']} == {4030, 6140}
        expense_day = (await c.get('/api/admin/profit-loss?start_date=2026-10-05&end_date=2026-10-05')).json()
        assert expense_day['expenses'] == '900.50' and expense_day['revenue'] == '0.00'
        before_expense = (await c.get('/api/admin/accounting/reports?as_of=2026-10-04')).json()
        assert before_expense['bank_posting_count'] == 2
        assert next(row for row in before_expense['trial'] if row['code'] == 6140)['debit'] == '0.00'
        closing = (await c.get('/api/admin/balance-sheet?month=2026-10')).json()
        assert closing['accumulated_profit'] == '7099.50'
        assert next(row for row in closing['bank_account_movements'] if row['code'] == 1050)['movement'] == '4000.00'
        checked = await report(c, bank)
        assert all(row['match_valid'] for row in checked['statement_rows'])
        assert checked['totals']['uncleared_closing_paise'] == '0'
        assert checked['totals']['book_closing_paise'] == '307450'
        backup = await c.get('/api/admin/backups/download')
        inspected = await c.post('/api/admin/backups/inspect', files={'file': ('backup.zip', backup.content)})
        assert inspected.status_code == 200, inspected.text
        item = entries['Tools']
        correction = await post(c, '/entries/' + item['id'] + '/void',
                                {'revision': item['revision'], 'status': 'Voided', 'reason': 'Incorrect code'})
        assert (await c.get(profit_url)).json()['profit_loss'] == '8000.00'
        recoded = await post(c, '/entries', {'statement_id': item['statement_id'], 'category': 'Chart of accounts',
                                           'account_code': 5080, 'revision': correction['revision']})
        assert recoded['corrections'][0]['account_code'] == 6140
        assert (await c.get(profit_url)).json()['profit_loss'] == '7099.50'


@pytest.mark.asyncio
async def test_matched_capital_esic_and_transfers_appear_once_on_statement_dates(store, monkeypatch):
    monkeypatch.setattr("routers.accounting.db", store)
    async with session() as client:
        await login(client)
        bank = await account(client)
        capital = await client.post('/api/admin/capital', json={
            'request_id': str(uuid4()), 'deposit_date': '2026-10-04', 'amount': '2000', 'bank_name': bank['name'],
        })
        assert capital.status_code == 200
        csv = ('Date,Description,Amount\n03/10/2026,Capital deposit,2000\n'
               '07/10/2026,ESIC,-200\n10/10/2026,Transfer sent,-500\n'
               '11/10/2026,Transfer returned,500\n12/10/2026,Unmatched transfer,-250\n')
        await post(client, '/statement/import', {'account_id': bank['id'], 'month': '2026-10', 'csv_text': csv})
        rows = {row['description']: row for row in (await report(client, bank))['statement_rows']}
        for description, category in [('ESIC', 'ESIC payment'), ('Transfer sent', 'Transfer out'),
                                      ('Transfer returned', 'Transfer in'), ('Unmatched transfer', 'Transfer out')]:
            await post(client, '/entries', {'statement_id': rows[description]['id'], 'category': category})
        rows = {row['description']: row for row in (await report(client, bank))['statement_rows']}
        for description in ('Capital deposit', 'ESIC', 'Transfer sent', 'Transfer returned'):
            row = rows[description]
            assert len(row['suggestions']) == 1
            await match(client, bank, row['suggestions'][0], row)

        accounting = '/api/admin/accounting'
        ledger_url = f'{accounting}/ledger?account_code=1010&as_of=2026-10-12'
        ledger = (await client.get(ledger_url)).json()
        assert [
            (row['entry_date'], row['debit'], row['credit']) for row in ledger['items']
        ] == [
            ('2026-10-03', '2000.00', None), ('2026-10-07', None, '200.00'),
            ('2026-10-10', None, '500.00'), ('2026-10-11', '500.00', None),
        ]
        assert ledger['closing'] == '1800.00'
        assert (await client.get(ledger_url)).json() == ledger
        before_return = (await client.get(f'{accounting}/reports?as_of=2026-10-10')).json()
        assert before_return['bank_posting_count'] == 3
        assert next(row for row in before_return['trial'] if row['name'] == 'Bank transfers in transit')['debit'] == '500.00'
        closing = (await client.get(f'{accounting}/reports?as_of=2026-10-12')).json()
        balances = {row['name']: row['amount'] for group in closing['balance'] for row in group['items']}
        assert closing['bank_posting_count'] == 4
        assert closing['balance_totals']['difference'] == '0.00'
        assert balances['Business bank'] == '1800.00'
        assert balances['Capital contributions'] == '2000.00'
        assert balances['Bank transfers in transit'] == '0.00'
        assert balances['ESIC payable'] == '-200.00'
        assert balances['Current financial year profit or loss to date'] == '0.00'
        pnl = (await client.get('/api/admin/profit-loss?start_date=2026-10-07&end_date=2026-10-07&include_management=true')).json()
        assert pnl['management']['esic_paid'] == '200.00'
        assert pnl['profit_loss'] == '0.00'

        # A journal voucher already carrying the source reference takes priority.
        original = ledger['items'][0]
        existing = await client.post(f'{accounting}/vouchers', json={
            'id': '20261003001', 'entry_date': original['entry_date'],
            'description': 'Existing capital voucher', 'reference': original['voucher'],
            'lines': [{'account_code': 1010, 'debit': '2000.00'}, {'account_code': 3010, 'credit': '2000.00'}],
        })
        assert existing.status_code == 200, existing.text
        ledger_with_manual = (await client.get(ledger_url)).json()
        assert len(ledger_with_manual['items']) == 4
        assert ledger_with_manual['closing'] == '1800.00'
