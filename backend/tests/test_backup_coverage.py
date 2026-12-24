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
        raw = backups.io.BytesIO()
        with backups.ZipFile(raw, "w") as archive:
            archive.writestr("records", b"private")
        return raw.getvalue()

    monkeypatch.setattr(storage, "recover_backup", recover)
    monkeypatch.setattr(backups, "read_archive", lambda raw: (manifest, rows))
    if case in ("partial", "complete"):
        result = await backups.backup_coverage()
        assert result["bytes_used"] == 7
        assert result["records"] == sum(counts.values())
        assert "private" not in str(result)
        assert result["missing_resumes"] == result["missing_logos"] == int(case == "partial")
    else:
        with pytest.raises(HTTPException) as exc:
            await backups.backup_coverage()
        assert exc.value.status_code == (404 if case == "empty" else 503)
        assert "private" not in exc.value.detail


@pytest.mark.asyncio
async def test_database_export_is_private_and_omits_sessions():
    from lib.recovery_snapshot import export, PREFIX
    from bson import BSON
    from io import BytesIO
    from zipfile import ZipFile

    class Collection:
        async def count_documents(self, query):
            return 1

        async def to_list(self, length):
            return [{"name": "_id_", "key": {"_id": 1}}]

        def list_indexes(self):
            return self

        async def find(self, *args, **kwargs):
            yield {"_id": 1, "data": b"value"}

    class Database:
        async def list_collection_names(self):
            return ["workers", "invoices", "clients", "invoice_counters", "admin_sessions"]

        def __getitem__(self, key):
            assert key != "admin_sessions"
            return Collection()

    out = BytesIO()
    groups = await export(Database(), out)
    assert len(groups) == 4
    assert not PREFIX.startswith(storage.PREFIX)
    with ZipFile(out) as archive:
        assert BSON(archive.read("inventory.bson")).decode()["groups"] == groups
        assert BSON(archive.read("0.bson")).decode()["data"] == b"value"
