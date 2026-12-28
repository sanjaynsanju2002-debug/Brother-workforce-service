"""Isolation, explicit publication and forecasting without financial side effects."""
from tests.test_operations import store, session, login, company, person, payrun, bill, payment, Collection
from routers import self_service, cash_planning, workflows
from lib.ledger import today
from uuid import uuid4
from datetime import date, timedelta
import copy
import io
import pytest
from pypdf import PdfReader

ADMIN = "/api/admin/employee-services"
EMPLOYEE = "/api/employee-attendance/self-service"
CASH = "/api/admin/cash-planning"

@pytest.fixture
def services_store(store, monkeypatch):
    for name in ("employee_portal_access", "payslip_publications"):
        setattr(store, name, Collection())
    for module in (self_service, cash_planning, workflows):
        monkeypatch.setattr(module, "db", store)
    return store

async def employee_headers(owner, worker, enable=True):
    r = await owner.put(f"/api/admin/operations/attendance/access/{worker['id']}", json={"pin": "654321"}); assert r.status_code == 200, r.text
    if enable:
        r = await owner.put(f"{ADMIN}/access/{worker['id']}", json={"enabled": True}); assert r.status_code == 200, r.text
    r = await owner.post("/api/employee-attendance/login", json={"employee_id": worker["employee_id"], "pin": "654321"}); assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["token"]}

async def publish(owner, company_id, month):
    state = (await owner.get(ADMIN + "/payslip-publication", params={"company_id": company_id, "month": month})).json()
    payroll = state["payroll"]
    body = {"published": True, "revision": state["publication"]["revision"] if state["publication"] else None, "payroll_revision": payroll["revision"], "fingerprint": payroll["fingerprint"]}
    r = await owner.put(f"{ADMIN}/payslip-publication/{payroll['id']}", json=body); assert r.status_code == 200, r.text
    return body, r.json()

@pytest.mark.asyncio
async def test_requests_require_opt_in_are_isolated_and_do_not_mark_attendance(services_store):
    async with session() as owner, session() as aclient, session() as bclient:
        await login(owner); co = await company(owner)
        alice = await person(owner, co["id"], "Alice QA", employee_id="E-A")
        bob = await person(owner, co["id"], "Bob QA", employee_id="E-B")
        ah = await employee_headers(owner, alice, enable=False); bh = await employee_headers(owner, bob)
        assert (await aclient.get(EMPLOYEE, headers=ah)).json()["enabled"] is False
        tomorrow = (date.fromisoformat(today()) + timedelta(days=1)).isoformat()
        body = {"request_id": str(uuid4()), "kind": "Leave", "start_date": tomorrow, "end_date": tomorrow, "message": "Request one day of leave"}
        assert (await aclient.post(EMPLOYEE + "/requests", headers=ah, json=body)).status_code == 403
        r = await owner.put(f"{ADMIN}/access/{alice['id']}", json={"enabled": True}); assert r.status_code == 200
        created = await aclient.post(EMPLOYEE + "/requests", headers=ah, json=body); assert created.status_code == 200, created.text
        req = created.json()
        assert (await aclient.post(EMPLOYEE + "/requests", headers=ah, json=body)).json()["id"] == req["id"]
        assert (await bclient.get(EMPLOYEE, headers=bh)).json()["requests"] == []
        assert (await bclient.post(f"{EMPLOYEE}/requests/{req['id']}/cancel", headers=bh, json={"revision": 1})).status_code == 404
        decided = await owner.put(f"{ADMIN}/requests/{req['id']}", json={"revision": 1, "status": "Approved", "reply": "Approved; attendance manager will record the pay status"}); assert decided.status_code == 200, decided.text
        assert (await aclient.get(EMPLOYEE, headers=ah)).json()["requests"][0]["status"] == "Approved"
        assert (await aclient.post(f"{EMPLOYEE}/requests/{req['id']}/cancel", headers=ah, json={"revision": 2})).status_code == 409
        assert (await owner.put(f"{ADMIN}/requests/{req['id']}", json={"revision": 1, "status": "Declined", "reply": "A stale change"})).status_code == 409
        assert not services_store.attendance.records and not services_store.payroll.records

@pytest.mark.asyncio
async def test_payslips_need_release_show_only_own_line_and_require_full_payment(services_store):
    async with session() as owner, session() as employee:
        await login(owner); co = await company(owner)
        alice = await person(owner, co["id"], "Alice QA", employee_id="E-A")
        bob = await person(owner, co["id"], "Bob QA", employee_id="E-B")
        ah = await employee_headers(owner, alice)
        pay, _ = await payrun(owner, co["id"], [alice, bob])
        path = f"{EMPLOYEE}/payslips/{pay['id']}.pdf"
        assert (await employee.get(path, headers=ah)).status_code == 404
        assert (await employee.get(EMPLOYEE, headers=ah)).json()["payslips"] == []
        publication, released = await publish(owner, co["id"], pay["month"])
        payments = f"/api/admin/operations/payroll/{pay['id']}/payments"
        for revision, value in [(1, "100"), (2, "900")]:
            assert (await employee.get(path, headers=ah)).status_code == 404
            assert (await employee.get(EMPLOYEE, headers=ah)).json()["payslips"] == []
            entry = payment(revision, value, assignment_id=alice["id"], kind="Salary")
            result = await owner.post(payments, json=entry)
            assert result.status_code == 200, result.text
        slips = (await employee.get(EMPLOYEE, headers=ah)).json()["payslips"]
        assert len(slips) == 1 and slips[0]["net_pay"] == "1000.00"
        pdf = await employee.get(path, headers=ah); assert pdf.status_code == 200, pdf.text
        text = " ".join(p.extract_text() for p in PdfReader(io.BytesIO(pdf.content)).pages)
        assert "Alice QA" in text and "Bob QA" not in text
        assert "Payment status" in text and "Paid" in text and "Professional tax" in text
        assert pdf.headers["cache-control"] == "private, no-store"
        void = await owner.post(f"{payments}/{entry['request_id']}/void", json={"revision": 3, "reason": "Duplicate bank entry"})
        assert void.status_code == 200, void.text
        assert (await employee.get(path, headers=ah)).status_code == 404
        assert (await employee.get(EMPLOYEE, headers=ah)).json()["payslips"] == []
        assert (await owner.put(f"{ADMIN}/payslip-publication/{pay['id']}", json={**publication, "revision": released["revision"]})).status_code == 409
        await publish(owner, co["id"], pay["month"])
        assert (await employee.get(path, headers=ah)).status_code == 404
        access = (await owner.get(ADMIN + "/access", params={"company_id": co["id"]})).json()[0]
        r = await owner.put(f"{ADMIN}/access/{alice['id']}", json={"enabled": False, "revision": access["revision"]}); assert r.status_code == 200, r.text
        assert (await employee.get(path, headers=ah)).status_code == 403
        assert (await employee.get("/api/employee-attendance/me", headers=ah)).status_code == 200

@pytest.mark.asyncio
async def test_cross_company_payslips_and_admin_routes_are_denied(services_store):
    async with session() as owner, session() as employee, session() as viewer:
        await login(owner); ca = await company(owner, "Company A"); cb = await company(owner, "Company B")
        alice = await person(owner, ca["id"], "Alice QA", employee_id="A-1"); bob = await person(owner, cb["id"], "Bob QA", employee_id="B-1")
        ah = await employee_headers(owner, alice); pay, _ = await payrun(owner, cb["id"], [bob]); await publish(owner, cb["id"], pay["month"])
        assert (await employee.get(f"{EMPLOYEE}/payslips/{pay['id']}.pdf", headers=ah)).status_code == 404
        assert (await employee.get(ADMIN + "/requests", headers=ah)).status_code == 401
        assert (await employee.get(CASH, headers=ah)).status_code == 401
        r = await owner.post("/api/admin/team", json={"name": "QA Finance", "username": "qa.finance", "pin": "12345678", "role": "finance"}); assert r.status_code == 200
        await viewer.post("/api/admin/login", json={"username": "qa.finance", "pin": "12345678"})
        assert (await viewer.get(ADMIN + "/requests")).status_code == 403
        assert (await viewer.get(CASH)).status_code == 403
        services_store.clients.records[0]["archived"] = True
        assert (await employee.get(EMPLOYEE, headers=ah)).status_code == 401

@pytest.mark.asyncio
async def test_queries_validate_dates_and_can_be_cancelled_without_payroll_changes(services_store):
    async with session() as owner, session() as employee:
        await login(owner); co = await company(owner); alice = await person(owner, co["id"], "Alice QA", employee_id="E-A")
        ah = await employee_headers(owner, alice)
        base = {"request_id": str(uuid4()), "kind": "Salary query", "message": "Please check my overtime entry"}
        assert (await employee.post(EMPLOYEE + "/requests", headers=ah, json=base)).status_code == 422
        r = await employee.post(EMPLOYEE + "/requests", headers=ah, json={**base, "month": today()[:7]}); assert r.status_code == 200, r.text
        req = r.json(); assert (await owner.put(f"{ADMIN}/requests/{req['id']}", json={"revision": 1, "status": "Approved", "reply": "Not a valid query action"})).status_code == 422
        cancelled = await employee.post(f"{EMPLOYEE}/requests/{req['id']}/cancel", headers=ah, json={"revision": 1}); assert cancelled.status_code == 200
        assert cancelled.json()["status"] == "Cancelled"
        past = (date.fromisoformat(today()) - timedelta(days=1)).isoformat()
        invalid = {"request_id": str(uuid4()), "kind": "Leave", "message": "Retrospective leave", "start_date": past, "end_date": past}
        assert (await employee.post(EMPLOYEE + "/requests", headers=ah, json=invalid)).status_code == 422
        assert not services_store.payroll.records and not services_store.attendance.records
        from routers.backups import COLLECTIONS
        assert {"employee_requests", "cash_events", "cash_scenarios"} <= set(COLLECTIONS)
        assert "employee_portal_access" not in COLLECTIONS and "payslip_publications" not in COLLECTIONS

@pytest.mark.asyncio
async def test_cash_forecast_tracks_balances_without_double_counting_or_ledger_writes(services_store):
    async with session() as owner:
        await login(owner); co = await company(owner); inv = await bill(owner, co["id"])
        worker = await person(owner, co["id"]); pay, _ = await payrun(owner, co["id"], [worker])
        before = copy.deepcopy({name: getattr(services_store, name).records for name in ("invoices", "payroll", "expenses", "bank_entries", "bank_links")})
        initial = (await owner.get(CASH)).json(); assert initial["forecast"] is None
        assert len([s for s in initial["sources"] if s["source"] == "Payroll"]) == 1
        assert not any(s["source"] == "Expense" for s in initial["sources"])
        start = today(); end = (date.fromisoformat(start) + timedelta(days=2)).isoformat()
        scenario = await owner.put(CASH + "/scenario", json={"start_date": start, "end_date": end, "opening_cash": "500", "notes": "Bank available cash checked this morning"}); assert scenario.status_code == 200, scenario.text
        outgoing = {"title": "Salary balance", "expected_date": start, "source": "Payroll", "source_id": pay["id"], "direction": "Out"}
        event_id = str(uuid4()); r = await owner.put(f"{CASH}/events/{event_id}", json=outgoing); assert r.status_code == 200, r.text
        assert (await owner.put(f"{CASH}/events/{uuid4()}", json=outgoing)).status_code == 409
        assert (await owner.put(f"{CASH}/events/{event_id}", json=outgoing)).status_code == 409
        forecast = (await owner.get(CASH)).json(); assert forecast["forecast"]["shortfall_date"] == start and forecast["forecast"]["closing_cash"] == "-500.00"
        for name, rows in before.items(): assert getattr(services_store, name).records == rows
        body = {"title": "Client balance", "expected_date": end, "source": "Invoice", "source_id": inv["id"], "direction": "In"}
        r = await owner.put(f"{CASH}/events/{uuid4()}", json=body); assert r.status_code == 200, r.text
        text = (await owner.get(f"{CASH}/reminder-draft/{inv['id']}")).json()["text"]
        assert inv["invoice_number"] in text and "Brothers Workforce Solutions" in text
        payment_result = await owner.post(f"/api/admin/operations/invoices/{inv['id']}/payments", json=payment(1, inv["totals"]["total"])); assert payment_result.status_code == 200, payment_result.text
        updated = (await owner.get(CASH)).json(); linked = next(e for e in updated["events"] if e["source"] == "Invoice")
        assert linked["effective_amount"] == "0.00" and updated["forecast"]["closing_cash"] == "-500.00"
        assert (await owner.get(f"{CASH}/reminder-draft/{inv['id']}")).status_code == 422

@pytest.mark.asyncio
async def test_cash_scenario_rebase_and_expense_paise(services_store, monkeypatch):
    async with session() as owner:
        await login(owner)
        r = await owner.post("/api/admin/expenses", data={"request_id": str(uuid4()), "expense_date": today(), "description": "Office rent", "amount": "1250.50", "settlement": "unpaid"})
        assert r.status_code == 200, r.text
        data = (await owner.get(CASH)).json()
        expense_source = next(s for s in data["sources"] if s["source"] == "Expense")
        assert expense_source["amount"] == "1250.50"
        before = (date.fromisoformat(today()) - timedelta(days=1)).isoformat()
        assert (await owner.put(CASH + "/scenario", json={"start_date": before, "end_date": today(), "opening_cash": "0", "notes": "Old assumptions"})).status_code == 422
        scenario = {"start_date": today(), "end_date": today(), "opening_cash": "1000", "notes": "Cash checked today"}
        r = await owner.put(CASH + "/scenario", json=scenario); assert r.status_code == 200
        manual = {"title": "Overdue assumption", "expected_date": before, "direction": "Out", "amount": "100"}
        r = await owner.put(f"{CASH}/events/{uuid4()}", json=manual); assert r.status_code == 200
        plan = (await owner.get(CASH)).json(); assert len(plan["overdue"]) == 1 and plan["forecast"]["closing_cash"] == "1000.00"
        next_day = (date.fromisoformat(today()) + timedelta(days=1)).isoformat(); monkeypatch.setattr(cash_planning, "today", lambda: next_day)
        stale = (await owner.get(CASH)).json(); assert stale["needs_rebase"] and stale["forecast"] is None


def test_release_tracks_wage_changes_and_individual_settlement():
    register = {"lines": [{"assignment_id": "a", "payable": "100"}, {"assignment_id": "b", "payable": "100"}]}
    release = {"published": True, "approval_fingerprint": self_service.approval_fingerprint(register)}
    register.update(revision=2, salary_payments=[{"assignment_id": "a", "amount": "100", "payment_date": today()}])
    assert self_service.current_release(register, release)
    assert self_service.paid_line(register, "a")
    assert not self_service.paid_line(register, "b")
    register["salary_payments"][0]["payment_date"] = "2999-01-01"
    assert not self_service.paid_line(register, "a")
    register["lines"][0]["payable"] = "200"
    assert not self_service.current_release(register, release)


async def test_private_proofs(services_store,monkeypatch):
    services_store.employee_proofs = Collection()
    monkeypatch.setenv("BWS_BACKUP_KEY","11"*32)
    async with session() as owner, session() as employee:
        await login(owner)
        co=await company(owner)
        alice=await person(owner,co["id"],"Alice QA",employee_id="E-A")
        ah=await employee_headers(owner,alice)
        path=EMPLOYEE+"/proofs"
        value="1234567890"
        r=await employee.post(path,json={"kind":"ESI","value":value},headers=ah)
        assert r.status_code==200 and value not in r.text
        url=ADMIN+"/proofs/"+r.json()["id"]
        assert (await employee.post(url+"/view",headers=ah)).status_code in (401,403)
        assert (await owner.post(url+"/view")).json()["value"]==value
        assert (await owner.put(url+"?revision=1&status=Verified")).status_code==200
        assert (await employee.get(path,headers=ah)).json()[0]["status"]=="Verified"
        assert (await owner.put(url+"?revision=1&status=Resubmit")).status_code==409


async def test_monthly_owner_workbook(services_store,monkeypatch):
    from routers import pay_workbook,compliance
    for module in (pay_workbook,compliance):
        monkeypatch.setattr(module,"db",services_store)
    for name in ("employee_proofs","settlement_terms","compliance_entries","esi_reviews"):
        setattr(services_store,name,Collection())
    async with session() as owner:
        base="/api/admin/compliance/"
        m=today()[:7]
        assert (await owner.get(base+"workbook?month="+m)).status_code==401
        await login(owner)
        co=await company(owner)
        alice=await person(owner,co["id"])
        await payrun(owner,co["id"],[alice])
        data=dict(assignment_id=alice["id"],principal="500",installment="100",benefits="30",deductions="10",start=m)
        assert (await owner.put(base+"terms",json=data)).status_code==200
        assert (await owner.put(base+"terms",json=data)).status_code==409
        result=await owner.get(base+"workbook?month="+m)
        assert result.status_code==200,result.text
        assert next(r for r in result.json()["people"] if r["id"]==alice["id"])["settlement"]=="520.00"
        assert (await owner.put(base+"entry?month="+m,json=dict(kind="ESI",due=today()))).status_code==200
        assert (await owner.get(base+"month?month="+m)).json()["entries"][0]["kind"]=="ESI"
        credit=dict(kind="Input credit",reference="QA",source="QA supplier",completed=today(),amount="15",invoice_tax="18",portal_tax="12")
        assert (await owner.put(base+"entry?month="+m,json=credit)).status_code==422
        credit["amount"]="12"
        assert (await owner.put(base+"entry?month="+m,json=credit)).status_code==200
        assert (await owner.get(base+"month?month="+m)).json()["totals"]["Reviewed ITC"]=="12.00"
