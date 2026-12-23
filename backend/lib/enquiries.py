import hashlib
import json

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

from lib.applications import company_input
from models.bws import AcknowledgementStatus, CompanyEnquirySubmission, CompanyRequest

REFERENCE_COUNTER = "company_enquiry_reference_counter"


async def next_enquiry_reference(db) -> dict:
    counter_key = {"id": REFERENCE_COUNTER}
    # Recover the highest assigned number when starting from a restored database.
    latest = await db.company_requests.find_one(
        {"reference_number": {"$exists": True}}, {"reference_number": 1},
        sort=[("reference_number", -1)],
    )
    if latest:
        await db.settings.update_one(counter_key, {"$max": {"sequence": latest["reference_number"]}}, upsert=True)
    counter = await db.settings.find_one_and_update(
        counter_key, {"$inc": {"sequence": 1}}, upsert=True, return_document=True,
    )
    number = counter["sequence"]
    return {"reference_number": number, "reference": f"BWS-ENQ-{number:03d}"}


async def shorten_enquiry_reference(db, enquiry_id: str) -> dict:
    key = {"id": enquiry_id}
    current = await db.company_requests.find_one(key)
    if not current:
        raise HTTPException(404, "Enquiry not found")
    if current.get("reference_number"):
        return current
    reference = await next_enquiry_reference(db)
    changes = {**reference, "previous_reference": current.get("reference")}
    saved = await db.company_requests.find_one_and_update(
        {**key, "reference_number": {"$exists": False}}, {"$set": changes}, return_document=True,
    )
    if saved is None:
        saved = await db.company_requests.find_one(key)
    if saved is None:
        raise HTTPException(404, "Enquiry not found")
    return saved


def same_enquiry(existing: dict | None, fingerprint: str) -> dict:
    if not existing or existing.get("submission_hash") != fingerprint:
        raise HTTPException(409, "This request was already saved. Use a new submission for a new requirement.")
    return existing


async def save_enquiry(db, payload: CompanyEnquirySubmission, acknowledgement: AcknowledgementStatus) -> tuple[dict, bool]:
    """Persist a validated enquiry and identify retries without sending notifications."""
    data = company_input(payload.model_dump(exclude={"request_id"}))
    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    request_id = str(payload.request_id) if payload.request_id else None
    if request_id:
        existing = await db.company_requests.find_one({"id": request_id})
        if existing:
            return same_enquiry(existing, fingerprint), False
    enquiry = CompanyRequest(**data, **({"id": request_id} if request_id else {}))
    record = {
        "_id": enquiry.id, **enquiry.model_dump(), "submission_hash": fingerprint,
        "acknowledgement_status": acknowledgement, **await next_enquiry_reference(db),
    }
    try:
        await db.company_requests.insert_one(record)
    except DuplicateKeyError:
        return same_enquiry(await db.company_requests.find_one({"id": enquiry.id}), fingerprint), False
    return record, True


def due_enquiries(day: str) -> dict:
    """Open enquiries with a callback due on or before the ISO business date."""
    return {"status": {"$ne": "Closed"}, "follow_up_on": {"$gte": "0001-01-01", "$lte": day}}
