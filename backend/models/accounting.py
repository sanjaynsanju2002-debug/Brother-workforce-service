"""Validated double-entry vouchers shared by posting and backup restore."""
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from lib.accounting_chart import ACCOUNTS
from lib.ledger import LedgerAmount

ACCOUNT_CODES = {code for code, _, _ in ACCOUNTS}


class JournalLine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_code: int = Field(strict=True)
    debit: LedgerAmount | None = None
    credit: LedgerAmount | None = None

    @model_validator(mode="after")
    def validate_line(self):
        if self.account_code not in ACCOUNT_CODES:
            raise ValueError("Choose a listed account")
        if (self.debit is None) == (self.credit is None) or (self.debit or self.credit or 0) <= 0:
            raise ValueError("Each line needs a positive debit or credit")
        return self


class JournalVoucher(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    id: str = Field(pattern=r"^[1-9][0-9]{0,14}$")
    entry_date: date
    description: str = Field(min_length=1, max_length=240)
    reference: str = Field(default="", max_length=150)
    lines: list[JournalLine] = Field(min_length=2, max_length=100)

    @model_validator(mode="after")
    def validate_totals(self):
        debits = sum((line.debit or Decimal(0) for line in self.lines), Decimal(0))
        credits = sum((line.credit or Decimal(0) for line in self.lines), Decimal(0))
        if debits != credits:
            raise ValueError("Voucher debits and credits must agree")
        return self


class PostedVoucher(JournalVoucher):
    posted_by: str
    created_at: datetime
