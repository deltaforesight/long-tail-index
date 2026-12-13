#!/usr/bin/env bash
# Runs on a booted Android emulator: installs the app and the Mobile Wallet Adapter test wallet, then
# drives a whole trade with Maestro. Screenshots, a screen recording and the device log land in $OUT.
# MARKET=synthetic (the default) expects the local stack of stack.sh; MARKET=live is for an APK that
# talks to a public server on Devnet. TRADE=false stops before the faucet, so the run spends none of
# that server's test funds. VERIFIED=true also expects the wallet to verify the app's signature.
set -uo pipefail
app=com.deltaforesight.longtailindex
apk="${APK:?path of the app APK}"
out="${OUT:-$PWD/e2e-output}"
flow="${FLOW:-flow}"
case "$flow" in flow|high-leverage) ;; *) echo "Unknown emulator flow" >&2; exit 2 ;; esac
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
(for part in 1 2 3 4 5 6 7 8 9 10 11; do adb shell screenrecord --time-limit 170 --bit-rate 3000000 "/sdcard/e2e-$part.mp4"; done) &
recorder=$!

# The program compares price timestamps with the chain's clock, so a validator that falls far behind
# this machine's clock explains an order that never fills.
clocks() {
  local chain here
  chain=$(solana --url localhost --commitment processed account SysvarC1ock11111111111111111111111111111111 --output json |
    python3 -c "import base64, json, struct, sys; print(struct.unpack('<q', base64.b64decode(json.load(sys.stdin)['account']['data'][0])[32:40])[0])")
  here=$(date -u +%s)
  echo "The validator's clock is $((here - chain)) seconds behind this machine's."
}
market="${MARKET:-synthetic}"
[ "$market" = live ] || clocks
cd "$out"
maestro test -e MARKET="$market" -e TRADE="${TRADE:-true}" -e VERIFIED="${VERIFIED:-false}" --format junit --output "$out/report.xml" "$flows/$flow.yaml"
status=$?
[ "$market" = live ] || clocks

adb shell uiautomator dump /sdcard/last-screen.xml > /dev/null 2>&1 && adb pull /sdcard/last-screen.xml "$out/" > /dev/null 2>&1
adb exec-out screencap -p > "$out/last-screen.png" 2> /dev/null
kill "$recorder" 2> /dev/null
adb shell pkill -INT screenrecord 2> /dev/null
sleep 3
for part in 1 2 3 4 5 6 7 8 9 10 11; do adb pull "/sdcard/e2e-$part.mp4" "$out/" > /dev/null 2>&1; done
kill "$logcat" 2> /dev/null
cp -r "$HOME/.maestro/tests" "$out/maestro-debug" 2> /dev/null
mkdir -p "$out/screenshots"
find "$out/maestro-debug" -path '*takeScreenshot*' -name '*.png' -exec cp {} "$out/screenshots/" \; 2> /dev/null
exit "$status"
