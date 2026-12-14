#!/usr/bin/env bash
set -euo pipefail
python3 mobile/android-emulator/fixture.py "$RUNNER_TEMP/omh-fixture.pem" "$RUNNER_TEMP/omh-fixture.key" &
fixture=$!
trap 'kill "$fixture" 2>/dev/null || true; adb reverse --remove tcp:18443 || true' EXIT
curl --silent --show-error --fail --retry 8 --retry-connrefused --cacert "$RUNNER_TEMP/omh-fixture.pem" -H "Authorization: Bearer instrumentation-fixture" -d "{}" https://127.0.0.1:18443/check >/dev/null
adb reverse tcp:18443 tcp:18443
bash mobile/android/gradlew -p mobile/android-emulator connectedDebugAndroidTest
