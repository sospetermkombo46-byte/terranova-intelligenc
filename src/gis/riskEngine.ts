import type {
  ClimateObservation,
  ComputedDistrictRisk,
  DatasetRecord,
  DistrictFeature,
  ProjectAssessment,
  ProtectedAreaFeature,
  RiskLevel,
  RiskThresholds,
  RiskWeights,
  Waypoint,
} from '../types/grmas.ts';
import {
  classifyBufferDistanceRisk,
  computeConcentricBufferZones,
  computePolygonAreaKm2,
  computePolygonCentroid,
  computePolygonPerimeterKm,
  findDistrictForPoint,
  findOverlappingProtectedAreas,
  wgs84ToUtm,
} from './spatialMath.ts';

import { GIS_RISK_ENGINE_CONFIG } from './gisConfig.ts';

export const DEFAULT_RISK_WEIGHTS: RiskWeights = {
  ...GIS_RISK_ENGINE_CONFIG.defaultWeights,
};

export const DEFAULT_RISK_THRESHOLDS: RiskThresholds = {
  ...GIS_RISK_ENGINE_CONFIG.defaultThresholds,
};

export const INDICATOR_META: Record<
  keyof RiskWeights,
  {
    label: string;
    shortLabel: string;
    unit: string;
    methodology: string;
    source: string;
  }
> = {
  floodRisk: {
    label: 'Flood Susceptibility',
    shortLabel: 'Flood',
    unit: 'Index (0–100)',
    methodology:
      'Composite of catchment slope proxy, basin runoff convergence, and extreme 5-day rainfall percentiles.',
    source: 'Rufiji/Wami-Ruvu/LVBWB Hydrological Baseline & CHIRPS',
  },
  droughtRisk: {
    label: 'Meteorological & Agricultural Drought',
    shortLabel: 'Drought',
    unit: 'Index (0–100)',
    methodology:
      'Standardized Precipitation-Evapotranspiration Deficit (SPEI proxy) and dry-spell duration.',
    source: 'TMA / CHIRPS v2.0 Aridity Grid',
  },
  forestDegradation: {
    label: 'Forest & Miombo Cover Loss',
    shortLabel: 'Forest Loss',
    unit: 'Index (0–100)',
    methodology:
      'Canopy density loss gradient, charcoal extraction pressure, and biomass disturbance score.',
    source: 'Tanzania Forest Services (TFS) / Hansen GFC Baseline',
  },
  agriculturalVulnerability: {
    label: 'Agricultural Climate Exposure',
    shortLabel: 'Agri Exposure',
    unit: 'Index (0–100)',
    methodology:
      'Rainfed cropland sensitivity weighted by seasonal rainfall onset variability and soil moisture deficit.',
    source: 'NBS Agricultural Census & Soil Moisture Proxy',
  },
  waterStress: {
    label: 'Watershed & Surface Water Stress',
    shortLabel: 'Water Stress',
    unit: 'Index (0–100)',
    methodology:
      'Dry-season withdrawal demand vs. mean annual surface runoff across basin water boards.',
    source: 'Ministry of Water Basin Water Boards (2025)',
  },
  protectedAreaPressure: {
    label: 'Protected Area Corridor Pressure',
    shortLabel: 'Protected Pressure',
    unit: 'Index (0–100)',
    methodology:
      'Boundary encroachment intensity within 15 km wildlife & reserve buffer zones.',
    source: 'WDPA / TANAPA / TAWIRI',
  },
};

export function classifyRisk(score: number, thresholds: RiskThresholds): RiskLevel {
  if (score >= thresholds.criticalMin) return 'Critical';
  if (score >= thresholds.highMin) return 'High';
  if (score >= thresholds.moderateMin) return 'Moderate';
  return 'Low';
}

export function getRiskColor(level: RiskLevel): string {
  switch (level) {
    case 'Critical':
      return '#dc2626';
    case 'High':
      return '#ea580c';
    case 'Moderate':
      return '#d97706';
    case 'Low':
      return '#16a34a';
  }
}

export function normalizeWeights(weights: RiskWeights): RiskWeights {
  const sum =
    weights.floodRisk +
    weights.droughtRisk +
    weights.forestDegradation +
    weights.agriculturalVulnerability +
    weights.waterStress +
    weights.protectedAreaPressure;
  if (sum <= 0) return { ...DEFAULT_RISK_WEIGHTS };
  return {
    floodRisk: (weights.floodRisk / sum) * 100,
    droughtRisk: (weights.droughtRisk / sum) * 100,
    forestDegradation: (weights.forestDegradation / sum) * 100,
    agriculturalVulnerability: (weights.agriculturalVulnerability / sum) * 100,
    waterStress: (weights.waterStress / sum) * 100,
    protectedAreaPressure: (weights.protectedAreaPressure / sum) * 100,
  };
}

export function computeDistrictRisk(
  feature: DistrictFeature,
  weights: RiskWeights,
  thresholds: RiskThresholds,
  climateMap?: Record<string, ClimateObservation>
): ComputedDistrictRisk {
  const norm = normalizeWeights(weights);
  const ind = feature.properties.indicators;
  const liveClimate = climateMap?.[feature.properties.id];

  // If live Open-Meteo precipitation/temperature is present, adjust flood/drought delta transparently
  const caps = GIS_RISK_ENGINE_CONFIG.climateAdjustmentCaps;
  let floodAdj = ind.floodRisk;
  let droughtAdj = ind.droughtRisk;
  if (liveClimate) {
    if (liveClimate.precipitationMm > caps.rainThresholdMm) {
      floodAdj = Math.min(
        100,
        ind.floodRisk + Math.min(caps.maxFloodDelta, liveClimate.precipitationMm * caps.rainFactor)
      );
    }
    if (
      liveClimate.soilMoisture < caps.drySoilMoistureThreshold &&
      liveClimate.temperatureC > caps.hotTempCThreshold
    ) {
      droughtAdj = Math.min(100, ind.droughtRisk + caps.droughtDelta);
    }
  }

  const contributions: Record<keyof RiskWeights, number> = {
    floodRisk: (floodAdj * norm.floodRisk) / 100,
    droughtRisk: (droughtAdj * norm.droughtRisk) / 100,
    forestDegradation: (ind.forestDegradation * norm.forestDegradation) / 100,
    agriculturalVulnerability: (ind.agriculturalVulnerability * norm.agriculturalVulnerability) / 100,
    waterStress: (ind.waterStress * norm.waterStress) / 100,
    protectedAreaPressure: (ind.protectedAreaPressure * norm.protectedAreaPressure) / 100,
  };

  const compositeScore = Number(
    (
      contributions.floodRisk +
      contributions.droughtRisk +
      contributions.forestDegradation +
      contributions.agriculturalVulnerability +
      contributions.waterStress +
      contributions.protectedAreaPressure
    ).toFixed(1)
  );

  let dominantDriver: keyof RiskWeights = 'floodRisk';
  let maxContrib = -1;
  (Object.keys(contributions) as Array<keyof RiskWeights>).forEach((k) => {
    if (contributions[k] > maxContrib) {
      maxContrib = contributions[k];
      dominantDriver = k;
    }
  });

  const areaKm2 = Math.round(computePolygonAreaKm2(feature.geometry));
  const perimeterKm = Math.round(computePolygonPerimeterKm(feature.geometry));
  const centroid = computePolygonCentroid(feature.geometry);
  const utm = wgs84ToUtm(centroid[0], centroid[1]);

  return {
    id: feature.properties.id,
    region: feature.properties.region,
    district: feature.properties.district,
    zone: feature.properties.zone,
    areaKm2,
    perimeterKm,
    centroid,
    utmZone: `${utm.zone}${utm.hemisphere} (${utm.epsg})`,
    compositeScore,
    riskLevel: classifyRisk(compositeScore, thresholds),
    dominantDriver,
    indicators: {
      ...ind,
      floodRisk: Number(floodAdj.toFixed(1)),
      droughtRisk: Number(droughtAdj.toFixed(1)),
    },
    liveClimate,
    dataQualityScore: Number((100 - ind.uncertaintyPct).toFixed(1)),
  };
}

export interface NationalSummary {
  totalDistricts: number;
  totalAreaKm2: number;
  meanCompositeRisk: number;
  criticalCount: number;
  highCount: number;
  moderateCount: number;
  lowCount: number;
  meanForestCoverPct: number;
  meanNdvi: number;
  meanUncertaintyPct: number;
  totalWaypoints: number;
  totalDatasets: number;
  totalProjects: number;
}

export function computeNationalSummary(
  computedDistricts: ComputedDistrictRisk[],
  waypoints: Waypoint[],
  datasets: DatasetRecord[],
  projects: ProjectAssessment[]
): NationalSummary {
  const n = computedDistricts.length || 1;
  const totalAreaKm2 = computedDistricts.reduce((acc, d) => acc + d.areaKm2, 0);
  const meanCompositeRisk = Number(
    (computedDistricts.reduce((acc, d) => acc + d.compositeScore, 0) / n).toFixed(1)
  );
  const meanForestCoverPct = Number(
    (computedDistricts.reduce((acc, d) => acc + d.indicators.forestCoverPct, 0) / n).toFixed(1)
  );
  const meanNdvi = Number(
    (computedDistricts.reduce((acc, d) => acc + d.indicators.ndviMean, 0) / n).toFixed(2)
  );
  const meanUncertaintyPct = Number(
    (computedDistricts.reduce((acc, d) => acc + d.indicators.uncertaintyPct, 0) / n).toFixed(1)
  );

  return {
    totalDistricts: computedDistricts.length,
    totalAreaKm2,
    meanCompositeRisk,
    criticalCount: computedDistricts.filter((d) => d.riskLevel === 'Critical').length,
    highCount: computedDistricts.filter((d) => d.riskLevel === 'High').length,
    moderateCount: computedDistricts.filter((d) => d.riskLevel === 'Moderate').length,
    lowCount: computedDistricts.filter((d) => d.riskLevel === 'Low').length,
    meanForestCoverPct,
    meanNdvi,
    meanUncertaintyPct,
    totalWaypoints: waypoints.length,
    totalDatasets: datasets.length,
    totalProjects: projects.length,
  };
}

export interface RegionalSummaryRow {
  region: string;
  districtCount: number;
  areaKm2: number;
  meanScore: number;
  maxScore: number;
  riskLevel: RiskLevel;
  meanForestPct: number;
  meanRainfallMm: number;
}

export function computeRegionalBreakdown(
  computedDistricts: ComputedDistrictRisk[],
  thresholds: RiskThresholds
): RegionalSummaryRow[] {
  const byRegion = new Map<string, ComputedDistrictRisk[]>();
  for (const d of computedDistricts) {
    const arr = byRegion.get(d.region) ?? [];
    arr.push(d);
    byRegion.set(d.region, arr);
  }

  const rows: RegionalSummaryRow[] = [];
  for (const [region, list] of byRegion.entries()) {
    const areaKm2 = list.reduce((a, b) => a + b.areaKm2, 0);
    const meanScore = Number(
      (list.reduce((a, b) => a + b.compositeScore, 0) / list.length).toFixed(1)
    );
    const maxScore = Math.max(...list.map((d) => d.compositeScore));
    const meanForestPct = Number(
      (list.reduce((a, b) => a + b.indicators.forestCoverPct, 0) / list.length).toFixed(1)
    );
    const meanRainfallMm = Math.round(
      list.reduce((a, b) => a + b.indicators.meanAnnualRainMm, 0) / list.length
    );
    rows.push({
      region,
      districtCount: list.length,
      areaKm2,
      meanScore,
      maxScore,
      riskLevel: classifyRisk(meanScore, thresholds),
      meanForestPct,
      meanRainfallMm,
    });
  }

  return rows.sort((a, b) => b.meanScore - a.meanScore);
}

export function computeSiteRiskProfile(
  lat: number,
  lon: number,
  bufferKm: number,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[],
  weights: RiskWeights,
  thresholds: RiskThresholds,
  climateMap?: Record<string, ClimateObservation>
) {
  const { district, matchType } = findDistrictForPoint(lat, lon, districts);
  const overlappingParks = findOverlappingProtectedAreas(lat, lon, bufferKm, protectedAreas);
  const computed = district
    ? computeDistrictRisk(district, weights, thresholds, climateMap)
    : null;

  const concentric = computeConcentricBufferZones(
    lat,
    lon,
    Math.max(15, bufferKm),
    districts,
    protectedAreas
  );
  const radiusBufferTier = classifyBufferDistanceRisk(bufferKm);
  const proximityRisk = concentric.nearestParkBufferRisk;

  // Apply transparent protected-area buffer proximity modifier:
  // 0-5 km => +15 (High Risk), >5-10 km => +7.5 (Medium Risk), >10 km => +0 (Low Risk)
  const baseScore = computed ? computed.compositeScore : 50;
  const adjustedScore = Number(
    Math.min(100, baseScore + proximityRisk.riskModifier).toFixed(1)
  );

  return {
    districtId: district?.properties.id ?? 'tz-outside',
    districtName: district?.properties.district ?? 'Outside Mapped District',
    regionName: district?.properties.region ?? 'Unassigned',
    matchType,
    overlappingParks,
    protectedAreaOverlap: overlappingParks.length > 0,
    computedRiskScore: adjustedScore,
    riskLevel: classifyRisk(adjustedScore, thresholds),
    bufferAreaKm2: Number((Math.PI * bufferKm * bufferKm).toFixed(2)),
    radiusBufferTier,
    nearestParkName: concentric.nearestParkName,
    nearestParkDistanceKm: concentric.nearestParkDistanceKm,
    nearestParkBufferRisk: proximityRisk,
    concentricBands: concentric.bands,
  };
}
