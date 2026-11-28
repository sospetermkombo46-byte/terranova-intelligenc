@echo off
setlocal EnableDelayedExpansion
title TerraNova Intelligence v4.3.0 — 1-Click Windows EXE & Inno Setup 6 Builder

cd /d "%~dp0.."

:: Disable code-signing auto-discovery so electron-builder never fails with
:: Windows symlink privilege errors ("A required privilege is not held by the client")
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
set "WIN_CSC_LINK="
set "ELECTRON_BUILDER_ALLOW_UNRESOLVED_DEPENDENCIES=true"

echo ============================================================================
echo   TerraNova Intelligence (TM) v4.3.0 LTS — Windows Desktop EXE Builder
echo   Outputs:
echo     1. release-windows\TerraNova_Intelligence_4.3.0_Portable_x64.exe
echo     2. release-windows\TerraNova_Intelligence_4.3.0_Setup_x64.exe (Inno 6)
echo     3. release-windows\win-unpacked\TerraNova Intelligence.exe
echo   Zero Host · Works Online + Offline · Zero Python Required on Target PC
echo ============================================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js 20+ LTS is required on this PC to compile the .exe installer.
  echo         Install automatically in PowerShell: winget install OpenJS.NodeJS.LTS
  echo         Or download from: https://nodejs.org/
  echo         ^(Target PCs running the final .exe do NOT need Node.js or Python!^)
  pause
  exit /b 1
)

for /f "tokens=1 delims=v." %%V in ('node -v') do set "NODE_MAJOR=%%V"
echo [OK] Detected Node.js:
node -v
echo.

set "FORCE_REBUILD=0"
if /i "%~1"=="--rebuild" set "FORCE_REBUILD=1"

:: Step 1: Ensure build dependencies exist only when needed
if "%FORCE_REBUILD%"=="1" goto :do_frontend_build
if exist "dist\index.html" if exist "dist-desktop\server.cjs" (
  echo [1/4] Pre-built production GIS frontend ^(dist/^) and standalone engine
  echo       ^(dist-desktop\server.cjs^) detected! Reusing verified build.
  echo       ^(Run with --rebuild to recompile from source.^)
  goto :after_frontend_build
)

:do_frontend_build
echo [1/4] Installing workspace dependencies...
call npm install --include=dev --no-audit --no-fund
if errorlevel 1 (
  echo [ERROR] npm install failed. Check internet connection and retry.
  pause
  exit /b 1
)

echo.
echo [2/4] Building production GIS web interface ^(dist/^)...
call npm run build
if errorlevel 1 (
  echo [ERROR] Frontend build failed.
  pause
  exit /b 1
)

echo.
echo [2b/4] Bundling standalone zero-host local engine ^(dist-desktop/server.cjs^)...
call node desktop-windows/bundle-server.mjs
if errorlevel 1 (
  echo [ERROR] Standalone server bundle failed.
  pause
  exit /b 1
)

:after_frontend_build
echo.
echo [3/4] Installing pinned LTS Electron 35 + electron-builder 25...
if not exist "node_modules\electron\package.json" (
  call npm install --no-save --no-audit --no-fund electron@35 electron-builder@25
  if errorlevel 1 (
    echo [ERROR] Failed to install Electron / electron-builder.
    pause
    exit /b 1
  )
) else if not exist "node_modules\electron-builder\package.json" (
  call npm install --no-save --no-audit --no-fund electron-builder@25
  if errorlevel 1 (
    echo [ERROR] Failed to install electron-builder.
    pause
    exit /b 1
  )
)

echo.
echo [3b/4] Compiling Portable .exe and unpacked Windows x64 Desktop App...
call npx electron-builder --config desktop-windows/electron-package.json --win dir portable --x64 --publish never
if errorlevel 1 (
  echo [ERROR] Electron desktop packaging failed.
  echo         Tip: Ensure antivirus is not locking release-windows\ and retry.
  pause
  exit /b 1
)

echo.
echo [4/4] Compiling QGIS-Style Windows Installer ^(Setup_x64.exe^) with Inno Setup 6...
set "ISCC_EXE="
for %%P in (
  "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
  "%ProgramFiles%\Inno Setup 6\ISCC.exe"
  "%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe"
) do (
  if exist %%~P set "ISCC_EXE=%%~P"
)
if not defined ISCC_EXE (
  for /f "delims=" %%I in ('where ISCC.exe 2^>nul') do set "ISCC_EXE=%%I"
)

if not defined ISCC_EXE (
  where winget >nul 2>&1
  if not errorlevel 1 (
    echo       Inno Setup 6 not found. Installing automatically via winget...
    winget install --id JRSoftware.InnoSetup -e --accept-source-agreements --accept-package-agreements
    for %%P in (
      "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
      "%ProgramFiles%\Inno Setup 6\ISCC.exe"
      "%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe"
    ) do (
      if exist %%~P set "ISCC_EXE=%%~P"
    )
  )
)

if defined ISCC_EXE (
  echo       Found Inno Setup 6 compiler: "!ISCC_EXE!"
  "!ISCC_EXE!" "desktop-windows\TerraNova_Inno6_Installer.iss"
  if errorlevel 1 (
    echo [WARN] Inno Setup 6 compilation failed, but Portable .exe is ready!
  )
) else (
  echo [INFO] Inno Setup 6 was not detected. Portable .exe is already ready below!
  echo        To also create Setup_x64.exe, install Inno Setup 6 from https://jrsoftware.org/isdl.php
)

echo.
echo ============================================================================
echo   [SUCCESS] TerraNova Intelligence v4.3.0 Windows Desktop Build Complete!
echo ============================================================================
if exist "release-windows\TerraNova_Intelligence_4.3.0_Portable_x64.exe" (
  echo   Portable EXE : release-windows\TerraNova_Intelligence_4.3.0_Portable_x64.exe
)
if exist "release-windows\TerraNova_Intelligence_4.3.0_Setup_x64.exe" (
  echo   Installer EXE: release-windows\TerraNova_Intelligence_4.3.0_Setup_x64.exe
)
if exist "release-windows\win-unpacked\TerraNova Intelligence.exe" (
  echo   Unpacked App : release-windows\win-unpacked\TerraNova Intelligence.exe
)
echo.
echo   Double-click any .exe above to run locally on your PC ^(Online + Offline^).
echo ============================================================================
pause
