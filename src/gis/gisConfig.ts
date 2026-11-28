import type { RiskThresholds, RiskWeights } from '../types/grmas.ts';

/**
 * Core GIS, Coordinate Reference System (CRS), Risk Engine, and Environmental
 * Intelligence Service configuration for TerraNova Intelligence™ (Tanzania).
 */

function parseEnvNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) return fallback;
  return n;
}

export interface CrsDefinition {
  code: string;
  name: string;
  datum: string;
  units: 'degrees' | 'meters';
  lonRange?: [number, number];
}

export const TANZANIA_CRS_REGISTRY: Record<string, CrsDefinition> = {
  WGS84: {
    code: 'EPSG:4326',
    name: 'WGS 84 Geographic',
    datum: 'World Geodetic System 1984',
    units: 'degrees',
  },
  UTM_35S: {
    code: 'EPSG:32735',
    name: 'WGS 84 / UTM Zone 35S (Western Tanzania)',
    datum: 'WGS 84 (Arc 1960 equiv. EPSG:21035)',
    units: 'meters',
    lonRange: [24, 30],
  },
  UTM_36S: {
    code: 'EPSG:32736',
    name: 'WGS 84 / UTM Zone 36S (Central Tanzania)',
    datum: 'WGS 84 (Arc 1960 equiv. EPSG:21036)',
    units: 'meters',
    lonRange: [30, 36],
  },
  UTM_37S: {
    code: 'EPSG:32737',
    name: 'WGS 84 / UTM Zone 37S (Eastern & Coastal Tanzania)',
    datum: 'WGS 84 (Arc 1960 equiv. EPSG:21037)',
    units: 'meters',
    lonRange: [36, 42],
  },
};

export const CORE_GIS_CONFIG = {
  appName: import.meta.env.VITE_APP_NAME || 'TerraNova Intelligence™',
  defaultCrs: TANZANIA_CRS_REGISTRY.WGS84.code,
  supportedUtmZones: [
    TANZANIA_CRS_REGISTRY.UTM_35S,
    TANZANIA_CRS_REGISTRY.UTM_36S,
    TANZANIA_CRS_REGISTRY.UTM_37S,
  ],
  defaultCenter: [
    parseEnvNumber(import.meta.env.VITE_DEFAULT_CENTER_LAT, -6.369, -12, -0.5),
    parseEnvNumber(import.meta.env.VITE_DEFAULT_CENTER_LON, 34.8888, 29, 41),
  ] as [number, number],
  defaultZoom: parseEnvNumber(import.meta.env.VITE_DEFAULT_MAP_ZOOM, 6, 4, 16),
  defaultBasemapId: import.meta.env.VITE_DEFAULT_BASEMAP || 'voyager',
  tanzaniaBounds: {
    south: -11.8,
    west: 29.2,
    north: -0.9,
    east: 40.6,
  },
  offlineTileMaxZoom: 14,
} as const;

export const GIS_RISK_ENGINE_CONFIG: {
  defaultWeights: RiskWeights;
  defaultThresholds: RiskThresholds;
  climateAdjustmentCaps: {
    rainThresholdMm: number;
    rainFactor: number;
    maxFloodDelta: number;
    drySoilMoistureThreshold: number;
    hotTempCThreshold: number;
    droughtDelta: number;
  };
  protectedAreaBufferModifiers: {
    innerHighKm: number;
    innerHighDelta: number;
    midModerateKm: number;
    midModerateDelta: number;
  };
} = {
  defaultWeights: {
    floodRisk: 22,
    droughtRisk: 20,
    forestDegradation: 18,
    agriculturalVulnerability: 15,
    waterStress: 15,
    protectedAreaPressure: 10,
  },
  defaultThresholds: {
    moderateMin: 40,
    highMin: 60,
    criticalMin: 75,
  },
  climateAdjustmentCaps: {
    rainThresholdMm: 8,
    rainFactor: 0.25,
    maxFloodDelta: 6,
    drySoilMoistureThreshold: 0.18,
    hotTempCThreshold: 28,
    droughtDelta: 4,
  },
  protectedAreaBufferModifiers: {
    innerHighKm: 5,
    innerHighDelta: 15,
    midModerateKm: 10,
    midModerateDelta: 7.5,
  },
};

export interface EnvironmentalServiceDescriptor {
  id: string;
  name: string;
  proxyEndpoint: string;
  requiresServerKey: boolean;
  serverEnvVar?: string;
  offlineFallback: string;
}

export const ENVIRONMENTAL_SERVICES_CONFIG: EnvironmentalServiceDescriptor[] = [
  {
    id: 'basemaps',
    name: '12 Free Auto-Fetched Cartographic Basemaps (CARTO & Esri — Zero Key)',
    proxyEndpoint: '/api/tiles/providers',
    requiresServerKey: false,
    offlineFallback: 'IndexedDB & Server Local Tile Cache',
  },
  {
    id: 'climate',
    name: 'Open-Meteo Free Climate & Soil Moisture Telemetry (Auto-Fetched)',
    proxyEndpoint: '/api/climate/sync',
    requiresServerKey: false,
    offlineFallback: 'Persisted District Climate Cache',
  },
  {
    id: 'elevation',
    name: 'Open-Meteo Free Digital Elevation Model (DEM)',
    proxyEndpoint: '/api/elevation/profile',
    requiresServerKey: false,
    offlineFallback: 'Tanzania Topographic Relief Model',
  },
  {
    id: 'geocoding',
    name: 'Tanzania Free Forward & Reverse Geocoder (Photon / Open-Meteo / BigDataCloud)',
    proxyEndpoint: '/api/geocode/search',
    requiresServerKey: false,
    offlineFallback: 'Local District & Protected Area Spatial Lookup',
  },
  {
    id: 'hazards',
    name: 'NASA EONET Free Wildfire & Environmental Hazard Feeds (Auto-Fetched)',
    proxyEndpoint: '/api/hazards/sync',
    requiresServerKey: false,
    offlineFallback: 'Local Hazard Snapshot Cache',
  },
];
