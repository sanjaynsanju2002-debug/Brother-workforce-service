"""Package verified output only. The website owner separately approves publication."""
import hashlib
import json
import os
from pathlib import Path
import re


def package(build, downloads, trusted):
    trusted = trusted.strip().lower()
    certs = (build / "certs.txt").read_text()
    fingerprints = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]{64})$", certs, re.M)
    if fingerprints != [trusted] or "BWS Attendance Pilot" in certs:
        raise ValueError("This is not the pinned BWS production certificate")
    badging = (build / "badging.txt").read_text()
    match = re.search(r"^package: name='in\.brothersworkforcesolutions\.attendance' versionCode='([0-9]+)' versionName='([0-9]+(?:\.[0-9]+){1,3})'", badging, re.M)
    if not match or 'application-debuggable' in badging:
        raise ValueError("Invalid production package or version")
    code, name = int(match[1]), match[2]
    # All releases, including the initial cutover, must increase the Android build number.
    previous = downloads / "bws-release.json"
    prior = json.loads(previous.read_text()) if previous.exists() else None
    if prior and prior["signer_sha256"] != trusted:
        raise ValueError("Refusing to change the published signing identity")
    if code <= (prior["version_code"] if prior else 8):
        raise ValueError("Increase the Android version code")
    filename = f"BWS_Attendance_v{name}_{code}.apk"
    if (downloads / filename).exists():
        raise ValueError("Do not replace a published file")
    apk = (build / "checked.apk").read_bytes()
    if not 0 < len(apk) <= 16 * 1024 * 1024:
        raise ValueError("Invalid APK size")
    metadata = dict(version_name=name, version_code=code, signer_sha256=trusted,
                    sha256=hashlib.sha256(apk).hexdigest(),
                    download_url="https://brothersworkforcesolutions.in/downloads/" + filename)
    out = build / "release"
    (out / filename).write_bytes(apk)
    (out / "release.json").write_text(json.dumps(metadata, indent=2) + "\n")
    return metadata


if __name__ == "__main__":
    print(package(Path("build"), Path("../frontend/public/downloads"), os.environ["BWS_ANDROID_SIGNER_SHA256"]))
