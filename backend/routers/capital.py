"""Owner capital contributions, kept outside revenue, expenses and payroll."""
from datetime import date, datetime, timezone
from decimal import Decimal
from uuid import UUID
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from lib.auth import require_owner
from lib.db import db
from lib.ledger import LedgerAmount, money, today
from lib.months import MONTH_PATTERN

router = APIRouter(prefix="/admin/capital", dependencies=[Depends(require_owner)])
PAGE_SIZE = 50


class CapitalInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID
    deposit_date: date
    amount: LedgerAmount = Field(gt=0)
    bank_name: str = Field(min_length=1, max_length=80)
    source_name: str = Field(default="", max_length=150)
    reference: str = Field(default="", max_length=100)
    notes: str = Field(default="", max_length=300)

    @field_validator("deposit_date")
    @classmethod
    def past_deposit(cls, value):
        if value.isoformat() > today():
            raise ValueError("Choose today or an earlier deposit date")
        return value

    @field_validator("bank_name", "source_name", "reference", "notes")
    @classmethod
    def plain_text(cls, value):
        if any(ord(character) < 32 for character in value):
            raise ValueError("Use a single line of text")
        return value


class CapitalRecord(BaseModel):
    id: str
    deposit_date: date
    month: str = Field(pattern=MONTH_PATTERN)
    amount: LedgerAmount = Field(gt=0)
    amount_paise: int = Field(gt=0)
    bank_name: str
    source_name: str = ""
    reference: str = ""
    notes: str = ""
    status: Literal["Active", "Voided"]
    revision: int = Field(ge=1)
    created_at: datetime
    created_by: str = Field(min_length=1, max_length=150)
    voided_at: str | None = None
    voided_by: str | None = None
    void_reason: str | None = None

    @model_validator(mode="after")
    def coherent_record(self):
        if self.month != self.deposit_date.isoformat()[:7] or self.amount * 100 != self.amount_paise:
            raise ValueError("Deposit date or amount does not match its recorded total")
        if self.status == "Voided" and (not self.voided_at or not self.voided_by or len((self.void_reason or "").strip()) < 10):
            raise ValueError("Voided entries require a date, owner and reason")
        return self


class VoidInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    revision: int = Field(ge=1)
    reason: str = Field(min_length=10, max_length=300)


async def total_for(query):
    result = await db.capital_contributions.aggregate([
        {"$match": {**query, "status": "Active"}},
        {"$group": {"_id": None, "amount": {"$sum": "$amount_paise"}}},
    ]).to_list(1)
    return money(Decimal(result[0]["amount"] if result else 0) / 100)


@router.get("")
async def list_capital(month: str = Query(pattern=MONTH_PATTERN), page: int = Query(1, ge=1)):
    query = {"month": month}
    records = await db.capital_contributions.find(query, {"_id": 0}).sort([
        ("deposit_date", -1), ("created_at", -1), ("id", 1),
    ]).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).to_list(PAGE_SIZE)
    return {"month": month, "items": [CapitalRecord(**record) for record in records],
            "month_total": await total_for(query), "all_time_total": await total_for({}),
            "total": await db.capital_contributions.count_documents(query), "page": page, "page_size": PAGE_SIZE}


@router.post("", response_model=CapitalRecord)
async def create_capital(payload: CapitalInput, request: Request):
    record_id = str(payload.request_id)
    values = {"deposit_date": payload.deposit_date.isoformat(), "month": payload.deposit_date.isoformat()[:7],
              "amount": money(payload.amount), "amount_paise": int(payload.amount * 100),
              "bank_name": payload.bank_name, "source_name": payload.source_name, "reference": payload.reference, "notes": payload.notes}
    existing = await db.capital_contributions.find_one({"_id": record_id})
    if existing:
        if any(existing.get(key, "" if key == "source_name" else None) != value for key, value in values.items()):
            raise HTTPException(409, "This deposit request was saved with different details. Reload the register before recording another entry.")
        return CapitalRecord(**existing)
    record = {"_id": record_id, "id": record_id, **values, "status": "Active", "revision": 1,
              "created_at": datetime.now(timezone.utc).isoformat(), "created_by": request.state.admin["name"]}
    try:
        await db.capital_contributions.insert_one(record)
    except DuplicateKeyError:
        existing = await db.capital_contributions.find_one({"_id": record_id})
        if not existing or any(existing.get(key, "" if key == "source_name" else None) != value for key, value in values.items()):
            raise HTTPException(409, "This deposit was already recorded. Reload the register.")
        return CapitalRecord(**existing)
    request.state.audit_subject = f"Owner capital deposit · {record_id}"
    return CapitalRecord(**record)


@router.post("/{record_id}/void", response_model=CapitalRecord)
async def void_capital(record_id: UUID, payload: VoidInput, request: Request):
    record = await db.capital_contributions.find_one_and_update(
        {"id": str(record_id), "revision": payload.revision, "status": "Active"},
        {"$set": {"status": "Voided", "void_reason": payload.reason, "voided_by": request.state.admin["name"],
                  "voided_at": datetime.now(timezone.utc).isoformat()}, "$inc": {"revision": 1}},
        return_document=ReturnDocument.AFTER, projection={"_id": 0})
    if not record:
        raise HTTPException(409, "This capital entry changed or was already voided. Reload the register.")
    request.state.audit_subject = f"Void owner capital deposit · {record_id}"
    return CapitalRecord(**record)
