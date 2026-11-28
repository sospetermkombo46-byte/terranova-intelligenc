/**
 * TerraNova Intelligence™ — Standalone Windows Desktop GIS Shell (v4.3.0 LTS)
 *
 * - Runs completely locally on your Windows PC with NO external host required.
 * - Hybrid Online + Offline architecture: works 100% offline with local encrypted vault
 *   (%LOCALAPPDATA%\TerraNova Intelligence\data) and seamlessly connects to live free
 *   basemaps, Open-Meteo climate, NASA EONET hazards, Firebase Cloud Sync, and Music Player
 *   whenever internet is available.
 * - Spawns the bundled local Express/GIS engine (resources/server/server.cjs) strictly on
 *   127.0.0.1 using Electron's embedded Node.js runtime (ELECTRON_RUN_AS_NODE=1), so the
 *   installed PC does NOT need Node.js or Python.
 * - Includes automatic engine watchdog recovery, rotating desktop logs, and native
 *   Firebase Google Sign-In popup support.
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const APP_VERSION = '4.3.0';
const LOCAL_HOST = '127.0.0.1';
const APP_DISPLAY_NAME = `TerraNova Intelligence™ v${APP_VERSION} — Desktop GIS Workstation`;
const FIREBASE_AUTH_HOSTS = new Set([
  'accounts.google.com',
  'apis.google.com',
  'positive-renderer-5bpf3.firebaseapp.com',
  'positive-renderer-5bpf3.web.app',
]);

let mainWindow = null;
let splashWindow = null;
let serverProcess = null;
let activePort = 34510;
let pendingSpatialFile = null;
let engineRestartCount = 0;
let activeRuntimeConfig = null;

// Enforce single desktop instance immediately (prevent port race on double-click)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

function getAppBaseDir() {
  const base =
    process.platform === 'win32' && process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'TerraNova Intelligence')
      : app.getPath('userData');
  fs.mkdirSync(base, { recursive: true });
  return base;
}

function getLocalDataDir() {
  const dataDir = path.join(getAppBaseDir(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  return dataDir;
}

function getLogsDir() {
  const logsDir = path.join(getAppBaseDir(), 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  return logsDir;
}

function appendDesktopLog(level, message) {
  try {
    const logFile = path.join(getLogsDir(), 'desktop.log');
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2 * 1024 * 1024) {
      fs.renameSync(logFile, path.join(getLogsDir(), 'desktop.prev.log'));
    }
    const line = `[${new Date().toISOString()}] [${level}] ${String(message).trim()}\n`;
    fs.appendFileSync(logFile, line, 'utf8');
  } catch {
    // ignore log write failures
  }
}

process.on('uncaughtException', (err) => {
  appendDesktopLog('FATAL', err instanceof Error ? err.stack || err.message : String(err));
});

process.on('unhandledRejection', (reason) => {
  appendDesktopLog('WARN', reason instanceof Error ? reason.stack || reason.message : String(reason));
});

function getProjectsDir() {
  const docs = app.getPath('documents');
  const projectsDir = path.join(docs, 'TerraNova GIS Projects');
  fs.mkdirSync(projectsDir, { recursive: true });
  return projectsDir;
}

function getWindowStatePath() {
  return path.join(getAppBaseDir(), 'window-state.json');
}

function loadWindowState() {
  try {
    const raw = fs.readFileSync(getWindowStatePath(), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      width: Math.max(1024, Number(parsed.width) || 1440),
      height: Math.max(700, Number(parsed.height) || 900),
      isMaximized: Boolean(parsed.isMaximized),
    };
  } catch {
    return { width: 1440, height: 900, isMaximized: true };
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.getBounds();
    const state = {
      width: bounds.width,
      height: bounds.height,
      isMaximized: win.isMaximized(),
    };
    fs.writeFileSync(getWindowStatePath(), JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // ignore state write errors
  }
}

function resolveRuntimePaths() {
  const packagedServer = path.join(process.resourcesPath, 'server', 'server.cjs');
  const packagedDist = path.join(process.resourcesPath, 'dist');
  const devRoot = path.resolve(__dirname, '..');
  const devServer = path.join(devRoot, 'dist-desktop', 'server.cjs');
  const devDist = path.join(devRoot, 'dist');

  const serverBundle = fs.existsSync(packagedServer) ? packagedServer : devServer;
  const distDir = fs.existsSync(packagedDist) ? packagedDist : devDist;
  const iconPath = fs.existsSync(path.join(__dirname, 'terranova.ico'))
    ? path.join(__dirname, 'terranova.ico')
    : path.join(devRoot, 'public', 'pwa-512x512.png');

  return { serverBundle, distDir, iconPath };
}

function findFreePort(preferred = 34510) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on('error', reject);
      fallback.listen(0, LOCAL_HOST, () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : preferred + 1;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferred, LOCAL_HOST, () => {
      server.close(() => resolve(preferred));
    });
  });
}

function waitForLocalServer(port, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const probe = () => {
      if (Date.now() > deadline) {
        reject(new Error('Local TerraNova GIS engine did not respond in time on 127.0.0.1.'));
        return;
      }
      const req = http.get(`http://${LOCAL_HOST}:${port}/api/auth/status`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) {
          resolve();
        } else {
          setTimeout(probe, 200);
        }
      });
      req.on('error', () => setTimeout(probe, 200));
      req.setTimeout(1500, () => {
        req.destroy();
        setTimeout(probe, 200);
      });
    };
    probe();
  });
}

function extractSpatialFileFromArgv(argv) {
  const allowedExt = /\.(geojson|json|kml|gpx|csv|zip|tnbackup)$/i;
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith('-')) continue;
    if (allowedExt.test(arg) && fs.existsSync(arg)) {
      return path.resolve(arg);
    }
  }
  return null;
}

function dispatchSpatialFile(filePath) {
  if (!filePath || !mainWindow || mainWindow.isDestroyed()) return;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size > 25 * 1024 * 1024) return;
    const contentBase64 = fs.readFileSync(filePath).toString('base64');
    mainWindow.webContents.send('terranova:open-spatial-file', {
      path: filePath,
      name: path.basename(filePath),
      size: stat.size,
      contentBase64,
    });
  } catch {
    // ignore unreadable file
  }
}

function sendMenuAction(action, payload = {}) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('terranova:menu-action', { action, ...payload });
  }
}

function isAllowedAuthPopupUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return FIREBASE_AUTH_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function buildDesktopMenu(dataDir, projectsDir) {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Import GIS Dataset (Shapefile / GeoJSON / KML / GPX / CSV)',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenuAction('navigate-module', { workspace: 'projects', module: 'data-import' }),
        },
        {
          label: 'Encrypted Local Vault Backup & Sync',
          accelerator: 'CmdOrCtrl+Shift+B',
          click: () => sendMenuAction('open-backup-modal'),
        },
        { type: 'separator' },
        {
          label: 'Open Local GIS Data Vault Folder',
          accelerator: 'CmdOrCtrl+Shift+D',
          click: () => void shell.openPath(dataDir),
        },
        {
          label: 'Open TerraNova GIS Projects Folder',
          click: () => void shell.openPath(projectsDir),
        },
        {
          label: 'Open Desktop Diagnostic Logs Folder',
          click: () => void shell.openPath(getLogsDir()),
        },
        { type: 'separator' },
        {
          label: 'Exit TerraNova Intelligence',
          role: 'quit',
        },
      ],
    },
    {
      label: 'Workspace',
      submenu: [
        {
          label: 'National Intelligence Dashboard',
          accelerator: 'Alt+1',
          click: () => sendMenuAction('navigate-module', { workspace: 'national', module: 'national-intelligence' }),
        },
        {
          label: 'Interactive GIS Maps Canvas',
          accelerator: 'Alt+2',
          click: () => sendMenuAction('navigate-module', { workspace: 'national', module: 'gis-maps' }),
        },
        {
          label: 'Spatial Lab (3D Terrain · Geoprocessing · EUDR)',
          accelerator: 'Alt+3',
          click: () => sendMenuAction('navigate-module', { workspace: 'national', module: 'spatial-lab' }),
        },
        {
          label: 'Polygon Boundary Builder',
          accelerator: 'Alt+4',
          click: () => sendMenuAction('navigate-module', { workspace: 'projects', module: 'polygon-boundary' }),
        },
        {
          label: 'Change Detection Engine',
          accelerator: 'Alt+5',
          click: () => sendMenuAction('navigate-module', { workspace: 'national', module: 'change-detection' }),
        },
        {
          label: 'Tanzania Areas of Interest',
          accelerator: 'Alt+6',
          click: () => sendMenuAction('navigate-module', { workspace: 'national', module: 'areas-of-interest' }),
        },
        {
          label: 'Environmental Monitoring',
          accelerator: 'Alt+7',
          click: () => sendMenuAction('navigate-module', { workspace: 'national', module: 'environmental-monitoring' }),
        },
        {
          label: 'Risk Assessment Engine',
          accelerator: 'Alt+8',
          click: () => sendMenuAction('navigate-module', { workspace: 'national', module: 'risk-assessment' }),
        },
      ],
    },
    {
      label: 'GIS & Field',
      submenu: [
        {
          label: 'Dataset Manager & Official Shapefiles',
          click: () => sendMenuAction('navigate-module', { workspace: 'projects', module: 'dataset-manager' }),
        },
        {
          label: 'Project Assessment',
          click: () => sendMenuAction('navigate-module', { workspace: 'projects', module: 'project-assessment' }),
        },
        {
          label: 'Reports, Atlas & Cartographic Exports',
          click: () => sendMenuAction('navigate-module', { workspace: 'projects', module: 'reports-exports' }),
        },
        { type: 'separator' },
        {
          label: 'Field Operations & Route Planner',
          click: () => sendMenuAction('navigate-module', { workspace: 'field', module: 'field-operations' }),
        },
        {
          label: 'GPS Validation',
          click: () => sendMenuAction('navigate-module', { workspace: 'field', module: 'gps-validation' }),
        },
        {
          label: 'Waypoints Studio',
          click: () => sendMenuAction('navigate-module', { workspace: 'field', module: 'waypoints' }),
        },
        {
          label: 'System Health & Local Storage',
          click: () => sendMenuAction('navigate-module', { workspace: 'field', module: 'system-health' }),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Toggle Dark / Light Cartographic Theme',
          accelerator: 'Alt+T',
          click: () => sendMenuAction('toggle-dark-mode'),
        },
        {
          label: 'Toggle Offline / Online Mode',
          accelerator: 'Alt+O',
          click: () => sendMenuAction('toggle-offline-mode'),
        },
        { type: 'separator' },
        { role: 'reload', label: 'Reload Workstation' },
        { role: 'zoomIn', label: 'Zoom Interface In' },
        { role: 'zoomOut', label: 'Zoom Interface Out' },
        { role: 'resetZoom', label: 'Reset Interface Zoom' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Full Screen Workstation' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Local PC Engine & Hybrid Online/Offline Info',
          click: () => {
            void dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'TerraNova Intelligence™ — Standalone Local PC Engine',
              message: `Hybrid Online + Offline Desktop GIS (v${APP_VERSION} LTS)`,
              detail: [
                `Local Engine Endpoint: http://${LOCAL_HOST}:${activePort} (Private Loopback Only)`,
                `Local Encrypted Data Vault: ${dataDir}`,
                `GIS Projects Directory: ${projectsDir}`,
                `Desktop Diagnostic Logs: ${getLogsDir()}`,
                '',
                'Runs 100% locally with zero external server required. Works offline with cached maps & encrypted vault, and automatically connects to live free basemaps, Open-Meteo climate, NASA EONET hazards, Firebase Cloud Sync, and Music Player when internet is available.',
              ].join('\n'),
              buttons: ['OK', 'Open Data Folder', 'Open Logs'],
            }).then((res) => {
              if (res.response === 1) {
                void shell.openPath(dataDir);
              } else if (res.response === 2) {
                void shell.openPath(getLogsDir());
              }
            });
          },
        },
        {
          label: 'About TerraNova Intelligence™',
          click: () => {
            void dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'About TerraNova Intelligence™',
              message: `TerraNova Intelligence™ Desktop GIS v${APP_VERSION} LTS (x64)`,
              detail:
                'Founded by Sospeter Mkombo\nEnvironmental GIS, Cartography, EUDR Compliance, 3D Terrain, Predictive Risk Intelligence, Firebase Cloud Sync & Independent Music Player.\nPackaged with Electron LTS & Inno Setup 6 for private offline + online Windows PC operation.',
            });
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createSplashWindow(iconPath) {
  splashWindow = new BrowserWindow({
    width: 520,
    height: 310,
    frame: false,
    transparent: false,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: '#072620',
    icon: iconPath,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
}

async function startEmbeddedLocalEngine(serverBundle, distDir, dataDir) {
  if (!fs.existsSync(serverBundle)) {
    throw new Error(
      `Standalone server bundle not found at:\n${serverBundle}\n\nPlease run 2_CLICK_BUILD_WINDOWS_EXE.bat to compile the desktop bundle.`
    );
  }
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(
      `Production web bundle not found at:\n${distDir}\n\nPlease run npm run build before starting the desktop shell.`
    );
  }

  activeRuntimeConfig = { serverBundle, distDir, dataDir };
  activePort = await findFreePort(34510);
  appendDesktopLog('INFO', `Starting embedded local GIS engine on http://${LOCAL_HOST}:${activePort}`);

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    GRMAS_HOST: LOCAL_HOST,
    GRMAS_PORT: String(activePort),
    GRMAS_DATA_DIR: dataDir,
    GRMAS_DIST_DIR: distDir,
    GRMAS_DESKTOP_MODE: '1',
  };

  let stderrLog = '';
  serverProcess = spawn(process.execPath, [serverBundle], {
    cwd: path.dirname(distDir),
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  serverProcess.stdout?.on('data', (chunk) => {
    appendDesktopLog('ENGINE', chunk.toString());
  });

  serverProcess.stderr?.on('data', (chunk) => {
    const text = chunk.toString();
    stderrLog = (stderrLog + text).slice(-4000);
    appendDesktopLog('ENGINE-ERR', text);
  });

  serverProcess.on('exit', (code) => {
    if (code && code !== 0 && !app.isQuitting) {
      appendDesktopLog('ERROR', `Embedded engine exited unexpectedly with code ${code}: ${stderrLog}`);
      if (engineRestartCount < 3 && activeRuntimeConfig && mainWindow && !mainWindow.isDestroyed()) {
        engineRestartCount += 1;
        appendDesktopLog('INFO', `Watchdog restarting embedded engine (attempt ${engineRestartCount}/3)...`);
        setTimeout(() => {
          void startEmbeddedLocalEngine(
            activeRuntimeConfig.serverBundle,
            activeRuntimeConfig.distDir,
            activeRuntimeConfig.dataDir
          )
            .then(() => {
              if (mainWindow && !mainWindow.isDestroyed()) {
                void mainWindow.loadURL(`http://${LOCAL_HOST}:${activePort}`);
              }
            })
            .catch((e) => {
              appendDesktopLog('ERROR', `Watchdog restart failed: ${e instanceof Error ? e.message : String(e)}`);
            });
        }, 1200);
      }
    }
  });

  await waitForLocalServer(activePort, 25000);
  engineRestartCount = 0;
  appendDesktopLog('INFO', `Embedded GIS engine ready on http://${LOCAL_HOST}:${activePort}`);
}

function stopEmbeddedLocalEngine() {
  if (serverProcess && !serverProcess.killed) {
    try {
      serverProcess.kill('SIGTERM');
    } catch {
      try {
        serverProcess.kill();
      } catch {
        // ignore
      }
    }
    serverProcess = null;
  }
}

async function createMainWorkstation(dataDir, projectsDir, iconPath) {
  const saved = loadWindowState();
  mainWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: APP_DISPLAY_NAME,
    backgroundColor: '#072620',
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
  });

  buildDesktopMenu(dataDir, projectsDir);

  // Allow localhost + Firebase Google Sign-In popups cleanly; route other external links to default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`http://${LOCAL_HOST}:${activePort}`)) {
      return { action: 'allow' };
    }
    if (isAllowedAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 660,
          autoHideMenuBar: true,
          parent: mainWindow,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
          },
        },
      };
    }
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', () => saveWindowState(mainWindow));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://${LOCAL_HOST}:${activePort}`);

  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
    splashWindow = null;
  }

  if (saved.isMaximized) {
    mainWindow.maximize();
  }
  mainWindow.show();
  mainWindow.focus();

  if (pendingSpatialFile) {
    const fileToOpen = pendingSpatialFile;
    pendingSpatialFile = null;
    setTimeout(() => dispatchSpatialFile(fileToOpen), 1200);
  }
}

app.on('second-instance', (_event, argv) => {
  const filePath = extractSpatialFileFromArgv(argv);
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    if (filePath) dispatchSpatialFile(filePath);
  }
});

app.whenReady().then(async () => {
  app.setAppUserModelId('com.terranova.intelligence.desktop');
  const dataDir = getLocalDataDir();
  const projectsDir = getProjectsDir();
  const { serverBundle, distDir, iconPath } = resolveRuntimePaths();
  pendingSpatialFile = extractSpatialFileFromArgv(process.argv);

  ipcMain.handle('terranova:get-desktop-info', () => ({
    isDesktop: true,
    version: APP_VERSION,
    host: LOCAL_HOST,
    port: activePort,
    dataDir,
    projectsDir,
  }));
  ipcMain.handle('terranova:open-data-folder', () => shell.openPath(dataDir));
  ipcMain.handle('terranova:open-projects-folder', () => shell.openPath(projectsDir));

  createSplashWindow(iconPath);

  try {
    await startEmbeddedLocalEngine(serverBundle, distDir, dataDir);
    await createMainWorkstation(dataDir, projectsDir, iconPath);
  } catch (err) {
    appendDesktopLog('FATAL', err instanceof Error ? err.stack || err.message : String(err));
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    dialog.showErrorBox(
      'TerraNova Intelligence™ Startup Error',
      `${err instanceof Error ? err.message : String(err)}\n\nDiagnostic log: ${path.join(getLogsDir(), 'desktop.log')}`
    );
    stopEmbeddedLocalEngine();
    app.quit();
  }
});

app.on('before-quit', () => {
  app.isQuitting = true;
  stopEmbeddedLocalEngine();
});

app.on('window-all-closed', () => {
  stopEmbeddedLocalEngine();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
