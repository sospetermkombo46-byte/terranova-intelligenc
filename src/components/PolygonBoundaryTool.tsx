import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Hexagon,
  Image as ImageIcon,
  Layers,
  MapPin,
  Package,
  Palette,
  Redo2,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import type {
  CartographicBrandingOptions,
  CartographicTemplatePreset,
  ClimateObservation,
  ComputedDistrictRisk,
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  MapGenerationConfig,
  PolygonSymbologyConfig,
  ProtectedAreaFeature,
  RiverBasinFeature,
  RiskThresholds,
  RiskWeights,
} from '../types/grmas.ts';
import {
  buildMergedBoundingPolygon,
  clusterPointsSpatially,
  computePolygonAreaKm2,
  computePolygonCentroid,
  computePolygonPerimeterKm,
  findDistrictForPoint,
  formatCoordinateAsDms,
  wgs84ToUtm,
  type MergedBoundingPolygonResult,
} from '../gis/spatialMath.ts';
import {
  exportAnalyzedFeaturesXlsx,
  exportDatasetAsGpx,
  exportDatasetAsKml,
  exportPolygonsAsShapefileZip,
  parseCsvText,
  runAutomatedImportAnalysis,
  triggerDownload,
  type ImportPreviewResult,
} from '../gis/importers.ts';
import { generateRiskBufferMapPng } from '../gis/mapGenerator.ts';
import {
  LayerValidationGate,
  type LayerValidationFix,
} from './LayerValidationGate.tsx';
import { MapLayoutConfigPanel } from './MapLayoutConfigPanel.tsx';
import {
  InteractivePolygonEditor,
  type DrawnQgisPolygon,
} from './InteractivePolygonEditor.tsx';
import { CartographicBrandingPanel } from './CartographicBrandingPanel.tsx';

interface PolygonBoundaryToolProps {
  districts: DistrictFeature[];
  computedDistricts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins: RiverBasinFeature[];
  weights: RiskWeights;
  thresholds: RiskThresholds;
  climateCache: Record<string, ClimateObservation>;
  branding: CartographicBrandingOptions;
  onBrandingChange: (next: CartographicBrandingOptions) => void;
  onlineMode?: boolean;
  token?: string;
  datasets?: DatasetRecord[];
  onOfficialLayersSynced?: () => Promise<void>;
  templates?: CartographicTemplatePreset[];
  onSaveTemplate?: (tpl: {
    name: string;
    description: string;
    branding: CartographicBrandingOptions;
    mapConfig?: Partial<MapGenerationConfig>;
  }) => Promise<void>;
  onDeleteTemplate?: (id: string) => Promise<void>;
  onSaveDataset: (dataset: Omit<DatasetRecord, 'id' | 'createdAt'>) => Promise<DatasetRecord | null>;
  onLocate: (lat: number, lon: number, label: string) => void;
}

interface WorkspaceSnapshot {
  polyMapConfig: MapGenerationConfig;
  manualRingOverride: number[][] | null;
  drawnPolygons: DrawnQgisPolygon[];
  digitizedMode: boolean;
  concavity: number;
  spatialClusterKm: number;
  padKm: number;
  groupColumn: string;
}

interface SavedQgisProject {
  id: string;
  name: string;
  savedAt: string;
  mapName: string;
  csvSourceName: string | null;
  rawCsvInput: string;
  snapshot: WorkspaceSnapshot;
}

const QGIS_PROJECTS_STORAGE_KEY = 'terranova_qgis_saved_projects_v1';

const SAMPLE_POLYGON_POINTS_CSV = `point_id,site_name,block,latitude,longitude,crop_type
PT-01,Kilombero North Beacon,North Sector,-8.1640,36.4120,Irrigated Rice
PT-02,Kilombero East Ridge,North Sector,-8.1795,36.4980,Irrigated Rice
PT-03,Kiberege Boundary Corner,North Sector,-8.1410,36.4620,Mixed Maize
PT-04,Mofu South Corner,South Sector,-8.2520,36.4790,Riparian Agroforestry
PT-05,Signali West Peg,South Sector,-8.2410,36.3860,Smallholder Cane
PT-06,Ifakara Central Gauge,Central,-8.1980,36.4410,Hydrology Station
PT-07,Lumemo River Bend,South Sector,-8.2190,36.5190,Floodplain Buffer
PT-08,Mbingu Outer Marker,North Sector,-8.1530,36.3740,Forest Edge
PT-09,Mangula West Point,North Sector,-8.1710,36.4350,Agroforestry
PT-10,Kibaoni South Peg,South Sector,-8.2290,36.4490,Paddy Rice`;

const DEFAULT_SYMBOLOGY: PolygonSymbologyConfig = {
  fillColor: '#10b981',
  strokeColor: '#065f46',
  fillOpacity: 0.22,
  strokeWidth: 3,
  dashPattern: 'solid',
  showVertices: true,
};

const DEFAULT_POLYGON_MAP_CONFIG: MapGenerationConfig = {
  includedProtectedCategories: [],
  adminLevel: 'Regional+District',
  zoomMode: 'highest',
  showGrid: true,
  mapCategoryMode: 'combined',
  showRivers: false,
  customInterestLayers: [],
  onlySelectedAdmin: false,
  selectedRegions: [],
  selectedDistrictIds: [],
  colorByRegion: true,
  regionPalette: 'cartographic-atlas',
  showCenterNames: true,
  includeCsvLayer: true,
  polygonSymbology: DEFAULT_SYMBOLOGY,
};

function loadSavedQgisProjects(): SavedQgisProject[] {
  try {
    const raw = window.localStorage.getItem(QGIS_PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedQgisProject[]) : [];
  } catch {
    return [];
  }
}

export const PolygonBoundaryTool: React.FC<PolygonBoundaryToolProps> = ({
  districts,
  computedDistricts,
  protectedAreas,
  riverBasins,
  weights,
  thresholds,
  climateCache,
  branding,
  onBrandingChange,
  onlineMode = true,
  token,
  datasets = [],
  onOfficialLayersSynced,
  templates = [],
  onSaveTemplate,
  onDeleteTemplate,
  onSaveDataset,
  onLocate,
}) => {
  const [mapName, setMapName] = useState('');
  const [csvSourceName, setCsvSourceName] = useState<string | null>(null);
  const [rawCsvInput, setRawCsvInput] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);

  // Staged import for professional Click -> Pause to Fix Errors -> Proceed gate
  const [stagedImport, setStagedImport] = useState<{
    sourceLabel: string;
    preview: ImportPreviewResult;
  } | null>(null);
  const [parsedImport, setParsedImport] = useState<ImportPreviewResult | null>(null);

  // Flexible digitized polygon + spatial clustering + QGIS drawn polygons
  const [digitizedMode, setDigitizedMode] = useState<boolean>(true);
  const [concavity, setConcavity] = useState<number>(2.1);
  const [spatialClusterKm, setSpatialClusterKm] = useState<number>(12);
  const [padKm, setPadKm] = useState<number>(0.25);
  const [groupColumn, setGroupColumn] = useState<string>('');
  const [drawnPolygons, setDrawnPolygons] = useState<DrawnQgisPolygon[]>([]);
  const [showCartography, setShowCartography] = useState(false);
  const [showSymbology, setShowSymbology] = useState(false);
  const [showSavedProjects, setShowSavedProjects] = useState(false);

  const [polyMapConfig, setPolyMapConfig] = useState<MapGenerationConfig>(
    DEFAULT_POLYGON_MAP_CONFIG
  );
  const [manualRingOverride, setManualRingOverride] = useState<number[][] | null>(null);

  // Undo / Redo History Stacks for the entire QGIS Map Creation Studio
  const [undoStack, setUndoStack] = useState<WorkspaceSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<WorkspaceSnapshot[]>([]);

  const [savedProjects, setSavedProjects] = useState<SavedQgisProject[]>(() =>
    loadSavedQgisProjects()
  );

  const [syncingShp, setSyncingShp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exportingShp, setExportingShp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [generatedResult, setGeneratedResult] = useState<{
    mapName: string;
    dataset: DatasetRecord | null;
    geometryResult: MergedBoundingPolygonResult | null;
    mapDataUrl: string;
    mapBlob: Blob;
    generatedAt: string;
  } | null>(null);
  const [activeViewTab, setActiveViewTab] = useState<'map' | 'vector' | 'leaflet-edit'>(
    'leaflet-edit'
  );

  // Clear stale generated map preview immediately if any layer, polygon, or CSV point is removed or toggled before regenerating
  useEffect(() => {
    setGeneratedResult(null);
    setActiveViewTab((prev) => (prev === 'map' ? 'leaflet-edit' : prev));
  }, [
    polyMapConfig,
    drawnPolygons,
    manualRingOverride,
    parsedImport,
    mapName,
    padKm,
    groupColumn,
    digitizedMode,
    spatialClusterKm,
  ]);

  const captureSnapshot = useCallback(
    (): WorkspaceSnapshot => ({
      polyMapConfig: structuredClone(polyMapConfig),
      manualRingOverride: manualRingOverride ? structuredClone(manualRingOverride) : null,
      drawnPolygons: structuredClone(drawnPolygons),
      digitizedMode,
      concavity,
      spatialClusterKm,
      padKm,
      groupColumn,
    }),
    [
      polyMapConfig,
      manualRingOverride,
      drawnPolygons,
      digitizedMode,
      concavity,
      spatialClusterKm,
      padKm,
      groupColumn,
    ]
  );

  const applySnapshot = useCallback((snap: WorkspaceSnapshot) => {
    setPolyMapConfig(snap.polyMapConfig);
    setManualRingOverride(snap.manualRingOverride);
    setDrawnPolygons(snap.drawnPolygons);
    setDigitizedMode(snap.digitizedMode);
    setConcavity(snap.concavity);
    setSpatialClusterKm(snap.spatialClusterKm);
    setPadKm(snap.padKm);
    setGroupColumn(snap.groupColumn);
  }, []);

  const pushHistory = useCallback(() => {
    const snap = captureSnapshot();
    setUndoStack((prev) => [...prev.slice(-29), snap]);
    setRedoStack([]);
  }, [captureSnapshot]);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prevSnap = undoStack[undoStack.length - 1];
    const currentSnap = captureSnapshot();
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-29), currentSnap]);
    applySnapshot(prevSnap);
    setStatusMessage('Undid last map studio change.');
  }, [undoStack, captureSnapshot, applySnapshot]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const nextSnap = redoStack[redoStack.length - 1];
    const currentSnap = captureSnapshot();
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s.slice(-29), currentSnap]);
    applySnapshot(nextSnap);
    setStatusMessage('Redid map studio change.');
  }, [redoStack, captureSnapshot, applySnapshot]);

  // Invalidate any previously rendered map output whenever layers, points, or config change
  useEffect(() => {
    setGeneratedResult(null);
    setActiveViewTab((prev) => (prev === 'map' ? 'leaflet-edit' : prev));
  }, [polyMapConfig, drawnPolygons, manualRingOverride, parsedImport, mapName, padKm, groupColumn, digitizedMode, spatialClusterKm]);

  // Keyboard Undo/Redo shortcuts (Ctrl+Z / Ctrl+Y / Cmd+Shift+Z)
  const undoRef = useRef(handleUndo);
  const redoRef = useRef(handleRedo);
  undoRef.current = handleUndo;
  redoRef.current = handleRedo;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoRef.current();
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        redoRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const updateMapConfigWithHistory = (next: MapGenerationConfig) => {
    pushHistory();
    setPolyMapConfig(next);
  };

  const updateSymbology = (patch: Partial<PolygonSymbologyConfig>) => {
    pushHistory();
    setPolyMapConfig((prev) => ({
      ...prev,
      polygonSymbology: {
        ...(prev.polygonSymbology ?? DEFAULT_SYMBOLOGY),
        ...patch,
      },
    }));
  };

  const pointFeatures = useMemo(
    () => (parsedImport?.validFeatures ?? []).filter((f) => f.geometry.type === 'Point'),
    [parsedImport]
  );

  const includeCsvOnMap = polyMapConfig.includeCsvLayer !== false;

  const candidateGroupColumns = useMemo(() => {
    if (!parsedImport) return [];
    const excluded = new Set([
      'lat',
      'latitude',
      'lon',
      'lng',
      'long',
      'longitude',
      'x',
      'y',
      'easting',
      'northing',
      'coordinates',
    ]);
    return parsedImport.originalHeaders.filter((h) => !excluded.has(h.trim().toLowerCase()));
  }, [parsedImport]);

  // Live flexible digitized polygon geometry + spatial clusters
  const liveGeometry = useMemo<MergedBoundingPolygonResult | null>(() => {
    if (!includeCsvOnMap || pointFeatures.length === 0) return null;
    const pts: Array<[number, number]> = pointFeatures.map((f) => {
      const [lon, lat] = f.geometry.coordinates as [number, number];
      return [lon, lat];
    });

    let groups: Array<{ name: string; points: Array<[number, number]> }> | undefined;
    if (groupColumn === '__spatial_clusters__') {
      const clusters = clusterPointsSpatially(pts, Math.max(0.5, spatialClusterKm));
      if (clusters.length > 0) {
        groups = clusters.map((c) => ({ name: c.name, points: c.points }));
      }
    } else if (groupColumn) {
      const byGroup = new Map<string, Array<[number, number]>>();
      pointFeatures.forEach((f) => {
        const key = String(f.properties[groupColumn] ?? 'Ungrouped').trim() || 'Ungrouped';
        const list = byGroup.get(key) ?? [];
        const [lon, lat] = f.geometry.coordinates as [number, number];
        list.push([lon, lat]);
        byGroup.set(key, list);
      });
      if (byGroup.size > 0) {
        groups = [...byGroup.entries()].map(([name, gPts]) => ({ name, points: gPts }));
      }
    } else {
      const clusters = clusterPointsSpatially(pts, Math.max(1, spatialClusterKm));
      if (clusters.length > 1) {
        groups = clusters.map((c) => ({ name: c.name, points: c.points }));
      }
    }

    const autoResult = buildMergedBoundingPolygon(pts, padKm, groups, {
      digitized: digitizedMode,
      concavity,
    });
    if (!autoResult) return null;
    if (!manualRingOverride || manualRingOverride.length < 4) {
      return autoResult;
    }
    const editedGeom = { type: 'Polygon' as const, coordinates: [manualRingOverride] };
    const areaKm2 = Number(computePolygonAreaKm2(editedGeom).toFixed(4));
    const perimeterKm = Number(computePolygonPerimeterKm(editedGeom).toFixed(3));
    const centroid = computePolygonCentroid(editedGeom);
    const lons = manualRingOverride.map((c) => c[0]);
    const lats = manualRingOverride.map((c) => c[1]);
    return {
      ...autoResult,
      mergedGeometry: editedGeom,
      areaKm2,
      areaHectares: Number((areaKm2 * 100).toFixed(2)),
      perimeterKm,
      vertexCount: Math.max(3, manualRingOverride.length - 1),
      centroid,
      utmCentroid: wgs84ToUtm(centroid[0], centroid[1]),
      bounds: {
        minLat: Math.min(...lats),
        maxLat: Math.max(...lats),
        minLon: Math.min(...lons),
        maxLon: Math.max(...lons),
      },
    };
  }, [
    includeCsvOnMap,
    pointFeatures,
    padKm,
    groupColumn,
    digitizedMode,
    concavity,
    spatialClusterKm,
    manualRingOverride,
  ]);

  // Auto-select districts & regions that correspond to the uploaded CSV points
  const handleAutoSelectMatchingDistricts = () => {
    if (pointFeatures.length === 0) {
      setError('Load CSV points or select an existing app dataset first to detect matching districts.');
      return;
    }
    const matchedDistrictIds = new Set<string>();
    const matchedRegions = new Set<string>();
    for (const f of pointFeatures) {
      if (f.geometry.type !== 'Point') continue;
      const [lon, lat] = f.geometry.coordinates;
      const hit = findDistrictForPoint(lat, lon, districts);
      if (hit.district) {
        matchedDistrictIds.add(hit.district.properties.id);
        matchedRegions.add(hit.district.properties.region);
      }
    }
    if (matchedDistrictIds.size === 0) {
      setError('No Tanzania districts intersected the loaded point coordinates.');
      return;
    }
    pushHistory();
    setPolyMapConfig((prev) => ({
      ...prev,
      onlySelectedAdmin: true,
      selectedDistrictIds: [...matchedDistrictIds],
      selectedRegions: [...matchedRegions],
      colorByRegion: true,
      showCenterNames: true,
    }));
    setStatusMessage(
      `Selected ${matchedDistrictIds.size} matching district(s) across ${matchedRegions.size} region(s) with centered names & distinct region colors.`
    );
  };

  // Load an already-imported dataset from the app into Polygon Studio
  const handleLoadAppDataset = (datasetId: string) => {
    const ds = datasets.find((d) => d.id === datasetId);
    if (!ds) return;
    const pts = ds.features.filter((f) => f.geometry.type === 'Point');
    if (pts.length === 0) {
      setError(`Dataset "${ds.name}" has no Point coordinates to build a boundary from.`);
      return;
    }
    const summary = runAutomatedImportAnalysis(
      pts,
      districts,
      protectedAreas,
      weights,
      thresholds,
      climateCache,
      ds.source
    );
    const hdrs = ds.originalHeaders ?? Object.keys(pts[0].properties ?? {});
    const preview: ImportPreviewResult = {
      format: 'CSV',
      suggestedName: ds.name,
      headers: hdrs,
      outsideTanzaniaCount: 0,
      rawRowCount: pts.length,
      validFeatures: pts,
      invalidRows: [],
      duplicateCount: 0,
      warnings: [],
      originalHeaders: hdrs,
      allPreservedRows: ds.allPreservedRows ?? pts.map((f) => ({ ...f.properties })),
      previewRows: pts.slice(0, 15).map((f) => ({ ...f.properties })),
      analysis: summary,
    };
    pushHistory();
    setParsedImport(preview);
    setManualRingOverride(null);
    setCsvSourceName(ds.name);
    if (!mapName.trim()) setMapName(`${ds.name} — Cartographic Map`);
    setPolyMapConfig((prev) => ({ ...prev, includeCsvLayer: true }));
    setStatusMessage(`Loaded ${pts.length} points from app dataset "${ds.name}".`);
  };

  // One-click live sync of official Tanzania SHP layers (HDX Districts + RCMRD Forest & Game Reserves)
  const handleSyncOfficialShpLayers = async () => {
    if (!token) {
      setError('Sign in required to sync official Tanzania shapefile layers.');
      return;
    }
    setSyncingShp(true);
    setError(null);
    try {
      const res = await fetch('/api/official-layers/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ target: 'all' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not sync official Tanzania shapefiles.');
        return;
      }
      if (onOfficialLayersSynced) await onOfficialLayersSynced();
      setStatusMessage(
        'Synced official Tanzania Districts (HDX) & Forest/Game Reserves (RCMRD). Previous snapshots archived in the Locked Vault.'
      );
    } catch {
      setError('Network error while syncing official Tanzania shapefile layers.');
    } finally {
      setSyncingShp(false);
    }
  };

  // Save / Load / Export / Import QGIS Map Project
  const handleSaveProject = () => {
    const cleanName = mapName.trim() || `QGIS Map Project ${new Date().toLocaleDateString()}`;
    const project: SavedQgisProject = {
      id: `qgis-proj-${Date.now()}`,
      name: cleanName,
      savedAt: new Date().toISOString(),
      mapName: cleanName,
      csvSourceName,
      rawCsvInput,
      snapshot: captureSnapshot(),
    };
    const next = [project, ...savedProjects.filter((p) => p.name !== cleanName)].slice(0, 20);
    setSavedProjects(next);
    try {
      window.localStorage.setItem(QGIS_PROJECTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    setStatusMessage(`Saved QGIS map project "${cleanName}" locally (Undo/Redo & all layers preserved).`);
  };

  const handleExportProjectFile = () => {
    const cleanName = mapName.trim() || 'terranova_qgis_project';
    const project: SavedQgisProject = {
      id: `qgis-proj-${Date.now()}`,
      name: cleanName,
      savedAt: new Date().toISOString(),
      mapName: cleanName,
      csvSourceName,
      rawCsvInput,
      snapshot: captureSnapshot(),
    };
    triggerDownload(
      new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }),
      `${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.tnqgis.json`
    );
  };

  const handleLoadProject = (proj: SavedQgisProject) => {
    pushHistory();
    setMapName(proj.mapName);
    setCsvSourceName(proj.csvSourceName);
    setRawCsvInput(proj.rawCsvInput);
    if (proj.rawCsvInput.trim()) {
      try {
        const res = parseCsvText(
          proj.rawCsvInput,
          proj.csvSourceName || 'saved_project.csv',
          districts,
          false,
          protectedAreas,
          weights,
          thresholds,
          climateCache
        );
        setParsedImport(res);
      } catch {
        // Keep map layers even if CSV text was empty
      }
    } else {
      setParsedImport(null);
    }
    applySnapshot(proj.snapshot);
    setShowSavedProjects(false);
    setStatusMessage(`Loaded saved QGIS project "${proj.name}".`);
  };

  const handleImportProjectFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as SavedQgisProject;
      if (!parsed || !parsed.snapshot || !parsed.snapshot.polyMapConfig) {
        setError('Invalid TerraNova QGIS project file (.tnqgis.json).');
        return;
      }
      handleLoadProject(parsed);
    } catch {
      setError('Could not parse project file.');
    }
  };

  const handleDeleteProject = (id: string) => {
    const next = savedProjects.filter((p) => p.id !== id);
    setSavedProjects(next);
    try {
      window.localStorage.setItem(QGIS_PROJECTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const stageCsvText = (text: string, sourceLabel: string) => {
    setError(null);
    setStatusMessage(null);
    try {
      const res = parseCsvText(
        text,
        sourceLabel,
        districts,
        false,
        protectedAreas,
        weights,
        thresholds,
        climateCache
      );
      if (res.rawRowCount === 0) {
        setError('No rows detected in the CSV input.');
        return;
      }
      setStagedImport({ sourceLabel, preview: res });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse CSV coordinates.');
    }
  };

  const handleApplyStagedCoordinateFixes = (fixes: LayerValidationFix[]) => {
    if (!stagedImport) return;
    const fixByRow = new Map<number, LayerValidationFix>();
    fixes.forEach((fx) => fixByRow.set(fx.rowNumber, fx));

    const prev = stagedImport.preview;
    const nextValidFeatures = [...prev.validFeatures];
    const remainingInvalid = prev.invalidRows.filter((row) => !fixByRow.has(row.rowNumber));

    const nextPreserved = prev.allPreservedRows.map((row) => {
      const rn = Number(row.GRMAS_Row_Number);
      const fx = fixByRow.get(rn);
      if (!fx) return row;

      const updatedProps: Record<string, string | number | boolean | null> = {
        ...row,
        GRMAS_Status: 'VALID (REPAIRED)',
        GRMAS_Validation_Note: 'Repaired in Validation Gate',
        GRMAS_Lat_DD: Number(fx.lat.toFixed(6)),
        GRMAS_Lon_DD: Number(fx.lon.toFixed(6)),
        GRMAS_Lat_DMS: fx.dmsLat,
        GRMAS_Lon_DMS: fx.dmsLon,
        GRMAS_Coordinates_DMS: `${fx.dmsLat}, ${fx.dmsLon}`,
      };
      nextValidFeatures.push({
        type: 'Feature',
        properties: updatedProps,
        geometry: { type: 'Point', coordinates: [fx.lon, fx.lat] },
      });
      return updatedProps;
    });

    const summary = runAutomatedImportAnalysis(
      nextValidFeatures,
      districts,
      protectedAreas,
      weights,
      thresholds,
      climateCache,
      'CSV Point Bounding Studio (Repaired Coordinates)'
    );

    setStagedImport({
      sourceLabel: stagedImport.sourceLabel,
      preview: {
        ...prev,
        validFeatures: nextValidFeatures,
        invalidRows: remainingInvalid,
        allPreservedRows: nextPreserved,
        previewRows: nextPreserved.slice(0, 15),
        analysis: summary,
      },
    });
  };

  const handleProceedStagedPoints = () => {
    if (!stagedImport) return;
    const pts = stagedImport.preview.validFeatures.filter((f) => f.geometry.type === 'Point');
    if (pts.length === 0) {
      setError('No valid point coordinates remain after validation.');
      return;
    }
    pushHistory();
    setParsedImport(stagedImport.preview);
    setManualRingOverride(null);
    setCsvSourceName(stagedImport.sourceLabel);
    setStagedImport(null);
    setPolyMapConfig((prev) => ({ ...prev, includeCsvLayer: true }));
    setActiveViewTab('leaflet-edit');
    const firstCoords = pts[0].geometry.coordinates as [number, number];
    setStatusMessage(
      `Loaded ${pts.length} validated point coordinates (${formatCoordinateAsDms(
        firstCoords[1],
        firstCoords[0]
      ).dmsPair}...) into QGIS Polygon Studio.`
    );
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setRawCsvInput(text);
    stageCsvText(text, file.name);
  };

  const handleLoadSample = () => {
    setRawCsvInput(SAMPLE_POLYGON_POINTS_CSV);
    stageCsvText(SAMPLE_POLYGON_POINTS_CSV, 'kilombero_survey_points.csv');
    if (!mapName.trim()) {
      setMapName('Kilombero Digitized Cluster Boundary Map');
    }
  };

  // Can build with CSV points, OR with Drawn Polygons, OR with Selected Regions/Districts/SHP/Shared-Link layers!
  const hasAdministrativeOrLayerContent =
    Boolean(polyMapConfig.onlySelectedAdmin && ((polyMapConfig.selectedRegions?.length ?? 0) > 0 || (polyMapConfig.selectedDistrictIds?.length ?? 0) > 0)) ||
    (polyMapConfig.includedProtectedCategories?.length ?? 0) > 0 ||
    (polyMapConfig.customInterestLayers?.some((l) => l.enabled) ?? false) ||
    drawnPolygons.length > 0 ||
    !includeCsvOnMap;

  const readyToBuild =
    Boolean(mapName.trim()) &&
    !busy &&
    ((includeCsvOnMap && Boolean(liveGeometry)) || hasAdministrativeOrLayerContent);

  const handleOneClickBuildAndGenerateMap = async () => {
    const cleanName = mapName.trim();
    if (!cleanName) {
      setError('Enter a Map Name before creating the map.');
      return;
    }

    setError(null);
    setStatusMessage(null);
    setBusy(true);

    try {
      const combinedFeatures: DatasetFeature[] = [];

      if (includeCsvOnMap && liveGeometry) {
        combinedFeatures.push({
          type: 'Feature',
          properties: {
            name: `${cleanName} — Digitized Merged Boundary`,
            _grmasMergedBoundary: true,
            geometry_style: digitizedMode ? 'Flexible Digitized Concave Hull' : 'Convex Envelope',
            area_km2: liveGeometry.areaKm2,
            area_hectares: liveGeometry.areaHectares,
            perimeter_km: liveGeometry.perimeterKm,
            bounded_points: liveGeometry.enclosedPointCount,
            merged_groups: liveGeometry.groupPolygons.length || 1,
            vertices: liveGeometry.vertexCount,
            utm_centroid: `${liveGeometry.utmCentroid.epsg} E${Math.round(liveGeometry.utmCentroid.easting)} N${Math.round(liveGeometry.utmCentroid.northing)}`,
          },
          geometry: liveGeometry.mergedGeometry,
        });

        liveGeometry.groupPolygons.forEach((g) => {
          combinedFeatures.push({
            type: 'Feature',
            properties: {
              name: `${g.groupName} Digitized Polygon`,
              _grmasGroupPolygon: true,
              group: g.groupName,
              point_count: g.pointCount,
              area_km2: g.areaKm2,
              perimeter_km: g.perimeterKm,
            },
            geometry: g.geometry,
          });
        });

        pointFeatures.forEach((f) => {
          combinedFeatures.push({ ...f, properties: { ...f.properties } });
        });
      }

      // Include any QGIS-drawn polygons
      drawnPolygons.forEach((dp) => {
        const geom = { type: 'Polygon' as const, coordinates: [dp.ring] };
        const areaKm2 = Number(computePolygonAreaKm2(geom).toFixed(4));
        const perimeterKm = Number(computePolygonPerimeterKm(geom).toFixed(3));
        combinedFeatures.push({
          type: 'Feature',
          properties: {
            name: dp.name,
            _grmasMergedBoundary: !liveGeometry,
            _grmasGroupPolygon: Boolean(liveGeometry),
            area_km2: areaKm2,
            area_hectares: Number((areaKm2 * 100).toFixed(2)),
            perimeter_km: perimeterKm,
            source: 'QGIS Interactive Draw Tool',
          },
          geometry: geom,
        });
      });

      let datasetForMap: DatasetRecord | null = null;
      let subtitleDetail = '';

      if (combinedFeatures.length > 0) {
        const summary = runAutomatedImportAnalysis(
          combinedFeatures,
          districts,
          protectedAreas,
          weights,
          thresholds,
          climateCache,
          'QGIS Polygon & Cartography Studio'
        );

        const payload: Omit<DatasetRecord, 'id' | 'createdAt'> = {
          name: cleanName,
          format: parsedImport ? 'CSV' : 'GeoJSON',
          category: 'Boundaries',
          featureCount: combinedFeatures.length,
          crs: 'EPSG:4326 (WGS84)',
          source: `QGIS Polygon Studio (${csvSourceName || 'Interactive Vector'})`,
          observedDate: new Date().toISOString().slice(0, 10),
          uncertaintyNote: liveGeometry
            ? `Digitized polygon bounding ${liveGeometry.enclosedPointCount} points (${liveGeometry.areaKm2} km² / ${liveGeometry.areaHectares} ha) + ${drawnPolygons.length} drawn polygon(s).`
            : `${drawnPolygons.length} QGIS-drawn polygon(s) over Tanzania official SHP boundaries.`,
          visibleOnMap: true,
          color: polyMapConfig.polygonSymbology?.strokeColor || '#065f46',
          duplicatesRemoved: parsedImport?.duplicateCount ?? 0,
          validationWarnings: parsedImport?.warnings ?? [],
          features: combinedFeatures,
          originalHeaders: parsedImport?.originalHeaders ?? ['name', 'area_km2', 'perimeter_km'],
          allPreservedRows:
            parsedImport?.allPreservedRows ??
            combinedFeatures.map((f) => ({ ...f.properties })),
        };

        const saved = await onSaveDataset(payload);
        datasetForMap = saved ?? {
          ...payload,
          id: `poly-${Date.now()}`,
          createdAt: new Date().toISOString(),
        };
        subtitleDetail = liveGeometry
          ? `${liveGeometry.areaKm2} km² · ${liveGeometry.enclosedPointCount} Points · ${summary.regionsDetected.join(', ') || 'Tanzania'}`
          : `${drawnPolygons.length} Drawn Boundary Feature(s) · ${summary.regionsDetected.join(', ') || 'Tanzania'}`;
      } else {
        const selCount =
          (polyMapConfig.selectedDistrictIds?.length ?? 0) +
          (polyMapConfig.selectedRegions?.length ?? 0);
        subtitleDetail = polyMapConfig.onlySelectedAdmin
          ? `Selected Administrative Focus (${selCount} unit(s)) · ${polyMapConfig.adminLevel}`
          : `Tanzania Official Administrative & Protected Layers (${polyMapConfig.adminLevel})`;
      }

      const mapBranding: CartographicBrandingOptions = {
        ...branding,
        title: cleanName,
        subtitle: branding.subtitle?.trim() || subtitleDetail,
      };

      const { blob, dataUrl } = await generateRiskBufferMapPng({
        title: cleanName,
        subtitle: mapBranding.subtitle,
        branding: mapBranding,
        thresholds,
        mapConfig: polyMapConfig,
        rawDistricts: districts,
        computedDistricts,
        protectedAreas,
        riverBasins,
        projects: [],
        waypoints: [],
        datasets: datasetForMap ? [datasetForMap] : [],
        focusDataset: datasetForMap,
        showProtectedAreas: polyMapConfig.includedProtectedCategories.length > 0,
        showProtectedBuffers: polyMapConfig.includedProtectedCategories.length > 0,
        showDistrictBoundaries: true,
        showDistrictRiskBands: false,
        showRivers: Boolean(polyMapConfig.showRivers),
        showWaypoints: false,
        showProjects: false,
        isBoundaryStudioMap: true,
      });

      setGeneratedResult({
        mapName: cleanName,
        dataset: datasetForMap,
        geometryResult: liveGeometry,
        mapDataUrl: dataUrl,
        mapBlob: blob,
        generatedAt: new Date().toISOString(),
      });
      setActiveViewTab('map');
      setStatusMessage(
        `Generated 2880×1980 cartographic map "${cleanName}" (${polyMapConfig.onlySelectedAdmin ? 'Selected Regions/Districts Only' : polyMapConfig.adminLevel}${polyMapConfig.colorByRegion !== false ? ' · Distinct Region Colors' : ''}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create map.');
    } finally {
      setBusy(false);
    }
  };

  // Interactive Vector SVG Projection Box
  const svgGeometry = useMemo(() => {
    if (!liveGeometry) return null;
    const W = 760;
    const H = 430;
    const padPx = 42;
    const { minLat, maxLat, minLon, maxLon } = liveGeometry.bounds;
    const midLat = (minLat + maxLat) / 2;
    const cosLat = Math.max(0.2, Math.cos((midLat * Math.PI) / 180));

    const spanLon = Math.max(0.008, maxLon - minLon);
    const spanLat = Math.max(0.008, maxLat - minLat);
    let bMinLon = minLon - spanLon * 0.16;
    let bMaxLon = maxLon + spanLon * 0.16;
    let bMinLat = minLat - spanLat * 0.16;
    let bMaxLat = maxLat + spanLat * 0.16;

    const plotW = W - padPx * 2;
    const plotH = H - padPx * 2;
    const ratio = plotW / plotH;
    const geoW = (bMaxLon - bMinLon) * cosLat;
    const geoH = bMaxLat - bMinLat;
    if (geoW / geoH < ratio) {
      const targetLonSpan = (geoH * ratio) / cosLat;
      const c = (bMinLon + bMaxLon) / 2;
      bMinLon = c - targetLonSpan / 2;
      bMaxLon = c + targetLonSpan / 2;
    } else {
      const targetLatSpan = geoW / ratio;
      const c = (bMinLat + bMaxLat) / 2;
      bMinLat = c - targetLatSpan / 2;
      bMaxLat = c + targetLatSpan / 2;
    }

    const toSvg = (lon: number, lat: number): [number, number] => [
      padPx + ((lon - bMinLon) / (bMaxLon - bMinLon)) * plotW,
      padPx + ((bMaxLat - lat) / (bMaxLat - bMinLat)) * plotH,
    ];

    const mergedPath =
      liveGeometry.mergedGeometry.coordinates[0]
        .map(([lon, lat], i) => {
          const [x, y] = toSvg(lon, lat);
          return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
        })
        .join(' ') + ' Z';

    const groupPaths = liveGeometry.groupPolygons.map((g) => ({
      name: g.groupName,
      pointCount: g.pointCount,
      d:
        g.geometry.coordinates[0]
          .map(([lon, lat], i) => {
            const [x, y] = toSvg(lon, lat);
            return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
          })
          .join(' ') + ' Z',
    }));

    const pts = pointFeatures.map((f, idx) => {
      const [lon, lat] = f.geometry.coordinates as [number, number];
      const [x, y] = toSvg(lon, lat);
      const label = String(
        f.properties.site_name ?? f.properties.name ?? f.properties.point_id ?? `P${idx + 1}`
      );
      return { x, y, lat, lon, label };
    });

    const vertices = liveGeometry.mergedGeometry.coordinates[0].slice(0, -1).map(([lon, lat], i) => {
      const [x, y] = toSvg(lon, lat);
      return { idx: i + 1, x, y, lat, lon };
    });

    const [cx, cy] = toSvg(liveGeometry.centroid[1], liveGeometry.centroid[0]);

    return { W, H, mergedPath, groupPaths, pts, vertices, cx, cy, bMinLon, bMaxLon, bMinLat, bMaxLat };
  }, [liveGeometry, pointFeatures]);

  const cleanFileSlug = (generatedResult?.mapName || mapName || 'qgis_boundary_map')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  const handleExportGeoJson = () => {
    if (!generatedResult?.dataset) return;
    const fc = {
      type: 'FeatureCollection',
      name: generatedResult.mapName,
      features: generatedResult.dataset.features,
    };
    triggerDownload(
      new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' }),
      `${cleanFileSlug}_digitized_polygon.geojson`
    );
  };

  const handleExportShapefileZip = async () => {
    if (!generatedResult) return;
    setExportingShp(true);
    try {
      const shpPolygons: Array<{
        name: string;
        kind: string;
        ring: number[][];
        areaKm2: number;
        perimeterKm: number;
        pointCount: number;
      }> = [];

      if (generatedResult.geometryResult) {
        const geom = generatedResult.geometryResult;
        shpPolygons.push({
          name: `${generatedResult.mapName} — Digitized Merged`,
          kind: digitizedMode ? 'Digitized Merged' : 'Merged Hull',
          ring: geom.mergedGeometry.coordinates[0] ?? [],
          areaKm2: geom.areaKm2,
          perimeterKm: geom.perimeterKm,
          pointCount: geom.enclosedPointCount,
        });
        geom.groupPolygons.forEach((g) => {
          shpPolygons.push({
            name: g.groupName,
            kind: 'Spatial Cluster',
            ring: g.geometry.coordinates[0] ?? [],
            areaKm2: g.areaKm2,
            perimeterKm: g.perimeterKm,
            pointCount: g.pointCount,
          });
        });
      }

      drawnPolygons.forEach((dp) => {
        const geom = { type: 'Polygon' as const, coordinates: [dp.ring] };
        shpPolygons.push({
          name: dp.name,
          kind: 'QGIS Drawn',
          ring: dp.ring,
          areaKm2: Number(computePolygonAreaKm2(geom).toFixed(4)),
          perimeterKm: Number(computePolygonPerimeterKm(geom).toFixed(3)),
          pointCount: Math.max(3, dp.ring.length - 1),
        });
      });

      if (shpPolygons.length === 0) {
        // Export selected districts as shapefile if pure admin map
        const selReg = new Set(polyMapConfig.selectedRegions ?? []);
        const selDist = new Set(polyMapConfig.selectedDistrictIds ?? []);
        const targetDistricts = polyMapConfig.onlySelectedAdmin
          ? districts.filter((d) => selDist.has(d.properties.id) || selReg.has(d.properties.region))
          : districts;
        targetDistricts.forEach((d) => {
          const ring = d.geometry.coordinates[0] ?? [];
          shpPolygons.push({
            name: `${d.properties.district} (${d.properties.region})`,
            kind: 'District Boundary',
            ring,
            areaKm2: Number(computePolygonAreaKm2(d.geometry).toFixed(2)),
            perimeterKm: Number(computePolygonPerimeterKm(d.geometry).toFixed(2)),
            pointCount: Math.max(3, ring.length - 1),
          });
        });
      }

      const blob = await exportPolygonsAsShapefileZip(
        cleanFileSlug || 'digitized_boundary',
        shpPolygons
      );
      triggerDownload(blob, `${cleanFileSlug}_shapefile_wgs84.zip`);
    } finally {
      setExportingShp(false);
    }
  };

  const handleExportExcel = async () => {
    if (!generatedResult?.dataset) return;
    const blob = await exportAnalyzedFeaturesXlsx({
      datasetName: generatedResult.mapName,
      originalHeaders: parsedImport?.originalHeaders ?? generatedResult.dataset.originalHeaders ?? [],
      allPreservedRows:
        parsedImport?.allPreservedRows ?? generatedResult.dataset.allPreservedRows ?? [],
      features: generatedResult.dataset.features,
    });
    triggerDownload(blob, `${cleanFileSlug}_polygon_analysis.xlsx`);
  };

  const sym = polyMapConfig.polygonSymbology ?? DEFAULT_SYMBOLOGY;

  return (
    <div className="space-y-5">
      {/* Header + QGIS Studio Toolbar (Undo, Redo, Save, Load, Sync SHP, Branding) */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white tracking-tight [text-wrap:balance]">
            QGIS Polygon Builder &amp; Professional Cartography Studio
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Build maps with or without CSV points: draw &amp; geoprocess polygons, select specific Regions &amp; Districts with centered names and distinct colors, pull official Tanzania SHP layers or shared open-source links, and export 2880×1980 PNG &amp; ESRI Shapefile (.shp.zip).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
            className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
            className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Redo2 className="w-3.5 h-3.5" />
            <span>Redo</span>
          </button>
          <button
            type="button"
            onClick={handleSaveProject}
            className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Project</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSavedProjects((v) => !v)}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Projects ({savedProjects.length})</span>
          </button>
          {token && (
            <button
              type="button"
              disabled={syncingShp || !onlineMode}
              onClick={() => void handleSyncOfficialShpLayers()}
              title="Fetch latest Tanzania Districts (HDX) & Forest/Game Reserves (RCMRD)"
              className="px-3 py-2 text-xs font-medium rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/50 text-sky-900 dark:text-sky-200 hover:bg-sky-100 dark:hover:bg-sky-900/60 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingShp ? 'animate-spin' : ''}`} />
              <span>{syncingShp ? 'Syncing SHP...' : 'Sync Official TZ SHP'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleLoadSample}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
          >
            Sample CSV
          </button>
          <button
            type="button"
            onClick={() => setShowCartography((v) => !v)}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{showCartography ? 'Hide Branding' : 'Branding'}</span>
          </button>
        </div>
      </div>

      {/* Saved QGIS Projects Drawer */}
      {showSavedProjects && (
        <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white/95 dark:bg-slate-900/95 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-slate-900 dark:text-white">
              Saved QGIS Map Projects (Local + Portable .tnqgis.json)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportProjectFile}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export .tnqgis.json</span>
              </button>
              <label className="px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 flex items-center gap-1 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Import Project</span>
                <input
                  type="file"
                  accept=".json,.tnqgis.json"
                  className="hidden"
                  onChange={(e) => {
                    void handleImportProjectFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          {savedProjects.length === 0 ? (
            <div className="text-slate-500 py-3 text-center">
              No saved map projects yet. Click &ldquo;Save Project&rdquo; to snapshot your current layers, selected districts, symbology, and polygons.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {savedProjects.map((proj) => (
                <div
                  key={proj.id}
                  className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">
                      {proj.name}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {proj.savedAt.slice(0, 16).replace('T', ' ')} ·{' '}
                      {proj.snapshot.drawnPolygons.length} drawn
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleLoadProject(proj)}
                      className="px-2 py-1 rounded bg-emerald-800 text-white text-[11px] font-medium cursor-pointer"
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteProject(proj.id)}
                      className="p-1 rounded border border-rose-300 text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Delete saved project"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Professional Validation Gate when points are newly fed */}
      {stagedImport && (
        <LayerValidationGate
          layerName={stagedImport.sourceLabel}
          preview={stagedImport.preview}
          proceedLabel="Proceed & Load Points into QGIS Polygon Studio"
          onApplyCoordinateFixes={handleApplyStagedCoordinateFixes}
          onProceed={handleProceedStagedPoints}
          onDiscard={() => setStagedImport(null)}
        />
      )}

      {/* Dynamic Administrative Level, Selected Regions/Districts Only, Distinct Region Colors, Official SHP & Open-Source Link Importer */}
      <MapLayoutConfigPanel
        config={polyMapConfig}
        onChange={updateMapConfigWithHistory}
        showCategoryMode={false}
        districts={districts}
        protectedAreas={protectedAreas}
        weights={weights}
        thresholds={thresholds}
        climateCache={climateCache}
        title="QGIS Layer Composer — Regions & Selected Districts (Centered Names + Distinct Region Colors), Official SHP & Shared Links"
      />

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Control Panel */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm p-4 sm:p-5 space-y-4">
          {/* Step 1: Required Map Name */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="polygon-map-name"
                className="text-xs font-semibold text-slate-900 dark:text-white"
              >
                1. Map Name (Required)
              </label>
              <span className="text-[11px] font-mono text-slate-500">
                {mapName.trim() ? 'Ready' : 'Required'}
              </span>
            </div>
            <input
              id="polygon-map-name"
              type="text"
              value={mapName}
              onChange={(e) => {
                setMapName(e.target.value);
                if (error && e.target.value.trim()) setError(null);
              }}
              placeholder="e.g. Morogoro & Kilombero Forest Reserve Map"
              className={`w-full px-3 py-2 text-sm rounded-lg border bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600 ${
                !mapName.trim()
                  ? 'border-amber-300 dark:border-amber-700'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
            />
          </div>

          <div className="h-px bg-slate-200 dark:bg-slate-800" />

          {/* Step 2: Decide With or Without CSV Points + Load App Dataset */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                2. CSV / Point Layer Decision
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCsvOnMap}
                  onChange={(e) => {
                    pushHistory();
                    setPolyMapConfig((prev) => ({
                      ...prev,
                      includeCsvLayer: e.target.checked,
                    }));
                  }}
                  className="rounded accent-emerald-700"
                />
                <span>Include CSV Layer</span>
              </label>
            </div>

            {!includeCsvOnMap && (
              <div className="p-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-[11px] text-sky-900 dark:text-sky-200">
                Pure Cartography Mode active: Map will render your selected Regions, Districts (centered names &amp; distinct colors), Official Reserves, Shared-Link layers, and any QGIS-drawn polygons without CSV points.
              </div>
            )}

            {includeCsvOnMap && (
              <>
                {datasets.length > 0 && (
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      Or Load Existing App Dataset
                    </label>
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) handleLoadAppDataset(e.target.value);
                      }}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">Select imported CSV / GIS dataset...</option>
                      {datasets.map((ds) => (
                        <option key={ds.id} value={ds.id}>
                          {ds.name} ({ds.featureCount} features · {ds.format})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <label className="block border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-3.5 text-center hover:border-emerald-600 transition-colors cursor-pointer bg-slate-50/70 dark:bg-slate-950/60">
                  <Upload className="w-5 h-5 mx-auto text-emerald-700 dark:text-emerald-400" />
                  <div className="mt-1 text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                    {csvSourceName ? `Loaded: ${csvSourceName}` : 'Upload CSV / TSV Coordinate File'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {pointFeatures.length > 0
                      ? `${pointFeatures.length} validated points ready (WGS84 + DMS)`
                      : 'DD, DMS, DDM, UTM → Pause to Fix → Proceed'}
                  </div>
                  <input
                    type="file"
                    accept=".csv,.txt,.tsv"
                    onChange={(e) => {
                      void handleFileUpload(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPasteBox((v) => !v)}
                    className="text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    {showPasteBox ? 'Hide CSV Paste' : 'Paste CSV Text'}
                  </button>

                  {pointFeatures.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleAutoSelectMatchingDistricts}
                        className="px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Auto-Select Matching Districts</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          pushHistory();
                          setParsedImport(null);
                          setStagedImport(null);
                          setManualRingOverride(null);
                          setRawCsvInput('');
                          setCsvSourceName(null);
                          setGeneratedResult(null);
                          setStatusMessage('Removed CSV / point layer. Regenerate map to reflect current active layers.');
                        }}
                        className="px-2.5 py-1 rounded-md bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 text-[11px] font-semibold cursor-pointer"
                      >
                        Clear CSV / Points
                      </button>
                    </div>
                  )}
                </div>

                {showPasteBox && (
                  <div className="space-y-2">
                    <textarea
                      rows={4}
                      value={rawCsvInput}
                      onChange={(e) => setRawCsvInput(e.target.value)}
                      placeholder="name,latitude,longitude&#10;Point 1,-4.9878,32.60973&#10;Point 2,-4.9950,32.6210"
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => stageCsvText(rawCsvInput, 'pasted_points.csv')}
                      className="w-full py-1.5 px-3 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      Validate &amp; Stage Pasted Points
                    </button>
                  </div>
                )}

                {/* Flexible Digitized Polygon & Spatial Clustering Controls */}
                <div className="p-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 space-y-2.5 text-xs">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <div>
                      <div className="font-semibold text-emerald-950 dark:text-emerald-200">
                        Flexible Digitized Polygon Mode
                      </div>
                      <div className="text-[10px] text-slate-600 dark:text-slate-400">
                        Conforms tightly to point clusters like QGIS digitization
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={digitizedMode}
                      onChange={(e) => {
                        pushHistory();
                        setDigitizedMode(e.target.checked);
                      }}
                      className="rounded accent-emerald-700 w-4 h-4"
                    />
                  </label>

                  {digitizedMode && (
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-0.5">
                        <span>Digitized Edge Flexibility</span>
                        <span className="font-mono">
                          {concavity <= 1.6 ? 'Tight' : concavity >= 2.8 ? 'Smooth' : 'Balanced'} ({concavity.toFixed(1)})
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1.2}
                        max={3.5}
                        step={0.1}
                        value={concavity}
                        onChange={(e) => setConcavity(Number(e.target.value))}
                        className="w-full accent-emerald-700"
                      />
                    </div>
                  )}

                  <div>
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-0.5">
                      <span>Spatial Cluster Radius (km)</span>
                      <span className="font-mono">{spatialClusterKm} km</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={50}
                      step={1}
                      value={spatialClusterKm}
                      onChange={(e) => setSpatialClusterKm(Number(e.target.value))}
                      className="w-full accent-emerald-700"
                    />
                  </div>
                </div>

                {/* Boundary Padding & Attribute Grouping */}
                <div className="grid grid-cols-2 gap-3 pt-0.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Outer Buffer (km)
                    </label>
                    <select
                      value={padKm}
                      onChange={(e) => {
                        pushHistory();
                        setPadKm(Number(e.target.value));
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value={0}>0 km (Exact)</option>
                      <option value={0.25}>0.25 km</option>
                      <option value={0.5}>0.5 km</option>
                      <option value={1}>1.0 km</option>
                      <option value={2}>2.0 km</option>
                      <option value={5}>5.0 km</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Cluster / Group By
                    </label>
                    <select
                      value={groupColumn}
                      onChange={(e) => {
                        pushHistory();
                        setGroupColumn(e.target.value);
                      }}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">Auto Clusters</option>
                      <option value="__spatial_clusters__">Strict Proximity</option>
                      {candidateGroupColumns.map((col) => (
                        <option key={col} value={col}>
                          Field: {col}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="h-px bg-slate-200 dark:bg-slate-800" />

          {/* Step 3: QGIS Polygon Symbology Controls */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => setShowSymbology((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                <span>3. QGIS Polygon Symbology &amp; Styling</span>
              </span>
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                {showSymbology ? 'Hide' : 'Configure'}
              </span>
            </button>

            {showSymbology && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">Fill Color</span>
                    <input
                      type="color"
                      value={sym.fillColor}
                      onChange={(e) => updateSymbology({ fillColor: e.target.value })}
                      className="w-8 h-6 rounded border border-slate-300 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">Outline</span>
                    <input
                      type="color"
                      value={sym.strokeColor}
                      onChange={(e) => updateSymbology({ strokeColor: e.target.value })}
                      className="w-8 h-6 rounded border border-slate-300 cursor-pointer"
                    />
                  </label>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400">
                    <span>Fill Opacity</span>
                    <span className="font-mono">{Math.round(sym.fillOpacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.75}
                    step={0.05}
                    value={sym.fillOpacity}
                    onChange={(e) => updateSymbology({ fillOpacity: Number(e.target.value) })}
                    className="w-full accent-emerald-700"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-0.5">
                      Stroke Width ({sym.strokeWidth}px)
                    </label>
                    <input
                      type="range"
                      min={1}
                      max={6}
                      step={0.5}
                      value={sym.strokeWidth}
                      onChange={(e) => updateSymbology({ strokeWidth: Number(e.target.value) })}
                      className="w-full accent-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-0.5">
                      Line Style
                    </label>
                    <select
                      value={sym.dashPattern}
                      onChange={(e) =>
                        updateSymbology({
                          dashPattern: e.target.value as PolygonSymbologyConfig['dashPattern'],
                        })
                      }
                      className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="solid">Solid</option>
                      <option value="dashed">Dashed</option>
                      <option value="dotted">Dotted</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sym.showVertices}
                    onChange={(e) => updateSymbology({ showVertices: e.target.checked })}
                    className="rounded accent-emerald-700"
                  />
                  <span>Show boundary vertex handles</span>
                </label>
              </div>
            )}
          </div>

          {showCartography && (
            <>
              <div className="h-px bg-slate-200 dark:bg-slate-800" />
              <CartographicBrandingPanel
                branding={branding}
                onChange={onBrandingChange}
                templates={templates}
                mapConfig={polyMapConfig}
                onMapConfigChange={updateMapConfigWithHistory}
                onSaveTemplate={onSaveTemplate}
                onDeleteTemplate={onDeleteTemplate}
                compact
              />
            </>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {statusMessage && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{statusMessage}</span>
            </div>
          )}

          {/* One-Click Primary Creation CTA */}
          <button
            type="button"
            onClick={() => void handleOneClickBuildAndGenerateMap()}
            disabled={!readyToBuild}
            className="w-full py-2.5 px-4 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Hexagon className="w-4 h-4 shrink-0" />
            <span>
              {busy
                ? 'Rendering 2880×1980 Map...'
                : !mapName.trim()
                  ? 'Enter Map Name First'
                  : 'Create QGIS Map & Export Package'}
            </span>
          </button>
        </div>

        {/* Right Live QGIS Map, Vector & Output Viewport */}
        <div className="lg:col-span-8 space-y-4">
          {/* 4-Column Quantitative Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
              <div className="text-[11px] text-slate-500">Active Boundary Area</div>
              <div className="mt-1 text-base sm:text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                {liveGeometry ? `${liveGeometry.areaKm2.toFixed(2)} km²` : `${drawnPolygons.length} drawn`}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {liveGeometry ? `${liveGeometry.areaHectares.toLocaleString()} ha` : 'Ready to draw / select'}
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
              <div className="text-[11px] text-slate-500">Boundary Perimeter</div>
              <div className="mt-1 text-base sm:text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                {liveGeometry ? `${liveGeometry.perimeterKm.toFixed(2)} km` : '—'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {liveGeometry ? `${liveGeometry.vertexCount} vertices` : 'Geodesic WGS84'}
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
              <div className="text-[11px] text-slate-500">Admin &amp; SHP Layers</div>
              <div className="mt-1 text-base sm:text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                {polyMapConfig.onlySelectedAdmin
                  ? `${(polyMapConfig.selectedDistrictIds?.length ?? 0) + (polyMapConfig.selectedRegions?.length ?? 0)} sel.`
                  : `${districts.length} dist.`}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {protectedAreas.length} reserves · {polyMapConfig.customInterestLayers?.length ?? 0} links
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
              <div className="text-[11px] text-slate-500">Centroid (DMS / UTM)</div>
              <div className="mt-1 text-xs font-semibold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                {liveGeometry
                  ? formatCoordinateAsDms(liveGeometry.centroid[0], liveGeometry.centroid[1]).dmsPair
                  : 'Tanzania WGS84'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {liveGeometry ? liveGeometry.utmCentroid.epsg : 'UTM Zones 35S–37S'}
              </div>
            </div>
          </div>

          {/* Viewport Tabs + Canvas */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 overflow-hidden">
            <div className="px-3 sm:px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto no-scrollbar max-w-full">
                <button
                  type="button"
                  onClick={() => setActiveViewTab('leaflet-edit')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    activeViewTab === 'leaflet-edit'
                      ? 'bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  QGIS Interactive Map{manualRingOverride ? ' (Edited)' : ''}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveViewTab('vector')}
                  disabled={!liveGeometry}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                    activeViewTab === 'vector'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Vector Schematic
                </button>
                <button
                  type="button"
                  onClick={() => setActiveViewTab('map')}
                  disabled={!generatedResult}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                    activeViewTab === 'map'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Generated Map (2880×1980)
                </button>
              </div>

              {generatedResult && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(generatedResult.mapBlob, `${cleanFileSlug}_map_2880x1980.png`)
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Map (.png)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportShapefileZip()}
                    disabled={exportingShp}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-700 hover:bg-sky-800 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>{exportingShp ? 'Packaging...' : 'Shapefile (.shp.zip)'}</span>
                  </button>
                  {generatedResult.dataset && (
                    <>
                      <button
                        type="button"
                        onClick={handleExportGeoJson}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>GeoJSON</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          triggerDownload(
                            new Blob([exportDatasetAsKml(generatedResult.dataset!)], {
                              type: 'application/vnd.google-earth.kml+xml',
                            }),
                            `${cleanFileSlug}.kml`
                          )
                        }
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>KML</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          triggerDownload(
                            new Blob([exportDatasetAsGpx(generatedResult.dataset!)], {
                              type: 'application/gpx+xml',
                            }),
                            `${cleanFileSlug}.gpx`
                          )
                        }
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <Compass className="w-3.5 h-3.5" />
                        <span>GPX</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleExportExcel()}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Excel</span>
                      </button>
                    </>
                  )}
                  {generatedResult.geometryResult && (
                    <button
                      type="button"
                      onClick={() =>
                        onLocate(
                          generatedResult.geometryResult!.centroid[0],
                          generatedResult.geometryResult!.centroid[1],
                          generatedResult.mapName
                        )
                      }
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-700 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>GIS Map</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {activeViewTab === 'leaflet-edit' ? (
              <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-950">
                <InteractivePolygonEditor
                  ring={liveGeometry?.mergedGeometry.coordinates[0] ?? []}
                  pointFeatures={includeCsvOnMap ? pointFeatures : []}
                  districts={districts}
                  protectedAreas={protectedAreas}
                  riverBasins={riverBasins}
                  mapConfig={polyMapConfig}
                  onlineMode={onlineMode}
                  drawnPolygons={drawnPolygons}
                  onDrawnPolygonsChange={(next) => {
                    pushHistory();
                    setDrawnPolygons(next);
                  }}
                  hasManualEdits={Boolean(manualRingOverride)}
                  onRingChange={(nextRing) => {
                    pushHistory();
                    setManualRingOverride(nextRing);
                  }}
                  onResetToAuto={() => {
                    pushHistory();
                    setManualRingOverride(null);
                  }}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  canUndo={undoStack.length > 0}
                  canRedo={redoStack.length > 0}
                />
              </div>
            ) : activeViewTab === 'map' && generatedResult ? (
              <div className="p-3 sm:p-4 bg-slate-100 dark:bg-slate-950">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-medium text-slate-900 dark:text-white">
                    {generatedResult.mapName} ({polyMapConfig.adminLevel})
                  </span>
                  <span className="font-mono tabular-nums">
                    2880×1980 px · Grid {polyMapConfig.showGrid ? 'ON' : 'OFF'}
                  </span>
                </div>
                <img
                  src={generatedResult.mapDataUrl}
                  alt={generatedResult.mapName}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white"
                />
              </div>
            ) : svgGeometry ? (
              <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-950">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    {mapName.trim() || 'Untitled Digitized Boundary Preview'} ·{' '}
                    {digitizedMode ? 'Flexible Digitized Hull' : 'Convex Envelope'}
                  </span>
                  <span className="font-mono tabular-nums">
                    Bounds {svgGeometry.bMinLat.toFixed(3)}..{svgGeometry.bMaxLat.toFixed(3)},{' '}
                    {svgGeometry.bMinLon.toFixed(3)}..{svgGeometry.bMaxLon.toFixed(3)}
                  </span>
                </div>
                <svg
                  viewBox={`0 0 ${svgGeometry.W} ${svgGeometry.H}`}
                  className="w-full h-[300px] sm:h-[380px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                >
                  {[0.2, 0.4, 0.6, 0.8].map((t) => (
                    <g key={t}>
                      <line
                        x1={svgGeometry.W * t}
                        y1={16}
                        x2={svgGeometry.W * t}
                        y2={svgGeometry.H - 16}
                        stroke="currentColor"
                        className="text-slate-200 dark:text-slate-800"
                        strokeWidth={1}
                      />
                      <line
                        x1={16}
                        y1={svgGeometry.H * t}
                        x2={svgGeometry.W - 16}
                        y2={svgGeometry.H * t}
                        stroke="currentColor"
                        className="text-slate-200 dark:text-slate-800"
                        strokeWidth={1}
                      />
                    </g>
                  ))}

                  {svgGeometry.groupPaths.map((gp) => (
                    <path
                      key={gp.name}
                      d={gp.d}
                      fill="rgba(14, 165, 233, 0.14)"
                      stroke="#0284c7"
                      strokeWidth={1.8}
                      strokeDasharray="5 4"
                    />
                  ))}

                  <path
                    d={svgGeometry.mergedPath}
                    fill={sym.fillColor}
                    fillOpacity={sym.fillOpacity}
                    stroke={sym.strokeColor}
                    strokeWidth={sym.strokeWidth}
                  />

                  {sym.showVertices &&
                    svgGeometry.vertices.map((v) => (
                      <circle
                        key={`v-${v.idx}`}
                        cx={v.x}
                        cy={v.y}
                        r={3.5}
                        fill="#ffffff"
                        stroke={sym.strokeColor}
                        strokeWidth={2}
                      />
                    ))}

                  {svgGeometry.pts.map((p, idx) => (
                    <g key={`p-${idx}`}>
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={4.5}
                        fill="#dc2626"
                        stroke="#ffffff"
                        strokeWidth={1.5}
                      />
                      {svgGeometry.pts.length <= 35 && (
                        <text
                          x={p.x + 7}
                          y={p.y + 3}
                          fontSize="10"
                          className="fill-slate-700 dark:fill-slate-300 font-mono"
                        >
                          {p.label.slice(0, 18)}
                        </text>
                      )}
                    </g>
                  ))}

                  <g transform={`translate(${svgGeometry.cx}, ${svgGeometry.cy})`}>
                    <line x1={-7} y1={0} x2={7} y2={0} stroke="#0f172a" strokeWidth={1.5} />
                    <line x1={0} y1={-7} x2={0} y2={7} stroke="#0f172a" strokeWidth={1.5} />
                  </g>
                </svg>
              </div>
            ) : (
              <div className="p-8 text-center space-y-3">
                <Hexagon className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700" />
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Switch to QGIS Interactive Map to Draw or Select Regions &amp; Districts
                </div>
                <button
                  type="button"
                  onClick={() => setActiveViewTab('leaflet-edit')}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white cursor-pointer"
                >
                  Open QGIS Interactive Map
                </button>
              </div>
            )}
          </div>

          {/* Merged Boundary Vertices Table (DD + DMS) */}
          {liveGeometry && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <FileText className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Digitized Boundary Vertices ({liveGeometry.vertexCount}) — DD &amp; DMS</span>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {liveGeometry.areaKm2.toFixed(4)} km² · {liveGeometry.perimeterKm.toFixed(3)} km
                </span>
              </div>
              <div className="overflow-x-auto max-h-56">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="text-left font-medium px-4 py-2">Vertex</th>
                      <th className="text-right font-medium px-4 py-2">Latitude (DD)</th>
                      <th className="text-right font-medium px-4 py-2">Longitude (DD)</th>
                      <th className="text-right font-medium px-4 py-2">Coordinates (DMS)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                    {liveGeometry.mergedGeometry.coordinates[0]
                      .slice(0, -1)
                      .map(([lon, lat], idx) => (
                        <tr
                          key={idx}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/50"
                        >
                          <td className="px-4 py-1.5 text-slate-700 dark:text-slate-300">
                            Vertex {idx + 1}
                          </td>
                          <td className="px-4 py-1.5 text-right text-slate-900 dark:text-white">
                            {lat.toFixed(6)}
                          </td>
                          <td className="px-4 py-1.5 text-right text-slate-900 dark:text-white">
                            {lon.toFixed(6)}
                          </td>
                          <td className="px-4 py-1.5 text-right text-emerald-700 dark:text-emerald-400">
                            {formatCoordinateAsDms(lat, lon).dmsPair}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
