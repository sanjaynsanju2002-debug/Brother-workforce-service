from bson.binary import Binary
from datetime import datetime, timezone
import pytest
from lib import automatic_backups
from routers import backups
from scripts.verify_r2 import audit


@pytest.mark.parametrize("case", ["match", "changed", "absent", "duplicate", "missing_logo", "empty"])
def test_r2_audit(monkeypatch, capsys, case):
    data = {k: [] for k in backups.COLLECTIONS}
    worker = dict(id="private-id", resume_filename="private.pdf", resume_object_key="resumes/private")
    if case != "empty":
        data["workers"].append(worker)
        data["resume_files"].append(dict(worker_id=worker["id"], data=b"private"))
    if case == "duplicate":
        data["workers"].append(dict(worker, id="second"))
    if case == "missing_logo":
        data["clients"].append(dict(id="private", logo_filename="private.png"))
    manifest = dict(created_at=datetime(2026, 12, 23, 21, tzinfo=timezone.utc),
                    counts={k: len(v) for k, v in data.items()})
    monkeypatch.setattr(automatic_backups, "recover_backup", lambda day: b"archive")
    monkeypatch.setattr(backups, "read_archive", lambda raw: (manifest, data))

    def read(row):
        if case == "absent":
            raise OSError("private")
        return dict(data=Binary(b"changed" if case == "changed" else b"private"))

    monkeypatch.setattr(backups, "external_resume", read)
    assert audit("2026-12-24") == int(case != "match")
    if case == "match":
        assert audit("2026-12-24", [1, 1, 1]) == 0
        for totals in ([2, 1, 1], [1, 2, 1], [1, 1, 2]):
            assert audit("2026-12-24", totals) == 1
    assert "private" not in capsys.readouterr().out


def test_cloudflare_hostname():
    from lib.r2_endpoint import normalize_endpoint
    host = "a" * 32 + ".r2.cloudflarestorage.com"
    assert normalize_endpoint(host) == "https://" + host
    for other in ("https://" + host, host + ".invalid", host + "/bucket", ""):
        assert normalize_endpoint(other) == other
