"""Read-only counts, without employee identifiers in reports."""

from collections import Counter


async def integrity(db):
    companies = {c["id"] async for c in db.clients.find({}, {"id": 1})}
    workers = {r["id"] async for r in db.workers.find({}, {"id": 1})}
    people = {
        a["id"]: a
        async for a in db.assignments.find(
            {}, {"id": 1, "client_id": 1, "worker_id": 1}
        )
    }
    broken = sum(
        a.get("client_id") not in companies or a.get("worker_id") not in workers
        for a in people.values()
    )
    days = Counter()
    entries = missing = duplicate = 0
    async for sheet in db.attendance.find(
        {}, {"company_id": 1, "attendance_date": 1, "rows.assignment_id": 1}
    ):
        company = sheet.get("company_id")
        days[company, sheet.get("attendance_date")] += 1
        broken += int(company not in companies)
        seen = set()
        for row in sheet.get("rows", []):
            key = row.get("assignment_id")
            entries += 1
            duplicate += int(key in seen)
            seen.add(key)
            missing += int(key not in people or people[key].get("client_id") != company)
    return dict(
        workers=len(workers),
        assignments=len(people),
        sheets=sum(days.values()),
        entries=entries,
        broken=broken + missing,
        duplicates=duplicate + sum(days.values()) - len(days),
    )


async def monitor(db):
    """Record only aggregate health indicators in the deployment log."""
    import logging
    import asyncio
    from lib.client_assets import logo_coverage

    log = logging.getLogger(__name__)
    while True:
        try:
            result = await integrity(db)
            logos = await logo_coverage(db)
            gaps = logos["required"] - logos["stored"]
            emit = log.warning if gaps or result["broken"] or result["duplicates"] else log.info
            emit("BWS integrity %s missing logos=%d", result, gaps)
        except Exception as error:
            log.warning("BWS integrity check unavailable (%s)", type(error).__name__)
        await asyncio.sleep(1800)
