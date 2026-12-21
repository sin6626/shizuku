#!/usr/bin/env bash
# Installs the R8 release APK on the emulator, opens it as a person would, and fails if it is not still running
# afterwards. Unit tests and screenshots run the debug build, which R8 never touches, so a class R8 strips that is only
# reached by reflection (ML Kit's component registrars under AGP 9) is only ever caught here.
set -euo pipefail

apk="$1"
pkg="app.shizuku.gallery"
out="${RUNNER_TEMP}/release-smoke"
mkdir -p "${out}"

adb install -r "${apk}"
adb logcat -c
adb logcat -b crash -c
adb shell monkey -p "${pkg}" -c android.intent.category.LAUNCHER 1
sleep 15

adb exec-out screencap -p > "${out}/opened.png"
adb logcat -d > "${out}/logcat.txt"

if adb logcat -d -b crash | grep -q "Process: ${pkg}"; then
  adb logcat -d -b crash
  echo "::error::The R8 release build crashed when it was opened"
  exit 1
fi
if ! adb shell pidof "${pkg}" > /dev/null; then
  echo "::error::The R8 release build is not running 15 seconds after it was opened"
  exit 1
fi
echo "The R8 release build opened and kept running"
