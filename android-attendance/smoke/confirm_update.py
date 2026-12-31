"""Operate only the self-update confirmation on the private CI emulator."""
import re
import subprocess
import time
import xml.etree.ElementTree as ET

pkg = "in.brothersworkforcesolutions.attendance"
def shell(*args):
    return subprocess.check_output(["adb", "shell", *args], text=True, timeout=15)

assert shell("getprop", "ro.kernel.qemu").strip() == "1"
code = ET.parse("AndroidManifest.xml").getroot().attrib["{http://schemas.android.com/apk/res/android}versionCode"]
for _ in range(12):
    shell("uiautomator", "dump", "/sdcard/bws.xml")
    tree = ET.fromstring(shell("cat", "/sdcard/bws.xml"))
    labels = [e.get("text") for e in tree.iter("node") if e.get("text")]
    print(labels, flush=True)
    buttons = [e for e in tree.iter("node")
               if e.get("package") in {"com.google.android.packageinstaller", "com.android.packageinstaller",
                                        "com.google.android.permissioncontroller", "com.android.permissioncontroller"}
               and e.get("text", "").strip().lower() == "update" and e.get("enabled") == "true"]
    if "BWS Attendance" in labels and len(buttons) == 1:
        left, top, right, bottom = map(int, re.findall(r"\d+", buttons[0].get("bounds")))
        shell("input", "tap", str((left + right)//2), str((top + bottom)//2))
        break
    time.sleep(0.5)
else:
    raise RuntimeError("Android confirmation for BWS Attendance did not appear")
for _ in range(30):
    if re.search(r"versionCode=" + code + r"\b", shell("dumpsys", "package", pkg)):
        break
    time.sleep(0.5)
else:
    raise RuntimeError("Version did not change after confirming update")
