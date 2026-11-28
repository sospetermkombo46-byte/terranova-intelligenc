#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==================================================================="
echo "  TerraNova Intelligence (TM) — macOS Standalone Desktop App Builder"
echo "  Zero-Host Local GIS (.app & .dmg for Apple Silicon & Intel)"
echo "==================================================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js 20+ is required. Install via https://nodejs.org/ or 'brew install node'."
  exit 1
fi

echo "[1/4] Installing dependencies..."
npm install

echo "[2/4] Building production GIS frontend..."
npm run build

echo "[3/4] Bundling standalone zero-host local engine (dist-desktop/server.cjs)..."
node desktop-windows/bundle-server.mjs

echo "[4/4] Packaging macOS .app & .dmg..."
npm install --no-save electron electron-builder
npx electron-builder --config desktop-macos/electron-package-macos.json --mac dmg zip

echo ""
echo "[DONE] macOS installers generated in: release-macos/"
