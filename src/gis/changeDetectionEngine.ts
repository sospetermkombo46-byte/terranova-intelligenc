import JSZip from 'jszip';
import type {
  ClimateObservation,
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  GeoGeometry,
  GeoPolygonGeometry,
  ProtectedAreaFeature,
  RiskThresholds,
  RiskWeights,
} from '../types/grmas.ts';
import {
  parseCsvText,
  parseGeoJsonText,
  parseGpxText,
  parseKmlText,
  parseKmzFile,
  parseShapefileZip,
  parseWktText,
  parseXlsxFile,
  runAutomatedImportAnalysis,
} from './importers.ts';
import {
  computePathDistanceKm,
  computePolygonAreaKm2,
  computePolygonCentroid,
  findDistrictForPoint,
  haversineDistanceKm,
} from './spatialMath.ts';

export type ChangeLayerFormat =
  | 'GeoJSON'
  | 'Shapefile'
  | 'KML'
  | 'KMZ'
  | 'GPX'
  | 'WKT'
  | 'CSV'
  | 'Excel'
  | 'GeoTIFF'
  | 'ASCII Grid'
  | 'Raster Image'
  | 'Baseline';

export interface SpatialBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

export interface RasterBandStats {
  min: number;
  max: number;
  mean: number;
  stdDev: number;
  validCount: number;
}

export interface RasterGridData {
  cols: number;
  rows: number;
  bounds: SpatialBounds;
  noDataValue: number | null;
  /** Available bands/indices for raster reclassification (e.g. 'primary', 'exg', 'luminance') */
  bands: Record<string, Float32Array>;
  bandLabels: Record<string, string>;
  defaultBand: string;
  cellAreaHaAtCenter: number;
  crsLabel: string;
}

export interface ChangeLayer {
  id: string;
  name: string;
  format: ChangeLayerFormat;
  kind: 'vector' | 'raster';
  crs: string;
  observedDate: string;
  featureCount: number;
  geometrySummary: string;
  bounds: SpatialBounds;
  numericFields: string[];
  categoricalFields: string[];
  defaultField: string;
  warnings: string[];
  features: DatasetFeature[];
  raster?: RasterGridData;
}

export type ReclassMethod =
  | 'jenks'
  | 'equal-interval'
  | 'quantile'
  | 'std-dev'
  | 'categorical'
  | 'custom';

export type ReclassPresetId =
  | 'auto'
  | 'lulc-ndvi'
  | 'env-risk'
  | 'deforestation'
  | 'biomass';

export type ChangeSectorId =
  | 'forestry'
  | 'agriculture'
  | 'hydrology'
  | 'urban'
  | 'mining'
  | 'conservation'
  | 'coastal'
  | 'climate-risk'
  | 'infrastructure';

export interface ChangeSectorProfile {
  id: ChangeSectorId;
  name: string;
  shortName: string;
  tagline: string;
  defaultMapTitle: string;
  defaultSubtitle: string;
  defaultRamp: ColorRampId;
  higherIsBetter: boolean;
  lossLabel: string;
  gainLabel: string;
  stableLabel: string;
  methodologyNote: string;
  defaultClasses: Array<{
    label: string;
    normMin: number;
    normMax: number;
    categoryMatch: string;
    color: string;
  }>;
}

export const CHANGE_SECTORS: ChangeSectorProfile[] = [
  {
    id: 'forestry',
    name: 'Forestry & Carbon (REDD+ / EUDR)',
    shortName: 'Forestry & Carbon',
    tagline: 'Canopy loss, deforestation fronts, miombo woodland dynamics & carbon stock monitoring',
    defaultMapTitle: 'Multi-Temporal Forest Cover & Canopy Change Assessment',
    defaultSubtitle: 'Reclassified Canopy Transition & Deforestation Detection (REDD+ / EUDR Standard)',
    defaultRamp: 'forest-earth',
    higherIsBetter: true,
    lossLabel: 'Canopy Loss / Deforestation',
    gainLabel: 'Forest Regrowth / Gain',
    stableLabel: 'Persistent Cover',
    methodologyNote:
      'Puyravaud (2003) annualized compound deforestation rate applied across reclassified canopy strata.',
    defaultClasses: [
      { label: 'Water / Wetland', normMin: 0.0, normMax: 0.12, categoryMatch: 'Water,Wetland', color: '#1d4ed8' },
      { label: 'Cleared / Bare Soil', normMin: 0.12, normMax: 0.30, categoryMatch: 'Cleared,Deforested,Bare', color: '#b45309' },
      { label: 'Cropland / Savanna', normMin: 0.30, normMax: 0.50, categoryMatch: 'Cropland,Grassland,Savanna', color: '#eab308' },
      { label: 'Open Woodland / Shrub', normMin: 0.50, normMax: 0.72, categoryMatch: 'Woodland,Open Forest,Shrub', color: '#65a30d' },
      { label: 'Dense Forest Canopy', normMin: 0.72, normMax: 1.0, categoryMatch: 'Dense Forest,Primary Forest,Forest', color: '#15803d' },
    ],
  },
  {
    id: 'agriculture',
    name: 'Agriculture & Agronomy',
    shortName: 'Agriculture',
    tagline: 'Crop vigor transitions, fallow-to-cultivation shifts, irrigation & drought stress mapping',
    defaultMapTitle: 'Agricultural Land Use & Crop Vigor Change Analysis',
    defaultSubtitle: 'Seasonal Cropland Reclassification & Productivity Transition Report',
    defaultRamp: 'rdylgn',
    higherIsBetter: true,
    lossLabel: 'Crop Stress / Decline',
    gainLabel: 'Vigor / Cultivation Gain',
    stableLabel: 'Stable Cropland',
    methodologyNote:
      'Seasonal agronomic reclassification tracking fallow, stressed, and high-vigor cultivated parcels.',
    defaultClasses: [
      { label: 'Fallow / Bare Soil', normMin: 0.0, normMax: 0.22, categoryMatch: 'Fallow,Bare,Harvested', color: '#b45309' },
      { label: 'Stressed / Low-Vigor Crop', normMin: 0.22, normMax: 0.42, categoryMatch: 'Stressed,Low Vigor,Sparse', color: '#ea580c' },
      { label: 'Moderate Seasonal Crop', normMin: 0.42, normMax: 0.62, categoryMatch: 'Moderate,Rainfed,Cropland', color: '#eab308' },
      { label: 'High-Vigor Cultivation', normMin: 0.62, normMax: 0.82, categoryMatch: 'High Vigor,Healthy,Irrigated', color: '#65a30d' },
      { label: 'Perennial / Orchard Canopy', normMin: 0.82, normMax: 1.0, categoryMatch: 'Perennial,Orchard,Plantation', color: '#15803d' },
    ],
  },
  {
    id: 'hydrology',
    name: 'Hydrology & Watersheds',
    shortName: 'Hydrology & Water',
    tagline: 'Surface water extent, flood inundation, wetland recession & catchment moisture dynamics',
    defaultMapTitle: 'Watershed Hydrology & Surface Water Change Detection',
    defaultSubtitle: 'Multi-Epoch Catchment Moisture, Floodplain & Wetland Transition Map',
    defaultRamp: 'spectral',
    higherIsBetter: true,
    lossLabel: 'Water / Moisture Recession',
    gainLabel: 'Inundation / Moisture Gain',
    stableLabel: 'Hydrologically Stable',
    methodologyNote:
      'Catchment-scale surface moisture & inundation reclassification quantifying seasonal water shifts.',
    defaultClasses: [
      { label: 'Arid / Dry Channel', normMin: 0.0, normMax: 0.20, categoryMatch: 'Dry,Arid,Desiccated', color: '#b45309' },
      { label: 'Low Catchment Moisture', normMin: 0.20, normMax: 0.40, categoryMatch: 'Low Moisture,Upland', color: '#f59e0b' },
      { label: 'Seasonal Floodplain', normMin: 0.40, normMax: 0.62, categoryMatch: 'Floodplain,Riparian', color: '#66c2a5' },
      { label: 'Active Marsh / Wetland', normMin: 0.62, normMax: 0.82, categoryMatch: 'Wetland,Marsh,Swamp', color: '#0284c7' },
      { label: 'Open Surface Water', normMin: 0.82, normMax: 1.0, categoryMatch: 'Water,Lake,River,Reservoir', color: '#1e3a8a' },
    ],
  },
  {
    id: 'urban',
    name: 'Urban Planning & Land Use (LULC)',
    shortName: 'Urban & LULC',
    tagline: 'Urban sprawl, impervious surface growth, peri-urban conversion & green-space retention',
    defaultMapTitle: 'Urban Expansion & Land Use / Land Cover (LULC) Change Map',
    defaultSubtitle: 'Reclassified Built-Up Growth, Peri-Urban Transition & Green-Space Audit',
    defaultRamp: 'risk-thermal',
    higherIsBetter: false,
    lossLabel: 'Urban Expansion / Green Loss',
    gainLabel: 'Greening / De-Intensification',
    stableLabel: 'Unchanged Land Use',
    methodologyNote:
      'Multi-epoch urban land-cover transition matrix measuring built-up expansion and green-cover loss.',
    defaultClasses: [
      { label: 'Dense Urban Green / Park', normMin: 0.0, normMax: 0.22, categoryMatch: 'Park,Forest,Green Space', color: '#15803d' },
      { label: 'Peri-Urban / Open Land', normMin: 0.22, normMax: 0.44, categoryMatch: 'Peri-Urban,Agriculture,Open', color: '#84cc16' },
      { label: 'Low-Density Settlement', normMin: 0.44, normMax: 0.66, categoryMatch: 'Low Density,Suburban,Residential', color: '#f59e0b' },
      { label: 'High-Density Built-Up', normMin: 0.66, normMax: 0.84, categoryMatch: 'Built-Up,Urban,Commercial', color: '#dc2626' },
      { label: 'Impervious Core / Industrial', normMin: 0.84, normMax: 1.0, categoryMatch: 'Industrial,Impervious,Core', color: '#7f1d1d' },
    ],
  },
  {
    id: 'mining',
    name: 'Mining, Quarrying & Land Disturbance',
    shortName: 'Mining & Extractive',
    tagline: 'Open-pit expansion, overburden clearing, tailings footprint & progressive site rehabilitation',
    defaultMapTitle: 'Mining Footprint, Land Disturbance & Reclamation Change Assessment',
    defaultSubtitle: 'Multi-Temporal Extractive Site Reclassification & Environmental Compliance Audit',
    defaultRamp: 'risk-thermal',
    higherIsBetter: false,
    lossLabel: 'Disturbance Expansion',
    gainLabel: 'Rehabilitation / Revegetation',
    stableLabel: 'Unchanged Footprint',
    methodologyNote:
      'Extractive disturbance classification tracking active excavation expansion versus rehabilitated cover.',
    defaultClasses: [
      { label: 'Undisturbed Natural Cover', normMin: 0.0, normMax: 0.22, categoryMatch: 'Undisturbed,Natural,Forest', color: '#15803d' },
      { label: 'Rehabilitated / Buffer Zone', normMin: 0.22, normMax: 0.42, categoryMatch: 'Rehabilitated,Buffer,Grass', color: '#65a30d' },
      { label: 'Access / Overburden Clearing', normMin: 0.42, normMax: 0.64, categoryMatch: 'Overburden,Clearing,Road', color: '#f59e0b' },
      { label: 'Active Pit / Excavation', normMin: 0.64, normMax: 0.84, categoryMatch: 'Pit,Excavation,Quarry,Mine', color: '#dc2626' },
      { label: 'Tailings / Severe Disturbance', normMin: 0.84, normMax: 1.0, categoryMatch: 'Tailings,Severe,Waste Rock', color: '#581c87' },
    ],
  },
  {
    id: 'conservation',
    name: 'Conservation, Wildlife & Biodiversity',
    shortName: 'Conservation & Wildlife',
    tagline: 'Protected-area buffer encroachment, wildlife corridor integrity & habitat restoration',
    defaultMapTitle: 'Protected Area Habitat & Wildlife Corridor Change Analysis',
    defaultSubtitle: 'Conservation Buffer Encroachment & Ecosystem Integrity Transition Report',
    defaultRamp: 'forest-earth',
    higherIsBetter: true,
    lossLabel: 'Habitat Degradation / Encroachment',
    gainLabel: 'Habitat Recovery / Corridor Gain',
    stableLabel: 'Intact Persistence',
    methodologyNote:
      'Habitat strata reclassification evaluating protected-area buffer encroachment and corridor stability.',
    defaultClasses: [
      { label: 'Encroached / Cleared Habitat', normMin: 0.0, normMax: 0.20, categoryMatch: 'Encroached,Cleared,Settlement', color: '#b91c1c' },
      { label: 'Degraded Buffer Edge', normMin: 0.20, normMax: 0.40, categoryMatch: 'Degraded,Fragmented', color: '#ea580c' },
      { label: 'Mixed Corridor Mosaic', normMin: 0.40, normMax: 0.60, categoryMatch: 'Corridor,Mosaic,Savanna', color: '#eab308' },
      { label: 'Intact Wildlife Habitat', normMin: 0.60, normMax: 0.80, categoryMatch: 'Intact,Woodland,Reserve', color: '#16a34a' },
      { label: 'Core Protected Ecosystem', normMin: 0.80, normMax: 1.0, categoryMatch: 'Core,Primary,National Park', color: '#064e3b' },
    ],
  },
  {
    id: 'coastal',
    name: 'Coastal, Marine & Wetlands',
    shortName: 'Coastal & Wetlands',
    tagline: 'Mangrove delta change, shoreline erosion/accretion, tidal mudflats & estuarine resilience',
    defaultMapTitle: 'Coastal Mangrove, Shoreline & Wetland Change Detection',
    defaultSubtitle: 'Estuarine Ecosystem Reclassification & Shoreline Dynamics Report',
    defaultRamp: 'viridis',
    higherIsBetter: true,
    lossLabel: 'Coastal / Mangrove Erosion',
    gainLabel: 'Accretion / Mangrove Recovery',
    stableLabel: 'Stable Shoreline',
    methodologyNote:
      'Estuarine & coastal zone classification monitoring mangrove retention, mudflats, and shoreline shifts.',
    defaultClasses: [
      { label: 'Eroded / Bare Shoreline', normMin: 0.0, normMax: 0.20, categoryMatch: 'Eroded,Bare,Sand', color: '#b45309' },
      { label: 'Tidal Mudflat / Saltpan', normMin: 0.20, normMax: 0.40, categoryMatch: 'Mudflat,Saltpan,Intertidal', color: '#eab308' },
      { label: 'Degraded Mangrove Fringe', normMin: 0.40, normMax: 0.62, categoryMatch: 'Degraded Mangrove,Sparse', color: '#65a30d' },
      { label: 'Dense Mangrove / Seagrass', normMin: 0.62, normMax: 0.84, categoryMatch: 'Mangrove,Seagrass,Estuary', color: '#0d9488' },
      { label: 'Open Coastal / Marine Water', normMin: 0.84, normMax: 1.0, categoryMatch: 'Ocean,Marine,Coastal Water', color: '#1d4ed8' },
    ],
  },
  {
    id: 'climate-risk',
    name: 'Climate Hazard & Environmental Risk',
    shortName: 'Climate & Risk',
    tagline: 'Composite hazard escalation, flood/drought exposure shifts & multi-season vulnerability',
    defaultMapTitle: 'Multi-Season Environmental & Climate Risk Change Assessment',
    defaultSubtitle: 'Reclassified Composite Risk Escalation & Buffer Compliance Audit',
    defaultRamp: 'risk-thermal',
    higherIsBetter: false,
    lossLabel: 'Risk Escalation',
    gainLabel: 'Risk Reduction / Mitigation',
    stableLabel: 'Stable Risk Tier',
    methodologyNote:
      'Composite environmental risk tier reclassification tracking hazard escalation and mitigation impact.',
    defaultClasses: [
      { label: 'Low Risk', normMin: 0.0, normMax: 0.40, categoryMatch: 'Low', color: '#16a34a' },
      { label: 'Moderate Risk', normMin: 0.40, normMax: 0.60, categoryMatch: 'Moderate', color: '#d97706' },
      { label: 'High Risk', normMin: 0.60, normMax: 0.78, categoryMatch: 'High', color: '#dc2626' },
      { label: 'Critical Risk', normMin: 0.78, normMax: 1.0, categoryMatch: 'Critical', color: '#7f1d1d' },
    ],
  },
  {
    id: 'infrastructure',
    name: 'Infrastructure, Energy & Corridors',
    shortName: 'Infrastructure & Energy',
    tagline: 'Transport corridors, transmission right-of-way clearing, reservoir & solar/wind site footprints',
    defaultMapTitle: 'Infrastructure Corridor & Right-of-Way Land Change Assessment',
    defaultSubtitle: 'Multi-Epoch Corridor Footprint, Clearing & Environmental Buffer Analysis',
    defaultRamp: 'risk-thermal',
    higherIsBetter: false,
    lossLabel: 'Corridor Impact Expansion',
    gainLabel: 'Mitigation / Restoration',
    stableLabel: 'Unchanged Corridor',
    methodologyNote:
      'Linear and site infrastructure reclassification monitoring right-of-way clearing and asset footprint.',
    defaultClasses: [
      { label: 'Unmodified Landscape', normMin: 0.0, normMax: 0.25, categoryMatch: 'Unmodified,Natural,Forest', color: '#15803d' },
      { label: 'Managed Buffer Strip', normMin: 0.25, normMax: 0.50, categoryMatch: 'Buffer,Managed,Grass', color: '#84cc16' },
      { label: 'Cleared Right-of-Way', normMin: 0.50, normMax: 0.72, categoryMatch: 'ROW,Cleared,Corridor', color: '#f59e0b' },
      { label: 'Active Earthworks / Asset', normMin: 0.72, normMax: 0.88, categoryMatch: 'Earthworks,Road,Utility,Site', color: '#ea580c' },
      { label: 'High-Impact Built Footprint', normMin: 0.88, normMax: 1.0, categoryMatch: 'Paved,Substation,Plant,High Impact', color: '#b91c1c' },
    ],
  },
];

export function getSectorProfile(id: ChangeSectorId): ChangeSectorProfile {
  return CHANGE_SECTORS.find((s) => s.id === id) ?? CHANGE_SECTORS[0];
}

export type ColorRampId = 'forest-earth' | 'rdylgn' | 'viridis' | 'risk-thermal' | 'spectral';

export interface ReclassClassRule {
  code: number;
  label: string;
  minVal: number;
  maxVal: number;
  /** Comma-separated categorical strings (matched case-insensitively when mode is categorical or value is text) */
  categoryMatch: string;
  color: string;
  /** Higher rank = healthier/higher value, used to infer Gain vs Loss direction (flipped for Risk presets) */
  rankOrder: number;
}

export type ChangeDirection = 'loss' | 'stable' | 'gain';

export interface ChangeUnitRecord {
  id: string;
  name: string;
  district: string;
  lat: number;
  lon: number;
  areaHa: number;
  geometryType: 'Point' | 'LineString' | 'Polygon' | 'RasterCell';
  geometry?: GeoGeometry;
  beforeRaw: number | string | null;
  afterRaw: number | string | null;
  beforeNum: number | null;
  afterNum: number | null;
  numericDelta: number | null;
  beforeClassCode: number;
  beforeClassLabel: string;
  beforeColor: string;
  afterClassCode: number;
  afterClassLabel: string;
  afterColor: string;
  direction: ChangeDirection;
  transitionLabel: string;
  /** Grid coordinates when derived from raster */
  gridRow?: number;
  gridCol?: number;
}

export interface ClassAreaStat {
  code: number;
  label: string;
  color: string;
  beforeCount: number;
  afterCount: number;
  beforeAreaHa: number;
  afterAreaHa: number;
  beforePct: number;
  afterPct: number;
  grossLossHa: number;
  grossGainHa: number;
  persistenceHa: number;
  netChangeHa: number;
  netChangePct: number;
  /** Puyravaud (2003) annualized compound rate of change (%/yr) */
  annualRatePct: number | null;
}

export interface TransitionFlowStat {
  fromCode: number;
  fromLabel: string;
  fromColor: string;
  toCode: number;
  toLabel: string;
  toColor: string;
  count: number;
  areaHa: number;
  pctOfTotal: number;
  direction: ChangeDirection;
}

export interface DescriptiveStats {
  count: number;
  min: number;
  max: number;
  mean: number;
  median: number;
  stdDev: number;
}

export interface ChangeStatisticalSummary {
  totalAreaHa: number;
  totalAreaKm2: number;
  changedAreaHa: number;
  changedAreaPct: number;
  persistentAreaHa: number;
  persistencePct: number;
  lossAreaHa: number;
  lossAreaPct: number;
  gainAreaHa: number;
  gainAreaPct: number;
  unitCount: number;
  changedCount: number;
  lossCount: number;
  gainCount: number;
  stableCount: number;
  /** Cohen's Kappa agreement index between T1 and T2 class maps */
  kappa: number;
  /** Pearson correlation r between T1 and T2 numeric values */
  pearsonR: number | null;
  /** Standardized paired effect size (Cohen's d) */
  cohensD: number | null;
  beforeStats: DescriptiveStats | null;
  afterStats: DescriptiveStats | null;
  deltaStats: DescriptiveStats | null;
  yearsSpan: number;
  higherIsBetter: boolean;
}

export interface ChangeAnalysisResult {
  mode: 'raster' | 'vector' | 'hybrid';
  bounds: SpatialBounds;
  fieldUsed: string;
  rules: ReclassClassRule[];
  units: ChangeUnitRecord[];
  /** For raster mode: compact typed arrays for instant high-res rendering */
  rasterResult?: {
    cols: number;
    rows: number;
    bounds: SpatialBounds;
    beforeClassGrid: Int16Array;
    afterClassGrid: Int16Array;
    /** -1 = loss, 0 = stable, 1 = gain, -99 = nodata */
    directionGrid: Int8Array;
    deltaGrid: Float32Array;
  };
  classStats: ClassAreaStat[];
  /** matrix[fromIndex][toIndex] = { count, areaHa } */
  transitionMatrix: Array<Array<{ count: number; areaHa: number }>>;
  topTransitions: TransitionFlowStat[];
  summary: ChangeStatisticalSummary;
}

export const COLOR_RAMPS: Record<ColorRampId, { name: string; colors: string[] }> = {
  'forest-earth': {
    name: 'Forest & Land Cover',
    colors: ['#1d4ed8', '#b45309', '#eab308', '#65a30d', '#15803d', '#064e3b'],
  },
  rdylgn: {
    name: 'Red–Yellow–Green',
    colors: ['#b91c1c', '#ea580c', '#f59e0b', '#84cc16', '#15803d', '#065f46'],
  },
  'risk-thermal': {
    name: 'Environmental Risk',
    colors: ['#16a34a', '#d97706', '#dc2626', '#7f1d1d', '#4c0519'],
  },
  viridis: {
    name: 'Viridis Scientific',
    colors: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
  },
  spectral: {
    name: 'Spectral Diverging',
    colors: ['#9e0142', '#f46d43', '#fee08b', '#66c2a5', '#3288bd', '#5e4fa2'],
  },
};

export const ACCEPTED_CHANGE_EXTENSIONS =
  '.geojson,.json,.zip,.shp,.kml,.kmz,.gpx,.wkt,.csv,.tsv,.txt,.xlsx,.tif,.tiff,.asc,.grd,.png,.jpg,.jpeg,.webp';

const TANZANIA_DEFAULT_BOUNDS: SpatialBounds = {
  minLat: -11.75,
  maxLat: -0.95,
  minLon: 29.32,
  maxLon: 40.48,
};

function interpolateRampColors(rampId: ColorRampId, count: number): string[] {
  const palette = COLOR_RAMPS[rampId]?.colors ?? COLOR_RAMPS['forest-earth'].colors;
  if (count <= 1) return [palette[0]];
  if (count === palette.length) return [...palette];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.round((i / (count - 1)) * (palette.length - 1));
    out.push(palette[Math.min(palette.length - 1, Math.max(0, idx))]);
  }
  return out;
}

function computeCellAreaHa(bounds: SpatialBounds, cols: number, rows: number): number {
  const midLat = (bounds.minLat + bounds.maxLat) / 2;
  const dLatKm = haversineDistanceKm(bounds.minLat, bounds.minLon, bounds.maxLat, bounds.minLon) / Math.max(1, rows);
  const dLonKm = haversineDistanceKm(midLat, bounds.minLon, midLat, bounds.maxLon) / Math.max(1, cols);
  return Math.max(0.01, dLatKm * dLonKm * 100); // 1 km² = 100 ha
}

function computeFeaturesBounds(features: DatasetFeature[]): SpatialBounds {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  const visitCoord = (lon: number, lat: number) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  };

  for (const f of features) {
    if (f.geometry.type === 'Point') {
      visitCoord(f.geometry.coordinates[0], f.geometry.coordinates[1]);
    } else if (f.geometry.type === 'LineString') {
      for (const pt of f.geometry.coordinates) visitCoord(pt[0], pt[1]);
    } else if (f.geometry.type === 'Polygon') {
      for (const ring of f.geometry.coordinates) {
        for (const pt of ring) visitCoord(pt[0], pt[1]);
      }
    }
  }

  if (!Number.isFinite(minLat) || !Number.isFinite(minLon)) {
    return { ...TANZANIA_DEFAULT_BOUNDS };
  }
  // Ensure non-zero extent for single-point layers
  if (Math.abs(maxLat - minLat) < 0.01) {
    minLat -= 0.08;
    maxLat += 0.08;
  }
  if (Math.abs(maxLon - minLon) < 0.01) {
    minLon -= 0.08;
    maxLon += 0.08;
  }
  return { minLat, maxLat, minLon, maxLon };
}

function summarizeGeometries(features: DatasetFeature[]): string {
  let pts = 0;
  let lines = 0;
  let polys = 0;
  for (const f of features) {
    if (f.geometry.type === 'Point') pts++;
    else if (f.geometry.type === 'LineString') lines++;
    else if (f.geometry.type === 'Polygon') polys++;
  }
  const parts: string[] = [];
  if (polys > 0) parts.push(`${polys} Polygon${polys === 1 ? '' : 's'}`);
  if (lines > 0) parts.push(`${lines} Line${lines === 1 ? '' : 's'}`);
  if (pts > 0) parts.push(`${pts} Point${pts === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(' · ') : '0 Features';
}

function detectVectorFields(features: DatasetFeature[]): {
  numericFields: string[];
  categoricalFields: string[];
  defaultField: string;
} {
  const numCounts = new Map<string, number>();
  const strCounts = new Map<string, number>();
  const skipKeys = new Set([
    '_grmasCoordSource',
    '_grmasSourceCoordFormat',
    '_grmasUtm',
    '_grmasLatDms',
    '_grmasLonDms',
    '_grmasDmsPair',
    '_grmasNearestProtected',
    '_grmasWard',
    'latitude',
    'longitude',
    'lat',
    'lon',
    'lng',
    'x',
    'y',
  ]);

  for (const f of features) {
    for (const [k, v] of Object.entries(f.properties)) {
      if (skipKeys.has(k.toLowerCase()) || skipKeys.has(k)) continue;
      if (v === null || v === undefined || v === '') continue;
      if (typeof v === 'number' && Number.isFinite(v)) {
        numCounts.set(k, (numCounts.get(k) ?? 0) + 1);
      } else if (typeof v === 'string') {
        const asNum = Number(v);
        if (!Number.isNaN(asNum) && Number.isFinite(asNum) && v.trim() !== '') {
          numCounts.set(k, (numCounts.get(k) ?? 0) + 1);
        } else {
          strCounts.set(k, (strCounts.get(k) ?? 0) + 1);
        }
      }
    }
  }

  const numericFields = [...numCounts.entries()]
    .filter(([, cnt]) => cnt > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k);
  const categoricalFields = [...strCounts.entries()]
    .filter(([, cnt]) => cnt > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k);

  const preferred = [
    'ndvi',
    'canopy_pct',
    'forest_cover',
    'elevation',
    'biomass',
    'score',
    '_grmasRiskScore',
    'lulc_class',
    'land_cover',
    'class',
    '_grmasRiskLevel',
  ];
  let defaultField = numericFields[0] ?? categoricalFields[0] ?? '_grmasRiskScore';
  for (const pref of preferred) {
    const foundNum = numericFields.find((f) => f.toLowerCase() === pref.toLowerCase());
    if (foundNum) {
      defaultField = foundNum;
      break;
    }
    const foundCat = categoricalFields.find((f) => f.toLowerCase() === pref.toLowerCase());
    if (foundCat) {
      defaultField = foundCat;
      break;
    }
  }

  return { numericFields, categoricalFields, defaultField };
}

export function datasetRecordToChangeLayer(ds: DatasetRecord): ChangeLayer {
  const fields = detectVectorFields(ds.features);
  return {
    id: ds.id,
    name: ds.name,
    format: ds.format,
    kind: 'vector',
    crs: ds.crs || 'EPSG:4326 (WGS84)',
    observedDate: ds.observedDate || new Date().toISOString().slice(0, 10),
    featureCount: ds.features.length,
    geometrySummary: summarizeGeometries(ds.features),
    bounds: computeFeaturesBounds(ds.features),
    numericFields: fields.numericFields,
    categoricalFields: fields.categoricalFields,
    defaultField: fields.defaultField,
    warnings: ds.validationWarnings ?? [],
    features: ds.features,
  };
}

/**
 * Extended GeoJSON parser supporting MultiPolygon, MultiLineString, and MultiPoint by flattening
 * multi-part geometries into standard Polygon / LineString / Point features.
 */
function flattenAndParseGeoJson(
  jsonText: string,
  fileName: string,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[],
  weights: RiskWeights,
  thresholds: RiskThresholds,
  climateCache: Record<string, ClimateObservation>
): ChangeLayer {
  const parsed = JSON.parse(jsonText);
  const rawFeatures = Array.isArray(parsed?.features)
    ? parsed.features
    : parsed?.type === 'Feature'
      ? [parsed]
      : parsed?.type === 'GeometryCollection' && Array.isArray(parsed.geometries)
        ? parsed.geometries.map((g: unknown, idx: number) => ({
            type: 'Feature',
            properties: { id: `GC-${idx + 1}` },
            geometry: g,
          }))
        : [];

  const flattened: Array<{ type: 'Feature'; properties: Record<string, unknown>; geometry: GeoGeometry }> = [];
  for (const rf of rawFeatures) {
    const geom = rf?.geometry;
    const props = rf?.properties && typeof rf.properties === 'object' ? { ...rf.properties } : {};
    if (!geom || !geom.type) continue;
    if (geom.type === 'Point' || geom.type === 'LineString' || geom.type === 'Polygon') {
      flattened.push({ type: 'Feature', properties: props, geometry: geom });
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
      geom.coordinates.forEach((polyCoords: number[][][], partIdx: number) => {
        flattened.push({
          type: 'Feature',
          properties: { ...props, _partIndex: partIdx + 1 },
          geometry: { type: 'Polygon', coordinates: polyCoords },
        });
      });
    } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
      geom.coordinates.forEach((lineCoords: number[][], partIdx: number) => {
        flattened.push({
          type: 'Feature',
          properties: { ...props, _partIndex: partIdx + 1 },
          geometry: { type: 'LineString', coordinates: lineCoords },
        });
      });
    } else if (geom.type === 'MultiPoint' && Array.isArray(geom.coordinates)) {
      geom.coordinates.forEach((ptCoords: [number, number], partIdx: number) => {
        flattened.push({
          type: 'Feature',
          properties: { ...props, _partIndex: partIdx + 1 },
          geometry: { type: 'Point', coordinates: ptCoords },
        });
      });
    }
  }

  const normalizedText = JSON.stringify({ type: 'FeatureCollection', features: flattened });
  const res = parseGeoJsonText(
    normalizedText,
    fileName,
    districts,
    false,
    protectedAreas,
    weights,
    thresholds,
    climateCache
  );
  return datasetRecordToChangeLayer({
    id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: res.suggestedName,
    format: 'GeoJSON',
    category: 'Custom',
    featureCount: res.validFeatures.length,
    crs: 'EPSG:4326 (WGS84)',
    source: fileName,
    observedDate: new Date().toISOString().slice(0, 10),
    uncertaintyNote: 'Uploaded GeoJSON layer',
    visibleOnMap: true,
    color: '#065f46',
    duplicatesRemoved: 0,
    validationWarnings: res.warnings,
    features: res.validFeatures,
    createdAt: new Date().toISOString(),
  });
}

/**
 * Direct standalone .shp binary parser (when user uploads a raw .shp file without a .zip wrapper).
 */
function parseStandaloneShp(
  buffer: ArrayBuffer,
  fileName: string,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[],
  weights: RiskWeights,
  thresholds: RiskThresholds,
  climateCache: Record<string, ClimateObservation>
): ChangeLayer {
  const view = new DataView(buffer);
  const validFeatures: DatasetFeature[] = [];
  let offset = 100;
  let recIndex = 0;

  while (offset + 8 <= buffer.byteLength) {
    const contentLengthWords = view.getInt32(offset + 4, false);
    const contentStart = offset + 8;
    const contentBytes = contentLengthWords * 2;
    if (contentStart + contentBytes > buffer.byteLength || contentBytes < 4) break;
    const shapeType = view.getInt32(contentStart, true);
    const props: Record<string, string | number | boolean | null> = {
      id: `SHP-${recIndex + 1}`,
      name: `Shapefile Feature ${recIndex + 1}`,
    };

    if (shapeType === 1 || shapeType === 11 || shapeType === 21) {
      const x = view.getFloat64(contentStart + 4, true);
      const y = view.getFloat64(contentStart + 12, true);
      validFeatures.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [x, y] } });
    } else if (shapeType === 3 || shapeType === 5) {
      const numParts = view.getInt32(contentStart + 36, true);
      const numPoints = view.getInt32(contentStart + 40, true);
      const partsOffset = contentStart + 44;
      const pointsOffset = partsOffset + numParts * 4;
      const parts: number[] = [];
      for (let p = 0; p < numParts; p++) parts.push(view.getInt32(partsOffset + p * 4, true));
      const rings: number[][][] = [];
      for (let p = 0; p < numParts; p++) {
        const startPt = parts[p];
        const endPt = p + 1 < numParts ? parts[p + 1] : numPoints;
        const ring: number[][] = [];
        for (let pt = startPt; pt < endPt; pt++) {
          const ptOff = pointsOffset + pt * 16;
          if (ptOff + 16 <= contentStart + contentBytes) {
            ring.push([view.getFloat64(ptOff, true), view.getFloat64(ptOff + 8, true)]);
          }
        }
        if (ring.length > 0) rings.push(ring);
      }
      if (shapeType === 3 && rings[0]) {
        validFeatures.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: rings[0] } });
      } else if (shapeType === 5 && rings.length > 0) {
        validFeatures.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: rings } });
      }
    }
    offset = contentStart + contentBytes;
    recIndex++;
  }

  runAutomatedImportAnalysis(validFeatures, districts, protectedAreas, weights, thresholds, climateCache, 'Standalone ESRI .shp');
  return datasetRecordToChangeLayer({
    id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: fileName.replace(/\.[^.]+$/, ''),
    format: 'Shapefile',
    category: 'Custom',
    featureCount: validFeatures.length,
    crs: 'EPSG:4326 (WGS84)',
    source: fileName,
    observedDate: new Date().toISOString().slice(0, 10),
    uncertaintyNote: 'Standalone .shp uploaded (tip: upload .zip with .dbf for full attribute table)',
    visibleOnMap: true,
    color: '#065f46',
    duplicatesRemoved: 0,
    validationWarnings: ['Uploaded raw .shp without .dbf attributes; risk scores computed spatially.'],
    features: validFeatures,
    createdAt: new Date().toISOString(),
  });
}

/**
 * Pure-TS ESRI ASCII Raster Grid (.asc / .grd) parser.
 */
function parseAsciiGridText(text: string, fileName: string): ChangeLayer {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  let ncols = 0;
  let nrows = 0;
  let xll = 34.0;
  let yll = -7.0;
  let cellsize = 0.01;
  let noData = -9999;
  let dataStartLine = 0;

  for (let i = 0; i < Math.min(12, lines.length); i++) {
    const parts = lines[i].split(/\s+/);
    const key = parts[0].toLowerCase();
    const val = Number(parts[1]);
    if (key === 'ncols' && Number.isFinite(val)) {
      ncols = Math.round(val);
      dataStartLine = i + 1;
    } else if (key === 'nrows' && Number.isFinite(val)) {
      nrows = Math.round(val);
      dataStartLine = i + 1;
    } else if ((key === 'xllcorner' || key === 'xllcenter') && Number.isFinite(val)) {
      xll = val;
      dataStartLine = i + 1;
    } else if ((key === 'yllcorner' || key === 'yllcenter') && Number.isFinite(val)) {
      yll = val;
      dataStartLine = i + 1;
    } else if (key === 'cellsize' && Number.isFinite(val)) {
      cellsize = val;
      dataStartLine = i + 1;
    } else if (key === 'nodata_value' && Number.isFinite(val)) {
      noData = val;
      dataStartLine = i + 1;
    } else {
      break;
    }
  }

  if (ncols <= 0 || nrows <= 0) {
    throw new Error('Invalid ESRI ASCII Grid header: missing ncols or nrows.');
  }

  const rawValues: number[] = [];
  for (let i = dataStartLine; i < lines.length; i++) {
    const nums = lines[i].split(/\s+/);
    for (const s of nums) {
      if (s === '') continue;
      const n = Number(s);
      rawValues.push(Number.isFinite(n) ? n : noData);
    }
  }

  // Downsample large ASCII grids cleanly to max 128x128 for responsive interactive analysis
  const maxDim = 128;
  const scale = Math.max(1, Math.ceil(Math.max(ncols, nrows) / maxDim));
  const outCols = Math.max(1, Math.floor(ncols / scale));
  const outRows = Math.max(1, Math.floor(nrows / scale));
  const grid = new Float32Array(outCols * outRows);
  for (let r = 0; r < outRows; r++) {
    const srcR = Math.min(nrows - 1, Math.floor((r / outRows) * nrows));
    for (let c = 0; c < outCols; c++) {
      const srcC = Math.min(ncols - 1, Math.floor((c / outCols) * ncols));
      const v = rawValues[srcR * ncols + srcC] ?? noData;
      grid[r * outCols + c] = Math.abs(v - noData) < 1e-6 ? Number.NaN : v;
    }
  }

  // Detect whether coordinates are geographic degrees or projected meters
  const isGeo = xll >= -180 && xll <= 180 && yll >= -90 && yll <= 90 && cellsize < 10;
  const bounds: SpatialBounds = isGeo
    ? {
        minLon: xll,
        maxLon: xll + ncols * cellsize,
        minLat: yll,
        maxLat: yll + nrows * cellsize,
      }
    : { minLat: -8.65, maxLat: -7.65, minLon: 36.05, maxLon: 37.25 };

  const warnings: string[] = [];
  if (!isGeo) {
    warnings.push('Projected meter coordinates detected in ASCII Grid; mapped onto default Tanzania corridor extent (editable in map settings).');
  }

  const cellAreaHa = computeCellAreaHa(bounds, outCols, outRows);
  return {
    id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: fileName.replace(/\.[^.]+$/, ''),
    format: 'ASCII Grid',
    kind: 'raster',
    crs: isGeo ? 'EPSG:4326 (WGS84)' : 'Projected Local Grid',
    observedDate: new Date().toISOString().slice(0, 10),
    featureCount: outCols * outRows,
    geometrySummary: `Raster Grid ${outCols}×${outRows} (${ncols}×${nrows} src)`,
    bounds,
    numericFields: ['band_1'],
    categoricalFields: [],
    defaultField: 'band_1',
    warnings,
    features: [],
    raster: {
      cols: outCols,
      rows: outRows,
      bounds,
      noDataValue: noData,
      bands: { band_1: grid },
      bandLabels: { band_1: 'Grid Value (Band 1)' },
      defaultBand: 'band_1',
      cellAreaHaAtCenter: cellAreaHa,
      crsLabel: isGeo ? 'EPSG:4326' : 'Projected Grid',
    },
  };
}

/**
 * Pure-TS GeoTIFF / TIFF baseline reader supporting uncompressed uint8/uint16/int16/float32 strips
 * plus GeoTIFF ModelPixelScaleTag (33550) & ModelTiepointTag (33922).
 */
function parseGeoTiffBuffer(buffer: ArrayBuffer, fileName: string): ChangeLayer {
  const view = new DataView(buffer);
  if (buffer.byteLength < 16) throw new Error('File too small to be a valid TIFF/GeoTIFF.');
  const byteOrder = view.getUint16(0, false);
  const littleEndian = byteOrder === 0x4949; // 'II'
  if (!littleEndian && byteOrder !== 0x4d4d) {
    throw new Error('Unrecognized TIFF byte order header.');
  }
  const magic = view.getUint16(2, littleEndian);
  if (magic !== 42) {
    throw new Error(`Unsupported TIFF magic number (${magic}). BigTIFF requires conversion to standard GeoTIFF.`);
  }

  const ifdOffset = view.getUint32(4, littleEndian);
  const entryCount = view.getUint16(ifdOffset, littleEndian);

  let width = 0;
  let height = 0;
  let bitsPerSample = 8;
  let samplesPerPixel = 1;
  let compression = 1;
  let sampleFormat = 1; // 1=uint, 2=int, 3=float
  let stripOffsets: number[] = [];
  let stripByteCounts: number[] = [];
  let modelPixelScale: number[] | null = null;
  let modelTiepoint: number[] | null = null;
  let gdalNoData: number | null = null;

  const typeSize = (t: number) => (t === 1 || t === 2 || t === 6 || t === 7 ? 1 : t === 3 || t === 8 ? 2 : t === 4 || t === 9 || t === 11 ? 4 : t === 5 || t === 10 || t === 12 ? 8 : 1);

  const readNumericArray = (type: number, count: number, valOffsetField: number): number[] => {
    const totalBytes = typeSize(type) * count;
    const start = totalBytes <= 4 ? valOffsetField : view.getUint32(valOffsetField, littleEndian);
    const arr: number[] = [];
    for (let i = 0; i < count; i++) {
      const pos = start + i * typeSize(type);
      if (pos + typeSize(type) > buffer.byteLength) break;
      if (type === 1) arr.push(view.getUint8(pos));
      else if (type === 3) arr.push(view.getUint16(pos, littleEndian));
      else if (type === 4) arr.push(view.getUint32(pos, littleEndian));
      else if (type === 8) arr.push(view.getInt16(pos, littleEndian));
      else if (type === 9) arr.push(view.getInt32(pos, littleEndian));
      else if (type === 11) arr.push(view.getFloat32(pos, littleEndian));
      else if (type === 12) arr.push(view.getFloat64(pos, littleEndian));
      else if (type === 5) arr.push(view.getUint32(pos, littleEndian) / Math.max(1, view.getUint32(pos + 4, littleEndian)));
    }
    return arr;
  };

  for (let i = 0; i < entryCount; i++) {
    const eOff = ifdOffset + 2 + i * 12;
    if (eOff + 12 > buffer.byteLength) break;
    const tag = view.getUint16(eOff, littleEndian);
    const type = view.getUint16(eOff + 2, littleEndian);
    const count = view.getUint32(eOff + 4, littleEndian);
    const valOff = eOff + 8;

    if (tag === 256) width = readNumericArray(type, 1, valOff)[0] ?? 0;
    else if (tag === 257) height = readNumericArray(type, 1, valOff)[0] ?? 0;
    else if (tag === 258) bitsPerSample = readNumericArray(type, count, valOff)[0] ?? 8;
    else if (tag === 259) compression = readNumericArray(type, 1, valOff)[0] ?? 1;
    else if (tag === 273) stripOffsets = readNumericArray(type, count, valOff);
    else if (tag === 277) samplesPerPixel = readNumericArray(type, 1, valOff)[0] ?? 1;
    else if (tag === 279) stripByteCounts = readNumericArray(type, count, valOff);
    else if (tag === 339) sampleFormat = readNumericArray(type, count, valOff)[0] ?? 1;
    else if (tag === 33550) modelPixelScale = readNumericArray(type, count, valOff);
    else if (tag === 33922) modelTiepoint = readNumericArray(type, count, valOff);
    else if (tag === 42113 && type === 2) {
      const start = count <= 4 ? valOff : view.getUint32(valOff, littleEndian);
      const str = new TextDecoder('ascii').decode(new Uint8Array(buffer, start, Math.min(count, buffer.byteLength - start))).replace(/\0/g, '').trim();
      const n = Number(str);
      if (Number.isFinite(n)) gdalNoData = n;
    }
  }

  if (width <= 0 || height <= 0) {
    throw new Error('GeoTIFF has invalid dimensions.');
  }
  if (compression !== 1) {
    throw new Error(`Compressed GeoTIFF (TIFF compression code ${compression}) is not directly uncompressed; please export as uncompressed GeoTIFF, ESRI ASCII Grid (.asc), or PNG/JPEG raster.`);
  }

  // Assemble contiguous raw strip buffer
  const totalStripBytes = stripByteCounts.reduce((s, b) => s + b, 0);
  const rawBytes = new Uint8Array(totalStripBytes);
  let cursor = 0;
  for (let s = 0; s < stripOffsets.length; s++) {
    const off = stripOffsets[s];
    const len = stripByteCounts[s] ?? 0;
    if (off + len <= buffer.byteLength) {
      rawBytes.set(new Uint8Array(buffer, off, len), cursor);
      cursor += len;
    }
  }
  const rawView = new DataView(rawBytes.buffer);
  const bytesPerSample = Math.max(1, Math.round(bitsPerSample / 8));
  const pixelStride = bytesPerSample * samplesPerPixel;

  const readSample = (bytePos: number): number => {
    if (bytePos + bytesPerSample > rawBytes.byteLength) return Number.NaN;
    if (bitsPerSample === 8) return sampleFormat === 2 ? rawView.getInt8(bytePos) : rawView.getUint8(bytePos);
    if (bitsPerSample === 16) return sampleFormat === 2 ? rawView.getInt16(bytePos, littleEndian) : rawView.getUint16(bytePos, littleEndian);
    if (bitsPerSample === 32) {
      if (sampleFormat === 3) return rawView.getFloat32(bytePos, littleEndian);
      return sampleFormat === 2 ? rawView.getInt32(bytePos, littleEndian) : rawView.getUint32(bytePos, littleEndian);
    }
    if (bitsPerSample === 64 && sampleFormat === 3) return rawView.getFloat64(bytePos, littleEndian);
    return rawView.getUint8(bytePos);
  };

  const maxDim = 128;
  const outCols = Math.min(width, maxDim);
  const outRows = Math.min(height, maxDim);
  const band1 = new Float32Array(outCols * outRows);
  const exgBand = samplesPerPixel >= 3 ? new Float32Array(outCols * outRows) : null;

  for (let r = 0; r < outRows; r++) {
    const srcR = Math.min(height - 1, Math.floor((r / outRows) * height));
    for (let c = 0; c < outCols; c++) {
      const srcC = Math.min(width - 1, Math.floor((c / outCols) * width));
      const pOff = (srcR * width + srcC) * pixelStride;
      const v0 = readSample(pOff);
      const isNoData = gdalNoData !== null && Math.abs(v0 - gdalNoData) < 1e-6;
      band1[r * outCols + c] = isNoData ? Number.NaN : v0;
      if (exgBand) {
        const g = readSample(pOff + bytesPerSample);
        const b = readSample(pOff + bytesPerSample * 2);
        const denom = 2 * g + v0 + b;
        exgBand[r * outCols + c] = denom > 0 ? Number(((2 * g - v0 - b) / denom).toFixed(4)) : 0;
      }
    }
  }

  let bounds: SpatialBounds = { minLat: -8.65, maxLat: -7.65, minLon: 36.05, maxLon: 37.25 };
  let crsLabel = 'EPSG:4326 (Estimated)';
  const warnings: string[] = [];

  if (modelPixelScale && modelPixelScale.length >= 2 && modelTiepoint && modelTiepoint.length >= 6) {
    const scaleX = modelPixelScale[0];
    const scaleY = modelPixelScale[1];
    const originLon = modelTiepoint[3] - modelTiepoint[0] * scaleX;
    const originLat = modelTiepoint[4] + modelTiepoint[1] * scaleY;
    const maxLon = originLon + width * scaleX;
    const minLat = originLat - height * scaleY;
    if (originLon >= -180 && maxLon <= 180 && minLat >= -90 && originLat <= 90) {
      bounds = { minLon: originLon, maxLon, minLat, maxLat: originLat };
      crsLabel = 'EPSG:4326 (GeoTIFF Header)';
    } else {
      warnings.push('GeoTIFF uses projected coordinates; aligned to Tanzania corridor extent for geographic overlay.');
      crsLabel = 'Projected GeoTIFF';
    }
  } else {
    warnings.push('GeoTIFF georeference tags not present; mapped to default Tanzania analysis extent.');
  }

  const bands: Record<string, Float32Array> = { band_1: band1 };
  const bandLabels: Record<string, string> = { band_1: 'Band 1 (Primary Value)' };
  if (exgBand) {
    bands.exg_index = exgBand;
    bandLabels.exg_index = 'RGB Greenness Index (ExG)';
  }

  return {
    id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: fileName.replace(/\.[^.]+$/, ''),
    format: 'GeoTIFF',
    kind: 'raster',
    crs: crsLabel,
    observedDate: new Date().toISOString().slice(0, 10),
    featureCount: outCols * outRows,
    geometrySummary: `GeoTIFF ${outCols}×${outRows} (${width}×${height} px · ${bitsPerSample}-bit)`,
    bounds,
    numericFields: Object.keys(bands),
    categoricalFields: [],
    defaultField: exgBand ? 'exg_index' : 'band_1',
    warnings,
    features: [],
    raster: {
      cols: outCols,
      rows: outRows,
      bounds,
      noDataValue: gdalNoData,
      bands,
      bandLabels,
      defaultBand: exgBand ? 'exg_index' : 'band_1',
      cellAreaHaAtCenter: computeCellAreaHa(bounds, outCols, outRows),
      crsLabel,
    },
  };
}

/**
 * Browser-native satellite/classified raster image decoder (.png, .jpg, .jpeg, .webp)
 * Extracts multi-index raster grids: Excess Greenness Vegetation Index (ExG), Canopy Density Proxy, and Luminance.
 */
async function parseRasterImageFile(file: File): Promise<ChangeLayer> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode raster image file.'));
      el.src = url;
    });

    const maxDim = 112;
    const aspect = img.width / Math.max(1, img.height);
    const cols = aspect >= 1 ? Math.min(maxDim, img.width) : Math.max(16, Math.round(maxDim * aspect));
    const rows = aspect >= 1 ? Math.max(16, Math.round(maxDim / aspect)) : Math.min(maxDim, img.height);

    const canvas = document.createElement('canvas');
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(img, 0, 0, cols, rows);
    const { data } = ctx.getImageData(0, 0, cols, rows);

    const exg = new Float32Array(cols * rows);
    const lum = new Float32Array(cols * rows);
    const redBand = new Float32Array(cols * rows);

    for (let i = 0; i < cols * rows; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const a = data[i * 4 + 3];
      if (a < 16) {
        exg[i] = Number.NaN;
        lum[i] = Number.NaN;
        redBand[i] = Number.NaN;
        continue;
      }
      // Normalized Vegetation Greenness proxy mapped into [-0.4, +0.95]
      const denom = r + g + b + 1;
      const vari = (g - r) / (g + r - b + 128);
      const greenRatio = (2 * g - r - b) / denom;
      exg[i] = Number(Math.max(-0.5, Math.min(0.98, greenRatio * 1.45 + vari * 0.35 + 0.35)).toFixed(4));
      lum[i] = Number(((0.299 * r + 0.587 * g + 0.114 * b) / 2.55).toFixed(2));
      redBand[i] = Number((r / 2.55).toFixed(2));
    }

    const bounds: SpatialBounds = { minLat: -8.65, maxLat: -7.65, minLon: 36.05, maxLon: 37.25 };
    return {
      id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name.replace(/\.[^.]+$/, ''),
      format: 'Raster Image',
      kind: 'raster',
      crs: 'EPSG:4326 (Calibrated Raster)',
      observedDate: new Date().toISOString().slice(0, 10),
      featureCount: cols * rows,
      geometrySummary: `Raster ${cols}×${rows} (${img.width}×${img.height} px)`,
      bounds,
      numericFields: ['exg_index', 'luminance', 'red_band'],
      categoricalFields: [],
      defaultField: 'exg_index',
      warnings: [
        'Satellite/classified image decoded to Vegetation Greenness (ExG), Luminance, and Red bands. Adjust geographic extent below if needed.',
      ],
      features: [],
      raster: {
        cols,
        rows,
        bounds,
        noDataValue: null,
        bands: { exg_index: exg, luminance: lum, red_band: redBand },
        bandLabels: {
          exg_index: 'Vegetation Greenness Index (ExG)',
          luminance: 'Brightness / Luminance (0–100)',
          red_band: 'Red Channel Intensity (0–100)',
        },
        defaultBand: 'exg_index',
        cellAreaHaAtCenter: computeCellAreaHa(bounds, cols, rows),
        crsLabel: 'EPSG:4326 (Image Extent)',
      },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Universal entry point: ingests ANY GIS vector, tabular, or raster file format into a unified ChangeLayer.
 */
export async function parseAnyChangeLayerFile(
  file: File,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[],
  weights: RiskWeights,
  thresholds: RiskThresholds,
  climateCache: Record<string, ClimateObservation>
): Promise<ChangeLayer> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    const text = await file.text();
    return flattenAndParseGeoJson(text, file.name, districts, protectedAreas, weights, thresholds, climateCache);
  }

  if (lower.endsWith('.kml')) {
    const text = await file.text();
    const res = parseKmlText(text, file.name, districts, false, protectedAreas, weights, thresholds, climateCache, 'KML');
    return datasetRecordToChangeLayer({
      id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: res.suggestedName,
      format: 'KML',
      category: 'Custom',
      featureCount: res.validFeatures.length,
      crs: 'EPSG:4326 (WGS84)',
      source: file.name,
      observedDate: new Date().toISOString().slice(0, 10),
      uncertaintyNote: 'Uploaded KML layer',
      visibleOnMap: true,
      color: '#065f46',
      duplicatesRemoved: 0,
      validationWarnings: res.warnings,
      features: res.validFeatures,
      createdAt: new Date().toISOString(),
    });
  }

  if (lower.endsWith('.kmz')) {
    const buf = await file.arrayBuffer();
    const res = await parseKmzFile(buf, file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
    return datasetRecordToChangeLayer({
      id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: res.suggestedName,
      format: 'KMZ',
      category: 'Custom',
      featureCount: res.validFeatures.length,
      crs: 'EPSG:4326 (WGS84)',
      source: file.name,
      observedDate: new Date().toISOString().slice(0, 10),
      uncertaintyNote: 'Uploaded KMZ layer',
      visibleOnMap: true,
      color: '#065f46',
      duplicatesRemoved: 0,
      validationWarnings: res.warnings,
      features: res.validFeatures,
      createdAt: new Date().toISOString(),
    });
  }

  if (lower.endsWith('.gpx')) {
    const text = await file.text();
    const res = parseGpxText(text, file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
    return datasetRecordToChangeLayer({
      id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: res.suggestedName,
      format: 'GPX',
      category: 'Field Survey',
      featureCount: res.validFeatures.length,
      crs: 'EPSG:4326 (WGS84)',
      source: file.name,
      observedDate: new Date().toISOString().slice(0, 10),
      uncertaintyNote: 'Uploaded GPX layer',
      visibleOnMap: true,
      color: '#065f46',
      duplicatesRemoved: 0,
      validationWarnings: res.warnings,
      features: res.validFeatures,
      createdAt: new Date().toISOString(),
    });
  }

  if (lower.endsWith('.wkt')) {
    const text = await file.text();
    const res = parseWktText(text, file.name, districts, protectedAreas, weights, thresholds, climateCache);
    return datasetRecordToChangeLayer({
      id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: res.suggestedName,
      format: 'WKT',
      category: 'Custom',
      featureCount: res.validFeatures.length,
      crs: 'EPSG:4326 (WGS84)',
      source: file.name,
      observedDate: new Date().toISOString().slice(0, 10),
      uncertaintyNote: 'Uploaded WKT layer',
      visibleOnMap: true,
      color: '#065f46',
      duplicatesRemoved: 0,
      validationWarnings: res.warnings,
      features: res.validFeatures,
      createdAt: new Date().toISOString(),
    });
  }

  if (lower.endsWith('.xlsx')) {
    const buf = await file.arrayBuffer();
    const res = await parseXlsxFile(buf, file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
    return datasetRecordToChangeLayer({
      id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: res.suggestedName,
      format: 'Excel',
      category: 'Field Survey',
      featureCount: res.validFeatures.length,
      crs: 'EPSG:4326 (WGS84)',
      source: file.name,
      observedDate: new Date().toISOString().slice(0, 10),
      uncertaintyNote: 'Uploaded Excel layer',
      visibleOnMap: true,
      color: '#065f46',
      duplicatesRemoved: 0,
      validationWarnings: res.warnings,
      features: res.validFeatures,
      createdAt: new Date().toISOString(),
    });
  }

  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const text = await file.text();
    const res = parseCsvText(text, file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
    return datasetRecordToChangeLayer({
      id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: res.suggestedName,
      format: 'CSV',
      category: 'Field Survey',
      featureCount: res.validFeatures.length,
      crs: 'EPSG:4326 (WGS84)',
      source: file.name,
      observedDate: new Date().toISOString().slice(0, 10),
      uncertaintyNote: 'Uploaded tabular layer',
      visibleOnMap: true,
      color: '#065f46',
      duplicatesRemoved: 0,
      validationWarnings: res.warnings,
      features: res.validFeatures,
      createdAt: new Date().toISOString(),
    });
  }

  if (lower.endsWith('.shp')) {
    const buf = await file.arrayBuffer();
    return parseStandaloneShp(buf, file.name, districts, protectedAreas, weights, thresholds, climateCache);
  }

  if (lower.endsWith('.zip')) {
    const buf = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files);
    if (names.some((k) => k.toLowerCase().endsWith('.shp'))) {
      const res = await parseShapefileZip(buf, file.name, districts, protectedAreas, weights, thresholds, climateCache);
      return datasetRecordToChangeLayer({
        id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: res.suggestedName,
        format: 'Shapefile',
        category: 'Boundaries',
        featureCount: res.validFeatures.length,
        crs: 'EPSG:4326 (WGS84)',
        source: file.name,
        observedDate: new Date().toISOString().slice(0, 10),
        uncertaintyNote: 'Uploaded ESRI Shapefile ZIP',
        visibleOnMap: true,
        color: '#065f46',
        duplicatesRemoved: 0,
        validationWarnings: res.warnings,
        features: res.validFeatures,
        createdAt: new Date().toISOString(),
      });
    }
    const innerGeo = names.find((k) => k.toLowerCase().endsWith('.geojson') || k.toLowerCase().endsWith('.json'));
    if (innerGeo) {
      const txt = await zip.file(innerGeo)!.async('string');
      return flattenAndParseGeoJson(txt, innerGeo, districts, protectedAreas, weights, thresholds, climateCache);
    }
    const innerKml = names.find((k) => k.toLowerCase().endsWith('.kml'));
    if (innerKml) {
      const txt = await zip.file(innerKml)!.async('string');
      const res = parseKmlText(txt, file.name, districts, false, protectedAreas, weights, thresholds, climateCache, 'KMZ');
      return datasetRecordToChangeLayer({
        id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: res.suggestedName,
        format: 'KMZ',
        category: 'Custom',
        featureCount: res.validFeatures.length,
        crs: 'EPSG:4326 (WGS84)',
        source: file.name,
        observedDate: new Date().toISOString().slice(0, 10),
        uncertaintyNote: 'Uploaded KML archive',
        visibleOnMap: true,
        color: '#065f46',
        duplicatesRemoved: 0,
        validationWarnings: res.warnings,
        features: res.validFeatures,
        createdAt: new Date().toISOString(),
      });
    }
    const innerAsc = names.find((k) => k.toLowerCase().endsWith('.asc') || k.toLowerCase().endsWith('.grd'));
    if (innerAsc) {
      const txt = await zip.file(innerAsc)!.async('string');
      return parseAsciiGridText(txt, innerAsc);
    }
    const innerTif = names.find((k) => k.toLowerCase().endsWith('.tif') || k.toLowerCase().endsWith('.tiff'));
    if (innerTif) {
      const tBuf = await zip.file(innerTif)!.async('arraybuffer');
      return parseGeoTiffBuffer(tBuf, innerTif);
    }
    throw new Error('ZIP archive did not contain a recognized GIS layer (.shp, .geojson, .kml, .asc, or .tif).');
  }

  if (lower.endsWith('.asc') || lower.endsWith('.grd')) {
    const text = await file.text();
    return parseAsciiGridText(text, file.name);
  }

  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) {
    const buf = await file.arrayBuffer();
    return parseGeoTiffBuffer(buf, file.name);
  }

  if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.webp')) {
    return parseRasterImageFile(file);
  }

  throw new Error(`Unsupported file format (${file.name}). Upload GeoJSON, Shapefile (.zip/.shp), KML/KMZ, GPX, WKT, CSV, Excel (.xlsx), GeoTIFF (.tif), ASCII Grid (.asc), or Satellite Image (.png/.jpg).`);
}

/* ============================================================================
 * RECLASSIFICATION ENGINE (Jenks Natural Breaks, Quantile, Equal Interval, StdDev, Presets)
 * ==========================================================================*/

export function extractLayerNumericValues(layer: ChangeLayer | null, field: string): number[] {
  if (!layer) return [];
  if (layer.kind === 'raster' && layer.raster) {
    const arr = layer.raster.bands[field] ?? layer.raster.bands[layer.raster.defaultBand];
    if (!arr) return [];
    const out: number[] = [];
    for (let i = 0; i < arr.length; i++) {
      if (Number.isFinite(arr[i])) out.push(arr[i]);
    }
    return out;
  }
  const out: number[] = [];
  for (const f of layer.features) {
    const raw = f.properties[field];
    const n = typeof raw === 'number' ? raw : raw != null && String(raw).trim() !== '' ? Number(raw) : Number.NaN;
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

export function extractLayerCategories(layer: ChangeLayer | null, field: string): string[] {
  if (!layer || layer.kind === 'raster') return [];
  const set = new Set<string>();
  for (const f of layer.features) {
    const raw = f.properties[field];
    if (raw != null && String(raw).trim() !== '') set.add(String(raw).trim());
  }
  return [...set].sort();
}

/**
 * Real 1D Fisher-Jenks optimal natural breaks classifier (with clean subsampling for large rasters).
 */
function computeJenksBreaks(values: number[], numClasses: number): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return [0, 1];
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  if (numClasses <= 1 || max <= min) return [min, max];

  // Subsample to <= 240 sorted points so O(k * n^2) runs in < 6ms even on 16k-pixel rasters
  const sample: number[] = [];
  if (sorted.length <= 240) {
    sample.push(...sorted);
  } else {
    for (let i = 0; i < 240; i++) {
      sample.push(sorted[Math.floor((i / 239) * (sorted.length - 1))]);
    }
  }

  const n = sample.length;
  const k = Math.min(numClasses, n);
  const lowerClassLimits: number[][] = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(0));
  const varianceCombinations: number[][] = Array.from({ length: n + 1 }, () => new Array(k + 1).fill(Infinity));

  for (let i = 1; i <= k; i++) {
    lowerClassLimits[1][i] = 1;
    varianceCombinations[1][i] = 0;
  }

  for (let l = 2; l <= n; l++) {
    let sum = 0;
    let sumSquares = 0;
    let w = 0;
    for (let m = 1; m <= l; m++) {
      const lowerIdx = l - m + 1;
      const val = sample[lowerIdx - 1];
      w++;
      sum += val;
      sumSquares += val * val;
      const variance = sumSquares - (sum * sum) / w;
      const i4 = lowerIdx - 1;
      if (i4 !== 0) {
        for (let j = 2; j <= k; j++) {
          if (varianceCombinations[l][j] >= variance + varianceCombinations[i4][j - 1]) {
            lowerClassLimits[l][j] = lowerIdx;
            varianceCombinations[l][j] = variance + varianceCombinations[i4][j - 1];
          }
        }
      }
    }
    lowerClassLimits[l][1] = 1;
    varianceCombinations[l][1] = sumSquares - (sum * sum) / w;
  }

  const breaks = new Array<number>(k + 1);
  breaks[k] = max;
  breaks[0] = min;
  let kClass = n;
  for (let countNum = k; countNum >= 2; countNum--) {
    const id = Math.max(1, lowerClassLimits[kClass][countNum] - 1);
    breaks[countNum - 1] = sample[id - 1];
    kClass = id;
  }
  return breaks;
}

export function buildPresetRules(preset: ReclassPresetId, rampId: ColorRampId): {
  rules: ReclassClassRule[];
  higherIsBetter: boolean;
} {
  if (preset === 'lulc-ndvi') {
    const cols = interpolateRampColors(rampId, 5);
    return {
      higherIsBetter: true,
      rules: [
        { code: 1, label: 'Water / Wetland', minVal: -1.0, maxVal: 0.08, categoryMatch: 'Water,Wetland', color: cols[0], rankOrder: 1 },
        { code: 2, label: 'Bare Soil / Cleared', minVal: 0.08, maxVal: 0.25, categoryMatch: 'Bare,Cleared,Urban,Built-Up', color: cols[1], rankOrder: 2 },
        { code: 3, label: 'Cropland / Grassland', minVal: 0.25, maxVal: 0.45, categoryMatch: 'Cropland,Agriculture,Grassland', color: cols[2], rankOrder: 3 },
        { code: 4, label: 'Open Woodland / Shrub', minVal: 0.45, maxVal: 0.65, categoryMatch: 'Woodland,Shrubland,Savanna', color: cols[3], rankOrder: 4 },
        { code: 5, label: 'Dense Forest Canopy', minVal: 0.65, maxVal: 1.0, categoryMatch: 'Dense Forest,Forest,Canopy', color: cols[4], rankOrder: 5 },
      ],
    };
  }
  if (preset === 'env-risk') {
    const cols = interpolateRampColors('risk-thermal', 4);
    return {
      higherIsBetter: false,
      rules: [
        { code: 1, label: 'Low Risk', minVal: 0, maxVal: 40, categoryMatch: 'Low', color: cols[0], rankOrder: 4 },
        { code: 2, label: 'Moderate Risk', minVal: 40, maxVal: 60, categoryMatch: 'Moderate', color: cols[1], rankOrder: 3 },
        { code: 3, label: 'High Risk', minVal: 60, maxVal: 78, categoryMatch: 'High', color: cols[2], rankOrder: 2 },
        { code: 4, label: 'Critical Risk', minVal: 78, maxVal: 100, categoryMatch: 'Critical', color: cols[3], rankOrder: 1 },
      ],
    };
  }
  if (preset === 'deforestation') {
    const cols = interpolateRampColors('rdylgn', 5);
    return {
      higherIsBetter: true,
      rules: [
        { code: 1, label: 'Cleared / Deforested (<15%)', minVal: 0, maxVal: 15, categoryMatch: 'Cleared,Deforested', color: cols[0], rankOrder: 1 },
        { code: 2, label: 'Degraded Forest (15–35%)', minVal: 15, maxVal: 35, categoryMatch: 'Degraded', color: cols[1], rankOrder: 2 },
        { code: 3, label: 'Transition Mosaic (35–55%)', minVal: 35, maxVal: 55, categoryMatch: 'Mosaic,Transition', color: cols[2], rankOrder: 3 },
        { code: 4, label: 'Intact Woodland (55–75%)', minVal: 55, maxVal: 75, categoryMatch: 'Woodland,Intact', color: cols[3], rankOrder: 4 },
        { code: 5, label: 'Closed Primary Forest (>75%)', minVal: 75, maxVal: 100, categoryMatch: 'Primary Forest,Closed Forest', color: cols[4], rankOrder: 5 },
      ],
    };
  }
  if (preset === 'biomass') {
    const cols = interpolateRampColors('viridis', 5);
    return {
      higherIsBetter: true,
      rules: [
        { code: 1, label: 'Very Low Carbon (<20 t/ha)', minVal: 0, maxVal: 20, categoryMatch: 'Very Low', color: cols[0], rankOrder: 1 },
        { code: 2, label: 'Low Carbon (20–50 t/ha)', minVal: 20, maxVal: 50, categoryMatch: 'Low', color: cols[1], rankOrder: 2 },
        { code: 3, label: 'Moderate Carbon (50–100 t/ha)', minVal: 50, maxVal: 100, categoryMatch: 'Moderate', color: cols[2], rankOrder: 3 },
        { code: 4, label: 'High Carbon (100–180 t/ha)', minVal: 100, maxVal: 180, categoryMatch: 'High', color: cols[3], rankOrder: 4 },
        { code: 5, label: 'Dense Stock (>180 t/ha)', minVal: 180, maxVal: 500, categoryMatch: 'Dense', color: cols[4], rankOrder: 5 },
      ],
    };
  }
  return buildPresetRules('lulc-ndvi', rampId);
}

/**
 * Generates sector-calibrated reclassification rules adapted to the uploaded layers' actual data range.
 */
export function buildSectorReclassRules(params: {
  sectorId: ChangeSectorId;
  beforeLayer: ChangeLayer | null;
  afterLayer: ChangeLayer | null;
  field: string;
}): {
  rules: ReclassClassRule[];
  higherIsBetter: boolean;
  sector: ChangeSectorProfile;
} {
  const { sectorId, beforeLayer, afterLayer, field } = params;
  const sector = getSectorProfile(sectorId);
  const combined = [
    ...extractLayerNumericValues(beforeLayer, field),
    ...extractLayerNumericValues(afterLayer, field),
  ];

  let lo = 0;
  let hi = 100;
  if (combined.length > 0) {
    let mn = Infinity;
    let mx = -Infinity;
    for (const v of combined) {
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    if (Number.isFinite(mn) && Number.isFinite(mx) && mx > mn) {
      // Snap cleanly to well-known scientific scales if data fits them
      if (mn >= -1.05 && mx <= 1.05) {
        lo = mn < 0 ? Number(mn.toFixed(2)) : 0;
        hi = 1.0;
      } else if (mn >= 0 && mx <= 100) {
        lo = 0;
        hi = 100;
      } else {
        lo = mn;
        hi = mx;
      }
    }
  }

  const span = Math.max(1e-4, hi - lo);
  const decimals = span <= 2 ? 2 : span <= 20 ? 1 : 0;
  const fmt = (v: number) => Number(v.toFixed(decimals));
  const total = sector.defaultClasses.length;

  const rules: ReclassClassRule[] = sector.defaultClasses.map((cls, idx) => ({
    code: idx + 1,
    label: cls.label,
    minVal: fmt(lo + cls.normMin * span),
    maxVal: fmt(lo + cls.normMax * span),
    categoryMatch: cls.categoryMatch,
    color: cls.color,
    rankOrder: sector.higherIsBetter ? idx + 1 : total - idx,
  }));

  return {
    rules,
    higherIsBetter: sector.higherIsBetter,
    sector,
  };
}

export function generateReclassRules(params: {
  beforeLayer: ChangeLayer | null;
  afterLayer: ChangeLayer | null;
  field: string;
  method: ReclassMethod;
  numClasses: number;
  rampId: ColorRampId;
  higherIsBetter: boolean;
}): ReclassClassRule[] {
  const { beforeLayer, afterLayer, field, method, numClasses, rampId, higherIsBetter } = params;
  const k = Math.max(2, Math.min(8, numClasses));

  if (method === 'categorical') {
    const cats = Array.from(
      new Set([...extractLayerCategories(beforeLayer, field), ...extractLayerCategories(afterLayer, field)])
    );
    const list = cats.length > 0 ? cats.slice(0, 10) : ['Class 1', 'Class 2', 'Class 3', 'Class 4'];
    const colors = interpolateRampColors(rampId, list.length);
    return list.map((c, idx) => ({
      code: idx + 1,
      label: c,
      minVal: idx,
      maxVal: idx + 1,
      categoryMatch: c,
      color: colors[idx],
      rankOrder: higherIsBetter ? idx + 1 : list.length - idx,
    }));
  }

  const combined = [
    ...extractLayerNumericValues(beforeLayer, field),
    ...extractLayerNumericValues(afterLayer, field),
  ];
  if (combined.length === 0) {
    return buildPresetRules('env-risk', rampId).rules;
  }

  const sorted = [...combined].sort((a, b) => a - b);
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  const span = Math.max(1e-4, max - min);
  let breaks: number[] = [];

  if (method === 'equal-interval') {
    breaks = Array.from({ length: k + 1 }, (_, i) => min + (span * i) / k);
  } else if (method === 'quantile') {
    breaks = Array.from({ length: k + 1 }, (_, i) => {
      const idx = Math.min(sorted.length - 1, Math.floor((i / k) * (sorted.length - 1)));
      return i === k ? max : sorted[idx];
    });
  } else if (method === 'std-dev') {
    const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
    const sd = Math.sqrt(sorted.reduce((s, v) => s + (v - mean) * (v - mean), 0) / sorted.length) || span / 4;
    const rawBreaks = [min, mean - 1.5 * sd, mean - 0.5 * sd, mean + 0.5 * sd, mean + 1.5 * sd, max];
    breaks = rawBreaks.map((b) => Math.max(min, Math.min(max, b))).sort((a, b) => a - b);
  } else {
    breaks = computeJenksBreaks(sorted, k);
  }

  // Ensure strictly monotonic display precision
  const decimals = span <= 2 ? 2 : span <= 20 ? 1 : 0;
  const fmt = (v: number) => Number(v.toFixed(decimals));
  const classCount = Math.max(2, breaks.length - 1);
  const colors = interpolateRampColors(rampId, classCount);

  const tierNames: Record<number, string[]> = {
    2: ['Low Class', 'High Class'],
    3: ['Low', 'Moderate', 'High'],
    4: ['Very Low', 'Moderate', 'High', 'Very High'],
    5: ['Very Low', 'Low', 'Moderate', 'High', 'Very High'],
  };
  const labels = tierNames[classCount];

  return Array.from({ length: classCount }, (_, i) => {
    const lo = fmt(breaks[i]);
    const hi = fmt(breaks[i + 1]);
    return {
      code: i + 1,
      label: labels ? `${labels[i]} (${lo}–${hi})` : `Class ${i + 1} (${lo}–${hi})`,
      minVal: lo,
      maxVal: hi,
      categoryMatch: '',
      color: colors[i],
      rankOrder: higherIsBetter ? i + 1 : classCount - i,
    };
  });
}

function classifyValue(
  rawVal: number | string | null | undefined,
  rules: ReclassClassRule[],
  preferCategorical: boolean
): ReclassClassRule {
  if (rules.length === 0) {
    return { code: 1, label: 'Unclassified', minVal: 0, maxVal: 100, categoryMatch: '', color: '#64748b', rankOrder: 1 };
  }
  const strVal = rawVal != null ? String(rawVal).trim().toLowerCase() : '';
  if (preferCategorical || (strVal !== '' && Number.isNaN(Number(rawVal)))) {
    for (const r of rules) {
      const tokens = r.categoryMatch
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      if (tokens.some((t) => strVal === t || strVal.includes(t)) || r.label.toLowerCase() === strVal) {
        return r;
      }
    }
  }
  const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
  if (Number.isFinite(num)) {
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      const isLast = i === rules.length - 1;
      if (num >= r.minVal && (isLast ? num <= r.maxVal : num < r.maxVal)) {
        return r;
      }
    }
    if (num < rules[0].minVal) return rules[0];
    return rules[rules.length - 1];
  }
  return rules[0];
}

function computeDescriptiveStats(nums: number[]): DescriptiveStats | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const variance = sorted.reduce((s, v) => s + (v - mean) * (v - mean), 0) / sorted.length;
  return {
    count: sorted.length,
    min: Number(sorted[0].toFixed(3)),
    max: Number(sorted[sorted.length - 1].toFixed(3)),
    mean: Number(mean.toFixed(3)),
    median: Number(median.toFixed(3)),
    stdDev: Number(Math.sqrt(variance).toFixed(3)),
  };
}

function computeFeatureAreaHa(f: DatasetFeature): number {
  if (f.geometry.type === 'Polygon') {
    return Number((computePolygonAreaKm2(f.geometry as GeoPolygonGeometry) * 100).toFixed(2));
  }
  if (f.geometry.type === 'LineString') {
    const coords = f.geometry.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]);
    const lenKm = computePathDistanceKm(coords);
    // 100m corridor footprint -> 10 ha per km
    return Number(Math.max(1, lenKm * 10).toFixed(2));
  }
  // Point survey site: use explicit area_ha property if provided, else standard 25 ha (0.25 km²) plot catchment
  const propArea = Number(f.properties.area_ha ?? f.properties.plot_ha ?? f.properties.hectares);
  return Number.isFinite(propArea) && propArea > 0 ? propArea : 25;
}

function getFeatureCenter(f: DatasetFeature): [number, number] {
  if (f.geometry.type === 'Point') return [f.geometry.coordinates[1], f.geometry.coordinates[0]];
  if (f.geometry.type === 'Polygon') return computePolygonCentroid(f.geometry);
  const mid = f.geometry.coordinates[Math.floor(f.geometry.coordinates.length / 2)] ?? [34.88, -6.36];
  return [mid[1], mid[0]];
}

function getFeatureKey(f: DatasetFeature, idx: number): { id: string; name: string } {
  const p = f.properties;
  const id = String(
    p.plot_id ?? p.parcel_id ?? p.zone_id ?? p.grower_id ?? p.station_id ?? p.point_id ?? p.id ?? p.name ?? `FEAT-${idx + 1}`
  );
  const name = String(p.name ?? p.grower_name ?? p.zone_name ?? p.site_name ?? p.district ?? id);
  return { id, name };
}

function sampleRasterAt(raster: RasterGridData, bandName: string, lat: number, lon: number): number {
  const band = raster.bands[bandName] ?? raster.bands[raster.defaultBand];
  if (!band) return Number.NaN;
  const { minLat, maxLat, minLon, maxLon } = raster.bounds;
  const u = (lon - minLon) / Math.max(1e-6, maxLon - minLon);
  const v = (maxLat - lat) / Math.max(1e-6, maxLat - minLat);
  if (u < 0 || u > 1 || v < 0 || v > 1) return Number.NaN;
  const c = Math.min(raster.cols - 1, Math.max(0, Math.floor(u * raster.cols)));
  const r = Math.min(raster.rows - 1, Math.max(0, Math.floor(v * raster.rows)));
  return band[r * raster.cols + c];
}

function unionBounds(a: SpatialBounds, b: SpatialBounds): SpatialBounds {
  return {
    minLat: Math.min(a.minLat, b.minLat),
    maxLat: Math.max(a.maxLat, b.maxLat),
    minLon: Math.min(a.minLon, b.minLon),
    maxLon: Math.max(a.maxLon, b.maxLon),
  };
}

/**
 * Executes full multi-format Change Detection & Reclassification Analysis (Raster×Raster, Vector×Vector, or Hybrid).
 */
export function runChangeDetectionAnalysis(params: {
  beforeLayer: ChangeLayer;
  afterLayer: ChangeLayer;
  field: string;
  rules: ReclassClassRule[];
  isCategorical: boolean;
  yearsSpan: number;
  higherIsBetter: boolean;
  districts: DistrictFeature[];
}): ChangeAnalysisResult {
  const { beforeLayer, afterLayer, field, rules, isCategorical, yearsSpan, higherIsBetter, districts } = params;
  const safeYears = Math.max(0.25, yearsSpan);
  const codeToIdx = new Map<number, number>();
  rules.forEach((r, i) => codeToIdx.set(r.code, i));

  const matrix = rules.map(() => rules.map(() => ({ count: 0, areaHa: 0 })));
  const beforeNums: number[] = [];
  const afterNums: number[] = [];
  const deltaNums: number[] = [];
  const units: ChangeUnitRecord[] = [];

  let mode: 'raster' | 'vector' | 'hybrid' = 'vector';
  let rasterResult: ChangeAnalysisResult['rasterResult'];
  let bounds = unionBounds(beforeLayer.bounds, afterLayer.bounds);

  const inferDirection = (bRule: ReclassClassRule, aRule: ReclassClassRule): ChangeDirection => {
    if (bRule.code === aRule.code) return 'stable';
    const diff = aRule.rankOrder - bRule.rankOrder;
    return diff > 0 ? 'gain' : 'loss';
  };

  if (beforeLayer.kind === 'raster' && afterLayer.kind === 'raster' && beforeLayer.raster && afterLayer.raster) {
    mode = 'raster';
    const r1 = beforeLayer.raster;
    const r2 = afterLayer.raster;
    bounds = r1.bounds;
    const cols = r1.cols;
    const rows = r1.rows;
    const bBand = r1.bands[field] ?? r1.bands[r1.defaultBand];
    const aBandName = r2.bands[field] ? field : r2.defaultBand;
    const cellAreaHa = r1.cellAreaHaAtCenter;

    const beforeClassGrid = new Int16Array(cols * rows);
    const afterClassGrid = new Int16Array(cols * rows);
    const directionGrid = new Int8Array(cols * rows);
    const deltaGrid = new Float32Array(cols * rows);

    // Sample representative cells into the audit table (grouped into <= 120 spatial blocks so audit table is concise and crisp)
    const blockStepR = Math.max(1, Math.ceil(rows / 10));
    const blockStepC = Math.max(1, Math.ceil(cols / 12));

    for (let r = 0; r < rows; r++) {
      const lat = bounds.maxLat - ((r + 0.5) / rows) * (bounds.maxLat - bounds.minLat);
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const lon = bounds.minLon + ((c + 0.5) / cols) * (bounds.maxLon - bounds.minLon);
        const v1 = bBand[idx];
        const v2 =
          r2.cols === cols && r2.rows === rows &&
          Math.abs(r2.bounds.minLat - bounds.minLat) < 1e-4 &&
          Math.abs(r2.bounds.minLon - bounds.minLon) < 1e-4
            ? r2.bands[aBandName][idx]
            : sampleRasterAt(r2, aBandName, lat, lon);

        if (!Number.isFinite(v1) || !Number.isFinite(v2)) {
          beforeClassGrid[idx] = -1;
          afterClassGrid[idx] = -1;
          directionGrid[idx] = -99;
          deltaGrid[idx] = Number.NaN;
          continue;
        }

        const bRule = classifyValue(v1, rules, false);
        const aRule = classifyValue(v2, rules, false);
        const dir = inferDirection(bRule, aRule);
        const dVal = Number((v2 - v1).toFixed(4));

        beforeClassGrid[idx] = bRule.code;
        afterClassGrid[idx] = aRule.code;
        directionGrid[idx] = dir === 'loss' ? -1 : dir === 'gain' ? 1 : 0;
        deltaGrid[idx] = dVal;

        beforeNums.push(v1);
        afterNums.push(v2);
        deltaNums.push(dVal);

        const bi = codeToIdx.get(bRule.code) ?? 0;
        const ai = codeToIdx.get(aRule.code) ?? 0;
        matrix[bi][ai].count += 1;
        matrix[bi][ai].areaHa += cellAreaHa;

        if (r % blockStepR === 0 && c % blockStepC === 0) {
          const distMatch = findDistrictForPoint(lat, lon, districts);
          units.push({
            id: `CELL-${r + 1}-${c + 1}`,
            name: `Grid Tile R${r + 1}·C${c + 1}`,
            district: distMatch.district?.properties.district ?? 'Analysis Corridor',
            lat: Number(lat.toFixed(4)),
            lon: Number(lon.toFixed(4)),
            areaHa: Number((cellAreaHa * blockStepR * blockStepC).toFixed(2)),
            geometryType: 'RasterCell',
            beforeRaw: Number(v1.toFixed(3)),
            afterRaw: Number(v2.toFixed(3)),
            beforeNum: v1,
            afterNum: v2,
            numericDelta: dVal,
            beforeClassCode: bRule.code,
            beforeClassLabel: bRule.label,
            beforeColor: bRule.color,
            afterClassCode: aRule.code,
            afterClassLabel: aRule.label,
            afterColor: aRule.color,
            direction: dir,
            transitionLabel: `${bRule.label} → ${aRule.label}`,
            gridRow: r,
            gridCol: c,
          });
        }
      }
    }

    rasterResult = { cols, rows, bounds, beforeClassGrid, afterClassGrid, directionGrid, deltaGrid };
  } else if (beforeLayer.kind === 'vector' && afterLayer.kind === 'vector') {
    mode = 'vector';
    const bMap = new Map<string, { feat: DatasetFeature; center: [number, number] }>();
    beforeLayer.features.forEach((f, idx) => {
      const k = getFeatureKey(f, idx);
      bMap.set(k.id, { feat: f, center: getFeatureCenter(f) });
    });

    const bList = beforeLayer.features.map((f, idx) => ({
      id: getFeatureKey(f, idx).id,
      feat: f,
      center: getFeatureCenter(f),
    }));

    afterLayer.features.forEach((af, idx) => {
      const aKey = getFeatureKey(af, idx);
      const aCenter = getFeatureCenter(af);
      let bMatch = bMap.get(aKey.id)?.feat ?? null;

      // Spatial nearest-neighbor fallback within 15 km if IDs don't align across different formats (e.g. Shapefile vs GeoJSON)
      if (!bMatch && bList.length > 0) {
        let bestDist = Infinity;
        for (const cand of bList) {
          const d = haversineDistanceKm(aCenter[0], aCenter[1], cand.center[0], cand.center[1]);
          if (d < bestDist) {
            bestDist = d;
            bMatch = cand.feat;
          }
        }
        if (bestDist > 25) bMatch = null;
      }
      if (!bMatch) return;

      const bRaw = bMatch.properties[field] ?? bMatch.properties[beforeLayer.defaultField] ?? null;
      const aRaw = af.properties[field] ?? af.properties[afterLayer.defaultField] ?? null;
      const bNum = typeof bRaw === 'number' ? bRaw : bRaw != null && String(bRaw).trim() !== '' && !Number.isNaN(Number(bRaw)) ? Number(bRaw) : null;
      const aNum = typeof aRaw === 'number' ? aRaw : aRaw != null && String(aRaw).trim() !== '' && !Number.isNaN(Number(aRaw)) ? Number(aRaw) : null;

      const bRule = classifyValue(typeof bRaw === 'boolean' ? String(bRaw) : bRaw, rules, isCategorical);
      const aRule = classifyValue(typeof aRaw === 'boolean' ? String(aRaw) : aRaw, rules, isCategorical);
      const dir = inferDirection(bRule, aRule);
      const dNum = bNum != null && aNum != null ? Number((aNum - bNum).toFixed(3)) : null;
      const areaHa = Math.max(computeFeatureAreaHa(af), computeFeatureAreaHa(bMatch));

      if (bNum != null && aNum != null) {
        beforeNums.push(bNum);
        afterNums.push(aNum);
        deltaNums.push(dNum!);
      }

      const bi = codeToIdx.get(bRule.code) ?? 0;
      const ai = codeToIdx.get(aRule.code) ?? 0;
      matrix[bi][ai].count += 1;
      matrix[bi][ai].areaHa += areaHa;

      const districtName = String(
        af.properties._grmasDistrict ?? af.properties.district ?? bMatch.properties._grmasDistrict ?? 'Tanzania'
      );

      units.push({
        id: aKey.id,
        name: aKey.name,
        district: districtName,
        lat: Number(aCenter[0].toFixed(5)),
        lon: Number(aCenter[1].toFixed(5)),
        areaHa,
        geometryType: af.geometry.type,
        geometry: af.geometry,
        beforeRaw: bRaw != null ? (typeof bRaw === 'boolean' ? String(bRaw) : bRaw) : null,
        afterRaw: aRaw != null ? (typeof aRaw === 'boolean' ? String(aRaw) : aRaw) : null,
        beforeNum: bNum,
        afterNum: aNum,
        numericDelta: dNum,
        beforeClassCode: bRule.code,
        beforeClassLabel: bRule.label,
        beforeColor: bRule.color,
        afterClassCode: aRule.code,
        afterClassLabel: aRule.label,
        afterColor: aRule.color,
        direction: dir,
        transitionLabel: `${bRule.label} → ${aRule.label}`,
      });
    });
  } else {
    // Hybrid cross-format comparison: Vector features sampled against Raster layer!
    mode = 'hybrid';
    const vecLayer = beforeLayer.kind === 'vector' ? beforeLayer : afterLayer;
    const rasLayer = beforeLayer.kind === 'raster' ? beforeLayer : afterLayer;
    const ras = rasLayer.raster!;
    const rasBand = ras.bands[field] ? field : ras.defaultBand;
    const vecIsBefore = beforeLayer.kind === 'vector';

    vecLayer.features.forEach((vf, idx) => {
      const key = getFeatureKey(vf, idx);
      const center = getFeatureCenter(vf);
      const rasVal = sampleRasterAt(ras, rasBand, center[0], center[1]);
      if (!Number.isFinite(rasVal)) return;
      const vecRaw = vf.properties[field] ?? vf.properties[vecLayer.defaultField] ?? null;
      const vecNum = typeof vecRaw === 'number' ? vecRaw : vecRaw != null && !Number.isNaN(Number(vecRaw)) ? Number(vecRaw) : null;

      const bRaw = vecIsBefore ? vecRaw : Number(rasVal.toFixed(3));
      const aRaw = vecIsBefore ? Number(rasVal.toFixed(3)) : vecRaw;
      const bNum = vecIsBefore ? vecNum : rasVal;
      const aNum = vecIsBefore ? rasVal : vecNum;

      const bRule = classifyValue(typeof bRaw === 'boolean' ? String(bRaw) : bRaw, rules, isCategorical);
      const aRule = classifyValue(typeof aRaw === 'boolean' ? String(aRaw) : aRaw, rules, isCategorical);
      const dir = inferDirection(bRule, aRule);
      const dNum = bNum != null && aNum != null ? Number((aNum - bNum).toFixed(3)) : null;
      const areaHa = computeFeatureAreaHa(vf);

      if (bNum != null && aNum != null) {
        beforeNums.push(bNum);
        afterNums.push(aNum);
        deltaNums.push(dNum!);
      }

      const bi = codeToIdx.get(bRule.code) ?? 0;
      const ai = codeToIdx.get(aRule.code) ?? 0;
      matrix[bi][ai].count += 1;
      matrix[bi][ai].areaHa += areaHa;

      units.push({
        id: key.id,
        name: key.name,
        district: String(vf.properties._grmasDistrict ?? vf.properties.district ?? 'Tanzania'),
        lat: Number(center[0].toFixed(5)),
        lon: Number(center[1].toFixed(5)),
        areaHa,
        geometryType: vf.geometry.type,
        geometry: vf.geometry,
        beforeRaw: bRaw != null ? (typeof bRaw === 'boolean' ? String(bRaw) : bRaw) : null,
        afterRaw: aRaw != null ? (typeof aRaw === 'boolean' ? String(aRaw) : aRaw) : null,
        beforeNum: bNum,
        afterNum: aNum,
        numericDelta: dNum,
        beforeClassCode: bRule.code,
        beforeClassLabel: bRule.label,
        beforeColor: bRule.color,
        afterClassCode: aRule.code,
        afterClassLabel: aRule.label,
        afterColor: aRule.color,
        direction: dir,
        transitionLabel: `${bRule.label} → ${aRule.label}`,
      });
    });
  }

  // Compute class-level area, gross loss/gain, Puyravaud annual rate, Kappa, and transitions
  let totalAreaHa = 0;
  let totalCount = 0;
  let persistentAreaHa = 0;
  let lossAreaHa = 0;
  let gainAreaHa = 0;
  let lossCount = 0;
  let gainCount = 0;
  let stableCount = 0;

  const rowTotalsArea = new Array<number>(rules.length).fill(0);
  const colTotalsArea = new Array<number>(rules.length).fill(0);
  const rowTotalsCnt = new Array<number>(rules.length).fill(0);
  const colTotalsCnt = new Array<number>(rules.length).fill(0);
  const topTransitions: TransitionFlowStat[] = [];

  for (let i = 0; i < rules.length; i++) {
    for (let j = 0; j < rules.length; j++) {
      const cell = matrix[i][j];
      rowTotalsArea[i] += cell.areaHa;
      colTotalsArea[j] += cell.areaHa;
      rowTotalsCnt[i] += cell.count;
      colTotalsCnt[j] += cell.count;
      totalAreaHa += cell.areaHa;
      totalCount += cell.count;

      if (i === j) {
        persistentAreaHa += cell.areaHa;
        stableCount += cell.count;
      } else {
        const dir = inferDirection(rules[i], rules[j]);
        if (dir === 'loss') {
          lossAreaHa += cell.areaHa;
          lossCount += cell.count;
        } else {
          gainAreaHa += cell.areaHa;
          gainCount += cell.count;
        }
        if (cell.count > 0) {
          topTransitions.push({
            fromCode: rules[i].code,
            fromLabel: rules[i].label,
            fromColor: rules[i].color,
            toCode: rules[j].code,
            toLabel: rules[j].label,
            toColor: rules[j].color,
            count: cell.count,
            areaHa: Number(cell.areaHa.toFixed(2)),
            pctOfTotal: 0,
            direction: dir,
          });
        }
      }
    }
  }

  topTransitions.forEach((t) => {
    t.pctOfTotal = totalAreaHa > 0 ? Number(((t.areaHa / totalAreaHa) * 100).toFixed(2)) : 0;
  });
  topTransitions.sort((a, b) => b.areaHa - a.areaHa);

  const classStats: ClassAreaStat[] = rules.map((r, i) => {
    const bArea = rowTotalsArea[i];
    const aArea = colTotalsArea[i];
    const persist = matrix[i][i].areaHa;
    const grossLoss = Math.max(0, bArea - persist);
    const grossGain = Math.max(0, aArea - persist);
    const netHa = aArea - bArea;
    const netPct = bArea > 0 ? (netHa / bArea) * 100 : aArea > 0 ? 100 : 0;
    const annualRatePct =
      bArea > 0 && aArea > 0 ? Number((((1 / safeYears) * Math.log(aArea / bArea)) * 100).toFixed(2)) : null;

    return {
      code: r.code,
      label: r.label,
      color: r.color,
      beforeCount: rowTotalsCnt[i],
      afterCount: colTotalsCnt[i],
      beforeAreaHa: Number(bArea.toFixed(2)),
      afterAreaHa: Number(aArea.toFixed(2)),
      beforePct: totalAreaHa > 0 ? Number(((bArea / totalAreaHa) * 100).toFixed(2)) : 0,
      afterPct: totalAreaHa > 0 ? Number(((aArea / totalAreaHa) * 100).toFixed(2)) : 0,
      grossLossHa: Number(grossLoss.toFixed(2)),
      grossGainHa: Number(grossGain.toFixed(2)),
      persistenceHa: Number(persist.toFixed(2)),
      netChangeHa: Number(netHa.toFixed(2)),
      netChangePct: Number(netPct.toFixed(2)),
      annualRatePct,
    };
  });

  // Cohen's Kappa agreement index (area-weighted)
  const pObs = totalAreaHa > 0 ? persistentAreaHa / totalAreaHa : 0;
  let pExp = 0;
  if (totalAreaHa > 0) {
    for (let i = 0; i < rules.length; i++) {
      pExp += (rowTotalsArea[i] / totalAreaHa) * (colTotalsArea[i] / totalAreaHa);
    }
  }
  const kappa = pExp < 0.9999 ? Number(((pObs - pExp) / (1 - pExp)).toFixed(3)) : 1;

  // Pearson correlation r & Cohen's d
  const beforeStats = computeDescriptiveStats(beforeNums);
  const afterStats = computeDescriptiveStats(afterNums);
  const deltaStats = computeDescriptiveStats(deltaNums);

  let pearsonR: number | null = null;
  let cohensD: number | null = null;
  if (beforeStats && afterStats && beforeNums.length >= 2) {
    let cov = 0;
    for (let i = 0; i < beforeNums.length; i++) {
      cov += (beforeNums[i] - beforeStats.mean) * (afterNums[i] - afterStats.mean);
    }
    const denom = beforeNums.length * beforeStats.stdDev * afterStats.stdDev;
    if (denom > 1e-9) pearsonR = Number(Math.max(-1, Math.min(1, cov / denom)).toFixed(3));
    if (deltaStats && deltaStats.stdDev > 1e-9) {
      cohensD = Number((deltaStats.mean / deltaStats.stdDev).toFixed(3));
    }
  }

  const changedAreaHa = Math.max(0, totalAreaHa - persistentAreaHa);

  return {
    mode,
    bounds,
    fieldUsed: field,
    rules,
    units: units.sort((a, b) => Math.abs(b.numericDelta ?? 0) - Math.abs(a.numericDelta ?? 0)),
    rasterResult,
    classStats,
    transitionMatrix: matrix,
    topTransitions,
    summary: {
      totalAreaHa: Number(totalAreaHa.toFixed(2)),
      totalAreaKm2: Number((totalAreaHa / 100).toFixed(2)),
      changedAreaHa: Number(changedAreaHa.toFixed(2)),
      changedAreaPct: totalAreaHa > 0 ? Number(((changedAreaHa / totalAreaHa) * 100).toFixed(2)) : 0,
      persistentAreaHa: Number(persistentAreaHa.toFixed(2)),
      persistencePct: totalAreaHa > 0 ? Number(((persistentAreaHa / totalAreaHa) * 100).toFixed(2)) : 0,
      lossAreaHa: Number(lossAreaHa.toFixed(2)),
      lossAreaPct: totalAreaHa > 0 ? Number(((lossAreaHa / totalAreaHa) * 100).toFixed(2)) : 0,
      gainAreaHa: Number(gainAreaHa.toFixed(2)),
      gainAreaPct: totalAreaHa > 0 ? Number(((gainAreaHa / totalAreaHa) * 100).toFixed(2)) : 0,
      unitCount: totalCount,
      changedCount: lossCount + gainCount,
      lossCount,
      gainCount,
      stableCount,
      kappa,
      pearsonR,
      cohensD,
      beforeStats,
      afterStats,
      deltaStats,
      yearsSpan: safeYears,
      higherIsBetter,
    },
  };
}

/* ============================================================================
 * BUILT-IN HIGH-FIDELITY DEMO LAYER PAIRS (POLYGON LULC, NDVI RASTER, CSV POINTS)
 * ==========================================================================*/

function makeRectPoly(lon: number, lat: number, dLon: number, dLat: number): GeoPolygonGeometry {
  // Slightly irregular organic polygon vertices for realistic cartographic parcels
  return {
    type: 'Polygon',
    coordinates: [
      [
        [Number((lon - dLon * 0.95).toFixed(4)), Number((lat - dLat * 0.85).toFixed(4))],
        [Number((lon + dLon * 0.85).toFixed(4)), Number((lat - dLat * 1.0).toFixed(4))],
        [Number((lon + dLon * 1.05).toFixed(4)), Number((lat + dLat * 0.78).toFixed(4))],
        [Number((lon - dLon * 0.15).toFixed(4)), Number((lat + dLat * 1.08).toFixed(4))],
        [Number((lon - dLon * 1.0).toFixed(4)), Number((lat + dLat * 0.55).toFixed(4))],
        [Number((lon - dLon * 0.95).toFixed(4)), Number((lat - dLat * 0.85).toFixed(4))],
      ],
    ],
  };
}

export function buildDemoLandCoverPolygonPair(
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[],
  weights: RiskWeights,
  thresholds: RiskThresholds,
  climateCache: Record<string, ClimateObservation>
): { before: ChangeLayer; after: ChangeLayer } {
  const parcels = [
    { id: 'TZ-LC-01', name: 'Kilombero North Forest Block', district: 'Kilombero', lon: 36.38, lat: -8.08, dl: 0.16, da: 0.13, ndvi1: 0.78, ndvi2: 0.34, c1: 'Dense Forest', c2: 'Cropland' },
    { id: 'TZ-LC-02', name: 'Kilombero East Riparian Strip', district: 'Kilombero', lon: 36.68, lat: -8.22, dl: 0.14, da: 0.11, ndvi1: 0.72, ndvi2: 0.52, c1: 'Dense Forest', c2: 'Open Woodland' },
    { id: 'TZ-LC-03', name: 'Udzungwa Foothill Buffer', district: 'Kilombero', lon: 36.12, lat: -7.92, dl: 0.15, da: 0.12, ndvi1: 0.81, ndvi2: 0.79, c1: 'Dense Forest', c2: 'Dense Forest' },
    { id: 'TZ-LC-04', name: 'Kilombero Floodplain Marsh', district: 'Kilombero', lon: 36.46, lat: -8.38, dl: 0.17, da: 0.10, ndvi1: 0.05, ndvi2: 0.19, c1: 'Wetland', c2: 'Cleared' },
    { id: 'TZ-LC-05', name: 'Urambo Miombo Block A', district: 'Urambo', lon: 32.56, lat: -4.96, dl: 0.18, da: 0.14, ndvi1: 0.69, ndvi2: 0.22, c1: 'Dense Forest', c2: 'Cleared' },
    { id: 'TZ-LC-06', name: 'Urambo Miombo Block B', district: 'Urambo', lon: 32.88, lat: -5.12, dl: 0.16, da: 0.13, ndvi1: 0.56, ndvi2: 0.31, c1: 'Open Woodland', c2: 'Cropland' },
    { id: 'TZ-LC-07', name: 'Kaliua Restoration Plot', district: 'Urambo', lon: 32.28, lat: -5.24, dl: 0.15, da: 0.12, ndvi1: 0.31, ndvi2: 0.58, c1: 'Cropland', c2: 'Open Woodland' },
    { id: 'TZ-LC-08', name: 'Ruaha Headwaters Basin', district: 'Ruaha', lon: 35.14, lat: -7.66, dl: 0.17, da: 0.13, ndvi1: 0.54, ndvi2: 0.28, c1: 'Open Woodland', c2: 'Cropland' },
    { id: 'TZ-LC-09', name: 'Iringa Highland Plantation', district: 'Ruaha', lon: 35.56, lat: -7.82, dl: 0.14, da: 0.12, ndvi1: 0.42, ndvi2: 0.68, c1: 'Cropland', c2: 'Dense Forest' },
    { id: 'TZ-LC-10', name: 'Usambara Montane Reserve Edge', district: 'Lushoto', lon: 38.28, lat: -4.74, dl: 0.14, da: 0.11, ndvi1: 0.83, ndvi2: 0.61, c1: 'Dense Forest', c2: 'Open Woodland' },
    { id: 'TZ-LC-11', name: 'Lushoto Agroforestry Terrace', district: 'Lushoto', lon: 38.54, lat: -4.92, dl: 0.13, da: 0.10, ndvi1: 0.38, ndvi2: 0.59, c1: 'Cropland', c2: 'Open Woodland' },
    { id: 'TZ-LC-12', name: 'Rufiji Mangrove Delta North', district: 'Rufiji', lon: 39.24, lat: -7.86, dl: 0.15, da: 0.12, ndvi1: 0.74, ndvi2: 0.71, c1: 'Dense Forest', c2: 'Dense Forest' },
    { id: 'TZ-LC-13', name: 'Rufiji Valley Clearing Zone', district: 'Rufiji', lon: 38.88, lat: -8.04, dl: 0.16, da: 0.12, ndvi1: 0.61, ndvi2: 0.21, c1: 'Open Woodland', c2: 'Cleared' },
    { id: 'TZ-LC-14', name: 'Selous Northern Corridor', district: 'Rufiji', lon: 37.94, lat: -7.62, dl: 0.18, da: 0.14, ndvi1: 0.68, ndvi2: 0.66, c1: 'Dense Forest', c2: 'Dense Forest' },
    { id: 'TZ-LC-15', name: 'Songea Ruvuma Catchment', district: 'Songea', lon: 35.62, lat: -10.58, dl: 0.17, da: 0.14, ndvi1: 0.67, ndvi2: 0.38, c1: 'Dense Forest', c2: 'Cropland' },
    { id: 'TZ-LC-16', name: 'Ruvuma Community Woodlot', district: 'Songea', lon: 35.98, lat: -10.42, dl: 0.14, da: 0.12, ndvi1: 0.29, ndvi2: 0.54, c1: 'Cropland', c2: 'Open Woodland' },
  ];

  const buildSet = (epoch: 'before' | 'after') => {
    const features: DatasetFeature[] = parcels.map((p) => ({
      type: 'Feature',
      properties: {
        id: p.id,
        name: p.name,
        district: p.district,
        ndvi: epoch === 'before' ? p.ndvi1 : p.ndvi2,
        canopy_pct: Math.round((epoch === 'before' ? p.ndvi1 : p.ndvi2) * 100),
        lulc_class: epoch === 'before' ? p.c1 : p.c2,
        epoch: epoch === 'before' ? '2024' : '2026',
      },
      geometry: makeRectPoly(p.lon, p.lat, p.dl, p.da),
    }));
    runAutomatedImportAnalysis(features, districts, protectedAreas, weights, thresholds, climateCache, 'GeoJSON Multi-Polygon LULC');
    return datasetRecordToChangeLayer({
      id: `demo-poly-${epoch}`,
      name: epoch === 'before' ? 'Tanzania LULC Polygons — 2024 Baseline (GeoJSON)' : 'Tanzania LULC Polygons — 2026 Current (GeoJSON)',
      format: 'GeoJSON',
      category: 'Forestry',
      featureCount: features.length,
      crs: 'EPSG:4326 (WGS84)',
      source: 'TerraNova Sentinel-2 Polygon Demo',
      observedDate: epoch === 'before' ? '2024-07-15' : '2026-07-15',
      uncertaintyNote: 'Multi-polygon land-use & canopy demo dataset',
      visibleOnMap: true,
      color: '#065f46',
      duplicatesRemoved: 0,
      validationWarnings: [],
      features,
      createdAt: new Date().toISOString(),
    });
  };

  return { before: buildSet('before'), after: buildSet('after') };
}

export function buildDemoNdviRasterPair(): { before: ChangeLayer; after: ChangeLayer } {
  const cols = 64;
  const rows = 48;
  const bounds: SpatialBounds = { minLat: -8.65, maxLat: -7.75, minLon: 36.05, maxLon: 37.25 };
  const ndvi2024 = new Float32Array(cols * rows);
  const ndvi2026 = new Float32Array(cols * rows);
  const canopy2024 = new Float32Array(cols * rows);
  const canopy2026 = new Float32Array(cols * rows);

  for (let r = 0; r < rows; r++) {
    const ny = r / (rows - 1); // 0 = north (Udzungwa highlands), 1 = south (Kilombero valley)
    for (let c = 0; c < cols; c++) {
      const nx = c / (cols - 1);
      // Organic terrain + river valley pattern
      const riverCenter = 0.56 + 0.14 * Math.sin(nx * Math.PI * 2.2);
      const distRiver = Math.abs(ny - riverCenter);
      const ridge = Math.sin(nx * 5.2 + 0.4) * Math.cos(ny * 4.4) * 0.12 + Math.sin((nx + ny) * 9.5) * 0.05;

      let v1: number;
      if (distRiver < 0.045) {
        v1 = 0.02 + distRiver * 1.1; // River channel / wetland
      } else if (ny < 0.42) {
        v1 = 0.72 + ridge * 0.7; // Dense montane forest
      } else if (ny < 0.72) {
        v1 = 0.55 + ridge * 0.9; // Miombo woodland & valley mosaic
      } else {
        v1 = 0.36 + ridge * 0.8; // Agricultural floodplain
      }
      v1 = Math.max(-0.15, Math.min(0.95, v1));

      // Apply realistic 2024->2026 deforestation fronts + restoration pockets
      let delta = 0;
      const dClear1 = Math.hypot(nx - 0.36, ny - 0.38);
      if (dClear1 < 0.22) delta -= (1 - dClear1 / 0.22) * 0.48; // Major northwest logging front

      const dClear2 = Math.hypot(nx - 0.74, ny - 0.48);
      if (dClear2 < 0.18) delta -= (1 - dClear2 / 0.18) * 0.42; // Eastern agricultural clearing

      const dRegrow = Math.hypot(nx - 0.24, ny - 0.78);
      if (dRegrow < 0.17) delta += (1 - dRegrow / 0.17) * 0.29; // Southern reforestation corridor

      const dRegrow2 = Math.hypot(nx - 0.82, ny - 0.22);
      if (dRegrow2 < 0.14) delta += (1 - dRegrow2 / 0.14) * 0.18; // Protected buffer recovery

      const v2 = Math.max(-0.18, Math.min(0.96, v1 + delta + Math.sin(nx * 14 + ny * 11) * 0.02));
      const idx = r * cols + c;
      ndvi2024[idx] = Number(v1.toFixed(4));
      ndvi2026[idx] = Number(v2.toFixed(4));
      canopy2024[idx] = Number(Math.max(0, Math.min(100, v1 * 102)).toFixed(1));
      canopy2026[idx] = Number(Math.max(0, Math.min(100, v2 * 102)).toFixed(1));
    }
  }

  const cellAreaHa = computeCellAreaHa(bounds, cols, rows);
  const makeRaster = (epoch: 'before' | 'after'): ChangeLayer => ({
    id: `demo-ndvi-${epoch}`,
    name:
      epoch === 'before'
        ? 'Kilombero–Udzungwa Sentinel-2 NDVI 2024 (GeoTIFF Raster)'
        : 'Kilombero–Udzungwa Sentinel-2 NDVI 2026 (GeoTIFF Raster)',
    format: 'GeoTIFF',
    kind: 'raster',
    crs: 'EPSG:4326 (WGS84)',
    observedDate: epoch === 'before' ? '2024-08-10' : '2026-08-10',
    featureCount: cols * rows,
    geometrySummary: `GeoTIFF Raster ${cols}×${rows} (${cellAreaHa.toFixed(0)} ha/px)`,
    bounds,
    numericFields: ['ndvi', 'canopy_pct'],
    categoricalFields: [],
    defaultField: 'ndvi',
    warnings: [],
    features: [],
    raster: {
      cols,
      rows,
      bounds,
      noDataValue: -9999,
      bands: {
        ndvi: epoch === 'before' ? ndvi2024 : ndvi2026,
        canopy_pct: epoch === 'before' ? canopy2024 : canopy2026,
      },
      bandLabels: {
        ndvi: 'NDVI Spectral Index (-0.2 to +0.96)',
        canopy_pct: 'Canopy Closure (%)',
      },
      defaultBand: 'ndvi',
      cellAreaHaAtCenter: cellAreaHa,
      crsLabel: 'EPSG:4326 (GeoTIFF)',
    },
  });

  return { before: makeRaster('before'), after: makeRaster('after') };
}
