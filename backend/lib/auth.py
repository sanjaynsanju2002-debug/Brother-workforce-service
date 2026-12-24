"""Admin PIN verification and short-lived, server-side sessions."""

import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request, Response

from lib.db import db

ADMIN_DOC_ID = "admin"
COOKIE_NAME = "bws_admin_session"
SESSION_SECONDS = 8 * 60 * 60
MAX_LOGIN_ATTEMPTS = 8
LOGIN_WINDOW = timedelta(minutes=15)
ATTENDANCE_SCOPE = "attendance"


def env_pin() -> str:
    # A fresh installation must configure its own credential. Never ship a default.
    return os.environ.get("ADMIN_PIN", "").strip()


def _hash_pin(pin: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), 250_000).hex()


def _session_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def verify_pin(pin: str) -> None:
    doc = await db.settings.find_one({"id": ADMIN_DOC_ID}, {"_id": 0})
    if doc and doc.get("pin_hash") and doc.get("pin_salt"):
        valid = hmac.compare_digest(_hash_pin(pin, doc["pin_salt"]), doc["pin_hash"])
    elif doc and doc.get("pin"):
        valid = hmac.compare_digest(pin, str(doc["pin"]))
        if valid:
            salt = secrets.token_hex(16)
            await db.settings.update_one(
                {"id": ADMIN_DOC_ID},
                {"$set": {"pin_hash": _hash_pin(pin, salt), "pin_salt": salt}, "$unset": {"pin": ""}},
            )
    else:
        configured = env_pin()
        if not configured:
            raise HTTPException(503, "Owner sign-in is not configured. Set ADMIN_PIN securely in hosting or restore the owner credential.")
        valid = bool(pin) and hmac.compare_digest(pin, configured)
    if not valid:
        raise HTTPException(status_code=401, detail="Invalid PIN")
    if len(pin) < 8:
        await db.settings.update_one({"id": ADMIN_DOC_ID}, {"$set": {"pin_requires_change": True}}, upsert=True)


async def uses_setup_pin() -> bool:
    doc = await db.settings.find_one({"id": ADMIN_DOC_ID}, {"_id": 0})
    if not doc:
        return True
    if doc.get("pin_requires_change"):
        return True
    if doc.get("pin_updated_at"):
        return False
    if doc.get("pin_hash") and doc.get("pin_salt"):
        return hmac.compare_digest(_hash_pin(env_pin(), doc["pin_salt"]), doc["pin_hash"])
    return not doc.get("pin") or hmac.compare_digest(str(doc["pin"]), env_pin())


async def set_pin(new_pin: str) -> None:
    salt = secrets.token_hex(16)
    await db.settings.update_one(
        {"id": ADMIN_DOC_ID},
        {"$set": {"id": ADMIN_DOC_ID, "pin_hash": _hash_pin(new_pin, salt), "pin_salt": salt, "pin_updated_at": datetime.now(timezone.utc)}, "$unset": {"pin": "", "pin_requires_change": ""}},
        upsert=True,
    )
    # Changing the PIN signs out every browser, including the current one.
    await db.admin_sessions.delete_many({})


async def _create_session(pin: str, request: Request, username: str | None = None, scope: str = "admin", code: str = "") -> str:
    now = datetime.now(timezone.utc)
    ip = request.client.host if request.client else "unknown"
    await db.admin_login_attempts.delete_many({"id": ip, "expires_at": {"$lte": now}})
    attempt = await db.admin_login_attempts.find_one({"id": ip, "expires_at": {"$gt": now}})
    if attempt and attempt.get("count", 0) >= MAX_LOGIN_ATTEMPTS:
        raise HTTPException(status_code=429, detail="Too many attempts. Try again in 15 minutes.")
    principal = {"user_id": None, "name": "Owner", "role": "owner"}
    try:
        if username:
            staff = await db.admin_users.find_one({"username": username.strip().lower(), "disabled": False})
            if not staff or not hmac.compare_digest(_hash_pin(pin, staff["pin_salt"]), staff["pin_hash"]):
                raise HTTPException(401, "Invalid account or PIN")
            principal = {"user_id": staff["id"], "name": staff["name"], "role": staff["role"], "company_ids": staff.get("company_ids", [])}
        else:
            await verify_pin(pin)
            from lib.owner_security import check_factor
            await check_factor(db, code.strip())
    except HTTPException:
        await db.admin_login_attempts.update_one(
            {"id": ip},
            {"$inc": {"count": 1}, "$set": {"expires_at": now + LOGIN_WINDOW}},
            upsert=True,
        )
        raise
    await db.admin_login_attempts.delete_one({"id": ip})
    token = secrets.token_urlsafe(32)
    await db.admin_sessions.insert_one({
        "token_hash": _session_hash(token),
        **principal,
        "scope": scope,
        "created_at": now,
        "expires_at": now + timedelta(seconds=SESSION_SECONDS),
    })
    return token


async def login_with_pin(pin: str, request: Request, response: Response, username: str | None = None, code: str = "") -> None:
    token = await _create_session(pin, request, username, code=code)
    response.set_cookie(
        COOKIE_NAME, token, max_age=SESSION_SECONDS, path="/api",
        secure=request.url.hostname not in {"localhost", "127.0.0.1"}, httponly=True, samesite="strict",
    )


async def login_for_attendance(pin: str, request: Request, code: str = "") -> str:
    """Issue an owner-only bearer session for the separately hosted attendance app."""
    return await _create_session(pin, request, scope=ATTENDANCE_SCOPE, code=code)


def _request_token(request: Request) -> tuple[str | None, bool]:
    authorization = request.headers.get("authorization", "")
    scheme, _, value = authorization.partition(" ")
    if scheme.lower() == "bearer" and value:
        return value.strip(), True
    return request.cookies.get(COOKIE_NAME), False


def _attendance_path_allowed(request: Request) -> bool:
    path = request.url.path
    if request.method in {"GET", "HEAD", "OPTIONS"}:
        return path == "/api/admin/me" or path.startswith("/api/admin/operations/attendance")
    if request.method == "POST" and path == "/api/admin/logout":
        return True
    return path == "/api/admin/operations/attendance" or path.startswith("/api/admin/operations/attendance/")


async def require_admin(request: Request) -> None:
    token, bearer = _request_token(request)
    if not token:
        raise HTTPException(status_code=401, detail="Please sign in again")
    now = datetime.now(timezone.utc)
    session = await db.admin_sessions.find_one({
        "token_hash": _session_hash(token), "expires_at": {"$gt": now},
    })
    if not session:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again")
    attendance_session = session.get("scope") == ATTENDANCE_SCOPE
    if bearer != attendance_session:
        raise HTTPException(status_code=401, detail="Please sign in again")
    if attendance_session and (session.get("role") != "owner" or not _attendance_path_allowed(request)):
        raise HTTPException(status_code=403, detail="This attendance session cannot access that record")
    if session.get("user_id"):
        staff = await db.admin_users.find_one({"id": session["user_id"], "disabled": False})
        if not staff:
            raise HTTPException(401, "Account disabled. Contact the owner.")
        principal = {"user_id": staff["id"], "name": staff["name"], "role": staff["role"], "company_ids": staff.get("company_ids", [])}
    else:
        principal = {"user_id": None, "name": "Owner", "role": "owner"}
    from lib.permissions import enforce
    await enforce(principal, request, db)
    request.state.admin = principal
    request.state.session_hash = session["token_hash"]
    if not attendance_session:
        last = session.get("last_active", session.get("created_at"))
        if last:
            elapsed = now - last.replace(tzinfo=timezone.utc)
            if elapsed >= timedelta(minutes=45):
                await db.admin_sessions.delete_one({"token_hash":session["token_hash"]})
                raise HTTPException(401, "Session inactive. Sign in again.")
            if elapsed >= timedelta(minutes=1):
                await db.admin_sessions.update_one({"token_hash":session["token_hash"]},{"$set":{"last_active":now}})
    from lib.audit_snapshot import capture
    await capture(request, db)
    if request.headers.get("content-type", "").startswith("application/json") and request.method in {"POST", "PUT", "PATCH"} and not any(p in request.url.path for p in ("security", "login", "email")):
        try:
            body = await request.json()
            if isinstance(body, dict):
                names = [str(body[k])[:150] for k in ("invoice_number", "title", "name", "username", "full_name", "role", "company_id", "worker_id", "month", "request_id") if body.get(k)]
                request.state.audit_subject = " · ".join(names)[:700]
        except (ValueError, TypeError):
            pass
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        if principal["role"] == "viewer":
            raise HTTPException(403, "This account has view-only access")
        if attendance_session:
            return
        origin = request.headers.get("origin")
        host = request.headers.get("host", "")
        if origin and origin not in {f"https://{host}", f"http://{host}"}:
            raise HTTPException(status_code=403, detail="Invalid request origin")
        if request.headers.get("sec-fetch-site") not in {None, "same-origin", "none"}:
            raise HTTPException(status_code=403, detail="Cross-site request blocked")


async def logout(request: Request, response: Response) -> None:
    token, bearer = _request_token(request)
    if token:
        await db.admin_sessions.delete_one({"token_hash": _session_hash(token)})
    if not bearer:
        response.delete_cookie(COOKIE_NAME, path="/api")


async def require_owner(request: Request) -> None:
    await require_admin(request)
    if request.state.admin["role"] != "owner":
        raise HTTPException(403, "Only the owner can manage security, staff and backups")
