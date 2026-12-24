"""Employee self-service check-in/out backed by the shared attendance register."""

import hashlib
import hmac
import re
import secrets
from datetime import date, datetime, timedelta, timezone
from contextlib import AsyncExitStack
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator

from lib.auth import _hash_pin, require_owner
from lib.db import db
from lib.ledger import today
from lib import shift_reminders as sr
from models.operations import WorkingShift
from routers.operations import (
    CONFLICT,
    active_on,
    attendance_row_payroll_ready,
    clean,
    key,
    roster,
    write_record,
)

router = APIRouter(prefix="/employee-attendance")
admin_router = APIRouter(prefix="/admin/operations/attendance/access", dependencies=[Depends(require_owner)])

EMPLOYEE_SESSION_SECONDS = 24 * 60 * 60
MAX_LOGIN_ATTEMPTS = 8
LOGIN_WINDOW = timedelta(minutes=15)
CheckoutAction = Literal["check_out", "check_out_half_day"]
DirectStatus = Literal["Present", "Absent", "Half-day"]
AttendanceAction = Literal["check_in", "report_absent", "mark_status", CheckoutAction]


class EmployeeModel(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class EmployeeLoginInput(EmployeeModel):
    employee_id: str = Field(min_length=1, max_length=80)
    pin: str = Field(pattern=r"^\d{6}$")

    @field_validator("employee_id")
    @classmethod
    def employee_id_required(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter your employee ID")
        return value


class EmployeePinInput(EmployeeModel):
    pin: str = Field(pattern=r"^\d{6}$")


class CheckInInput(EmployeeModel):
    shift: WorkingShift


class ReportAbsentInput(EmployeeModel):
    attendance_date: date


class MarkStatusInput(EmployeeModel):
    attendance_date: date
    status: DirectStatus


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _attempt_id(request: Request, employee_id: str) -> str:
    ip = request.client.host if request.client else "unknown"
    return hashlib.sha256(f"{ip}|{employee_id.casefold()}".encode()).hexdigest()


async def _active_company(assignment: dict) -> bool:
    if assignment.get("company_archived"):
        return False
    company = await db.clients.find_one({"id": assignment["client_id"], "archived": {"$ne": True}}, {"_id": 0, "id": 1})
    return bool(company)


async def _employee_candidates(employee_id: str) -> list[dict]:
    employee_id = employee_id.strip()
    rows = await db.assignments.find({"employee_id_key": employee_id.casefold()}, {"_id": 0}).to_list(25)
    if not rows:
        rows = await db.assignments.find(
            {"employee_id": {"$regex": rf"^{re.escape(employee_id)}$", "$options": "i"}}, {"_id": 0},
        ).to_list(25)
    day = today()
    return [row for row in rows if active_on(row, day) and await _active_company(row)]


async def require_employee(request: Request) -> None:
    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(401, "Please sign in again")
    now = datetime.now(timezone.utc)
    session = await db.employee_attendance_sessions.find_one({
        "token_hash": _token_hash(token.strip()), "expires_at": {"$gt": now},
    })
    if not session:
        raise HTTPException(401, "Session expired. Please sign in again")
    assignment = await db.assignments.find_one({"id": session["assignment_id"]}, {"_id": 0})
    if (
        not assignment
        or not assignment.get("attendance_access_enabled")
        or assignment.get("attendance_access_version", 0) != session.get("access_version", 0)
        or not active_on(assignment, today())
        or not await _active_company(assignment)
    ):
        await db.employee_attendance_sessions.delete_one({"token_hash": session["token_hash"]})
        raise HTTPException(401, "Attendance access is no longer active. Contact your manager.")
    request.state.employee = assignment
    request.state.employee_session = session


def _snapshot(person: dict) -> dict:
    return {
        "assignment_id": person["id"], "full_name": person["full_name"],
        "worker_id": person.get("worker_id"), "employee_id": person.get("employee_id"),
        "role": person.get("role") or "", "shift": person.get("shift") or "General",
        "status": "Unmarked", "overtime_hours": "0",
    }


def _employee_row(sheet: dict, assignment_id: str) -> dict | None:
    return next((row for row in sheet.get("rows", []) if row.get("assignment_id") == assignment_id), None)


def _open_punch(sheet: dict, row: dict) -> bool:
    return (
        sheet.get("status") == "Draft"
        and row.get("status") in {"Present", "Half-day"}
        and bool(row.get("check_in_at"))
        and not row.get("check_out_at")
    )


def _state(sheet: dict | None, row: dict | None, fallback_date: str) -> dict:
    if not sheet or not row:
        return {
            "attendance_date": fallback_date, "state": "not_checked_in", "status": "Unmarked",
            "shift": None, "check_in_at": None, "check_out_at": None, "payroll_ready": False, "overtime_hours": "0",
        }
    payroll_ready = attendance_row_payroll_ready(sheet, row)
    status = row.get("status", "Unmarked")
    if _open_punch(sheet, row):
        state = "checked_in"
    elif status != "Unmarked" or payroll_ready or row.get("check_in_at") or row.get("check_out_at"):
        state = "completed"
    else:
        state = "not_checked_in"
    return {
        "attendance_date": sheet["attendance_date"], "state": state, "status": status,
        "shift": row.get("shift") or "General", "check_in_at": row.get("check_in_at"),
        "check_out_at": row.get("check_out_at"), "payroll_ready": payroll_ready, "overtime_hours": str(row.get("overtime_hours", "0")),
    }


async def _dashboard(assignment: dict) -> dict:
    current_day = today()
    current_date = date.fromisoformat(current_day)
    start = (current_date - timedelta(days=13)).isoformat()
    yesterday = (current_date - timedelta(days=1)).isoformat()
    sheets = await db.attendance.find(
        {"company_id": assignment["client_id"], "attendance_date": {"$gte": start, "$lte": current_day}}, {"_id": 0},
    ).sort("attendance_date", -1).to_list(14)
    recent = []
    active = None
    today_item = None
    schedule = await _employee_schedule(assignment)
    target_day = schedule["attendance_date"]
    for sheet in sheets:
        row = _employee_row(sheet, assignment["id"])
        if not row:
            continue
        item = _state(sheet, row, current_day)
        if item["state"] == "checked_in" and active is None and sheet["attendance_date"] >= yesterday:
            active = item
        if sheet["attendance_date"] == target_day:
            today_item = item
        if item["status"] != "Unmarked" or item["check_in_at"]:
            recent.append(item)
    return {
        "employee": {
            "assignment_id": assignment["id"], "employee_id": assignment.get("employee_id"),
            "full_name": assignment["full_name"], "company_name": assignment.get("company_name") or "",
            "role": assignment.get("role") or "", "assigned_shift": assignment.get("shift") or "General",
        },
        "server_date": current_day,
        "worksite": (await db.settings.find_one({"_id":"site:"+assignment["client_id"]}) or {}).get("site"),
        "today": active or today_item or _state(None, None, target_day),
        "schedule": schedule,
        "recent": recent,
    }


async def _recent_sheets(assignment: dict) -> list[dict]:
    current_day = date.fromisoformat(today())
    return await db.attendance.find({
        "company_id": assignment["client_id"],
        "attendance_date": {"$gte": (current_day - timedelta(days=1)).isoformat(), "$lte": current_day.isoformat()},
    }, {"_id": 0}).sort("attendance_date", -1).to_list(2)


async def _change_attendance(
    assignment: dict, attendance_date: str, action: AttendanceAction, shift: WorkingShift | None = None,
    direct_status: DirectStatus | None = None,
) -> None:
    sheet_id = key("attendance", assignment["client_id"], attendance_date)
    for attempt in range(3):
        sheet = await db.attendance.find_one({"id": sheet_id}, {"_id": 0})
        if not sheet:
            if action in {"check_out", "check_out_half_day"}:
                raise HTTPException(409, "Check in before checking out")
            people = await roster(assignment["client_id"], attendance_date)
            company = await db.clients.find_one({"id": assignment["client_id"], "archived": {"$ne": True}})
            if not company or assignment["id"] not in {person["id"] for person in people}:
                raise HTTPException(409, "You are not active in this company's workforce today")
            sheet = {
                "company_id": assignment["client_id"], "company_name": company["name"],
                "attendance_date": attendance_date, "rows": [_snapshot(person) for person in people],
                "notes": "", "status": "Draft", "approved_by": None, "approved_at": None,
            }
            revision = None
        else:
            revision = sheet["revision"]
        row = _employee_row(sheet, assignment["id"])
        if not row:
            raise HTTPException(409, "Your workforce record changed. Contact your manager.")
        # Retrying a successful direct submission is safe if the network response was lost.
        if action == "mark_status" and row.get("status") == direct_status and row.get("attendance_auto_approved_at"):
            return
        if sheet.get("status") == "Approved":
            raise HTTPException(409, "Attendance is already approved. Contact your manager for a correction.")
        if action == "mark_status":
            if attendance_date != (await _employee_schedule(assignment))["attendance_date"]:
                raise HTTPException(409, "The attendance date changed. Refresh and try again.")
            if row.get("status", "Unmarked") != "Unmarked" or row.get("check_in_at") or row.get("check_out_at"):
                raise HTTPException(409, "Attendance is already recorded. Contact your manager for a correction.")
            if direct_status is None:
                raise HTTPException(422, "Select Present, Absent or Half-day")
            row.update(status=direct_status, overtime_hours="0",
                       shift=shift or row.get("shift") or "General",
                       attendance_auto_approved_at=datetime.now(timezone.utc).isoformat())
            # Never approve the entire sheet while other employees have missing or draft rows.
            if all(r.get("attendance_auto_approved_at") and r.get("status") in {"Present", "Absent", "Half-day"} for r in sheet["rows"]):
                sheet.update(status="Approved", approved_by="Employee self-service (automatic)",
                             approved_at=datetime.now(timezone.utc).isoformat())
        elif action in {"check_in", "report_absent"}:
            if row.get("status", "Unmarked") != "Unmarked" or row.get("check_in_at") or row.get("check_out_at"):
                raise HTTPException(409, "Attendance is already recorded for this day. Contact your manager for a correction.")
            row.update(status="Present" if action == "check_in" else "Absent", overtime_hours="0")
            if action == "check_in":
                row.update(
                    shift=shift or assignment.get("shift") or "General",
                    check_in_at=datetime.now(timezone.utc).isoformat(),
                )
        else:
            if not _open_punch(sheet, row):
                raise HTTPException(409, "Your check-in has changed. Reload attendance or contact your manager.")
            if action == "check_out_half_day":
                row["status"] = "Half-day"
            row["check_out_at"] = datetime.now(timezone.utc).isoformat()
        row["attendance_source"] = "Employee self-service"
        values = {field: value for field, value in clean(sheet).items() if field not in {"id", "revision", "created_at", "updated_at"}}
        try:
            await write_record("attendance", sheet_id, values, revision, actor="Employee " + (assignment.get("employee_id") or assignment["id"]), action=action)
            return
        except HTTPException as error:
            if error.status_code != 409 or attempt == 2:
                raise
    raise HTTPException(409, CONFLICT)


@admin_router.get("")
async def list_employee_access(company_id: str):
    if not await db.clients.find_one({"id": company_id, "archived": {"$ne": True}}, {"_id": 0, "id": 1}):
        raise HTTPException(404, "Company not found")
    assignments = await db.assignments.find({"client_id": company_id}, {"_id": 0}).sort("full_name", 1).to_list(2001)
    if len(assignments) > 2000:
        raise HTTPException(422, "Attendance supports up to 2000 employees per company")
    day = today()
    employees = []
    for row in assignments:
        start = row.get("start_date")
        upcoming = start if start and start > day else None
        if upcoming and row.get("status", "Active") != "Active":
            continue
        if not active_on(row, upcoming or day):
            continue
        employees.append({
            "assignment_id": row["id"], "full_name": row["full_name"], "employee_id": row.get("employee_id"),
            "role": row.get("role") or "", "shift": row.get("shift") or "General",
            "access_enabled": bool(row.get("attendance_access_enabled") and row.get("attendance_pin_hash")),
            "upcoming_start_date": upcoming,
        })
    return employees


@admin_router.put("/{assignment_id}")
async def set_employee_pin(assignment_id: str, payload: EmployeePinInput):
    assignment = await db.assignments.find_one({"id": assignment_id})
    if not assignment or not await _active_company(assignment):
        raise HTTPException(404, "Employee not found")
    if not assignment.get("employee_id"):
        raise HTTPException(422, "Add an employee ID in Company Workforce before enabling access")
    salt = secrets.token_hex(16)
    await db.assignments.update_one({"id": assignment_id}, {
        "$set": {
            "attendance_pin_salt": salt, "attendance_pin_hash": _hash_pin(payload.pin, salt),
            "attendance_access_enabled": True,
        },
        "$inc": {"attendance_access_version": 1},
    })
    await db.employee_attendance_sessions.delete_many({"assignment_id": assignment_id})
    return {"ok": True, "assignment_id": assignment_id, "access_enabled": True}


@admin_router.delete("/{assignment_id}")
async def disable_employee_access(assignment_id: str):
    assignment = await db.assignments.find_one({"id": assignment_id})
    if not assignment:
        raise HTTPException(404, "Employee not found")
    await db.assignments.update_one({"id": assignment_id}, {
        "$set": {"attendance_access_enabled": False},
        "$unset": {"attendance_pin_salt": "", "attendance_pin_hash": ""},
        "$inc": {"attendance_access_version": 1},
    })
    await db.employee_attendance_sessions.delete_many({"assignment_id": assignment_id})
    return {"ok": True, "assignment_id": assignment_id, "access_enabled": False}


@router.post("/login")
async def employee_login(payload: EmployeeLoginInput, request: Request):
    now = datetime.now(timezone.utc)
    attempt_id = _attempt_id(request, payload.employee_id)
    await db.employee_login_attempts.delete_many({"id": attempt_id, "expires_at": {"$lte": now}})
    attempt = await db.employee_login_attempts.find_one({"id": attempt_id, "expires_at": {"$gt": now}})
    if attempt and attempt.get("count", 0) >= MAX_LOGIN_ATTEMPTS:
        raise HTTPException(429, "Too many attempts. Try again in 15 minutes.")
    candidates = await _employee_candidates(payload.employee_id)
    valid = []
    checked_hash = False
    for candidate in candidates:
        salt, pin_hash = candidate.get("attendance_pin_salt"), candidate.get("attendance_pin_hash")
        if not salt or not pin_hash:
            continue
        checked_hash = True
        pin_matches = hmac.compare_digest(_hash_pin(payload.pin, salt), pin_hash)
        if candidate.get("attendance_access_enabled") and pin_matches:
            valid.append(candidate)
    if not checked_hash:
        _hash_pin(payload.pin, "00" * 16)
    if len(valid) != 1:
        await db.employee_login_attempts.update_one(
            {"id": attempt_id}, {"$inc": {"count": 1}, "$set": {"expires_at": now + LOGIN_WINDOW}}, upsert=True,
        )
        raise HTTPException(401, "Invalid employee ID or PIN")
    await db.employee_login_attempts.delete_many({"id": attempt_id})
    assignment = valid[0]
    token = secrets.token_urlsafe(32)
    await db.employee_attendance_sessions.insert_one({
        "_id": _token_hash(token), "token_hash": _token_hash(token), "assignment_id": assignment["id"],
        "access_version": assignment.get("attendance_access_version", 0), "created_at": now,
        "expires_at": now + timedelta(seconds=EMPLOYEE_SESSION_SECONDS),
    })
    return {"ok": True, "token": token, "expires_in": EMPLOYEE_SESSION_SECONDS}


@router.get("/me", dependencies=[Depends(require_employee)])
async def employee_me(request: Request):
    return await _dashboard(request.state.employee)


async def _open_sheet(assignment: dict) -> dict | None:
    for sheet in await _recent_sheets(assignment):
        row = _employee_row(sheet, assignment["id"])
        if row and _open_punch(sheet, row):
            return sheet
    return None


@router.post("/mark-status", dependencies=[Depends(require_employee)])
async def employee_mark_status(payload: MarkStatusInput, request: Request):
    assignment = request.state.employee
    day = payload.attendance_date.isoformat()
    schedule = await _employee_schedule(assignment)
    if day != schedule["attendance_date"]:
        raise HTTPException(409, "The attendance date changed. Refresh and try again.")
    if schedule["duty"] in {"Off", "Leave", "Rotational"}:
        raise HTTPException(409, "No working shift assigned for this date. Select your shift or contact your manager.")
    if await _open_sheet(assignment):
        raise HTTPException(409, "Contact your manager to close the earlier open shift first.")
    await _change_attendance(assignment, day, "mark_status", shift=schedule["duty"] if schedule["duty"] in sr.DEFAULT_TIMES else None, direct_status=payload.status)
    return await _dashboard(assignment)


@router.post("/check-in", dependencies=[Depends(require_employee)])
async def employee_check_in(payload: CheckInInput, request: Request):
    assignment = request.state.employee
    open_sheet = await _open_sheet(assignment)
    if open_sheet:
        raise HTTPException(409, f"You are already checked in for {open_sheet['attendance_date']}")
    await _change_attendance(assignment, today(), "check_in", payload.shift)
    return await _dashboard(assignment)


@router.post("/report-absent", dependencies=[Depends(require_employee)])
async def employee_report_absent(payload: ReportAbsentInput, request: Request):
    assignment = request.state.employee
    attendance_date = payload.attendance_date.isoformat()
    if attendance_date != today():
        raise HTTPException(409, "The attendance date has changed. Reload and try again.")
    if await _open_sheet(assignment):
        raise HTTPException(409, "An open shift must be checked out before reporting an absence.")
    await _change_attendance(assignment, attendance_date, "report_absent")
    return await _dashboard(assignment)


async def _submit_checkout(assignment: dict, action: CheckoutAction) -> dict:
    open_sheet = await _open_sheet(assignment)
    if not open_sheet:
        raise HTTPException(409, "Check in before checking out")
    await _change_attendance(assignment, open_sheet["attendance_date"], action)
    return await _dashboard(assignment)


@router.post("/check-out", dependencies=[Depends(require_employee)])
async def employee_check_out(request: Request):
    return await _submit_checkout(request.state.employee, "check_out")


@router.post("/check-out/half-day", dependencies=[Depends(require_employee)])
async def employee_check_out_half_day(request: Request):
    return await _submit_checkout(request.state.employee, "check_out_half_day")


@router.post("/logout", dependencies=[Depends(require_employee)])
async def employee_logout(request: Request):
    await db.employee_attendance_sessions.delete_one({"token_hash": request.state.employee_session["token_hash"]})
    return {"ok": True}



# Reminder devices have a separate, read-only credential. They cannot sign attendance,
# read the employee dashboard, payroll, or any other admin/employee data.
async def _schedule_config(company_id):
    doc = await db.attendance_shift_configs.find_one({"_id": company_id}, {"_id": 0})
    return doc.get("config") if doc else None


async def _shift_override(assignment, day):
    return await db.attendance_shift_overrides.find_one({
        "_id": key("shift", assignment["id"], day.isoformat()), "company_id": assignment["client_id"]
    })


async def _duty(assignment, day, config):
    if not active_on(assignment, day.isoformat()):
        return "Off"
    duty = sr.duty_for(assignment, day, config, await _shift_override(assignment, day))
    # Selecting a shift must work even before a company sets its reminder timings.
    return (assignment.get("shift") or "General") if duty == "Unconfigured" else duty


async def _employee_schedule(assignment, now=None):
    now = now or datetime.now(sr.IST)
    config = await _schedule_config(assignment["client_id"])
    yesterday = now.date() - timedelta(days=1)
    previous = await _duty(assignment, yesterday, config)
    day = sr.selected_day(now, sr.shift_window(yesterday, previous, config))
    duty = previous if day == yesterday else await _duty(assignment, day, config)
    window = sr.shift_window(day, duty, config)
    override = await _shift_override(assignment, day)
    manager_locked = bool(override and override.get("source") != "employee" and override.get("duty") != "Default")
    self_select = (day == now.date() and duty in {*sr.DEFAULT_TIMES, "Rotational"}
                   and not manager_locked and (not config or config.get("allow_self_select", True)))
    return {"attendance_date": day.isoformat(), "duty": duty,
            "start": window[0].strftime("%H:%M") if window else None,
            "end": window[1].strftime("%H:%M") if window else None,
            "ends_next_day": bool(window and window[1].date() != day),
            "self_select": bool(self_select),
            "manager_locked": manager_locked,
            "configured": bool(config)}


async def _scheduled_status(assignment, day):
    sheet = await db.attendance.find_one({"company_id": assignment["client_id"], "attendance_date": day}, {"_id": 0})
    row = _employee_row(sheet, assignment["id"]) if sheet else None
    return row.get("status", "Unmarked") if row else "Unmarked"


async def _require_company(company_id):
    if not await db.clients.find_one({"id": company_id, "archived": {"$ne": True}}, {"_id": 0, "id": 1}):
        raise HTTPException(404, "Company not found")


@admin_router.get("/schedule/config")
async def get_shift_config(company_id: str):
    await _require_company(company_id)
    config = await _schedule_config(company_id)
    return {"configured": bool(config), "config": config or sr.defaults()}


@admin_router.put("/schedule/config")
async def save_shift_config(company_id: str, payload: sr.CompanySchedule):
    await _require_company(company_id)
    config = payload.model_dump(mode="json")
    await db.attendance_shift_configs.update_one({"_id": company_id}, {"$set": {"config": config}}, upsert=True)
    return {"configured": True, "config": config}


@admin_router.get("/schedule/roster")
async def shift_roster(company_id: str, attendance_date: date):
    await _require_company(company_id)
    day = attendance_date.isoformat()
    config = await _schedule_config(company_id)
    people = await roster(company_id, day)
    sheet = await db.attendance.find_one({"company_id": company_id, "attendance_date": day}, {"_id": 0})
    statuses = {r["assignment_id"]: r.get("status", "Unmarked") for r in (sheet or {}).get("rows", [])}
    overrides = await db.attendance_shift_overrides.find({"company_id": company_id, "attendance_date": day}).to_list(2000)
    duties = {r["assignment_id"]: r for r in overrides}
    return [{"assignment_id": p["id"], "full_name": p["full_name"], "employee_id": p.get("employee_id"),
             "default_shift": p.get("shift") or "General",
             "duty": sr.duty_for(p, attendance_date, config, duties.get(p["id"])),
             "status": statuses.get(p["id"], "Unmarked"),
             "access_enabled": bool(p.get("attendance_access_enabled"))} for p in people]


@admin_router.put("/schedule/bulk")
async def assign_shift_bulk(company_id: str, payload: sr.BulkDuty):
    await _require_company(company_id)
    if not await _schedule_config(company_id):
        raise HTTPException(409, "Save company shift timings first.")
    ids = list(set(payload.assignment_ids))
    people = await db.assignments.find({"client_id": company_id, "id": {"$in": ids}}).to_list(200)
    if len(people) != len(ids):
        raise HTTPException(422, "All employees must belong to this company")
    months = sorted({(payload.start_date + timedelta(days=i)).isoformat()[:7] for i in range((payload.end_date-payload.start_date).days+1)})
    async with AsyncExitStack() as stack:
        for month in months:
            await stack.enter_async_context(period_guard(db, company_id, month))
        count = 0
        day = payload.start_date
        while day <= payload.end_date:
            day_str = day.isoformat()
            for person in people:
                if not active_on(person, day_str):
                    continue
                record_id = key("shift", person["id"], day_str)
                if payload.duty == "Default":
                    await db.attendance_shift_overrides.delete_one({"_id": record_id})
                else:
                    await db.attendance_shift_overrides.update_one({"_id": record_id}, {"$set": {
                        "company_id": company_id, "assignment_id": person["id"], "attendance_date": day_str,
                        "duty": payload.duty, "source": "admin",
                    }}, upsert=True)
                count += 1
            day += timedelta(days=1)
    return {"updated": count}


class ManualReminder(EmployeeModel):
    assignment_ids: list[str] = Field(min_length=1, max_length=200)


@admin_router.put("/schedule/remind")
async def queue_reminder(company_id: str, payload: ManualReminder):
    await _require_company(company_id)
    ids = list(set(payload.assignment_ids))
    people = await db.assignments.find({"client_id": company_id, "id": {"$in": ids}}).to_list(200)
    if len(people) != len(ids):
        raise HTTPException(422, "All employees must belong to this company")
    count = 0
    for person in people:
        schedule = await _employee_schedule(person)
        day = schedule["attendance_date"]
        if not person.get("attendance_access_enabled") or schedule["duty"] not in sr.DEFAULT_TIMES:
            continue
        if await _scheduled_status(person, day) != "Unmarked":
            continue
        await db.attendance_manual_reminders.update_one({"_id": person["id"]}, {"$set": {
            "attendance_date": day, "event_id": secrets.token_urlsafe(12),
            "expires_at": datetime.now(timezone.utc) + timedelta(hours=2),
        }}, upsert=True)
        count += 1
    return {"queued": count}


@router.post("/select-shift", dependencies=[Depends(require_employee)])
async def employee_select_shift(payload: sr.SelfShift, request: Request):
    person = request.state.employee
    schedule = await _employee_schedule(person)
    day = payload.attendance_date.isoformat()
    if not schedule["self_select"] or day != schedule["attendance_date"]:
        raise HTTPException(409, "Your manager controls this shift.")
    if await _scheduled_status(person, day) != "Unmarked":
        raise HTTPException(409, "Attendance is already recorded.")
    record_id = key("shift", person["id"], day)
    from pymongo.errors import DuplicateKeyError
    # Employee choices can be corrected before attendance is submitted. The
    # conditional write and unique _id never overwrite an admin's assignment.
    update = await db.attendance_shift_overrides.update_one(
        {"_id": record_id, "company_id": person["client_id"], "source": "employee"},
        {"$set": {"duty": payload.shift}},
    )
    if not update.matched_count:
        try:
            await db.attendance_shift_overrides.insert_one({"_id": record_id, "company_id": person["client_id"],
              "assignment_id": person["id"], "attendance_date": day, "duty": payload.shift, "source": "employee"})
        except DuplicateKeyError:
            raise HTTPException(409, "Your shift assignment changed. Refresh attendance.")
    return await _dashboard(person)


@router.post("/reminder-device", dependencies=[Depends(require_employee)])
async def register_reminder_device(request: Request):
    person = request.state.employee
    token = secrets.token_urlsafe(32)
    await db.attendance_reminder_devices.update_one({"_id": person["id"]}, {"$set": {
        "token_hash": _token_hash(token), "assignment_id": person["id"],
        "access_version": person.get("attendance_access_version", 0),
        "expires_at": datetime.now(timezone.utc) + timedelta(days=90),
    }}, upsert=True)
    return {"token": token}


@router.get("/reminders")
async def employee_reminders(request: Request):
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "Reminder device not registered")
    now = datetime.now(timezone.utc)
    device = await db.attendance_reminder_devices.find_one({"token_hash": _token_hash(token), "expires_at": {"$gt": now}})
    if not device:
        raise HTTPException(401, "Reminder registration expired")
    person = await db.assignments.find_one({"id": device["assignment_id"]}, {"_id": 0})
    if not person or not person.get("attendance_access_enabled") or person.get("attendance_access_version", 0) != device["access_version"] or not active_on(person, today()) or not await _active_company(person):
        raise HTTPException(401, "Reminder registration no longer active")
    schedule = await _employee_schedule(person, now.astimezone(sr.IST))
    day, duty = schedule["attendance_date"], schedule["duty"]
    status = await _scheduled_status(person, day)
    event = None
    manual_event = None
    if status == "Unmarked" and duty in sr.DEFAULT_TIMES:
        config = await _schedule_config(person["client_id"])
        stage = sr.reminder_stage(now.astimezone(sr.IST), sr.shift_window(date.fromisoformat(day), duty, config), config)
        manual = await db.attendance_manual_reminders.find_one({"_id": person["id"], "attendance_date": day, "expires_at": {"$gt": now}})
        if manual:
            manual_event = {"id": "manual:" + manual["event_id"], "message": "Your manager requests your attendance. Please update it."}
        if stage:
            event = {"id": f"{day}:{duty}:{stage}", "message": "Your shift has started. Please mark attendance." if stage == "first" else "Your shift is ending soon. Please mark attendance."}
    await _remember_notice(person, day, event)
    await _remember_notice(person, day, manual_event)
    return {"schedule": schedule, "pending": status == "Unmarked", "event": event, "manual": manual_event}


# Attendance management is deliberately owner-only; employee routes use the
# authenticated assignment, never a company or employee ID supplied by the client.
from calendar import monthrange
from lib.attendance_management import period_guard, period_id, utcnow
from routers.operations import company, attendance_review_issues
from fastapi import Query


def _month_days(month):
    if not re.fullmatch(r"\d{4}-\d{2}", month):
        raise HTTPException(422, "Choose a valid month")
    try:
        first = date.fromisoformat(month + "-01")
    except ValueError:
        raise HTTPException(422, "Choose a valid month")
    return [first + timedelta(days=i) for i in range(monthrange(first.year, first.month)[1])]


async def _period(company_id, month):
    rec = await db.attendance_periods.find_one({"_id": period_id(company_id, month)}, {"_id": 0})
    return {"locked": bool((rec or {}).get("locked")), "history": (rec or {}).get("history", [])}


async def _daily_overview(company_id, day):
    config = await _schedule_config(company_id)
    overrides = await db.attendance_shift_overrides.find({"company_id": company_id, "attendance_date": day.isoformat()}, {"_id": 0}).to_list(2001)
    overrides = {o["assignment_id"]: o for o in overrides}
    sheet = await db.attendance.find_one({"company_id": company_id, "attendance_date": day.isoformat()}, {"_id": 0})
    recorded = {r["assignment_id"]: r for r in (sheet or {}).get("rows", [])}
    people = await roster(company_id, day.isoformat())
    rows = []
    for p in people:
        row = recorded.get(p["id"], {})
        duty = sr.duty_for(p, day, config, overrides.get(p["id"]))
        status = row.get("status", "Unmarked")
        ready = bool(sheet and status != "Unmarked" and attendance_row_payroll_ready(sheet, row))
        missing = status == "Unmarked" and duty != "Off"
        issue = "Missing attendance" if missing else ("Needs approval" if status != "Unmarked" and not ready else "")
        if attendance_review_issues([{**row, "full_name": p["full_name"]}]) and not (sheet or {}).get("status") == "Approved":
            issue = "Review punch times"
        rows.append({"assignment_id": p["id"], "employee_id": p.get("employee_id"), "full_name": p["full_name"],
                     "status": status, "shift": row.get("shift") or duty, "duty": duty,
                     "approved": ready, "missing": missing, "issue": issue})
    return rows


@admin_router.get("/management/daily")
async def management_daily(report_date: date, company_id: str = ""):
    if report_date.isoformat() > today():
        raise HTTPException(422, "Choose today or a previous date")
    companies = [await company(company_id, active=False)] if company_id else await db.clients.find({"archived": {"$ne": True}}).to_list(201)
    if len(companies) > 200:
        raise HTTPException(422, "Select one company")
    result = []
    for c in companies:
        rows = await _daily_overview(c["id"], report_date)
        counts = {name: sum(r["status"] == name for r in rows) for name in ("Present", "Absent", "Half-day", "Paid leave", "Unpaid leave", "Leave", "Holiday", "Weekly off")}
        counts.update(missing=sum(r["missing"] for r in rows), off=sum(r["status"] == "Unmarked" and r["duty"] == "Off" for r in rows),
                      review=sum(bool(r["issue"]) and not r["missing"] for r in rows), total=len(rows))
        result.append({"company_id": c["id"], "company_name": c["name"], "counts": counts, "rows": rows})
    return {"report_date": report_date.isoformat(), "companies": result}


class PeriodChange(EmployeeModel):
    company_id: str
    month: str
    locked: bool
    reason: str = Field(min_length=5, max_length=300)


@admin_router.get("/management/period")
async def management_period(company_id: str, month: str):
    await company(company_id, active=False)
    _month_days(month)
    return await _period(company_id, month)


@admin_router.post("/management/period")
async def change_period(payload: PeriodChange, request: Request):
    await company(payload.company_id, active=False)
    days = _month_days(payload.month)
    # Overnight shift on the last day may still be running on the first day of next month.
    if payload.locked and days[-1] >= date.fromisoformat(today()) - timedelta(days=1):
        raise HTTPException(422, "Lock only a finished month after the last overnight shift has ended")
    async with period_guard(db, payload.company_id, payload.month, allow_locked=True) as period:
        if bool(period.get("locked")) == payload.locked:
            return await _period(payload.company_id, payload.month)
        if payload.locked:
            pending = await db.attendance_requests.find_one({"company_id": payload.company_id, "month": payload.month, "state": "Pending"})
            if pending:
                raise HTTPException(409, "Review pending leave and correction requests before locking")
            unresolved = 0
            for day in days:
                rows = await _daily_overview(payload.company_id, day)
                unresolved += sum(bool(row["issue"]) for row in rows)
            if unresolved:
                raise HTTPException(409, f"{unresolved} employee-days need attendance or approval before locking. Review the register.")
            from routers.workforce_phase2 import client_companies_for, monthly_snapshot
            if await client_companies_for(payload.company_id):
                report = await monthly_snapshot(payload.company_id, payload.month)
                if not report["current_verification"]:
                    raise HTTPException(409, "The assigned client verifier must approve the current monthly attendance before locking.")

        event = {"timestamp": utcnow(), "actor": request.state.admin["name"], "locked": payload.locked, "reason": payload.reason}
        await db.attendance_periods.update_one({"_id": period["_id"], "writer": period["writer"]}, {"$set": {
            "locked": payload.locked, "history": [*period.get("history", []), event]}})
    return await _period(payload.company_id, payload.month)


@admin_router.get("/management/audit")
async def management_audit(company_id: str, month: str):
    await company(company_id, active=False)
    days = _month_days(month)
    sheets = await db.attendance.find({"company_id": company_id, "attendance_date": {"$gte": days[0].isoformat(), "$lte": days[-1].isoformat()}}, {"_id": 0}).to_list(32)
    events = [{**event, "attendance_date": sheet["attendance_date"]} for sheet in sheets for event in sheet.get("audit_history", [])]
    events.sort(key=lambda e: e["timestamp"], reverse=True)
    return {"events": events[:500], "total": len(events), "period": await _period(company_id, month)}


class AttendanceRequestInput(EmployeeModel):
    kind: Literal["Correction", "Leave"]
    attendance_date: date
    status: DirectStatus | None = None
    reason: str = Field(min_length=5, max_length=300)


class RequestReview(EmployeeModel):
    decision: Literal["Approved", "Rejected"]
    leave_status: Literal["Paid leave", "Unpaid leave"] | None = None
    reason: str = Field(min_length=5, max_length=300)


@router.get("/requests", dependencies=[Depends(require_employee)])
async def employee_requests(request: Request):
    rows = await db.attendance_requests.find({"assignment_id": request.state.employee["id"]}, {"_id": 0}).sort("created_at", -1).to_list(100)
    return {"requests": rows}


@router.post("/requests", dependencies=[Depends(require_employee)])
async def submit_attendance_request(payload: AttendanceRequestInput, request: Request):
    person = request.state.employee
    day = payload.attendance_date.isoformat()
    delta = (payload.attendance_date - date.fromisoformat(today())).days
    if not active_on(person, day) or (payload.kind == "Correction" and (not -90 <= delta <= 0 or not payload.status)) or (payload.kind == "Leave" and (not 0 <= delta <= 90 or payload.status)):
        raise HTTPException(422, "Corrections require a status and a date up to 90 days ago; leave requests cover today or the next 90 days, during your assignment.")
    rid = key("attendance-request", person["id"], day, payload.kind)
    async with period_guard(db, person["client_id"], day[:7], allow_locked=True):
        old = await db.attendance_requests.find_one({"_id": rid})
        if old and old["state"] != "Rejected":
            raise HTTPException(409, "A request already exists for this date and type")
        # Preserve rejected request history. A new attempt has its own identity.
        if old:
            rid = key("attendance-request", person["id"], day, payload.kind, utcnow())
        duplicate = await db.attendance_requests.find_one({"assignment_id": person["id"], "attendance_date": day, "kind": payload.kind, "state": {"$ne": "Rejected"}})
        if duplicate:
            raise HTTPException(409, "A request already exists for this date and type")
        doc = {"id": rid, "assignment_id": person["id"], "employee_id": person.get("employee_id"),
               "full_name": person["full_name"], "company_id": person["client_id"], "company_name": person.get("company_name", ""),
               "attendance_date": day, "month": day[:7], "kind": payload.kind, "requested_status": payload.status,
               "reason": payload.reason, "state": "Pending", "created_at": utcnow()}
        await db.attendance_requests.insert_one({"_id": rid, **doc})
    return doc


@admin_router.get("/management/requests")
async def management_requests(company_id: str = "", state: Literal["Pending", "Approved", "Rejected", "All"] = "Pending"):
    query = {}
    if company_id:
        query["company_id"] = company_id
    if state != "All":
        query["state"] = state
    return {"requests": await db.attendance_requests.find(query, {"_id": 0}).sort("created_at", -1).to_list(500)}


@admin_router.post("/management/requests/{rid}/review")
async def review_request(rid: str, payload: RequestReview, request: Request):
    item = await db.attendance_requests.find_one({"id": rid})
    if not item:
        raise HTTPException(404, "Request not found")
    cid, day = item["company_id"], item["attendance_date"]
    async with period_guard(db, cid, day[:7], allow_locked=payload.decision == "Rejected"):
        item = await db.attendance_requests.find_one({"id": rid})
        if item["state"] != "Pending":
            raise HTTPException(409, "This request has already been reviewed")
        actor = request.state.admin["name"]
        status = None
        if payload.decision == "Approved":
            status = payload.leave_status if item["kind"] == "Leave" else item["requested_status"]
            if not status:
                raise HTTPException(422, "Choose paid or unpaid leave")
            person = await db.assignments.find_one({"id": item["assignment_id"], "client_id": cid})
            if not person or not active_on(person, day):
                raise HTTPException(409, "Employee is not assigned to this company on that date")
            c = await company(cid, active=False)
            sheet_id = key("attendance", cid, day)
            sheet = await db.attendance.find_one({"id": sheet_id}, {"_id": 0})
            already = next((a for a in (sheet or {}).get("audit_history", []) if a.get("request_id") == rid), None)
            if already:
                # Recover a review after a lost response or failure between the two writes.
                if not any(d["assignment_id"] == person["id"] and d["fields"].get("attendance_manager_approved_at") for d in already["changes"]):
                    raise HTTPException(409, "Review history needs investigation")
                if already["reason"] != payload.reason:
                    raise HTTPException(409, "Attendance was already changed. Retry with the original decision reason.")
                prior_status = already.get("action", "").removeprefix("Approved request: ")
                if prior_status != status:
                    raise HTTPException(409, "Retry with the original approved status")
            else:
                revision = sheet["revision"] if sheet else None
                if not sheet:
                    sheet = {"company_id": cid, "company_name": c["name"], "attendance_date": day,
                             "rows": [_snapshot(p) for p in await roster(cid, day)], "status": "Draft",
                             "notes": "", "approved_by": None, "approved_at": None}
                row = _employee_row(sheet, person["id"])
                if not row:
                    raise HTTPException(409, "Reload and save the current workforce register first")
                if item["kind"] == "Leave" and (row.get("status") not in {"Unmarked", "Paid leave", "Unpaid leave", "Leave"} or row.get("check_in_at")):
                    raise HTTPException(409, "Attendance is already recorded. Reject this leave and review a correction instead.")
                if item["kind"] == "Leave" and await _duty(person, date.fromisoformat(day), await _schedule_config(cid)) == "Off":
                    raise HTTPException(409, "Employee is scheduled off. Leave is not required.")
                if row.get("status") != status:
                    row.pop("check_in_at", None)
                    row.pop("check_out_at", None)
                    row["overtime_hours"] = "0"
                row.pop("attendance_auto_approved_at", None)
                row.update(status=status, attendance_manager_approved_at=utcnow(), attendance_source="Owner")
                values = {k: v for k, v in sheet.items() if k not in {"id", "revision", "created_at", "updated_at"}}
                await write_record("attendance", sheet_id, values, revision, actor=actor, action="Approved request: " + status,
                                   reason=payload.reason, request_id=rid, guarded=True)
        else:
            sheet = await db.attendance.find_one({"id": key("attendance", cid, day)})
            if any(a.get("request_id") == rid for a in (sheet or {}).get("audit_history", [])):
                raise HTTPException(409, "Attendance was already changed. Retry the original approval.")
        decision = {"state": payload.decision, "review_reason": payload.reason, "reviewed_by": actor,
                    "reviewed_at": utcnow(), "approved_status": status}
        result = await db.attendance_requests.update_one({"id": rid, "state": "Pending"}, {"$set": decision})
        if not result.matched_count:
            raise HTTPException(409, "Request changed; reload")
    return {**clean(item), **decision}


@router.get("/calendar", dependencies=[Depends(require_employee)])
async def employee_calendar(month: str, request: Request):
    days = _month_days(month)
    person = request.state.employee
    now = date.fromisoformat(today())
    if days[-1] < now - timedelta(days=366) or days[0] > now + timedelta(days=90):
        raise HTTPException(422, "Choose a month within the last year or next 90 days")
    sheets = await db.attendance.find({"company_id": person["client_id"], "attendance_date": {"$gte": days[0].isoformat(), "$lte": days[-1].isoformat()}}, {"_id": 0}).to_list(32)
    saved = {s["attendance_date"]: s for s in sheets}
    config = await _schedule_config(person["client_id"])
    result = []
    for day in days:
        d = day.isoformat()
        sheet = saved.get(d)
        row = _employee_row(sheet, person["id"]) if sheet else None
        duty = await _duty(person, day, config)
        state = _state(sheet, row, d)
        if not active_on(person, d):
            state["status"] = "Not assigned"
        elif state["status"] == "Unmarked":
            state["status"] = "Scheduled off" if duty == "Off" else ("Upcoming" if day > now else "Unmarked")
        state["shift"] = state["shift"] or duty
        result.append(state)
    return {"month": month, "days": result, "locked": (await _period(person["client_id"], month))["locked"]}


@router.get("/notifications", dependencies=[Depends(require_employee)])
async def employee_notifications(request: Request):
    person = request.state.employee
    return {"notifications": await _notification_history(person["id"])}


async def _notification_history(assignment_id=None, company_id=None):
    query = {}
    if assignment_id:
        query["assignment_id"] = assignment_id
    if company_id:
        query["company_id"] = company_id
    notices = await db.attendance_notification_history.find(query, {"_id": 0}).sort("created_at", -1).to_list(100)
    decisions = await db.attendance_requests.find({**query, "state": {"$ne": "Pending"}}, {"_id": 0}).sort("reviewed_at", -1).to_list(100)
    notices.extend({"id": d["id"], "assignment_id": d["assignment_id"], "company_id": d["company_id"],
                    "full_name": d["full_name"], "attendance_date": d["attendance_date"], "created_at": d["reviewed_at"],
                    "type": "Request decision", "message": f'{d["kind"]} request {d["state"]}: {d.get("approved_status") or d.get("review_reason")}'} for d in decisions)
    return sorted(notices, key=lambda n: n["created_at"], reverse=True)[:100]


@admin_router.get("/management/notifications")
async def management_notifications(company_id: str = ""):
    return {"notifications": await _notification_history(company_id=company_id or None)}


async def _remember_notice(person, day, event):
    if not event:
        return
    rid = key("attendance-notice", person["id"], event["id"])
    if await db.attendance_notification_history.find_one({"_id": rid}):
        return
    try:
        await db.attendance_notification_history.insert_one({"_id": rid, "id": rid, "assignment_id": person["id"],
            "company_id": person["client_id"], "full_name": person["full_name"], "attendance_date": day,
            "created_at": utcnow(), "type": "Reminder offered to device", "message": event["message"]})
    except DuplicateKeyError:
        pass


@router.get("/app-release")
async def app_release():
    """Public non-sensitive release metadata; never offers a pilot as a trusted update."""
    import os
    trusted=os.getenv("BWS_ANDROID_SIGNER_SHA256","").strip().lower()
    if len(trusted)!=64:
        return {"release":None}
    doc=await db.settings.find_one({"id":"attendance_release"}) or {}
    release=doc.get("release")
    return {"release":release if release and release.get("signer_sha256")==trusted else None}
