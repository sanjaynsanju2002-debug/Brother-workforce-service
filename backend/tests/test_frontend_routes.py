"""Private tools must not be mounted into the public website."""

import os

import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "bws_test")

from lib.frontend import mount_frontend


@pytest.mark.asyncio
async def test_attendance_route_is_not_part_of_the_main_website(tmp_path):
    (tmp_path / "index.html").write_text("<html><title>Public website</title></html>", encoding="utf-8")
    application = FastAPI()
    mount_frontend(application, tmp_path)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application),
        base_url="https://brothersworkforcesolutions.in",
    ) as client:
        assert (await client.get("/attendance")).status_code == 404
        assert (await client.get("/attendance/")).status_code == 404


@pytest.mark.asyncio
async def test_google_tag_is_only_in_public_documents(tmp_path, monkeypatch):
    import re
    from base64 import b64encode
    from hashlib import sha256
    from types import SimpleNamespace
    from lib import frontend

    async def find_job(query, projection):
        if query["id"] == "operator":
            return {"title": "Machine Operator", "location": "Mysuru"}
        return None

    monkeypatch.setattr(frontend, "db", SimpleNamespace(jobs=SimpleNamespace(find_one=find_job)))
    for name in ("index.html", "app.html"):
        (tmp_path / name).write_text("<html><head><title>Public website</title></head></html>", encoding="utf-8")
    application = FastAPI()
    frontend.mount_frontend(application, tmp_path)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="https://brothersworkforcesolutions.in",
    ) as client:
        for path in ("/", "/privacy", "/jobs/operator", "/app"):
            page = await client.get(path)
            assert page.status_code == 200
            assert page.text.count("gtm.js?id=GTM-TSKPD5DN") == 1
            script = re.search(r"<head>\s*<script>(.*?)</script>", page.text, re.DOTALL).group(1)
            assert "ad_user_data: 'denied'" in script
            digest = b64encode(sha256(script.encode()).digest()).decode()
            csp = page.headers["content-security-policy"].split("; ")
            assert f"script-src 'self' 'sha256-{digest}' https://www.googletagmanager.com" in csp
            assert any(directive.startswith("connect-src") and "google-analytics.com" in directive for directive in csp)

        for path in ("/admin", "/admin/", "/admin/reports", "/attendance", "/jobs/missing", "/api/admin/talents"):
            page = await client.get(path)
            assert "googletagmanager.com" not in page.text
            assert "content-security-policy" not in page.headers
