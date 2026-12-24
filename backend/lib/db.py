"""Shared Mongo handle — import `client`/`db` from here (server.py, routers, seed.py)."""

import logging
import os
from pathlib import Path

from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ASCENDING, DESCENDING, IndexModel

load_dotenv(Path(__file__).parent.parent / ".env")

mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url, serverSelectionTimeoutMS=5000, connectTimeoutMS=5000)
db = client[os.environ["DB_NAME"]]

logger = logging.getLogger(__name__)

# One entry per collection: every field a route filters, sorts, or dedupes on. Applied by ensure_indexes() at startup.
INDEXES: dict[str, list[IndexModel]] = {
    "recycle": [IndexModel([("expires", 1)], expireAfterSeconds=0)],
    "client_logos": [IndexModel([("client_id", 1)], unique=True)],
    "cash_scenarios": [IndexModel([("id", 1)], unique=True)],
    "cash_events": [IndexModel([("id", 1)], unique=True), IndexModel([("source_ref", 1)], unique=True, partialFilterExpression={"source_ref": {"$type": "string"}}), IndexModel([("expected_date", 1), ("status", 1)])],
    "employee_requests": [IndexModel([("id", 1)], unique=True), IndexModel([("assignment_id", 1), ("created_at", -1)]), IndexModel([("company_id", 1), ("status", 1)])],
    "employee_portal_access": [IndexModel([("id", 1)], unique=True)],
    "payslip_publications": [IndexModel([("id", 1)], unique=True), IndexModel([("company_id", 1), ("month", -1)])],
    "work_tasks": [IndexModel([("id", 1)], unique=True), IndexModel([("status", 1), ("due_date", 1)])],
    "month_reviews": [IndexModel([("id", 1)], unique=True), IndexModel([("month", 1), ("step", 1)], unique=True)],
    "quotations": [IndexModel([("id", 1)], unique=True), IndexModel([("company_id", 1), ("updated_at", -1)])],
    "bank_accounts": [IndexModel([("id", 1)], unique=True), IndexModel([("name_key", 1)], unique=True)],
    "bank_statement_rows": [IndexModel([("id", 1)], unique=True), IndexModel([("account_id", 1), ("month", 1), ("status", 1)])],
    "bank_entries": [IndexModel([("id", 1)], unique=True), IndexModel([("statement_id", 1)], unique=True), IndexModel([("month", 1), ("status", 1)])],
    "bank_links": [IndexModel([("id", 1)], unique=True), IndexModel([("source_ref", 1)], unique=True), IndexModel([("statement_id", 1)], unique=True, partialFilterExpression={"statement_id": {"$type": "string"}})],
    "bank_periods": [IndexModel([("id", 1)], unique=True), IndexModel([("account_id", 1), ("month", 1)], unique=True)],
    "balance_sheets": [IndexModel([("id", 1)], unique=True), IndexModel([("month", 1)], unique=True)],
    "accounting_vouchers": [IndexModel([("id", 1)], unique=True), IndexModel([("entry_date", 1), ("created_at", 1), ("id", 1)]), IndexModel([("lines.account_code", 1), ("entry_date", 1)])],
    "capital_contributions": [IndexModel([("id", 1)], unique=True), IndexModel([("month", 1), ("deposit_date", -1)])],
    "public_rate_limits": [IndexModel([("expires_at", 1)], expireAfterSeconds=0)],
    "attendance": [IndexModel([("id", 1)], unique=True), IndexModel([("company_id", 1), ("attendance_date", 1)]), IndexModel([("status", 1), ("attendance_date", 1)])],
    "staffing_requirements": [IndexModel([("id", 1)], unique=True), IndexModel([("company_id", 1), ("status", 1)])],
    "recruitment": [IndexModel([("id", 1)], unique=True), IndexModel([("worker_id", 1)]), IndexModel([("follow_up_date", 1)])],
    "documents": [IndexModel([("id", 1)], unique=True), IndexModel([("expiry_date", 1)]), IndexModel([("worker_id", 1)])],
    "audit_events": [IndexModel([("id", 1)], unique=True), IndexModel([("at", -1)])],
    "status_checks": [IndexModel([("timestamp", DESCENDING)], name="timestamp_desc")],
    "workers": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("created_at", DESCENDING)], name="created_desc"),
        IndexModel([("job_id", ASCENDING), ("created_at", DESCENDING)], name="job_created"),
        IndexModel([("application_fingerprint", ASCENDING)], name="application_fingerprint", unique=True, sparse=True),
        IndexModel([("submission_hash", ASCENDING)], name="submission_hash", unique=True, sparse=True),
    ],
    "assignments": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("client_id", ASCENDING), ("employee_id_key", ASCENDING)], name="company_employee_id", unique=True, partialFilterExpression={"employee_id_key": {"$type": "string"}}),
        IndexModel([("worker_id", ASCENDING), ("status", ASCENDING)], name="worker_status"),
    ],
    "resume_files": [
        IndexModel([("worker_id", ASCENDING)], name="worker_id", unique=True),
    ],
    "company_requests": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("reference_number", ASCENDING)], name="reference_number", unique=True, sparse=True),
        IndexModel([("status", ASCENDING), ("created_at", DESCENDING)], name="status_created"),
    ],
    "jobs": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("active", ASCENDING), ("created_at", DESCENDING)], name="active_created"),
    ],
    "clients": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("visible", ASCENDING), ("sort_order", ASCENDING)], name="visible_order"),
    ],
    "settings": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
    "invoices": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("invoice_number", ASCENDING)], name="invoice_number", unique=True),
        IndexModel([("created_at", DESCENDING)], name="created_desc"),
        IndexModel([("company_id", ASCENDING), ("created_at", DESCENDING)], name="company_created"),
        IndexModel([("service_month", ASCENDING)], name="service_month"),
    ],
    "invoice_companies": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
    ],
    "expenses": [
        IndexModel([("month", ASCENDING), ("expense_date", DESCENDING), ("created_at", DESCENDING), ("id", ASCENDING)], name="month_date_created"),
    ],
    "payroll": [
        IndexModel([("company_id", ASCENDING), ("month", DESCENDING)], name="company_month"),
        IndexModel([("updated_at", DESCENDING)], name="updated_desc"),
    ],
    "admin_users": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("username", ASCENDING)], name="username", unique=True),
    ],
    "admin_sessions": [
        IndexModel([("token_hash", ASCENDING)], name="token_hash", unique=True),
        IndexModel([("expires_at", ASCENDING)], name="expires_ttl", expireAfterSeconds=0),
    ],
    "admin_login_attempts": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("expires_at", ASCENDING)], name="expires_ttl", expireAfterSeconds=0),
    ],
    "attendance_periods": [IndexModel([("id", 1)], unique=True), IndexModel([("company_id", 1), ("month", 1)], unique=True)],
    "attendance_requests": [IndexModel([("id", 1)], unique=True), IndexModel([("company_id", 1), ("month", 1), ("state", 1)]), IndexModel([("assignment_id", 1), ("attendance_date", 1), ("kind", 1)])],
    "attendance_notification_history": [IndexModel([("id", 1)], unique=True), IndexModel([("assignment_id", 1), ("created_at", -1)]), IndexModel([("company_id", 1), ("created_at", -1)])],
    "attendance_shift_overrides": [IndexModel([("company_id", 1), ("attendance_date", 1)])],
    "attendance_reminder_devices": [IndexModel([("token_hash", 1)], unique=True), IndexModel([("expires_at", 1)], expireAfterSeconds=0)],
    "attendance_manual_reminders": [IndexModel([("expires_at", 1)], expireAfterSeconds=0)],
    "employee_attendance_sessions": [
        IndexModel([("token_hash", ASCENDING)], name="token_hash", unique=True),
        IndexModel([("expires_at", ASCENDING)], name="expires_ttl", expireAfterSeconds=0),
        IndexModel([("assignment_id", ASCENDING)], name="assignment_id"),
    ],
    "employee_login_attempts": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("expires_at", ASCENDING)], name="expires_ttl", expireAfterSeconds=0),
    ],
    "attendance_report_deliveries": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("report_date", DESCENDING), ("status", ASCENDING)], name="date_status"),
    ],
    "journey_events": [IndexModel([("created_at", ASCENDING)], name="expires_90_days", expireAfterSeconds=7776000), IndexModel([("event", ASCENDING), ("created_at", DESCENDING)], name="event_date")],
    "visits": [IndexModel([("created_at", DESCENDING)], name="created_desc")],
    "cron_runs": [
        IndexModel([("run_id", ASCENDING)], name="run_id", unique=True),
        # drop idempotency keys after 30 days so the collection cannot grow forever
        IndexModel([("created_at", ASCENDING)], name="ttl", expireAfterSeconds=2592000),
    ],
    "shortlists": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("created_at", DESCENDING)], name="created_desc"),
    ],
}


async def ensure_indexes() -> None:
    failed = []
    for collection, models in INDEXES.items():
        for model in models:  # one at a time so a bad spec skips only itself
            try:
                await db[collection].create_indexes([model])
            except Exception:  # fail readiness instead of silently losing uniqueness guarantees
                name = f"{collection}.{model.document["name"]}"
                failed.append(name)
                logger.error("Required database index could not be created: %s", name)
    if failed:
        raise RuntimeError("Required indexes unavailable: " + ", ".join(failed))

