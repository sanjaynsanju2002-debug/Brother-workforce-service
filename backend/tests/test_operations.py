"""Isolated integration coverage for attendance, financial ledgers and operations."""
import asyncio
import copy
import csv
import io
import json
import os
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4
from zipfile import ZipFile, ZIP_DEFLATED

import httpx
import pytest
from bson import json_util
from openpyxl import load_workbook
from pypdf import PdfReader
from pymongo.errors import DuplicateKeyError

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "bws_operations_test")

from lib import attendance_report_email, auth, daily_attendance
from lib.ledger import today
from lib.resume_validation import DOCX_MEDIA_TYPE
from routers import admin, assignments, backups, banking, balance_sheet, capital, clients, employee_attendance, expenses, finance, invoices, operations, payments, payroll, public, team
from server import app
from tests.test_invoices import payload as invoice_payload
from tests.test_site_improvements import BusinessCollection, Database as BaseDatabase


class Cursor:
    def __init__(self, rows): self.rows = rows
    def sort(self, field, direction=1):
        for name, order in reversed(field if isinstance(field, list) else [(field, direction)]):
            self.rows.sort(key=lambda r: (r.get(name) is not None, str(r.get(name, ""))), reverse=order < 0)
        return self
    def skip(self, n): self.rows = self.rows[n:]; return self
    def limit(self, n): self.rows = self.rows[:n]; return self
    async def to_list(self, n): return copy.deepcopy(self.rows if n is None else self.rows[:n])
    def __aiter__(self): self.iterator = iter(self.rows); return self
    async def __anext__(self):
        try: return copy.deepcopy(next(self.iterator))
        except StopIteration: raise StopAsyncIteration


class Collection(BusinessCollection):
    @classmethod
    def matches(cls, row, query):
        for field, expected in query.items():
            if field == "$or":
                if not any(cls.matches(row, q) for q in expected): return False
                continue
            if field == "$and":
                if not all(cls.matches(row, q) for q in expected): return False
                continue
            v = row.get(field)
            if not isinstance(expected, dict):
                # MongoDB scalar equality also matches a member of an array.
                if isinstance(v, list) and not isinstance(expected, list) and expected in v:
                    continue
                if v != expected: return False
                continue
            for op, target in expected.items():
                if op == "$ne" and v == target: return False
                if op == "$in" and v not in target: return False
                if op == "$exists" and (field in row) != target: return False
                if op == "$gte" and (v is None or v < target): return False
                if op == "$gt" and (v is None or v <= target): return False
                if op == "$lte" and (v is None or v > target): return False
                if op == "$lt" and (v is None or v >= target): return False
                if op == "$regex" and not re.search(target, str(v or ""), re.I if expected.get("$options") == "i" else 0): return False
        return True

    @staticmethod
    def project(row, projection):
        r = copy.deepcopy(row)
        if not projection: return r
        includes = {k for k, v in projection.items() if v and k != "_id"}
        if includes: return {k: v for k, v in r.items() if k in includes or k == "_id" and projection.get("_id", 1)}
        return {k: v for k, v in r.items() if projection.get(k, 1)}
    def find(self, query=None, projection=None, *, batch_size=0): return Cursor([self.project(r, projection) for r in self.records if self.matches(r, query or {})])
    async def find_one(self, query, projection=None): return next((self.project(r, projection) for r in self.records if self.matches(r, query)), None)
    async def update_one(self, query, changes, upsert=False):
        row = next((r for r in self.records if self.matches(r, query)), None)
        if row is None:
            if not upsert: return SimpleNamespace(matched_count=0)
            row = {k: v for k, v in query.items() if not isinstance(v, dict)}; self.records.append(row)
        row.update(copy.deepcopy(changes.get("$set", {})))
        for k in changes.get("$unset", {}): row.pop(k, None)
        for k, v in changes.get("$inc", {}).items(): row[k] = row.get(k, 0) + v
        return SimpleNamespace(matched_count=1)
    async def find_one_and_update(self, query, changes, projection=None, **kwargs):
        row = next((r for r in self.records if self.matches(r, query)), None)
        if row is None: return None
        await self.update_one(query, changes)
        return self.project(row, projection)
    def aggregate(self, stages):
        rows = self.records
        for stage in stages:
            if "$match" in stage: rows = [r for r in rows if self.matches(r, stage["$match"])]
            if "$group" in stage:
                if not rows: return Cursor([])
                group = {"_id": None}
                for field, expression in stage["$group"].items():
                    if field == "_id": continue
                    source = expression["$sum"]
                    group[field] = sum(r.get(source[1:], 0) if isinstance(source, str) else source for r in rows)
                rows = [group]
        return Cursor(copy.deepcopy(rows))


@pytest.fixture
def store(monkeypatch):
    db = BaseDatabase()
    for name in set(backups.COLLECTIONS) | {"admin_sessions", "admin_users", "admin_login_attempts", "employee_attendance_sessions", "employee_login_attempts", "attendance_report_deliveries", "attendance_shift_configs", "attendance_shift_overrides", "attendance_reminder_devices", "attendance_manual_reminders", "attendance_periods", "attendance_requests", "attendance_notification_history"}:
        initial = copy.deepcopy(getattr(db, name).records) if hasattr(db, name) else []
        setattr(db, name, Collection()); getattr(db, name).records = initial
    db.jobs.records = []; db.company_requests.records = []
    for module in (attendance_report_email, auth, daily_attendance, admin, assignments, backups, banking, balance_sheet, capital, clients, employee_attendance, expenses, finance, invoices, operations, payments, payroll, public, team): monkeypatch.setattr(module, "db", db)
    return db


def session(): return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test.invalid")
async def login(c): assert (await c.post("/api/admin/login", json={"pin": "123456"})).status_code == 200
async def company(c, name="QA Factory"):
    r = await c.post("/api/admin/clients", json={"name": name, "visible": False}); assert r.status_code == 200, r.text; return r.json()
async def person(c, company_id, name="QA Employee", **extra):
    r = await c.post("/api/admin/assignments", json={"client_id": company_id, "full_name": name, "role": "Assembler", "salary": "500", "salary_basis": "Daily", **extra}); assert r.status_code == 200, r.text; return r.json()
async def bill(c, company_id, **extra):
    r = await c.post("/api/admin/invoices", json={**invoice_payload(), **extra, "company_id": company_id, "client_name": "QA Factory", "service_month": today()[:7]}); assert r.status_code == 200, r.text; return r.json()
async def payrun(c, company_id, people, **extra):
    body = {"company_id": company_id, "month": today()[:7], "lines": [{"assignment_id": p["id"], "worked_days": "2", "daily_rate": "500", "esi_percentage": "0", "pf_percentage": "0"} for p in people], **extra}
    r = await c.post("/api/admin/payroll", json=body); assert r.status_code == 200, r.text; return r.json(), body

def payment(revision, amount="100", **extra): return {"request_id": str(uuid4()), "revision": revision, "amount": amount, "payment_date": today(), "method": "UPI", "reference": "QA-REF", **extra}


@pytest.mark.asyncio
async def test_attendance_review_import_overtime_and_stale_approval(store):
    async with session() as c:
        await login(c); co = await company(c); a = await person(c, co["id"]); b = await person(c, co["id"], "QA Second")
        route = "/api/admin/operations"
        draft = (await c.get(f"{route}/attendance", params={"company_id": co["id"], "attendance_date": today()})).json()
        assert draft["sheet"] is None and len(draft["employees"]) == 2
        data = {"company_id": co["id"], "attendance_date": today(), "rows": [{"assignment_id": p["id"]} for p in (a, b)]}
        s = (await c.put(f"{route}/attendance", json=data)).json()
        assert (await c.post(f"{route}/attendance/{s['id']}/approve", json={"revision": 1})).status_code == 422
        data.update(revision=1, rows=[{"assignment_id": a["id"], "status": "Half-day", "overtime_hours": "2.5"}, {"assignment_id": b["id"], "status": "Absent"}])
        changed = await c.put(f"{route}/attendance", json=data); assert changed.status_code == 200, changed.text
        assert (await c.put(f"{route}/attendance", json=data)).status_code == 409
        s = (await c.post(f"{route}/attendance/{s['id']}/approve", json={"revision": 2})).json()
        assert s["approved_by"] == "Owner" and s["status"] == "Approved"
        assert (await c.put(f"{route}/attendance", json={**data, "revision": 3})).status_code == 409
        summary = (await c.get(f"{route}/attendance-summary", params={"company_id": co["id"], "month": today()[:7]})).json()
        assert summary["approved_days"] == 1 and summary["lines"][0]["worked_days"] == "0.50"
        saved, body = await payrun(c, co["id"], [a], attendance_refs={s["id"]: 3}, lines=[{"assignment_id": a["id"], "worked_days": "0.5", "daily_rate": "500", "overtime_hours": "2.5", "overtime_rate": "100", "esi_percentage": "0.75", "pf_percentage": "12"}])
        assert saved["totals"]["gross_wages"] == "500.00" and saved["totals"]["payable"] == "436.25"
        assert (await c.post(f"{route}/attendance/{s['id']}/reopen", json={"revision": 3})).status_code == 200
        assert (await c.post("/api/admin/payroll", json={**body, "revision": 1, "created_at": saved["created_at"]})).status_code == 409
        assert (await c.get(f"/api/admin/payroll/{saved['id']}")).json()["totals"] == saved["totals"]
        pdf = await c.get(f"/api/admin/payroll/{saved['id']}/download/pdf"); assert pdf.content.startswith(b"%PDF-")
        assert "OT: 2.5 h" in " ".join(p.extract_text() for p in PdfReader(io.BytesIO(pdf.content)).pages)


@pytest.mark.asyncio
async def test_attendance_shifts_paid_statuses_and_monthly_register(store):
    async with session() as c:
        await login(c); co = await company(c)
        morning = await person(c, co["id"], "Morning Worker", employee_id="M-1", shift="Morning")
        night = await person(c, co["id"], "Night Worker", employee_id="N-1", shift="Night")
        route = "/api/admin/operations"
        draft = (await c.get(f"{route}/attendance", params={"company_id": co["id"], "attendance_date": "2026-01-26"})).json()
        assert {row["id"]: row["shift"] for row in draft["employees"]} == {morning["id"]: "Morning", night["id"]: "Night"}
        payload = {
            "company_id": co["id"], "attendance_date": "2026-01-26",
            "rows": [
                {"assignment_id": morning["id"], "shift": "Morning", "status": "Holiday"},
                {"assignment_id": night["id"], "shift": "Night", "status": "Paid leave"},
            ],
            "notes": "Republic Day",
        }
        saved = (await c.put(f"{route}/attendance", json=payload)).json()
        approved = await c.post(f"{route}/attendance/{saved['id']}/approve", json={"revision": 1})
        assert approved.status_code == 200, approved.text
        summary = (await c.get(f"{route}/attendance-summary", params={"company_id": co["id"], "month": "2026-01"})).json()
        assert {row["full_name"]: row["worked_days"] for row in summary["lines"]} == {"Morning Worker": "1.00", "Night Worker": "1.00"}
        assert summary["status_counts"] == {"Holiday": 1, "Paid leave": 1}
        register = (await c.get(f"{route}/attendance-register", params={"company_id": co["id"], "month": "2026-01"})).json()
        assert register["company_name"] == "QA Factory" and len(register["sheets"]) == 1
        rows = {row["full_name"]: row for row in register["sheets"][0]["rows"]}
        assert rows["Morning Worker"]["employee_id"] == "M-1" and rows["Morning Worker"]["shift"] == "Morning"
        pdf = await c.get(f"{route}/attendance-register/download/pdf", params={"company_id": co["id"], "month": "2026-01"})
        excel = await c.get(f"{route}/attendance-register/download/xlsx", params={"company_id": co["id"], "month": "2026-01"})
        assert pdf.content.startswith(b"%PDF-") and excel.content.startswith(b"PK")
        assert "BWS-Attendance-QA-Factory-2026-01" in pdf.headers["content-disposition"]

        weekly = await c.get(f"{route}/attendance-weekly-report", params={"company_id": co["id"], "week_start": "2026-01-26"})
        assert weekly.status_code == 200, weekly.text
        report = weekly.json()
        assert report["week_end"] == "2026-02-01" and report["approved_days"] == 1 and report["draft_days"] == 0
        assert report["totals"] == {"employees": 2, "payable_days": "2.00", "overtime_hours": "0.00"}
        assert report["status_counts"] == {"Holiday": 1, "Paid leave": 1}
        weekly_rows = {row["full_name"]: row for row in report["employees"]}
        assert weekly_rows["Morning Worker"]["days"][0]["status"] == "Holiday"
        assert weekly_rows["Night Worker"]["days"][0]["shift"] == "Night"

        downloads = {}
        for format in ("csv", "xlsx", "pdf"):
            response = await c.get(f"{route}/attendance-weekly-report/download/{format}", params={"company_id": co["id"], "week_start": "2026-01-26"})
            assert response.status_code == 200, response.text
            assert f"BWS-Weekly-Attendance-QA-Factory-2026-01-26-to-2026-02-01.{format}" in response.headers["content-disposition"]
            downloads[format] = response.content
        csv_rows = list(csv.DictReader(io.StringIO(downloads["csv"].decode("utf-8-sig"))))
        assert {row["Employee Name"] for row in csv_rows} == {"Morning Worker", "Night Worker"}
        assert load_workbook(io.BytesIO(downloads["xlsx"]), read_only=True)["Weekly Report"]["A5"].value == "WEEKLY ATTENDANCE REPORT"
        weekly_pdf = " ".join(page.extract_text() for page in PdfReader(io.BytesIO(downloads["pdf"])).pages)
        assert "WEEKLY ATTENDANCE REPORT" in weekly_pdf and "QA Factory" in weekly_pdf
        assert (await c.get(f"{route}/attendance-weekly-report", params={"company_id": co["id"], "week_start": "2026-01-27"})).status_code == 422
        assert (await c.get(f"{route}/attendance-weekly-report/download/docx", params={"company_id": co["id"], "week_start": "2026-01-26"})).status_code == 404


@pytest.mark.asyncio
async def test_daily_attendance_report_times_shifts_downloads_and_safe_email(store):
    async with session() as c:
        await login(c); co = await company(c)
        night = await person(c, co["id"], "Night Worker", employee_id="N-1", shift="Night")
        morning = await person(c, co["id"], "Morning Worker", employee_id="M-1", shift="Morning")
        route = "/api/admin/operations"
        saved = await c.put(f"{route}/attendance", json={
            "company_id": co["id"], "attendance_date": "2026-01-26",
            "rows": [
                {"assignment_id": night["id"], "shift": "Night", "status": "Present"},
                {"assignment_id": morning["id"], "shift": "Morning", "status": "Absent"},
            ],
        })
        assert saved.status_code == 200, saved.text
        sheet = store.attendance.records[0]
        night_row = next(row for row in sheet["rows"] if row["assignment_id"] == night["id"])
        night_row.update({
            "check_in_at": "2026-01-26T16:30:00+00:00",
            "check_out_at": "2026-01-27T01:00:00+00:00",
            "employee_approved_at": "2026-01-27T01:00:00+00:00",
            "attendance_source": "Employee self-service",
        })

        response = await c.get(f"{route}/attendance-daily-report", params={"company_id": co["id"], "report_date": "2026-01-26"})
        assert response.status_code == 200, response.text
        report = response.json()
        assert report["totals"] == {"employees": 2, "worked": 1, "completed": 1, "missing_check_out": 0, "payroll_ready": 0, "worked_hours": "8.50"}
        rows = {row["full_name"]: row for row in report["rows"]}
        assert rows["Night Worker"]["check_in_time"] == "10:00 PM"
        assert rows["Night Worker"]["check_out_time"] == "06:30 AM"
        assert rows["Night Worker"]["record_state"] == "Completed"
        assert next(item for item in report["shifts"] if item["shift"] == "Night")["worked"] == 1
        assert report["email_delivery"]["status"] == "scheduled"

        downloads = {}
        for format in ("csv", "xlsx", "pdf"):
            downloaded = await c.get(f"{route}/attendance-daily-report/download/{format}", params={"company_id": co["id"], "report_date": "2026-01-26"})
            assert downloaded.status_code == 200, downloaded.text
            assert f"BWS-Daily-Attendance-QA-Factory-2026-01-26.{format}" in downloaded.headers["content-disposition"]
            downloads[format] = downloaded.content
        csv_rows = list(csv.DictReader(io.StringIO(downloads["csv"].decode("utf-8-sig"))))
        assert {row["Employee Name"] for row in csv_rows} == {"Morning Worker", "Night Worker"}
        assert next(row for row in csv_rows if row["Employee Name"] == "Night Worker")["Worked Hours"] == "8.50"
        assert load_workbook(io.BytesIO(downloads["xlsx"]), read_only=True)["Daily Report"]["A5"].value == "DAILY ATTENDANCE REPORT"
        pdf_text = " ".join(page.extract_text() for page in PdfReader(io.BytesIO(downloads["pdf"])).pages)
        assert "DAILY ATTENDANCE REPORT" in pdf_text and "Night Worker" in pdf_text
        assert (await c.get(f"{route}/attendance-daily-report/download/docx", params={"company_id": co["id"], "report_date": "2026-01-26"})).status_code == 404

        report["rows"][0]["full_name"] = "<b>Unsafe Employee</b>"
        html = attendance_report_email.daily_report_email_html(report)
        assert "&lt;b&gt;Unsafe Employee&lt;/b&gt;" in html and "<b>Unsafe Employee</b>" not in html


@pytest.mark.asyncio
async def test_daily_report_email_is_separate_per_company_and_idempotent(store, monkeypatch):
    async with session() as c:
        await login(c)
        first = await company(c, "First Factory")
        second = await company(c, "Second Factory")
        await person(c, first["id"], "First Employee", employee_id="F-1")
        await person(c, second["id"], "Second Employee", employee_id="S-1")

    sent = []

    async def settings():
        return {"sender": "reports@example.com", "recipients": ["owner@example.com"]}

    async def send(subject, html, sender, recipients):
        sent.append({"subject": subject, "html": html, "sender": sender, "recipients": recipients})
        return f"email-{len(sent)}"

    monkeypatch.setattr(attendance_report_email, "email_configured", lambda: True)
    monkeypatch.setattr(attendance_report_email, "get_email_settings", settings)
    monkeypatch.setattr(attendance_report_email, "send_email", send)
    now = datetime(2026, 1, 27, 3, 0, tzinfo=timezone.utc)
    first_run = await attendance_report_email.send_previous_day_attendance_reports(now)
    second_run = await attendance_report_email.send_previous_day_attendance_reports(now)
    assert first_run == {"report_date": "2026-01-26", "sent": 2, "skipped": 0, "failed": 0}
    assert second_run == {"report_date": "2026-01-26", "sent": 0, "skipped": 2, "failed": 0}
    assert len(sent) == 2
    assert {item["subject"] for item in sent} == {
        "Attendance Report — First Factory — 26 Jan 2026",
        "Attendance Report — Second Factory — 26 Jan 2026",
    }
    assert all(item["recipients"] == ["owner@example.com"] for item in sent)
    assert {row["status"] for row in store.attendance_report_deliveries.records} == {"sent"}


@pytest.mark.asyncio
async def test_rotational_assignment_and_actual_check_in_shift(store):
    async with session() as c:
        await login(c)
        co = await company(c)
        worker = await person(c, co["id"], employee_id="R-1", shift="Rotational")
        assert worker["shift"] == "Rotational"
        path = f"/api/admin/assignments/{worker['id']}"
        assert (await c.patch(path, json={"shift": "Afternoon"})).json()["shift"] == "Afternoon"
        assert (await c.patch(path, json={"shift": "Rotational"})).json()["shift"] == "Rotational"

        operations = "/api/admin/operations"
        previous_day = (date.fromisoformat(today()) - timedelta(days=1)).isoformat()
        params = {"company_id": co["id"], "attendance_date": previous_day}
        draft = await c.get(f"{operations}/attendance", params=params)
        assert draft.json()["employees"][0]["shift"] == "Rotational"
        saved = await c.put(f"{operations}/attendance", json={
            **params,
            "rows": [{"assignment_id": worker["id"], "shift": "Rotational", "status": "Weekly off"}],
        })
        assert saved.status_code == 200, saved.text
        assert saved.json()["rows"][0]["shift"] == "Rotational"

        access = await c.put(f"{operations}/attendance/access/{worker['id']}", json={"pin": "654321"})
        assert access.status_code == 200, access.text
        sign_in = await c.post("/api/employee-attendance/login", json={"employee_id": "R-1", "pin": "654321"})
        assert sign_in.status_code == 200, sign_in.text
        headers = {"Authorization": f"Bearer {sign_in.json()['token']}"}
        dashboard = await c.get("/api/employee-attendance/me", headers=headers)
        assert dashboard.json()["employee"]["assigned_shift"] == "Rotational"

        check_in = "/api/employee-attendance/check-in"
        assert (await c.post(check_in, json={"shift": "Rotational"}, headers=headers)).status_code == 422
        punched = await c.post(check_in, json={"shift": "Afternoon"}, headers=headers)
        assert punched.status_code == 200, punched.text
        assert punched.json()["today"]["shift"] == "Afternoon"


@pytest.mark.asyncio
async def test_owner_can_set_an_upcoming_employees_pin_before_their_first_day(store, monkeypatch):
    async with session() as c:
        await login(c)
        co = await company(c)
        day = today()
        start = (date.fromisoformat(day) + timedelta(days=1)).isoformat()
        worker = await person(c, co["id"], employee_id="UPCOMING-1", start_date=start)
        operations = "/api/admin/operations"
        access = f"{operations}/attendance/access"
        company_params = {"company_id": co["id"]}

        listed = await c.get(access, params=company_params)
        assert listed.status_code == 200, listed.text
        [employee] = listed.json()
        assert employee["assignment_id"] == worker["id"]
        assert employee["upcoming_start_date"] == start
        assert employee["access_enabled"] is False

        enabled = await c.put(f"{access}/{worker['id']}", json={"pin": "654321"})
        assert enabled.status_code == 200, enabled.text
        assert (await c.get(access, params=company_params)).json()[0]["access_enabled"] is True
        draft = await c.get(f"{operations}/attendance", params={**company_params, "attendance_date": day})
        assert draft.status_code == 200 and draft.json()["employees"] == []

        sign_in = "/api/employee-attendance/login"
        credentials = {"employee_id": "UPCOMING-1", "pin": "654321"}
        assert (await c.post(sign_in, json=credentials)).status_code == 401
        monkeypatch.setattr(employee_attendance, "today", lambda: start)
        signed_in = await c.post(sign_in, json=credentials)
        assert signed_in.status_code == 200, signed_in.text
        assert (await c.get(access, params=company_params)).json()[0]["upcoming_start_date"] is None


@pytest.mark.asyncio
async def test_employee_checkout_requires_manager_review_before_payroll(store):
    async with session() as c:
        await login(c)
        co = await company(c)
        worker = await person(c, co["id"], "Night Employee", employee_id="E-101", shift="Night")
        access = "/api/admin/operations/attendance/access"

        listed = await c.get(access, params={"company_id": co["id"]})
        assert listed.status_code == 200 and listed.json()[0]["access_enabled"] is False
        assert (await c.put(f"{access}/{worker['id']}", json={"pin": "12345"})).status_code == 422
        enabled = await c.put(f"{access}/{worker['id']}", json={"pin": "654321"})
        assert enabled.status_code == 200, enabled.text
        assignment = store.assignments.records[0]
        assert assignment["attendance_pin_hash"] != "654321" and assignment["attendance_pin_salt"]
        backup = await c.get("/api/admin/backups/download")
        with ZipFile(io.BytesIO(backup.content)) as archive:
            saved_assignments = json_util.loads(archive.read("assignments.json"))
            assert not ({"attendance_pin_hash", "attendance_pin_salt", "attendance_access_enabled"} & set(saved_assignments[0]))

        assert (await c.post("/api/employee-attendance/login", json={"employee_id": "E-101", "pin": "000000"})).status_code == 401
        signed_in = await c.post("/api/employee-attendance/login", json={"employee_id": "e-101", "pin": "654321"})
        assert signed_in.status_code == 200, signed_in.text
        employee_headers = {"Authorization": f"Bearer {signed_in.json()['token']}"}
        dashboard = await c.get("/api/employee-attendance/me", headers=employee_headers)
        assert dashboard.status_code == 200 and dashboard.json()["employee"]["full_name"] == "Night Employee"
        assert dashboard.json()["today"]["state"] == "not_checked_in"

        checked_in = await c.post("/api/employee-attendance/check-in", json={"shift": "Night"}, headers=employee_headers)
        assert checked_in.status_code == 200, checked_in.text
        assert checked_in.json()["today"]["state"] == "checked_in"
        assert (await c.post("/api/employee-attendance/check-in", json={"shift": "Night"}, headers=employee_headers)).status_code == 409

        operations_route = "/api/admin/operations"
        before = (await c.get(f"{operations_route}/attendance-summary", params={"company_id": co["id"], "month": today()[:7]})).json()
        assert before["approved_days"] == 0 and before["lines"] == []

        checked_out = await c.post("/api/employee-attendance/check-out", headers=employee_headers)
        assert checked_out.status_code == 200, checked_out.text
        assert checked_out.json()["today"]["state"] == "completed" and checked_out.json()["today"]["payroll_ready"] is False
        assert (await c.post("/api/employee-attendance/check-out", headers=employee_headers)).status_code == 409

        pending = (await c.get(f"{operations_route}/attendance-summary", params={"company_id": co["id"], "month": today()[:7]})).json()
        assert pending["approved_days"] == 0 and pending["lines"] == []
        draft = (await c.get(f"{operations_route}/attendance", params={"company_id": co["id"], "attendance_date": today()})).json()
        assert draft["review_warnings"]  # rapid checkout must be explained
        sheet = draft["sheet"]
        approval = f"{operations_route}/attendance/{sheet['id']}/approve"
        assert (await c.post(approval, json={"revision": sheet["revision"]})).status_code == 422
        saved = await c.put(f"{operations_route}/attendance", json={"company_id": co["id"], "attendance_date": today(), "rows": [{k: row[k] for k in ("assignment_id", "status", "shift", "overtime_hours") if k in row} for row in sheet["rows"]], "notes": "Manager verified shift against the signed attendance record.", "revision": sheet["revision"]})
        assert saved.status_code == 200, saved.text
        assert (await c.post(approval, json={"revision": saved.json()["revision"]})).status_code == 200
        summary = (await c.get(f"{operations_route}/attendance-summary", params={"company_id": co["id"], "month": today()[:7]})).json()
        assert summary["approved_days"] == 1 and summary["lines"][0]["worked_days"] == "1.00"
        monday = (date.fromisoformat(today()) - timedelta(days=date.fromisoformat(today()).weekday())).isoformat()
        weekly = (await c.get(f"{operations_route}/attendance-weekly-report", params={"company_id": co["id"], "week_start": monday})).json()
        report_row = next(row for row in weekly["employees"] if row["assignment_id"] == worker["id"])
        assert weekly["payroll_ready_days"] == 1
        assert next(day for day in weekly["calendar_days"] if day["date"] == today())["status"] == "Approved"
        assert next(day for day in report_row["days"] if day["date"] == today())["sheet_status"] == "Approved"

        assert (await c.put(f"{access}/{worker['id']}", json={"pin": "777777"})).status_code == 200
        assert (await c.get("/api/employee-attendance/me", headers=employee_headers)).status_code == 401
        assert (await c.post("/api/employee-attendance/login", json={"employee_id": "E-101", "pin": "654321"})).status_code == 401
        replacement = await c.post("/api/employee-attendance/login", json={"employee_id": "E-101", "pin": "777777"})
        replacement_headers = {"Authorization": f"Bearer {replacement.json()['token']}"}
        assert (await c.delete(f"{access}/{worker['id']}")).status_code == 200
        assert (await c.get("/api/employee-attendance/me", headers=replacement_headers)).status_code == 401


@pytest.mark.asyncio
async def test_employee_absence_and_half_day_feed_the_shared_attendance_sheet(store):
    async with session() as c:
        await login(c)
        co = await company(c)
        operations_route = "/api/admin/operations"
        employee_route = "/api/employee-attendance"
        day = today()
        credentials = {}
        for employee_id in ("E-ABSENT", "E-HALF"):
            worker = await person(c, co["id"], employee_id, employee_id=employee_id)
            access = await c.put(f"{operations_route}/attendance/access/{worker['id']}", json={"pin": "654321"})
            assert access.status_code == 200, access.text
            sign_in = await c.post(f"{employee_route}/login", json={"employee_id": employee_id, "pin": "654321"})
            assert sign_in.status_code == 200, sign_in.text
            credentials[employee_id] = {"Authorization": f"Bearer {sign_in.json()['token']}"}

        absent_headers = credentials["E-ABSENT"]
        absence_url = f"{employee_route}/report-absent"
        report = {"attendance_date": day}
        assert (await c.post(absence_url, json=report)).status_code == 401
        yesterday = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
        assert (await c.post(absence_url, json={"attendance_date": yesterday}, headers=absent_headers)).status_code == 409
        absent = await c.post(absence_url, json=report, headers=absent_headers)
        assert absent.status_code == 200, absent.text
        absent_entry = absent.json()["today"]
        assert absent_entry["status"] == "Absent" and absent_entry["state"] == "completed"
        assert absent_entry["check_in_at"] is None and absent_entry["check_out_at"] is None
        assert absent_entry["payroll_ready"] is False
        assert (await c.post(absence_url, json=report, headers=absent_headers)).status_code == 409
        assert (await c.post(f"{employee_route}/check-in", json={"shift": "General"}, headers=absent_headers)).status_code == 409

        half_headers = credentials["E-HALF"]
        half_day_url = f"{employee_route}/check-out/half-day"
        assert (await c.post(half_day_url, headers=half_headers)).status_code == 409
        checked_in = await c.post(f"{employee_route}/check-in", json={"shift": "General"}, headers=half_headers)
        assert checked_in.status_code == 200, checked_in.text
        assert (await c.post(absence_url, json=report, headers=half_headers)).status_code == 409
        half_day = await c.post(half_day_url, headers=half_headers)
        assert half_day.status_code == 200, half_day.text
        half_entry = half_day.json()["today"]
        assert half_entry["status"] == "Half-day" and half_entry["state"] == "completed"
        assert half_entry["check_in_at"] and half_entry["check_out_at"] and not half_entry["payroll_ready"]

        draft = await c.get(f"{operations_route}/attendance", params={"company_id": co["id"], "attendance_date": day})
        sheet = draft.json()["sheet"]
        assert sheet["status"] == "Draft"
        assert {row["employee_id"]: row["status"] for row in sheet["rows"]} == {"E-ABSENT": "Absent", "E-HALF": "Half-day"}
        assert all(row["attendance_source"] == "Employee self-service" for row in sheet["rows"])
        summary_url = f"{operations_route}/attendance-summary"
        params = {"company_id": co["id"], "month": day[:7]}
        assert (await c.get(summary_url, params=params)).json()["lines"] == []

        saved = await c.put(f"{operations_route}/attendance", json={
            "company_id": co["id"], "attendance_date": day, "revision": sheet["revision"],
            "rows": [{field: row[field] for field in ("assignment_id", "shift", "status")} for row in sheet["rows"]],
            "notes": "Verified the half-day and absence with the site supervisor.",
        })
        assert saved.status_code == 200, saved.text
        approved = await c.post(f"{operations_route}/attendance/{sheet['id']}/approve", json={"revision": saved.json()["revision"]})
        assert approved.status_code == 200, approved.text
        summary = (await c.get(summary_url, params=params)).json()
        assert {line["full_name"]: line["worked_days"] for line in summary["lines"]} == {"E-ABSENT": "0.00", "E-HALF": "0.50"}


@pytest.mark.asyncio
async def test_attendance_requires_current_roster_and_respects_joining_and_leaving_dates(store):
    async with session() as c:
        await login(c); co = await company(c); p = await person(c, co["id"], start_date="2026-01-10")
        base = {"company_id": co["id"], "attendance_date": "2026-01-11", "rows": [{"assignment_id": p["id"], "status": "Present"}]}
        s = (await c.put("/api/admin/operations/attendance", json=base)).json()
        await person(c, co["id"], "QA Added", start_date="2026-01-11")
        assert (await c.post(f"/api/admin/operations/attendance/{s['id']}/approve", json={"revision": 1})).status_code == 409
        assert (await c.put("/api/admin/operations/attendance", json={**base, "attendance_date": "2026-02-30"})).status_code == 422
        assert (await c.put("/api/admin/operations/attendance", json={**base, "rows": [{"assignment_id": p["id"], "status": "Leave", "overtime_hours": "1"}]})).status_code == 422
        assert (await c.patch(f"/api/admin/assignments/{p['id']}", json={"status": "Completed", "end_date": "2026-01-12"})).status_code == 200
        before = (await c.get("/api/admin/operations/attendance", params={"company_id": co["id"], "attendance_date": "2026-01-12"})).json()
        after = (await c.get("/api/admin/operations/attendance", params={"company_id": co["id"], "attendance_date": "2026-01-13"})).json()
        assert p["id"] in {r["id"] for r in before["employees"]} and p["id"] not in {r["id"] for r in after["employees"]}
        assert (await c.patch(f"/api/admin/assignments/{p['id']}", json={"end_date": "2025-12-31"})).status_code == 422


@pytest.mark.asyncio
async def test_client_receipts_partial_full_void_replay_and_privacy(store):
    async with session() as c, session() as stranger:
        await login(c); co = await company(c); inv = await bill(c, co["id"])
        path = f"/api/admin/operations/invoices/{inv['id']}/payments"; first = payment(1, "100.01")
        r = await c.post(path, json=first); assert r.status_code == 200, r.text
        current = r.json(); assert current["payment_status"] == "Partially Paid" and len(current["payments"]) == 1
        assert (await c.post(path, json=first)).json() == current
        assert (await c.post(path, json={**first, "amount": "99"})).status_code == 409
        assert (await c.post(path, json=payment(1, "10"))).status_code == 409
        assert (await c.post(path, json=payment(2, "999999999999"))).status_code == 422
        assert (await c.patch(f"/api/admin/invoices/{inv['id']}/status", json={"revision": 2, "payment_status": "Paid"})).status_code == 409
        p_and_l = (await c.get(f"/api/admin/profit-loss?month={today()[:7]}")).json()
        assert Decimal(p_and_l["unpaid_invoice_amount"]) == Decimal(inv["totals"]["total"]) - Decimal("100.01")
        pdf_path = f"{path}/{first['request_id']}/receipt.pdf"
        assert (await stranger.get(pdf_path)).status_code == 401
        receipt = await c.get(pdf_path); assert receipt.content.startswith(b"%PDF-")
        assert "100.01" in PdfReader(io.BytesIO(receipt.content)).pages[0].extract_text()
        balance = str(Decimal(inv["totals"]["total"]) - Decimal("100.01"))
        full = (await c.post(path, json=payment(2, balance))).json(); assert full["payment_status"] == "Paid"
        void = await c.post(f"{path}/{first['request_id']}/void", json={"revision": 3, "reason": "Duplicate bank entry"})
        assert void.status_code == 200, void.text
        assert void.json()["payment_status"] == "Partially Paid" and void.json()["payments"][0]["voided_by"] == "Owner"
        assert (await c.post(f"{path}/{first['request_id']}/void", json={"revision": 3, "reason": "Duplicate bank entry"})).status_code == 200
        assert (await c.delete(f"/api/admin/invoices/{inv['id']}?revision=4")).status_code == 409
        assert "VOID" in PdfReader(io.BytesIO((await c.get(pdf_path)).content)).pages[0].extract_text()


@pytest.mark.asyncio
async def test_simultaneous_receipts_and_future_dates_are_safe(store):
    async with session() as c:
        await login(c); co = await company(c); inv = await bill(c, co["id"])
        path = f"/api/admin/operations/invoices/{inv['id']}/payments"
        responses = await asyncio.gather(c.post(path, json=payment(1, "10")), c.post(path, json=payment(1, "20")))
        assert sorted(r.status_code for r in responses) == [200, 409]
        saved = (await c.get(f"/api/admin/invoices/{inv['id']}")).json(); assert saved["revision"] == 2 and len(saved["payments"]) == 1
        future = (datetime.fromisoformat(today()) + timedelta(days=1)).date().isoformat()
        assert (await c.post(path, json=payment(2, "10", payment_date=future))).status_code == 422


@pytest.mark.asyncio
async def test_legacy_paid_balance_and_invoice_edit_preserve_receipts(store):
    async with session() as c:
        await login(c); co = await company(c); inv = await bill(c, co["id"])
        doc = store.invoices.records[0]; doc.pop("opening_paid_amount"); doc.pop("payments"); doc["payment_status"] = "Paid"
        assert (await c.post(f"/api/admin/operations/invoices/{inv['id']}/payments", json=payment(1))).status_code == 422
        original_paid = doc["totals"]["total"]
        body = {k: v for k, v in inv.items() if k in invoices.InvoiceUpdate.model_fields}; body["service_percentage"] = "20"
        edited = await c.put(f"/api/admin/invoices/{inv['id']}", json=body); assert edited.status_code == 200, edited.text
        assert edited.json()["opening_paid_amount"] == original_paid and edited.json()["payment_status"] == "Partially Paid"
        record = (await c.post(f"/api/admin/operations/invoices/{inv['id']}/payments", json=payment(2))).json()
        body.update(revision=3, service_percentage="0")
        assert (await c.put(f"/api/admin/invoices/{inv['id']}", json=body)).status_code == 422
        assert (await c.get(f"/api/admin/invoices/{inv['id']}")).json()["payments"] == record["payments"]


@pytest.mark.asyncio
async def test_salary_advances_balances_edit_protection_and_private_payslips(store):
    async with session() as c, session() as stranger:
        await login(c); co = await company(c); a = await person(c, co["id"]); b = await person(c, co["id"], "Private Other Employee")
        p, body = await payrun(c, co["id"], [a, b]); path = f"/api/admin/operations/payroll/{p['id']}/payments"
        advance = payment(1, "200", assignment_id=a["id"], kind="Advance")
        paid = await c.post(path, json=advance); assert paid.status_code == 200, paid.text
        assert (await c.post(path, json=advance)).json() == paid.json()
        register = (await c.get(f"/api/admin/operations/salary-register?month={today()[:7]}")).json()["items"]
        r = next(r for r in register if r["assignment_id"] == a["id"]); assert r["advances"] == "200.00" and r["balance"] == "800.00"
        assert (await c.post(path, json=payment(2, "801", assignment_id=a["id"], kind="Salary"))).status_code == 422
        body["lines"][0]["daily_rate"] = "50"
        assert (await c.post("/api/admin/payroll", json={**body, "revision": 2, "created_at": p["created_at"]})).status_code == 422
        slip = f"/api/admin/operations/payroll/{p['id']}/payslip/{a['id']}.pdf"; assert (await stranger.get(slip)).status_code == 401
        text = " ".join(page.extract_text() for page in PdfReader(io.BytesIO((await c.get(slip)).content)).pages)
        assert "QA Employee" in text and "Private Other Employee" not in text and "800.00" in text
        overview = (await c.get("/api/admin/operations/overview")).json(); assert overview["salary_paid"] == "200.00" and overview["salary_balance"] == "1800.00"
        assert (await c.post(f"{path}/{advance['request_id']}/void", json={"revision": 2, "reason": "Incorrect employee entry"})).status_code == 200
        current = (await c.get(f"/api/admin/payroll/{p['id']}")).json()
        assert (await c.delete(f"/api/admin/payroll/{p['id']}", params={"revision": 3, "updated_at": current["updated_at"]})).status_code == 409


@pytest.mark.asyncio
async def test_staffing_recruitment_and_actionable_followups(store):
    async with session() as c:
        await login(c); co = await company(c); a = await person(c, co["id"]); path = "/api/admin/operations"
        requirement = {"company_id": co["id"], "role": "Assembler", "required_count": 3, "needed_date": today(), "follow_up_date": today()}
        target = await c.put(f"{path}/requirements", json=requirement); assert target.status_code == 200, target.text
        assert (await c.put(f"{path}/requirements", json=requirement)).status_code == 409
        rows = (await c.get(f"{path}/requirements")).json(); assert rows[0]["shortage"] == 2 and rows[0]["deployed"] == 1 and rows[0]["present"] is None
        sheet = (await c.put(f"{path}/attendance", json={"company_id": co["id"], "attendance_date": today(), "rows": [{"assignment_id": a["id"], "status": "Absent"}]})).json()
        await c.post(f"{path}/attendance/{sheet['id']}/approve", json={"revision": 1})
        assert (await c.get(f"{path}/requirements")).json()[0]["present"] == 0
        rec = {"worker_id": a["worker_id"], "company_id": co["id"], "stage": "Interview", "follow_up_date": today()}
        assert (await c.put(f"{path}/recruitment", json=rec)).status_code == 422
        rec["interview_date"] = today(); recruited = await c.put(f"{path}/recruitment", json=rec); assert recruited.status_code == 200, recruited.text
        assert (await c.put(f"{path}/recruitment", json={**rec, "revision": 1, "stage": "No-show", "joining_date": today()})).status_code == 200
        assert len(store.workers.records) == len(store.assignments.records) == 1
        overview = (await c.get(f"{path}/overview")).json(); assert overview["shortages"] == 2 and overview["absent"] == 1 and overview["unmarked"] == 0
        assert {r["kind"] for r in overview["reminders"]} == {"Staffing", "Recruitment"}
        assert (await c.put(f"{path}/requirements", json={**requirement, "revision": 1, "status": "Closed"})).status_code == 200
        assert (await c.get(f"{path}/overview")).json()["shortages"] == 0


@pytest.mark.asyncio
async def test_private_documents_validation_revisions_and_backup_compatibility(store):
    async with session() as c, session() as stranger:
        await login(c); co = await company(c); p = await person(c, co["id"]); await payrun(c, co["id"], [p])
        path = f"/api/admin/operations/documents/{uuid4()}"
        data = {"worker_id": p["worker_id"], "title": "Qualification certificate", "category": "Worker onboarding", "status": "Missing", "follow_up_date": today(), "expiry_date": today()}
        r = await c.put(path, json=data); assert r.status_code == 200, r.text
        fake_pdf = b"%PDF-1.4\nQA private document"
        assert (await c.post(path + "/file?revision=1", files={"file": ("bad.pdf", b"<script>bad</script>")})).status_code == 422
        upload = await c.post(path + "/file?revision=1", files={"file": ("qualification.pdf", fake_pdf, "application/pdf")}); assert upload.status_code == 200, upload.text
        assert "file_data" not in upload.json() and upload.json()["status"] == "Received"
        assert (await c.post(path + "/file?revision=1", files={"file": ("file.pdf", fake_pdf)})).status_code == 409
        assert (await stranger.get(path + "/file")).status_code == 401 and (await c.get(path + "/file")).content == fake_pdf
        overview = (await c.get("/api/admin/operations/overview")).json(); assert {r["kind"] for r in overview["reminders"]} == {"Document", "Document expiry"}
        backup = await c.get("/api/admin/backups/download"); assert backup.status_code == 200
        with ZipFile(io.BytesIO(backup.content)) as z:
            assert "documents.json" in z.namelist() and "salary_payments" in z.read("payroll.json").decode()
            assert bytes(json_util.loads(z.read("documents.json"))[0]["file_data"]) == fake_pdf
        store.documents.records = []
        file = {"file": ("backup.zip", backup.content, "application/zip")}
        inspected = await c.post("/api/admin/backups/inspect", files=file); assert inspected.status_code == 200, inspected.text
        assert inspected.json()["counts"]["documents"]["new"] == 1
        restored = await c.post("/api/admin/backups/restore", files=file, data={"sha256": inspected.json()["sha256"]}); assert restored.status_code == 200, restored.text
        assert (await c.get(path + "/file")).content == fake_pdf
        old = io.BytesIO()
        with ZipFile(io.BytesIO(backup.content)) as source, ZipFile(old, "w", ZIP_DEFLATED) as target:
            for name in ["manifest.json", *(n + ".json" for n in backups.BASE_COLLECTIONS)]:
                content = source.read(name)
                if name == "manifest.json":
                    manifest = json_util.loads(content); manifest["version"] = 1; content = json_util.dumps(manifest).encode()
                target.writestr(name, content)
        assert (await c.post("/api/admin/backups/inspect", files={"file": ("old.zip", old.getvalue())})).status_code == 200


@pytest.mark.asyncio
async def test_owner_internal_word_document_round_trip_and_private_access(store):
    def word_bytes(extra_part=None):
        output = io.BytesIO()
        with ZipFile(output, "w", ZIP_DEFLATED) as archive:
            archive.writestr("[Content_Types].xml", "<Types/>")
            archive.writestr("word/document.xml", "<document/>")
            if extra_part:
                archive.writestr(extra_part, "test")
        return output.getvalue()

    async with session() as owner, session() as staff, session() as stranger:
        await login(owner)
        account = await owner.post("/api/admin/team", json={
            "name": "QA Recruiter", "username": "qa.word", "pin": "12345678", "role": "recruiter",
        })
        assert account.status_code == 200
        assert (await staff.post("/api/admin/login", json={"username": "qa.word", "pin": "12345678"})).status_code == 200
        listing = "/api/admin/operations/documents"
        path = f"{listing}/{uuid4()}"
        data = {"title": "Internal GST report", "owner_only": True, "category": "GST"}
        assert (await owner.put(path, json={**data, "owner_only": False, "worker_id": "some-worker"})).status_code == 422
        assert (await staff.put(path, json=data)).status_code == 403
        saved = await owner.put(path, json=data)
        assert saved.status_code == 200, saved.text
        assert saved.json()["owner_only"] and saved.json()["revision"] == 1 and saved.json()["category"] == "GST"

        for bad in (b"not a Word file", word_bytes("word/vbaProject.bin"), word_bytes("word/embeddings/object.bin")):
            assert (await owner.post(path + "/file?revision=1", files={"file": ("report.docx", bad)})).status_code == 422
        assert (await owner.post(path + "/file?revision=1", files={"file": ("report.docx", bytes(5 * 1024 * 1024 + 1))})).status_code == 413
        contents = word_bytes()
        files = {"file": ("internal-report.docx", contents, "application/octet-stream")}
        assert (await staff.post(path + "/file?revision=1", files=files)).status_code == 404
        attached = await owner.post(path + "/file?revision=1", files=files)
        assert attached.status_code == 200, attached.text
        assert attached.json()["status"] == "Received" and attached.json()["revision"] == 2
        assert "file_data" not in attached.json()
        assert (await owner.post(path + "/file?revision=1", files=files)).status_code == 409
        assert (await staff.get(listing)).json() == []
        assert (await staff.get(path + "/file")).status_code == 404
        assert (await stranger.get(path + "/file")).status_code == 401
        assert (await owner.put(path, json={**data, "owner_only": False, "category": "Other", "worker_id": "some-worker", "revision": 2})).status_code == 422

        download = await owner.get(path + "/file")
        assert download.content == contents
        assert download.headers["content-type"] == DOCX_MEDIA_TYPE
        assert download.headers["content-disposition"] == 'attachment; filename="internal-report.docx"'
        assert download.headers["cache-control"] == "private, no-store"
        backup = await owner.get("/api/admin/backups/download")
        assert backup.status_code == 200
        archive = {"file": ("backup.zip", backup.content, "application/zip")}
        assert (await owner.post("/api/admin/backups/inspect", files=archive)).status_code == 200


@pytest.mark.asyncio
async def test_business_document_saves_details_and_attachment_together(store):
    async with session() as owner, session() as staff, session() as stranger:
        await login(owner)
        account = await owner.post("/api/admin/team", json={
            "name": "QA Recruiter", "username": "qa.attachment", "pin": "12345678", "role": "recruiter",
        })
        assert account.status_code == 200
        assert (await staff.post("/api/admin/login", json={"username": "qa.attachment", "pin": "12345678"})).status_code == 200
        listing = "/api/admin/operations/documents"
        path = f"{listing}/{uuid4()}"
        details = {"title": "Business certificate", "owner_only": True, "category": "Establishment", "notes": "First copy"}
        form = {"details": json.dumps(details)}
        first = b"%PDF-1.4\nQA first attachment"
        first_file = {"file": ("certificate.pdf", first, "application/pdf")}

        assert (await stranger.put(path + "/with-file", data=form, files=first_file)).status_code == 401
        assert (await staff.put(path + "/with-file", data=form, files=first_file)).status_code == 403
        invalid = {"file": ("wrong.pdf", b"invalid file")}
        assert (await owner.put(path + "/with-file", data=form, files=invalid)).status_code == 422
        assert (await owner.get(listing)).json() == []

        created = await owner.put(path + "/with-file", data=form, files=first_file)
        assert created.status_code == 200, created.text
        assert created.json()["revision"] == 1
        assert created.json()["status"] == "Received"
        assert created.json()["filename"] == "certificate.pdf"
        assert "file_data" not in created.json()
        assert (await owner.get(path + "/file")).content == first
        assert (await staff.get(listing)).json() == []
        assert (await staff.get(path + "/file")).status_code == 404
        assert (await owner.put(path + "/with-file", data=form, files=first_file)).status_code == 409

        new_details = {**details, "revision": 1, "notes": "Updated copy", "status": "Verified"}
        update = {"details": json.dumps(new_details)}
        assert (await owner.put(path + "/with-file", data=update, files=invalid)).status_code == 422
        records = (await owner.get(listing)).json()
        assert records[0]["notes"] == "First copy" and records[0]["revision"] == 1
        assert (await owner.get(path + "/file")).content == first

        second = b"%PDF-1.4\nQA second attachment"
        second_file = {"file": ("updated.pdf", second, "application/pdf")}
        replaced = await owner.put(path + "/with-file", data=update, files=second_file)
        assert replaced.status_code == 200, replaced.text
        assert replaced.json()["notes"] == "Updated copy"
        assert replaced.json()["filename"] == "updated.pdf"
        assert replaced.json()["status"] == "Verified"
        assert replaced.json()["revision"] == 2
        assert (await owner.put(path, json={**new_details, "revision": 2, "notes": "Metadata only"})).status_code == 200
        assert (await owner.get(path + "/file")).content == second


@pytest.mark.asyncio
async def test_company_profitability_avoids_double_payroll_cost_and_excludes_client_paid_wages(store):
    async with session() as c:
        await login(c); a = await company(c); b = await company(c, "Client Pays Company")
        p = await person(c, a["id"]); q = await person(c, b["id"])
        await payrun(c, a["id"], [p]); client_p, _ = await payrun(c, b["id"], [q], cost_responsibility="Client")
        await bill(c, a["id"])
        s = invoice_payload(); s.update(billing_mode="services_only", lines=[{"key": "men", "quantity": "1", "rate": "1000"}, {"key": "women", "quantity": "0", "rate": "0"}], service_percentage="10", gst_amount="0")
        await bill(c, b["id"], **s)
        for value, cid, cost in (("50", a["id"], "Operating"), ("1000", a["id"], "Payroll"), ("20", "", "Operating")):
            r = await c.post("/api/admin/expenses", data={"request_id": str(uuid4()), "expense_date": today(), "description": "QA business cost", "amount": value, "company_id": cid, "cost_type": cost}); assert r.status_code == 200, r.text
        report = (await c.get(f"/api/admin/operations/profitability?month={today()[:7]}")).json(); rows = {r["company_id"]: r for r in report["items"]}
        assert rows[a["id"]]["payroll_cost"] == "1000.00" and rows[a["id"]]["operating_expenses"] == "50.00"
        assert rows[a["id"]]["salary_cash_expenses"] == "1000.00" and Decimal(rows[a["id"]]["profit"]) == Decimal(rows[a["id"]]["revenue"]) - Decimal("1050")
        assert rows[b["id"]]["revenue"] == "100.00" and rows[b["id"]]["payroll_cost"] == "0.00" and rows[None]["profit"] == "-20.00"
        overview = (await c.get("/api/admin/operations/overview")).json(); assert overview["salary_payable"] == "1000.00"
        assert (await c.post(f"/api/admin/operations/payroll/{client_p['id']}/payments", json=payment(1, assignment_id=q["id"], kind="Salary"))).status_code == 422


@pytest.mark.asyncio
async def test_new_sections_are_private_and_activity_is_owner_only_and_has_no_credentials(store):
    async with session() as owner, session() as viewer:
        for endpoint in ("overview", "requirements", "recruitment", "documents", "salary-register?month=2026-10", "profitability?month=2026-10", "activity"):
            assert (await viewer.get("/api/admin/operations/" + endpoint)).status_code == 401
        await login(owner)
        account = await owner.post("/api/admin/team", json={"name": "QA Viewer", "username": "qa.viewer", "pin": "12345678", "role": "viewer"}); assert account.status_code == 200
        await viewer.post("/api/admin/login", json={"username": "qa.viewer", "pin": "12345678"})
        co = await company(owner); data = {"company_id": co["id"], "role": "Assembler", "required_count": 4, "needed_date": today()}
        assert (await viewer.put("/api/admin/operations/requirements", json=data)).status_code == 403
        assert (await viewer.get("/api/admin/operations/activity")).status_code == 403
        assert (await owner.put("/api/admin/operations/requirements", json=data)).status_code == 200
        events = (await owner.get("/api/admin/operations/activity?q=Assembler")).json()
        assert len(events["items"]) == 1 and events["items"][0]["actor"] == "Owner" and "Assembler" in events["items"][0]["subject"]
        dump = str(store.audit_events.records); assert "123456" not in dump and "pin_hash" not in dump and "token_hash" not in dump
        assert (await owner.put("/api/admin/operations/requirements", json=data)).status_code == 409
        assert len((await owner.get("/api/admin/operations/activity?q=Assembler")).json()["items"]) == 1


@pytest.mark.asyncio
async def test_archived_links_remain_correctable_and_missing_document_count_is_visible(store):
    async with session() as c:
        await login(c); co = await company(c); p = await person(c, co["id"])
        target = {"company_id": co["id"], "role": "Assembler", "required_count": 2, "needed_date": today(), "follow_up_date": today()}
        assert (await c.put("/api/admin/operations/requirements", json=target)).status_code == 200
        progress = {"worker_id": p["worker_id"], "company_id": co["id"], "stage": "Interview", "interview_date": today()}
        assert (await c.put("/api/admin/operations/recruitment", json=progress)).status_code == 200
        document = {"worker_id": p["worker_id"], "title": "Paper onboarding form", "category": "Worker onboarding", "status": "Missing"}
        path = f"/api/admin/operations/documents/{uuid4()}"
        assert (await c.put(path, json=document)).status_code == 200
        overview = (await c.get("/api/admin/operations/overview")).json()
        assert overview["missing_documents"] == 1 and "Interview" in {r["kind"] for r in overview["reminders"]}
        store.clients.records[0]["archived"] = True; store.assignments.records[0]["company_archived"] = True
        # Preserve outcomes and checklist updates even after a source profile is removed.
        store.workers.records = []
        assert (await c.put("/api/admin/operations/recruitment", json={**progress, "revision": 1, "stage": "Withdrawn"})).status_code == 200
        assert (await c.put(path, json={**document, "revision": 1, "status": "Not required"})).status_code == 200
        assert (await c.put("/api/admin/operations/requirements", json={**target, "revision": 1, "status": "Closed"})).status_code == 200
        overview = (await c.get("/api/admin/operations/overview")).json()
        assert overview["deployed_workers"] == overview["shortages"] == overview["missing_documents"] == 0
        assert overview["reminders"] == []


@pytest.mark.asyncio
async def test_monthly_attendance_import_separates_sundays_leave_and_holidays(store):
    async with session() as c:
        await login(c)
        co = await company(c, "Dhatu Organics & Naturals")
        worker = await person(c, co["id"], salary_basis="Monthly", salary="31000")
        route = "/api/admin/operations"
        for day, status in [("2026-10-04", "Weekly off"), ("2026-10-05", "Present"), ("2026-10-06", "Paid leave"), ("2026-10-07", "Holiday")]:
            response = await c.put(f"{route}/attendance", json={"company_id": co["id"], "attendance_date": day, "rows": [{"assignment_id": worker["id"], "status": status}]})
            assert response.status_code == 200, response.text
            sheet = response.json()
            approved = await c.post(f"{route}/attendance/{sheet['id']}/approve", json={"revision": sheet["revision"]})
            assert approved.status_code == 200, approved.text
        summary = (await c.get(f"{route}/attendance-summary", params={"company_id": co["id"], "month": "2026-10"})).json()
        line = summary["lines"][0]
        assert line["worked_days"] == "4.00"
        assert line["monthly_worked_days"] == line["paid_leave_days"] == line["paid_holiday_days"] == "1.00"
        body = {"company_id": co["id"], "month": "2026-10", "attendance_refs": {s["id"]: s["revision"] for s in summary["sheets"]}, "lines": [{"assignment_id": worker["id"], "calculation_method": "Monthly", "monthly_pay_basis": "PaidDays", "base_salary": "31000", "hours_per_day": "8", "worked_days": "1", "credit_leave": "1", "government_holidays": "1", "paid_sundays": 4, "days_absent": "24", "esi_percentage": "0.75"}]}
        response = await c.post("/api/admin/payroll", json=body)
        assert response.status_code == 200, response.text
        saved = response.json()
        assert saved["lines"][0]["paid_days"] == "7.00"
        assert saved["totals"]["gross_wages"] == "7000.00"
        assert saved["totals"]["payable"] == "6947.50"
        body.update(revision=saved["revision"], created_at=saved["created_at"])
        body["lines"][0].update(worked_days="2", days_absent="23")
        assert (await c.post("/api/admin/payroll", json=body)).status_code == 422
        body["attendance_refs"] = {}
        manual = await c.post("/api/admin/payroll", json=body)
        assert manual.status_code == 200, manual.text
        assert manual.json()["totals"]["gross_wages"] == "8000.00"


@pytest.mark.asyncio
async def test_android_status_is_approved_individually_and_retry_safe(store):
    async with session() as c:
        await login(c)
        co = await company(c)
        route = "/api/admin/operations"
        employee_route = "/api/employee-attendance"
        creds = {}
        for employee_id in ("APK-P", "APK-A", "APK-H"):
            worker = await person(c, co["id"], employee_id, employee_id=employee_id)
            assert (await c.put(f"{route}/attendance/access/{worker['id']}", json={"pin": "654321"})).status_code == 200
            signed = await c.post(f"{employee_route}/login", json={"employee_id": employee_id, "pin": "654321"})
            assert signed.status_code == 200
            creds[employee_id] = {"Authorization": f"Bearer {signed.json()['token']}"}
        day = today()
        url = f"{employee_route}/mark-status"
        params = {"company_id": co["id"], "month": day[:7]}
        payload = {"attendance_date": day, "status": "Present"}
        assert (await c.post(url, json=payload)).status_code == 401
        assert (await c.post(url, json={**payload, "status": "Leave"}, headers=creds["APK-P"])).status_code == 422
        assert (await c.post(url, json={**payload, "attendance_date": (date.fromisoformat(day) - timedelta(days=1)).isoformat()}, headers=creds["APK-P"])).status_code == 409
        marked = await c.post(url, json=payload, headers=creds["APK-P"])
        assert marked.status_code == 200, marked.text
        assert marked.json()["today"]["payroll_ready"] is True
        assert marked.json()["today"]["status"] == "Present"
        assert marked.json()["today"]["check_in_at"] is None
        assert "salary" not in marked.json()["employee"]
        first = (await c.get(f"{route}/attendance-summary", params=params)).json()
        assert {line["full_name"]: line["worked_days"] for line in first["lines"]} == {"APK-P": "1.00"}
        overview = (await c.get(f"{route}/overview")).json()
        assert overview["unmarked"] == 2
        revision = first["sheets"][0]["revision"]
        assert (await c.post(url, json=payload, headers=creds["APK-P"])).status_code == 200
        assert (await c.get(f"{route}/attendance-summary", params=params)).json()["sheets"][0]["revision"] == revision
        assert (await c.post(url, json={**payload, "status": "Absent"}, headers=creds["APK-P"])).status_code == 409
        for employee_id, status in (("APK-A", "Absent"), ("APK-H", "Half-day")):
            saved = await c.post(url, json={**payload, "status": status}, headers=creds[employee_id])
            assert saved.status_code == 200, saved.text
            assert saved.json()["today"]["payroll_ready"] is True
        draft = (await c.get(f"{route}/attendance", params={"company_id": co["id"], "attendance_date": day})).json()["sheet"]
        assert draft["status"] == "Approved"
        assert {row["employee_id"]: row["status"] for row in draft["rows"]} == {"APK-P": "Present", "APK-A": "Absent", "APK-H": "Half-day"}
        summary = (await c.get(f"{route}/attendance-summary", params=params)).json()
        assert {item["full_name"]: item["worked_days"] for item in summary["lines"]} == {"APK-P": "1.00", "APK-A": "0.00", "APK-H": "0.50"}
        assert (await c.post(f"{route}/attendance/{draft['id']}/reopen", json={"revision": draft["revision"]})).status_code == 200
        assert (await c.get(f"{route}/attendance-summary", params=params)).json()["lines"] == []


@pytest.mark.asyncio
async def test_company_shift_reminders_access_scope_holidays_and_pending(store):
    from lib import shift_reminders as sr
    async with session() as c:
        await login(c)
        co = await company(c)
        other = await company(c,"QA Other")
        employee = await person(c,co["id"],"QA Rotational",employee_id="SHIFT-QA",shift="Rotational")
        outsider = await person(c,other["id"],"QA Other",employee_id="OTHER-QA")
        root = "/api/admin/operations/attendance/access"
        api = "/api/employee-attendance"
        params = {"company_id": co["id"]}
        day = today()
        cfg=sr.defaults()
        assert (await c.get(root+"/schedule/config",params=params)).json()["configured"] is False
        assert (await c.put(root+"/schedule/config",params=params,json=cfg)).status_code==200
        assert (await c.put(root+f"/{employee['id']}",json={"pin":"654321"})).status_code==200
        signed=await c.post(api+"/login",json={"employee_id":"SHIFT-QA","pin":"654321"})
        headers={"Authorization":"Bearer "+signed.json()["token"]}
        dashboard=(await c.get(api+"/me",headers=headers)).json()
        assert dashboard["schedule"]["self_select"] is True
        assert (await c.post(api+"/mark-status",headers=headers,json={"attendance_date":day,"status":"Present"})).status_code==409
        bad={"assignment_ids":[outsider["id"]],"start_date":day,"end_date":day,"duty":"Morning"}
        assert (await c.put(root+"/schedule/bulk",params=params,json=bad)).status_code==422
        assert (await c.post(api+"/select-shift",headers=headers,json={"attendance_date":day,"shift":"Morning"})).status_code==200
        device=await c.post(api+"/reminder-device",headers=headers)
        read_only={"Authorization":"Bearer "+device.json()["token"]}
        async with session() as public:
            assert (await public.get(api+"/me",headers=read_only)).status_code==401
            assert (await public.post(api+"/mark-status",headers=read_only,json={"attendance_date":day,"status":"Present"})).status_code==401
            assert (await public.get(root+"/schedule/config",params=params,headers=read_only)).status_code==401
        assert (await c.put(root+"/schedule/remind",params=params,json={"assignment_ids":[employee["id"]]})).json()["queued"]==1
        reminders=(await c.get(api+"/reminders",headers=read_only)).json()
        assert reminders["pending"] and reminders["manual"]["id"].startswith("manual:")
        assert (await c.post(api+"/mark-status",headers=headers,json={"attendance_date":day,"status":"Present"})).status_code==200
        reminders=(await c.get(api+"/reminders",headers=read_only)).json()
        assert not reminders["pending"] and reminders["event"] is None and reminders["manual"] is None
        assert (await c.put(root+f"/{employee['id']}",json={"pin":"765432"})).status_code==200
        assert (await c.get(api+"/reminders",headers=read_only)).status_code==401


@pytest.mark.asyncio
async def test_employee_shift_picker_for_fixed_staff_and_manager_lock(store):
    from lib import shift_reminders as sr
    async with session() as c:
        await login(c)
        co = await company(c)
        worker = await person(c, co["id"], "Shift Picker", employee_id="PICK-QA", shift="General")
        api = "/api/employee-attendance"
        root = "/api/admin/operations/attendance/access"
        params = {"company_id": co["id"]}
        day = today()
        assert (await c.put(root+f"/{worker['id']}", json={"pin":"654321"})).status_code == 200
        signed = await c.post(api+"/login", json={"employee_id":"PICK-QA","pin":"654321"})
        headers = {"Authorization":"Bearer "+signed.json()["token"]}
        data = (await c.get(api+"/me",headers=headers)).json()
        assert data["schedule"]["duty"] == "General" and data["schedule"]["self_select"]
        assert not data["schedule"]["configured"]
        for shift in ("Morning", "Night", "General", "Afternoon"):
            selected = await c.post(api+"/select-shift",headers=headers,json={"attendance_date":day,"shift":shift})
            assert selected.status_code == 200, selected.text
            assert selected.json()["schedule"]["duty"] == shift
        # A manager can override or lock an employee's choice.
        cfg = sr.defaults()
        assert (await c.put(root+"/schedule/config",params=params,json=cfg)).status_code == 200
        assignment={"assignment_ids":[worker["id"]],"start_date":day,"end_date":day,"duty":"Morning"}
        assert (await c.put(root+"/schedule/bulk",params=params,json=assignment)).status_code == 200
        assert not (await c.get(api+"/me",headers=headers)).json()["schedule"]["self_select"]
        assert (await c.post(api+"/select-shift",headers=headers,json={"attendance_date":day,"shift":"Night"})).status_code == 409
        assert (await c.put(root+"/schedule/bulk",params=params,json={**assignment,"duty":"Leave"})).status_code == 200
        assert not (await c.get(api+"/me",headers=headers)).json()["schedule"]["self_select"]
        assert (await c.post(api+"/select-shift",headers=headers,json={"attendance_date":day,"shift":"General"})).status_code == 409
        assert (await c.put(root+"/schedule/bulk",params=params,json={**assignment,"duty":"Default"})).status_code == 200
        assert (await c.post(api+"/select-shift",headers=headers,json={"attendance_date":day,"shift":"Afternoon"})).status_code == 200
        marked=await c.post(api+"/mark-status",headers=headers,json={"attendance_date":day,"status":"Present"})
        assert marked.status_code == 200, marked.text
        assert marked.json()["today"]["shift"] == "Afternoon"
        assert (await c.post(api+"/select-shift",headers=headers,json={"attendance_date":day,"shift":"Night"})).status_code == 409


@pytest.mark.asyncio
async def test_attendance_management_requests_calendar_and_month_lock(store):
    """Synthetic data only: scoped employee requests, manager review and owner lock."""
    async with session() as c:
        await login(c)
        co = await company(c, "Attendance Upgrade QA")
        other = await company(c, "Separate QA Company")
        prev = date.fromisoformat(today()).replace(day=1) - timedelta(days=1)
        worker = await person(c, co["id"], "Calendar QA", employee_id="QA-CAL", start_date=prev.isoformat())
        second = await person(c, other["id"], "Other QA", employee_id="QA-OTHER", start_date=prev.isoformat())
        ops = "/api/admin/operations"
        management = ops + "/attendance/access/management"
        emp = "/api/employee-attendance"
        for p in (worker, second):
            assert (await c.put(f"{ops}/attendance/access/{p['id']}", json={"pin":"654321"})).status_code == 200
        async def credentials(employee_id):
            r = await c.post(emp+"/login", json={"employee_id": employee_id, "pin":"654321"})
            assert r.status_code == 200, r.text
            return {"Authorization": "Bearer " + r.json()["token"]}
        headers = await credentials("QA-CAL")
        others = await credentials("QA-OTHER")
        daily = await c.get(management+"/daily", params={"report_date":prev.isoformat(),"company_id":co["id"]})
        assert daily.status_code == 200, daily.text
        assert daily.json()["companies"][0]["counts"]["missing"] == 1
        lock = {"company_id":co["id"],"month":prev.isoformat()[:7],"locked":True,"reason":"Monthly records reviewed"}
        # On the first day a night shift from the preceding month may still be active.
        if date.fromisoformat(today()).day > 1:
            assert (await c.post(management+"/period", json=lock)).status_code == 409
        req = {"kind":"Correction","attendance_date":prev.isoformat(),"status":"Half-day","reason":"Correct the recorded shift"}
        r = await c.post(emp+"/requests", json=req, headers=headers)
        assert r.status_code == 200, r.text
        rid = r.json()["id"]
        assert (await c.post(emp+"/requests", json=req, headers=headers)).status_code == 409
        assert (await c.get(emp+"/requests",headers=others)).json()["requests"] == []
        decision = {"decision":"Approved","reason":"Verified at client site"}
        r = await c.post(f"{management}/requests/{rid}/review",json=decision)
        assert r.status_code == 200, r.text
        assert r.json()["approved_status"] == "Half-day"
        calendar = await c.get(emp+"/calendar",params={"month":prev.isoformat()[:7]},headers=headers)
        assert calendar.status_code == 200, calendar.text
        assert calendar.json()["days"][-1]["status"] == "Half-day"
        assert calendar.json()["days"][-1]["payroll_ready"]
        assert (await c.get(emp+"/calendar",params={"month":prev.isoformat()[:7]},headers=others)).json()["days"][-1]["status"] == "Unmarked"
        audit = await c.get(management+"/audit",params={"company_id":co["id"],"month":prev.isoformat()[:7]})
        assert audit.json()["events"][0]["request_id"] == rid
        assert audit.json()["events"][0]["changes"][0]["fields"]["status"]["after"] == "Half-day"
        if date.fromisoformat(today()).day > 1:
            r = await c.post(management+"/period", json=lock)
            assert r.status_code == 200, r.text
            assert r.json()["locked"]
            sheet = await c.get(ops+"/attendance",params={"company_id":co["id"],"attendance_date":prev.isoformat()})
            revision=sheet.json()["sheet"]["revision"]
            body={"company_id":co["id"],"attendance_date":prev.isoformat(),"revision":revision,"rows":[{"assignment_id":worker["id"],"status":"Absent"}]}
            assert (await c.put(ops+"/attendance",json=body)).status_code == 409
            assert (await c.post(management+"/period",json={**lock,"locked":False,"reason":"Verified correction required"})).status_code == 200
            assert (await c.put(ops+"/attendance",json=body)).status_code == 200
        tomorrow=(date.fromisoformat(today())+timedelta(days=1)).isoformat()
        leave=await c.post(emp+"/requests",headers=headers,json={"kind":"Leave","attendance_date":tomorrow,"reason":"Personal appointment"})
        assert leave.status_code == 200, leave.text
        leaveid=leave.json()["id"]
        assert (await c.post(f"{management}/requests/{leaveid}/review",json=decision)).status_code == 422
        approved=await c.post(f"{management}/requests/{leaveid}/review",json={**decision,"leave_status":"Paid leave"})
        assert approved.status_code == 200, approved.text
        future=await c.get(emp+"/calendar",params={"month":tomorrow[:7]},headers=headers)
        row=next(r for r in future.json()["days"] if r["attendance_date"]==tomorrow)
        assert row["status"] == "Paid leave" and not row["payroll_ready"]
        notifications=await c.get(emp+"/notifications",headers=headers)
        assert len(notifications.json()["notifications"]) == 2
        assert (await c.get(emp+"/notifications",headers=others)).json()["notifications"] == []
        async with session() as unauth:
            assert (await unauth.get(management+"/daily",params={"report_date":today()})).status_code == 401
            assert (await unauth.get(emp+"/requests")).status_code == 401
        for fmt,magic in (("xlsx",b"PK"),("pdf",b"%PDF")):
            report=await c.get(ops+"/attendance-register/download/"+fmt,params={"company_id":co["id"],"month":prev.isoformat()[:7]})
            assert report.status_code == 200 and report.content.startswith(magic)


@pytest.mark.asyncio
async def test_phase2_client_isolation_overtime_lock_and_financial_drafts(store):
    from lib import shift_reminders as sr
    async with session() as owner, session() as verifier:
        await login(owner)
        co=await company(owner,"Phase 2 QA"); other=await company(owner,"Private QA")
        cid=co["id"]
        last=date.fromisoformat(today()).replace(day=1)-timedelta(days=1)
        # Choose a completed month even on the first day of the month.
        if date.fromisoformat(today()).day==1: last=last.replace(day=1)-timedelta(days=1)
        month=last.isoformat()[:7]; day=last.isoformat()
        p=await person(owner,cid,"Phase2 worker",employee_id="P2-TEST",start_date=day)
        route="/api/admin/operations"; base=route+"/attendance/access"; v2=base+"/phase2"; client="/api/admin/client-attendance"
        assert (await owner.put(base+"/schedule/config",params={"company_id":cid},json=sr.defaults())).status_code==200
        account=await owner.post("/api/admin/team",json={"name":"Site supervisor","username":"phase2.client","pin":"65432198","role":"client","company_ids":[cid]})
        assert account.status_code==200,account.text
        assert (await verifier.post("/api/admin/login",json={"username":"phase2.client","pin":"65432198"})).status_code==200
        assert (await verifier.get(client+"/companies")).json()==[{"id":cid,"name":co["name"]}]
        assert (await verifier.get(client+"/month",params={"company_id":other["id"],"month":month})).status_code==403
        assert (await verifier.get("/api/admin/payroll")).status_code==403
        body={"company_id":cid,"attendance_date":day,"rows":[{"assignment_id":p["id"],"status":"Present"}]}
        saved=await owner.put(route+"/attendance",json=body); assert saved.status_code==200,saved.text
        sheet=saved.json()
        approved=await owner.post(route+"/attendance/"+sheet["id"]+"/approve",json={"revision":sheet["revision"]});assert approved.status_code==200,approved.text
        ot={"company_id":cid,"attendance_date":day,"assignment_id":p["id"],"revision":approved.json()["revision"],"hours":"2.50","reason":"Verified overtime"}
        assert (await verifier.post(v2+"/overtime",json=ot)).status_code==403
        changed=await owner.post(v2+"/overtime",json=ot);assert changed.status_code==200,changed.text
        assert (await owner.post(v2+"/overtime",json=ot)).status_code==409
        lock={"company_id":cid,"month":month,"locked":True,"reason":"Reviewed register"}
        assert (await owner.post(base+"/management/period",json=lock)).status_code==409
        assert (await owner.get(v2+"/locked-draft",params={"company_id":cid,"month":month})).status_code==409
        report=(await verifier.get(client+"/month",params={"company_id":cid,"month":month})).json()
        assert report["rows"][0]["overtime_hours"]=="2.50"
        assert "salary" not in str(report["rows"])
        verify={"company_id":cid,"month":month,"fingerprint":report["fingerprint"],"decision":"Approved","reason":"Reviewed company register"}
        result=await verifier.post(client+"/verify",json=verify);assert result.status_code==200,result.text
        result=await owner.post(base+"/management/period",json=lock);assert result.status_code==200,result.text
        assert (await owner.post(v2+"/overtime",json={**ot,"revision":changed.json()["revision"]})).status_code==409
        d=await owner.get(v2+"/locked-draft",params={"company_id":cid,"month":month});assert d.status_code==200,d.text
        data=d.json();assert Decimal(data["billable_days"])==1 and Decimal(data["overtime_hours"])==Decimal("2.50")
        assert not store.payroll.records and not store.invoices.records
        refs={s["id"]:s["revision"] for s in data["attendance"]["sheets"]}
        payroll_body={"company_id":cid,"month":month,"attendance_refs":refs,"locked_attendance_refs":refs,"lines":[{"assignment_id":p["id"],"worked_days":"1","daily_rate":"500","overtime_hours":"2.5","overtime_rate":"100"}]}
        payroll_saved=await owner.post("/api/admin/payroll",json=payroll_body)
        assert payroll_saved.status_code==200,payroll_saved.text
        invoice_body={**invoice_payload(),"company_id":cid,"client_name":co["name"],"service_month":month,"locked_attendance_refs":refs}
        invoice_saved=await owner.post("/api/admin/invoices",json=invoice_body)
        assert invoice_saved.status_code==200,invoice_saved.text
        assert invoice_saved.json()["locked_attendance_refs"]==refs
        assert (await owner.post(base+"/management/period",json={**lock,"locked":False,"reason":"Correction necessary"})).status_code==200
        payload={"company_id":cid,"month":month,"locked_attendance_refs":refs,"lines":[{"assignment_id":p["id"],"worked_days":"1","daily_rate":"500"}]}
        assert (await owner.post("/api/admin/payroll",json=payload)).status_code==409
        assert (await owner.post("/api/admin/invoices",json={**invoice_body,"request_id":str(uuid4())})).status_code==409
        tomorrow=date.fromisoformat(today())+timedelta(days=1); week=tomorrow-timedelta(days=tomorrow.weekday())
        plan={"company_id":cid,"week_start":week.isoformat(),"entries":[{"assignment_id":p["id"],"attendance_date":tomorrow.isoformat(),"duty":"Night"}]}
        assert (await owner.put(v2+"/weekly-plan",json=plan)).status_code==200
        r=await owner.get(v2+"/weekly-plan",params={"company_id":cid,"week_start":week.isoformat()})
        assert r.status_code==200 and r.json()["people"][0]["days"][tomorrow.isoformat()]["duty"]=="Night"
        assert (await owner.put(v2+"/staffing-target",json={"company_id":cid,"target":5})).status_code==200
        alert=await owner.get(v2+"/alerts",params={"company_id":cid,"report_date":day})
        assert alert.status_code==200 and alert.json()["shortage"]==4


def test_phase2_authenticated_backup_integrity():
    from lib.automatic_backups import encrypt,decrypt
    from cryptography.exceptions import InvalidTag
    key=os.urandom(32); name="private/qa.bwsbak"; sample=b"synthetic backup data"
    encrypted=encrypt(sample,key,name)
    assert sample not in encrypted and decrypt(encrypted,key,name)==sample
    with pytest.raises(InvalidTag): decrypt(encrypted[:-1]+bytes([encrypted[-1]^1]),key,name)
    with pytest.raises(InvalidTag): decrypt(encrypted,os.urandom(32),name)
    with pytest.raises(InvalidTag): decrypt(encrypted,key,"other")


def test_backup_upload_reads_in_chunks_and_rejects_corrupted_readback(monkeypatch):
    from lib import automatic_backups as auto

    class BoundedRead(io.BytesIO):
        def read(self, size=-1):
            assert 0 < size <= backups.CHUNK_SIZE
            return super().read(size)

    class Storage:
        corrupted = False

        def put_object(self, **request):
            self.encrypted = b"".join(iter(lambda: request["Body"].read(backups.CHUNK_SIZE), b""))

        def get_object(self, **request):
            data = self.encrypted
            if self.corrupted:
                data = data[:-1] + bytes([data[-1] ^ 1])
            return {"Body": BoundedRead(data)}

    fake = Storage()
    monkeypatch.setattr(auto, "storage", lambda: (fake, "qa"))
    raw = os.urandom(backups.CHUNK_SIZE * 3 + 1)
    name = "private/qa.bwsbak"
    key = os.urandom(32)
    auto.save_object(name, BoundedRead(raw), key)
    assert auto.decrypt(fake.encrypted, key, name) == raw
    fake.corrupted = True
    with pytest.raises(ValueError, match="Backup readback failed"):
        auto.save_object(name, BoundedRead(raw), key)


@pytest.mark.asyncio
async def test_phase2_backup_export_recovery_round_trip(store,monkeypatch):
    from lib import automatic_backups as auto,shift_reminders as sr
    from botocore.exceptions import ClientError
    from lib.ledger import today
    class FakeStorage:
        def __init__(self): self.records={}
        def head_object(self,**kw):
            if kw["Key"] not in self.records: raise ClientError({"Error":{"Code":"404"}},"HeadObject")
        def put_object(self,**kw):
            assert not isinstance(kw["Body"], bytes)
            data = kw["Body"].read()
            assert len(data) == kw["ContentLength"]
            self.records[kw["Key"]] = (data, kw["Metadata"])
        def get_object(self,**kw):
            body,metadata=self.records[kw["Key"]]
            return {"Body":io.BytesIO(body),"Metadata":metadata}
    fake=FakeStorage();monkeypatch.setattr(auto,"storage",lambda:(fake,"qa"))
    monkeypatch.setenv("BWS_BACKUP_KEY","ab"*32);monkeypatch.setenv("R2_BUCKET","qa");monkeypatch.setenv("R2_ENDPOINT","https://test.invalid")
    async with session() as c:
        await login(c)
        co=await company(c,"Private Backup QA")
        await store.invoice_companies.insert_one({"id": "archived-billing-qa", "name": "Archived Billing QA", "archived": True})
        await c.put("/api/admin/operations/attendance/access/schedule/config",params={"company_id":co["id"]},json=sr.defaults())
        await c.put("/api/admin/operations/attendance/access/phase2/staffing-target",json={"company_id":co["id"],"target":7})
        a=await auto.run_backup()
        assert a["date"]==today() and not a["already_exists"]
        assert (await auto.run_backup())["already_exists"]
        raw=auto.recover_backup(today())
        _,data=backups.read_archive(raw)
        from scripts.verify_recovery import compare_live
        assert await compare_live(data) == []
        # Equal counts must not hide a changed field.
        original = data["invoice_companies"][0]["name"]
        data["invoice_companies"][0]["name"] = "Older invoice company"
        assert await compare_live(data) == ["invoice_companies"]
        data["invoice_companies"][0]["name"] = original
        assert any(r["id"]==co["id"] and r["staffing_target"]==7 for r in data["attendance_shift_configs"])
        assert any(r["id"] == "archived-billing-qa" and r["archived"] for r in data["invoice_companies"])
        downloaded=await c.get("/api/admin/backups/automatic/"+today()+"/download")
        assert downloaded.status_code==200 and downloaded.content==raw
        # Simulate a removed schedule record in the isolated fake database only.
        await store.attendance_shift_configs.delete_one({"_id":co["id"]})
        files={"file":("qa.zip",raw,"application/zip")}
        preview=await c.post("/api/admin/backups/inspect",files=files)
        assert preview.status_code==200 and preview.json()["counts"]["attendance_shift_configs"]["new"]==1
        restored=await c.post("/api/admin/backups/restore",files=files,data={"sha256":preview.json()["sha256"]})
        assert restored.status_code==200,restored.text
        assert (await store.attendance_shift_configs.find_one({"_id":co["id"]}))["staffing_target"]==7
        async with session() as unauthed:
            assert (await unauthed.get("/api/admin/backups/automatic/"+today()+"/download")).status_code==401

@pytest.mark.asyncio
async def test_phase2_absence_streak_excludes_planned_days_off(store):
    from lib import shift_reminders as sr
    async with session() as c:
        await login(c);co=await company(c,"Absence streak QA");cid=co["id"]
        last=date.fromisoformat(today())-timedelta(days=1)
        first=last-timedelta(days=2)
        worker=await person(c,cid,"QA Absentee",start_date=first.isoformat())
        root="/api/admin/operations";access=root+"/attendance/access"
        cfg=sr.defaults();cfg["holidays"]=[(first+timedelta(days=1)).isoformat()]
        assert (await c.put(access+"/schedule/config",params={"company_id":cid},json=cfg)).status_code==200
        for day in (first,last):
            response=await c.put(root+"/attendance",json={"company_id":cid,"attendance_date":day.isoformat(),"rows":[{"assignment_id":worker["id"],"status":"Absent"}]})
            assert response.status_code==200,response.text
            sheet=response.json()
            assert (await c.post(root+"/attendance/"+sheet["id"]+"/approve",json={"revision":sheet["revision"]})).status_code==200
        response=await c.get(access+"/phase2/alerts",params={"company_id":cid,"report_date":last.isoformat()})
        assert response.status_code==200,response.text
        assert response.json()["absence_alerts"][0]["dates"]==[last.isoformat(),first.isoformat()]


@pytest.mark.asyncio
async def test_all_month_open_invoices_reconcile_to_overview(store):
    store.invoices.records = [
        {"id": "i1", "invoice_number": "FIRST", "client_name": "Factory", "service_month": "2023-01",
         "totals": {"total": "125.80"}, "opening_paid_amount": "25.30", "due_date": "2023-02-01"},
        {"id": "i2", "invoice_number": "SECOND", "client_name": "Factory", "totals": {"total": "20"},
         "payments": [{"amount": "5", "payment_date": today()}, {"amount": "15", "voided_at": today()}]},
        {"id": "i3", "invoice_number": "PAID", "client_name": "Factory", "totals": {"total": "90"},
         "payment_status": "Paid"},
    ]
    async with session() as c:
        await login(c)
        data = (await c.get("/api/admin/operations/overview")).json()
        assert [row["number"] for row in data["open_invoices"]] == ["FIRST", "SECOND"]
        assert sum(Decimal(row["balance"]) for row in data["open_invoices"]) == Decimal(data["outstanding"]) == Decimal("115.50")
        assert data["overdue"] == "100.50"


@pytest.mark.asyncio
async def test_isolated_archive_recovery_with_financial_records_and_attachments(store, monkeypatch):
    """Restore a synthetic business into an independent empty store, then retry."""
    from scripts.verify_recovery import check_manifest, compare
    async with session() as c:
        await login(c)
        co = await company(c)
        worker = await person(c, co["id"])
        await payrun(c, co["id"], [worker])
        invoice = await bill(c, co["id"])
        receipt = await c.post(f"/api/admin/operations/invoices/{invoice['id']}/payments", json=payment(1, "15.50"))
        assert receipt.status_code == 200
        path = f"/api/admin/operations/documents/{uuid4()}"
        doc = await c.put(path, json={"worker_id": worker["worker_id"], "title": "Test certificate"})
        assert doc.status_code == 200
        certificate = b"%PDF-1.4\nSynthetic document"
        upload = await c.post(path + "/file?revision=1", files={"file": ("certificate.pdf", certificate, "application/pdf")})
        assert upload.status_code == 200
        await store.workers.update_one({"id": worker["worker_id"]}, {"$set": {"resume_filename": "test.pdf"}})
        await store.resume_files.insert_one({"worker_id": worker["worker_id"], "filename": "test.pdf",
                                             "content_type": "application/pdf", "data": b"%PDF-1.4\nSynthetic resume"})
        archive = await c.get("/api/admin/backups/download")
        assert archive.status_code == 200
        manifest, data = backups.read_archive(archive.content)
        check_manifest(manifest, data)
        source = {name: copy.deepcopy(store[name].records) for name in backups.COLLECTIONS}
        recovery = BaseDatabase()
        for name in backups.COLLECTIONS:
            setattr(recovery, name, Collection())
        monkeypatch.setattr(backups, "db", recovery)
        files = {"file": ("recovery.zip", archive.content, "application/zip")}
        preview = await c.post("/api/admin/backups/inspect", files=files)
        assert preview.status_code == 200 and preview.json()["missing_resumes"] == 0
        for attempt in range(2):
            result = await c.post("/api/admin/backups/restore", files=files, data={"sha256": preview.json()["sha256"]})
            assert result.status_code == 200
            if attempt:
                assert result.json()["added"] == 0
            assert await compare(recovery, data) == []
        assert recovery.documents.records[0]["file_data"] == certificate
        assert recovery.resume_files.records[0]["data"] == b"%PDF-1.4\nSynthetic resume"
        assert all(store[name].records == source[name] for name in backups.COLLECTIONS if name != "audit_events")
