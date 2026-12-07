def due_enquiries(day: str) -> dict:
    """Open enquiries with a callback due on or before the ISO business date."""
    return {"status": {"$ne": "Closed"}, "follow_up_on": {"$gte": "0001-01-01", "$lte": day}}
