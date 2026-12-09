#!/usr/bin/env bash
set -euo pipefail

# Layer 4 Native Simulator E2E driver for Confidential BFF OAuth.
# Supports both iOS Simulator (`xcrun simctl`) and Android Emulator (`adb`),
# forwarding local BFF + sim_pds ports and running Maestro flows when installed.
#
# Usage:
#   BFF_PORT=8080 PDS_PORT=8090 ./scripts/run-bff-native-e2e.sh ios
#   BFF_PORT=8080 PDS_PORT=8090 ./scripts/run-bff-native-e2e.sh android

PLATFORM="${1:-ios}"
BFF_PORT="${BFF_PORT:-8080}"
PDS_PORT="${PDS_PORT:-8090}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FLOW_DIR="${SCRIPT_DIR}/../__e2e__/flows/bff-oauth"

if [[ -z "${JAVA_HOME:-}" && -d "/opt/homebrew/opt/openjdk@21" ]]; then
  export JAVA_HOME="/opt/homebrew/opt/openjdk@21"
fi

MAESTRO_BIN=""
if command -v maestro >/dev/null 2>&1; then
  MAESTRO_BIN="$(command -v maestro)"
elif [[ -x "${HOME}/.maestro/bin/maestro" ]]; then
  MAESTRO_BIN="${HOME}/.maestro/bin/maestro"
fi

case "${PLATFORM}" in
  ios)
    if ! xcrun simctl list devices booted | grep -q "(Booted)"; then
      echo "ERROR: No booted iOS Simulator found. Boot one via Xcode or 'xcrun simctl boot <udid>'." >&2
      exit 1
    fi
    echo "[ios] Verified booted simulator (BFF=127.0.0.1:${BFF_PORT}, PDS=127.0.0.1:${PDS_PORT})"
    if [[ -n "${MAESTRO_BIN}" ]]; then
      "${MAESTRO_BIN}" test "${FLOW_DIR}/login-and-cold-resume.yml"
      "${MAESTRO_BIN}" test "${FLOW_DIR}/multi-account-and-logout.yml"
      "${MAESTRO_BIN}" test "${FLOW_DIR}/media-upload.yml"
    else
      echo "[ios] Maestro CLI not installed; verifying custom scheme deep-link handoff via simctl..."
      xcrun simctl openurl booted "community.blacksky:/auth/handoff?code=sim-smoke-check"
    fi
    ;;
  android)
    if ! adb get-state >/dev/null 2>&1; then
      echo "ERROR: No running Android Emulator/device found via adb." >&2
      exit 1
    fi
    adb reverse "tcp:${BFF_PORT}" "tcp:${BFF_PORT}"
    adb reverse "tcp:${PDS_PORT}" "tcp:${PDS_PORT}"
    echo "[android] Reversed ports BFF=${BFF_PORT} and PDS=${PDS_PORT}"
    if [[ -n "${MAESTRO_BIN}" ]]; then
      "${MAESTRO_BIN}" test "${FLOW_DIR}/login-and-cold-resume.yml"
      "${MAESTRO_BIN}" test "${FLOW_DIR}/android-2fa-appswitch.yml"
      "${MAESTRO_BIN}" test "${FLOW_DIR}/multi-account-and-logout.yml"
      "${MAESTRO_BIN}" test "${FLOW_DIR}/media-upload.yml"
    else
      echo "[android] Maestro CLI not installed; verifying custom scheme deep-link intent via adb..."
      adb shell am start -a android.intent.action.VIEW -d "community.blacksky://auth/handoff?code=sim-smoke-check" community.blacksky.app
    fi
    ;;
  *)
    echo "Usage: $0 <ios|android>" >&2
    exit 2
    ;;
esac
