# TerraNova Intelligence™ — Environmental GIS & Risk Intelligence Workstation

**Founded by Sospeter Mkombo**

TerraNova Intelligence™ is a full-featured Environmental GIS, Cartography, EUDR Compliance, 3D Terrain Visualization, Change Detection, and Predictive Risk Intelligence platform designed for Tanzania's forests, watersheds, national parks, and protected landscapes.

It runs anywhere:
- **Zero-Host Standalone Windows PC App (QGIS-Style · Inno Setup 6)** — offline-first native desktop application with zero external host, zero Node.js/Python runtime required on installed PCs, and universal Python 2.7–3.14+ launcher compatibility
- **Cloudflare Workers** (`wrangler.jsonc` + `cloudflare/worker.ts` + auto-build static assets via `npx wrangler deploy`)
- **Vercel** (`vercel.json` + serverless `api/[...path].ts`)
- **GitHub** (CI verification, GitHub Pages, and **automatic cloud Windows Inno Setup 6 `.exe` builds** via GitHub Actions)
- **Render, Railway, Fly.io, Docker, Google Cloud Run & Netlify**
- **macOS (`.dmg`), Android (`.apk`) & iOS (`.ipa`)** builder kits + installable PWA

---

## Key Capabilities

- **National Intelligence & Interactive GIS Maps**: Multi-layer Leaflet cartographic workspace covering Tanzania regions, districts, river basins, and protected areas with custom map layouts, scale bars, north arrows, and high-resolution map exports (PNG, PDF, Atlas, Map Books, PowerPoint).
- **Spatial Lab**: Three.js 3D Terrain Explorer, vector Geoprocessing Toolbox (buffer, intersect, dissolve, clip, union, centroids), and EUDR Deforestation Compliance Engine.
- **Polygon Builder & Data Management**: Interactive polygon digitizing, Shapefile (`.zip`), GeoJSON, KML, GPX, and CSV import/export, official layer vault, and geotagged EXIF photo mapping.
- **Change Detection & Risk Assessment**: Multi-period land cover / forest loss comparison and configurable weighted risk scoring across Tanzania districts.
- **Field Operations & Offline Vault**: Waypoint tracking studio, visit route planner with elevation profiles, GPS validation, field inspection records, and AES-256-GCM encrypted local backups (`.tnbackup`).
- **Optional AI Insights & PPT Writer**: Server-side Gemini integration (optional — all core GIS, mapping, and vault capabilities run 100% offline with no API key required).

---

## Quick Start (Local Development)

**Prerequisites:** Node.js 20+

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

### Production Build & Bundled Server

```bash
npm run build:all
npm run start:bundled
```

---

## Standalone Windows PC Installer (QGIS-Style · Inno Setup 6 · Zero Host)

### Option A: Build Automatically on GitHub (No Local Tools Required)
1. Push this repository to GitHub.
2. Go to **Actions → Build Windows Desktop Installer (Inno Setup 6) → Run workflow** (or push a version tag such as `v4.2.0`).
3. Download **`TerraNova_Intelligence_4.2.0_Setup_x64.exe`** and **`TerraNova_Intelligence_4.2.0_Portable_x64.exe`** from the workflow artifacts or GitHub Releases.

### Option B: Build Locally on Windows 10/11
1. Install [Node.js 20+ LTS](https://nodejs.org/) and [Inno Setup 6](https://jrsoftware.org/isdl.php) (`winget install JRSoftware.InnoSetup`).
2. Double-click **`desktop-windows\build_windows_inno6.bat`**.
3. Run the generated **`release-windows\TerraNova_Intelligence_4.2.0_Setup_x64.exe`**.

Installed PCs need **no external host, no internet, no Node.js, and no Python**. Local data persists privately in `%LOCALAPPDATA%\TerraNova Intelligence\data`.

### Option C: Instant Local PC Launch (All Python Versions 2.7 – 3.14+)
Double-click **`desktop-windows\START_LOCAL_PC.bat`** or run:
```bash
python desktop-windows/grmas_desktop.py
```

---

## Cloud & Multi-Platform Deployment

| Platform | Configuration File | Persistence | Notes |
| --- | --- | --- | --- |
| **Cloudflare Workers** | `wrangler.jsonc`, `cloudflare/worker.ts` | Optional `TERRANOVA_KV` or `BACKEND_ORIGIN` | GitHub auto-deploy with `npx wrangler deploy` (auto-builds `./dist`) |
| **Vercel** | `vercel.json`, `api/[...path].ts` | Ephemeral `/tmp` (use `.tnbackup`) | Import GitHub repo directly in Vercel |
| **GitHub Actions / Pages** | `.github/workflows/` | Releases / Static Pages | Auto-compiles Windows Inno 6 `.exe` & runs CI |
| **Render** | `render.yaml` | 5 GB Persistent Disk (`/var/data/terranova`) | Deploy via Render Blueprint |
| **Railway** | `railway.json` | Mount Volume at `/app/data` | Set `GRMAS_DATA_DIR=/app/data` |
| **Fly.io** | `fly.toml` | Fly Volume (`/data`) | `fly launch` + `fly deploy` |
| **Docker / Cloud Run / VPS** | `Dockerfile`, `docker-compose.yml` | Volume `terranova_data:/app/data` | `docker compose up -d --build` |
| **Netlify** | `netlify.toml` | Static SPA (+ optional `/api/*` proxy) | Auto-builds `dist/` |
| **macOS / Android / iOS** | `desktop-macos/`, `mobile-capacitor/` | Local device storage | Native `.dmg`, `.apk`, `.ipa` build scripts |

See [`DEPLOYMENT_GUIDE.md`](./DEPLOYMENT_GUIDE.md) and [`desktop-windows/README_WINDOWS_BUILD.md`](./desktop-windows/README_WINDOWS_BUILD.md) for step-by-step instructions.

---

## Environment Variables (`.env.example`)

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | Listening port (defaults to `3000`; auto-injected by cloud hosts) |
| `GRMAS_DATA_DIR` | No | Directory for local GIS vault & shapefiles (defaults to `./data` or `/tmp/terranova-data` on Vercel) |
| `SESSION_SECRET` | Recommended in cloud | Random 32+ character secret for session signing |
| `GEMINI_API_KEY` | Optional | Enables AI Insights & PowerPoint Writer (not required for offline GIS) |
| `APP_URL` | Optional | Public URL of deployed app |

---

## License

Copyright © 2026 TerraNova Intelligence™ — Sospeter Mkombo. All rights reserved. See [`desktop-windows/LICENSE.txt`](./desktop-windows/LICENSE.txt).
