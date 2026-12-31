#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
test "${BWS_CI_TEST_ONLY:-}" = 1
mkdir -p build/smoke/classes build/smoke/dex build/smoke/assets
cp build/BWS_Attendance.apk build/smoke/assets/candidate.apk
"$tools/aapt2" link -A build/smoke/assets -I "$platform" --manifest smoke/AndroidManifest.xml -o build/smoke/unsigned.apk
javac -encoding UTF-8 -source 8 -target 8 -classpath "$platform" -d build/smoke/classes smoke/StartupSmoke.java
"$tools/d8" --lib "$platform" --min-api 23 --output build/smoke/dex build/smoke/classes/in/brothersworkforcesolutions/attendance/smoke/*.class
(cd build/smoke/dex && zip -q -X ../unsigned.apk classes.dex)
"$tools/zipalign" -f -p 4 build/smoke/unsigned.apk build/smoke/aligned.apk
"$tools/apksigner" sign --ks "$HOME/.android/bws-attendance-pilot.jks" --ks-key-alias bwsattendancepilot --ks-pass pass:android --key-pass pass:android --out build/smoke/test.apk build/smoke/aligned.apk
adb install -r build/smoke/test.apk
adb shell svc wifi disable
adb shell svc data disable
pkg=in.brothersworkforcesolutions.attendance
instrument() {
  adb shell am instrument -w -e stage "$1" "$pkg.smoke/$pkg.smoke.StartupSmoke" | tee "build/smoke/$1.txt"
  grep -q "BWS_${1}_PASS" "build/smoke/$1.txt"
}
# Permit the test package on the disposable Android 14 emulator only.
adb shell appops set "$pkg" REQUEST_INSTALL_PACKAGES allow
adb shell am instrument -w -e stage PREPARE "$pkg.smoke/$pkg.smoke.StartupSmoke" > build/smoke/install.txt 2>&1 &
runner=$!
trap 'cat build/smoke/install.txt; adb logcat -d -t 150 | grep -Ei "install|bws|exception" || true' ERR
python3 smoke/confirm_update.py
wait "$runner" || true # app replacement terminates the original instrumentation process
grep BWS_UPDATE_POPUP_PASS build/smoke/install.txt
trap - ERR
echo BWS_IN_PLACE_UPDATE_PASS
instrument SMOKE
