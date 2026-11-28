import JSZip from 'jszip';
import type {
  BufferRiskTier,
  ClimateObservation,
  ComputedDistrictRisk,
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  GeoGeometry,
  ProtectedAreaFeature,
  ProtectedFeatureCategory,
  RiskLevel,
  RiskThresholds,
  RiskWeights,
  Waypoint,
} from '../types/grmas.ts';
import {
  arc1960GeoToWgs84,
  arc1960UtmToWgs84,
  classifyBufferDistanceRisk,
  computePolygonCentroid,
  detectAndConvertXYToTanzaniaWgs84,
  findDistrictForPoint,
  formatCoordinateAsDms,
  isInsideTanzaniaBounds,
  minDistanceToPolygonKm,
  parseSingleCoordinateValue,
  parseUniversalCoordinatePair,
  utmToWgs84,
  wgs84ToUtm,
} from './spatialMath.ts';
import {
  classifyRisk,
  computeDistrictRisk,
  DEFAULT_RISK_THRESHOLDS,
  DEFAULT_RISK_WEIGHTS,
} from './riskEngine.ts';

export interface ImportReconciliation {
  fedRows: number;
  validAssessed: number;
  unresolvedRows: number;
  deduplicatedRows: number;
  matchesFedCount: boolean;
}

export interface ImportAnalysisSummary {
  detectionMethod: string;
  centroid: [number, number] | null;
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null;
  regionsDetected: string[];
  districtsDetected: string[];
  bufferCounts: { high0to5km: number; medium5to10km: number; lowOver10km: number };
  riskCounts: { critical: number; high: number; moderate: number; low: number };
  meanRiskScore: number;
  meanProtectedDistanceKm: number | null;
  nearestProtectedFeature: { name: string; category: string; distanceKm: number } | null;
  reconciliation?: ImportReconciliation;
  byProtectedCategory?: Partial<
    Record<
      ProtectedFeatureCategory,
      { high0to5km: number; medium5to10km: number; lowOver10km: number; nearestDistanceKm: number | null }
    >
  >;
}

export const GRMAS_ANALYSIS_COLUMNS = [
  'GRMAS_Geo_Status',
  'GRMAS_Source_Coord_Format',
  'GRMAS_Lat_Resolved',
  'GRMAS_Lon_Resolved',
  'GRMAS_Lat_DMS',
  'GRMAS_Lon_DMS',
  'GRMAS_Coordinates_DMS',
  'GRMAS_Ward_Or_Site',
  'GRMAS_District',
  'GRMAS_Region',
  'GRMAS_UTM',
  'GRMAS_Nearest_Protected',
  'GRMAS_Protected_Dist_km',
  'GRMAS_Buffer_Risk_Band',
  'GRMAS_Base_District_Risk',
  'GRMAS_Buffer_Modifier',
  'GRMAS_Composite_Risk_Score',
  'GRMAS_Risk_Classification',
] as const;

export interface ImportPreviewResult {
  format: DatasetRecord['format'];
  suggestedName: string;
  headers: string[];
  originalHeaders: string[];
  rawRowCount: number;
  validFeatures: DatasetFeature[];
  invalidRows: Array<{ rowNumber: number; reason: string; raw: string }>;
  duplicateCount: number;
  outsideTanzaniaCount: number;
  warnings: string[];
  previewRows: Array<Record<string, string | number | boolean | null>>;
  allPreservedRows: Array<Record<string, string | number | boolean | null>>;
  analysis?: ImportAnalysisSummary;
  detectedCrs?: string;
  crsConverted?: boolean;
}

function detectDelimiter(headerLine: string): string {
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestCount = -1;
  for (const delim of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < headerLine.length; i++) {
      const ch = headerLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === delim && !inQuotes) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

function parseCsvLine(line: string, delimiter = ','): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function detectLocationColumns(headers: string[]): {
  latCol: string | null;
  lonCol: string | null;
  combinedCol: string | null;
  eastingCol: string | null;
  northingCol: string | null;
  utmZoneCol: string | null;
  wardCol: string | null;
  districtCol: string | null;
  regionCol: string | null;
} {
  const lower = headers.map((h) => h.trim().toLowerCase());
  const findExactOrPartial = (candidates: string[]): string | null => {
    for (const c of candidates) {
      const exactIdx = lower.findIndex((h) => h === c);
      if (exactIdx !== -1) return headers[exactIdx];
    }
    for (const c of candidates) {
      const partIdx = lower.findIndex((h) => h.includes(c));
      if (partIdx !== -1) return headers[partIdx];
    }
    return null;
  };

  return {
    latCol: findExactOrPartial(['latitude', 'lat_dd', 'gps_lat', 'lat', 'y_coord', 'y', 'southing']),
    lonCol: findExactOrPartial(['longitude', 'lon_dd', 'lng', 'long', 'gps_lon', 'lon', 'x_coord', 'x']),
    combinedCol: findExactOrPartial(['coordinates', 'coords', 'latlon', 'lat_lon', 'gps_coord', 'gps']),
    eastingCol: findExactOrPartial(['easting', 'utm_e', 'utm_x', 'utmx']),
    northingCol: findExactOrPartial(['northing', 'utm_n', 'utm_y', 'utmy']),
    utmZoneCol: findExactOrPartial(['utm_zone', 'zone']),
    wardCol: findExactOrPartial(['ward', 'kata', 'shehia', 'village', 'kijiji', 'amcos', 'sub_ward', 'subward']),
    districtCol: findExactOrPartial(['district', 'wilaya', 'halmashauri']),
    regionCol: findExactOrPartial(['region', 'mkoa', 'province']),
  };
}

export function runAutomatedImportAnalysis(
  features: DatasetFeature[],
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>,
  detectionMethod = 'WGS84 Coordinate Geometry'
): ImportAnalysisSummary {
  const regionsSet = new Set<string>();
  const districtsSet = new Set<string>();
  let sumLat = 0;
  let sumLon = 0;
  let ptCount = 0;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  const bufferCounts = { high0to5km: 0, medium5to10km: 0, lowOver10km: 0 };
  const riskCounts = { critical: 0, high: 0, moderate: 0, low: 0 };
  let scoreSum = 0;
  let scoredCount = 0;
  let distSum = 0;
  let distCount = 0;
  let globalNearest: { name: string; category: string; distanceKm: number } | null = null;

  const computedDistrictMap = new Map<string, ComputedDistrictRisk>();
  districts.forEach((d) => {
    computedDistrictMap.set(
      d.properties.id,
      computeDistrictRisk(d, weights, thresholds, climateCache)
    );
  });

  // Group protected areas by category for layer-of-interest risk clipping & reconciliation
  const protectedByCat = new Map<ProtectedFeatureCategory, ProtectedAreaFeature[]>();
  const byProtectedCategory: NonNullable<ImportAnalysisSummary['byProtectedCategory']> = {};
  protectedAreas.forEach((pa) => {
    const cat = pa.properties.featureCategory;
    const list = protectedByCat.get(cat) ?? [];
    list.push(pa);
    protectedByCat.set(cat, list);
    if (!byProtectedCategory[cat]) {
      byProtectedCategory[cat] = {
        high0to5km: 0,
        medium5to10km: 0,
        lowOver10km: 0,
        nearestDistanceKm: null,
      };
    }
  });

  features.forEach((feat) => {
    let lat: number | null = null;
    let lon: number | null = null;
    if (feat.geometry.type === 'Point') {
      lon = feat.geometry.coordinates[0];
      lat = feat.geometry.coordinates[1];
    } else if (feat.geometry.type === 'Polygon') {
      const c = computePolygonCentroid(feat.geometry);
      lat = c[0];
      lon = c[1];
    } else if (feat.geometry.type === 'LineString' && feat.geometry.coordinates.length > 0) {
      const mid = feat.geometry.coordinates[Math.floor(feat.geometry.coordinates.length / 2)];
      lon = mid[0];
      lat = mid[1];
    }

    if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return;

    sumLat += lat;
    sumLon += lon;
    ptCount++;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;

    const joined = findDistrictForPoint(lat, lon, districts);
    const districtName = joined.district?.properties.district ?? 'Outside Mapped District';
    const regionName = joined.district?.properties.region ?? 'Unassigned';
    if (joined.district) {
      districtsSet.add(districtName);
      regionsSet.add(regionName);
    }

    const utm = wgs84ToUtm(lat, lon);
    const dms = formatCoordinateAsDms(lat, lon);
    feat.properties._grmasDistrict = districtName;
    feat.properties._grmasRegion = regionName;
    feat.properties._grmasUtm = `${utm.epsg} E${Math.round(utm.easting)} N${Math.round(utm.northing)}`;
    feat.properties._grmasLatDms = dms.latDms;
    feat.properties._grmasLonDms = dms.lonDms;
    feat.properties._grmasDmsPair = dms.dmsPair;
    if (!feat.properties._grmasWard) {
      const wCandidate =
        feat.properties.ward ??
        feat.properties.Ward ??
        feat.properties.WARD ??
        feat.properties.kata ??
        feat.properties.shehia ??
        feat.properties.village ??
        feat.properties.site_name ??
        null;
      if (wCandidate != null && String(wCandidate).trim()) {
        feat.properties._grmasWard = String(wCandidate).trim();
      }
    }

    // Nearest protected feature & 3-tier buffer proximity risk across selected layers
    let nearestPa: ProtectedAreaFeature | null = null;
    let minPaDist = Infinity;
    for (const pa of protectedAreas) {
      const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
      if (d < minPaDist) {
        minPaDist = d;
        nearestPa = pa;
      }
    }

    // Also evaluate per-layer-of-interest buffer counts cleanly
    protectedByCat.forEach((catAreas, cat) => {
      let minCatDist = Infinity;
      for (const pa of catAreas) {
        const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
        if (d < minCatDist) minCatDist = d;
      }
      const stat = byProtectedCategory[cat]!;
      const roundedCatDist = Number.isFinite(minCatDist) ? Number(minCatDist.toFixed(2)) : null;
      if (roundedCatDist !== null) {
        if (stat.nearestDistanceKm === null || roundedCatDist < stat.nearestDistanceKm) {
          stat.nearestDistanceKm = roundedCatDist;
        }
        const catTier = classifyBufferDistanceRisk(roundedCatDist).tier;
        if (catTier === 'High Risk') stat.high0to5km++;
        else if (catTier === 'Medium Risk') stat.medium5to10km++;
        else stat.lowOver10km++;
      } else {
        stat.lowOver10km++;
      }
    });

    let modifier = 0;
    if (nearestPa && Number.isFinite(minPaDist)) {
      const roundedDist = Number(minPaDist.toFixed(2));
      const bufTier = classifyBufferDistanceRisk(roundedDist);
      modifier = bufTier.riskModifier;
      feat.properties._grmasNearestProtected = `${nearestPa.properties.name} (${nearestPa.properties.featureCategory})`;
      feat.properties._grmasProtectedDistKm = roundedDist;
      feat.properties._grmasBufferBand = `${bufTier.rangeLabel} · ${bufTier.tier}`;

      if (bufTier.tier === 'High Risk') bufferCounts.high0to5km++;
      else if (bufTier.tier === 'Medium Risk') bufferCounts.medium5to10km++;
      else bufferCounts.lowOver10km++;

      distSum += roundedDist;
      distCount++;

      if (!globalNearest || roundedDist < globalNearest.distanceKm) {
        globalNearest = {
          name: nearestPa.properties.name,
          category: nearestPa.properties.featureCategory,
          distanceKm: roundedDist,
        };
      }
    } else {
      bufferCounts.lowOver10km++;
      feat.properties._grmasNearestProtected =
        protectedAreas.length === 0 ? 'No Protected Layer Selected' : 'None in range';
      feat.properties._grmasProtectedDistKm = null;
      feat.properties._grmasBufferBand = '>10 km · Low Risk';
    }

    const comp = joined.district ? computedDistrictMap.get(joined.district.properties.id) : null;
    const baseScore = comp ? comp.compositeScore : 50;
    const siteScore = Number(Math.min(100, baseScore + modifier).toFixed(1));
    const level: RiskLevel = classifyRisk(siteScore, thresholds);
    feat.properties._grmasBaseRiskScore = Number(baseScore.toFixed(1));
    feat.properties._grmasBufferModifier = modifier;
    feat.properties._grmasRiskScore = siteScore;
    feat.properties._grmasRiskLevel = level;

    scoreSum += siteScore;
    scoredCount++;
    if (level === 'Critical') riskCounts.critical++;
    else if (level === 'High') riskCounts.high++;
    else if (level === 'Moderate') riskCounts.moderate++;
    else riskCounts.low++;
  });

  const validAssessed =
    riskCounts.critical + riskCounts.high + riskCounts.moderate + riskCounts.low;

  return {
    detectionMethod,
    centroid:
      ptCount > 0
        ? [Number((sumLat / ptCount).toFixed(5)), Number((sumLon / ptCount).toFixed(5))]
        : null,
    bounds:
      ptCount > 0
        ? {
            minLat: Number(minLat.toFixed(5)),
            maxLat: Number(maxLat.toFixed(5)),
            minLon: Number(minLon.toFixed(5)),
            maxLon: Number(maxLon.toFixed(5)),
          }
        : null,
    regionsDetected: [...regionsSet],
    districtsDetected: [...districtsSet],
    bufferCounts,
    riskCounts,
    meanRiskScore: scoredCount > 0 ? Number((scoreSum / scoredCount).toFixed(1)) : 0,
    meanProtectedDistanceKm: distCount > 0 ? Number((distSum / distCount).toFixed(2)) : null,
    nearestProtectedFeature: globalNearest,
    reconciliation: {
      fedRows: features.length,
      validAssessed,
      unresolvedRows: Math.max(0, features.length - validAssessed),
      deduplicatedRows: 0,
      matchesFedCount: validAssessed === features.length,
    },
    byProtectedCategory,
  };
}

export function processTabularRows(
  rows: Array<Record<string, string | number | boolean | null>>,
  headers: string[],
  format: 'CSV' | 'Excel',
  suggestedName: string,
  districts: DistrictFeature[],
  removeDuplicates = false,
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): ImportPreviewResult {
  const cols = detectLocationColumns(headers);
  const warnings: string[] = [];
  const invalidRows: ImportPreviewResult['invalidRows'] = [];
  const validFeatures: DatasetFeature[] = [];
  const seenCoords = new Set<string>();
  let duplicateCount = 0;
  let deduplicatedCount = 0;
  let outsideTanzaniaCount = 0;
  const methodsUsed = new Set<string>();

  const hasAnyLocSource =
    (cols.latCol && cols.lonCol) ||
    cols.combinedCol ||
    (cols.eastingCol && cols.northingCol) ||
    cols.districtCol ||
    cols.regionCol;

  if (!hasAnyLocSource) {
    warnings.push(
      'Could not auto-detect coordinates (lat/lon, UTM easting/northing, or Tanzania district/region name columns).'
    );
  }

  const rowTrackers: Array<{
    originalProps: Record<string, string | number | boolean | null>;
    geoStatus: string;
    sourceCoordFormat: string;
    lat: number | null;
    lon: number | null;
    coordKey: string | null;
    featureRef: DatasetFeature | null;
  }> = [];

  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const originalProps: Record<string, string | number | boolean | null> = {};
    for (const h of headers) {
      const val = row[h];
      originalProps[h] = typeof val === 'string' ? val.trim() : val ?? null;
    }

    let lat: number | null = null;
    let lon: number | null = null;
    let rowMethod = '';
    let sourceFormat = 'Decimal Degrees (DD)';

    // 1. Try explicit lat/lon columns (supporting DD, Hemisphere DD, DDM, DMS, and swapped Tanzania Lon/Lat)
    if (cols.latCol && cols.lonCol) {
      const pLat = parseSingleCoordinateValue(row[cols.latCol]);
      const pLon = parseSingleCoordinateValue(row[cols.lonCol]);
      if (pLat && pLon) {
        // Detect accidental column swap inside Tanzania bounds (e.g. lon in latCol and lat in lonCol)
        if (pLat.value >= 29.0 && pLat.value <= 41.0 && pLon.value >= -12.0 && pLon.value <= -0.8) {
          lat = pLon.value;
          lon = pLat.value;
          sourceFormat = `${pLat.format} (Auto-Swapped Lon/Lat)`;
        } else {
          lat = pLat.value;
          lon = pLon.value;
          sourceFormat = pLat.format === pLon.format ? pLat.format : `${pLat.format} / ${pLon.format}`;
        }
        rowMethod = `${sourceFormat} (${cols.latCol} / ${cols.lonCol})`;
      } else if (row[cols.latCol] != null && String(row[cols.latCol]).trim() !== '') {
        // Sometimes someone puts both coordinates inside one cell
        const combinedSingle = parseUniversalCoordinatePair(String(row[cols.latCol]));
        if (combinedSingle) {
          lat = combinedSingle.lat;
          lon = combinedSingle.lon;
          sourceFormat = combinedSingle.format;
          rowMethod = `${combinedSingle.format} (${cols.latCol})`;
        }
      }
    }

    // 2. Try combined coordinate string column ("-4.9878,32.60973", DDM, DMS, UTM)
    if ((lat === null || lon === null) && cols.combinedCol) {
      const rawComb = String(row[cols.combinedCol] ?? '').trim();
      const parsed = parseUniversalCoordinatePair(rawComb);
      if (parsed) {
        lat = parsed.lat;
        lon = parsed.lon;
        sourceFormat = parsed.format;
        rowMethod = `${parsed.format} (${cols.combinedCol})`;
      }
    }

    // 3. Try UTM Easting / Northing columns (Tanzania Zones 35S/36S/37S)
    if ((lat === null || lon === null) && cols.eastingCol && cols.northingCol) {
      const east = Number(String(row[cols.eastingCol] ?? '').trim());
      const north = Number(String(row[cols.northingCol] ?? '').trim());
      if (Number.isFinite(east) && Number.isFinite(north) && east > 100000 && north > 1000000) {
        const zoneRaw = cols.utmZoneCol ? String(row[cols.utmZoneCol] ?? '') : '';
        const zoneNum = Number(zoneRaw.replace(/[^\d]/g, '')) || 36;
        const hemi: 'N' | 'S' = zoneRaw.toUpperCase().includes('N') ? 'N' : 'S';
        [lat, lon] = utmToWgs84(east, north, zoneNum, hemi);
        sourceFormat = `UTM Zone ${zoneNum}${hemi}`;
        rowMethod = `UTM Zone ${zoneNum}${hemi} (${cols.eastingCol} / ${cols.northingCol})`;
      }
    }

    // 4. Try Tanzania District / Region administrative name matching fallback
    if ((lat === null || lon === null) && (cols.districtCol || cols.regionCol)) {
      const distQuery = cols.districtCol ? String(row[cols.districtCol] ?? '').trim().toLowerCase() : '';
      const regQuery = cols.regionCol ? String(row[cols.regionCol] ?? '').trim().toLowerCase() : '';
      const matchedDistrict = districts.find(
        (d) =>
          (distQuery && d.properties.district.toLowerCase().includes(distQuery)) ||
          (regQuery && d.properties.region.toLowerCase().includes(regQuery))
      );
      if (matchedDistrict) {
        const [cLat, cLon] = computePolygonCentroid(matchedDistrict.geometry);
        lat = Number(cLat.toFixed(5));
        lon = Number(cLon.toFixed(5));
        sourceFormat = 'Admin Name Centroid';
        rowMethod = 'Tanzania District/Region Centroid Match';
      }
    }

    if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      invalidRows.push({
        rowNumber,
        reason: 'Could not resolve valid coordinates or matching Tanzania district',
        raw: JSON.stringify(row).slice(0, 120),
      });
      rowTrackers.push({
        originalProps,
        geoStatus: 'Unresolved Coordinates',
        sourceCoordFormat: 'Unresolved',
        lat: null,
        lon: null,
        coordKey: null,
        featureRef: null,
      });
      return;
    }

    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      invalidRows.push({
        rowNumber,
        reason: `Out-of-range WGS84 coordinate (${lat}, ${lon})`,
        raw: `${lat}, ${lon}`,
      });
      rowTrackers.push({
        originalProps,
        geoStatus: 'Out-of-Range Coordinates',
        sourceCoordFormat: sourceFormat,
        lat,
        lon,
        coordKey: null,
        featureRef: null,
      });
      return;
    }

    methodsUsed.add(rowMethod);

    const coordKey = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    const isDuplicate = seenCoords.has(coordKey);
    if (isDuplicate) {
      duplicateCount++;
      if (removeDuplicates) {
        deduplicatedCount++;
        rowTrackers.push({
          originalProps,
          geoStatus: 'Duplicate (Deduplicated)',
          sourceCoordFormat: sourceFormat,
          lat,
          lon,
          coordKey,
          featureRef: null,
        });
        return;
      }
    }
    seenCoords.add(coordKey);

    if (!isInsideTanzaniaBounds(lat, lon)) {
      outsideTanzaniaCount++;
    }

    const cleanedProps: Record<string, string | number | boolean | null> = { ...originalProps };
    cleanedProps._grmasCoordSource = rowMethod;
    cleanedProps._grmasSourceCoordFormat = sourceFormat;
    if (cols.wardCol && originalProps[cols.wardCol] != null && String(originalProps[cols.wardCol]).trim()) {
      cleanedProps._grmasWard = String(originalProps[cols.wardCol]).trim();
    }

    const feat: DatasetFeature = {
      type: 'Feature',
      properties: cleanedProps,
      geometry: {
        type: 'Point',
        coordinates: [lon, lat],
      },
    };
    validFeatures.push(feat);
    rowTrackers.push({
      originalProps,
      geoStatus: isDuplicate ? 'Valid (Shared Coord)' : 'Valid',
      sourceCoordFormat: sourceFormat,
      lat,
      lon,
      coordKey,
      featureRef: feat,
    });
  });

  const detectionMethod =
    methodsUsed.size > 0 ? [...methodsUsed].join(' + ') : 'No valid location columns detected';

  const analysis = runAutomatedImportAnalysis(
    validFeatures,
    districts,
    protectedAreas,
    weights,
    thresholds,
    climateCache,
    detectionMethod
  );
  const validAssessed =
    analysis.riskCounts.critical +
    analysis.riskCounts.high +
    analysis.riskCounts.moderate +
    analysis.riskCounts.low;
  analysis.reconciliation = {
    fedRows: rows.length,
    validAssessed,
    unresolvedRows: invalidRows.length,
    deduplicatedRows: deduplicatedCount,
    matchesFedCount: validAssessed === rows.length && invalidRows.length === 0 && deduplicatedCount === 0,
  };

  // Build coord lookup so even deduplicated rows retain exact matched spatial attributes
  const featByCoord = new Map<string, DatasetFeature>();
  validFeatures.forEach((f) => {
    if (f.geometry.type === 'Point') {
      const k = `${f.geometry.coordinates[1].toFixed(5)},${f.geometry.coordinates[0].toFixed(5)}`;
      if (!featByCoord.has(k)) featByCoord.set(k, f);
    }
  });

  // Build preserved table retaining 100% of original columns & rows + appended G-RMAS columns
  const allPreservedRows: Array<Record<string, string | number | boolean | null>> = rowTrackers.map(
    (tr) => {
      const refFeat = tr.featureRef ?? (tr.coordKey ? featByCoord.get(tr.coordKey) ?? null : null);
      const p = refFeat?.properties ?? {};
      const validLatLon =
        tr.lat != null && tr.lon != null && tr.lat >= -90 && tr.lat <= 90 && tr.lon >= -180 && tr.lon <= 180;
      const dmsObj = validLatLon ? formatCoordinateAsDms(tr.lat!, tr.lon!) : null;
      return {
        ...tr.originalProps,
        GRMAS_Geo_Status: tr.geoStatus,
        GRMAS_Source_Coord_Format: tr.sourceCoordFormat,
        GRMAS_Lat_Resolved: validLatLon ? Number(tr.lat!.toFixed(6)) : null,
        GRMAS_Lon_Resolved: validLatLon ? Number(tr.lon!.toFixed(6)) : null,
        GRMAS_Lat_DMS: dmsObj ? dmsObj.latDms : null,
        GRMAS_Lon_DMS: dmsObj ? dmsObj.lonDms : null,
        GRMAS_Coordinates_DMS: dmsObj ? dmsObj.dmsPair : null,
        GRMAS_Ward_Or_Site: p._grmasWard ?? null,
        GRMAS_District: p._grmasDistrict ?? 'Unresolved',
        GRMAS_Region: p._grmasRegion ?? 'Unresolved',
        GRMAS_UTM: p._grmasUtm ?? '',
        GRMAS_Nearest_Protected: p._grmasNearestProtected ?? 'Unresolved',
        GRMAS_Protected_Dist_km:
          typeof p._grmasProtectedDistKm === 'number' ? p._grmasProtectedDistKm : null,
        GRMAS_Buffer_Risk_Band: p._grmasBufferBand ?? 'Unresolved',
        GRMAS_Base_District_Risk:
          typeof p._grmasBaseRiskScore === 'number' ? p._grmasBaseRiskScore : null,
        GRMAS_Buffer_Modifier:
          typeof p._grmasBufferModifier === 'number' ? p._grmasBufferModifier : 0,
        GRMAS_Composite_Risk_Score:
          typeof p._grmasRiskScore === 'number' ? p._grmasRiskScore : null,
        GRMAS_Risk_Classification: p._grmasRiskLevel ?? 'Unresolved',
      };
    }
  );

  if (outsideTanzaniaCount > 0) {
    warnings.push(
      `${outsideTanzaniaCount} feature(s) fall outside Tanzania bounding coordinates (lat -11.76..-0.95, lon 29.32..40.48).`
    );
  }
  if (duplicateCount > 0) {
    warnings.push(
      removeDuplicates
        ? `${duplicateCount} duplicate coordinate row(s) detected and deduplicated (${validFeatures.length} unique features assessed vs ${rows.length} fed rows).`
        : `${duplicateCount} shared-coordinate grower/site row(s) kept intact so all ${rows.length} fed records reconcile 1:1 in risk totals.`
    );
  }

  return {
    format,
    suggestedName,
    headers,
    originalHeaders: [...headers],
    rawRowCount: rows.length,
    validFeatures,
    invalidRows,
    duplicateCount,
    outsideTanzaniaCount,
    warnings,
    previewRows: allPreservedRows.slice(0, 25),
    allPreservedRows,
    analysis,
  };
}

export function parseCsvText(
  csvText: string,
  fileName: string,
  districts: DistrictFeature[],
  removeDuplicates = false,
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): ImportPreviewResult {
  const cleanedText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanedText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    return {
      format: 'CSV',
      suggestedName: fileName.replace(/\.[^.]+$/, ''),
      headers: [],
      originalHeaders: [],
      rawRowCount: 0,
      validFeatures: [],
      invalidRows: [{ rowNumber: 1, reason: 'CSV file must include a header row and at least one data row', raw: '' }],
      duplicateCount: 0,
      outsideTanzaniaCount: 0,
      warnings: ['Empty or header-only CSV file.'],
      previewRows: [],
      allPreservedRows: [],
    };
  }

  const delimiter = detectDelimiter(lines[0]);
  const headers = parseCsvLine(lines[0], delimiter).map((h, i) => h || `col_${i + 1}`);
  const rows: Array<Record<string, string | number | boolean | null>> = [];

  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i], delimiter);
    const row: Record<string, string | number | boolean | null> = {};
    headers.forEach((h, idx) => {
      const v = vals[idx] ?? '';
      const num = Number(v);
      row[h] = v !== '' && !Number.isNaN(num) ? num : v;
    });
    rows.push(row);
  }

  return processTabularRows(
    rows,
    headers,
    'CSV',
    fileName.replace(/\.[^.]+$/, ''),
    districts,
    removeDuplicates,
    protectedAreas,
    weights,
    thresholds,
    climateCache
  );
}

function colLettersToIndex(colRef: string): number {
  let idx = 0;
  for (let i = 0; i < colRef.length; i++) {
    idx = idx * 26 + (colRef.charCodeAt(i) - 64);
  }
  return idx - 1;
}

export async function parseXlsxFile(
  buffer: ArrayBuffer,
  fileName: string,
  districts: DistrictFeature[],
  removeDuplicates = false,
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): Promise<ImportPreviewResult> {
  const zip = await JSZip.loadAsync(buffer);
  const sharedStringsXml = await zip.file('xl/sharedStrings.xml')?.async('string');
  const sharedStrings: string[] = [];

  if (sharedStringsXml) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(sharedStringsXml, 'application/xml');
    const siNodes = doc.getElementsByTagName('si');
    for (let i = 0; i < siNodes.length; i++) {
      const tNodes = siNodes[i].getElementsByTagName('t');
      let text = '';
      for (let j = 0; j < tNodes.length; j++) {
        text += tNodes[j].textContent ?? '';
      }
      sharedStrings.push(text);
    }
  }

  const sheetFiles = Object.keys(zip.files)
    .filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(f))
    .sort();
  if (sheetFiles.length === 0) {
    throw new Error('No worksheet XML found inside Excel (.xlsx) archive.');
  }

  const sheetXml = await zip.file(sheetFiles[0])!.async('string');
  const parser = new DOMParser();
  const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
  const rowNodes = sheetDoc.getElementsByTagName('row');

  const matrix: Array<Array<string | number | null>> = [];
  for (let r = 0; r < rowNodes.length; r++) {
    const cells = rowNodes[r].getElementsByTagName('c');
    const rowArr: Array<string | number | null> = [];
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c];
      const ref = cell.getAttribute('r') ?? '';
      const colMatch = ref.match(/^([A-Z]+)/);
      const colIdx = colMatch ? colLettersToIndex(colMatch[1]) : c;
      const type = cell.getAttribute('t');
      const vNode = cell.getElementsByTagName('v')[0];
      const isNode = cell.getElementsByTagName('is')[0];

      let val: string | number | null = null;
      if (type === 's' && vNode) {
        val = sharedStrings[Number(vNode.textContent ?? 0)] ?? '';
      } else if (type === 'inlineStr' && isNode) {
        val = isNode.textContent ?? '';
      } else if (vNode && vNode.textContent != null) {
        const num = Number(vNode.textContent);
        val = Number.isNaN(num) ? vNode.textContent : num;
      }
      rowArr[colIdx] = val;
    }
    if (rowArr.some((v) => v !== null && v !== undefined && v !== '')) {
      matrix.push(rowArr);
    }
  }

  if (matrix.length < 2) {
    throw new Error('Excel sheet must contain a header row and at least one data row.');
  }

  const headers = matrix[0].map((h, i) => String(h ?? `col_${i + 1}`).trim());
  const rows: Array<Record<string, string | number | boolean | null>> = [];
  for (let i = 1; i < matrix.length; i++) {
    const row: Record<string, string | number | boolean | null> = {};
    headers.forEach((h, idx) => {
      row[h] = matrix[i][idx] ?? null;
    });
    rows.push(row);
  }

  return processTabularRows(
    rows,
    headers,
    'Excel',
    fileName.replace(/\.[^.]+$/, ''),
    districts,
    removeDuplicates,
    protectedAreas,
    weights,
    thresholds,
    climateCache
  );
}

export function parseGeoJsonText(
  jsonText: string,
  fileName: string,
  districts: DistrictFeature[],
  removeDuplicates = false,
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): ImportPreviewResult {
  const parsed = JSON.parse(jsonText);
  const rawFeatures = Array.isArray(parsed?.features)
    ? parsed.features
    : parsed?.type === 'Feature'
      ? [parsed]
      : parsed?.type === 'FeatureCollection'
        ? []
        : [];
  const geoJsonCrsHint = String(parsed?.crs?.properties?.name ?? parsed?.crs?.name ?? '');

  const invalidRows: ImportPreviewResult['invalidRows'] = [];
  const validFeatures: DatasetFeature[] = [];
  const seen = new Set<string>();
  const headersSet = new Set<string>();
  let duplicateCount = 0;
  let outsideTanzaniaCount = 0;
  let detectedCrs = 'EPSG:4326 (WGS 84 Geographic)';
  let crsConverted = false;

  const convertPair = (x: number, y: number): [number, number] => {
    const conv = detectAndConvertXYToTanzaniaWgs84(x, y, geoJsonCrsHint);
    if (conv.wasConverted) {
      crsConverted = true;
      detectedCrs = conv.sourceCrsDetected;
    }
    return [conv.lon, conv.lat];
  };

  rawFeatures.forEach((feat: unknown, idx: number) => {
    const f = feat as { geometry?: { type?: string; coordinates?: unknown }; properties?: Record<string, unknown> };
    const geomType = f?.geometry?.type;
    const coords = f?.geometry?.coordinates;
    const supported =
      geomType === 'Point' ||
      geomType === 'MultiPoint' ||
      geomType === 'LineString' ||
      geomType === 'MultiLineString' ||
      geomType === 'Polygon' ||
      geomType === 'MultiPolygon';
    if (!f || !f.geometry || !supported || !Array.isArray(coords)) {
      invalidRows.push({
        rowNumber: idx + 1,
        reason: `Unsupported or missing geometry (${String(geomType ?? 'none')})`,
        raw: JSON.stringify(f).slice(0, 120),
      });
      return;
    }

    const sig = JSON.stringify(coords);
    if (seen.has(sig)) {
      duplicateCount++;
      if (removeDuplicates) return;
    }
    seen.add(sig);

    const props: Record<string, string | number | boolean | null> = {};
    if (f.properties && typeof f.properties === 'object') {
      for (const [k, v] of Object.entries(f.properties)) {
        headersSet.add(k);
        props[k] =
          typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
            ? v
            : v == null
              ? null
              : JSON.stringify(v);
      }
    }

    if (geomType === 'Point' && coords.length >= 2) {
      const rawX = Number(coords[0]);
      const rawY = Number(coords[1]);
      if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
        invalidRows.push({ rowNumber: idx + 1, reason: 'Invalid Point coordinates', raw: sig });
        return;
      }
      const [lon, lat] = convertPair(rawX, rawY);
      if (!isInsideTanzaniaBounds(lat, lon)) outsideTanzaniaCount++;
      props._grmasSourceCoordFormat = detectedCrs;
      validFeatures.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'Point', coordinates: [lon, lat] },
      });
    } else if (geomType === 'MultiPoint') {
      (coords as number[][]).forEach((pt) => {
        if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1]))) {
          const [lon, lat] = convertPair(Number(pt[0]), Number(pt[1]));
          if (!isInsideTanzaniaBounds(lat, lon)) outsideTanzaniaCount++;
          validFeatures.push({
            type: 'Feature',
            properties: { ...props, _grmasSourceCoordFormat: detectedCrs },
            geometry: { type: 'Point', coordinates: [lon, lat] },
          });
        }
      });
    } else if (geomType === 'LineString') {
      const lineCoords = (coords as number[][])
        .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
        .map((pt) => convertPair(Number(pt[0]), Number(pt[1])));
      if (lineCoords.length >= 2) {
        if (!isInsideTanzaniaBounds(lineCoords[0][1], lineCoords[0][0])) outsideTanzaniaCount++;
        validFeatures.push({
          type: 'Feature',
          properties: { ...props, _grmasSourceCoordFormat: detectedCrs },
          geometry: { type: 'LineString', coordinates: lineCoords },
        });
      }
    } else if (geomType === 'MultiLineString') {
      (coords as number[][][]).forEach((line) => {
        const lineCoords = (line || [])
          .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
          .map((pt) => convertPair(Number(pt[0]), Number(pt[1])));
        if (lineCoords.length >= 2) {
          validFeatures.push({
            type: 'Feature',
            properties: { ...props, _grmasSourceCoordFormat: detectedCrs },
            geometry: { type: 'LineString', coordinates: lineCoords },
          });
        }
      });
    } else if (geomType === 'Polygon') {
      const rings = (coords as number[][][])
        .map((ring) =>
          (ring || [])
            .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
            .map((pt) => convertPair(Number(pt[0]), Number(pt[1])))
        )
        .filter((ring) => ring.length >= 3);
      if (rings.length > 0) {
        const geom: GeoGeometry = { type: 'Polygon', coordinates: rings };
        const c = computePolygonCentroid(geom);
        if (!isInsideTanzaniaBounds(c[0], c[1])) outsideTanzaniaCount++;
        validFeatures.push({
          type: 'Feature',
          properties: { ...props, _grmasSourceCoordFormat: detectedCrs },
          geometry: geom,
        });
      }
    } else if (geomType === 'MultiPolygon') {
      (coords as number[][][][]).forEach((polyRings) => {
        const rings = (polyRings || [])
          .map((ring) =>
            (ring || [])
              .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
              .map((pt) => convertPair(Number(pt[0]), Number(pt[1])))
          )
          .filter((ring) => ring.length >= 3);
        if (rings.length > 0) {
          const geom: GeoGeometry = { type: 'Polygon', coordinates: rings };
          const c = computePolygonCentroid(geom);
          if (!isInsideTanzaniaBounds(c[0], c[1])) outsideTanzaniaCount++;
          validFeatures.push({
            type: 'Feature',
            properties: { ...props, _grmasSourceCoordFormat: detectedCrs },
            geometry: geom,
          });
        }
      });
    }
  });

  const analysis = runAutomatedImportAnalysis(
    validFeatures,
    districts,
    protectedAreas,
    weights,
    thresholds,
    climateCache,
    crsConverted ? `GeoJSON (${detectedCrs})` : 'GeoJSON Feature Geometry'
  );

  const warnings: string[] = [];
  if (crsConverted) {
    warnings.push(`Auto-converted source coordinates (${detectedCrs}) to Tanzania WGS84 / UTM Zones 35S–37S.`);
  }
  if (outsideTanzaniaCount > 0) {
    warnings.push(`${outsideTanzaniaCount} point(s) lie outside Tanzania bounding box.`);
  }
  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} duplicate geometry feature(s) detected.`);
  }

  const origHeaders = [...headersSet];
  const geoPreservedRows = buildPreservedRowsFromFeatures(validFeatures, origHeaders);

  return {
    format: 'GeoJSON',
    suggestedName: fileName.replace(/\.[^.]+$/, ''),
    headers: origHeaders,
    originalHeaders: origHeaders,
    rawRowCount: rawFeatures.length,
    validFeatures,
    invalidRows,
    duplicateCount,
    outsideTanzaniaCount,
    warnings,
    previewRows: geoPreservedRows.slice(0, 25),
    allPreservedRows: geoPreservedRows,
    analysis,
    detectedCrs,
    crsConverted,
  };
}

function parseDbfRecords(buffer: ArrayBuffer): Array<Record<string, string | number | null>> {
  const view = new DataView(buffer);
  if (buffer.byteLength < 32) return [];
  const recordCount = view.getUint32(4, true);
  const headerLength = view.getUint16(8, true);
  const recordLength = view.getUint16(10, true);

  const fields: Array<{ name: string; type: string; length: number }> = [];
  let offset = 32;
  const decoder = new TextDecoder('utf-8');

  while (offset + 32 <= headerLength) {
    if (view.getUint8(offset) === 0x0d) break;
    const nameBytes = new Uint8Array(buffer, offset, 11);
    const name = decoder.decode(nameBytes).replace(/\0.*$/g, '').trim();
    const type = String.fromCharCode(view.getUint8(offset + 11));
    const length = view.getUint8(offset + 16);
    fields.push({ name, type, length });
    offset += 32;
  }

  const records: Array<Record<string, string | number | null>> = [];
  let recOffset = headerLength;
  for (let r = 0; r < recordCount && recOffset + recordLength <= buffer.byteLength; r++) {
    const deletedFlag = view.getUint8(recOffset);
    let pos = recOffset + 1;
    const row: Record<string, string | number | null> = {};
    for (const f of fields) {
      const raw = decoder.decode(new Uint8Array(buffer, pos, f.length)).trim();
      if (f.type === 'N' || f.type === 'F') {
        const n = Number(raw);
        row[f.name] = raw !== '' && !Number.isNaN(n) ? n : null;
      } else {
        row[f.name] = raw || null;
      }
      pos += f.length;
    }
    if (deletedFlag !== 0x2a) {
      records.push(row);
    }
    recOffset += recordLength;
  }
  return records;
}

function detectPrjProjection(prjText?: string):
  | { type: 'wgs84' }
  | { type: 'arc1960geo' }
  | { type: 'webmercator' }
  | { type: 'utm'; zone: number; hemisphere: 'N' | 'S'; arc1960?: boolean } {
  if (!prjText || !prjText.trim()) return { type: 'wgs84' };
  const upper = prjText.toUpperCase();
  const isArc1960 =
    upper.includes('ARC_1960') ||
    upper.includes('ARC 1960') ||
    upper.includes('ARC1960') ||
    upper.includes('CLARKE_1880') ||
    /210(3[567])|4210/.test(upper);

  if (
    upper.includes('PSEUDO_MERCATOR') ||
    upper.includes('AUXILIARY_SPHERE') ||
    upper.includes('3857') ||
    upper.includes('MERCATOR_1SP')
  ) {
    return { type: 'webmercator' };
  }
  const utmMatch = upper.match(/UTM[\s_]*ZONE[\s_]*(\d{1,2})\s*([NS])?/);
  if (utmMatch) {
    const zone = Math.max(1, Math.min(60, Number(utmMatch[1]) || 36));
    const hemi: 'N' | 'S' =
      utmMatch[2] === 'N' || (upper.includes('NORTH') && !upper.includes('SOUTH')) ? 'N' : 'S';
    return { type: 'utm', zone, hemisphere: hemi, arc1960: isArc1960 };
  }
  if (upper.includes('TRANSVERSE_MERCATOR')) {
    const cmMatch = prjText.match(/central_meridian["',\s]+(-?\d+(?:\.\d+)?)/i);
    const fnMatch = prjText.match(/false_northing["',\s]+(\d+(?:\.\d+)?)/i);
    const cm = cmMatch ? Number(cmMatch[1]) : 33;
    const zone = Math.max(1, Math.min(60, Math.floor((cm + 180) / 6) + 1));
    const hemi: 'N' | 'S' = fnMatch && Number(fnMatch[1]) >= 5000000 ? 'S' : 'N';
    return { type: 'utm', zone, hemisphere: hemi, arc1960: isArc1960 };
  }
  if (isArc1960) return { type: 'arc1960geo' };
  return { type: 'wgs84' };
}

function projectShpXYToWgs84(
  x: number,
  y: number,
  proj:
    | { type: 'wgs84' }
    | { type: 'arc1960geo' }
    | { type: 'webmercator' }
    | { type: 'utm'; zone: number; hemisphere: 'N' | 'S'; arc1960?: boolean }
): [number, number] {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [x, y];
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90) {
    if (proj.type === 'arc1960geo') {
      const [lat, lon] = arc1960GeoToWgs84(y, x);
      return [lon, lat];
    }
    if (proj.type === 'wgs84') {
      const conv = detectAndConvertXYToTanzaniaWgs84(x, y);
      return [conv.lon, conv.lat];
    }
  }
  if (proj.type === 'webmercator' || (Math.abs(x) > 1000000 && Math.abs(x) <= 20037509 && Math.abs(y) <= 20037509 && proj.type !== 'utm')) {
    const lon = (x / 20037508.34) * 180;
    const lat = (Math.atan(Math.exp((y / 20037508.34) * Math.PI)) * 360) / Math.PI - 90;
    return [lon, lat];
  }
  if (proj.type === 'utm') {
    const [lat, lon] = proj.arc1960
      ? arc1960UtmToWgs84(x, y, proj.zone, proj.hemisphere)
      : utmToWgs84(x, y, proj.zone, proj.hemisphere);
    return [lon, lat];
  }
  // Auto-detect projected Easting/Northing (Tanzania Arc 1960 / WGS84 UTM 35S/36S/37S)
  if (x >= 100000 && x <= 900000 && y >= 0 && y <= 10000000) {
    const inferredZone = x < 300000 ? 37 : 36;
    const inferredHemi: 'N' | 'S' = y > 5000000 ? 'S' : 'N';
    const [lat, lon] = utmToWgs84(x, y, inferredZone, inferredHemi);
    return [lon, lat];
  }
  return [x, y];
}

export function parseShapefileBuffers(
  shpBuf: ArrayBuffer,
  dbfBuf: ArrayBuffer | null,
  prjText: string | null,
  layerName: string,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): ImportPreviewResult {
  const dbfRows = dbfBuf ? parseDbfRecords(dbfBuf) : [];
  const proj = detectPrjProjection(prjText ?? undefined);

  const view = new DataView(shpBuf);
  const validFeatures: DatasetFeature[] = [];
  const invalidRows: ImportPreviewResult['invalidRows'] = [];
  const headersSet = new Set<string>();
  const warnings: string[] = [];
  let offset = 100; // Skip 100-byte main file header
  let recIndex = 0;

  while (offset + 8 <= shpBuf.byteLength) {
    const contentLengthWords = view.getInt32(offset + 4, false);
    const contentStart = offset + 8;
    const contentBytes = contentLengthWords * 2;
    if (contentStart + contentBytes > shpBuf.byteLength || contentBytes < 4) break;

    const shapeType = view.getInt32(contentStart, true);
    const props: Record<string, string | number | boolean | null> = { ...(dbfRows[recIndex] ?? {}) };
    if (Object.keys(props).length === 0) {
      props.name = `${layerName} #${recIndex + 1}`;
    }
    Object.keys(props).forEach((k) => headersSet.add(k));

    if (shapeType === 1 || shapeType === 11 || shapeType === 21) {
      // Point / PointZ / PointM
      const rawX = view.getFloat64(contentStart + 4, true);
      const rawY = view.getFloat64(contentStart + 12, true);
      const [lon, lat] = projectShpXYToWgs84(rawX, rawY, proj);
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        validFeatures.push({
          type: 'Feature',
          properties: props,
          geometry: { type: 'Point', coordinates: [lon, lat] },
        });
      }
    } else if (shapeType === 8 || shapeType === 18 || shapeType === 28) {
      // MultiPoint / MultiPointZ / MultiPointM
      const numPoints = view.getInt32(contentStart + 36, true);
      const pointsOffset = contentStart + 40;
      for (let pt = 0; pt < numPoints; pt++) {
        const ptOff = pointsOffset + pt * 16;
        if (ptOff + 16 <= contentStart + contentBytes) {
          const [lon, lat] = projectShpXYToWgs84(
            view.getFloat64(ptOff, true),
            view.getFloat64(ptOff + 8, true),
            proj
          );
          if (Number.isFinite(lon) && Number.isFinite(lat)) {
            validFeatures.push({
              type: 'Feature',
              properties: { ...props },
              geometry: { type: 'Point', coordinates: [lon, lat] },
            });
          }
        }
      }
    } else if (
      shapeType === 3 ||
      shapeType === 13 ||
      shapeType === 23 ||
      shapeType === 5 ||
      shapeType === 15 ||
      shapeType === 25
    ) {
      // PolyLine (3/13/23) or Polygon (5/15/25)
      const isPolyline = shapeType === 3 || shapeType === 13 || shapeType === 23;
      const numParts = view.getInt32(contentStart + 36, true);
      const numPoints = view.getInt32(contentStart + 40, true);
      const partsOffset = contentStart + 44;
      const pointsOffset = partsOffset + numParts * 4;
      const parts: number[] = [];
      for (let p = 0; p < numParts; p++) {
        parts.push(view.getInt32(partsOffset + p * 4, true));
      }
      const rings: number[][][] = [];
      for (let p = 0; p < numParts; p++) {
        const startPt = parts[p];
        const endPt = p + 1 < numParts ? parts[p + 1] : numPoints;
        const ring: number[][] = [];
        for (let pt = startPt; pt < endPt; pt++) {
          const ptOff = pointsOffset + pt * 16;
          if (ptOff + 16 <= contentStart + contentBytes) {
            const [lon, lat] = projectShpXYToWgs84(
              view.getFloat64(ptOff, true),
              view.getFloat64(ptOff + 8, true),
              proj
            );
            if (Number.isFinite(lon) && Number.isFinite(lat)) {
              ring.push([lon, lat]);
            }
          }
        }
        if (ring.length > 0) rings.push(ring);
      }
      if (isPolyline) {
        rings.forEach((line) => {
          if (line.length >= 2) {
            validFeatures.push({
              type: 'Feature',
              properties: { ...props },
              geometry: { type: 'LineString', coordinates: line },
            });
          }
        });
      } else if (rings.length > 0) {
        validFeatures.push({
          type: 'Feature',
          properties: props,
          geometry: { type: 'Polygon', coordinates: rings },
        });
      }
    } else if (shapeType !== 0) {
      invalidRows.push({
        rowNumber: recIndex + 1,
        reason: `Unsupported Shapefile geometry type code ${shapeType}`,
        raw: `Record ${recIndex + 1}`,
      });
    }

    offset = contentStart + contentBytes;
    recIndex++;
  }

  if (!dbfBuf) {
    warnings.push('Loaded .shp geometry without a matching .dbf attribute table (names auto-numbered). Add the matching .dbf file to include attribute labels.');
  }
  if (proj.type === 'utm') {
    warnings.push(`Reprojected Shapefile from UTM Zone ${proj.zone}${proj.hemisphere} (.prj) to WGS84.`);
  } else if (proj.type === 'webmercator') {
    warnings.push('Reprojected Shapefile from Web Mercator (EPSG:3857) to WGS84.');
  }

  const analysis = runAutomatedImportAnalysis(
    validFeatures,
    districts,
    protectedAreas,
    weights,
    thresholds,
    climateCache,
    'ESRI Shapefile Geometry'
  );

  const origHeaders = [...headersSet];
  const shpPreservedRows = buildPreservedRowsFromFeatures(validFeatures, origHeaders);

  return {
    format: 'Shapefile',
    suggestedName: layerName.replace(/\.[^.]+$/, ''),
    headers: origHeaders,
    originalHeaders: origHeaders,
    rawRowCount: recIndex,
    validFeatures,
    invalidRows,
    duplicateCount: 0,
    outsideTanzaniaCount: 0,
    warnings,
    previewRows: shpPreservedRows.slice(0, 25),
    allPreservedRows: shpPreservedRows,
    analysis,
  };
}

export async function parseShapefileZip(
  buffer: ArrayBuffer,
  fileName: string,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): Promise<ImportPreviewResult> {
  const zip = await JSZip.loadAsync(buffer);
  const entryNames = Object.keys(zip.files).filter((k) => !zip.files[k].dir && !k.includes('__MACOSX'));
  const shpPath = entryNames.find((k) => k.toLowerCase().endsWith('.shp'));
  if (!shpPath) {
    throw new Error('ZIP archive does not contain a .shp Shapefile.');
  }
  const stem = shpPath.slice(0, -4).toLowerCase();
  const dbfPath =
    entryNames.find((k) => k.toLowerCase() === `${stem}.dbf`) ??
    entryNames.find((k) => k.toLowerCase().endsWith('.dbf'));
  const prjPath =
    entryNames.find((k) => k.toLowerCase() === `${stem}.prj`) ??
    entryNames.find((k) => k.toLowerCase().endsWith('.prj'));

  const shpBuf = await zip.file(shpPath)!.async('arraybuffer');
  const dbfBuf = dbfPath ? await zip.file(dbfPath)!.async('arraybuffer') : null;
  const prjText = prjPath ? await zip.file(prjPath)!.async('string') : null;

  return parseShapefileBuffers(
    shpBuf,
    dbfBuf,
    prjText,
    fileName.replace(/\.[^.]+$/, ''),
    districts,
    protectedAreas,
    weights,
    thresholds,
    climateCache
  );
}

const SHAPEFILE_SIDECAR_EXTS = new Set([
  '.dbf',
  '.shx',
  '.prj',
  '.cpg',
  '.sbn',
  '.sbx',
  '.qpj',
  '.xml',
  '.fix',
  '.atx',
  '.qix',
  '.fbn',
  '.fbx',
  '.ain',
  '.aih',
]);

export interface ParsedLocalLayerBatchItem {
  name: string;
  sourceFormat: string;
  isShapefile: boolean;
  supportingFiles: string[];
  priorityScore: number;
  preview: ImportPreviewResult;
}

export interface LocalLayerBatchResult {
  layers: ParsedLocalLayerBatchItem[];
  recommendedPrimaryIndex: number;
  pendingSidecars: File[];
  notices: string[];
}

function getFileStemAndExt(fileName: string): { stem: string; displayStem: string; ext: string } {
  const baseName = fileName.split(/[\\/]/).pop() || fileName;
  const lower = baseName.toLowerCase();
  // Handle compound extension like .shp.xml
  if (lower.endsWith('.shp.xml')) {
    return {
      stem: lower.slice(0, -8),
      displayStem: baseName.slice(0, -8),
      ext: '.xml',
    };
  }
  const dot = baseName.lastIndexOf('.');
  if (dot <= 0) return { stem: lower, displayStem: baseName, ext: '' };
  return {
    stem: lower.slice(0, dot),
    displayStem: baseName.slice(0, dot),
    ext: lower.slice(dot),
  };
}

function scoreParsedLayerPriority(
  isShapefile: boolean,
  supportingFiles: string[],
  preview: ImportPreviewResult
): number {
  let score = 0;
  if (isShapefile) {
    score += 1000;
    const hasDbf = supportingFiles.some((e) => e.toLowerCase() === '.dbf');
    const hasPrj = supportingFiles.some((e) => e.toLowerCase() === '.prj');
    const hasShx = supportingFiles.some((e) => e.toLowerCase() === '.shx');
    if (hasDbf) score += 160;
    if (hasPrj) score += 90;
    if (hasShx) score += 60;
    score += supportingFiles.length * 15;
  } else if (preview.format === 'GeoJSON' || preview.format === 'KML' || preview.format === 'KMZ') {
    score += 500;
  } else {
    score += 250;
  }
  const hasPolygons = preview.validFeatures.some((f) => f.geometry.type === 'Polygon');
  const hasLines = preview.validFeatures.some((f) => f.geometry.type === 'LineString');
  if (hasPolygons) score += 120;
  else if (hasLines) score += 60;
  score += Math.min(preview.validFeatures.length, 500) * 0.1;
  return score;
}

/**
 * Multi-file local GIS layer importer optimized for Shapefiles (.shp + corresponding
 * supporting files .dbf/.shx/.prj/.cpg/.sbn/.sbx/.qpj/.xml), Shapefile ZIPs (including
 * multi-SHP archives), GeoJSON, KML/KMZ, GPX, Excel, WKT, and CSV.
 * Automatically ranks and recommends the best primary layer (SHP + supporting files first).
 */
export async function parseMultipleLocalLayerFiles(
  incomingFiles: File[],
  existingSidecars: File[],
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): Promise<LocalLayerBatchResult> {
  const allFiles = [...existingSidecars, ...incomingFiles];
  const layers: ParsedLocalLayerBatchItem[] = [];
  const notices: string[] = [];

  // 1. Group loose .shp files with all their matching supporting sidecars
  const shpFilesByStem = new Map<string, { displayStem: string; shp: File }>();
  const sidecarsByStem = new Map<string, Map<string, File>>();
  const otherFiles: File[] = [];

  for (const file of allFiles) {
    const { stem, displayStem, ext } = getFileStemAndExt(file.name);
    if (ext === '.shp') {
      shpFilesByStem.set(stem, { displayStem, shp: file });
    } else if (SHAPEFILE_SIDECAR_EXTS.has(ext)) {
      const bucket = sidecarsByStem.get(stem) ?? new Map<string, File>();
      bucket.set(ext, file);
      sidecarsByStem.set(stem, bucket);
    } else {
      otherFiles.push(file);
    }
  }

  // Parse each grouped loose .shp + its matching supporting files
  const consumedSidecarStems = new Set<string>();
  for (const [stem, { displayStem, shp }] of shpFilesByStem.entries()) {
    consumedSidecarStems.add(stem);
    const sidecars = sidecarsByStem.get(stem);
    const dbfFile = sidecars?.get('.dbf') ?? null;
    const prjFile = sidecars?.get('.prj') ?? sidecars?.get('.qpj') ?? null;
    const matchedExts = ['.shp', ...(sidecars ? Array.from(sidecars.keys()) : [])];
    try {
      const shpBuf = await shp.arrayBuffer();
      const dbfBuf = dbfFile ? await dbfFile.arrayBuffer() : null;
      const prjText = prjFile ? await prjFile.text() : null;
      const preview = parseShapefileBuffers(
        shpBuf,
        dbfBuf,
        prjText,
        displayStem,
        districts,
        protectedAreas,
        weights,
        thresholds,
        climateCache
      );
      if (preview.validFeatures.length > 0) {
        layers.push({
          name: preview.suggestedName || displayStem,
          sourceFormat: `Shapefile (${matchedExts.map((e) => e.toUpperCase()).join(' + ')})`,
          isShapefile: true,
          supportingFiles: matchedExts,
          priorityScore: scoreParsedLayerPriority(true, matchedExts, preview),
          preview,
        });
      } else {
        notices.push(`"${shp.name}" parsed but contained 0 spatial features.`);
      }
    } catch (err) {
      notices.push(
        `Could not read "${shp.name}": ${err instanceof Error ? err.message : 'invalid binary Shapefile'}`
      );
    }
  }

  // Keep any unpaired sidecar files ready so user can add their .shp next
  const pendingSidecars: File[] = [];
  for (const [stem, extMap] of sidecarsByStem.entries()) {
    if (!consumedSidecarStems.has(stem)) {
      extMap.forEach((f) => pendingSidecars.push(f));
    }
  }
  if (pendingSidecars.length > 0 && shpFilesByStem.size === 0 && otherFiles.length === 0) {
    const names = pendingSidecars.slice(0, 4).map((f) => f.name).join(', ');
    notices.push(
      `Saved ${pendingSidecars.length} supporting Shapefile sidecar file(s) (${names}${pendingSidecars.length > 4 ? '…' : ''}). Now add the matching .shp file to display this Shapefile automatically.`
    );
  }

  // 2. Parse ZIPs (supporting MULTIPLE shapefiles or vector layers inside a single ZIP) & all other formats
  for (const file of otherFiles) {
    const { displayStem, ext } = getFileStemAndExt(file.name);
    try {
      if (ext === '.zip') {
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const entries = Object.keys(zip.files).filter((k) => !zip.files[k].dir && !k.includes('__MACOSX'));
        const shpEntries = entries.filter((k) => k.toLowerCase().endsWith('.shp'));
        if (shpEntries.length > 0) {
          for (const shpEntry of shpEntries) {
            const innerStem = shpEntry.slice(0, -4).toLowerCase();
            const innerName = (shpEntry.split('/').pop() || displayStem).replace(/\.shp$/i, '');
            const dbfEntry = entries.find((k) => k.toLowerCase() === `${innerStem}.dbf`);
            const prjEntry =
              entries.find((k) => k.toLowerCase() === `${innerStem}.prj`) ??
              entries.find((k) => k.toLowerCase() === `${innerStem}.qpj`);
            const matchedExts = ['.shp'];
            entries.forEach((k) => {
              const lowerK = k.toLowerCase();
              if (lowerK.startsWith(`${innerStem}.`) && lowerK !== `${innerStem}.shp`) {
                const subExt = lowerK.slice(innerStem.length);
                if (SHAPEFILE_SIDECAR_EXTS.has(subExt) && !matchedExts.includes(subExt)) {
                  matchedExts.push(subExt);
                }
              }
            });
            const shpBuf = await zip.file(shpEntry)!.async('arraybuffer');
            const dbfBuf = dbfEntry ? await zip.file(dbfEntry)!.async('arraybuffer') : null;
            const prjText = prjEntry ? await zip.file(prjEntry)!.async('string') : null;
            const preview = parseShapefileBuffers(
              shpBuf,
              dbfBuf,
              prjText,
              innerName,
              districts,
              protectedAreas,
              weights,
              thresholds,
              climateCache
            );
            if (preview.validFeatures.length > 0) {
              layers.push({
                name: preview.suggestedName || innerName,
                sourceFormat: `Shapefile ZIP (${matchedExts.map((e) => e.toUpperCase()).join(' + ')})`,
                isShapefile: true,
                supportingFiles: matchedExts,
                priorityScore: scoreParsedLayerPriority(true, matchedExts, preview),
                preview,
              });
            }
          }
        } else {
          // Check for GeoJSON / KML / GPX / CSV inside the ZIP
          const vectorEntries = entries.filter((k) => /\.(geojson|json|kml|gpx|csv|wkt)$/i.test(k));
          if (vectorEntries.length === 0) {
            notices.push(`"${file.name}" did not contain a .shp, GeoJSON, KML, GPX, or CSV layer.`);
          }
          for (const ve of vectorEntries) {
            const text = await zip.file(ve)!.async('string');
            const baseV = ve.split('/').pop() || ve;
            const lowV = baseV.toLowerCase();
            let preview: ImportPreviewResult;
            if (lowV.endsWith('.geojson') || lowV.endsWith('.json')) {
              preview = parseGeoJsonText(text, baseV, districts, false, protectedAreas, weights, thresholds, climateCache);
            } else if (lowV.endsWith('.kml')) {
              preview = parseKmlText(text, baseV, districts, false, protectedAreas, weights, thresholds, climateCache);
            } else if (lowV.endsWith('.gpx')) {
              preview = parseGpxText(text, baseV, districts, false, protectedAreas, weights, thresholds, climateCache);
            } else if (lowV.endsWith('.wkt')) {
              preview = parseWktText(text, baseV, districts, protectedAreas, weights, thresholds, climateCache);
            } else {
              preview = parseCsvText(text, baseV, districts, false, protectedAreas, weights, thresholds, climateCache);
            }
            if (preview.validFeatures.length > 0) {
              layers.push({
                name: preview.suggestedName || baseV.replace(/\.[^.]+$/, ''),
                sourceFormat: preview.format,
                isShapefile: false,
                supportingFiles: [getFileStemAndExt(baseV).ext],
                priorityScore: scoreParsedLayerPriority(false, [], preview),
                preview,
              });
            }
          }
        }
      } else if (ext === '.geojson' || ext === '.json') {
        const preview = parseGeoJsonText(await file.text(), file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        if (preview.validFeatures.length > 0) {
          layers.push({
            name: preview.suggestedName || displayStem,
            sourceFormat: 'GeoJSON',
            isShapefile: false,
            supportingFiles: [ext],
            priorityScore: scoreParsedLayerPriority(false, [], preview),
            preview,
          });
        }
      } else if (ext === '.kml') {
        const preview = parseKmlText(await file.text(), file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        if (preview.validFeatures.length > 0) {
          layers.push({
            name: preview.suggestedName || displayStem,
            sourceFormat: 'KML',
            isShapefile: false,
            supportingFiles: ['.kml'],
            priorityScore: scoreParsedLayerPriority(false, [], preview),
            preview,
          });
        }
      } else if (ext === '.kmz') {
        const preview = await parseKmzFile(await file.arrayBuffer(), file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        if (preview.validFeatures.length > 0) {
          layers.push({
            name: preview.suggestedName || displayStem,
            sourceFormat: 'KMZ',
            isShapefile: false,
            supportingFiles: ['.kmz'],
            priorityScore: scoreParsedLayerPriority(false, [], preview),
            preview,
          });
        }
      } else if (ext === '.gpx') {
        const preview = parseGpxText(await file.text(), file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        if (preview.validFeatures.length > 0) {
          layers.push({
            name: preview.suggestedName || displayStem,
            sourceFormat: 'GPX',
            isShapefile: false,
            supportingFiles: ['.gpx'],
            priorityScore: scoreParsedLayerPriority(false, [], preview),
            preview,
          });
        }
      } else if (ext === '.xlsx' || ext === '.xls') {
        const preview = await parseXlsxFile(await file.arrayBuffer(), file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        if (preview.validFeatures.length > 0) {
          layers.push({
            name: preview.suggestedName || displayStem,
            sourceFormat: 'Excel',
            isShapefile: false,
            supportingFiles: [ext],
            priorityScore: scoreParsedLayerPriority(false, [], preview),
            preview,
          });
        }
      } else if (ext === '.wkt') {
        const preview = parseWktText(await file.text(), file.name, districts, protectedAreas, weights, thresholds, climateCache);
        if (preview.validFeatures.length > 0) {
          layers.push({
            name: preview.suggestedName || displayStem,
            sourceFormat: 'WKT',
            isShapefile: false,
            supportingFiles: ['.wkt'],
            priorityScore: scoreParsedLayerPriority(false, [], preview),
            preview,
          });
        }
      } else if (ext === '.csv' || ext === '.tsv' || ext === '.txt') {
        const preview = parseCsvText(await file.text(), file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        if (preview.validFeatures.length > 0) {
          layers.push({
            name: preview.suggestedName || displayStem,
            sourceFormat: 'CSV',
            isShapefile: false,
            supportingFiles: [ext],
            priorityScore: scoreParsedLayerPriority(false, [], preview),
            preview,
          });
        }
      } else {
        // Gracefully attempt auto-detection (JSON / XML-KML / WKT / delimited text) without rejecting
        const text = await file.text();
        const trimmed = text.trim();
        let preview: ImportPreviewResult | null = null;
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          preview = parseGeoJsonText(text, file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        } else if (trimmed.includes('<kml')) {
          preview = parseKmlText(text, file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        } else if (trimmed.includes('<gpx')) {
          preview = parseGpxText(text, file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        } else if (/^(MULTI)?(POINT|LINESTRING|POLYGON)\s*\(/i.test(trimmed)) {
          preview = parseWktText(text, file.name, districts, protectedAreas, weights, thresholds, climateCache);
        } else if (trimmed.includes(',') || trimmed.includes('\t')) {
          preview = parseCsvText(text, file.name, districts, false, protectedAreas, weights, thresholds, climateCache);
        }
        if (preview && preview.validFeatures.length > 0) {
          layers.push({
            name: preview.suggestedName || displayStem,
            sourceFormat: preview.format,
            isShapefile: false,
            supportingFiles: [ext || 'auto'],
            priorityScore: scoreParsedLayerPriority(false, [], preview),
            preview,
          });
        } else {
          notices.push(`Skipped "${file.name}" (no readable spatial geometries found).`);
        }
      }
    } catch (err) {
      notices.push(
        `Could not parse "${file.name}": ${err instanceof Error ? err.message : 'unreadable file'}`
      );
    }
  }

  // Sort layers descending by priority so SHP + supporting layers always come FIRST
  layers.sort((a, b) => b.priorityScore - a.priorityScore);

  return {
    layers,
    recommendedPrimaryIndex: layers.length > 0 ? 0 : -1,
    pendingSidecars,
    notices,
  };
}

function parseKmlCoordinateTupleList(coordText: string): number[][] {
  return coordText
    .trim()
    .split(/\s+/)
    .map((tuple) => {
      const parts = tuple.split(',').map((p) => Number(p.trim()));
      if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
        return [parts[0], parts[1]];
      }
      return null;
    })
    .filter((pt): pt is number[] => pt !== null);
}

export function parseKmlText(
  kmlText: string,
  fileName: string,
  districts: DistrictFeature[],
  removeDuplicates = false,
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>,
  formatOverride: 'KML' | 'KMZ' = 'KML'
): ImportPreviewResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(kmlText, 'application/xml');
  const placemarks = Array.from(doc.getElementsByTagName('Placemark'));

  const validFeatures: DatasetFeature[] = [];
  const invalidRows: ImportPreviewResult['invalidRows'] = [];
  const headersSet = new Set<string>(['name', 'description']);
  const seen = new Set<string>();
  let duplicateCount = 0;
  let outsideTanzaniaCount = 0;

  placemarks.forEach((pm, idx) => {
    const nameEl = pm.getElementsByTagName('name')[0];
    const descEl = pm.getElementsByTagName('description')[0];
    const props: Record<string, string | number | boolean | null> = {
      name: nameEl?.textContent?.trim() || `Placemark ${idx + 1}`,
      description: descEl?.textContent?.trim() || null,
    };

    // Extract ExtendedData <Data name="..."> or <SimpleData name="...">
    const dataNodes = Array.from(pm.getElementsByTagName('Data'));
    dataNodes.forEach((dn) => {
      const k = dn.getAttribute('name')?.trim();
      const val = dn.getElementsByTagName('value')[0]?.textContent?.trim() ?? '';
      if (k) {
        headersSet.add(k);
        const num = Number(val);
        props[k] = val !== '' && !Number.isNaN(num) ? num : val;
      }
    });
    const simpleDataNodes = Array.from(pm.getElementsByTagName('SimpleData'));
    simpleDataNodes.forEach((sn) => {
      const k = sn.getAttribute('name')?.trim();
      const val = sn.textContent?.trim() ?? '';
      if (k) {
        headersSet.add(k);
        const num = Number(val);
        props[k] = val !== '' && !Number.isNaN(num) ? num : val;
      }
    });

    const pointNode = pm.getElementsByTagName('Point')[0];
    const lineNode = pm.getElementsByTagName('LineString')[0];
    const polyNode = pm.getElementsByTagName('Polygon')[0];

    let geometry: GeoGeometry | null = null;
    if (pointNode) {
      const coordsText = pointNode.getElementsByTagName('coordinates')[0]?.textContent ?? '';
      const pts = parseKmlCoordinateTupleList(coordsText);
      if (pts.length > 0) {
        geometry = { type: 'Point', coordinates: [pts[0][0], pts[0][1]] };
        if (!isInsideTanzaniaBounds(pts[0][1], pts[0][0])) outsideTanzaniaCount++;
      }
    } else if (polyNode) {
      const outer = polyNode.getElementsByTagName('outerBoundaryIs')[0] ?? polyNode;
      const coordsText = outer.getElementsByTagName('coordinates')[0]?.textContent ?? '';
      const pts = parseKmlCoordinateTupleList(coordsText);
      if (pts.length >= 3) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) pts.push([first[0], first[1]]);
        geometry = { type: 'Polygon', coordinates: [pts] };
        const c = computePolygonCentroid(geometry);
        if (!isInsideTanzaniaBounds(c[0], c[1])) outsideTanzaniaCount++;
      }
    } else if (lineNode) {
      const coordsText = lineNode.getElementsByTagName('coordinates')[0]?.textContent ?? '';
      const pts = parseKmlCoordinateTupleList(coordsText);
      if (pts.length >= 2) {
        geometry = { type: 'LineString', coordinates: pts };
        if (!isInsideTanzaniaBounds(pts[0][1], pts[0][0])) outsideTanzaniaCount++;
      }
    }

    if (!geometry) {
      invalidRows.push({
        rowNumber: idx + 1,
        reason: 'KML Placemark has no valid Point, LineString, or Polygon coordinates',
        raw: String(props.name ?? ''),
      });
      return;
    }

    const sig = JSON.stringify(geometry.coordinates);
    if (seen.has(sig)) {
      duplicateCount++;
      if (removeDuplicates) return;
    }
    seen.add(sig);

    validFeatures.push({
      type: 'Feature',
      properties: props,
      geometry,
    });
  });

  const analysis = runAutomatedImportAnalysis(
    validFeatures,
    districts,
    protectedAreas,
    weights,
    thresholds,
    climateCache,
    `${formatOverride} Spatial XML Geometry`
  );

  const warnings: string[] = [];
  if (outsideTanzaniaCount > 0) {
    warnings.push(`${outsideTanzaniaCount} KML feature(s) fall outside Tanzania bounding coordinates.`);
  }
  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} duplicate KML feature(s) detected.`);
  }

  const origHeaders = [...headersSet];
  const preservedRows = buildPreservedRowsFromFeatures(validFeatures, origHeaders);

  return {
    format: formatOverride,
    suggestedName: fileName.replace(/\.[^.]+$/, ''),
    headers: origHeaders,
    originalHeaders: origHeaders,
    rawRowCount: placemarks.length,
    validFeatures,
    invalidRows,
    duplicateCount,
    outsideTanzaniaCount,
    warnings,
    previewRows: preservedRows.slice(0, 25),
    allPreservedRows: preservedRows,
    analysis,
  };
}

export async function parseKmzFile(
  buffer: ArrayBuffer,
  fileName: string,
  districts: DistrictFeature[],
  removeDuplicates = false,
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): Promise<ImportPreviewResult> {
  const zip = await JSZip.loadAsync(buffer);
  const kmlPath =
    Object.keys(zip.files).find((k) => k.toLowerCase() === 'doc.kml') ??
    Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.kml'));
  if (!kmlPath) {
    throw new Error('KMZ archive does not contain a .kml document.');
  }
  const kmlText = await zip.file(kmlPath)!.async('string');
  return parseKmlText(
    kmlText,
    fileName,
    districts,
    removeDuplicates,
    protectedAreas,
    weights,
    thresholds,
    climateCache,
    'KMZ'
  );
}

export function parseGpxText(
  gpxText: string,
  fileName: string,
  districts: DistrictFeature[],
  removeDuplicates = false,
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): ImportPreviewResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(gpxText, 'application/xml');
  const validFeatures: DatasetFeature[] = [];
  const invalidRows: ImportPreviewResult['invalidRows'] = [];
  const headersSet = new Set<string>(['name', 'gpx_type', 'elevation_m', 'description', 'recorded_time']);
  const seen = new Set<string>();
  let duplicateCount = 0;
  let outsideTanzaniaCount = 0;
  let rawCount = 0;

  // 1. GPX Waypoints (<wpt>)
  const wpts = Array.from(doc.getElementsByTagName('wpt'));
  wpts.forEach((w, idx) => {
    rawCount++;
    const lat = Number(w.getAttribute('lat'));
    const lon = Number(w.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      invalidRows.push({ rowNumber: rawCount, reason: 'Invalid GPX <wpt> lat/lon attributes', raw: `wpt ${idx + 1}` });
      return;
    }
    const sig = `pt:${lat.toFixed(5)},${lon.toFixed(5)}`;
    if (seen.has(sig)) {
      duplicateCount++;
      if (removeDuplicates) return;
    }
    seen.add(sig);
    if (!isInsideTanzaniaBounds(lat, lon)) outsideTanzaniaCount++;

    const eleRaw = w.getElementsByTagName('ele')[0]?.textContent;
    const ele = eleRaw && Number.isFinite(Number(eleRaw)) ? Number(eleRaw) : null;
    validFeatures.push({
      type: 'Feature',
      properties: {
        name: w.getElementsByTagName('name')[0]?.textContent?.trim() || `Waypoint ${idx + 1}`,
        gpx_type: w.getElementsByTagName('type')[0]?.textContent?.trim() || 'Waypoint',
        elevation_m: ele,
        description: w.getElementsByTagName('desc')[0]?.textContent?.trim() || null,
        recorded_time: w.getElementsByTagName('time')[0]?.textContent?.trim() || null,
      },
      geometry: { type: 'Point', coordinates: [lon, lat] },
    });
  });

  // 2. GPX Tracks (<trk>) & Routes (<rte>)
  const parseLineNodes = (elements: Element[], tagName: 'trkpt' | 'rtept', kind: string) => {
    elements.forEach((el, idx) => {
      rawCount++;
      const ptsNodes = Array.from(el.getElementsByTagName(tagName));
      const coords: number[][] = [];
      ptsNodes.forEach((pt) => {
        const lat = Number(pt.getAttribute('lat'));
        const lon = Number(pt.getAttribute('lon'));
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          coords.push([lon, lat]);
        }
      });
      if (coords.length < 2) {
        invalidRows.push({
          rowNumber: rawCount,
          reason: `GPX ${kind} has fewer than 2 valid coordinates`,
          raw: el.getElementsByTagName('name')[0]?.textContent || `${kind} ${idx + 1}`,
        });
        return;
      }
      if (!isInsideTanzaniaBounds(coords[0][1], coords[0][0])) outsideTanzaniaCount++;
      validFeatures.push({
        type: 'Feature',
        properties: {
          name: el.getElementsByTagName('name')[0]?.textContent?.trim() || `${kind} ${idx + 1}`,
          gpx_type: kind,
          elevation_m: null,
          description: el.getElementsByTagName('desc')[0]?.textContent?.trim() || `${coords.length} vertices`,
          recorded_time: ptsNodes[0]?.getElementsByTagName('time')[0]?.textContent?.trim() || null,
        },
        geometry: { type: 'LineString', coordinates: coords },
      });
    });
  };

  parseLineNodes(Array.from(doc.getElementsByTagName('trk')), 'trkpt', 'Track');
  parseLineNodes(Array.from(doc.getElementsByTagName('rte')), 'rtept', 'Route');

  const analysis = runAutomatedImportAnalysis(
    validFeatures,
    districts,
    protectedAreas,
    weights,
    thresholds,
    climateCache,
    'GPX GPS Layer (WPT/TRK/RTE)'
  );

  const warnings: string[] = [];
  if (outsideTanzaniaCount > 0) {
    warnings.push(`${outsideTanzaniaCount} GPX element(s) fall outside Tanzania bounding coordinates.`);
  }
  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} duplicate GPX waypoint(s) detected.`);
  }

  const origHeaders = [...headersSet];
  const preservedRows = buildPreservedRowsFromFeatures(validFeatures, origHeaders);

  return {
    format: 'GPX',
    suggestedName: fileName.replace(/\.[^.]+$/, ''),
    headers: origHeaders,
    originalHeaders: origHeaders,
    rawRowCount: rawCount,
    validFeatures,
    invalidRows,
    duplicateCount,
    outsideTanzaniaCount,
    warnings,
    previewRows: preservedRows.slice(0, 25),
    allPreservedRows: preservedRows,
    analysis,
  };
}

export function parseWktText(
  wktText: string,
  fileName: string,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[] = [],
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): ImportPreviewResult {
  const lines = wktText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const validFeatures: DatasetFeature[] = [];
  const invalidRows: ImportPreviewResult['invalidRows'] = [];
  let outsideTanzaniaCount = 0;

  const parsePairList = (str: string): number[][] =>
    str
      .split(',')
      .map((pair) => {
        const nums = pair.trim().split(/\s+/).map(Number);
        if (nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1])) {
          const conv = detectAndConvertXYToTanzaniaWgs84(nums[0], nums[1]);
          return [conv.lon, conv.lat];
        }
        return null;
      })
      .filter((p): p is number[] => p !== null);

  lines.forEach((line, idx) => {
    const ptMatch = line.match(/^POINT\s*\(\s*([^)]+)\)/i);
    const lineMatch = line.match(/^LINESTRING\s*\(\s*([^)]+)\)/i);
    const polyMatch = line.match(/^POLYGON\s*\(\(\s*([^)]+)\)\)/i);
    const multiPolyMatch = line.match(/^MULTIPOLYGON\s*\(\(\(\s*([^)]+)\)\)/i);

    let geometry: GeoGeometry | null = null;
    if (ptMatch) {
      const pts = parsePairList(ptMatch[1]);
      if (pts[0]) {
        geometry = { type: 'Point', coordinates: [pts[0][0], pts[0][1]] };
        if (!isInsideTanzaniaBounds(pts[0][1], pts[0][0])) outsideTanzaniaCount++;
      }
    } else if (lineMatch) {
      const pts = parsePairList(lineMatch[1]);
      if (pts.length >= 2) {
        geometry = { type: 'LineString', coordinates: pts };
        if (!isInsideTanzaniaBounds(pts[0][1], pts[0][0])) outsideTanzaniaCount++;
      }
    } else if (polyMatch || multiPolyMatch) {
      const pts = parsePairList((polyMatch || multiPolyMatch)![1]);
      if (pts.length >= 3) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) pts.push([first[0], first[1]]);
        geometry = { type: 'Polygon', coordinates: [pts] };
      }
    }

    if (!geometry) {
      invalidRows.push({ rowNumber: idx + 1, reason: 'Unrecognized WKT geometry', raw: line.slice(0, 80) });
      return;
    }

    validFeatures.push({
      type: 'Feature',
      properties: { name: `WKT Feature ${idx + 1}`, wkt_type: geometry.type },
      geometry,
    });
  });

  const analysis = runAutomatedImportAnalysis(
    validFeatures,
    districts,
    protectedAreas,
    weights,
    thresholds,
    climateCache,
    'Well-Known Text (WKT)'
  );
  const origHeaders = ['name', 'wkt_type'];
  const preservedRows = buildPreservedRowsFromFeatures(validFeatures, origHeaders);

  return {
    format: 'WKT',
    suggestedName: fileName.replace(/\.[^.]+$/, ''),
    headers: origHeaders,
    originalHeaders: origHeaders,
    rawRowCount: lines.length,
    validFeatures,
    invalidRows,
    duplicateCount: 0,
    outsideTanzaniaCount,
    warnings: [],
    previewRows: preservedRows.slice(0, 25),
    allPreservedRows: preservedRows,
    analysis,
  };
}

export function buildPreservedRowsFromFeatures(
  features: DatasetFeature[],
  explicitOriginalHeaders?: string[]
): Array<Record<string, string | number | boolean | null>> {
  const originalHeaders =
    explicitOriginalHeaders && explicitOriginalHeaders.length > 0
      ? explicitOriginalHeaders
      : Array.from(
          features.reduce((acc, f) => {
            Object.keys(f.properties).forEach((k) => {
              if (!k.startsWith('_grmas')) acc.add(k);
            });
            return acc;
          }, new Set<string>())
        );

  return features.map((f) => {
    const out: Record<string, string | number | boolean | null> = {};
    originalHeaders.forEach((h) => {
      out[h] = f.properties[h] ?? null;
    });
    let lat: number | null = null;
    let lon: number | null = null;
    if (f.geometry.type === 'Point') {
      lon = Number(f.geometry.coordinates[0].toFixed(6));
      lat = Number(f.geometry.coordinates[1].toFixed(6));
    } else if (f.geometry.type === 'Polygon') {
      const c = computePolygonCentroid(f.geometry);
      lat = Number(c[0].toFixed(6));
      lon = Number(c[1].toFixed(6));
    } else if (f.geometry.type === 'LineString' && f.geometry.coordinates.length > 0) {
      const mid = f.geometry.coordinates[Math.floor(f.geometry.coordinates.length / 2)];
      lon = Number(mid[0].toFixed(6));
      lat = Number(mid[1].toFixed(6));
    }
    const p = f.properties;
    const validCoord = lat != null && lon != null && Number.isFinite(lat) && Number.isFinite(lon);
    const dmsObj = validCoord ? formatCoordinateAsDms(lat!, lon!) : null;
    out.GRMAS_Geo_Status = 'Valid';
    out.GRMAS_Source_Coord_Format = p._grmasSourceCoordFormat ?? 'WGS84 Geometry';
    out.GRMAS_Lat_Resolved = lat;
    out.GRMAS_Lon_Resolved = lon;
    out.GRMAS_Lat_DMS = p._grmasLatDms ?? (dmsObj ? dmsObj.latDms : null);
    out.GRMAS_Lon_DMS = p._grmasLonDms ?? (dmsObj ? dmsObj.lonDms : null);
    out.GRMAS_Coordinates_DMS = p._grmasDmsPair ?? (dmsObj ? dmsObj.dmsPair : null);
    out.GRMAS_Ward_Or_Site = p._grmasWard ?? null;
    out.GRMAS_District = p._grmasDistrict ?? 'Unresolved';
    out.GRMAS_Region = p._grmasRegion ?? 'Unresolved';
    out.GRMAS_UTM = p._grmasUtm ?? '';
    out.GRMAS_Nearest_Protected = p._grmasNearestProtected ?? 'Unresolved';
    out.GRMAS_Protected_Dist_km =
      typeof p._grmasProtectedDistKm === 'number' ? p._grmasProtectedDistKm : null;
    out.GRMAS_Buffer_Risk_Band = p._grmasBufferBand ?? 'Unresolved';
    out.GRMAS_Base_District_Risk =
      typeof p._grmasBaseRiskScore === 'number' ? p._grmasBaseRiskScore : null;
    out.GRMAS_Buffer_Modifier =
      typeof p._grmasBufferModifier === 'number' ? p._grmasBufferModifier : 0;
    out.GRMAS_Composite_Risk_Score =
      typeof p._grmasRiskScore === 'number' ? p._grmasRiskScore : null;
    out.GRMAS_Risk_Classification = p._grmasRiskLevel ?? 'Unresolved';
    return out;
  });
}

export function exportAnalyzedFeaturesCsv(
  features: DatasetFeature[],
  options?: {
    originalHeaders?: string[];
    allPreservedRows?: Array<Record<string, string | number | boolean | null>>;
  }
): string {
  const rowsToExport =
    options?.allPreservedRows && options.allPreservedRows.length > 0
      ? options.allPreservedRows
      : buildPreservedRowsFromFeatures(features, options?.originalHeaders);

  if (rowsToExport.length === 0) return '';

  const rawOrigHeaders =
    options?.originalHeaders && options.originalHeaders.length > 0
      ? options.originalHeaders
      : Object.keys(rowsToExport[0]);
  const origHeaders = rawOrigHeaders.filter(
    (k) => !(GRMAS_ANALYSIS_COLUMNS as readonly string[]).includes(k)
  );

  const keys = [...origHeaders, ...GRMAS_ANALYSIS_COLUMNS];
  const headerLine = keys
    .map((k) => `"${String(k).replace(/"/g, '""')}"`)
    .join(',');

  const lines = rowsToExport.map((row) =>
    keys
      .map((k) => {
        const val = row[k] ?? '';
        const str = String(val).replace(/"/g, '""');
        return `"${str}"`;
      })
      .join(',')
  );
  return [headerLine, ...lines].join('\n');
}

function indexToColLetters(colIdx: number): string {
  let n = colIdx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function escapeXml(value: string): string {
  return value
    // Strip invalid XML 1.0 control characters
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xlsxInlineCell(ref: string, text: string, styleIdx = 0): string {
  return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function xlsxNumCell(ref: string, num: number, styleIdx = 0): string {
  return `<c r="${ref}" s="${styleIdx}"><v>${num}</v></c>`;
}

function xlsxFormulaCell(
  ref: string,
  formula: string,
  cachedValue: string | number | null,
  styleIdx = 0,
  isStringResult = false
): string {
  const tAttr = isStringResult ? ' t="str"' : '';
  const vTag =
    cachedValue !== null && cachedValue !== undefined && cachedValue !== ''
      ? `<v>${escapeXml(String(cachedValue))}</v>`
      : isStringResult
        ? '<v></v>'
        : '';
  return `<c r="${ref}"${tAttr} s="${styleIdx}"><f>${escapeXml(formula)}</f>${vTag}</c>`;
}

/**
 * Generates a real multi-sheet OpenXML Excel (.xlsx) workbook preserving 100% of
 * original CSV/tabular columns & rows on Sheet 1 (`Analyzed_Data`) with live Excel
 * risk/buffer formulas per row, plus Sheet 2 (`Excel_Summary_Functions`) using
 * COUNTIF, COUNTA, AVERAGE, AVERAGEIF, MIN, MAX, and SUM across the table.
 */
export async function exportAnalyzedFeaturesXlsx(params: {
  datasetName: string;
  originalHeaders?: string[];
  allPreservedRows?: Array<Record<string, string | number | boolean | null>>;
  features?: DatasetFeature[];
}): Promise<Blob> {
  const rows =
    params.allPreservedRows && params.allPreservedRows.length > 0
      ? params.allPreservedRows
      : buildPreservedRowsFromFeatures(params.features ?? [], params.originalHeaders);

  const rawOrigHeaders =
    params.originalHeaders && params.originalHeaders.length > 0
      ? params.originalHeaders
      : rows.length > 0
        ? Object.keys(rows[0])
        : [];
  const origHeaders = rawOrigHeaders.filter(
    (k) => !(GRMAS_ANALYSIS_COLUMNS as readonly string[]).includes(k)
  );

  const allHeaders = [...origHeaders, ...GRMAS_ANALYSIS_COLUMNS];
  const colIndexOf = (name: string) => allHeaders.indexOf(name);

  const statusCol = indexToColLetters(colIndexOf('GRMAS_Geo_Status'));
  const distCol = indexToColLetters(colIndexOf('GRMAS_Protected_Dist_km'));
  const bandCol = indexToColLetters(colIndexOf('GRMAS_Buffer_Risk_Band'));
  const baseCol = indexToColLetters(colIndexOf('GRMAS_Base_District_Risk'));
  const modCol = indexToColLetters(colIndexOf('GRMAS_Buffer_Modifier'));
  const scoreCol = indexToColLetters(colIndexOf('GRMAS_Composite_Risk_Score'));
  const classCol = indexToColLetters(colIndexOf('GRMAS_Risk_Classification'));

  const lastDataRow = Math.max(2, rows.length + 1);

  // Build Sheet 1: Analyzed_Data
  const sheet1RowsXml: string[] = [];
  const headerCells = allHeaders
    .map((h, cIdx) => xlsxInlineCell(`${indexToColLetters(cIdx)}1`, h, 1))
    .join('');
  sheet1RowsXml.push(`<row r="1" ht="22" customHeight="1">${headerCells}</row>`);

  rows.forEach((row, rIdx) => {
    const r = rIdx + 2;
    const cells: string[] = [];
    allHeaders.forEach((h, cIdx) => {
      const ref = `${indexToColLetters(cIdx)}${r}`;
      const val = row[h];

      if (h === 'GRMAS_Buffer_Risk_Band') {
        const formula = `IF(ISNUMBER(${distCol}${r}),IF(${distCol}${r}<=5,"0-5 km · High Risk",IF(${distCol}${r}<=10,"5-10 km · Medium Risk",">10 km · Low Risk")),"Unresolved")`;
        cells.push(xlsxFormulaCell(ref, formula, String(val ?? 'Unresolved'), 2, true));
      } else if (h === 'GRMAS_Buffer_Modifier') {
        const formula = `IF(ISNUMBER(${distCol}${r}),IF(${distCol}${r}<=5,15,IF(${distCol}${r}<=10,7.5,0)),0)`;
        cells.push(xlsxFormulaCell(ref, formula, typeof val === 'number' ? val : 0, 3, false));
      } else if (h === 'GRMAS_Composite_Risk_Score') {
        const formula = `IF(ISNUMBER(${baseCol}${r}),MIN(100,ROUND(${baseCol}${r}+${modCol}${r},1)),"")`;
        cells.push(
          xlsxFormulaCell(
            ref,
            formula,
            typeof val === 'number' ? val : '',
            3,
            typeof val !== 'number'
          )
        );
      } else if (h === 'GRMAS_Risk_Classification') {
        const formula = `IF(ISNUMBER(${scoreCol}${r}),IF(${scoreCol}${r}>=75,"Critical",IF(${scoreCol}${r}>=60,"High",IF(${scoreCol}${r}>=40,"Moderate","Low"))),"Unresolved")`;
        cells.push(xlsxFormulaCell(ref, formula, String(val ?? 'Unresolved'), 2, true));
      } else if (typeof val === 'number' && Number.isFinite(val)) {
        cells.push(xlsxNumCell(ref, val, 0));
      } else if (val !== null && val !== undefined && val !== '') {
        cells.push(xlsxInlineCell(ref, String(val), 0));
      }
    });
    sheet1RowsXml.push(`<row r="${r}">${cells.join('')}</row>`);
  });

  // Footer Formula Row on Sheet 1
  if (rows.length > 0) {
    const footerRow = lastDataRow + 2;
    const footerCells: string[] = [
      xlsxInlineCell(`A${footerRow}`, 'SUMMARY (EXCEL FORMULAS)', 1),
      xlsxFormulaCell(
        `${statusCol}${footerRow}`,
        `COUNTA(A2:A${lastDataRow})`,
        rows.length,
        4,
        false
      ),
      xlsxFormulaCell(
        `${distCol}${footerRow}`,
        `IFERROR(ROUND(AVERAGE(${distCol}2:${distCol}${lastDataRow}),2),0)`,
        null,
        3,
        false
      ),
      xlsxFormulaCell(
        `${baseCol}${footerRow}`,
        `IFERROR(ROUND(AVERAGE(${baseCol}2:${baseCol}${lastDataRow}),1),0)`,
        null,
        3,
        false
      ),
      xlsxFormulaCell(
        `${modCol}${footerRow}`,
        `IFERROR(ROUND(AVERAGE(${modCol}2:${modCol}${lastDataRow}),1),0)`,
        null,
        3,
        false
      ),
      xlsxFormulaCell(
        `${scoreCol}${footerRow}`,
        `IFERROR(ROUND(AVERAGE(${scoreCol}2:${scoreCol}${lastDataRow}),1),0)`,
        null,
        3,
        false
      ),
    ];
    sheet1RowsXml.push(`<row r="${footerRow}">${footerCells.join('')}</row>`);
  }

  const colWidthsXml = allHeaders
    .map((h, i) => {
      const w = Math.min(36, Math.max(14, h.length + 5));
      return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
    })
    .join('');

  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colWidthsXml}</cols>
  <sheetData>
    ${sheet1RowsXml.join('\n    ')}
  </sheetData>
</worksheet>`;

  // Build Sheet 2: Excel_Summary_Functions (COUNTIF, COUNTA, AVERAGE, AVERAGEIF, MIN, MAX, SUM)
  const s1Range = (col: string) => `Analyzed_Data!$${col}$2:$${col}$${lastDataRow}`;
  const sheet2Rows: string[] = [];
  let r2 = 1;
  const pushS2Row = (cells: string[], height?: number) => {
    const htAttr = height ? ` ht="${height}" customHeight="1"` : '';
    sheet2Rows.push(`<row r="${r2}"${htAttr}>${cells.join('')}</row>`);
    r2++;
  };

  pushS2Row(
    [xlsxInlineCell(`A${r2}`, `G-RMAS Automated Spatial Analysis — Excel Functions Summary`, 1)],
    24
  );
  pushS2Row([
    xlsxInlineCell(`A${r2}`, `Layer Name: ${params.datasetName}`, 0),
    xlsxInlineCell(`C${r2}`, `Generated: ${new Date().toISOString()}`, 0),
  ]);
  r2++; // Blank spacer row

  // Section 1: Core Spatial Metrics
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Core Spatial & Risk Metric', 1),
    xlsxInlineCell(`B${r2}`, 'Excel Formula Value', 1),
    xlsxInlineCell(`C${r2}`, 'Notes', 1),
  ]);
  const totalRowsRow = r2;
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Total Input Rows Preserved', 0),
    xlsxFormulaCell(`B${r2}`, `COUNTA(Analyzed_Data!$A$2:$A$${lastDataRow})`, rows.length, 4, false),
    xlsxInlineCell(`C${r2}`, '100% of original table rows retained', 0),
  ]);
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Valid Geo-Resolved Records', 0),
    xlsxFormulaCell(`B${r2}`, `COUNTIF(${s1Range(statusCol)},"Valid*")`, null, 4, false),
    xlsxInlineCell(`C${r2}`, 'Includes Valid & Valid (Shared Coord) 1:1 with fed growers', 0),
  ]);
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Duplicate / Unresolved Rows Flagged', 0),
    xlsxFormulaCell(`B${r2}`, `B${totalRowsRow}-B${totalRowsRow + 1}`, null, 4, false),
    xlsxInlineCell(`C${r2}`, 'Flagged in GRMAS_Geo_Status without data loss', 0),
  ]);
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Mean Distance to Protected Reserve (km)', 0),
    xlsxFormulaCell(`B${r2}`, `IFERROR(ROUND(AVERAGE(${s1Range(distCol)}),2),0)`, null, 3, false),
    xlsxInlineCell(`C${r2}`, 'Geodesic distance to nearest Park / Forest / Game Reserve', 0),
  ]);
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Minimum Distance to Protected Reserve (km)', 0),
    xlsxFormulaCell(`B${r2}`, `IFERROR(MIN(${s1Range(distCol)}),0)`, null, 3, false),
    xlsxInlineCell(`C${r2}`, 'Closest facility/site to a protected boundary', 0),
  ]);
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Mean Composite Risk Score (0-100)', 0),
    xlsxFormulaCell(`B${r2}`, `IFERROR(ROUND(AVERAGE(${s1Range(scoreCol)}),1),0)`, null, 3, false),
    xlsxInlineCell(`C${r2}`, 'District baseline + 0-5 / >5-10 / >10 km buffer modifier', 0),
  ]);
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Maximum Composite Risk Score (0-100)', 0),
    xlsxFormulaCell(`B${r2}`, `IFERROR(MAX(${s1Range(scoreCol)}),0)`, null, 3, false),
    xlsxInlineCell(`C${r2}`, 'Highest site-level composite risk', 0),
  ]);

  r2++; // Spacer

  // Section 2: Buffer Proximity Risk Bands
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Buffer Proximity Risk Band', 1),
    xlsxInlineCell(`B${r2}`, 'Site Count (COUNTIF)', 1),
    xlsxInlineCell(`C${r2}`, 'Share (%)', 1),
    xlsxInlineCell(`D${r2}`, 'Mean Composite Risk (AVERAGEIF)', 1),
  ]);
  const bufferLabels = [
    '0-5 km · High Risk',
    '5-10 km · Medium Risk',
    '>10 km · Low Risk',
    'Unresolved',
  ];
  bufferLabels.forEach((lbl) => {
    pushS2Row([
      xlsxInlineCell(`A${r2}`, lbl, 0),
      xlsxFormulaCell(`B${r2}`, `COUNTIF(${s1Range(bandCol)},"${lbl}")`, null, 4, false),
      xlsxFormulaCell(
        `C${r2}`,
        `IF($B$${totalRowsRow}>0,ROUND((B${r2}/$B$${totalRowsRow})*100,1),0)`,
        null,
        3,
        false
      ),
      xlsxFormulaCell(
        `D${r2}`,
        `IFERROR(ROUND(AVERAGEIF(${s1Range(bandCol)},"${lbl}",${s1Range(scoreCol)}),1),0)`,
        null,
        3,
        false
      ),
    ]);
  });

  r2++; // Spacer

  // Section 3: Composite Risk Classification Breakdown
  pushS2Row([
    xlsxInlineCell(`A${r2}`, 'Composite Risk Classification', 1),
    xlsxInlineCell(`B${r2}`, 'Site Count (COUNTIF)', 1),
    xlsxInlineCell(`C${r2}`, 'Share (%)', 1),
    xlsxInlineCell(`D${r2}`, 'Mean Protected Dist km (AVERAGEIF)', 1),
  ]);
  ['Critical', 'High', 'Moderate', 'Low', 'Unresolved'].forEach((cls) => {
    pushS2Row([
      xlsxInlineCell(`A${r2}`, cls, 0),
      xlsxFormulaCell(`B${r2}`, `COUNTIF(${s1Range(classCol)},"${cls}")`, null, 4, false),
      xlsxFormulaCell(
        `C${r2}`,
        `IF($B$${totalRowsRow}>0,ROUND((B${r2}/$B$${totalRowsRow})*100,1),0)`,
        null,
        3,
        false
      ),
      xlsxFormulaCell(
        `D${r2}`,
        `IFERROR(ROUND(AVERAGEIF(${s1Range(classCol)},"${cls}",${s1Range(distCol)}),2),0)`,
        null,
        3,
        false
      ),
    ]);
  });

  // Section 4: Original Numeric Columns Aggregated via Excel Functions
  const numericOrigCols = origHeaders.filter((h) =>
    rows.some((r) => typeof r[h] === 'number' && Number.isFinite(r[h] as number))
  );
  if (numericOrigCols.length > 0) {
    r2++;
    pushS2Row([
      xlsxInlineCell(`A${r2}`, 'Original Input Column (Numeric)', 1),
      xlsxInlineCell(`B${r2}`, 'SUM', 1),
      xlsxInlineCell(`C${r2}`, 'AVERAGE', 1),
      xlsxInlineCell(`D${r2}`, 'MIN', 1),
      xlsxInlineCell(`E${r2}`, 'MAX', 1),
    ]);
    numericOrigCols.forEach((colName) => {
      const colLet = indexToColLetters(colIndexOf(colName));
      const rng = s1Range(colLet);
      pushS2Row([
        xlsxInlineCell(`A${r2}`, colName, 0),
        xlsxFormulaCell(`B${r2}`, `IFERROR(ROUND(SUM(${rng}),2),0)`, null, 3, false),
        xlsxFormulaCell(`C${r2}`, `IFERROR(ROUND(AVERAGE(${rng}),2),0)`, null, 3, false),
        xlsxFormulaCell(`D${r2}`, `IFERROR(MIN(${rng}),0)`, null, 3, false),
        xlsxFormulaCell(`E${r2}`, `IFERROR(MAX(${rng}),0)`, null, 3, false),
      ]);
    });
  }

  const sheet2Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>
    <col min="1" max="1" width="40" customWidth="1"/>
    <col min="2" max="2" width="22" customWidth="1"/>
    <col min="3" max="3" width="18" customWidth="1"/>
    <col min="4" max="4" width="32" customWidth="1"/>
    <col min="5" max="5" width="18" customWidth="1"/>
  </cols>
  <sheetData>
    ${sheet2Rows.join('\n    ')}
  </sheetData>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="0.00"/>
  </numFmts>
  <fonts count="3">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF065F46"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="1" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Analyzed_Data" sheetId="1" r:id="rId1"/>
    <sheet name="Excel_Summary_Functions" sheetId="2" r:id="rId2"/>
  </sheets>
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('xl/workbook.xml', workbookXml);
  zip.file('xl/_rels/workbook.xml.rels', workbookRelsXml);
  zip.file('xl/styles.xml', stylesXml);
  zip.file('xl/worksheets/sheet1.xml', sheet1Xml);
  zip.file('xl/worksheets/sheet2.xml', sheet2Xml);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportDistrictRiskCsv(districts: ComputedDistrictRisk[]): string {
  const header = [
    'District_ID',
    'Region',
    'District',
    'Ecological_Zone',
    'Area_km2',
    'Perimeter_km',
    'Centroid_Lat',
    'Centroid_Lon',
    'UTM_Zone',
    'Composite_Risk_Score',
    'Risk_Level',
    'Dominant_Driver',
    'Flood_Risk',
    'Drought_Risk',
    'Forest_Degradation',
    'Agri_Vulnerability',
    'Water_Stress',
    'Protected_Pressure',
    'Forest_Cover_Pct',
    'NDVI_Mean',
    'Annual_Rain_mm',
    'Mean_Temp_C',
    'Uncertainty_Pct',
  ].join(',');

  const rows = districts.map((d) =>
    [
      d.id,
      `"${d.region}"`,
      `"${d.district}"`,
      `"${d.zone}"`,
      d.areaKm2,
      d.perimeterKm,
      d.centroid[0].toFixed(5),
      d.centroid[1].toFixed(5),
      `"${d.utmZone}"`,
      d.compositeScore,
      d.riskLevel,
      d.dominantDriver,
      d.indicators.floodRisk,
      d.indicators.droughtRisk,
      d.indicators.forestDegradation,
      d.indicators.agriculturalVulnerability,
      d.indicators.waterStress,
      d.indicators.protectedAreaPressure,
      d.indicators.forestCoverPct,
      d.indicators.ndviMean,
      d.indicators.meanAnnualRainMm,
      d.indicators.meanTempC,
      d.indicators.uncertaintyPct,
    ].join(',')
  );

  return [header, ...rows].join('\n');
}

export function exportWaypointsGpx(waypoints: Waypoint[]): string {
  const items = waypoints
    .map(
      (w) => `  <wpt lat="${w.lat}" lon="${w.lon}">
    <ele>${w.elevationM}</ele>
    <name>${escapeXml(w.name)}</name>
    <desc>${escapeXml(`${w.category} - ${w.districtName}, ${w.regionName}`)}</desc>
  </wpt>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="G-RMAS SMkombo GIS" xmlns="http://www.topografix.com/GPX/1/1">
${items}
</gpx>`;
}

export function exportDatasetAsGpx(dataset: DatasetRecord): string {
  const wpts: string[] = [];
  const trks: string[] = [];
  dataset.features.forEach((f, idx) => {
    const label = escapeXml(
      String(
        f.properties.grower_name ||
          f.properties.site_name ||
          f.properties.name ||
          f.properties.station_id ||
          `${dataset.name}_${idx + 1}`
      )
    );
    const desc = escapeXml(
      `District: ${f.properties._grmasDistrict ?? 'N/A'} | Risk: ${f.properties._grmasRiskLevel ?? 'N/A'} (${f.properties._grmasRiskScore ?? '-'}) | Buffer: ${f.properties._grmasBufferBand ?? 'N/A'}`
    );
    if (f.geometry.type === 'Point') {
      const [lon, lat] = f.geometry.coordinates;
      wpts.push(
        `  <wpt lat="${lat}" lon="${lon}">
    <name>${label}</name>
    <desc>${desc}</desc>
  </wpt>`
      );
    } else if (f.geometry.type === 'LineString' || f.geometry.type === 'Polygon') {
      const coords =
        f.geometry.type === 'LineString'
          ? f.geometry.coordinates
          : f.geometry.coordinates[0] ?? [];
      const pts = coords
        .map(([lon, lat]) => `      <trkpt lat="${lat}" lon="${lon}"></trkpt>`)
        .join('\n');
      trks.push(`  <trk>
    <name>${label}</name>
    <desc>${desc}</desc>
    <trkseg>
${pts}
    </trkseg>
  </trk>`);
    }
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="G-RMAS SMkombo GIS" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${escapeXml(dataset.name)}</name></metadata>
${wpts.join('\n')}
${trks.join('\n')}
</gpx>`;
}

export function exportDatasetAsKml(dataset: DatasetRecord): string {
  const placemarks = dataset.features
    .map((f, idx) => {
      const label = escapeXml(
        String(
          f.properties.grower_name ||
            f.properties.site_name ||
            f.properties.name ||
            f.properties.station_id ||
            `Site ${idx + 1}`
        )
      );
      const level = String(f.properties._grmasRiskLevel || 'Low');
      const styleId =
        level === 'Critical'
          ? '#riskCritical'
          : level === 'High'
            ? '#riskHigh'
            : level === 'Moderate'
              ? '#riskModerate'
              : '#riskLow';
      const desc = escapeXml(
        `District: ${f.properties._grmasDistrict ?? 'N/A'} (${f.properties._grmasRegion ?? 'N/A'}) | Score: ${f.properties._grmasRiskScore ?? '-'} (${level}) | Buffer: ${f.properties._grmasBufferBand ?? 'N/A'} | Nearest Protected: ${f.properties._grmasNearestProtected ?? 'N/A'} (${f.properties._grmasProtectedDistKm ?? '-'} km)`
      );
      let geomXml = '';
      if (f.geometry.type === 'Point') {
        const [lon, lat] = f.geometry.coordinates;
        geomXml = `<Point><coordinates>${lon},${lat},0</coordinates></Point>`;
      } else if (f.geometry.type === 'LineString') {
        const coordStr = f.geometry.coordinates.map(([lon, lat]) => `${lon},${lat},0`).join(' ');
        geomXml = `<LineString><tessellate>1</tessellate><coordinates>${coordStr}</coordinates></LineString>`;
      } else if (f.geometry.type === 'Polygon') {
        const coordStr = (f.geometry.coordinates[0] ?? [])
          .map(([lon, lat]) => `${lon},${lat},0`)
          .join(' ');
        geomXml = `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coordStr}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
      }
      return `    <Placemark>
      <name>${label}</name>
      <description>${desc}</description>
      <styleUrl>${styleId}</styleUrl>
      ${geomXml}
    </Placemark>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(dataset.name)}</name>
    <Style id="riskCritical"><IconStyle><color>ff1b1b99</color></IconStyle><LineStyle><color>ff1b1b99</color><width>2.5</width></LineStyle></Style>
    <Style id="riskHigh"><IconStyle><color>ff2626dc</color></IconStyle><LineStyle><color>ff2626dc</color><width>2.5</width></LineStyle></Style>
    <Style id="riskModerate"><IconStyle><color>ff0677d9</color></IconStyle><LineStyle><color>ff0677d9</color><width>2</width></LineStyle></Style>
    <Style id="riskLow"><IconStyle><color>ff4aa316</color></IconStyle><LineStyle><color>ff4aa316</color><width>2</width></LineStyle></Style>
${placemarks}
  </Document>
</kml>`;
}

export function exportNationalKml(
  districts: ComputedDistrictRisk[],
  rawDistrictGeoJson: DistrictFeature[],
  waypoints: Waypoint[]
): string {
  const distPlacemarks = rawDistrictGeoJson
    .map((d) => {
      const comp = districts.find((c) => c.id === d.properties.id);
      const coordStr = (d.geometry.coordinates[0] ?? [])
        .map(([lon, lat]) => `${lon},${lat},0`)
        .join(' ');
      return `    <Placemark>
      <name>${escapeXml(`${d.properties.district} (${d.properties.region})`)}</name>
      <description>${escapeXml(`Composite Risk: ${comp?.compositeScore ?? '-'} (${comp?.riskLevel ?? '-'}) | Area: ${comp?.areaKm2 ?? '-'} km²`)}</description>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>${coordStr}</coordinates></LinearRing></outerBoundaryIs></Polygon>
    </Placemark>`;
    })
    .join('\n');

  const wpPlacemarks = waypoints
    .map(
      (w) => `    <Placemark>
      <name>${escapeXml(w.name)}</name>
      <description>${escapeXml(`${w.category} - ${w.districtName}, ${w.regionName}`)}</description>
      <Point><coordinates>${w.lon},${w.lat},${w.elevationM}</coordinates></Point>
    </Placemark>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>G-RMAS Tanzania Risk &amp; Field Waypoints</name>
    <Folder><name>Tanzania Districts</name>
${distPlacemarks}
    </Folder>
    <Folder><name>Field Waypoints</name>
${wpPlacemarks}
    </Folder>
  </Document>
</kml>`;
}

export async function exportCompleteGrmasZip(params: {
  districts: ComputedDistrictRisk[];
  rawDistrictGeoJson: DistrictFeature[];
  waypoints: Waypoint[];
  reportHtml: string;
  mapPngBlob?: Blob;
  pptxBlob?: Blob;
}): Promise<Blob> {
  const zip = new JSZip();
  zip.file('tanzania_risk_summary.csv', exportDistrictRiskCsv(params.districts));
  zip.file(
    'tanzania_districts_risk.geojson',
    JSON.stringify(
      {
        type: 'FeatureCollection',
        features: params.rawDistrictGeoJson.map((f) => {
          const computed = params.districts.find((c) => c.id === f.properties.id);
          return {
            ...f,
            properties: {
              ...f.properties,
              computedRiskScore: computed?.compositeScore ?? null,
              riskLevel: computed?.riskLevel ?? null,
              areaKm2: computed?.areaKm2 ?? null,
            },
          };
        }),
      },
      null,
      2
    )
  );
  zip.file('tanzania_districts_and_waypoints.kml', exportNationalKml(params.districts, params.rawDistrictGeoJson, params.waypoints));
  zip.file('field_waypoints.gpx', exportWaypointsGpx(params.waypoints));
  zip.file('grmas_assessment_report.html', params.reportHtml);
  if (params.mapPngBlob) {
    zip.file('grmas_risk_buffer_map.png', params.mapPngBlob);
  }
  if (params.pptxBlob) {
    zip.file('grmas_detailed_tracking_presentation.pptx', params.pptxBlob);
  }
  zip.file(
    'METHODOLOGY_AND_CHANGELOG.txt',
    `G-RMAS Environmental Intelligence & GIS Risk Mapping System (Web Workstation v4.0.0)
Owner/Developer: SMkombo
Export Timestamp: ${new Date().toISOString()}
Coordinate System: WGS84 (EPSG:4326) with UTM Zones 35S/36S/37S projection support
Buffer Standard: 0–5 km High Risk | >5–10 km Medium Risk | >10 km Low Risk
Protected Features: National Parks, Forest Reserves, Game Reserves, Conservation Areas, Ramsar Wetlands & Marine Parks
Risk Engine: Reproducible weighted multi-criteria index across 6 environmental indicators.
`
  );
  return zip.generateAsync({ type: 'blob' });
}

const WGS84_PRJ_WKT =
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

function ensureClockwiseRing(ring: number[][]): number[][] {
  if (ring.length < 4) return ring;
  let signedArea2 = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    signedArea2 += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  }
  // ESRI Shapefile outer rings must be clockwise (positive shoelace with (x2-x1)*(y2+y1))
  return signedArea2 >= 0 ? ring : [...ring].reverse();
}

function encodeDbf(
  records: Array<{ name: string; kind: string; areaKm2: number; areaHa: number; perimKm: number; points: number }>
): Uint8Array {
  const fields = [
    { name: 'NAME', type: 'C', len: 48, dec: 0 },
    { name: 'KIND', type: 'C', len: 16, dec: 0 },
    { name: 'AREA_KM2', type: 'N', len: 14, dec: 4 },
    { name: 'AREA_HA', type: 'N', len: 14, dec: 2 },
    { name: 'PERIM_KM', type: 'N', len: 14, dec: 3 },
    { name: 'POINTS', type: 'N', len: 10, dec: 0 },
  ];
  const headerSize = 32 + fields.length * 32 + 1;
  const recordSize = 1 + fields.reduce((s, f) => s + f.len, 0);
  const totalBytes = headerSize + records.length * recordSize + 1;
  const buf = new Uint8Array(totalBytes);
  const view = new DataView(buf.buffer);
  const now = new Date();

  buf[0] = 3; // dBASE III
  buf[1] = now.getFullYear() - 1900;
  buf[2] = now.getMonth() + 1;
  buf[3] = now.getDate();
  view.setUint32(4, records.length, true);
  view.setUint16(8, headerSize, true);
  view.setUint16(10, recordSize, true);

  let offset = 32;
  for (const f of fields) {
    for (let i = 0; i < Math.min(10, f.name.length); i++) {
      buf[offset + i] = f.name.charCodeAt(i);
    }
    buf[offset + 11] = f.type.charCodeAt(0);
    buf[offset + 16] = f.len;
    buf[offset + 17] = f.dec;
    offset += 32;
  }
  buf[offset] = 0x0d;
  offset += 1;

  const writeAscii = (str: string, pos: number, len: number, rightAlign: boolean) => {
    const clean = str.replace(/[^\x20-\x7e]/g, ' ').slice(0, len);
    const padded = rightAlign ? clean.padStart(len, ' ') : clean.padEnd(len, ' ');
    for (let i = 0; i < len; i++) {
      buf[pos + i] = padded.charCodeAt(i);
    }
  };

  for (const rec of records) {
    buf[offset] = 0x20; // active record
    let pos = offset + 1;
    writeAscii(rec.name, pos, 48, false);
    pos += 48;
    writeAscii(rec.kind, pos, 16, false);
    pos += 16;
    writeAscii(rec.areaKm2.toFixed(4), pos, 14, true);
    pos += 14;
    writeAscii(rec.areaHa.toFixed(2), pos, 14, true);
    pos += 14;
    writeAscii(rec.perimKm.toFixed(3), pos, 14, true);
    pos += 14;
    writeAscii(String(Math.round(rec.points)), pos, 10, true);
    offset += recordSize;
  }
  buf[offset] = 0x1a; // EOF
  return buf;
}

/**
 * Exports one or more WGS84 Polygon features (e.g. digitized cluster polygons + unified outer boundary)
 * as a standards-compliant ESRI Shapefile ZIP bundle (.shp, .shx, .dbf, .prj) ready for QGIS & ArcGIS.
 */
export async function exportPolygonsAsShapefileZip(
  layerName: string,
  polygons: Array<{
    name: string;
    kind: string;
    ring: number[][];
    areaKm2: number;
    perimeterKm: number;
    pointCount: number;
  }>
): Promise<Blob> {
  const validPolys = polygons
    .map((p) => {
      const pts = p.ring.filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat));
      if (pts.length < 3) return null;
      const closed =
        pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
          ? pts
          : [...pts, pts[0]];
      return { ...p, ring: ensureClockwiseRing(closed) };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;

  const encodedRecords: Array<{ contentBytes: number; buf: Uint8Array }> = [];

  for (const poly of validPolys) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of poly.ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (minX < gMinX) gMinX = minX;
    if (maxX > gMaxX) gMaxX = maxX;
    if (minY < gMinY) gMinY = minY;
    if (maxY > gMaxY) gMaxY = maxY;

    const numParts = 1;
    const numPoints = poly.ring.length;
    const contentBytes = 4 + 32 + 4 + 4 + numParts * 4 + numPoints * 16;
    const recBuf = new Uint8Array(contentBytes);
    const dv = new DataView(recBuf.buffer);
    dv.setInt32(0, 5, true); // Shape Type 5 = Polygon
    dv.setFloat64(4, minX, true);
    dv.setFloat64(12, minY, true);
    dv.setFloat64(20, maxX, true);
    dv.setFloat64(28, maxY, true);
    dv.setInt32(36, numParts, true);
    dv.setInt32(40, numPoints, true);
    dv.setInt32(44, 0, true); // Part 0 starts at point 0
    let pOff = 48;
    for (const [x, y] of poly.ring) {
      dv.setFloat64(pOff, x, true);
      dv.setFloat64(pOff + 8, y, true);
      pOff += 16;
    }
    encodedRecords.push({ contentBytes, buf: recBuf });
  }

  if (!Number.isFinite(gMinX)) {
    gMinX = 0;
    gMaxX = 0;
    gMinY = 0;
    gMaxY = 0;
  }

  const totalShpBytes = 100 + encodedRecords.reduce((s, r) => s + 8 + r.contentBytes, 0);
  const totalShxBytes = 100 + encodedRecords.length * 8;
  const shp = new Uint8Array(totalShpBytes);
  const shx = new Uint8Array(totalShxBytes);
  const shpView = new DataView(shp.buffer);
  const shxView = new DataView(shx.buffer);

  const writeHeader = (view: DataView, byteLen: number) => {
    view.setInt32(0, 9994, false); // Big-endian file code
    view.setInt32(24, byteLen / 2, false); // Big-endian length in 16-bit words
    view.setInt32(28, 1000, true); // Version
    view.setInt32(32, 5, true); // Shape Type 5 = Polygon
    view.setFloat64(36, gMinX, true);
    view.setFloat64(44, gMinY, true);
    view.setFloat64(52, gMaxX, true);
    view.setFloat64(60, gMaxY, true);
  };

  writeHeader(shpView, totalShpBytes);
  writeHeader(shxView, totalShxBytes);

  let shpOff = 100;
  let shxOff = 100;
  encodedRecords.forEach((rec, idx) => {
    shxView.setInt32(shxOff, shpOff / 2, false);
    shxView.setInt32(shxOff + 4, rec.contentBytes / 2, false);
    shxOff += 8;

    shpView.setInt32(shpOff, idx + 1, false);
    shpView.setInt32(shpOff + 4, rec.contentBytes / 2, false);
    shp.set(rec.buf, shpOff + 8);
    shpOff += 8 + rec.contentBytes;
  });

  const dbf = encodeDbf(
    validPolys.map((p) => ({
      name: p.name,
      kind: p.kind,
      areaKm2: p.areaKm2,
      areaHa: Number((p.areaKm2 * 100).toFixed(2)),
      perimKm: p.perimeterKm,
      points: p.pointCount,
    }))
  );

  const slug =
    layerName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'grmas_polygon_boundary';

  const zip = new JSZip();
  zip.file(`${slug}.shp`, shp);
  zip.file(`${slug}.shx`, shx);
  zip.file(`${slug}.dbf`, dbf);
  zip.file(`${slug}.prj`, WGS84_PRJ_WKT);
  return zip.generateAsync({ type: 'blob' });
}

export interface TrackedWaypointExportItem {
  name: string;
  category: string;
  lat: number;
  lon: number;
  elevationM: number;
  districtName: string;
  regionName: string;
  notes: string;
  sourceFile?: string;
  timestamp?: string;
  sequence?: number;
  utm?: string;
  dms?: string;
  nearestProtected?: string;
  protectedDistKm?: number | null;
  bufferBand?: string;
}

export interface TrackedWaypointExportTrack {
  name: string;
  color: string;
  points: Array<{ lat: number; lon: number; elevationM?: number; timestamp?: string }>;
}

function encodePointDbf(records: TrackedWaypointExportItem[]): Uint8Array {
  const fields = [
    { name: 'NAME', type: 'C', len: 48, dec: 0 },
    { name: 'CATEGORY', type: 'C', len: 18, dec: 0 },
    { name: 'SOURCE', type: 'C', len: 32, dec: 0 },
    { name: 'DISTRICT', type: 'C', len: 28, dec: 0 },
    { name: 'REGION', type: 'C', len: 24, dec: 0 },
    { name: 'LAT', type: 'N', len: 14, dec: 6 },
    { name: 'LON', type: 'N', len: 14, dec: 6 },
    { name: 'ELEV_M', type: 'N', len: 10, dec: 1 },
    { name: 'SEQ', type: 'N', len: 8, dec: 0 },
  ];
  const headerSize = 32 + fields.length * 32 + 1;
  const recordSize = 1 + fields.reduce((s, f) => s + f.len, 0);
  const totalBytes = headerSize + records.length * recordSize + 1;
  const buf = new Uint8Array(totalBytes);
  const view = new DataView(buf.buffer);
  const now = new Date();

  buf[0] = 3;
  buf[1] = now.getFullYear() - 1900;
  buf[2] = now.getMonth() + 1;
  buf[3] = now.getDate();
  view.setUint32(4, records.length, true);
  view.setUint16(8, headerSize, true);
  view.setUint16(10, recordSize, true);

  let offset = 32;
  for (const f of fields) {
    for (let i = 0; i < Math.min(10, f.name.length); i++) {
      buf[offset + i] = f.name.charCodeAt(i);
    }
    buf[offset + 11] = f.type.charCodeAt(0);
    buf[offset + 16] = f.len;
    buf[offset + 17] = f.dec;
    offset += 32;
  }
  buf[offset] = 0x0d;
  offset += 1;

  const writeAscii = (str: string, pos: number, len: number, rightAlign: boolean) => {
    const clean = str.replace(/[^\x20-\x7e]/g, ' ').slice(0, len);
    const padded = rightAlign ? clean.padStart(len, ' ') : clean.padEnd(len, ' ');
    for (let i = 0; i < len; i++) {
      buf[pos + i] = padded.charCodeAt(i);
    }
  };

  records.forEach((rec, idx) => {
    buf[offset] = 0x20;
    let pos = offset + 1;
    writeAscii(rec.name || `WP_${idx + 1}`, pos, 48, false);
    pos += 48;
    writeAscii(rec.category || 'Sampling', pos, 18, false);
    pos += 18;
    writeAscii(rec.sourceFile || 'Registry', pos, 32, false);
    pos += 32;
    writeAscii(rec.districtName || '', pos, 28, false);
    pos += 28;
    writeAscii(rec.regionName || '', pos, 24, false);
    pos += 24;
    writeAscii(rec.lat.toFixed(6), pos, 14, true);
    pos += 14;
    writeAscii(rec.lon.toFixed(6), pos, 14, true);
    pos += 14;
    writeAscii((Number.isFinite(rec.elevationM) ? rec.elevationM : 0).toFixed(1), pos, 10, true);
    pos += 10;
    writeAscii(String(rec.sequence ?? idx + 1), pos, 8, true);
    offset += recordSize;
  });
  buf[offset] = 0x1a;
  return buf;
}

/**
 * Exports WGS84 Point waypoints as a standards-compliant ESRI Shapefile ZIP bundle (.shp, .shx, .dbf, .prj).
 */
export async function exportPointsAsShapefileZip(
  layerName: string,
  points: TrackedWaypointExportItem[]
): Promise<Blob> {
  const validPts = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;

  for (const p of validPts) {
    if (p.lon < gMinX) gMinX = p.lon;
    if (p.lon > gMaxX) gMaxX = p.lon;
    if (p.lat < gMinY) gMinY = p.lat;
    if (p.lat > gMaxY) gMaxY = p.lat;
  }
  if (!Number.isFinite(gMinX)) {
    gMinX = 0;
    gMaxX = 0;
    gMinY = 0;
    gMaxY = 0;
  }

  const contentBytes = 20; // 4 (shapeType=1) + 8 (X) + 8 (Y)
  const totalShpBytes = 100 + validPts.length * (8 + contentBytes);
  const totalShxBytes = 100 + validPts.length * 8;
  const shp = new Uint8Array(totalShpBytes);
  const shx = new Uint8Array(totalShxBytes);
  const shpView = new DataView(shp.buffer);
  const shxView = new DataView(shx.buffer);

  const writeHeader = (view: DataView, byteLen: number) => {
    view.setInt32(0, 9994, false);
    view.setInt32(24, byteLen / 2, false);
    view.setInt32(28, 1000, true);
    view.setInt32(32, 1, true); // Shape Type 1 = Point
    view.setFloat64(36, gMinX, true);
    view.setFloat64(44, gMinY, true);
    view.setFloat64(52, gMaxX, true);
    view.setFloat64(60, gMaxY, true);
  };

  writeHeader(shpView, totalShpBytes);
  writeHeader(shxView, totalShxBytes);

  let shpOff = 100;
  let shxOff = 100;
  validPts.forEach((p, idx) => {
    shxView.setInt32(shxOff, shpOff / 2, false);
    shxView.setInt32(shxOff + 4, contentBytes / 2, false);
    shxOff += 8;

    shpView.setInt32(shpOff, idx + 1, false);
    shpView.setInt32(shpOff + 4, contentBytes / 2, false);
    shpView.setInt32(shpOff + 8, 1, true); // Point
    shpView.setFloat64(shpOff + 12, p.lon, true);
    shpView.setFloat64(shpOff + 20, p.lat, true);
    shpOff += 8 + contentBytes;
  });

  const dbf = encodePointDbf(validPts);
  const slug =
    layerName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'terranova_waypoints';

  const zip = new JSZip();
  zip.file(`${slug}.shp`, shp);
  zip.file(`${slug}.shx`, shx);
  zip.file(`${slug}.dbf`, dbf);
  zip.file(`${slug}.prj`, WGS84_PRJ_WKT);
  return zip.generateAsync({ type: 'blob' });
}

export function exportTrackedWaypointsGpx(
  name: string,
  points: TrackedWaypointExportItem[],
  tracks: TrackedWaypointExportTrack[] = []
): string {
  const wptXml = points
    .map(
      (w) => `  <wpt lat="${w.lat}" lon="${w.lon}">
    <ele>${Number.isFinite(w.elevationM) ? w.elevationM : 0}</ele>${w.timestamp ? `\n    <time>${escapeXml(w.timestamp)}</time>` : ''}
    <name>${escapeXml(w.name)}</name>
    <type>${escapeXml(w.category)}</type>
    <desc>${escapeXml(`${w.category} | ${w.districtName}, ${w.regionName}${w.sourceFile ? ` | Source: ${w.sourceFile}` : ''}${w.notes ? ` | ${w.notes}` : ''}`)}</desc>
  </wpt>`
    )
    .join('\n');

  const trkXml = tracks
    .filter((t) => t.points.length >= 2)
    .map((t) => {
      const trkpts = t.points
        .map(
          (pt) =>
            `      <trkpt lat="${pt.lat}" lon="${pt.lon}">${pt.elevationM != null ? `<ele>${pt.elevationM}</ele>` : ''}${pt.timestamp ? `<time>${escapeXml(pt.timestamp)}</time>` : ''}</trkpt>`
        )
        .join('\n');
      return `  <trk>
    <name>${escapeXml(t.name)}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="TerraNova Intelligence GIS" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${escapeXml(name)}</name><time>${new Date().toISOString()}</time></metadata>
${wptXml}
${trkXml}
</gpx>`;
}

function hexToKmlColor(hex: string, alpha = 'ff'): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return `${alpha}065f46`;
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `${alpha}${b}${g}${r}`.toLowerCase();
}

export function exportTrackedWaypointsKml(
  name: string,
  points: TrackedWaypointExportItem[],
  tracks: TrackedWaypointExportTrack[] = []
): string {
  const bySource = new Map<string, TrackedWaypointExportItem[]>();
  for (const pt of points) {
    const src = pt.sourceFile || 'Waypoints';
    const list = bySource.get(src) ?? [];
    list.push(pt);
    bySource.set(src, list);
  }

  const foldersXml = Array.from(bySource.entries())
    .map(([srcName, list]) => {
      const pms = list
        .map(
          (w) => `      <Placemark>
        <name>${escapeXml(w.name)}</name>
        <description>${escapeXml(`${w.category} | ${w.districtName}, ${w.regionName}${w.nearestProtected ? ` | Nearest Protected: ${w.nearestProtected} (${w.protectedDistKm ?? '-'} km)` : ''}${w.notes ? ` | ${w.notes}` : ''}`)}</description>
        <Point><coordinates>${w.lon},${w.lat},${Number.isFinite(w.elevationM) ? w.elevationM : 0}</coordinates></Point>
      </Placemark>`
        )
        .join('\n');
      return `    <Folder>
      <name>${escapeXml(srcName)}</name>
${pms}
    </Folder>`;
    })
    .join('\n');

  const trackStyles = tracks
    .map(
      (t, i) =>
        `    <Style id="trkStyle_${i}"><LineStyle><color>${hexToKmlColor(t.color, 'ee')}</color><width>3</width></LineStyle></Style>`
    )
    .join('\n');

  const trackPlacemarks = tracks
    .map((t, i) => {
      if (t.points.length < 2) return '';
      const coords = t.points.map((p) => `${p.lon},${p.lat},${p.elevationM ?? 0}`).join(' ');
      return `      <Placemark>
        <name>${escapeXml(`${t.name} (Track)`)}</name>
        <styleUrl>#trkStyle_${i}</styleUrl>
        <LineString><tessellate>1</tessellate><coordinates>${coords}</coordinates></LineString>
      </Placemark>`;
    })
    .filter(Boolean)
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(name)}</name>
${trackStyles}
${foldersXml}
${trackPlacemarks ? `    <Folder>\n      <name>Tracking Paths</name>\n${trackPlacemarks}\n    </Folder>` : ''}
  </Document>
</kml>`;
}

export async function exportTrackedWaypointsKmz(
  name: string,
  points: TrackedWaypointExportItem[],
  tracks: TrackedWaypointExportTrack[] = []
): Promise<Blob> {
  const zip = new JSZip();
  zip.file('doc.kml', exportTrackedWaypointsKml(name, points, tracks));
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.google-earth.kmz',
  });
}

export function exportTrackedWaypointsGeoJson(
  name: string,
  points: TrackedWaypointExportItem[],
  tracks: TrackedWaypointExportTrack[] = []
): string {
  const pointFeatures = points.map((w, idx) => ({
    type: 'Feature' as const,
    properties: {
      name: w.name,
      category: w.category,
      sourceFile: w.sourceFile ?? 'Waypoints',
      sequence: w.sequence ?? idx + 1,
      elevationM: w.elevationM,
      district: w.districtName,
      region: w.regionName,
      utm: w.utm ?? '',
      dms: w.dms ?? '',
      nearestProtected: w.nearestProtected ?? null,
      protectedDistKm: w.protectedDistKm ?? null,
      bufferBand: w.bufferBand ?? null,
      timestamp: w.timestamp ?? null,
      notes: w.notes,
    },
    geometry: {
      type: 'Point' as const,
      coordinates: [w.lon, w.lat],
    },
  }));

  const trackFeatures = tracks
    .filter((t) => t.points.length >= 2)
    .map((t) => ({
      type: 'Feature' as const,
      properties: {
        name: `${t.name} Track`,
        featureType: 'TrackingPath',
        color: t.color,
        pointCount: t.points.length,
      },
      geometry: {
        type: 'LineString' as const,
        coordinates: t.points.map((p) => [p.lon, p.lat]),
      },
    }));

  return JSON.stringify(
    {
      type: 'FeatureCollection',
      name,
      generatedAt: new Date().toISOString(),
      features: [...pointFeatures, ...trackFeatures],
    },
    null,
    2
  );
}

/**
 * Universal multi-format file parser for Waypoint Entry & Tracking.
 * Supports GPX, KML, KMZ, GeoJSON, JSON (FeatureCollection, Feature, or plain coordinate array),
 * CSV, TSV, TXT (tabular or plain coordinate list), Excel (.xlsx), ESRI Shapefile (.zip), and WKT (.wkt).
 */
export async function parseAnyWaypointFile(
  file: File,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[] = [],
  removeDuplicates = false,
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache?: Record<string, ClimateObservation>
): Promise<ImportPreviewResult> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.xlsx')) {
    const buf = await file.arrayBuffer();
    return parseXlsxFile(
      buf,
      file.name,
      districts,
      removeDuplicates,
      protectedAreas,
      weights,
      thresholds,
      climateCache
    );
  }

  if (lower.endsWith('.kmz')) {
    const buf = await file.arrayBuffer();
    return parseKmzFile(
      buf,
      file.name,
      districts,
      removeDuplicates,
      protectedAreas,
      weights,
      thresholds,
      climateCache
    );
  }

  if (lower.endsWith('.zip')) {
    const buf = await file.arrayBuffer();
    // Auto-detect whether the ZIP contains a .shp, .kml, .gpx, .geojson, or .csv
    const zip = await JSZip.loadAsync(buf);
    const entries = Object.keys(zip.files).filter((k) => !zip.files[k].dir);
    if (entries.some((k) => k.toLowerCase().endsWith('.shp'))) {
      return parseShapefileZip(
        buf,
        file.name,
        districts,
        protectedAreas,
        weights,
        thresholds,
        climateCache
      );
    }
    const kmlEntry = entries.find((k) => k.toLowerCase().endsWith('.kml'));
    if (kmlEntry) {
      const text = await zip.file(kmlEntry)!.async('string');
      return parseKmlText(
        text,
        file.name,
        districts,
        removeDuplicates,
        protectedAreas,
        weights,
        thresholds,
        climateCache,
        'KMZ'
      );
    }
    const gpxEntry = entries.find((k) => k.toLowerCase().endsWith('.gpx'));
    if (gpxEntry) {
      const text = await zip.file(gpxEntry)!.async('string');
      return parseGpxText(
        text,
        file.name,
        districts,
        removeDuplicates,
        protectedAreas,
        weights,
        thresholds,
        climateCache
      );
    }
    const geoEntry = entries.find(
      (k) => k.toLowerCase().endsWith('.geojson') || k.toLowerCase().endsWith('.json')
    );
    if (geoEntry) {
      const text = await zip.file(geoEntry)!.async('string');
      return parseGeoJsonText(
        text,
        file.name,
        districts,
        removeDuplicates,
        protectedAreas,
        weights,
        thresholds,
        climateCache
      );
    }
    const csvEntry = entries.find(
      (k) => k.toLowerCase().endsWith('.csv') || k.toLowerCase().endsWith('.tsv')
    );
    if (csvEntry) {
      const text = await zip.file(csvEntry)!.async('string');
      return parseCsvText(
        text,
        file.name,
        districts,
        removeDuplicates,
        protectedAreas,
        weights,
        thresholds,
        climateCache
      );
    }
    throw new Error(`ZIP archive "${file.name}" does not contain a supported GIS file (.shp, .kml, .gpx, .geojson, or .csv).`);
  }

  const text = await file.text();
  const trimmed = text.trim();

  if (lower.endsWith('.gpx') || trimmed.startsWith('<?xml') && /<gpx[\s>]/i.test(trimmed)) {
    return parseGpxText(
      text,
      file.name,
      districts,
      removeDuplicates,
      protectedAreas,
      weights,
      thresholds,
      climateCache
    );
  }

  if (lower.endsWith('.kml') || /<kml[\s>]/i.test(trimmed)) {
    return parseKmlText(
      text,
      file.name,
      districts,
      removeDuplicates,
      protectedAreas,
      weights,
      thresholds,
      climateCache,
      'KML'
    );
  }

  if (lower.endsWith('.wkt') || /^(POINT|LINESTRING|POLYGON)\s*\(/i.test(trimmed)) {
    return parseWktText(
      text,
      file.name,
      districts,
      protectedAreas,
      weights,
      thresholds,
      climateCache
    );
  }

  if (lower.endsWith('.geojson') || lower.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && (parsed.type === 'FeatureCollection' || parsed.type === 'Feature')) {
        return parseGeoJsonText(
          trimmed,
          file.name,
          districts,
          removeDuplicates,
          protectedAreas,
          weights,
          thresholds,
          climateCache
        );
      }
      // Support raw JSON arrays of objects (e.g. [{ name, lat, lon, elevation }, ...])
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.waypoints)
          ? parsed.waypoints
          : Array.isArray(parsed?.points)
            ? parsed.points
            : Array.isArray(parsed?.data)
              ? parsed.data
              : null;
      if (arr && arr.length > 0 && typeof arr[0] === 'object' && arr[0] !== null) {
        const headersSet = new Set<string>();
        const rows = arr.map((item: Record<string, unknown>) => {
          const r: Record<string, string | number | boolean | null> = {};
          for (const [k, v] of Object.entries(item)) {
            headersSet.add(k);
            r[k] =
              typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
                ? v
                : v == null
                  ? null
                  : JSON.stringify(v);
          }
          return r;
        });
        return processTabularRows(
          rows,
          [...headersSet],
          'CSV',
          file.name.replace(/\.[^.]+$/, ''),
          districts,
          removeDuplicates,
          protectedAreas,
          weights,
          thresholds,
          climateCache
        );
      }
    } catch {
      // Fall through to text/CSV parser if malformed JSON
    }
  }

  // Try tabular CSV/TSV/TXT first
  const csvResult = parseCsvText(
    text,
    file.name,
    districts,
    removeDuplicates,
    protectedAreas,
    weights,
    thresholds,
    climateCache
  );
  if (csvResult.validFeatures.length > 0) {
    return csvResult;
  }

  // Fallback: headerless coordinate lines in .txt/.csv (e.g. "WP1, -6.8142, 39.2435" or "-6.8142, 39.2435")
  const rawLines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const syntheticRows: Array<Record<string, string | number | boolean | null>> = [];
  rawLines.forEach((line, idx) => {
    const directPair = parseUniversalCoordinatePair(line);
    if (directPair) {
      syntheticRows.push({
        name: `Waypoint ${idx + 1}`,
        latitude: directPair.lat,
        longitude: directPair.lon,
        notes: line,
      });
      return;
    }
    // Check "Label, lat, lon" or "Label | lat, lon"
    const delim = detectDelimiter(line);
    const parts = parseCsvLine(line, delim);
    if (parts.length >= 2) {
      const rest = parts.slice(1).join(', ');
      const pairFromRest = parseUniversalCoordinatePair(rest);
      if (pairFromRest) {
        syntheticRows.push({
          name: parts[0] || `Waypoint ${idx + 1}`,
          latitude: pairFromRest.lat,
          longitude: pairFromRest.lon,
          notes: parts.slice(3).join(' ').trim() || '',
        });
      }
    }
  });

  if (syntheticRows.length > 0) {
    return processTabularRows(
      syntheticRows,
      ['name', 'latitude', 'longitude', 'notes'],
      'CSV',
      file.name.replace(/\.[^.]+$/, ''),
      districts,
      removeDuplicates,
      protectedAreas,
      weights,
      thresholds,
      climateCache
    );
  }

  return csvResult;
}


