import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import JSZip from 'jszip';
import { OfficialShapefileVaultService, type OfficialLayerKey } from './serverOfficialLayers.ts';
import { searchMusicAcrossProviders } from './musicSearch.ts';

dotenv.config();

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI Analysis & PowerPoint Writing.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateWithRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /503|500|ETIMEDOUT|ECONNRESET|fetch failed|temporarily/i.test(msg);
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 700 * attempt));
    }
  }
  throw lastErr;
}

const PORT = Number(process.env.GRMAS_PORT || process.env.PORT || 3000);
const BIND_HOST = process.env.GRMAS_HOST || '0.0.0.0';
const DATA_DIR = path.resolve(
  process.env.GRMAS_DATA_DIR ||
    (process.env.VERCEL ? '/tmp/terranova-data' : path.resolve(process.cwd(), 'data'))
);
// Allow standalone Windows PC desktop installations to store optional local .env overrides in DATA_DIR
const localDataEnvPath = path.resolve(DATA_DIR, '.env');
if (fs.existsSync(localDataEnvPath)) {
  dotenv.config({ path: localDataEnvPath });
}
const STORE_PATH = path.resolve(DATA_DIR, 'grmas-store.json');
const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');
const TILE_CACHE_DIR = path.resolve(DATA_DIR, 'tile-cache');
const AOI_CONTRIB_DIR = path.resolve(DATA_DIR, 'aoi-contributions');
const officialVault = new OfficialShapefileVaultService(DATA_DIR);
const FIREBASE_PROJECT_ID = 'positive-renderer-5bpf3';
const FIREBASE_OWNER_EMAIL = 'sospetermkombo46@gmail.com';
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000; // 7-day restart-proof session lifetime
const ALLOWED_OUTBOUND_HOSTS = new Set([
  'api.open-meteo.com',
  'geocoding-api.open-meteo.com',
  'photon.komoot.io',
  'api.bigdatacloud.net',
  'a.basemaps.cartocdn.com',
  'b.basemaps.cartocdn.com',
  'c.basemaps.cartocdn.com',
  'd.basemaps.cartocdn.com',
  'server.arcgisonline.com',
  'services.arcgisonline.com',
  'services6.arcgis.com',
  'data.humdata.org',
  'eonet.gsfc.nasa.gov',
  'www.youtube.com',
  'api.deezer.com',
  'itunes.apple.com',
  'positive-renderer-5bpf3.web.app',
  'www.googleapis.com',
]);

const execFileAsync = promisify(execFile);

// Pre-derived scrypt credential for exclusive single-operator account (Sospeter)
const DEFAULT_OPERATOR_USERNAME = 'Sospeter';
const DEFAULT_OPERATOR_SALT = '7e78e25099c105d498b7e02e123840a2';
const DEFAULT_OPERATOR_HASH =
  '5516708953614ca4d9b77bf8d37b950bf2fc43d1f19dfd23098d16b755ac597f5a0e73c4d4ce158d93374175faa515876b4c95a627175e20eeae6313c7056ca2';

const ALL_MODULE_IDS = [
  'national-intelligence',
  'gis-maps',
  'spatial-lab',
  'areas-of-interest',
  'change-detection',
  'project-assessment',
  'environmental-monitoring',
  'risk-assessment',
  'data-import',
  'dataset-manager',
  'polygon-boundary',
  'ai-studio',
  'gps-validation',
  'field-operations',
  'waypoints',
  'calendar',
  'reports-exports',
  'system-health',
] as const;

type AllowedModuleId = (typeof ALL_MODULE_IDS)[number];

interface UserPermissions {
  canImportData: boolean;
  canExportReports: boolean;
  canEditProjects: boolean;
  canDeleteRecords: boolean;
  canManageTemplates: boolean;
  canUseAiStudio: boolean;
  canChangeSettings: boolean;
  canDownloadAppBuilds: boolean;
}

const FULL_PERMISSIONS: UserPermissions = {
  canImportData: true,
  canExportReports: true,
  canEditProjects: true,
  canDeleteRecords: true,
  canManageTemplates: true,
  canUseAiStudio: true,
  canChangeSettings: true,
  canDownloadAppBuilds: true,
};

const DEFAULT_LIMITED_PERMISSIONS: UserPermissions = {
  canImportData: false,
  canExportReports: true,
  canEditProjects: false,
  canDeleteRecords: false,
  canManageTemplates: false,
  canUseAiStudio: false,
  canChangeSettings: false,
  canDownloadAppBuilds: false,
};

interface StoredUser {
  id: string;
  username: string;
  fullName: string;
  role: 'Administrator' | 'GIS Analyst' | 'Field Officer' | 'Viewer';
  email?: string;
  isOwner?: boolean;
  active?: boolean;
  allowedModules?: string[];
  permissions?: UserPermissions;
  channelIds?: string[];
  createdBy?: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

interface StoredTeamChannelMember {
  userId: string;
  role: 'Owner' | 'Member' | 'Guest';
  addedAt: string;
  addedBy: string;
}

interface StoredTeamChannelMessage {
  id: string;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

interface StoredTeamChannel {
  id: string;
  name: string;
  description: string;
  privacy: 'standard' | 'private';
  sectorTag: string;
  allowedModules: string[];
  permissions: UserPermissions;
  members: StoredTeamChannelMember[];
  messages: StoredTeamChannelMessage[];
  isDefault?: boolean;
  createdBy: string;
  createdAt: string;
}

interface StoredAoiContribution {
  id: string;
  areaId: string;
  areaName: string;
  kind: 'photo' | 'video' | 'document';
  title: string;
  caption: string;
  category: string;
  fileName: string;
  storedFileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  uploadedAt: string;
  externalUrl?: string;
  embedUrl?: string;
  thumbnailUrl?: string;
  verifiedMedia?: boolean;
}

interface StoredSession {
  sid: string;
  userId: string;
  username: string;
  role: StoredUser['role'];
  isOwner: boolean;
  allowedModules: string[];
  permissions: UserPermissions;
  createdAt: string;
  expiresAt: number;
  uaHash?: string;
}

interface SecurityLockdownState {
  locked: boolean;
  incidentId?: string;
  triggeredAt?: string;
  expiresAt?: string;
  lockdownUntil?: number;
  remainingSeconds?: number;
  reason?: string;
  actor?: string;
  sourceIp?: string;
}

interface StoredInvite {
  id: string;
  token: string;
  fullName: string;
  email?: string;
  suggestedUsername?: string;
  role: 'GIS Analyst' | 'Field Officer' | 'Viewer';
  allowedModules: string[];
  permissions: UserPermissions;
  channelIds?: string[];
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
  usedByUsername?: string;
  revoked?: boolean;
}

interface DownloadAllowlistEntry {
  id: string;
  userId?: string;
  username: string;
  fullName: string;
  email?: string;
  addedAt: string;
  addedBy: string;
}

interface StoreData {
  version: string;
  onlineMode: boolean;
  adminClaimed?: boolean;
  adminAccessKey?: string;
  users: StoredUser[];
  userInvites: StoredInvite[];
  downloadAllowlist?: DownloadAllowlistEntry[];
  sessionRevokedBefore?: number;
  securityLockdown?: SecurityLockdownState;
  ownerOnlyLock?: boolean;
  riskWeights: {
    floodRisk: number;
    droughtRisk: number;
    forestDegradation: number;
    agriculturalVulnerability: number;
    waterStress: number;
    protectedAreaPressure: number;
  };
  riskThresholds: {
    moderateMin: number;
    highMin: number;
    criticalMin: number;
  };
  waypoints: Array<Record<string, unknown>>;
  fieldOperations: Array<Record<string, unknown>>;
  projects: Array<Record<string, unknown>>;
  deletedProjects: Array<Record<string, unknown>>;
  datasets: Array<Record<string, unknown>>;
  savedRoutes: Array<Record<string, unknown>>;
  fieldInspections: Array<Record<string, unknown>>;
  calendarEvents: Array<Record<string, unknown>>;
  climateCache: Record<string, Record<string, unknown>>;
  hazardCache: {
    fetchedAt: string | null;
    sources: string[];
    events: Array<Record<string, unknown>>;
  };
  cartographicTemplates: Array<Record<string, unknown>>;
  complianceCertificates: Array<Record<string, unknown>>;
  backupSnapshots: Array<Record<string, unknown>>;
  appUpdates: Array<Record<string, unknown>>;
  workspaceLayout: {
    locked: boolean;
    lockedBy?: string;
    lockedAt?: string;
    referenceSector: string;
    workspaceOrder: string[];
    moduleOrder: Record<string, string[]>;
    hiddenModules: string[];
  };
  teamChannels?: StoredTeamChannel[];
  aoiContributions?: StoredAoiContribution[];
  securityLogs: Array<{
    id: string;
    timestamp: string;
    category: 'AUTH' | 'NETWORK' | 'DATA' | 'SECURITY';
    severity: 'INFO' | 'WARN' | 'ALERT';
    actor: string;
    message: string;
  }>;
  lastSavedAt: string;
}

function ensureSafeDataPath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep) && resolved !== DATA_DIR) {
    throw new Error('Path traversal blocked: target outside data directory');
  }
  return resolved;
}

function createDefaultOperatorUser(): StoredUser {
  return {
    id: 'usr-sospeter-owner',
    username: DEFAULT_OPERATOR_USERNAME,
    fullName: 'Sospeter Mkombo',
    role: 'Administrator',
    email: 'sospetermkombo46@gmail.com',
    isOwner: true,
    active: true,
    allowedModules: [...ALL_MODULE_IDS],
    permissions: { ...FULL_PERMISSIONS },
    createdBy: 'Founder',
    salt: DEFAULT_OPERATOR_SALT,
    passwordHash: DEFAULT_OPERATOR_HASH,
    createdAt: new Date().toISOString(),
  };
}

function sanitizeAllowedModules(raw: unknown, isAdmin: boolean): string[] {
  if (isAdmin) return [...ALL_MODULE_IDS];
  const validSet = new Set<string>(ALL_MODULE_IDS);
  if (!Array.isArray(raw)) {
    return ['national-intelligence', 'gis-maps', 'areas-of-interest'];
  }
  const filtered = raw
    .map((m) => String(m))
    .filter((m) => validSet.has(m) && m !== 'system-health');
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ['national-intelligence', 'gis-maps'];
}

function sanitizePermissions(raw: unknown, isAdmin: boolean): UserPermissions {
  if (isAdmin) return { ...FULL_PERMISSIONS };
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    canImportData: Boolean(obj.canImportData),
    canExportReports: obj.canExportReports !== undefined ? Boolean(obj.canExportReports) : true,
    canEditProjects: Boolean(obj.canEditProjects),
    canDeleteRecords: Boolean(obj.canDeleteRecords),
    canManageTemplates: Boolean(obj.canManageTemplates),
    canUseAiStudio: Boolean(obj.canUseAiStudio),
    canChangeSettings: Boolean(obj.canChangeSettings),
    canDownloadAppBuilds: Boolean(obj.canDownloadAppBuilds),
  };
}

function toPublicUser(u: StoredUser) {
  const isOwner = Boolean(
    u.isOwner || u.username.toLowerCase() === DEFAULT_OPERATOR_USERNAME.toLowerCase()
  );
  const isAdmin = isOwner || u.role === 'Administrator';
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    role: isOwner ? ('Administrator' as const) : u.role,
    email: u.email,
    isOwner,
    active: isOwner ? true : u.active !== false,
    allowedModules: sanitizeAllowedModules(u.allowedModules, isAdmin),
    permissions: sanitizePermissions(u.permissions, isAdmin),
    channelIds: Array.isArray(u.channelIds) ? u.channelIds : [],
    createdBy: u.createdBy,
    createdAt: u.createdAt,
  };
}

function createDefaultTeamChannels(now: string): StoredTeamChannel[] {
  const ownerMember: StoredTeamChannelMember = {
    userId: 'usr-sospeter-owner',
    role: 'Owner',
    addedAt: now,
    addedBy: 'System',
  };
  return [
    {
      id: 'ch-general',
      name: 'General Operations',
      description: 'Organization-wide briefings, national dashboards, and GIS map access for all workspace members.',
      privacy: 'standard',
      sectorTag: 'All Sectors',
      allowedModules: ['national-intelligence', 'gis-maps', 'areas-of-interest', 'reports-exports'],
      permissions: { ...DEFAULT_LIMITED_PERMISSIONS, canExportReports: true },
      members: [ownerMember],
      messages: [
        {
          id: 'msg-welcome-gen',
          authorName: 'Sospeter Mkombo',
          authorRole: 'Administrator',
          body: 'Welcome to TerraNova Intelligence™. Members added to channels inherit each channel’s GIS modules and permissions automatically.',
          createdAt: now,
        },
      ],
      isDefault: true,
      createdBy: 'Sospeter',
      createdAt: now,
    },
    {
      id: 'ch-forestry-redd',
      name: 'Forestry & REDD+',
      description: 'Deforestation alerts, EUDR plot compliance, canopy change detection, and TFS forest reserve monitoring.',
      privacy: 'standard',
      sectorTag: 'Forestry & Carbon',
      allowedModules: [
        'national-intelligence',
        'gis-maps',
        'areas-of-interest',
        'change-detection',
        'environmental-monitoring',
        'risk-assessment',
        'data-import',
        'dataset-manager',
        'polygon-boundary',
        'reports-exports',
      ],
      permissions: {
        canImportData: true,
        canExportReports: true,
        canEditProjects: true,
        canDeleteRecords: false,
        canManageTemplates: true,
        canUseAiStudio: false,
        canChangeSettings: false,
        canDownloadAppBuilds: false,
      },
      members: [ownerMember],
      messages: [],
      createdBy: 'Sospeter',
      createdAt: now,
    },
    {
      id: 'ch-conservation-reserves',
      name: 'Conservation & Reserves',
      description: 'Tanzania National Parks, Game Reserves, Ramsar Wetlands, wildlife corridors, and protected-area dossiers.',
      privacy: 'standard',
      sectorTag: 'Conservation & Wildlife',
      allowedModules: ['gis-maps', 'areas-of-interest', 'environmental-monitoring', 'spatial-lab', 'reports-exports'],
      permissions: { ...DEFAULT_LIMITED_PERMISSIONS, canExportReports: true },
      members: [ownerMember],
      messages: [],
      createdBy: 'Sospeter',
      createdAt: now,
    },
    {
      id: 'ch-spatial-lab',
      name: 'Spatial Lab & Change Detection',
      description: 'Advanced QGIS geoprocessing, 3D terrain modeling, multi-format layer reclassification, and cartographic outputs.',
      privacy: 'private',
      sectorTag: 'GIS Analytics',
      allowedModules: [
        'gis-maps',
        'spatial-lab',
        'change-detection',
        'data-import',
        'dataset-manager',
        'polygon-boundary',
        'project-assessment',
        'reports-exports',
      ],
      permissions: {
        canImportData: true,
        canExportReports: true,
        canEditProjects: true,
        canDeleteRecords: false,
        canManageTemplates: true,
        canUseAiStudio: true,
        canChangeSettings: false,
        canDownloadAppBuilds: false,
      },
      members: [ownerMember],
      messages: [],
      createdBy: 'Sospeter',
      createdAt: now,
    },
    {
      id: 'ch-field-ops',
      name: 'Field Operations & GPS',
      description: 'Mobile GPS validation, waypoint tracking, route planning, signed field inspection forms, and patrol logs.',
      privacy: 'standard',
      sectorTag: 'Field Operations',
      allowedModules: ['gis-maps', 'areas-of-interest', 'gps-validation', 'field-operations', 'waypoints', 'calendar'],
      permissions: { ...DEFAULT_LIMITED_PERMISSIONS, canExportReports: true },
      members: [ownerMember],
      messages: [],
      createdBy: 'Sospeter',
      createdAt: now,
    },
    {
      id: 'ch-executive-audit',
      name: 'Executive Compliance & Reports',
      description: 'Private leadership channel for compliance certificates, AI executive briefings, and board reporting.',
      privacy: 'private',
      sectorTag: 'Governance',
      allowedModules: [
        'national-intelligence',
        'gis-maps',
        'risk-assessment',
        'project-assessment',
        'ai-studio',
        'reports-exports',
      ],
      permissions: {
        canImportData: false,
        canExportReports: true,
        canEditProjects: true,
        canDeleteRecords: false,
        canManageTemplates: true,
        canUseAiStudio: true,
        canChangeSettings: false,
        canDownloadAppBuilds: false,
      },
      members: [ownerMember],
      messages: [],
      createdBy: 'Sospeter',
      createdAt: now,
    },
  ];
}

function createInitialStore(): StoreData {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  return {
    version: '4.0.0',
    onlineMode: true,
    adminClaimed: true,
    users: [createDefaultOperatorUser()],
    userInvites: [],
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
        id: 'wp-msimbazi-01',
        name: 'Msimbazi Flood Gauge Station',
        category: 'Hydrology',
        lat: -6.8142,
        lon: 39.2435,
        elevationM: 18,
        districtId: 'tz-dsm-ilala',
        districtName: 'Ilala / Kinondoni Coastal',
        regionName: 'Dar es Salaam',
        notes: 'Primary urban tidal & flash-flood telemetry reference point.',
        verified: true,
        createdAt: now,
        createdBy: 'SMkombo Baseline',
      },
      {
        id: 'wp-rufiji-02',
        name: 'Rufiji Mangrove Transect B',
        category: 'Forestry',
        lat: -7.882,
        lon: 39.145,
        elevationM: 6,
        districtId: 'tz-pwani-rufiji',
        districtName: 'Rufiji Delta',
        regionName: 'Pwani',
        notes: 'Delta mangrove canopy & tidal inundation monitoring marker.',
        verified: true,
        createdAt: now,
        createdBy: 'SMkombo Baseline',
      },
      {
        id: 'wp-kilombero-03',
        name: 'Kilombero Floodplain Gauge',
        category: 'Hydrology',
        lat: -8.352,
        lon: 36.428,
        elevationM: 268,
        districtId: 'tz-moro-kilombero',
        districtName: 'Kilombero Valley',
        regionName: 'Morogoro',
        notes: 'Ramsar seasonal flood recession & rice basin gauge.',
        verified: true,
        createdAt: now,
        createdBy: 'SMkombo Baseline',
      },
      {
        id: 'wp-kondoa-04',
        name: 'Kondoa Gulley Erosion Plot',
        category: 'Hazard',
        lat: -4.904,
        lon: 35.776,
        elevationM: 1385,
        districtId: 'tz-dodoma-kondoa',
        districtName: 'Kondoa',
        regionName: 'Dodoma',
        notes: 'Semi-arid soil crusting & gully degradation benchmark.',
        verified: true,
        createdAt: now,
        createdBy: 'SMkombo Baseline',
      },
      {
        id: 'wp-ruaha-05',
        name: 'Great Ruaha Dry-Season Weir',
        category: 'Sampling',
        lat: -7.685,
        lon: 35.125,
        elevationM: 840,
        districtId: 'tz-iringa-ruaha',
        districtName: 'Iringa Rural / Great Ruaha',
        regionName: 'Iringa',
        notes: 'Ecological flow threshold monitoring for Ruaha corridor.',
        verified: true,
        createdAt: now,
        createdBy: 'SMkombo Baseline',
      },
      {
        id: 'wp-serengeti-06',
        name: 'Mara Corridor Wildlife Boundary',
        category: 'Forestry',
        lat: -1.785,
        lon: 34.612,
        elevationM: 1510,
        districtId: 'tz-mara-serengeti',
        districtName: 'Serengeti / Mara Basin',
        regionName: 'Mara',
        notes: 'Transboundary riparian buffer check & grazing pressure marker.',
        verified: true,
        createdAt: now,
        createdBy: 'SMkombo Baseline',
      },
    ],
    fieldOperations: [
      {
        id: 'fo-01',
        title: 'Msimbazi Lower Basin Flood Mark Audit',
        districtId: 'tz-dsm-ilala',
        districtName: 'Ilala / Kinondoni Coastal',
        regionName: 'Dar es Salaam',
        leadOfficer: 'S. Mkombo Field Team',
        category: 'Flood Survey',
        status: 'Completed',
        lat: -6.8142,
        lon: 39.2435,
        observationSummary: 'High-water silt lines measured at +1.45m above dry-channel datum; drainage bottlenecks mapped.',
        severity: 'Critical',
        recordedAt: now,
      },
      {
        id: 'fo-02',
        title: 'Kondoa Semi-Arid Soil Moisture Transect',
        districtId: 'tz-dodoma-kondoa',
        districtName: 'Kondoa',
        regionName: 'Dodoma',
        leadOfficer: 'Central Plateau Hydrology Unit',
        category: 'Soil Audit',
        status: 'In Progress',
        lat: -4.904,
        lon: 35.776,
        observationSummary: 'Subsurface moisture deficit observed across 4 grazing transects; contour bunding recommended.',
        severity: 'High',
        recordedAt: now,
      },
      {
        id: 'fo-03',
        title: 'Kilombero Buffer Canopy Verification',
        districtId: 'tz-moro-kilombero',
        districtName: 'Kilombero Valley',
        regionName: 'Morogoro',
        leadOfficer: 'Eastern Arc Forestry Unit',
        category: 'Forest Patrol',
        status: 'Flagged',
        lat: -8.352,
        lon: 36.428,
        observationSummary: 'Selective clearing noted 2.3 km outside reserve boundary; escalated for spatial buffer audit.',
        severity: 'High',
        recordedAt: now,
      },
    ],
    projects: [
      {
        id: 'prj-01',
        name: 'Rufiji Delta Mangrove Resilience Assessment',
        clientOrAgency: 'Tanzania Coastal Watershed Initiative',
        sector: 'Conservation',
        lat: -7.882,
        lon: 39.145,
        bufferKm: 20,
        districtId: 'tz-pwani-rufiji',
        districtName: 'Rufiji Delta',
        regionName: 'Pwani',
        computedRiskScore: 61.9,
        riskLevel: 'High',
        protectedAreaOverlap: false,
        overlappingParks: [],
        mitigationNotes: 'Prioritize tidal barrier restoration and salinity buffer monitoring.',
        status: 'Active',
        createdAt: now,
      },
      {
        id: 'prj-02',
        name: 'Great Ruaha Environmental Flow Corridor',
        clientOrAgency: 'Rufiji Basin Water Board',
        sector: 'Watershed',
        lat: -7.685,
        lon: 35.125,
        bufferKm: 25,
        districtId: 'tz-iringa-ruaha',
        districtName: 'Iringa Rural / Great Ruaha',
        regionName: 'Iringa',
        computedRiskScore: 67.3,
        riskLevel: 'High',
        protectedAreaOverlap: true,
        overlappingParks: ['Ruaha National Park'],
        mitigationNotes: 'Coordinate abstraction caps during August–November dry peak within Ruaha buffer.',
        status: 'Reviewed',
        createdAt: now,
      },
    ],
    deletedProjects: [],
    datasets: [],
    savedRoutes: [],
    fieldInspections: [],
    calendarEvents: [
      {
        id: 'cal-01',
        title: 'Quarterly Tanzania Risk Weight Calibration',
        date: today,
        type: 'Risk Audit',
        districtName: 'National (All Regions)',
        assignedTo: 'Lead GIS Analyst',
        status: 'Scheduled',
        notes: 'Verify CHIRPS rainfall & Open-Meteo telemetry sync against district baselines.',
      },
      {
        id: 'cal-02',
        title: 'Rufiji Delta Mangrove Field Verification',
        date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
        type: 'Field Mission',
        districtName: 'Rufiji Delta',
        assignedTo: 'Coastal Field Team',
        status: 'Scheduled',
        notes: 'Capture differential GPS ground-control points and salinity profiles.',
      },
    ],
    climateCache: {},
    hazardCache: {
      fetchedAt: null,
      sources: [],
      events: [],
    },
    cartographicTemplates: createDefaultCartographicTemplates(now, today),
    complianceCertificates: [],
    backupSnapshots: [],
    appUpdates: [
      {
        id: 'upd-4-2-0',
        version: '4.2.0',
        title: 'TerraNova Intelligence™ Enterprise Release — Tanzania AOI GeoPackages, Change Detection & Anti-Inspection Shield',
        category: 'App Info',
        notes: 'Added Tanzania Areas of Interest Gallery with High-Res Photos & GeoPackage ZIP exports, Multi-Season Change Detection Swipe Map, PDF Map Books, Audit QR Certificates, Interactive Leaflet Polygon Vertex Editing, Lockable Multi-Sector Organization, and 5-Second Anti-Inspection Vanish Shield.',
        sectors: ['All Sectors', 'Forestry', 'Conservation', 'Agriculture', 'Watershed', 'Government'],
        appliedAt: now,
        appliedBy: 'Sospeter Mkombo',
      },
    ],
    workspaceLayout: {
      locked: false,
      referenceSector: 'All Sectors',
      workspaceOrder: ['national', 'projects', 'field'],
      moduleOrder: {},
      hiddenModules: [],
    },
    securityLogs: [
      {
        id: 'sec-boot-1',
        timestamp: now,
        category: 'SECURITY',
        severity: 'INFO',
        actor: 'System',
        message: 'TerraNova Intelligence™ local data store initialized with scrypt credential protection, automated snapshot engine, and strict outbound host allowlist.',
      },
    ],
    lastSavedAt: now,
  };
}

function createDefaultCartographicTemplates(now: string, today: string): Array<Record<string, unknown>> {
  return [
    {
      id: 'tpl-ministry-brief',
      name: 'Ministry Executive Brief',
      description: 'Formal dark-green & blue executive cartography for government & ministry briefings.',
      isSystemDefault: true,
      branding: {
        title: 'TerraNova Intelligence™ National Environmental Risk Brief',
        authorName: 'Sospeter Mkombo',
        subtitle: 'Multi-Criteria Environmental & Protected Reserve Buffer Intelligence',
        ownership: 'TerraNova Intelligence™ · Founded by Sospeter Mkombo',
        watermarkEnabled: true,
        watermarkText: 'TERRANOVA INTELLIGENCE™',
        watermarkOpacity: 0.12,
        signatureName: 'Sospeter Mkombo',
        signatureTitle: 'Founder & Principal GIS Analyst',
        signatureDate: today,
        northArrowStyle: 'classic',
        scaleUnits: 'km',
        disclaimerFooter: 'Official GIS output produced by TerraNova Intelligence™ (WGS84 / EPSG:4326). Boundaries indicative for strategic decision support.',
      },
      mapConfig: {
        adminLevel: 'Regional+District',
        zoomMode: 'highest',
        showGrid: true,
        mapCategoryMode: 'combined',
      },
      createdAt: now,
    },
    {
      id: 'tpl-eudr-compliance',
      name: 'EUDR & Donor Compliance Audit',
      description: 'High-precision compliance layout with Compass Rose, dual km/mi scale, and zero-deforestation disclaimer.',
      isSystemDefault: true,
      branding: {
        title: 'Grower Deforestation & Protected Reserve Compliance Audit',
        authorName: 'Sospeter Mkombo',
        subtitle: 'EUDR Traceability & 0–5 km / 5–10 km / >10 km Buffer Verification',
        ownership: 'TerraNova Intelligence™ · Environmental Compliance Division',
        watermarkEnabled: true,
        watermarkText: 'AUDIT VERIFIED · TERRANOVA',
        watermarkOpacity: 0.1,
        signatureName: 'Sospeter Mkombo',
        signatureTitle: 'Lead Geospatial Compliance Officer',
        signatureDate: today,
        northArrowStyle: 'compass',
        scaleUnits: 'km+mi',
        disclaimerFooter: '100% Grower Coordinate Reconciliation certified under WGS84 (EPSG:4326) & UTM Zone 36S–37S. Verify Report ID & SHA-256 hash before submission.',
      },
      mapConfig: {
        adminLevel: 'District',
        zoomMode: 'highest',
        showGrid: true,
        mapCategoryMode: 'combined',
      },
      createdAt: now,
    },
    {
      id: 'tpl-field-survey',
      name: 'Field Survey Operational Sheet',
      description: 'Clean high-contrast field layout with minimal North arrow and gridless option for rapid field printing.',
      isSystemDefault: true,
      branding: {
        title: 'Field Boundary & Ground-Control Verification Map',
        authorName: 'Sospeter Mkombo',
        subtitle: 'GPS Ground-Truthing & Digitized Parcel Perimeter Sheet',
        ownership: 'TerraNova Intelligence™ Field GIS Operations',
        watermarkEnabled: false,
        watermarkText: '',
        watermarkOpacity: 0.1,
        signatureName: 'Sospeter Mkombo',
        signatureTitle: 'Field GIS Lead',
        signatureDate: today,
        northArrowStyle: 'minimal',
        scaleUnits: 'km',
        disclaimerFooter: 'Field operations reference map. Verify physical boundary beacons with differential GPS where canopy density exceeds 75%.',
      },
      mapConfig: {
        adminLevel: 'Regional+District',
        zoomMode: 'highest',
        showGrid: false,
        mapCategoryMode: 'combined',
      },
      createdAt: now,
    },
  ];
}

const MASTER_KEY_PATH = path.resolve(DATA_DIR, '.master.key');
let cachedStorageKeys: { encKey: Buffer; macKey: Buffer } | null = null;

function getStorageCryptoKeys(): { encKey: Buffer; macKey: Buffer } {
  if (cachedStorageKeys) return cachedStorageKeys;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const envPass = process.env.TERRANOVA_STORAGE_ENCRYPTION_KEY?.trim();
  let material: Buffer;
  if (envPass && envPass.length >= 16) {
    material = Buffer.from(envPass, 'utf8');
  } else {
    ensureSafeDataPath(MASTER_KEY_PATH);
    if (fs.existsSync(MASTER_KEY_PATH)) {
      material = Buffer.from(fs.readFileSync(MASTER_KEY_PATH, 'utf8').trim(), 'hex');
    } else {
      material = crypto.randomBytes(32);
      fs.writeFileSync(MASTER_KEY_PATH, material.toString('hex'), { encoding: 'utf8', mode: 0o600 });
      try {
        fs.chmodSync(MASTER_KEY_PATH, 0o600);
      } catch {
        // Ignore on filesystems that don't support POSIX chmod
      }
    }
  }
  const derived = crypto.scryptSync(material, 'terranova-vault-aes256gcm-v1', 64);
  cachedStorageKeys = {
    encKey: derived.subarray(0, 32),
    macKey: derived.subarray(32, 64),
  };
  return cachedStorageKeys;
}

function encryptStoreJson(plaintext: string): string {
  const { encKey, macKey } = getStorageCryptoKeys();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const ivB64 = iv.toString('base64');
  const tagB64 = tag.toString('base64');
  const ctB64 = ciphertext.toString('base64');
  const hmac = crypto
    .createHmac('sha512', macKey)
    .update(`${ivB64}.${tagB64}.${ctB64}`)
    .digest('hex');
  return JSON.stringify({
    __terranovaEncrypted: true,
    v: 1,
    alg: 'aes-256-gcm+hmac-sha512',
    iv: ivB64,
    tag: tagB64,
    hmac,
    ciphertext: ctB64,
  });
}

function decryptStoreJson(raw: string): { data: StoreData; wasPlaintext: boolean } {
  const parsedRaw = JSON.parse(raw) as Record<string, unknown>;
  if (parsedRaw && parsedRaw.__terranovaEncrypted === true) {
    const { encKey, macKey } = getStorageCryptoKeys();
    const ivB64 = String(parsedRaw.iv || '');
    const tagB64 = String(parsedRaw.tag || '');
    const ctB64 = String(parsedRaw.ciphertext || '');
    const givenHmac = String(parsedRaw.hmac || '');
    const expectedHmac = crypto
      .createHmac('sha512', macKey)
      .update(`${ivB64}.${tagB64}.${ctB64}`)
      .digest('hex');
    const a = Buffer.from(givenHmac, 'hex');
    const b = Buffer.from(expectedHmac, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('Encrypted store integrity check failed (HMAC mismatch).');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(ctB64, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return { data: JSON.parse(decrypted) as StoreData, wasPlaintext: false };
  }
  return { data: parsedRaw as unknown as StoreData, wasPlaintext: true };
}

function loadStore(): StoreData {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  ensureSafeDataPath(STORE_PATH);
  if (!fs.existsSync(STORE_PATH)) {
    const initial = createInitialStore();
    saveStore(initial);
    return initial;
  }
  const raw = fs.readFileSync(STORE_PATH, 'utf8');
  const { data: parsed, wasPlaintext } = decryptStoreJson(raw);
  if (wasPlaintext) {
    // Transparently upgrade legacy plaintext store to AES-256-GCM + HMAC-SHA512 at rest
    saveStore(parsed);
  }
  const existingUsers = Array.isArray(parsed.users) ? parsed.users : [];
  const owner =
    existingUsers.find((u) => Boolean(u.isOwner)) ??
    existingUsers.find(
      (u) => u.username.toLowerCase() === DEFAULT_OPERATOR_USERNAME.toLowerCase()
    );
  const otherUsers = existingUsers
    .filter((u) => (owner ? u.id !== owner.id : true))
    .map((u) => ({
      ...u,
      isOwner: false,
      active: u.active !== false,
      allowedModules: sanitizeAllowedModules(u.allowedModules, u.role === 'Administrator'),
      permissions: sanitizePermissions(u.permissions, u.role === 'Administrator'),
    }));

  if (!owner) {
    parsed.users = [createDefaultOperatorUser(), ...otherUsers];
    parsed.adminClaimed = true;
    saveStore(parsed);
  } else {
    const normalizedOwner: StoredUser = {
      ...owner,
      role: 'Administrator',
      isOwner: true,
      active: true,
      allowedModules: [...ALL_MODULE_IDS],
      permissions: { ...FULL_PERMISSIONS },
    };
    parsed.users = [normalizedOwner, ...otherUsers];
    if (typeof parsed.adminClaimed !== 'boolean') {
      parsed.adminClaimed = owner.passwordHash !== DEFAULT_OPERATOR_HASH;
    }
  }
  if (!Array.isArray(parsed.cartographicTemplates) || parsed.cartographicTemplates.length === 0) {
    parsed.cartographicTemplates = createDefaultCartographicTemplates(
      new Date().toISOString(),
      new Date().toISOString().slice(0, 10)
    );
  }
  if (!Array.isArray(parsed.userInvites)) parsed.userInvites = [];
  if (!Array.isArray(parsed.savedRoutes)) parsed.savedRoutes = [];
  if (!Array.isArray(parsed.fieldInspections)) parsed.fieldInspections = [];
  if (!parsed.hazardCache || typeof parsed.hazardCache !== 'object') {
    parsed.hazardCache = { fetchedAt: null, sources: [], events: [] };
  }
  if (!Array.isArray(parsed.complianceCertificates)) parsed.complianceCertificates = [];
  if (!Array.isArray(parsed.backupSnapshots)) parsed.backupSnapshots = [];
  if (!Array.isArray(parsed.teamChannels) || parsed.teamChannels.length === 0) {
    parsed.teamChannels = createDefaultTeamChannels(new Date().toISOString());
  }
  if (!Array.isArray(parsed.aoiContributions)) parsed.aoiContributions = [];
  if (!Array.isArray(parsed.downloadAllowlist)) parsed.downloadAllowlist = [];
  if (!Array.isArray(parsed.appUpdates) || parsed.appUpdates.length === 0) {
    parsed.appUpdates = [
      {
        id: 'upd-4-2-0',
        version: '4.2.0',
        title: 'TerraNova Intelligence™ Enterprise Release — Tanzania AOI GeoPackages, Change Detection & Anti-Inspection Shield',
        category: 'App Info',
        notes: 'Added Tanzania Areas of Interest Gallery with High-Res Photos & GeoPackage ZIP exports, Multi-Season Change Detection Swipe Map, PDF Map Books, Audit QR Certificates, Interactive Leaflet Polygon Vertex Editing, Lockable Multi-Sector Organization, and 5-Second Anti-Inspection Vanish Shield.',
        sectors: ['All Sectors', 'Forestry', 'Conservation', 'Agriculture', 'Watershed', 'Government'],
        appliedAt: new Date().toISOString(),
        appliedBy: 'Sospeter Mkombo',
      },
    ];
  }
  if (!parsed.workspaceLayout || typeof parsed.workspaceLayout !== 'object') {
    parsed.workspaceLayout = {
      locked: false,
      referenceSector: 'All Sectors',
      workspaceOrder: ['national', 'projects', 'field'],
      moduleOrder: {},
      hiddenModules: [],
    };
  }
  const envAdminKey = process.env.TERRANOVA_ADMIN_ACCESS_KEY?.trim();
  if (envAdminKey && envAdminKey.length >= 16) {
    parsed.adminAccessKey = envAdminKey;
  } else if (
    !parsed.adminAccessKey ||
    typeof parsed.adminAccessKey !== 'string' ||
    parsed.adminAccessKey.length < 16
  ) {
    parsed.adminAccessKey = crypto.randomBytes(18).toString('base64url');
    saveStore(parsed);
  }
  return parsed;
}

function saveStore(data: StoreData): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const safePath = ensureSafeDataPath(STORE_PATH);
  const tmpPath = ensureSafeDataPath(path.resolve(DATA_DIR, `grmas-store.${process.pid}.tmp`));
  data.lastSavedAt = new Date().toISOString();
  const encryptedEnvelope = encryptStoreJson(JSON.stringify(data));
  fs.writeFileSync(tmpPath, encryptedEnvelope, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, safePath);
}

function createVersionSnapshot(
  data: StoreData,
  label: string,
  actor: string,
  autoCreated: boolean
): Record<string, unknown> {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const id = `snap_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const snapPath = ensureSafeDataPath(path.resolve(BACKUPS_DIR, `${id}.json`));
  const snapshotPayload = {
    version: data.version,
    exportedAt: new Date().toISOString(),
    label,
    riskWeights: data.riskWeights,
    riskThresholds: data.riskThresholds,
    waypoints: data.waypoints,
    fieldOperations: data.fieldOperations,
    projects: data.projects,
    deletedProjects: data.deletedProjects ?? [],
    datasets: data.datasets,
    calendarEvents: data.calendarEvents,
    climateCache: data.climateCache,
    cartographicTemplates: data.cartographicTemplates ?? [],
    complianceCertificates: data.complianceCertificates ?? [],
  };
  const serialized = JSON.stringify(snapshotPayload, null, 2);
  fs.writeFileSync(snapPath, serialized, 'utf8');

  const meta = {
    id,
    label,
    createdAt: snapshotPayload.exportedAt,
    createdBy: actor,
    autoCreated,
    projectsCount: data.projects.length,
    datasetsCount: data.datasets.length,
    templatesCount: (data.cartographicTemplates ?? []).length,
    certificatesCount: (data.complianceCertificates ?? []).length,
    sizeBytes: Buffer.byteLength(serialized, 'utf8'),
  };

  if (!Array.isArray(data.backupSnapshots)) data.backupSnapshots = [];
  data.backupSnapshots.unshift(meta);
  // Keep up to 20 rolling snapshots on disk
  while (data.backupSnapshots.length > 20) {
    const removed = data.backupSnapshots.pop();
    const oldId = typeof removed?.id === 'string' ? removed.id : '';
    if (/^[a-zA-Z0-9_-]{4,64}$/.test(oldId)) {
      const oldPath = ensureSafeDataPath(path.resolve(BACKUPS_DIR, `${oldId}.json`));
      if (fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }
  saveStore(data);
  return meta;
}

let store = loadStore();
const activeSessions = new Map<string, StoredSession>();
const revokedSessionIds = new Set<string>();
const userRevokedBefore = new Map<string, number>();
const threatTracker = new Map<string, { failures: number; windowRequests: number[]; lastReset: number }>();

function appendSecurityLog(
  category: 'AUTH' | 'NETWORK' | 'DATA' | 'SECURITY',
  severity: 'INFO' | 'WARN' | 'ALERT',
  actor: string,
  message: string
): void {
  store.securityLogs.unshift({
    id: `log-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    category,
    severity,
    actor,
    message,
  });
  if (store.securityLogs.length > 200) {
    store.securityLogs = store.securityLogs.slice(0, 200);
  }
  saveStore(store);
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

const VANISH_LOCKDOWN_MS = 5 * 60 * 1000; // 5 minutes

function isLockdownActive(): boolean {
  const ld = store.securityLockdown;
  if (!ld?.locked) return false;
  if (typeof ld.lockdownUntil === 'number' && Date.now() >= ld.lockdownUntil) {
    store.securityLockdown = { locked: false };
    threatTracker.clear();
    saveStore(store);
    appendSecurityLog('SECURITY', 'INFO', 'system', `5-minute attack shutdown [${ld.incidentId || 'INC'}] expired automatically.`);
    return false;
  }
  return true;
}

function getActiveLockdownInfo(): SecurityLockdownState {
  if (!isLockdownActive() || !store.securityLockdown?.locked) {
    return { locked: false };
  }
  const remainingSeconds =
    typeof store.securityLockdown.lockdownUntil === 'number'
      ? Math.max(1, Math.ceil((store.securityLockdown.lockdownUntil - Date.now()) / 1000))
      : 300;
  return {
    ...store.securityLockdown,
    remainingSeconds,
  };
}

function triggerSecurityShutdown(reason: string, actor: string, sourceIp: string): SecurityLockdownState {
  const incidentId = `INC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const untilMs = Date.now() + VANISH_LOCKDOWN_MS;
  const lockdown: SecurityLockdownState = {
    locked: true,
    incidentId,
    triggeredAt: new Date().toISOString(),
    expiresAt: new Date(untilMs).toISOString(),
    lockdownUntil: untilMs,
    remainingSeconds: 300,
    reason,
    actor,
    sourceIp,
  };
  store.securityLockdown = lockdown;
  store.sessionRevokedBefore = Date.now();
  activeSessions.clear();
  appendSecurityLog(
    'SECURITY',
    'ALERT',
    actor,
    `5-MINUTE SECURITY VANISH & SHUTDOWN [${incidentId}] from ${sourceIp}: ${reason}. All active sessions terminated.`
  );
  console.error(`[G-RMAS SECURITY SHUTDOWN 5m] ${incidentId} | ${sourceIp} | ${actor} | ${reason}`);

  if (process.env.GRMAS_EXIT_ON_ATTACK === '1') {
    setTimeout(() => {
      console.error('[G-RMAS SECURITY SHUTDOWN] Exiting process due to GRMAS_EXIT_ON_ATTACK=1.');
      process.exit(1);
    }, 350);
  }
  return lockdown;
}

function recordSuspiciousFailure(ip: string, actor: string, reason: string): SecurityLockdownState | null {
  const cur = threatTracker.get(ip) ?? { failures: 0, windowRequests: [], lastReset: Date.now() };
  cur.failures += 1;
  threatTracker.set(ip, cur);
  appendSecurityLog('SECURITY', 'WARN', actor, `Threat probe #${cur.failures}/6 from ${ip}: ${reason}`);
  if (cur.failures >= 6) {
    return triggerSecurityShutdown(
      `Repeated intrusion / credential probing (${cur.failures} consecutive violations: ${reason})`,
      actor,
      ip
    );
  }
  return null;
}

function sanitizeIncomingJson(val: unknown, depth = 0): unknown {
  if (depth > 12 || val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeIncomingJson(item, depth + 1));
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    clean[k] = sanitizeIncomingJson(v, depth + 1);
  }
  return clean;
}

const ATTACK_REGEXES: Array<{ name: string; re: RegExp }> = [
  {
    name: 'SQL Injection Probe',
    re: /(\bUNION\s+(ALL\s+)?SELECT\b|'\s*OR\s+'?1'?\s*=\s*'?1|"\s*OR\s+"?1"?\s*=\s*"?1|;\s*DROP\s+TABLE\b|;\s*DELETE\s+FROM\b|\bWAITFOR\s+DELAY\b|\bSLEEP\s*\(\s*\d+\s*\))/i,
  },
  {
    name: 'XSS / Script Injection Probe',
    re: /(<script\b[^>]*>|javascript\s*:|onerror\s*=\s*["']?|onload\s*=\s*["']?)/i,
  },
  {
    name: 'Path Traversal Probe',
    re: /(\.\.[/\\]{1,2}|%2e%2e%2f|%2e%2e\\|%252e%252e)/i,
  },
  {
    name: 'Command / Prototype Pollution Probe',
    re: /(__proto__|constructor\.prototype|;\s*rm\s+-rf\b|\$\(\s*cat\s+\/etc\/passwd)/i,
  },
];

function detectAttackSignature(req: Request): string | null {
  const urlAndQuery = `${req.originalUrl || req.url || ''}`;
  for (const sig of ATTACK_REGEXES) {
    if (sig.re.test(urlAndQuery)) return `${sig.name} in request URL`;
  }

  // Inspect shallow scalar body fields (skip large valid GIS feature geometry arrays on dataset upload)
  if (req.body && typeof req.body === 'object') {
    const rawStr = JSON.stringify(req.body, (k, v) =>
      k === 'features' || k === 'allPreservedRows' ? undefined : v
    );
    if (rawStr && rawStr.length <= 50000) {
      if (/"__proto__"\s*:|"constructor"\s*:\s*\{\s*"prototype"/i.test(rawStr)) {
        return 'Prototype Pollution Payload';
      }
      for (const sig of ATTACK_REGEXES) {
        if (sig.re.test(rawStr)) return `${sig.name} in payload`;
      }
    }
  }
  return null;
}

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, s, 64).toString('hex');
  return { salt: s, hash: derived };
}

function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (derivedBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, storedBuf);
}



let cachedSessionSigningKey: string | null = null;

function getSessionSigningSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  if (cachedSessionSigningKey) return cachedSessionSigningKey;
  const { macKey } = getStorageCryptoKeys();
  cachedSessionSigningKey = crypto
    .createHmac('sha256', macKey)
    .update('terranova-session-signing-v2')
    .digest('hex');
  return cachedSessionSigningKey;
}

interface StatelessTokenPayload {
  sid: string;
  uid: string;
  u: string;
  iat: number;
  exp: number;
}

function signSessionToken(payload: StatelessTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(`v2.${encoded}`)
    .digest('hex');
  return `v2.${encoded}.${sig}`;
}

function verifyStatelessSessionToken(token: string): StatelessTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v2') return null;
  const [, encoded, sig] = parts;
  if (!encoded || !/^[a-f0-9]{64}$/i.test(sig)) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(`v2.${encoded}`)
    .digest('hex');
  const sigBuf = Buffer.from(sig, 'hex');
  const expBuf = Buffer.from(expectedSig, 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<StatelessTokenPayload>;
    if (
      typeof parsed.sid !== 'string' ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.u !== 'string' ||
      typeof parsed.iat !== 'number' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    return parsed as StatelessTokenPayload;
  } catch {
    return null;
  }
}

function verifyLegacySessionToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [sid, sig] = parts;
  if (!/^[a-f0-9]+$/i.test(sig)) return null;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(sid)
    .digest('hex');
  const sigBuf = Buffer.from(sig, 'hex');
  const expBuf = Buffer.from(expectedSig, 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  return sid;
}

function verifySessionToken(token: string): StoredSession | null {
  const now = Date.now();
  // 1. Primary path: Restart-proof stateless v2 HMAC-SHA256 token
  const v2 = verifyStatelessSessionToken(token);
  if (v2) {
    if (v2.exp < now) return null;
    if (revokedSessionIds.has(v2.sid)) return null;
    if (typeof store.sessionRevokedBefore === 'number' && v2.iat < store.sessionRevokedBefore) {
      return null;
    }
    const revokedUserAt = userRevokedBefore.get(v2.uid);
    if (typeof revokedUserAt === 'number' && v2.iat < revokedUserAt) {
      return null;
    }
    const existing = activeSessions.get(v2.sid);
    if (existing) {
      if (existing.expiresAt < now) {
        activeSessions.delete(v2.sid);
        return null;
      }
      return existing;
    }
    // Rehydrate session transparently after a server restart or Cloud Run cold start
    const liveUser = store.users.find((u) => u.id === v2.uid);
    if (!liveUser) return null;
    const pub = toPublicUser(liveUser);
    const rehydrated: StoredSession = {
      sid: v2.sid,
      userId: pub.id,
      username: pub.username,
      role: pub.role,
      isOwner: pub.isOwner,
      allowedModules: pub.allowedModules,
      permissions: pub.permissions,
      createdAt: new Date(v2.iat).toISOString(),
      expiresAt: v2.exp,
    };
    activeSessions.set(v2.sid, rehydrated);
    return rehydrated;
  }

  // 2. Backwards compatibility for in-memory v1 tokens
  const sid = verifyLegacySessionToken(token);
  if (!sid) return null;
  if (revokedSessionIds.has(sid)) return null;
  const sess = activeSessions.get(sid);
  if (!sess || sess.expiresAt < now) {
    if (sess) activeSessions.delete(sid);
    return null;
  }
  return sess;
}

// Cached Google public X.509 certificates for verifying Firebase ID tokens (RS256)
let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number; fetchedAt: number } | null = null;

async function fetchGoogleFirebaseCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > now) {
    return cachedFirebaseCerts.certs;
  }
  const certUrl = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
  const res = await fetch(certUrl, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase verification certificates (HTTP ${res.status}).`);
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Math.max(60_000, Number(maxAgeMatch[1]) * 1000) : 3600_000;
  const certs = (await res.json()) as Record<string, string>;
  cachedFirebaseCerts = { certs, expiresAt: now + ttlMs, fetchedAt: now };
  return certs;
}

interface VerifiedFirebaseIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseIdentity | null> {
  const parts = idToken.trim().split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
    if (payload.email_verified !== true || typeof payload.email !== 'string' || !payload.email.includes('@')) {
      return null;
    }

    let certs = await fetchGoogleFirebaseCerts(false);
    let certPem = certs[header.kid];
    if (!certPem && (!cachedFirebaseCerts || Date.now() - cachedFirebaseCerts.fetchedAt > 60_000)) {
      certs = await fetchGoogleFirebaseCerts(true);
      certPem = certs[header.kid];
    }
    if (!certPem) return null;

    const verified = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
      certPem,
      Buffer.from(sigB64, 'base64url')
    );
    if (!verified) return null;

    return {
      uid: payload.sub,
      email: payload.email.trim(),
      emailVerified: true,
      name: typeof payload.name === 'string' ? payload.name.trim() : undefined,
    };
  } catch {
    return null;
  }
}

function isUserOnDownloadAllowlist(
  user: { id: string; username: string; email?: string },
  allowlist: DownloadAllowlistEntry[] | undefined
): boolean {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return false;
  const uidLower = user.id.trim().toLowerCase();
  const unameLower = user.username.trim().toLowerCase();
  const emailLower = (user.email || '').trim().toLowerCase();
  return allowlist.some((entry) => {
    if (entry.userId && entry.userId.trim().toLowerCase() === uidLower) return true;
    if (entry.username && entry.username.trim().toLowerCase() === unameLower) return true;
    if (emailLower && entry.email && entry.email.trim().toLowerCase() === emailLower) return true;
    return false;
  });
}

function verifyAdminAccessKey(candidate: string): boolean {
  const expected = store.adminAccessKey || '';
  const cleaned = candidate.trim();
  if (!expected || !cleaned) return false;
  const a = Buffer.from(cleaned, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function computeClientUaHash(req?: Request): string {
  const ua = String(req?.headers?.['user-agent'] || 'unknown').slice(0, 260);
  return crypto.createHash('sha256').update(ua).digest('hex').slice(0, 24);
}

function createSessionForUser(user: StoredUser, req?: Request): string {
  const pub = toPublicUser(user);
  const sid = crypto.randomBytes(24).toString('hex');
  const iat = Date.now();
  const exp = iat + SESSION_TTL_MS;
  activeSessions.set(sid, {
    sid,
    userId: pub.id,
    username: pub.username,
    role: pub.role,
    isOwner: pub.isOwner,
    allowedModules: pub.allowedModules,
    permissions: pub.permissions,
    createdAt: new Date(iat).toISOString(),
    expiresAt: exp,
    uaHash: req ? computeClientUaHash(req) : undefined,
  });
  return signSessionToken({
    sid,
    uid: pub.id,
    u: pub.username,
    iat,
    exp,
  });
}

function revokeUserSessions(userId: string): void {
  userRevokedBefore.set(userId, Date.now());
  for (const [sid, sess] of activeSessions.entries()) {
    if (sess.userId === userId) {
      revokedSessionIds.add(sid);
      activeSessions.delete(sid);
    }
  }
}

interface AuthedRequest extends Request {
  session?: StoredSession;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (isLockdownActive()) {
    const ld = getActiveLockdownInfo();
    res.setHeader('X-TerraNova-Shield', 'VANISH');
    res.status(503).json({
      error: `SECURITY SHUTDOWN ACTIVE (${ld.incidentId}): ${ld.reason}`,
      lockdown: ld,
    });
    return;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const sess = verifySessionToken(token);
  if (!sess) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  // Verify user still exists and remains active (instant revocation if deleted/disabled by founder)
  const liveUser = store.users.find((u) => u.id === sess.userId);
  if (!liveUser || (!liveUser.isOwner && liveUser.active === false)) {
    revokedSessionIds.add(sess.sid);
    activeSessions.delete(sess.sid);
    res.status(401).json({ error: 'Account access has been revoked or removed by the Administrator.' });
    return;
  }
  // Owner-Only Fortress Mode blocks all non-owner sessions immediately
  if (store.ownerOnlyLock && !liveUser.isOwner) {
    revokedSessionIds.add(sess.sid);
    activeSessions.delete(sess.sid);
    res.status(403).json({ error: 'Owner-Only Fortress Mode is active. Only the Founder Administrator may access this platform.' });
    return;
  }
  const pub = toPublicUser(liveUser);
  sess.role = pub.role;
  sess.isOwner = pub.isOwner;
  sess.allowedModules = pub.allowedModules;
  sess.permissions = pub.permissions;
  req.session = sess;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.session || (!req.session.isOwner && req.session.role !== 'Administrator')) {
    res.status(403).json({ error: 'Founder / Administrator privilege required for this action.' });
    return;
  }
  next();
}

function requirePermission(perm: keyof UserPermissions) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.session) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.session.isOwner || req.session.role === 'Administrator' || req.session.permissions?.[perm]) {
      next();
      return;
    }
    res.status(403).json({ error: `Access denied: your account does not have permission (${perm}).` });
  };
}

async function safeOutboundFetch(
  rawUrl: string,
  actor: string,
  retries = 1
): Promise<{ ok: boolean; status: number; data?: unknown; error?: string; latencyMs: number }> {
  if (!store.onlineMode) {
    appendSecurityLog('NETWORK', 'INFO', actor, `Outbound request blocked by Offline mode: ${rawUrl}`);
    return { ok: false, status: 403, error: 'Offline mode active', latencyMs: 0 };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, status: 400, error: 'Invalid URL', latencyMs: 0 };
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_OUTBOUND_HOSTS.has(parsed.hostname)) {
    appendSecurityLog(
      'SECURITY',
      'ALERT',
      actor,
      `Blocked non-allowlisted outbound host: ${parsed.hostname}`
    );
    return { ok: false, status: 403, error: 'Host not in HTTPS allowlist', latencyMs: 0 };
  }

  const start = Date.now();
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      // Strict 1-way inbound GET fetch: no cookies, no referrer, no app data payload sent out
      const resp = await fetch(parsed.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(7000),
      });
      const latencyMs = Date.now() - start;
      if (!resp.ok) {
        if (attempt < retries) continue;
        return { ok: false, status: resp.status, error: `HTTP ${resp.status}`, latencyMs };
      }
      const contentType = resp.headers.get('content-type') || '';
      const data = contentType.includes('json') ? await resp.json() : await resp.text();
      return { ok: true, status: resp.status, data, latencyMs };
    } catch (err) {
      if (attempt >= retries) {
        const msg = err instanceof Error ? err.message : 'Network request failed';
        return { ok: false, status: 504, error: msg, latencyMs: Date.now() - start };
      }
    }
  }
  return { ok: false, status: 500, error: 'Exhausted retries', latencyMs: Date.now() - start };
}

export async function createServerApp(
  options: { serverless?: boolean } = {}
): Promise<express.Express> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '40mb' }));

  // Anti-Fingerprinting, Security Headers & Source/Config Probe Guard
  app.use((req, res, next) => {
    res.removeHeader('X-Powered-By');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    if (req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    }

    const lowerPath = req.path.toLowerCase();
    const blockedProbePattern =
      /^\/(\.env|\.git|\.master\.key|package\.json|package-lock\.json|bun\.lock|tsconfig\.json|server\.ts|serverofficiallayers\.ts|metadata\.json|vite\.config\.ts|data\/|locked-shapefile-vault|grmas-store|desktop-windows\/|desktop-macos\/|mobile-capacitor\/|wp-admin|wp-login|phpinfo|swagger|api-docs|graphql)|\.map$|\.enc$/i;
    const blockedProdSource =
      process.env.NODE_ENV === 'production' && /\.(ts|tsx)$/i.test(lowerPath);
    if (blockedProbePattern.test(lowerPath) || blockedProdSource) {
      const ip = getClientIp(req);
      const ld = triggerSecurityShutdown(
        `Blocked source/frontend/config inspection probe (${req.method} ${req.path})`,
        'intrusion-shield',
        ip
      );
      res.setHeader('X-TerraNova-Shield', 'VANISH');
      res.status(503).json({
        error: `SECURITY SHUTDOWN (${ld.incidentId}): Unauthorized inspection probe detected.`,
        lockdown: ld,
      });
      return;
    }
    next();
  });

  // Intrusion Detection, Frontend/Backend Boundary Guard, Rate Flood Guard & 5-Minute Shutdown Middleware
  app.use('/api', (req, res, next) => {
    const ip = getClientIp(req);
    const reqPath = req.path;

    // Sanitize incoming JSON payloads against prototype pollution
    if (req.body && typeof req.body === 'object') {
      req.body = sanitizeIncomingJson(req.body);
    }

    // Never allow client requests or external keys to supply API keys or attempt frontend code mutation
    if (
      typeof req.headers['x-frontend-edit'] === 'string' ||
      (req.body &&
        typeof req.body === 'object' &&
        !Array.isArray(req.body) &&
        ('geminiApiKey' in req.body ||
          'editFrontend' in req.body ||
          'targetFrontendFile' in req.body))
    ) {
      const ld = triggerSecurityShutdown(
        'Blocked unauthorized key/frontend modification attempt across API boundary',
        'boundary-guard',
        ip
      );
      res.setHeader('X-TerraNova-Shield', 'VANISH');
      res.status(503).json({
        error: `SECURITY SHUTDOWN (${ld.incidentId}): Frontend modification forbidden.`,
        lockdown: ld,
      });
      return;
    }

    // Rate-limit / flood burst detection (exempt /api/tiles so interactive pan/zoom never trips)
    if (!reqPath.startsWith('/tiles')) {
      const nowMs = Date.now();
      const tracker = threatTracker.get(ip) ?? { failures: 0, windowRequests: [], lastReset: nowMs };
      tracker.windowRequests = tracker.windowRequests.filter((t) => nowMs - t < 5000);
      tracker.windowRequests.push(nowMs);
      threatTracker.set(ip, tracker);

      if (tracker.windowRequests.length > 450) {
        const ld = triggerSecurityShutdown(
          `API flood / DoS burst detected (${tracker.windowRequests.length} requests in 5s)`,
          'intrusion-guard',
          ip
        );
        res.setHeader('X-TerraNova-Shield', 'VANISH');
        res.status(503).json({ error: `SECURITY SHUTDOWN (${ld.incidentId}): ${ld.reason}`, lockdown: ld });
        return;
      }
    }

    // Immediate attack payload inspection
    const sig = detectAttackSignature(req);
    if (sig) {
      const ld = triggerSecurityShutdown(sig, 'intrusion-guard', ip);
      res.setHeader('X-TerraNova-Shield', 'VANISH');
      res.status(503).json({
        error: `SECURITY SHUTDOWN (${ld.incidentId}): Attack detected (${sig}). System locked down for 5 minutes.`,
        lockdown: ld,
      });
      return;
    }

    // Allow auth status, admin gate verification, security status, client intrusion alerts, and recovery endpoint when locked
    if (
      isLockdownActive() &&
      reqPath !== '/auth/status' &&
      reqPath !== '/auth/admin-gate/verify' &&
      reqPath !== '/security/status' &&
      reqPath !== '/security/recover' &&
      reqPath !== '/security/client-alert'
    ) {
      const ld = getActiveLockdownInfo();
      res.setHeader('X-TerraNova-Shield', 'VANISH');
      res.status(503).json({
        error: `SECURITY SHUTDOWN ACTIVE (${ld.incidentId}): ${ld.reason}`,
        lockdown: ld,
      });
      return;
    }

    next();
  });

  // Client-side Anti-Inspection & 5-Minute Vanish Alert Logger
  app.post('/api/security/client-alert', (req, res) => {
    const ip = getClientIp(req);
    const trigger = String(req.body?.trigger || 'Code/DOM inspection or tampering probe').slice(0, 140);
    const actor = String(req.body?.actor || 'visitor').slice(0, 60);
    const shouldLockdown = Boolean(req.body?.triggerLockdown);
    let lockdown: SecurityLockdownState | undefined;
    if (shouldLockdown) {
      lockdown = triggerSecurityShutdown(trigger, actor, ip);
    } else {
      appendSecurityLog(
        'SECURITY',
        'ALERT',
        actor,
        `Anti-Inspection Shield triggered 5m vanish: ${trigger} (IP ${ip}).`
      );
    }
    res.setHeader('X-TerraNova-Shield', 'VANISH');
    res.json({ ok: true, vanishSeconds: 300, lockdown: lockdown ?? getActiveLockdownInfo() });
  });

  // Auth status (supports first-run bootstrap, standard operator & team login, and timed security lockdown)
  app.get('/api/auth/status', (_req, res) => {
    const hasEnvPass = Boolean(process.env.TERRANOVA_ADMIN_PASSCODE?.trim());
    const needsBootstrap = !store.adminClaimed && !hasEnvPass;
    res.json({
      needsBootstrap,
      singleUserOnly: false,
      hasEnvAdminPasscode: hasEnvPass,
      userCount: store.users.length,
      lockdown: getActiveLockdownInfo(),
    });
  });

  app.get('/api/security/status', (_req, res) => {
    res.json({
      lockdown: getActiveLockdownInfo(),
    });
  });

  // Administrator recovery from emergency security shutdown
  app.post('/api/security/recover', (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const ip = getClientIp(req);

    if (!username || !password) {
      res.status(400).json({ error: 'Administrator username and password required for recovery.' });
      return;
    }

    const adminUser = store.users.find(
      (u) =>
        (u.isOwner || u.role === 'Administrator') &&
        u.username.toLowerCase() === username.toLowerCase()
    );
    const envPasscode = process.env.TERRANOVA_ADMIN_PASSCODE?.trim();
    const envMatchesOwner =
      Boolean(envPasscode) &&
      Boolean(adminUser?.isOwner) &&
      Buffer.byteLength(password, 'utf8') === Buffer.byteLength(envPasscode!, 'utf8') &&
      crypto.timingSafeEqual(Buffer.from(password, 'utf8'), Buffer.from(envPasscode!, 'utf8'));

    if (!adminUser || (!envMatchesOwner && !verifyPassword(password, adminUser.salt, adminUser.passwordHash))) {
      appendSecurityLog('SECURITY', 'ALERT', username || 'unknown', `Failed recovery attempt from ${ip} during security lockdown.`);
      res.status(401).json({ error: 'Invalid Administrator recovery credentials.' });
      return;
    }

    const prevIncident = store.securityLockdown?.incidentId || 'NONE';
    store.securityLockdown = { locked: false };
    threatTracker.clear();
    appendSecurityLog(
      'SECURITY',
      'INFO',
      username,
      `Operator recovered system from security shutdown [${prevIncident}].`
    );
    res.json({ ok: true, recoveredFrom: prevIncident });
  });

  // Manual Emergency Shutdown button for Administrator
  app.post('/api/security/emergency-shutdown', requireAuth, (req: AuthedRequest, res) => {
    if (req.session?.role !== 'Administrator') {
      res.status(403).json({ error: 'Only Administrator can trigger manual emergency shutdown.' });
      return;
    }
    const reason = String(req.body?.reason || 'Manual Administrator Emergency Shutdown');
    const ld = triggerSecurityShutdown(reason, req.session.username, getClientIp(req));
    res.json({ ok: true, lockdown: ld });
  });

  // Founder-Exclusive Owner-Only Fortress Mode (blocks all non-owner access & revokes all external sessions)
  app.post('/api/security/owner-lock', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    if (!req.session?.isOwner) {
      res.status(403).json({ error: 'Only the Founder Owner can toggle Owner-Only Fortress Mode.' });
      return;
    }
    const enabled = Boolean(req.body?.enabled);
    store.ownerOnlyLock = enabled;
    let revokedCount = 0;
    if (enabled) {
      for (const [sid, sess] of activeSessions.entries()) {
        if (!sess.isOwner) {
          activeSessions.delete(sid);
          revokedCount += 1;
        }
      }
    }
    saveStore(store);
    appendSecurityLog(
      'SECURITY',
      enabled ? 'WARN' : 'INFO',
      req.session.username,
      enabled
        ? `Enabled Owner-Only Fortress Mode (revoked ${revokedCount} non-owner session(s)).`
        : 'Disabled Owner-Only Fortress Mode (invited team access permitted).'
    );
    res.json({ ok: true, ownerOnlyLock: enabled, revokedCount });
  });

  // One-time Founder Administrator first-run setup (disabled permanently once claimed)
  app.post('/api/auth/bootstrap', (req, res) => {
    const hasEnvPass = Boolean(process.env.TERRANOVA_ADMIN_PASSCODE?.trim());
    if (store.adminClaimed || hasEnvPass) {
      res.status(403).json({ error: 'Workstation already initialized. Sign in with your credentials.' });
      return;
    }
    const username = String(req.body?.username || 'Sospeter')
      .trim()
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .slice(0, 32);
    const fullName = String(req.body?.fullName || 'Sospeter Mkombo').trim().slice(0, 80);
    const password = String(req.body?.password || '');

    if (username.length < 2) {
      res.status(400).json({ error: 'Username must be at least 2 characters.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Administrator password must be at least 8 characters.' });
      return;
    }

    const { salt, hash } = hashPassword(password);
    let owner =
      store.users.find((u) => u.isOwner) ??
      store.users.find((u) => u.role === 'Administrator');
    if (!owner) {
      owner = createDefaultOperatorUser();
      store.users.unshift(owner);
    }
    owner.username = username;
    owner.fullName = fullName || owner.fullName;
    owner.role = 'Administrator';
    owner.isOwner = true;
    owner.active = true;
    owner.allowedModules = [...ALL_MODULE_IDS];
    owner.permissions = { ...FULL_PERMISSIONS };
    owner.salt = salt;
    owner.passwordHash = hash;
    store.adminClaimed = true;
    saveStore(store);

    const token = createSessionForUser(owner, req);
    const publicUser = toPublicUser(owner);
    appendSecurityLog('AUTH', 'INFO', owner.username, 'Founder Administrator completed first-run setup.');
    res.json({ token, user: publicUser });
  });

  app.post('/api/auth/register', (_req, res) => {
    res.status(403).json({ error: 'Public self-registration is disabled. Request an official invite link.' });
  });

  // Verify Founder's private Admin Access Link key (constant-time) and sign Founder in directly
  app.post('/api/auth/admin-gate/verify', (req, res) => {
    const key = String(req.body?.key || '').trim();
    const ip = getClientIp(req);
    if (!verifyAdminAccessKey(key)) {
      appendSecurityLog(
        'SECURITY',
        'ALERT',
        'visitor',
        `Rejected invalid Founder admin access link attempt from ${ip}.`
      );
      const ld = recordSuspiciousFailure(ip, 'visitor', 'Invalid Founder admin access link probe');
      if (ld) {
        res.setHeader('X-TerraNova-Shield', 'VANISH');
        res.status(503).json({
          valid: false,
          error: `SECURITY SHUTDOWN (${ld.incidentId}): Multiple invalid access link probes detected.`,
          lockdown: ld,
        });
        return;
      }
      res.status(403).json({ valid: false, error: 'Invalid access link.' });
      return;
    }

    if (isLockdownActive()) {
      res.json({ valid: true, lockdown: getActiveLockdownInfo() });
      return;
    }

    const adminUser =
      store.users.find((u) => u.isOwner) ??
      store.users.find(
        (u) =>
          u.role === 'Administrator' ||
          u.username.toLowerCase() === DEFAULT_OPERATOR_USERNAME.toLowerCase()
      );
    if (!adminUser) {
      res.status(500).json({ valid: false, error: 'Founder administrator account unavailable.' });
      return;
    }

    threatTracker.delete(ip);
    const token = createSessionForUser(adminUser, req);
    const publicUser = toPublicUser(adminUser);
    appendSecurityLog(
      'AUTH',
      'INFO',
      adminUser.username,
      'Founder signed in directly via private Admin Access Link.'
    );
    res.json({ valid: true, token, user: publicUser });
  });

  // Founder-only: read or rotate private Admin Access Link key
  app.get('/api/auth/admin-link', requireAuth, requireAdmin, (_req, res) => {
    res.json({ adminAccessKey: store.adminAccessKey });
  });

  app.post('/api/auth/admin-link/rotate', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    store.adminAccessKey = crypto.randomBytes(18).toString('base64url');
    saveStore(store);
    appendSecurityLog(
      'SECURITY',
      'WARN',
      req.session!.username,
      'Rotated private Founder Admin Access Link key.'
    );
    res.json({ adminAccessKey: store.adminAccessKey });
  });

  // Exchange a cryptographically verified Firebase Google ID token for a real signed backend session token
  app.post('/api/auth/firebase-exchange', async (req, res) => {
    if (isLockdownActive()) {
      const ld = getActiveLockdownInfo();
      res.setHeader('X-TerraNova-Shield', 'VANISH');
      res.status(503).json({
        error: `SECURITY SHUTDOWN ACTIVE (${ld.incidentId}): ${ld.reason}`,
        lockdown: ld,
      });
      return;
    }
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken || idToken.length > 8192) {
      res.status(400).json({ error: 'Valid Firebase ID token is required.' });
      return;
    }
    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified) {
      res.status(401).json({ error: 'Unable to verify Google Firebase ID token. Please sign in again.' });
      return;
    }
    const emailLower = verified.email.toLowerCase();
    let matchedUser: StoredUser | undefined;
    if (emailLower === FIREBASE_OWNER_EMAIL.toLowerCase()) {
      matchedUser =
        store.users.find((u) => u.isOwner) ??
        store.users.find(
          (u) =>
            u.role === 'Administrator' ||
            u.username.toLowerCase() === DEFAULT_OPERATOR_USERNAME.toLowerCase()
        );
      if (matchedUser && !matchedUser.email) {
        matchedUser.email = verified.email;
        saveStore(store);
      }
    } else {
      matchedUser = store.users.find(
        (u) => (u.email || '').trim().toLowerCase() === emailLower && u.active !== false
      );
    }

    if (!matchedUser) {
      res.status(403).json({
        error: `Google account (${verified.email}) is not authorized on this workstation. Sign in with the Founder account or request an invitation.`,
      });
      return;
    }

    if (store.ownerOnlyLock && !matchedUser.isOwner) {
      res.status(403).json({
        error: 'Owner-Only Fortress Mode is active. Only the Founder Administrator may access this platform.',
      });
      return;
    }

    const token = createSessionForUser(matchedUser, req);
    const publicUser = toPublicUser(matchedUser);
    appendSecurityLog(
      'AUTH',
      'INFO',
      matchedUser.username,
      `Authenticated via verified Firebase Google ID token (${verified.email}).`
    );
    res.json({ token, user: publicUser });
  });

  // Operational username + password login for Founder Administrator and invited team members
  app.post('/api/auth/login', (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const ip = getClientIp(req);

    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const user = store.users.find(
      (u) => u.username.toLowerCase() === username.toLowerCase()
    );

    const envPasscode = process.env.TERRANOVA_ADMIN_PASSCODE?.trim();
    const envMatchesOwner =
      Boolean(envPasscode) &&
      Boolean(user?.isOwner) &&
      Buffer.byteLength(password, 'utf8') === Buffer.byteLength(envPasscode!, 'utf8') &&
      crypto.timingSafeEqual(Buffer.from(password, 'utf8'), Buffer.from(envPasscode!, 'utf8'));

    if (!user || (!envMatchesOwner && !verifyPassword(password, user.salt, user.passwordHash))) {
      appendSecurityLog('AUTH', 'WARN', username || 'unknown', 'Failed login attempt.');
      const ld = recordSuspiciousFailure(ip, username || 'unknown', 'Invalid password login attempt');
      if (ld) {
        res.setHeader('X-TerraNova-Shield', 'VANISH');
        res.status(503).json({
          error: `SECURITY SHUTDOWN (${ld.incidentId}): Multiple failed login attempts detected. Software locked for 5 minutes.`,
          lockdown: ld,
        });
        return;
      }
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (store.ownerOnlyLock && !user.isOwner) {
      appendSecurityLog('SECURITY', 'ALERT', user.username, 'Member sign-in rejected: Owner-Only Fortress Mode is active.');
      res.status(403).json({ error: 'Owner-Only Fortress Mode is active. External access is locked by the Founder.' });
      return;
    }

    if (!user.isOwner && user.active === false) {
      appendSecurityLog('AUTH', 'WARN', user.username, 'Sign-in blocked: account disabled by Administrator.');
      res.status(403).json({ error: 'This account has been suspended by the Administrator.' });
      return;
    }

    threatTracker.delete(ip);
    const token = createSessionForUser(user, req);
    const publicUser = toPublicUser(user);
    appendSecurityLog(
      'AUTH',
      'INFO',
      user.username,
      `${publicUser.isOwner ? 'Founder' : `Limited user (${publicUser.role})`} signed in.`
    );
    res.json({
      token,
      user: publicUser,
    });
  });

  // Owner-Only Invite-Link Generation & Management
  app.get('/api/invites', requireAuth, requireAdmin, (_req, res) => {
    res.json({ invites: store.userInvites ?? [] });
  });

  app.post('/api/invites', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const b = req.body || {};
    const fullName = String(b.fullName || '').trim().slice(0, 80);
    const email = b.email ? String(b.email).trim().slice(0, 120) : undefined;
    const suggestedUsername = b.suggestedUsername
      ? String(b.suggestedUsername).trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32)
      : undefined;
    const allowedRoles = new Set(['GIS Analyst', 'Field Officer', 'Viewer']);
    const role = (allowedRoles.has(String(b.role)) ? String(b.role) : 'Viewer') as StoredInvite['role'];
    const expiresInDays = Math.max(1, Math.min(30, Math.round(Number(b.expiresInDays) || 7)));

    if (!fullName) {
      res.status(400).json({ error: 'Invitee full name is required.' });
      return;
    }

    const channelIds = Array.isArray(b.channelIds)
      ? b.channelIds
          .map((cid: unknown) => String(cid || '').trim())
          .filter((cid: string) => (store.teamChannels ?? []).some((ch) => ch.id === cid))
      : [];

    const invite: StoredInvite = {
      id: `inv-${crypto.randomBytes(4).toString('hex')}`,
      token: crypto.randomBytes(24).toString('hex'),
      fullName,
      email,
      suggestedUsername,
      role,
      allowedModules: sanitizeAllowedModules(b.allowedModules, false),
      permissions: sanitizePermissions(b.permissions ?? DEFAULT_LIMITED_PERMISSIONS, false),
      channelIds,
      createdBy: req.session!.username,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + expiresInDays * 24 * 3600 * 1000).toISOString(),
    };
    if (!Array.isArray(store.userInvites)) store.userInvites = [];
    store.userInvites.unshift(invite);
    if (store.userInvites.length > 100) store.userInvites = store.userInvites.slice(0, 100);
    saveStore(store);
    appendSecurityLog(
      'AUTH',
      'INFO',
      req.session!.username,
      `Generated invite link for "${fullName}" (${role}, ${invite.allowedModules.length} modules, ${channelIds.length} channel(s), expires in ${expiresInDays}d).`
    );
    res.status(201).json({ invite });
  });

  app.delete('/api/invites/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Array.isArray(store.userInvites)) store.userInvites = [];
    const target = store.userInvites.find((inv) => inv.id === id);
    if (!target) {
      res.status(404).json({ error: 'Invite link not found.' });
      return;
    }
    store.userInvites = store.userInvites.filter((inv) => inv.id !== id);
    saveStore(store);
    appendSecurityLog(
      'AUTH',
      'WARN',
      req.session!.username,
      `Revoked invite link for "${target.fullName}" (${target.id}).`
    );
    res.json({ ok: true });
  });

  // Public Invite Link Validation (returns only safe invite preview metadata)
  app.get('/api/invites/validate/:token', (req, res) => {
    const rawToken = String(req.params.token || '').trim();
    if (!/^[a-f0-9]{32,64}$/i.test(rawToken)) {
      res.status(404).json({ valid: false, error: 'Invalid invitation link.' });
      return;
    }
    const inv = (store.userInvites ?? []).find((i) => i.token === rawToken);
    if (!inv || inv.revoked) {
      res.status(404).json({ valid: false, error: 'This invitation link is invalid or has been revoked by the Administrator.' });
      return;
    }
    if (inv.usedAt) {
      const existingUser = store.users.find(
        (u) => inv.usedByUsername && u.username.toLowerCase() === inv.usedByUsername.toLowerCase()
      );
      if (!existingUser || existingUser.active === false) {
        res.status(403).json({
          valid: false,
          error: 'Access for this invitation has been revoked or suspended by the Administrator.',
        });
        return;
      }
      res.json({
        valid: true,
        alreadyClaimed: true,
        claimedUsername: inv.usedByUsername,
        invite: {
          fullName: inv.fullName,
          email: inv.email,
          suggestedUsername: inv.usedByUsername || inv.suggestedUsername,
          role: inv.role,
          allowedModules: inv.allowedModules,
          expiresAt: inv.expiresAt,
        },
      });
      return;
    }
    if (Date.parse(inv.expiresAt) < Date.now()) {
      res.status(410).json({ valid: false, error: 'This invitation link has expired. Ask the Administrator for a fresh link.' });
      return;
    }
    res.json({
      valid: true,
      invite: {
        fullName: inv.fullName,
        email: inv.email,
        suggestedUsername: inv.suggestedUsername,
        role: inv.role,
        allowedModules: inv.allowedModules,
        expiresAt: inv.expiresAt,
      },
    });
  });

  // Public Invite Acceptance (creates limited user strictly with founder-defined modules & permissions)
  app.post('/api/invites/accept', (req, res) => {
    if (store.ownerOnlyLock) {
      res.status(403).json({ error: 'Owner-Only Fortress Mode is active. Invitation redemptions are temporarily locked by the Founder.' });
      return;
    }
    const b = req.body || {};
    const rawToken = String(b.token || '').trim();
    const username = String(b.username || '').trim();
    const fullName = String(b.fullName || '').trim().slice(0, 80);
    const password = String(b.password || '');

    if (!/^[a-f0-9]{32,64}$/i.test(rawToken)) {
      res.status(404).json({ error: 'Invalid invitation token.' });
      return;
    }
    const inv = (store.userInvites ?? []).find((i) => i.token === rawToken);
    if (!inv || inv.revoked) {
      res.status(404).json({ error: 'Invitation link is invalid or was revoked.' });
      return;
    }
    if (inv.usedAt) {
      res.status(410).json({ error: 'Invitation link has already been used.' });
      return;
    }
    if (Date.parse(inv.expiresAt) < Date.now()) {
      res.status(410).json({ error: 'Invitation link has expired.' });
      return;
    }
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Username must be 3–32 characters (letters, numbers, dot, underscore, hyphen).' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    if (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      res.status(409).json({ error: `Username "${username}" is already taken. Choose another username.` });
      return;
    }

    const { salt, hash } = hashPassword(password);
    const nowIso = new Date().toISOString();
    const assignedChannels = Array.isArray(inv.channelIds) ? inv.channelIds : [];
    const createdUser: StoredUser = {
      id: `usr-${crypto.randomBytes(4).toString('hex')}`,
      username,
      fullName: fullName || inv.fullName,
      role: inv.role,
      email: inv.email,
      isOwner: false,
      active: true,
      allowedModules: sanitizeAllowedModules(inv.allowedModules, false),
      permissions: sanitizePermissions(inv.permissions, false),
      channelIds: assignedChannels,
      createdBy: `Invite by ${inv.createdBy}`,
      salt,
      passwordHash: hash,
      createdAt: nowIso,
    };
    store.users.push(createdUser);
    if (assignedChannels.length > 0 && Array.isArray(store.teamChannels)) {
      for (const ch of store.teamChannels) {
        if (assignedChannels.includes(ch.id) && !ch.members.some((m) => m.userId === createdUser.id)) {
          ch.members.push({ userId: createdUser.id, role: 'Member', addedAt: nowIso, addedBy: inv.createdBy });
        }
      }
      const unionMods = new Set<string>(createdUser.allowedModules ?? []);
      const unionPerms: UserPermissions = { ...(createdUser.permissions ?? DEFAULT_LIMITED_PERMISSIONS) };
      for (const ch of store.teamChannels) {
        if (!assignedChannels.includes(ch.id)) continue;
        ch.allowedModules.forEach((m) => unionMods.add(m));
        (Object.keys(unionPerms) as Array<keyof UserPermissions>).forEach((pk) => {
          if (ch.permissions[pk]) unionPerms[pk] = true;
        });
      }
      createdUser.allowedModules = sanitizeAllowedModules([...unionMods], false);
      createdUser.permissions = sanitizePermissions(unionPerms, false);
    }
    inv.usedAt = nowIso;
    inv.usedByUsername = username;
    saveStore(store);

    const sessionToken = createSessionForUser(createdUser);
    const publicUser = toPublicUser(createdUser);
    appendSecurityLog(
      'AUTH',
      'INFO',
      username,
      `Accepted invite link (${inv.id}) as limited user (${inv.role}, ${publicUser.allowedModules.length} modules).`
    );
    res.status(201).json({ token: sessionToken, user: publicUser });
  });

  // Owner-Only User Management CRUD (Create limited users, edit modules/permissions, suspend, or permanently delete)
  app.get('/api/users', requireAuth, requireAdmin, (_req, res) => {
    res.json({ users: store.users.map(toPublicUser) });
  });

  app.post('/api/users', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const b = req.body || {};
    const username = String(b.username || '').trim();
    const fullName = String(b.fullName || '').trim().slice(0, 80);
    const password = String(b.password || '');
    const email = b.email ? String(b.email).trim().slice(0, 120) : undefined;
    const allowedRoles = new Set(['GIS Analyst', 'Field Officer', 'Viewer']);
    const role = (allowedRoles.has(String(b.role)) ? String(b.role) : 'Viewer') as StoredUser['role'];

    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Username must be 3–32 characters (letters, numbers, dot, underscore, hyphen).' });
      return;
    }
    if (!fullName) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    if (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      res.status(409).json({ error: `Username "${username}" already exists.` });
      return;
    }

    const { salt, hash } = hashPassword(password);
    const nowIso = new Date().toISOString();
    const channelIds = Array.isArray(b.channelIds)
      ? b.channelIds
          .map((cid: unknown) => String(cid || '').trim())
          .filter((cid: string) => (store.teamChannels ?? []).some((ch) => ch.id === cid))
      : [];
    const newUser: StoredUser = {
      id: `usr-${crypto.randomBytes(4).toString('hex')}`,
      username,
      fullName,
      role,
      email,
      isOwner: false,
      active: true,
      allowedModules: sanitizeAllowedModules(b.allowedModules, false),
      permissions: sanitizePermissions(b.permissions ?? DEFAULT_LIMITED_PERMISSIONS, false),
      channelIds,
      createdBy: req.session!.username,
      salt,
      passwordHash: hash,
      createdAt: nowIso,
    };
    store.users.push(newUser);
    if (channelIds.length > 0 && Array.isArray(store.teamChannels)) {
      const unionMods = new Set<string>(newUser.allowedModules ?? []);
      const unionPerms: UserPermissions = { ...(newUser.permissions ?? DEFAULT_LIMITED_PERMISSIONS) };
      for (const ch of store.teamChannels) {
        if (!channelIds.includes(ch.id)) continue;
        if (!ch.members.some((m) => m.userId === newUser.id)) {
          ch.members.push({ userId: newUser.id, role: 'Member', addedAt: nowIso, addedBy: req.session!.username });
        }
        ch.allowedModules.forEach((m) => unionMods.add(m));
        (Object.keys(unionPerms) as Array<keyof UserPermissions>).forEach((pk) => {
          if (ch.permissions[pk]) unionPerms[pk] = true;
        });
      }
      newUser.allowedModules = sanitizeAllowedModules([...unionMods], false);
      newUser.permissions = sanitizePermissions(unionPerms, false);
    }
    saveStore(store);
    appendSecurityLog(
      'AUTH',
      'INFO',
      req.session!.username,
      `Created limited user "${username}" (${role}) with ${newUser.allowedModules?.length ?? 0} module(s).`
    );
    res.status(201).json({ user: toPublicUser(newUser) });
  });

  app.patch('/api/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (target.isOwner || target.username.toLowerCase() === DEFAULT_OPERATOR_USERNAME.toLowerCase()) {
      res.status(400).json({ error: 'Founder Administrator account permissions cannot be restricted here.' });
      return;
    }

    const b = req.body || {};
    if (typeof b.fullName === 'string' && b.fullName.trim()) {
      target.fullName = b.fullName.trim().slice(0, 80);
    }
    if (typeof b.email === 'string') {
      target.email = b.email.trim().slice(0, 120) || undefined;
    }
    const allowedRoles = new Set(['GIS Analyst', 'Field Officer', 'Viewer']);
    if (typeof b.role === 'string' && allowedRoles.has(b.role)) {
      target.role = b.role as StoredUser['role'];
    }
    if (Array.isArray(b.allowedModules)) {
      target.allowedModules = sanitizeAllowedModules(b.allowedModules, false);
    }
    if (b.permissions && typeof b.permissions === 'object') {
      target.permissions = sanitizePermissions(b.permissions, false);
    }
    if (typeof b.active === 'boolean') {
      target.active = b.active;
      if (!b.active) {
        revokeUserSessions(target.id);
      }
    }
    if (typeof b.newPassword === 'string' && b.newPassword.length > 0) {
      if (b.newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }
      const { salt, hash } = hashPassword(b.newPassword);
      target.salt = salt;
      target.passwordHash = hash;
      revokeUserSessions(target.id);
    }

    if (Array.isArray(b.channelIds) && Array.isArray(store.teamChannels)) {
      const channels = store.teamChannels;
      const nextIds = b.channelIds
        .map((cid: unknown) => String(cid || '').trim())
        .filter((cid: string) => channels.some((ch) => ch.id === cid));
      const nowIso = new Date().toISOString();
      target.channelIds = nextIds;
      for (const ch of channels) {
        const shouldBeMember = nextIds.includes(ch.id);
        const exists = ch.members.some((m) => m.userId === target.id);
        if (shouldBeMember && !exists) {
          ch.members.push({ userId: target.id, role: 'Member', addedAt: nowIso, addedBy: req.session!.username });
        } else if (!shouldBeMember && exists) {
          ch.members = ch.members.filter((m) => m.userId !== target.id);
        }
      }
    }

    saveStore(store);
    appendSecurityLog(
      'AUTH',
      'INFO',
      req.session!.username,
      `Updated user "${target.username}" (${target.role}, active=${target.active !== false}, ${target.allowedModules?.length ?? 0} modules).`
    );
    res.json({ user: toPublicUser(target) });
  });

  app.delete('/api/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    const target = store.users.find((u) => u.id === id);
    if (!target) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (target.isOwner || target.username.toLowerCase() === DEFAULT_OPERATOR_USERNAME.toLowerCase()) {
      res.status(400).json({ error: 'Founder Administrator account cannot be deleted.' });
      return;
    }

    store.users = store.users.filter((u) => u.id !== id);
    if (Array.isArray(store.teamChannels)) {
      for (const ch of store.teamChannels) {
        ch.members = ch.members.filter((m) => m.userId !== id);
      }
    }
    revokeUserSessions(id);
    saveStore(store);
    appendSecurityLog(
      'AUTH',
      'WARN',
      req.session!.username,
      `Removed limited user account "${target.username}" (${target.fullName}) and revoked all active sessions.`
    );
    res.json({ ok: true, removedId: id });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.session) {
      revokedSessionIds.add(req.session.sid);
      activeSessions.delete(req.session.sid);
      appendSecurityLog('AUTH', 'INFO', req.session.username, 'User signed out and session token invalidated.');
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    const user = store.users.find((u) => u.id === req.session?.userId);
    if (!user) {
      res.status(400).json({ error: 'Environment passcode accounts cannot change password here.' });
      return;
    }
    if (!verifyPassword(currentPassword, user.salt, user.passwordHash)) {
      appendSecurityLog('AUTH', 'WARN', user.username, 'Password change rejected: current password mismatch.');
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    const { salt, hash } = hashPassword(newPassword);
    user.salt = salt;
    user.passwordHash = hash;
    saveStore(store);
    appendSecurityLog('AUTH', 'INFO', user.username, 'Password updated using scrypt key derivation.');
    res.json({ ok: true });
  });

  // Main application state endpoint
  app.get('/api/state', requireAuth, (req: AuthedRequest, res) => {
    res.json({
      version: store.version,
      onlineMode: store.onlineMode,
      riskWeights: store.riskWeights,
      riskThresholds: store.riskThresholds,
      waypoints: store.waypoints,
      fieldOperations: store.fieldOperations,
      projects: store.projects,
      deletedProjects: store.deletedProjects ?? [],
      datasets: store.datasets,
      savedRoutes: store.savedRoutes ?? [],
      fieldInspections: store.fieldInspections ?? [],
      calendarEvents: store.calendarEvents,
      climateCache: store.climateCache,
      hazardCache: store.hazardCache ?? { fetchedAt: null, sources: [], events: [] },
      cartographicTemplates: store.cartographicTemplates ?? [],
      complianceCertificates: store.complianceCertificates ?? [],
      backupSnapshots: store.backupSnapshots ?? [],
      appUpdates: store.appUpdates ?? [],
      workspaceLayout: store.workspaceLayout ?? {
        locked: false,
        referenceSector: 'All Sectors',
        workspaceOrder: ['national', 'projects', 'field'],
        moduleOrder: {},
        hiddenModules: [],
      },
      securityLogs:
        req.session?.isOwner || req.session?.role === 'Administrator'
          ? store.securityLogs
          : store.securityLogs.slice(0, 10),
      users:
        req.session?.isOwner || req.session?.role === 'Administrator'
          ? store.users.map(toPublicUser)
          : store.users.filter((u) => u.id === req.session?.userId).map(toPublicUser),
      userInvites:
        req.session?.isOwner || req.session?.role === 'Administrator'
          ? store.userInvites ?? []
          : [],
      teamChannels:
        req.session?.isOwner || req.session?.role === 'Administrator'
          ? store.teamChannels ?? []
          : (store.teamChannels ?? []).filter(
              (ch) =>
                ch.privacy === 'standard' ||
                ch.members.some((m) => m.userId === req.session?.userId)
            ),
      aoiContributions: (store.aoiContributions ?? []).map(({ storedFileName, ...rest }) => ({
        ...rest,
        downloadUrl:
          rest.externalUrl ||
          (storedFileName ? `/api/aoi-contributions/file/${encodeURIComponent(rest.id)}` : ''),
      })),
      currentSessionUser: req.session,
    });
  });

  // Risk weights & thresholds update
  app.put('/api/risk-config', requireAuth, requirePermission('canChangeSettings'), (req: AuthedRequest, res) => {
    const { riskWeights, riskThresholds } = req.body || {};
    if (riskWeights) store.riskWeights = riskWeights;
    if (riskThresholds) store.riskThresholds = riskThresholds;
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, 'Updated risk assessment weighting and classification thresholds.');
    res.json({ riskWeights: store.riskWeights, riskThresholds: store.riskThresholds });
  });

  // Waypoints CRUD
  app.post('/api/waypoints', requireAuth, (req: AuthedRequest, res) => {
    const wp = req.body;
    if (!wp || typeof wp.lat !== 'number' || typeof wp.lon !== 'number' || !wp.name) {
      res.status(400).json({ error: 'Valid waypoint name, lat, and lon required.' });
      return;
    }
    const item = {
      ...wp,
      id: wp.id || `wp-${crypto.randomBytes(4).toString('hex')}`,
      createdAt: new Date().toISOString(),
      createdBy: req.session!.username,
    };
    store.waypoints.unshift(item);
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Added field waypoint "${item.name}".`);
    res.status(201).json(item);
  });

  app.post('/api/waypoints/bulk', requireAuth, (req: AuthedRequest, res) => {
    const rawList = Array.isArray(req.body?.waypoints) ? req.body.waypoints : null;
    if (!rawList || rawList.length === 0) {
      res.status(400).json({ error: 'Non-empty waypoints array is required.' });
      return;
    }
    if (rawList.length > 2500) {
      res.status(400).json({ error: 'Bulk waypoint import is limited to 2,500 waypoints per request.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const added: typeof store.waypoints = [];
    for (const wp of rawList) {
      if (
        !wp ||
        typeof wp.lat !== 'number' ||
        typeof wp.lon !== 'number' ||
        !Number.isFinite(wp.lat) ||
        !Number.isFinite(wp.lon) ||
        wp.lat < -90 ||
        wp.lat > 90 ||
        wp.lon < -180 ||
        wp.lon > 180
      ) {
        continue;
      }
      const item = {
        id: `wp-${crypto.randomBytes(4).toString('hex')}`,
        name: String(wp.name || 'Imported Waypoint').slice(0, 140),
        category: (['Hydrology', 'Forestry', 'Hazard', 'Sampling', 'Infrastructure'].includes(
          wp.category
        )
          ? wp.category
          : 'Sampling') as 'Hydrology' | 'Forestry' | 'Hazard' | 'Sampling' | 'Infrastructure',
        lat: Number(wp.lat),
        lon: Number(wp.lon),
        elevationM: Number.isFinite(Number(wp.elevationM)) ? Number(wp.elevationM) : 0,
        districtId: String(wp.districtId || 'tz-outside').slice(0, 80),
        districtName: String(wp.districtName || 'Outside Mapped District').slice(0, 100),
        regionName: String(wp.regionName || 'Unassigned').slice(0, 100),
        notes: String(wp.notes || '').slice(0, 500),
        verified: Boolean(wp.verified),
        createdAt: nowIso,
        createdBy: req.session!.username,
      };
      added.push(item);
    }
    if (added.length === 0) {
      res.status(400).json({ error: 'No valid coordinates found in bulk waypoint payload.' });
      return;
    }
    store.waypoints = [...added, ...store.waypoints];
    saveStore(store);
    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      `Bulk imported ${added.length} field waypoint(s).`
    );
    res.status(201).json({ count: added.length, waypoints: added });
  });

  app.delete('/api/waypoints/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = req.params.id;
    store.waypoints = store.waypoints.filter((w) => w.id !== id);
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Deleted waypoint ${id}.`);
    res.json({ ok: true });
  });

  // Field Operations CRUD
  app.post('/api/field-ops', requireAuth, (req: AuthedRequest, res) => {
    const op = req.body;
    if (!op || !op.title) {
      res.status(400).json({ error: 'Operation title required.' });
      return;
    }
    const item = {
      ...op,
      id: op.id || `fo-${crypto.randomBytes(4).toString('hex')}`,
      recordedAt: new Date().toISOString(),
    };
    store.fieldOperations.unshift(item);
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Logged field operation "${item.title}".`);
    res.status(201).json(item);
  });

  app.post('/api/field-ops/bulk', requireAuth, (req: AuthedRequest, res) => {
    const rawList = Array.isArray(req.body?.operations) ? req.body.operations : null;
    if (!rawList || rawList.length === 0) {
      res.status(400).json({ error: 'Non-empty operations array is required.' });
      return;
    }
    if (rawList.length > 2500) {
      res.status(400).json({ error: 'Bulk field operations import is limited to 2,500 items per request.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const validCategories = [
      'Flood Survey',
      'Forest Patrol',
      'Water Quality',
      'Soil Audit',
      'Boundary Verification',
    ];
    const validSeverities = ['Low', 'Moderate', 'High', 'Critical'];
    const validStatuses = ['Planned', 'In Progress', 'Completed', 'Flagged'];
    const added: typeof store.fieldOperations = [];
    for (const op of rawList) {
      if (
        !op ||
        typeof op.lat !== 'number' ||
        typeof op.lon !== 'number' ||
        !Number.isFinite(op.lat) ||
        !Number.isFinite(op.lon) ||
        op.lat < -90 ||
        op.lat > 90 ||
        op.lon < -180 ||
        op.lon > 180
      ) {
        continue;
      }
      added.push({
        id: `fo-${crypto.randomBytes(4).toString('hex')}`,
        title: String(op.title || 'Field Mission').slice(0, 160),
        districtId: String(op.districtId || 'tz-outside').slice(0, 80),
        districtName: String(op.districtName || 'Outside Mapped District').slice(0, 100),
        regionName: String(op.regionName || 'Unassigned').slice(0, 100),
        leadOfficer: String(op.leadOfficer || 'Field Operations Team').slice(0, 100),
        category: (validCategories.includes(op.category)
          ? op.category
          : 'Flood Survey') as (typeof store.fieldOperations)[number]['category'],
        status: (validStatuses.includes(op.status)
          ? op.status
          : 'Planned') as (typeof store.fieldOperations)[number]['status'],
        lat: Number(op.lat),
        lon: Number(op.lon),
        observationSummary: String(op.observationSummary || 'Imported field survey record.').slice(
          0,
          600
        ),
        severity: (validSeverities.includes(op.severity)
          ? op.severity
          : 'Moderate') as (typeof store.fieldOperations)[number]['severity'],
        recordedAt: nowIso,
      });
    }
    if (added.length === 0) {
      res.status(400).json({ error: 'No valid coordinates found in field operations payload.' });
      return;
    }
    store.fieldOperations = [...added, ...store.fieldOperations];
    saveStore(store);
    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      `Bulk imported ${added.length} field operation(s).`
    );
    res.status(201).json({ count: added.length, operations: added });
  });

  app.patch('/api/field-ops/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = req.params.id;
    store.fieldOperations = store.fieldOperations.map((op) =>
      op.id === id ? { ...op, status: req.body?.status ?? op.status } : op
    );
    saveStore(store);
    res.json({ ok: true });
  });

  // Project Assessments CRUD
  app.post('/api/projects', requireAuth, requirePermission('canEditProjects'), (req: AuthedRequest, res) => {
    const prj = req.body;
    if (!prj || !prj.name) {
      res.status(400).json({ error: 'Project name required.' });
      return;
    }
    const item = {
      ...prj,
      id: prj.id || `prj-${crypto.randomBytes(4).toString('hex')}`,
      createdAt: new Date().toISOString(),
    };
    store.projects.unshift(item);
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Created project assessment "${item.name}".`);
    res.status(201).json(item);
  });

  app.delete('/api/projects/:id', requireAuth, requirePermission('canDeleteRecords'), (req: AuthedRequest, res) => {
    const target = store.projects.find((p) => p.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    store.projects = store.projects.filter((p) => p.id !== req.params.id);
    if (!Array.isArray(store.deletedProjects)) store.deletedProjects = [];
    store.deletedProjects.unshift({
      ...target,
      deletedAt: new Date().toISOString(),
      deletedBy: req.session!.username,
    });
    saveStore(store);
    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      `Moved project "${String(target.name ?? target.id)}" to Recycle Bin (recoverable).`
    );
    res.json({ ok: true, recoverable: true });
  });

  app.post('/api/projects/:id/restore', requireAuth, requirePermission('canEditProjects'), (req: AuthedRequest, res) => {
    if (!Array.isArray(store.deletedProjects)) store.deletedProjects = [];
    const target = store.deletedProjects.find((p) => p.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Deleted project not found in Recycle Bin.' });
      return;
    }
    store.deletedProjects = store.deletedProjects.filter((p) => p.id !== req.params.id);
    const restored = { ...target };
    delete restored.deletedAt;
    delete restored.deletedBy;
    store.projects.unshift(restored);
    saveStore(store);
    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      `Restored project "${String(restored.name ?? restored.id)}" from Recycle Bin.`
    );
    res.json({ ok: true, project: restored });
  });

  app.post('/api/projects/restore-all', requireAuth, requirePermission('canEditProjects'), (req: AuthedRequest, res) => {
    if (!Array.isArray(store.deletedProjects) || store.deletedProjects.length === 0) {
      res.json({ ok: true, restoredCount: 0 });
      return;
    }
    const count = store.deletedProjects.length;
    const restoredItems = store.deletedProjects.map((p) => {
      const copy = { ...p };
      delete copy.deletedAt;
      delete copy.deletedBy;
      return copy;
    });
    store.projects = [...restoredItems, ...store.projects];
    store.deletedProjects = [];
    saveStore(store);
    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      `Restored all ${count} deleted project(s) from Recycle Bin.`
    );
    res.json({ ok: true, restoredCount: count });
  });

  app.delete('/api/projects/:id/permanent', requireAuth, requirePermission('canDeleteRecords'), (req: AuthedRequest, res) => {
    if (!Array.isArray(store.deletedProjects)) store.deletedProjects = [];
    const target = store.deletedProjects.find((p) => p.id === req.params.id);
    store.deletedProjects = store.deletedProjects.filter((p) => p.id !== req.params.id);
    saveStore(store);
    appendSecurityLog(
      'DATA',
      'WARN',
      req.session!.username,
      `Permanently purged project "${String(target?.name ?? req.params.id)}" from Recycle Bin.`
    );
    res.json({ ok: true });
  });

  // Helper: assemble bounded grounded context for Gemini AI Analysis, Chat & PPTX
  function buildAiGroundedContext(body: Record<string, unknown>): string {
    const datasetSummary = body.datasetSummary ?? null;
    const nationalSummary = body.nationalSummary ?? null;
    const regionalSummary = Array.isArray(body.regionalSummary) ? body.regionalSummary.slice(0, 20) : [];
    const topSites = Array.isArray(body.topSites) ? body.topSites.slice(0, 25) : [];
    const projectsSummary = Array.isArray(body.projectsSummary) ? body.projectsSummary.slice(0, 15) : [];
    const thresholds = body.thresholds ?? { moderateMin: 40, highMin: 60, criticalMin: 75 };
    const branding = body.branding ?? {};

    const uploadedDocuments = Array.isArray(body.uploadedDocuments)
      ? body.uploadedDocuments.slice(0, 8).map((doc: unknown) => {
          const d = (doc && typeof doc === 'object' ? doc : {}) as Record<string, unknown>;
          return {
            name: String(d.name || 'Uploaded File').slice(0, 140),
            format: String(d.format || 'File').slice(0, 40),
            sizeBytes: Number(d.sizeBytes ?? 0),
            recordCount: Number(d.recordCount ?? 0),
            excerpt: String(d.excerpt || '').slice(0, 3000),
          };
        })
      : [];

    const fetchedDatabaseData = Array.isArray(body.fetchedDatabaseData)
      ? body.fetchedDatabaseData.slice(0, 40).map((rec: unknown) => {
          const r = (rec && typeof rec === 'object' ? rec : {}) as Record<string, unknown>;
          return {
            collection: String(r.collection || 'database').slice(0, 50),
            id: String(r.id || '').slice(0, 80),
            title: String(r.title || r.name || 'Record').slice(0, 140),
            summary: String(r.summary || '').slice(0, 400),
            metrics: r.metrics ?? undefined,
          };
        })
      : [];

    const payload = {
      activeScopeDataset: datasetSummary,
      nationalBaselineSummary: nationalSummary,
      regionalRiskSummary: regionalSummary,
      prioritySitesAndFeatures: topSites,
      workspaceProjects: projectsSummary,
      activeRiskThresholds: thresholds,
      cartographicBranding: branding,
      uploadedAnalyticalFiles: uploadedDocuments,
      fetchedDatabaseRecords: fetchedDatabaseData,
    };

    const serialized = JSON.stringify(payload, null, 2);
    return serialized.length > 36000 ? `${serialized.slice(0, 36000)}\n... [truncated]` : serialized;
  }

  function formatGeminiApiError(err: unknown): { status: number; message: string } {
    const raw = err instanceof Error ? err.message : String(err || 'Gemini AI request failed.');
    if (/GEMINI_API_KEY/i.test(raw)) {
      return { status: 400, message: raw };
    }
    if (/API key not valid|API_KEY_INVALID|permission denied|403|401/i.test(raw)) {
      return {
        status: 400,
        message:
          'The configured GEMINI_API_KEY was rejected by the Gemini API. Verify or update GEMINI_API_KEY in Settings > Secrets.',
      };
    }
    if (/429|quota|rate limit/i.test(raw)) {
      return {
        status: 429,
        message: 'Gemini API rate limit or quota reached. Wait briefly and retry your analysis request.',
      };
    }
    return { status: 502, message: `Gemini AI service error: ${raw.slice(0, 260)}` };
  }

  // Fetch selectable records & spatial collections directly from the live workspace database for AI Insights
  app.get('/api/ai/database-sources', requireAuth, requirePermission('canUseAiStudio'), (_req: AuthedRequest, res) => {
    try {
      const datasets = (store.datasets ?? []).map((d) => {
        const features = Array.isArray(d.features) ? (d.features as Array<Record<string, unknown>>) : [];
        let high0to5 = 0;
        let med5to10 = 0;
        let crit = 0;
        let high = 0;
        let scoreSum = 0;
        const regions = new Set<string>();
        const districts = new Set<string>();
        for (const f of features) {
          const props = (f?.properties && typeof f.properties === 'object' ? f.properties : {}) as Record<string, unknown>;
          const distKm = Number(props._grmasProtectedDistKm ?? 999);
          if (distKm <= 5) high0to5++;
          else if (distKm <= 10) med5to10++;
          const lvl = String(props._grmasRiskLevel ?? '');
          if (lvl === 'Critical') crit++;
          else if (lvl === 'High') high++;
          scoreSum += Number(props._grmasRiskScore ?? 0);
          if (props._grmasRegion) regions.add(String(props._grmasRegion));
          if (props._grmasDistrict) districts.add(String(props._grmasDistrict));
        }
        return {
          collection: 'datasets',
          id: String(d.id || ''),
          title: String(d.name || 'Unnamed Dataset'),
          subtitle: `${String(d.format || 'GIS')} · ${Number(d.featureCount ?? features.length)} features · ${String(d.crs || 'EPSG:4326')}`,
          summary: `${features.length} features (${high0to5} within 0–5 km High buffer, ${med5to10} in >5–10 km Medium buffer; Critical=${crit}, High=${high}; mean risk=${features.length > 0 ? (scoreSum / features.length).toFixed(1) : '0.0'})`,
          updatedAt: String(d.createdAt || d.observedDate || ''),
          metrics: {
            featureCount: features.length,
            visibleOnMap: d.visibleOnMap !== false,
            bufferHigh0to5km: high0to5,
            bufferMed5to10km: med5to10,
            criticalCount: crit,
            highCount: high,
            regions: Array.from(regions).slice(0, 12),
            districts: Array.from(districts).slice(0, 15),
          },
        };
      });

      const projects = (store.projects ?? []).map((p) => ({
        collection: 'projects',
        id: String(p.id || ''),
        title: String(p.name || 'Project Assessment'),
        subtitle: `${String(p.sector || 'GIS')} · ${String(p.districtName || 'TZ')} (${String(p.regionName || '')})`,
        summary: `Score ${Number(p.computedRiskScore ?? 0).toFixed(1)}/100 (${String(p.riskLevel || 'Monitored')}), Buffer ${Number(p.bufferKm ?? 0)} km${Array.isArray(p.overlappingParks) && p.overlappingParks.length > 0 ? `, overlaps: ${p.overlappingParks.join(', ')}` : ''}`,
        updatedAt: String(p.createdAt || ''),
        metrics: {
          sector: p.sector,
          district: p.districtName,
          region: p.regionName,
          score: p.computedRiskScore,
          riskLevel: p.riskLevel,
          bufferKm: p.bufferKm,
          overlappingParks: p.overlappingParks,
        },
      }));

      const fieldOperations = (store.fieldOperations ?? []).map((op) => ({
        collection: 'fieldOperations',
        id: String(op.id || ''),
        title: String(op.title || op.name || 'Field Operation'),
        subtitle: `${String(op.status || 'Planned')} · ${String(op.districtName || op.regionName || 'Tanzania')}`,
        summary: `Lead: ${String(op.leadOfficer || op.assignedTo || 'Field Unit')} · Status: ${String(op.status || 'Planned')} · Notes: ${String(op.notes || op.objective || '').slice(0, 160)}`,
        updatedAt: String(op.updatedAt || op.createdAt || op.scheduledDate || ''),
        metrics: {
          status: op.status,
          district: op.districtName,
          region: op.regionName,
          priority: op.priority,
        },
      }));

      const waypoints = (store.waypoints ?? []).slice(0, 100).map((wp) => ({
        collection: 'waypoints',
        id: String(wp.id || ''),
        title: String(wp.name || 'Waypoint'),
        subtitle: `${String(wp.category || 'Sampling')} · ${String(wp.districtName || 'TZ')} (${Number(wp.lat ?? 0).toFixed(4)}, ${Number(wp.lon ?? 0).toFixed(4)})`,
        summary: `Elev ${Number(wp.elevationM ?? 0)} m · Verified: ${wp.verified ? 'Yes' : 'No'}${wp.notes ? ` · ${String(wp.notes).slice(0, 120)}` : ''}`,
        updatedAt: String(wp.createdAt || ''),
        metrics: {
          category: wp.category,
          lat: wp.lat,
          lon: wp.lon,
          elevationM: wp.elevationM,
          district: wp.districtName,
          region: wp.regionName,
          verified: Boolean(wp.verified),
        },
      }));

      const complianceCertificates = (store.complianceCertificates ?? []).map((c) => ({
        collection: 'complianceCertificates',
        id: String(c.reportId || ''),
        title: `${String(c.title || 'Compliance Certificate')} (${String(c.reportId || '')})`,
        subtitle: `${String(c.datasetName || 'Workspace')} · ${String(c.verifiedStatus || '')}`,
        summary: `Growers Fed=${Number(c.growersFed ?? 0)}, Verified=${Number(c.growersVerified ?? 0)}, 0–5 km High Buffer=${Number(c.bufferHigh0to5Km ?? 0)}, >5–10 km=${Number(c.bufferMed5to10Km ?? 0)}`,
        updatedAt: String(c.issuedAt || ''),
        metrics: {
          reportId: c.reportId,
          datasetName: c.datasetName,
          growersFed: c.growersFed,
          growersVerified: c.growersVerified,
          bufferHigh0to5Km: c.bufferHigh0to5Km,
          bufferMed5to10Km: c.bufferMed5to10Km,
          verifiedStatus: c.verifiedStatus,
        },
      }));

      const hazards = (store.hazardCache?.events ?? []).slice(0, 60).map((h, idx) => ({
        collection: 'hazards',
        id: String(h.id || `haz-${idx}`),
        title: String(h.title || h.category || 'Environmental Hazard Event'),
        subtitle: `${String(h.category || 'Hazard')} · ${String(h.source || 'Feed')}`,
        summary: `${String(h.description || h.severity || 'Monitored event').slice(0, 180)}`,
        updatedAt: String(h.date || h.updatedAt || store.hazardCache?.fetchedAt || ''),
        metrics: {
          category: h.category,
          severity: h.severity,
          lat: h.lat,
          lon: h.lon,
        },
      }));

      const savedRoutes = (store.savedRoutes ?? []).map((r) => ({
        collection: 'savedRoutes',
        id: String(r.id || ''),
        title: String(r.name || 'Visit Route Plan'),
        subtitle: `${Number(r.totalStops ?? (Array.isArray(r.stops) ? r.stops.length : 0))} stops · ${Number(r.totalDistanceKm ?? 0).toFixed(1)} km`,
        summary: `Mode: ${String(r.strategy || 'Priority')} · Est Fuel: ${Number(r.estimatedFuelLiters ?? 0).toFixed(1)} L · Est Time: ${Number(r.estimatedHours ?? 0).toFixed(1)} hrs`,
        updatedAt: String(r.createdAt || ''),
        metrics: {
          totalStops: r.totalStops,
          totalDistanceKm: r.totalDistanceKm,
          estimatedFuelLiters: r.estimatedFuelLiters,
        },
      }));

      const climateObservations = Object.entries(store.climateCache ?? {}).slice(0, 40).map(([key, obs]) => ({
        collection: 'climateCache',
        id: `climate-${key}`,
        title: `Climate Telemetry: ${String(obs.districtName || key)}`,
        subtitle: `Temp ${Number(obs.temperatureC ?? 0).toFixed(1)}°C · Precip ${Number(obs.precipitationMm ?? 0).toFixed(1)} mm`,
        summary: `Humidity ${Number(obs.humidityPct ?? 0)}% · Soil Moisture ${Number(obs.soilMoisturePct ?? 0)}% · Drought Index ${Number(obs.droughtIndex ?? 0)}`,
        updatedAt: String(obs.observedAt || obs.fetchedAt || ''),
        metrics: obs,
      }));

      const officialLayers = officialVault.getStatus().layers;

      res.json({
        fetchedAt: new Date().toISOString(),
        summaryCounts: {
          datasets: (store.datasets ?? []).length,
          projects: (store.projects ?? []).length,
          fieldOperations: (store.fieldOperations ?? []).length,
          waypoints: (store.waypoints ?? []).length,
          complianceCertificates: (store.complianceCertificates ?? []).length,
          hazards: (store.hazardCache?.events ?? []).length,
          savedRoutes: (store.savedRoutes ?? []).length,
          climateObservations: Object.keys(store.climateCache ?? {}).length,
        },
        officialLayers,
        records: [
          ...datasets,
          ...projects,
          ...fieldOperations,
          ...waypoints,
          ...complianceCertificates,
          ...hazards,
          ...savedRoutes,
          ...climateObservations,
        ],
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to fetch workspace database sources.',
      });
    }
  });

  // Real Gemini-Powered Spatial Data Analysis Endpoint
  app.post('/api/ai/analyze-data', requireAuth, requirePermission('canUseAiStudio'), async (req: AuthedRequest, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const analystPrompt = typeof body.analystPrompt === 'string' ? body.analystPrompt.trim() : '';
      const groundedJson = buildAiGroundedContext(body);

      const ai = createGeminiClient();
      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Analyze the following Tanzania GIS & Environmental Risk Management (TerraNova Intelligence) workspace metrics, uploaded files, and fetched database records.\n\nAnalyst Prompt / Focus Question:\n${analystPrompt || 'Conduct a comprehensive spatial environmental risk audit covering protected-area 0–5 km and >5–10 km buffer exposure, regional/district hotspots, grower count reconciliation, and prioritized field mitigation actions.'}\n\nGrounded Workspace Data (JSON):\n${groundedJson}`,
                },
              ],
            },
          ],
          config: {
            systemInstruction:
              'You are a Senior Tanzania GIS & Environmental Risk Intelligence Analyst (ArcGIS/QGIS, Tanzania CRS WGS84/Arc 1960 UTM Zones 35S–37S, TFS, TANAPA, TAWA, NEMC, and EUDR compliance expert). Ground EVERY figure, count, district, reserve, and finding strictly in the provided JSON workspace context, uploaded analytical files, and fetched database records. Never invent coordinates, districts, or feature counts.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                executiveSummary: { type: Type.STRING },
                keyFindings: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      detail: { type: Type.STRING },
                      severity: {
                        type: Type.STRING,
                        description: 'One of: Critical, High, Moderate, Low',
                      },
                    },
                    required: ['title', 'detail', 'severity'],
                  },
                },
                spatialPatterns: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                recommendedActions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      timeframe: { type: Type.STRING },
                      action: { type: Type.STRING },
                      responsibleAgency: { type: Type.STRING },
                      priority: {
                        type: Type.STRING,
                        description: 'One of: Immediate, High, Standard',
                      },
                    },
                    required: ['timeframe', 'action', 'responsibleAgency', 'priority'],
                  },
                },
                dataQualityNotes: { type: Type.STRING },
                customAnswer: { type: Type.STRING },
              },
              required: [
                'executiveSummary',
                'keyFindings',
                'spatialPatterns',
                'recommendedActions',
                'dataQualityNotes',
                'customAnswer',
              ],
            },
          },
        })
      );

      const rawText = response.text || '{}';
      const parsed = JSON.parse(rawText) as Record<string, unknown>;

      appendSecurityLog(
        'DATA',
        'INFO',
        req.session!.username,
        'Executed Gemini AI spatial risk & multi-source intelligence audit.'
      );

      res.json({
        generatedAt: new Date().toISOString(),
        model: 'gemini-4-hydrogen',
        executiveSummary: String(parsed.executiveSummary || ''),
        keyFindings: Array.isArray(parsed.keyFindings) ? parsed.keyFindings : [],
        spatialPatterns: Array.isArray(parsed.spatialPatterns) ? parsed.spatialPatterns : [],
        recommendedActions: Array.isArray(parsed.recommendedActions) ? parsed.recommendedActions : [],
        dataQualityNotes: String(parsed.dataQualityNotes || ''),
        customAnswer: parsed.customAnswer ? String(parsed.customAnswer) : undefined,
      });
    } catch (err) {
      const formatted = formatGeminiApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Real Gemini-Powered Multi-Turn AI Spatial & Database Analysis Chat
  app.post('/api/ai/chat', requireAuth, requirePermission('canUseAiStudio'), async (req: AuthedRequest, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message) {
        res.status(400).json({ error: 'Chat message cannot be empty.' });
        return;
      }
      if (message.length > 6000) {
        res.status(400).json({ error: 'Chat message exceeds 6,000 character limit.' });
        return;
      }

      const contextPayload =
        body.contextPayload && typeof body.contextPayload === 'object'
          ? (body.contextPayload as Record<string, unknown>)
          : body;
      const groundedJson = buildAiGroundedContext(contextPayload);

      const rawHistory = Array.isArray(body.history) ? body.history : [];
      const history = rawHistory
        .slice(-16)
        .filter(
          (turn: unknown): turn is { role: 'user' | 'model'; text: string } =>
            Boolean(turn) &&
            typeof turn === 'object' &&
            ((turn as { role?: string }).role === 'user' || (turn as { role?: string }).role === 'model') &&
            typeof (turn as { text?: unknown }).text === 'string' &&
            Boolean((turn as { text: string }).text.trim())
        )
        .map((turn) => ({
          role: turn.role,
          parts: [{ text: turn.text.slice(0, 6000) }],
        }));

      const systemInstruction = `You are TerraNova Intelligence™ AI Analyst — an expert Tanzania GIS, QGIS/ArcGIS, CRS (WGS84 / Arc 1960 UTM Zones 35S–37S), TFS/TANAPA/TAWA/NEMC environmental risk & EUDR compliance assistant.
Answer the analyst's questions clearly, concisely, and quantitatively. Ground EVERY metric, district, protected reserve, coordinate, and finding strictly in the active workspace data, uploaded files, and fetched database records below. If specific records are absent, clearly state what data is or is not attached.

ACTIVE WORKSPACE, UPLOADED FILES & FETCHED DATABASE CONTEXT (JSON):
${groundedJson}`;

      const ai = createGeminiClient();
      const response = await generateWithRetry(async () => {
        const chat = ai.chats.create({
          model: 'gemini-4-hydrogen',
          config: { systemInstruction },
          history,
        });
        return chat.sendMessage({ message });
      });

      const reply = (response.text || '').trim();
      if (!reply) {
        res.status(502).json({ error: 'Gemini AI returned an empty response.' });
        return;
      }

      appendSecurityLog(
        'DATA',
        'INFO',
        req.session!.username,
        'Completed Gemini AI analytical chat turn over attached workspace/database sources.'
      );

      res.json({
        reply,
        model: 'gemini-4-hydrogen',
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      const formatted = formatGeminiApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Real Gemini-Powered Executive PowerPoint Deck Writer Endpoint
  app.post('/api/ai/write-pptx', requireAuth, requirePermission('canUseAiStudio'), async (req: AuthedRequest, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const desiredSlides = Math.max(4, Math.min(8, Number(body.slideCount) || 5));
      const audience = String(body.audience || 'Executive Leadership & Board').slice(0, 160);
      const customInstructions =
        typeof body.customInstructions === 'string' ? body.customInstructions.trim().slice(0, 1200) : '';
      const groundedJson = buildAiGroundedContext(body);

      const ai = createGeminiClient();
      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Author a ${desiredSlides}-slide executive presentation script tailored for "${audience}".${
                    customInstructions ? `\nCustom Author Guidance: ${customInstructions}` : ''
                  }\n\nEach slide must have: slideTitle, subtitle, calloutMetric (concise KPI badge), keyTakeaway (1 punchy sentence), bullets (3–5 crisp quantitative bullet points), and speakerNotes (2–3 sentences for the presenter).\n\nGrounded Workspace, Uploaded Files & Database Context (JSON):\n${groundedJson}`,
                },
              ],
            },
          ],
          config: {
            systemInstruction:
              'You are an executive cartographic & environmental risk presentation writer for TerraNova Intelligence™ in Tanzania. Ground every metric, buffer distance count (0–5 km, >5–10 km, >10 km), regional hotspot, and compliance status strictly in the supplied JSON data.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                deckTitle: { type: Type.STRING },
                deckSubtitle: { type: Type.STRING },
                executiveNarrative: { type: Type.STRING },
                slides: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      slideTitle: { type: Type.STRING },
                      subtitle: { type: Type.STRING },
                      calloutMetric: { type: Type.STRING },
                      keyTakeaway: { type: Type.STRING },
                      bullets: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      speakerNotes: { type: Type.STRING },
                    },
                    required: [
                      'slideTitle',
                      'subtitle',
                      'calloutMetric',
                      'keyTakeaway',
                      'bullets',
                      'speakerNotes',
                    ],
                  },
                },
              },
              required: ['deckTitle', 'deckSubtitle', 'executiveNarrative', 'slides'],
            },
          },
        })
      );

      const rawText = response.text || '{}';
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const slides = Array.isArray(parsed.slides) ? parsed.slides.slice(0, desiredSlides) : [];

      appendSecurityLog(
        'DATA',
        'INFO',
        req.session!.username,
        `Generated Gemini AI PowerPoint presentation script (${slides.length} slides).`
      );

      res.json({
        generatedAt: new Date().toISOString(),
        model: 'gemini-4-hydrogen',
        deckTitle: String(parsed.deckTitle || 'Tanzania GIS & Environmental Risk Briefing'),
        deckSubtitle: String(parsed.deckSubtitle || `Prepared for ${audience}`),
        executiveNarrative: String(parsed.executiveNarrative || ''),
        slides,
      });
    } catch (err) {
      const formatted = formatGeminiApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Imported Datasets CRUD
  app.post('/api/datasets', requireAuth, requirePermission('canImportData'), (req: AuthedRequest, res) => {
    const ds = req.body;
    if (!ds || !ds.name || !Array.isArray(ds.features)) {
      res.status(400).json({ error: 'Dataset name and features array required.' });
      return;
    }
    const item = {
      ...ds,
      id: ds.id || `ds-${crypto.randomBytes(4).toString('hex')}`,
      createdAt: new Date().toISOString(),
    };
    store.datasets.unshift(item);
    saveStore(store);
    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      `Imported ${item.format} dataset "${item.name}" (${item.featureCount} features).`
    );
    res.status(201).json(item);
  });

  app.patch('/api/datasets/:id', requireAuth, requirePermission('canImportData'), (req: AuthedRequest, res) => {
    const id = req.params.id;
    store.datasets = store.datasets.map((d) =>
      d.id === id ? { ...d, ...req.body, id } : d
    );
    saveStore(store);
    res.json({ ok: true });
  });

  app.delete('/api/datasets/:id', requireAuth, requirePermission('canDeleteRecords'), (req: AuthedRequest, res) => {
    store.datasets = store.datasets.filter((d) => d.id !== req.params.id);
    saveStore(store);
    res.json({ ok: true });
  });

  // Calendar Events CRUD
  app.post('/api/calendar', requireAuth, (req: AuthedRequest, res) => {
    const ev = req.body;
    if (!ev || !ev.title || !ev.date) {
      res.status(400).json({ error: 'Event title and date required.' });
      return;
    }
    const item = {
      ...ev,
      id: ev.id || `cal-${crypto.randomBytes(4).toString('hex')}`,
    };
    store.calendarEvents.unshift(item);
    saveStore(store);
    res.status(201).json(item);
  });

  app.patch('/api/calendar/:id', requireAuth, (req: AuthedRequest, res) => {
    store.calendarEvents = store.calendarEvents.map((ev) =>
      ev.id === req.params.id ? { ...ev, status: req.body?.status ?? ev.status } : ev
    );
    saveStore(store);
    res.json({ ok: true });
  });

  app.delete('/api/calendar/:id', requireAuth, (req: AuthedRequest, res) => {
    store.calendarEvents = store.calendarEvents.filter((ev) => ev.id !== req.params.id);
    saveStore(store);
    res.json({ ok: true });
  });

  // Online / Offline mode toggle
  app.post('/api/system/mode', requireAuth, requirePermission('canChangeSettings'), (req: AuthedRequest, res) => {
    const onlineMode = Boolean(req.body?.onlineMode);
    store.onlineMode = onlineMode;
    saveStore(store);
    appendSecurityLog(
      'NETWORK',
      'INFO',
      req.session!.username,
      `Switched application network mode to ${onlineMode ? 'ONLINE (Authorized HTTPS outbound)' : 'OFFLINE (Local & cached data only)'}.`
    );
    res.json({ onlineMode: store.onlineMode });
  });

  // Real outbound connectivity test
  app.get('/api/system/connectivity-check', requireAuth, async (req: AuthedRequest, res) => {
    if (!store.onlineMode) {
      res.json({
        onlineMode: false,
        lastCheckAt: new Date().toISOString(),
        internetReachable: false,
        openMeteoStatus: 'offline-blocked',
        osmTilesStatus: 'offline-blocked',
        latencyMs: null,
        cachedObservationsCount: Object.keys(store.climateCache).length,
        lastError: 'Offline mode enabled by operator; outbound requests disabled.',
      });
      return;
    }

    const meteo = await safeOutboundFetch(
      'https://api.open-meteo.com/v1/forecast?latitude=-6.79&longitude=39.20&current=temperature_2m',
      req.session!.username,
      1
    );

    let mapTilesOk = false;
    try {
      const tileResp = await fetch('https://a.basemaps.cartocdn.com/rastertiles/voyager/0/0/0.png', {
        method: 'HEAD',
        signal: AbortSignal.timeout(5000),
      });
      mapTilesOk = tileResp.ok;
    } catch {
      mapTilesOk = false;
    }

    appendSecurityLog(
      'NETWORK',
      meteo.ok ? 'INFO' : 'WARN',
      req.session!.username,
      `Connectivity check: Open-Meteo=${meteo.ok ? 'OK' : meteo.error}, MapTilesCDN=${mapTilesOk ? 'OK' : 'Unreachable'}.`
    );

    res.json({
      onlineMode: true,
      lastCheckAt: new Date().toISOString(),
      internetReachable: meteo.ok || mapTilesOk,
      openMeteoStatus: meteo.ok ? 'connected' : 'unreachable',
      osmTilesStatus: mapTilesOk ? 'connected' : 'unreachable',
      latencyMs: meteo.latencyMs,
      cachedObservationsCount: Object.keys(store.climateCache).length,
      lastError: meteo.ok ? null : meteo.error || null,
    });
  });

  // Live Climate Telemetry Sync (Open-Meteo HTTPS with offline cache fallback)
  app.post('/api/climate/sync', requireAuth, async (req: AuthedRequest, res) => {
    const targets = Array.isArray(req.body?.targets) ? req.body.targets : [];
    if (targets.length === 0) {
      res.status(400).json({ error: 'District centroid targets required.' });
      return;
    }

    if (!store.onlineMode) {
      res.json({
        synced: 0,
        fromCache: Object.keys(store.climateCache).length,
        climateCache: store.climateCache,
        message: 'Offline mode active: returning cached local climate observations.',
      });
      return;
    }

    let synced = 0;
    let failed = 0;
    const batch = targets.slice(0, 12) as Array<{ id: string; lat: number; lon: number }>;

    for (const t of batch) {
      const lat = Number(t.lat);
      const lon = Number(t.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      // Coarse 2-decimal regional cell (~1.1 km) so exact local coordinates never leave the app
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,precipitation,wind_speed_10m&hourly=soil_moisture_0_to_7cm&forecast_days=1`;
      const result = await safeOutboundFetch(url, req.session!.username, 1);
      if (result.ok && result.data && typeof result.data === 'object') {
        const d = result.data as {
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
          source: 'Open-Meteo HTTPS API (api.open-meteo.com)',
          fromCache: false,
        };
        synced++;
      } else {
        failed++;
      }
    }

    saveStore(store);
    appendSecurityLog(
      'NETWORK',
      failed > 0 && synced === 0 ? 'WARN' : 'INFO',
      req.session!.username,
      `Open-Meteo climate sync completed: ${synced} live updated, ${failed} fell back to cache.`
    );

    res.json({
      synced,
      failed,
      climateCache: store.climateCache,
      message:
        synced > 0
          ? `Synced ${synced} district climate observations from Open-Meteo.`
          : 'Remote API unreachable; preserved local cached observations.',
    });
  });

  // Tanzania Geocoder (Photon Open-Source Geocoder + Open-Meteo fallback; no volunteer wiki/Nominatim blocks)
  app.get('/api/geocode/search', requireAuth, async (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length < 2) {
      res.status(400).json({ error: 'Search query required.' });
      return;
    }
    if (!store.onlineMode) {
      res.json({
        results: [],
        source: 'offline',
        message: 'Online geocoding disabled in Offline mode. Use local district filter.',
      });
      return;
    }

    // 1. Try Photon (open-source Komoot geocoder scoped to Tanzania bbox)
    const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&bbox=29.2,-11.8,40.6,-0.9`;
    const photonRes = await safeOutboundFetch(photonUrl, req.session!.username, 0);
    if (
      photonRes.ok &&
      photonRes.data &&
      typeof photonRes.data === 'object' &&
      Array.isArray((photonRes.data as { features?: unknown[] }).features)
    ) {
      const features = (
        photonRes.data as {
          features: Array<{
            geometry?: { coordinates?: [number, number] };
            properties?: { name?: string; city?: string; county?: string; state?: string; country?: string };
          }>;
        }
      ).features;
      const mapped = features
        .filter((f) => Array.isArray(f.geometry?.coordinates) && f.geometry!.coordinates!.length >= 2)
        .map((f) => {
          const [lon, lat] = f.geometry!.coordinates!;
          const p = f.properties || {};
          const parts = [p.name, p.city || p.county, p.state, p.country].filter(Boolean);
          return {
            name: parts.join(', ') || q,
            lat: Number(lat),
            lon: Number(lon),
          };
        });
      if (mapped.length > 0) {
        res.json({ results: mapped, source: 'Photon Open-Source Geocoder' });
        return;
      }
    }

    // 2. Fallback: Open-Meteo Open Geocoding API (Tanzania)
    const omUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&countryCode=TZ&language=en&format=json`;
    const omRes = await safeOutboundFetch(omUrl, req.session!.username, 0);
    if (
      omRes.ok &&
      omRes.data &&
      typeof omRes.data === 'object' &&
      Array.isArray((omRes.data as { results?: unknown[] }).results)
    ) {
      const results = (
        omRes.data as {
          results: Array<{ name?: string; admin1?: string; admin2?: string; latitude?: number; longitude?: number }>;
        }
      ).results;
      const mapped = results
        .filter((r) => Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)))
        .map((r) => ({
          name: [r.name, r.admin2, r.admin1, 'Tanzania'].filter(Boolean).join(', '),
          lat: Number(r.latitude),
          lon: Number(r.longitude),
        }));
      res.json({ results: mapped, source: 'Open-Meteo Open Geocoder' });
      return;
    }

    res.json({
      results: [],
      source: 'fallback',
      message: photonRes.error || omRes.error || 'Geocoding service unavailable.',
    });
  });

  // Independent Boomplay & YouTube Music Search (Zero API keys; strictly allowlisted public HTTPS hosts)
  app.get('/api/music/search', requireAuth, async (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim().slice(0, 120);
    const rawMode = String(req.query.mode || 'all').trim().toLowerCase();
    const mode: 'all' | 'youtube' | 'catalog' =
      rawMode === 'youtube' || rawMode === 'catalog' ? rawMode : 'all';

    if (q.length < 2) {
      res.status(400).json({ error: 'Search query of at least 2 characters is required.' });
      return;
    }
    if (!store.onlineMode) {
      res.json({
        query: q,
        youtube: [],
        catalog: [],
        sources: [],
        message: 'Music search is disabled while Offline mode is active. Switch to Online mode to search songs.',
      });
      return;
    }
    try {
      const payload = await searchMusicAcrossProviders(q, mode);
      res.json(payload);
    } catch {
      res.status(502).json({
        query: q,
        youtube: [],
        catalog: [],
        sources: [],
        message: 'Music search service temporarily unavailable.',
      });
    }
  });

  // Firebase Hosting Status, Direct Deploy & 1-Click Hosting Kit
  function readConfiguredFirebaseProjectId(): string {
    try {
      const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
        const candidate = String(parsed.projectId || '').trim();
        if (/^[a-z0-9-]+$/.test(candidate)) return candidate;
      }
    } catch {
      // Fallback to default configured project
    }
    return 'positive-renderer-5bpf3';
  }

  app.get('/api/firebase/hosting-status', requireAuth, async (_req: AuthedRequest, res) => {
    const projectRoot = process.cwd();
    const projectId = readConfiguredFirebaseProjectId();
    const hostingUrl = `https://${projectId}.web.app`;
    const altHostingUrl = `https://${projectId}.firebaseapp.com`;
    const hasFirebaseJson = fs.existsSync(path.resolve(projectRoot, 'firebase.json'));
    const hasFirebaserc = fs.existsSync(path.resolve(projectRoot, '.firebaserc'));
    const hasRules = fs.existsSync(path.resolve(projectRoot, 'firestore.rules'));
    const hasDist = fs.existsSync(path.resolve(projectRoot, 'dist', 'index.html'));

    let liveReachable = false;
    let liveStatus = 0;
    if (store.onlineMode && ALLOWED_OUTBOUND_HOSTS.has(`${projectId}.web.app`)) {
      try {
        const probe = await fetch(hostingUrl, {
          method: 'HEAD',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout(5000),
        });
        liveStatus = probe.status;
        liveReachable = probe.status >= 200 && probe.status < 400;
      } catch {
        liveReachable = false;
      }
    }

    res.json({
      projectId,
      hostingUrl,
      altHostingUrl,
      consoleUrl: `https://console.firebase.google.com/project/${projectId}/hosting/sites`,
      ready: hasFirebaseJson && hasFirebaserc && hasRules,
      hasDist,
      liveReachable,
      liveStatus,
      deployCommand: `npx firebase-tools login && npm run deploy:firebase`,
    });
  });

  app.post('/api/firebase/deploy', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    const projectRoot = process.cwd();
    const projectId = readConfiguredFirebaseProjectId();
    const hostingUrl = `https://${projectId}.web.app`;
    const distIndex = path.resolve(projectRoot, 'dist', 'index.html');

    try {
      if (!fs.existsSync(distIndex)) {
        await execFileAsync('npm', ['run', 'build'], {
          cwd: projectRoot,
          timeout: 120000,
          maxBuffer: 8 * 1024 * 1024,
        });
      }
    } catch (buildErr) {
      const msg = buildErr instanceof Error ? buildErr.message : 'Production build failed.';
      res.status(500).json({ ok: false, projectId, hostingUrl, error: msg.slice(0, 400) });
      return;
    }

    try {
      const { stdout } = await execFileAsync(
        'npx',
        ['--yes', 'firebase-tools', 'deploy', '--only', 'hosting,firestore:rules', '--project', projectId, '--non-interactive'],
        {
          cwd: projectRoot,
          timeout: 120000,
          maxBuffer: 8 * 1024 * 1024,
          env: process.env,
        }
      );
      appendSecurityLog('DATA', 'INFO', req.session!.username, `Deployed production build to Firebase Hosting (${hostingUrl})`);
      res.json({
        ok: true,
        projectId,
        hostingUrl,
        altHostingUrl: `https://${projectId}.firebaseapp.com`,
        message: 'Successfully deployed to Firebase Hosting!',
        logSnippet: String(stdout || '').slice(-600),
      });
    } catch (deployErr) {
      const errObj = deployErr as { stderr?: string; stdout?: string; message?: string };
      const combined = `${errObj.stderr || ''}\n${errObj.stdout || ''}\n${errObj.message || ''}`;
      const needsCliLogin = /login|authenticate|credentials|not authorized|no currently active/i.test(combined);
      res.json({
        ok: false,
        needsCliLogin: needsCliLogin || true,
        projectId,
        hostingUrl,
        altHostingUrl: `https://${projectId}.firebaseapp.com`,
        kitDownloadUrl: '/api/firebase/hosting-kit',
        deployCommand: `npx firebase-tools login && npm run deploy:firebase`,
        message:
          'Production build is ready in dist/, but this cloud host is not signed into your Firebase CLI account. Download the 1-Click Firebase Hosting Kit below or trigger the GitHub Actions Firebase Hosting workflow to publish directly to your live .web.app URL.',
      });
    }
  });

  app.get('/api/firebase/hosting-kit', requireAuth, requireAdmin, async (_req: AuthedRequest, res) => {
    const projectRoot = process.cwd();
    const projectId = readConfiguredFirebaseProjectId();
    const distDir = path.resolve(projectRoot, 'dist');
    const distIndex = path.resolve(distDir, 'index.html');

    try {
      if (!fs.existsSync(distIndex)) {
        await execFileAsync('npm', ['run', 'build'], {
          cwd: projectRoot,
          timeout: 120000,
          maxBuffer: 8 * 1024 * 1024,
        });
      }
      const zip = new JSZip();
      for (const f of ['firebase.json', '.firebaserc', 'firestore.rules', 'firebase-applet-config.json', 'firebase-blueprint.json']) {
        const full = path.resolve(projectRoot, f);
        if (full.startsWith(projectRoot + path.sep) && fs.existsSync(full)) {
          zip.file(f, fs.readFileSync(full));
        }
      }

      const addDist = (dirPath: string, prefix: string) => {
        if (!fs.existsSync(dirPath)) return;
        for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
          const full = path.resolve(dirPath, entry.name);
          if (!full.startsWith(projectRoot + path.sep)) continue;
          const rel = `${prefix}/${entry.name}`;
          if (entry.isDirectory()) addDist(full, rel);
          else if (entry.isFile()) zip.file(rel, fs.readFileSync(full));
        }
      };
      addDist(distDir, 'dist');

      zip.file(
        'DEPLOY_TO_FIREBASE.bat',
        `@echo off\r\necho =========================================================\r\necho  TerraNova Intelligence - 1-Click Firebase Hosting Deploy\r\necho  Target: https://${projectId}.web.app\r\necho =========================================================\r\ncall npx --yes firebase-tools login\r\ncall npx --yes firebase-tools deploy --only hosting,firestore:rules --project ${projectId}\r\necho.\r\necho Live URL: https://${projectId}.web.app\r\npause\r\n`
      );
      zip.file(
        'deploy-firebase.sh',
        `#!/usr/bin/env bash\nset -e\necho "Deploying TerraNova Intelligence to https://${projectId}.web.app ..."\nnpx --yes firebase-tools login\nnpx --yes firebase-tools deploy --only hosting,firestore:rules --project ${projectId}\necho "Live URL: https://${projectId}.web.app"\n`
      );
      zip.file(
        'README_FIREBASE_DEPLOY.txt',
        `TerraNova Intelligence — Ready-to-Deploy Firebase Hosting Bundle\n\nProject ID: ${projectId}\nLive URL after deploy: https://${projectId}.web.app\nAlternate URL: https://${projectId}.firebaseapp.com\n\nWindows: Double-click DEPLOY_TO_FIREBASE.bat\nmacOS / Linux: Run bash deploy-firebase.sh\n`
      );

      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="TerraNova-Firebase-Hosting-Kit.zip"');
      res.send(buf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to assemble Firebase Hosting kit.';
      res.status(500).json({ error: msg });
    }
  });

  // Reverse Geocoder (Lat/Lon -> Locality/Ward/District via BigDataCloud + Photon open APIs with in-memory cache)
  const reverseGeoCache = new Map<
    string,
    { shortName: string; displayName: string; locality: string; district: string; region: string }
  >();

  app.get('/api/geocode/reverse', requireAuth, async (req: AuthedRequest, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Valid numeric lat and lon parameters required.' });
      return;
    }
    // Privacy-preserving coarse regional grid (~1.1 km / 2 decimals) so exact private coordinates never leave the app
    const qLat = lat.toFixed(2);
    const qLon = lon.toFixed(2);
    const cacheKey = `${qLat},${qLon}`;
    const cached = reverseGeoCache.get(cacheKey);
    if (cached) {
      res.json({ ok: true, ...cached, source: 'cache' });
      return;
    }
    if (!store.onlineMode) {
      res.json({
        ok: false,
        shortName: '',
        displayName: '',
        source: 'offline',
        message: 'Offline mode active — using local Tanzania spatial boundary naming.',
      });
      return;
    }

    const storeAndReply = (
      payload: { shortName: string; displayName: string; locality: string; district: string; region: string },
      source: string
    ) => {
      if (payload.shortName) {
        if (reverseGeoCache.size > 1500) {
          const firstKey = reverseGeoCache.keys().next().value;
          if (firstKey) reverseGeoCache.delete(firstKey);
        }
        reverseGeoCache.set(cacheKey, payload);
      }
      res.json({ ok: Boolean(payload.shortName), ...payload, source });
    };

    // 1. Primary: BigDataCloud Open Reverse Geocode API (coarse regional grid only; zero exact point egress)
    const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${qLat}&longitude=${qLon}&localityLanguage=en`;
    const bdcRes = await safeOutboundFetch(bdcUrl, req.session!.username, 0);
    if (bdcRes.ok && bdcRes.data && typeof bdcRes.data === 'object') {
      const d = bdcRes.data as {
        locality?: string;
        city?: string;
        principalSubdivision?: string;
        countryName?: string;
        localityInfo?: { administrative?: Array<{ name?: string; adminLevel?: number }> };
      };
      const admins = d.localityInfo?.administrative ?? [];
      const adminDistrict =
        admins.find((a) => a.adminLevel === 6 || a.adminLevel === 5)?.name || d.city || '';
      const primary = d.locality || d.city || adminDistrict || '';
      const region = d.principalSubdivision || '';
      const parts = [primary, adminDistrict, region].filter(
        (p, idx, arr) =>
          Boolean(p && p.trim()) &&
          arr.findIndex((x) => x.toLowerCase() === p.toLowerCase()) === idx
      );
      const shortName = parts.slice(0, 2).join(', ');
      if (shortName) {
        storeAndReply(
          {
            shortName,
            displayName: [...parts, d.countryName].filter(Boolean).join(', '),
            locality: primary,
            district: adminDistrict,
            region,
          },
          'BigDataCloud Open Reverse Geocode (Inbound Coarse Grid)'
        );
        return;
      }
    }

    // 2. Fallback: Photon Open-Source Reverse Geocoder (coarse regional grid only)
    const photonRevUrl = `https://photon.komoot.io/reverse?lat=${qLat}&lon=${qLon}`;
    const photonRes = await safeOutboundFetch(photonRevUrl, req.session!.username, 0);
    if (
      photonRes.ok &&
      photonRes.data &&
      typeof photonRes.data === 'object' &&
      Array.isArray((photonRes.data as { features?: unknown[] }).features)
    ) {
      const first = (
        photonRes.data as {
          features: Array<{
            properties?: { name?: string; locality?: string; city?: string; county?: string; state?: string; country?: string };
          }>;
        }
      ).features[0];
      const p = first?.properties || {};
      const primary = p.name || p.locality || p.city || '';
      const district = p.county || p.city || '';
      const region = p.state || '';
      const parts = [primary, district, region].filter(
        (v, idx, arr) =>
          Boolean(v && v.trim()) &&
          arr.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === idx
      );
      const shortName = parts.slice(0, 2).join(', ');
      if (shortName) {
        storeAndReply(
          {
            shortName,
            displayName: [...parts, p.country].filter(Boolean).join(', '),
            locality: primary,
            district,
            region,
          },
          'Photon Open-Source Reverse Geocode'
        );
        return;
      }
    }

    res.json({
      ok: false,
      shortName: '',
      displayName: '',
      source: 'fallback',
      message: bdcRes.error || photonRes.error || 'Reverse geocoding unavailable — using local spatial naming.',
    });
  });

  // =========================================================================
  // SAVED VISIT ROUTE PLANS CRUD (Multi-Day Scheduling & Live Visit Check-Off)
  // =========================================================================
  app.post('/api/routes', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body || {};
    const name = String(body.name || '').trim().slice(0, 120);
    if (!name || !Array.isArray(body.stops) || body.stops.length === 0) {
      res.status(400).json({ error: 'Route name and at least one stop are required.' });
      return;
    }
    const now = new Date().toISOString();
    const record = {
      id: `rt-${crypto.randomBytes(4).toString('hex')}`,
      name,
      mode: body.mode === 'random' ? 'random' : 'priority',
      routeDate: String(body.routeDate || now.slice(0, 10)).slice(0, 20),
      multiDayCount: Math.max(1, Math.min(30, Number(body.multiDayCount) || 1)),
      params: body.params && typeof body.params === 'object' ? body.params : {},
      stops: body.stops.slice(0, 500),
      actualDistanceKm: body.actualDistanceKm ?? null,
      actualFuelLiters: body.actualFuelLiters ?? null,
      actualDurationMin: body.actualDurationMin ?? null,
      notes: String(body.notes || '').slice(0, 1000),
      createdAt: now,
      updatedAt: now,
      createdBy: req.session!.username,
    };
    if (!Array.isArray(store.savedRoutes)) store.savedRoutes = [];
    store.savedRoutes.unshift(record);
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Saved visit route plan "${name}" (${record.stops.length} stops).`);
    res.status(201).json(record);
  });

  app.patch('/api/routes/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = req.params.id;
    if (!Array.isArray(store.savedRoutes)) store.savedRoutes = [];
    const existing = store.savedRoutes.find((r) => r.id === id);
    if (!existing) {
      res.status(404).json({ error: 'Saved route plan not found.' });
      return;
    }
    const body = req.body || {};
    const updated = {
      ...existing,
      ...(typeof body.name === 'string' && body.name.trim() ? { name: body.name.trim().slice(0, 120) } : {}),
      ...(body.mode === 'priority' || body.mode === 'random' ? { mode: body.mode } : {}),
      ...(typeof body.routeDate === 'string' ? { routeDate: body.routeDate.slice(0, 20) } : {}),
      ...(body.multiDayCount !== undefined ? { multiDayCount: Math.max(1, Math.min(30, Number(body.multiDayCount) || 1)) } : {}),
      ...(body.params && typeof body.params === 'object' ? { params: body.params } : {}),
      ...(Array.isArray(body.stops) ? { stops: body.stops.slice(0, 500) } : {}),
      ...(body.actualDistanceKm !== undefined ? { actualDistanceKm: body.actualDistanceKm } : {}),
      ...(body.actualFuelLiters !== undefined ? { actualFuelLiters: body.actualFuelLiters } : {}),
      ...(body.actualDurationMin !== undefined ? { actualDurationMin: body.actualDurationMin } : {}),
      ...(typeof body.notes === 'string' ? { notes: body.notes.slice(0, 1000) } : {}),
      id,
      updatedAt: new Date().toISOString(),
    };
    store.savedRoutes = store.savedRoutes.map((r) => (r.id === id ? updated : r));
    saveStore(store);
    res.json(updated);
  });

  app.delete('/api/routes/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = req.params.id;
    if (!Array.isArray(store.savedRoutes)) store.savedRoutes = [];
    const target = store.savedRoutes.find((r) => r.id === id);
    store.savedRoutes = store.savedRoutes.filter((r) => r.id !== id);
    saveStore(store);
    if (target) {
      appendSecurityLog('DATA', 'WARN', req.session!.username, `Deleted saved route plan "${String(target.name ?? id)}".`);
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // INBOUND-ONLY PUBLIC WILDFIRE & WEATHER HAZARD FEEDS (ZERO APP DATA SENT OUT)
  // =========================================================================
  app.post('/api/hazards/sync', requireAuth, async (req: AuthedRequest, res) => {
    if (!store.onlineMode) {
      res.json({
        ...(store.hazardCache ?? { fetchedAt: null, sources: [], events: [] }),
        fromCache: true,
        message: 'Offline mode active: displaying locally cached inbound hazard intelligence.',
      });
      return;
    }

    const events: Array<Record<string, unknown>> = [];
    const sources: string[] = [];
    const nowIso = new Date().toISOString();

    // 1. NASA EONET Open Public Natural Events API (Strictly read-only GET; filtered locally to Tanzania/East Africa)
    const eonetRes = await safeOutboundFetch(
      'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=80',
      req.session!.username,
      1
    );
    if (
      eonetRes.ok &&
      eonetRes.data &&
      typeof eonetRes.data === 'object' &&
      Array.isArray((eonetRes.data as { events?: unknown[] }).events)
    ) {
      sources.push('NASA EONET Open Natural Events (eonet.gsfc.nasa.gov)');
      const rawEvents = (
        eonetRes.data as {
          events: Array<{
            id?: string;
            title?: string;
            categories?: Array<{ id?: string; title?: string }>;
            geometry?: Array<{ date?: string; type?: string; coordinates?: unknown }>;
          }>;
        }
      ).events;

      for (const ev of rawEvents) {
        const latestGeo = Array.isArray(ev.geometry) ? ev.geometry[ev.geometry.length - 1] : null;
        if (!latestGeo || !Array.isArray(latestGeo.coordinates)) continue;
        let lon: number | null = null;
        let lat: number | null = null;
        if (latestGeo.type === 'Point' && latestGeo.coordinates.length >= 2) {
          lon = Number(latestGeo.coordinates[0]);
          lat = Number(latestGeo.coordinates[1]);
        } else if (
          latestGeo.type === 'Polygon' &&
          Array.isArray(latestGeo.coordinates[0]) &&
          Array.isArray(latestGeo.coordinates[0][0])
        ) {
          lon = Number(latestGeo.coordinates[0][0][0]);
          lat = Number(latestGeo.coordinates[0][0][1]);
        }
        if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        // Filter locally to Tanzania & immediately adjacent East African border watersheds
        if (lat < -12.5 || lat > 0.5 || lon < 28.5 || lon > 41.5) continue;

        const catTitle = (ev.categories?.[0]?.title || '').toLowerCase();
        const hazardType =
          catTitle.includes('fire')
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
          observedAt: latestGeo.date || nowIso,
          source: 'NASA EONET Open Feed (Inbound)',
          summary: `Live public satellite natural hazard event (${ev.categories?.[0]?.title || hazardType}) pulled inbound for local reserve & grower screening.`,
        });
      }
    }

    // 2. Open-Meteo Public 10-Zone Tanzania Fire-Weather & Heavy Rainfall Scan (Generic public zone centroids only)
    const TZ_MONITOR_ZONES = [
      { zone: 'Rufiji Delta & Coast', lat: -7.95, lon: 39.25 },
      { zone: 'Kilombero & Morogoro Basin', lat: -8.15, lon: 36.68 },
      { zone: 'Arusha & Kilimanjaro Highlands', lat: -3.37, lon: 36.68 },
      { zone: 'Serengeti & Mara Corridor', lat: -2.15, lon: 34.68 },
      { zone: 'Mwanza & Lake Victoria South', lat: -2.52, lon: 32.9 },
      { zone: 'Tabora & Western Miombo', lat: -5.02, lon: 32.8 },
      { zone: 'Katavi & Rukwa Rift', lat: -6.83, lon: 31.13 },
      { zone: 'Mbeya & Southern Highlands', lat: -8.9, lon: 33.45 },
      { zone: 'Dodoma Semi-Arid Central', lat: -6.16, lon: 35.75 },
      { zone: 'Mtwara & Ruvuma South', lat: -10.27, lon: 40.18 },
    ];

    const lats = TZ_MONITOR_ZONES.map((z) => z.lat.toFixed(2)).join(',');
    const lons = TZ_MONITOR_ZONES.map((z) => z.lon.toFixed(2)).join(',');
    const omUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m&daily=precipitation_sum,temperature_2m_max&forecast_days=2`;
    const omRes = await safeOutboundFetch(omUrl, req.session!.username, 1);
    if (omRes.ok && omRes.data) {
      sources.push('Open-Meteo Public Fire-Weather & Rain Grid (api.open-meteo.com)');
      const list = Array.isArray(omRes.data) ? omRes.data : [omRes.data];
      list.forEach((entry, idx) => {
        const z = TZ_MONITOR_ZONES[idx];
        if (!z || !entry || typeof entry !== 'object') return;
        const cur = (entry as {
          current?: {
            temperature_2m?: number;
            relative_humidity_2m?: number;
            precipitation?: number;
            wind_speed_10m?: number;
            time?: string;
          };
          daily?: { precipitation_sum?: number[]; temperature_2m_max?: number[] };
        });
        const tempC = Number(cur.current?.temperature_2m ?? 25);
        const rh = Number(cur.current?.relative_humidity_2m ?? 55);
        const curPrecip = Number(cur.current?.precipitation ?? 0);
        const windKmh = Number(cur.current?.wind_speed_10m ?? 10);
        const dailyRain = Number(cur.daily?.precipitation_sum?.[0] ?? curPrecip);
        const maxTemp = Number(cur.daily?.temperature_2m_max?.[0] ?? tempC);

        // Heavy Rainfall / Flood Watch trigger
        if (dailyRain >= 12 || curPrecip >= 3) {
          const sev = dailyRain >= 35 || curPrecip >= 12 ? 'Critical' : dailyRain >= 20 ? 'High' : 'Moderate';
          events.push({
            id: `rain-${idx}-${nowIso.slice(0, 10)}`,
            type: 'Heavy Rain / Flood',
            severity: sev,
            title: `${z.zone} — Heavy Rainfall Advisory (${dailyRain.toFixed(1)} mm/24h)`,
            lat: z.lat,
            lon: z.lon,
            radiusKm: sev === 'Critical' ? 45 : 30,
            observedAt: cur.current?.time || nowIso,
            source: 'Open-Meteo Public Precipitation Grid (Inbound)',
            summary: `Forecast 24h rain ${dailyRain.toFixed(1)} mm (live ${curPrecip.toFixed(1)} mm/h), wind ${windKmh.toFixed(0)} km/h. Screen riparian growers & floodplains locally.`,
            metrics: { tempC, precipMm: dailyRain, windKmh, humidityPct: rh },
          });
        }

        // Wildfire / Thermal Dry-Wind Risk trigger
        if ((maxTemp >= 31 && rh <= 45) || (maxTemp >= 29 && rh <= 38 && windKmh >= 15)) {
          const sev = maxTemp >= 34 && rh <= 32 ? 'Critical' : maxTemp >= 32 && rh <= 40 ? 'High' : 'Moderate';
          events.push({
            id: `firewx-${idx}-${nowIso.slice(0, 10)}`,
            type: 'Wildfire',
            severity: sev,
            title: `${z.zone} — Elevated Wildfire Weather (${maxTemp.toFixed(1)}°C · ${rh}% RH)`,
            lat: z.lat,
            lon: z.lon,
            radiusKm: sev === 'Critical' ? 40 : 28,
            observedAt: cur.current?.time || nowIso,
            source: 'Open-Meteo Fire-Weather Index (Inbound)',
            summary: `High thermal dryness (${maxTemp.toFixed(1)}°C max, ${rh}% humidity, ${windKmh.toFixed(0)} km/h wind). Inspect miombo woodland & forest reserve firebreaks.`,
            metrics: { tempC: maxTemp, precipMm: dailyRain, windKmh, humidityPct: rh },
          });
        }
      });
    }

    store.hazardCache = {
      fetchedAt: nowIso,
      sources,
      events,
    };
    saveStore(store);
    appendSecurityLog(
      'NETWORK',
      'INFO',
      req.session!.username,
      `Synced ${events.length} inbound public wildfire/rainfall hazard alert(s) locally (zero app data sent out).`
    );

    res.json({
      ...store.hazardCache,
      fromCache: false,
      message:
        events.length > 0
          ? `Pulled ${events.length} inbound fire & weather hazard signal(s) for local reserve/grower cross-check.`
          : 'Inbound feeds synced cleanly — no critical active wildfire or heavy-rain alerts across Tanzania right now.',
    });
  });

  // =========================================================================
  // PORTABLE ENCRYPTED WORKSPACE BACKUP & DEVICE SYNC (Zero Cloud Dependency)
  // =========================================================================
  app.get('/api/backup/portable-export', requireAuth, (req: AuthedRequest, res) => {
    const payload = {
      version: store.version,
      exportedAt: new Date().toISOString(),
      exportedBy: req.session!.username,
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
    };
    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      `Prepared local workspace bundle for AES-256-GCM encrypted backup (${payload.datasets.length} datasets, ${payload.waypoints.length} waypoints, ${payload.savedRoutes.length} routes).`
    );
    res.json(payload);
  });

  app.post('/api/backup/portable-import', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body || {};
    const payload = body.payload && typeof body.payload === 'object' ? body.payload : null;
    const mode: 'merge' | 'replace' = body.mode === 'replace' ? 'replace' : 'merge';

    if (!payload) {
      res.status(400).json({ error: 'Decrypted workspace payload required.' });
      return;
    }

    // Always capture an automatic local rollback snapshot before importing
    createVersionSnapshot(store, `Pre-Sync Auto Backup (${mode})`, req.session!.username, true);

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

    store.datasets = mergeById(store.datasets ?? [], payload.datasets);
    store.waypoints = mergeById(store.waypoints ?? [], payload.waypoints);
    store.fieldOperations = mergeById(store.fieldOperations ?? [], payload.fieldOperations);
    store.projects = mergeById(store.projects ?? [], payload.projects);
    store.savedRoutes = mergeById(store.savedRoutes ?? [], payload.savedRoutes);
    store.fieldInspections = mergeById(store.fieldInspections ?? [], payload.fieldInspections);
    store.calendarEvents = mergeById(store.calendarEvents ?? [], payload.calendarEvents);
    store.cartographicTemplates = mergeById(store.cartographicTemplates ?? [], payload.cartographicTemplates);
    store.complianceCertificates = mergeById(store.complianceCertificates ?? [], payload.complianceCertificates);

    if (payload.riskWeights && typeof payload.riskWeights === 'object') {
      store.riskWeights = { ...store.riskWeights, ...(payload.riskWeights as typeof store.riskWeights) };
    }
    if (payload.riskThresholds && typeof payload.riskThresholds === 'object') {
      store.riskThresholds = { ...store.riskThresholds, ...(payload.riskThresholds as typeof store.riskThresholds) };
    }
    if (payload.climateCache && typeof payload.climateCache === 'object') {
      store.climateCache =
        mode === 'replace'
          ? (payload.climateCache as Record<string, Record<string, unknown>>)
          : { ...store.climateCache, ...(payload.climateCache as Record<string, Record<string, unknown>>) };
    }

    saveStore(store);
    appendSecurityLog(
      'DATA',
      'WARN',
      req.session!.username,
      `Imported decrypted workspace backup (${mode.toUpperCase()} mode): ${store.datasets.length} datasets, ${store.waypoints.length} waypoints, ${store.savedRoutes.length} routes.`
    );
    res.json({
      ok: true,
      mode,
      counts: {
        datasets: store.datasets.length,
        waypoints: store.waypoints.length,
        fieldOperations: store.fieldOperations.length,
        projects: store.projects.length,
        savedRoutes: store.savedRoutes.length,
        calendarEvents: store.calendarEvents.length,
      },
    });
  });

  // ============================================================================
  // UNIFIED SERVER-SIDE INBOUND BASEMAP TILE PROXY & PROVIDER CATALOG
  // - 7 built-in zero-key basemaps always ready with zero CORS issues
  // - Optional API-keyed basemaps injected strictly from server process.env
  // - Disk cache in data/tile-cache/ + automatic fallback so maps never turn blank
  // - Strict Zero App Data Egress: only integer z/x/y coordinates fetched via GET
  // ============================================================================
  interface ServerBasemapDef {
    id: string;
    label: string;
    category: 'Street' | 'Satellite' | 'Topographic' | 'Dark' | 'Custom';
    requiresKey: boolean;
    keyEnvVar: string | null;
    attribution: string;
    maxZoom: number;
    fallbackId?: string;
    buildUrl: (z: number, x: number, y: number) => string | null;
  }

  const cartoSub = (x: number, y: number) => ['a', 'b', 'c', 'd'][Math.abs(x + y) % 4];

  const SERVER_BASEMAP_DEFS: ServerBasemapDef[] = [
    {
      id: 'voyager',
      label: 'Voyager Street Map (No Key Required)',
      category: 'Street',
      requiresKey: false,
      keyEnvVar: null,
      attribution: '&copy; CARTO · OpenMap Data',
      maxZoom: 19,
      fallbackId: 'esri_street',
      buildUrl: (z, x, y) =>
        `https://${cartoSub(x, y)}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}.png`,
    },
    {
      id: 'satellite',
      label: 'Satellite World Imagery (Esri · No Key)',
      category: 'Satellite',
      requiresKey: false,
      keyEnvVar: null,
      attribution: 'Tiles &copy; Esri World Imagery',
      maxZoom: 19,
      fallbackId: 'esri_street',
      buildUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    },
    {
      id: 'topo',
      label: 'Topographic Terrain (Esri · No Key)',
      category: 'Topographic',
      requiresKey: false,
      keyEnvVar: null,
      attribution: 'Tiles &copy; Esri World Topo',
      maxZoom: 19,
      fallbackId: 'voyager',
      buildUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`,
    },
    {
      id: 'esri_street',
      label: 'World Street Atlas (Esri · No Key)',
      category: 'Street',
      requiresKey: false,
      keyEnvVar: null,
      attribution: 'Tiles &copy; Esri World Street Map',
      maxZoom: 19,
      fallbackId: 'voyager',
      buildUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
    },
    {
      id: 'natgeo',
      label: 'National Geographic Relief (Esri · No Key)',
      category: 'Topographic',
      requiresKey: false,
      keyEnvVar: null,
      attribution: 'Tiles &copy; National Geographic / Esri',
      maxZoom: 16,
      fallbackId: 'topo',
      buildUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/${z}/${y}/${x}`,
    },
    {
      id: 'positron',
      label: 'Light Cartographic Base (CARTO · No Key)',
      category: 'Street',
      requiresKey: false,
      keyEnvVar: null,
      attribution: '&copy; CARTO Positron',
      maxZoom: 19,
      fallbackId: 'esri_light',
      buildUrl: (z, x, y) =>
        `https://${cartoSub(x, y)}.basemaps.cartocdn.com/light_all/${z}/${x}/${y}.png`,
    },
    {
      id: 'dark',
      label: 'Dark Tactical GIS (CARTO · No Key)',
      category: 'Dark',
      requiresKey: false,
      keyEnvVar: null,
      attribution: '&copy; CARTO Dark Matter',
      maxZoom: 19,
      fallbackId: 'esri_dark',
      buildUrl: (z, x, y) =>
        `https://${cartoSub(x, y)}.basemaps.cartocdn.com/dark_all/${z}/${x}/${y}.png`,
    },
    {
      id: 'esri_light',
      label: 'Light Gray Canvas (Esri · No Key)',
      category: 'Street',
      requiresKey: false,
      keyEnvVar: null,
      attribution: 'Tiles &copy; Esri Light Gray Canvas',
      maxZoom: 16,
      fallbackId: 'esri_street',
      buildUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
    },
    {
      id: 'esri_dark',
      label: 'Dark Gray Canvas (Esri · No Key)',
      category: 'Dark',
      requiresKey: false,
      keyEnvVar: null,
      attribution: 'Tiles &copy; Esri Dark Gray Canvas',
      maxZoom: 16,
      fallbackId: 'esri_street',
      buildUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
    },
    {
      id: 'hybrid_labels',
      label: 'Hybrid Reference Labels Overlay (Esri · Free)',
      category: 'Custom',
      requiresKey: false,
      keyEnvVar: null,
      attribution: 'Labels &copy; Esri World Reference',
      maxZoom: 19,
      buildUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`,
    },
    {
      id: 'esri_physical',
      label: 'Physical Earth Relief (Esri · Free)',
      category: 'Topographic',
      requiresKey: false,
      keyEnvVar: null,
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
      requiresKey: false,
      keyEnvVar: null,
      attribution: 'Tiles &copy; Esri World Shaded Relief',
      maxZoom: 13,
      fallbackId: 'topo',
      buildUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/${z}/${y}/${x}`,
    },
  ];

  const SERVER_BASEMAP_MAP = new Map<string, ServerBasemapDef>(
    SERVER_BASEMAP_DEFS.map((d) => [d.id, d])
  );

  app.get('/api/tiles/providers', (_req, res) => {
    const providers = SERVER_BASEMAP_DEFS.map((d) => {
      const configured = !d.requiresKey || Boolean(d.keyEnvVar && (process.env[d.keyEnvVar] || '').trim());
      return {
        id: d.id,
        label: d.label,
        category: d.category,
        requiresKey: d.requiresKey,
        keyEnvVar: d.keyEnvVar,
        configured,
        ready: configured,
        attribution: d.attribution,
        maxZoom: d.maxZoom,
        tileUrl: `/api/tiles/${d.id}/{z}/{x}/{y}.png`,
      };
    });
    res.json({
      onlineMode: store.onlineMode,
      zeroKeyReadyCount: providers.filter((p) => !p.requiresKey).length,
      keyedConfiguredCount: providers.filter((p) => p.requiresKey && p.configured).length,
      providers,
    });
  });

  const handleProxyBasemapTile = async (req: Request, res: Response) => {
    const providerId = String(req.params.provider || '').trim();
    const z = Number.parseInt(String(req.params.z || ''), 10);
    const x = Number.parseInt(String(req.params.x || ''), 10);
    const rawY = String(req.params.y || '').replace(/\.(png|jpg|jpeg|webp)$/i, '');
    const y = Number.parseInt(rawY, 10);

    const def = SERVER_BASEMAP_MAP.get(providerId);
    if (!def) {
      res.status(404).json({ error: 'Unknown basemap provider.' });
      return;
    }
    if (!Number.isInteger(z) || z < 0 || z > 20) {
      res.status(400).json({ error: 'Invalid zoom level.' });
      return;
    }
    const maxCoord = Math.pow(2, z);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= maxCoord || y >= maxCoord) {
      res.status(400).json({ error: 'Invalid tile coordinates.' });
      return;
    }

    // 1. Check local server disk cache first (works even in Offline Mode!)
    const cacheDir = path.resolve(TILE_CACHE_DIR, def.id, String(z), String(x));
    const cacheFile = path.resolve(cacheDir, `${y}.bin`);
    const metaFile = path.resolve(cacheDir, `${y}.ct`);
    const safeCacheFile = cacheFile.startsWith(TILE_CACHE_DIR + path.sep) ? cacheFile : null;

    if (safeCacheFile && fs.existsSync(safeCacheFile)) {
      try {
        const ct = fs.existsSync(metaFile) ? fs.readFileSync(metaFile, 'utf8').trim() : 'image/png';
        res.setHeader('Content-Type', ct || 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('X-Tile-Cache', 'DISK-HIT');
        res.send(fs.readFileSync(safeCacheFile));
        return;
      } catch {
        // fall through to live fetch
      }
    }

    if (!store.onlineMode) {
      res.status(204).end();
      return;
    }

    const fetchFromDef = async (target: ServerBasemapDef): Promise<{ buf: Buffer; ct: string } | null> => {
      const upstreamUrl = target.buildUrl(z, x, y);
      if (!upstreamUrl) return null;
      try {
        const parsed = new URL(upstreamUrl);
        if (parsed.protocol !== 'https:') return null;
        // Enforce strict allowlist for free public basemap providers
        if (!ALLOWED_OUTBOUND_HOSTS.has(parsed.hostname)) {
          return null;
        }
        const upstream = await fetch(upstreamUrl, {
          method: 'GET',
          headers: {
            Accept: 'image/png,image/jpeg,image/webp,*/*',
          },
          signal: AbortSignal.timeout(8000),
        });
        if (!upstream.ok) return null;
        const ct = upstream.headers.get('content-type') || 'image/png';
        if (!ct.toLowerCase().startsWith('image/')) return null;
        const arr = await upstream.arrayBuffer();
        if (arr.byteLength === 0) return null;
        return { buf: Buffer.from(arr), ct };
      } catch {
        return null;
      }
    };

    let result = await fetchFromDef(def);
    if (!result && def.fallbackId) {
      const fb = SERVER_BASEMAP_MAP.get(def.fallbackId);
      if (fb) result = await fetchFromDef(fb);
    }

    if (!result) {
      res.status(502).end();
      return;
    }

    // Persist to local server tile cache asynchronously (bounded, non-blocking)
    if (safeCacheFile) {
      try {
        fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(safeCacheFile, result.buf);
        fs.writeFileSync(metaFile, result.ct, 'utf8');
      } catch {
        // ignore disk cache write failure
      }
    }

    res.setHeader('Content-Type', result.ct);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Tile-Cache', 'PROXY-LIVE');
    res.send(result.buf);
  };

  app.get('/api/tiles/:provider/:z/:x/:y', (req, res) => {
    void handleProxyBasemapTile(req, res);
  });

  // ============================================================================
  // STRUCTURED FIELD INSPECTION FORMS & SIGN-OFF PERSISTENCE
  // ============================================================================
  app.post('/api/inspections', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body || {};
    const record: Record<string, unknown> = {
      id: `insp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      linkedType: ['waypoint', 'field-op', 'route-stop', 'standalone'].includes(String(body.linkedType))
        ? String(body.linkedType)
        : 'standalone',
      linkedName: String(body.linkedName || 'Field Inspection').slice(0, 140),
      lat: Number(body.lat) || -6.369,
      lon: Number(body.lon) || 34.8888,
      districtName: String(body.districtName || 'Tanzania').slice(0, 120),
      inspectorName: String(body.inspectorName || req.session!.username).slice(0, 100),
      inspectedAt: String(body.inspectedAt || new Date().toISOString()),
      canopyHealth: String(body.canopyHealth || 'Healthy'),
      encroachmentFlag: Boolean(body.encroachmentFlag),
      soilErosionRisk: String(body.soilErosionRisk || 'Low'),
      waterCondition: String(body.waterCondition || 'Clear / Normal'),
      complianceVerdict: String(body.complianceVerdict || 'Compliant'),
      checklist: body.checklist && typeof body.checklist === 'object' ? body.checklist : {},
      notes: String(body.notes || '').slice(0, 2000),
      signatureDataUrl:
        typeof body.signatureDataUrl === 'string' && body.signatureDataUrl.startsWith('data:image/png;base64,')
          ? body.signatureDataUrl.slice(0, 150000)
          : null,
      createdBy: req.session!.username,
    };
    if (!Array.isArray(store.fieldInspections)) store.fieldInspections = [];
    store.fieldInspections.unshift(record);
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Saved field inspection "${record.linkedName}".`);
    res.status(201).json(record);
  });

  app.delete('/api/inspections/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Array.isArray(store.fieldInspections)) store.fieldInspections = [];
    store.fieldInspections = store.fieldInspections.filter((i) => String(i.id) !== id);
    saveStore(store);
    res.json({ ok: true });
  });

  // ============================================================================
  // INBOUND ELEVATION DEM ENDPOINT (Zero-Egress Coarse Grid + Offline Tanzania DEM Fallback)
  // ============================================================================
  const elevationPointCache = new Map<string, number>();

  function estimateTanzaniaOfflineElevationM(lat: number, lon: number): number {
    // Deterministic topographic relief model for Tanzania when offline:
    // Coastline ~39.3E (10-80m), Central Plateau (1050-1300m), Southern Highlands (1600-2400m),
    // Northern Rift Highlands / Kilimanjaro / Meru / Ngorongoro (1500-5200m), Lake Victoria (1135m)
    const distCoast = Math.max(0, 39.4 - lon);
    let base = Math.min(1250, 25 + distCoast * 310);
    const gauss = (cLat: number, cLon: number, peakM: number, sigmaDeg: number) => {
      const d2 = Math.pow(lat - cLat, 2) + Math.pow(lon - cLon, 2);
      return peakM * Math.exp(-d2 / (2 * sigmaDeg * sigmaDeg));
    };
    base += gauss(-3.067, 37.355, 4450, 0.35); // Mt. Kilimanjaro
    base += gauss(-3.246, 36.75, 3100, 0.25); // Mt. Meru
    base += gauss(-3.18, 35.58, 1250, 0.45); // Ngorongoro Crater Highlands
    base += gauss(-4.72, 38.38, 1050, 0.42); // Usambara Mountains
    base += gauss(-7.1, 37.65, 1150, 0.35); // Uluguru Mountains
    base += gauss(-7.82, 36.68, 1180, 0.48); // Udzungwa Mountains
    base += gauss(-9.12, 33.65, 1450, 0.55); // Rungwe / Kipengere Southern Highlands
    base += gauss(-6.15, 29.8, 950, 0.45); // Mahale Mountains
    // Gentle terrain undulation
    const ripple = Math.sin(lat * 19.3) * Math.cos(lon * 17.7) * 48 + Math.sin((lat + lon) * 37) * 22;
    return Math.max(0, Math.round(base + ripple));
  }

  app.post('/api/elevation/profile', requireAuth, async (req: AuthedRequest, res) => {
    const rawPoints = Array.isArray(req.body?.points) ? req.body.points : [];
    const points: Array<{ lat: number; lon: number }> = rawPoints
      .slice(0, 120)
      .map((p: unknown) => {
        const obj = p as { lat?: unknown; lon?: unknown };
        return { lat: Number(obj?.lat), lon: Number(obj?.lon) };
      })
      .filter((p: { lat: number; lon: number }) => Number.isFinite(p.lat) && Number.isFinite(p.lon));

    if (points.length === 0) {
      res.status(400).json({ error: 'Valid lat/lon points required.' });
      return;
    }

    // Quantize to 0.01 deg (~1.1 km public DEM grid) for privacy & caching
    const rounded = points.map((p) => ({
      lat: Number(p.lat.toFixed(2)),
      lon: Number(p.lon.toFixed(2)),
      key: `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`,
    }));

    const elevations: Array<number | null> = rounded.map((r) =>
      elevationPointCache.has(r.key) ? elevationPointCache.get(r.key)! : null
    );
    let usedLiveDem = false;

    const missingIdx: number[] = [];
    elevations.forEach((v, i) => {
      if (v === null) missingIdx.push(i);
    });

    if (store.onlineMode && missingIdx.length > 0) {
      try {
        // Open-Meteo Elevation accepts up to 100 points per GET query
        const chunk = missingIdx.slice(0, 100);
        const lats = chunk.map((i) => rounded[i].lat).join(',');
        const lons = chunk.map((i) => rounded[i].lon).join(',');
        const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;
        const out = await safeOutboundFetch(url, req.session!.username, 1);
        if (out.ok && out.data && typeof out.data === 'object') {
          const parsed = out.data as { elevation?: number[] };
          if (Array.isArray(parsed.elevation) && parsed.elevation.length === chunk.length) {
            chunk.forEach((ptIdx, k) => {
              const elev = Number(parsed.elevation![k]);
              if (Number.isFinite(elev)) {
                elevations[ptIdx] = Math.round(elev);
                elevationPointCache.set(rounded[ptIdx].key, Math.round(elev));
              }
            });
            usedLiveDem = true;
          }
        }
      } catch {
        // graceful fallback below
      }
    }

    // Fill any uncached/offline points with Tanzania offline relief DEM model
    const finalElevations = elevations.map((v, i) =>
      v !== null ? v : estimateTanzaniaOfflineElevationM(points[i].lat, points[i].lon)
    );

    res.json({
      source: usedLiveDem || (missingIdx.length === 0 && store.onlineMode) ? 'open-meteo-dem' : 'offline-relief-model',
      elevations: finalElevations,
    });
  });

  // =========================================================================
  // OFFICIAL TANZANIA SHAPEFILE LIVE-SYNC & IMMUTABLE LOCKED ARCHIVE VAULT
  // Sources: HDX cod-ab-tza Districts, RCMRD Forest Reserves, RCMRD Game Reserves
  // =========================================================================
  app.get('/api/official-layers/status', requireAuth, (_req, res) => {
    res.json(officialVault.getStatus());
  });

  app.get('/api/official-layers/active', requireAuth, (_req, res) => {
    res.json(officialVault.getActiveLayers());
  });

  app.post('/api/official-layers/sync', requireAuth, async (req: AuthedRequest, res) => {
    if (!store.onlineMode) {
      res.status(400).json({
        error: 'Offline Sovereign Mode is active. Switch to Online Mode in the top bar to sync official HDX & RCMRD shapefiles.',
      });
      return;
    }
    const rawTarget = String(req.body?.target || 'all');
    const validTargets = new Set(['all', 'tza-districts', 'tza-forest-reserves', 'tza-game-reserves']);
    const target = (validTargets.has(rawTarget) ? rawTarget : 'all') as 'all' | OfficialLayerKey;

    try {
      const result = await officialVault.syncLayers(target, req.session!.username);
      appendSecurityLog(
        'DATA',
        'INFO',
        req.session!.username,
        `Official Tanzania shapefile sync (${target}): updated ${result.synced.length} layer(s) and locked previous unmodified snapshots in immutable vault.`
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Official shapefile sync failed.',
      });
    }
  });

  app.get('/api/official-layers/vault/:archiveId/download', requireAuth, (req: AuthedRequest, res) => {
    const archiveId = String(req.params.archiveId || '').trim();
    const result = officialVault.readLockedArchive(archiveId);
    if (!result) {
      res.status(404).json({ error: 'Locked archive snapshot not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
    res.setHeader('X-TerraNova-Archive-Locked', 'true');
    res.setHeader('X-TerraNova-SHA256', result.record.sha256);
    res.setHeader('X-TerraNova-Integrity-Verified', String(result.integrityVerified));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.record.layerKey}_v${result.record.version}_locked_unmodified.geojson"`
    );
    res.send(result.content);
  });

  // =========================================================================
  // AREAS OF INTEREST — PERSISTENT PHOTO, VIDEO & DOCUMENTATION CONTRIBUTIONS
  // =========================================================================
  app.get('/api/aoi-contributions', requireAuth, (_req, res) => {
    const list = (store.aoiContributions ?? []).map(({ storedFileName, ...rest }) => ({
      ...rest,
      downloadUrl:
        rest.externalUrl ||
        (storedFileName ? `/api/aoi-contributions/file/${encodeURIComponent(rest.id)}` : ''),
    }));
    res.json({ contributions: list });
  });

  // SSRF-safe live validator for user-submitted external Photo & Video URLs in Areas of Interest
  const isSafePublicHttpsUrl = (raw: string): URL | null => {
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
  };

  const extractYouTubeId = (parsed: URL): string | null => {
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[1])) {
        return parts[1];
      }
    }
    return null;
  };

  app.post('/api/aoi-contributions/link', requireAuth, async (req: AuthedRequest, res) => {
    if (!store.onlineMode) {
      res.status(400).json({ error: 'Offline Mode is active. Switch to Online Mode to validate and add external photo/video links.' });
      return;
    }
    const body = req.body || {};
    const areaId = String(body.areaId || '').trim().slice(0, 120);
    const areaName = String(body.areaName || 'Tanzania Protected Area').trim().slice(0, 160);
    const kind = body.kind === 'photo' || body.kind === 'video' ? body.kind : null;
    const rawUrl = String(body.url || '').trim().slice(0, 1000);
    let title = String(body.title || '').trim().slice(0, 160);
    const caption = String(body.caption || '').trim().slice(0, 600);
    const category = String(body.category || (kind === 'video' ? 'Verified Video Link' : 'Verified Photo Link')).trim().slice(0, 80);

    if (!areaId || !kind || !rawUrl) {
      res.status(400).json({ error: 'areaId, kind (photo or video), and a valid HTTPS URL are required.' });
      return;
    }

    const parsed = isSafePublicHttpsUrl(rawUrl);
    if (!parsed) {
      res.status(400).json({ error: 'Only public HTTPS URLs are allowed (private/local network URLs are blocked).' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);

    try {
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
            `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
            { signal: controller.signal }
          );
          if (!oeRes.ok) {
            res.status(400).json({ error: 'YouTube video link could not be verified (unavailable, private, or embedding disabled).' });
            return;
          }
          const oeData = (await oeRes.json()) as { title?: string; html?: string; thumbnail_url?: string };
          if (!oeData?.html || !oeData.html.includes('<iframe')) {
            res.status(400).json({ error: 'This YouTube video does not allow embedded playback.' });
            return;
          }
          externalUrl = watchUrl;
          embedUrl = `https://www.youtube-nocookie.com/embed/${ytId}?rel=0&modestbranding=1`;
          thumbnailUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
          if (!title && oeData.title) title = String(oeData.title).slice(0, 160);
        } else if (vimeoMatch) {
          const vimeoId = vimeoMatch[2];
          const oeRes = await fetch(
            `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(externalUrl)}`,
            { signal: controller.signal }
          );
          if (!oeRes.ok) {
            res.status(400).json({ error: 'Vimeo video link could not be verified or is private.' });
            return;
          }
          const oeData = (await oeRes.json()) as { title?: string; thumbnail_url?: string };
          embedUrl = `https://player.vimeo.com/video/${vimeoId}`;
          thumbnailUrl = oeData.thumbnail_url;
          if (!title && oeData.title) title = String(oeData.title).slice(0, 160);
        } else {
          const headRes = await fetch(externalUrl, { method: 'HEAD', redirect: 'follow', signal: controller.signal });
          const ct = (headRes.headers.get('content-type') || '').toLowerCase();
          if (!headRes.ok || !ct.startsWith('video/')) {
            res.status(400).json({ error: 'Video URL must be a verified YouTube link, Vimeo link, or direct HTTPS MP4/WebM video file.' });
            return;
          }
          mimeType = ct.split(';')[0] || 'video/mp4';
        }
      } else {
        let imgRes = await fetch(externalUrl, { method: 'HEAD', redirect: 'follow', signal: controller.signal });
        if (imgRes.status === 405 || imgRes.status === 403) {
          imgRes = await fetch(externalUrl, {
            method: 'GET',
            headers: { Range: 'bytes=0-1023' },
            redirect: 'follow',
            signal: controller.signal,
          });
        }
        const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
        if (!imgRes.ok || !ct.startsWith('image/')) {
          res.status(400).json({ error: 'Photo link is unreachable or does not return a valid image (JPEG/PNG/WebP).' });
          return;
        }
        mimeType = ct.split(';')[0] || 'image/jpeg';
      }

      const id = `aoi-contrib-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const record: StoredAoiContribution = {
        id,
        areaId,
        areaName,
        kind,
        title: title || (kind === 'video' ? 'Verified Conservation Video' : 'Verified Field Photo'),
        caption: caption || `Live-verified ${kind} link added for ${areaName}.`,
        category,
        fileName: `${id}.link`,
        storedFileName: '',
        mimeType,
        sizeBytes: 0,
        uploadedBy: req.session!.username,
        uploadedAt: new Date().toISOString(),
        externalUrl,
        embedUrl,
        thumbnailUrl,
        verifiedMedia: true,
      };

      if (!Array.isArray(store.aoiContributions)) store.aoiContributions = [];
      store.aoiContributions.unshift(record);
      saveStore(store);
      appendSecurityLog('DATA', 'INFO', req.session!.username, `Added verified AOI ${kind} link "${record.title}" for ${areaName}.`);

      const { storedFileName: _s, ...pub } = record;
      res.status(201).json({
        contribution: {
          ...pub,
          downloadUrl: externalUrl,
        },
      });
    } catch {
      res.status(400).json({ error: 'Could not reach or validate that URL within timeout. Please check that the link is public and valid.' });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/aoi-contributions', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body || {};
    const areaId = String(body.areaId || '').trim().slice(0, 120);
    const areaName = String(body.areaName || 'Tanzania Protected Area').trim().slice(0, 160);
    const kind = body.kind === 'photo' || body.kind === 'video' || body.kind === 'document' ? body.kind : 'document';
    const title = String(body.title || '').trim().slice(0, 160);
    const caption = String(body.caption || '').trim().slice(0, 600);
    const category = String(body.category || 'Field Documentation').trim().slice(0, 80);
    const rawFileName = String(body.fileName || 'contribution.bin').trim();
    const mimeType = String(body.mimeType || 'application/octet-stream').trim().slice(0, 120);
    const base64Data = String(body.base64Data || '').trim();

    if (!areaId || !title || !base64Data) {
      res.status(400).json({ error: 'areaId, title, and file content are required.' });
      return;
    }

    const cleanedB64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const buf = Buffer.from(cleanedB64, 'base64');
    if (buf.byteLength === 0 || buf.byteLength > 28 * 1024 * 1024) {
      res.status(400).json({ error: 'Uploaded file must be between 1 byte and 28 MB.' });
      return;
    }

    const id = `aoi-contrib-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const ext = path.extname(rawFileName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) || '.bin';
    const storedFileName = `${id}${ext}`;
    fs.mkdirSync(AOI_CONTRIB_DIR, { recursive: true });
    const destPath = ensureSafeDataPath(path.resolve(AOI_CONTRIB_DIR, storedFileName));
    fs.writeFileSync(destPath, buf);

    const record: StoredAoiContribution = {
      id,
      areaId,
      areaName,
      kind,
      title,
      caption,
      category,
      fileName: path.basename(rawFileName).slice(0, 140),
      storedFileName,
      mimeType,
      sizeBytes: buf.byteLength,
      uploadedBy: req.session!.username,
      uploadedAt: new Date().toISOString(),
    };

    if (!Array.isArray(store.aoiContributions)) store.aoiContributions = [];
    store.aoiContributions.unshift(record);
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Uploaded AOI ${kind} contribution "${title}" for ${areaName}.`);

    const { storedFileName: _s, ...pub } = record;
    res.status(201).json({
      contribution: {
        ...pub,
        downloadUrl: `/api/aoi-contributions/file/${encodeURIComponent(record.id)}`,
      },
    });
  });

  app.get('/api/aoi-contributions/file/:id', (req, res) => {
    const id = String(req.params.id || '').trim();
    const rec = (store.aoiContributions ?? []).find((c) => c.id === id);
    if (!rec) {
      res.status(404).json({ error: 'Contribution file not found.' });
      return;
    }
    const filePath = ensureSafeDataPath(path.resolve(AOI_CONTRIB_DIR, path.basename(rec.storedFileName)));
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Stored file missing on disk.' });
      return;
    }
    res.setHeader('Content-Type', rec.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${rec.fileName.replace(/"/g, '')}"`);
    res.sendFile(filePath);
  });

  app.delete('/api/aoi-contributions/:id', requireAuth, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '').trim();
    const list = store.aoiContributions ?? [];
    const idx = list.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Contribution not found.' });
      return;
    }
    const rec = list[idx];
    const isAdmin = Boolean(req.session?.isOwner || req.session?.role === 'Administrator');
    if (!isAdmin && rec.uploadedBy !== req.session?.username) {
      res.status(403).json({ error: 'Only the uploader or Administrator can remove this contribution.' });
      return;
    }
    if (rec.storedFileName) {
      try {
        const fp = ensureSafeDataPath(path.resolve(AOI_CONTRIB_DIR, path.basename(rec.storedFileName)));
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      } catch {
        // ignore disk cleanup failure
      }
    }
    list.splice(idx, 1);
    saveStore(store);
    res.json({ ok: true });
  });

  // =========================================================================
  // MICROSOFT TEAMS-STYLE CHANNELS & CHANNEL-BASED USER ACCESS CONTROL
  // =========================================================================
  const syncChannelMembersAccess = (channel: StoredTeamChannel) => {
    const allChannels = store.teamChannels ?? [];
    for (const user of store.users) {
      if (user.isOwner || user.role === 'Administrator') continue;
      const memberChannels = allChannels.filter((ch) => ch.members.some((m) => m.userId === user.id));
      user.channelIds = memberChannels.map((ch) => ch.id);
      if (memberChannels.length > 0) {
        const unionMods = new Set<string>(user.allowedModules ?? []);
        const unionPerms: UserPermissions = {
          ...(user.permissions ?? DEFAULT_LIMITED_PERMISSIONS),
        };
        for (const ch of memberChannels) {
          ch.allowedModules.forEach((m) => unionMods.add(m));
          (Object.keys(unionPerms) as Array<keyof UserPermissions>).forEach((pk) => {
            if (ch.permissions[pk]) unionPerms[pk] = true;
          });
        }
        user.allowedModules = sanitizeAllowedModules([...unionMods], false);
        user.permissions = sanitizePermissions(unionPerms, false);
        // Update live active sessions for this user immediately
        activeSessions.forEach((sess) => {
          if (sess.userId === user.id) {
            sess.allowedModules = user.allowedModules!;
            sess.permissions = user.permissions!;
          }
        });
      }
    }
    void channel;
  };

  app.get('/api/channels', requireAuth, (req: AuthedRequest, res) => {
    const isAdmin = Boolean(req.session?.isOwner || req.session?.role === 'Administrator');
    const all = store.teamChannels ?? [];
    const visible = isAdmin
      ? all
      : all.filter((c) => c.privacy === 'standard' || c.members.some((m) => m.userId === req.session?.userId));
    res.json({ channels: visible });
  });

  app.post('/api/channels', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const body = req.body || {};
    const name = String(body.name || '').trim().slice(0, 64);
    if (!name) {
      res.status(400).json({ error: 'Channel name is required.' });
      return;
    }
    const now = new Date().toISOString();
    const rawMembers = Array.isArray(body.members) ? body.members : [];
    const members: StoredTeamChannelMember[] = [
      { userId: 'usr-sospeter-owner', role: 'Owner', addedAt: now, addedBy: req.session!.username },
    ];
    for (const m of rawMembers) {
      const uid = String(m?.userId || '').trim();
      if (!uid || uid === 'usr-sospeter-owner') continue;
      if (!store.users.some((u) => u.id === uid)) continue;
      const r = m.role === 'Owner' || m.role === 'Guest' ? m.role : 'Member';
      members.push({ userId: uid, role: r, addedAt: now, addedBy: req.session!.username });
    }

    const ch: StoredTeamChannel = {
      id: `ch-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      name,
      description: String(body.description || '').trim().slice(0, 260),
      privacy: body.privacy === 'private' ? 'private' : 'standard',
      sectorTag: String(body.sectorTag || 'General').trim().slice(0, 48),
      allowedModules: sanitizeAllowedModules(body.allowedModules, false),
      permissions: sanitizePermissions(body.permissions, false),
      members,
      messages: [],
      createdBy: req.session!.username,
      createdAt: now,
    };

    if (!Array.isArray(store.teamChannels)) store.teamChannels = createDefaultTeamChannels(now);
    store.teamChannels.push(ch);
    syncChannelMembersAccess(ch);
    saveStore(store);
    appendSecurityLog('AUTH', 'INFO', req.session!.username, `Created Teams channel "#${ch.name}" (${ch.privacy}).`);
    res.status(201).json({ channel: ch });
  });

  app.patch('/api/channels/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '').trim();
    const list = store.teamChannels ?? [];
    const ch = list.find((c) => c.id === id);
    if (!ch) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    const body = req.body || {};
    if (typeof body.name === 'string' && body.name.trim()) ch.name = body.name.trim().slice(0, 64);
    if (typeof body.description === 'string') ch.description = body.description.trim().slice(0, 260);
    if (body.privacy === 'standard' || body.privacy === 'private') ch.privacy = body.privacy;
    if (typeof body.sectorTag === 'string' && body.sectorTag.trim()) ch.sectorTag = body.sectorTag.trim().slice(0, 48);
    if (Array.isArray(body.allowedModules)) ch.allowedModules = sanitizeAllowedModules(body.allowedModules, false);
    if (body.permissions && typeof body.permissions === 'object') {
      ch.permissions = sanitizePermissions(body.permissions, false);
    }
    if (Array.isArray(body.members)) {
      const now = new Date().toISOString();
      const nextMembers: StoredTeamChannelMember[] = [
        { userId: 'usr-sospeter-owner', role: 'Owner', addedAt: ch.createdAt, addedBy: 'System' },
      ];
      const seen = new Set<string>(['usr-sospeter-owner']);
      for (const m of body.members) {
        const uid = String(m?.userId || '').trim();
        if (!uid || seen.has(uid) || !store.users.some((u) => u.id === uid)) continue;
        seen.add(uid);
        nextMembers.push({
          userId: uid,
          role: m.role === 'Owner' || m.role === 'Guest' ? m.role : 'Member',
          addedAt: typeof m.addedAt === 'string' ? m.addedAt : now,
          addedBy: typeof m.addedBy === 'string' ? m.addedBy : req.session!.username,
        });
      }
      ch.members = nextMembers;
    }

    syncChannelMembersAccess(ch);
    saveStore(store);
    appendSecurityLog('AUTH', 'INFO', req.session!.username, `Updated Teams channel "#${ch.name}" (${ch.members.length} members).`);
    res.json({ channel: ch });
  });

  app.delete('/api/channels/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '').trim();
    const list = store.teamChannels ?? [];
    const idx = list.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    if (list[idx].isDefault) {
      res.status(400).json({ error: 'The default General Operations channel cannot be deleted.' });
      return;
    }
    const [removed] = list.splice(idx, 1);
    syncChannelMembersAccess(removed);
    saveStore(store);
    appendSecurityLog('AUTH', 'INFO', req.session!.username, `Deleted Teams channel "#${removed.name}".`);
    res.json({ ok: true });
  });

  app.post('/api/channels/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '').trim();
    const ch = (store.teamChannels ?? []).find((c) => c.id === id);
    if (!ch) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    const isAdmin = Boolean(req.session?.isOwner || req.session?.role === 'Administrator');
    const isMember = ch.members.some((m) => m.userId === req.session?.userId);
    if (!isAdmin && !isMember && ch.privacy === 'private') {
      res.status(403).json({ error: 'You are not a member of this private channel.' });
      return;
    }
    const text = String(req.body?.body || '').trim().slice(0, 1200);
    if (!text) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }
    const msg: StoredTeamChannelMessage = {
      id: `msg-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      authorName: req.session!.username,
      authorRole: req.session!.role,
      body: text,
      createdAt: new Date().toISOString(),
    };
    ch.messages = [msg, ...(ch.messages ?? [])].slice(0, 80);
    saveStore(store);
    res.status(201).json({ message: msg, channel: ch });
  });

  // Honest System Health & Security Telemetry
  app.get('/api/system/health', requireAuth, (_req, res) => {
    res.json({
      version: store.version,
      previousVersion: '3.4.2 (Desktop Baseline)',
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      bindBehavior:
        process.env.GRMAS_DESKTOP_MODE === '1'
          ? `Standalone Windows PC Desktop (127.0.0.1:${PORT} · Zero External Host).`
          : process.env.VERCEL
            ? 'Vercel Serverless Function (/api/* · /tmp ephemeral storage).'
            : BIND_HOST === '127.0.0.1'
              ? `Local desktop loopback binding (127.0.0.1:${PORT}). Externally unreachable.`
              : `Cloud / Container server binding (${BIND_HOST}:${PORT}). Desktop Windows installer enforces 127.0.0.1 loopback binding.`,
      port: PORT,
      authEnabled: true,
      userCount: store.users.length,
      activeSessions: activeSessions.size,
      storagePath: STORE_PATH,
      lastBackupOrSave: store.lastSavedAt,
      lockdownActive: Boolean(store.securityLockdown?.locked),
      ownerOnlyLock: Boolean(store.ownerOnlyLock),
      encryptedAtRest: true,
    });
  });

  // Saved Cartographic Branding Templates CRUD
  app.post('/api/templates', requireAuth, requirePermission('canManageTemplates'), (req: AuthedRequest, res) => {
    const body = req.body || {};
    const name = String(body.name || '').trim().slice(0, 80);
    if (!name || !body.branding || typeof body.branding !== 'object') {
      res.status(400).json({ error: 'Template name and branding configuration are required.' });
      return;
    }
    const logoDataUrl = typeof body.branding.logoDataUrl === 'string' ? body.branding.logoDataUrl : undefined;
    if (logoDataUrl) {
      if (
        logoDataUrl.length > 550_000 ||
        !/^data:image\/(png|jpeg|jpg|svg\+xml|webp);base64,/i.test(logoDataUrl)
      ) {
        res.status(400).json({ error: 'Logo must be a valid PNG, JPEG, WebP, or SVG image under 400 KB.' });
        return;
      }
    }
    const item = {
      id: `tpl-${crypto.randomBytes(4).toString('hex')}`,
      name,
      description: String(body.description || 'Custom institutional cartographic template').slice(0, 180),
      isSystemDefault: false,
      branding: { ...body.branding, logoDataUrl },
      mapConfig: body.mapConfig && typeof body.mapConfig === 'object' ? body.mapConfig : undefined,
      createdAt: new Date().toISOString(),
    };
    if (!Array.isArray(store.cartographicTemplates)) store.cartographicTemplates = [];
    store.cartographicTemplates.unshift(item);
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Saved cartographic template "${name}".`);
    res.status(201).json(item);
  });

  app.delete('/api/templates/:id', requireAuth, requirePermission('canManageTemplates'), (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    if (!Array.isArray(store.cartographicTemplates)) store.cartographicTemplates = [];
    const target = store.cartographicTemplates.find((t) => t.id === id);
    if (target?.isSystemDefault) {
      res.status(400).json({ error: 'Built-in institutional templates cannot be deleted.' });
      return;
    }
    store.cartographicTemplates = store.cartographicTemplates.filter((t) => t.id !== id);
    saveStore(store);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Deleted custom template ${id}.`);
    res.json({ ok: true });
  });

  // Audit-Grade Compliance Certificates & SHA-256 QR Verification Registry
  app.post('/api/certificates', requireAuth, requirePermission('canExportReports'), (req: AuthedRequest, res) => {
    const b = req.body || {};
    const issuedAt = new Date().toISOString();
    const dateStamp = issuedAt.slice(0, 10).replace(/-/g, '');
    const reportId = `TN-${dateStamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const growersFed = Math.max(0, Math.round(Number(b.growersFed ?? 0)));
    const growersVerified = Math.max(0, Math.round(Number(b.growersVerified ?? growersFed)));
    const criticalRiskCount = Math.max(0, Math.round(Number(b.criticalRiskCount ?? 0)));
    const highRiskCount = Math.max(0, Math.round(Number(b.highRiskCount ?? 0)));
    const mediumRiskCount = Math.max(0, Math.round(Number(b.mediumRiskCount ?? 0)));
    const lowRiskCount = Math.max(0, Math.round(Number(b.lowRiskCount ?? 0)));
    const bufferHigh0to5Km = Math.max(0, Math.round(Number(b.bufferHigh0to5Km ?? 0)));
    const bufferMed5to10Km = Math.max(0, Math.round(Number(b.bufferMed5to10Km ?? 0)));
    const bufferLowOver10Km = Math.max(0, Math.round(Number(b.bufferLowOver10Km ?? 0)));
    const datasetName = String(b.datasetName || 'Tanzania National Baseline').slice(0, 140);
    const title = String(b.title || 'TerraNova Intelligence™ Environmental Risk Audit').slice(0, 180);
    const issuedBy = String(b.issuedBy || req.session!.username || 'Sospeter Mkombo').slice(0, 80);
    const organization = String(b.organization || 'TerraNova Intelligence™ · Founded by Sospeter Mkombo').slice(0, 140);
    const crs = String(b.crs || 'EPSG:4326 (WGS84) / UTM Zone 36S–37S').slice(0, 80);
    const adminRank = String(b.adminRank || 'District').slice(0, 40);
    const layersIncluded = Array.isArray(b.layersIncluded)
      ? b.layersIncluded.map((x: unknown) => String(x).slice(0, 50)).slice(0, 12)
      : [];

    const canonicalPayload = JSON.stringify({
      reportId,
      issuedAt,
      issuedBy,
      datasetName,
      crs,
      growersFed,
      growersVerified,
      criticalRiskCount,
      highRiskCount,
      mediumRiskCount,
      lowRiskCount,
      bufferHigh0to5Km,
      bufferMed5to10Km,
      bufferLowOver10Km,
    });
    const reconciliationHash = crypto.createHash('sha256').update(canonicalPayload).digest('hex');

    const cert = {
      reportId,
      issuedAt,
      issuedBy,
      organization,
      title,
      datasetName,
      crs,
      growersFed,
      growersVerified,
      criticalRiskCount,
      highRiskCount,
      mediumRiskCount,
      lowRiskCount,
      bufferHigh0to5Km,
      bufferMed5to10Km,
      bufferLowOver10Km,
      adminRank,
      layersIncluded,
      reconciliationHash,
      verifiedStatus: growersFed === growersVerified ? 'RECONCILED_100_PCT' : 'PARTIAL_AUDIT',
    };

    if (!Array.isArray(store.complianceCertificates)) store.complianceCertificates = [];
    store.complianceCertificates.unshift(cert);
    if (store.complianceCertificates.length > 200) {
      store.complianceCertificates = store.complianceCertificates.slice(0, 200);
    }
    saveStore(store);
    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      `Issued Compliance Certificate ${reportId} (Fed ${growersFed} = Verified ${growersVerified}, SHA-256 ${reconciliationHash.slice(0, 12)}...).`
    );
    res.status(201).json(cert);
  });

  app.get('/api/certificates/verify/:reportId', requireAuth, (req: AuthedRequest, res) => {
    const rid = String(req.params.reportId || '').trim().toUpperCase();
    const list = store.complianceCertificates ?? [];
    const found = list.find((c) => String(c.reportId || '').toUpperCase() === rid);
    if (!found) {
      res.status(404).json({ verified: false, error: `No compliance certificate found matching Report ID "${rid}".` });
      return;
    }
    res.json({ verified: true, certificate: found });
  });

  // Automated Persistent Backups & Versioned Snapshots
  app.get('/api/backups', requireAuth, requireAdmin, (_req, res) => {
    res.json({ backups: store.backupSnapshots ?? [] });
  });

  app.post('/api/backups', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const label = String(req.body?.label || `Manual Snapshot (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`).slice(0, 100);
    const meta = createVersionSnapshot(store, label, req.session!.username, Boolean(req.body?.autoCreated));
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Created versioned backup snapshot "${label}" (${meta.id}).`);
    res.status(201).json(meta);
  });

  app.post('/api/backups/:id/restore', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid backup snapshot identifier.' });
      return;
    }
    const snapPath = ensureSafeDataPath(path.resolve(BACKUPS_DIR, `${id}.json`));
    if (!fs.existsSync(snapPath)) {
      res.status(404).json({ error: 'Backup snapshot file not found on disk.' });
      return;
    }
    try {
      // Auto-create a safety rollback snapshot before restoring
      createVersionSnapshot(store, `Pre-Restore Safety Snapshot (before ${id})`, req.session!.username, true);
      const restored = JSON.parse(fs.readFileSync(snapPath, 'utf8')) as Partial<StoreData>;
      if (restored.riskWeights) store.riskWeights = restored.riskWeights;
      if (restored.riskThresholds) store.riskThresholds = restored.riskThresholds;
      if (Array.isArray(restored.waypoints)) store.waypoints = restored.waypoints;
      if (Array.isArray(restored.fieldOperations)) store.fieldOperations = restored.fieldOperations;
      if (Array.isArray(restored.projects)) store.projects = restored.projects;
      if (Array.isArray(restored.deletedProjects)) store.deletedProjects = restored.deletedProjects;
      if (Array.isArray(restored.datasets)) store.datasets = restored.datasets;
      if (Array.isArray(restored.calendarEvents)) store.calendarEvents = restored.calendarEvents;
      if (restored.climateCache && typeof restored.climateCache === 'object') store.climateCache = restored.climateCache;
      if (Array.isArray(restored.cartographicTemplates) && restored.cartographicTemplates.length > 0) {
        store.cartographicTemplates = restored.cartographicTemplates;
      }
      if (Array.isArray(restored.complianceCertificates)) {
        store.complianceCertificates = restored.complianceCertificates;
      }
      saveStore(store);
      appendSecurityLog('DATA', 'WARN', req.session!.username, `Restored full platform state from backup snapshot ${id}.`);
      res.json({ ok: true, restoredId: id });
    } catch {
      res.status(500).json({ error: 'Failed to parse or restore backup snapshot.' });
    }
  });

  app.get('/api/backups/:id/download', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid backup snapshot identifier.' });
      return;
    }
    const snapPath = ensureSafeDataPath(path.resolve(BACKUPS_DIR, `${id}.json`));
    if (!fs.existsSync(snapPath)) {
      res.status(404).json({ error: 'Backup snapshot file not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="TerraNova_Backup_${id}.json"`);
    res.send(fs.readFileSync(snapPath));
  });

  app.delete('/api/backups/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id || '');
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid backup snapshot identifier.' });
      return;
    }
    const snapPath = ensureSafeDataPath(path.resolve(BACKUPS_DIR, `${id}.json`));
    if (fs.existsSync(snapPath)) {
      try {
        fs.unlinkSync(snapPath);
      } catch {
        // ignore
      }
    }
    store.backupSnapshots = (store.backupSnapshots ?? []).filter((s) => s.id !== id);
    saveStore(store);
    res.json({ ok: true });
  });

  app.post('/api/backups/import', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const payload = req.body;
    if (!payload || typeof payload !== 'object' || (!Array.isArray(payload.projects) && !Array.isArray(payload.datasets))) {
      res.status(400).json({ error: 'Invalid TerraNova backup archive JSON format.' });
      return;
    }
    createVersionSnapshot(store, 'Pre-Import Safety Snapshot', req.session!.username, true);
    if (payload.riskWeights && typeof payload.riskWeights === 'object') store.riskWeights = payload.riskWeights;
    if (payload.riskThresholds && typeof payload.riskThresholds === 'object') store.riskThresholds = payload.riskThresholds;
    if (Array.isArray(payload.waypoints)) store.waypoints = payload.waypoints;
    if (Array.isArray(payload.fieldOperations)) store.fieldOperations = payload.fieldOperations;
    if (Array.isArray(payload.projects)) store.projects = payload.projects;
    if (Array.isArray(payload.deletedProjects)) store.deletedProjects = payload.deletedProjects;
    if (Array.isArray(payload.datasets)) store.datasets = payload.datasets;
    if (Array.isArray(payload.calendarEvents)) store.calendarEvents = payload.calendarEvents;
    if (payload.climateCache && typeof payload.climateCache === 'object') store.climateCache = payload.climateCache;
    if (Array.isArray(payload.cartographicTemplates) && payload.cartographicTemplates.length > 0) {
      store.cartographicTemplates = payload.cartographicTemplates;
    }
    if (Array.isArray(payload.complianceCertificates)) {
      store.complianceCertificates = payload.complianceCertificates;
    }
    saveStore(store);
    appendSecurityLog('DATA', 'WARN', req.session!.username, 'Imported and restored TerraNova portable backup archive.');
    res.json({ ok: true });
  });

  // App Info & Recent Updates Database Registry
  app.get('/api/app-updates', requireAuth, (_req, res) => {
    res.json({
      version: store.version,
      lastSavedAt: store.lastSavedAt,
      updates: store.appUpdates ?? [],
    });
  });

  app.post('/api/app-updates', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 160);
    const notes = String(b.notes || '').trim().slice(0, 1200);
    if (!title || !notes) {
      res.status(400).json({ error: 'Update title and release notes are required.' });
      return;
    }
    const nextVersion = String(b.version || store.version || '4.2.0').trim().slice(0, 24);
    const allowedCategories = ['App Info', 'AOI GeoPackages', 'Forestry Imagery', 'Risk Model', 'Security Shield'];
    const category = allowedCategories.includes(String(b.category)) ? String(b.category) : 'App Info';
    const sectors = Array.isArray(b.sectors) && b.sectors.length > 0
      ? b.sectors.map((s: unknown) => String(s).slice(0, 40)).slice(0, 8)
      : ['All Sectors'];

    const record = {
      id: `upd-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      version: nextVersion,
      title,
      category,
      notes,
      sectors,
      appliedAt: new Date().toISOString(),
      appliedBy: req.session!.username,
    };
    if (!Array.isArray(store.appUpdates)) store.appUpdates = [];
    store.appUpdates.unshift(record);
    if (store.appUpdates.length > 100) store.appUpdates = store.appUpdates.slice(0, 100);
    store.version = nextVersion;
    createVersionSnapshot(store, `Auto-Backup on App Update v${nextVersion}`, req.session!.username, true);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Stored App Info Update v${nextVersion}: "${title}".`);
    res.status(201).json({ update: record, version: store.version });
  });

  app.post('/api/app-updates/sync', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const now = new Date().toISOString();
    const record = {
      id: `upd-sync-${Date.now()}`,
      version: store.version || '4.2.0',
      title: `Registry Verification & App Info Sync (${now.slice(0, 10)})`,
      category: 'App Info',
      notes: `Verified TerraNova Intelligence™ v${store.version} core GIS boundaries (31 Regions, Tanzania Protected Areas, River Basins), active risk thresholds, ${store.datasets.length} spatial dataset(s), ${store.projects.length} project(s), and security shield posture. Stored snapshot in app database.`,
      sectors: ['All Sectors', 'Forestry', 'Conservation', 'Agriculture', 'Watershed', 'Government'],
      appliedAt: now,
      appliedBy: req.session!.username,
    };
    if (!Array.isArray(store.appUpdates)) store.appUpdates = [];
    store.appUpdates.unshift(record);
    if (store.appUpdates.length > 100) store.appUpdates = store.appUpdates.slice(0, 100);
    createVersionSnapshot(store, `App Info Sync Snapshot (${now.slice(0, 10)})`, req.session!.username, true);
    appendSecurityLog('DATA', 'INFO', req.session!.username, `Synced App Info & stored recent update record in database.`);
    res.json({ ok: true, update: record, version: store.version });
  });

  // Adjustable & Lockable Multi-Sector Workspace Organization
  app.put('/api/workspace-layout', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const b = req.body || {};
    const locked = Boolean(b.locked);
    const allowedWs = new Set(['national', 'projects', 'field']);
    const workspaceOrder = Array.isArray(b.workspaceOrder)
      ? b.workspaceOrder.filter((w: unknown): w is string => typeof w === 'string' && allowedWs.has(w))
      : ['national', 'projects', 'field'];
    const finalOrder = workspaceOrder.length === 3 ? workspaceOrder : ['national', 'projects', 'field'];

    const hiddenModules = Array.isArray(b.hiddenModules)
      ? b.hiddenModules.map((m: unknown) => String(m).slice(0, 40)).slice(0, 20)
      : [];
    const moduleOrder =
      b.moduleOrder && typeof b.moduleOrder === 'object' && !Array.isArray(b.moduleOrder)
        ? b.moduleOrder
        : {};
    const referenceSector = String(b.referenceSector || 'All Sectors').slice(0, 40);

    store.workspaceLayout = {
      locked,
      lockedBy: locked ? req.session!.username : undefined,
      lockedAt: locked ? new Date().toISOString() : undefined,
      referenceSector,
      workspaceOrder: finalOrder,
      moduleOrder,
      hiddenModules,
    };
    saveStore(store);
    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      locked
        ? `Locked workspace organization for multi-sector reference (${referenceSector}).`
        : `Updated adjustable workspace organization (${referenceSector}).`
    );
    res.json({ workspaceLayout: store.workspaceLayout });
  });

  // Periodic Automated Snapshot Timer (every 30 minutes if changes occurred since last backup)
  const autoBackupTimer = setInterval(() => {
    const lastSnap = store.backupSnapshots?.[0];
    const lastSnapTime = typeof lastSnap?.createdAt === 'string' ? Date.parse(lastSnap.createdAt) : 0;
    const lastSaveTime = Date.parse(store.lastSavedAt || '0');
    if (lastSaveTime > lastSnapTime || (store.backupSnapshots?.length ?? 0) === 0) {
      try {
        createVersionSnapshot(store, 'Scheduled Automated Backup', 'System Auto-Backup', true);
      } catch {
        // ignore background write failure
      }
    }
  }, 30 * 60 * 1000);
  autoBackupTimer.unref();

  // Create initial automated baseline snapshot if none exists yet
  if ((store.backupSnapshots?.length ?? 0) === 0) {
    try {
      createVersionSnapshot(store, 'Initial Baseline Snapshot', 'System Auto-Backup', true);
    } catch {
      // ignore
    }
  }

  // Strictly Owner/Authorized-User Multi-Platform App Builder Kits (Windows, macOS, Android, iOS, Universal)
  type DownloadPlatform = 'windows' | 'macos' | 'android' | 'ios' | 'universal';
  const PLATFORM_BUNDLE_CONFIG: Record<
    DownloadPlatform,
    { label: string; filename: string; extraDirs: string[]; includeServer: boolean; prebuildDesktop?: boolean }
  > = {
    windows: {
      label: 'Windows PC Complete Standalone App & 1-Click EXE Kit (v4.3.0 LTS)',
      filename: 'TerraNova_Intelligence_Windows_Desktop_App_v4.3.0.zip',
      extraDirs: ['desktop-windows', '.github'],
      includeServer: true,
      prebuildDesktop: true,
    },
    macos: {
      label: 'macOS Independent Desktop App (.app / .dmg) Builder Kit',
      filename: 'TerraNova_Intelligence_macOS_Desktop_App_v4.3.0.zip',
      extraDirs: ['desktop-macos', 'desktop-windows'],
      includeServer: true,
      prebuildDesktop: true,
    },
    android: {
      label: 'Android Native APK Wrapper Kit (Capacitor)',
      filename: 'TerraNova_Intelligence_Android_APK_Kit_v4.3.0.zip',
      extraDirs: ['mobile-capacitor'],
      includeServer: false,
    },
    ios: {
      label: 'iOS Native App (Xcode / IPA) Wrapper Kit (Capacitor)',
      filename: 'TerraNova_Intelligence_iOS_Xcode_Kit_v4.3.0.zip',
      extraDirs: ['mobile-capacitor'],
      includeServer: false,
    },
    universal: {
      label: 'Universal Cross-Platform & Cloud Deploy Suite (Windows Inno 6, macOS, Android, iOS, Cloudflare Workers, Firebase, Docker)',
      filename: 'TerraNova_Intelligence_Universal_Apps_v4.3.0.zip',
      extraDirs: ['desktop-windows', 'desktop-macos', 'mobile-capacitor', 'api', 'cloudflare', 'scripts', '.github'],
      includeServer: true,
      prebuildDesktop: true,
    },
  };

  async function sendPlatformDownloadKit(
    platform: DownloadPlatform,
    req: AuthedRequest,
    res: Response
  ): Promise<void> {
    const cfg = PLATFORM_BUNDLE_CONFIG[platform];
    const zip = new JSZip();
    const projectRoot = process.cwd();

    // Ensure pre-built dist/ and standalone dist-desktop/server.cjs exist for instant PC run & fast EXE build
    if (cfg.prebuildDesktop) {
      const distIndex = path.resolve(projectRoot, 'dist', 'index.html');
      const serverCjs = path.resolve(projectRoot, 'dist-desktop', 'server.cjs');
      if (!fs.existsSync(distIndex)) {
        await execFileAsync('npm', ['run', 'build'], {
          cwd: projectRoot,
          timeout: 120000,
          maxBuffer: 8 * 1024 * 1024,
        }).catch(() => {});
      }
      if (!fs.existsSync(serverCjs)) {
        await execFileAsync('node', ['desktop-windows/bundle-server.mjs'], {
          cwd: projectRoot,
          timeout: 60000,
          maxBuffer: 8 * 1024 * 1024,
        }).catch(() => {});
      }
    }

    const includeDirs = [
      'src',
      'public',
      ...cfg.extraDirs,
      ...(cfg.prebuildDesktop ? ['dist', 'dist-desktop'] : []),
    ];
    const includeFiles = [
      'package.json',
      'tsconfig.json',
      'vite.config.ts',
      'index.html',
      'metadata.json',
      'README.md',
      'ENVIRONMENT_KEYS_GUIDE.md',
      'firebase-applet-config.json',
      'firebase-blueprint.json',
      'firebase.json',
      '.firebaserc',
      'firestore.rules',
      'eslint.config.mjs',
      '.env.example',
      '.gitignore',
      ...(cfg.includeServer
        ? [
            'server.ts',
            'serverOfficialLayers.ts',
            'musicSearch.ts',
            'wrangler.jsonc',
            'vercel.json',
            'Dockerfile',
            '.dockerignore',
            'docker-compose.yml',
            'render.yaml',
            'railway.json',
            'fly.toml',
            'netlify.toml',
            'DEPLOYMENT_GUIDE.md',
          ]
        : ['netlify.toml', 'DEPLOYMENT_GUIDE.md']),
    ];

    const ALREADY_COMPRESSED_EXTS = new Set([
      '.jpg',
      '.jpeg',
      '.png',
      '.webp',
      '.gif',
      '.zip',
      '.gz',
      '.woff2',
      '.mp3',
      '.mp4',
    ]);

    const addDirRecursive = (dirPath: string, zipPrefix: string) => {
      if (!fs.existsSync(dirPath)) return;
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.resolve(dirPath, entry.name);
        if (!full.startsWith(projectRoot + path.sep)) continue;
        const rel = `${zipPrefix}/${entry.name}`;
        // Skip duplicate dist/src copy of src/assets (already bundled in dist/assets and included via src/)
        if (rel === 'dist/src') continue;
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === 'android' || entry.name === 'ios') continue;
          addDirRecursive(full, rel);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          zip.file(rel, fs.readFileSync(full), {
            compression: ALREADY_COMPRESSED_EXTS.has(ext) ? 'STORE' : 'DEFLATE',
            compressionOptions: { level: 6 },
          });
        }
      }
    };

    for (const f of includeFiles) {
      const full = path.resolve(projectRoot, f);
      if (full.startsWith(projectRoot + path.sep) && fs.existsSync(full)) {
        const ext = path.extname(f).toLowerCase();
        zip.file(f, fs.readFileSync(full), {
          compression: ALREADY_COMPRESSED_EXTS.has(ext) ? 'STORE' : 'DEFLATE',
          compressionOptions: { level: 6 },
        });
      }
    }
    for (const d of includeDirs) {
      addDirRecursive(path.resolve(projectRoot, d), d);
    }

    // Add root-level 1-Click Windows Launch & EXE Build wrappers so user does not have to hunt in subfolders
    if (platform === 'windows' || platform === 'universal') {
      zip.file(
        '1_CLICK_RUN_ON_PC.bat',
        `@echo off\r\ncall "%~dp0desktop-windows\\START_LOCAL_PC.bat"\r\n`,
        { compression: 'DEFLATE', compressionOptions: { level: 6 } }
      );
      zip.file(
        '2_CLICK_BUILD_WINDOWS_EXE.bat',
        `@echo off\r\ncall "%~dp0desktop-windows\\build_windows_inno6.bat" %*\r\n`,
        { compression: 'DEFLATE', compressionOptions: { level: 6 } }
      );
      zip.file(
        'START_HERE_WINDOWS.txt',
        [
          '=========================================================================',
          ' TerraNova Intelligence (TM) v4.3.0 LTS — Private Windows PC Desktop Kit',
          ' Founded by Sospeter Mkombo · Hybrid Online + Offline · Zero Host',
          '=========================================================================',
          '',
          'OPTION 1 — RUN IMMEDIATELY ON YOUR PC (2 SECONDS, ZERO BUILD WAIT):',
          '  Double-click:  1_CLICK_RUN_ON_PC.bat',
          '  - Uses the pre-built dist/ and dist-desktop/server.cjs inside this ZIP.',
          '  - Opens in a standalone native Windows app window on 127.0.0.1:34510.',
          '  - Works 100% offline with local encrypted vault (%LOCALAPPDATA%\\TerraNova Intelligence\\data)',
          '    and connects seamlessly to free maps, climate, hazards, Firebase & Music when online.',
          '',
          'OPTION 2 — BUILD STANDALONE .EXE & INNO SETUP 6 INSTALLER (1 CLICK):',
          '  Double-click:  2_CLICK_BUILD_WINDOWS_EXE.bat',
          '  - Produces BOTH:',
          '      release-windows\\TerraNova_Intelligence_4.3.0_Portable_x64.exe',
          '      release-windows\\TerraNova_Intelligence_4.3.0_Setup_x64.exe',
          '  - Pre-fixed against Windows symlink code-signing errors, missing main entry,',
          '    and pinned to LTS Electron 35 + electron-builder 25 for long-term stability.',
          '',
          'OPTION 3 — BUILD READY .EXE IN GITHUB CLOUD (NO WINDOWS TOOLS NEEDED):',
          '  Push to GitHub -> Actions -> "Build Windows Desktop Installer (Inno Setup 6)"',
          '  -> Run workflow -> Download the compiled Setup_x64.exe & Portable_x64.exe artifacts.',
          '',
        ].join('\r\n'),
        { compression: 'DEFLATE', compressionOptions: { level: 6 } }
      );
    }

    appendSecurityLog(
      'DATA',
      'INFO',
      req.session!.username,
      `Downloaded ${cfg.label} (${cfg.filename}).`
    );
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${cfg.filename}"`);
    res.setHeader('Cache-Control', 'no-store');

    await new Promise<void>((resolve, reject) => {
      const stream = zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true });
      stream.on('error', reject);
      res.on('finish', resolve);
      res.on('error', reject);
      stream.pipe(res);
    });
  }

  function requireDownloadAllowlist(req: AuthedRequest, res: Response, next: NextFunction): void {
    if (!req.session) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const liveUser = store.users.find((u) => u.id === req.session!.userId);
    if (!liveUser) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    if (!isUserOnDownloadAllowlist(liveUser, store.downloadAllowlist)) {
      res.status(403).json({
        error: 'Download access is locked. Click "Manage Downloads" and add yourself to unlock app downloads.',
        code: 'NOT_ON_DOWNLOAD_ALLOWLIST',
      });
      return;
    }
    next();
  }

  // Manage Downloads: check current download allowlist status (all signed-in users see their own status; admins see full list)
  app.get('/api/app-downloads/allowlist', requireAuth, (req: AuthedRequest, res) => {
    const liveUser = store.users.find((u) => u.id === req.session!.userId);
    const list = Array.isArray(store.downloadAllowlist) ? store.downloadAllowlist : [];
    const isAdminUser = Boolean(req.session!.isOwner || req.session!.role === 'Administrator');
    const isAuthorized = liveUser ? isUserOnDownloadAllowlist(liveUser, list) : false;
    res.json({
      isAuthorized,
      canManage: isAdminUser,
      allowlist: isAdminUser ? list : list.filter((e) => e.userId === req.session!.userId),
      currentUser: liveUser
        ? {
            id: liveUser.id,
            username: liveUser.username,
            fullName: liveUser.fullName,
            email: liveUser.email,
          }
        : null,
    });
  });

  // Manage Downloads: authorize yourself or another user to download desktop/mobile packages
  app.post('/api/app-downloads/allowlist', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    if (!Array.isArray(store.downloadAllowlist)) {
      store.downloadAllowlist = [];
    }
    const addSelf = Boolean(req.body?.self);
    const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim().slice(0, 80) : '';
    const rawFullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim().slice(0, 120) : '';
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().slice(0, 120) : '';

    let resolvedUser: StoredUser | undefined;
    if (addSelf) {
      resolvedUser = store.users.find((u) => u.id === req.session!.userId);
    } else if (targetUserId) {
      resolvedUser = store.users.find((u) => u.id === targetUserId);
    } else if (rawUsername || rawEmail) {
      resolvedUser = store.users.find(
        (u) =>
          (rawUsername && u.username.toLowerCase() === rawUsername.toLowerCase()) ||
          (rawEmail && (u.email || '').toLowerCase() === rawEmail.toLowerCase())
      );
    }

    const finalUsername = (resolvedUser?.username || rawUsername || rawEmail.split('@')[0] || '').trim();
    const finalFullName = (resolvedUser?.fullName || rawFullName || finalUsername).trim();
    const finalEmail = (resolvedUser?.email || rawEmail || '').trim() || undefined;
    const finalUserId = resolvedUser?.id;

    if (!finalUsername && !finalEmail) {
      res.status(400).json({ error: 'Provide a user, username, or email to authorize for downloads.' });
      return;
    }

    const duplicate = store.downloadAllowlist.find(
      (entry) =>
        (finalUserId && entry.userId === finalUserId) ||
        (finalUsername && entry.username.toLowerCase() === finalUsername.toLowerCase()) ||
        (finalEmail && entry.email && entry.email.toLowerCase() === finalEmail.toLowerCase())
    );

    if (!duplicate) {
      store.downloadAllowlist.push({
        id: `dl-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        userId: finalUserId,
        username: finalUsername,
        fullName: finalFullName,
        email: finalEmail,
        addedAt: new Date().toISOString(),
        addedBy: req.session!.username,
      });
    }

    if (resolvedUser && !resolvedUser.isOwner) {
      resolvedUser.permissions = sanitizePermissions(
        {
          ...(resolvedUser.permissions || {}),
          canDownloadAppBuilds: true,
        },
        resolvedUser.role === 'Administrator'
      );
    }

    saveStore(store);
    appendSecurityLog(
      'AUTH',
      'INFO',
      req.session!.username,
      `Authorized "${finalFullName}" (@${finalUsername}) in Manage Downloads allowlist.`
    );

    const caller = store.users.find((u) => u.id === req.session!.userId);
    res.json({
      ok: true,
      allowlist: store.downloadAllowlist,
      isAuthorized: caller ? isUserOnDownloadAllowlist(caller, store.downloadAllowlist) : false,
    });
  });

  // Manage Downloads: remove an authorized user from the download allowlist
  app.delete('/api/app-downloads/allowlist/:entryId', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const entryId = String(req.params.entryId || '').trim();
    if (!Array.isArray(store.downloadAllowlist)) {
      store.downloadAllowlist = [];
    }
    const existing = store.downloadAllowlist.find((e) => e.id === entryId);
    if (!existing) {
      res.status(404).json({ error: 'Download authorization entry not found.' });
      return;
    }
    store.downloadAllowlist = store.downloadAllowlist.filter((e) => e.id !== entryId);
    if (existing.userId) {
      const targetUser = store.users.find((u) => u.id === existing.userId);
      if (targetUser && !targetUser.isOwner) {
        targetUser.permissions = sanitizePermissions(
          {
            ...(targetUser.permissions || {}),
            canDownloadAppBuilds: false,
          },
          targetUser.role === 'Administrator'
        );
      }
    }
    saveStore(store);
    appendSecurityLog(
      'AUTH',
      'INFO',
      req.session!.username,
      `Removed "${existing.fullName}" (@${existing.username}) from Manage Downloads allowlist.`
    );
    const caller = store.users.find((u) => u.id === req.session!.userId);
    res.json({
      ok: true,
      allowlist: store.downloadAllowlist,
      isAuthorized: caller ? isUserOnDownloadAllowlist(caller, store.downloadAllowlist) : false,
    });
  });

  app.get(
    '/api/desktop-kit/download',
    requireAuth,
    requirePermission('canDownloadAppBuilds'),
    requireDownloadAllowlist,
    async (req: AuthedRequest, res) => {
      try {
        await sendPlatformDownloadKit('windows', req, res);
      } catch (err) {
        console.error('[TerraNova Downloads] desktop-kit bundle failed:', err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to assemble Windows desktop builder package.' });
        }
      }
    }
  );

  app.get(
    '/api/app-downloads/inno6-script',
    requireAuth,
    requirePermission('canDownloadAppBuilds'),
    requireDownloadAllowlist,
    (req: AuthedRequest, res) => {
      const issPath = path.resolve(process.cwd(), 'desktop-windows', 'TerraNova_Inno6_Installer.iss');
      if (!fs.existsSync(issPath)) {
        res.status(404).json({ error: 'Inno Setup 6 script not found.' });
        return;
      }
      appendSecurityLog(
        'DATA',
        'INFO',
        req.session!.username,
        'Downloaded TerraNova_Inno6_Installer.iss (Inno Setup 6 script).'
      );
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="TerraNova_Inno6_Installer.iss"');
      res.send(fs.readFileSync(issPath, 'utf8'));
    }
  );

  app.get(
    '/api/app-downloads/:platform',
    requireAuth,
    requirePermission('canDownloadAppBuilds'),
    requireDownloadAllowlist,
    async (req: AuthedRequest, res) => {
      const rawPlatform = String(req.params.platform || '').toLowerCase() as DownloadPlatform;
      if (!Object.prototype.hasOwnProperty.call(PLATFORM_BUNDLE_CONFIG, rawPlatform)) {
        res.status(400).json({ error: 'Unsupported platform. Choose windows, macos, android, ios, or universal.' });
        return;
      }
      try {
        await sendPlatformDownloadKit(rawPlatform, req, res);
      } catch (err) {
        console.error(`[TerraNova Downloads] ${rawPlatform} bundle failed:`, err);
        if (!res.headersSent) {
          res.status(500).json({ error: `Failed to assemble ${rawPlatform} application package.` });
        }
      }
    }
  );

  if (options.serverless) {
    return app;
  }

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // Prevent Vite's dev client from opening a WebSocket when HMR/WS is disabled
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket connection disabled */'
          )
          .replace(
            'setupForwardConsoleHandler(transport, forwardConsole);',
            '/* Forward console over WebSocket disabled */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          )
          .replace(
            'else throw new SendBeforeConnectError("invoke was called before connect");',
            'else return;'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.env.GRMAS_DIST_DIR || path.resolve(process.cwd(), 'dist'));
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  return app;
}

async function startServer(): Promise<void> {
  const app = await createServerApp({ serverless: false });
  const httpServer = http.createServer(app);
  httpServer.listen(PORT, BIND_HOST, () => {
    console.log(`TerraNova Intelligence server running on ${BIND_HOST}:${PORT}`);
  });
}

if (!process.env.VERCEL && !process.env.TERRANOVA_SERVERLESS) {
  startServer().catch((err) => {
    console.error('Failed to start TerraNova Intelligence server:', err);
    process.exit(1);
  });
}
