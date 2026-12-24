"""Run synthetic API checks in a fresh disposable local MongoDB instance only."""
import asyncio
import os
import secrets
import sys
from contextlib import AsyncExitStack
from decimal import Decimal
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4

import httpx


async def run(socket):
    path = Path(socket).resolve(strict=True)
    if not path.is_socket() or path.parent.stat().st_mode & 0o077 or "lib.db" in sys.modules:
        raise RuntimeError("Use a private disposable MongoDB socket in a fresh process")
    os.environ.update(MONGO_URL="mongodb://" + quote(str(path), safe="") + "/?directConnection=true",
                      DB_NAME="stage_" + uuid4().hex, R2_ENDPOINT="", R2_BUCKET="", BWS_BACKUP_KEY="")
    from server import app
    from lib.auth import set_pin
    from lib.db import db, ensure_indexes

    if await db.list_collection_names():
        raise RuntimeError("Expected an empty database")
    await ensure_indexes()
    pin = str(10000000 + secrets.randbelow(90000000))
    await set_pin(pin)
    checks = 0

    async def request(c, method, route, expected=200, **kwargs):
        nonlocal checks
        response = await c.request(method, "/api/admin/" + route, **kwargs)
        if response.status_code != expected:
            raise RuntimeError(f"{method} {route} expected {expected}, got {response.status_code}")
        checks += 1
        if expected == 200:
            return response.json()

    async with AsyncExitStack() as stack:
        async def session():
            return await stack.enter_async_context(httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="https://stage.invalid"))

        owner = await session()
        await request(owner, "GET", "backups/coverage", 401)
        await request(owner, "POST", "login", json={"pin": pin})
        await request(owner, "GET", "backups/coverage", 409)
        # Keep raw fields out of the owner diagnostics, including device credentials.
        from routers.system_admin import RECOVERY_COLLECTIONS
        for name in RECOVERY_COLLECTIONS:
            await db[name].insert_one({"_id": "fixture", "private": "never-return"})
        report = await request(owner, "GET", "system/recovery-counts")
        assert set(report) == {"counts", "checked_at"}
        assert report["counts"] == dict.fromkeys(RECOVERY_COLLECTIONS, 1)
        companies = [(await request(owner, "POST", "clients", json={"name": name, "visible": False}))["id"]
                     for name in ("Test factory", "Other factory")]
        cid, other = companies
        employee = await request(owner, "POST", "assignments", json=dict(
            client_id=cid, full_name="Test worker", role="Assembler", salary="500",
            salary_basis="Daily", start_date="2025-01-31"))
        roles = {}
        for role in ("operator", "recruiter", "finance", "attendance", "client", "viewer"):
            user = dict(username="qa_" + role, name=role, role=role, pin=pin,
                        company_ids=[other] if role in ("attendance", "client") else [])
            await request(owner, "POST", "team", json=user)
            c = roles[role] = await session()
            await request(c, "POST", "login", json=dict(username=user["username"], pin=pin))
            for route, allowed in [
                ("team", ()), ("backups/coverage", ()), ("system/recovery-counts", ()), ("payroll", ("finance",)),
                ("workers?page=1", ("operator", "recruiter", "viewer")),
                ("client-attendance/companies", ("client",)),
            ]:
                await request(c, "GET", route, 200 if role in allowed else 403)
            await request(c, "POST", "backups/automatic/run", 403)
        month = dict(company_id=cid, month="2025-01")
        attendance = "operations/attendance"
        await request(roles["client"], "GET", "client-attendance/month", 403, params=month)
        await request(roles["attendance"], "GET", attendance + "-summary", 403, params=month)
        for role, route in [("client", "client-attendance/companies"), ("attendance", attendance + "-companies")]:
            rows = await request(roles[role], "GET", route)
            assert [r["id"] for r in rows] == [other]
        print("Role checks passed", checks, flush=True)
        period = attendance + "/access/management/period"
        lock = dict(**month, locked=True, reason="Synthetic month close")
        await request(owner, "POST", period, 409, json=lock)
        sheet = dict(company_id=cid, attendance_date="2025-01-31",
                     rows=[dict(assignment_id=employee["id"], status="Present")])
        await request(roles["viewer"], "PUT", attendance, 403, json=sheet)
        saved = await request(roles["operator"], "PUT", attendance, json=sheet)
        action = attendance + "/" + saved["id"]
        revision = dict(revision=saved["revision"])
        await request(roles["operator"], "POST", action + "/approve", 403, json=revision)
        approved = await request(owner, "POST", action + "/approve", json=revision)
        # Ensure a verifier beyond the old 201-account window still requires approval.
        await db.admin_users.insert_many([
            dict(id=uuid4().hex, username=f"fixture_{i}", role="client", disabled=False, company_ids=[other])
            for i in range(201)
        ])
        verifier = await request(owner, "POST", "team", json=dict(
            username="qa_verifier", name="Verifier", role="client", pin=pin, company_ids=[cid]))
        client = await session()
        await request(client, "POST", "login", json=dict(username="qa_verifier", pin=pin))
        await request(owner, "POST", period, 409, json=lock)
        report = await request(client, "GET", "client-attendance/month", params=month)
        assert "invoice_summary" not in report
        await db.invoices.insert_many([
            dict(id=uuid4().hex, company_id=company, service_month=billing, invoice_number=number,
                 totals={"total":"100.00"}, payments=[{"amount":"25.00","notes":"internal"}])
            for company,billing,number in [(cid,"2025-01","visible"),(other,"2025-01","other"),(cid,"2025-02","later")]
        ])
        await request(owner,"PATCH","team/"+verifier["id"],json={"invoice_access":True})
        await request(client,"GET","client-attendance/month",401,params=month)
        await request(client,"POST","login",json=dict(username="qa_verifier",pin=pin))
        permitted=await request(client,"GET","client-attendance/month",params=month)
        assert permitted["invoice_summary"] == [{"number":"visible","due":None,"total":"100.00","balance":"75.00"}]
        assert permitted["fingerprint"] == report["fingerprint"]
        await request(client,"GET","client-attendance/month",403,params=dict(month,company_id=other))
        confirmation = dict(**month, decision="Approved", reason="Register checked",
                            fingerprint=report["fingerprint"])
        await request(client, "POST", "client-attendance/verify", 409,
                      json=dict(confirmation, fingerprint="0" * 64))
        await request(client, "POST", "client-attendance/verify", json=confirmation)
        await request(owner, "POST", period, json=lock)
        await request(client, "POST", "client-attendance/verify", 409, json=confirmation)
        await request(owner, "POST", action + "/reopen", 409, json=dict(revision=approved["revision"]))
        draft = await request(owner, "GET", attendance + "/access/phase2/locked-draft", params=month)
        assert Decimal(draft["billable_days"]) == 1
        refs = {saved["id"]: approved["revision"]}
        payroll = dict(**month, attendance_refs=refs, locked_attendance_refs=refs,
                       lines=[dict(assignment_id=employee["id"], worked_days="1", daily_rate="500",
                                   esi_percentage="0", pf_percentage="0")])
        await request(roles["finance"], "POST", "payroll", 403, json=payroll)
        stale = dict(payroll, locked_attendance_refs={saved["id"]: saved["revision"]})
        await request(owner, "POST", "payroll", 409, json=stale)
        register = await request(owner, "POST", "payroll", json=payroll)
        assert Decimal(register["totals"]["payable"]) == 500
        await request(owner, "POST", period, json=dict(lock, locked=False))
        await request(owner, "POST", "payroll", 409, json=payroll)
        await request(owner, "PATCH", "team/" + verifier["id"], json={"disabled": True})
        await request(client, "GET", "client-attendance/companies", 401)
        assert await db.payroll.count_documents({}) == 1
        print("Month close and payroll passed", checks, "total API checks")


if __name__ == "__main__":
    asyncio.run(run(sys.argv[1]))
