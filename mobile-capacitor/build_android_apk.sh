#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==================================================================="
echo "  TerraNova Intelligence (TM) — Android APK Builder (Capacitor)"
echo "==================================================================="

npm install
npm run build
npm install --no-save @capacitor/core @capacitor/cli @capacitor/android

cp -f mobile-capacitor/capacitor.config.json capacitor.config.json
if [ ! -d "android" ]; then
  npx cap add android
fi
npx cap sync android

echo ""
echo "[DONE] Android project synced in ./android"
echo "Open in Android Studio ('npx cap open android') or run 'cd android && ./gradlew assembleDebug'."
