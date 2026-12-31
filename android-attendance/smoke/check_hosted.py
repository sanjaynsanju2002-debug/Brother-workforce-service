"""Check the actual production signature and cold start on a fresh CI emulator."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

pkg = "in.brothersworkforcesolutions.attendance"
tools = Path(os.environ["ANDROID_HOME"]) / "build-tools" / "35.0.0"
root = Path("frontend/public/downloads")
meta = json.loads((root / "bws-release.json").read_text())
name, code = meta["version_name"], meta["version_code"]
assert re.fullmatch(r"[0-9]+(?:\.[0-9]+){1,3}", name) and type(code) is int and code > 9
apk = root / f"BWS_Attendance_v{name}_{code}.apk"
assert meta["download_url"] == "https://brothersworkforcesolutions.in/downloads/" + apk.name
assert hashlib.sha256(apk.read_bytes()).hexdigest() == meta["sha256"]
certs = subprocess.check_output([tools / "apksigner", "verify", "--verbose", "--print-certs", apk], text=True)
pins = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]{64})$", certs, re.M)
assert pins == [meta["signer_sha256"]] == ["8d4670b7fc239a904165c834a0d3fe1018fefc21af147e39c7c67f62b41206cd"]
badge = subprocess.check_output([tools / "aapt2", "dump", "badging", apk], text=True)
assert badge.startswith(f"package: name='{pkg}' versionCode='{code}' versionName='{name}'")
assert "application-debuggable" not in badge

def adb(*args):
    return subprocess.check_output(["adb", *args], text=True, timeout=30)

assert adb("shell", "getprop", "ro.kernel.qemu").strip() == "1" and os.environ["GITHUB_ACTIONS"] == "true"
# This emulator still has the disposable CI key from the separate upgrade test.
adb("uninstall", pkg + ".smoke")
adb("uninstall", pkg)
adb("install", str(apk))
adb("shell", "am", "start", "-W", "-n", pkg + "/.MainActivity")
for _ in range(6):
    adb("shell", "uiautomator", "dump", "/sdcard/bws-release.xml")
    ui = adb("shell", "cat", "/sdcard/bws-release.xml")
    if "Employee sign in" in ui and "Six-digit PIN" in ui:
        print("BWS_SIGNED_RELEASE_START_PASS", name, code)
        break
    time.sleep(1)
else:
    raise RuntimeError("Signed APK did not open the employee login page")
