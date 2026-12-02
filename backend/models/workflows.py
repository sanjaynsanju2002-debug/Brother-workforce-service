"""Owner workflow records; no payment, external delivery or client access is implied."""
from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from pydantic import Field, model_validator
from lib.months import MONTH_PATTERN
from lib.invoices import BillingMode, InvoiceModel, Money, Quantity, Percentage
from models.operations import Identifier


class WorkTaskInput(InvoiceModel):
    title: str = Field(min_length=1, max_length=150)
    due_date: date
    responsible: str = Field(default="Owner", min_length=1, max_length=80)
    notes: str = Field(default="", max_length=1000)
    status: Literal["Open", "Done"] = "Open"
    revision: int | None = Field(default=None, ge=1)


class WorkTask(WorkTaskInput):
    id: Identifier
    created_at: datetime
    updated_at: datetime
    completed_at: datetime | None = None
    completed_by: str | None = None


class ReviewInput(InvoiceModel):
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    notes: str = Field(min_length=5, max_length=1000)
    revision: int | None = Field(default=None, ge=1)


class MonthReview(ReviewInput):
    id: Identifier
    month: str = Field(pattern=MONTH_PATTERN)
    step: Literal["attendance", "payroll", "billing", "payments", "banking", "reports"]
    reviewed_by: str
    created_at: datetime
    updated_at: datetime


class QuoteLine(InvoiceModel):
    description: str = Field(min_length=1, max_length=300)
    unit: Literal["Person / month", "Person / day", "Hour", "Fixed amount"] = "Person / month"
    quantity: Quantity = Field(gt=0)
    rate: Money = Field(gt=0)


class QuoteInput(InvoiceModel):
    company_id: Identifier
    title: str = Field(min_length=1, max_length=150)
    status: Literal["Draft", "Sent", "Approved", "Declined"] = "Draft"
    quote_date: date
    valid_until: date
    contract_start: date | None = None
    contract_end: date | None = None
    payment_days: int = Field(default=30, ge=0, le=365)
    billing_mode: BillingMode = "managed_services"
    lines: list[QuoteLine] = Field(min_length=1, max_length=30)
    service_percentage: Percentage = Decimal("0")
    esi_percentage: Percentage = Decimal("0")
    pf_percentage: Percentage = Decimal("0")
    cgst_percentage: Percentage = Decimal("0")
    sgst_percentage: Percentage = Decimal("0")
    terms: str = Field(default="", max_length=1000)
    revision: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def dates(self):
        if self.valid_until < self.quote_date:
            raise ValueError("Quotation validity cannot end before its issue date")
        if self.contract_start and self.contract_end and self.contract_end < self.contract_start:
            raise ValueError("Contract end cannot be before its start")
        return self


class Quote(QuoteInput):
    id: Identifier
    number: str
    company_name: str
    created_at: datetime
    updated_at: datetime
