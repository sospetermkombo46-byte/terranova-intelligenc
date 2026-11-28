import type {
  AdminRankLevel,
  CartographicBrandingOptions,
  ComputedDistrictRisk,
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  MapAnalysisCategoryMode,
  MapGenerationConfig,
  MapZoomMode,
  ProjectAssessment,
  ProtectedAreaFeature,
  ProtectedFeatureCategory,
  RegionColorPaletteId,
  RiverBasinFeature,
  RiskThresholds,
  Waypoint,
} from '../types/grmas.ts';
import { DEFAULT_RISK_THRESHOLDS, getRiskColor } from './riskEngine.ts';
import QRCode from 'qrcode';
import {
  buildWardBoundariesFromFeatures,
  classifyBufferDistanceRisk,
  clipPolygonToBounds,
  computePolygonCentroid,
  computeRegionCentroids,
  createGeodesicBufferRing,
  createPolygonOutsetBufferRing,
  createQgisMultiRingBufferBands,
  haversineDistanceKm,
  minDistanceToPolygonKm,
} from './spatialMath.ts';

function loadCanvasImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export const PROTECTED_CATEGORY_COLORS: Record<
  ProtectedFeatureCategory,
  { stroke: string; fill: string; shortLabel: string }
> = {
  'National Park': { stroke: '#065f46', fill: '#10b981', shortLabel: 'National Park' },
  'Forest Reserve': { stroke: '#14532d', fill: '#22c55e', shortLabel: 'Forest Reserve' },
  'Game Reserve': { stroke: '#4d7c0f', fill: '#84cc16', shortLabel: 'Game Reserve' },
  'Conservation Area': { stroke: '#155e75', fill: '#06b6d4', shortLabel: 'Conservation Area' },
  'Ramsar Wetland': { stroke: '#0f766e', fill: '#14b8a6', shortLabel: 'Ramsar Wetland' },
  'Marine Park': { stroke: '#1d4ed8', fill: '#3b82f6', shortLabel: 'Marine Park' },
};

export const ALL_PROTECTED_CATEGORIES: ProtectedFeatureCategory[] = [
  'National Park',
  'Forest Reserve',
  'Game Reserve',
  'Conservation Area',
  'Ramsar Wetland',
  'Marine Park',
];

export const REGION_COLOR_PALETTES: Record<
  RegionColorPaletteId,
  { label: string; colors: string[] }
> = {
  'cartographic-atlas': {
    label: 'Cartographic Atlas (Recommended)',
    colors: [
      '#c7e9c0', '#b3cde3', '#fed9a6', '#decbe4', '#ccebc5', '#fbb4ae',
      '#ffffcc', '#e5d8bd', '#fddaec', '#a6cee3', '#b2df8a', '#fdbf6f',
      '#cab2d6', '#fb9a99', '#a6dba0', '#c2a5cf', '#f6e8c3', '#c7eae5',
      '#d9f0d3', '#abd9e9', '#fee090', '#e7d4e8', '#fdae61', '#92c5de',
      '#b8e186', '#f1b6da', '#d8daeb', '#f4a582', '#80cdc1', '#dfc27d', '#c6dbef',
    ],
  },
  'earth-muted': {
    label: 'Earth & Topography Muted',
    colors: [
      '#d8e2dc', '#e8d5b7', '#c9d6c2', '#d6ccc2', '#ccd5ae', '#e2d9c8',
      '#c7d3dd', '#e3d5ca', '#cfe1b9', '#d5c6e0', '#e6ccb2', '#bdd5ea',
      '#dde5b6', '#e0c1b3', '#c4d7d1', '#dcd6f7', '#e9edc9', '#d8c3a5',
      '#b8d0eb', '#d4e09b', '#e5c1bd', '#c2dfe3', '#e2ece9', '#ddd0c8',
      '#c5dedd', '#e4d9ff', '#d9ed92', '#f0d9b5', '#b5c99a', '#ced4da', '#e6d3a7',
    ],
  },
  'executive-pastel': {
    label: 'Executive Print Pastel',
    colors: [
      '#dbeafe', '#dcfce7', '#fef3c7', '#f3e8ff', '#ffe4e6', '#cffafe',
      '#ecfccb', '#ffedd5', '#e0e7ff', '#fce7f3', '#ccfbf1', '#fef9c3',
      '#ede9fe', '#fee2e2', '#e0f2fe', '#d1fae5', '#f5f5f4', '#fae8ff',
      '#bfdbfe', '#bbf7d0', '#fde68a', '#e9d5ff', '#fecdd3', '#a5f3fc',
      '#d9f99d', '#fed7aa', '#c7d2fe', '#fbcfe8', '#99f6e4', '#fef08a', '#ddd6fe',
    ],
  },
  'vivid-distinct': {
    label: 'High-Contrast Thematic',
    colors: [
      '#66c2a5', '#fc8d62', '#8da0cb', '#e78ac3', '#a6d854', '#ffd92f',
      '#e5c494', '#b3b3b3', '#4eb3d3', '#78c679', '#fe9929', '#9e9ac8',
      '#f768a1', '#41b6c4', '#addd8e', '#feb24c', '#8c96c6', '#fa9fb5',
      '#7fcdbb', '#c2e699', '#fd8d3c', '#bcbddc', '#df65b0', '#2b8cbe',
      '#74c476', '#fec44f', '#807dba', '#ae017e', '#1d91c0', '#41ab5d', '#ec7014',
    ],
  },
};

export function getRegionCartographicColor(
  regionName: string,
  paletteId: RegionColorPaletteId = 'cartographic-atlas'
): string {
  const palette = REGION_COLOR_PALETTES[paletteId]?.colors ?? REGION_COLOR_PALETTES['cartographic-atlas'].colors;
  const key = regionName.trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6) return `rgba(6, 95, 70, ${alpha})`;
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(2)})`;
}

export const DEFAULT_MAP_GENERATION_CONFIG: MapGenerationConfig = {
  includedProtectedCategories: [...ALL_PROTECTED_CATEGORIES],
  adminLevel: 'District',
  zoomMode: 'highest',
  showGrid: true,
  mapCategoryMode: 'combined',
  showCenterNames: true,
  colorByRegion: false,
  regionPalette: 'cartographic-atlas',
  includeCsvLayer: true,
  onlySelectedAdmin: false,
  selectedRegions: [],
  selectedDistrictIds: [],
};

export interface GenerateRiskBufferMapOptions {
  title?: string;
  subtitle?: string;
  branding?: Partial<CartographicBrandingOptions>;
  thresholds?: RiskThresholds;
  mapConfig?: Partial<MapGenerationConfig>;
  rawDistricts: DistrictFeature[];
  computedDistricts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins: RiverBasinFeature[];
  projects: ProjectAssessment[];
  waypoints: Waypoint[];
  datasets?: DatasetRecord[];
  focusDataset?: DatasetRecord | null;
  activeBufferCenter?: [number, number] | null;
  activeBufferRadiusKm?: number;
  showProtectedBuffers?: boolean;
  showProtectedAreas?: boolean;
  showDistrictBoundaries?: boolean;
  showWaypoints?: boolean;
  showProjects?: boolean;
  bufferOpacity?: number;
  showDistrictRiskBands?: boolean;
  showRivers?: boolean;
  isBoundaryStudioMap?: boolean;
}

function getFeatureLabel(f: DatasetFeature, idx: number): string {
  const candidates = [
    'grower_name',
    'farmer_name',
    'site_name',
    'station_name',
    'farm_name',
    'name',
    'title',
    'site',
    'grower_id',
    'station_id',
    'id',
    'ward',
    'village',
    'district',
  ];
  for (const key of Object.keys(f.properties)) {
    if (
      candidates.includes(key.toLowerCase()) &&
      f.properties[key] != null &&
      String(f.properties[key]).trim() !== ''
    ) {
      return String(f.properties[key]);
    }
  }
  return `Site ${idx + 1}`;
}

function getFeatureRiskScore(f: DatasetFeature): number {
  const s = Number(f.properties._grmasRiskScore);
  if (Number.isFinite(s)) return s;
  const band = String(f.properties._grmasBufferBand || '');
  if (band.includes('High Risk')) return 72;
  if (band.includes('Medium Risk')) return 52;
  return 30;
}

function getFeatureRiskMeta(
  f: DatasetFeature,
  thresholds: RiskThresholds,
  overrideProtectedAreas?: ProtectedAreaFeature[]
): {
  score: number;
  level: 'Critical' | 'High' | 'Moderate' | 'Low';
  categoryLabel: string;
  color: string;
  bufferTier: 'High Risk' | 'Medium Risk' | 'Low Risk';
} {
  let score = getFeatureRiskScore(f);
  let levelStr = String(f.properties._grmasRiskLevel || '');
  let bufferTier: 'High Risk' | 'Medium Risk' | 'Low Risk' = String(
    f.properties._grmasBufferBand || ''
  ).includes('High Risk')
    ? 'High Risk'
    : String(f.properties._grmasBufferBand || '').includes('Medium Risk')
      ? 'Medium Risk'
      : 'Low Risk';

  // When rendering a single isolated protected layer map (e.g. Forest Reserves Only), recalculate buffer proximity against that layer!
  if (overrideProtectedAreas && f.geometry.type === 'Point') {
    const [lon, lat] = f.geometry.coordinates;
    let minD = Infinity;
    for (const pa of overrideProtectedAreas) {
      const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
      if (d < minD) minD = d;
    }
    const baseScore = Number(f.properties._grmasBaseRiskScore);
    const cleanBase = Number.isFinite(baseScore) ? baseScore : Math.max(20, score - 7.5);
    const cls = classifyBufferDistanceRisk(minD);
    bufferTier = cls.tier;
    score = Number(Math.min(100, cleanBase + cls.riskModifier).toFixed(1));
    levelStr =
      score >= thresholds.criticalMin
        ? 'Critical'
        : score >= thresholds.highMin
          ? 'High'
          : score >= thresholds.moderateMin
            ? 'Moderate'
            : 'Low';
  }

  if (levelStr === 'Critical' || score >= thresholds.criticalMin) {
    return { score, level: 'Critical', categoryLabel: 'Critical Risk', color: '#991b1b', bufferTier };
  }
  if (levelStr === 'High' || score >= thresholds.highMin) {
    return { score, level: 'High', categoryLabel: 'High Risk', color: '#dc2626', bufferTier };
  }
  if (levelStr === 'Moderate' || score >= thresholds.moderateMin) {
    return { score, level: 'Moderate', categoryLabel: 'Medium Risk', color: '#d97706', bufferTier };
  }
  return { score, level: 'Low', categoryLabel: 'Low Risk', color: '#16a34a', bufferTier };
}

function computeDatasetGeoBounds(dataset: DatasetRecord | null | undefined): {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
} | null {
  if (!dataset || dataset.features.length === 0) return null;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  dataset.features.forEach((f) => {
    if (f.geometry.type === 'Point') {
      const [lon, lat] = f.geometry.coordinates;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    } else if (f.geometry.type === 'LineString') {
      f.geometry.coordinates.forEach(([lon, lat]) => {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      });
    } else if (f.geometry.type === 'Polygon') {
      f.geometry.coordinates[0]?.forEach(([lon, lat]) => {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      });
    }
  });

  if (!Number.isFinite(minLon) || !Number.isFinite(minLat)) return null;
  return { minLon, maxLon, minLat, maxLat };
}

function fitBoundsToAspect(
  raw: { minLon: number; maxLon: number; minLat: number; maxLat: number },
  boxW: number,
  boxH: number
): { minLon: number; maxLon: number; minLat: number; maxLat: number } {
  let { minLon, maxLon, minLat, maxLat } = raw;
  const midLat = (minLat + maxLat) / 2;
  const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180));
  const targetRatio = boxW / boxH;
  const curGeoW = Math.max(0.002, (maxLon - minLon) * cosLat);
  const curGeoH = Math.max(0.002, maxLat - minLat);
  if (curGeoW / curGeoH < targetRatio) {
    const desiredLonSpan = (curGeoH * targetRatio) / cosLat;
    const cLon = (minLon + maxLon) / 2;
    minLon = cLon - desiredLonSpan / 2;
    maxLon = cLon + desiredLonSpan / 2;
  } else {
    const desiredLatSpan = curGeoW / targetRatio;
    const cLat = (minLat + maxLat) / 2;
    minLat = cLat - desiredLatSpan / 2;
    maxLat = cLat + desiredLatSpan / 2;
  }
  return { minLon, maxLon, minLat, maxLat };
}

function formatGridStep(span: number): number {
  if (span <= 0.12) return 0.02;
  if (span <= 0.35) return 0.05;
  if (span <= 0.9) return 0.1;
  if (span <= 2.2) return 0.25;
  if (span <= 5.0) return 0.5;
  return 1.0;
}

/**
 * Generates an ultra-high-resolution (2880x1980, 16:9 PPT-ready cartographic layout) PNG map
 * supporting:
 * - Selected Layers of Interest (Forest Reserves, Game Reserves, National Parks, etc.) & combined/single-category maps
 * - Concentric 0-5 km / >5-10 km / >10 km buffer bands clipped cleanly to frame extents
 * - Highest-Level Zoom to fed CSV/rank extent + Tanzania National Locator Inset (or Full Tanzania view)
 * - Optional coordinate grid lines / ticks (`showGrid`)
 * - Forced centered Administrative Level labels (`National`, `Regional`, `District`, `Ward`)
 * - Author Name, Map Name, Ownership Watermark, Signature Block & 100% Grower Count Reconciliation
 */
export async function generateRiskBufferMapPng(
  opts: GenerateRiskBufferMapOptions
): Promise<{ blob: Blob; dataUrl: string }> {
  const W = 1920;
  const H = 1320;
  const SCALE = 1.5; // 2880x1980 px PNG
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * SCALE);
  canvas.height = Math.round(H * SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for map generation.');
  }
  ctx.scale(SCALE, SCALE);

  const thresholds = opts.thresholds ?? DEFAULT_RISK_THRESHOLDS;
  const includeCsvLayer = opts.mapConfig?.includeCsvLayer !== false;
  const focusLayer =
    includeCsvLayer && opts.focusDataset?.visibleOnMap !== false
      ? opts.focusDataset ?? null
      : null;
  const branding = opts.branding ?? {};

  const includedCats: ProtectedFeatureCategory[] =
    opts.mapConfig?.includedProtectedCategories !== undefined
      ? opts.mapConfig.includedProtectedCategories
      : ALL_PROTECTED_CATEGORIES;
  const mapCategoryMode: MapAnalysisCategoryMode = opts.mapConfig?.mapCategoryMode ?? 'combined';
  const adminLevel: AdminRankLevel = opts.mapConfig?.adminLevel ?? 'District';
  const showGrid = opts.mapConfig?.showGrid ?? true;
  const showRivers = opts.mapConfig?.showRivers ?? opts.showRivers ?? true;
  const showCenterNames = opts.mapConfig?.showCenterNames !== false;
  const colorByRegion = Boolean(opts.mapConfig?.colorByRegion);
  const regionPalette: RegionColorPaletteId = opts.mapConfig?.regionPalette ?? 'cartographic-atlas';
  const polySym = opts.mapConfig?.polygonSymbology;
  const customInterestLayers = (opts.mapConfig?.customInterestLayers ?? []).filter((l) => l.enabled);

  // Filter Districts / Regions when user selects specific Regions or Districts ("Selected Only")
  const selectedRegionsSet = new Set(
    (opts.mapConfig?.selectedRegions ?? []).map((r) => r.trim().toLowerCase()).filter(Boolean)
  );
  const selectedDistrictIdsSet = new Set(
    (opts.mapConfig?.selectedDistrictIds ?? []).map((id) => id.trim()).filter(Boolean)
  );
  const onlySelectedAdmin = Boolean(opts.mapConfig?.onlySelectedAdmin);
  const showDistrictBoundaries = opts.showDistrictBoundaries !== false;

  const visibleRawDistricts = !showDistrictBoundaries
    ? []
    : onlySelectedAdmin
      ? opts.rawDistricts.filter((d) => {
          if (selectedDistrictIdsSet.size > 0 && selectedDistrictIdsSet.has(d.properties.id)) return true;
          if (selectedRegionsSet.size > 0 && selectedRegionsSet.has(d.properties.region.trim().toLowerCase())) {
            if (selectedDistrictIdsSet.size === 0) return true;
            const regionHasExplicitDistrict = opts.rawDistricts.some(
              (x) =>
                x.properties.region.trim().toLowerCase() === d.properties.region.trim().toLowerCase() &&
                selectedDistrictIdsSet.has(x.properties.id)
            );
            return !regionHasExplicitDistrict;
          }
          return false;
        })
      : opts.rawDistricts;

  const effectiveRawDistricts = visibleRawDistricts;
  const visibleDistrictIdSet = new Set(effectiveRawDistricts.map((d) => d.properties.id));
  const effectiveComputedDistricts = showDistrictBoundaries
    ? opts.computedDistricts.filter((d) => visibleDistrictIdSet.has(d.id))
    : [];

  // Filter Protected Features of Interest by selected categories & visibility toggles
  const showProtectedPolygons = opts.showProtectedAreas !== false;
  const activeProtectedAreas =
    !showProtectedPolygons && opts.showProtectedBuffers === false
      ? []
      : opts.protectedAreas.filter((pa) => {
          const cat = pa.properties.featureCategory;
          if (
            opts.mapConfig?.includedProtectedCategories !== undefined &&
            !includedCats.includes(cat)
          ) {
            return false;
          }
          if (mapCategoryMode !== 'combined') {
            return cat === mapCategoryMode;
          }
          return includedCats.includes(cat);
        });

  const isSingleLayerIsolation = mapCategoryMode !== 'combined';

  // Background paper frame
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, W, H);

  const mapX = showGrid ? 68 : 28;
  const mapY = showGrid ? 120 : 108;
  const mapW = showGrid ? 1336 : 1384;
  const mapH = showGrid ? 1146 : 1180;

  // Compute bounds of selected admin districts (used for tight framing when filtering specific Regions/Districts)
  const computeDistrictsGeoBounds = (list: DistrictFeature[]) => {
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    list.forEach((d) => {
      (d.geometry.coordinates[0] ?? []).forEach(([lon, lat]) => {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      });
    });
    if (!Number.isFinite(minLon) || !Number.isFinite(minLat)) return null;
    return { minLon, maxLon, minLat, maxLat };
  };

  const dsBounds = computeDatasetGeoBounds(focusLayer);
  const selectedAdminBounds = onlySelectedAdmin ? computeDistrictsGeoBounds(effectiveRawDistricts) : null;
  const zoomMode: MapZoomMode =
    opts.mapConfig?.zoomMode ??
    (dsBounds || selectedAdminBounds ? 'highest' : 'national');

  const tanzaniaDefault = { minLon: 29.0, maxLon: 40.9, minLat: -12.0, maxLat: -0.8 };
  let isHighestZoomed = false;

  // Combine dataset + selected admin bounds if both exist in highest-zoom mode
  const combinedFocusBounds = (() => {
    if (dsBounds && selectedAdminBounds) {
      return {
        minLon: Math.min(dsBounds.minLon, selectedAdminBounds.minLon),
        maxLon: Math.max(dsBounds.maxLon, selectedAdminBounds.maxLon),
        minLat: Math.min(dsBounds.minLat, selectedAdminBounds.minLat),
        maxLat: Math.max(dsBounds.maxLat, selectedAdminBounds.maxLat),
      };
    }
    return dsBounds ?? selectedAdminBounds;
  })();

  let rawViewport = { ...tanzaniaDefault };
  if (zoomMode === 'highest' && combinedFocusBounds) {
    const lonSpan = Math.max(0.02, combinedFocusBounds.maxLon - combinedFocusBounds.minLon);
    const latSpan = Math.max(0.02, combinedFocusBounds.maxLat - combinedFocusBounds.minLat);
    const padLon = Math.max(0.09, lonSpan * 0.18);
    const padLat = Math.max(0.09, latSpan * 0.18);
    rawViewport = {
      minLon: combinedFocusBounds.minLon - padLon,
      maxLon: combinedFocusBounds.maxLon + padLon,
      minLat: combinedFocusBounds.minLat - padLat,
      maxLat: combinedFocusBounds.maxLat + padLat,
    };
    isHighestZoomed = true;
  } else if (combinedFocusBounds) {
    rawViewport = {
      minLon: Math.min(tanzaniaDefault.minLon, combinedFocusBounds.minLon - 0.4),
      maxLon: Math.max(tanzaniaDefault.maxLon, combinedFocusBounds.maxLon + 0.4),
      minLat: Math.min(tanzaniaDefault.minLat, combinedFocusBounds.minLat - 0.4),
      maxLat: Math.max(tanzaniaDefault.maxLat, combinedFocusBounds.maxLat + 0.4),
    };
  }

  const fitted = fitBoundsToAspect(rawViewport, mapW, mapH);
  const { minLon, maxLon, minLat, maxLat } = fitted;
  const midLat = (minLat + maxLat) / 2;

  // Header Banner (TerraNova Dark-Green to Deep-Blue Executive Gradient)
  const headerGrad = ctx.createLinearGradient(0, 0, W, 0);
  headerGrad.addColorStop(0, '#072620');
  headerGrad.addColorStop(0.55, '#0B352D');
  headerGrad.addColorStop(1, '#0B2545');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, W, 92);
  ctx.fillStyle = '#10b981';
  ctx.fillRect(0, 88, W, 4);

  const resolvedOwner = branding.ownership?.trim() || 'TerraNova Intelligence™ · Founded by Sospeter Mkombo';
  const resolvedAuthor = branding.authorName?.trim() || branding.signatureName?.trim() || 'Sospeter Mkombo';

  let titleStartX = 28;
  if (branding.logoDataUrl) {
    const logoImg = await loadCanvasImage(branding.logoDataUrl);
    if (logoImg) {
      const boxSize = 64;
      const boxX = 24;
      const boxY = 12;
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fillRect(boxX, boxY, boxSize, boxSize);
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(boxX, boxY, boxSize, boxSize);
      const ratio = Math.min((boxSize - 8) / (logoImg.width || 1), (boxSize - 8) / (logoImg.height || 1));
      const drawW = (logoImg.width || 1) * ratio;
      const drawH = (logoImg.height || 1) * ratio;
      ctx.drawImage(logoImg, boxX + (boxSize - drawW) / 2, boxY + (boxSize - drawH) / 2, drawW, drawH);
      titleStartX = boxX + boxSize + 18;
    }
  }
  const layerModeTag =
    mapCategoryMode === 'combined'
      ? `Combined Layers (${includedCats.length} Types)`
      : `${mapCategoryMode} Only (Clipped Risk Map)`;
  const resolvedTitle =
    branding.title?.trim() ||
    opts.title ||
    (focusLayer
      ? `G-RMAS · ${focusLayer.name} — ${layerModeTag}`
      : `G-RMAS · Tanzania ${layerModeTag} Map`);
  const resolvedSubtitle =
    branding.subtitle?.trim() ||
    opts.subtitle ||
    `Author: ${resolvedAuthor} · Level: ${adminLevel} (Centered Labels) · ${zoomMode === 'highest' && dsBounds ? 'Highest-Detail Zoom' : 'National Extent'} · Grid: ${showGrid ? 'On' : 'Off'} · Thresholds Mod ≥${thresholds.moderateMin}/High ≥${thresholds.highMin}/Crit ≥${thresholds.criticalMin}`;

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 25px system-ui, -apple-system, sans-serif';
  ctx.fillText(resolvedTitle.slice(0, 92), titleStartX, 38);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText(`${resolvedSubtitle.slice(0, 146)}`, titleStartX, 69);

  // Right badge in header showing Author & Admin Level clearly for PPT inserts
  ctx.textAlign = 'right';
  ctx.fillStyle = '#6ee7b7';
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillText(`AUTHOR: ${resolvedAuthor.toUpperCase()}`, W - 28, 36);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px monospace';
  ctx.fillText(`${adminLevel.toUpperCase()} LEVEL · 2880×1980 PPT READY`, W - 28, 62);
  ctx.textAlign = 'left';

  const project = (
    [lon, lat]: number[],
    box = { x: mapX, y: mapY, w: mapW, h: mapH, minLon, maxLon, minLat, maxLat }
  ): [number, number] => {
    const x = box.x + ((lon - box.minLon) / (box.maxLon - box.minLon)) * box.w;
    const y = box.y + ((box.maxLat - lat) / (box.maxLat - box.minLat)) * box.h;
    return [x, y];
  };

  // Map frame background
  ctx.fillStyle = '#eef2f6';
  ctx.fillRect(mapX, mapY, mapW, mapH);

  // Indian Ocean coastal backdrop when coastal longitude visible
  if (maxLon > 39.4 && minLon < 40.9) {
    ctx.fillStyle = '#dbeafe';
    const [oceanX] = project([Math.max(minLon, 39.4), midLat]);
    ctx.fillRect(oceanX, mapY, mapX + mapW - oceanX, mapH);
  }

  // Optional Coordinate Graticule Grid & Edge Coordinate Ticks
  if (showGrid) {
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 0.9;
    ctx.font = '11px monospace';
    ctx.fillStyle = '#475569';

    const lonStep = formatGridStep(maxLon - minLon);
    const latStep = formatGridStep(maxLat - minLat);
    const firstLon = Math.ceil(minLon / lonStep) * lonStep;
    const firstLat = Math.ceil(minLat / latStep) * latStep;
    const decimals = lonStep < 0.2 ? 2 : lonStep < 1 ? 1 : 0;

    for (let lon = firstLon; lon <= maxLon + 1e-6; lon += lonStep) {
      const [gx] = project([lon, minLat]);
      if (gx >= mapX + 4 && gx <= mapX + mapW - 4) {
        ctx.beginPath();
        ctx.moveTo(gx, mapY);
        ctx.lineTo(gx, mapY + mapH);
        ctx.stroke();
        const label = `${lon.toFixed(decimals)}°E`;
        ctx.textAlign = 'center';
        ctx.fillText(label, gx, mapY - 8);
        ctx.fillText(label, gx, mapY + mapH + 17);
        ctx.textAlign = 'left';
      }
    }
    for (let lat = firstLat; lat <= maxLat + 1e-6; lat += latStep) {
      const [, gy] = project([minLon, lat]);
      if (gy >= mapY + 4 && gy <= mapY + mapH - 4) {
        ctx.beginPath();
        ctx.moveTo(mapX, gy);
        ctx.lineTo(mapX + mapW, gy);
        ctx.stroke();
        const label = `${Math.abs(lat).toFixed(decimals)}°${lat < 0 ? 'S' : 'N'}`;
        ctx.fillText(label, 8, gy + 4);
      }
    }
  }

  const drawPolygon = (
    ring: number[][],
    fillStyle: string | null,
    strokeStyle: string | null,
    lineWidth = 1,
    dashed?: number[],
    box?: { x: number; y: number; w: number; h: number; minLon: number; maxLon: number; minLat: number; maxLat: number },
    clipToBox = false
  ) => {
    const activeBox = box ?? { x: mapX, y: mapY, w: mapW, h: mapH, minLon, maxLon, minLat, maxLat };
    const finalRing = clipToBox ? clipPolygonToBounds(ring, activeBox) : ring;
    if (!finalRing || finalRing.length < 3) return;
    ctx.save();
    ctx.beginPath();
    finalRing.forEach((pt, idx) => {
      const [px, py] = project(pt, activeBox);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    if (dashed) ctx.setLineDash(dashed);
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.restore();
  };

  // True QGIS Multi-Ring Buffer donut renderer using Canvas evenodd fill clipped cleanly to activeBox
  const drawDonutBufferBand = (
    outerRing: number[][],
    innerHoleRing: number[][],
    fillStyle: string,
    strokeStyle: string,
    lineWidth = 1.0,
    box?: { x: number; y: number; w: number; h: number; minLon: number; maxLon: number; minLat: number; maxLat: number }
  ) => {
    if (!outerRing || outerRing.length < 3 || !innerHoleRing || innerHoleRing.length < 3) return;
    const activeBox = box ?? { x: mapX, y: mapY, w: mapW, h: mapH, minLon, maxLon, minLat, maxLat };
    ctx.save();
    ctx.beginPath();
    ctx.rect(activeBox.x, activeBox.y, activeBox.w, activeBox.h);
    ctx.clip();

    // Fill annular band (outer ring minus inner hole) with evenodd rule so opacity never double-stacks
    ctx.beginPath();
    outerRing.forEach((pt, idx) => {
      const [px, py] = project(pt, activeBox);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    innerHoleRing.forEach((pt, idx) => {
      const [px, py] = project(pt, activeBox);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = fillStyle;
    ctx.fill('evenodd');

    // Stroke only the outer band perimeter cleanly with rounded joins
    ctx.beginPath();
    outerRing.forEach((pt, idx) => {
      const [px, py] = project(pt, activeBox);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  };

  const baseBufOp = Math.max(0.12, Math.min(0.8, opts.bufferOpacity ?? 0.42));

  // Clip inside main map frame
  ctx.save();
  ctx.beginPath();
  ctx.rect(mapX, mapY, mapW, mapH);
  ctx.clip();

  const mainBox = { x: mapX, y: mapY, w: mapW, h: mapH, minLon, maxLon, minLat, maxLat };

  // 1. Tanzania Administrative Boundaries + Distinct Professional Region Colors / Risk Fill
  const compMap = new Map(opts.computedDistricts.map((d) => [d.id, d]));
  const showDistricts = opts.showDistrictRiskBands !== false;
  if (showDistrictBoundaries && effectiveRawDistricts.length > 0) {
    effectiveRawDistricts.forEach((feat) => {
      const comp = compMap.get(feat.properties.id);
      const baseColor = comp ? getRiskColor(comp.riskLevel) : '#94a3b8';
      const regionColor = getRegionCartographicColor(feat.properties.region, regionPalette);
      const fillColor = colorByRegion
        ? `${regionColor}dd`
        : showDistricts
          ? `${baseColor}44`
          : 'rgba(255,255,255,0.58)';
      drawPolygon(
        feat.geometry.coordinates[0],
        fillColor,
        colorByRegion ? '#334155' : adminLevel === 'Regional' ? '#64748b' : '#334155',
        onlySelectedAdmin ? 2.0 : adminLevel === 'Regional' ? 1.1 : 1.6,
        undefined,
        mainBox,
        isHighestZoomed
      );
    });
  }

  // Ward Boundaries when adminLevel === 'Ward' and focusLayer exists
  const wardPolygons =
    showDistrictBoundaries && adminLevel === 'Ward' && focusLayer
      ? buildWardBoundariesFromFeatures(focusLayer.features, effectiveRawDistricts)
      : [];
  if (showDistrictBoundaries && adminLevel === 'Ward' && wardPolygons.length > 0) {
    wardPolygons.forEach((w) => {
      drawPolygon(
        w.geometry.coordinates[0],
        'rgba(15, 118, 110, 0.08)',
        '#0f766e',
        1.8,
        [6, 3],
        mainBox,
        true
      );
    });
  }

  // 2. QGIS Multi-Ring Buffer Bands (0–5 km High, >5–10 km Medium, >10–15 km Outer)
  // Non-overlapping annular donuts with graduated opacity clipped cleanly to map frame
  if (opts.showProtectedBuffers !== false && activeProtectedAreas.length > 0) {
    activeProtectedAreas.forEach((pa) => {
      const qgisBands = createQgisMultiRingBufferBands(pa.geometry, [5, 10, 15], 8);
      const lowBand = qgisBands.find((b) => b.outerKm === 15);
      const medBand = qgisBands.find((b) => b.outerKm === 10);
      const highBand = qgisBands.find((b) => b.outerKm === 5);
      if (lowBand) {
        drawDonutBufferBand(
          lowBand.outerRing,
          lowBand.innerHoleRing,
          `rgba(22, 163, 74, ${(baseBufOp * 0.28).toFixed(2)})`,
          `rgba(22, 163, 74, ${Math.min(0.55, baseBufOp * 0.85).toFixed(2)})`,
          0.95,
          mainBox
        );
      }
      if (medBand) {
        drawDonutBufferBand(
          medBand.outerRing,
          medBand.innerHoleRing,
          `rgba(217, 119, 6, ${(baseBufOp * 0.56).toFixed(2)})`,
          `rgba(217, 119, 6, ${Math.min(0.72, baseBufOp + 0.12).toFixed(2)})`,
          1.1,
          mainBox
        );
      }
      if (highBand) {
        drawDonutBufferBand(
          highBand.outerRing,
          highBand.innerHoleRing,
          `rgba(220, 38, 38, ${baseBufOp.toFixed(2)})`,
          `rgba(220, 38, 38, ${Math.min(0.9, baseBufOp + 0.25).toFixed(2)})`,
          1.35,
          mainBox
        );
      }
    });
  }

  // 3. Selected Protected Features of Interest (Source Contours — National Parks, Forest Reserves, Game Reserves, etc.)
  if (showProtectedPolygons) {
    activeProtectedAreas.forEach((pa) => {
      const style =
        PROTECTED_CATEGORY_COLORS[pa.properties.featureCategory] ??
        PROTECTED_CATEGORY_COLORS['National Park'];
      drawPolygon(
        pa.geometry.coordinates[0],
        `${style.fill}66`,
        style.stroke,
        2.1,
        undefined,
        mainBox,
        true
      );
      if (showCenterNames) {
        const [cLat, cLon] = computePolygonCentroid(pa.geometry);
        if (cLon >= minLon && cLon <= maxLon && cLat >= minLat && cLat <= maxLat) {
          const [px, py] = project([cLon, cLat]);
          const shortName = pa.properties.name.replace(
            / National Park| Game Reserve| Forest Reserve| Conservation Area/g,
            ''
          );
          ctx.font = 'italic bold 10.5px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.fillText(shortName, px + 1, py + 1);
          ctx.fillStyle = style.stroke;
          ctx.fillText(shortName, px, py);
          ctx.textAlign = 'left';
        }
      }
    });
  }

  // 4. River Basins (optional when user opts in/out)
  if (showRivers) {
    opts.riverBasins.forEach((rb) => {
      ctx.save();
      ctx.beginPath();
      rb.geometry.coordinates.forEach((pt, idx) => {
        const [px, py] = project(pt);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.restore();
    });
  }

  // 4b. Custom User-Added Natural Layers of Interest
  customInterestLayers.forEach((layer) => {
    const stroke = layer.color || '#7c3aed';
    layer.features.forEach((f) => {
      if (f.geometry.type === 'Polygon') {
        drawPolygon(f.geometry.coordinates[0], `${stroke}33`, stroke, 2.0, [5, 3], mainBox, true);
      } else if (f.geometry.type === 'LineString') {
        ctx.save();
        ctx.beginPath();
        f.geometry.coordinates.forEach((pt, idx) => {
          const [px, py] = project(pt);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
      } else if (f.geometry.type === 'Point') {
        const [lon, lat] = f.geometry.coordinates;
        if (lon < minLon || lon > maxLon || lat < minLat || lat > maxLat) return;
        const [px, py] = project([lon, lat]);
        ctx.fillStyle = stroke;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(px, py, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    });
  });

  // 5. Project Sites & Waypoints (respecting layer visibility toggles)
  if (opts.showProjects !== false) {
    opts.projects.forEach((p) => {
      const outerKm = Math.max(15, p.bufferKm);
      [
        { km: outerKm, fill: 'rgba(22, 163, 74, 0.14)', stroke: '#16a34a' },
        { km: 10, fill: 'rgba(217, 119, 6, 0.20)', stroke: '#d97706' },
        { km: 5, fill: 'rgba(220, 38, 38, 0.28)', stroke: '#dc2626' },
      ].forEach((r) => {
        drawPolygon(createGeodesicBufferRing(p.lat, p.lon, r.km, 36), r.fill, r.stroke, 1.4, undefined, mainBox, true);
      });
      const [px, py] = project([p.lon, p.lat]);
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(px, py, 4.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  if (opts.activeBufferCenter) {
    const [bLat, bLon] = opts.activeBufferCenter;
    const outerKm = Math.max(15, opts.activeBufferRadiusKm ?? 25);
    [
      { km: outerKm, fill: 'rgba(22, 163, 74, 0.15)', stroke: '#16a34a' },
      { km: 10, fill: 'rgba(217, 119, 6, 0.20)', stroke: '#d97706' },
      { km: 5, fill: 'rgba(220, 38, 38, 0.28)', stroke: '#dc2626' },
    ].forEach((r) => {
      drawPolygon(createGeodesicBufferRing(bLat, bLon, r.km, 40), r.fill, r.stroke, 2, undefined, mainBox, true);
    });
  }

  if (opts.showWaypoints !== false) {
    opts.waypoints.forEach((w) => {
      const [wx, wy] = project([w.lon, w.lat]);
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(wx, wy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  }

  // 6. Uploaded CSV / Dataset Features across ALL 100% of growers (respecting includeCsvLayer & visibleOnMap)
  const datasetsToRender = !includeCsvLayer
    ? []
    : focusLayer
      ? [focusLayer]
      : (opts.datasets ?? []).filter((d) => d.visibleOnMap !== false);

  const sortedFocusRegistry: Array<{
    rank: number;
    name: string;
    riskCategory: string;
    score: number;
    color: string;
    lat: number;
    lon: number;
  }> = [];

  let assessedRiskCounts = { critical: 0, high: 0, moderate: 0, low: 0 };
  let assessedBufferCounts = { high0to5km: 0, medium5to10km: 0, lowOver10km: 0 };
  let totalFeaturesAssessed = 0;

  const renderFeaturesToViewport = (
    ds: DatasetRecord,
    box: { x: number; y: number; w: number; h: number; minLon: number; maxLon: number; minLat: number; maxLat: number },
    isInset: boolean
  ) => {
    const placedLabelBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];
    const overridePAs = isSingleLayerIsolation ? activeProtectedAreas : undefined;

    // Evaluate 100% of features in dataset
    const rankedFeatures = ds.features.map((f, originalIdx) => ({
      feature: f,
      originalIdx,
      meta: getFeatureRiskMeta(f, thresholds, overridePAs),
    }));

    if (!isInset && (ds === focusLayer || !focusLayer)) {
      totalFeaturesAssessed += rankedFeatures.length;
      rankedFeatures.forEach(({ meta }) => {
        if (meta.level === 'Critical') assessedRiskCounts.critical++;
        else if (meta.level === 'High') assessedRiskCounts.high++;
        else if (meta.level === 'Moderate') assessedRiskCounts.moderate++;
        else assessedRiskCounts.low++;

        if (meta.bufferTier === 'High Risk') assessedBufferCounts.high0to5km++;
        else if (meta.bufferTier === 'Medium Risk') assessedBufferCounts.medium5to10km++;
        else assessedBufferCounts.lowOver10km++;
      });
    }

    const highToLow = [...rankedFeatures].sort((a, b) => b.meta.score - a.meta.score);
    const rankMap = new Map<DatasetFeature, number>();
    highToLow.forEach((item, rIdx) => {
      rankMap.set(item.feature, rIdx + 1);
      if (!isInset && rIdx < 15 && (ds === focusLayer || !focusLayer) && item.feature.geometry.type === 'Point') {
        const [lon, lat] = item.feature.geometry.coordinates;
        sortedFocusRegistry.push({
          rank: rIdx + 1,
          name: getFeatureLabel(item.feature, item.originalIdx),
          riskCategory: item.meta.categoryLabel,
          score: item.meta.score,
          color: item.meta.color,
          lat,
          lon,
        });
      }
    });

    const lowToHighDrawOrder = [...highToLow].reverse();
    const shouldDrawBuffers =
      opts.showProtectedBuffers !== false &&
      !opts.isBoundaryStudioMap &&
      (Boolean(focusLayer) || ds.features.length <= 60);
    const isDenseCloud = ds.features.length > 350;

    // Draw concentric 0-5 / >5-10 / >10 km site buffers only for small point sets (protected area buffers already cover large grower sets)
    if (shouldDrawBuffers && !isDenseCloud) {
      lowToHighDrawOrder.slice(-90).forEach(({ feature: f }) => {
        if (f.geometry.type === 'Point') {
          const [lon, lat] = f.geometry.coordinates;
          [
            { km: 15, fill: 'rgba(22, 163, 74, 0.10)', stroke: '#16a34a', dash: [4, 3] },
            { km: 10, fill: 'rgba(217, 119, 6, 0.14)', stroke: '#d97706', dash: [4, 2] },
            { km: 5, fill: 'rgba(220, 38, 38, 0.22)', stroke: '#dc2626', dash: undefined },
          ].forEach((b) => {
            drawPolygon(
              createGeodesicBufferRing(lat, lon, b.km, 32),
              b.fill,
              b.stroke,
              1.25,
              b.dash,
              box,
              true
            );
          });
        } else if (f.geometry.type === 'Polygon') {
          const qBands = createQgisMultiRingBufferBands(f.geometry, [5, 10, 15], 8);
          const lb = qBands.find((b) => b.outerKm === 15);
          const mb = qBands.find((b) => b.outerKm === 10);
          const hb = qBands.find((b) => b.outerKm === 5);
          if (lb) drawDonutBufferBand(lb.outerRing, lb.innerHoleRing, `rgba(22, 163, 74, ${(baseBufOp * 0.28).toFixed(2)})`, 'rgba(22, 163, 74, 0.45)', 0.9, box);
          if (mb) drawDonutBufferBand(mb.outerRing, mb.innerHoleRing, `rgba(217, 119, 6, ${(baseBufOp * 0.56).toFixed(2)})`, 'rgba(217, 119, 6, 0.65)', 1.05, box);
          if (hb) drawDonutBufferBand(hb.outerRing, hb.innerHoleRing, `rgba(220, 38, 38, ${baseBufOp.toFixed(2)})`, 'rgba(220, 38, 38, 0.85)', 1.25, box);
        }
      });
    }

    // Draw 100% of grower/feature dots (adaptive crisp radius for 3,800+ growers)
    lowToHighDrawOrder.forEach(({ feature: f, meta }) => {
      if (f.geometry.type === 'Point') {
        const [lon, lat] = f.geometry.coordinates;
        if (lon < box.minLon || lon > box.maxLon || lat < box.minLat || lat > box.maxLat) return;
        const [px, py] = project([lon, lat], box);
        const radius = isDenseCloud
          ? isInset
            ? 2.8
            : meta.score >= thresholds.highMin
              ? 4.4
              : 3.4
          : isInset
            ? 6.0
            : meta.score >= thresholds.highMin
              ? 7.8
              : 6.4;

        if (!isDenseCloud) {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(px, py, radius + 2.0, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = meta.color;
        ctx.strokeStyle = isDenseCloud ? '#ffffff' : '#0f172a';
        ctx.lineWidth = isDenseCloud ? 0.7 : 1.3;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (f.geometry.type === 'LineString') {
        ctx.save();
        ctx.beginPath();
        f.geometry.coordinates.forEach((pt, pIdx) => {
          const [px, py] = project(pt, box);
          if (pIdx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.strokeStyle = ds.color || '#0ea5e9';
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.restore();
      } else if (f.geometry.type === 'Polygon') {
        const isMerged = Boolean(f.properties._grmasMergedBoundary);
        const isSubGroup = Boolean(f.properties._grmasGroupPolygon);
        if (isMerged) {
          const fillHex = polySym?.fillColor || '#065f46';
          const strokeHex = polySym?.strokeColor || '#064e3b';
          const fillOp = polySym?.fillOpacity ?? 0.24;
          const sw = polySym?.strokeWidth ?? (isInset ? 3.0 : 2.8);
          const dashArr =
            polySym?.dashPattern === 'dashed'
              ? [10, 6]
              : polySym?.dashPattern === 'dotted'
                ? [3, 4]
                : undefined;
          drawPolygon(
            f.geometry.coordinates[0],
            hexToRgba(fillHex, fillOp),
            strokeHex,
            sw,
            dashArr,
            box,
            true
          );
          if (polySym?.showVertices !== false) {
            const ring = f.geometry.coordinates[0] ?? [];
            ring.slice(0, -1).forEach((pt) => {
              const [vx, vy] = project(pt, box);
              ctx.fillStyle = '#ffffff';
              ctx.strokeStyle = strokeHex;
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.arc(vx, vy, isInset ? 3.5 : 3.0, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            });
          }
          if (!isInset && showCenterNames && f.properties.name) {
            const [cLat, cLon] = computePolygonCentroid(f.geometry);
            if (cLon >= box.minLon && cLon <= box.maxLon && cLat >= box.minLat && cLat <= box.maxLat) {
              const [cx, cy] = project([cLon, cLat], box);
              ctx.save();
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.font = 'bold 12px system-ui, sans-serif';
              ctx.lineWidth = 3.8;
              ctx.strokeStyle = 'rgba(255,255,255,0.95)';
              ctx.strokeText(String(f.properties.name).slice(0, 38), cx, cy);
              ctx.fillStyle = strokeHex;
              ctx.fillText(String(f.properties.name).slice(0, 38), cx, cy);
              ctx.restore();
            }
          }
        } else if (isSubGroup) {
          drawPolygon(
            f.geometry.coordinates[0],
            'rgba(14, 165, 233, 0.14)',
            '#0369a1',
            1.6,
            [5, 3],
            box,
            true
          );
        } else {
          drawPolygon(f.geometry.coordinates[0], `${meta.color}55`, meta.color, 2, undefined, box, true);
        }
      }
    });

    // High-priority callout labels (capped cleanly so zoomed PPT map stays readable)
    if (!isInset) {
      highToLow.slice(0, isDenseCloud ? 18 : 34).forEach(({ feature: f, originalIdx, meta }) => {
        if (f.geometry.type !== 'Point') return;
        const [lon, lat] = f.geometry.coordinates;
        const [px, py] = project([lon, lat], box);
        if (px < box.x + 8 || px > box.x + box.w - 8 || py < box.y + 8 || py > box.y + box.h - 8) return;

        const rank = rankMap.get(f) ?? originalIdx + 1;
        const name = getFeatureLabel(f, originalIdx).slice(0, 20);
        const line1 = `#${rank} ${name} (${meta.score.toFixed(0)})`;
        const line2 = meta.categoryLabel;

        ctx.font = 'bold 9.5px system-ui, sans-serif';
        const w1 = ctx.measureText(line1).width;
        ctx.font = '8.5px monospace';
        const w2 = ctx.measureText(line2).width;
        const boxW = Math.max(w1, w2) + 10;
        const boxH = 24;

        const offsets: Array<[number, number]> = [
          [9, -14],
          [-boxW - 9, -14],
          [9, 8],
          [-boxW - 9, 8],
        ];

        let chosen: { x: number; y: number } | null = null;
        for (const [ox, oy] of offsets) {
          const bx = Math.max(box.x + 4, Math.min(box.x + box.w - boxW - 4, px + ox));
          const by = Math.max(box.y + 4, Math.min(box.y + box.h - boxH - 4, py + oy));
          const collides = placedLabelBoxes.some(
            (b) => bx < b.x + b.w + 3 && bx + boxW + 3 > b.x && by < b.y + b.h + 3 && by + boxH + 3 > b.y
          );
          if (!collides) {
            chosen = { x: bx, y: by };
            break;
          }
        }
        if (!chosen) return;
        placedLabelBoxes.push({ x: chosen.x, y: chosen.y, w: boxW, h: boxH });

        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.fillRect(chosen.x, chosen.y, boxW, boxH);
        ctx.strokeStyle = meta.color;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(chosen.x, chosen.y, boxW, boxH);

        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 9.5px system-ui, sans-serif';
        ctx.fillText(line1, chosen.x + 5, chosen.y + 10);
        ctx.fillStyle = meta.color;
        ctx.font = '8.5px monospace';
        ctx.fillText(line2, chosen.x + 5, chosen.y + 20);
      });
    }
  };

  datasetsToRender.forEach((ds) => renderFeaturesToViewport(ds, mainBox, false));

  // 7. FORCED CENTERED ADMINISTRATIVE LEVEL LABELS (NEVER SKIPPED BY POINT COLLISION)
  if (showCenterNames && showDistrictBoundaries && effectiveRawDistricts.length > 0) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const drawForcedCenteredLabel = (
      text: string,
      lat: number,
      lon: number,
      font: string,
      color = '#0f172a'
    ) => {
      if (lon < minLon || lon > maxLon || lat < minLat || lat > maxLat) return;
      const [cx, cy] = project([lon, lat]);
      if (cx < mapX + 18 || cx > mapX + mapW - 18 || cy < mapY + 14 || cy > mapY + mapH - 14) return;
      ctx.font = font;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4.2;
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.strokeText(text, cx, cy);
      ctx.fillStyle = color;
      ctx.fillText(text, cx, cy);
    };

    if (adminLevel === 'National') {
      const labelLat = Math.max(minLat + (maxLat - minLat) * 0.15, Math.min(maxLat - (maxLat - minLat) * 0.15, -6.369));
      const labelLon = Math.max(minLon + (maxLon - minLon) * 0.15, Math.min(maxLon - (maxLon - minLon) * 0.15, 34.8888));
      drawForcedCenteredLabel(
        'UNITED REPUBLIC OF TANZANIA',
        labelLat,
        labelLon,
        'bold 18px system-ui, sans-serif',
        '#064e3b'
      );
    } else if (adminLevel === 'Regional') {
      const regions = computeRegionCentroids(effectiveRawDistricts);
      regions.forEach((r) => {
        drawForcedCenteredLabel(
          `${r.region.toUpperCase()} REGION`,
          r.centroid[0],
          r.centroid[1],
          onlySelectedAdmin ? 'bold 13.5px system-ui, sans-serif' : 'bold 12px system-ui, sans-serif',
          '#0f172a'
        );
      });
    } else if (adminLevel === 'Regional+District') {
      const regions = computeRegionCentroids(effectiveRawDistricts);
      regions.forEach((r) => {
        drawForcedCenteredLabel(
          `${r.region.toUpperCase()} REGION`,
          r.centroid[0],
          r.centroid[1],
          isHighestZoomed ? 'bold 14.5px system-ui, sans-serif' : 'bold 11.5px system-ui, sans-serif',
          '#064e3b'
        );
      });
      effectiveComputedDistricts.forEach((d) => {
        drawForcedCenteredLabel(
          `${d.district.split('/')[0].trim()}`,
          d.centroid[0] - (isHighestZoomed ? 0.015 : 0.08),
          d.centroid[1],
          isHighestZoomed ? 'bold 11.5px system-ui, sans-serif' : 'bold 9.5px system-ui, sans-serif',
          '#1e293b'
        );
      });
    } else if (adminLevel === 'Ward') {
      if (wardPolygons.length > 0) {
        wardPolygons.forEach((w) => {
          drawForcedCenteredLabel(
            `${w.name} (${w.pointCount})`,
            w.centroid[0],
            w.centroid[1],
            'bold 11.5px system-ui, sans-serif',
            '#0f766e'
          );
        });
      } else {
        effectiveComputedDistricts.forEach((d) => {
          drawForcedCenteredLabel(
            `${d.district.split('/')[0].trim()}`,
            d.centroid[0],
            d.centroid[1],
            'bold 11.5px system-ui, sans-serif',
            '#0f172a'
          );
        });
      }
    } else {
      // District Level (forced centered District Names)
      effectiveComputedDistricts.forEach((d) => {
        drawForcedCenteredLabel(
          `${d.district.split('/')[0].trim().toUpperCase()}`,
          d.centroid[0],
          d.centroid[1],
          isHighestZoomed ? 'bold 13px system-ui, sans-serif' : 'bold 10.5px system-ui, sans-serif',
          '#0f172a'
        );
      });
    }
    ctx.restore();
  }

  // 8. LOCATOR / DETAIL INSET
  // If zoomed to highest detail, show a Full Tanzania Locator Map Inset in bottom-left highlighting zoomed extent!
  // If on Full Tanzania national view with localized dataset, show zoomed Detail Inset in bottom-left.
  if (isHighestZoomed) {
    const inW = 310;
    const inH = 250;
    const inX = mapX + 18;
    const inY = mapY + mapH - inH - 58;

    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.fillRect(inX, inY, inW, inH);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.strokeRect(inX, inY, inW, inH);

    ctx.fillStyle = '#0f2a24';
    ctx.fillRect(inX, inY, inW, 22);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.fillText('TANZANIA LOCATOR INSET (STUDY EXTENT)', inX + 8, inY + 15);

    const insetArea = { x: inX + 6, y: inY + 26, w: inW - 12, h: inH - 32 };
    const insetBox = {
      ...insetArea,
      ...fitBoundsToAspect(tanzaniaDefault, insetArea.w, insetArea.h),
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(insetArea.x, insetArea.y, insetArea.w, insetArea.h);
    ctx.clip();
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(insetArea.x, insetArea.y, insetArea.w, insetArea.h);

    if (showDistrictBoundaries) {
      effectiveRawDistricts.forEach((feat) => {
        drawPolygon(feat.geometry.coordinates[0], '#e2e8f0', '#64748b', 0.8, undefined, insetBox);
      });
    }
    if (showProtectedPolygons) {
      activeProtectedAreas.forEach((pa) => {
        const style =
          PROTECTED_CATEGORY_COLORS[pa.properties.featureCategory] ??
          PROTECTED_CATEGORY_COLORS['National Park'];
        drawPolygon(pa.geometry.coordinates[0], `${style.fill}66`, style.stroke, 0.8, undefined, insetBox);
      });
    }

    // Red extent rectangle marking zoomed study area inside Tanzania
    const [ex1, ey2] = project([minLon, minLat], insetBox);
    const [ex2, ey1] = project([maxLon, maxLat], insetBox);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.20)';
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2;
    const rw = Math.max(10, ex2 - ex1);
    const rh = Math.max(10, ey2 - ey1);
    ctx.fillRect(ex1, ey1, rw, rh);
    ctx.strokeRect(ex1, ey1, rw, rh);
    ctx.restore();
  } else if (focusLayer && dsBounds) {
    const pad = 0.35;
    const bx1 = dsBounds.minLon - pad;
    const bx2 = dsBounds.maxLon + pad;
    const by1 = dsBounds.minLat - pad;
    const by2 = dsBounds.maxLat + pad;
    const [x1, y2] = project([bx1, by1]);
    const [x2, y1] = project([bx2, by2]);

    ctx.save();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x1, y1, Math.max(24, x2 - x1), Math.max(24, y2 - y1));
    ctx.restore();

    const isSubExtent = bx2 - bx1 < 6.5 && by2 - by1 < 6.5;
    if (isSubExtent) {
      const inW = 360;
      const inH = 270;
      const inX = mapX + 18;
      const inY = mapY + mapH - inH - 58;

      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.fillRect(inX, inY, inW, inH);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.strokeRect(inX, inY, inW, inH);

      ctx.fillStyle = '#0f2a24';
      ctx.fillRect(inX, inY, inW, 24);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10.5px system-ui, sans-serif';
      ctx.fillText(`LOCATION DETAIL INSET: ${focusLayer.name.slice(0, 32)}`, inX + 8, inY + 16);

      const lonSpan = Math.max(0.015, dsBounds.maxLon - dsBounds.minLon);
      const latSpan = Math.max(0.015, dsBounds.maxLat - dsBounds.minLat);
      const insetArea = { x: inX + 6, y: inY + 28, w: inW - 12, h: inH - 34 };
      const insetBox = {
        ...insetArea,
        ...fitBoundsToAspect(
          {
            minLon: dsBounds.minLon - Math.max(0.012, lonSpan * 0.28),
            maxLon: dsBounds.maxLon + Math.max(0.012, lonSpan * 0.28),
            minLat: dsBounds.minLat - Math.max(0.012, latSpan * 0.28),
            maxLat: dsBounds.maxLat + Math.max(0.012, latSpan * 0.28),
          },
          insetArea.w,
          insetArea.h
        ),
      };

      ctx.save();
      ctx.beginPath();
      ctx.rect(insetArea.x, insetArea.y, insetArea.w, insetArea.h);
      ctx.clip();

      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(insetArea.x, insetArea.y, insetArea.w, insetArea.h);

      if (showDistrictBoundaries) {
        effectiveRawDistricts.forEach((feat) => {
          const comp = compMap.get(feat.properties.id);
          const baseColor = comp ? getRiskColor(comp.riskLevel) : '#94a3b8';
          drawPolygon(feat.geometry.coordinates[0], `${baseColor}38`, '#475569', 1.2, undefined, insetBox, true);
        });
      }
      if (showProtectedPolygons) {
        activeProtectedAreas.forEach((pa) => {
          const style =
            PROTECTED_CATEGORY_COLORS[pa.properties.featureCategory] ??
            PROTECTED_CATEGORY_COLORS['National Park'];
          drawPolygon(pa.geometry.coordinates[0], `${style.fill}55`, style.stroke, 1.4, [4, 3], insetBox, true);
        });
      }
      renderFeaturesToViewport(focusLayer, insetBox, true);
      ctx.restore();
    }
  }

  // Optional Ownership Watermark across Map Frame
  if (branding.watermarkEnabled && (branding.watermarkText?.trim() || resolvedOwner)) {
    const wmText = (branding.watermarkText?.trim() || resolvedOwner).toUpperCase();
    const wmAlpha = Math.max(0.05, Math.min(0.4, branding.watermarkOpacity ?? 0.14));
    ctx.save();
    ctx.translate(mapX + mapW / 2, mapY + mapH / 2);
    ctx.rotate(-Math.PI / 6);
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.fillStyle = `rgba(15, 23, 42, ${wmAlpha})`;
    ctx.textAlign = 'center';
    for (let ry = -460; ry <= 460; ry += 230) {
      for (let rx = -520; rx <= 520; rx += 560) {
        ctx.fillText(wmText, rx, ry);
      }
    }
    ctx.restore();
  }

  // Configurable North Arrow top-right of map (classic / compass / minimal)
  const naX = mapX + mapW - 44;
  const naY = mapY + 48;
  const northStyle = branding.northArrowStyle ?? 'classic';
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.beginPath();
  ctx.arc(naX, naY, 25, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (northStyle === 'compass') {
    // 8-point Compass Rose
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(naX - 16, naY);
    ctx.lineTo(naX + 16, naY);
    ctx.moveTo(naX, naY - 16);
    ctx.lineTo(naX, naY + 16);
    ctx.stroke();
    ctx.fillStyle = '#065f46';
    ctx.beginPath();
    ctx.moveTo(naX, naY - 18);
    ctx.lineTo(naX - 6, naY);
    ctx.lineTo(naX, naY - 3);
    ctx.lineTo(naX + 6, naY);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(naX, naY + 16);
    ctx.lineTo(naX - 5, naY);
    ctx.lineTo(naX + 5, naY);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 9.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', naX, naY - 19 + 8);
    ctx.fillText('S', naX, naY + 23);
  } else if (northStyle === 'minimal') {
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(naX, naY + 11);
    ctx.lineTo(naX, naY - 15);
    ctx.lineTo(naX - 6, naY - 6);
    ctx.moveTo(naX, naY - 15);
    ctx.lineTo(naX + 6, naY - 6);
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', naX, naY + 21);
  } else {
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(naX, naY - 16);
    ctx.lineTo(naX - 7, naY + 8);
    ctx.lineTo(naX, naY + 2);
    ctx.lineTo(naX + 7, naY + 8);
    ctx.closePath();
    ctx.fill();
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', naX, naY + 21);
  }
  ctx.textAlign = 'left';

  // Dynamic Scale Bar bottom-left (km or dual km + mi)
  const sbX = mapX + 24;
  const sbY = mapY + mapH - (branding.disclaimerFooter?.trim() ? 38 : 22);
  const totalMapWidthKm = haversineDistanceKm(midLat, minLon, midLat, maxLon);
  const scaleChoices = [2, 5, 10, 20, 50, 100, 200, 300];
  let scaleKm = scaleChoices[0];
  for (const s of scaleChoices) {
    if (s <= totalMapWidthKm * 0.25) scaleKm = s;
  }
  const pxPerKm = mapW / Math.max(0.5, totalMapWidthKm);
  const barW = Math.max(70, Math.min(260, Math.round(scaleKm * pxPerKm)));
  const showDualUnits = branding.scaleUnits === 'km+mi';
  const scaleMi = (scaleKm * 0.621371).toFixed(1);

  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.fillRect(sbX - 10, sbY - 22, barW + (showDualUnits ? 120 : 68), showDualUnits ? 42 : 34);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(sbX, sbY, barW / 2, 6);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1;
  ctx.strokeRect(sbX + barW / 2, sbY, barW / 2, 6);
  ctx.font = 'bold 11px monospace';
  ctx.fillText('0', sbX - 2, sbY - 6);
  ctx.fillText(`${scaleKm / 2}`, sbX + barW / 2 - 10, sbY - 6);
  ctx.fillText(showDualUnits ? `${scaleKm} km (${scaleMi} mi)` : `${scaleKm} km`, sbX + barW - 14, sbY - 6);

  // Optional Disclaimer Footer Strip along bottom of Map Frame
  if (branding.disclaimerFooter?.trim()) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.fillRect(mapX, mapY + mapH - 20, mapW, 20);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '10px system-ui, sans-serif';
    ctx.fillText(branding.disclaimerFooter.trim().slice(0, 165), mapX + 12, mapY + mapH - 6);
  }

  ctx.restore();

  // Map outer border
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2.2;
  ctx.strokeRect(mapX, mapY, mapW, mapH);

  // Right Cartographic Legend Sidebar
  const legX = mapX + mapW + 22;
  let curY = mapY + 8;
  const panelW = W - legX - 22;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(legX, mapY, panelW, mapH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(legX, mapY, panelW, mapH);

  const drawLegendHeader = (text: string) => {
    curY += 18;
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.fillText(text, legX + 14, curY);
    curY += 6;
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(legX + 14, curY);
    ctx.lineTo(legX + panelW - 14, curY);
    ctx.stroke();
    curY += 15;
  };

  const drawSwatch = (color: string, stroke: string, label: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(legX + 14, curY - 10, 18, 12);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(legX + 14, curY - 10, 18, 12);
    ctx.fillStyle = '#334155';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText(label, legX + 40, curY);
    curY += 18;
  };

  const drawDotLegend = (color: string, label: string) => {
    ctx.fillStyle = color;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(legX + 23, curY - 4, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#334155';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText(label, legX + 40, curY);
    curY += 18;
  };

  if (opts.isBoundaryStudioMap) {
    drawLegendHeader('1. DIGITIZED BOUNDARY POLYGONS');
    drawSwatch('rgba(6, 95, 70, 0.24)', '#064e3b', 'Unified / Digitized Outer Polygon');
    drawSwatch('rgba(14, 165, 233, 0.16)', '#0369a1', 'Spatial Cluster Polygons');
    drawDotLegend('#dc2626', `Bounded CSV Points (${focusLayer ? focusLayer.features.filter((f) => f.geometry.type === 'Point').length : 0})`);
  } else {
    drawLegendHeader('1. BUFFER PROXIMITY RISK BANDS');
    drawSwatch('rgba(220, 38, 38, 0.32)', '#dc2626', `0 – 5 km · High Risk (${assessedBufferCounts.high0to5km})`);
    drawSwatch('rgba(217, 119, 6, 0.28)', '#d97706', `>5 – 10 km · Medium Risk (${assessedBufferCounts.medium5to10km})`);
    drawSwatch('rgba(22, 163, 74, 0.24)', '#16a34a', `>10 km · Low Risk (${assessedBufferCounts.lowOver10km})`);

    curY += 4;
    drawLegendHeader('2. RISK DISTRIBUTION & EXACT RECONCILIATION');
    drawDotLegend('#991b1b', `Critical (≥${thresholds.criticalMin}): ${assessedRiskCounts.critical}`);
    drawDotLegend('#dc2626', `High (${thresholds.highMin}–${(thresholds.criticalMin - 0.1).toFixed(1)}): ${assessedRiskCounts.high}`);
    drawDotLegend('#d97706', `Medium (${thresholds.moderateMin}–${(thresholds.highMin - 0.1).toFixed(1)}): ${assessedRiskCounts.moderate}`);
    drawDotLegend('#16a34a', `Low (<${thresholds.moderateMin}): ${assessedRiskCounts.low}`);

    if (focusLayer) {
      const fedTotal = focusLayer.allPreservedRows?.length ?? focusLayer.features.length;
      ctx.fillStyle = '#ecfdf5';
      ctx.fillRect(legX + 14, curY - 6, panelW - 28, 22);
      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 1;
      ctx.strokeRect(legX + 14, curY - 6, panelW - 28, 22);
      ctx.fillStyle = '#065f46';
      ctx.font = 'bold 10.5px monospace';
      ctx.fillText(
        `Fed ${fedTotal} = Assessed ${totalFeaturesAssessed} (${assessedRiskCounts.critical}+${assessedRiskCounts.high}+${assessedRiskCounts.moderate}+${assessedRiskCounts.low})`,
        legX + 20,
        curY + 8
      );
      curY += 24;
    }
  }

  curY += 2;
  drawLegendHeader(`3. INCLUDED LAYERS (${opts.isBoundaryStudioMap ? 'QGIS COMPOSER' : mapCategoryMode === 'combined' ? 'COMBINED' : mapCategoryMode.toUpperCase()})`);
  if (showDistrictBoundaries && effectiveRawDistricts.length > 0) {
    drawSwatch(
      colorByRegion ? getRegionCartographicColor(effectiveRawDistricts[0]?.properties.region || 'Dodoma', regionPalette) : '#eef2f6',
      '#334155',
      `Admin: ${adminLevel} (${effectiveRawDistricts.length}${onlySelectedAdmin ? ' Selected' : ''} Districts)`
    );
    if (colorByRegion) {
      const distinctRegions = Array.from(new Set(effectiveRawDistricts.map((d) => d.properties.region))).slice(0, 8);
      distinctRegions.forEach((rName) => {
        drawSwatch(getRegionCartographicColor(rName, regionPalette), '#475569', `${rName} Region`);
      });
    }
  }
  if (showRivers && opts.riverBasins.length > 0) {
    drawSwatch('#dbeafe', '#0284c7', `Major River Basins (${opts.riverBasins.length})`);
  }
  if (showProtectedPolygons) {
    (Object.keys(PROTECTED_CATEGORY_COLORS) as ProtectedFeatureCategory[]).forEach((cat) => {
      const isIncluded =
        (opts.mapConfig?.includedProtectedCategories === undefined || includedCats.includes(cat)) &&
        (mapCategoryMode === 'combined' ? includedCats.includes(cat) : cat === mapCategoryMode);
      if (!isIncluded) return;
      const s = PROTECTED_CATEGORY_COLORS[cat];
      const count = activeProtectedAreas.filter((p) => p.properties.featureCategory === cat).length;
      if (count === 0) return;
      drawSwatch(`${s.fill}66`, s.stroke, `${s.shortLabel} (${count})`);
    });
  }
  customInterestLayers.forEach((layer) => {
    drawSwatch(`${layer.color}44`, layer.color, `${layer.name.slice(0, 26)} (${layer.features.length})`);
  });

  curY += 4;
  if (sortedFocusRegistry.length > 0) {
    drawLegendHeader('4. TOP PRIORITY GROWERS / SITES');
    sortedFocusRegistry.slice(0, 7).forEach((item) => {
      ctx.fillStyle = item.color;
      ctx.beginPath();
      ctx.arc(legX + 20, curY - 4, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.fillText(
        `#${item.rank} ${item.name.slice(0, 20)} · ${item.riskCategory}`,
        legX + 31,
        curY
      );
      curY += 12;
      ctx.fillStyle = '#64748b';
      ctx.font = '9px monospace';
      ctx.fillText(
        `${item.lat.toFixed(4)}, ${item.lon.toFixed(4)} · Score ${item.score.toFixed(1)}`,
        legX + 31,
        curY
      );
      curY += 15;
    });
  } else {
    drawLegendHeader('4. HYDROLOGY & NATIONAL SUMMARY');
    if (showRivers && opts.riverBasins.length > 0) {
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(legX + 14, curY - 4);
      ctx.lineTo(legX + 32, curY - 4);
      ctx.stroke();
      ctx.fillStyle = '#334155';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(`River Basin Corridors (${opts.riverBasins.length})`, legX + 40, curY);
      curY += 20;
    }

    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(legX + 14, curY, panelW - 28, 118);
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(legX + 14, curY, panelW - 28, 118);
    curY += 19;
    ctx.font = '10.5px monospace';
    ctx.fillStyle = '#334155';
    [
      `Districts:   ${effectiveComputedDistricts.length}${onlySelectedAdmin ? ' Selected' : ''}`,
      `Crit / High: ${effectiveComputedDistricts.filter((d) => d.riskLevel === 'Critical').length} Crit · ${effectiveComputedDistricts.filter((d) => d.riskLevel === 'High').length} High`,
      `Protected:   ${showProtectedPolygons ? activeProtectedAreas.length : 0} active reserves`,
      `CRS / Grid:  WGS84 · Grid ${showGrid ? 'Enabled' : 'Off'}`,
    ].forEach((line) => {
      ctx.fillText(line, legX + 24, curY);
      curY += 18;
    });
  }

  // Bottom-Right Author, Ownership, Signature & Audit QR Verification Block
  const hasCompliance = Boolean(branding.complianceReportId?.trim());
  const sigBoxH = hasCompliance ? 136 : 122;
  const sigBoxY = mapY + mapH - sigBoxH - 12;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(legX + 14, sigBoxY, panelW - 28, sigBoxH);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(legX + 14, sigBoxY, panelW - 28, sigBoxH);

  const textRightLimit = hasCompliance ? panelW - 122 : panelW - 36;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 10.5px system-ui, sans-serif';
  ctx.fillText('AUTHOR, OWNERSHIP & VERIFICATION', legX + 24, sigBoxY + 18);
  ctx.font = '10.5px system-ui, sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText(`Author: ${resolvedAuthor.slice(0, hasCompliance ? 28 : 38)}`, legX + 24, sigBoxY + 35);
  ctx.fillText(`Owner: ${resolvedOwner.slice(0, hasCompliance ? 28 : 39)}`, legX + 24, sigBoxY + 51);

  const sigName = branding.signatureName?.trim() || resolvedAuthor;
  const sigTitle = branding.signatureTitle?.trim() || 'Lead Environmental GIS Analyst';
  const sigDate = branding.signatureDate?.trim() || new Date().toISOString().slice(0, 10);

  ctx.font = 'italic bold 14px Georgia, serif';
  ctx.fillStyle = '#065f46';
  ctx.fillText(sigName.slice(0, hasCompliance ? 22 : 32), legX + 24, sigBoxY + 74);
  ctx.strokeStyle = '#94a3b8';
  ctx.beginPath();
  ctx.moveTo(legX + 24, sigBoxY + 80);
  ctx.lineTo(legX + 24 + textRightLimit - 18, sigBoxY + 80);
  ctx.stroke();

  ctx.font = '9.5px monospace';
  ctx.fillStyle = '#475569';
  ctx.fillText(`${sigTitle.slice(0, hasCompliance ? 22 : 28)} · ${sigDate}`, legX + 24, sigBoxY + 95);
  ctx.fillText(
    `WGS84/UTM36S · ${isHighestZoomed ? 'Highest Zoom' : 'Tanzania'} · Grid ${showGrid ? 'On' : 'Off'}`,
    legX + 24,
    sigBoxY + 110
  );

  if (hasCompliance && branding.complianceReportId) {
    ctx.fillStyle = '#065f46';
    ctx.font = 'bold 9.5px monospace';
    ctx.fillText(
      `CERT: ${branding.complianceReportId} · SHA256:${(branding.complianceHash || '').slice(0, 10)}`,
      legX + 24,
      sigBoxY + 126
    );
    try {
      const qrPayload = JSON.stringify({
        platform: 'TerraNova Intelligence',
        reportId: branding.complianceReportId,
        hash: (branding.complianceHash || '').slice(0, 16),
        author: resolvedAuthor,
        date: sigDate,
      });
      const qrUrl = await QRCode.toDataURL(qrPayload, {
        width: 96,
        margin: 1,
        color: { dark: '#072620', light: '#ffffff' },
      });
      const qrImg = await loadCanvasImage(qrUrl);
      if (qrImg) {
        const qrSize = 84;
        const qrX = legX + panelW - 22 - qrSize;
        const qrY = sigBoxY + 16;
        ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
        ctx.strokeStyle = '#059669';
        ctx.lineWidth = 1;
        ctx.strokeRect(qrX, qrY, qrSize, qrSize);
        ctx.fillStyle = '#065f46';
        ctx.font = 'bold 8px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('SCAN VERIFY', qrX + qrSize / 2, qrY + qrSize + 11);
        ctx.textAlign = 'left';
      }
    } catch {
      // ignore QR render errors
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to encode PNG map image.'));
    }, 'image/png');
  });
  const dataUrl = canvas.toDataURL('image/png');
  return { blob, dataUrl };
}

