"""Scoped self-service on the existing employee bearer session; no new accounts are enabled automatically."""
import hashlib
import json
from datetime import date, timedelta
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from lib.auth import require_owner
from lib.db import db
from lib.ledger import amount, salary_paid, today
from lib.months import MONTH_PATTERN
from models.operations import VersionInput
from models.self_service import EmployeeRequestInput, EmployeeRequest, RequestDecision, PortalAccessInput, PublicationInput
from routers import employee_attendance, operations

router = APIRouter(prefix="/employee-attendance/self-service", dependencies=[Depends(employee_attendance.require_employee)])
admin_router = APIRouter(prefix="/admin/employee-services", dependencies=[Depends(require_owner)])


def fingerprint(doc):
    return hashlib.sha256(json.dumps({k: v for k, v in doc.items() if k != "_id"}, sort_keys=True, default=str).encode()).hexdigest()


def approval_fingerprint(doc):
    # Payment entries change these three fields without changing reviewed wages.
    return fingerprint({k: v for k, v in doc.items() if k not in {"salary_payments", "revision", "updated_at"}})


def current_release(payroll, publication):
    if not payroll or not publication or not publication.get("published"):
        return False
    if "approval_fingerprint" not in publication:
        return publication.get("fingerprint") == fingerprint(payroll)
    return publication["approval_fingerprint"] == approval_fingerprint(payroll)


def paid_line(payroll, assignment_id):
    line = next((r for r in payroll.get("lines", []) if r["assignment_id"] == assignment_id), None)
    if line and amount(line["payable"]) > 0 and salary_paid(payroll, assignment_id, as_of=today()) == amount(line["payable"]):
        return line
    return None


async def require_portal(request: Request):
    employee = request.state.employee
    access = await db.employee_portal_access.find_one({"id": employee["id"], "enabled": True})
    if not access:
        raise HTTPException(403, "Self-service has not been enabled by your manager")
    return employee


@router.get("")
async def dashboard(request: Request):
    employee = request.state.employee
    access = await db.employee_portal_access.find_one({"id": employee["id"], "enabled": True})
    if not access:
        return {"enabled": False, "requests": [], "payslips": []}
    requests = await db.employee_requests.find({"assignment_id": employee["id"], "company_id": employee["client_id"]}, {"_id": 0}).sort("created_at", -1).to_list(200)
    publications = await db.payslip_publications.find({"company_id": employee["client_id"], "published": True}, {"_id": 0}).sort("month", -1).to_list(200)
    slips = []
    for publication in publications:
        payroll = await db.payroll.find_one({"id": publication["id"], "company_id": employee["client_id"]})
        if not current_release(payroll, publication):
            continue
        line = paid_line(payroll, employee["id"])
        if line:
            slips.append({"id": payroll["id"], "month": payroll["month"], "revision": payroll["revision"], "net_pay": line["payable"]})
    return {"enabled": True, "requests": requests, "payslips": slips}


@router.post("/requests", response_model=EmployeeRequest)
async def create_request(payload: EmployeeRequestInput, request: Request):
    employee = await require_portal(request)
    try:
        request_id = str(UUID(payload.request_id))
    except ValueError:
        raise HTTPException(422, "Use a valid request reference")
    if payload.kind == "Leave":
        start, end = payload.start_date.isoformat(), payload.end_date.isoformat()
        if start < today() or end > (date.fromisoformat(today()) + timedelta(days=365)).isoformat():
            raise HTTPException(422, "Request future leave within the next year; ask your manager about past corrections")
        if (employee.get("start_date") and start < employee["start_date"]) or (employee.get("end_date") and end > employee["end_date"]):
            raise HTTPException(422, "Leave must fall within your deployment dates")
    values = {**payload.model_dump(mode="json"), "assignment_id": employee["id"], "company_id": employee["client_id"],
        "company_name": employee.get("company_name", ""), "employee_name": employee["full_name"], "employee_id": employee.get("employee_id"),
        "status": "Pending", "reply": "", "reviewed_by": None}
    old = await db.employee_requests.find_one({"id": request_id})
    if old:
        if old.get("assignment_id") != employee["id"] or any(old.get(k) != v for k, v in payload.model_dump(mode="json").items()):
            raise HTTPException(409, "This request reference is already used. Refresh before starting another request.")
        return operations.clean(old)
    count = await db.employee_requests.count_documents({"assignment_id": employee["id"], "status": "Pending"})
    if count >= 20:
        raise HTTPException(422, "You already have 20 pending requests. Ask your manager to review them first.")
    return await operations.write_record("employee_requests", request_id, values, None)


@router.post("/requests/{request_id}/cancel", response_model=EmployeeRequest)
async def cancel_request(request_id: UUID, payload: VersionInput, request: Request):
    employee = await require_portal(request)
    old = await db.employee_requests.find_one({"id": str(request_id), "assignment_id": employee["id"], "company_id": employee["client_id"]})
    if not old:
        raise HTTPException(404, "Request not found")
    if old["status"] != "Pending":
        raise HTTPException(409, "Only a pending request can be cancelled")
    values = {k: v for k, v in old.items() if k not in {"_id", "id", "revision", "created_at", "updated_at"}}
    return await operations.write_record("employee_requests", str(request_id), {**values, "status": "Cancelled"}, payload.revision)


@router.get("/payslips/{payroll_id}.pdf")
async def payslip(payroll_id: UUID, request: Request):
    employee = await require_portal(request)
    payroll = await db.payroll.find_one({"id": str(payroll_id), "company_id": employee["client_id"]})
    publication = await db.payslip_publications.find_one({"id": str(payroll_id), "company_id": employee["client_id"], "published": True})
    if not current_release(payroll, publication) or not paid_line(payroll, employee["id"]):
        raise HTTPException(404, "No current released payslip is available")
    from routers.payments import payslip_response
    # Render precisely the authorised snapshot; do not re-fetch a newer payroll.
    return await payslip_response(payroll, employee["id"])


@admin_router.get("/access")
async def access(company_id: str):
    await operations.company(company_id)
    assignments = await db.assignments.find({"client_id": company_id, "company_archived": {"$ne": True}}, {"_id": 0}).sort("full_name", 1).to_list(2000)
    records = await db.employee_portal_access.find({}, {"_id": 0}).to_list(None)
    states = {r["id"]: r for r in records}
    return [{"id": a["id"], "full_name": a["full_name"], "employee_id": a.get("employee_id"),
        "attendance_enabled": bool(a.get("attendance_access_enabled")), "enabled": states.get(a["id"], {}).get("enabled", False),
        "revision": states.get(a["id"], {}).get("revision")} for a in assignments if operations.active_on(a, today())]


@admin_router.put("/access/{assignment_id}")
async def set_access(assignment_id: UUID, payload: PortalAccessInput, request: Request):
    assignment = await db.assignments.find_one({"id": str(assignment_id)})
    if not assignment:
        raise HTTPException(404, "Employee not found")
    await operations.company(assignment["client_id"])
    if payload.enabled and (not assignment.get("attendance_access_enabled") or not operations.active_on(assignment, today())):
        raise HTTPException(422, "Enable attendance login for the active employee first")
    return await operations.write_record("employee_portal_access", str(assignment_id), {"enabled": payload.enabled, "company_id": assignment["client_id"], "by": request.state.admin["name"]}, payload.revision)


@admin_router.get("/requests")
async def requests(company_id: str | None = None):
    return await db.employee_requests.find({"company_id": company_id} if company_id else {}, {"_id": 0}).sort("created_at", -1).to_list(2000)


@admin_router.put("/requests/{request_id}", response_model=EmployeeRequest)
async def decide_request(request_id: UUID, payload: RequestDecision, request: Request):
    old = await db.employee_requests.find_one({"id": str(request_id)})
    if not old:
        raise HTTPException(404, "Request not found")
    if old["status"] != "Pending":
        raise HTTPException(409, "This request has already been decided or cancelled")
    if (old["kind"] == "Leave" and payload.status == "Resolved") or (old["kind"] != "Leave" and payload.status != "Resolved"):
        raise HTTPException(422, "Approve or decline leave; resolve salary and document queries with a reply")
    values = {k: v for k, v in old.items() if k not in {"_id", "id", "revision", "created_at", "updated_at"}}
    return await operations.write_record("employee_requests", str(request_id), {**values, "status": payload.status, "reply": payload.reply, "reviewed_by": request.state.admin["name"]}, payload.revision)


async def publication_state(company_id, month):
    await operations.company(company_id)
    payroll = await db.payroll.find_one({"company_id": company_id, "month": month})
    if not payroll:
        return {"payroll": None, "publication": None, "current": False}
    publication = await db.payslip_publications.find_one({"id": payroll["id"]}, {"_id": 0})
    return {"payroll": {"id": payroll["id"], "month": month, "revision": payroll["revision"], "employees": len(payroll.get("lines", [])), "fingerprint": fingerprint(payroll)},
        "publication": publication, "current": current_release(payroll, publication)}


@admin_router.get("/payslip-publication")
async def publication(company_id: str, month: str = Query(pattern=MONTH_PATTERN)):
    return await publication_state(company_id, month)


@admin_router.put("/payslip-publication/{payroll_id}")
async def publish(payroll_id: UUID, payload: PublicationInput, request: Request):
    payroll = await db.payroll.find_one({"id": str(payroll_id)})
    if not payroll:
        raise HTTPException(404, "Payroll not found")
    await operations.company(payroll["company_id"])
    if payload.published and (payroll["revision"] != payload.payroll_revision or fingerprint(payroll) != payload.fingerprint):
        raise HTTPException(409, "Payroll changed. Refresh and review the current register before releasing payslips.")
    return await operations.write_record("payslip_publications", str(payroll_id), {"published": payload.published,
        "company_id": payroll["company_id"], "month": payroll["month"], "fingerprint": fingerprint(payroll),
        "approval_fingerprint": approval_fingerprint(payroll), "payroll_revision": payroll["revision"], "by": request.state.admin["name"]}, payload.revision)
