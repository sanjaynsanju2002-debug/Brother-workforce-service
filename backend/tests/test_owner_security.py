from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
import pytest
import pyotp
from fastapi import HTTPException
from lib.owner_security import check_factor, begin, confirm, digest


@pytest.mark.asyncio
async def test_owner_enrollment_and_atomic_recovery():
    sessions = AsyncMock()
    settings = AsyncMock()
    db = SimpleNamespace(admin_sessions=sessions, settings=settings)
    settings.find_one.return_value = {}
    sessions.find_one.return_value = {"created_at": datetime.now(timezone.utc)}
    setup = await begin(db, "test")
    pending = sessions.update_one.await_args.args[1]["$set"]
    assert len(set(setup["codes"])) == 8
    assert pending["pending_codes"] == [digest(c) for c in setup["codes"]]
    sessions.find_one.return_value = pending
    with pytest.raises(HTTPException):
        await confirm(db, "test", "")
    await confirm(db, "test", pyotp.TOTP(setup["secret"]).now())
    settings.find_one.return_value = settings.update_one.await_args.args[1]["$set"]
    sessions.delete_many.assert_awaited_once()
    await check_factor(db, setup["codes"][0])
    assert settings.update_one.await_args.args[1] == {"$pull": {"recovery_hashes": digest(setup["codes"][0])}}
    settings.update_one.return_value.modified_count = 0
    for code in ("", setup["codes"][0], pyotp.TOTP(setup["secret"]).now()):
        with pytest.raises(HTTPException):
            await check_factor(db, code)
