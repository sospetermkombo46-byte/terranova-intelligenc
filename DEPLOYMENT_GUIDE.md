# TerraNova Intelligence™ — Multi-Platform Deployment & Distribution Guide

TerraNova Intelligence™ is engineered to run anywhere — from a **100% offline, zero-host Windows PC desktop app (QGIS-style via Inno Setup 6)** to **Cloudflare Workers, Vercel, GitHub, Render, Railway, Fly.io, Docker, Google Cloud Run, and Netlify**.

---

## 1. Zero-Host Standalone Windows PC (QGIS-Style · Inno Setup 6)
- **Local PC Build**: Extract the repo on Windows 10/11 and double-click `desktop-windows\build_windows_inno6.bat` (requires Node.js 20+ and Inno Setup 6 on the build machine).
- **Cloud Build via GitHub (No Build Tools Needed on Your PC)**:
  1. Push this repository to GitHub.
  2. Open **Actions → Build Windows Desktop Installer (Inno Setup 6) → Run workflow** (or push a tag like `git tag v4.2.0 && git push --tags`).
  3. Download the compiled `TerraNova_Intelligence_4.2.0_Setup_x64.exe` and `TerraNova_Intelligence_4.2.0_Portable_x64.exe` directly from GitHub Actions Artifacts / Releases.
- **Universal Python Launcher**: Run `desktop-windows\START_LOCAL_PC.bat` or `python desktop-windows\grmas_desktop.py` (compatible with **Python 2.7 and Python 3.5–3.14+**; zero Python needed for the Inno Setup 6 `.exe`).

---

## 2. Cloudflare Workers (GitHub Auto-Deploy via Wrangler)
Pre-configured with `wrangler.jsonc`, `cloudflare/build-assets.mjs`, and `cloudflare/worker.ts`:
1. Push this repository to GitHub.
2. In the **Cloudflare Dashboard → Workers & Pages → Create → Import a repository**, select your GitHub repo.
3. Use these build/deploy settings:
   - **Build command:** `npm install && npm run build` *(optional — even if left empty, `wrangler.jsonc` automatically runs `node cloudflare/build-assets.mjs` to install dependencies and build `./dist` before uploading static assets)*
   - **Deploy command:** `npx wrangler deploy`
4. Optional Workers Secrets / Bindings (under **Worker Settings → Variables and Secrets**):
   - `SESSION_SECRET` — random 32+ character string for stateless edge session signing
   - `GEMINI_API_KEY` — optional key for AI Studio insights
   - `TERRANOVA_KV` — optional Cloudflare KV namespace binding for persistent edge JSON state
   - `BACKEND_ORIGIN` — optional URL of a persistent Render/Fly.io/Docker server if you want Cloudflare to proxy `/api/*` to it
5. Static assets from `./dist` are served globally by Cloudflare with SPA fallback, while `/api/*` routes execute at the edge via `cloudflare/worker.ts`.

---

## 3. Vercel (One-Click Web + Serverless API)
Pre-configured with `vercel.json` and `api/[...path].ts`:
1. Push this repository to GitHub / GitLab / Bitbucket.
2. Import the repository in [Vercel](https://vercel.com/new).
3. Add optional Environment Variables in Vercel Project Settings:
   - `GEMINI_API_KEY` (optional, for AI Insights & PPT Writer)
   - `SESSION_SECRET` (recommended random 32+ char string)
4. Click **Deploy**.
   - Static frontend serves from `dist/` via Vercel Edge CDN.
   - All `/api/*` endpoints run automatically on `api/[...path].ts` using `/tmp/terranova-data` writable storage.
   - *Tip:* Because Vercel serverless `/tmp` storage is ephemeral across cold starts, use the built-in **Encrypted Vault Backup (`.tnbackup`)** or deploy on a persistent-disk host (Render / Fly.io / Railway / Docker) for permanent cloud file storage.

---

## 4. GitHub (CI Verification, Auto Windows EXE Builder & GitHub Pages)
Included workflows under `.github/workflows/`:
- **`build-windows-inno6.yml`**: Compiles your Windows Inno Setup 6 `Setup.exe` and `Portable.exe` automatically on `windows-latest`.
- **`ci-and-deploy.yml`**: Runs TypeScript checks, Vite production build, standalone server bundling, and Python syntax checks on every push, plus manual GitHub Pages deployment (`Actions → CI Verify & GitHub Pages Deploy → Run workflow`).

---

## 5. Render (Persistent Cloud GIS Server — Recommended for Cloud Teams)
Pre-configured with `render.yaml` (includes a 5 GB persistent disk mounted at `/var/data/terranova`):
1. Push repository to GitHub.
2. In Render, click **New → Blueprint**, select your repo, and apply `render.yaml`.
3. Optionally set `GEMINI_API_KEY` in the Render dashboard.

---

## 6. Railway
Pre-configured with `railway.json`:
1. In Railway, click **New Project → Deploy from GitHub Repo**.
2. Optionally mount a Volume at `/app/data` and set `GRMAS_DATA_DIR=/app/data`, `SESSION_SECRET`, and `GEMINI_API_KEY`.

---

## 7. Fly.io
Pre-configured with `fly.toml`:
```bash
fly launch --no-deploy
fly volumes create terranova_data --region lhr --size 3
fly secrets set SESSION_SECRET="$(openssl rand -hex 32)" GEMINI_API_KEY="your_key"
fly deploy
```

---

## 8. Docker / Docker Compose / Google Cloud Run / VPS / Coolify
Pre-configured with multi-stage `Dockerfile` and `docker-compose.yml`:
```bash
# Local server or VPS with persistent GIS data volume:
docker compose up -d --build

# Or Google Cloud Run:
gcloud run deploy terranova-intelligence --source . --port 3000 --allow-unauthenticated
```

---

## 9. Netlify
Pre-configured with `netlify.toml` (auto-builds `dist/` with SPA fallback; uncomment the `/api/*` redirect rule in `netlify.toml` to connect a separate backend host).

---

## 10. macOS, Android & iOS Native Builders
- **macOS (`.dmg` / `.app`)**: Run `./desktop-macos/build_macos_app.sh` on macOS.
- **Android (`.apk`)**: Run `./mobile-capacitor/build_android_apk.sh`.
- **iOS (Xcode / `.ipa`)**: Run `./mobile-capacitor/build_ios_app.sh` on macOS.
