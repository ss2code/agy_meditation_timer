#!/usr/bin/env bash
# deploy-phone.sh — Build APK and deploy to a physical Android device.
#
# Usage:
#   ./deploy-phone.sh               Build + deploy
#   ./deploy-phone.sh --skip-build  Deploy existing APK without rebuilding
set -euo pipefail

SKIP_BUILD=false
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=true ;;
    *) echo "Unknown argument: $arg"; exit 1 ;;
  esac
done

PROJECT_ROOT="$(cd "$(dirname "$0")" && pwd)"
if [[ -z "${ANDROID_HOME:-}" && -f "$PROJECT_ROOT/android/local.properties" ]]; then
  ANDROID_HOME=$(awk -F= '/^sdk.dir=/ {print $2}' "$PROJECT_ROOT/android/local.properties" | head -1)
fi
ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
# Prefer a Java 21 runtime (required by Capacitor 8 / Android Gradle Plugin).
# Uses project-managed .jdk21 or Android Studio's JBR if JAVA_HOME is unset or not Java 21.
is_java_21() {
  [[ -n "${1:-}" && -x "$1/bin/java" ]] && "$1/bin/java" -version 2>&1 | grep -q 'version "21'
}
if ! is_java_21 "${JAVA_HOME:-}"; then
  for candidate in "$PROJECT_ROOT"/.jdk21/*/Contents/Home "/Applications/Android Studio.app/Contents/jbr/Contents/Home"; do
    if is_java_21 "$candidate"; then export JAVA_HOME="$candidate"; break; fi
  done
fi
ADB="$ANDROID_HOME/platform-tools/adb"
APP_ID="com.shyamsuri.meditationtimer"
APK="$PROJECT_ROOT/android/app/build/outputs/apk/debug/app-debug.apk"

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; RED='\033[0;31m'; RESET='\033[0m'
info()    { echo -e "${CYAN}[deploy]${RESET} $*"; }
success() { echo -e "${GREEN}[deploy]${RESET} $*"; }
warn()    { echo -e "${YELLOW}[deploy]${RESET} $*"; }
error()   { echo -e "${RED}[deploy]${RESET} $*"; exit 1; }

ADB_TIMEOUT_SECONDS="${ADB_TIMEOUT_SECONDS:-20}"
ADB_INSTALL_TIMEOUT_SECONDS="${ADB_INSTALL_TIMEOUT_SECONDS:-120}"
for limit in "$ADB_TIMEOUT_SECONDS" "$ADB_INSTALL_TIMEOUT_SECONDS"; do
  [[ "$limit" =~ ^[1-9][0-9]*$ ]] || error "ADB timeouts must be positive whole seconds."
done
[[ -x "$ADB" ]] || error "Android adb not found at $ADB. Set ANDROID_HOME to your SDK directory."
adb_timed() { local limit="$1"; shift; /usr/bin/perl "$PROJECT_ROOT/scripts/with-timeout.pl" "$limit" "$ADB" "$@"; }

# Use installed project CLIs directly: npm/npx are unnecessary when dependencies exist.
if [ "$SKIP_BUILD" = false ]; then
  NODE_BIN="${MEDITATION_NODE:-$(command -v node || true)}"
  if [[ -z "$NODE_BIN" && -x "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node" ]]; then
    NODE_BIN="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
  fi
  [[ -x "$NODE_BIN" ]] || error "Node.js 22+ is required to rebuild. Install Node or set MEDITATION_NODE; --skip-build uses the existing APK."
  "$NODE_BIN" -e 'if(Number(process.versions.node.split(".")[0])<22)process.exit(1)' || error "Node.js 22+ is required by Capacitor."
  export PATH="$(dirname "$NODE_BIN"):$PATH"
  [[ -f "$PROJECT_ROOT/node_modules/vite/bin/vite.js" && -f "$PROJECT_ROOT/node_modules/@capacitor/cli/bin/capacitor" ]] || error "Project dependencies are missing. With Node/npm installed, run npm ci once, then retry."
  info "Build runtime: $NODE_BIN"
else
  [[ -f "$APK" ]] || error "No APK found at $APK — run without --skip-build first."
fi

# ── Prerequisites ──────────────────────────────────────────────────────────────
echo ""
echo -e "${CYAN}Before continuing, make sure:${RESET}"
echo "  1. USB cable is plugged in (phone → Mac)"
echo "  2. Phone screen is unlocked"
echo "  3. Tap 'Allow' on the 'Allow USB debugging?' dialog if it appears"
echo "  4. If Samsung blocks USB installation, check Settings → Security and privacy → Auto Blocker"
echo ""
read -rp "Press Enter when ready..." || error "No input received. Run this script in an interactive terminal."
echo ""

# ── Device selection ───────────────────────────────────────────────────────────
info "Scanning for connected devices..."
DEVICE_LINES=$(adb_timed "$ADB_TIMEOUT_SECONDS" devices) || error "Could not scan devices. Reconnect the USB cable and retry."

# Collect all 'device' lines (excludes 'offline', 'unauthorized')
ALL_LINES=()
while IFS= read -r line; do
  ALL_LINES+=("$line")
done < <(printf '%s\n' "$DEVICE_LINES" | tail -n +2 | grep -w "device" || true)

if [ ${#ALL_LINES[@]} -eq 0 ]; then
  error "No authorized devices found. Check the USB debugging prompt on your phone."
fi

# Separate physical devices (no 'emulator-' prefix) from emulators
PHYSICAL=()
EMULATORS=()
for line in ${ALL_LINES[@]+"${ALL_LINES[@]}"}; do
  serial=$(echo "$line" | awk '{print $1}')
  if [[ "$serial" == emulator-* ]]; then
    EMULATORS+=("$serial")
  else
    PHYSICAL+=("$serial")
  fi
done

# Build candidate list: physical devices first, then emulators
# Safe expansion for bash 3.2 (macOS default): ${arr[@]+"${arr[@]}"} handles empty arrays with set -u
CANDIDATES=(
  ${PHYSICAL[@]+"${PHYSICAL[@]}"}
  ${EMULATORS[@]+"${EMULATORS[@]}"}
)

if [ ${#CANDIDATES[@]} -eq 1 ]; then
  DEVICE="${CANDIDATES[0]}"
  if [[ "$DEVICE" == emulator-* ]]; then
    warn "Only device found is an emulator ($DEVICE). Use run.sh for AVD workflows."
    read -rp "Continue anyway? [y/N] " confirm
    [[ "$confirm" =~ ^[Yy]$ ]] || exit 0
  else
    info "Using device: $DEVICE"
  fi
else
  echo -e "${CYAN}Connected devices:${RESET}"
  for i in "${!CANDIDATES[@]}"; do
    serial="${CANDIDATES[$i]}"
    label=""
    if [[ "$serial" == emulator-* ]]; then
      label=" ${YELLOW}(emulator)${RESET}"
    else
      # Try to get the friendly model name
      model=$(adb_timed "$ADB_TIMEOUT_SECONDS" -s "$serial" shell -n getprop ro.product.model 2>/dev/null | tr -d '\r' || true)
      [ -n "$model" ] && label=" ${GREEN}($model)${RESET}"
    fi
    echo -e "  $((i+1))) $serial$label"
  done
  echo ""

  # Default to first physical device if any
  DEFAULT=1
  read -rp "Select device [default: $DEFAULT]: " choice
  choice="${choice:-$DEFAULT}"

  if ! [[ "$choice" =~ ^[0-9]+$ ]] || [ "$choice" -lt 1 ] || [ "$choice" -gt "${#CANDIDATES[@]}" ]; then
    error "Invalid selection: $choice"
  fi
  DEVICE="${CANDIDATES[$((choice-1))]}"
fi

echo ""
info "Target: $DEVICE"
echo ""

# ── Build ──────────────────────────────────────────────────────────────────────
if [ "$SKIP_BUILD" = false ]; then
  info "Building web bundle with Vite..."
  cd "$PROJECT_ROOT"
  "$NODE_BIN" scripts/generate-gong.mjs
  "$NODE_BIN" node_modules/vite/bin/vite.js build
  success "www/ updated"

  info "Syncing Capacitor..."
  "$NODE_BIN" node_modules/@capacitor/cli/bin/capacitor sync android

  info "Building APK (--no-daemon required on macOS Sequoia)..."
  cd "$PROJECT_ROOT/android"
  GRADLE_OPTS_EXTRA=()
  [[ -n "${JAVA_HOME:-}" ]] && GRADLE_OPTS_EXTRA+=("-Porg.gradle.java.installations.paths=$JAVA_HOME")
  GRADLE_USER_HOME="$PROJECT_ROOT/.gradle-home" \
    ./gradlew assembleDebug --no-daemon --project-cache-dir=/tmp/gradle-project-cache \
    ${GRADLE_OPTS_EXTRA[@]+"${GRADLE_OPTS_EXTRA[@]}"} --quiet
  success "APK built → $APK"
else
  warn "Build skipped (--skip-build)"
fi

# ── Deploy ─────────────────────────────────────────────────────────────────────
info "Force-stopping any running instance..."
adb_timed "$ADB_TIMEOUT_SECONDS" -s "$DEVICE" shell -n am force-stop "$APP_ID" || error "Could not stop the app on the device. Reconnect USB and retry."

info "Installing APK on $DEVICE..."
if ! adb_timed "$ADB_INSTALL_TIMEOUT_SECONDS" -s "$DEVICE" install -r "$APK"; then
  error "APK installation failed or timed out. Check the phone for an installation prompt and verify its app version before retrying. No app data was cleared."
fi

info "Preserving session history and active timer..."

info "Launching $APP_ID..."
adb_timed "$ADB_TIMEOUT_SECONDS" -s "$DEVICE" shell -n am start -n "$APP_ID/.MainActivity" || error "APK was installed, but launching failed. Open Meditation Timer on the phone manually."

echo ""
success "App deployed and launched on $DEVICE"
echo ""
echo -e "  ${CYAN}Tip:${RESET} Next time, use --skip-build to re-deploy without rebuilding."
echo ""
