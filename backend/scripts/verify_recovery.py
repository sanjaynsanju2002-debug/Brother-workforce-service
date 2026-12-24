"""Read-only comparison of a business archive and isolated recovery database.

Run from backend via python -m scripts.verify_recovery YYYY-MM-DD. The source
environment supplies the existing BWS storage settings. Explicitly set
BWS_EXPECTED_HOST, BWS_EXPECTED_DATABASE, BWS_RECOVERY_URL and BWS_RECOVERY_DB.
No names, content, connection strings or record identifiers are printed.
"""
import asyncio
from datetime import date, timezone
from zoneinfo import ZoneInfo
import os
import sys
from urllib.parse import urlsplit

from bson import json_util
from motor.motor_asyncio import AsyncIOMotorClient
from routers.backups import COLLECTIONS, backup_records, identity, read_archive, validate_record
from lib.automatic_backups import recover_backup
from lib.db import db, mongo_url


def check_manifest(manifest, data):
    if manifest.get("counts") != {name: len(data[name]) for name in COLLECTIONS}:
        raise ValueError("Archive counts do not match")
    if manifest.get("missing_resume_ids"):
        raise ValueError("Missing resumes")
    logos = {r["client_id"] for r in data["client_logos"] if r.get("data") and r.get("content_type")}
    if any(c.get("logo_filename") and c["id"] not in logos for c in data["clients"]):
        raise ValueError("Client logo missing")
    ids = {r["worker_id"] for r in data["resume_files"] if r.get("data")}
    if any(w.get("resume_filename") and w["id"] not in ids for w in data["workers"]):
        raise ValueError("Resume data missing")
    if any(d.get("filename") and not d.get("file_data") for d in data["documents"]):
        raise ValueError("Document data missing")


async def compare(target, data):
    errors = []
    for name, rows in data.items():
        selector = {"id": {"$in": ["invoice_profile", "public_service_info"]}} if name == "settings" else {}
        if await target[name].count_documents(selector) != len(rows):
            errors.append(name)
            continue
        for row in rows:
            key = {"_id": row["id"]} if name in ("attendance_shift_configs", "attendance_shift_overrides") else identity(name, row)
            restored = await target[name].find_one(key)
            if not restored or any(k not in restored or restored[k] != value for k, value in row.items()):
                errors.append(name)
                break
    return errors


async def compare_live(data):
    """Stream the same redacted fields and external files used by the exporter."""
    errors = []
    missing = []
    for name, rows in data.items():
        expected = {next(iter(identity(name, row).values())): row for row in rows}
        seen = set()
        mismatch = False
        async for live in backup_records(name, missing):
            # Match the BSON date precision and binary representation of read_archive.
            row = json_util.loads(json_util.dumps(live))
            validate_record(name, row, seen)
            key = next(iter(identity(name, row).values()))
            if expected.pop(key, None) != row:
                mismatch = True
        if mismatch or expected or (name == "resume_files" and missing):
            errors.append(name)
    return errors


async def verify(day):
    if urlsplit(mongo_url).hostname != os.environ["BWS_EXPECTED_HOST"] or db.name != os.environ["BWS_EXPECTED_DATABASE"]:
        raise ValueError("Source mismatch")
    uri = os.environ["BWS_RECOVERY_URL"]
    name = os.environ["BWS_RECOVERY_DB"]
    if urlsplit(uri).hostname == urlsplit(mongo_url).hostname or name == db.name:
        raise ValueError("A separate recovery host and database are required")
    await db.command("ping")
    raw = await asyncio.to_thread(recover_backup, day)
    manifest, data = read_archive(raw)
    check_manifest(manifest, data)
    created = manifest["created_at"]
    if not created.tzinfo:
        created = created.replace(tzinfo=timezone.utc)
    if created.astimezone(ZoneInfo("Asia/Kolkata")).date().isoformat() != day:
        raise ValueError("Unexpected backup date")
    recovery = AsyncIOMotorClient(uri, serverSelectionTimeoutMS=5000)
    try:
        errors = await compare(recovery[name], data)
        if errors:
            print("Recovery differences in", ", ".join(errors))
            return 1
        changed = await compare_live(data)
        if changed:
            print("Reconcile changes since the snapshot in", ", ".join(changed))
            return 1
        print("Business archive matches recovery. Verify full database snapshot and excluded records separately.")
        return 0
    finally:
        recovery.close()


if __name__ == "__main__":
    try:
        result = asyncio.run(verify(date.fromisoformat(sys.argv[1]).isoformat()))
    except Exception as error:
        print("Verification incomplete.", type(error).__name__)
        result = 1
    sys.exit(result)
