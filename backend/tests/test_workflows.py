"""Isolated integration coverage for review freshness and unsaved invoice handoff."""
from uuid import uuid4
import io
import pytest
from pypdf import PdfReader
from tests.test_operations import store, session, login, company, person, bill
from tests.test_invoices import payload as invoice_payload
from models.bws import CompanyRequest
from routers import admin, operations, workflows
ROOT = "/api/admin/workflows"

@pytest.fixture
def workflow_store(store, monkeypatch):
    monkeypatch.setattr(workflows, "db", store)
    monkeypatch.setattr(workflows, "today", lambda: "2026-12-02")
    return store

def quote_payload(company_id, **extra):
    return {"company_id": company_id, "title": "Packing support", "status": "Draft", "quote_date": "2026-12-01", "valid_until": "2026-12-31", "contract_start": "2026-11-01", "contract_end": "2027-03-31", "payment_days": 15, "lines": [{"description": "Packing staff", "unit": "Person / month", "quantity": "2", "rate": "16000"}], "service_percentage": "10", "cgst_percentage": "9", "sgst_percentage": "9", "terms": "Client approval reference QA only", **extra}

async def saved_quote(c, co, **extra):
    r = await c.put(f"{ROOT}/quotations/{uuid4()}", json=quote_payload(co["id"], **extra))
    assert r.status_code == 200, r.text
    return r.json()

@pytest.mark.asyncio
async def test_task_complete_reopen_and_conflict_do_not_write_finance(workflow_store):
    async with session() as c:
        await login(c)
        route = f"{ROOT}/tasks/{uuid4()}"
        body = {"title": "Check joining documents", "due_date": "2026-12-03", "responsible": "Recruitment team", "notes": "Confirm receipt"}
        r = await c.put(route, json=body); assert r.status_code == 200, r.text
        assert r.json()["revision"] == 1 and r.json()["completed_at"] is None
        assert (await c.put(route, json=body)).status_code == 409
        done = await c.put(route, json={**body, "revision": 1, "status": "Done"})
        assert done.status_code == 200 and done.json()["completed_at"] and done.json()["completed_by"] == "Owner"
        opened = await c.put(route, json={**body, "revision": 2, "status": "Open"})
        assert opened.status_code == 200 and opened.json()["completed_at"] is None
        daily = await c.get(ROOT + "/daily"); assert daily.status_code == 200, daily.text
        assert daily.json()["tasks"][0]["id"] == r.json()["id"]
        assert not workflow_store.invoices.records and not workflow_store.payroll.records

@pytest.mark.asyncio
async def test_daily_queue_links_new_and_due_records_and_closing_clears_callback(workflow_store, monkeypatch):
    day = "2026-12-02"
    monkeypatch.setattr(operations, "today", lambda: day)
    monkeypatch.setattr(admin, "today", lambda: day)
    base = {"company_name": "Example Company", "contact_person": "Manager", "mobile": "9876543210",
            "company_location": "Mysore", "job_role": "Operator", "worker_count": "2"}
    for enquiry_id, status, due in (("due", "In Progress", day), ("late", "Quote Sent", "2026-12-01"),
                                    ("future", "Pending", "2026-12-03"), ("legacy", "Pending", None),
                                    ("closed", "Closed", day)):
        enquiry = CompanyRequest(**base, id=enquiry_id, status=status).model_dump()
        if due is not None:
            enquiry["follow_up_on"] = due
        workflow_store.company_requests.records.append(enquiry)
    workflow_store.workers.records[:] = [{"status": "New", "source": "Website Application"},
                                         {"status": "New", "source": "Talent Bank"}]
    async with session() as c:
        path = "/api/admin/company-requests"
        assert (await c.patch(path + "/legacy/follow-up", json={"follow_up_on": day})).status_code == 401
        await login(c)
        daily = await c.get(ROOT + "/daily")
        assert daily.status_code == 200, daily.text
        items = {item["id"]: item for item in daily.json()["generated"]}
        assert items["new-applications"]["detail"] == "1 item needs attention"
        assert items["pending-enquiries"]["detail"] == "2 items need attention"
        assert items["enquiry-callbacks"]["tab"] == "requests"
        due = await c.get(path, params={"page": 1, "view": "follow-ups"})
        assert [item["id"] for item in due.json()["items"]] == ["late", "due"]
        assert (await c.patch(path + "/legacy/follow-up", json={"follow_up_on": "2026-02-30"})).status_code == 422
        added = await c.patch(path + "/legacy/follow-up", json={"follow_up_on": day})
        assert added.status_code == 200 and added.json()["follow_up_on"] == day
        cleared = await c.patch(path + "/legacy/follow-up", json={"follow_up_on": None})
        assert cleared.status_code == 200 and cleared.json()["follow_up_on"] is None
        closed = await c.patch(path + "/due", json={"status": "Closed"})
        assert closed.status_code == 200 and closed.json()["follow_up_on"] is None
        assert (await c.patch(path + "/due/follow-up", json={"follow_up_on": day})).status_code == 409
        assert (await c.get(path, params={"page": 1, "view": "follow-ups"})).json()["total"] == 1


@pytest.mark.asyncio
async def test_month_review_invalidates_after_source_change(workflow_store):
    async with session() as c:
        await login(c); co = await company(c)
        review = (await c.get(ROOT + "/month-review?month=2026-11")).json()
        assert review["period_ended"] and not review["completed"] and len(review["steps"]) == 6
        body = {"fingerprint": review["fingerprint"], "notes": "Reviewed current source records"}
        for step in review["steps"]:
            r = await c.put(f"{ROOT}/month-review/2026-11/{step['id']}", json=body); assert r.status_code == 200, r.text
        assert (await c.get(ROOT + "/month-review?month=2026-11")).json()["completed"]
        added = await c.post("/api/admin/invoices", json={**invoice_payload(), "company_id": co["id"], "client_name": co["name"], "service_month": "2026-11"})
        assert added.status_code == 200, added.text
        changed = (await c.get(ROOT + "/month-review?month=2026-11")).json()
        assert changed["fingerprint"] != review["fingerprint"] and not changed["completed"]
        assert all(not s["reviewed"] for s in changed["steps"])
        assert (await c.put(f"{ROOT}/month-review/2026-11/billing", json={**body, "revision": 1})).status_code == 409
        fresh = await c.put(f"{ROOT}/month-review/2026-11/billing", json={"fingerprint": changed["fingerprint"], "notes": "Reviewed newly saved invoice", "revision": 1})
        assert fresh.status_code == 200
        assert (await c.get(ROOT + "/month-review?month=bad")).status_code == 422
        assert (await c.put(ROOT + "/month-review/2026-13/billing", json=body)).status_code == 422

@pytest.mark.asyncio
async def test_current_month_stays_open_and_flags_missing_attendance(workflow_store):
    async with session() as c:
        await login(c); co = await company(c); await person(c, co["id"], start_date="2026-12-01")
        data = (await c.get(ROOT + "/month-review?month=2026-12")).json()
        assert not data["period_ended"] and "2 employee-days" in data["steps"][0]["detail"]
        for step in data["steps"]:
            r = await c.put(f"{ROOT}/month-review/2026-12/{step['id']}", json={"fingerprint": data["fingerprint"], "notes": "Progress reviewed; month remains open"}); assert r.status_code == 200, r.text
        assert not (await c.get(ROOT + "/month-review?month=2026-12")).json()["completed"]

@pytest.mark.asyncio
async def test_approved_quote_populates_draft_without_saving_invoice(workflow_store):
    async with session() as c:
        await login(c); co = await company(c); q = await saved_quote(c, co)
        route = f"{ROOT}/quotations/{q['id']}"
        assert (await c.get(route + "/invoice-draft?month=2026-11")).status_code == 422
        body = quote_payload(co["id"], status="Approved", revision=1)
        r = await c.put(route, json=body); assert r.status_code == 200, r.text
        draft = await c.get(route + "/invoice-draft?month=2026-11"); assert draft.status_code == 200, draft.text
        data = draft.json()
        assert data["company_id"] == co["id"] and data["invoice_number"] == "" and data["due_date"] == "2026-12-17"
        assert data["lines"][0]["rate"] == "16000" and data["lines"][0]["quantity"] == "2"
        preview = await c.post("/api/admin/invoices/preview", json=data); assert preview.status_code == 200, preview.text
        assert preview.json()["total"] == "41536.00"
        assert not workflow_store.invoices.records and not workflow_store.payroll.records and not workflow_store.expenses.records
        assert (await c.get(route + "/invoice-draft?month=2026-10")).status_code == 422
        pdf = await c.get(route + "/download/pdf"); assert pdf.status_code == 200, pdf.text
        text = " ".join(p.extract_text() for p in PdfReader(io.BytesIO(pdf.content)).pages)
        assert "41536" in text and "not proof of client acceptance" in text
        assert (await c.put(route, json=body)).status_code == 409

@pytest.mark.asyncio
async def test_quote_validation_and_archived_company(workflow_store):
    async with session() as c:
        await login(c); co = await company(c)
        q = await saved_quote(c, co, status="Approved", valid_until="2026-12-01")
        assert (await c.get(f"{ROOT}/quotations/{q['id']}/invoice-draft?month=2026-11")).status_code == 422
        invalid = quote_payload(co["id"], lines=[{"description": "Bad", "unit": "Hour", "quantity": "1", "rate": "-1"}])
        assert (await c.put(f"{ROOT}/quotations/{uuid4()}", json=invalid)).status_code == 422
        assert (await c.put(f"{ROOT}/quotations/{uuid4()}", json=quote_payload(co["id"], valid_until="2026-01-01"))).status_code == 422
        valid = await saved_quote(c, co, status="Approved")
        workflow_store.clients.records[0]["archived"] = True
        assert (await c.get(f"{ROOT}/quotations/{valid['id']}/invoice-draft?month=2026-11")).status_code == 404

@pytest.mark.asyncio
async def test_workflows_owner_only_and_included_in_backup(workflow_store):
    async with session() as owner, session() as viewer:
        for endpoint in ("daily", "tasks", "quotations", "month-review?month=2026-11"):
            assert (await viewer.get(ROOT + "/" + endpoint)).status_code == 401
        await login(owner)
        r = await owner.post("/api/admin/team", json={"name": "QA Viewer", "username": "qa.viewer", "pin": "12345678", "role": "viewer"}); assert r.status_code == 200
        await viewer.post("/api/admin/login", json={"username": "qa.viewer", "pin": "12345678"})
        for endpoint in ("daily", "tasks", "quotations", "month-review?month=2026-11"):
            assert (await viewer.get(ROOT + "/" + endpoint)).status_code == 403
        assert (await viewer.put(f"{ROOT}/tasks/{uuid4()}", json={"title": "Private", "due_date": "2026-12-03"})).status_code == 403
        from routers.backups import COLLECTIONS, MODELS
        assert {"work_tasks", "month_reviews", "quotations"} <= set(COLLECTIONS)
        assert all(k in MODELS for k in ("work_tasks", "month_reviews", "quotations"))
