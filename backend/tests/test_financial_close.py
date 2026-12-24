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


def test_register_checks_compare_every_line():
    from lib.close import register_checks
    line = dict.fromkeys(("gross_wages", "payable", "pf_deduction", "esi_deduction",
                          "pf_employer_contribution", "esi_employer_contribution"), "0.10")
    totals = dict.fromkeys(line, "0.20")
    register = {"lines": [line, line], "totals": totals}
    assert register_checks([register, {}, dict(register, totals=dict(totals, payable="0.21"))]) == {
        "checked": 3, "exceptions": 2}
