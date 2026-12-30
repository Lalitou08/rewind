#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$SCRIPT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18+ is required. Install it from https://nodejs.org"
  read -r -p "Press Enter to close..."
  exit 1
fi

echo "Starting rewind local app..."
node "$SCRIPT_DIR/bin/rewind.js" app
