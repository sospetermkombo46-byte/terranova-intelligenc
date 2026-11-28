# TerraNova Intelligence™ — Standalone Windows PC GIS (Inno Setup 6 Guide)

Run **TerraNova Intelligence™** directly on your Windows 10/11 PC **like QGIS Desktop — with ZERO external host, ZERO cloud dependency, and 100% compatibility with all Python versions (including PCs with no Python installed)**.

---

## Option 1 (Recommended): Build Your QGIS-Style Windows Installer (`Setup.exe`) with Inno Setup 6

### Prerequisites on the Build PC (One-Time Only)
1. **Node.js 20+ LTS** — https://nodejs.org/
2. **Inno Setup 6** — https://jrsoftware.org/isdl.php (or run `winget install JRSoftware.InnoSetup`)

> **Important:** Once compiled, the resulting `TerraNova_Intelligence_4.2.0_Setup_x64.exe` installer is **100% self-contained**. Any Windows 10/11 PC you install it on needs **NO web host, NO internet, NO Node.js, and NO specific Python version**!

### One-Click Build Steps
1. Extract this ZIP folder to your Windows PC (e.g., `C:\TerraNova-Build\`).
2. Double-click **`desktop-windows\build_windows_inno6.bat`**.
3. The script automatically:
   - Builds the production GIS frontend (`dist/`)
   - Compiles the self-contained local backend (`dist-desktop/server.cjs`)
   - Packages the native desktop shell (`release-windows\win-unpacked\TerraNova Intelligence.exe`)
   - Compiles **`desktop-windows\TerraNova_Inno6_Installer.iss`** with **Inno Setup 6 (`ISCC.exe`)**
4. Collect your QGIS-style Windows installer from:
   ```
   release-windows\TerraNova_Intelligence_4.2.0_Setup_x64.exe
   ```
5. Double-click `TerraNova_Intelligence_4.2.0_Setup_x64.exe` to install TerraNova Intelligence™ with:
   - Modern Windows installation wizard (Per-User or All Users in `C:\Program Files\TerraNova Intelligence`)
   - Desktop icon & Start Menu group
   - Spatial file associations (`.geojson`, `.kml`, `.gpx`, `.tnbackup`)
   - Native QGIS-style desktop menu bar (**File**, **Workspace**, **GIS & Field**, **View**, **Help**)
   - Startup desktop splash screen & automatic local data preservation on uninstall/upgrade

---

## Option 2: Instant Local PC Launch (Zero Host, Any Python Version)
If you want to launch directly from the extracted folder without compiling an installer first:
- Double-click **`desktop-windows\START_LOCAL_PC.bat`**, OR
- Run **`python desktop-windows\grmas_desktop.py`** (tested compatible with **Python 2.7 and Python 3.5 through 3.14+** with zero `pip` packages required).

---

## Local Storage & Security Architecture (Zero Host)
- **Private Loopback Engine**: Binds strictly to `127.0.0.1` on a local port — completely unreachable over Wi-Fi/LAN or the public internet.
- **Local Encrypted Data Vault**: `%LOCALAPPDATA%\TerraNova Intelligence\data`
- **GIS Projects Directory**: `Documents\TerraNova GIS Projects`
- **Optional Local AI Key**: All GIS, mapping, polygon building, EUDR, 3D terrain, change detection, and PDF/PNG/PPTX exports run 100% offline. If you ever want optional Gemini AI Insights locally, place a `.env` file containing `GEMINI_API_KEY=your_key` inside `%LOCALAPPDATA%\TerraNova Intelligence\data\.env`.
