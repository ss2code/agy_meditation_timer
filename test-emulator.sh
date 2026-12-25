#!/usr/bin/env bash
# Build a validation APK and exercise the running timer + native gong alarms.
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$PROJECT_ROOT"
./run.sh --validation
if [[ -z "${ANDROID_HOME:-}" ]]; then
  ANDROID_HOME=$(awk -F= '/^sdk.dir=/ {print $2}' android/local.properties)
fi
ADB="$ANDROID_HOME/platform-tools/adb"
SERIAL=$($ADB devices | awk '/^emulator-.*[[:space:]]device$/ {print $1;exit}')
[[ -n "$SERIAL" ]] || { echo 'No emulator available';exit 1; }
is_java_21() {
  [[ -n "${1:-}" && -x "$1/bin/java" ]] && "$1/bin/java" -version 2>&1 | grep -q 'version "21'
}
if ! is_java_21 "${JAVA_HOME:-}"; then
  for candidate in "$PROJECT_ROOT"/.jdk21/*/Contents/Home '/Applications/Android Studio.app/Contents/jbr/Contents/Home'; do
    if is_java_21 "$candidate"; then export JAVA_HOME="$candidate"; break; fi
  done
fi
GRADLE_OPTS_EXTRA=()
[[ -n "${JAVA_HOME:-}" ]] && GRADLE_OPTS_EXTRA+=("-Porg.gradle.java.installations.paths=$JAVA_HOME")
(cd android && GRADLE_USER_HOME="$PROJECT_ROOT/.gradle-home" ./gradlew :app:assembleDebugAndroidTest --no-daemon --project-cache-dir=/tmp/gradle-project-cache ${GRADLE_OPTS_EXTRA[@]+"${GRADLE_OPTS_EXTRA[@]}"})
"$ADB" -s "$SERIAL" install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
"$ADB" -s "$SERIAL" shell pm grant com.shyamsuri.meditationtimer android.permission.POST_NOTIFICATIONS
"$ADB" -s "$SERIAL" shell appops set com.shyamsuri.meditationtimer SCHEDULE_EXACT_ALARM allow
RESULT="$PROJECT_ROOT/android/app/build/outputs/gong-validation-result.txt"
"$ADB" -s "$SERIAL" shell am instrument -w -r -e class com.shyamsuri.meditationtimer.GongValidationTest com.shyamsuri.meditationtimer.test/androidx.test.runner.AndroidJUnitRunner | tee "$RESULT"
grep -Eq '^OK \([0-9]+ tests?\)' "$RESULT" || { echo 'Native gong validation failed. See the result above.';exit 1; }
