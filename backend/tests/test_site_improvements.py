"""User journeys for shared records, recoverability and access boundaries."""

import copy
import io
import os
from uuid import uuid4
from types import SimpleNamespace
from zipfile import ZipFile

import httpx
import pytest

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "bws_improvements_test")

from lib import auth, notify, settings
from lib.workforce import reconcile_companies, reconcile_workforce
from models.bws import Worker
from routers import admin, assignments, backups, clients, invoices, payroll, public, service_info, team, operations, payments
from server import app
from tests.test_admin_session_and_application import FakeDB
from tests.test_invoices import payload as invoice_payload
from tests.test_shared_companies import CompanyCollection


class BusinessCollection(CompanyCollection):
    @classmethod
    def matches(cls, row, query):
        for key, condition in query.items():
            if isinstance(condition, dict) and "$exists" in condition:
                if (key in row) != condition["$exists"]:
                    return False
                continue
            if isinstance(condition, dict) and "$regex" in condition and row.get(key) is None:
                return False
            if not super().matches(row, {key: condition}):
                return False
        return True

    async def find_one(self, query, projection=None, *, sort=None):
        matches = [row for row in self.records if self.matches(row, query)]
        for field, order in reversed(sort or []):
            matches.sort(key=lambda row: row.get(field), reverse=order == -1)
        return self.project(matches[0], projection) if matches else None

    async def update_one(self, query, changes, **kwargs):
        row = next((row for row in self.records if self.matches(row, query)), None)
        if "$max" in changes:
            if row is None and kwargs.get("upsert"):
                row = {**query}
                self.records.append(row)
            if row is not None:
                for field, value in changes["$max"].items():
                    row[field] = max(row.get(field, value), value)
            return SimpleNamespace(matched_count=int(row is not None))
        if row is None and kwargs.get("upsert"):
            self.records.append({**query, **copy.deepcopy(changes.get("$set", {}))})
            return SimpleNamespace(matched_count=0, upserted_id=query.get("id"))
        result = await super().update_one(query, changes, **kwargs)
        if row is not None:
            for key in changes.get("$unset", {}):
                row.pop(key, None)
        return result


class Database(FakeDB):
    def __getitem__(self, name):
        return getattr(self, name)


@pytest.fixture
def business(monkeypatch):
    fake = Database()
    for name in set(backups.COLLECTIONS) | {"admin_users"}:
        original = getattr(fake, name, None)
        collection = BusinessCollection()
        collection.records = copy.deepcopy(original.records) if original else []
        setattr(fake, name, collection)
    fake.jobs.records = []
    fake.company_requests.records = []
    for module in (auth, admin, assignments, backups, clients, invoices, payroll, public, service_info, team, operations, payments):
        monkeypatch.setattr(module, "db", fake)

    async def no_notification(*args, **kwargs):
        pass

    monkeypatch.setattr(public, "send_notification", no_notification)
    return fake


def session():
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test.invalid")


async def company(client, name="Example Factory"):
    response = await client.post("/api/admin/clients", json={"name": name, "visible": False})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.asyncio
async def test_job_edit_saves_a_confidential_role_with_job_search_verification_off(business):
    async with session() as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        details = {"title": "Assembler", "location": "Mysore", "skill_category": "General Worker", "openings": 20,
                   "description": "Assemble components according to work instructions and check completed units for quality. " * 2,
                   "qualification": "Discuss during screening", "working_hours": "8 hours/day", "employer_name": "",
                   "salary": "16000", "salary_basis": "Gross monthly", "benefits": "Discuss during screening",
                   "description_kn": "ಬಿಡಿಭಾಗಗಳನ್ನು ಜೋಡಿಸಿ ಮತ್ತು ಗುಣಮಟ್ಟವನ್ನು ಪರಿಶೀಲಿಸಿ.", "schema_ready": False}
        created = await client.post("/api/admin/jobs", json=details)
        assert created.status_code == 200, created.text
        path = f"/api/admin/jobs/{created.json()['id']}"
        saved = await client.put(path, json={**details, "schema_ready": True, "working_hours": "8 hours/day, 6 days/week"})
        assert saved.status_code == 200, saved.text
        assert saved.json()["working_hours"] == "8 hours/day, 6 days/week"
        assert saved.json()["schema_ready"] is False and saved.json()["employer_name"] == ""


@pytest.mark.asyncio
async def test_owner_can_record_a_company_enquiry_without_email(business):
    data = {
        "request_id": str(uuid4()), "company_name": "Test Showroom", "contact_person": "Test Contact",
        "mobile": "9876543210", "company_location": "Mysuru", "work_location": "Bannimantap, Mysuru",
        "job_role": "Sales and warehouse", "worker_count": "8", "description": "8–9 hires across several roles",
    }
    admin_path = "/api/admin/company-requests"
    async with session() as client:
        assert (await client.post(admin_path, json=data)).status_code == 401
        assert (await client.post("/api/company-requests", json={**data, "email": "invalid"})).status_code == 422
        await client.post("/api/admin/login", json={"pin": "123456"})
        saved = await client.post(admin_path, json=data)
        assert saved.status_code == 200, saved.text
        enquiry = saved.json()
        assert enquiry["reference"] == "BWS-ENQ-001"
        assert enquiry["status"] == "Pending"
        assert enquiry["reference"].startswith("BWS-ENQ-")
        assert enquiry["email"] is None and enquiry["acknowledgement_status"] == "skipped"
        assert enquiry["description"] == data["description"]
        duplicate = await client.post(admin_path, json=data)
        assert duplicate.json() == enquiry
        assert len(business.company_requests.records) == 1


@pytest.mark.asyncio
async def test_shortening_an_existing_enquiry_preserves_its_old_reference_and_advances_the_sequence(business):
    data = {
        "company_name": "Example Showroom", "contact_person": "Test Contact", "mobile": "9876543210",
        "company_location": "Mysuru", "job_role": "Sales", "worker_count": "8",
    }
    legacy_reference = "BWS-ENQ-123456ABCDEF"
    old = {"id": "existing-enquiry", "created_at": "2026-12-23T08:00:00Z", "reference": legacy_reference, **data}
    await business.company_requests.insert_one(old)
    path = "/api/admin/company-requests"
    shorten_path = f"{path}/{old['id']}/short-reference"
    async with session() as client:
        assert (await client.post(shorten_path)).status_code == 401
        await client.post("/api/admin/login", json={"pin": "123456"})
        saved = await client.post(shorten_path)
        assert saved.status_code == 200, saved.text
        assert saved.json()["reference"] == "BWS-ENQ-001"
        assert (await client.post(shorten_path)).json() == saved.json()
        previous = await business.company_requests.find_one({"id": old["id"]})
        assert previous["previous_reference"] == legacy_reference
        assert all(previous[field] == old[field] for field in data)

        # A restored database can contain numbered requests before its counter exists.
        business.settings.records = [row for row in business.settings.records if row["id"] != "company_enquiry_reference_counter"]
        next_entry = await client.post(path, json={**data, "company_name": "Another Showroom"})
        assert next_entry.status_code == 200, next_entry.text
        assert next_entry.json()["reference"] == "BWS-ENQ-002"
        assert (await client.delete(f"{path}/{next_entry.json()['id']}")).status_code == 409
        # Simulate removal from the active collection by the separate recycle-bin workflow.
        await business.company_requests.delete_one({"id": next_entry.json()["id"]})
        third = await client.post(path, json={**data, "company_name": "Third Showroom"})
        assert third.json()["reference"] == "BWS-ENQ-003"


@pytest.mark.asyncio
async def test_multiple_deployments_and_linked_talent_protection(business):
    async with session() as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        a, b = await company(client), await company(client, "Second Factory")
        person = {"full_name": "Example Employee", "mobile": "9876543210", "client_id": a["id"]}
        first = (await client.post("/api/admin/assignments", json=person)).json()
        second = (await client.post("/api/admin/assignments", json={**person, "client_id": b["id"], "worker_id": first["worker_id"]})).json()
        worker_id = first["worker_id"]
        assert (await client.delete(f"/api/admin/talents/{worker_id}")).status_code == 409
        assert (await client.patch(f"/api/admin/workers/{worker_id}", json={"status": "Archived"})).status_code == 409
        await client.patch(f"/api/admin/assignments/{first['id']}", json={"status": "Completed"})
        assert business.workers.records[0]["status"] == "Deployed"
        assert (await client.delete(f"/api/admin/assignments/{second['id']}")).status_code == 409
        await client.patch(f"/api/admin/assignments/{second['id']}", json={"status": "Completed"})
        assert business.workers.records[0]["status"] == "Available"
        assert (await client.patch(f"/api/admin/workers/{worker_id}", json={"status": "Archived"})).status_code == 200
        assert (await client.delete(f"/api/admin/talents/{worker_id}")).status_code == 409
        assert len(business.workers.records) == 1
        business.workers.records[0]["source"] = "Website Application"
        assert (await client.delete(f"/api/admin/workers/{worker_id}")).status_code == 409


@pytest.mark.asyncio
async def test_employee_ids_are_unique_within_company_on_create_and_edit(business):
    async with session() as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        a, b = await company(client), await company(client, "Second Factory")
        data = {"full_name": "First Employee", "client_id": a["id"], "employee_id": "EX-001"}
        assert (await client.post("/api/admin/assignments", json=data)).status_code == 200
        assert (await client.post("/api/admin/assignments", json={**data, "full_name": "Second Employee", "employee_id": " ex-001 "})).status_code == 409
        second = (await client.post("/api/admin/assignments", json={**data, "full_name": "Second Employee", "employee_id": "EX-002"})).json()
        assert (await client.patch(f"/api/admin/assignments/{second['id']}", json={"employee_id": "ex-001"})).status_code == 409
        assert (await client.post("/api/admin/assignments", json={**data, "client_id": b["id"]})).status_code == 200
        assert len(business.workers.records) == len(business.assignments.records) == 3


@pytest.mark.asyncio
async def test_invoice_company_delete_restore_billing_and_financial_history(business):
    async with session() as client:
        assert (await client.delete(f"/api/admin/invoices/companies/{uuid4()}")).status_code == 401
        await client.post("/api/admin/login", json={"pin": "123456"})
        c = await company(client)
        assignment = (await client.post("/api/admin/assignments", json={"client_id": c["id"], "full_name": "Example Employee"})).json()
        update = await client.patch(f"/api/admin/invoices/companies/{c['id']}", json={"name": "Renamed Factory", "address": "Private billing address", "gstin": "29EXAMPLE"})
        assert update.status_code == 200, update.text
        assert (await client.get("/api/admin/clients")).json()[0]["billing_address"] == "Private billing address"
        invoice = (await client.post("/api/admin/invoices", json={**invoice_payload(), "company_id": c["id"], "client_name": "Renamed Factory"})).json()
        before = copy.deepcopy(business.invoices.records)
        assert (await client.delete(f"/api/admin/invoices/companies/{c['id']}")).status_code == 200
        assert (await client.get("/api/admin/invoices/companies")).json() == []
        assert (await client.get("/api/admin/clients")).json() == []
        assert (await client.get("/api/admin/assignments")).json() == []
        assert len(business.assignments.records) == 1
        assert business.workers.records[0]["status"] == "Available"
        assert (await client.get(f"/api/admin/invoices/{invoice['id']}")).json()["id"] == invoice["id"]
        assert (await client.get("/api/admin/clients?archived=true")).json()[0]["id"] == c["id"]
        assert (await client.post(f"/api/admin/clients/{c['id']}/restore")).status_code == 200
        assert (await client.get("/api/admin/assignments")).json()[0]["id"] == assignment["id"]
        assert business.workers.records[0]["status"] == "Deployed"
        assert business.invoices.records == before


@pytest.mark.asyncio
async def test_legacy_reconciliation_matches_name_and_phone_and_is_repeatable(business):
    business.clients.records = [{"id": "factory", "name": "Example Factory"}]
    existing = Worker(full_name="Example Employee", mobile="9876543210", current_location="Mysore", skill_category="Skilled").model_dump()
    business.workers.records = [existing]
    business.assignments.records = [
        {"id": "legacy1", "client_id": "factory", "full_name": "Example Employee", "mobile": "+91 98765 43210", "status": "Active"},
        {"id": "legacy2", "client_id": "factory", "full_name": "Another Employee", "mobile": "9876543210", "status": "Completed"},
    ]
    first = await reconcile_workforce(business)
    second = await reconcile_workforce(business)
    assert first == {"linked": 2, "created": 1} and second == {"linked": 0, "created": 0}
    assert len(business.workers.records) == 2
    assert business.assignments.records[0]["worker_id"] == existing["id"]
    assert business.assignments.records[1]["worker_id"] != existing["id"]
    assert business.workers.records[0]["current_location"] == "Mysore"


@pytest.mark.asyncio
async def test_employer_request_receipt_retry_and_payload_conflict(business, monkeypatch):
    emails = []
    monkeypatch.setattr(notify, "email_configured", lambda: True)

    async def email_settings():
        return {"sender": "Brothers Workforce Solutions <enquiries@example.com>", "recipients": ["staff@example.com"]}

    async def send_email(subject, html, sender, recipients):
        assert len(business.company_requests.records) == 1
        emails.append((subject, html, sender, recipients))
        return "message-id"

    monkeypatch.setattr(settings, "get_email_settings", email_settings)
    monkeypatch.setattr(notify, "send_email", send_email)
    async with session() as client:
        data = {"request_id": str(uuid4()), "company_name": "Example Factory", "contact_person": "Example & Contact", "mobile": "9876543210", "email": "contact@example.com", "company_location": "Mysore", "job_role": "Assembler", "worker_count": "5"}
        first = await client.post("/api/company-requests", json=data)
        assert first.status_code == 200, first.text
        assert first.json()["reference"].startswith("BWS-ENQ-")
        assert (await client.post("/api/company-requests", json=data)).json() == first.json()
        assert (await client.post("/api/company-requests", json={**data, "worker_count": "6"})).status_code == 409
        assert len(business.company_requests.records) == 1
        assert business.company_requests.records[0]["acknowledgement_status"] == "sent"
        assert "acknowledgement_status" not in first.json()
    assert len(emails) == 1
    subject, html, sender, recipients = emails[0]
    assert subject == "We received your workforce enquiry | Brothers Workforce Solutions"
    assert recipients == ["contact@example.com"] and sender == "Brothers Workforce Solutions <enquiries@example.com>"
    assert "Example &amp; Contact" in html and "would be happy to work with you" in html
    assert first.json()["reference"] in html


@pytest.mark.asyncio
async def test_staff_roles_and_revocation(business):
    async with session() as owner, session() as operator, session() as viewer:
        await owner.post("/api/admin/login", json={"pin": "123456"})
        op = (await owner.post("/api/admin/team", json={"name": "Example Operator", "username": "example.operator", "pin": "12345678", "role": "operator"})).json()
        view = await owner.post("/api/admin/team", json={"name": "Example Viewer", "username": "example.viewer", "pin": "12345678", "role": "viewer"})
        assert view.status_code == 200
        assert "pin" not in op and "pin_hash" not in op
        assert (await operator.post("/api/admin/login", json={"username": op["username"], "pin": "12345678"})).status_code == 200
        assert (await viewer.post("/api/admin/login", json={"username": "example.viewer", "pin": "12345678"})).status_code == 200
        assert (await operator.get("/api/admin/me")).json()["name"] == "Example Operator"
        for client in (operator, viewer):
            assert (await client.get("/api/admin/backups/download")).status_code == 403
            assert (await client.get("/api/admin/team")).status_code == 403
            assert (await client.post("/api/admin/security/pin", json={"new_pin": "87654321"})).status_code == 403
        assert (await operator.post("/api/admin/clients", json={"name": "Operator Factory", "visible": False})).status_code == 200
        assert (await viewer.get("/api/admin/clients")).status_code == 200
        assert (await viewer.post("/api/admin/clients", json={"name": "Viewer Factory"})).status_code == 403
        await owner.patch(f"/api/admin/team/{op['id']}", json={"disabled": True})
        assert (await operator.get("/api/admin/me")).status_code == 401
        assert (await operator.post("/api/admin/login", json={"username": op["username"], "pin": "12345678"})).status_code == 401


@pytest.mark.asyncio
async def test_backup_preview_additive_restore_and_no_credentials(business):
    async with session() as client:
        assert (await client.get("/api/admin/backups/download")).status_code == 401
        await client.post("/api/admin/login", json={"pin": "123456"})
        c = await company(client)
        person = (await client.post("/api/admin/assignments", json={"client_id": c["id"], "full_name": "Example Employee"})).json()
        bill = await client.post("/api/admin/invoices", json={**invoice_payload(), "company_id": c["id"]})
        assert bill.status_code == 200
        before = copy.deepcopy(business.invoices.records)
        response = await client.get("/api/admin/backups/download")
        assert response.status_code == 200, response.text[:300] if response.status_code != 200 else ""
        with ZipFile(io.BytesIO(response.content)) as archive:
            assert b"pin_hash" not in archive.read("settings.json")
            assert b"token_hash" not in b"".join(archive.read(n) for n in archive.namelist())
        await business.workers.delete_one({"id": person["worker_id"]})
        files = {"file": ("backup.zip", response.content, "application/zip")}
        preview = await client.post("/api/admin/backups/inspect", files=files)
        assert preview.status_code == 200, preview.text
        assert preview.json()["counts"]["workers"]["new"] == 1
        assert (await client.post("/api/admin/backups/restore", files=files, data={"sha256": "incorrect"})).status_code == 409
        restored = await client.post("/api/admin/backups/restore", files=files, data={"sha256": preview.json()["sha256"]})
        assert restored.status_code == 200, restored.text
        assert restored.json()["added"] == 1
        assert len(business.workers.records) == 1
        assert business.invoices.records == before
        repeated = await client.post("/api/admin/backups/restore", files=files, data={"sha256": preview.json()["sha256"]})
        assert repeated.status_code == 200 and repeated.json()["added"] == 0
        assert (await client.post("/api/admin/backups/inspect", files={"file": ("bad.zip", b"not a backup")})).status_code == 422


@pytest.mark.asyncio
async def test_public_company_cards_exclude_billing_information(business):
    async with session() as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        await client.post("/api/admin/clients", json={"name": "Approved Public Client", "billing_address": "Private billing desk", "gstin": "29PRIVATE", "visible": True})
        row = (await client.get("/api/clients")).json()[0]
        assert "billing_address" not in row and "gstin" not in row


@pytest.mark.asyncio
async def test_invoice_only_legacy_companies_join_the_shared_directory(business):
    company_id = str(uuid4())
    business.invoice_companies.records = [{"id": company_id, "name": "Legacy Factory", "address": "Billing office", "gstin": "29EXAMPLE"}]
    await reconcile_companies(business)
    await reconcile_companies(business)
    assert len(business.clients.records) == 1
    assert business.clients.records[0]["id"] == company_id
    assert business.clients.records[0]["visible"] is False
    async with session() as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        assert (await client.get("/api/admin/clients")).json()[0]["gstin"] == "29EXAMPLE"
        assert (await client.get("/api/admin/payroll/companies")).json()[0]["id"] == company_id


@pytest.mark.asyncio
async def test_response_target_requires_owner_and_is_public_only_after_setting(business):
    async with session() as client:
        assert (await client.get("/api/service-info")).json() == {"enquiry_response_target": ""}
        assert (await client.put("/api/admin/service-info", json={"enquiry_response_target": "Example agreed timeframe"})).status_code == 401
        await client.post("/api/admin/login", json={"pin": "123456"})
        response = await client.put("/api/admin/service-info", json={"enquiry_response_target": "Example agreed timeframe"})
        assert response.status_code == 200, response.text
        assert (await client.get("/api/service-info")).json()["enquiry_response_target"] == "Example agreed timeframe"


@pytest.mark.asyncio
async def test_public_phone_only_enquiry(business):
    data = {"company_name": "Factory", "contact_person": "Manager", "mobile": "9876543210",
            "company_location": "Mysore", "job_role": "Assembler", "worker_count": "5"}
    async with session() as client:
        assert (await client.post("/api/company-requests", json={**data, "email": "invalid"})).status_code == 422
        response = await client.post("/api/company-requests", json=data)
        assert response.status_code == 200
        assert response.json()["reference"]
        assert business.company_requests.records[0]["acknowledgement_status"] == "skipped"


@pytest.mark.asyncio
async def test_owner_directory_separates_same_name_workers(business):
    business.workers.records = [{"id": w, "full_name": "Person", "mobile": "private"} for w in ("a", "b")]
    business.assignments.records = [{"id": w, "worker_id": w, "client_id": "c", "company_name": "Factory",
                                     "employee_id": "person-" + w} for w in ("a", "b")]
    business.documents.records = [{"worker_id": "b", "title": "Confidential"}]
    business.payroll.records = [{"company_id": "c", "month": "2026-11", "lines": [
        {"assignment_id": "a", "payable": "500"}, {"assignment_id": "b", "payable": "12345"}],
        "salary_payments": [{"assignment_id": "a", "amount": "25", "kind": "Advance"}]}]
    business.attendance.records = [{"company_id": "c", "attendance_date": "2026-11-02", "status": "Approved",
                                    "rows": [{"assignment_id": "a", "status": "Present"}, {"assignment_id": "b", "status": "Absent"}]}]
    path = "/api/admin/operations/directory/"
    async with session() as client:
        url = path + "assignment/a?month=2026-11"
        assert (await client.get(url)).status_code == 401
        await client.post("/api/admin/login", json={"pin": "123456"})
        result = await client.get(url)
        assert result.status_code == 200, result.text
        assert "475.00" in result.text and "Present" in result.text
        for hidden in ("private", "12345", "Confidential", "Absent", "person-b"):
            assert hidden not in result.text
        hits = await client.post(path + "search", json={"query": "Person"})
        assert hits.status_code == 200 and len(hits.json()) >= 2 and "private" not in hits.text


@pytest.mark.asyncio
async def test_month_summary_preserves_opening_receipts_and_ignores_voids(business):
    cycle = {"company_id": "acme", "month": "2026-11"}
    business.clients.records = [{"id": "acme"}]
    business.attendance.records = [{"id": "s", "company_id": "acme", "revision": 2,
                                    "status": "Approved", "attendance_date": "2026-11-01"}]
    business.payroll.records = [{**cycle, "totals": {"payable": "600"}, "attendance_refs": {"s": 1},
                                 "salary_payments": [{"amount": "100"}, {"amount": "500", "voided_at": "yesterday"}]}]
    business.invoices.records = [{"invoice_number": "X", "company_id": "acme", "service_month": "2026-11",
                                  "totals": {"total": "800"}, "opening_paid_amount": "250",
                                  "payments": [{"amount": "100"}, {"amount": "20", "voided_at": "yesterday"}]}]
    async with session() as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        response = await client.get("/api/admin/operations/month-summary", params=cycle)
        assert response.status_code == 200
        result = response.json()
        assert result["outstanding"] == "450.00" and result["salary_due"] == "500.00"
        assert result["approved"] == 1 and "earlier attendance revision" in str(result["checks"])
        assert business.attendance_periods.records == []


@pytest.mark.asyncio
async def test_recovery_verifier_detects_different_content_and_missing_files(business):
    from scripts.verify_recovery import check_manifest, compare
    data = {key: [] for key in backups.COLLECTIONS}
    data["workers"] = [{"id": "a", "resume_filename": "a.pdf"}]
    manifest = {"counts": {key: len(rows) for key, rows in data.items()}}
    with pytest.raises(ValueError):
        check_manifest(manifest, data)
    data["resume_files"] = [{"worker_id": "a", "data": b"expected"}]
    manifest["counts"]["resume_files"] = 1
    check_manifest(manifest, data)
    for key, rows in data.items():
        business[key].records = copy.deepcopy(rows)
    assert await compare(business, data) == []
    business.resume_files.records[0]["data"] = b"different"
    assert await compare(business, data) == ["resume_files"]


@pytest.mark.asyncio
async def test_staff_cannot_read_owner_directory_or_cycle(business):
    async with session() as owner, session() as staff:
        await owner.post("/api/admin/login", json={"pin": "123456"})
        response = await owner.post("/api/admin/team", json={
            "name": "Test Operator", "username": "test.operator", "pin": "12345678", "role": "operator"})
        assert response.status_code == 200
        assert (await staff.post("/api/admin/login", json={"username": "test.operator", "pin": "12345678"})).status_code == 200
        prefix = "/api/admin/operations/"
        assert (await staff.post(prefix + "directory/search", json={"query": "Factory"})).status_code == 403
        assert (await staff.get(prefix + "directory/company/acme?month=2026-11")).status_code == 403
        assert (await staff.get(prefix + "month-summary?company_id=acme&month=2026-11")).status_code == 403


@pytest.mark.asyncio
async def test_directory_paging_reaches_same_name_matches_without_repetition(business):
    business.workers.records = [{"id": f"w{i:02}", "full_name": "Common Name"} for i in reversed(range(25))]
    path = "/api/admin/operations/directory/search"
    async with session() as client:
        await client.post("/api/admin/login", json={"pin": "123456"})
        query = {"query": "Common Name"}
        legacy = (await client.post(path, json=query)).json()
        assert len(legacy) == 12
        ids = []
        for page in (1, 2, 3):
            data = (await client.post(path, params={"page": page}, json=query)).json()
            assert data["more"] == (page < 3)
            if page == 1:
                assert data["items"] == legacy
            ids.extend(row["id"] for row in data["items"])
        assert ids == [f"w{i:02}" for i in range(25)]
        assert (await client.post(path + "?page=0", json=query)).status_code == 422


@pytest.mark.asyncio
async def test_month_does_not_offset_other_invoices_or_people(business):
    from lib.directory import month_summary
    from lib.ledger import salary_position
    business.clients.records = [{"id": "c"}]
    business.invoices.records = [
        {"company_id": "c", "invoice_number": f"INV-{i}", "service_month": "2026-11",
         "totals": {"total": "100.00"}, "opening_paid_amount": paid}
        for i, paid in enumerate(["140.25", "25.00"])
    ]
    business.payroll.records = [{
        "company_id": "c", "month": "2026-11", "totals": {"payable": "200"},
        "lines": [{"assignment_id": key, "payable": "100"} for key in ("a", "b")],
        "salary_payments": [{"assignment_id": "a", "amount": "125.55"},
                            {"assignment_id": "b", "amount": "20", "kind": "Advance"},
                            {"assignment_id": "b", "amount": "50", "voided_at": "yesterday"},
                            {"assignment_id": "old", "amount": "12"}]}]
    before = copy.deepcopy(business.payroll.records)
    data = await month_summary(business, "c", "2026-11")
    assert data["client_credit"] == "40.25" and data["outstanding"] == "75.00"
    assert data["salary_due"] == "80.00" and data["salary_excess"] == "25.55"
    assert data["salary_unallocated"] == "12.00"
    assert business.payroll.records == before
    assert salary_position([{"totals": {"payable": "90"}, "salary_payments": [{"amount": "15"}]}])["salary_due"] == "75.00"


@pytest.mark.asyncio
async def test_legacy_logo_backup_and_recovery_check(business, tmp_path, monkeypatch):
    from scripts.verify_recovery import check_manifest

    monkeypatch.setattr(clients, "LOGO_DIR", tmp_path)
    business.clients.records = [{"id": "a", "name": "Example", "logo_filename": "logo.png"}]

    async def archive():
        output = io.BytesIO()
        await backups.write_backup(output, validate=True)
        return backups.read_archive(output.getvalue())

    manifest, data = await archive()
    assert manifest["missing_logo_count"] == 1
    with pytest.raises(ValueError, match="Client logo missing"):
        check_manifest(manifest, data)
    path = tmp_path / "a__logo.png"
    path.write_bytes(b"legacy")
    manifest, data = await archive()
    check_manifest(manifest, data)
    assert data["client_logos"] == [{"client_id": "a", "content_type": "image/png", "data": b"legacy"}]
    business.client_logos.records = [{"client_id": "a", "content_type": "image/png", "data": b"current"}]
    assert (await archive())[1]["client_logos"] == business.client_logos.records
    link = tmp_path / "a__link.png"
    link.symlink_to(path)
    assert backups.legacy_logo({"id": "a", "logo_filename": "link.png"}) is None


@pytest.mark.asyncio
async def test_partial_backup_warnings_survive_incomplete_manifest(business, monkeypatch, tmp_path, caplog):
    from lib import automatic_backups as auto
    from fastapi import UploadFile

    monkeypatch.setattr(clients, "LOGO_DIR", tmp_path)
    business.clients.records = [{"id": "a", "name": "Example", "logo_filename": "absent.png"}]
    response = await backups.download_backup()
    assert response.headers["X-BWS-Missing-Logos"] == "1"
    await response.background()
    monkeypatch.setattr(auto, "configured", lambda: True)
    monkeypatch.setattr(auto, "object_exists", lambda name: False)
    monkeypatch.setattr(auto, "backup_key", lambda: None)
    saved = []
    monkeypatch.setattr(auto, "save_object", lambda name, source, key: saved.append(source.read()))
    result = await auto.run_backup()
    assert result["missing_logos"] == 1
    assert "stored with missing attachments" in caplog.text
    preview = await backups.inspect_backup(UploadFile(file=io.BytesIO(saved[0])))
    assert preview["missing_logos"] == 1
    _, data = backups.read_archive(saved[0])
    data["workers"] = [{"id": "w", "resume_filename": "cv.pdf"}]
    data["resume_files"] = [{"worker_id": "w", "data": b""}]
    data["documents"] = [{"filename": "file.pdf"}, {"filename": "ok.pdf", "file_data": b"ok"}]
    assert backups.attachment_gaps(data) == {
        "missing_logos": 1, "missing_resumes": 1, "missing_documents": 1,
    }


@pytest.mark.asyncio
async def test_bundled_logos_served_and_backed_up(business, tmp_path, monkeypatch):
    from lib.client_assets import ASSETS, supplements
    from scripts.verify_recovery import check_manifest

    monkeypatch.setattr(clients, "LOGO_DIR", tmp_path)
    business.clients.records = [dict(id=str(i), name=name, logo_filename="old.png")
                                for i, name in enumerate(ASSETS)]
    expected = list(supplements(dict(clients=business.clients.records, client_logos=[])))
    for row in expected:
        response = await clients.get_logo(row["client_id"])
        assert response.body == row["data"]
        assert response.media_type == row["content_type"]
    output = io.BytesIO()
    await backups.write_backup(output, validate=True)
    manifest, data = backups.read_archive(output.getvalue())
    check_manifest(manifest, data)
    assert data["client_logos"] == expected
    assert not business.client_logos.records


@pytest.mark.asyncio
async def test_logo_repair_skips_new_or_removed_files(business):
    from lib.client_assets import preserve_logos
    business.clients.records = [
        dict(id="other", name="SSB Technologies", logo_filename="other.png"),
        dict(id="removed", name="Dhatu Organics & Naturals"),
    ]
    assert await preserve_logos(business) == 0
    assert not business.client_logos.records
