import hashlib
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi import FastAPI
import httpx
import pytest
from lib import frontend

URL = "/downloads/BWS_Attendance.apk"


@pytest.mark.asyncio
async def test_stable_apk_link_shares_only_the_approved_file(tmp_path, monkeypatch):
    pin = "b" * 64
    monkeypatch.setenv("BWS_ANDROID_SIGNER_SHA256", pin)
    settings = SimpleNamespace(find_one=AsyncMock(return_value=None))
    monkeypatch.setattr(frontend, "db", SimpleNamespace(settings=settings))
    root = tmp_path / "downloads"
    root.mkdir()
    apk = root / "BWS_Attendance_v2.9_11.apk"
    apk.write_bytes(b"fixture")
    release = dict(version_name="2.9", version_code=11, signer_sha256=pin,
                   sha256=hashlib.sha256(apk.read_bytes()).hexdigest())
    app = FastAPI()
    frontend.mount_frontend(app, tmp_path)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://test") as client:
        # No first-release file. A staged future APK must not be shared instead.
        (root / "bws-release.json").write_text('{"version_name":"2.9"}')
        assert (await client.get(URL)).status_code == 503
        settings.find_one.return_value = {"release":release}
        response = await client.get(URL)
        assert response.status_code == 200 and response.content == b"fixture"
        assert response.headers["content-type"] == "application/vnd.android.package-archive"
        assert apk.name in response.headers["content-disposition"]
        assert "no-store" in response.headers["cache-control"]
        head = await client.head(URL)
        assert head.status_code == 200 and head.content == b""
        for invalid in (dict(version_code=8), dict(version_name="../x"), dict(signer_sha256="d"*64),
                        dict(sha256="e"*64)):
            settings.find_one.return_value = {"release": {**release, **invalid}}
            assert (await client.get(URL)).status_code == 503
        settings.find_one.return_value = {"release":release}
        apk.write_bytes(b"tampered")
        assert (await client.get(URL)).status_code == 503
