#!/usr/bin/env bash
# Disposable CI emulator and CI signing key only. Never ship either test build.
set -euo pipefail
cd "$(dirname "$0")"
test "${BWS_CI_TEST_ONLY:-}" = 1
pkg=in.brothersworkforcesolutions.attendance
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/previous"
cp -R src res AndroidManifest.xml build-apk.sh "$tmp/previous/"
python3 - "$tmp/previous/AndroidManifest.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
f=sys.argv[1]
android="http://schemas.android.com/apk/res/android"
ET.register_namespace("android", android)
tree=ET.parse(f)
root=tree.getroot()
attr="{"+android+"}versionCode"
root.set(attr,str(int(root.get(attr))-1))
root.set("{"+android+"}versionName","0.1")
tree.write(f,encoding="utf-8")
PY
bash "$tmp/previous/build-apk.sh" > "$tmp/build.log"
adb install "$tmp/previous/build/BWS_Attendance.apk"
# A pilot with the wrong signer must not be installable as an update.
tools="$ANDROID_HOME/build-tools/35.0.0"
keytool -genkeypair -keystore "$tmp/other.jks" -alias other -storepass android -keypass android -keyalg RSA -validity 3 -dname CN=CI
"$tools/apksigner" sign --ks "$tmp/other.jks" --ks-pass pass:android --out "$tmp/other.apk" build/aligned.apk
if adb install -r "$tmp/other.apk" > "$tmp/rejected" 2>&1; then exit 1; fi
cat "$tmp/rejected"
grep -q INSTALL_FAILED_UPDATE_INCOMPATIBLE "$tmp/rejected"
bash smoke-test.sh
