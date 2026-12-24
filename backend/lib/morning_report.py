"""One aggregate daily report per IST day. Never contacts a recipient."""
import asyncio
import logging
from datetime import datetime
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
FIELDS = ("deployed_workers", "unmarked", "shortages", "missing_documents",
          "outstanding", "overdue", "salary_balance")


async def capture(db, now, overview):
    day = now.astimezone(IST).date().isoformat()
    if now.astimezone(IST).hour < 8 or await db.management_reports.find_one({"_id": day}, {"_id": 1}):
        return
    data = await overview()
    if data["date"] != day:
        return
    report = {k: data[k] for k in FIELDS}
    report.update(date=day, captured_at=now.isoformat())
    await db.management_reports.update_one({"_id": day}, {"$setOnInsert": report}, upsert=True)
    logging.info("BWS internal daily report ready for %s", day)


async def scheduler(db):
    from routers.operations import overview
    while True:
        try:
            await capture(db, datetime.now(IST), overview)
        except Exception as error:
            logging.warning("BWS internal daily report unavailable (%s)", type(error).__name__)
        await asyncio.sleep(900)
