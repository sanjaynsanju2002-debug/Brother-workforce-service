"""Serve known browser routes without turning missing API/assets into HTML."""
from base64 import b64encode
from hashlib import sha256
import json
import os
import re
from pathlib import Path
from html import escape
from urllib.parse import quote

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from lib.db import db
from lib.service_pages import GUIDES, guide
from lib.jobs import has_job_search_details, open_jobs_query


DOMAIN = "https://brothersworkforcesolutions.in"


DEFAULT_CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; "
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
)

# Match the deployed Google Tag Manager container. Advertising and user-provided
# data consent stays denied even when the Google tag's settings allow those features.
GOOGLE_TAG_ID = "GTM-TSKPD5DN"
GOOGLE_TAG_ORIGIN = "https://www.googletagmanager.com"
GOOGLE_TAG_INIT = """window.dataLayer = window.dataLayer || [];
function gtag() { window.dataLayer.push(arguments); }
gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied'
});
gtag('set', { allow_google_signals: false, allow_ad_personalization_signals: false });
gtag('js', new Date());
window.dataLayer.push({'gtm.start': Date.now(), event: 'gtm.js'});"""
GOOGLE_TAG_HASH = b64encode(sha256(GOOGLE_TAG_INIT.encode()).digest()).decode()
PUBLIC_ANALYTICS_CSP = DEFAULT_CSP.replace(
    "script-src 'self'", f"script-src 'self' 'sha256-{GOOGLE_TAG_HASH}' {GOOGLE_TAG_ORIGIN}"
).replace(
    "connect-src 'self'", f"connect-src 'self' {GOOGLE_TAG_ORIGIN} https://*.google-analytics.com https://*.google.com"
)


def _public_page(html: str, cache_control: str = "no-store") -> HTMLResponse:
    snippet = (
        f"<script>{GOOGLE_TAG_INIT}</script>\n"
        f'<script async src="{GOOGLE_TAG_ORIGIN}/gtm.js?id={GOOGLE_TAG_ID}"></script>'
    )
    return HTMLResponse(
        html.replace("<head>", f"<head>\n{snippet}", 1),
        headers={"Cache-Control": cache_control, "Content-Security-Policy": PUBLIC_ANALYTICS_CSP},
    )


def _job_schema(job: dict, url: str) -> str:
    """Only advertise complete, on-page job descriptions as JobPosting data."""
    description = (job.get("description") or "").strip()
    employer = (job.get("employer_name") or "").strip()
    if not job.get("schema_ready") or not has_job_search_details(job):
        return ""
    description += "\nQualification: " + job["qualification"] + "\nWorking hours: " + job["working_hours"]
    if job.get("benefits"):
        description += "\nBenefits: " + job["benefits"]
    # https://developers.google.com/search/docs/appearance/structured-data/job-posting
    paragraphs = "".join(f"<p>{escape(line.strip())}</p>" for line in description.splitlines() if line.strip())
    posting = {
        "@context": "https://schema.org",
        "@type": "JobPosting",
        "title": job["title"],
        "description": paragraphs,
        "datePosted": job["created_at"].date().isoformat(),
        "hiringOrganization": {"@type": "Organization", "name": employer},
        "jobLocation": {"@type": "Place", "address": {"@type": "PostalAddress", "addressLocality": job["location"], "addressCountry": "IN"}},
        "directApply": True,
        "url": url,
    }
    if job.get("closing_date"):
        posting["validThrough"] = f"{job['closing_date']}T23:59:59+05:30"
    data = json.dumps(posting, ensure_ascii=False).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return f'<script type="application/ld+json">{data}</script>'


class WebsiteFiles(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        # Let installed clients discover new releases on their next visit.
        if path in {"sw.js", "install.js", "manifest.webmanifest", "offline.html"}:
            response.headers["Cache-Control"] = "no-cache"
        elif response.headers.get("content-type", "").startswith("text/html"):
            response.headers["Cache-Control"] = "no-store, max-age=0"
        elif path.startswith("assets/"):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response


def mount_frontend(app: FastAPI, directory: Path) -> None:
    if not directory.exists():
        return

    def page_html(title: str, url: str, description: str | None = None) -> str:
        html = (directory / "index.html").read_text(encoding="utf-8")
        html = html.replace(
            "Brothers Workforce Solutions | Manpower Services in Mysuru, Karnataka",
            escape(title, quote=True),
        )
        html = html.replace(
            '<link rel="canonical" href="https://brothersworkforcesolutions.in/" />',
            f'<link rel="canonical" href="{escape(url, quote=True)}" />',
        )
        html = html.replace(
            '<meta property="og:url" content="https://brothersworkforcesolutions.in/" />',
            f'<meta property="og:url" content="{escape(url, quote=True)}" />',
        )
        if description:
            safe_description = escape(description[:160], quote=True)
            for kind in ("name", "property"):
                key = "description" if kind == "name" else "og:description"
                pattern = rf'(<meta\s+{kind}="{key}"\s+content=")[^"]*(")'
                html = re.sub(pattern, lambda match: f"{match.group(1)}{safe_description}{match.group(2)}", html, count=1)
        return html

    @app.api_route("/sitemap.xml", methods=["GET", "HEAD"], include_in_schema=False)
    async def sitemap():
        jobs = await db.jobs.find(open_jobs_query(), {"_id": 0, "id": 1, "updated_at": 1, "created_at": 1}).to_list(500)
        urls = [f"<url><loc>{DOMAIN}/</loc></url>"]
        urls.extend(f"<url><loc>{DOMAIN}/services/{slug}</loc></url>" for slug in GUIDES)
        for job in jobs:
            loc = f"{DOMAIN}/jobs/{quote(job['id'], safe='')}"
            last_changed = job.get("updated_at") or job.get("created_at")
            lastmod = f"<lastmod>{last_changed.date().isoformat()}</lastmod>" if last_changed else ""
            urls.append(f"<url><loc>{escape(loc)}</loc>{lastmod}</url>")
        xml = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + "".join(urls) + "</urlset>"
        return Response(xml, media_type="application/xml", headers={"Cache-Control": "public, max-age=300"})

    @app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
    async def home_page():
        return _public_page((directory / "index.html").read_text(encoding="utf-8"))

    @app.api_route("/services/{slug}", methods=["GET","HEAD"], include_in_schema=False)
    async def service_page(slug: str):
        if slug not in GUIDES:
            return Response(status_code=404)
        return _public_page(guide(slug, DOMAIN))

    @app.api_route("/privacy", methods=["GET", "HEAD"], include_in_schema=False)
    async def privacy_page():
        return _public_page(page_html("Privacy Notice | Brothers Workforce Solutions", f"{DOMAIN}/privacy"))

    @app.api_route("/jobs/{job_id}", methods=["GET", "HEAD"], include_in_schema=False)
    async def job_page(job_id: str):
        job = await db.jobs.find_one({"id": job_id, **open_jobs_query()}, {"_id": 0})
        title = f"{job['title']} in {job['location']} | Brothers Workforce Solutions" if job else "Job Opening | Brothers Workforce Solutions"
        url = f"{DOMAIN}/jobs/{quote(job_id, safe='')}"
        description = (job.get("description") or "").strip() if job else ""
        snippet = (description or f"{job['title']} opening in {job['location']}. See role details and apply directly with Brothers Workforce Solutions.") if job else None
        html = page_html(title, url, snippet)
        if job:
            schema = _job_schema(job, url)
            if schema:
                html = html.replace("</head>", f"{schema}\n  </head>", 1)
        if not job:
            html = html.replace(
                'content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"',
                'content="noindex, follow"',
            )
        if job:
            return _public_page(html)
        return HTMLResponse(html, status_code=404, headers={"Cache-Control": "no-store"})

    @app.api_route("/admin", methods=["GET", "HEAD"], include_in_schema=False)
    @app.api_route("/admin/", methods=["GET", "HEAD"], include_in_schema=False)
    @app.api_route("/admin/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def admin_page(path: str = ""):
        return FileResponse(directory / "index.html", headers={"Cache-Control": "no-store"})

    @app.api_route("/app", methods=["GET", "HEAD"], include_in_schema=False)
    @app.api_route("/app/", methods=["GET", "HEAD"], include_in_schema=False)
    async def app_page():
        return _public_page((directory / "app.html").read_text(encoding="utf-8"), cache_control="no-cache")

    @app.api_route("/downloads/BWS_Attendance.apk", methods=["GET", "HEAD"], include_in_schema=False)
    async def download_attendance_apk():
        # A permanent WhatsApp link. A build waiting for owner review must never
        # supersede the published release. The first production APK predates publication.
        doc = await db.settings.find_one({"id": "attendance_release"}, {"release": 1})
        release = (doc or {}).get("release")
        unavailable = HTTPException(503, "The Android download is temporarily unavailable.",
                                    headers={"Cache-Control": "no-store"})
        if release is None:
            name = "BWS_Attendance_v2.8_10.apk"
            digest = "e78d8a1b1ca5dd208256439f299352b0f3f23a55625a4b336058d7f662e1d1d2"
        else:
            trusted = os.getenv("BWS_ANDROID_SIGNER_SHA256", "").strip().lower()
            if not isinstance(release, dict) or not re.fullmatch(r"[0-9a-f]{64}", trusted):
                raise unavailable
            version, code = release.get("version_name"), release.get("version_code")
            if (release.get("signer_sha256") != trusted or type(code) is not int or code < 10
                    or not isinstance(version, str) or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){1,3}", version)):
                raise unavailable
            name = f"BWS_Attendance_v{version}_{code}.apk"
            digest = release.get("sha256")
        apk = directory / "downloads" / name
        try:
            if (apk.is_symlink() or not 0 < apk.stat().st_size <= 16 * 1024 * 1024
                    or sha256(apk.read_bytes()).hexdigest() != digest):
                raise unavailable
        except OSError:
            raise unavailable
        return FileResponse(apk, filename=name, media_type="application/vnd.android.package-archive",
                            headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})

    app.mount("/", WebsiteFiles(directory=directory, html=True), name="frontend")
