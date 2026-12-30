#!/usr/bin/env bash
set -euo pipefail
rm -rf "${HOME}/.local/share/rewind-native"
rm -f "${HOME}/.local/bin/rewind-native" "${HOME}/.local/bin/rewind"
rm -f "${HOME}/.local/share/applications/rewind.desktop"
rm -f "${HOME}/.local/share/icons/hicolor/scalable/apps/rewind.svg"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "${HOME}/.local/share/applications" >/dev/null 2>&1 || true
echo "rewind uninstalled cleanly."
