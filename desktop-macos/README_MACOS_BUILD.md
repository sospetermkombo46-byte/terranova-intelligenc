# TerraNova Intelligence™ — macOS Standalone Desktop App Guide

Build a self-contained, zero-host macOS desktop GIS application (`.app` & `.dmg` for Apple Silicon M1–M4 and Intel Macs).

## Prerequisites on macOS
- **Node.js 20+ LTS** (`brew install node` or https://nodejs.org/)

## Build `.app` & `.dmg`
```bash
chmod +x desktop-macos/build_macos_app.sh
./desktop-macos/build_macos_app.sh
```

Collect your compiled macOS installers from `release-macos/`.

## Local Data Storage
- Encrypted GIS database & shapefiles are stored locally at `~/Library/Application Support/TerraNova Intelligence/data`.
- Runs strictly on private loopback `127.0.0.1` with zero external host required.
