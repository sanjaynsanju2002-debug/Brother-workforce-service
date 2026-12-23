import hashlib
import json

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

from lib.applications import company_input
from models.bws import AcknowledgementStatus, CompanyEnquirySubmission, CompanyRequest


async def save_enquiry(db, payload: CompanyEnquirySubmission, acknowledgement: AcknowledgementStatus) -> tuple[dict, bool]:
    """Persist a validated enquiry and identify retries without sending notifications."""
    data = company_input(payload.model_dump(exclude={"request_id"}))
    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    request_id = str(payload.request_id) if payload.request_id else None
    enquiry = CompanyRequest(**data, **({"id": request_id} if request_id else {}))
    enquiry.reference = "BWS-ENQ-" + enquiry.id.replace("-", "").upper()[:12]
    record = {
        "_id": enquiry.id, **enquiry.model_dump(), "submission_hash": fingerprint,
        "acknowledgement_status": acknowledgement,
    }
    try:
        await db.company_requests.insert_one(record)
    except DuplicateKeyError:
        existing = await db.company_requests.find_one({"id": enquiry.id})
        if not existing or existing.get("submission_hash") != fingerprint:
            raise HTTPException(409, "This request was already saved. Use a new submission for a new requirement.")
        return existing, False
    return record, True


def due_enquiries(day: str) -> dict:
    """Open enquiries with a callback due on or before the ISO business date."""
    return {"status": {"$ne": "Closed"}, "follow_up_on": {"$gte": "0001-01-01", "$lte": day}}
