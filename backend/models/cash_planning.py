"""Planning assumptions, deliberately separate from the accounting ledger."""
from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from pydantic import Field, model_validator
from lib.invoices import InvoiceModel, Money
from lib.ledger import today
from models.banking import SignedMoney
from models.operations import Identifier

class CashScenarioInput(InvoiceModel):
    start_date: date
    end_date: date
    opening_cash: SignedMoney
    notes: str = Field(min_length=5, max_length=1000)
    revision: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def period(self):
        if self.end_date < self.start_date or (self.end_date - self.start_date).days > 180:
            raise ValueError("Choose a forecast horizon of no more than 181 days")
        return self

class CashScenario(CashScenarioInput):
    id: Identifier
    created_at: datetime
    updated_at: datetime

class CashEventInput(InvoiceModel):
    title: str = Field(min_length=1, max_length=150)
    expected_date: date
    direction: Literal["In", "Out"]
    source: Literal["Manual", "Invoice", "Payroll", "Expense"] = "Manual"
    source_id: Identifier | None = None
    amount: Money | None = None
    status: Literal["Open", "Cancelled"] = "Open"
    notes: str = Field(default="", max_length=1000)
    revision: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def basis(self):
        if self.source == "Manual":
            if self.source_id is not None or self.amount is None or self.amount <= 0:
                raise ValueError("Enter a positive manual planned amount without a linked record")
        elif not self.source_id or self.amount is not None:
            raise ValueError("Choose the source record; its current balance supplies the amount")
        if (self.source == "Invoice" and self.direction != "In") or (self.source in {"Payroll", "Expense"} and self.direction != "Out"):
            raise ValueError("Direction must match the linked source")
        return self

class CashEvent(CashEventInput):
    id: Identifier
    source_ref: str | None = None
    created_at: datetime
    updated_at: datetime
