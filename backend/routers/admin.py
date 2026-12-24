"""Session-protected admin API."""

import csv
import io
import mimetypes
import os
import re
import zipfile

import boto3
from bson.binary import Binary

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, Response
from fastapi.responses import StreamingResponse

from lib.auth import require_owner, set_pin, uses_setup_pin, require_admin
from lib.db import db
from lib.r2_endpoint import normalize_endpoint
from lib.enquiries import due_enquiries, save_enquiry, shorten_enquiry_reference
from lib.ledger import today
from lib.notify import email_configured
from models.bws import (
    ActiveUpdate,
    AdminStats,
    AdminCompanyRequest,
    CompanyEnquirySubmission,
    EnquiryFollowUpUpdate,
    Job,
    JobCreate,
    JobApplicationCount,
    EnquiryAging,
    Ok,
    PinChange,
    QualificationUpdate,
    SecurityInfo,
    StatusUpdate,
    Worker,
    WorkerCreate,
    WorkerFilters,
)
from models.visits import TrafficStats

router = APIRouter(prefix="/admin", dependencies=[Depends(require_admin)])

R2_BUCKET = os.getenv("R2_BUCKET", "")
R2_ENDPOINT = normalize_endpoint(os.getenv("R2_ENDPOINT", ""))


def _r2_client():
    if not R2_BUCKET or not R2_ENDPOINT:
        return None
    return boto3.client(
        "s3",
        endpoint_url=R2_ENDPOINT,
        region_name=os.getenv("AWS_DEFAULT_REGION", "auto"),
    )



@router.get("/stats", response_model=AdminStats)
async def stats() -> AdminStats:
    return AdminStats(
        workers=await db.workers.count_documents({"source": {"$ne": "Talent Bank"}}),
        requests=await db.company_requests.count_documents({}),
        open_requests=await db.company_requests.count_documents({"status": "Pending"}),
        active_jobs=await db.jobs.count_documents({"active": True}),
        email_configured=email_configured(),
    )


@router.get("/traffic", response_model=TrafficStats)
async def traffic() -> TrafficStats:
    """Visitor + conversion counts. 'Today' is anchored server-side (pod clock is UTC)."""
    now = datetime.now(timezone.utc)
    start_today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    start_week = start_today - timedelta(days=6)
    return TrafficStats(
        visits_total=await db.visits.count_documents({}),
        visits_today=await db.visits.count_documents({"created_at": {"$gte": start_today}}),
        visits_week=await db.visits.count_documents({"created_at": {"$gte": start_week}}),
        workers_total=await db.workers.count_documents({"source": {"$ne": "Talent Bank"}}),
        workers_today=await db.workers.count_documents({"source": {"$ne": "Talent Bank"}, "created_at": {"$gte": start_today}}),
        requests_total=await db.company_requests.count_documents({}),
        requests_today=await db.company_requests.count_documents({"created_at": {"$gte": start_today}}),
    )


@router.get("/job-applications", response_model=list[JobApplicationCount])
async def job_applications() -> list[JobApplicationCount]:
    jobs = await db.jobs.find({}, {"_id": 0, "id": 1, "title": 1}).sort("created_at", -1).to_list(500)
    counts = []
    for job in jobs:
        counts.append(JobApplicationCount(
            job_id=job["id"],
            title=job["title"],
            applications=await db.workers.count_documents({"job_id": job["id"], "source": {"$ne": "Talent Bank"}}),
        ))
    return counts


@router.get("/enquiry-aging", response_model=EnquiryAging)
async def enquiry_aging() -> EnquiryAging:
    now = datetime.now(timezone.utc)
    pending = {"status": "Pending"}
    oldest = await db.company_requests.find_one(pending, {"_id": 0, "created_at": 1}, sort=[("created_at", 1)])
    created = oldest.get("created_at") if oldest else None
    if created and created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    return EnquiryAging(
        pending_total=await db.company_requests.count_documents(pending),
        older_than_2_days=await db.company_requests.count_documents({
            **pending, "created_at": {"$lt": now - timedelta(days=2)},
        }),
        oldest_days=max(0, (now - created).days) if created else 0,
    )


@router.get("/security", response_model=SecurityInfo, dependencies=[Depends(require_owner)])
async def security_info() -> SecurityInfo:
    return SecurityInfo(is_default=await uses_setup_pin())


@router.post("/security/pin", response_model=SecurityInfo, dependencies=[Depends(require_owner)])
async def change_pin(payload: PinChange, response: Response) -> SecurityInfo:
    new_pin = payload.new_pin.strip()
    if not new_pin.isdigit() or not (8 <= len(new_pin) <= 12):
        raise HTTPException(status_code=400, detail="PIN must be 8 to 12 digits")
    await set_pin(new_pin)
    response.delete_cookie("bws_admin_session", path="/api")
    return SecurityInfo(is_default=False)


@router.get("/workers", response_model=list[Worker] | dict)
async def list_workers(
    skill_category: str | None = Query(None),
    location: str | None = Query(None),
    availability: str | None = Query(None),
    status: str | None = Query(None),
    q: str | None = Query(None, max_length=150),
    page: int | None = Query(None, ge=1),
) -> list[Worker] | dict:
    query: dict = {"source": {"$ne": "Talent Bank"}}
    if skill_category:
        query["skill_category"] = skill_category
    if availability:
        query["availability"] = availability
    if status:
        query["status"] = status
    if location:
        query["$or"] = [
            {"current_location": {"$regex": re.escape(location), "$options": "i"}},
            {"preferred_location": {"$regex": re.escape(location), "$options": "i"}},
        ]
    if q:
        term = {"$regex": re.escape(q), "$options": "i"}
        clause = [
            {"full_name": term},
            {"mobile": term},
            {"skills": term},
            {"education": term},
            {"previous_experience": term},
        ]
        # keep an existing $or (location) intact by combining with $and
        if "$or" in query:
            query = {"$and": [{"$or": query.pop("$or")}, {"$or": clause}], **query}
        else:
            query["$or"] = clause
    cursor = db.workers.find(query).sort([("created_at", -1), ("id", 1)])
    if page is None:
        return [Worker(**d) for d in await cursor.to_list(500)]
    docs = await cursor.skip((page - 1) * 50).limit(50).to_list(50)
    return {"items": [Worker(**d) for d in docs], "total": await db.workers.count_documents(query), "page": page, "page_size": 50}


@router.get("/worker-filters", response_model=WorkerFilters)
async def worker_filters() -> WorkerFilters:
    """Distinct values so the admin filters only offer options that exist."""
    applicant_query = {"source": {"$ne": "Talent Bank"}}
    return WorkerFilters(
        skill_categories=sorted(x for x in await db.workers.distinct("skill_category", applicant_query) if x),
        locations=sorted(x for x in await db.workers.distinct("current_location", applicant_query) if x),
        availabilities=sorted(x for x in await db.workers.distinct("availability", applicant_query) if x),
    )


@router.patch("/workers/{worker_id}", response_model=Worker)
async def update_worker(worker_id: str, payload: StatusUpdate) -> Worker:
    active = await db.assignments.find_one({"worker_id": worker_id, "status": "Active", "company_archived": {"$ne": True}})
    if active and payload.status != "Deployed":
        raise HTTPException(409, "This employee has an active assignment. Complete it in Company Workforce first.")
    doc = await db.workers.find_one_and_update(
        {"id": worker_id}, {"$set": {"status": payload.status}}, return_document=True
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Not found")
    doc.pop("_id", None)
    return Worker(**doc)


@router.delete("/workers/{worker_id}", response_model=Ok)
async def delete_worker_application(worker_id: str) -> Ok:
    """Permanently delete a website worker application and its stored resume."""
    doc = await db.workers.find_one({"id": worker_id, "source": {"$ne": "Talent Bank"}})
    if not doc:
        raise HTTPException(status_code=404, detail="Worker application not found")

    if await db.assignments.find_one({"worker_id": worker_id}):
        raise HTTPException(409, "This profile is linked to workforce history. Use Archived status after completing active assignments.")

    object_key = doc.get("resume_object_key")
    client = _r2_client()
    if client and object_key:
        try:
            client.delete_object(Bucket=R2_BUCKET, Key=object_key)
        except Exception:
            # Do not block application deletion if the old resume object is already missing.
            pass

    resume_filename = doc.get("resume_filename")
    if resume_filename:
        local_resume = Path(__file__).parent.parent / "uploads" / f"{worker_id}__{resume_filename}"
        try:
            local_resume.unlink(missing_ok=True)
        except OSError:
            pass

    await db.shortlists.update_many({}, {"$pull": {"worker_ids": worker_id}})
    await db.resume_files.delete_one({"worker_id": worker_id})
    result = await db.workers.delete_one({"id": worker_id, "source": {"$ne": "Talent Bank"}})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Worker application not found")
    return Ok(ok=True)


@router.get("/talents", response_model=list[Worker])
async def list_talents(all_records: bool = False) -> list[Worker]:
    # Talent Bank filters its full list. Keep the existing limit for picker clients.
    docs = await db.workers.find({}).sort("created_at", -1).to_list(None if all_records else 1000)
    return [Worker(**d) for d in docs]


@router.post("/talents", response_model=Worker)
async def create_talent(payload: WorkerCreate) -> Worker:
    talent = Worker(**payload.model_dump(), source="Talent Bank", status="Available")
    await db.workers.insert_one(talent.model_dump())
    return talent


@router.patch("/talents/{worker_id}/qualification", response_model=Worker)
async def update_talent_qualification(worker_id: str, payload: QualificationUpdate) -> Worker:
    # Education is the existing shared field for applications and Talent Bank.
    # Updating it must not change deployment status, identity or other details.
    doc = await db.workers.find_one_and_update(
        {"id": worker_id}, {"$set": {"education": payload.education}}, return_document=True,
    )
    if not doc:
        raise HTTPException(404, "Candidate not found")
    return Worker(**doc)


@router.post("/talents/import")
async def import_talents(file: UploadFile = File(...)) -> dict:

    if (file.filename or "").lower().endswith(".xlsx"):
        from lib.talent_sheet import read_sheet
        from starlette.concurrency import run_in_threadpool
        raw=await file.read(5000001)
        if len(raw)>5000000:
            raise HTTPException(413,"Excel file must be 5 MB or smaller")
        rows=await run_in_threadpool(read_sheet,raw)
        names={}
    else:
        if not (file.filename or "").lower().endswith(".zip"):
            raise HTTPException(status_code=400, detail="Upload a .zip talent import package")

        raw = await file.read(50 * 1024 * 1024 + 1)
        if len(raw) > 50 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Import package must be 50 MB or smaller")

        try:
            archive = zipfile.ZipFile(io.BytesIO(raw))
        except zipfile.BadZipFile as exc:
            raise HTTPException(status_code=400, detail="Invalid ZIP file") from exc

        names = {name: name for name in archive.namelist() if not name.endswith("/")}
        csv_name = next((name for name in names if name.lower().endswith("talents.csv")), None)
        if not csv_name:
            raise HTTPException(status_code=400, detail="ZIP must contain talents.csv")

        try:
            csv_text = archive.read(csv_name).decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise HTTPException(status_code=400, detail="talents.csv must be UTF-8") from exc

        rows = list(csv.DictReader(io.StringIO(csv_text)))
    if not rows:
        raise HTTPException(status_code=400, detail="talents.csv has no candidate rows")

    client = _r2_client()
    imported = 0
    attached = 0
    skipped = 0
    errors: list[str] = []
    seen: list[tuple[str, str, str]] = []

    def value(row: dict, key: str) -> str:
        return (row.get(key) or "").strip()

    def normalize_mobile(mobile: str) -> str:
        return re.sub(r"\D", "", mobile)[-10:]

    def same_candidate(name: str, mobile: str, location: str, other: dict) -> bool:
        other_mobile = normalize_mobile(other.get("mobile") or "")
        if mobile and other_mobile:
            return mobile == other_mobile
        return (
            name == " ".join((other.get("full_name") or "").casefold().split())
            and location == " ".join((other.get("current_location") or "").casefold().split())
        )

    for index, row in enumerate(rows, start=2):
        full_name = value(row, "full_name")
        mobile = value(row, "mobile")
        location = value(row, "current_location") or "Not provided"
        if not full_name:
            errors.append(f"Row {index}: full_name is required")
            continue

        name_key = " ".join(full_name.casefold().split())
        mobile_key = normalize_mobile(mobile)
        location_key = " ".join(location.casefold().split())
        if any(
            same_candidate(name_key, mobile_key, location_key, {
                "full_name": seen_name, "mobile": seen_mobile, "current_location": seen_location
            })
            for seen_name, seen_mobile, seen_location in seen
        ):
            skipped += 1
            continue

        name_pattern = r"^\s*" + r"\s+".join(re.escape(part) for part in full_name.split()) + r"\s*$"
        clauses = [{"full_name": {"$regex": name_pattern, "$options": "i"}}]
        if len(mobile_key) == 10:
            tail_pattern = r"\D*".join(mobile_key[-6:]) + r"\D*$"
            clauses.append({"mobile": {"$regex": tail_pattern}})
        candidates = await db.workers.find(
            {"$or": clauses},
            {"id": 1, "full_name": 1, "mobile": 1, "current_location": 1, "resume_filename": 1},
        ).to_list(500)
        existing = next(
            (candidate for candidate in candidates if same_candidate(name_key, mobile_key, location_key, candidate)),
            None,
        )
        resume_file = value(row, "resume_file")
        if existing and (existing.get("resume_filename") or not resume_file):
            skipped += 1
            continue

        doc = None
        if existing:
            talent_id = existing["id"]
        else:
            payload = WorkerCreate(
                full_name=full_name,
                mobile=mobile,
                email=value(row, "email") or None,
                whatsapp=value(row, "whatsapp") or None,
                age=value(row, "age") or None,
                gender=value(row, "gender") or None,
                current_location=location,
                education=value(row, "qualification") or value(row, "education") or None,
                experience=value(row, "experience") or None,
                skill_category=value(row, "skill_category") or "General Worker",
                skills=value(row, "skills") or None,
                previous_experience=value(row, "previous_experience") or None,
                preferred_location=value(row, "preferred_location") or None,
                expected_salary=value(row, "expected_salary") or None,
                availability=value(row, "availability") or None,
            )
            talent = Worker(**payload.model_dump(), source="Talent Bank", status=value(row, "status") or "Available")
            talent_id = talent.id
            doc = talent.model_dump()

        if resume_file:
            if resume_file not in names:
                errors.append(f"Row {index} ({full_name}): resume file not found: {resume_file}")
                continue
            resume_info = archive.getinfo(resume_file)
            ext = os.path.splitext(resume_file)[1].lower()
            if resume_info.file_size > 2 * 1024 * 1024:
                errors.append(f"Row {index} ({full_name}): resume is larger than 2 MB")
                continue
            if ext not in {".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg"}:
                errors.append(f"Row {index} ({full_name}): unsupported resume type {ext}")
                continue

            resume_bytes = archive.read(resume_file)
            safe = re.sub(r"[^A-Za-z0-9._-]", "_", os.path.basename(resume_file))
            content_type = mimetypes.guess_type(safe)[0] or "application/octet-stream"
            object_key = f"resumes/{talent_id}/{safe}"
            stored_in_r2 = False
            if client:
                try:
                    client.put_object(
                        Bucket=R2_BUCKET,
                        Key=object_key,
                        Body=resume_bytes,
                        ContentType=content_type,
                    )
                    stored_in_r2 = True
                except Exception:
                    # Match the public resume endpoint's persistent MongoDB fallback.
                    pass

            if stored_in_r2:
                resume_update = {
                    "resume_filename": safe,
                    "resume_object_key": object_key,
                    "resume_storage": "r2",
                }
                if existing:
                    await db.workers.update_one({"id": talent_id}, {"$set": resume_update})
                else:
                    doc.update(resume_update)
            else:
                try:
                    await db.resume_files.update_one(
                        {"worker_id": talent_id},
                        {"$set": {
                            "worker_id": talent_id,
                            "filename": safe,
                            "content_type": content_type,
                            "data": Binary(resume_bytes),
                            "updated_at": datetime.now(timezone.utc),
                        }},
                        upsert=True,
                    )
                    resume_update = {"resume_filename": safe, "resume_storage": "mongo"}
                    if existing:
                        await db.workers.update_one(
                            {"id": talent_id},
                            {"$set": resume_update, "$unset": {"resume_object_key": ""}},
                        )
                    else:
                        doc.update(resume_update)
                except Exception as exc:
                    errors.append(f"Row {index} ({full_name}): resume storage failed ({type(exc).__name__})")
                    continue

        if existing:
            attached += 1
        else:
            await db.workers.insert_one(doc)
            imported += 1
        seen.append((name_key, mobile_key, location_key))

    return {"ok": True, "imported": imported, "attached": attached, "skipped": skipped, "errors": errors}


@router.delete("/talents/{worker_id}", response_model=Ok)
async def delete_talent(worker_id: str) -> Ok:
    doc = await db.workers.find_one({"id": worker_id})
    if not doc:
        raise HTTPException(status_code=404, detail="Talent not found")

    if await db.assignments.find_one({"worker_id": worker_id}):
        raise HTTPException(409, "This profile is linked to workforce history. Use Archived status after completing active assignments.")

    object_key = doc.get("resume_object_key")
    client = _r2_client()
    if client and object_key:
        try:
            client.delete_object(Bucket=R2_BUCKET, Key=object_key)
        except Exception:
            pass

    await db.shortlists.update_many({}, {"$pull": {"worker_ids": worker_id}})
    await db.resume_files.delete_one({"worker_id": worker_id})
    await db.workers.delete_one({"id": worker_id})
    return Ok(ok=True)


@router.post("/company-requests", response_model=AdminCompanyRequest, dependencies=[Depends(require_owner)])
async def create_manual_enquiry(payload: CompanyEnquirySubmission):
    record, _ = await save_enquiry(db, payload, "skipped")
    return AdminCompanyRequest(**record)


@router.get("/company-requests", response_model=list[AdminCompanyRequest] | dict)
async def list_requests(
    page: int | None = Query(None, ge=1),
    q: str = Query("", max_length=150),
    view: Literal["all", "pending", "follow-ups"] = "all",
):
    term = q.strip()
    fields = ("company_name", "contact_person", "mobile", "reference", "previous_reference", "id", "work_location", "job_role")
    filters = {"$or": [{field: {"$regex": re.escape(term), "$options": "i"}} for field in fields]} if term else {}
    if view == "pending":
        filters["status"] = "Pending"
    elif view == "follow-ups":
        filters.update(due_enquiries(today()))
    order = [("follow_up_on", 1)] if view == "follow-ups" else []
    cursor = db.company_requests.find(filters).sort([*order, ("created_at", -1), ("id", 1)])
    if page is None:
        return [AdminCompanyRequest(**d) for d in await cursor.to_list(500)]
    docs = await cursor.skip((page - 1) * 50).limit(50).to_list(50)
    return {"items": [AdminCompanyRequest(**d) for d in docs], "total": await db.company_requests.count_documents(filters), "page": page, "page_size": 50}


@router.post("/company-requests/{req_id}/short-reference", response_model=AdminCompanyRequest, dependencies=[Depends(require_owner)])
async def update_enquiry_reference(req_id: str) -> AdminCompanyRequest:
    return AdminCompanyRequest(**await shorten_enquiry_reference(db, req_id))


@router.patch("/company-requests/{req_id}", response_model=AdminCompanyRequest)
async def update_request(req_id: str, payload: StatusUpdate) -> AdminCompanyRequest:
    changes = {"status": payload.status}
    if payload.status == "Closed":
        changes["follow_up_on"] = None
    doc = await db.company_requests.find_one_and_update({"id": req_id}, {"$set": changes}, return_document=True)
    if not doc:
        raise HTTPException(404, "Not found")
    return AdminCompanyRequest(**doc)


@router.patch("/company-requests/{req_id}/follow-up", response_model=AdminCompanyRequest)
async def update_enquiry_follow_up(req_id: str, payload: EnquiryFollowUpUpdate) -> AdminCompanyRequest:
    filters = {"id": req_id}
    if payload.follow_up_on is not None:
        filters["status"] = {"$ne": "Closed"}
    doc = await db.company_requests.find_one_and_update(
        filters, {"$set": {"follow_up_on": payload.follow_up_on.isoformat() if payload.follow_up_on else None}},
        return_document=True,
    )
    if doc:
        return AdminCompanyRequest(**doc)
    if await db.company_requests.find_one({"id": req_id}, {"_id": 1}):
        raise HTTPException(409, "Reopen this enquiry before setting a follow-up.")
    raise HTTPException(404, "Not found")


@router.delete("/company-requests/{req_id}", response_model=Ok)
async def delete_request(req_id: str) -> Ok:
    """Permanently delete a company enquiry."""
    result = await db.company_requests.delete_one({"id": req_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Company enquiry not found")
    return Ok(ok=True)


@router.get("/jobs", response_model=list[Job])
async def admin_jobs() -> list[Job]:
    docs = await db.jobs.find().sort("created_at", -1).to_list(500)
    return [Job(**d) for d in docs]


@router.post("/jobs", response_model=Job)
async def create_job(payload: JobCreate) -> Job:
    job = Job(**payload.model_dump(), active=False)
    await db.jobs.insert_one(job.model_dump())
    return job


@router.put("/jobs/{job_id}", response_model=Job)
async def edit_job(job_id: str, payload: JobCreate) -> Job:
    doc = await db.jobs.find_one_and_update(
        {"id": job_id}, {"$set": {**payload.model_dump(), "updated_at": datetime.now(timezone.utc)}}, return_document=True,
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Not found")
    doc.pop("_id", None)
    return Job(**doc)


@router.patch("/jobs/{job_id}", response_model=Job)
async def toggle_job(job_id: str, payload: ActiveUpdate) -> Job:
    match = {"id": job_id}
    changes = {"active": payload.active, "updated_at": datetime.now(timezone.utc)}
    doc = None
    if payload.active:
        doc = await db.jobs.find_one_and_update(
            {**match, "closing_date": {"$lt": today()}},
            {"$set": {**changes, "closing_date": None}},
            return_document=True,
        )
    if doc is None:
        doc = await db.jobs.find_one_and_update(match, {"$set": changes}, return_document=True)
    if not doc:
        raise HTTPException(status_code=404, detail="Not found")
    doc.pop("_id", None)
    return Job(**doc)


@router.delete("/jobs/{job_id}", response_model=Ok)
async def delete_job(job_id: str) -> Ok:
    result = await db.jobs.update_one({"id": job_id}, {"$set": {"active": False, "updated_at": datetime.now(timezone.utc)}})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Not found")
    return Ok(ok=True)


WORKER_COLUMNS = [
    ("created_at", "Application Date"),
    ("full_name", "Full Name"),
    ("job_title", "Applied For"),
    ("job_id", "Job ID"),
    ("mobile", "Mobile"),
    ("email", "Email"),
    ("whatsapp", "WhatsApp"),
    ("age", "Age"),
    ("gender", "Gender"),
    ("current_location", "Current Location"),
    ("education", "Education"),
    ("experience", "Experience"),
    ("skill_category", "Skill Category"),
    ("skills", "Skills"),
    ("previous_experience", "Previous Experience"),
    ("preferred_location", "Preferred Location"),
    ("expected_salary", "Expected Salary"),
    ("availability", "Availability"),
    ("resume_filename", "Resume"),
    ("status", "Status"),
]

REQUEST_COLUMNS = [
    ("created_at", "Enquiry Date"),
    ("company_name", "Company Name"),
    ("contact_person", "Contact Person"),
    ("designation", "Designation"),
    ("mobile", "Mobile"),
    ("email", "Email"),
    ("company_location", "Company Location"),
    ("industry", "Industry"),
    ("workforce_type", "Workforce Type"),
    ("job_role", "Job Role"),
    ("worker_count", "Workers Required"),
    ("shift_details", "Shift Details"),
    ("joining_date", "Expected Joining Date"),
    ("work_location", "Work Location"),
    ("description", "Requirement Description"),
    ("status", "Status"),
]


def _csv_response(rows: list[dict], columns: list[tuple[str, str]], filename: str) -> StreamingResponse:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([label for _, label in columns])
    for row in rows:
        out = []
        for key, _ in columns:
            value = row.get(key)
            if hasattr(value, "strftime"):
                value = value.strftime("%Y-%m-%d %H:%M")
            out.append("" if value is None else str(value))
        writer.writerow(out)
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/export/workers.csv")
async def export_workers() -> StreamingResponse:
    rows = await db.workers.find({"source": {"$ne": "Talent Bank"}}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    return _csv_response(rows, WORKER_COLUMNS, "worker-applications.csv")


@router.get("/export/talents.csv")
async def export_talents() -> StreamingResponse:
    rows = await db.workers.find({}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    columns = [(key, "Qualification" if key == "education" else label) for key, label in WORKER_COLUMNS]
    return _csv_response(rows, columns, "talent-bank.csv")


@router.get("/export/company-requests.csv")
async def export_requests() -> StreamingResponse:
    rows = await db.company_requests.find({}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    return _csv_response(rows, REQUEST_COLUMNS, "company-enquiries.csv")

@router.get("/export/talents.xlsx")
async def export_workbook():
    from lib.talent_sheet import workbook, COLUMNS
    from starlette.concurrency import run_in_threadpool
    from fastapi.responses import Response
    rows=await db.workers.find({}, {k:1 for k in COLUMNS}).sort("created_at",-1).to_list(5001)
    if len(rows)>5000:
        raise HTTPException(413,"Export exceeds the 5,000-row workbook limit")
    return Response(await run_in_threadpool(workbook,rows),media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",headers={"Content-Disposition":"attachment; filename=talent-bank.xlsx","Cache-Control":"private, no-store"})
