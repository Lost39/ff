#!/data/data/com.termux/files/usr/bin/sh
# scripts/termux-start.sh
#
# Start FreeLLMAPI headless on an Android phone inside Termux, as a localhost-only
# gateway for an on-device AI app.
#
#   - Acquires a wake lock (termux-wake-lock) so the CPU stays awake while the
#     screen is off (requires the Termux:API add-on: pkg install termux-api).
#   - Starts the server in the background with HEADLESS=true and BIND_HOST=127.0.0.1.
#   - Writes a PID file (freellmapi.pid) so scripts/termux-stop.sh can stop it.
#   - Appends logs to freellmapi.log.
#
# Requirements:
#   pkg install -y nodejs-lts termux-api
#   cd freellmapi && npm install --no-audit --no-fund
#
# Usage:
#   ./scripts/termux-start.sh   # start headless on http://127.0.0.1:3001
#   ./scripts/termux-stop.sh    # stop it and release the wake lock

set -eu

# Resolve the repo root from this script's location so it works from any CWD.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$REPO_DIR"

PID_FILE="$REPO_DIR/freellmapi.pid"
LOG_FILE="$REPO_DIR/freellmapi.log"

# Default bind is localhost-only; override with BIND_HOST if you really need LAN.
export BIND_HOST="${BIND_HOST:-127.0.0.1}"
export PORT="${PORT:-3001}"
# No dashboard/UI: starts faster, uses less RAM/battery on a phone.
export HEADLESS="${HEADLESS:-true}"
# Keep the freellmapi.co catalog sync OFF — the bundled local catalog is used.
export CATALOG_SYNC_ENABLED="${CATALOG_SYNC_ENABLED:-0}"
# Use the headless config JSON if present (created per docs/ANDROID.md).
export FREEAPI_CONFIG_PATH="${FREEAPI_CONFIG_PATH:-$HOME/.config/freellmapi/config.json}"

# Don't start a second instance if one is already running.
if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "FreeLLMAPI is already running (PID $(cat "$PID_FILE")). Use scripts/termux-stop.sh first."
  exit 0
fi

# Acquire the wake lock so Android does not suspend Termux when the screen turns off.
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock
else
  echo "[warn] termux-wake-lock not found (install pkg termux-api). The phone may suspend the server when the screen is off."
fi

# Ensure the server is built (dist/). On Termux this is a one-time cost at first start.
if [ ! -d "$REPO_DIR/server/dist" ]; then
  echo "Building server (first start)..."
  npm run build -w server > "$LOG_FILE" 2>&1
fi

# Start the server in the background, logging to freellmapi.log.
nohup npm run start -w server >> "$LOG_FILE" 2>&1 &
echo $! > "$PID_FILE"

echo "FreeLLMAPI started headless (PID $(cat "$PID_FILE"))."
echo "  API:  http://$BIND_HOST:$PORT/v1"
echo "  Health: http://$BIND_HOST:$PORT/health  (no auth, localhost only)"
echo "  Logs: $LOG_FILE"
echo "  Stop: ./scripts/termux-stop.sh"