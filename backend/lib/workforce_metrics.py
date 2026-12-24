"""Aggregate assignment coverage at two dates without disclosing worker details."""
from datetime import date, timedelta


def retention(rows, today):
    baseline = today - timedelta(days=90)
    earlier, current = set(), set()
    excluded = 0
    for row in rows:
        worker = row.get("worker_id")
        try:
            start = date.fromisoformat(row["start_date"])
            end = date.fromisoformat(row["end_date"]) if row.get("end_date") else None
        except (KeyError, TypeError, ValueError):
            excluded += 1
            continue
        status = row.get("status")
        if (not worker or status not in ("Active", "Completed")
                or (end and end < start)
                or (status == "Completed" and (not end or end > today))):
            excluded += 1
            continue
        if start <= baseline and (not end or end >= baseline):
            earlier.add(worker)
        if start <= today and status == "Active" and (not end or end >= today):
            current.add(worker)
    return {"since": baseline.isoformat(), "today": today.isoformat(),
            "initial": len(earlier), "retained": len(earlier & current),
            "current": len(current), "excluded": excluded}
