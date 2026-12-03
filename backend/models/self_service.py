"""Employee requests and explicit owner-controlled publication records."""
from datetime import date, datetime
from typing import Literal
from pydantic import Field, model_validator
from lib.invoices import InvoiceModel
from lib.months import MONTH_PATTERN
from models.operations import Identifier

class EmployeeRequestInput(InvoiceModel):
    request_id: Identifier
    kind: Literal["Leave", "Salary query", "Document query"]
    start_date: date | None = None
    end_date: date | None = None
    month: str | None = Field(default=None, pattern=MONTH_PATTERN)
    message: str = Field(min_length=5, max_length=1000)

    @model_validator(mode="after")
    def context(self):
        if self.kind == "Leave":
            if not self.start_date or not self.end_date or self.end_date < self.start_date or (self.end_date - self.start_date).days > 30:
                raise ValueError("Choose a leave period of no more than 31 days")
        elif self.start_date or self.end_date:
            raise ValueError("Dates are only used for leave requests")
        if self.kind == "Salary query" and not self.month:
            raise ValueError("Choose the salary month")
        return self

class EmployeeRequest(EmployeeRequestInput):
    id: Identifier
    assignment_id: Identifier
    company_id: Identifier
    company_name: str
    employee_name: str
    employee_id: str | None = None
    status: Literal["Pending", "Approved", "Declined", "Resolved", "Cancelled"] = "Pending"
    reply: str = ""
    reviewed_by: str | None = None
    revision: int = Field(ge=1)
    created_at: datetime
    updated_at: datetime

class RequestDecision(InvoiceModel):
    revision: int = Field(ge=1)
    status: Literal["Approved", "Declined", "Resolved"]
    reply: str = Field(min_length=5, max_length=1000)

class PortalAccessInput(InvoiceModel):
    enabled: bool
    revision: int | None = Field(default=None, ge=1)

class PublicationInput(InvoiceModel):
    published: bool
    revision: int | None = Field(default=None, ge=1)
    payroll_revision: int | None = Field(default=None, ge=1)
    fingerprint: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
