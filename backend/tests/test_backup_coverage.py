from datetime import datetime, timezone

import pytest
from fastapi import HTTPException

from lib import automatic_backups as storage
from routers import backups


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["partial", "complete", "wrong_date", "wrong_count", "empty", "corrupt"])
async def test_owner_coverage(monkeypatch, case):
    rows = {name: [] for name in backups.COLLECTIONS}
    rows["workers"].append({"id": "private", "resume_filename": "private.pdf"})
    if case == "complete":
        rows["resume_files"].append({"worker_id": "private", "data": b"private"})
    counts = {k: len(v) for k, v in rows.items()}
    if case == "wrong_count":
        counts["workers"] = 2
    manifest = dict(created_at=datetime(2026, 12, 23, 21, tzinfo=timezone.utc),
                    counts=counts, missing_logo_count=int(case == "partial"))
    day = "2026-12-23" if case == "wrong_date" else "2026-12-24"
    listing = [] if case == "empty" else [{"date": day}]
    monkeypatch.setattr(storage, "list_backups", lambda: dict(configured=True, backups=listing))

    def recover(selected):
        if case == "corrupt":
            raise ValueError("private")
        return b"private"

    monkeypatch.setattr(storage, "recover_backup", recover)
    monkeypatch.setattr(backups, "read_archive", lambda raw: (manifest, rows))
    if case in ("partial", "complete"):
        result = await backups.backup_coverage()
        assert "private" not in str(result)
        assert result["missing_resumes"] == result["missing_logos"] == int(case == "partial")
    else:
        with pytest.raises(HTTPException) as exc:
            await backups.backup_coverage()
        assert exc.value.status_code == (404 if case == "empty" else 503)
        assert "private" not in exc.value.detail
