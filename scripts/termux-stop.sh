#!/data/data/com.termux/files/usr/bin/sh
# scripts/termux-stop.sh
#
# Stop the FreeLLMAPI server started by scripts/termux-start.sh and release the
# wake lock (termux-wake-unlock).
#
# Usage:
#   ./scripts/termux-stop.sh

set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$REPO_DIR"

PID_FILE="$REPO_DIR/freellmapi.pid"

if [ ! -f "$PID_FILE" ]; then
  echo "No PID file found ($PID_FILE). Is FreeLLMAPI running?"
  exit 0
fi

PID="$(cat "$PID_FILE")"

if kill -0 "$PID" 2>/dev/null; then
  kill "$PID" 2>/dev/null || true
  # Wait briefly for the process to exit.
  for i in 1 2 3 4 5; do
    if ! kill -0 "$PID" 2>/dev/null; then
      break
    fi
    sleep 1
  done
  if kill -0 "$PID" 2>/dev/null; then
    echo "FreeLLMAPI (PID $PID) did not exit — sending TERM."
    kill -TERM "$PID" 2>/dev/null || true
  fi
  echo "FreeLLMAPI stopped (PID $PID)."
else
  echo "FreeLLMAPI (PID $PID) is not running."
fi

rm -f "$PID_FILE"

# Release the wake lock so the CPU can sleep again.
if command -v termux-wake-unlock >/dev/null 2>&1; then
  termux-wake-unlock
fi

echo "Done."