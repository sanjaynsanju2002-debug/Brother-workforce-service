#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
mkdir -p build/smoke/classes build/smoke/dex
"$tools/aapt2" link -I "$platform" --manifest smoke/AndroidManifest.xml -o build/smoke/unsigned.apk
javac -encoding UTF-8 -source 8 -target 8 -classpath "$platform" -d build/smoke/classes smoke/StartupSmoke.java
"$tools/d8" --lib "$platform" --min-api 23 --output build/smoke/dex build/smoke/classes/in/brothersworkforcesolutions/attendance/smoke/*.class
(cd build/smoke/dex && zip -q -X ../unsigned.apk classes.dex)
"$tools/zipalign" -f -p 4 build/smoke/unsigned.apk build/smoke/aligned.apk
if [[ -n "${BWS_KEYSTORE:-}" ]]; then
  "$tools/apksigner" sign --ks "$BWS_KEYSTORE" --ks-key-alias "$BWS_KEY_ALIAS" --ks-pass env:BWS_STORE_PASSWORD --key-pass env:BWS_KEY_PASSWORD --out build/smoke/test.apk build/smoke/aligned.apk
else
  "$tools/apksigner" sign --ks "$HOME/.android/bws-attendance-pilot.jks" --ks-key-alias bwsattendancepilot --ks-pass pass:android --key-pass pass:android --out build/smoke/test.apk build/smoke/aligned.apk
fi
adb install -r build/BWS_Attendance.apk
adb install -r build/smoke/test.apk
adb shell svc wifi disable
adb shell svc data disable
adb shell am instrument -w in.brothersworkforcesolutions.attendance.smoke/in.brothersworkforcesolutions.attendance.smoke.StartupSmoke | tee build/smoke/result.txt
grep -q BWS_SMOKE_PASS build/smoke/result.txt
