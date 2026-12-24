"""Public release smoke check. No sign-in, cookies or writes."""

import json
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

SITE = "https://brothersworkforcesolutions.in"
APP = "https://brothers-workforce-attendance.onrender.com"


def read(url, marker=b""):
    with urlopen(url, timeout=20) as res:
        data = res.read()
        if res.status != 200 or not data or marker not in data:
            raise RuntimeError("Unexpected public response")
        return data


def main():
    for url in (SITE, SITE + "/admin", APP):
        read(url, b"/assets/index-")
    read(APP + "/sw.js", b"fetch")
    json.loads(read(APP + "/manifest.json"))
    if json.loads(read(SITE + "/api/health/ready")).get("status") != "ready":
        raise RuntimeError("Database unavailable")
    for route in ("me", "backups/coverage", "system/security"):
        try:
            read(SITE + "/api/admin/" + route)
        except HTTPError as error:
            if error.code != 401:
                raise
        else:
            raise RuntimeError("Anonymous admin access")
    for client in json.loads(read(SITE + "/api/clients")):
        if client.get("logo_filename"):
            data = read(SITE + "/api/clients/" + quote(client["id"], safe="") + "/logo")
            if b"<html" in data[:256].lower():
                raise RuntimeError("Unexpected logo response")
    print(
        "Public website, admin protection, readiness, client images and attendance assets passed"
    )


if __name__ == "__main__":
    main()
