"""Validated bank records; monetary values are always integer paise."""
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, model_validator
from lib.accounting_chart import BANK_POSTING_CODES
from lib.bank_accounting import ACCOUNT_POSTING
from lib.ledger import today
from lib.months import MONTH_PATTERN

SignedMoney = Annotated[Decimal, Field(ge=-100_000_000_000_000, le=100_000_000_000_000, decimal_places=2, allow_inf_nan=False)]
Category = Literal['Bank charge', 'Interest income', 'Transfer in', 'Transfer out', 'Loan received', 'Loan repaid', 'Owner drawings', 'Tax / statutory payment', 'GST payment', 'ESIC payment', 'Chart of accounts']
CREDITS = {'Interest income', 'Transfer in', 'Loan received'}

class BankInput(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    request_id: UUID
    name: str = Field(min_length=1, max_length=80)
    opening_date: date
    opening_balance: SignedMoney
    @model_validator(mode='after')
    def valid(self):
        if self.opening_date.isoformat() > today() or any(ord(c) < 32 for c in self.name):
            raise ValueError('Choose a valid nickname and an opening date no later than today')
        return self

class BankAccount(BaseModel):
    id: str
    name: str
    name_key: str
    opening_date: str
    opening_balance_paise: int
    revision: int = Field(ge=1)
    created_at: str

class StatementRow(BaseModel):
    id: str = Field(pattern=r'^[a-f0-9]{64}$')
    account_id: str
    transaction_date: str
    month: str = Field(pattern=MONTH_PATTERN)
    description: str = Field(min_length=1, max_length=500)
    reference: str = Field(default='', max_length=150)
    amount_paise: int = Field(ge=-10**16, le=10**16)
    status: Literal['Active', 'Voided'] = 'Active'
    status_reason: str = ''
    revision: int = Field(ge=1)
    created_at: str
    @model_validator(mode='after')
    def valid(self):
        if date.fromisoformat(self.transaction_date).isoformat() != self.transaction_date or self.transaction_date[:7] != self.month or not self.amount_paise:
            raise ValueError('Invalid statement date or amount')
        return self

class BankEntry(StatementRow):
    id: str = Field(pattern=r'^adjustment-[a-f0-9]{64}$')
    account_name: str
    statement_id: str = Field(pattern=r'^[a-f0-9]{64}$')
    category: Category
    account_code: int | None = Field(default=None, strict=True)
    notes: str = Field(default='', max_length=500)
    created_by: str
    corrections: list[dict] = Field(default_factory=list)
    @model_validator(mode='after')
    def sign(self):
        if self.category == ACCOUNT_POSTING:
            if self.account_code not in BANK_POSTING_CODES:
                raise ValueError('Choose a valid offset account')
            return self
        if self.account_code is not None:
            raise ValueError('An account code requires a chart-of-accounts posting')
        if (self.amount_paise > 0) != (self.category in CREDITS):
            raise ValueError('Category does not match the bank transaction direction')
        return self

class BankLink(BaseModel):
    id: str = Field(pattern=r'^[a-f0-9]{64}$')
    account_id: str
    source_ref: str = Field(max_length=200)
    transaction_date: str
    source_signature: str = Field(pattern=r'^[a-f0-9]{64}$')
    statement_id: str | None = None
    revision: int = Field(ge=1)
    created_at: str
    updated_at: str
    by: str

class BankPeriod(BaseModel):
    id: str
    account_id: str
    month: str = Field(pattern=MONTH_PATTERN)
    statement_opening_paise: int
    statement_closing_paise: int
    reviewed: bool
    source_fingerprint: str = Field(pattern=r'^[a-f0-9]{64}$')
    notes: str = Field(default='', max_length=1000)
    revision: int = Field(ge=1)
    created_at: str
    updated_at: str
    reviewed_by: str | None = None
