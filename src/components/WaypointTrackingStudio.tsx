import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import JSZip from 'jszip';
import {
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileUp,
  FolderPlus,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Maximize2,
  Navigation,
  Pause,
  Play,
  Plus,
  Radio,
  Route,
  Save,
  Settings2,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ClimateObservation,
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  FieldInspectionRecord,
  ProjectAssessment,
  ProtectedAreaFeature,
  RiskThresholds,
  RiskWeights,
  Waypoint,
} from '../types/grmas.ts';
import {
  classifyBufferDistanceRisk,
  findDistrictForPoint,
  formatCoordinateAsDms,
  haversineDistanceKm,
  isInsideTanzaniaBounds,
  minDistanceToPolygonKm,
  parseUniversalCoordinatePair,
  wgs84ToUtm,
} from '../gis/spatialMath.ts';
import {
  classifyRisk,
  computeDistrictRisk,
  DEFAULT_RISK_THRESHOLDS,
  DEFAULT_RISK_WEIGHTS,
} from '../gis/riskEngine.ts';
import {
  exportAnalyzedFeaturesCsv,
  exportAnalyzedFeaturesXlsx,
  exportPointsAsShapefileZip,
  exportTrackedWaypointsGeoJson,
  exportTrackedWaypointsGpx,
  exportTrackedWaypointsKml,
  exportTrackedWaypointsKmz,
  parseAnyWaypointFile,
  triggerDownload,
  type ImportPreviewResult,
  type TrackedWaypointExportItem,
  type TrackedWaypointExportTrack,
} from '../gis/importers.ts';
import {
  GeotaggedPhotoPanel,
  type GeotaggedPhotoCommitItem,
} from './GeotaggedPhotoPanel.tsx';
import { FieldInspectionModal } from './FieldInspectionModal.tsx';

export interface WaypointTrackingStudioProps {
  token: string;
  onlineMode: boolean;
  waypoints: Waypoint[];
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  datasets?: DatasetRecord[];
  weights?: RiskWeights;
  thresholds?: RiskThresholds;
  climateCache?: Record<string, ClimateObservation>;
  onCreateWaypoint: (wp: Omit<Waypoint, 'id' | 'createdAt' | 'createdBy'>) => Promise<void>;
  onCreateWaypointsBulk: (
    wps: Array<Omit<Waypoint, 'id' | 'createdAt' | 'createdBy'>>
  ) => Promise<void>;
  onDeleteWaypoint: (id: string) => Promise<void>;
  onCreateProject: (project: Omit<ProjectAssessment, 'id' | 'createdAt'>) => Promise<void>;
  onSaveDataset?: (dataset: Omit<DatasetRecord, 'id' | 'createdAt'>) => Promise<void>;
  onLocate: (lat: number, lon: number, label: string) => void;
  onNavigateToModule?: (moduleId: 'project-assessment' | 'gis-maps' | 'dataset-manager') => void;
  inspections?: FieldInspectionRecord[];
  inspectorName?: string;
  onCreateInspection?: (rec: Omit<FieldInspectionRecord, 'id'>) => Promise<void>;
  onDeleteInspection?: (id: string) => Promise<void>;
}

const WAYPOINT_CATEGORIES: Waypoint['category'][] = [
  'Hydrology',
  'Forestry',
  'Hazard',
  'Sampling',
  'Infrastructure',
];

const LAYER_COLORS = [
  '#059669',
  '#2563eb',
  '#d97706',
  '#dc2626',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#4f46e5',
];

type BasemapKey = 'osm' | 'satellite' | 'topo' | 'esri_street' | 'positron' | 'dark';

const BASEMAPS: Record<BasemapKey, { label: string; url: string; attribution: string }> = {
  osm: {
    label: 'Street Map (Voyager · No Key)',
    url: '/api/tiles/voyager/{z}/{x}/{y}.png',
    attribution: '&copy; CARTO · OpenMap Data',
  },
  satellite: {
    label: 'Satellite Imagery (Esri · No Key)',
    url: '/api/tiles/satellite/{z}/{x}/{y}.png',
    attribution: 'Tiles &copy; Esri World Imagery',
  },
  topo: {
    label: 'Topographic Terrain (Esri · No Key)',
    url: '/api/tiles/topo/{z}/{x}/{y}.png',
    attribution: 'Tiles &copy; Esri World Topo',
  },
  esri_street: {
    label: 'World Street Atlas (Esri · No Key)',
    url: '/api/tiles/esri_street/{z}/{x}/{y}.png',
    attribution: 'Tiles &copy; Esri World Street Map',
  },
  positron: {
    label: 'Light Cartographic (CARTO · No Key)',
    url: '/api/tiles/positron/{z}/{x}/{y}.png',
    attribution: '&copy; CARTO Positron',
  },
  dark: {
    label: 'Dark GIS (CARTO · No Key)',
    url: '/api/tiles/dark/{z}/{x}/{y}.png',
    attribution: '&copy; CARTO Dark Matter',
  },
};

interface StagedWaypoint {
  id: string;
  batchId: string;
  sourceFile: string;
  sequence: number;
  name: string;
  autoName: string;
  nameIsAuto: boolean;
  category: Waypoint['category'];
  lat: number;
  lon: number;
  elevationM: number;
  districtId: string;
  districtName: string;
  regionName: string;
  nearestProtected: string;
  protectedDistKm: number | null;
  bufferBand: string;
  notes: string;
  timestamp: string;
  verified: boolean;
  rawProps: Record<string, string | number | boolean | null>;
}

interface UploadedFileBatch {
  id: string;
  fileName: string;
  layerName: string;
  format: DatasetRecord['format'];
  color: string;
  visible: boolean;
  connectAsTrack: boolean;
  defaultCategory: Waypoint['category'];
  headers: string[];
  nameField: string;
  elevationField: string;
  notesField: string;
  categoryField: string;
  warnings: string[];
  invalidCount: number;
  swapLatLon: boolean;
  expanded: boolean;
  waypoints: StagedWaypoint[];
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeCategory(
  val: unknown,
  fallback: Waypoint['category']
): Waypoint['category'] {
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (s.includes('hydro') || s.includes('water') || s.includes('river') || s.includes('gauge')) {
    return 'Hydrology';
  }
  if (s.includes('forest') || s.includes('tree') || s.includes('wood') || s.includes('park')) {
    return 'Forestry';
  }
  if (s.includes('hazard') || s.includes('flood') || s.includes('risk') || s.includes('fire') || s.includes('alert')) {
    return 'Hazard';
  }
  if (s.includes('infra') || s.includes('road') || s.includes('bridge') || s.includes('tower') || s.includes('station')) {
    return 'Infrastructure';
  }
  if (s.includes('sampl') || s.includes('plot') || s.includes('survey') || s.includes('soil')) {
    return 'Sampling';
  }
  return fallback;
}

function detectColumn(headers: string[], candidates: string[]): string {
  const lower = headers.map((h) => h.toLowerCase().trim());
  for (const c of candidates) {
    const exact = lower.findIndex((h) => h === c);
    if (exact !== -1) return headers[exact];
  }
  for (const c of candidates) {
    const partial = lower.findIndex((h) => h.includes(c));
    if (partial !== -1) return headers[partial];
  }
  return '';
}

function computeTrackDistanceKm(points: Array<{ lat: number; lon: number }>): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineDistanceKm(
      points[i - 1].lat,
      points[i - 1].lon,
      points[i].lat,
      points[i].lon
    );
  }
  return Number(total.toFixed(2));
}

function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export const WaypointTrackingStudio: React.FC<WaypointTrackingStudioProps> = ({
  token,
  onlineMode,
  waypoints,
  districts,
  protectedAreas,
  datasets = [],
  weights = DEFAULT_RISK_WEIGHTS,
  thresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache,
  onCreateWaypoint,
  onCreateWaypointsBulk,
  onDeleteWaypoint,
  onCreateProject,
  onSaveDataset,
  onLocate,
  onNavigateToModule,
  inspections = [],
  inspectorName = 'Field GIS Officer',
  onCreateInspection,
  onDeleteInspection,
}) => {
  // ---- Retained Category Selection & Manual / Click-to-Drop Entry State ----
  const [selectedCategory, setSelectedCategory] = useState<Waypoint['category']>('Sampling');
  const [showPhotoPlotter, setShowPhotoPlotter] = useState(false);
  const [showInspectionModal, setShowInspectionModal] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualNameTouched, setManualNameTouched] = useState(false);
  const [autoSuggestedName, setAutoSuggestedName] = useState('');
  const [autoNameSource, setAutoNameSource] = useState<'spatial' | 'live' | null>(null);
  const [fetchingManualName, setFetchingManualName] = useState(false);
  const [coordInputText, setCoordInputText] = useState('');
  const [manualLat, setManualLat] = useState(-6.8142);
  const [manualLon, setManualLon] = useState(39.2435);
  const [manualElev, setManualElev] = useState(120);
  const [manualNotes, setManualNotes] = useState('');
  const [quickPromptBanner, setQuickPromptBanner] = useState<string | null>(null);

  // ---- Multi-File Staged Batches ----
  const [batches, setBatches] = useState<UploadedFileBatch[]>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [parsingFiles, setParsingFiles] = useState(false);
  const [deduplicateOnImport, setDeduplicateOnImport] = useState(false);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [reverseGeoProgress, setReverseGeoProgress] = useState<{
    active: boolean;
    done: number;
    total: number;
  }>({ active: false, done: 0, total: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // ---- Live Tracking Map State ----
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const baseTileRef = useRef<L.TileLayer | null>(null);
  const layersGroupRef = useRef<L.LayerGroup | null>(null);
  const contextGroupRef = useRef<L.LayerGroup | null>(null);
  const liveGpsGroupRef = useRef<L.LayerGroup | null>(null);
  const playbackGroupRef = useRef<L.LayerGroup | null>(null);

  const [basemap, setBasemap] = useState<BasemapKey>('osm');
  const [showRegistryOnMap, setShowRegistryOnMap] = useState(true);
  const [showDistrictsOverlay, setShowDistrictsOverlay] = useState(false);
  const [showProtectedOverlay, setShowProtectedOverlay] = useState(true);
  const [clickToAddMode, setClickToAddMode] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | Waypoint['category']>('ALL');
  const [tableTab, setTableTab] = useState<'staged' | 'registry'>('staged');

  // ---- Live GPS Device Tracking State ----
  const watchIdRef = useRef<number | null>(null);
  const [isTrackingGps, setIsTrackingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [livePosition, setLivePosition] = useState<{
    lat: number;
    lon: number;
    accuracyM: number;
    altitudeM: number | null;
    speedMps: number | null;
    updatedAt: string;
  } | null>(null);
  const [liveBreadcrumb, setLiveBreadcrumb] = useState<
    Array<{ lat: number; lon: number; timestamp: string }>
  >([]);

  // ---- Track Playback Inspector ----
  const [playbackActive, setPlaybackActive] = useState(false);
  const [playbackIdx, setPlaybackIdx] = useState<number>(-1);

  // ---- Export & Save-as-Project Modal ----
  const [exportScope, setExportScope] = useState<'all' | 'staged' | 'registry'>('all');
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [projName, setProjName] = useState('');
  const [projClient, setProjClient] = useState('TerraNova Field Tracking Unit');
  const [projSector, setProjSector] = useState<ProjectAssessment['sector']>('Conservation');
  const [projBufferKm, setProjBufferKm] = useState(5);
  const [projNotes, setProjNotes] = useState('');
  const [projAlsoSaveDataset, setProjAlsoSaveDataset] = useState(true);
  const [projAlsoCommitRegistry, setProjAlsoCommitRegistry] = useState(true);
  const [savingBusy, setSavingBusy] = useState(false);

  // ---- Spatial Enrichment Helper ----
  const enrichCoordinate = useCallback(
    (lat: number, lon: number) => {
      const joined = findDistrictForPoint(lat, lon, districts);
      const districtId = joined.district?.properties.id ?? 'tz-outside';
      const districtName = joined.district?.properties.district ?? 'Outside Mapped District';
      const regionName = joined.district?.properties.region ?? 'Unassigned';

      let nearestPa: ProtectedAreaFeature | null = null;
      let minDist = Infinity;
      for (const pa of protectedAreas) {
        const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
        if (d < minDist) {
          minDist = d;
          nearestPa = pa;
        }
      }
      const protectedDistKm =
        nearestPa && Number.isFinite(minDist) ? Number(minDist.toFixed(2)) : null;
      const buf =
        protectedDistKm != null
          ? classifyBufferDistanceRisk(protectedDistKm)
          : { rangeLabel: '>10 km', tier: 'Low Risk' as const };

      const offlineName =
        nearestPa && protectedDistKm != null && protectedDistKm <= 12
          ? `${nearestPa.properties.name} (${protectedDistKm} km) · ${districtName}`
          : joined.district
            ? `${districtName}, ${regionName}`
            : `Site ${lat.toFixed(4)}, ${lon.toFixed(4)}`;

      return {
        districtId,
        districtName,
        regionName,
        nearestProtected: nearestPa
          ? `${nearestPa.properties.name} (${nearestPa.properties.featureCategory})`
          : 'None in range',
        protectedDistKm,
        bufferBand: `${buf.rangeLabel} · ${buf.tier}`,
        offlineName,
        verified: isInsideTanzaniaBounds(lat, lon),
      };
    },
    [districts, protectedAreas]
  );

  // ---- Live Reverse Geocode Helper (cached server proxy with offline spatial fallback) ----
  const reverseGeocodeCoordinate = useCallback(
    async (lat: number, lon: number): Promise<{ name: string; source: 'live' | 'spatial' }> => {
      const spatial = enrichCoordinate(lat, lon);
      if (!onlineMode || !token) {
        return { name: spatial.offlineName, source: 'spatial' };
      }
      try {
        const resp = await fetch(
          `/api/geocode/reverse?lat=${encodeURIComponent(lat.toFixed(6))}&lon=${encodeURIComponent(lon.toFixed(6))}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (resp.ok) {
          const data = (await resp.json()) as { ok?: boolean; shortName?: string };
          if (data.ok && data.shortName && data.shortName.trim()) {
            return { name: data.shortName.trim(), source: 'live' };
          }
        }
      } catch {
        // graceful offline fallback
      }
      return { name: spatial.offlineName, source: 'spatial' };
    },
    [enrichCoordinate, onlineMode, token]
  );

  // ---- Auto-fetch coordinate location name whenever manual Lat/Lon changes ----
  useEffect(() => {
    if (!Number.isFinite(manualLat) || !Number.isFinite(manualLon)) return;
    if (manualLat < -90 || manualLat > 90 || manualLon < -180 || manualLon > 180) return;

    const spatial = enrichCoordinate(manualLat, manualLon);
    setAutoSuggestedName(spatial.offlineName);
    setAutoNameSource('spatial');

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setFetchingManualName(true);
      const resolved = await reverseGeocodeCoordinate(manualLat, manualLon);
      if (!cancelled) {
        setAutoSuggestedName(resolved.name);
        setAutoNameSource(resolved.source);
        if (!manualNameTouched) {
          setManualName(resolved.name);
        }
        setFetchingManualName(false);
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [manualLat, manualLon, enrichCoordinate, reverseGeocodeCoordinate, manualNameTouched]);

  // ---- Parse Multi-File Upload ----
  const extractPointsFromPreview = useCallback(
    (
      preview: ImportPreviewResult,
      batchId: string,
      fileName: string,
      defaultCat: Waypoint['category'],
      nameField: string,
      elevationField: string,
      notesField: string,
      categoryField: string,
      swapLatLon: boolean
    ): StagedWaypoint[] => {
      const results: StagedWaypoint[] = [];
      let seq = 1;

      const pushPoint = (
        rawLat: number,
        rawLon: number,
        props: Record<string, string | number | boolean | null>,
        fallbackLabel: string
      ) => {
        const lat = swapLatLon ? rawLon : rawLat;
        const lon = swapLatLon ? rawLat : rawLon;
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
          return;
        }
        const enriched = enrichCoordinate(lat, lon);
        const explicitNameRaw = nameField ? props[nameField] : null;
        const fallbackPropName =
          props.name ?? props.site_name ?? props.waypoint ?? props.grower_name ?? props.title ?? props.id ?? null;
        const rawNameStr = String(explicitNameRaw ?? fallbackPropName ?? '').trim();
        const isGeneric =
          !rawNameStr ||
          /^(placemark|waypoint|wkt feature|site)\s*\d*$/i.test(rawNameStr);
        const autoName = `${enriched.offlineName} #${seq}`;
        const finalName = isGeneric ? autoName : rawNameStr;

        const elevVal = elevationField
          ? Number(props[elevationField])
          : Number(props.elevation_m ?? props.elevation ?? props.ele ?? props.altitude ?? 0);
        const elevationM = Number.isFinite(elevVal) ? Number(elevVal.toFixed(1)) : 0;

        const notesStr = notesField
          ? String(props[notesField] ?? '').trim()
          : String(props.description ?? props.notes ?? props.remarks ?? '').trim();

        const catVal = categoryField ? props[categoryField] : props.category ?? props.type ?? props.gpx_type;
        const category = normalizeCategory(catVal, defaultCat);
        const tsStr = String(props.recorded_time ?? props.timestamp ?? props.time ?? props.date ?? '').trim();

        results.push({
          id: `${batchId}-pt-${seq}`,
          batchId,
          sourceFile: fileName,
          sequence: seq,
          name: finalName || fallbackLabel,
          autoName,
          nameIsAuto: isGeneric,
          category,
          lat: Number(lat.toFixed(6)),
          lon: Number(lon.toFixed(6)),
          elevationM,
          districtId: enriched.districtId,
          districtName: enriched.districtName,
          regionName: enriched.regionName,
          nearestProtected: enriched.nearestProtected,
          protectedDistKm: enriched.protectedDistKm,
          bufferBand: enriched.bufferBand,
          notes: notesStr,
          timestamp: tsStr,
          verified: enriched.verified,
          rawProps: props,
        });
        seq++;
      };

      preview.validFeatures.forEach((feat, fIdx) => {
        if (feat.geometry.type === 'Point') {
          const [lon, lat] = feat.geometry.coordinates;
          pushPoint(lat, lon, feat.properties, `Point ${fIdx + 1}`);
        } else if (feat.geometry.type === 'LineString') {
          // Convert track/route vertices into sequential trackable waypoints (downsampling huge tracks gracefully to max 250 pts)
          const coords = feat.geometry.coordinates;
          const step = coords.length > 250 ? Math.ceil(coords.length / 250) : 1;
          for (let i = 0; i < coords.length; i += step) {
            const [lon, lat] = coords[i];
            const baseLabel = String(feat.properties.name ?? `Track ${fIdx + 1}`);
            pushPoint(
              lat,
              lon,
              { ...feat.properties, name: `${baseLabel} · Pt ${i + 1}` },
              `${baseLabel} Pt ${i + 1}`
            );
          }
        } else if (feat.geometry.type === 'Polygon') {
          const ring = feat.geometry.coordinates[0] ?? [];
          if (ring.length > 0) {
            let sLat = 0;
            let sLon = 0;
            for (const [lon, lat] of ring) {
              sLon += lon;
              sLat += lat;
            }
            pushPoint(
              sLat / ring.length,
              sLon / ring.length,
              feat.properties,
              `Polygon ${fIdx + 1} Centroid`
            );
          }
        }
      });

      return results;
    },
    [enrichCoordinate]
  );

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setParsingFiles(true);
    setParseErrors([]);
    const errors: string[] = [];
    const newBatches: UploadedFileBatch[] = [];

    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      try {
        const preview = await parseAnyWaypointFile(
          file,
          districts,
          protectedAreas,
          deduplicateOnImport,
          weights,
          thresholds,
          climateCache
        );
        const batchId = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const headers = preview.originalHeaders.length > 0 ? preview.originalHeaders : preview.headers;
        const nameField = detectColumn(headers, ['name', 'site_name', 'waypoint', 'grower_name', 'station', 'title', 'label', 'id']);
        const elevationField = detectColumn(headers, ['elevation_m', 'elevation', 'ele', 'altitude', 'alt', 'height']);
        const notesField = detectColumn(headers, ['notes', 'description', 'desc', 'remarks', 'comment']);
        const categoryField = detectColumn(headers, ['category', 'type', 'gpx_type', 'class', 'sector']);

        const color = LAYER_COLORS[(batches.length + newBatches.length) % LAYER_COLORS.length];
        const stagedWps = extractPointsFromPreview(
          preview,
          batchId,
          file.name,
          selectedCategory,
          nameField,
          elevationField,
          notesField,
          categoryField,
          false
        );

        if (stagedWps.length === 0) {
          errors.push(`"${file.name}": No valid coordinates could be extracted.`);
          continue;
        }

        newBatches.push({
          id: batchId,
          fileName: file.name,
          layerName: preview.suggestedName || file.name.replace(/\.[^.]+$/, ''),
          format: preview.format,
          color,
          visible: true,
          connectAsTrack: stagedWps.length >= 2,
          defaultCategory: selectedCategory,
          headers,
          nameField,
          elevationField,
          notesField,
          categoryField,
          warnings: preview.warnings,
          invalidCount: preview.invalidRows.length,
          swapLatLon: false,
          expanded: newBatches.length === 0 && batches.length === 0,
          waypoints: stagedWps,
        });
      } catch (err) {
        errors.push(`"${file.name}": ${err instanceof Error ? err.message : 'Failed to parse file.'}`);
      }
    }

    if (newBatches.length > 0) {
      setBatches((prev) => [...prev, ...newBatches]);
      setTableTab('staged');
      const totalPts = newBatches.reduce((sum, b) => sum + b.waypoints.length, 0);
      setStatusNotice(
        `Loaded ${newBatches.length} file(s) with ${totalPts} trackable waypoint(s). Auto-named missing labels from coordinates — edit any name or category inline, or click "Fetch Live Place Names".`
      );
    }
    if (errors.length > 0) {
      setParseErrors(errors);
    }
    setParsingFiles(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // ---- Re-configure an existing uploaded file batch ----
  const updateBatchConfig = (
    batchId: string,
    updater: (b: UploadedFileBatch) => UploadedFileBatch
  ) => {
    setBatches((prev) => prev.map((b) => (b.id === batchId ? updater(b) : b)));
  };

  const applyBatchFieldMapping = (
    batchId: string,
    patch: Partial<
      Pick<
        UploadedFileBatch,
        'nameField' | 'elevationField' | 'notesField' | 'categoryField' | 'defaultCategory' | 'swapLatLon'
      >
    >
  ) => {
    setBatches((prev) =>
      prev.map((batch) => {
        if (batch.id !== batchId) return batch;
        const next = { ...batch, ...patch };
        const swappedNow = patch.swapLatLon !== undefined && patch.swapLatLon !== batch.swapLatLon;
        const updatedWps = batch.waypoints.map((wp) => {
          const lat = swappedNow ? wp.lon : wp.lat;
          const lon = swappedNow ? wp.lat : wp.lon;
          const enriched = swappedNow ? enrichCoordinate(lat, lon) : null;
          const newNameRaw =
            patch.nameField !== undefined
              ? next.nameField
                ? String(wp.rawProps[next.nameField] ?? '').trim()
                : ''
              : wp.name;
          const newElev =
            patch.elevationField !== undefined
              ? next.elevationField
                ? Number(wp.rawProps[next.elevationField]) || 0
                : wp.elevationM
              : wp.elevationM;
          const newNotes =
            patch.notesField !== undefined
              ? next.notesField
                ? String(wp.rawProps[next.notesField] ?? '').trim()
                : wp.notes
              : wp.notes;
          const newCat =
            patch.categoryField !== undefined || patch.defaultCategory !== undefined
              ? normalizeCategory(
                  next.categoryField ? wp.rawProps[next.categoryField] : '',
                  next.defaultCategory
                )
              : wp.category;

          return {
            ...wp,
            lat,
            lon,
            name: newNameRaw || (enriched ? `${enriched.offlineName} #${wp.sequence}` : wp.autoName),
            autoName: enriched ? `${enriched.offlineName} #${wp.sequence}` : wp.autoName,
            elevationM: Number.isFinite(newElev) ? newElev : 0,
            notes: newNotes,
            category: newCat,
            districtId: enriched ? enriched.districtId : wp.districtId,
            districtName: enriched ? enriched.districtName : wp.districtName,
            regionName: enriched ? enriched.regionName : wp.regionName,
            nearestProtected: enriched ? enriched.nearestProtected : wp.nearestProtected,
            protectedDistKm: enriched ? enriched.protectedDistKm : wp.protectedDistKm,
            bufferBand: enriched ? enriched.bufferBand : wp.bufferBand,
            verified: enriched ? enriched.verified : wp.verified,
          };
        });
        return { ...next, waypoints: updatedWps };
      })
    );
  };

  // ---- Batch Live Reverse-Geocode Naming from Coordinates ----
  const handleAutoFetchNamesForBatches = async (targetBatchId?: string, onlyUnnamed = false) => {
    const targetBatches = targetBatchId
      ? batches.filter((b) => b.id === targetBatchId)
      : batches;
    const targets: Array<{ batchId: string; wpId: string; lat: number; lon: number; seq: number }> = [];
    targetBatches.forEach((b) => {
      b.waypoints.forEach((w) => {
        if (!onlyUnnamed || w.nameIsAuto) {
          targets.push({ batchId: b.id, wpId: w.id, lat: w.lat, lon: w.lon, seq: w.sequence });
        }
      });
    });

    if (targets.length === 0) {
      setStatusNotice('No waypoints need auto-naming in the selected batch.');
      return;
    }

    // Cap live online reverse geocoding per run to 60 points for courtesy; remaining get instant offline spatial names
    const liveCap = 60;
    setReverseGeoProgress({ active: true, done: 0, total: targets.length });
    const resolvedMap = new Map<string, string>();

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (onlineMode && i < liveCap) {
        const res = await reverseGeocodeCoordinate(t.lat, t.lon);
        resolvedMap.set(t.wpId, res.name);
        // Gentle throttle for Nominatim when cache misses
        if (i > 0 && i % 4 === 0) {
          await new Promise((r) => setTimeout(r, 220));
        }
      } else {
        const sp = enrichCoordinate(t.lat, t.lon);
        resolvedMap.set(t.wpId, `${sp.offlineName} #${t.seq}`);
      }
      setReverseGeoProgress({ active: true, done: i + 1, total: targets.length });
    }

    setBatches((prev) =>
      prev.map((b) => ({
        ...b,
        waypoints: b.waypoints.map((w) => {
          const fetched = resolvedMap.get(w.id);
          if (!fetched) return w;
          return { ...w, name: fetched, autoName: fetched, nameIsAuto: true };
        }),
      }))
    );

    setReverseGeoProgress({ active: false, done: 0, total: 0 });
    setStatusNotice(
      `Auto-fetched location names for ${targets.length} waypoint(s) from coordinates. All names remain optional & editable inline.`
    );
  };

  const updateStagedWaypoint = (
    batchId: string,
    wpId: string,
    patch: Partial<Pick<StagedWaypoint, 'name' | 'category' | 'lat' | 'lon' | 'elevationM' | 'notes'>>
  ) => {
    setBatches((prev) =>
      prev.map((b) => {
        if (b.id !== batchId) return b;
        return {
          ...b,
          waypoints: b.waypoints.map((w) => {
            if (w.id !== wpId) return w;
            const nextLat = patch.lat !== undefined ? patch.lat : w.lat;
            const nextLon = patch.lon !== undefined ? patch.lon : w.lon;
            const coordChanged = patch.lat !== undefined || patch.lon !== undefined;
            const enriched = coordChanged ? enrichCoordinate(nextLat, nextLon) : null;
            return {
              ...w,
              ...patch,
              nameIsAuto: patch.name !== undefined ? false : w.nameIsAuto,
              districtId: enriched ? enriched.districtId : w.districtId,
              districtName: enriched ? enriched.districtName : w.districtName,
              regionName: enriched ? enriched.regionName : w.regionName,
              nearestProtected: enriched ? enriched.nearestProtected : w.nearestProtected,
              protectedDistKm: enriched ? enriched.protectedDistKm : w.protectedDistKm,
              bufferBand: enriched ? enriched.bufferBand : w.bufferBand,
              verified: enriched ? enriched.verified : w.verified,
            };
          }),
        };
      })
    );
  };

  const removeStagedWaypoint = (batchId: string, wpId: string) => {
    setBatches((prev) =>
      prev
        .map((b) =>
          b.id === batchId
            ? { ...b, waypoints: b.waypoints.filter((w) => w.id !== wpId) }
            : b
        )
        .filter((b) => b.waypoints.length > 0)
    );
  };

  // ---- Computed Collections for Map, Playback & Export ----
  const allStagedWaypoints = useMemo(
    () => batches.flatMap((b) => b.waypoints),
    [batches]
  );

  const visibleStagedWaypoints = useMemo(
    () =>
      batches
        .filter((b) => b.visible)
        .flatMap((b) =>
          b.waypoints
            .filter((w) => categoryFilter === 'ALL' || w.category === categoryFilter)
            .map((w) => ({ ...w, batchColor: b.color, batchLayerName: b.layerName }))
        ),
    [batches, categoryFilter]
  );

  const filteredRegistryWaypoints = useMemo(
    () =>
      waypoints.filter((w) => categoryFilter === 'ALL' || w.category === categoryFilter),
    [waypoints, categoryFilter]
  );

  const totalStagedTrackDistanceKm = useMemo(
    () =>
      Number(
        batches
          .filter((b) => b.visible && b.connectAsTrack)
          .reduce((sum, b) => sum + computeTrackDistanceKm(b.waypoints), 0)
          .toFixed(2)
      ),
    [batches]
  );

  // Playback sequence = visible staged waypoints, or saved registry if no staged files loaded
  const playbackSequence = useMemo(() => {
    if (visibleStagedWaypoints.length > 0) {
      return visibleStagedWaypoints.map((w) => ({
        id: w.id,
        name: w.name,
        lat: w.lat,
        lon: w.lon,
        elevationM: w.elevationM,
        category: w.category,
        districtName: w.districtName,
        regionName: w.regionName,
        sourceFile: w.batchLayerName,
        nearestProtected: w.nearestProtected,
        protectedDistKm: w.protectedDistKm,
      }));
    }
    return filteredRegistryWaypoints.map((w) => ({
      id: w.id,
      name: w.name,
      lat: w.lat,
      lon: w.lon,
      elevationM: w.elevationM,
      category: w.category,
      districtName: w.districtName,
      regionName: w.regionName,
      sourceFile: 'Waypoints Registry',
      nearestProtected: '',
      protectedDistKm: null as number | null,
    }));
  }, [visibleStagedWaypoints, filteredRegistryWaypoints]);

  // ---- Track Playback Timer ----
  useEffect(() => {
    if (!playbackActive || playbackSequence.length === 0) return;
    const timer = window.setInterval(() => {
      setPlaybackIdx((prev) => {
        const next = prev + 1;
        if (next >= playbackSequence.length) {
          setPlaybackActive(false);
          return playbackSequence.length - 1;
        }
        return next;
      });
    }, 1400);
    return () => window.clearInterval(timer);
  }, [playbackActive, playbackSequence.length]);

  // ---- Live Device GPS Tracking ----
  const toggleLiveGpsTracking = () => {
    if (isTrackingGps) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      watchIdRef.current = null;
      setIsTrackingGps(false);
      return;
    }
    if (!navigator.geolocation) {
      setGpsError('Browser geolocation is unavailable on this device.');
      return;
    }
    setGpsError(null);
    setIsTrackingGps(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy, altitude, speed } = pos.coords;
        const now = new Date().toISOString();
        setLivePosition({
          lat: Number(latitude.toFixed(6)),
          lon: Number(longitude.toFixed(6)),
          accuracyM: Math.round(accuracy || 0),
          altitudeM: altitude != null ? Math.round(altitude) : null,
          speedMps: speed != null ? Number(speed.toFixed(2)) : null,
          updatedAt: now,
        });
        setLiveBreadcrumb((prev) => {
          const last = prev[prev.length - 1];
          if (last && haversineDistanceKm(last.lat, last.lon, latitude, longitude) < 0.005) {
            return prev;
          }
          return [...prev.slice(-300), { lat: latitude, lon: longitude, timestamp: now }];
        });
      },
      (err) => {
        setGpsError(err.message || 'Location permission denied or GPS unavailable.');
        setIsTrackingGps(false);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 12000 }
    );
  };

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const handleCaptureLiveGpsToForm = () => {
    if (!livePosition) return;
    setManualLat(livePosition.lat);
    setManualLon(livePosition.lon);
    if (livePosition.altitudeM != null) setManualElev(livePosition.altitudeM);
    setManualNameTouched(false);
    setCoordInputText(`${livePosition.lat}, ${livePosition.lon}`);
    setQuickPromptBanner(
      `Captured live GPS (${livePosition.lat.toFixed(5)}, ${livePosition.lon.toFixed(5)} · ±${livePosition.accuracyM}m). Auto-fetching place name — edit optionally or save directly!`
    );
  };

  // ---- Initialize Leaflet Live Tracking Map ----
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [-6.369, 34.8888],
      zoom: 6,
      zoomControl: true,
    });
    const initialTile = L.tileLayer(BASEMAPS.osm.url, {
      attribution: BASEMAPS.osm.attribution,
      maxZoom: 19,
    }).addTo(map);
    baseTileRef.current = initialTile;

    contextGroupRef.current = L.layerGroup().addTo(map);
    layersGroupRef.current = L.layerGroup().addTo(map);
    liveGpsGroupRef.current = L.layerGroup().addTo(map);
    playbackGroupRef.current = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      baseTileRef.current = null;
      layersGroupRef.current = null;
      contextGroupRef.current = null;
      liveGpsGroupRef.current = null;
      playbackGroupRef.current = null;
    };
  }, []);

  // Update Basemap
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (baseTileRef.current) {
      map.removeLayer(baseTileRef.current);
    }
    const cfg = BASEMAPS[basemap];
    baseTileRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 19,
    }).addTo(map);
    baseTileRef.current.bringToBack();
  }, [basemap]);

  // Handle Click-to-Add Waypoint on Live Map
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const container = map.getContainer();
    container.style.cursor = clickToAddMode ? 'crosshair' : '';

    const onMapClick = (e: L.LeafletMouseEvent) => {
      if (!clickToAddMode) return;
      const lat = Number(e.latlng.lat.toFixed(6));
      const lon = Number(e.latlng.lng.toFixed(6));
      setManualLat(lat);
      setManualLon(lon);
      setCoordInputText(`${lat}, ${lon}`);
      setManualNameTouched(false);
      setQuickPromptBanner(
        `Picked point from map (${lat.toFixed(5)}, ${lon.toFixed(5)}). Name auto-fetched from location — edit optionally or click "Add Waypoint" to save under ${selectedCategory}.`
      );
    };

    map.on('click', onMapClick);
    return () => {
      map.off('click', onMapClick);
      container.style.cursor = '';
    };
  }, [clickToAddMode, selectedCategory]);

  // Render Context Overlays (Districts & Protected Areas)
  useEffect(() => {
    const group = contextGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (showDistrictsOverlay) {
      districts.forEach((d) => {
        const ring = (d.geometry.coordinates[0] ?? []).map(
          ([lon, lat]) => [lat, lon] as [number, number]
        );
        if (ring.length >= 3) {
          L.polygon(ring, {
            color: '#64748b',
            weight: 1,
            fillColor: '#94a3b8',
            fillOpacity: 0.06,
            interactive: false,
          }).addTo(group);
        }
      });
    }

    if (showProtectedOverlay) {
      protectedAreas.forEach((pa) => {
        const ring = (pa.geometry.coordinates[0] ?? []).map(
          ([lon, lat]) => [lat, lon] as [number, number]
        );
        if (ring.length >= 3) {
          L.polygon(ring, {
            color: '#065f46',
            weight: 1.5,
            fillColor: '#10b981',
            fillOpacity: 0.14,
          })
            .bindTooltip(
              `${escapeHtml(pa.properties.name)} (${escapeHtml(pa.properties.featureCategory)})`,
              { sticky: true }
            )
            .addTo(group);
        }
      });
    }
  }, [districts, protectedAreas, showDistrictsOverlay, showProtectedOverlay]);

  // Render Uploaded Multi-File Batches + Saved Registry Waypoints on Live Map
  useEffect(() => {
    const group = layersGroupRef.current;
    if (!group) return;
    group.clearLayers();

    // 1. Uploaded file batches (tracks + numbered markers)
    batches
      .filter((b) => b.visible)
      .forEach((batch) => {
        const wps = batch.waypoints.filter(
          (w) => categoryFilter === 'ALL' || w.category === categoryFilter
        );
        if (batch.connectAsTrack && wps.length >= 2) {
          const latlngs = wps.map((w) => [w.lat, w.lon] as [number, number]);
          const distKm = computeTrackDistanceKm(wps);
          L.polyline(latlngs, {
            color: batch.color,
            weight: 3,
            opacity: 0.85,
            dashArray: '6, 4',
          })
            .bindPopup(
              `<div style="font-size:12px"><strong>${escapeHtml(batch.layerName)}</strong><br/>Format: ${escapeHtml(batch.format)} · ${wps.length} pts<br/>Track Length: <strong>${distKm} km</strong></div>`
            )
            .addTo(group);
        }

        wps.forEach((wp) => {
          const dms = formatCoordinateAsDms(wp.lat, wp.lon);
          const utm = wgs84ToUtm(wp.lat, wp.lon);
          const icon = L.divIcon({
            className: 'terranova-wp-pin',
            html: `<div style="width:22px;height:22px;border-radius:9999px;background:${escapeHtml(batch.color)};border:2px solid #ffffff;box-shadow:0 2px 6px rgba(15,23,42,0.4);color:#ffffff;font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center;font-family:monospace;">${wp.sequence}</div>`,
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          });

          L.marker([wp.lat, wp.lon], { icon })
            .bindPopup(
              `<div style="font-size:12px;min-width:210px">
                <div style="font-weight:700;color:#0f172a;margin-bottom:2px">${escapeHtml(wp.name)}</div>
                <div style="font-size:11px;color:#475569">${escapeHtml(wp.category)} · ${escapeHtml(batch.layerName)} (${escapeHtml(batch.format)})</div>
                <div style="margin-top:4px;font-family:monospace;font-size:11px">${wp.lat.toFixed(5)}, ${wp.lon.toFixed(5)}</div>
                <div style="font-family:monospace;font-size:10px;color:#64748b">${escapeHtml(dms.dmsPair)} · ${escapeHtml(utm.epsg)}</div>
                <div style="margin-top:4px;font-size:11px"><strong>District:</strong> ${escapeHtml(wp.districtName)}, ${escapeHtml(wp.regionName)}</div>
                <div style="font-size:11px"><strong>Protected Buffer:</strong> ${escapeHtml(wp.bufferBand)}${wp.protectedDistKm != null ? ` (${wp.protectedDistKm} km)` : ''}</div>
                ${wp.elevationM ? `<div style="font-size:11px"><strong>Elevation:</strong> ${wp.elevationM} m</div>` : ''}
                ${wp.notes ? `<div style="margin-top:3px;font-size:11px;color:#334155">${escapeHtml(wp.notes)}</div>` : ''}
              </div>`
            )
            .addTo(group);
        });
      });

    // 2. Saved Registry Waypoints
    if (showRegistryOnMap) {
      filteredRegistryWaypoints.forEach((w) => {
        L.circleMarker([w.lat, w.lon], {
          radius: 6,
          color: '#0f172a',
          weight: 1.5,
          fillColor: '#10b981',
          fillOpacity: 0.9,
        })
          .bindPopup(
            `<div style="font-size:12px;min-width:190px">
              <div style="font-weight:700">${escapeHtml(w.name)}</div>
              <div style="font-size:11px;color:#047857">${escapeHtml(w.category)} · Saved Registry</div>
              <div style="margin-top:3px;font-family:monospace;font-size:11px">${w.lat.toFixed(5)}, ${w.lon.toFixed(5)} · ${w.elevationM}m</div>
              <div style="font-size:11px">${escapeHtml(w.districtName)}, ${escapeHtml(w.regionName)}</div>
              ${w.notes ? `<div style="margin-top:2px;font-size:11px;color:#475569">${escapeHtml(w.notes)}</div>` : ''}
            </div>`
          )
          .addTo(group);
      });
    }
  }, [batches, showRegistryOnMap, filteredRegistryWaypoints, categoryFilter]);

  // Render Live GPS Marker + Breadcrumb Trail
  useEffect(() => {
    const group = liveGpsGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (liveBreadcrumb.length >= 2) {
      L.polyline(
        liveBreadcrumb.map((p) => [p.lat, p.lon] as [number, number]),
        { color: '#2563eb', weight: 3.5, opacity: 0.9 }
      ).addTo(group);
    }

    if (livePosition) {
      if (livePosition.accuracyM > 0 && livePosition.accuracyM < 5000) {
        L.circle([livePosition.lat, livePosition.lon], {
          radius: livePosition.accuracyM,
          color: '#2563eb',
          weight: 1,
          fillColor: '#3b82f6',
          fillOpacity: 0.14,
          interactive: false,
        }).addTo(group);
      }
      L.circleMarker([livePosition.lat, livePosition.lon], {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#2563eb',
        fillOpacity: 1,
      })
        .bindPopup(
          `<div style="font-size:12px"><strong>Live GPS Position</strong><br/>${livePosition.lat.toFixed(5)}, ${livePosition.lon.toFixed(5)}<br/>Accuracy: ±${livePosition.accuracyM} m</div>`
        )
        .addTo(group);
    }
  }, [livePosition, liveBreadcrumb]);

  // Render Playback Cursor Marker & Pan
  useEffect(() => {
    const group = playbackGroupRef.current;
    const map = mapInstanceRef.current;
    if (!group) return;
    group.clearLayers();
    if (playbackIdx < 0 || playbackIdx >= playbackSequence.length) return;
    const active = playbackSequence[playbackIdx];
    const marker = L.circleMarker([active.lat, active.lon], {
      radius: 11,
      color: '#f59e0b',
      weight: 3,
      fillColor: '#fef3c7',
      fillOpacity: 0.55,
    })
      .bindTooltip(`#${playbackIdx + 1}: ${escapeHtml(active.name)}`, {
        permanent: true,
        direction: 'top',
        offset: [0, -10],
      })
      .addTo(group);
    if (map) {
      map.panTo([active.lat, active.lon], { animate: true });
    }
    return () => {
      group.removeLayer(marker);
    };
  }, [playbackIdx, playbackSequence]);

  const handleFitAllBounds = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const pts: [number, number][] = [];
    visibleStagedWaypoints.forEach((w) => pts.push([w.lat, w.lon]));
    if (showRegistryOnMap) {
      filteredRegistryWaypoints.forEach((w) => pts.push([w.lat, w.lon]));
    }
    if (livePosition) pts.push([livePosition.lat, livePosition.lon]);
    if (pts.length === 0) {
      map.setView([-6.369, 34.8888], 6);
      return;
    }
    if (pts.length === 1) {
      map.setView(pts[0], 13);
      return;
    }
    map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 15 });
  }, [visibleStagedWaypoints, showRegistryOnMap, filteredRegistryWaypoints, livePosition]);

  // Auto-fit when new batches arrive
  const prevBatchCountRef = useRef(0);
  useEffect(() => {
    if (batches.length > prevBatchCountRef.current) {
      handleFitAllBounds();
    }
    prevBatchCountRef.current = batches.length;
  }, [batches.length, handleFitAllBounds]);

  // ---- Manual Single Waypoint Submit (Name is Optional; Category Retained) ----
  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(manualLat) || !Number.isFinite(manualLon)) return;
    const enriched = enrichCoordinate(manualLat, manualLon);
    const finalName =
      manualName.trim() ||
      autoSuggestedName.trim() ||
      enriched.offlineName ||
      `Waypoint (${manualLat.toFixed(4)}, ${manualLon.toFixed(4)})`;

    setSavingBusy(true);
    try {
      await onCreateWaypoint({
        name: finalName,
        category: selectedCategory,
        lat: Number(manualLat.toFixed(6)),
        lon: Number(manualLon.toFixed(6)),
        elevationM: Number.isFinite(manualElev) ? manualElev : 0,
        districtId: enriched.districtId,
        districtName: enriched.districtName,
        regionName: enriched.regionName,
        notes: manualNotes.trim(),
        verified: enriched.verified,
      });
      // Reset name & notes, RETAIN selectedCategory!
      setManualName('');
      setManualNameTouched(false);
      setManualNotes('');
      setQuickPromptBanner(null);
      setStatusNotice(
        `Saved waypoint "${finalName}" under ${selectedCategory} (${manualLat.toFixed(5)}, ${manualLon.toFixed(5)}).`
      );
      mapInstanceRef.current?.setView([manualLat, manualLon], 12);
    } finally {
      setSavingBusy(false);
    }
  };

  // ---- Commit All Staged Multi-File Waypoints to Persistent Registry ----
  const handleCommitStagedToRegistry = async () => {
    if (visibleStagedWaypoints.length === 0) return;
    setSavingBusy(true);
    try {
      const payload = visibleStagedWaypoints.map((w) => ({
        name: w.name.trim() || w.autoName,
        category: w.category,
        lat: w.lat,
        lon: w.lon,
        elevationM: w.elevationM,
        districtId: w.districtId,
        districtName: w.districtName,
        regionName: w.regionName,
        notes: [w.notes, `Source: ${w.sourceFile}`].filter(Boolean).join(' · '),
        verified: w.verified,
      }));
      await onCreateWaypointsBulk(payload);
      setStatusNotice(
        `Committed ${payload.length} waypoint(s) from ${batches.filter((b) => b.visible).length} file(s) to the persistent Field Waypoints Registry.`
      );
      setTableTab('registry');
    } finally {
      setSavingBusy(false);
    }
  };

  // ---- Build Export Items & Tracks based on selected scope ----
  const buildExportPayload = useCallback(() => {
    const items: TrackedWaypointExportItem[] = [];
    const tracks: TrackedWaypointExportTrack[] = [];

    if (exportScope === 'all' || exportScope === 'staged') {
      batches
        .filter((b) => b.visible)
        .forEach((b) => {
          const wps = b.waypoints.filter(
            (w) => categoryFilter === 'ALL' || w.category === categoryFilter
          );
          wps.forEach((w) => {
            const utm = wgs84ToUtm(w.lat, w.lon);
            const dms = formatCoordinateAsDms(w.lat, w.lon);
            items.push({
              name: w.name || w.autoName,
              category: w.category,
              lat: w.lat,
              lon: w.lon,
              elevationM: w.elevationM,
              districtName: w.districtName,
              regionName: w.regionName,
              notes: w.notes,
              sourceFile: b.layerName,
              timestamp: w.timestamp || undefined,
              sequence: w.sequence,
              utm: `${utm.epsg} E${Math.round(utm.easting)} N${Math.round(utm.northing)}`,
              dms: dms.dmsPair,
              nearestProtected: w.nearestProtected,
              protectedDistKm: w.protectedDistKm,
              bufferBand: w.bufferBand,
            });
          });
          if (b.connectAsTrack && wps.length >= 2) {
            tracks.push({
              name: b.layerName,
              color: b.color,
              points: wps.map((w) => ({
                lat: w.lat,
                lon: w.lon,
                elevationM: w.elevationM,
                timestamp: w.timestamp || undefined,
              })),
            });
          }
        });
    }

    if (exportScope === 'all' || exportScope === 'registry') {
      filteredRegistryWaypoints.forEach((w, idx) => {
        const utm = wgs84ToUtm(w.lat, w.lon);
        const dms = formatCoordinateAsDms(w.lat, w.lon);
        const en = enrichCoordinate(w.lat, w.lon);
        items.push({
          name: w.name,
          category: w.category,
          lat: w.lat,
          lon: w.lon,
          elevationM: w.elevationM,
          districtName: w.districtName,
          regionName: w.regionName,
          notes: w.notes,
          sourceFile: 'Waypoints Registry',
          timestamp: w.createdAt,
          sequence: idx + 1,
          utm: `${utm.epsg} E${Math.round(utm.easting)} N${Math.round(utm.northing)}`,
          dms: dms.dmsPair,
          nearestProtected: en.nearestProtected,
          protectedDistKm: en.protectedDistKm,
          bufferBand: en.bufferBand,
        });
      });
    }

    const baseSlug =
      batches.length === 1
        ? batches[0].layerName.toLowerCase().replace(/[^a-z0-9]+/g, '_')
        : `terranova_waypoints_${new Date().toISOString().slice(0, 10)}`;

    return { items, tracks, baseSlug };
  }, [exportScope, batches, categoryFilter, filteredRegistryWaypoints, enrichCoordinate]);

  const toDatasetFeatures = (items: TrackedWaypointExportItem[]): DatasetFeature[] =>
    items.map((w) => ({
      type: 'Feature',
      properties: {
        name: w.name,
        category: w.category,
        source_file: w.sourceFile ?? 'Waypoints',
        elevation_m: w.elevationM,
        notes: w.notes,
        timestamp: w.timestamp ?? '',
        _grmasDistrict: w.districtName,
        _grmasRegion: w.regionName,
        _grmasUtm: w.utm ?? '',
        _grmasDmsPair: w.dms ?? '',
        _grmasNearestProtected: w.nearestProtected ?? 'None',
        _grmasProtectedDistKm: w.protectedDistKm ?? null,
        _grmasBufferBand: w.bufferBand ?? '>10 km · Low Risk',
      },
      geometry: { type: 'Point', coordinates: [w.lon, w.lat] },
    }));

  const handleExport = async (
    fmt: 'gpx' | 'kml' | 'kmz' | 'geojson' | 'csv' | 'xlsx' | 'shp' | 'bundle'
  ) => {
    const { items, tracks, baseSlug } = buildExportPayload();
    if (items.length === 0) {
      setStatusNotice('No waypoints available in the selected export scope.');
      return;
    }
    const title = `TerraNova Waypoint Tracking (${items.length} pts)`;

    if (fmt === 'gpx') {
      triggerDownload(
        new Blob([exportTrackedWaypointsGpx(title, items, tracks)], {
          type: 'application/gpx+xml',
        }),
        `${baseSlug}.gpx`
      );
    } else if (fmt === 'kml') {
      triggerDownload(
        new Blob([exportTrackedWaypointsKml(title, items, tracks)], {
          type: 'application/vnd.google-earth.kml+xml',
        }),
        `${baseSlug}.kml`
      );
    } else if (fmt === 'kmz') {
      const blob = await exportTrackedWaypointsKmz(title, items, tracks);
      triggerDownload(blob, `${baseSlug}.kmz`);
    } else if (fmt === 'geojson') {
      triggerDownload(
        new Blob([exportTrackedWaypointsGeoJson(title, items, tracks)], {
          type: 'application/geo+json',
        }),
        `${baseSlug}.geojson`
      );
    } else if (fmt === 'csv') {
      const feats = toDatasetFeatures(items);
      const csv = exportAnalyzedFeaturesCsv(feats, {
        originalHeaders: ['name', 'category', 'source_file', 'elevation_m', 'notes', 'timestamp'],
      });
      triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${baseSlug}.csv`);
    } else if (fmt === 'xlsx') {
      const feats = toDatasetFeatures(items);
      const blob = await exportAnalyzedFeaturesXlsx({
        datasetName: title,
        originalHeaders: ['name', 'category', 'source_file', 'elevation_m', 'notes', 'timestamp'],
        features: feats,
      });
      triggerDownload(blob, `${baseSlug}.xlsx`);
    } else if (fmt === 'shp') {
      const blob = await exportPointsAsShapefileZip(baseSlug, items);
      triggerDownload(blob, `${baseSlug}_shapefile.zip`);
    } else if (fmt === 'bundle') {
      const zip = new JSZip();
      const feats = toDatasetFeatures(items);
      zip.file(`${baseSlug}.gpx`, exportTrackedWaypointsGpx(title, items, tracks));
      zip.file(`${baseSlug}.kml`, exportTrackedWaypointsKml(title, items, tracks));
      zip.file(`${baseSlug}.geojson`, exportTrackedWaypointsGeoJson(title, items, tracks));
      zip.file(
        `${baseSlug}.csv`,
        exportAnalyzedFeaturesCsv(feats, {
          originalHeaders: ['name', 'category', 'source_file', 'elevation_m', 'notes', 'timestamp'],
        })
      );
      const xlsxBlob = await exportAnalyzedFeaturesXlsx({
        datasetName: title,
        originalHeaders: ['name', 'category', 'source_file', 'elevation_m', 'notes', 'timestamp'],
        features: feats,
      });
      zip.file(`${baseSlug}.xlsx`, xlsxBlob);
      const shpBlob = await exportPointsAsShapefileZip(baseSlug, items);
      zip.file(`${baseSlug}_shapefile.zip`, shpBlob);
      const bundle = await zip.generateAsync({ type: 'blob' });
      triggerDownload(bundle, `${baseSlug}_complete_tracking_package.zip`);
    }
    setStatusNotice(`Exported ${items.length} waypoint(s) as ${fmt.toUpperCase()}.`);
  };

  // ---- Open Save-as-Project Modal with Auto-Calculated Spatial Summary ----
  const projectSummary = useMemo(() => {
    const pts =
      visibleStagedWaypoints.length > 0
        ? visibleStagedWaypoints.map((w) => ({
            lat: w.lat,
            lon: w.lon,
            name: w.name,
            category: w.category,
            protectedDistKm: w.protectedDistKm,
          }))
        : filteredRegistryWaypoints.map((w) => {
            const en = enrichCoordinate(w.lat, w.lon);
            return {
              lat: w.lat,
              lon: w.lon,
              name: w.name,
              category: w.category,
              protectedDistKm: en.protectedDistKm,
            };
          });

    if (pts.length === 0) return null;
    const avgLat = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
    const avgLon = pts.reduce((s, p) => s + p.lon, 0) / pts.length;
    const joined = findDistrictForPoint(avgLat, avgLon, districts);
    const comp = joined.district
      ? computeDistrictRisk(joined.district, weights, thresholds, climateCache)
      : null;

    const overlappingSet = new Set<string>();
    let highRiskPts = 0;
    pts.forEach((p) => {
      if (p.protectedDistKm != null && p.protectedDistKm <= projBufferKm) {
        highRiskPts++;
      }
      for (const pa of protectedAreas) {
        const d = minDistanceToPolygonKm(p.lat, p.lon, pa.geometry);
        if (d <= projBufferKm) {
          overlappingSet.add(pa.properties.name);
        }
      }
    });

    const overlappingParks = [...overlappingSet];
    const baseScore = comp ? comp.compositeScore : 52;
    const mod = overlappingParks.length > 0 ? 12 : 0;
    const score = Number(Math.min(100, baseScore + mod).toFixed(1));

    return {
      pointCount: pts.length,
      lat: Number(avgLat.toFixed(5)),
      lon: Number(avgLon.toFixed(5)),
      districtId: joined.district?.properties.id ?? 'tz-outside',
      districtName: joined.district?.properties.district ?? 'Outside Mapped District',
      regionName: joined.district?.properties.region ?? 'Unassigned',
      computedRiskScore: score,
      riskLevel: classifyRisk(score, thresholds),
      overlappingParks,
      highRiskPts,
    };
  }, [
    visibleStagedWaypoints,
    filteredRegistryWaypoints,
    districts,
    protectedAreas,
    projBufferKm,
    weights,
    thresholds,
    climateCache,
    enrichCoordinate,
  ]);

  const openSaveProjectModal = () => {
    if (!projectSummary) {
      setStatusNotice('Add or upload at least one waypoint before saving as a project.');
      return;
    }
    const defaultTitle =
      batches.length > 0
        ? `Field Tracking: ${batches.map((b) => b.layerName).slice(0, 2).join(' + ')}${batches.length > 2 ? ` (+${batches.length - 2} files)` : ''}`
        : `Waypoint Tracking Project — ${projectSummary.districtName}`;
    setProjName(defaultTitle);
    const catToSector: Record<Waypoint['category'], ProjectAssessment['sector']> = {
      Hydrology: 'Watershed',
      Forestry: 'Forestry',
      Hazard: 'Conservation',
      Sampling: 'Agriculture',
      Infrastructure: 'Infrastructure',
    };
    setProjSector(catToSector[selectedCategory] ?? 'Conservation');
    setProjNotes(
      `Compiled from ${batches.length > 0 ? `${batches.length} uploaded file(s)` : 'Field Waypoints Registry'} totaling ${projectSummary.pointCount} waypoint(s)${totalStagedTrackDistanceKm > 0 ? ` (${totalStagedTrackDistanceKm} km tracked route)` : ''}. ${projectSummary.highRiskPts} point(s) fall within ${projBufferKm} km of protected boundaries.`
    );
    setShowProjectModal(true);
  };

  const handleConfirmSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectSummary || !projName.trim()) return;
    setSavingBusy(true);
    try {
      await onCreateProject({
        name: projName.trim(),
        clientOrAgency: projClient.trim() || 'TerraNova Field Operations',
        sector: projSector,
        lat: projectSummary.lat,
        lon: projectSummary.lon,
        bufferKm: projBufferKm,
        districtId: projectSummary.districtId,
        districtName: projectSummary.districtName,
        regionName: projectSummary.regionName,
        computedRiskScore: projectSummary.computedRiskScore,
        riskLevel: projectSummary.riskLevel,
        protectedAreaOverlap: projectSummary.overlappingParks.length > 0,
        overlappingParks: projectSummary.overlappingParks,
        mitigationNotes: projNotes.trim(),
        status: 'Active',
      });

      // Optionally persist as a GIS Dataset Layer so every waypoint & track renders on main GIS Maps too
      if (projAlsoSaveDataset && onSaveDataset) {
        const { items, tracks } = buildExportPayload();
        const pointFeatures = toDatasetFeatures(items);
        const lineFeatures: DatasetFeature[] = tracks
          .filter((t) => t.points.length >= 2)
          .map((t) => ({
            type: 'Feature',
            properties: {
              name: `${t.name} Track`,
              category: 'Field Track',
              point_count: t.points.length,
            },
            geometry: {
              type: 'LineString',
              coordinates: t.points.map((p) => [p.lon, p.lat]),
            },
          }));
        await onSaveDataset({
          name: `${projName.trim()} (Waypoints Layer)`,
          format: batches.length === 1 ? batches[0].format : 'GeoJSON',
          category: 'Field Survey',
          featureCount: pointFeatures.length + lineFeatures.length,
          crs: 'EPSG:4326',
          source:
            batches.length > 0
              ? `Multi-file Waypoint Import (${batches.map((b) => b.fileName).join(', ')})`
              : 'Field Waypoints Registry',
          observedDate: new Date().toISOString().slice(0, 10),
          uncertaintyNote: 'Field waypoint coordinates verified in TerraNova Waypoint Tracking Studio.',
          visibleOnMap: true,
          color: batches[0]?.color ?? '#059669',
          duplicatesRemoved: 0,
          validationWarnings: [],
          features: [...pointFeatures, ...lineFeatures],
          originalHeaders: ['name', 'category', 'source_file', 'elevation_m', 'notes', 'timestamp'],
        });
      }

      // Optionally commit staged waypoints to persistent registry
      if (projAlsoCommitRegistry && visibleStagedWaypoints.length > 0) {
        await onCreateWaypointsBulk(
          visibleStagedWaypoints.map((w) => ({
            name: w.name.trim() || w.autoName,
            category: w.category,
            lat: w.lat,
            lon: w.lon,
            elevationM: w.elevationM,
            districtId: w.districtId,
            districtName: w.districtName,
            regionName: w.regionName,
            notes: [w.notes, `Project: ${projName.trim()}`, `Source: ${w.sourceFile}`]
              .filter(Boolean)
              .join(' · '),
            verified: w.verified,
          }))
        );
      }

      setShowProjectModal(false);
      setStatusNotice(
        `Saved project "${projName.trim()}" (${projectSummary.pointCount} waypoints)${projAlsoSaveDataset ? ' + GIS Map Layer' : ''}${projAlsoCommitRegistry && visibleStagedWaypoints.length > 0 ? ' + Waypoints Registry' : ''}.`
      );
    } finally {
      setSavingBusy(false);
    }
  };

  // ---- Nearest waypoint telemetry for Live GPS HUD ----
  const liveNearestWaypoint = useMemo(() => {
    if (!livePosition) return null;
    const pool = [
      ...visibleStagedWaypoints.map((w) => ({ name: w.name, lat: w.lat, lon: w.lon })),
      ...filteredRegistryWaypoints.map((w) => ({ name: w.name, lat: w.lat, lon: w.lon })),
    ];
    let best: { name: string; distKm: number; bearingDeg: number } | null = null;
    for (const p of pool) {
      const d = haversineDistanceKm(livePosition.lat, livePosition.lon, p.lat, p.lon);
      if (!best || d < best.distKm) {
        best = {
          name: p.name,
          distKm: d,
          bearingDeg: Math.round(computeBearingDeg(livePosition.lat, livePosition.lon, p.lat, p.lon)),
        };
      }
    }
    return best;
  }, [livePosition, visibleStagedWaypoints, filteredRegistryWaypoints]);

  const activePlaybackItem =
    playbackIdx >= 0 && playbackIdx < playbackSequence.length
      ? playbackSequence[playbackIdx]
      : null;

  return (
    <div className="space-y-5">
      {/* Header & Top Action Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <MapPin className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            <span>Waypoint Entry, Multi-File Import &amp; Live Tracking Studio</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Upload multiple files in any GIS/tabular format (GPX, KML, KMZ, GeoJSON, CSV, Excel, Shapefile ZIP, WKT, JSON, TXT), auto-name from coordinates, track on a live map, save as a project, or export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPhotoPlotter((v) => !v)}
            className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer border ${
              showPhotoPlotter
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white dark:bg-slate-800 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-700'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Geotag Photos (EXIF GPS)</span>
          </button>

          {onCreateInspection && onDeleteInspection && (
            <button
              type="button"
              onClick={() => setShowInspectionModal(true)}
              className="px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer border bg-white dark:bg-slate-800 border-sky-300 dark:border-sky-800 text-sky-800 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-slate-700"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Inspection Form ({inspections.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={openSaveProjectModal}
            className="px-3.5 py-2 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Save as Project</span>
          </button>

          {visibleStagedWaypoints.length > 0 && (
            <button
              type="button"
              disabled={savingBusy}
              onClick={() => void handleCommitStagedToRegistry()}
              className="px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Commit {visibleStagedWaypoints.length} to Registry</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleExport('bundle')}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>Export All Formats (.zip)</span>
          </button>
        </div>
      </div>

      {showPhotoPlotter && (
        <GeotaggedPhotoPanel
          mode="waypoint"
          districts={districts}
          protectedAreas={protectedAreas}
          datasets={datasets}
          retainedCategory={selectedCategory}
          onLocate={onLocate}
          onCommitItems={async (items: GeotaggedPhotoCommitItem[]) => {
            const payload: Array<Omit<Waypoint, 'id' | 'createdAt' | 'createdBy'>> = items.map(
              (item) => {
                const matched = findDistrictForPoint(item.lat, item.lon, districts);
                return {
                  name: item.name,
                  category: selectedCategory,
                  lat: item.lat,
                  lon: item.lon,
                  elevationM: item.altitudeM ?? 0,
                  districtId: matched.district?.properties.id ?? 'tz-outside',
                  districtName: matched.district?.properties.district ?? item.districtName,
                  regionName: matched.district?.properties.region ?? 'Unassigned',
                  notes: item.notes,
                  verified: true,
                };
              }
            );
            await onCreateWaypointsBulk(payload);
            setStatusNotice(
              `Plotted ${payload.length} geotagged field photo(s) into Waypoints under category "${selectedCategory}".`
            );
          }}
        />
      )}

      {onCreateInspection && onDeleteInspection && (
        <FieldInspectionModal
          open={showInspectionModal}
          onClose={() => setShowInspectionModal(false)}
          defaultTarget={{
            targetType: 'waypoint',
            targetId: `wp-${Date.now()}`,
            siteName: manualName.trim() || autoSuggestedName || 'Waypoint Inspection',
            districtName:
              findDistrictForPoint(manualLat, manualLon, districts).district?.properties.district ?? 'Tanzania',
            lat: manualLat,
            lon: manualLon,
          }}
          defaultInspector={inspectorName}
          inspections={inspections}
          onCreateInspection={onCreateInspection}
          onDeleteInspection={onDeleteInspection}
        />
      )}

      {/* Status & Error Notices */}
      {statusNotice && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <span>{statusNotice}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onNavigateToModule && statusNotice.startsWith('Saved project') && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateToModule('project-assessment')}
                  className="px-2 py-1 rounded bg-emerald-700 text-white text-[11px] font-medium cursor-pointer"
                >
                  Open Projects
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateToModule('gis-maps')}
                  className="px-2 py-1 rounded border border-emerald-600 text-emerald-800 dark:text-emerald-200 text-[11px] font-medium cursor-pointer"
                >
                  Open GIS Maps
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="p-0.5 hover:opacity-70 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {parseErrors.length > 0 && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 space-y-1">
          <div className="font-semibold flex items-center justify-between">
            <span>Some files had parsing issues:</span>
            <button type="button" onClick={() => setParseErrors([])} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {parseErrors.map((err, i) => (
            <div key={i}>• {err}</div>
          ))}
        </div>
      )}

      {/* Main Two-Column Workbench: Left = Multi-File Ingestion & Entry, Right = Live Tracking Map */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* LEFT COLUMN (5 cols): Multi-File Dropzone + Layer Config + Manual Entry */}
        <div className="xl:col-span-5 space-y-4">
          {/* 1. Multi-File All-Format Upload Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFiles(true);
            }}
            onDragLeave={() => setIsDraggingFiles(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFiles(false);
              if (e.dataTransfer.files?.length) {
                void handleFilesSelected(e.dataTransfer.files);
              }
            }}
            className={`p-4 rounded-xl border-2 border-dashed transition-colors ${
              isDraggingFiles
                ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  {parsingFiles ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileUp className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Upload Multiple Waypoint &amp; Track Files (All Formats)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Drop or select multiple <span className="font-mono">.gpx .kml .kmz .geojson .json .csv .tsv .xlsx .zip (SHP) .wkt .txt</span> files at once.
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={parsingFiles}
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Select Files</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".gpx,.kml,.kmz,.geojson,.json,.csv,.tsv,.txt,.xlsx,.zip,.wkt"
                onChange={(e) => {
                  if (e.target.files?.length) void handleFilesSelected(e.target.files);
                }}
                className="hidden"
              />
            </div>

            <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deduplicateOnImport}
                  onChange={(e) => setDeduplicateOnImport(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-700"
                />
                <span>Remove duplicate coordinates on import</span>
              </label>
              <div className="flex items-center gap-1.5 text-slate-500">
                <span>Default Category:</span>
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value as Waypoint['category'])}
                  className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-[11px] font-medium"
                >
                  {WAYPOINT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 2. Uploaded File Layers & Configuration List */}
          {batches.length > 0 && (
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                  <Layers className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>
                    Loaded Files ({batches.length}) · {allStagedWaypoints.length} Waypoints
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={reverseGeoProgress.active}
                    onClick={() => void handleAutoFetchNamesForBatches(undefined, false)}
                    className="px-2 py-1 rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    title="Auto-fetch place names from coordinates for all loaded files"
                  >
                    {reverseGeoProgress.active ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>
                      {reverseGeoProgress.active
                        ? `${reverseGeoProgress.done}/${reverseGeoProgress.total}`
                        : 'Fetch Live Names'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatches([])}
                    className="px-2 py-1 rounded-md text-[11px] text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {batches.map((b) => {
                  const trackKm = computeTrackDistanceKm(b.waypoints);
                  return (
                    <div
                      key={b.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="color"
                            value={b.color}
                            onChange={(e) =>
                              updateBatchConfig(b.id, (x) => ({ ...x, color: e.target.value }))
                            }
                            aria-label="Layer color"
                            className="w-5 h-5 rounded border-0 p-0 cursor-pointer bg-transparent shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {b.layerName}
                            </div>
                            <div className="text-[10px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                                {b.format}
                              </span>
                              <span>· {b.waypoints.length} pts</span>
                              {b.connectAsTrack && <span>· {trackKm} km track</span>}
                              <span>· {b.defaultCategory}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              updateBatchConfig(b.id, (x) => ({ ...x, visible: !x.visible }))
                            }
                            title={b.visible ? 'Hide on live map' : 'Show on live map'}
                            className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {b.visible ? (
                              <Eye className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateBatchConfig(b.id, (x) => ({
                                ...x,
                                connectAsTrack: !x.connectAsTrack,
                              }))
                            }
                            title="Toggle sequential tracking path"
                            className={`p-1 rounded cursor-pointer ${
                              b.connectAsTrack
                                ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                                : 'text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                            }`}
                          >
                            <Route className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateBatchConfig(b.id, (x) => ({ ...x, expanded: !x.expanded }))
                            }
                            title="Configure fields & category"
                            className={`p-1 rounded cursor-pointer ${
                              b.expanded
                                ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white'
                                : 'text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                            }`}
                          >
                            <Settings2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setBatches((prev) => prev.filter((item) => item.id !== b.id))
                            }
                            title="Remove file batch"
                            className="p-1 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {b.expanded && (
                        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-2 text-[11px]">
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              Layer / Track Name
                            </label>
                            <input
                              type="text"
                              value={b.layerName}
                              onChange={(e) =>
                                updateBatchConfig(b.id, (x) => ({
                                  ...x,
                                  layerName: e.target.value,
                                }))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              Batch Category (Retained)
                            </label>
                            <select
                              value={b.defaultCategory}
                              onChange={(e) =>
                                applyBatchFieldMapping(b.id, {
                                  defaultCategory: e.target.value as Waypoint['category'],
                                })
                              }
                              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            >
                              {WAYPOINT_CATEGORIES.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          </div>

                          {b.headers.length > 0 && (
                            <>
                              <div>
                                <label className="block text-[10px] text-slate-500 mb-0.5">
                                  Name Column
                                </label>
                                <select
                                  value={b.nameField}
                                  onChange={(e) =>
                                    applyBatchFieldMapping(b.id, { nameField: e.target.value })
                                  }
                                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                                >
                                  <option value="">Auto-Name from Coordinates</option>
                                  {b.headers.map((h) => (
                                    <option key={h} value={h}>
                                      {h}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label className="block text-[10px] text-slate-500 mb-0.5">
                                  Elevation Column
                                </label>
                                <select
                                  value={b.elevationField}
                                  onChange={(e) =>
                                    applyBatchFieldMapping(b.id, {
                                      elevationField: e.target.value,
                                    })
                                  }
                                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                                >
                                  <option value="">Default (0 m)</option>
                                  {b.headers.map((h) => (
                                    <option key={h} value={h}>
                                      {h}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </>
                          )}

                          <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                applyBatchFieldMapping(b.id, { swapLatLon: !b.swapLatLon })
                              }
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-medium cursor-pointer"
                            >
                              {b.swapLatLon ? 'Lat ↔ Lon Swapped (Undo)' : 'Swap Lat ↔ Lon'}
                            </button>
                            <button
                              type="button"
                              disabled={reverseGeoProgress.active}
                              onClick={() => void handleAutoFetchNamesForBatches(b.id, false)}
                              className="px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Sparkles className="w-3 h-3" />
                              <span>Auto-Name File from Coords</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. Smart Manual / Map-Click / GPS Waypoint Entry (Auto-Fetched Name, Optional Edit, Retained Category) */}
          <form
            onSubmit={handleManualSubmit}
            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>Quick Waypoint Entry (Auto-Named from Coordinates)</span>
              </div>
              <button
                type="button"
                onClick={() => setClickToAddMode((v) => !v)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
                  clickToAddMode
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <Crosshair className="w-3 h-3" />
                <span>{clickToAddMode ? 'Picking on Map...' : 'Pick from Map'}</span>
              </button>
            </div>

            {quickPromptBanner && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 flex items-start justify-between gap-2">
                <span>{quickPromptBanner}</span>
                <button
                  type="button"
                  onClick={() => setQuickPromptBanner(null)}
                  className="shrink-0 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* Quick Universal Coordinate Paste */}
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Paste Any Coordinate (DD, DMS, or UTM) — auto-fills Lat, Lon &amp; Location Name
              </label>
              <input
                type="text"
                value={coordInputText}
                onChange={(e) => {
                  const val = e.target.value;
                  setCoordInputText(val);
                  const parsed = parseUniversalCoordinatePair(val);
                  if (parsed) {
                    setManualLat(Number(parsed.lat.toFixed(6)));
                    setManualLon(Number(parsed.lon.toFixed(6)));
                    setManualNameTouched(false);
                  }
                }}
                placeholder={`e.g. -6.8142, 39.2435 or 6°48'51"S 39°14'36"E or 37S 526925 9246760`}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-medium mb-1">Latitude</label>
                <input
                  type="number"
                  step="0.000001"
                  value={manualLat}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) {
                      setManualLat(n);
                      setManualNameTouched(false);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Longitude</label>
                <input
                  type="number"
                  step="0.000001"
                  value={manualLon}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) {
                      setManualLon(n);
                      setManualNameTouched(false);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Elev (m)</label>
                <input
                  type="number"
                  step="0.5"
                  value={manualElev}
                  onChange={(e) => setManualElev(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            </div>

            {/* Optional Auto-Fetched Name (Editable or Optional) + Retained Category */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-7">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-medium">
                    Waypoint Name{' '}
                    <span className="text-slate-400 font-normal">(Optional · Auto-fetched)</span>
                  </label>
                  {fetchingManualName ? (
                    <span className="text-[10px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      Locating...
                    </span>
                  ) : (
                    autoNameSource && (
                      <button
                        type="button"
                        onClick={() => {
                          setManualName(autoSuggestedName);
                          setManualNameTouched(false);
                        }}
                        className="text-[10px] text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        {autoNameSource === 'live' ? 'Live place name' : 'Spatial name'} · Reset
                      </button>
                    )
                  )}
                </div>
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => {
                    setManualName(e.target.value);
                    setManualNameTouched(true);
                  }}
                  placeholder={autoSuggestedName || 'Auto-filled from coordinates (edit optionally)'}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium mb-1">
                  Category <span className="text-emerald-700 dark:text-emerald-400">(Retained)</span>
                </label>
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value as Waypoint['category'])}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium"
                >
                  {WAYPOINT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <input
                type="text"
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                placeholder="Optional field notes / observation..."
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={savingBusy}
                className="flex-1 py-2 px-3 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Waypoint ({selectedCategory})</span>
              </button>
              {livePosition && (
                <button
                  type="button"
                  onClick={handleCaptureLiveGpsToForm}
                  className="py-2 px-2.5 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
                >
                  <LocateFixed className="w-3.5 h-3.5" />
                  <span>Use GPS</span>
                </button>
              )}
            </div>
          </form>
        </div>

        {/* RIGHT COLUMN (7 cols): Live Interactive Tracking Map & Controls */}
        <div className="xl:col-span-7 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {/* Map Top Toolbar */}
          <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={toggleLiveGpsTracking}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                  isTrackingGps
                    ? 'bg-sky-600 text-white animate-pulse'
                    : 'bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{isTrackingGps ? 'Live GPS Active' : 'Start Live GPS'}</span>
              </button>

              <button
                type="button"
                onClick={handleFitAllBounds}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
                title="Zoom to fit all visible waypoints"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Fit All</span>
              </button>

              <select
                value={basemap}
                onChange={(e) => setBasemap(e.target.value as BasemapKey)}
                className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs"
              >
                {Object.entries(BASEMAPS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>

              <select
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(e.target.value as 'ALL' | Waypoint['category'])
                }
                className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs"
              >
                <option value="ALL">All Categories</option>
                {WAYPOINT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 text-[11px]">
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showRegistryOnMap}
                  onChange={(e) => setShowRegistryOnMap(e.target.checked)}
                />
                <span>Registry ({filteredRegistryWaypoints.length})</span>
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showProtectedOverlay}
                  onChange={(e) => setShowProtectedOverlay(e.target.checked)}
                />
                <span>Parks</span>
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showDistrictsOverlay}
                  onChange={(e) => setShowDistrictsOverlay(e.target.checked)}
                />
                <span>Districts</span>
              </label>
            </div>
          </div>

          {/* Live GPS Telemetry HUD */}
          {(livePosition || gpsError) && (
            <div className="px-3.5 py-2 border-b border-sky-200 dark:border-sky-900 bg-sky-50/80 dark:bg-sky-950/40 text-[11px] flex flex-wrap items-center justify-between gap-2">
              {gpsError ? (
                <span className="text-rose-700 dark:text-rose-300">{gpsError}</span>
              ) : (
                livePosition && (
                  <>
                    <div className="flex flex-wrap items-center gap-3 font-mono">
                      <span className="font-sans font-semibold text-sky-900 dark:text-sky-200 flex items-center gap-1">
                        <Navigation className="w-3.5 h-3.5" />
                        Live GPS:
                      </span>
                      <span>
                        {livePosition.lat.toFixed(5)}, {livePosition.lon.toFixed(5)}
                      </span>
                      <span>±{livePosition.accuracyM} m</span>
                      {livePosition.speedMps != null && (
                        <span>{(livePosition.speedMps * 3.6).toFixed(1)} km/h</span>
                      )}
                      {liveNearestWaypoint && (
                        <span className="font-sans text-emerald-800 dark:text-emerald-300">
                          Nearest: <strong>{liveNearestWaypoint.name}</strong> (
                          {liveNearestWaypoint.distKm.toFixed(2)} km · {liveNearestWaypoint.bearingDeg}°)
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleCaptureLiveGpsToForm}
                      className="px-2 py-1 rounded bg-sky-700 hover:bg-sky-800 text-white text-[11px] font-medium cursor-pointer"
                    >
                      Capture Point
                    </button>
                  </>
                )
              )}
            </div>
          )}

          {/* Leaflet Map Container */}
          <div className="relative flex-1 min-h-[430px] w-full">
            <div ref={mapContainerRef} className="absolute inset-0 z-0" />
            {clickToAddMode && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[400] px-3 py-1.5 rounded-full bg-emerald-900/90 text-white text-[11px] font-medium shadow-lg pointer-events-none">
                Click anywhere on the live map to auto-fill coordinates &amp; fetch location name
              </div>
            )}
          </div>

          {/* Track Playback & Live Telemetry Footer */}
          <div className="px-3.5 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Track Replay:
              </span>
              <button
                type="button"
                disabled={playbackSequence.length === 0}
                onClick={() => {
                  setPlaybackActive(false);
                  setPlaybackIdx((p) => Math.max(0, p <= 0 ? playbackSequence.length - 1 : p - 1));
                }}
                className="p-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 cursor-pointer disabled:opacity-40"
                title="Previous waypoint"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={playbackSequence.length === 0}
                onClick={() => {
                  if (playbackActive) {
                    setPlaybackActive(false);
                  } else {
                    if (playbackIdx < 0 || playbackIdx >= playbackSequence.length - 1) {
                      setPlaybackIdx(0);
                    }
                    setPlaybackActive(true);
                  }
                }}
                className="px-2.5 py-1 rounded bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                {playbackActive ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                <span>{playbackActive ? 'Pause' : 'Play Track'}</span>
              </button>
              <button
                type="button"
                disabled={playbackSequence.length === 0}
                onClick={() => {
                  setPlaybackActive(false);
                  setPlaybackIdx((p) => (p + 1) % playbackSequence.length);
                }}
                className="p-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 cursor-pointer disabled:opacity-40"
                title="Next waypoint"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              {activePlaybackItem && (
                <span className="text-[11px] text-slate-700 dark:text-slate-300 ml-1">
                  <strong>
                    #{playbackIdx + 1}/{playbackSequence.length}
                  </strong>{' '}
                  {activePlaybackItem.name} ·{' '}
                  <span className="font-mono">
                    {activePlaybackItem.lat.toFixed(4)}, {activePlaybackItem.lon.toFixed(4)}
                  </span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-[11px] text-slate-500 font-mono">
              <span>Visible: {visibleStagedWaypoints.length + (showRegistryOnMap ? filteredRegistryWaypoints.length : 0)} pts</span>
              {totalStagedTrackDistanceKm > 0 && (
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  Route: {totalStagedTrackDistanceKm} km
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Multi-Format Export Bar */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          <span className="font-semibold text-slate-900 dark:text-white">
            Export Configured Waypoints &amp; Tracks:
          </span>
          <select
            value={exportScope}
            onChange={(e) => setExportScope(e.target.value as 'all' | 'staged' | 'registry')}
            className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
          >
            <option value="all">
              All Visible ({visibleStagedWaypoints.length + filteredRegistryWaypoints.length} pts)
            </option>
            <option value="staged">
              Uploaded Files Only ({visibleStagedWaypoints.length} pts)
            </option>
            <option value="registry">
              Saved Registry Only ({filteredRegistryWaypoints.length} pts)
            </option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'gpx', label: 'GPX (.gpx)' },
              { id: 'kml', label: 'KML (.kml)' },
              { id: 'kmz', label: 'KMZ (.kmz)' },
              { id: 'geojson', label: 'GeoJSON' },
              { id: 'csv', label: 'CSV' },
              { id: 'xlsx', label: 'Excel (.xlsx)' },
              { id: 'shp', label: 'Shapefile (.zip)' },
            ] as const
          ).map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => void handleExport(btn.id)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:border-emerald-400 text-[11px] font-medium cursor-pointer"
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {/* Inline Editable Waypoints Table (Tabs: Staged Multi-File Waypoints vs Saved Registry) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setTableTab('staged')}
              className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                tableTab === 'staged'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Uploaded &amp; Configured ({visibleStagedWaypoints.length})
            </button>
            <button
              type="button"
              onClick={() => setTableTab('registry')}
              className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                tableTab === 'registry'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Saved Waypoints Registry ({filteredRegistryWaypoints.length})
            </button>
          </div>
          <div className="text-[11px] text-slate-500">
            {tableTab === 'staged'
              ? 'Names auto-fetched from coordinates are editable inline (optional). Edit Category, Lat, Lon, or Elevation directly.'
              : 'Persisted field waypoints synced across GIS Maps, Risk Analysis, and Exports.'}
          </div>
        </div>

        <div className="overflow-x-auto">
          {tableTab === 'staged' ? (
            visibleStagedWaypoints.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Upload one or more GIS/tabular files above to configure, auto-name, and track them on the live map.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/50 dark:bg-slate-950/40">
                    <th className="text-left py-2.5 px-3 font-medium"># / File</th>
                    <th className="text-left py-2.5 px-3 font-medium">Name (Optional / Editable)</th>
                    <th className="text-left py-2.5 px-3 font-medium">Category</th>
                    <th className="text-left py-2.5 px-3 font-medium">District / Protected Buffer</th>
                    <th className="text-right py-2.5 px-3 font-medium">Latitude</th>
                    <th className="text-right py-2.5 px-3 font-medium">Longitude</th>
                    <th className="text-right py-2.5 px-3 font-medium">Elev (m)</th>
                    <th className="text-right py-2.5 px-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visibleStagedWaypoints.slice(0, 200).map((w) => (
                    <tr key={w.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: w.batchColor }}
                          />
                          <span className="font-mono text-[11px] font-semibold">#{w.sequence}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate max-w-[120px]">
                          {w.batchLayerName}
                        </div>
                      </td>
                      <td className="py-2 px-3 min-w-[200px]">
                        <input
                          type="text"
                          value={w.name}
                          onChange={(e) =>
                            updateStagedWaypoint(w.batchId, w.id, { name: e.target.value })
                          }
                          placeholder={w.autoName}
                          className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium"
                        />
                        {w.nameIsAuto && (
                          <div className="text-[10px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                            Auto-fetched from coordinates · click to edit
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <select
                          value={w.category}
                          onChange={(e) =>
                            updateStagedWaypoint(w.batchId, w.id, {
                              category: e.target.value as Waypoint['category'],
                            })
                          }
                          className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          {WAYPOINT_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3 text-[11px]">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {w.districtName}, {w.regionName}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {w.bufferBand}
                          {w.protectedDistKm != null ? ` (${w.protectedDistKm} km)` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          step="0.0001"
                          value={w.lat}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) updateStagedWaypoint(w.batchId, w.id, { lat: v });
                          }}
                          className="w-24 px-1.5 py-1 text-right font-mono text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          step="0.0001"
                          value={w.lon}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) updateStagedWaypoint(w.batchId, w.id, { lon: v });
                          }}
                          className="w-24 px-1.5 py-1 text-right font-mono text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          step="1"
                          value={w.elevationM}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              updateStagedWaypoint(w.batchId, w.id, { elevationM: v });
                            }
                          }}
                          className="w-16 px-1.5 py-1 text-right font-mono text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => mapInstanceRef.current?.setView([w.lat, w.lon], 14)}
                          className="text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          Focus
                        </button>
                        <button
                          type="button"
                          onClick={() => removeStagedWaypoint(w.batchId, w.id)}
                          className="text-rose-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/50 dark:bg-slate-950/40">
                  <th className="text-left py-2.5 px-3 font-medium">Name</th>
                  <th className="text-left py-2.5 px-3 font-medium">Category</th>
                  <th className="text-left py-2.5 px-3 font-medium">District / Region</th>
                  <th className="text-right py-2.5 px-3 font-medium">Lat / Lon (WGS84)</th>
                  <th className="text-right py-2.5 px-3 font-medium">Elev (m)</th>
                  <th className="text-right py-2.5 px-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRegistryWaypoints.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-white">
                      <div>{w.name}</div>
                      {w.notes && (
                        <div className="text-[11px] text-slate-400 font-normal">{w.notes}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{w.category}</td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                      {w.districtName}, {w.regionName}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {w.lat.toFixed(5)}, {w.lon.toFixed(5)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {w.elevationM}
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => mapInstanceRef.current?.setView([w.lat, w.lon], 14)}
                        className="text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        Track
                      </button>
                      <button
                        type="button"
                        onClick={() => onLocate(w.lat, w.lon, w.name)}
                        className="text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        GIS Map
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteWaypoint(w.id)}
                        className="text-rose-600 hover:underline cursor-pointer"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Save as Project Modal */}
      {showProjectModal && projectSummary && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmSaveProject}
            className="w-full max-w-lg rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Save Tracked Waypoints as Project
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div className="p-3 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 grid grid-cols-2 gap-2">
                <div>
                  <div className="text-[10px] text-slate-500">Auto-Computed Centroid</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-white">
                    {projectSummary.lat}, {projectSummary.lon}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Matched District &amp; Risk</div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {projectSummary.districtName} · {projectSummary.computedRiskScore} (
                    {projectSummary.riskLevel})
                  </div>
                </div>
                <div className="col-span-2 text-[11px] text-emerald-900 dark:text-emerald-200">
                  {projectSummary.pointCount} waypoint(s)
                  {totalStagedTrackDistanceKm > 0 ? ` · ${totalStagedTrackDistanceKm} km route` : ''}
                  {projectSummary.overlappingParks.length > 0
                    ? ` · Overlaps ${projectSummary.overlappingParks.join(', ')}`
                    : ' · No protected reserve overlap within buffer'}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium mb-1">Project Name</label>
                <input
                  type="text"
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium mb-1">Client / Agency</label>
                  <input
                    type="text"
                    value={projClient}
                    onChange={(e) => setProjClient(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1">Sector</label>
                  <select
                    value={projSector}
                    onChange={(e) =>
                      setProjSector(e.target.value as ProjectAssessment['sector'])
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="Watershed">Watershed</option>
                    <option value="Forestry">Forestry</option>
                    <option value="Agriculture">Agriculture</option>
                    <option value="Infrastructure">Infrastructure</option>
                    <option value="Conservation">Conservation</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium mb-1">
                  Environmental Screening Buffer (km)
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={projBufferKm}
                  onChange={(e) => setProjBufferKm(Number(e.target.value) || 5)}
                  className="w-28 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium mb-1">
                  Tracking Summary &amp; Mitigation Notes
                </label>
                <textarea
                  rows={3}
                  value={projNotes}
                  onChange={(e) => setProjNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="space-y-1.5 pt-1">
                {onSaveDataset && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={projAlsoSaveDataset}
                      onChange={(e) => setProjAlsoSaveDataset(e.target.checked)}
                    />
                    <span>Also save waypoints &amp; tracks as a GIS Map Layer (visible in GIS Maps)</span>
                  </label>
                )}
                {visibleStagedWaypoints.length > 0 && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={projAlsoCommitRegistry}
                      onChange={(e) => setProjAlsoCommitRegistry(e.target.checked)}
                    />
                    <span>
                      Also commit all {visibleStagedWaypoints.length} staged waypoints to Field Waypoints Registry
                    </span>
                  </label>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/70 dark:bg-slate-950/50">
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBusy}
                className="px-4 py-2 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Compass className="w-3.5 h-3.5" />
                )}
                <span>Save Project Now</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
