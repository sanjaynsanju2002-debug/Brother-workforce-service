#!/usr/bin/env bash
# Called after the emulator tests. Never upload test APKs, keys or intermediate files.
set -euo pipefail
cd "$(dirname "$0")"
: "${BWS_KEYSTORE:?}" "${BWS_KEY_ALIAS:?}" "${BWS_STORE_PASSWORD:?}" "${BWS_KEY_PASSWORD:?}" "${BWS_ANDROID_SIGNER_SHA256:?}"
tools="$ANDROID_HOME/build-tools/35.0.0"
test -f build/aligned.apk
mkdir build/release
"$tools/apksigner" sign --ks "$BWS_KEYSTORE" --ks-key-alias "$BWS_KEY_ALIAS" \
  --ks-pass env:BWS_STORE_PASSWORD --key-pass env:BWS_KEY_PASSWORD \
  --out build/checked.apk build/aligned.apk
unset BWS_STORE_PASSWORD BWS_KEY_PASSWORD
"$tools/apksigner" verify --verbose --print-certs build/checked.apk | tee build/certs.txt
"$tools/aapt2" dump badging build/checked.apk > build/badging.txt
python3 release.py
