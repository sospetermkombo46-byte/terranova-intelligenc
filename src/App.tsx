import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Box,
  BrainCircuit,
  Calendar as CalendarIcon,
  Cloud,
  Compass,
  Crosshair,
  Database,
  Eye,
  EyeOff,
  FileText,
  FolderKanban,
  GitCompare,
  Globe2,
  Hexagon,
  Lock,
  LogOut,
  Map as MapIcon,
  MapPin,
  Menu,
  MonitorDown,
  Moon,
  Mountain,
  Music2,
  RefreshCw,
  Route as RouteIcon,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trees,
  Unlock,
  Upload,
  UserCog,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AoiContributionRecord,
  AppUpdateRecord,
  CalendarEvent,
  CartographicBrandingOptions,
  CartographicTemplatePreset,
  ClimateObservation,
  ComplianceCertificateRecord,
  ConnectivityStatus,
  DatabaseBackupSnapshot,
  DatasetRecord,
  DistrictFeature,
  FieldInspectionRecord,
  FieldOperation,
  InboundHazardFeedState,
  MapGenerationConfig,
  ModuleId,
  ProjectAssessment,
  ProtectedAreaFeature,
  RiskThresholds,
  RiskWeights,
  SavedRoutePlan,
  SecurityLockdownInfo,
  SecurityLogEntry,
  SystemHealthInfo,
  TeamChannel,
  UserAccount,
  UserInviteRecord,
  Waypoint,
  WorkspaceId,
  WorkspaceOrganizationConfig,
} from './types/grmas.ts';
import {
  TANZANIA_DISTRICTS,
  TANZANIA_PROTECTED_AREAS,
  TANZANIA_RIVER_BASINS,
} from './data/tanzaniaBoundaries.ts';
import {
  computeDistrictRisk,
  computeNationalSummary,
  computeRegionalBreakdown,
  DEFAULT_RISK_THRESHOLDS,
  DEFAULT_RISK_WEIGHTS,
} from './gis/riskEngine.ts';
import { DEFAULT_MAP_GENERATION_CONFIG } from './gis/mapGenerator.ts';
import { runAutomatedImportAnalysis } from './gis/importers.ts';
import { AuthGate } from './components/AuthGate.tsx';
import {
  dispatchSecurityVanish,
  SecurityShieldWrapper,
} from './components/SecurityShieldOverlay.tsx';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall.ts';
import { UserManagementPanel } from './components/UserManagementPanel.tsx';
import { AppDownloadsModal } from './components/AppDownloadsModal.tsx';
import { GisMapWorkspace } from './components/GisMapWorkspace.tsx';
import { AreasOfInterestView } from './components/AreasOfInterestView.tsx';
import { ChangeDetectionView } from './components/ChangeDetectionView.tsx';
import {
  EnvironmentalMonitoringView,
  NationalIntelligenceView,
  RiskAssessmentView,
} from './components/NationalAndEnvViews.tsx';
import {
  DataImportView,
  DatasetManagerView,
  ProjectAssessmentView,
} from './components/ProjectsAndDataViews.tsx';
import { PolygonBoundaryTool } from './components/PolygonBoundaryTool.tsx';
import { AiIntelligenceStudio } from './components/AiIntelligenceStudio.tsx';
import {
  ForestryThemeBackdrop,
  ForestryThemeControl,
  useForestryThemeCycle,
} from './components/ForestryThemeBackdrop.tsx';
import {
  CalendarView,
  FieldOperationsView,
  GpsValidationView,
  WaypointsView,
} from './components/FieldOpsViews.tsx';
import { VisitRoutePlanner } from './components/VisitRoutePlanner.tsx';
import { EncryptedBackupModal } from './components/EncryptedBackupModal.tsx';
import {
  ReportsExportsView,
  SystemHealthView,
} from './components/ReportsAndHealthViews.tsx';
import { SpatialLabView } from './components/SpatialLabView.tsx';
import { FirebaseCloudSyncModal } from './components/FirebaseCloudSyncModal.tsx';
import { useFirebase } from './firebase/FirebaseProvider.tsx';
import { syncRiskConfigToFirestore } from './firebase/cloudSync.ts';
import { useMusicPlayer } from './context/MusicPlayerContext.tsx';

interface NavModuleItem {
  id: ModuleId;
  label: string;
  workspace: WorkspaceId;
  icon: React.FC<{ className?: string }>;
}

const NAV_MODULES: NavModuleItem[] = [
  { id: 'national-intelligence', label: 'National Intelligence', workspace: 'national', icon: Globe2 },
  { id: 'gis-maps', label: 'GIS Maps', workspace: 'national', icon: MapIcon },
  { id: 'spatial-lab', label: 'Spatial Lab (3D · Tools · EUDR)', workspace: 'national', icon: Box },
  { id: 'areas-of-interest', label: 'Tanzania Areas of Interest', workspace: 'national', icon: Mountain },
  { id: 'change-detection', label: 'Change Detection', workspace: 'national', icon: GitCompare },
  { id: 'environmental-monitoring', label: 'Environmental Monitoring', workspace: 'national', icon: Trees },
  { id: 'risk-assessment', label: 'Risk Assessment', workspace: 'national', icon: ShieldAlert },
  { id: 'ai-studio', label: 'AI Insights & PPT Writer', workspace: 'national', icon: BrainCircuit },
  { id: 'data-import', label: 'Data Import', workspace: 'projects', icon: Upload },
  { id: 'dataset-manager', label: 'Dataset Manager', workspace: 'projects', icon: Database },
  { id: 'polygon-boundary', label: 'Polygon Builder', workspace: 'projects', icon: Hexagon },
  { id: 'project-assessment', label: 'Project Assessment', workspace: 'projects', icon: FolderKanban },
  { id: 'reports-exports', label: 'Reports & Exports', workspace: 'projects', icon: FileText },
  { id: 'gps-validation', label: 'GPS Validation', workspace: 'field', icon: Crosshair },
  { id: 'field-operations', label: 'Field Operations', workspace: 'field', icon: Compass },
  { id: 'waypoints', label: 'Waypoints', workspace: 'field', icon: MapPin },
  { id: 'calendar', label: 'Calendar', workspace: 'field', icon: CalendarIcon },
  { id: 'system-health', label: 'System Health', workspace: 'field', icon: Activity },
];

const WORKSPACES: Array<{ id: WorkspaceId; label: string; defaultModule: ModuleId }> = [
  { id: 'national', label: 'National Intelligence', defaultModule: 'national-intelligence' },
  { id: 'projects', label: 'Data Management', defaultModule: 'data-import' },
  { id: 'field', label: 'Field Operations', defaultModule: 'field-operations' },
];

const DEFAULT_WORKSPACE_LAYOUT: WorkspaceOrganizationConfig = {
  locked: false,
  referenceSector: 'All Sectors',
  workspaceOrder: ['national', 'projects', 'field'],
  moduleOrder: {},
  hiddenModules: [],
};

export default function App() {
  const [authStatusLoading, setAuthStatusLoading] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);

  // In-memory Bearer session only (never stored in localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [lockdown, setLockdown] = useState<SecurityLockdownInfo | null>(null);
  const pwaInstall = usePWAInstall();
  const browserOnline = useOnlineStatus();
  const [showIosInstallTip, setShowIosInstallTip] = useState(false);
  const { firebaseUser } = useFirebase();
  const [showFirebaseModal, setShowFirebaseModal] = useState(false);
  const {
    isDrawerOpen: musicDrawerOpen,
    toggleDrawer: toggleMusicDrawer,
    currentTrack: activeMusicTrack,
    isPlaying: musicIsPlaying,
    setSessionBridge: setMusicSessionBridge,
  } = useMusicPlayer();

  const [darkMode, setDarkMode] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>('national');
  const [activeModule, setActiveModule] = useState<ModuleId>('national-intelligence');
  const [fieldOpsSubTab, setFieldOpsSubTab] = useState<'missions' | 'route-planner'>('missions');
  const [focusCoord, setFocusCoord] = useState<{ lat: number; lon: number; label?: string } | null>(
    null
  );

  const [onlineMode, setOnlineMode] = useState(true);
  const [weights, setWeights] = useState<RiskWeights>(DEFAULT_RISK_WEIGHTS);
  const [thresholds, setThresholds] = useState<RiskThresholds>(DEFAULT_RISK_THRESHOLDS);
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [fieldOps, setFieldOps] = useState<FieldOperation[]>([]);
  const [projects, setProjects] = useState<ProjectAssessment[]>([]);
  const [deletedProjects, setDeletedProjects] = useState<ProjectAssessment[]>([]);
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [activeDatasetId, setActiveDatasetId] = useState<string | null>(null);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [climateCache, setClimateCache] = useState<Record<string, ClimateObservation>>({});
  const [securityLogs, setSecurityLogs] = useState<SecurityLogEntry[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [userInvites, setUserInvites] = useState<UserInviteRecord[]>([]);
  const [teamChannels, setTeamChannels] = useState<TeamChannel[]>([]);
  const [aoiContributions, setAoiContributions] = useState<AoiContributionRecord[]>([]);
  const [officialDistricts, setOfficialDistricts] = useState<DistrictFeature[]>([]);
  const [officialForestReserves, setOfficialForestReserves] = useState<ProtectedAreaFeature[]>([]);
  const [officialGameReserves, setOfficialGameReserves] = useState<ProtectedAreaFeature[]>([]);
  const [cartographicTemplates, setCartographicTemplates] = useState<CartographicTemplatePreset[]>([]);
  const [complianceCertificates, setComplianceCertificates] = useState<ComplianceCertificateRecord[]>([]);
  const [backupSnapshots, setBackupSnapshots] = useState<DatabaseBackupSnapshot[]>([]);
  const [appUpdates, setAppUpdates] = useState<AppUpdateRecord[]>([]);
  const [workspaceLayout, setWorkspaceLayout] = useState<WorkspaceOrganizationConfig>(DEFAULT_WORKSPACE_LAYOUT);
  const [customizingOrg, setCustomizingOrg] = useState(false);
  const [showAppUpdateModal, setShowAppUpdateModal] = useState(false);
  const [quickSyncBusy, setQuickSyncBusy] = useState(false);
  const [quickUpdateNote, setQuickUpdateNote] = useState<string | null>(null);
  const [health, setHealth] = useState<SystemHealthInfo | null>(null);

  const [branding, setBranding] = useState<CartographicBrandingOptions>(() => ({
    title: 'TerraNova Intelligence™ Environmental Risk & Buffer Assessment',
    subtitle: 'Combined Multi-Criteria Risk Bands & Protected Reserve Buffers (0–5 km / >5–10 km / >10 km)',
    authorName: 'Sospeter Mkombo',
    ownership: 'TerraNova Intelligence™ · Founded by Sospeter Mkombo',
    watermarkEnabled: true,
    watermarkText: 'TerraNova Intelligence™',
    watermarkOpacity: 0.14,
    signatureName: 'Sospeter Mkombo',
    signatureTitle: 'Founder & Lead GIS Analyst',
    signatureDate: new Date().toISOString().slice(0, 10),
  }));

  const [mapConfig, setMapConfig] = useState<MapGenerationConfig>(() => ({
    ...DEFAULT_MAP_GENERATION_CONFIG,
    showRivers: true,
    customInterestLayers: [],
  }));

  const {
    themeIndex: forestryThemeIndex,
    isAutoPlaying: forestryAutoPlay,
    setThemeIndex: setForestryThemeIndex,
    toggleAutoPlay: toggleForestryAutoPlay,
  } = useForestryThemeCycle(true);

  const [connectivity, setConnectivity] = useState<ConnectivityStatus>({
    onlineMode: true,
    lastCheckAt: null,
    internetReachable: null,
    openMeteoStatus: 'untested',
    osmTilesStatus: 'untested',
    latencyMs: null,
    cachedObservationsCount: 0,
    lastError: null,
  });

  const [syncingClimate, setSyncingClimate] = useState(false);
  const [climateMessage, setClimateMessage] = useState<string | null>(null);
  const [savedRoutes, setSavedRoutes] = useState<SavedRoutePlan[]>([]);
  const [fieldInspections, setFieldInspections] = useState<FieldInspectionRecord[]>([]);
  const [hazardFeed, setHazardFeed] = useState<InboundHazardFeedState>({
    fetchedAt: null,
    sources: [],
    events: [],
  });
  const [syncingHazards, setSyncingHazards] = useState(false);
  const [showEncryptedBackupModal, setShowEncryptedBackupModal] = useState(false);
  const [stateLoading, setStateLoading] = useState(false);
  const [showAppDownloadsModal, setShowAppDownloadsModal] = useState(false);
  const [showUserManagerModal, setShowUserManagerModal] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // If signed in with Google Firebase on a live backend, seamlessly upgrade 'firebase-session' to a real backend token
  useEffect(() => {
    if (token !== 'firebase-session' || !firebaseUser) return;
    let cancelled = false;
    void firebaseUser
      .getIdToken(false)
      .then((idToken) =>
        fetch('/api/auth/firebase-exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        })
      )
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (!cancelled && data.token && data.user) {
          setToken(String(data.token));
          setCurrentUser(data.user as UserAccount);
        }
      })
      .catch(() => {
        // Static Firebase Hosting without Node backend — keep firebase-session mode
      });
    return () => {
      cancelled = true;
    };
  }, [token, firebaseUser]);

  const handleLockdownResponse = useCallback((ld: SecurityLockdownInfo) => {
    setToken(null);
    setCurrentUser(null);
    setLockdown(ld);
  }, []);

  const authFetch = useCallback(
    async (url: string, init: RequestInit = {}, explicitToken?: string): Promise<Response> => {
      const authTok = explicitToken ?? token;
      if (authTok === 'firebase-session') {
        return new Response(JSON.stringify({ ok: false, staticFirebaseHosting: true }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const headers = new Headers(init.headers);
      if (authTok) headers.set('Authorization', `Bearer ${authTok}`);
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401 && authTok) {
        setToken(null);
        setCurrentUser(null);
      }
      if (res.status === 503) {
        const cloned = res.clone();
        const body = await cloned.json().catch(() => ({}));
        const ld: SecurityLockdownInfo = body?.lockdown?.locked
          ? (body.lockdown as SecurityLockdownInfo)
          : {
              locked: true,
              reason: body?.error || 'Emergency security shutdown active.',
              triggeredAt: new Date().toISOString(),
            };
        handleLockdownResponse(ld);
        const remainMs =
          typeof ld.remainingSeconds === 'number' && ld.remainingSeconds > 0
            ? ld.remainingSeconds * 1000
            : undefined;
        dispatchSecurityVanish(ld.reason || 'Security lockdown active (5 minutes)', remainMs, false);
      }
      return res;
    },
    [token, handleLockdownResponse]
  );

  useEffect(() => {
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((d) => {
        setNeedsBootstrap(Boolean(d.needsBootstrap));
        if (d.lockdown?.locked) {
          setLockdown(d.lockdown as SecurityLockdownInfo);
        } else {
          setLockdown(null);
        }
      })
      .catch(() => {})
      .finally(() => setAuthStatusLoading(false));
  }, []);

  const loadOfficialActiveLayers = useCallback(
    async (authToken: string) => {
      try {
        const res = await authFetch('/api/official-layers/active', {}, authToken);
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data?.districts) && data.districts.length > 0) {
          setOfficialDistricts(data.districts as DistrictFeature[]);
        }
        if (Array.isArray(data?.forestReserves) && data.forestReserves.length > 0) {
          setOfficialForestReserves(data.forestReserves as ProtectedAreaFeature[]);
        }
        if (Array.isArray(data?.gameReserves) && data.gameReserves.length > 0) {
          setOfficialGameReserves(data.gameReserves as ProtectedAreaFeature[]);
        }
      } catch {
        // Built-in baseline remains active if offline or not yet synced
      }
    },
    [authFetch]
  );

  const loadWorkspaceState = useCallback(
    async (authToken: string) => {
      if (authToken === 'firebase-session') {
        setStateLoading(false);
        return;
      }
      setStateLoading(true);
      try {
        const [stateRes, healthRes] = await Promise.all([
          authFetch('/api/state', {}, authToken),
          authFetch('/api/system/health', {}, authToken),
          loadOfficialActiveLayers(authToken),
        ]);
        if (stateRes.ok) {
          const s = await stateRes.json();
          setOnlineMode(Boolean(s.onlineMode));
          if (s.riskWeights) setWeights(s.riskWeights);
          if (s.riskThresholds) setThresholds(s.riskThresholds);
          setWaypoints(s.waypoints ?? []);
          setFieldOps(s.fieldOperations ?? []);
          setProjects(s.projects ?? []);
          setDeletedProjects(s.deletedProjects ?? []);
          const loadedDatasets: DatasetRecord[] = s.datasets ?? [];
          setDatasets(loadedDatasets);
          setActiveDatasetId((prev) =>
            prev && loadedDatasets.some((d) => d.id === prev)
              ? prev
              : loadedDatasets[0]?.id ?? null
          );
          setCalendarEvents(s.calendarEvents ?? []);
          setClimateCache(s.climateCache ?? {});
          setSavedRoutes(s.savedRoutes ?? []);
          setFieldInspections(s.fieldInspections ?? []);
          if (s.hazardCache) {
            setHazardFeed(s.hazardCache as InboundHazardFeedState);
          }
          setCartographicTemplates(s.cartographicTemplates ?? []);
          setComplianceCertificates(s.complianceCertificates ?? []);
          setBackupSnapshots(s.backupSnapshots ?? []);
          setAppUpdates(s.appUpdates ?? []);
          if (s.workspaceLayout) {
            setWorkspaceLayout(s.workspaceLayout as WorkspaceOrganizationConfig);
          }
          setSecurityLogs(s.securityLogs ?? []);
          setUsers(s.users ?? []);
          setUserInvites(s.userInvites ?? []);
          setTeamChannels(s.teamChannels ?? []);
          setAoiContributions(s.aoiContributions ?? []);
          setConnectivity((prev) => ({
            ...prev,
            onlineMode: Boolean(s.onlineMode),
            cachedObservationsCount: Object.keys(s.climateCache ?? {}).length,
          }));
        }
        if (healthRes.ok) {
          setHealth(await healthRes.json());
        }
      } finally {
        setStateLoading(false);
      }
    },
    [authFetch, loadOfficialActiveLayers]
  );

  const handleAuthenticated = (newToken: string, user: UserAccount) => {
    setNeedsBootstrap(false);
    setLockdown(null);
    setToken(newToken);
    setCurrentUser(user);
    const isAdminUser = Boolean(user.isOwner || user.role === 'Administrator');
    if (!isAdminUser && Array.isArray(user.allowedModules) && user.allowedModules.length > 0) {
      const firstMod = user.allowedModules[0];
      setActiveModule(firstMod);
      const found = NAV_MODULES.find((m) => m.id === firstMod);
      if (found) setActiveWorkspace(found.workspace);
    }
    setBranding((prev) => ({
      ...prev,
      signatureName: user.fullName || prev.signatureName,
    }));
    void loadWorkspaceState(newToken);
  };

  const handleLogout = async () => {
    if (token) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    setToken(null);
    setCurrentUser(null);
  };

  const handleSaveTemplate = async (tpl: {
    name: string;
    description: string;
    branding: CartographicBrandingOptions;
    mapConfig?: Partial<MapGenerationConfig>;
  }) => {
    if (!token) return;
    const res = await authFetch('/api/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tpl),
    });
    if (res.ok) await loadWorkspaceState(token);
  };

  const handleDeleteTemplate = async (id: string) => {
    if (!token) return;
    const res = await authFetch(`/api/templates/${id}`, { method: 'DELETE' });
    if (res.ok) await loadWorkspaceState(token);
  };

  const persistWorkspaceLayout = async (next: WorkspaceOrganizationConfig) => {
    setWorkspaceLayout(next);
    if (!token) return;
    const res = await authFetch('/api/workspace-layout', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (res.ok) {
      const d = await res.json();
      if (d.workspaceLayout) setWorkspaceLayout(d.workspaceLayout);
    }
  };

  const handleQuickAppInfoSync = async () => {
    if (!token) return;
    setQuickSyncBusy(true);
    setQuickUpdateNote(null);
    try {
      const res = await authFetch('/api/app-updates/sync', { method: 'POST' });
      if (res.ok) {
        setQuickUpdateNote('App Info verified & stored in app database with automatic backup.');
        await loadWorkspaceState(token);
      }
    } finally {
      setQuickSyncBusy(false);
    }
  };

  // Active Tanzania Geospatial Baselines (seamlessly upgraded when official HDX / RCMRD SHP layers are synced)
  const liveDistricts = useMemo<DistrictFeature[]>(
    () => (officialDistricts.length > 0 ? officialDistricts : TANZANIA_DISTRICTS),
    [officialDistricts]
  );

  const liveProtectedAreas = useMemo<ProtectedAreaFeature[]>(() => {
    const base = TANZANIA_PROTECTED_AREAS.filter((pa) => {
      if (officialForestReserves.length > 0 && pa.properties.featureCategory === 'Forest Reserve') {
        return false;
      }
      if (officialGameReserves.length > 0 && pa.properties.featureCategory === 'Game Reserve') {
        return false;
      }
      return true;
    });
    return [...base, ...officialForestReserves, ...officialGameReserves];
  }, [officialForestReserves, officialGameReserves]);

  // Computed GIS Risk Models (Single Source of Truth across all modules)
  const computedDistricts = useMemo(
    () =>
      liveDistricts.map((f) =>
        computeDistrictRisk(f, weights, thresholds, climateCache)
      ),
    [liveDistricts, weights, thresholds, climateCache]
  );

  // Dynamically re-run spatial & combined-threshold analysis for all fed datasets
  const recomputedDatasets = useMemo(
    () =>
      datasets.map((ds) => {
        const clonedFeatures = ds.features.map((f) => ({
          ...f,
          properties: { ...f.properties },
        }));
        runAutomatedImportAnalysis(
          clonedFeatures,
          liveDistricts,
          liveProtectedAreas,
          weights,
          thresholds,
          climateCache,
          ds.source
        );
        return { ...ds, features: clonedFeatures };
      }),
    [datasets, liveDistricts, liveProtectedAreas, weights, thresholds, climateCache]
  );

  const activeDataset = useMemo(
    () => recomputedDatasets.find((d) => d.id === activeDatasetId) ?? null,
    [recomputedDatasets, activeDatasetId]
  );

  const regionalBreakdown = useMemo(
    () => computeRegionalBreakdown(computedDistricts, thresholds),
    [computedDistricts, thresholds]
  );

  const nationalSummary = useMemo(
    () => computeNationalSummary(computedDistricts, waypoints, recomputedDatasets, projects),
    [computedDistricts, waypoints, recomputedDatasets, projects]
  );

  const handleLocateOnMap = (lat: number, lon: number, label: string) => {
    setFocusCoord({ lat, lon, label });
    setActiveWorkspace('national');
    setActiveModule('gis-maps');
  };

  const handleSelectWorkspace = (wsId: WorkspaceId) => {
    setActiveWorkspace(wsId);
    const ws = WORKSPACES.find((w) => w.id === wsId);
    if (ws) setActiveModule(ws.defaultModule);
  };

  const handleSelectModule = (modId: ModuleId) => {
    setActiveModule(modId);
    const found = NAV_MODULES.find((m) => m.id === modId);
    if (found) setActiveWorkspace(found.workspace);
  };

  const handleToggleOnlineMode = async (nextOnline: boolean) => {
    if (!token) return;
    const res = await authFetch('/api/system/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ onlineMode: nextOnline }),
    });
    if (res.ok) {
      setOnlineMode(nextOnline);
      setConnectivity((p) => ({
        ...p,
        onlineMode: nextOnline,
        openMeteoStatus: nextOnline ? 'untested' : 'offline-blocked',
        osmTilesStatus: nextOnline ? 'untested' : 'offline-blocked',
      }));
      void loadWorkspaceState(token);
    }
  };

  // Native QGIS-style Windows Desktop (Electron + Inno Setup 6) Menu Bridge
  useEffect(() => {
    const desktopBridge = (
      window as unknown as {
        terranovaDesktop?: {
          isDesktop?: boolean;
          onMenuAction?: (
            cb: (payload: {
              action: string;
              workspace?: WorkspaceId;
              module?: ModuleId;
            }) => void
          ) => () => void;
          onOpenSpatialFile?: (cb: (fileInfo: { name: string }) => void) => () => void;
        };
      }
    ).terranovaDesktop;

    if (!desktopBridge?.isDesktop) return;

    const unsubMenu = desktopBridge.onMenuAction?.((payload) => {
      if (payload.action === 'navigate-module' && payload.module) {
        if (payload.workspace) setActiveWorkspace(payload.workspace);
        setActiveModule(payload.module);
      } else if (payload.action === 'toggle-dark-mode') {
        setDarkMode((prev) => !prev);
      } else if (payload.action === 'open-backup-modal') {
        setShowEncryptedBackupModal(true);
      } else if (payload.action === 'toggle-offline-mode') {
        void handleToggleOnlineMode(!onlineMode);
      }
    });

    const unsubFile = desktopBridge.onOpenSpatialFile?.((fileInfo) => {
      if (fileInfo?.name && /\.tnbackup$/i.test(fileInfo.name)) {
        setShowEncryptedBackupModal(true);
      } else {
        setActiveWorkspace('projects');
        setActiveModule('data-import');
      }
    });

    return () => {
      unsubMenu?.();
      unsubFile?.();
    };
  }, [onlineMode, token]);

  const handleCheckConnectivity = async () => {
    if (!token) return;
    const res = await authFetch('/api/system/connectivity-check');
    if (res.ok) {
      setConnectivity(await res.json());
    }
  };

  const handleSyncClimate = async () => {
    if (!token) return;
    setSyncingClimate(true);
    setClimateMessage(null);
    try {
      const targets = computedDistricts.slice(0, 10).map((d) => ({
        id: d.id,
        lat: d.centroid[0],
        lon: d.centroid[1],
      }));
      const res = await authFetch('/api/climate/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targets }),
      });
      const data = await res.json();
      if (data.climateCache) {
        setClimateCache(data.climateCache);
      }
      setClimateMessage(data.message || 'Climate sync finished.');
      void loadWorkspaceState(token);
    } catch {
      setClimateMessage('Climate telemetry request failed; local cached data preserved.');
    } finally {
      setSyncingClimate(false);
    }
  };

  const handleSyncHazards = async () => {
    if (!token) return;
    setSyncingHazards(true);
    try {
      const res = await authFetch('/api/hazards/sync', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { hazardCache?: InboundHazardFeedState };
        if (data.hazardCache) {
          setHazardFeed(data.hazardCache);
        }
      }
    } finally {
      setSyncingHazards(false);
    }
  };

  // Auto-fetch free Open-Meteo climate telemetry & free NASA EONET hazards once per session (zero API keys required)
  const [didAutoFetchFreeFeeds, setDidAutoFetchFreeFeeds] = useState(false);
  useEffect(() => {
    if (!token || !onlineMode || stateLoading || didAutoFetchFreeFeeds || computedDistricts.length === 0) {
      return;
    }
    setDidAutoFetchFreeFeeds(true);
    const sixHoursMs = 6 * 60 * 60 * 1000;
    const now = Date.now();

    const climateValues = Object.values(climateCache);
    const latestClimateMs = climateValues.reduce((max, item) => {
      const ts = Date.parse(item?.fetchedAt || '');
      return Number.isFinite(ts) && ts > max ? ts : max;
    }, 0);
    const needsClimate = climateValues.length === 0 || now - latestClimateMs > sixHoursMs;

    const latestHazardMs = hazardFeed.fetchedAt ? Date.parse(hazardFeed.fetchedAt) : 0;
    const needsHazards = !hazardFeed.fetchedAt || !Number.isFinite(latestHazardMs) || now - latestHazardMs > sixHoursMs;

    if (needsClimate) {
      const targets = computedDistricts.slice(0, 10).map((d) => ({
        id: d.id,
        lat: d.centroid[0],
        lon: d.centroid[1],
      }));
      void authFetch('/api/climate/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targets }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.climateCache) {
            setClimateCache(data.climateCache);
          }
        })
        .catch(() => {});
    }

    if (needsHazards) {
      void authFetch('/api/hazards/sync', { method: 'POST' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.hazardCache) {
            setHazardFeed(data.hazardCache as InboundHazardFeedState);
          }
        })
        .catch(() => {});
    }
  }, [token, onlineMode, stateLoading, didAutoFetchFreeFeeds, computedDistricts, climateCache, hazardFeed.fetchedAt, authFetch]);

  const handleSaveRiskConfig = async (w: RiskWeights, t: RiskThresholds) => {
    setWeights(w);
    setThresholds(t);
    if (firebaseUser) {
      void syncRiskConfigToFirestore(firebaseUser.uid, w, t, onlineMode).catch(() => {});
    }
    if (!token) return;
    await authFetch('/api/risk-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ riskWeights: w, riskThresholds: t }),
    });
    void loadWorkspaceState(token);
  };

  useEffect(() => {
    setMusicSessionBridge(token, onlineMode);
  }, [token, onlineMode, setMusicSessionBridge]);

  const isAdmin = Boolean(currentUser?.isOwner || currentUser?.role === 'Administrator');
  const canDownloadApps = Boolean(isAdmin || currentUser?.permissions?.canDownloadAppBuilds);

  const permittedModulesSet = useMemo(() => {
    if (!currentUser || isAdmin) {
      return new Set<ModuleId>(NAV_MODULES.map((m) => m.id));
    }
    const list =
      Array.isArray(currentUser.allowedModules) && currentUser.allowedModules.length > 0
        ? currentUser.allowedModules
        : (['national-intelligence', 'gis-maps'] as ModuleId[]);
    return new Set<ModuleId>(list);
  }, [currentUser, isAdmin]);

  const orderedWorkspaces = useMemo(() => {
    const order =
      Array.isArray(workspaceLayout.workspaceOrder) && workspaceLayout.workspaceOrder.length === 3
        ? workspaceLayout.workspaceOrder
        : (['national', 'projects', 'field'] as WorkspaceId[]);
    return order
      .map((id) => WORKSPACES.find((w) => w.id === id))
      .filter((w): w is (typeof WORKSPACES)[number] => Boolean(w));
  }, [workspaceLayout.workspaceOrder]);

  const getOrderedModulesForWorkspace = useCallback(
    (wsId: WorkspaceId, includeHiddenForAdmin = false): NavModuleItem[] => {
      const base = NAV_MODULES.filter(
        (m) => m.workspace === wsId && permittedModulesSet.has(m.id)
      );
      const customOrder = workspaceLayout.moduleOrder?.[wsId];
      const sorted = customOrder
        ? [...base].sort((a, b) => {
            const ia = customOrder.indexOf(a.id);
            const ib = customOrder.indexOf(b.id);
            return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
          })
        : base;
      if (includeHiddenForAdmin) return sorted;
      const hidden = new Set(workspaceLayout.hiddenModules ?? []);
      return sorted.filter((m) => !hidden.has(m.id));
    },
    [permittedModulesSet, workspaceLayout.moduleOrder, workspaceLayout.hiddenModules]
  );

  const moveWorkspaceGroup = (wsId: WorkspaceId, dir: -1 | 1) => {
    if (workspaceLayout.locked) return;
    const arr = [...orderedWorkspaces.map((w) => w.id)];
    const idx = arr.indexOf(wsId);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= arr.length) return;
    [arr[idx], arr[nextIdx]] = [arr[nextIdx], arr[idx]];
    void persistWorkspaceLayout({ ...workspaceLayout, workspaceOrder: arr });
  };

  const moveModuleInWorkspace = (wsId: WorkspaceId, modId: ModuleId, dir: -1 | 1) => {
    if (workspaceLayout.locked) return;
    const mods = getOrderedModulesForWorkspace(wsId, true).map((m) => m.id);
    const idx = mods.indexOf(modId);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= mods.length) return;
    [mods[idx], mods[nextIdx]] = [mods[nextIdx], mods[idx]];
    void persistWorkspaceLayout({
      ...workspaceLayout,
      moduleOrder: { ...workspaceLayout.moduleOrder, [wsId]: mods },
    });
  };

  const toggleModuleHidden = (modId: ModuleId) => {
    if (workspaceLayout.locked || modId === 'system-health') return;
    const hidden = new Set(workspaceLayout.hiddenModules ?? []);
    if (hidden.has(modId)) hidden.delete(modId);
    else hidden.add(modId);
    void persistWorkspaceLayout({ ...workspaceLayout, hiddenModules: Array.from(hidden) });
  };

  if (authStatusLoading) {
    return (
      <SecurityShieldWrapper actorName="visitor">
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-xs font-mono text-slate-500">
          Initializing TerraNova Intelligence™ Workstation...
        </div>
      </SecurityShieldWrapper>
    );
  }

  if (!token || !currentUser) {
    return (
      <SecurityShieldWrapper actorName="visitor">
        <AuthGate
          initialLockdown={lockdown}
          needsBootstrap={needsBootstrap}
          onAuthenticated={handleAuthenticated}
        />
      </SecurityShieldWrapper>
    );
  }

  const activeModuleMeta = NAV_MODULES.find((m) => m.id === activeModule);

  return (
    <SecurityShieldWrapper actorName={currentUser.username}>
    <div className="relative min-h-screen text-slate-900 dark:text-slate-100 flex flex-col">
      {/* 5-Second Auto-Rotating Forestry & Nature Themes Backdrop (Mountains, Evergreen Forest, Water Bodies, Miombo Woodlands) */}
      <ForestryThemeBackdrop themeIndex={forestryThemeIndex} variant="app" />

      {/* Top Executive Workstation Header (Glassmorphic Dark-Green & Blue Theme — Responsive Across Phones, Tablets & Desktops) */}
      <header className="sticky top-0 z-30 h-14 px-2.5 sm:px-4 lg:px-5 safe-pt border-b border-emerald-900/15 dark:border-emerald-800/40 bg-white/92 dark:bg-slate-950/92 backdrop-blur-md flex items-center justify-between gap-2 sm:gap-4 shrink-0 no-print shadow-xs">
        <div className="flex items-center gap-2 sm:gap-4 lg:gap-6 min-w-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            className="sm:hidden p-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
          >
            {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-emerald-800 to-sky-800 flex items-center justify-center text-white shadow-xs">
              <Compass className="w-4 h-4" />
            </div>
            <div className="leading-tight">
              <div className="text-sm font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                TerraNova Intelligence™
              </div>
              <div className="text-[10px] font-medium text-emerald-800 dark:text-emerald-400 whitespace-nowrap hidden sm:block">
                Founded by Sospeter Mkombo
              </div>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-5 text-xs font-medium">
            {orderedWorkspaces.map((ws) => {
              const mods = getOrderedModulesForWorkspace(ws.id);
              if (mods.length === 0) return null;
              return (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => {
                    setActiveWorkspace(ws.id);
                    const targetMod = mods.some((m) => m.id === ws.defaultModule)
                      ? ws.defaultModule
                      : mods[0].id;
                    setActiveModule(targetMod);
                  }}
                  className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                    activeWorkspace === ws.id
                      ? 'border-emerald-700 text-emerald-800 dark:text-emerald-400 dark:border-emerald-400'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {ws.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ForestryThemeControl
            themeIndex={forestryThemeIndex}
            isAutoPlaying={forestryAutoPlay}
            onSelectIndex={setForestryThemeIndex}
            onToggleAutoPlay={toggleForestryAutoPlay}
            compact
          />

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setShowUserManagerModal(true)}
                title="User Management: invite users, manage access limits, suspend or delete accounts"
                className="flex px-2.5 py-1.5 text-xs font-semibold rounded-md border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200 items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs"
              >
                <UserCog className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                <span className="hidden sm:inline">Users</span>
                <span className="px-1.5 py-0.2 rounded bg-emerald-800 text-white font-mono text-[10px]">
                  {users.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowAppUpdateModal(true)}
                title="Check, sync, and store App Info updates in database"
                className="hidden lg:flex px-2.5 py-1.5 text-xs font-medium rounded-md border border-sky-200 dark:border-sky-800 bg-sky-50/90 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Update App Info</span>
              </button>
            </>
          )}

          {(pwaInstall.isInstallable || (pwaInstall.isIOS && !pwaInstall.isInstalled)) && (
            <button
              type="button"
              onClick={() => {
                if (pwaInstall.isInstallable) {
                  void pwaInstall.install();
                } else {
                  setShowIosInstallTip((v) => !v);
                }
              }}
              title="Install TerraNova Intelligence™ as a native standalone app on this device"
              className="flex px-2.5 py-1.5 text-xs font-semibold rounded-md border border-sky-400/70 dark:border-sky-700 bg-sky-700 hover:bg-sky-800 text-white items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs"
            >
              <MonitorDown className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Install App</span>
            </button>
          )}

          {typeof window !== 'undefined' &&
            Boolean(
              (
                window as unknown as {
                  terranovaDesktop?: { isDesktop?: boolean; openDataFolder?: () => Promise<void> };
                }
              ).terranovaDesktop?.isDesktop
            ) && (
              <button
                type="button"
                onClick={() => {
                  const bridge = (
                    window as unknown as {
                      terranovaDesktop?: { openDataFolder?: () => Promise<void> };
                    }
                  ).terranovaDesktop;
                  void bridge?.openDataFolder?.();
                }}
                title="Open your local PC GIS Data Vault folder (%LOCALAPPDATA%\\TerraNova Intelligence\\data)"
                className="flex px-2.5 py-1.5 text-xs font-semibold rounded-md border border-emerald-400/70 dark:border-emerald-700 bg-emerald-900/10 dark:bg-emerald-950/70 text-emerald-900 dark:text-emerald-200 items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Database className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                <span className="hidden lg:inline">Local PC Vault</span>
              </button>
            )}

          {canDownloadApps && (
            <button
              type="button"
              onClick={() => setShowAppDownloadsModal(true)}
              title="Install or download independent desktop (Windows, macOS) & mobile (Android, iOS) apps"
              className="flex px-2.5 py-1.5 text-xs font-semibold rounded-md border border-emerald-400/70 dark:border-emerald-700 bg-emerald-800 hover:bg-emerald-900 text-white items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-2xs"
            >
              <MonitorDown className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Download Apps</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleMusicDrawer}
            title={
              activeMusicTrack
                ? `${musicIsPlaying ? 'Playing' : 'Paused'}: ${activeMusicTrack.title} — ${activeMusicTrack.artist} (Click to open Music & YouTube Player)`
                : 'Open Boomplay & YouTube Music Player (search artists & songs independently while working)'
            }
            aria-label="Open Music and YouTube Player"
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              musicDrawerOpen || musicIsPlaying
                ? 'border-emerald-500 dark:border-emerald-600 bg-emerald-700 text-white hover:bg-emerald-800 shadow-2xs'
                : 'border-emerald-300 dark:border-emerald-800 bg-white/90 dark:bg-slate-900/90 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-800'
            }`}
          >
            <Music2 className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xl:inline max-w-[110px] truncate">
              {activeMusicTrack ? activeMusicTrack.title : 'Music'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowFirebaseModal(true)}
            title={
              firebaseUser
                ? `Firebase Cloud Sync active (${firebaseUser.email || firebaseUser.displayName || 'Google Account'})`
                : 'Sign in with Google to sync GIS workspace data to Firebase Firestore'
            }
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              firebaseUser
                ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                : 'border-sky-300 dark:border-sky-800 bg-white/90 dark:bg-slate-900/90 text-sky-900 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-slate-800'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{firebaseUser ? 'Firebase Synced' : 'Firebase Sync'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowEncryptedBackupModal(true)}
            title="Export or restore AES-256-GCM encrypted workspace backup (.tnbackup) for offline device sync"
            className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-emerald-300 dark:border-emerald-800 bg-white/90 dark:bg-slate-900/90 hover:bg-emerald-50 dark:hover:bg-slate-800 text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span className="hidden xl:inline">Encrypted Sync</span>
          </button>

          {(isAdmin || currentUser.permissions?.canChangeSettings) && (
            <button
              type="button"
              onClick={() => handleToggleOnlineMode(!onlineMode)}
              title="Toggle Online/Offline network access"
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                onlineMode
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                  : 'border-amber-200 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
              }`}
            >
              {onlineMode ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span>{onlineMode ? 'Online' : 'Offline'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label="Toggle Light or Dark Theme"
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md bg-gradient-to-r from-[#0B2B26] to-[#0B2545] text-white hover:opacity-95 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      {/* Main Left Sidebar + Viewport Body */}
      <div className="relative z-10 flex-1 flex min-h-0">
        {/* Click-outside backdrop for mobile slide-over drawer */}
        {mobileNavOpen && (
          <div
            onClick={() => setMobileNavOpen(false)}
            className="fixed inset-0 top-14 z-20 bg-slate-950/50 backdrop-blur-[1px] sm:hidden no-print"
            aria-hidden="true"
          />
        )}

        {/* Persistent Left GIS Workstation Sidebar (Adjustable & Lockable for Multi-Sector Reference) */}
        <aside
          className={`${
            mobileNavOpen ? 'fixed inset-y-14 left-0 z-30 flex shadow-2xl max-w-[82vw]' : 'hidden sm:flex'
          } w-64 sm:w-56 lg:w-64 sm:sticky sm:top-14 sm:h-[calc(100vh-3.5rem)] border-r border-emerald-900/15 dark:border-emerald-800/40 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md flex-col justify-between p-3.5 shrink-0 no-print`}
        >
          <div className="space-y-3 overflow-y-auto pr-0.5">
            {/* Multi-Sector Organization Reference & Lock Bar */}
            <div className="p-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-semibold text-slate-700 dark:text-slate-200 truncate flex items-center gap-1">
                  {workspaceLayout.locked ? (
                    <Lock className="w-3 h-3 text-emerald-600 shrink-0" />
                  ) : (
                    <Unlock className="w-3 h-3 text-amber-600 shrink-0" />
                  )}
                  <span>{workspaceLayout.referenceSector}</span>
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setCustomizingOrg((v) => !v)}
                    title="Adjust or lock workspace organization for all sectors"
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                      customizingOrg
                        ? 'bg-emerald-800 text-white'
                        : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                    }`}
                  >
                    <SlidersHorizontal className="w-2.5 h-2.5" />
                    <span>{customizingOrg ? 'Done' : 'Organize'}</span>
                  </button>
                )}
              </div>

              {customizingOrg && isAdmin && (
                <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                  <select
                    disabled={workspaceLayout.locked}
                    value={workspaceLayout.referenceSector}
                    onChange={(e) =>
                      void persistWorkspaceLayout({
                        ...workspaceLayout,
                        referenceSector: e.target.value as WorkspaceOrganizationConfig['referenceSector'],
                      })
                    }
                    className="w-full px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  >
                    <option value="All Sectors">Sector: All Sectors</option>
                    <option value="Forestry">Sector: Forestry</option>
                    <option value="Conservation">Sector: Conservation</option>
                    <option value="Agriculture">Sector: Agriculture</option>
                    <option value="Watershed">Sector: Watershed</option>
                    <option value="Government">Sector: Government</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      void persistWorkspaceLayout({
                        ...workspaceLayout,
                        locked: !workspaceLayout.locked,
                      })
                    }
                    className={`w-full py-1 px-2 rounded text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                      workspaceLayout.locked
                        ? 'bg-amber-600 hover:bg-amber-700 text-white'
                        : 'bg-emerald-800 hover:bg-emerald-900 text-white'
                    }`}
                  >
                    {workspaceLayout.locked ? (
                      <>
                        <Unlock className="w-3 h-3" />
                        <span>Unlock Organization</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3 h-3" />
                        <span>Lock for Sector Reference</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {orderedWorkspaces.map((ws, wsIdx) => {
              const mods = getOrderedModulesForWorkspace(ws.id, customizingOrg && isAdmin);
              if (mods.length === 0) return null;
              return (
                <div key={ws.id}>
                  <div className="px-2 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    <span>{ws.label}</span>
                    {customizingOrg && isAdmin && !workspaceLayout.locked && (
                      <span className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={wsIdx === 0}
                          onClick={() => moveWorkspaceGroup(ws.id, -1)}
                          className="p-0.5 hover:text-emerald-700 disabled:opacity-30 cursor-pointer"
                          title="Move section up"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={wsIdx === orderedWorkspaces.length - 1}
                          onClick={() => moveWorkspaceGroup(ws.id, 1)}
                          className="p-0.5 hover:text-emerald-700 disabled:opacity-30 cursor-pointer"
                          title="Move section down"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </span>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {mods.map((mod, mIdx) => {
                      const Icon = mod.icon;
                      const isActive = activeModule === mod.id;
                      const isHidden = (workspaceLayout.hiddenModules ?? []).includes(mod.id);
                      return (
                        <div key={mod.id} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              handleSelectModule(mod.id);
                              setMobileNavOpen(false);
                            }}
                            className={`flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                              isActive
                                ? 'bg-emerald-800 text-white shadow-xs'
                                : isHidden
                                  ? 'text-slate-400 line-through hover:bg-slate-100 dark:hover:bg-slate-800'
                                  : 'text-slate-700 dark:text-slate-300 hover:bg-emerald-50/80 dark:hover:bg-slate-800/90'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{mod.label}</span>
                          </button>

                          {customizingOrg && isAdmin && !workspaceLayout.locked && (
                            <div className="flex items-center shrink-0 text-slate-400">
                              <button
                                type="button"
                                disabled={mIdx === 0}
                                onClick={() => moveModuleInWorkspace(ws.id, mod.id, -1)}
                                className="p-0.5 hover:text-emerald-700 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={mIdx === mods.length - 1}
                                onClick={() => moveModuleInWorkspace(ws.id, mod.id, 1)}
                                className="p-0.5 hover:text-emerald-700 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                              {mod.id !== 'system-health' && (
                                <button
                                  type="button"
                                  onClick={() => toggleModuleHidden(mod.id)}
                                  title={isHidden ? 'Show module' : 'Hide module'}
                                  className="p-0.5 hover:text-emerald-700 cursor-pointer"
                                >
                                  {isHidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-3 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setShowUserManagerModal(true);
                  setMobileNavOpen(false);
                }}
                className="w-full py-1.5 px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/90 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <UserCog className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>User Management</span>
                </span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-800 text-white">
                  {users.length}
                </span>
              </button>
            )}
            {canDownloadApps && (
              <button
                type="button"
                onClick={() => {
                  setShowAppDownloadsModal(true);
                  setMobileNavOpen(false);
                }}
                className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-semibold flex items-center justify-between gap-1.5 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <MonitorDown className="w-3.5 h-3.5" />
                  <span>Desktop &amp; Mobile Apps</span>
                </span>
                <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-white/15 text-emerald-100">
                  4 OS
                </span>
              </button>
            )}

            <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight px-0.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                {currentUser.fullName}
              </div>
              <div className="text-[10px] text-emerald-800 dark:text-emerald-400 truncate">
                {isAdmin ? 'Founder Administrator' : `Limited Access · ${currentUser.role}`}
              </div>
            </div>
          </div>
        </aside>

        {/* Primary Viewport Column */}
        <div className="flex-1 flex flex-col min-w-0">

          {/* Primary Module Canvas */}
          <main className="flex-1 p-3 sm:p-5 lg:p-6 pb-20 sm:pb-6 overflow-y-auto">
            {/* Contextual Breadcrumb */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300 no-print">
              <div className="flex items-center gap-2 px-2.5 py-1 rounded-md bg-white/75 dark:bg-slate-900/75 backdrop-blur-sm border border-white/50 dark:border-slate-800 max-w-full overflow-x-auto no-scrollbar">
                <span className="font-semibold text-emerald-900 dark:text-emerald-400 whitespace-nowrap">TerraNova Intelligence™</span>
                <span>/</span>
                <span className="whitespace-nowrap">{WORKSPACES.find((w) => w.id === activeWorkspace)?.label}</span>
                <span>/</span>
                <span className="font-medium text-slate-900 dark:text-white whitespace-nowrap">
                  {activeModuleMeta?.label}
                </span>
              </div>
              {stateLoading && <span className="font-mono">Syncing local store...</span>}
            </div>

            {showIosInstallTip && pwaInstall.isIOS && !pwaInstall.isInstalled && (
              <div className="mb-3 px-3.5 py-2.5 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/60 text-xs text-sky-900 dark:text-sky-200 flex items-center justify-between gap-2 no-print">
                <span>
                  On iPhone / iPad Safari: tap the <strong>Share</strong> icon and choose <strong>&ldquo;Add to Home Screen&rdquo;</strong> to run TerraNova Intelligence™ full-screen offline.
                </span>
                <button
                  type="button"
                  onClick={() => setShowIosInstallTip(false)}
                  className="p-1 rounded hover:bg-sky-200/60 dark:hover:bg-sky-900 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Active CSV / KML / GPX / National Scope Strip */}
            <div className="mb-4 px-3.5 py-2 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md flex flex-wrap items-center justify-between gap-2 text-xs no-print">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Active Spatial Scope:</span>
                {activeDataset ? (
                  <span className="font-mono text-emerald-700 dark:text-emerald-400">
                    {activeDataset.name} ({activeDataset.format} · {activeDataset.featureCount} features across Tanzania)
                  </span>
                ) : (
                  <span className="font-mono text-slate-600 dark:text-slate-400">
                    Tanzania National Baseline ({liveDistricts.length} Districts · {liveProtectedAreas.length} Reserves)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {recomputedDatasets.length > 0 && (
                  <select
                    value={activeDatasetId ?? 'national'}
                    onChange={(e) =>
                      setActiveDatasetId(e.target.value === 'national' ? null : e.target.value)
                    }
                    className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                  >
                    <option value="national">National Baseline (All 31 Regions)</option>
                    {recomputedDatasets.map((ds) => (
                      <option key={ds.id} value={ds.id}>
                        Layer: {ds.name} ({ds.format})
                      </option>
                    ))}
                  </select>
                )}
                {activeDataset && (
                  <button
                    type="button"
                    onClick={() => setActiveDatasetId(null)}
                    className="px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    National Baseline
                  </button>
                )}
              </div>
            </div>

            {activeModule === 'national-intelligence' && (
              <NationalIntelligenceView
                summary={nationalSummary}
                districts={computedDistricts}
                regions={regionalBreakdown}
                activeDataset={activeDataset}
                onClearActiveDataset={() => setActiveDatasetId(null)}
                onlineMode={onlineMode}
                syncingClimate={syncingClimate}
                climateMessage={climateMessage}
                onSyncClimate={handleSyncClimate}
                onNavigateModule={handleSelectModule}
                onLocateDistrict={handleLocateOnMap}
              />
            )}

            {activeModule === 'gis-maps' && (
              <GisMapWorkspace
                onlineMode={onlineMode}
                token={token}
                rawDistricts={liveDistricts}
                computedDistricts={computedDistricts}
                protectedAreas={liveProtectedAreas}
                riverBasins={TANZANIA_RIVER_BASINS}
                waypoints={waypoints}
                projects={projects}
                datasets={recomputedDatasets}
                fieldOps={fieldOps}
                summary={nationalSummary}
                thresholds={thresholds}
                activeDataset={activeDataset}
                branding={branding}
                onBrandingChange={setBranding}
                mapConfig={mapConfig}
                onMapConfigChange={setMapConfig}
                focusCoord={focusCoord}
                onClearFocus={() => setFocusCoord(null)}
                canExport={Boolean(currentUser?.permissions?.canExportReports ?? true)}
                hazardFeed={hazardFeed}
                syncingHazards={syncingHazards}
                onSyncHazards={handleSyncHazards}
              />
            )}

            {activeModule === 'areas-of-interest' && (
              <AreasOfInterestView
                protectedAreas={liveProtectedAreas}
                onNavigateToMap={handleLocateOnMap}
                onlineMode={onlineMode}
                canExport={Boolean(currentUser?.permissions?.canExportReports ?? true)}
                token={token}
                aoiContributions={aoiContributions}
                onContributionsChanged={async () => {
                  await loadWorkspaceState(token);
                }}
                onOfficialLayersSynced={async () => {
                  await loadOfficialActiveLayers(token);
                }}
                currentUsername={currentUser.username}
                isAdmin={isAdmin}
              />
            )}

            {activeModule === 'change-detection' && (
              <ChangeDetectionView
                datasets={recomputedDatasets}
                districts={liveDistricts}
                computedDistricts={computedDistricts}
                protectedAreas={liveProtectedAreas}
                weights={weights}
                thresholds={thresholds}
                climateCache={climateCache}
              />
            )}

            {activeModule === 'environmental-monitoring' && (
              <EnvironmentalMonitoringView
                districts={computedDistricts}
                protectedAreas={liveProtectedAreas}
                riverBasins={TANZANIA_RIVER_BASINS}
                activeDataset={activeDataset}
                onlineMode={onlineMode}
                syncingClimate={syncingClimate}
                onSyncClimate={handleSyncClimate}
              />
            )}

            {activeModule === 'risk-assessment' && (
              <RiskAssessmentView
                weights={weights}
                thresholds={thresholds}
                districts={computedDistricts}
                activeDataset={activeDataset}
                onSaveConfig={handleSaveRiskConfig}
                onLocateDistrict={handleLocateOnMap}
              />
            )}

            {activeModule === 'ai-studio' && (
              <AiIntelligenceStudio
                token={token}
                activeDataset={activeDataset}
                datasets={recomputedDatasets}
                onSelectActiveDataset={(id) => setActiveDatasetId(id)}
                onSaveDataset={
                  isAdmin || currentUser?.permissions?.canImportData
                    ? async (ds) => {
                        const res = await authFetch('/api/datasets', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify(ds),
                        });
                        if (res.ok) {
                          const created = (await res.json()) as DatasetRecord;
                          setActiveDatasetId(created.id);
                          await loadWorkspaceState(token);
                        }
                      }
                    : undefined
                }
                summary={nationalSummary}
                computedDistricts={computedDistricts}
                rawDistricts={liveDistricts}
                protectedAreas={liveProtectedAreas}
                riverBasins={TANZANIA_RIVER_BASINS}
                regions={regionalBreakdown}
                weights={weights}
                thresholds={thresholds}
                climateCache={climateCache}
                projects={projects}
                fieldOps={fieldOps}
                waypoints={waypoints}
                branding={branding}
                onBrandingChange={setBranding}
                mapConfig={mapConfig}
                onMapConfigChange={setMapConfig}
              />
            )}

            {activeModule === 'project-assessment' && (
              <ProjectAssessmentView
                projects={projects}
                deletedProjects={deletedProjects}
                districts={liveDistricts}
                protectedAreas={liveProtectedAreas}
                weights={weights}
                thresholds={thresholds}
                climateCache={climateCache}
                onCreateProject={async (proj) => {
                  const res = await authFetch('/api/projects', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(proj),
                  });
                  if (res.ok) await loadWorkspaceState(token);
                }}
                onDeleteProject={async (id) => {
                  await authFetch(`/api/projects/${id}`, { method: 'DELETE' });
                  await loadWorkspaceState(token);
                }}
                onRestoreProject={async (id) => {
                  await authFetch(`/api/projects/${id}/restore`, { method: 'POST' });
                  await loadWorkspaceState(token);
                }}
                onRestoreAllProjects={async () => {
                  await authFetch('/api/projects/restore-all', { method: 'POST' });
                  await loadWorkspaceState(token);
                }}
                onPermanentDeleteProject={async (id) => {
                  await authFetch(`/api/projects/${id}/permanent`, { method: 'DELETE' });
                  await loadWorkspaceState(token);
                }}
                onLocate={handleLocateOnMap}
              />
            )}

            {activeModule === 'data-import' && (
              <DataImportView
                districts={liveDistricts}
                computedDistricts={computedDistricts}
                protectedAreas={liveProtectedAreas}
                riverBasins={TANZANIA_RIVER_BASINS}
                summary={nationalSummary}
                weights={weights}
                thresholds={thresholds}
                climateCache={climateCache}
                fieldOps={fieldOps}
                projects={projects}
                waypoints={waypoints}
                branding={branding}
                onBrandingChange={setBranding}
                mapConfig={mapConfig}
                onMapConfigChange={setMapConfig}
                onOpenAiStudio={() => handleSelectModule('ai-studio')}
                onSaveThresholds={async (nextT) => {
                  await handleSaveRiskConfig(weights, nextT);
                }}
                onLocate={handleLocateOnMap}
                onSaveDataset={async (ds) => {
                  const res = await authFetch('/api/datasets', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(ds),
                  });
                  if (!res.ok) return null;
                  const created = (await res.json()) as DatasetRecord;
                  setActiveDatasetId(created.id);
                  await loadWorkspaceState(token);
                  return created;
                }}
              />
            )}

            {activeModule === 'polygon-boundary' && (
              <PolygonBoundaryTool
                districts={liveDistricts}
                computedDistricts={computedDistricts}
                protectedAreas={liveProtectedAreas}
                riverBasins={TANZANIA_RIVER_BASINS}
                weights={weights}
                thresholds={thresholds}
                climateCache={climateCache}
                branding={branding}
                onBrandingChange={setBranding}
                onlineMode={onlineMode}
                token={token}
                datasets={recomputedDatasets}
                onOfficialLayersSynced={async () => {
                  await loadOfficialActiveLayers(token);
                }}
                templates={cartographicTemplates}
                onSaveTemplate={handleSaveTemplate}
                onDeleteTemplate={handleDeleteTemplate}
                onLocate={handleLocateOnMap}
                onSaveDataset={async (ds) => {
                  const res = await authFetch('/api/datasets', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(ds),
                  });
                  if (!res.ok) return null;
                  const created = (await res.json()) as DatasetRecord;
                  setActiveDatasetId(created.id);
                  await loadWorkspaceState(token);
                  return created;
                }}
              />
            )}

            {activeModule === 'dataset-manager' && (
              <DatasetManagerView
                datasets={recomputedDatasets}
                activeDatasetId={activeDatasetId}
                rawDistricts={liveDistricts}
                computedDistricts={computedDistricts}
                protectedAreas={liveProtectedAreas}
                riverBasins={TANZANIA_RIVER_BASINS}
                summary={nationalSummary}
                thresholds={thresholds}
                fieldOps={fieldOps}
                projects={projects}
                waypoints={waypoints}
                branding={branding}
                onBrandingChange={setBranding}
                mapConfig={mapConfig}
                onSelectActiveDataset={(id) => setActiveDatasetId(id)}
                onToggleVisibility={async (id, visible) => {
                  await authFetch(`/api/datasets/${id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ visibleOnMap: visible }),
                  });
                  await loadWorkspaceState(token);
                }}
                onDeleteDataset={async (id) => {
                  await authFetch(`/api/datasets/${id}`, { method: 'DELETE' });
                  if (activeDatasetId === id) setActiveDatasetId(null);
                  await loadWorkspaceState(token);
                }}
              />
            )}

            {activeModule === 'gps-validation' && (
              <GpsValidationView
                token={token}
                onlineMode={onlineMode}
                districts={liveDistricts}
                protectedAreas={liveProtectedAreas}
                waypoints={waypoints}
                weights={weights}
                thresholds={thresholds}
                climateCache={climateCache}
                onSaveWaypoint={async (wp) => {
                  const res = await authFetch('/api/waypoints', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(wp),
                  });
                  if (res.ok) await loadWorkspaceState(token);
                }}
                onSaveWaypointsBulk={async (wps) => {
                  const res = await authFetch('/api/waypoints/bulk', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ waypoints: wps }),
                  });
                  if (res.ok) await loadWorkspaceState(token);
                }}
                onCreateProject={async (proj) => {
                  const res = await authFetch('/api/projects', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(proj),
                  });
                  if (res.ok) await loadWorkspaceState(token);
                }}
                onSaveDataset={async (ds) => {
                  const res = await authFetch('/api/datasets', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(ds),
                  });
                  if (res.ok) {
                    const created = (await res.json()) as DatasetRecord;
                    setActiveDatasetId(created.id);
                    await loadWorkspaceState(token);
                  }
                }}
                onLocate={handleLocateOnMap}
              />
            )}

            {activeModule === 'field-operations' && (
              <div className="space-y-4">
                <div className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFieldOpsSubTab('missions')}
                      className={`px-3.5 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer ${
                        fieldOpsSubTab === 'missions'
                          ? 'bg-emerald-800 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Compass className="w-3.5 h-3.5" />
                      <span>Field Missions &amp; Multi-File Surveys ({fieldOps.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFieldOpsSubTab('route-planner')}
                      className={`px-3.5 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer ${
                        fieldOpsSubTab === 'route-planner'
                          ? 'bg-sky-700 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <RouteIcon className="w-3.5 h-3.5" />
                      <span>Visit Route Planner, Alarms &amp; Fuel/Time Matrix</span>
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 px-2">
                    Plan priority or random grower visits from uploaded layers with live map telemetry &amp; GPX/KML/SHP/PNG/Excel export
                  </div>
                </div>

                {fieldOpsSubTab === 'missions' ? (
                  <FieldOperationsView
                    token={token}
                    onlineMode={onlineMode}
                    operations={fieldOps}
                    districts={liveDistricts}
                    protectedAreas={liveProtectedAreas}
                    datasets={recomputedDatasets}
                    weights={weights}
                    thresholds={thresholds}
                    climateCache={climateCache}
                    onCreateOp={async (op) => {
                      await authFetch('/api/field-ops', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(op),
                      });
                      await loadWorkspaceState(token);
                    }}
                    onCreateOpsBulk={async (ops) => {
                      const res = await authFetch('/api/field-ops/bulk', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ operations: ops }),
                      });
                      if (res.ok) await loadWorkspaceState(token);
                    }}
                    onUpdateStatus={async (id, status) => {
                      await authFetch(`/api/field-ops/${id}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ status }),
                      });
                      await loadWorkspaceState(token);
                    }}
                    onCreateProject={async (proj) => {
                      const res = await authFetch('/api/projects', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(proj),
                      });
                      if (res.ok) await loadWorkspaceState(token);
                    }}
                    onSaveDataset={async (ds) => {
                      const res = await authFetch('/api/datasets', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(ds),
                      });
                      if (res.ok) {
                        const created = (await res.json()) as DatasetRecord;
                        setActiveDatasetId(created.id);
                        await loadWorkspaceState(token);
                      }
                    }}
                    onLocate={handleLocateOnMap}
                    inspections={fieldInspections}
                    inspectorName={currentUser?.fullName || currentUser?.username || 'Field GIS Officer'}
                    onCreateInspection={async (rec) => {
                      const res = await authFetch('/api/inspections', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(rec),
                      });
                      if (res.ok) await loadWorkspaceState(token);
                    }}
                    onDeleteInspection={async (id) => {
                      await authFetch(`/api/inspections/${id}`, { method: 'DELETE' });
                      await loadWorkspaceState(token);
                    }}
                  />
                ) : (
                  <VisitRoutePlanner
                    token={token}
                    onlineMode={onlineMode}
                    datasets={recomputedDatasets}
                    waypoints={waypoints}
                    operations={fieldOps}
                    districts={liveDistricts}
                    protectedAreas={liveProtectedAreas}
                    canExport={Boolean(currentUser?.permissions?.canExportReports ?? true)}
                    savedRoutes={savedRoutes}
                    onSaveRoutePlan={async (plan) => {
                      const res = await authFetch('/api/routes', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(plan),
                      });
                      if (!res.ok) return null;
                      const created = (await res.json()) as SavedRoutePlan;
                      await loadWorkspaceState(token);
                      return created;
                    }}
                    onUpdateRoutePlan={async (id, patch) => {
                      await authFetch(`/api/routes/${id}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(patch),
                      });
                      await loadWorkspaceState(token);
                    }}
                    onDeleteRoutePlan={async (id) => {
                      await authFetch(`/api/routes/${id}`, { method: 'DELETE' });
                      await loadWorkspaceState(token);
                    }}
                    onCreateCalendarEvent={async (ev) => {
                      await authFetch('/api/calendar', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(ev),
                      });
                      await loadWorkspaceState(token);
                    }}
                  />
                )}
              </div>
            )}

            {activeModule === 'waypoints' && (
              <WaypointsView
                token={token}
                onlineMode={onlineMode}
                waypoints={waypoints}
                districts={liveDistricts}
                protectedAreas={liveProtectedAreas}
                datasets={recomputedDatasets}
                weights={weights}
                thresholds={thresholds}
                climateCache={climateCache}
                onCreateWaypoint={async (wp) => {
                  await authFetch('/api/waypoints', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(wp),
                  });
                  await loadWorkspaceState(token);
                }}
                onCreateWaypointsBulk={async (wps) => {
                  const res = await authFetch('/api/waypoints/bulk', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ waypoints: wps }),
                  });
                  if (res.ok) await loadWorkspaceState(token);
                }}
                onDeleteWaypoint={async (id) => {
                  await authFetch(`/api/waypoints/${id}`, { method: 'DELETE' });
                  await loadWorkspaceState(token);
                }}
                onCreateProject={async (proj) => {
                  const res = await authFetch('/api/projects', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(proj),
                  });
                  if (res.ok) await loadWorkspaceState(token);
                }}
                onSaveDataset={async (ds) => {
                  const res = await authFetch('/api/datasets', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(ds),
                  });
                  if (res.ok) {
                    const created = (await res.json()) as DatasetRecord;
                    setActiveDatasetId(created.id);
                    await loadWorkspaceState(token);
                  }
                }}
                onLocate={handleLocateOnMap}
                onNavigateToModule={(mod) => handleSelectModule(mod)}
                inspections={fieldInspections}
                inspectorName={currentUser?.fullName || currentUser?.username || 'Field GIS Officer'}
                onCreateInspection={async (rec) => {
                  const res = await authFetch('/api/inspections', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(rec),
                  });
                  if (res.ok) await loadWorkspaceState(token);
                }}
                onDeleteInspection={async (id) => {
                  await authFetch(`/api/inspections/${id}`, { method: 'DELETE' });
                  await loadWorkspaceState(token);
                }}
              />
            )}

            {activeModule === 'spatial-lab' && (
              <SpatialLabView
                token={token}
                onlineMode={onlineMode}
                authorName={currentUser?.fullName || currentUser?.username || 'TerraNova Analyst'}
                datasets={recomputedDatasets}
                districts={liveDistricts}
                protectedAreas={liveProtectedAreas}
                riverBasins={TANZANIA_RIVER_BASINS}
                waypoints={waypoints}
                weights={weights}
                thresholds={thresholds}
                climateCache={climateCache}
                onSaveDataset={async (ds) => {
                  const res = await authFetch('/api/datasets', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(ds),
                  });
                  if (res.ok) {
                    const created = (await res.json()) as DatasetRecord;
                    setActiveDatasetId(created.id);
                    await loadWorkspaceState(token);
                  }
                }}
              />
            )}

            {activeModule === 'calendar' && (
              <CalendarView
                events={calendarEvents}
                onCreateEvent={async (ev) => {
                  await authFetch('/api/calendar', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(ev),
                  });
                  await loadWorkspaceState(token);
                }}
                onToggleDone={async (id, status) => {
                  await authFetch(`/api/calendar/${id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ status }),
                  });
                  await loadWorkspaceState(token);
                }}
                onDeleteEvent={async (id) => {
                  await authFetch(`/api/calendar/${id}`, { method: 'DELETE' });
                  await loadWorkspaceState(token);
                }}
              />
            )}

            {activeModule === 'reports-exports' && (
              <ReportsExportsView
                token={token}
                summary={nationalSummary}
                districts={computedDistricts}
                rawDistricts={liveDistricts}
                protectedAreas={liveProtectedAreas}
                riverBasins={TANZANIA_RIVER_BASINS}
                regions={regionalBreakdown}
                weights={weights}
                thresholds={thresholds}
                waypoints={waypoints}
                projects={projects}
                fieldOps={fieldOps}
                activeDataset={activeDataset}
                branding={branding}
                onBrandingChange={setBranding}
                mapConfig={mapConfig}
                onMapConfigChange={setMapConfig}
                templates={cartographicTemplates}
                onSaveTemplate={handleSaveTemplate}
                onDeleteTemplate={handleDeleteTemplate}
                certificates={complianceCertificates}
                onCertificateIssued={() => void loadWorkspaceState(token)}
              />
            )}

            {activeModule === 'system-health' && isAdmin && (
              <SystemHealthView
                token={token}
                currentUser={currentUser}
                users={users}
                userInvites={userInvites}
                teamChannels={teamChannels}
                backupSnapshots={backupSnapshots}
                appUpdates={appUpdates}
                onlineMode={onlineMode}
                connectivity={connectivity}
                health={health}
                securityLogs={securityLogs}
                onToggleOnlineMode={handleToggleOnlineMode}
                onCheckConnectivity={handleCheckConnectivity}
                onRefreshHealth={async () => {
                  const res = await authFetch('/api/system/health');
                  if (res.ok) setHealth(await res.json());
                }}
                onRefreshState={async () => {
                  await loadWorkspaceState(token);
                }}
                onSecurityLockdownTriggered={handleLockdownResponse}
                onOpenAppDownloads={() => setShowAppDownloadsModal(true)}
              />
            )}

            {/* Prestigious Founder-Branded Enterprise Footer */}
            <footer className="mt-10 pt-5 border-t border-slate-200/80 dark:border-slate-800/80 rounded-xl bg-white/80 dark:bg-slate-900/80 backdrop-blur-md px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 no-print">
              <div className="space-y-0.5">
                <div className="font-semibold text-slate-900 dark:text-white">
                  © TerraNova Intelligence™ · Founded by Sospeter Mkombo
                </div>
                <div>Environmental GIS &amp; Risk Intelligence Platform</div>
              </div>
              <div className="italic text-emerald-900 dark:text-emerald-400 font-medium">
                &ldquo;Transforming Geographic Data into Environmental Intelligence.&rdquo;
              </div>
            </footer>
          </main>
        </div>
      </div>

      {/* Quick App Info Update & Database Registry Modal */}
      {showAppUpdateModal && isAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="font-semibold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-sky-600" />
                  <span>TerraNova App Info &amp; Recent Database Updates</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Current Release: v{health?.version ?? '4.2.0'} · {appUpdates.length} update(s) stored in app database
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAppUpdateModal(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={quickSyncBusy}
                onClick={() => void handleQuickAppInfoSync()}
                className="flex-1 py-2 px-3 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${quickSyncBusy ? 'animate-spin' : ''}`} />
                <span>{quickSyncBusy ? 'Syncing & Backing Up...' : 'Sync & Store App Info Update Now'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAppUpdateModal(false);
                  handleSelectModule('system-health');
                }}
                className="py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer"
              >
                Full Update Console
              </button>
            </div>

            {quickUpdateNote && (
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200">
                {quickUpdateNote}
              </div>
            )}

            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {appUpdates.map((upd) => (
                <div key={upd.id} className="p-3 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      v{upd.version} · {upd.title}
                    </span>
                    <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400 shrink-0">
                      {upd.category}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">{upd.notes}</div>
                  <div className="font-mono text-[10px] text-slate-400">
                    {upd.appliedAt.slice(0, 16).replace('T', ' ')} · {upd.appliedBy}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {/* Founder User Management & Access Control Modal */}
      {showUserManagerModal && isAdmin && token && currentUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 no-print">
          <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-800 text-white flex items-center justify-center">
                  <UserCog className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    User Management &amp; Access Control
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Manage invite links, set allowed tabs &amp; actions, suspend or permanently delete users
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowUserManagerModal(false)}
                aria-label="Close User Management"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 sm:p-4">
              <UserManagementPanel
                token={token}
                currentUser={currentUser}
                users={users}
                invites={userInvites}
                teamChannels={teamChannels}
                onUsersChanged={async () => {
                  await loadWorkspaceState(token);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* One-Click AES-256-GCM Encrypted Workspace Backup & Cross-Device Sync Modal */}
      {showEncryptedBackupModal && token && (
        <EncryptedBackupModal
          token={token}
          onClose={() => setShowEncryptedBackupModal(false)}
          onRestored={async () => {
            await loadWorkspaceState(token);
          }}
        />
      )}

      {/* Owner-Controlled Multi-Platform Desktop & Mobile App Downloads Modal */}
      {showAppDownloadsModal && canDownloadApps && token && (
        <AppDownloadsModal
          token={token}
          isAdmin={isAdmin}
          currentUser={currentUser}
          users={users}
          onClose={() => setShowAppDownloadsModal(false)}
          onOpenUserManagement={isAdmin ? () => setShowUserManagerModal(true) : undefined}
          onSessionExpired={() => {
            setShowAppDownloadsModal(false);
            setToken(null);
            setCurrentUser(null);
          }}
        />
      )}

      {/* Firebase Authentication, Real-Time Firestore Sync & Direct Hosting Deploy Modal */}
      <FirebaseCloudSyncModal
        open={showFirebaseModal}
        onClose={() => setShowFirebaseModal(false)}
        token={token}
        isAdmin={isAdmin}
        onlineMode={onlineMode}
        riskWeights={weights}
        riskThresholds={thresholds}
        waypoints={waypoints}
        projects={projects}
        fieldOperations={fieldOps}
        aoiContributions={aoiContributions}
        onApplyCloudRiskConfig={handleSaveRiskConfig}
      />

      {/* Mobile Bottom Quick-Navigation Bar (Phones & Compact Portrait Devices) */}
      <nav
        aria-label="Quick mobile navigation"
        className="sm:hidden fixed bottom-0 inset-x-0 z-30 safe-pb border-t border-emerald-900/20 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md grid grid-cols-5 text-[10px] font-medium no-print"
      >
        {[
          { id: 'national-intelligence' as ModuleId, label: 'Home', icon: Globe2 },
          { id: 'gis-maps' as ModuleId, label: 'GIS Map', icon: MapIcon },
          { id: 'polygon-boundary' as ModuleId, label: 'QGIS Studio', icon: Hexagon },
          { id: 'areas-of-interest' as ModuleId, label: 'AOIs', icon: Trees },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                handleSelectModule(item.id);
                setMobileNavOpen(false);
              }}
              className={`py-2 flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                active
                  ? 'text-emerald-800 dark:text-emerald-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileNavOpen((v) => !v)}
          className={`py-2 flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
            mobileNavOpen
              ? 'text-emerald-800 dark:text-emerald-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          <span>Modules</span>
        </button>
      </nav>
      {!browserOnline && (
        <div className="fixed bottom-16 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg no-print">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Device Offline — Using cached PWA assets &amp; local GIS engine</span>
        </div>
      )}
    </div>
    </SecurityShieldWrapper>
  );
}
