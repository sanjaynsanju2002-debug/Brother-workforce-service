from unittest.mock import AsyncMock
from types import SimpleNamespace
import pytest
from fastapi import HTTPException
from lib.close import editable,contributions,auth
from routers import workflows


@pytest.mark.asyncio
async def test_guard_both_months_and_require_finished_review(monkeypatch):
    db=AsyncMock()
    monkeypatch.setattr(auth,"db",db)
    monkeypatch.setattr(workflows,"db",db)
    db.settings.find_one.side_effect=lambda q: {"closed":q["id"]=="close:2025-01"}
    await editable("2025-02")
    with pytest.raises(HTTPException) as exc:
        await editable("2025-02","2025-01")
    assert exc.value.status_code==409
    req=SimpleNamespace(state=SimpleNamespace(admin={"name":"owner"}))
    evidence={"completed":False,"fingerprint":"a"*64}
    monkeypatch.setattr(workflows,"review_evidence",AsyncMock(return_value=evidence))
    with pytest.raises(HTTPException):
        await workflows.financial_close(req,"2025-01",True,"a"*64)
    evidence["completed"]=True
    with pytest.raises(HTTPException):
        await workflows.financial_close(req,"2025-01",True,"b"*64)
    db.settings.update_one.assert_not_awaited()
    await workflows.financial_close(req,"2025-01",True,"a"*64)
    db.settings.update_one.assert_awaited_once()


def test_summary_excludes_client_payroll():
    p={"totals":{"pf_deduction":"99.39","pf_employer_contribution":"42.25"}}
    data=contributions([p,dict(p,cost_responsibility="Client")],[{"totals":{"gst_amount":"13.20"}}])
    assert data["pf_deduction"]=="99.39" and data["gst_amount"]=="13.20"
