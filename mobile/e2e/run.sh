#!/usr/bin/env bash
# Runs on a booted Android emulator: installs the app and the Mobile Wallet Adapter test wallet, then
# drives a whole trade with Maestro. Screenshots, a screen recording and the device log land in $OUT.
set -uo pipefail
app=com.deltaforesight.longtailindex
apk="${APK:?path of the app APK}"
out="${OUT:-$PWD/e2e-output}"
flows="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$out"

adb install -r "$apk" || exit 1
npx --yes solana-mobile@latest device install fakewallet --skip-version-check || exit 1
npx --yes solana-mobile@latest device tune --all --yes --skip-version-check || true
# The round alert asks for this on a first order; granting it up front keeps the run deterministic.
adb shell pm grant "$app" android.permission.POST_NOTIFICATIONS || true
adb shell pm list packages | grep -E 'longtailindex|fakewallet'

adb logcat -c
adb logcat > "$out/logcat.txt" &
logcat=$!
(for part in 1 2 3 4 5; do adb shell screenrecord --time-limit 170 --bit-rate 3000000 "/sdcard/e2e-$part.mp4"; done) &
recorder=$!

cd "$out"
maestro test -e MARKET="${MARKET:-synthetic}" --format junit --output "$out/report.xml" "$flows/flow.yaml"
status=$?

adb shell uiautomator dump /sdcard/last-screen.xml > /dev/null 2>&1 && adb pull /sdcard/last-screen.xml "$out/" > /dev/null 2>&1
adb exec-out screencap -p > "$out/last-screen.png" 2> /dev/null
kill "$recorder" 2> /dev/null
adb shell pkill -INT screenrecord 2> /dev/null
sleep 3
for part in 1 2 3 4 5; do adb pull "/sdcard/e2e-$part.mp4" "$out/" > /dev/null 2>&1; done
kill "$logcat" 2> /dev/null
cp -r "$HOME/.maestro/tests" "$out/maestro-debug" 2> /dev/null
exit "$status"
