import hashlib
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from routers import workforce_phase2 as wf


@pytest.mark.asyncio
async def test_publish_only_hosted_and_reviewed_bws_package(tmp_path, monkeypatch):
    pin = "1"*64
    apk = tmp_path / "BWS_Attendance_v2.8_10.apk"
    apk.write_bytes(b"example file")
    release = dict(version_name="2.8", version_code=10, signer_sha256=pin,
                   download_url="https://brothersworkforcesolutions.in/downloads/" + apk.name,
                   sha256=hashlib.sha256(apk.read_bytes()).hexdigest())
    meta = tmp_path / "bws-release.json"
    settings = SimpleNamespace(find_one=AsyncMock(return_value={}), update_one=AsyncMock())
    monkeypatch.setattr(wf.ea, "db", SimpleNamespace(settings=settings))
    monkeypatch.setattr(wf, "APK_DIR", tmp_path)
    monkeypatch.setenv("BWS_ANDROID_SIGNER_SHA256", pin)
    assert (await wf.release_info())["candidate"] is None
    for changes in (dict(signer_sha256="2"*64), dict(sha256="3"*64), dict(version_code=8),
                    dict(download_url="https://example.org/file.apk")):
        meta.write_text(json.dumps({**release, **changes}))
        assert wf.staged_release(pin) is None
    meta.write_text(json.dumps(release))
    assert (await wf.release_info())["candidate"] == release
    assert (await wf.ea.app_release())["release"] is None
    body = wf.ReleaseInput(**release)
    with pytest.raises(HTTPException):
        await wf.publish_release(body.model_copy(update={"version_code":11}))
    settings.update_one.assert_not_called()
    published = await wf.publish_release(body)
    settings.update_one.assert_awaited_once()
    settings.find_one.return_value = {"release":published}
    assert (await wf.ea.app_release())["release"] == published
    with pytest.raises(HTTPException):
        await wf.publish_release(body)
    monkeypatch.delenv("BWS_ANDROID_SIGNER_SHA256")
    assert (await wf.ea.app_release())["release"] is None
    assert (await wf.release_info())["candidate"] is None
