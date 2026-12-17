"""Invoice inputs and the single calculation used by preview, storage and exports."""

from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from lib.months import MONTH_PATTERN, month_label, parse_billing_period
from lib.ledger import LedgerAmount, Payment

Money = Annotated[Decimal, Field(ge=0, le=1_000_000_000, decimal_places=2, allow_inf_nan=False)]
Quantity = Annotated[Decimal, Field(ge=0, le=1_000_000, decimal_places=2, allow_inf_nan=False)]
Percentage = Annotated[Decimal, Field(ge=0, le=100, decimal_places=2, allow_inf_nan=False)]
InvoiceNumber = Annotated[str, Field(min_length=1, max_length=16, pattern=r"^[A-Za-z0-9/-]+$")]
BillingMode = Literal["managed_services", "services_only", "placement_services"]
LineKey = Literal["skilled_men", "skilled_women", "semi_men", "semi_women", "unskilled_men", "unskilled_women", "overtime", "other", "men", "women"] | Annotated[str, Field(pattern=r"^item_[A-Za-z0-9_-]{1,64}$")]
LineAmount = Annotated[Decimal, Field(ge=0, le=1_000_000_000_000_000, decimal_places=2, allow_inf_nan=False)]
LINE_LABELS = {
    "skilled_men": ("Skilled", "Men"),
    "skilled_women": ("Skilled", "Women"),
    "semi_men": ("Semi-skilled", "Men"),
    "semi_women": ("Semi-skilled", "Women"),
    "unskilled_men": ("Unskilled", "Men"),
    "unskilled_women": ("Unskilled", "Women"),
    "overtime": ("Overtime / additional work", "N/A"),
    "other": ("Other charges", "N/A"),
}
SERVICE_LINE_LABELS = {"men": ("Manpower supply", "Men"), "women": ("Manpower supply", "Women")}
BILLING_LABELS = {"managed_services": "Managed services", "services_only": "Services only", "placement_services": "One-Time Recruitment & Placement"}


class InvoiceModel(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    @field_validator("*")
    @classmethod
    def printable_text(cls, value):
        if isinstance(value, str) and any(
            not (char in "\t\n\r" or 32 <= ord(char) <= 0xD7FF or 0xE000 <= ord(char) <= 0xFFFD or 0x10000 <= ord(char) <= 0x10FFFF)
            for char in value
        ):
            raise ValueError("Remove unsupported control characters from the text")
        return value


class InvoiceProfile(InvoiceModel):
    name: str = Field(default="Brothers Workforce Solutions", min_length=1, max_length=150)
    address: str = Field(default="1, Boregowda Complex, Belavadi Main Rd, Near Canara Bank, Krishnappa Block, Mysore, Karnataka - 570018", max_length=500)
    phone: str = Field(default="+91 96063 33542", max_length=40)
    email: str = Field(default="brothersworkforcesolutions@gmail.com", max_length=150)
    website: str = Field(default="brothersworkforcesolutions.in", max_length=150)
    gstin: str = Field(default="29EQOPR8753K1ZM", max_length=30)
    payment_details: str = Field(default="", max_length=800)


class InvoiceCompanyInput(InvoiceModel):
    name: str = Field(min_length=1, max_length=150)
    address: str = Field(default="", max_length=500)
    gstin: str = Field(default="", max_length=30)


class InvoiceCompany(InvoiceCompanyInput):
    id: str
    created_at: datetime


class InvoiceLine(InvoiceModel):
    key: LineKey
    category: str = Field(default="", max_length=150)
    description: str = Field(default="", max_length=1000)
    quantity: Quantity = Decimal("0")
    rate: Money = Decimal("0")
    # None uses quantity x rate. An entered total is retained exactly rather
    # than inferring a rounded unit rate and changing the invoice by a paise.
    amount: LineAmount | None = None

    @property
    def is_custom(self) -> bool:
        return self.key.startswith("item_")

    @model_validator(mode="after")
    def whole_people(self):
        if not self.is_custom and self.key not in ("overtime", "other") and self.quantity != self.quantity.to_integral_value():
            raise ValueError("Worker quantities must be whole numbers")
        if not self.is_custom and (self.amount is not None or self.category or self.description):
            raise ValueError("Use a custom invoice item for an entered category, description or amount")
        return self


def default_lines(billing_mode: BillingMode = "managed_services"):
    labels = SERVICE_LINE_LABELS if billing_mode == "services_only" else LINE_LABELS
    return [InvoiceLine(key=key) for key in labels]


class InvoiceInput(InvoiceModel):
    # Invoices saved before billing modes retain their wage-inclusive calculation.
    billing_mode: BillingMode = "managed_services"
    # Keep the bill-to snapshot even if a company record changes in the future.
    # Older saved invoices have no company reference and remain readable.
    company_id: UUID | None = None
    # A draft can calculate totals before its number is entered. Saving a new
    # invoice requires the stricter InvoiceNumber field on InvoiceCreate.
    invoice_number: str = Field(default="", max_length=16)
    client_name: str = Field(default="", max_length=150)
    client_address: str = Field(default="", max_length=500)
    client_gstin: str = Field(default="", max_length=30)
    invoice_date: date
    due_date: date | None = None
    service_month: str | None = Field(default=None, pattern=MONTH_PATTERN)
    locked_attendance_refs: dict[str,int] = Field(default_factory=dict,max_length=31)
    billing_period: str = Field(default="", max_length=100)
    supplier: InvoiceProfile = Field(default_factory=InvoiceProfile)
    lines: list[InvoiceLine] = Field(default_factory=default_lines, min_length=1, max_length=50)
    service_percentage: Percentage = Decimal("0")
    fixed_service_charge: LineAmount | None = None
    # Statutory contribution percentages are editable because the applicable
    # rate and wage basis can differ between client agreements.
    esi_percentage: Percentage = Decimal("0")
    pf_percentage: Percentage = Decimal("0")
    cgst_percentage: Percentage | None = None
    sgst_percentage: Percentage | None = None
    # Retain the recorded amount on invoices saved before percentage GST existed.
    gst_amount: Money = Decimal("0")
    notes: str = Field(default="", max_length=1000)

    @model_validator(mode="before")
    @classmethod
    def mode_default_lines(cls, values):
        if isinstance(values, dict) and "lines" not in values and values.get("billing_mode") == "services_only":
            return {**values, "lines": default_lines("services_only")}
        return values

    @model_validator(mode="after")
    def complete_lines(self):
        custom = [line.is_custom for line in self.lines]
        if any(custom):
            if not all(custom):
                raise ValueError("Do not mix custom invoice items with previous charge rows")
            if len({line.key for line in self.lines}) != len(self.lines):
                raise ValueError("Include each invoice item only once")
        elif len(self.lines) != len(self.line_labels) or {line.key for line in self.lines} != set(self.line_labels):
            raise ValueError("Include each invoice charge row exactly once")
        if self.due_date is not None and self.due_date < self.invoice_date:
            raise ValueError("Payment due date cannot be before the invoice date")
        if self.service_month is None:
            self.service_month = parse_billing_period(self.billing_period)
        if self.service_month and not self.billing_period:
            self.billing_period = month_label(self.service_month)
        # A stable order keeps saved invoices and both exports aligned with the template.
        if not any(custom):
            self.lines.sort(key=lambda line: list(self.line_labels).index(line.key))
        if self.fixed_service_charge is not None and (
            self.billing_mode != "managed_services" or not all(custom) or self.service_percentage
        ):
            raise ValueError("Use a fixed service charge with custom managed-service items and no service percentage")
        if self.billing_mode == "placement_services":
            if not all(custom):
                raise ValueError("Enter placement fees as custom invoice items")
            self.service_percentage = Decimal("0")
        if self.billing_mode != "managed_services":
            # Wages are only a service-charge reference in this mode, so wage
            # reimbursements and statutory contributions are not receivable.
            self.esi_percentage = Decimal("0")
            self.pf_percentage = Decimal("0")
        if self.uses_gst_percentages:
            self.cgst_percentage = self.cgst_percentage if self.cgst_percentage is not None else Decimal("0")
            self.sgst_percentage = self.sgst_percentage if self.sgst_percentage is not None else Decimal("0")
            self.gst_amount = Decimal("0")
        return self

    @property
    def uses_gst_percentages(self) -> bool:
        return self.cgst_percentage is not None or self.sgst_percentage is not None

    @property
    def line_labels(self):
        return SERVICE_LINE_LABELS if self.billing_mode == "services_only" else LINE_LABELS


class InvoiceTotals(InvoiceModel):
    line_amounts: dict[str, Decimal]
    base_amount: Decimal
    service_charge: Decimal
    esi_amount: Decimal = Decimal("0")
    pf_amount: Decimal = Decimal("0")
    subtotal: Decimal
    cgst_amount: Decimal = Decimal("0")
    sgst_amount: Decimal = Decimal("0")
    gst_amount: Decimal
    total: Decimal


class Invoice(InvoiceInput):
    id: str
    invoice_number: str
    revision: int
    created_at: datetime
    updated_at: datetime
    totals: InvoiceTotals
    payment_status: Literal["Pending", "Partially Paid", "Paid"] = "Pending"
    opening_paid_amount: LedgerAmount | None = None
    payments: list[Payment] = Field(default_factory=list, max_length=5000)
    follow_up_date: date | None = None


def round_money(amount: Decimal) -> Decimal:
    return amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def calculate_invoice(invoice: InvoiceInput) -> InvoiceTotals:
    amounts = {line.key: round_money(line.amount if line.is_custom and line.amount is not None else line.quantity * line.rate) for line in invoice.lines}
    base = sum(amounts.values(), Decimal("0.00"))
    service = round_money(base * invoice.service_percentage / Decimal("100"))
    if invoice.billing_mode == "placement_services":
        service = base
    elif invoice.fixed_service_charge is not None:
        service = invoice.fixed_service_charge
    esi = round_money(base * invoice.esi_percentage / Decimal("100"))
    pf = round_money(base * invoice.pf_percentage / Decimal("100"))
    # Services-only wages are a calculation reference, never an amount receivable.
    subtotal = base + esi + pf + service if invoice.billing_mode == "managed_services" else service
    cgst = round_money(subtotal * (invoice.cgst_percentage or Decimal("0")) / Decimal("100"))
    sgst = round_money(subtotal * (invoice.sgst_percentage or Decimal("0")) / Decimal("100"))
    gst = cgst + sgst if invoice.uses_gst_percentages else invoice.gst_amount
    return InvoiceTotals(
        line_amounts=amounts, base_amount=base, service_charge=service, esi_amount=esi, pf_amount=pf,
        subtotal=subtotal, cgst_amount=cgst, sgst_amount=sgst, gst_amount=gst,
        total=subtotal + gst,
    )
