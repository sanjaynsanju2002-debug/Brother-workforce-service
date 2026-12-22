"""Public job visibility uses the local hiring date in Karnataka."""
from datetime import datetime
from zoneinfo import ZoneInfo

DEFAULT_JOB_TITLE = "Job opening"


def has_job_search_details(job: dict) -> bool:
    title = (job.get("title") or "").strip()
    return (
        bool(title and title.casefold() != DEFAULT_JOB_TITLE.casefold())
        and len((job.get("description") or "").strip()) >= 100
        and all((job.get(field) or "").strip() for field in ("location", "employer_name", "qualification", "working_hours"))
    )


def open_jobs_query() -> dict:
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date().isoformat()
    return {
        "active": True,
        "$or": [
            {"closing_date": {"$exists": False}},
            {"closing_date": None},
            {"closing_date": {"$gte": today}},
        ],
    }


async def correct_mysore_opening(db) -> None:
    """Correct the old two-city advert once, preserving edits and applications."""
    from lib.job_translations import SOURCE_ID
    match = {"id": SOURCE_ID, "location": "Mysore / Mangalore"}
    fields = ("location_kn", "description", "description_kn")
    original = await db.jobs.find_one(match, {key: 1 for key in fields})
    if not original:
        return
    replacements = {
        "location_kn": [("ಮೈಸೂರು / ಮಂಗಳೂರು", "ಮೈಸೂರು, ಕರ್ನಾಟಕ")],
        "description": [("Mysore and Mangalore", "Mysore, Karnataka"), ("Mysore / Mangalore", "Mysore, Karnataka")],
        "description_kn": [("ಮೈಸೂರು ಮತ್ತು ಮಂಗಳೂರಿನಲ್ಲಿ", "ಮೈಸೂರಿನಲ್ಲಿ"), ("ಮೈಸೂರು / ಮಂಗಳೂರು", "ಮೈಸೂರು, ಕರ್ನಾಟಕ")],
    }
    changes = {"location": "Mysore, Karnataka"}
    for key, pairs in replacements.items():
        old = original.get(key)
        if not old:
            continue
        new = old
        for before, after in pairs:
            new = new.replace(before, after)
        if new != old:
            match[key] = old
            changes[key] = new
    await db.jobs.update_one(match, {"$set": changes})
