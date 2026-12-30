#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_HOME="${HOME}/.local/share/rewind-native"
BIN_DIR="${HOME}/.local/bin"
APPS_DIR="${HOME}/.local/share/applications"
ICON_DIR="${HOME}/.local/share/icons/hicolor/scalable/apps"
LOG_FILE="/tmp/rewind-native.log"

echo "=========================================="
echo "  Installing rewind v0.3.0 (Omarchy App)"
echo "=========================================="

# Detect Node.js via mise (Omarchy default) or system PATH
if command -v mise >/dev/null 2>&1; then
  NODE_BIN="$(mise which node 2>/dev/null || command -v node || true)"
  NPM_BIN="$(mise which npm 2>/dev/null || command -v npm || true)"
else
  NODE_BIN="$(command -v node || true)"
  NPM_BIN="$(command -v npm || true)"
fi

if [ -z "${NODE_BIN}" ] || [ -z "${NPM_BIN}" ]; then
  echo "Node.js not found. Installing Node 22 via mise..."
  if command -v mise >/dev/null 2>&1; then
    mise use -g node@22
    NODE_BIN="$(mise which node)"
    NPM_BIN="$(mise which npm)"
  else
    echo "Error: Install Node.js 18+ first (e.g. sudo pacman -S nodejs npm)."
    exit 1
  fi
fi

echo "Using Node: $NODE_BIN ($("$NODE_BIN" -v))"

echo "1/4 Copying rewind files to $APP_HOME..."
rm -rf "$APP_HOME"
mkdir -p "$APP_HOME" "$BIN_DIR" "$APPS_DIR" "$ICON_DIR"
cp -r "$SCRIPT_DIR/bin" "$SCRIPT_DIR/src" "$SCRIPT_DIR/ui" "$SCRIPT_DIR/skills" "$SCRIPT_DIR/desktop" "$SCRIPT_DIR/package.json" "$APP_HOME/"
chmod +x "$APP_HOME/bin/rewind.js"

echo "2/4 Installing native Electron runtime (first time only)..."
(cd "$APP_HOME/desktop" && "$NPM_BIN" install --no-audit --no-fund electron)

# Verify Electron binary exists
ELECTRON_BIN="$APP_HOME/desktop/node_modules/.bin/electron"
if [ ! -x "$ELECTRON_BIN" ]; then
  echo "Error: Electron binary was not installed properly."
  exit 1
fi

echo "3/4 Installing terracotta icon and launchers..."
cat > "$ICON_DIR/rewind.svg" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="16" fill="#D97757"/>
  <polygon points="31,18 14,32 31,46" fill="#FAF9F5"/>
  <polygon points="49,18 32,32 49,46" fill="#FAF9F5"/>
</svg>
SVG

# Native desktop launcher (Wayland/Hyprland safe, logs cleanly to /tmp/rewind-native.log)
cat > "$BIN_DIR/rewind-native" <<WRAP
#!/usr/bin/env bash
set -euo pipefail
export PATH="$(dirname "$NODE_BIN"):\${HOME}/.local/share/mise/shims:\${HOME}/.local/bin:\$PATH"
export ELECTRON_DISABLE_SANDBOX=1
export ELECTRON_OZONE_PLATFORM_HINT=auto
exec "$ELECTRON_BIN" "$APP_HOME/desktop/main.js" "\${1:-}"
WRAP
chmod +x "$BIN_DIR/rewind-native"

# CLI launcher
cat > "$BIN_DIR/rewind" <<WRAP
#!/usr/bin/env bash
exec "$NODE_BIN" "$APP_HOME/bin/rewind.js" "\$@"
WRAP
chmod +x "$BIN_DIR/rewind"

echo "4/4 Registering in Omarchy launcher (Super + Space -> rewind)..."
cat > "$APPS_DIR/rewind.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=rewind
GenericName=AI Code Time-Machine
Comment=Native local snapshot & rewind app for Claude Code, Codex, Cursor, and Gemini CLI
Exec=$BIN_DIR/rewind-native
Icon=rewind
Terminal=false
Categories=Development;Utility;
StartupWMClass=rewind
DESKTOP
chmod +x "$APPS_DIR/rewind.desktop"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true

echo ""
echo "Launching rewind native window..."
rm -f "$LOG_FILE"
nohup "$BIN_DIR/rewind-native" >"$LOG_FILE" 2>&1 &
PID=$!
sleep 2

if kill -0 "$PID" 2>/dev/null; then
  echo "=========================================="
  echo "  rewind is RUNNING! (PID $PID)"
  echo "  Open anytime: Super + Space -> rewind"
  echo "  CLI command:  rewind"
  echo "=========================================="
else
  echo ""
  echo "rewind exited early. Here is the exact log ($LOG_FILE):"
  echo "------------------------------------------"
  cat "$LOG_FILE" || true
  echo "------------------------------------------"
  echo "Paste this log back to me and I will fix it!"
  exit 1
fi
