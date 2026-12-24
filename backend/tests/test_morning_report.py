from datetime import datetime
from unittest.mock import AsyncMock
import pytest
from lib.morning_report import IST, FIELDS, capture


@pytest.mark.asyncio
async def test_internal_report_ist_window_and_minimal_data():
    db = AsyncMock()
    db.management_reports.find_one.return_value = None
    data = dict.fromkeys(FIELDS, 0)
    overview = AsyncMock(return_value=dict(data, date="2026-12-24", reminders=[{"private": True}]))
    now = datetime(2026, 12, 24, 8, tzinfo=IST)
    await capture(db, now.replace(hour=7), overview)
    overview.assert_not_awaited()
    await capture(db, now, overview)
    db.management_reports.update_one.assert_awaited_once_with(
        {"_id": "2026-12-24"}, {"$setOnInsert": dict(data, date="2026-12-24", captured_at=now.isoformat())}, upsert=True)
    db.management_reports.find_one.return_value = {"_id": "2026-12-24"}
    await capture(db, now, overview)
    overview.assert_awaited_once()
