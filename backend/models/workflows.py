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


QuotationType = Literal["managed_staffing", "one_time_recruitment"]
QUOTATION_LABELS = {
    "managed_staffing": "Managed Staffing Services",
    "one_time_recruitment": "One-Time Recruitment & Placement",
}


class QuoteLine(InvoiceModel):
    description: str = Field(min_length=1, max_length=300)
    unit: Literal["Person / month", "Person / day", "Hour", "Fixed amount", "Placement"] = "Person / month"
    quantity: Quantity = Field(gt=0)
    rate: Money = Field(gt=0)


class QuoteInput(InvoiceModel):
    contract_stage: Literal["Untracked", "In review", "Awaiting signatures", "Signed", "Ended"] = "Untracked"
    contract_reference: str = Field(default="", max_length=100)
    company_id: Identifier | None = None
    enquiry_id: Identifier | None = None
    company_name: str = Field(default="", max_length=150)
    title: str = Field(min_length=1, max_length=150)
    status: Literal["Draft", "Sent", "Approved", "Declined"] = "Draft"
    quote_date: date
    valid_until: date
    contract_start: date | None = None
    contract_end: date | None = None
    payment_days: int = Field(default=30, ge=0, le=365)
    service_type: QuotationType | None = None
    billing_mode: BillingMode = "managed_services"
    contact_name: str = Field(default="", max_length=150)
    worksite: str = Field(default="", max_length=200)
    scope: str = Field(default="", max_length=1000)
    service_fee_per_worker: Money | None = None
    lines: list[QuoteLine] = Field(min_length=1, max_length=30)
    service_percentage: Percentage = Decimal("0")
    esi_percentage: Percentage = Decimal("0")
    pf_percentage: Percentage = Decimal("0")
    cgst_percentage: Percentage = Decimal("0")
    sgst_percentage: Percentage = Decimal("0")
    terms: str = Field(default="", max_length=1000)
    revision: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def validate_terms(self):
        if self.contract_stage != "Untracked" and self.status != "Approved":
            raise ValueError("Approve the quotation before tracking a contract")
        if self.contract_stage in ("Signed", "Ended") and not self.contract_reference.strip():
            raise ValueError("Enter the external contract reference")
        if not self.company_name and self.company_id is None:
            raise ValueError("Enter the company name")
        if self.enquiry_id and self.company_id:
            raise ValueError("Select one company source for the quotation")
        if self.valid_until < self.quote_date:
            raise ValueError("Quotation validity cannot end before its issue date")
        if self.contract_start and self.contract_end and self.contract_end < self.contract_start:
            raise ValueError("Contract end cannot be before its start")
        if self.service_type:
            unit = "Placement" if self.service_type == "one_time_recruitment" else "Person / month"
            if any(line.unit != unit or line.quantity != line.quantity.to_integral_value() for line in self.lines):
                raise ValueError(f"Enter a whole number of workers for each role using the {unit} unit")
            if self.service_type == "one_time_recruitment":
                if self.service_fee_per_worker is not None or any((self.service_percentage, self.esi_percentage, self.pf_percentage)):
                    raise ValueError("Enter recruitment fees on the placement rows")
            elif self.service_fee_per_worker is not None:
                if self.service_percentage:
                    raise ValueError("Choose either a fixed or percentage service charge")
                if self.service_fee_per_worker * sum(line.quantity for line in self.lines) > 1_000_000_000_000_000:
                    raise ValueError("Total service charge exceeds the supported amount")
        elif self.service_fee_per_worker is not None:
            raise ValueError("Select managed staffing to enter a fixed fee per worker")
        if self.billing_mode == "placement_services":
            raise ValueError("Select the quotation service type for recruitment pricing")
        return self


class Quote(QuoteInput):
    id: Identifier
    number: str
    enquiry_reference: str | None = None
    company_name: str = Field(min_length=1, max_length=150)
    created_at: datetime
    updated_at: datetime
