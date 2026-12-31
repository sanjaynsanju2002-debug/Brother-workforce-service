#!/usr/bin/env bash
# Build a native, signed Android APK using the official Android SDK command-line tools.
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
test -n "$sdk" || { echo 'Install Android SDK and set ANDROID_HOME.' >&2; exit 1; }
platform="$sdk/platforms/android-35/android.jar"
tools="$sdk/build-tools/35.0.0"
test -f "$platform" && test -x "$tools/aapt2" || {
  echo 'Install platforms;android-35 and build-tools;35.0.0.' >&2; exit 1;
}
rm -rf build
mkdir -p build/generated build/classes build/dex
"$tools/aapt2" compile --dir res -o build/resources.zip
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml --java build/generated \
  -o build/unsigned.apk build/resources.zip
mapfile -d '' sources < <(find src build/generated -name '*.java' -print0)
javac -encoding UTF-8 -source 8 -target 8 -classpath "$platform" -d build/classes "${sources[@]}"
mapfile -d '' classes < <(find build/classes -name '*.class' -print0)
"$tools/d8" --lib "$platform" --min-api 23 --output build/dex "${classes[@]}"
(cd build/dex && zip -q -X ../unsigned.apk classes.dex)
"$tools/zipalign" -f -p 4 build/unsigned.apk build/aligned.apk
if [[ "${BWS_CI_TEST_ONLY:-}" != 1 && -z "${BWS_KEYSTORE:-}" ]]; then
  echo "No BWS release keystore configured. Refusing to generate a substitute." >&2
  exit 1
fi
if [[ -n "${BWS_KEYSTORE:-}" ]]; then
  test "${BWS_CI_TEST_ONLY:-}" != 1
  # Keep the signing key and passwords outside the source repository.
  : "${BWS_KEY_ALIAS:?}" "${BWS_STORE_PASSWORD:?}" "${BWS_KEY_PASSWORD:?}"
  "$tools/apksigner" sign --ks "$BWS_KEYSTORE" --ks-key-alias "$BWS_KEY_ALIAS" \
    --ks-pass env:BWS_STORE_PASSWORD --key-pass env:BWS_KEY_PASSWORD --out build/BWS_Attendance.apk build/aligned.apk
else
  # Test signature for emulator installs only.
  key="$HOME/.android/bws-attendance-pilot.jks"
  mkdir -p "$(dirname "$key")"
  if [[ ! -f "$key" ]]; then
    keytool -genkeypair -keystore "$key" -storepass android -keypass android -alias bwsattendancepilot \
      -keyalg RSA -keysize 2048 -validity 3650 -dname 'CN=BWS Attendance Pilot' >/dev/null 2>&1
  fi
  "$tools/apksigner" sign --ks "$key" --ks-key-alias bwsattendancepilot --ks-pass pass:android \
    --key-pass pass:android --out build/BWS_Attendance.apk build/aligned.apk
fi
"$tools/apksigner" verify --verbose --print-certs build/BWS_Attendance.apk
"$tools/aapt2" dump badging build/BWS_Attendance.apk
sha256sum build/BWS_Attendance.apk
