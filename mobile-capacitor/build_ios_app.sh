#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==================================================================="
echo "  TerraNova Intelligence (TM) — iOS Xcode Project Builder (Capacitor)"
echo "==================================================================="

npm install
npm run build
npm install --no-save @capacitor/core @capacitor/cli @capacitor/ios

cp -f mobile-capacitor/capacitor.config.json capacitor.config.json
if [ ! -d "ios" ]; then
  npx cap add ios
fi
npx cap sync ios

echo ""
echo "[DONE] iOS Xcode workspace synced in ./ios"
echo "Run 'npx cap open ios' on macOS to sign and archive your .ipa."
