from unittest.mock import AsyncMock
import pytest
from fastapi import HTTPException
from lib.recycle import prepare_restore


@pytest.mark.asyncio
@pytest.mark.parametrize("name", ["invoices", "expenses", "payroll"])
async def test_closed_month_blocks_restoring_financial_records(name):
    settings = AsyncMock()
    settings.find_one.return_value = {"_id": "closed"}
    record = {"service_month": "2026-11", "revision": 2}
    with pytest.raises(HTTPException) as exc:
        await prepare_restore({"settings": settings}, name, record, None)
    assert exc.value.status_code == 409
    assert settings.find_one.await_args.args[0] == {"id": "close:2026-11", "closed": True}
    assert record["revision"] == 2


@pytest.mark.asyncio
async def test_recovered_document_rejects_stale_revision():
    row = {"revision": 4}
    await prepare_restore({}, "documents", row, None)
    assert row["revision"] == 5
