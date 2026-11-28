import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  Crosshair,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  Mountain,
  RefreshCw,
  RotateCcw,
  Ruler,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ClimateObservation,
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  ElevationProfileResult,
  ProtectedAreaFeature,
  RiskThresholds,
  RiskWeights,
  RiverBasinFeature,
  Waypoint,
} from '../types/grmas.ts';
import {
  classifyBufferDistanceRisk,
  computePolygonAreaKm2,
  computePolygonCentroid,
  convertFeaturesToTanzaniaCrs,
  createPolygonOutsetBufferRing,
  findDistrictForPoint,
  formatCoordinateAsDms,
  formatTanzaniaCoordinateReadout,
  haversineDistanceKm,
  minDistanceToPolygonKm,
  wgs84ToArc1960Utm,
  wgs84ToUtm,
  type TanzaniaTargetCrs,
} from '../gis/spatialMath.ts';
import { DEFAULT_RISK_THRESHOLDS, DEFAULT_RISK_WEIGHTS } from '../gis/riskEngine.ts';
import { parseMultipleLocalLayerFiles, triggerDownload } from '../gis/importers.ts';

interface Terrain3DExplorerProps {
  token: string;
  onlineMode: boolean;
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins?: RiverBasinFeature[];
  datasets: DatasetRecord[];
  waypoints: Waypoint[];
  weights?: RiskWeights;
  thresholds?: RiskThresholds;
  climateCache?: Record<string, ClimateObservation>;
  onSaveDataset?: (dataset: DatasetRecord) => Promise<void> | void;
}

type TerrainColorMode = 'hypsometric' | 'slope' | 'aspect' | 'contours' | 'risk' | 'wireframe';
type InteractionToolMode = 'inspect' | 'transect';

interface ExtentOption {
  id: string;
  label: string;
  group: string;
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number };
}

interface Uploaded3DLayerMeta {
  dataset: DatasetRecord;
  sourceFormat: string;
  detectedCrs: string;
  crsConverted: boolean;
  supportingFiles: string[];
  role: 'target' | 'elevation' | 'boundary' | 'corridor' | 'reference';
  hasElevationAttr: boolean;
  savedToDb: boolean;
}

interface TerrainProbeInfo {
  lat: number;
  lon: number;
  elevationM: number;
  slopeDeg: number;
  aspectDeg: number;
  aspectCardinal: string;
  district: string;
  region: string;
  nearestReserve: string;
  reserveDistKm: number | null;
  bufferTier: string;
  dmsPair: string;
  tzWgsUtm: string;
  tzArcUtm: string;
  pinLabel?: string;
}

interface TransectSample {
  distKm: number;
  elevationM: number;
  lat: number;
  lon: number;
  losHeightM: number;
  obstructed: boolean;
}

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '')
      : String(gl.getParameter(gl.RENDERER) ?? '');
    const isSw = /SwiftShader|llvmpipe|Software|ANGLE.*SwiftShader/i.test(renderer);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return isSw;
  } catch {
    return true;
  }
}

function computeBoundsFromRings(rings: number[][][]): { minLat: number; maxLat: number; minLon: number; maxLon: number } {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const ring of rings) {
    for (const [lon, lat] of ring) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }
  }
  const padLat = Math.max(0.14, (maxLat - minLat) * 0.25);
  const padLon = Math.max(0.14, (maxLon - minLon) * 0.25);
  return {
    minLat: minLat - padLat,
    maxLat: maxLat + padLat,
    minLon: minLon - padLon,
    maxLon: maxLon + padLon,
  };
}

function computeDatasetBounds(ds: DatasetRecord): { minLat: number; maxLat: number; minLon: number; maxLon: number } | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  ds.features.forEach((f) => {
    if (f.geometry.type === 'Point') {
      const [lon, lat] = f.geometry.coordinates;
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
      }
    } else if (f.geometry.type === 'LineString') {
      f.geometry.coordinates.forEach(([lon, lat]) => {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
      });
    } else if (f.geometry.type === 'Polygon') {
      f.geometry.coordinates[0]?.forEach(([lon, lat]) => {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
      });
    }
  });
  if (!Number.isFinite(minLat)) return null;
  const padLat = Math.max(0.12, (maxLat - minLat) * 0.28);
  const padLon = Math.max(0.12, (maxLon - minLon) * 0.28);
  return {
    minLat: minLat - padLat,
    maxLat: maxLat + padLat,
    minLon: minLon - padLon,
    maxLon: maxLon + padLon,
  };
}

function extractFeatureElevation(f: DatasetFeature): number | null {
  const keys = ['elevation_m', 'elevation', 'elev', 'elev_m', 'altitude', 'alt', 'height', 'contour', 'z', 'dem'];
  for (const k of keys) {
    const raw = f.properties[k] ?? f.properties[k.toUpperCase()];
    if (raw != null && raw !== '') {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= -100 && n <= 6500) return n;
    }
  }
  return null;
}

function hypsometricColor(elevM: number, minE: number, maxE: number, target: THREE.Color) {
  const t = Math.max(0, Math.min(1, (elevM - minE) / Math.max(40, maxE - minE)));
  if (elevM <= 15) {
    target.setRGB(0.08, 0.36, 0.52);
  } else if (t < 0.25) {
    const u = t / 0.25;
    target.setRGB(0.11 + u * 0.12, 0.44 + u * 0.14, 0.24 + u * 0.04);
  } else if (t < 0.55) {
    const u = (t - 0.25) / 0.3;
    target.setRGB(0.23 + u * 0.34, 0.58 - u * 0.04, 0.28 - u * 0.06);
  } else if (t < 0.82) {
    const u = (t - 0.55) / 0.27;
    target.setRGB(0.57 + u * 0.15, 0.54 - u * 0.18, 0.22 - u * 0.04);
  } else {
    const u = (t - 0.82) / 0.18;
    target.setRGB(0.72 + u * 0.24, 0.36 + u * 0.58, 0.18 + u * 0.76);
  }
}

function aspectToCardinal(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
}

export const Terrain3DExplorer: React.FC<Terrain3DExplorerProps> = ({
  token,
  onlineMode,
  districts,
  protectedAreas,
  riverBasins = [],
  datasets,
  waypoints,
  weights = DEFAULT_RISK_WEIGHTS,
  thresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache,
  onSaveDataset,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const terrainGroupRef = useRef<THREE.Group | null>(null);
  const terrainMeshRef = useRef<THREE.Mesh | null>(null);
  const pinInstancedRef = useRef<THREE.InstancedMesh | null>(null);
  const pinMetadataRef = useRef<Array<{ lat: number; lon: number; label: string }>>([]);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const renderTriggerRef = useRef<() => void>(() => {});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  // Multi-format 3D uploads & layer stack visibility
  const [uploadedLayers, setUploadedLayers] = useState<Uploaded3DLayerMeta[]>([]);
  const [pendingSidecars, setPendingSidecars] = useState<File[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [ingestionNotice, setIngestionNotice] = useState<string | null>(null);
  const [ingestionError, setIngestionError] = useState<string | null>(null);

  // Layer visibility switches (Strict removal guarantee: disabled/deleted never appear in scene or metrics)
  const [showReservesLayer, setShowReservesLayer] = useState(true);
  const [showBufferRingsLayer, setShowBufferRingsLayer] = useState(true);
  const [showDistrictsLayer, setShowDistrictsLayer] = useState(true);
  const [showRiversLayer, setShowRiversLayer] = useState(true);
  const [showWaypointsLayer, setShowWaypointsLayer] = useState(true);
  const [hiddenDatasetIds, setHiddenDatasetIds] = useState<Record<string, boolean>>({});
  const [fuseUploadedElevation, setFuseUploadedElevation] = useState(true);

  // Tanzania CRS target format
  const [targetCrs, setTargetCrs] = useState<TanzaniaTargetCrs>('TZ_WGS84_UTM');

  // Interactive 3D Analysis & Raycast State
  const [toolMode, setToolMode] = useState<InteractionToolMode>('inspect');
  const [terrainProbe, setTerrainProbe] = useState<TerrainProbeInfo | null>(null);
  const [transectPoints, setTransectPoints] = useState<Array<{ lat: number; lon: number; elevationM: number }>>([]);

  // Combined active visible datasets (Workspace + Local 3D Uploads; hidden/removed strictly excluded)
  const workspaceActiveDatasets = useMemo(
    () => datasets.filter((d) => d.visibleOnMap !== false && !hiddenDatasetIds[d.id]),
    [datasets, hiddenDatasetIds]
  );

  const localVisibleDatasets = useMemo(
    () => uploadedLayers.map((u) => u.dataset).filter((d) => d.visibleOnMap !== false && !hiddenDatasetIds[d.id]),
    [uploadedLayers, hiddenDatasetIds]
  );

  const allVisibleDatasets = useMemo(() => {
    const existingIds = new Set(workspaceActiveDatasets.map((d) => d.id));
    return [...localVisibleDatasets.filter((d) => !existingIds.has(d.id)), ...workspaceActiveDatasets];
  }, [localVisibleDatasets, workspaceActiveDatasets]);

  const extentOptions = useMemo<ExtentOption[]>(() => {
    const opts: ExtentOption[] = [
      {
        id: 'national-tz',
        label: 'Tanzania National Relief (Full Country)',
        group: 'Overview',
        bounds: { minLat: -11.75, maxLat: -0.95, minLon: 29.35, maxLon: 40.45 },
      },
    ];
    allVisibleDatasets.forEach((ds) => {
      const bounds = computeDatasetBounds(ds);
      if (bounds) {
        opts.push({
          id: `ds-${ds.id}`,
          label: `${ds.name} (${ds.format} · ${ds.featureCount})`,
          group: 'Active & Uploaded Layers',
          bounds,
        });
      }
    });
    if (showReservesLayer) {
      protectedAreas.slice(0, 24).forEach((pa) => {
        opts.push({
          id: `pa-${pa.properties.id}`,
          label: `${pa.properties.name} (${pa.properties.featureCategory})`,
          group: 'Protected Reserves',
          bounds: computeBoundsFromRings(pa.geometry.coordinates),
        });
      });
    }
    if (showDistrictsLayer) {
      districts.slice(0, 30).forEach((d) => {
        opts.push({
          id: `dist-${d.properties.id}`,
          label: `${d.properties.district} — ${d.properties.region}`,
          group: 'Districts',
          bounds: computeBoundsFromRings(d.geometry.coordinates),
        });
      });
    }
    return opts;
  }, [districts, protectedAreas, allVisibleDatasets, showReservesLayer, showDistrictsLayer]);

  const [selectedExtentId, setSelectedExtentId] = useState<string>('national-tz');
  const [exaggeration, setExaggeration] = useState<number>(3.0);
  const [colorMode, setColorMode] = useState<TerrainColorMode>('hypsometric');
  const [sunAngleDeg, setSunAngleDeg] = useState<number>(48);
  const [contourIntervalM, setContourIntervalM] = useState<number>(100);
  const [loadingDem, setLoadingDem] = useState<boolean>(false);
  const [demGrid, setDemGrid] = useState<{
    rows: number;
    cols: number;
    elevations: number[];
    source: 'open-meteo-dem' | 'offline-dem-model' | 'fused-spot-heights';
    minM: number;
    maxM: number;
    meanM: number;
  } | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  // Reconcile selectedExtentId if its source layer was removed or hidden
  useEffect(() => {
    if (!extentOptions.some((o) => o.id === selectedExtentId)) {
      setSelectedExtentId('national-tz');
      setTransectPoints([]);
      setTerrainProbe(null);
    }
  }, [extentOptions, selectedExtentId]);

  const selectedExtent = useMemo(
    () => extentOptions.find((e) => e.id === selectedExtentId) ?? extentOptions[0],
    [extentOptions, selectedExtentId]
  );

  // Active Protected Areas filtered strictly inside/near study extent (auto-picked + visibility gated)
  const activeProtectedInExtent = useMemo(() => {
    if (!showReservesLayer) return [];
    const { minLat, maxLat, minLon, maxLon } = selectedExtent.bounds;
    const pad = 0.45;
    return protectedAreas.filter((pa) => {
      const ring = pa.geometry.coordinates?.[0] ?? [];
      return ring.some(
        ([lon, lat]) =>
          lat >= minLat - pad && lat <= maxLat + pad && lon >= minLon - pad && lon <= maxLon + pad
      );
    });
  }, [showReservesLayer, protectedAreas, selectedExtent]);

  // Spot heights extracted from visible uploaded/workspace datasets when elevation fields are present
  const spotElevationPoints = useMemo(() => {
    if (!fuseUploadedElevation) return [];
    const pts: Array<{ lat: number; lon: number; elevM: number }> = [];
    for (const ds of allVisibleDatasets) {
      for (const f of ds.features) {
        const elevM = extractFeatureElevation(f);
        if (elevM === null) continue;
        if (f.geometry.type === 'Point') {
          pts.push({ lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], elevM });
        } else if (f.geometry.type === 'Polygon') {
          const [lat, lon] = computePolygonCentroid(f.geometry);
          pts.push({ lat, lon, elevM });
        }
        if (pts.length >= 400) break;
      }
      if (pts.length >= 400) break;
    }
    return pts;
  }, [allVisibleDatasets, fuseUploadedElevation]);

  // Auto-Pick All Layers Needed for 3D Analysis
  const handleAutoPickLayers = useCallback(
    (explicitFocusDatasetId?: string) => {
      setShowReservesLayer(true);
      setShowBufferRingsLayer(true);
      setShowDistrictsLayer(true);
      setShowRiversLayer(true);
      setShowWaypointsLayer(true);
      setHiddenDatasetIds({});

      const candidateTarget =
        (explicitFocusDatasetId
          ? allVisibleDatasets.find((d) => d.id === explicitFocusDatasetId)
          : undefined) ??
        uploadedLayers.find((u) => u.role === 'target')?.dataset ??
        allVisibleDatasets.find((d) => d.features.some((f) => f.geometry.type === 'Polygon')) ??
        allVisibleDatasets[0];

      if (candidateTarget) {
        setSelectedExtentId(`ds-${candidateTarget.id}`);
      } else if (protectedAreas.length > 0) {
        setSelectedExtentId('national-tz');
      }

      const elevCount = allVisibleDatasets.reduce(
        (acc, d) => acc + (d.features.some((f) => extractFeatureElevation(f) !== null) ? 1 : 0),
        0
      );
      setIngestionNotice(
        `Auto-picked ${allVisibleDatasets.length} vector layer(s)` +
          (elevCount > 0 ? ` (including ${elevCount} elevation/spot-height layer fused into 3D DEM)` : '') +
          `, active Tanzania Protected Reserves + 0–5/5–10 km 3D buffers, Districts & River Basins converted to Tanzania CRS (${targetCrs === 'TZ_ARC1960_UTM' ? 'Arc 1960 UTM' : targetCrs === 'TZ_WGS84_UTM' ? 'WGS 84 UTM 35S–37S' : 'EPSG:4326'}).`
      );
    },
    [allVisibleDatasets, uploadedLayers, protectedAreas.length, targetCrs]
  );

  // Handle Multiple File / Folder Uploads in All Formats with Auto Tanzania CRS Conversion
  const handleUpload3DFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadingFiles(true);
    setIngestionError(null);
    setIngestionNotice(null);

    try {
      const activeProtectedForImport = showReservesLayer ? protectedAreas : [];
      const batch = await parseMultipleLocalLayerFiles(
        Array.from(fileList),
        pendingSidecars,
        districts,
        activeProtectedForImport,
        weights,
        thresholds,
        climateCache
      );
      setPendingSidecars(batch.pendingSidecars);

      if (batch.layers.length === 0) {
        setIngestionNotice(
          batch.notices.length > 0
            ? batch.notices.join(' ')
            : 'No readable spatial layers detected. Drop .shp (+ .dbf/.prj/.shx), .zip, .geojson, .kml/.kmz, .gpx, .xlsx, .csv, or .wkt.'
        );
        return;
      }

      const now = Date.now();
      const isoNow = new Date().toISOString();
      const palette = ['#38bdf8', '#f59e0b', '#ec4899', '#a78bfa', '#22d3ee', '#fb7185'];
      const primaryIdx = batch.recommendedPrimaryIndex >= 0 ? batch.recommendedPrimaryIndex : 0;

      const createdMetas: Uploaded3DLayerMeta[] = batch.layers.map((item, idx) => {
        const hasElev = item.preview.validFeatures.some((f) => extractFeatureElevation(f) !== null);
        const hasPoly = item.preview.validFeatures.some((f) => f.geometry.type === 'Polygon');
        const hasLine = item.preview.validFeatures.some((f) => f.geometry.type === 'LineString');
        const role: Uploaded3DLayerMeta['role'] =
          idx === primaryIdx
            ? 'target'
            : hasElev
              ? 'elevation'
              : hasPoly
                ? 'boundary'
                : hasLine
                  ? 'corridor'
                  : 'reference';

        const sampleFeat = item.preview.validFeatures[0];
        let tzCrsString = 'EPSG:4326 -> Tanzania UTM 35S–37S';
        if (sampleFeat) {
          let lat = -6.369;
          let lon = 34.8888;
          if (sampleFeat.geometry.type === 'Point') {
            [lon, lat] = sampleFeat.geometry.coordinates;
          } else if (sampleFeat.geometry.type === 'Polygon') {
            [lat, lon] = computePolygonCentroid(sampleFeat.geometry);
          } else if (sampleFeat.geometry.type === 'LineString' && sampleFeat.geometry.coordinates.length > 0) {
            [lon, lat] = sampleFeat.geometry.coordinates[0];
          }
          const readout = formatTanzaniaCoordinateReadout(lat, lon, targetCrs);
          tzCrsString = `${item.preview.detectedCrs || item.preview.analysis?.detectionMethod || 'Auto'} -> ${readout.epsg}`;
        }

        const ds: DatasetRecord = {
          id: `3d-layer-${now}-${idx}`,
          name: item.name,
          format: item.preview.format,
          category: hasPoly ? 'Boundaries' : 'Custom',
          featureCount: item.preview.validFeatures.length,
          crs: tzCrsString,
          source: `3D Scene Upload (${item.sourceFormat})`,
          observedDate: isoNow.slice(0, 10),
          uncertaintyNote:
            item.preview.warnings[0] ||
            'Auto-reprojected & validated in Tanzania CRS.',
          visibleOnMap: true,
          color: palette[idx % palette.length],
          duplicatesRemoved: item.preview.duplicateCount,
          validationWarnings: item.preview.warnings,
          features: item.preview.validFeatures,
          originalHeaders: item.preview.originalHeaders,
          allPreservedRows: item.preview.allPreservedRows,
          createdAt: isoNow,
        };

        return {
          dataset: ds,
          sourceFormat: item.sourceFormat,
          detectedCrs: item.preview.detectedCrs || item.preview.analysis?.detectionMethod || 'WGS 84',
          crsConverted: Boolean(item.preview.crsConverted),
          supportingFiles: item.supportingFiles,
          role,
          hasElevationAttr: hasElev,
          savedToDb: false,
        };
      });

      setUploadedLayers((prev) => [...createdMetas, ...prev]);
      const primaryTarget = createdMetas[primaryIdx]?.dataset;
      if (primaryTarget) {
        setShowReservesLayer(true);
        setShowBufferRingsLayer(true);
        setShowDistrictsLayer(true);
        setShowRiversLayer(true);
        setSelectedExtentId(`ds-${primaryTarget.id}`);
      }

      const elevLayers = createdMetas.filter((m) => m.hasElevationAttr).length;
      setIngestionNotice(
        `Ingested ${createdMetas.length} layer(s) (${createdMetas.map((m) => `${m.dataset.name} [${m.sourceFormat}]`).join(', ')}) — auto-converted to Tanzania CRS (${targetCrs === 'TZ_ARC1960_UTM' ? 'Arc 1960 UTM' : 'WGS84 UTM 35S–37S'})` +
          (elevLayers > 0 ? ` and detected ${elevLayers} elevation attribute layer(s) for 3D DEM fusion.` : '.')
      );
    } catch (err) {
      setIngestionError(err instanceof Error ? err.message : 'Unable to parse uploaded spatial layers.');
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleSaveLayerToDb = async (layerId: string) => {
    if (!onSaveDataset) return;
    const found = uploadedLayers.find((u) => u.dataset.id === layerId);
    if (!found) return;
    await onSaveDataset(found.dataset);
    setUploadedLayers((prev) =>
      prev.map((u) => (u.dataset.id === layerId ? { ...u, savedToDb: true } : u))
    );
    setIngestionNotice(`Saved "${found.dataset.name}" to workspace PostgreSQL/encrypted store.`);
  };

  const toggleDatasetVisibility = (id: string) => {
    setHiddenDatasetIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const removeUploadedLayer = (id: string) => {
    setUploadedLayers((prev) => prev.filter((u) => u.dataset.id !== id));
    setHiddenDatasetIds((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setTerrainProbe(null);
    if (selectedExtentId === `ds-${id}`) {
      setSelectedExtentId('national-tz');
    }
  };

  const handleClearUploadedLayers = () => {
    setUploadedLayers([]);
    setPendingSidecars([]);
    setTerrainProbe(null);
    setTransectPoints([]);
    setIngestionNotice('Cleared all locally uploaded 3D layers from scene and analysis.');
    setSelectedExtentId('national-tz');
  };

  // Fetch 12x12 DEM grid (144 points via 2 clean batched calls or 10x10 single call) + fuse uploaded spot heights
  const fetchDemGrid = useCallback(
    async (extent: ExtentOption) => {
      setLoadingDem(true);
      const rows = 10;
      const cols = 10;
      const pts: Array<{ lat: number; lon: number }> = [];
      for (let r = 0; r < rows; r++) {
        const lat = extent.bounds.maxLat - (r / (rows - 1)) * (extent.bounds.maxLat - extent.bounds.minLat);
        for (let c = 0; c < cols; c++) {
          const lon = extent.bounds.minLon + (c / (cols - 1)) * (extent.bounds.maxLon - extent.bounds.minLon);
          pts.push({ lat, lon });
        }
      }

      let baseElevs: number[] = [];
      let source: 'open-meteo-dem' | 'offline-dem-model' | 'fused-spot-heights' = 'offline-dem-model';
      try {
        const resp = await fetch('/api/elevation/profile', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ points: pts, allowOnline: onlineMode }),
        });
        if (!resp.ok) throw new Error('Elevation endpoint unavailable');
        const data = (await resp.json()) as ElevationProfileResult;
        baseElevs = data.points.map((p) => p.elevationM);
        source = data.source;
      } catch {
        baseElevs = pts.map(({ lat, lon }) => {
          const kili = Math.exp(-((lat + 3.07) ** 2 + (lon - 37.35) ** 2) / 0.35) * 4400;
          const southern = Math.exp(-((lat + 9.0) ** 2 + (lon - 34.4) ** 2) / 1.8) * 1450;
          const base = lon > 38.7 ? 120 : 1120;
          return Math.round(base + kili + southern);
        });
      }

      // Fuse any local spot elevation measurements from visible layers via local IDW
      const inExtentSpots = spotElevationPoints.filter(
        (sp) =>
          sp.lat >= extent.bounds.minLat - 0.15 &&
          sp.lat <= extent.bounds.maxLat + 0.15 &&
          sp.lon >= extent.bounds.minLon - 0.15 &&
          sp.lon <= extent.bounds.maxLon + 0.15
      );
      if (inExtentSpots.length > 0) {
        source = 'fused-spot-heights';
        const spanDeg = Math.max(
          0.08,
          extent.bounds.maxLat - extent.bounds.minLat,
          extent.bounds.maxLon - extent.bounds.minLon
        );
        const influenceRadius = spanDeg * 0.28;
        baseElevs = pts.map((p, idx) => {
          let wSum = 0;
          let eSum = 0;
          let maxLocalWeight = 0;
          for (const sp of inExtentSpots) {
            const d = Math.hypot(p.lat - sp.lat, p.lon - sp.lon);
            if (d <= influenceRadius) {
              const w = 1 / Math.max(1e-6, d * d + (influenceRadius * 0.08) ** 2);
              wSum += w;
              eSum += w * sp.elevM;
              const prox = 1 - d / influenceRadius;
              if (prox > maxLocalWeight) maxLocalWeight = prox;
            }
          }
          if (wSum > 0) {
            const idwVal = eSum / wSum;
            return Math.round(baseElevs[idx] * (1 - maxLocalWeight * 0.85) + idwVal * (maxLocalWeight * 0.85));
          }
          return baseElevs[idx];
        });
      }

      const minM = Math.min(...baseElevs);
      const maxM = Math.max(...baseElevs);
      const meanM = Math.round(baseElevs.reduce((a, b) => a + b, 0) / Math.max(1, baseElevs.length));
      setDemGrid({
        rows,
        cols,
        elevations: baseElevs,
        source,
        minM: Math.round(minM),
        maxM: Math.round(maxM),
        meanM,
      });
      setLoadingDem(false);
    },
    [token, onlineMode, spotElevationPoints]
  );

  useEffect(() => {
    void fetchDemGrid(selectedExtent);
  }, [fetchDemGrid, selectedExtent]);

  // Pro Quantitative Morphometry & Layer Overlay Metrics for Visible Layers Only
  const terrainAnalysisStats = useMemo(() => {
    if (!demGrid) return null;
    const { rows, cols, elevations } = demGrid;
    const { minLat, maxLat, minLon, maxLon } = selectedExtent.bounds;
    const midLat = (minLat + maxLat) / 2;
    const widthKm = haversineDistanceKm(midLat, minLon, midLat, maxLon);
    const heightKm = haversineDistanceKm(minLat, (minLon + maxLon) / 2, maxLat, (minLon + maxLon) / 2);
    const cellDxM = Math.max(10, (widthKm * 1000) / Math.max(1, cols - 1));
    const cellDzM = Math.max(10, (heightKm * 1000) / Math.max(1, rows - 1));

    let slopeSum = 0;
    let maxSlope = 0;
    let steepCount = 0;
    let triSum = 0;
    let aspectSinSum = 0;
    let aspectCosSum = 0;
    let cellCount = 0;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const eCenter = elevations[r * cols + c];
        const eLeft = elevations[r * cols + Math.max(0, c - 1)];
        const eRight = elevations[r * cols + Math.min(cols - 1, c + 1)];
        const eTop = elevations[Math.max(0, r - 1) * cols + c];
        const eBot = elevations[Math.min(rows - 1, r + 1) * cols + c];

        const dzdx = (eRight - eLeft) / (2 * cellDxM);
        const dzdy = (eBot - eTop) / (2 * cellDzM);
        const slopeRad = Math.atan(Math.hypot(dzdx, dzdy));
        const slopeDeg = (slopeRad * 180) / Math.PI;
        slopeSum += slopeDeg;
        if (slopeDeg > maxSlope) maxSlope = slopeDeg;
        if (slopeDeg >= 15) steepCount++;

        const aspectRad = Math.atan2(dzdx, -dzdy);
        aspectSinSum += Math.sin(aspectRad);
        aspectCosSum += Math.cos(aspectRad);

        // Terrain Ruggedness Index (TRI)
        const neighbors = [eLeft, eRight, eTop, eBot];
        const sqDiff = neighbors.reduce((acc, ne) => acc + (ne - eCenter) ** 2, 0);
        triSum += Math.sqrt(sqDiff / 4);
        cellCount++;
      }
    }

    const dominantAspectDeg = ((Math.atan2(aspectSinSum, aspectCosSum) * 180) / Math.PI + 360) % 360;

    // Evaluate all visible features against active protected areas
    let totalVisibleFeatures = 0;
    let buf0to5 = 0;
    let buf5to10 = 0;
    let bufOver10 = 0;
    let totalPolyAreaKm2 = 0;

    for (const ds of allVisibleDatasets) {
      for (const f of ds.features) {
        totalVisibleFeatures++;
        let lat: number | null = null;
        let lon: number | null = null;
        if (f.geometry.type === 'Point') {
          [lon, lat] = f.geometry.coordinates;
        } else if (f.geometry.type === 'Polygon') {
          [lat, lon] = computePolygonCentroid(f.geometry);
          totalPolyAreaKm2 += computePolygonAreaKm2(f.geometry);
        } else if (f.geometry.type === 'LineString' && f.geometry.coordinates.length > 0) {
          const mid = f.geometry.coordinates[Math.floor(f.geometry.coordinates.length / 2)];
          [lon, lat] = mid;
        }
        if (lat !== null && lon !== null && showReservesLayer && protectedAreas.length > 0) {
          let minD = Infinity;
          for (const pa of protectedAreas) {
            const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
            if (d < minD) minD = d;
          }
          if (minD <= 5) buf0to5++;
          else if (minD <= 10) buf5to10++;
          else bufOver10++;
        } else {
          bufOver10++;
        }
      }
    }

    const centerLat = (minLat + maxLat) / 2;
    const centerLon = (minLon + maxLon) / 2;
    const centerReadout = formatTanzaniaCoordinateReadout(centerLat, centerLon, targetCrs);

    return {
      widthKm: Number(widthKm.toFixed(1)),
      heightKm: Number(heightKm.toFixed(1)),
      extentAreaKm2: Number((widthKm * heightKm).toFixed(1)),
      meanSlopeDeg: Number((slopeSum / Math.max(1, cellCount)).toFixed(1)),
      maxSlopeDeg: Number(maxSlope.toFixed(1)),
      steepPct: Number(((steepCount / Math.max(1, cellCount)) * 100).toFixed(1)),
      triM: Number((triSum / Math.max(1, cellCount)).toFixed(1)),
      dominantAspect: `${aspectToCardinal(dominantAspectDeg)} (${Math.round(dominantAspectDeg)}°)`,
      totalVisibleFeatures,
      totalPolyAreaKm2: Number(totalPolyAreaKm2.toFixed(2)),
      buf0to5,
      buf5to10,
      bufOver10,
      centerReadout,
    };
  }, [demGrid, selectedExtent, allVisibleDatasets, showReservesLayer, protectedAreas, targetCrs]);

  // Compute Transect Elevation & Line-of-Sight Profile when 2 points exist
  const transectProfile = useMemo<TransectSample[]>(() => {
    if (!demGrid || transectPoints.length < 2) return [];
    const [pA, pB] = transectPoints;
    const { rows, cols, elevations, minM } = demGrid;
    const { minLat, maxLat, minLon, maxLon } = selectedExtent.bounds;

    const sampleElev = (lat: number, lon: number): number => {
      const u = Math.max(0, Math.min(1, (lon - minLon) / Math.max(1e-5, maxLon - minLon)));
      const v = Math.max(0, Math.min(1, (maxLat - lat) / Math.max(1e-5, maxLat - minLat)));
      const gx = u * (cols - 1);
      const gy = v * (rows - 1);
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const x1 = Math.min(cols - 1, x0 + 1);
      const y1 = Math.min(rows - 1, y0 + 1);
      const fx = gx - x0;
      const fy = gy - y0;
      const e00 = elevations[y0 * cols + x0] ?? minM;
      const e10 = elevations[y0 * cols + x1] ?? minM;
      const e01 = elevations[y1 * cols + x0] ?? minM;
      const e11 = elevations[y1 * cols + x1] ?? minM;
      return (e00 * (1 - fx) + e10 * fx) * (1 - fy) + (e01 * (1 - fx) + e11 * fx) * fy;
    };

    const totalDist = haversineDistanceKm(pA.lat, pA.lon, pB.lat, pB.lon);
    const eStart = sampleElev(pA.lat, pA.lon) + 2; // 2m observer eye height
    const eEnd = sampleElev(pB.lat, pB.lon) + 2;
    const steps = 32;
    const out: TransectSample[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const lat = pA.lat + (pB.lat - pA.lat) * t;
      const lon = pA.lon + (pB.lon - pA.lon) * t;
      const elevationM = Math.round(sampleElev(lat, lon));
      const losHeightM = Math.round(eStart + (eEnd - eStart) * t);
      out.push({
        distKm: Number((totalDist * t).toFixed(2)),
        elevationM,
        lat,
        lon,
        losHeightM,
        obstructed: i > 0 && i < steps && elevationM > losHeightM,
      });
    }
    return out;
  }, [demGrid, transectPoints, selectedExtent]);

  // Initialize Three.js Scene once cleanly inside dedicated containerRef
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
    } catch {
      setWebglError('WebGL rendering context is unavailable on this browser.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 760, container.clientHeight || 480);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#09111f');
    scene.fog = new THREE.FogExp2('#09111f', 0.016);
    sceneRef.current = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      46,
      (container.clientWidth || 760) / (container.clientHeight || 480),
      0.1,
      200
    );
    camera.position.set(0, 14, 17);
    cameraRef.current = camera;

    const hemi = new THREE.HemisphereLight('#d8f3ff', '#1b2738', 0.78);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight('#fff5dc', 2.05);
    sun.position.set(14, 20, 10);
    scene.add(sun);
    sunLightRef.current = sun;

    const gridHelper = new THREE.GridHelper(24, 24, '#1e3a5f', '#132238');
    gridHelper.position.y = -0.1;
    scene.add(gridHelper);

    const terrainGroup = new THREE.Group();
    scene.add(terrainGroup);
    terrainGroupRef.current = terrainGroup;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 4;
    controls.maxDistance = 44;
    controls.target.set(0, 0.8, 0);
    controls.update();
    controlsRef.current = controls;

    let dirty = true;
    let rafId = 0;
    let inflightFence: WebGLSync | null = null;
    const gl = renderer.getContext();

    const renderFrame = () => {
      rafId = 0;
      if (isSoftwareGl && inflightFence && gl instanceof WebGL2RenderingContext) {
        const status = gl.clientWaitSync(inflightFence, 0, 0);
        if (status === gl.TIMEOUT_EXPIRED) {
          rafId = requestAnimationFrame(renderFrame);
          return;
        }
        gl.deleteSync(inflightFence);
        inflightFence = null;
      }
      if (!dirty) return;
      dirty = false;
      controls.update();
      renderer.render(scene, camera);
      if (isSoftwareGl && gl instanceof WebGL2RenderingContext) {
        inflightFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
      }
    };

    const requestRender = () => {
      dirty = true;
      if (!rafId) rafId = requestAnimationFrame(renderFrame);
    };
    renderTriggerRef.current = requestRender;
    controls.addEventListener('change', requestRender);

    const ro = new ResizeObserver(() => {
      const w = Math.max(240, container.clientWidth);
      const h = Math.max(260, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    ro.observe(container);
    requestRender();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (inflightFence && gl instanceof WebGL2RenderingContext) {
        gl.deleteSync(inflightFence);
      }
      ro.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      envTarget.dispose();
      terrainGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  // Update sun azimuth light
  useEffect(() => {
    const sun = sunLightRef.current;
    if (!sun) return;
    const rad = (sunAngleDeg * Math.PI) / 180;
    sun.position.set(Math.cos(rad) * 20, 18, Math.sin(rad) * 20);
    renderTriggerRef.current();
  }, [sunAngleDeg]);

  // Rebuild 3D Terrain Mesh + Contours + Draped Visible Layers + Buffers + Transect whenever visible layers/settings change
  useEffect(() => {
    const group = terrainGroupRef.current;
    if (!group || !demGrid) return;

    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
    }
    terrainMeshRef.current = null;
    pinInstancedRef.current = null;
    pinMetadataRef.current = [];

    const { rows, cols, elevations, minM, maxM } = demGrid;
    const segs = 56;
    const planeSize = 18;
    const reliefSpan = Math.max(80, maxM - minM);
    const maxHeightWorld = 0.7 * exaggeration;

    const sampleElevation = (u: number, v: number): number => {
      const gx = Math.max(0, Math.min(cols - 1, u * (cols - 1)));
      const gy = Math.max(0, Math.min(rows - 1, v * (rows - 1)));
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const x1 = Math.min(cols - 1, x0 + 1);
      const y1 = Math.min(rows - 1, y0 + 1);
      const fx = gx - x0;
      const fy = gy - y0;
      const e00 = elevations[y0 * cols + x0] ?? minM;
      const e10 = elevations[y0 * cols + x1] ?? minM;
      const e01 = elevations[y1 * cols + x0] ?? minM;
      const e11 = elevations[y1 * cols + x1] ?? minM;
      const top = e00 * (1 - fx) + e10 * fx;
      const bot = e01 * (1 - fx) + e11 * fx;
      return top * (1 - fy) + bot * fy;
    };

    const latLonToWorld = (lat: number, lon: number) => {
      const { minLat, maxLat, minLon, maxLon } = selectedExtent.bounds;
      const u = (lon - minLon) / Math.max(1e-5, maxLon - minLon);
      const v = (maxLat - lat) / Math.max(1e-5, maxLat - minLat);
      const elev = sampleElevation(u, v);
      const y = ((elev - minM) / reliefSpan) * maxHeightWorld;
      const x = (u - 0.5) * planeSize;
      const z = (v - 0.5) * planeSize;
      return { x, y, z, elev, inBounds: u >= 0 && u <= 1 && v >= 0 && v <= 1 };
    };

    const geom = new THREE.PlaneGeometry(planeSize, planeSize, segs, segs);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const tmpColor = new THREE.Color();
    const { minLat, maxLat, minLon, maxLon } = selectedExtent.bounds;

    const sampledHeights = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const u = vx / planeSize + 0.5;
      const v = vz / planeSize + 0.5;
      const elev = sampleElevation(u, v);
      sampledHeights[i] = elev;
      const y = ((elev - minM) / reliefSpan) * maxHeightWorld;
      pos.setY(i, y);
    }

    geom.computeVertexNormals();
    const normals = geom.attributes.normal as THREE.BufferAttribute;

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const u = vx / planeSize + 0.5;
      const v = vz / planeSize + 0.5;
      const elev = sampledHeights[i];

      if (colorMode === 'slope') {
        const ny = Math.max(0, Math.min(1, normals.getY(i)));
        const slopeSteepness = Math.min(1, Math.acos(ny) / (Math.PI / 4));
        tmpColor.setRGB(
          0.12 + slopeSteepness * 0.85,
          0.74 - slopeSteepness * 0.52,
          0.32 - slopeSteepness * 0.22
        );
      } else if (colorMode === 'aspect') {
        const nx = normals.getX(i);
        const nz = normals.getZ(i);
        const angle = (Math.atan2(nx, -nz) + Math.PI * 2) % (Math.PI * 2);
        const hue = angle / (Math.PI * 2);
        tmpColor.setHSL(hue, 0.72, 0.5);
      } else if (colorMode === 'risk') {
        const lat = maxLat - v * (maxLat - minLat);
        const lon = minLon + u * (maxLon - minLon);
        let minD = Infinity;
        if (showReservesLayer) {
          for (const pa of activeProtectedInExtent) {
            const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
            if (d < minD) minD = d;
          }
        }
        if (minD <= 5) {
          tmpColor.setRGB(0.86, 0.16, 0.16);
        } else if (minD <= 10) {
          tmpColor.setRGB(0.88, 0.55, 0.12);
        } else {
          tmpColor.setRGB(0.14, 0.56, 0.34);
        }
      } else {
        hypsometricColor(elev, minM, maxM, tmpColor);
        if (colorMode === 'contours') {
          const bandMod = Math.abs((elev % contourIntervalM) / contourIntervalM);
          if (bandMod < 0.085 || bandMod > 0.915) {
            tmpColor.multiplyScalar(0.32);
          }
        }
      }

      colors[i * 3] = tmpColor.r;
      colors[i * 3 + 1] = tmpColor.g;
      colors[i * 3 + 2] = tmpColor.b;
    }
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.08,
      wireframe: colorMode === 'wireframe',
      flatShading: false,
    });
    const terrainMesh = new THREE.Mesh(geom, terrainMat);
    group.add(terrainMesh);
    terrainMeshRef.current = terrainMesh;

    // Dark pedestal base beneath terrain
    const baseGeo = new THREE.BoxGeometry(planeSize, 0.28, planeSize);
    const baseMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.9, metalness: 0.1 });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.15;
    group.add(baseMesh);

    const addDrapedRing = (ring: number[][], colorHex: string, yOffset: number, opacity = 0.88) => {
      if (ring.length < 2) return;
      const pts3: THREE.Vector3[] = [];
      let anyInside = false;
      for (const [lon, lat] of ring) {
        const w = latLonToWorld(lat, lon);
        if (w.inBounds) anyInside = true;
        if (Math.abs(w.x) <= planeSize * 0.5 && Math.abs(w.z) <= planeSize * 0.5) {
          pts3.push(new THREE.Vector3(w.x, w.y + yOffset, w.z));
        }
      }
      if (anyInside && pts3.length >= 2) {
        const lineGeo = new THREE.BufferGeometry().setFromPoints(pts3);
        const lineMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: opacity < 1, opacity });
        group.add(new THREE.Line(lineGeo, lineMat));
      }
    };

    // 1. Drape Districts if enabled
    if (showDistrictsLayer) {
      for (const d of districts) {
        const ring = d.geometry.coordinates?.[0] ?? [];
        if (ring.length >= 3) addDrapedRing(ring, '#475569', 0.04, 0.55);
      }
    }

    // 2. Drape River Basins if enabled
    if (showRiversLayer) {
      for (const rv of riverBasins) {
        const coords = rv.geometry.coordinates ?? [];
        if (coords.length >= 2) addDrapedRing(coords, '#38bdf8', 0.06, 0.85);
      }
    }

    // 3. Drape Active Protected Reserves + 0–5 km / >5–10 km 3D Buffer Corridors
    if (showReservesLayer) {
      for (const pa of activeProtectedInExtent) {
        const ring = pa.geometry.coordinates?.[0] ?? [];
        if (ring.length < 3) continue;
        addDrapedRing(ring, '#34d399', 0.09, 0.95);
        if (showBufferRingsLayer) {
          const buf5 = createPolygonOutsetBufferRing(pa.geometry, 5, 4);
          const buf10 = createPolygonOutsetBufferRing(pa.geometry, 10, 4);
          if (buf5.length >= 3) addDrapedRing(buf5, '#ef4444', 0.065, 0.78);
          if (buf10.length >= 3) addDrapedRing(buf10, '#f59e0b', 0.055, 0.65);
        }
      }
    }

    // 4. Drape Active & Uploaded Visible Datasets (Polygons, LineStrings, Points)
    const pinPositions: Array<{ x: number; y: number; z: number; color: string; lat: number; lon: number; label: string }> = [];

    if (showWaypointsLayer) {
      waypoints.forEach((wp) => {
        const w = latLonToWorld(wp.lat, wp.lon);
        if (w.inBounds) {
          pinPositions.push({
            x: w.x,
            y: w.y,
            z: w.z,
            color: '#34d399',
            lat: wp.lat,
            lon: wp.lon,
            label: `Waypoint: ${wp.name} (${wp.category})`,
          });
        }
      });
    }

    allVisibleDatasets.forEach((ds) => {
      ds.features.slice(0, 260).forEach((f, idx) => {
        if (f.geometry.type === 'Polygon') {
          const ring = f.geometry.coordinates[0] ?? [];
          if (ring.length >= 3) addDrapedRing(ring, ds.color || '#38bdf8', 0.11, 0.95);
          const [cLat, cLon] = computePolygonCentroid(f.geometry);
          const w = latLonToWorld(cLat, cLon);
          if (w.inBounds) {
            const label = String(f.properties.name || f.properties.site_name || `${ds.name} Polygon #${idx + 1}`);
            pinPositions.push({ x: w.x, y: w.y, z: w.z, color: ds.color || '#38bdf8', lat: cLat, lon: cLon, label });
          }
        } else if (f.geometry.type === 'LineString') {
          addDrapedRing(f.geometry.coordinates, ds.color || '#f472b6', 0.1, 0.92);
        } else if (f.geometry.type === 'Point') {
          const [lon, lat] = f.geometry.coordinates;
          const w = latLonToWorld(lat, lon);
          if (w.inBounds) {
            const riskLvl = String(f.properties._grmasRiskLevel || '');
            const pinColor =
              riskLvl === 'Critical'
                ? '#ef4444'
                : riskLvl === 'High'
                  ? '#f97316'
                  : riskLvl === 'Moderate'
                    ? '#facc15'
                    : ds.color || '#38bdf8';
            const label = String(
              f.properties.grower_name ||
                f.properties.site_name ||
                f.properties.name ||
                `${ds.name} #${idx + 1}`
            );
            pinPositions.push({ x: w.x, y: w.y, z: w.z, color: pinColor, lat, lon, label });
          }
        }
      });
    });

    if (pinPositions.length > 0) {
      const capGeo = new THREE.CylinderGeometry(0.08, 0.13, 0.42, 10);
      const capMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.28, metalness: 0.18 });
      const inst = new THREE.InstancedMesh(capGeo, capMat, pinPositions.length);
      const dummy = new THREE.Object3D();
      const tmpC = new THREE.Color();
      pinPositions.forEach((p, idx) => {
        dummy.position.set(p.x, p.y + 0.22, p.z);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
        tmpC.set(p.color);
        inst.setColorAt(idx, tmpC);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      group.add(inst);
      pinInstancedRef.current = inst;
      pinMetadataRef.current = pinPositions.map((p) => ({ lat: p.lat, lon: p.lon, label: p.label }));
    }

    // 5. Render Interactive 3D Transect / Line-of-Sight Line & Beacons
    if (transectPoints.length > 0) {
      const beaconGeo = new THREE.SphereGeometry(0.18, 12, 12);
      const beaconMat = new THREE.MeshStandardMaterial({ color: '#facc15', emissive: '#ca8a04', emissiveIntensity: 0.4 });
      transectPoints.forEach((tp) => {
        const w = latLonToWorld(tp.lat, tp.lon);
        const m = new THREE.Mesh(beaconGeo, beaconMat);
        m.position.set(w.x, w.y + 0.24, w.z);
        group.add(m);
      });
      if (transectPoints.length === 2) {
        const [pA, pB] = transectPoints;
        const pts3: THREE.Vector3[] = [];
        for (let i = 0; i <= 32; i++) {
          const t = i / 32;
          const lat = pA.lat + (pB.lat - pA.lat) * t;
          const lon = pA.lon + (pB.lon - pA.lon) * t;
          const w = latLonToWorld(lat, lon);
          pts3.push(new THREE.Vector3(w.x, w.y + 0.14, w.z));
        }
        const tGeo = new THREE.BufferGeometry().setFromPoints(pts3);
        const tMat = new THREE.LineBasicMaterial({ color: '#facc15' });
        group.add(new THREE.Line(tGeo, tMat));
      }
    }

    renderTriggerRef.current();
  }, [
    demGrid,
    exaggeration,
    colorMode,
    contourIntervalM,
    selectedExtent,
    activeProtectedInExtent,
    showReservesLayer,
    showBufferRingsLayer,
    showDistrictsLayer,
    showRiversLayer,
    showWaypointsLayer,
    districts,
    riverBasins,
    waypoints,
    allVisibleDatasets,
    transectPoints,
  ]);

  // Raycast click handler on WebGL canvas (Identify Feature/Terrain or Place Transect Point)
  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const renderer = rendererRef.current;
    const camera = cameraRef.current;
    const terrainMesh = terrainMeshRef.current;
    if (!renderer || !camera || !terrainMesh || !demGrid) return;

    const rect = renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(mouse, camera);

    // Check pin hit first
    let pinLabel: string | undefined;
    if (pinInstancedRef.current) {
      const pinHits = raycaster.intersectObject(pinInstancedRef.current, false);
      if (pinHits.length > 0 && pinHits[0].instanceId !== undefined) {
        pinLabel = pinMetadataRef.current[pinHits[0].instanceId]?.label;
      }
    }

    const hits = raycaster.intersectObject(terrainMesh, false);
    if (hits.length === 0) return;

    const hit = hits[0];
    const planeSize = 18;
    const u = Math.max(0, Math.min(1, hit.point.x / planeSize + 0.5));
    const v = Math.max(0, Math.min(1, hit.point.z / planeSize + 0.5));
    const { minLat, maxLat, minLon, maxLon } = selectedExtent.bounds;
    const lat = Number((maxLat - v * (maxLat - minLat)).toFixed(6));
    const lon = Number((minLon + u * (maxLon - minLon)).toFixed(6));

    const { rows, cols, elevations, minM } = demGrid;
    const gx = Math.max(0, Math.min(cols - 1, u * (cols - 1)));
    const gy = Math.max(0, Math.min(rows - 1, v * (rows - 1)));
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = Math.min(cols - 1, x0 + 1);
    const y1 = Math.min(rows - 1, y0 + 1);
    const fx = gx - x0;
    const fy = gy - y0;
    const elevM = Math.round(
      (elevations[y0 * cols + x0] * (1 - fx) + elevations[y0 * cols + x1] * fx) * (1 - fy) +
        (elevations[y1 * cols + x0] * (1 - fx) + elevations[y1 * cols + x1] * fx) * fy
    );

    if (toolMode === 'transect') {
      setTransectPoints((prev) => (prev.length >= 2 ? [{ lat, lon, elevationM: elevM }] : [...prev, { lat, lon, elevationM: elevM }]));
      return;
    }

    // Compute local slope & aspect at clicked face normal
    const n = hit.face?.normal ?? new THREE.Vector3(0, 1, 0);
    const slopeDeg = Number(((Math.acos(Math.max(0, Math.min(1, n.y))) * 180) / Math.PI).toFixed(1));
    const aspectDeg = Math.round(((Math.atan2(n.x, -n.z) * 180) / Math.PI + 360) % 360);

    const joined = findDistrictForPoint(lat, lon, districts);
    const districtName = joined.district?.properties.district ?? 'Outside District';
    const regionName = joined.district?.properties.region ?? 'Tanzania';

    let nearestName = 'None visible';
    let minDist: number | null = null;
    if (showReservesLayer && protectedAreas.length > 0) {
      let bestD = Infinity;
      for (const pa of protectedAreas) {
        const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
        if (d < bestD) {
          bestD = d;
          nearestName = `${pa.properties.name} (${pa.properties.featureCategory})`;
        }
      }
      if (Number.isFinite(bestD)) minDist = Number(bestD.toFixed(2));
    }

    const tierInfo = minDist !== null ? classifyBufferDistanceRisk(minDist) : null;
    const dms = formatCoordinateAsDms(lat, lon);
    const wgsUtm = wgs84ToUtm(lat, lon);
    const arcUtm = wgs84ToArc1960Utm(lat, lon);

    setTerrainProbe({
      lat,
      lon,
      elevationM: elevM,
      slopeDeg,
      aspectDeg,
      aspectCardinal: aspectToCardinal(aspectDeg),
      district: districtName,
      region: regionName,
      nearestReserve: nearestName,
      reserveDistKm: minDist,
      bufferTier: tierInfo ? `${tierInfo.rangeLabel} · ${tierInfo.tier}` : 'Unclassified',
      dmsPair: dms.dmsPair,
      tzWgsUtm: `${wgsUtm.epsg} E${Math.round(wgsUtm.easting)} N${Math.round(wgsUtm.northing)}`,
      tzArcUtm: `${arcUtm.epsg} E${Math.round(arcUtm.easting)} N${Math.round(arcUtm.northing)}`,
      pinLabel,
    });
  };

  const handleResetView = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    cam.position.set(0, 14, 17);
    ctrl.target.set(0, 0.8, 0);
    ctrl.update();
    renderTriggerRef.current();
  };

  const handleExportPng = () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!renderer || !scene || !camera) return;
    renderer.render(scene, camera);
    renderer.domElement.toBlob((blob) => {
      if (!blob) return;
      const slug = selectedExtent.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
      triggerDownload(blob, `terranova-3d-terrain-${slug}.png`);
    }, 'image/png');
  };

  const handleExportTanzaniaCrsGeoJson = () => {
    const visibleFeatures = allVisibleDatasets.flatMap((d) => d.features);
    if (visibleFeatures.length === 0) return;
    const converted = convertFeaturesToTanzaniaCrs(visibleFeatures, targetCrs);
    const payload = {
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: converted.crsEpsg } },
      properties: {
        crsLabel: converted.crsLabel,
        exportedFrom: 'TerraNova 3D Spatial Engine',
        exportedAt: new Date().toISOString(),
        excludedHiddenLayers: true,
      },
      features: converted.features,
    };
    triggerDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/geo+json' }),
      `terranova-3d-${converted.crsEpsg.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.geojson`
    );
  };

  const handleExport3DAnalysisCsv = () => {
    if (!terrainAnalysisStats || !demGrid) return;
    const lines = [
      'Metric,Value,CRS_Standard',
      `"Target Extent","${selectedExtent.label}","${terrainAnalysisStats.centerReadout.epsg}"`,
      `"Extent Footprint (km2)",${terrainAnalysisStats.extentAreaKm2},"${targetCrs}"`,
      `"Min Elevation (m)",${demGrid.minM},"EGM96/COPERNICUS"`,
      `"Mean Elevation (m)",${demGrid.meanM},"EGM96/COPERNICUS"`,
      `"Peak Elevation (m)",${demGrid.maxM},"EGM96/COPERNICUS"`,
      `"Mean Slope (deg)",${terrainAnalysisStats.meanSlopeDeg},"Metric UTM"`,
      `"Max Slope (deg)",${terrainAnalysisStats.maxSlopeDeg},"Metric UTM"`,
      `"Steep Terrain >=15 deg (%)",${terrainAnalysisStats.steepPct},"Metric UTM"`,
      `"Terrain Ruggedness Index (m)",${terrainAnalysisStats.triM},"Metric"`,
      `"Dominant Aspect","${terrainAnalysisStats.dominantAspect}","Compass"`,
      `"Visible Features Analyzed",${terrainAnalysisStats.totalVisibleFeatures},"${terrainAnalysisStats.centerReadout.epsg}"`,
      `"0-5 km High Risk Features",${terrainAnalysisStats.buf0to5},"Protected Buffer"`,
      `"5-10 km Medium Risk Features",${terrainAnalysisStats.buf5to10},"Protected Buffer"`,
      `">10 km Low Risk Features",${terrainAnalysisStats.bufOver10},"Protected Buffer"`,
    ];
    triggerDownload(
      new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }),
      `terranova-3d-analysis-${new Date().toISOString().slice(0, 10)}.csv`
    );
  };

  const handleExportTransectCsv = () => {
    if (transectProfile.length < 2) return;
    const header = 'Step,Distance_km,Lat_WGS84,Lon_WGS84,TZ_CRS_EPSG,TZ_Easting_m,TZ_Northing_m,Ground_Elev_m,LoS_Elev_m,Obstructed_By_Ridge';
    const rows = transectProfile.map((pt, idx) => {
      const proj =
        targetCrs === 'TZ_ARC1960_UTM'
          ? wgs84ToArc1960Utm(pt.lat, pt.lon)
          : wgs84ToUtm(pt.lat, pt.lon);
      const epsg = targetCrs === 'EPSG:4326' ? 'EPSG:4326' : proj.epsg;
      const eastVal = targetCrs === 'EPSG:4326' ? pt.lon.toFixed(6) : proj.easting.toFixed(2);
      const northVal = targetCrs === 'EPSG:4326' ? pt.lat.toFixed(6) : proj.northing.toFixed(2);
      return `${idx + 1},${pt.distKm},${pt.lat.toFixed(6)},${pt.lon.toFixed(6)},"${epsg}",${eastVal},${northVal},${pt.elevationM},${pt.losHeightM},${pt.obstructed ? 'YES' : 'NO'}`;
    });
    triggerDownload(
      new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' }),
      `terranova-3d-los-profile-${new Date().toISOString().slice(0, 10)}.csv`
    );
  };

  return (
    <div className="space-y-4">
      {/* Multi-Format Upload & Tanzania CRS Auto-Conversion Workbench */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDraggingFiles(true);
        }}
        onDragLeave={() => setDraggingFiles(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDraggingFiles(false);
          void handleUpload3DFiles(e.dataTransfer.files);
        }}
        className={`rounded-xl border p-4 space-y-3 transition-colors ${
          draggingFiles
            ? 'border-emerald-500 bg-emerald-950/60'
            : 'border-slate-800 bg-slate-900/95'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Layers className="w-4 h-4 text-emerald-400" />
              <span>Multi-Format 3D GIS Ingestion, Auto Layer Picker &amp; Tanzania CRS Converter</span>
            </div>
            <p className="text-[11px] text-slate-400">
              Drop or upload multiple files in different formats (<span className="font-mono text-emerald-300">.shp + .dbf/.prj/.shx</span>, <span className="font-mono">.zip</span>, <span className="font-mono">.geojson</span>, <span className="font-mono">.kml/.kmz</span>, <span className="font-mono">.gpx</span>, <span className="font-mono">.xlsx</span>, <span className="font-mono">.csv</span>, <span className="font-mono">.wkt</span>) — auto-converts Arc 1960 / UTM / Web Mercator to Tanzania CRS &amp; fuses elevation attributes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={uploadingFiles}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadingFiles ? 'Converting & Loading...' : 'Upload Multi-Format Files'}</span>
            </button>
            <button
              type="button"
              disabled={uploadingFiles}
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>SHP Folder</span>
            </button>
            <button
              type="button"
              onClick={() => handleAutoPickLayers()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-xs font-semibold text-white cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Auto-Pick Analysis Layers</span>
            </button>
            {uploadedLayers.length > 0 && (
              <button
                type="button"
                onClick={handleClearUploadedLayers}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-950/70 hover:bg-rose-900 border border-rose-800 text-xs text-rose-200 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Uploads</span>
              </button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".shp,.dbf,.shx,.prj,.cpg,.sbn,.sbx,.qpj,.xml,.fix,.zip,.geojson,.json,.kml,.kmz,.gpx,.csv,.tsv,.txt,.xlsx,.xls,.wkt"
              onChange={(e) => {
                void handleUpload3DFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
              onChange={(e) => {
                void handleUpload3DFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
          </div>
        </div>

        {pendingSidecars.length > 0 && (
          <div className="p-2 rounded-lg bg-amber-950/50 border border-amber-800 text-[11px] text-amber-200 flex items-center justify-between gap-2">
            <span>
              Staged Shapefile sidecars ({pendingSidecars.map((f) => f.name).slice(0, 4).join(', ')}) — add matching <strong>.shp</strong> file.
            </span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-2 py-0.5 rounded bg-amber-600 text-white text-[10px] font-semibold cursor-pointer"
            >
              Add .shp
            </button>
          </div>
        )}

        {ingestionNotice && (
          <div className="p-2.5 rounded-lg bg-emerald-950/50 border border-emerald-800 text-[11px] text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            <span>{ingestionNotice}</span>
          </div>
        )}

        {ingestionError && (
          <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-800 text-[11px] text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
            <span>{ingestionError}</span>
          </div>
        )}

        {/* Active 3D Layer Stack & Visibility Controls */}
        <div className="pt-2 border-t border-slate-800 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Auto-Picked 3D Layer Stack (Unchecked/Removed Layers Excluded from Scene &amp; Exports)
            </span>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fuseUploadedElevation}
                  onChange={(e) => setFuseUploadedElevation(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Fuse Elevation Attrs ({spotElevationPoints.length} pts)</span>
              </label>
              <select
                value={targetCrs}
                onChange={(e) => setTargetCrs(e.target.value as TanzaniaTargetCrs)}
                className="px-2 py-1 rounded bg-slate-950 border border-slate-700 text-[11px] text-emerald-300 font-mono"
              >
                <option value="TZ_WGS84_UTM">CRS: Tanzania WGS 84 / UTM 35S–37S (EPSG:327xx)</option>
                <option value="TZ_ARC1960_UTM">CRS: Tanzania Arc 1960 / UTM 35S–37S (EPSG:210xx)</option>
                <option value="EPSG:4326">CRS: WGS 84 Geographic (EPSG:4326)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { label: 'Protected Reserves', active: showReservesLayer, toggle: () => setShowReservesLayer((v) => !v), color: '#34d399' },
              { label: '0–5 & 5–10 km 3D Buffers', active: showBufferRingsLayer, toggle: () => setShowBufferRingsLayer((v) => !v), color: '#ef4444' },
              { label: 'District Boundaries', active: showDistrictsLayer, toggle: () => setShowDistrictsLayer((v) => !v), color: '#64748b' },
              { label: 'River Basins', active: showRiversLayer, toggle: () => setShowRiversLayer((v) => !v), color: '#38bdf8' },
              { label: 'Field Waypoints', active: showWaypointsLayer, toggle: () => setShowWaypointsLayer((v) => !v), color: '#10b981' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.toggle}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] cursor-pointer transition-colors ${
                  item.active
                    ? 'bg-slate-800 border-slate-600 text-slate-100'
                    : 'bg-slate-950 border-slate-800 text-slate-500 line-through'
                }`}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} />
                {item.active ? <Eye className="w-3 h-3 text-emerald-400" /> : <EyeOff className="w-3 h-3" />}
                <span>{item.label}</span>
              </button>
            ))}

            {uploadedLayers.map((meta) => {
              const ds = meta.dataset;
              const visible = !hiddenDatasetIds[ds.id];
              return (
                <div
                  key={ds.id}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] ${
                    visible
                      ? 'bg-indigo-950/60 border-indigo-600/70 text-indigo-100'
                      : 'bg-slate-950 border-slate-800 text-slate-500'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleDatasetVisibility(ds.id)}
                    className="inline-flex items-center gap-1.5 cursor-pointer"
                    title={`Detected: ${meta.detectedCrs} · Role: ${meta.role}`}
                  >
                    {visible ? <Eye className="w-3 h-3 text-emerald-400" /> : <EyeOff className="w-3 h-3" />}
                    <span className="font-medium truncate max-w-[170px]">{ds.name}</span>
                    <span className="text-[10px] font-mono text-indigo-300">
                      [{ds.format}·{ds.featureCount}]
                    </span>
                  </button>
                  {onSaveDataset && !meta.savedToDb && (
                    <button
                      type="button"
                      onClick={() => void handleSaveLayerToDb(ds.id)}
                      title="Save reprojected Tanzania CRS layer to Workspace Database"
                      className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
                    >
                      <Database className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeUploadedLayer(ds.id)}
                    title="Remove layer cleanly from 3D analysis"
                    className="text-rose-400 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}

            {datasets
              .filter((d) => d.visibleOnMap !== false)
              .map((ds) => {
                const visible = !hiddenDatasetIds[ds.id];
                return (
                  <button
                    key={ds.id}
                    type="button"
                    onClick={() => toggleDatasetVisibility(ds.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] cursor-pointer ${
                      visible
                        ? 'bg-sky-950/50 border-sky-700/70 text-sky-100'
                        : 'bg-slate-950 border-slate-800 text-slate-500 line-through'
                    }`}
                  >
                    {visible ? <Eye className="w-3 h-3 text-sky-400" /> : <EyeOff className="w-3 h-3" />}
                    <span className="truncate max-w-[160px]">DB: {ds.name} ({ds.featureCount})</span>
                  </button>
                );
              })}
          </div>
        </div>
      </div>

      {/* Main ArcGIS Pro / QGIS 3D Scene & Toolbar */}
      <div className="bg-slate-900/95 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Mountain className="w-4 h-4 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                ArcGIS / QGIS Pro 3D Terrain, Watershed &amp; Spatial Risk Scene
              </h3>
              <p className="text-[11px] text-slate-400">
                Drag to orbit · Scroll to zoom · Right-drag to pan · Click terrain/pins to Identify or Measure 3D Line-of-Sight
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setToolMode('inspect')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                  toolMode === 'inspect' ? 'bg-emerald-700 text-white font-semibold' : 'text-slate-300'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>Identify 3D</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setToolMode('transect');
                  setTransectPoints([]);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                  toolMode === 'transect' ? 'bg-amber-600 text-white font-semibold' : 'text-slate-300'
                }`}
              >
                <Ruler className="w-3.5 h-3.5" />
                <span>3D Cross-Section / LoS</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void fetchDemGrid(selectedExtent)}
              disabled={loadingDem}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingDem ? 'animate-spin' : ''}`} />
              <span>Refresh DEM</span>
            </button>
            <button
              type="button"
              onClick={handleResetView}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
            <button
              type="button"
              onClick={handleExportPng}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>3D PNG</span>
            </button>
            <button
              type="button"
              onClick={handleExportTanzaniaCrsGeoJson}
              disabled={allVisibleDatasets.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-600 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>TZ CRS GeoJSON</span>
            </button>
            <button
              type="button"
              onClick={handleExport3DAnalysisCsv}
              disabled={!terrainAnalysisStats}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Metrics CSV</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-slate-800">
          <div className="md:col-span-2">
            <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
              Target Study Area / Uploaded 3D Layer Extent
            </label>
            <select
              value={selectedExtentId}
              onChange={(e) => setSelectedExtentId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
            >
              {extentOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  [{opt.group}] {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
              Pro 3D Surface Analysis Shader
            </label>
            <select
              value={colorMode}
              onChange={(e) => setColorMode(e.target.value as TerrainColorMode)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
            >
              <option value="hypsometric">Hypsometric Elevation Relief</option>
              <option value="contours">Hypsometric + Iso-Contour Lines</option>
              <option value="slope">Metric Slope Steepness (° Heatmap)</option>
              <option value="aspect">Terrain Aspect (Compass Facing)</option>
              <option value="risk">Protected-Area 0–5 / 5–10 km Risk</option>
              <option value="wireframe">Topographic Wireframe Mesh</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                Vertical {exaggeration.toFixed(1)}×
              </label>
              <input
                type="range"
                min={1}
                max={8}
                step={0.5}
                value={exaggeration}
                onChange={(e) => setExaggeration(Number(e.target.value))}
                className="w-full accent-emerald-500 mt-1.5"
              />
            </div>
            {colorMode === 'contours' ? (
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                  Contour {contourIntervalM} m
                </label>
                <input
                  type="range"
                  min={25}
                  max={300}
                  step={25}
                  value={contourIntervalM}
                  onChange={(e) => setContourIntervalM(Number(e.target.value))}
                  className="w-full accent-cyan-400 mt-1.5"
                />
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                  Sun {sunAngleDeg}°
                </label>
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={10}
                  value={sunAngleDeg}
                  onChange={(e) => setSunAngleDeg(Number(e.target.value))}
                  className="w-full accent-amber-400 mt-1.5"
                />
              </div>
            )}
          </div>
        </div>

        {/* Unobstructed 3D WebGL Viewport (Zero HUD occlusion over center canvas, zero backdrop-blur) */}
        <div className="relative rounded-xl overflow-hidden border border-slate-800 bg-slate-950 h-[480px]">
          {webglError ? (
            <div className="h-full flex items-center justify-center text-xs text-amber-300 p-6 text-center">
              {webglError}
            </div>
          ) : (
            <div
              ref={containerRef}
              onClick={handleViewportClick}
              className={`w-full h-full ${
                toolMode === 'transect' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
              }`}
            />
          )}

          {loadingDem && (
            <div className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-emerald-300 pointer-events-none">
              Sampling 3D elevation surface…
            </div>
          )}

          {toolMode === 'transect' && (
            <div className="absolute top-3 right-3 px-3 py-1.5 rounded-lg bg-amber-950 border border-amber-700 text-xs text-amber-200 pointer-events-none">
              {transectPoints.length === 0
                ? 'Click Start Point (A) on 3D terrain'
                : transectPoints.length === 1
                  ? 'Click End Point (B) for 3D Line-of-Sight Profile'
                  : 'Profile complete · Click anywhere to restart'}
            </div>
          )}
        </div>

        {/* Bottom Dock Analytics & CRS Strip (Below WebGL Canvas — Zero Overlap) */}
        {demGrid && terrainAnalysisStats && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">Elevation Relief</div>
              <div className="font-mono font-semibold text-white mt-0.5">
                {demGrid.minM}–{demGrid.maxM} m
              </div>
              <div className="text-[10px] text-emerald-400">Mean {demGrid.meanM} m · Δ {demGrid.maxM - demGrid.minM} m</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">Metric Slope &amp; TRI</div>
              <div className="font-mono font-semibold text-white mt-0.5">
                Mean {terrainAnalysisStats.meanSlopeDeg}° · Max {terrainAnalysisStats.maxSlopeDeg}°
              </div>
              <div className="text-[10px] text-amber-300">
                Steep (&ge;15°): {terrainAnalysisStats.steepPct}% · TRI {terrainAnalysisStats.triM}m
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">Dominant Aspect</div>
              <div className="font-mono font-semibold text-white mt-0.5 flex items-center gap-1">
                <Compass className="w-3.5 h-3.5 text-sky-400" />
                <span>{terrainAnalysisStats.dominantAspect}</span>
              </div>
              <div className="text-[10px] text-slate-400">
                Area: {terrainAnalysisStats.widthKm}×{terrainAnalysisStats.heightKm} km
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800">
              <div className="text-[10px] text-slate-400 uppercase">3D Buffer Exposure</div>
              <div className="font-mono font-semibold text-white mt-0.5">
                <span className="text-rose-400">{terrainAnalysisStats.buf0to5}</span> /{' '}
                <span className="text-amber-300">{terrainAnalysisStats.buf5to10}</span> /{' '}
                <span className="text-emerald-400">{terrainAnalysisStats.bufOver10}</span>
              </div>
              <div className="text-[10px] text-slate-400">0–5 / 5–10 / &gt;10 km ({terrainAnalysisStats.totalVisibleFeatures} feats)</div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 col-span-2">
              <div className="text-[10px] text-slate-400 uppercase">Active Tanzania CRS Center &amp; DEM Source</div>
              <div className="font-mono font-semibold text-emerald-300 mt-0.5 truncate">
                {terrainAnalysisStats.centerReadout.formatted}
              </div>
              <div className="text-[10px] text-slate-400">
                DEM:{' '}
                {demGrid.source === 'fused-spot-heights'
                  ? 'Copernicus + Fused Uploaded Elevation Attrs'
                  : demGrid.source === 'open-meteo-dem'
                    ? 'Open-Meteo Copernicus DEM'
                    : 'Offline Tanzania Topographic Model'}
              </div>
            </div>
          </div>
        )}

        {/* Clicked Terrain / Pin Identify Readout */}
        {terrainProbe && (
          <div className="p-3.5 rounded-xl bg-slate-950 border border-emerald-800/70 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <div className="text-[10px] font-semibold uppercase text-emerald-400">
                {terrainProbe.pinLabel || '3D Surface Raycast Identify'}
              </div>
              <div className="font-mono text-white mt-1">
                {terrainProbe.lat.toFixed(5)}°, {terrainProbe.lon.toFixed(5)}°
              </div>
              <div className="text-[11px] text-slate-400 font-mono">{terrainProbe.dmsPair}</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-slate-400">Tanzania Projected CRS</div>
              <div className="font-mono text-sky-300 mt-1 text-[11px]">{terrainProbe.tzWgsUtm}</div>
              <div className="font-mono text-indigo-300 text-[11px]">{terrainProbe.tzArcUtm}</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-slate-400">Terrain Morphometry</div>
              <div className="text-white font-semibold mt-1">
                Elev: {terrainProbe.elevationM} m · Slope: {terrainProbe.slopeDeg}°
              </div>
              <div className="text-[11px] text-slate-400">
                Aspect: {terrainProbe.aspectCardinal} ({terrainProbe.aspectDeg}°) · {terrainProbe.district}, {terrainProbe.region}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-slate-400">Reserve Proximity</div>
              <div className="text-white font-medium mt-1 truncate">{terrainProbe.nearestReserve}</div>
              <div className="text-[11px] text-amber-300">
                {terrainProbe.reserveDistKm !== null ? `${terrainProbe.reserveDistKm} km · ` : ''}
                {terrainProbe.bufferTier}
              </div>
            </div>
          </div>
        )}

        {/* 3D Cross-Section & Line-of-Sight Profile Chart */}
        {transectProfile.length >= 2 && (
          <div className="p-3.5 rounded-xl bg-slate-950 border border-amber-800/70 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-amber-300">
                3D Terrain Cross-Section &amp; Line-of-Sight Profile ({transectProfile[transectProfile.length - 1].distKm} km)
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] text-slate-300">
                <span>
                  LoS Status:{' '}
                  <strong className={transectProfile.some((p) => p.obstructed) ? 'text-rose-400' : 'text-emerald-400'}>
                    {transectProfile.some((p) => p.obstructed) ? 'OBSTRUCTED RIDGE' : 'CLEAR LINE-OF-SIGHT'}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={handleExportTransectCsv}
                  className="px-2 py-0.5 rounded bg-emerald-800 hover:bg-emerald-700 text-white cursor-pointer"
                >
                  Export Profile CSV
                </button>
                <button
                  type="button"
                  onClick={() => setTransectPoints([])}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  Clear Profile
                </button>
              </div>
            </div>
            <svg viewBox="0 0 600 120" className="w-full h-28 bg-slate-900/70 rounded-lg border border-slate-800">
              {(() => {
                const minE = Math.min(...transectProfile.map((p) => Math.min(p.elevationM, p.losHeightM))) - 20;
                const maxE = Math.max(...transectProfile.map((p) => Math.max(p.elevationM, p.losHeightM))) + 20;
                const spanE = Math.max(40, maxE - minE);
                const maxD = Math.max(0.01, transectProfile[transectProfile.length - 1].distKm);
                const toX = (d: number) => 20 + (d / maxD) * 560;
                const toY = (el: number) => 105 - ((el - minE) / spanE) * 85;
                const polyPts = [
                  `${toX(0)},105`,
                  ...transectProfile.map((p) => `${toX(p.distKm)},${toY(p.elevationM)}`),
                  `${toX(maxD)},105`,
                ].join(' ');
                const losLine = transectProfile.map((p) => `${toX(p.distKm)},${toY(p.losHeightM)}`).join(' ');
                return (
                  <>
                    <polygon points={polyPts} fill="rgba(16, 185, 129, 0.25)" stroke="#10b981" strokeWidth="2" />
                    <polyline
                      points={losLine}
                      fill="none"
                      stroke={transectProfile.some((p) => p.obstructed) ? '#f43f5e' : '#facc15'}
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />
                  </>
                );
              })()}
            </svg>
          </div>
        )}
      </div>
    </div>
  );
};
