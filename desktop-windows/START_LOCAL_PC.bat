@echo off
setlocal EnableDelayedExpansion
title TerraNova Intelligence v4.3.0 — Instant Local PC Mode (Online + Offline)

cd /d "%~dp0.."

echo ============================================================================
echo   TerraNova Intelligence (TM) v4.3.0 — Instant Local PC Workstation
echo   Zero Host · Works Online + Offline · Local Encrypted Vault on Your PC
echo ============================================================================

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js 20+ LTS is required for Instant PC Mode.
  echo         Install from https://nodejs.org/ or run the compiled .exe instead!
  pause
  exit /b 1
)

if not exist "dist\index.html" (
  if not exist "node_modules" (
    echo [1/3] Installing dependencies...
    call npm install --include=dev --no-audit --no-fund
    if errorlevel 1 pause & exit /b 1
  )
  echo [2/3] Building production GIS interface...
  call npm run build
  if errorlevel 1 pause & exit /b 1
)

if not exist "dist-desktop\server.cjs" (
  if not exist "node_modules" (
    echo [1/3] Installing dependencies...
    call npm install --include=dev --no-audit --no-fund
    if errorlevel 1 pause & exit /b 1
  )
  echo [3/3] Bundling standalone zero-host engine...
  call node desktop-windows/bundle-server.mjs
  if errorlevel 1 pause & exit /b 1
)

set "NODE_ENV=production"
set "GRMAS_HOST=127.0.0.1"
set "GRMAS_PORT=34510"
set "GRMAS_DATA_DIR=%LOCALAPPDATA%\TerraNova Intelligence\data"
set "GRMAS_DIST_DIR=%CD%\dist"
set "GRMAS_DESKTOP_MODE=1"

if not exist "%GRMAS_DATA_DIR%" mkdir "%GRMAS_DATA_DIR%" >nul 2>&1

echo.
echo Starting private local GIS engine on http://127.0.0.1:34510 ...
echo Data Vault: %GRMAS_DATA_DIR%
echo.

:: Launch local engine in a minimized background process so the browser opens ONLY after ready
start "TerraNova Local GIS Engine" /min cmd /c "node dist-desktop\server.cjs"

:: Wait cleanly until local engine responds (eliminates ERR_CONNECTION_REFUSED)
powershell -NoProfile -Command "$ok=$false; for($i=0;$i -lt 40;$i++){ try { $r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:34510/api/auth/status' -TimeoutSec 2; if($r.StatusCode -ge 200){ $ok=$true; break } } catch {}; Start-Sleep -Milliseconds 400 }; if(-not $ok){ Write-Host '[WARN] Engine is still starting; opening window now...' }"

:: Open in native frameless desktop app window via Edge or Chrome (no browser tabs/clutter)
set "APP_URL=http://127.0.0.1:34510"
set "EDGE_EXE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE_EXE%" set "EDGE_EXE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
set "CHROME_EXE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME_EXE%" set "CHROME_EXE=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"

if exist "%EDGE_EXE%" (
  start "" "%EDGE_EXE%" --app="%APP_URL%" --window-size=1440,900
) else if exist "%CHROME_EXE%" (
  start "" "%CHROME_EXE%" --app="%APP_URL%" --window-size=1440,900
) else (
  start "" "%APP_URL%"
)

echo [READY] TerraNova Intelligence is running locally at %APP_URL%
echo         Keep the minimized "TerraNova Local GIS Engine" window open while working.
timeout /t 4 >nul
