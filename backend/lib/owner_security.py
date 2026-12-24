"""Optional owner authenticator. Enrollment is bound to a recent browser login."""

from datetime import datetime, timedelta, timezone
import hashlib
import secrets
import pyotp
from fastapi import HTTPException


def digest(value):
    return hashlib.sha256(value.strip().lower().encode()).hexdigest()


async def check_factor(db, code):
    owner = await db.settings.find_one({"id": "admin"})
    secret = (owner or {}).get("totp_secret")
    if not secret:
        return
    now = datetime.now(timezone.utc)
    query = {"id": "admin", "totp_secret": secret}
    if (
        len(code) == 6
        and code.isascii()
        and code.isdigit()
        and pyotp.TOTP(secret).verify(code, for_time=now)
    ):
        step = int(now.timestamp()) // 30
        query["totp_step"] = {"$lt": step}
        change = {"$set": {"totp_step": step}}
    elif len(code) == 20:
        key = digest(code)
        query["recovery_hashes"] = key
        change = {"$pull": {"recovery_hashes": key}}
    else:
        raise HTTPException(401, "Enter a fresh authenticator or recovery code")
    if not (await db.settings.update_one(query, change)).modified_count:
        raise HTTPException(401, "Enter a fresh authenticator or recovery code")


async def recent(db, token_hash):
    session = await db.admin_sessions.find_one(
        {
            "token_hash": token_hash,
            "created_at": {"$gt": datetime.now(timezone.utc) - timedelta(minutes=10)},
        }
    )
    if not session:
        raise HTTPException(403, "Sign out and sign back in to confirm this change.")
    return session


async def begin(db, token_hash):
    await recent(db, token_hash)
    if (await db.settings.find_one({"id": "admin"}) or {}).get("totp_secret"):
        raise HTTPException(409, "Already enabled")
    secret = pyotp.random_base32()
    codes = [secrets.token_hex(10) for _ in range(8)]
    await db.admin_sessions.update_one(
        {"token_hash": token_hash},
        {
            "$set": {
                "pending_secret": secret,
                "pending_codes": [digest(c) for c in codes],
            }
        },
    )
    return {"secret": secret, "codes": codes}


async def confirm(db, token_hash, code):
    session = await recent(db, token_hash)
    secret = session.get("pending_secret")
    now = datetime.now(timezone.utc)
    if not secret or not pyotp.TOTP(secret).verify(code, for_time=now):
        raise HTTPException(400, "Check the authenticator code and phone clock")
    result = await db.settings.update_one(
        {"id": "admin", "totp_secret": {"$exists": False}},
        {
            "$set": {
                "totp_secret": secret,
                "totp_step": int(now.timestamp()) // 30,
                "recovery_hashes": session["pending_codes"],
            }
        },
    )
    if not result.modified_count:
        raise HTTPException(
            409, "Update the owner PIN first or check if already enabled."
        )
    await db.admin_sessions.update_one(
        {"token_hash": token_hash},
        {"$unset": {"pending_secret": "", "pending_codes": ""}},
    )
    await db.admin_sessions.delete_many(
        {"role": "owner", "token_hash": {"$ne": token_hash}}
    )


async def rotate(db, token_hash, code):
    await recent(db, token_hash)
    owner = await db.settings.find_one({"id": "admin"})
    secret = (owner or {}).get("totp_secret")
    now = datetime.now(timezone.utc)
    if not (secret and len(code) == 6 and code.isascii() and code.isdigit()
            and pyotp.TOTP(secret).verify(code, for_time=now)):
        raise HTTPException(401, "Enter a fresh authenticator code")
    step = int(now.timestamp()) // 30
    codes = [secrets.token_hex(10) for _ in range(8)]
    result = await db.settings.update_one(
        {"id": "admin", "totp_secret": secret, "totp_step": {"$lt": step}},
        {"$set": {"totp_step": step, "recovery_hashes": [digest(c) for c in codes]}},
    )
    if not result.modified_count:
        raise HTTPException(409, "Wait for the next authenticator code")
    return {"codes": codes}
