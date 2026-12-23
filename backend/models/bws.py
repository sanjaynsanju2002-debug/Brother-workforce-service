"""Pydantic v2 models for Brothers Workforce Solutions. Mirror these in frontend/src/types.ts."""

import uuid
from datetime import date, datetime, timezone
from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field, ValidationInfo, field_validator, model_validator

from lib.jobs import DEFAULT_JOB_TITLE, has_job_search_details


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _uid() -> str:
    return str(uuid.uuid4())


# ---------- Worker applications ----------
class WorkerCreate(BaseModel):
    full_name: str
    mobile: str
    email: Optional[str] = None
    whatsapp: Optional[str] = None
    age: Optional[str] = None
    gender: Optional[str] = None
    current_location: str
    education: Optional[str] = None
    experience: Optional[str] = None
    skill_category: str
    skills: Optional[str] = None
    previous_experience: Optional[str] = None
    preferred_location: Optional[str] = None
    expected_salary: Optional[str] = None
    availability: Optional[str] = None
    job_id: Optional[str] = None
    consent_to_share: bool = False


class Worker(WorkerCreate):
    id: str = Field(default_factory=_uid)
    job_title: Optional[str] = None
    resume_filename: Optional[str] = None
    source: str = "Website Application"
    status: str = "New"
    created_at: datetime = Field(default_factory=_now)


class QualificationUpdate(BaseModel):
    model_config = {"extra": "forbid"}
    education: Optional[str] = Field(..., max_length=500)

    @field_validator("education")
    @classmethod
    def clean_qualification(cls, value: Optional[str]) -> Optional[str]:
        return (value.strip() or None) if value is not None else None


# ---------- Company manpower requests ----------
class CompanyRequestCreate(BaseModel):
    company_name: str
    contact_person: str
    designation: Optional[str] = None
    mobile: str
    email: Optional[str] = None
    company_location: str
    industry: Optional[str] = None
    workforce_type: Optional[str] = None
    job_role: str
    worker_count: str
    shift_details: Optional[str] = None
    joining_date: Optional[str] = None
    work_location: Optional[str] = None
    description: Optional[str] = None


class CompanyRequest(CompanyRequestCreate):
    reference: Optional[str] = None
    id: str = Field(default_factory=_uid)
    status: str = "Pending"
    created_at: datetime = Field(default_factory=_now)


class CompanyEnquirySubmission(CompanyRequestCreate):
    email: EmailStr | None = None
    request_id: uuid.UUID | None = None


AcknowledgementStatus = Literal["queued", "sent", "failed", "skipped"]


class AdminCompanyRequest(CompanyRequest):
    reference_number: int | None = None
    follow_up_on: date | None = None
    acknowledgement_status: AcknowledgementStatus | None = None


class EnquiryFollowUpUpdate(BaseModel):
    follow_up_on: date | None


# ---------- Job listings ----------
class JobCreate(BaseModel):
    title_kn: Optional[str] = Field(default=None, max_length=4000)
    location_kn: Optional[str] = Field(default=None, max_length=4000)
    experience_kn: Optional[str] = Field(default=None, max_length=4000)
    shift_kn: Optional[str] = Field(default=None, max_length=4000)
    qualification: Optional[str] = Field(default=None, max_length=4000)
    qualification_kn: Optional[str] = Field(default=None, max_length=4000)
    working_hours: Optional[str] = Field(default=None, max_length=4000)
    working_hours_kn: Optional[str] = Field(default=None, max_length=4000)
    benefits: Optional[str] = Field(default=None, max_length=4000)
    benefits_kn: Optional[str] = Field(default=None, max_length=4000)
    salary_basis: Optional[str] = Field(default=None, max_length=4000)
    schema_ready: bool = False
    title: str = DEFAULT_JOB_TITLE
    location: str = "Mysore, Karnataka"
    skill_category: str = "Skilled"
    experience: Optional[str] = None
    salary: Optional[str] = None
    shift: Optional[str] = None
    openings: int = Field(default=1, ge=1)
    description: Optional[str] = None
    description_kn: Optional[str] = None
    closing_date: Optional[str] = None
    employer_name: Optional[str] = None

    @field_validator("title", "location", "skill_category", "openings", mode="before")
    @classmethod
    def use_default_for_blank_field(cls, value, info: ValidationInfo):
        if value is None or (isinstance(value, str) and not value.strip()):
            return cls.model_fields[info.field_name].default
        return value

    @model_validator(mode="after")
    def verify_job_search_details(self):
        if self.schema_ready and not has_job_search_details(self.model_dump()):
            self.schema_ready = False
        return self

    @field_validator("closing_date")
    @classmethod
    def validate_closing_date(cls, value: Optional[str]) -> Optional[str]:
        value = value.strip() if value else None
        if not value:
            return None
        try:
            datetime.strptime(value, "%Y-%m-%d")
        except ValueError as exc:
            raise ValueError("Use YYYY-MM-DD for the closing date") from exc
        return value


class Job(JobCreate):
    id: str = Field(default_factory=_uid)
    active: bool = True
    created_at: datetime = Field(default_factory=_now)
    updated_at: Optional[datetime] = None


class JobApplicationCount(BaseModel):
    job_id: str
    title: str
    applications: int


class EnquiryAging(BaseModel):
    pending_total: int
    older_than_2_days: int
    oldest_days: int


class StatusUpdate(BaseModel):
    status: str


class ActiveUpdate(BaseModel):
    active: bool


class AdminStats(BaseModel):
    workers: int
    requests: int
    open_requests: int
    active_jobs: int
    email_configured: bool = False


class Ok(BaseModel):
    ok: bool


# ---------- Email settings & domain verification ----------
class DnsRecord(BaseModel):
    record: Optional[str] = None
    name: Optional[str] = None
    type: Optional[str] = None
    ttl: Optional[str] = None
    status: Optional[str] = None
    value: Optional[str] = None
    priority: Optional[int] = None


class EmailDomain(BaseModel):
    id: str
    name: str
    status: str
    region: Optional[str] = None
    created_at: Optional[str] = None
    records: list[DnsRecord] = []


class EmailStatus(BaseModel):
    key_configured: bool
    sender: str
    recipients: list[str]
    using_shared_sender: bool
    key_restricted: bool = False
    domains: list[EmailDomain] = []
    error: Optional[str] = None


class DomainCreate(BaseModel):
    name: str


class EmailSettingsUpdate(BaseModel):
    sender: str
    recipients: list[str]


class TestEmail(BaseModel):
    to: Optional[str] = None


class TestEmailResult(BaseModel):
    ok: bool
    email_id: Optional[str] = None
    sent_to: list[str] = []
    detail: Optional[str] = None


class SecurityInfo(BaseModel):
    is_default: bool


class PinChange(BaseModel):
    new_pin: str


class WorkerFilters(BaseModel):
    skill_categories: list[str] = []
    locations: list[str] = []
    availabilities: list[str] = []
