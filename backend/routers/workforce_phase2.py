"""Owner workflow additions and a separate, company-scoped client verification API."""
from contextlib import AsyncExitStack
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from hashlib import sha256
import json
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from lib.auth import require_admin, require_owner
from lib.attendance_management import period_guard, period_id, utcnow
from lib.ledger import today
from lib import shift_reminders as sr
from routers import employee_attendance as ea, operations as ops

owner = APIRouter(prefix="/admin/operations/attendance/access/phase2", dependencies=[Depends(require_owner)])
client = APIRouter(prefix="/admin/client-attendance", dependencies=[Depends(require_admin)])

class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

class OvertimeEntry(Model):
    company_id: str
    attendance_date: date
    assignment_id: str
    revision: int = Field(ge=1)
    hours: Decimal = Field(ge=0, le=24, decimal_places=2, allow_inf_nan=False)
    reason: str = Field(min_length=5, max_length=300)

@owner.get("/overtime")
async def overtime_day(company_id: str, attendance_date: date):
    await ops.company(company_id, active=False)
    if attendance_date.isoformat() > today():
        raise HTTPException(422, "Choose today or an earlier date")
    sheet = await ea.db.attendance.find_one({"company_id": company_id, "attendance_date": attendance_date.isoformat()})
    rows = [{"assignment_id": r["assignment_id"], "full_name": r["full_name"], "employee_id": r.get("employee_id"),
             "status": r["status"], "overtime_hours": str(r.get("overtime_hours", "0")),
             "eligible": r["status"] in {"Present", "Half-day"} and ops.attendance_row_payroll_ready(sheet, r)}
            for r in (sheet or {}).get("rows", [])]
    return {"rows": rows, "revision": (sheet or {}).get("revision"), **await ea._period(company_id, attendance_date.isoformat()[:7])}

@owner.post("/overtime")
async def record_overtime(payload: OvertimeEntry, request: Request):
    cid, day = payload.company_id, payload.attendance_date.isoformat()
    await ops.company(cid)
    if day > today():
        raise HTTPException(422, "Cannot approve future overtime")
    async with period_guard(ea.db, cid, day[:7]):
        sid = ops.key("attendance", cid, day)
        sheet = await ea.db.attendance.find_one({"id": sid}, {"_id": 0})
        if not sheet or sheet["revision"] != payload.revision:
            raise HTTPException(409, "Attendance changed. Reload the overtime list")
        row = ea._employee_row(sheet, payload.assignment_id)
        if not row or row["status"] not in {"Present", "Half-day"} or not ops.attendance_row_payroll_ready(sheet, row):
            raise HTTPException(422, "Approve Present or Half-day attendance before entering overtime")
        row["overtime_hours"] = str(payload.hours)
        values = {k: v for k, v in sheet.items() if k not in {"id", "revision", "created_at", "updated_at"}}
        saved = await ops.write_record("attendance", sid, values, payload.revision, actor=request.state.admin["name"],
            action="Owner-approved overtime", reason=payload.reason, guarded=True)
    return {"revision": saved["revision"], "overtime_hours": str(payload.hours)}

def week_days(week_start):
    if week_start.weekday() != 0:
        raise HTTPException(422, "Choose a Monday for the weekly roster")
    return [week_start + timedelta(days=i) for i in range(7)]

@owner.get("/weekly-plan")
async def weekly_plan(company_id: str, week_start: date):
    await ops.company(company_id)
    dates = week_days(week_start)
    if abs((week_start-date.fromisoformat(today())).days) > 366:
        raise HTTPException(422, "Choose a week within one year")
    people = {}
    locks = {}
    for day in dates:
        d = day.isoformat()
        locks[d] = (await ea._period(company_id, d[:7]))["locked"]
        for r in await ea._daily_overview(company_id, day):
            item = people.setdefault(r["assignment_id"], {"assignment_id":r["assignment_id"], "full_name":r["full_name"], "employee_id":r.get("employee_id"), "days":{}})
            item["days"][d] = {"duty":r["duty"], "status":r["status"], "editable": d >= today() and not locks[d] and r["status"] == "Unmarked"}
    return {"dates": [d.isoformat() for d in dates], "people": sorted(people.values(),key=lambda p:p["full_name"].casefold()), "configured": bool(await ea._schedule_config(company_id))}

class PlannedDuty(Model):
    assignment_id: str
    attendance_date: date
    duty: sr.Duty

class PlanInput(Model):
    company_id: str
    week_start: date
    entries: list[PlannedDuty] = Field(min_length=1,max_length=1400)

@owner.put("/weekly-plan")
async def save_weekly_plan(payload: PlanInput):
    cid=payload.company_id
    await ops.company(cid)
    days=week_days(payload.week_start)
    if not await ea._schedule_config(cid):
        raise HTTPException(409, "Save company shift timings in Attendance Access first")
    keys=[(e.assignment_id,e.attendance_date) for e in payload.entries]
    if len(keys)!=len(set(keys)) or any(e.attendance_date not in days or e.attendance_date.isoformat()<today() or (e.attendance_date-date.fromisoformat(today())).days>366 for e in payload.entries):
        raise HTTPException(422, "Choose unique dates in the selected week, today or in the next year")
    async with AsyncExitStack() as stack:
        for month in sorted({e.attendance_date.isoformat()[:7] for e in payload.entries}):
            await stack.enter_async_context(period_guard(ea.db,cid,month))
        # Validate every entry before changing any schedule record.
        for entry in payload.entries:
            p=await ea.db.assignments.find_one({"id":entry.assignment_id,"client_id":cid})
            day=entry.attendance_date.isoformat()
            if not p or not ops.active_on(p,day):
                raise HTTPException(422,"All staff must be deployed at this company on the selected day")
            if await ea._scheduled_status(p,day)!="Unmarked":
                raise HTTPException(409,"An employee has already marked attendance. Reload the plan.")
        for e in payload.entries:
            day=e.attendance_date.isoformat()
            rid=ops.key("shift",e.assignment_id,day)
            if e.duty=="Default":
                await ea.db.attendance_shift_overrides.delete_one({"_id":rid})
            else:
                await ea.db.attendance_shift_overrides.update_one({"_id":rid},{"$set":{"company_id":cid,"assignment_id":e.assignment_id,
                    "attendance_date":day,"duty":e.duty,"source":"admin"}},upsert=True)
    return {"updated":len(payload.entries)}

async def client_companies_for(cid):
    # Only active, explicitly assigned client verifier accounts trigger required sign-off.
    verifier = await ea.db.admin_users.find_one(
        {"role": "client", "disabled": False, "company_ids": cid}, {"_id": 1}
    )
    return verifier is not None

async def monthly_snapshot(cid,month):
    days=ea._month_days(month)
    c=await ops.company(cid,active=False)
    sheets=await ea.db.attendance.find({"company_id":cid,"attendance_date":{"$gte":days[0].isoformat(),"$lte":days[-1].isoformat()}},{"_id":0}).to_list(32)
    sheets_by_day={s["attendance_date"]:s for s in sheets}
    rows=[]
    unresolved=0
    for day in days:
        if day.isoformat()>today(): continue
        overview=await ea._daily_overview(cid,day)
        saved={r["assignment_id"]:r for r in sheets_by_day.get(day.isoformat(),{}).get("rows",[])}
        for r in overview:
            record=saved.get(r["assignment_id"],{})
            rows.append({"date":day.isoformat(), "assignment_id":r["assignment_id"], "employee_id":r.get("employee_id"),"full_name":r["full_name"],
                "status":r["status"],"shift":r["shift"],"duty":r["duty"],"approved":r["approved"],"issue":r["issue"],"overtime_hours":str(record.get("overtime_hours","0"))})
            unresolved += bool(r["issue"])
    refs={s["id"]:s["revision"] for s in sheets}
    rows.sort(key=lambda r:(r["date"],r["assignment_id"]))
    digest=sha256(json.dumps({"rows":rows,"refs":refs},sort_keys=True,separators=(",",":")).encode()).hexdigest()
    period=await ea.db.attendance_periods.find_one({"_id":period_id(cid,month)}) or {}
    history=period.get("client_verifications",[])
    latest=history[-1] if history else None
    valid=bool(latest and latest["decision"]=="Approved" and latest["fingerprint"]==digest)
    pending=bool(await ea.db.attendance_requests.find_one({"company_id":cid,"month":month,"state":"Pending"}))
    return {"company_id":cid,"company_name":c["name"],"month":month,"rows":rows,"fingerprint":digest,"unresolved":unresolved,
            "pending_requests":pending,"locked":bool(period.get("locked")),"current_verification":valid,"verification":latest,
            "finished":days[-1]<date.fromisoformat(today())-timedelta(days=1)}

def allowed_company(request,cid):
    p=request.state.admin
    if p["role"]!="client" or cid not in p.get("company_ids",[]):
        raise HTTPException(403,"This client attendance account is not assigned to that company")

@client.get("/companies")
async def client_companies(request:Request):
    p=request.state.admin
    if p["role"]!="client":
        raise HTTPException(403,"Use a client verifier account")
    docs=await ea.db.clients.find({"id":{"$in":p.get("company_ids",[])},"archived":{"$ne":True}},{"_id":0,"id":1,"name":1}).to_list(200)
    return docs

@client.get("/month")
async def client_month(company_id:str,month:str,request:Request):
    allowed_company(request,company_id)
    await ops.company(company_id)
    report = await monthly_snapshot(company_id,month)
    account = await ea.db.admin_users.find_one({
        "id":request.state.admin.get("user_id"),"role":"client","disabled":False,
        "company_ids":company_id,"invoice_access":True,
    }, {"_id":1}) if request.state.admin.get("user_id") else None
    if account:
        from lib.ledger import amount, money, received
        fields = {k:1 for k in ("invoice_number","totals","due_date","payments","opening_paid_amount","payment_status")}
        lines = []
        async for invoice in ea.db.invoices.find({"company_id":company_id,"service_month":month},fields):
            total = amount(invoice["totals"]["total"])
            lines.append({"number":invoice["invoice_number"],"due":invoice.get("due_date"),
                          "total":money(total),"balance":money(max(0,total-received(invoice)))})
        report["invoice_summary"] = lines
    return report

class Verification(Model):
    company_id:str
    month:str
    fingerprint:str=Field(pattern=r"^[a-f0-9]{64}$")
    decision:Literal["Approved","Needs correction"]
    reason:str=Field(min_length=5,max_length=300)

@client.post("/verify")
async def verify_client(payload:Verification,request:Request):
    cid,month=payload.company_id,payload.month
    allowed_company(request,cid)
    await ops.company(cid)
    ea._month_days(month)
    async with period_guard(ea.db,cid,month,allow_locked=True) as period:
        if period.get("locked"):
            raise HTTPException(409,"Ask BWS to unlock attendance before changing client verification")
        report=await monthly_snapshot(cid,month)
        if report["fingerprint"]!=payload.fingerprint:
            raise HTTPException(409,"Attendance changed. Reload and verify the updated register")
        if payload.decision=="Approved" and (not report["finished"] or report["unresolved"] or report["pending_requests"]):
            raise HTTPException(409,"Complete the month and resolve outstanding attendance and requests before approval")
        event={"decision":payload.decision,"reason":payload.reason,"fingerprint":payload.fingerprint,"actor":request.state.admin["name"],
            "user_id":request.state.admin["user_id"],"timestamp":utcnow()}
        await ea.db.attendance_periods.update_one({"_id":period["_id"],"writer":period["writer"]},{"$set":{"client_verifications":[*period.get("client_verifications",[]),event]}})
    return event

@owner.get("/verification")
async def owner_verification(company_id:str,month:str):
    r=await monthly_snapshot(company_id,month)
    return {k:v for k,v in r.items() if k!="rows"} | {"required":await client_companies_for(company_id)}

class TargetInput(Model):
    company_id:str
    target:int=Field(ge=0,le=2000)

@owner.put("/staffing-target")
async def staffing_target(payload:TargetInput):
    await ops.company(payload.company_id)
    await ea.db.attendance_shift_configs.update_one({"_id":payload.company_id},{"$set":{"staffing_target":payload.target}},upsert=True)
    return {"target":payload.target}

@owner.get("/alerts")
async def workforce_alerts(company_id:str,report_date:date):
    await ops.company(company_id,active=False)
    if not 0 <= (date.fromisoformat(today())-report_date).days <= 366:
        raise HTTPException(422,"Choose today or a date within the past year")
    cfg=await ea.db.attendance_shift_configs.find_one({"_id":company_id}) or {}
    target=cfg.get("staffing_target",0)
    rows=await ea._daily_overview(company_id,report_date)
    confirmed=sum(r["status"] in {"Present","Half-day"} and r["approved"] for r in rows)
    missing=sum(r["missing"] for r in rows)
    # Missing entries never count as absences. Scheduled days off do not end a streak.
    candidates={r["assignment_id"]:{"full_name":r["full_name"],"employee_id":r.get("employee_id"),"dates":[]} for r in rows
                if r["status"]=="Absent" and r["approved"] and r["duty"] not in {"Off","Leave","Unconfigured"}}
    for aid,v in candidates.items(): v["dates"].append(report_date.isoformat())
    remaining=set(candidates)
    for offset in range(1,31):
        if not remaining: break
        prev=report_date-timedelta(days=offset)
        before={r["assignment_id"]:r for r in await ea._daily_overview(company_id,prev)}
        for aid in list(remaining):
            r=before.get(aid)
            if not r: remaining.remove(aid);continue
            if r["duty"] in {"Off","Leave"} or r["status"] in {"Weekly off","Holiday","Paid leave","Unpaid leave","Leave"}: continue
            if r["status"]=="Absent" and r["approved"] and r["duty"]!="Unconfigured":
                candidates[aid]["dates"].append(prev.isoformat())
            remaining.remove(aid)
    return {"target":target,"confirmed_present":confirmed,"missing":missing,"shortage":max(0,target-confirmed) if target else 0,
            "provisional":report_date>=date.fromisoformat(today())-timedelta(days=1),
            "absence_alerts":[v for v in candidates.values() if len(v["dates"])>=2]}

@owner.get("/locked-draft")
async def locked_draft(company_id:str,month:str):
    await ops.company(company_id,active=False)
    ea._month_days(month)
    async with period_guard(ea.db,company_id,month,allow_locked=True) as period:
        if not period.get("locked"):
            raise HTTPException(409,"Lock reviewed attendance before preparing financial drafts")
        if await client_companies_for(company_id) and not (await monthly_snapshot(company_id,month))["current_verification"]:
            raise HTTPException(409,"Client verification is missing or out of date")
        summary=await ops.attendance_totals(company_id,month)
        if not summary["sheets"]:
            raise HTTPException(422,"No approved attendance to import")
        counts=summary["status_counts"]
        billable=Decimal(counts.get("Present",0))+Decimal("0.5")*counts.get("Half-day",0)
        overtime=sum((Decimal(line["overtime_hours"]) for line in summary["lines"]),Decimal("0"))
        latest=await ea.db.invoices.find({"company_id":company_id},{"_id":0}).sort("invoice_date",-1).to_list(1)
        ref=latest[0] if latest else {}
        # Reference only; never infer billing price from wages or auto-issue an invoice.
        reference={k:ref.get(k) for k in ("invoice_number","invoice_date","billing_mode","service_percentage","esi_percentage","pf_percentage","cgst_percentage","sgst_percentage","gst_amount","lines")} if ref else None
        company=await ops.company(company_id,active=False)
        return {"attendance":summary,"billable_days":str(billable),"overtime_hours":str(overtime),"reference":reference,
                "company":{"id":company_id,"name":company["name"],"address":company.get("billing_address") or "","gstin":company.get("gstin") or ""}}


@owner.get("/release")
async def release_info():
    import os
    doc=await ea.db.settings.find_one({"id":"attendance_release"}) or {}
    trusted=os.getenv("BWS_ANDROID_SIGNER_SHA256","").strip().lower()
    candidate=staged_release(trusted)
    return {"configured":len(trusted)==64,"release":doc.get("release"),"candidate":candidate}

class ReleaseInput(Model):
    version_code:int=Field(ge=7,le=1000000)
    version_name:str=Field(pattern=r"^\d+(\.\d+){1,3}$")
    download_url:str=Field(max_length=500)
    sha256:str=Field(pattern=r"^[a-fA-F0-9]{64}$")
    signer_sha256:str=Field(pattern=r"^[a-fA-F0-9]{64}$")

APK_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist" / "downloads"


def staged_release(trusted: str):
    """Read only the packaged file pair. Never fetch admin-supplied URLs."""
    try:
        release = ReleaseInput.model_validate_json((APK_DIR / "bws-release.json").read_bytes())
        if release.signer_sha256 != trusted or release.version_code <= 9:
            return None
        name = f"BWS_Attendance_v{release.version_name}_{release.version_code}.apk"
        if release.download_url != "https://brothersworkforcesolutions.in/downloads/" + name:
            return None
        apk = APK_DIR / name
        if apk.is_symlink() or not 0 < apk.stat().st_size <= 16 * 1024 * 1024:
            return None
        if sha256(apk.read_bytes()).hexdigest() != release.sha256:
            return None
        return release.model_dump()
    except (OSError, ValueError):
        return None


@owner.post("/release")
async def publish_release(payload:ReleaseInput):
    import os
    trusted=os.getenv("BWS_ANDROID_SIGNER_SHA256","").strip().lower()
    if len(trusted)!=64 or payload.signer_sha256.lower()!=trusted:
        raise HTTPException(409,"Configure the dedicated release signing certificate before publishing")
    if payload.model_dump() != staged_release(trusted):
        raise HTTPException(409,"The hosted APK or its release details changed. Refresh and review the release again.")
    current=await ea.db.settings.find_one({"id":"attendance_release"}) or {}
    if (current.get("release") or {}).get("version_code",0)>=payload.version_code:
        raise HTTPException(409,"A published update must have a higher version code")
    release={**payload.model_dump(),"signer_sha256":payload.signer_sha256.lower(),"sha256":payload.sha256.lower(),"published_at":utcnow()}
    await ea.db.settings.update_one({"id":"attendance_release"},{"$set":{"release":release}},upsert=True)
    return release

async def validate_locked_refs(company_id,month,refs,period):
    if not period.get("locked"):
        raise HTTPException(409,"Attendance is no longer locked. Review and lock before saving.")
    if await client_companies_for(company_id) and not (await monthly_snapshot(company_id,month))["current_verification"]:
        raise HTTPException(409,"Client verification is no longer current")
    summary=await ops.attendance_totals(company_id,month)
    if not refs or refs!={r["id"]:r["revision"] for r in summary["sheets"]}:
        raise HTTPException(409,"Attendance changed. Generate the financial draft again.")
