"""Saved drafts, approved source revisions and monthly leave deduction imports."""
import pytest
from tests.test_operations import store, session, login, company, person

@pytest.mark.asyncio
async def test_saved_drafts_are_visible_and_corrected_monthly_leave_updates_payroll(store):
    async with session() as c:
        await login(c); co = await company(c, 'DONPL'); worker = await person(c, co['id'], salary_basis='Monthly', salary='31000')
        path = '/api/admin/operations/attendance'
        sheets = {}
        for day, status in [('05','Present'),('06','Paid leave'),('07','Unpaid leave'),('08','Half-day'),('09','Absent')]:
            date = '2026-10-' + day
            r = await c.put(path, json={'company_id': co['id'], 'attendance_date': date, 'rows': [{'assignment_id': worker['id'], 'status': status}]})
            assert r.status_code == 200, r.text
            sheets[day] = r.json()
        async def summary():
            r = await c.get(path + '-summary', params={'company_id': co['id'], 'month': '2026-10'})
            assert r.status_code == 200, r.text
            return r.json()
        draft = await summary()
        assert draft['approved_days'] == 0 and draft['draft_days'] == 5 and draft['lines'] == []
        assert all(d['unmarked_count'] == 0 for d in draft['draft_sheets'])
        for day in ['05','06','07','08']:
            r = await c.post(f"{path}/{sheets[day]['id']}/approve", json={'revision': 1})
            assert r.status_code == 200, r.text
        approved = await summary(); line = approved['lines'][0]
        assert approved['approved_days'] == 4 and approved['draft_days'] == 1
        assert line['monthly_worked_days'] == '1.50' and line['paid_leave_days'] == '1.00' and line['unpaid_leave_days'] == '1.50'
        body = {'company_id': co['id'], 'month': '2026-10', 'attendance_refs': {s['id']:s['revision'] for s in approved['sheets']}, 'lines': [{
            'assignment_id': worker['id'], 'calculation_method': 'Monthly', 'monthly_pay_basis': 'SalaryLessLOP',
            'base_salary': '31000', 'worked_days': '1.50', 'days_absent': '2.50', 'credit_leave': '1', 'government_holidays': '0', 'esi_percentage': '0', 'esi_employer_percentage': '0'}]}
        stale = {**body, 'lines': [{**body['lines'][0], 'days_absent': '1', 'credit_leave': '1'}]}
        assert (await c.post('/api/admin/payroll', json=stale)).status_code == 422
        saved = await c.post('/api/admin/payroll', json=body)
        assert saved.status_code == 200, saved.text
        assert saved.json()['totals']['gross_wages'] == '29500.00'
        s = sheets['07']
        assert (await c.post(f"{path}/{s['id']}/reopen", json={'revision': 2})).status_code == 200
        assert (await c.put(path, json={'company_id': co['id'], 'attendance_date': '2026-10-07', 'revision': 3, 'rows': [{'assignment_id': worker['id'], 'status': 'Present'}]})).status_code == 200
        assert (await c.post(f"{path}/{s['id']}/approve", json={'revision': 4})).status_code == 200
        body.update(revision=1, created_at=saved.json()['created_at'])
        assert (await c.post('/api/admin/payroll', json=body)).status_code == 409
        latest = await summary()
        body['attendance_refs'] = {s['id']:s['revision'] for s in latest['sheets']}
        body['lines'][0].update(worked_days='2.50', days_absent='1.50')
        updated = await c.post('/api/admin/payroll', json=body)
        assert updated.status_code == 200, updated.text
        assert updated.json()['totals']['gross_wages'] == '30500.00'
