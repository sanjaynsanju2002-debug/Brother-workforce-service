"""Read-only R2 audit. From backend run python -m scripts.verify_r2 YYYY-MM-DD.

Uses the five BWS storage variables. Never writes files, lists personal records,
or connects to a database. A passing archive still needs a separate live
comparison and isolated restore. A newer upload can differ from an older copy.
"""
import os
import re
import sys
from datetime import date, timezone


def audit(day):
    from lib.automatic_backups import IST, recover_backup
    from routers.backups import COLLECTIONS, attachment_gaps, external_resume, read_archive

    manifest, data = read_archive(recover_backup(day))
    created = manifest["created_at"]
    if not created.tzinfo:
        created = created.replace(tzinfo=timezone.utc)
    if created.astimezone(IST).date().isoformat() != day:
        raise ValueError("Snapshot date mismatch")
    if manifest["counts"] != {k: len(data[k]) for k in COLLECTIONS}:
        raise ValueError("Snapshot counts mismatch")
    gaps = attachment_gaps(data)
    files = {r["worker_id"]: r.get("data") for r in data["resume_files"]}
    keys = set()
    stats = dict(references=0, matched=0, unreadable=0, different=0, invalid=0)
    for worker in data["workers"]:
        key = worker.get("resume_object_key")
        if not key:
            continue
        stats["references"] += 1
        if not isinstance(key, str) or not key.startswith("resumes/") or key in keys:
            stats["invalid"] += 1
            continue
        keys.add(key)
        try:
            content = external_resume(worker)["data"]
        except Exception:
            stats["unreadable"] += 1
            continue
        if content and content == files.get(worker["id"]):
            stats["matched"] += 1
        else:
            stats["different"] += 1
    print("Archive authenticated", day, "workers", len(data["workers"]), gaps, stats)
    warnings = any(manifest.get(k) for k in
                   ("missing_resume_ids", "missing_logo_count", "missing_document_count"))
    return int(warnings or any(gaps.values()) or not keys or stats["matched"] != stats["references"])


def main():
    required = ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "R2_ENDPOINT",
                "R2_BUCKET", "BWS_BACKUP_KEY")
    missing = [k for k in required if not os.getenv(k)]
    if missing:
        print("Missing settings", ", ".join(missing))
        return 2
    if not re.fullmatch(r"https://[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com/?",
                        os.environ["R2_ENDPOINT"]):
        print("Check the R2 account endpoint")
        return 2
    # The shared archive models import lib.db. Never load a production URI.
    os.environ.update(MONGO_URL="mongodb://127.0.0.1:27017/?connect=false", DB_NAME="offline_audit")
    return audit(date.fromisoformat(sys.argv[1]).isoformat())


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print("Verification incomplete", type(error).__name__)
        sys.exit(2)
