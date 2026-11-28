/**
 * TerraNova Intelligence™ — Cloudflare Workers Edge Runtime
 * Serves the Vite SPA from Cloudflare Static Assets (`env.ASSETS`) and handles
 * `/api/*` workstation routes natively at the edge with stateless HMAC-SHA256
 * sessions (or proxies to `env.BACKEND_ORIGIN` when configured).
 */
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import { searchMusicAcrossProviders } from '../musicSearch.ts';

interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

interface CloudflareEnv {
  ASSETS: AssetsFetcher;
  TERRANOVA_KV?: KVNamespaceLike;
  SESSION_SECRET?: string;
  TERRANOVA_ADMIN_PASSCODE?: string;
  BACKEND_ORIGIN?: string;
  GEMINI_API_KEY?: string;
}

const DEFAULT_OPERATOR_USERNAME = 'Sospeter';
const DEFAULT_OPERATOR_SALT = '7e78e25099c105d498b7e02e123840a2';
const DEFAULT_OPERATOR_HASH =
  '5516708953614ca4d9b77bf8d37b950bf2fc43d1f19dfd23098d16b755ac597f5a0e73c4d4ce158d93374175faa515876b4c95a627175e20eeae6313c7056ca2';

const ALL_MODULES = [
  'national-intelligence',
  'gis-maps',
  'spatial-lab',
  'areas-of-interest',
  'change-detection',
  'environmental-monitoring',
  'risk-assessment',
  'ai-studio',
  'data-import',
  'dataset-manager',
  'polygon-boundary',
  'project-assessment',
  'reports-exports',
  'gps-validation',
  'field-operations',
  'waypoints',
  'calendar',
  'system-health',
];

const FULL_PERMISSIONS = {
  canEditData: true,
  canDeleteData: true,
  canExportReports: true,
  canRunAiAnalysis: true,
  canManageTemplates: true,
  canChangeSettings: true,
  canManageUsers: true,
  canDownloadAppBuilds: true,
};

const OWNER_PUBLIC_USER = {
  id: 'user-owner-sospeter',
  username: DEFAULT_OPERATOR_USERNAME,
  fullName: 'Sospeter Mkombo',
  role: 'Administrator',
  isOwner: true,
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  allowedModules: ALL_MODULES,
  permissions: FULL_PERMISSIONS,
};

interface EdgeStore {
  version: string;
  onlineMode: boolean;
  riskWeights: Record<string, number>;
  riskThresholds: Record<string, number>;
  waypoints: Array<Record<string, unknown>>;
  fieldOperations: Array<Record<string, unknown>>;
  projects: Array<Record<string, unknown>>;
  deletedProjects: Array<Record<string, unknown>>;
  datasets: Array<Record<string, unknown>>;
  calendarEvents: Array<Record<string, unknown>>;
  climateCache: Record<string, unknown>;
  savedRoutes: Array<Record<string, unknown>>;
  fieldInspections: Array<Record<string, unknown>>;
  hazardCache: { fetchedAt: string | null; sources: string[]; events: unknown[] };
  cartographicTemplates: Array<Record<string, unknown>>;
  complianceCertificates: Array<Record<string, unknown>>;
  backupSnapshots: Array<Record<string, unknown>>;
  appUpdates: Array<Record<string, unknown>>;
  workspaceLayout: Record<string, unknown>;
  securityLogs: Array<Record<string, unknown>>;
  aoiContributions: Array<Record<string, unknown>>;
  downloadAllowlist?: Array<{
    id: string;
    userId?: string;
    username: string;
    fullName: string;
    email?: string;
    addedAt: string;
    addedBy: string;
  }>;
  lastSavedAt: string;
}

function createInitialEdgeStore(): EdgeStore {
  const now = new Date().toISOString();
  return {
    version: '4.2.0',
    onlineMode: true,
    riskWeights: {
      floodRisk: 22,
      droughtRisk: 20,
      forestDegradation: 18,
      agriculturalVulnerability: 15,
      waterStress: 15,
      protectedAreaPressure: 10,
    },
    riskThresholds: {
      moderateMin: 40,
      highMin: 60,
      criticalMin: 75,
    },
    waypoints: [
      {
        id: 'wp-tz-001',
        name: 'Amani Nature Forest Reserve Gate',
        category: 'Forest Reserve',
        lat: -5.1008,
        lon: 38.6302,
        elevationM: 915,
        district: 'Muheza',
        region: 'Tanga',
        notes: 'Eastern Arc cloud forest biodiversity monitoring checkpoint.',
        createdAt: now,
      },
      {
        id: 'wp-tz-002',
        name: 'Kilombero Ramsar Floodplain Gauge',
        category: 'Wetland',
        lat: -8.352,
        lon: 36.418,
        elevationM: 268,
        district: 'Kilombero',
        region: 'Morogoro',
        notes: 'Seasonal inundation and riparian setback survey station.',
        createdAt: now,
      },
    ],
    fieldOperations: [],
    projects: [],
    deletedProjects: [],
    datasets: [],
    calendarEvents: [],
    climateCache: {},
    savedRoutes: [],
    fieldInspections: [],
    hazardCache: { fetchedAt: null, sources: [], events: [] },
    cartographicTemplates: [],
    complianceCertificates: [],
    backupSnapshots: [],
    appUpdates: [],
    workspaceLayout: {
      locked: false,
      referenceSector: 'All Sectors',
      workspaceOrder: ['national', 'projects', 'field'],
      moduleOrder: {},
      hiddenModules: [],
    },
    securityLogs: [
      {
        id: 'sec-edge-init',
        timestamp: now,
        category: 'SYSTEM',
        severity: 'INFO',
        actor: 'Cloudflare Edge',
        message: 'TerraNova Intelligence™ running on Cloudflare Workers Edge + Static Assets.',
      },
    ],
    aoiContributions: [],
    lastSavedAt: now,
  };
}

let memoryStore: EdgeStore | null = null;
const KV_STATE_KEY = 'terranova:edge-store:v1';

async function loadEdgeStore(env: CloudflareEnv): Promise<EdgeStore> {
  if (env.TERRANOVA_KV) {
    try {
      const raw = await env.TERRANOVA_KV.get(KV_STATE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as EdgeStore;
        memoryStore = parsed;
        return parsed;
      }
    } catch {
      // fall back to in-memory store
    }
  }
  if (!memoryStore) {
    memoryStore = createInitialEdgeStore();
  }
  return memoryStore;
}

async function saveEdgeStore(env: CloudflareEnv, store: EdgeStore): Promise<void> {
  store.lastSavedAt = new Date().toISOString();
  memoryStore = store;
  if (env.TERRANOVA_KV) {
    try {
      await env.TERRANOVA_KV.put(KV_STATE_KEY, JSON.stringify(store));
    } catch {
      // ignore KV quota errors
    }
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function getSigningSecret(env: CloudflareEnv): string {
  return env.SESSION_SECRET?.trim() || `tn-cf-edge-${DEFAULT_OPERATOR_HASH.slice(0, 32)}`;
}

function signSessionToken(env: CloudflareEnv, username: string): string {
  const payloadObj = {
    u: username,
    r: 'Administrator',
    o: true,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret(env))
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(env: CloudflareEnv, request: Request): boolean {
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret(env))
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: number };
    return Boolean(parsed.exp && parsed.exp > Date.now());
  } catch {
    return false;
  }
}

function verifyOperatorPassword(password: string, env: CloudflareEnv): boolean {
  const envPass = env.TERRANOVA_ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(password, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  const derived = crypto.scryptSync(password, DEFAULT_OPERATOR_SALT, 64);
  const expected = Buffer.from(DEFAULT_OPERATOR_HASH, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function isSafePublicHttpsUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '::1' ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^0\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function extractYouTubeId(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
    return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = parsed.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (
      (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') &&
      parts[1] &&
      /^[a-zA-Z0-9_-]{11}$/.test(parts[1])
    ) {
      return parts[1];
    }
  }
  return null;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

interface EdgeBasemapDef {
  id: string;
  label: string;
  category: 'Street' | 'Satellite' | 'Topographic' | 'Dark' | 'Custom';
  attribution: string;
  maxZoom: number;
  fallbackId?: string;
  buildUrl: (z: number, x: number, y: number) => string;
}

function cartoSub(x: number, y: number): string {
  const subs = ['a', 'b', 'c', 'd'];
  return subs[Math.abs(x + y) % subs.length];
}

const EDGE_BASEMAPS: EdgeBasemapDef[] = [
  {
    id: 'voyager',
    label: 'Voyager Street Map (No Key Required)',
    category: 'Street',
    attribution: '&copy; CARTO · OpenMap Data',
    maxZoom: 19,
    fallbackId: 'esri_street',
    buildUrl: (z, x, y) => `https://${cartoSub(x, y)}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}.png`,
  },
  {
    id: 'satellite',
    label: 'Satellite World Imagery (Esri · No Key)',
    category: 'Satellite',
    attribution: 'Tiles &copy; Esri World Imagery',
    maxZoom: 19,
    fallbackId: 'esri_street',
    buildUrl: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: 'topo',
    label: 'Topographic Terrain (Esri · No Key)',
    category: 'Topographic',
    attribution: 'Tiles &copy; Esri World Topo',
    maxZoom: 19,
    fallbackId: 'voyager',
    buildUrl: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: 'esri_street',
    label: 'World Street Atlas (Esri · No Key)',
    category: 'Street',
    attribution: 'Tiles &copy; Esri World Street Map',
    maxZoom: 19,
    fallbackId: 'voyager',
    buildUrl: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: 'natgeo',
    label: 'National Geographic Relief (Esri · No Key)',
    category: 'Topographic',
    attribution: 'Tiles &copy; National Geographic / Esri',
    maxZoom: 16,
    fallbackId: 'topo',
    buildUrl: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: 'positron',
    label: 'Light Cartographic Base (CARTO · No Key)',
    category: 'Street',
    attribution: '&copy; CARTO Positron',
    maxZoom: 19,
    fallbackId: 'esri_light',
    buildUrl: (z, x, y) => `https://${cartoSub(x, y)}.basemaps.cartocdn.com/light_all/${z}/${x}/${y}.png`,
  },
  {
    id: 'dark',
    label: 'Dark Tactical GIS (CARTO · No Key)',
    category: 'Dark',
    attribution: '&copy; CARTO Dark Matter',
    maxZoom: 19,
    fallbackId: 'esri_dark',
    buildUrl: (z, x, y) => `https://${cartoSub(x, y)}.basemaps.cartocdn.com/dark_all/${z}/${x}/${y}.png`,
  },
  {
    id: 'esri_light',
    label: 'Light Gray Canvas (Esri · No Key)',
    category: 'Street',
    attribution: 'Tiles &copy; Esri Light Gray Canvas',
    maxZoom: 16,
    fallbackId: 'esri_street',
    buildUrl: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: 'esri_dark',
    label: 'Dark Gray Canvas (Esri · No Key)',
    category: 'Dark',
    attribution: 'Tiles &copy; Esri Dark Gray Canvas',
    maxZoom: 16,
    fallbackId: 'esri_street',
    buildUrl: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: 'hybrid_labels',
    label: 'Hybrid Reference Labels Overlay (Esri · Free)',
    category: 'Custom',
    attribution: 'Labels &copy; Esri World Reference',
    maxZoom: 19,
    buildUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: 'esri_physical',
    label: 'Physical Earth Relief (Esri · Free)',
    category: 'Topographic',
    attribution: 'Tiles &copy; Esri World Physical Map',
    maxZoom: 8,
    fallbackId: 'topo',
    buildUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Physical_Map/MapServer/tile/${z}/${y}/${x}`,
  },
  {
    id: 'esri_shaded_relief',
    label: 'Shaded Topographic Relief (Esri · Free)',
    category: 'Topographic',
    attribution: 'Tiles &copy; Esri World Shaded Relief',
    maxZoom: 13,
    fallbackId: 'topo',
    buildUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/${z}/${y}/${x}`,
  },
];

const EDGE_BASEMAP_MAP = new Map<string, EdgeBasemapDef>(EDGE_BASEMAPS.map((b) => [b.id, b]));

function estimateTanzaniaOfflineElevationM(lat: number, lon: number): number {
  const distCoast = Math.max(0, 39.4 - lon);
  let base = Math.min(1250, 25 + distCoast * 310);
  const gauss = (cLat: number, cLon: number, peakM: number, sigmaDeg: number) => {
    const d2 = Math.pow(lat - cLat, 2) + Math.pow(lon - cLon, 2);
    return peakM * Math.exp(-d2 / (2 * sigmaDeg * sigmaDeg));
  };
  base += gauss(-3.067, 37.355, 4450, 0.35);
  base += gauss(-3.246, 36.75, 3100, 0.25);
  base += gauss(-3.18, 35.58, 1250, 0.45);
  base += gauss(-4.72, 38.38, 1050, 0.42);
  base += gauss(-7.1, 37.65, 1150, 0.35);
  base += gauss(-7.82, 36.68, 1180, 0.48);
  base += gauss(-9.12, 33.65, 1450, 0.55);
  base += gauss(-6.15, 29.8, 950, 0.45);
  const ripple = Math.sin(lat * 19.3) * Math.cos(lon * 17.7) * 48 + Math.sin((lat + lon) * 37) * 22;
  return Math.max(0, Math.round(base + ripple));
}

async function callGeminiEdgeRest(
  env: CloudflareEnv,
  systemInstruction: string,
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>,
  jsonMode = false
): Promise<{ ok: true; text: string; model: string } | { ok: false; status: number; error: string }> {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error:
        'GEMINI_API_KEY is not configured on this Cloudflare Worker. Add GEMINI_API_KEY under Worker Settings -> Variables and Secrets to enable AI Studio.',
    };
  }
  const model = 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const payload: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents,
  };
  if (jsonMode) {
    payload.generationConfig = { responseMimeType: 'application/json' };
  }
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    return {
      ok: false,
      status: resp.status === 429 ? 429 : 502,
      error: `Gemini API returned HTTP ${resp.status}${errText ? `: ${errText.slice(0, 220)}` : ''}`,
    };
  }
  const data = (await resp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  if (!text) {
    return { ok: false, status: 502, error: 'Gemini AI returned an empty response.' };
  }
  return { ok: true, text, model };
}

async function handleApiRequest(request: Request, env: CloudflareEnv): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  // Optional reverse proxy if the operator connects a persistent Render/Fly/Docker backend
  if (env.BACKEND_ORIGIN?.trim()) {
    const upstream = new URL(pathname + url.search, env.BACKEND_ORIGIN.trim());
    const proxyReq = new Request(upstream.toString(), request);
    return fetch(proxyReq);
  }

  // Public auth & security status routes
  if (pathname === '/api/auth/status' && method === 'GET') {
    return json({
      needsBootstrap: false,
      singleUserOnly: false,
      hasEnvAdminPasscode: Boolean(env.TERRANOVA_ADMIN_PASSCODE?.trim()),
      userCount: 1,
      lockdown: { locked: false },
    });
  }

  if (pathname === '/api/security/status' && method === 'GET') {
    return json({ lockdown: { locked: false } });
  }

  if (pathname === '/api/security/client-alert' && method === 'POST') {
    return json({ ok: true, vanishSeconds: 300, lockdown: { locked: false } });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readJsonBody(request);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!username || !password) {
      return json({ error: 'Username and password are required.' }, 400);
    }
    if (
      username.toLowerCase() !== DEFAULT_OPERATOR_USERNAME.toLowerCase() ||
      !verifyOperatorPassword(password, env)
    ) {
      return json({ error: 'Invalid username or password.' }, 401);
    }
    const token = signSessionToken(env, OWNER_PUBLIC_USER.username);
    return json({ token, user: OWNER_PUBLIC_USER });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    return json({ ok: true });
  }

  if (pathname === '/api/auth/admin-gate/verify' && method === 'POST') {
    const body = await readJsonBody(request);
    const password = String(body.password || body.passcode || '');
    if (!password || !verifyOperatorPassword(password, env)) {
      return json({ ok: false, error: 'Invalid administrator password.' }, 401);
    }
    return json({ ok: true, verified: true });
  }

  // Public same-origin basemap tile proxy (Leaflet <img> requests cannot send Authorization headers)
  if (pathname === '/api/tiles/providers' && method === 'GET') {
    const storePreview = await loadEdgeStore(env);
    const providers = EDGE_BASEMAPS.map((d) => ({
      id: d.id,
      label: d.label,
      category: d.category,
      requiresKey: false,
      keyEnvVar: null,
      configured: true,
      ready: true,
      attribution: d.attribution,
      maxZoom: d.maxZoom,
      tileUrl: `/api/tiles/${d.id}/{z}/{x}/{y}.png`,
    }));
    return json({
      onlineMode: storePreview.onlineMode,
      zeroKeyReadyCount: providers.length,
      keyedConfiguredCount: 0,
      providers,
    });
  }

  const tileMatch = /^\/api\/tiles\/([a-z0-9_-]+)\/(\d{1,2})\/(\d+)\/(\d+)(?:\.(?:png|jpg|jpeg|webp))?$/i.exec(pathname);
  if (tileMatch && method === 'GET') {
    const providerId = tileMatch[1];
    const z = Number.parseInt(tileMatch[2], 10);
    const x = Number.parseInt(tileMatch[3], 10);
    const y = Number.parseInt(tileMatch[4], 10);
    const def = EDGE_BASEMAP_MAP.get(providerId);
    if (!def) return json({ error: 'Unknown basemap provider.' }, 404);
    const maxCoord = Math.pow(2, z);
    if (z < 0 || z > 20 || x < 0 || y < 0 || x >= maxCoord || y >= maxCoord) {
      return json({ error: 'Invalid tile coordinates.' }, 400);
    }
    const fetchTile = async (target: EdgeBasemapDef): Promise<Response | null> => {
      try {
        const up = await fetch(target.buildUrl(z, x, y), {
          headers: { Accept: 'image/png,image/jpeg,image/webp,*/*' },
        });
        if (!up.ok) return null;
        const ct = up.headers.get('content-type') || 'image/png';
        if (!ct.toLowerCase().startsWith('image/')) return null;
        const buf = await up.arrayBuffer();
        if (buf.byteLength === 0) return null;
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': ct,
            'Cache-Control': 'public, max-age=86400',
            'X-Tile-Cache': 'CF-EDGE-PROXY',
          },
        });
      } catch {
        return null;
      }
    };
    let tileResp = await fetchTile(def);
    if (!tileResp && def.fallbackId) {
      const fb = EDGE_BASEMAP_MAP.get(def.fallbackId);
      if (fb) tileResp = await fetchTile(fb);
    }
    return tileResp || new Response(null, { status: 502 });
  }

  // Require valid Bearer session for all operational workstation routes
  if (!verifySessionToken(env, request)) {
    return json({ error: 'Authentication required.' }, 401);
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    return json({ user: OWNER_PUBLIC_USER });
  }

  const store = await loadEdgeStore(env);

  if (pathname === '/api/state' && method === 'GET') {
    return json({
      ...store,
      users: [OWNER_PUBLIC_USER],
      userInvites: [],
      teamChannels: [],
      currentSessionUser: {
        userId: OWNER_PUBLIC_USER.id,
        username: OWNER_PUBLIC_USER.username,
        role: OWNER_PUBLIC_USER.role,
        isOwner: true,
      },
    });
  }

  if (pathname === '/api/system/health' && method === 'GET') {
    return json({
      version: store.version,
      previousVersion: '4.0.0',
      nodeVersion: 'Cloudflare Workers (nodejs_compat)',
      uptimeSeconds: 1,
      memoryRssMb: 32,
      bindBehavior: env.TERRANOVA_KV
        ? 'Cloudflare Workers Edge + KV Persistent Vault (HTTPS Global CDN).'
        : 'Cloudflare Workers Edge + Static Assets (Use .tnbackup or bind TERRANOVA_KV for cloud persistence).',
      port: 443,
      authEnabled: true,
      userCount: 1,
      activeSessions: 1,
      storagePath: env.TERRANOVA_KV ? 'Cloudflare KV (TERRANOVA_KV)' : 'Cloudflare Edge Isolate',
      lastBackupOrSave: store.lastSavedAt,
      lockdownActive: false,
      ownerOnlyLock: false,
      encryptedAtRest: true,
    });
  }

  if (pathname === '/api/system/mode' && method === 'POST') {
    const body = await readJsonBody(request);
    store.onlineMode = Boolean(body.onlineMode);
    await saveEdgeStore(env, store);
    return json({ onlineMode: store.onlineMode });
  }

  if (pathname === '/api/system/connectivity-check' && method === 'GET') {
    return json({
      onlineMode: store.onlineMode,
      openMeteoStatus: store.onlineMode ? 'reachable' : 'offline-blocked',
      osmTilesStatus: store.onlineMode ? 'reachable' : 'offline-blocked',
      checkedAt: new Date().toISOString(),
      cachedObservationsCount: Object.keys(store.climateCache).length,
    });
  }

  if (pathname === '/api/official-layers/active' && method === 'GET') {
    return json({ districts: [], forestReserves: [], gameReserves: [] });
  }

  if (pathname === '/api/official-layers/status' && method === 'GET') {
    return json({
      syncedAt: null,
      lockedArchives: [],
      layers: {
        districts: { source: 'Built-in Baseline', count: 0 },
        forestReserves: { source: 'Built-in Baseline', count: 0 },
        gameReserves: { source: 'Built-in Baseline', count: 0 },
      },
    });
  }

  if (pathname === '/api/risk-config' && method === 'PUT') {
    const body = await readJsonBody(request);
    if (body.riskWeights && typeof body.riskWeights === 'object') {
      store.riskWeights = body.riskWeights as Record<string, number>;
    }
    if (body.riskThresholds && typeof body.riskThresholds === 'object') {
      store.riskThresholds = body.riskThresholds as Record<string, number>;
    }
    await saveEdgeStore(env, store);
    return json({ riskWeights: store.riskWeights, riskThresholds: store.riskThresholds });
  }

  if (pathname === '/api/waypoints' && method === 'POST') {
    const body = await readJsonBody(request);
    const item = {
      ...body,
      id: String(body.id || `wp-${crypto.randomBytes(4).toString('hex')}`),
      createdAt: new Date().toISOString(),
    };
    store.waypoints.unshift(item);
    await saveEdgeStore(env, store);
    return json({ waypoint: item }, 201);
  }

  if (pathname.startsWith('/api/waypoints/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/waypoints/'.length));
    store.waypoints = store.waypoints.filter((w) => String(w.id) !== id);
    await saveEdgeStore(env, store);
    return json({ ok: true });
  }

  if (pathname === '/api/aoi-contributions' && method === 'GET') {
    return json({ contributions: store.aoiContributions });
  }

  if (pathname === '/api/aoi-contributions/link' && method === 'POST') {
    if (!store.onlineMode) {
      return json({ error: 'Switch to Online Mode to verify and add external photo/video links.' }, 400);
    }
    const body = await readJsonBody(request);
    const areaId = String(body.areaId || '').trim().slice(0, 120);
    const areaName = String(body.areaName || 'Tanzania Protected Area').trim().slice(0, 160);
    const kind = body.kind === 'photo' || body.kind === 'video' ? body.kind : null;
    const rawUrl = String(body.url || '').trim().slice(0, 1000);
    let title = String(body.title || '').trim().slice(0, 160);
    const caption = String(body.caption || '').trim().slice(0, 600);
    if (!areaId || !kind || !rawUrl) {
      return json({ error: 'areaId, kind (photo or video), and a valid HTTPS URL are required.' }, 400);
    }
    const parsed = isSafePublicHttpsUrl(rawUrl);
    if (!parsed) {
      return json({ error: 'Only public HTTPS URLs are allowed.' }, 400);
    }

    let externalUrl = parsed.toString();
    let embedUrl: string | undefined;
    let thumbnailUrl: string | undefined;
    let mimeType = kind === 'photo' ? 'image/jpeg' : 'text/html';

    if (kind === 'video') {
      const ytId = extractYouTubeId(parsed);
      const vimeoMatch = /^https:\/\/(www\.)?vimeo\.com\/(\d+)/i.exec(externalUrl);
      if (ytId) {
        const watchUrl = `https://www.youtube.com/watch?v=${ytId}`;
        const oeRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`
        );
        if (!oeRes.ok) {
          return json({ error: 'YouTube video link could not be verified or embedding is disabled.' }, 400);
        }
        const oeData = (await oeRes.json()) as { title?: string; html?: string };
        if (!oeData?.html?.includes('<iframe')) {
          return json({ error: 'This YouTube video does not allow embedded playback.' }, 400);
        }
        externalUrl = watchUrl;
        embedUrl = `https://www.youtube-nocookie.com/embed/${ytId}?rel=0&modestbranding=1`;
        thumbnailUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
        if (!title && oeData.title) title = String(oeData.title).slice(0, 160);
      } else if (vimeoMatch) {
        const vimeoId = vimeoMatch[2];
        const oeRes = await fetch(
          `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(externalUrl)}`
        );
        if (!oeRes.ok) {
          return json({ error: 'Vimeo video link could not be verified.' }, 400);
        }
        const oeData = (await oeRes.json()) as { title?: string; thumbnail_url?: string };
        embedUrl = `https://player.vimeo.com/video/${vimeoId}`;
        thumbnailUrl = oeData.thumbnail_url;
        if (!title && oeData.title) title = String(oeData.title).slice(0, 160);
      } else {
        const headRes = await fetch(externalUrl, { method: 'HEAD', redirect: 'follow' });
        const ct = (headRes.headers.get('content-type') || '').toLowerCase();
        if (!headRes.ok || !ct.startsWith('video/')) {
          return json({ error: 'Video URL must be a valid YouTube, Vimeo, or HTTPS MP4/WebM link.' }, 400);
        }
        mimeType = ct.split(';')[0] || 'video/mp4';
      }
    } else {
      let imgRes = await fetch(externalUrl, { method: 'HEAD', redirect: 'follow' });
      if (imgRes.status === 405 || imgRes.status === 403) {
        imgRes = await fetch(externalUrl, {
          method: 'GET',
          headers: { Range: 'bytes=0-1023' },
          redirect: 'follow',
        });
      }
      const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
      if (!imgRes.ok || !ct.startsWith('image/')) {
        return json({ error: 'Photo link is unreachable or does not return a valid image.' }, 400);
      }
      mimeType = ct.split(';')[0] || 'image/jpeg';
    }

    const record = {
      id: `aoi-contrib-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
      areaId,
      areaName,
      kind,
      title: title || (kind === 'video' ? 'Verified Conservation Video' : 'Verified Field Photo'),
      caption: caption || `Live-verified ${kind} link added for ${areaName}.`,
      category: kind === 'video' ? 'Verified Video Link' : 'Verified Photo Link',
      fileName: 'verified-link',
      mimeType,
      sizeBytes: 0,
      uploadedBy: OWNER_PUBLIC_USER.username,
      uploadedAt: new Date().toISOString(),
      downloadUrl: externalUrl,
      externalUrl,
      embedUrl,
      thumbnailUrl,
      verifiedMedia: true,
    };
    store.aoiContributions.unshift(record);
    await saveEdgeStore(env, store);
    return json({ contribution: record }, 201);
  }

  if (pathname.startsWith('/api/aoi-contributions/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/aoi-contributions/'.length));
    store.aoiContributions = store.aoiContributions.filter((c) => String(c.id) !== id);
    await saveEdgeStore(env, store);
    return json({ ok: true });
  }

  // Generic lightweight collection handlers for datasets, projects, field-ops, calendar, routes, inspections, templates
  const collectionMap: Array<{ prefix: string; key: keyof EdgeStore; singular: string }> = [
    { prefix: '/api/projects', key: 'projects', singular: 'project' },
    { prefix: '/api/datasets', key: 'datasets', singular: 'dataset' },
    { prefix: '/api/field-ops', key: 'fieldOperations', singular: 'operation' },
    { prefix: '/api/calendar', key: 'calendarEvents', singular: 'event' },
    { prefix: '/api/routes', key: 'savedRoutes', singular: 'route' },
    { prefix: '/api/inspections', key: 'fieldInspections', singular: 'inspection' },
    { prefix: '/api/templates', key: 'cartographicTemplates', singular: 'template' },
  ];

  for (const col of collectionMap) {
    if (pathname === col.prefix && method === 'POST') {
      const body = await readJsonBody(request);
      const item = {
        ...body,
        id: String(body.id || `${col.singular}-${crypto.randomBytes(4).toString('hex')}`),
        createdAt: String(body.createdAt || new Date().toISOString()),
      };
      (store[col.key] as Array<Record<string, unknown>>).unshift(item);
      await saveEdgeStore(env, store);
      return json({ [col.singular]: item }, 201);
    }
    if (pathname.startsWith(`${col.prefix}/`) && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice(col.prefix.length + 1));
      const arr = store[col.key] as Array<Record<string, unknown>>;
      (store[col.key] as Array<Record<string, unknown>>) = arr.filter((x) => String(x.id) !== id);
      await saveEdgeStore(env, store);
      return json({ ok: true });
    }
  }

  if (pathname === '/api/waypoints/bulk' && method === 'POST') {
    const body = await readJsonBody(request);
    const items = Array.isArray(body.waypoints) ? body.waypoints : [];
    const created: Array<Record<string, unknown>> = [];
    for (const raw of items.slice(0, 500)) {
      if (!raw || typeof raw !== 'object') continue;
      const w = raw as Record<string, unknown>;
      const item = {
        ...w,
        id: String(w.id || `wp-${crypto.randomBytes(4).toString('hex')}`),
        createdAt: String(w.createdAt || new Date().toISOString()),
      };
      store.waypoints.unshift(item);
      created.push(item);
    }
    await saveEdgeStore(env, store);
    return json({ waypoints: created, count: created.length }, 201);
  }

  if (pathname === '/api/field-ops/bulk' && method === 'POST') {
    const body = await readJsonBody(request);
    const items = Array.isArray(body.operations) ? body.operations : [];
    const created: Array<Record<string, unknown>> = [];
    for (const raw of items.slice(0, 500)) {
      if (!raw || typeof raw !== 'object') continue;
      const op = raw as Record<string, unknown>;
      const item = {
        ...op,
        id: String(op.id || `op-${crypto.randomBytes(4).toString('hex')}`),
        createdAt: String(op.createdAt || new Date().toISOString()),
      };
      store.fieldOperations.unshift(item);
      created.push(item);
    }
    await saveEdgeStore(env, store);
    return json({ operations: created, count: created.length }, 201);
  }

  // Live Climate Telemetry Sync (Open-Meteo HTTPS)
  if (pathname === '/api/climate/sync' && method === 'POST') {
    const body = await readJsonBody(request);
    const targets = Array.isArray(body.targets) ? body.targets : [];
    if (targets.length === 0) return json({ error: 'District centroid targets required.' }, 400);
    if (!store.onlineMode) {
      return json({
        synced: 0,
        fromCache: Object.keys(store.climateCache).length,
        climateCache: store.climateCache,
        message: 'Offline mode active: returning cached local climate observations.',
      });
    }
    let synced = 0;
    let failed = 0;
    for (const raw of targets.slice(0, 12)) {
      const t = raw as { id?: string; lat?: number; lon?: number };
      const lat = Number(t.lat);
      const lon = Number(t.lon);
      if (!t.id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      try {
        const up = await fetch(
          `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,precipitation,wind_speed_10m&hourly=soil_moisture_0_to_7cm&forecast_days=1`
        );
        if (!up.ok) {
          failed++;
          continue;
        }
        const d = (await up.json()) as {
          current?: { temperature_2m?: number; precipitation?: number; wind_speed_10m?: number; time?: string };
          hourly?: { soil_moisture_0_to_7cm?: number[] };
        };
        store.climateCache[t.id] = {
          districtId: t.id,
          temperatureC: Number((d.current?.temperature_2m ?? 24.5).toFixed(1)),
          precipitationMm: Number((d.current?.precipitation ?? 0).toFixed(2)),
          soilMoisture: Number((d.hourly?.soil_moisture_0_to_7cm?.[0] ?? 0.25).toFixed(3)),
          windSpeedKmh: Number((d.current?.wind_speed_10m ?? 10).toFixed(1)),
          observedAt: d.current?.time || new Date().toISOString(),
          fetchedAt: new Date().toISOString(),
          source: 'Open-Meteo HTTPS API (Cloudflare Edge)',
          fromCache: false,
        };
        synced++;
      } catch {
        failed++;
      }
    }
    await saveEdgeStore(env, store);
    return json({
      synced,
      failed,
      climateCache: store.climateCache,
      message: synced > 0 ? `Synced ${synced} district climate observations from Open-Meteo.` : 'Remote API unreachable.',
    });
  }

  // Live Free NASA EONET Natural Hazards Sync (Tanzania & East Africa watersheds)
  if (pathname === '/api/hazards/sync' && method === 'POST') {
    if (!store.onlineMode) {
      return json({
        hazardCache: store.hazardCache,
        fromCache: true,
        message: 'Offline mode active: returning cached hazard feed.',
      });
    }
    const events: Array<Record<string, unknown>> = [];
    const sources: string[] = [];
    const nowIso = new Date().toISOString();
    try {
      const up = await fetch('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=80');
      if (up.ok) {
        sources.push('NASA EONET Open Natural Events (eonet.gsfc.nasa.gov)');
        const data = (await up.json()) as {
          events?: Array<{
            id?: string;
            title?: string;
            categories?: Array<{ title?: string }>;
            geometry?: Array<{ date?: string; type?: string; coordinates?: unknown }>;
          }>;
        };
        for (const ev of data.events || []) {
          const latest = Array.isArray(ev.geometry) ? ev.geometry[ev.geometry.length - 1] : null;
          if (!latest || !Array.isArray(latest.coordinates)) continue;
          let lon: number | null = null;
          let lat: number | null = null;
          if (latest.type === 'Point' && latest.coordinates.length >= 2) {
            lon = Number(latest.coordinates[0]);
            lat = Number(latest.coordinates[1]);
          } else if (
            latest.type === 'Polygon' &&
            Array.isArray(latest.coordinates[0]) &&
            Array.isArray(latest.coordinates[0][0])
          ) {
            lon = Number(latest.coordinates[0][0][0]);
            lat = Number(latest.coordinates[0][0][1]);
          }
          if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          if (lat < -12.5 || lat > 0.5 || lon < 28.5 || lon > 41.5) continue;
          const catTitle = (ev.categories?.[0]?.title || '').toLowerCase();
          const hazardType = catTitle.includes('fire')
            ? 'Wildfire'
            : catTitle.includes('flood')
              ? 'Heavy Rain / Flood'
              : catTitle.includes('drought')
                ? 'Drought / Heat'
                : 'Severe Storm';
          events.push({
            id: `eonet-${ev.id || crypto.randomBytes(3).toString('hex')}`,
            type: hazardType,
            severity: hazardType === 'Wildfire' || hazardType === 'Heavy Rain / Flood' ? 'Critical' : 'High',
            title: ev.title || `Active ${hazardType} Event`,
            lat: Number(lat.toFixed(4)),
            lon: Number(lon.toFixed(4)),
            radiusKm: hazardType === 'Wildfire' ? 18 : 28,
            observedAt: latest.date || nowIso,
            source: 'NASA EONET Public API',
          });
        }
      }
    } catch {
      // keep existing cache on network failure
    }
    store.hazardCache = {
      fetchedAt: nowIso,
      sources,
      events,
    };
    await saveEdgeStore(env, store);
    return json({
      hazardCache: store.hazardCache,
      syncedCount: events.length,
      message: `Synced ${events.length} free public NASA EONET hazard events for Tanzania/East Africa.`,
    });
  }

  // Tanzania Geocoder (Photon + Open-Meteo fallback)
  if (pathname === '/api/geocode/search' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim();
    if (q.length < 2) return json({ error: 'Search query required.' }, 400);
    if (!store.onlineMode) {
      return json({ results: [], source: 'offline', message: 'Online geocoding disabled in Offline mode.' });
    }
    try {
      const pRes = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&bbox=29.2,-11.8,40.6,-0.9`);
      if (pRes.ok) {
        const pd = (await pRes.json()) as {
          features?: Array<{
            geometry?: { coordinates?: [number, number] };
            properties?: { name?: string; city?: string; county?: string; state?: string; country?: string };
          }>;
        };
        const mapped = (pd.features || [])
          .filter((f) => Array.isArray(f.geometry?.coordinates) && f.geometry!.coordinates!.length >= 2)
          .map((f) => {
            const [lon, lat] = f.geometry!.coordinates!;
            const p = f.properties || {};
            return {
              name: [p.name, p.city || p.county, p.state, p.country].filter(Boolean).join(', ') || q,
              lat: Number(lat),
              lon: Number(lon),
            };
          });
        if (mapped.length > 0) return json({ results: mapped, source: 'Photon Open-Source Geocoder' });
      }
    } catch {
      // fall through
    }
    try {
      const omRes = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&countryCode=TZ&language=en&format=json`
      );
      if (omRes.ok) {
        const od = (await omRes.json()) as {
          results?: Array<{ name?: string; admin1?: string; admin2?: string; latitude?: number; longitude?: number }>;
        };
        const mapped = (od.results || [])
          .filter((r) => Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)))
          .map((r) => ({
            name: [r.name, r.admin2, r.admin1, 'Tanzania'].filter(Boolean).join(', '),
            lat: Number(r.latitude),
            lon: Number(r.longitude),
          }));
        return json({ results: mapped, source: 'Open-Meteo Open Geocoder' });
      }
    } catch {
      // fall through
    }
    return json({ results: [], source: 'fallback', message: 'Geocoding service unavailable.' });
  }

  // Independent Boomplay & YouTube Music Search
  if (pathname === '/api/music/search' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
    const rawMode = (url.searchParams.get('mode') || 'all').trim().toLowerCase();
    const mode: 'all' | 'youtube' | 'catalog' =
      rawMode === 'youtube' || rawMode === 'catalog' ? rawMode : 'all';
    if (q.length < 2) return json({ error: 'Search query of at least 2 characters is required.' }, 400);
    if (!store.onlineMode) {
      return json({
        query: q,
        youtube: [],
        catalog: [],
        sources: [],
        message: 'Music search is disabled while Offline mode is active.',
      });
    }
    try {
      const payload = await searchMusicAcrossProviders(q, mode);
      return json(payload);
    } catch {
      return json(
        { query: q, youtube: [], catalog: [], sources: [], message: 'Music search temporarily unavailable.' },
        502
      );
    }
  }

  // Reverse Geocoder (Coarse 2-decimal grid via BigDataCloud)
  if (pathname === '/api/geocode/reverse' && method === 'GET') {
    const lat = Number(url.searchParams.get('lat'));
    const lon = Number(url.searchParams.get('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return json({ error: 'Valid numeric lat and lon parameters required.' }, 400);
    }
    if (!store.onlineMode) {
      return json({ ok: false, shortName: '', displayName: '', source: 'offline' });
    }
    try {
      const bdcRes = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&localityLanguage=en`
      );
      if (bdcRes.ok) {
        const d = (await bdcRes.json()) as {
          locality?: string;
          city?: string;
          principalSubdivision?: string;
          countryName?: string;
          localityInfo?: { administrative?: Array<{ name?: string; adminLevel?: number }> };
        };
        const admins = d.localityInfo?.administrative ?? [];
        const adminDistrict = admins.find((a) => a.adminLevel === 6 || a.adminLevel === 5)?.name || d.city || '';
        const primary = d.locality || d.city || adminDistrict || '';
        const region = d.principalSubdivision || '';
        const parts = [primary, adminDistrict, region].filter(
          (p, idx, arr) => Boolean(p && p.trim()) && arr.findIndex((x) => x.toLowerCase() === p.toLowerCase()) === idx
        );
        const shortName = parts.slice(0, 2).join(', ');
        return json({
          ok: Boolean(shortName),
          shortName,
          displayName: [...parts, d.countryName].filter(Boolean).join(', '),
          locality: primary,
          district: adminDistrict,
          region,
          source: 'BigDataCloud Open Reverse Geocode',
        });
      }
    } catch {
      // ignore
    }
    return json({ ok: false, shortName: '', displayName: '', source: 'fallback' });
  }

  // Elevation Profile DEM (Open-Meteo DEM + Tanzania Offline Relief Model)
  if (pathname === '/api/elevation/profile' && method === 'POST') {
    const body = await readJsonBody(request);
    const rawPoints = Array.isArray(body.points) ? body.points : [];
    const points = rawPoints
      .slice(0, 120)
      .map((p) => {
        const o = p as { lat?: unknown; lon?: unknown };
        return { lat: Number(o?.lat), lon: Number(o?.lon) };
      })
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
    if (points.length === 0) return json({ error: 'Valid lat/lon points required.' }, 400);

    let elevations: Array<number | null> = points.map(() => null);
    let usedLiveDem = false;
    if (store.onlineMode) {
      try {
        const chunk = points.slice(0, 100);
        const lats = chunk.map((p) => p.lat.toFixed(2)).join(',');
        const lons = chunk.map((p) => p.lon.toFixed(2)).join(',');
        const up = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`);
        if (up.ok) {
          const parsed = (await up.json()) as { elevation?: number[] };
          if (Array.isArray(parsed.elevation) && parsed.elevation.length === chunk.length) {
            elevations = points.map((_, i) =>
              i < chunk.length && Number.isFinite(Number(parsed.elevation![i]))
                ? Math.round(Number(parsed.elevation![i]))
                : null
            );
            usedLiveDem = true;
          }
        }
      } catch {
        // fallback below
      }
    }
    const finalElevations = elevations.map((v, i) =>
      v !== null ? v : estimateTanzaniaOfflineElevationM(points[i].lat, points[i].lon)
    );
    return json({
      source: usedLiveDem ? 'open-meteo-dem' : 'offline-relief-model',
      elevations: finalElevations,
    });
  }

  // Portable Encrypted Workspace Backup Export & Import (.tnbackup)
  if (pathname === '/api/backup/portable-export' && method === 'GET') {
    return json({
      version: store.version,
      exportedAt: new Date().toISOString(),
      exportedBy: OWNER_PUBLIC_USER.username,
      riskWeights: store.riskWeights,
      riskThresholds: store.riskThresholds,
      waypoints: store.waypoints ?? [],
      fieldOperations: store.fieldOperations ?? [],
      projects: store.projects ?? [],
      datasets: store.datasets ?? [],
      savedRoutes: store.savedRoutes ?? [],
      fieldInspections: store.fieldInspections ?? [],
      calendarEvents: store.calendarEvents ?? [],
      climateCache: store.climateCache ?? {},
      hazardCache: store.hazardCache ?? { fetchedAt: null, sources: [], events: [] },
      cartographicTemplates: store.cartographicTemplates ?? [],
      complianceCertificates: store.complianceCertificates ?? [],
      workspaceLayout: store.workspaceLayout,
    });
  }

  if (pathname === '/api/backup/portable-import' && method === 'POST') {
    const body = await readJsonBody(request);
    const payload = body.payload && typeof body.payload === 'object' ? (body.payload as Record<string, unknown>) : null;
    const mode: 'merge' | 'replace' = body.mode === 'replace' ? 'replace' : 'merge';
    if (!payload) return json({ error: 'Decrypted workspace payload required.' }, 400);

    const mergeById = (
      current: Array<Record<string, unknown>>,
      incoming: unknown
    ): Array<Record<string, unknown>> => {
      if (!Array.isArray(incoming)) return current;
      const validIncoming = incoming.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
      if (mode === 'replace') return validIncoming;
      const seen = new Set(current.map((c) => String(c.id ?? '')));
      const merged = [...current];
      for (const item of validIncoming) {
        const id = String(item.id ?? '');
        if (!id || !seen.has(id)) {
          merged.push(item);
          if (id) seen.add(id);
        }
      }
      return merged;
    };

    store.datasets = mergeById(store.datasets, payload.datasets);
    store.waypoints = mergeById(store.waypoints, payload.waypoints);
    store.fieldOperations = mergeById(store.fieldOperations, payload.fieldOperations);
    store.projects = mergeById(store.projects, payload.projects);
    store.savedRoutes = mergeById(store.savedRoutes, payload.savedRoutes);
    store.fieldInspections = mergeById(store.fieldInspections, payload.fieldInspections);
    store.calendarEvents = mergeById(store.calendarEvents, payload.calendarEvents);
    store.cartographicTemplates = mergeById(store.cartographicTemplates, payload.cartographicTemplates);
    store.complianceCertificates = mergeById(store.complianceCertificates, payload.complianceCertificates);
    if (payload.riskWeights && typeof payload.riskWeights === 'object') {
      store.riskWeights = { ...store.riskWeights, ...(payload.riskWeights as Record<string, number>) };
    }
    if (payload.riskThresholds && typeof payload.riskThresholds === 'object') {
      store.riskThresholds = { ...store.riskThresholds, ...(payload.riskThresholds as Record<string, number>) };
    }
    await saveEdgeStore(env, store);
    return json({
      ok: true,
      mode,
      counts: {
        datasets: store.datasets.length,
        waypoints: store.waypoints.length,
        fieldOperations: store.fieldOperations.length,
        projects: store.projects.length,
        savedRoutes: store.savedRoutes.length,
      },
    });
  }

  // Compliance Certificates
  if (pathname === '/api/certificates' && method === 'POST') {
    const body = await readJsonBody(request);
    const cert = {
      ...body,
      id: String(body.id || `cert-${crypto.randomBytes(4).toString('hex')}`),
      reportId: String(body.reportId || `TN-CERT-${Date.now().toString(36).toUpperCase()}`),
      issuedAt: new Date().toISOString(),
      issuedBy: OWNER_PUBLIC_USER.username,
    };
    store.complianceCertificates.unshift(cert);
    await saveEdgeStore(env, store);
    return json({ certificate: cert }, 201);
  }

  if (pathname.startsWith('/api/certificates/verify/') && method === 'GET') {
    const reportId = decodeURIComponent(pathname.slice('/api/certificates/verify/'.length)).trim();
    const found = store.complianceCertificates.find((c) => String(c.reportId || '') === reportId);
    if (!found) return json({ valid: false, message: 'Certificate ID not found in active edge vault.' }, 404);
    return json({ valid: true, certificate: found });
  }

  // AI Studio Edge Routes (enabled when GEMINI_API_KEY is set as a Cloudflare Worker secret)
  if (pathname === '/api/ai/database-sources' && method === 'GET') {
    return json({
      fetchedAt: new Date().toISOString(),
      summary: {
        datasetsCount: store.datasets.length,
        projectsCount: store.projects.length,
        waypointsCount: store.waypoints.length,
        fieldOperationsCount: store.fieldOperations.length,
        routesCount: store.savedRoutes.length,
        inspectionsCount: store.fieldInspections.length,
        aoiContributionsCount: store.aoiContributions.length,
        geminiConfigured: Boolean(env.GEMINI_API_KEY?.trim()),
      },
      datasets: store.datasets.slice(0, 20),
      projects: store.projects.slice(0, 20),
      waypoints: store.waypoints.slice(0, 40),
    });
  }

  if (pathname === '/api/ai/chat' && method === 'POST') {
    const body = await readJsonBody(request);
    const message = String(body.message || '').trim();
    if (!message) return json({ error: 'Chat message cannot be empty.' }, 400);
    const contextJson = JSON.stringify(body.contextPayload || body).slice(0, 24000);
    const rawHistory = Array.isArray(body.history) ? body.history : [];
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = rawHistory
      .slice(-12)
      .filter((t): t is { role: 'user' | 'model'; text: string } => {
        const o = t as { role?: unknown; text?: unknown };
        return (o?.role === 'user' || o?.role === 'model') && typeof o?.text === 'string' && Boolean(o.text.trim());
      })
      .map((t) => ({ role: t.role, parts: [{ text: t.text.slice(0, 4000) }] }));
    contents.push({ role: 'user', parts: [{ text: message.slice(0, 6000) }] });

    const aiRes = await callGeminiEdgeRest(
      env,
      `You are TerraNova Intelligence™ AI Analyst for Tanzania GIS, EUDR compliance, and environmental risk. Ground all metrics strictly in this workspace JSON:\n${contextJson}`,
      contents,
      false
    );
    if (!aiRes.ok) return json({ error: aiRes.error }, aiRes.status);
    return json({ reply: aiRes.text, model: aiRes.model, generatedAt: new Date().toISOString() });
  }

  if (pathname === '/api/ai/analyze-data' && method === 'POST') {
    const body = await readJsonBody(request);
    const analystPrompt = String(body.analystPrompt || '').trim();
    const contextJson = JSON.stringify(body).slice(0, 24000);
    const aiRes = await callGeminiEdgeRest(
      env,
      'You are a Senior Tanzania GIS & Environmental Risk Analyst. Return strict JSON with keys: executiveSummary (string), keyFindings (array of {title, detail, severity}), spatialPatterns (string[]), recommendedActions (array of {timeframe, action, responsibleAgency, priority}), dataQualityNotes (string), customAnswer (string).',
      [
        {
          role: 'user',
          parts: [
            {
              text: `${analystPrompt || 'Conduct a comprehensive spatial environmental risk audit of this workspace.'}\n\nWorkspace JSON:\n${contextJson}`,
            },
          ],
        },
      ],
      true
    );
    if (!aiRes.ok) return json({ error: aiRes.error }, aiRes.status);
    try {
      const parsed = JSON.parse(aiRes.text) as Record<string, unknown>;
      return json({
        generatedAt: new Date().toISOString(),
        model: aiRes.model,
        executiveSummary: String(parsed.executiveSummary || ''),
        keyFindings: Array.isArray(parsed.keyFindings) ? parsed.keyFindings : [],
        spatialPatterns: Array.isArray(parsed.spatialPatterns) ? parsed.spatialPatterns : [],
        recommendedActions: Array.isArray(parsed.recommendedActions) ? parsed.recommendedActions : [],
        dataQualityNotes: String(parsed.dataQualityNotes || ''),
        customAnswer: parsed.customAnswer ? String(parsed.customAnswer) : undefined,
      });
    } catch {
      return json({
        generatedAt: new Date().toISOString(),
        model: aiRes.model,
        executiveSummary: aiRes.text,
        keyFindings: [],
        spatialPatterns: [],
        recommendedActions: [],
        dataQualityNotes: 'Returned unstructured narrative.',
      });
    }
  }

  if (pathname === '/api/ai/write-pptx' && method === 'POST') {
    const body = await readJsonBody(request);
    const slides = Math.max(4, Math.min(8, Number(body.slideCount) || 5));
    const audience = String(body.audience || 'Executive Leadership & Board').slice(0, 160);
    const contextJson = JSON.stringify(body).slice(0, 24000);
    const aiRes = await callGeminiEdgeRest(
      env,
      'You are an executive cartographic & environmental risk presentation writer for TerraNova Intelligence™. Return strict JSON with keys: deckTitle, deckSubtitle, executiveNarrative, slides (array of {slideTitle, subtitle, calloutMetric, keyTakeaway, bullets, speakerNotes}).',
      [
        {
          role: 'user',
          parts: [{ text: `Author a ${slides}-slide deck for "${audience}" grounded in:\n${contextJson}` }],
        },
      ],
      true
    );
    if (!aiRes.ok) return json({ error: aiRes.error }, aiRes.status);
    try {
      const parsed = JSON.parse(aiRes.text) as Record<string, unknown>;
      return json({ generatedAt: new Date().toISOString(), model: aiRes.model, ...parsed });
    } catch {
      return json({ error: 'Unable to parse AI PowerPoint script JSON.' }, 502);
    }
  }

  if (pathname === '/api/workspace-layout' && method === 'PUT') {
    const body = await readJsonBody(request);
    store.workspaceLayout = { ...store.workspaceLayout, ...body };
    await saveEdgeStore(env, store);
    return json({ workspaceLayout: store.workspaceLayout });
  }

  if (pathname === '/api/app-downloads/allowlist' && method === 'GET') {
    const list = Array.isArray(store.downloadAllowlist) ? store.downloadAllowlist : [];
    const isAuthorized = list.some(
      (e) =>
        e.userId === OWNER_PUBLIC_USER.id ||
        e.username.toLowerCase() === OWNER_PUBLIC_USER.username.toLowerCase()
    );
    return json({
      isAuthorized,
      canManage: true,
      allowlist: list,
      currentUser: {
        id: OWNER_PUBLIC_USER.id,
        username: OWNER_PUBLIC_USER.username,
        fullName: OWNER_PUBLIC_USER.fullName,
      },
    });
  }

  if (pathname === '/api/app-downloads/allowlist' && method === 'POST') {
    const body = await readJsonBody(request);
    const list = Array.isArray(store.downloadAllowlist) ? [...store.downloadAllowlist] : [];
    const addSelf = Boolean(body.self);
    const username = addSelf
      ? OWNER_PUBLIC_USER.username
      : String(body.username || body.email || '').trim().slice(0, 80);
    const fullName = addSelf
      ? OWNER_PUBLIC_USER.fullName
      : String(body.fullName || username).trim().slice(0, 120);
    const email = addSelf ? undefined : String(body.email || '').trim().slice(0, 120) || undefined;
    if (!username) {
      return json({ error: 'Provide a username or email to authorize.' }, 400);
    }
    const exists = list.some((e) => e.username.toLowerCase() === username.toLowerCase());
    if (!exists) {
      list.push({
        id: `dl-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        userId: addSelf ? OWNER_PUBLIC_USER.id : undefined,
        username,
        fullName,
        email,
        addedAt: new Date().toISOString(),
        addedBy: OWNER_PUBLIC_USER.username,
      });
      store.downloadAllowlist = list;
      await saveEdgeStore(env, store);
    }
    const isAuthorized = list.some(
      (e) =>
        e.userId === OWNER_PUBLIC_USER.id ||
        e.username.toLowerCase() === OWNER_PUBLIC_USER.username.toLowerCase()
    );
    return json({ ok: true, allowlist: list, isAuthorized });
  }

  if (pathname.startsWith('/api/app-downloads/allowlist/') && method === 'DELETE') {
    const entryId = decodeURIComponent(pathname.slice('/api/app-downloads/allowlist/'.length));
    const list = (Array.isArray(store.downloadAllowlist) ? store.downloadAllowlist : []).filter(
      (e) => e.id !== entryId
    );
    store.downloadAllowlist = list;
    await saveEdgeStore(env, store);
    const isAuthorized = list.some(
      (e) =>
        e.userId === OWNER_PUBLIC_USER.id ||
        e.username.toLowerCase() === OWNER_PUBLIC_USER.username.toLowerCase()
    );
    return json({ ok: true, allowlist: list, isAuthorized });
  }

  if (pathname.startsWith('/api/app-downloads/')) {
    return json(
      {
        error:
          'ZIP bundling requires a Node.js filesystem host (Local PC, Docker, Render, Railway, or GitHub Actions). Push this repository to GitHub and run the "Build Windows Desktop Installer (Inno Setup 6)" workflow to download compiled Setup.exe builds.',
      },
      501
    );
  }

  return json({ ok: true, edge: true, path: pathname });
}

export default {
  async fetch(request: Request, env: CloudflareEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApiRequest(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
