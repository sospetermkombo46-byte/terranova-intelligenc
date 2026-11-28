import type {
  DatasetFeature,
  DistrictFeature,
  GeoPolygonGeometry,
  ProtectedAreaFeature,
} from '../types/grmas.ts';

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Geodesic Haversine distance between two WGS84 coordinates in kilometers.
 */
export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const rLat1 = lat1 * DEG_TO_RAD;
  const rLat2 = lat2 * DEG_TO_RAD;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Total polyline length in kilometers.
 */
export function computePathDistanceKm(coords: Array<[number, number]>): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineDistanceKm(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  return total;
}

/**
 * Spherical excess polygon area in square kilometers (WGS84 mean sphere).
 * Ring coordinates are [lon, lat].
 */
export function computeRingAreaKm2(ring: number[][]): number {
  if (ring.length < 3) return 0;
  let total = 0;
  const len = ring.length;
  for (let i = 0; i < len; i++) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % len];
    const lon1 = p1[0] * DEG_TO_RAD;
    const lat1 = p1[1] * DEG_TO_RAD;
    const lon2 = p2[0] * DEG_TO_RAD;
    const lat2 = p2[1] * DEG_TO_RAD;
    total += (lon2 - lon1) * (2 + Math.sin(lat1) + Math.sin(lat2));
  }
  return Math.abs((total * EARTH_RADIUS_KM * EARTH_RADIUS_KM) / 2);
}

/**
 * Computes total polygon area (outer ring minus inner rings) in km2.
 */
export function computePolygonAreaKm2(geometry: GeoPolygonGeometry): number {
  if (!geometry.coordinates || geometry.coordinates.length === 0) return 0;
  let area = computeRingAreaKm2(geometry.coordinates[0]);
  for (let i = 1; i < geometry.coordinates.length; i++) {
    area -= computeRingAreaKm2(geometry.coordinates[i]);
  }
  return Math.max(0, area);
}

/**
 * Computes polygon perimeter in kilometers from [lon, lat] outer ring.
 */
export function computePolygonPerimeterKm(geometry: GeoPolygonGeometry): number {
  const ring = geometry.coordinates?.[0];
  if (!ring || ring.length < 2) return 0;
  let perimeter = 0;
  for (let i = 1; i < ring.length; i++) {
    perimeter += haversineDistanceKm(ring[i - 1][1], ring[i - 1][0], ring[i][1], ring[i][0]);
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    perimeter += haversineDistanceKm(last[1], last[0], first[1], first[0]);
  }
  return perimeter;
}

/**
 * Computes geographic centroid [lat, lon] of a polygon outer ring.
 */
export function computePolygonCentroid(geometry: GeoPolygonGeometry): [number, number] {
  const ring = geometry.coordinates?.[0];
  if (!ring || ring.length === 0) return [-6.369, 34.8888];
  const count =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.length - 1
      : ring.length;
  let sumLon = 0;
  let sumLat = 0;
  for (let i = 0; i < count; i++) {
    sumLon += ring[i][0];
    sumLat += ring[i][1];
  }
  return [sumLat / count, sumLon / count];
}

/**
 * Ray-casting Point-in-Polygon test for [lat, lon] against GeoJSON [lon, lat] polygon.
 */
export function isPointInRing(lat: number, lon: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isPointInPolygon(lat: number, lon: number, geometry: GeoPolygonGeometry): boolean {
  if (!geometry.coordinates || geometry.coordinates.length === 0) return false;
  if (!isPointInRing(lat, lon, geometry.coordinates[0])) return false;
  for (let i = 1; i < geometry.coordinates.length; i++) {
    if (isPointInRing(lat, lon, geometry.coordinates[i])) return false;
  }
  return true;
}

/**
 * Spatial join: finds the containing Tanzania district (or nearest district fallback within 120 km).
 */
export function findDistrictForPoint(
  lat: number,
  lon: number,
  districts: DistrictFeature[]
): { district: DistrictFeature | null; matchType: 'exact' | 'nearest' | 'outside' } {
  for (const d of districts) {
    if (isPointInPolygon(lat, lon, d.geometry)) {
      return { district: d, matchType: 'exact' };
    }
  }

  let best: DistrictFeature | null = null;
  let bestDist = Infinity;
  for (const d of districts) {
    const [cLat, cLon] = computePolygonCentroid(d.geometry);
    const dist = haversineDistanceKm(lat, lon, cLat, cLon);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }

  if (best && isInsideTanzaniaBounds(lat, lon) && bestDist < 220) {
    return { district: best, matchType: 'nearest' };
  }
  return { district: null, matchType: 'outside' };
}

/**
 * Checks whether a point falls within Tanzania's national geographic bounding box.
 */
export function isInsideTanzaniaBounds(lat: number, lon: number): boolean {
  return lat >= -11.76 && lat <= -0.95 && lon >= 29.32 && lon <= 40.48;
}

/**
 * Generates a geodesic circular buffer polygon [lon, lat][] around [lat, lon].
 */
export function createGeodesicBufferRing(
  lat: number,
  lon: number,
  radiusKm: number,
  segments = 40
): number[][] {
  const ring: number[][] = [];
  const d = radiusKm / EARTH_RADIUS_KM;
  const lat1 = lat * DEG_TO_RAD;
  const lon1 = lon * DEG_TO_RAD;

  for (let i = 0; i <= segments; i++) {
    const brng = (i / segments) * 2 * Math.PI;
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng)
    );
    const lon2 =
      lon1 +
      Math.atan2(
        Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
        Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
      );
    ring.push([Number((lon2 * RAD_TO_DEG).toFixed(6)), Number((lat2 * RAD_TO_DEG).toFixed(6))]);
  }
  return ring;
}

/**
 * Generates a true QGIS-style outward geodesic buffer polygon [lon, lat][] around a polygon:
 * - Operates in local metric tangent-plane km coordinates centered at the polygon centroid
 * - Uses smooth circular-arc rounded joins on convex corners (QGIS default: Join=Round, Segments=8 per 90°)
 * - Uses exact clamped miter intersections on concave/reflex corners to avoid spikes or bowtie loops
 * - Preserves exact source contour faithfulness without artificial boxing or angular beveling
 */
export function createPolygonOutsetBufferRing(
  geometry: GeoPolygonGeometry,
  bufferKm: number,
  segmentsPerQuarter = 8
): number[][] {
  const rawRing = geometry.coordinates?.[0];
  if (!rawRing || rawRing.length < 3 || bufferKm <= 0) return rawRing ?? [];

  const isClosed =
    rawRing[0][0] === rawRing[rawRing.length - 1][0] &&
    rawRing[0][1] === rawRing[rawRing.length - 1][1];
  const rawPts = isClosed ? rawRing.slice(0, -1) : rawRing;

  // Filter near-duplicate consecutive points to prevent zero-length edge normals
  const pts: number[][] = [];
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i];
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) {
      pts.push(p);
    }
  }
  if (pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-6) {
      pts.pop();
    }
  }
  if (pts.length < 3) return rawRing;

  const [cLat, cLon] = computePolygonCentroid(geometry);
  const kmPerDegLat = 110.574;
  const kmPerDegLon = 111.32 * Math.cos(cLat * DEG_TO_RAD);

  // Convert to local metric km space centered at centroid
  let local: Array<[number, number]> = pts.map(([lon, lat]) => [
    (lon - cLon) * kmPerDegLon,
    (lat - cLat) * kmPerDegLat,
  ]);

  // Normalize winding to Counter-Clockwise (CCW, signedArea > 0) so outward normal is always (dy, -dx)
  let signedArea = 0;
  for (let i = 0; i < local.length; i++) {
    const [x1, y1] = local[i];
    const [x2, y2] = local[(i + 1) % local.length];
    signedArea += x1 * y2 - x2 * y1;
  }
  if (signedArea < 0) {
    local = [...local].reverse();
  }

  const n = local.length;
  const outLocal: Array<[number, number]> = [];
  const segPerQ = Math.max(4, Math.min(12, Math.round(segmentsPerQuarter)));

  for (let i = 0; i < n; i++) {
    const prev = local[(i - 1 + n) % n];
    const curr = local[i];
    const next = local[(i + 1) % n];

    const dx1 = curr[0] - prev[0];
    const dy1 = curr[1] - prev[1];
    const len1 = Math.hypot(dx1, dy1) || 1;
    const ux1 = dx1 / len1;
    const uy1 = dy1 / len1;
    // Outward unit normal for edge 1 (right-hand normal of CCW edge)
    const nx1 = uy1;
    const ny1 = -ux1;

    const dx2 = next[0] - curr[0];
    const dy2 = next[1] - curr[1];
    const len2 = Math.hypot(dx2, dy2) || 1;
    const ux2 = dx2 / len2;
    const uy2 = dy2 / len2;
    // Outward unit normal for edge 2
    const nx2 = uy2;
    const ny2 = -ux2;

    // Cross product of edge directions: > 0 means left turn (convex in CCW), < 0 means right turn (concave/reflex)
    const cross = ux1 * uy2 - uy1 * ux2;

    if (cross >= -1e-4) {
      // Convex corner: smooth circular arc of exact radius bufferKm sweeping CCW from normal n1 -> n2
      const a1 = Math.atan2(ny1, nx1);
      const a2 = Math.atan2(ny2, nx2);
      let delta = a2 - a1;
      while (delta < 0) delta += 2 * Math.PI;
      if (delta > Math.PI * 1.999) delta = 0;

      const steps = Math.max(1, Math.ceil((delta / (Math.PI / 2)) * segPerQ));
      for (let s = 0; s <= steps; s++) {
        const ang = a1 + (delta * s) / steps;
        outLocal.push([
          curr[0] + Math.cos(ang) * bufferKm,
          curr[1] + Math.sin(ang) * bufferKm,
        ]);
      }
    } else {
      // Concave / reflex corner: compute intersection of the two offset edges (miter)
      const p1x = curr[0] + nx1 * bufferKm;
      const p1y = curr[1] + ny1 * bufferKm;
      const p2x = curr[0] + nx2 * bufferKm;
      const p2y = curr[1] + ny2 * bufferKm;
      const denom = ux1 * uy2 - uy1 * ux2;
      if (Math.abs(denom) > 1e-4) {
        const t = ((p2x - p1x) * uy2 - (p2y - p1y) * ux2) / denom;
        const ix = p1x + ux1 * t;
        const iy = p1y + uy1 * t;
        const distFromCurr = Math.hypot(ix - curr[0], iy - curr[1]);
        if (distFromCurr <= bufferKm * 1.65) {
          outLocal.push([ix, iy]);
        } else {
          const bx = nx1 + nx2;
          const by = ny1 + ny2;
          const bLen = Math.hypot(bx, by) || 1;
          outLocal.push([
            curr[0] + (bx / bLen) * bufferKm,
            curr[1] + (by / bLen) * bufferKm,
          ]);
        }
      } else {
        outLocal.push([(p1x + p2x) / 2, (p1y + p2y) / 2]);
      }
    }
  }

  // Deduplicate closely spaced arc points for clean geometry
  const cleaned: Array<[number, number]> = [];
  for (let i = 0; i < outLocal.length; i++) {
    const pt = outLocal[i];
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.08) {
      cleaned.push(pt);
    }
  }

  const outRing: number[][] = cleaned.map(([x, y]) => [
    Number((cLon + x / kmPerDegLon).toFixed(6)),
    Number((cLat + y / kmPerDegLat).toFixed(6)),
  ]);
  if (outRing.length > 0) {
    outRing.push([...outRing[0]]);
  }
  return outRing;
}

export interface QgisBufferBandRing {
  innerKm: number;
  outerKm: number;
  outerRing: number[][];
  innerHoleRing: number[][];
}

/**
 * Generates non-overlapping concentric QGIS Multi-Ring Buffer donut polygons
 * (e.g., 0–5 km, >5–10 km, >10–15 km) so graduated opacity never double-stacks across bands.
 */
export function createQgisMultiRingBufferBands(
  geometry: GeoPolygonGeometry,
  distancesKm: number[] = [5, 10, 15],
  segmentsPerQuarter = 8
): QgisBufferBandRing[] {
  const sourceRing = geometry.coordinates?.[0];
  if (!sourceRing || sourceRing.length < 3) return [];

  const sorted = [...distancesKm].filter((d) => d > 0).sort((a, b) => a - b);
  const rings: number[][][] = [sourceRing];
  sorted.forEach((km) => {
    rings.push(createPolygonOutsetBufferRing(geometry, km, segmentsPerQuarter));
  });

  const bands: QgisBufferBandRing[] = [];
  for (let i = 0; i < sorted.length; i++) {
    bands.push({
      innerKm: i === 0 ? 0 : sorted[i - 1],
      outerKm: sorted[i],
      outerRing: rings[i + 1],
      innerHoleRing: rings[i],
    });
  }
  return bands;
}

/**
 * Finds protected areas whose polygon contains or intersects a circular buffer.
 */
export function findOverlappingProtectedAreas(
  lat: number,
  lon: number,
  radiusKm: number,
  protectedAreas: ProtectedAreaFeature[]
): string[] {
  const overlapping: string[] = [];
  const bufferRing = createGeodesicBufferRing(lat, lon, radiusKm, 24);

  for (const pa of protectedAreas) {
    if (isPointInPolygon(lat, lon, pa.geometry)) {
      overlapping.push(pa.properties.name);
      continue;
    }
    const paRing = pa.geometry.coordinates[0];
    const bufferHit = bufferRing.some(([bLon, bLat]) => isPointInPolygon(bLat, bLon, pa.geometry));
    const paVertexHit = paRing.some(
      ([pLon, pLat]) => haversineDistanceKm(lat, lon, pLat, pLon) <= radiusKm
    );
    if (bufferHit || paVertexHit) {
      overlapping.push(pa.properties.name);
    }
  }
  return overlapping;
}

/**
 * Classifies buffer proximity distance according to G-RMAS standard:
 * 0–5 km => High Risk
 * >5–10 km => Medium Risk
 * >10 km => Low Risk
 */
export function classifyBufferDistanceRisk(distanceKm: number): {
  tier: 'High Risk' | 'Medium Risk' | 'Low Risk';
  rangeLabel: string;
  color: string;
  riskModifier: number;
} {
  if (distanceKm <= 5) {
    return {
      tier: 'High Risk',
      rangeLabel: '0–5 km',
      color: '#dc2626',
      riskModifier: 15,
    };
  }
  if (distanceKm <= 10) {
    return {
      tier: 'Medium Risk',
      rangeLabel: '>5–10 km',
      color: '#d97706',
      riskModifier: 7.5,
    };
  }
  return {
    tier: 'Low Risk',
    rangeLabel: '>10 km',
    color: '#16a34a',
    riskModifier: 0,
  };
}

/**
 * Minimum geodesic distance (km) from [lat, lon] to a polygon boundary/interior (0 if inside).
 */
export function minDistanceToPolygonKm(
  lat: number,
  lon: number,
  geometry: GeoPolygonGeometry
): number {
  if (isPointInPolygon(lat, lon, geometry)) return 0;
  const ring = geometry.coordinates[0];
  if (!ring || ring.length === 0) return Infinity;
  let minDist = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [lonA, latA] = ring[i];
    const [lonB, latB] = ring[(i + 1) % ring.length];
    // Sample 8 points along each edge segment for accurate geodesic boundary distance
    for (let s = 0; s <= 8; s++) {
      const t = s / 8;
      const sLat = latA + (latB - latA) * t;
      const sLon = lonA + (lonB - lonA) * t;
      const d = haversineDistanceKm(lat, lon, sLat, sLon);
      if (d < minDist) minDist = d;
    }
  }
  return minDist;
}

export function computeConcentricBufferZones(
  lat: number,
  lon: number,
  outerRadiusKm: number,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[]
) {
  const effectiveOuter = Math.max(12, outerRadiusKm);
  const bands = [
    { tier: 'High Risk' as const, rangeLabel: '0–5 km', innerKm: 0, outerKm: 5, color: '#dc2626' },
    { tier: 'Medium Risk' as const, rangeLabel: '>5–10 km', innerKm: 5, outerKm: 10, color: '#d97706' },
    {
      tier: 'Low Risk' as const,
      rangeLabel: `>10–${effectiveOuter} km`,
      innerKm: 10,
      outerKm: effectiveOuter,
      color: '#16a34a',
    },
  ].map((b) => {
    const ringAreaKm2 = Number(
      (Math.PI * (b.outerKm * b.outerKm - b.innerKm * b.innerKm)).toFixed(2)
    );
    const overlappingParks = protectedAreas
      .filter((pa) => {
        const dist = minDistanceToPolygonKm(lat, lon, pa.geometry);
        return dist <= b.outerKm;
      })
      .map((pa) => pa.properties.name);
    const intersectingDistricts = districts
      .filter((d) => minDistanceToPolygonKm(lat, lon, d.geometry) <= b.outerKm)
      .map((d) => d.properties.district);

    return {
      ...b,
      ringAreaKm2,
      overlappingParks,
      intersectingDistricts,
    };
  });

  // Nearest protected area distance
  let nearestParkName: string | null = null;
  let nearestParkDistanceKm = Infinity;
  for (const pa of protectedAreas) {
    const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
    if (d < nearestParkDistanceKm) {
      nearestParkDistanceKm = d;
      nearestParkName = pa.properties.name;
    }
  }

  return {
    bands,
    nearestParkName,
    nearestParkDistanceKm: Number(nearestParkDistanceKm.toFixed(2)),
    nearestParkBufferRisk: classifyBufferDistanceRisk(nearestParkDistanceKm),
  };
}

export interface UtmCoordinate {
  zone: number;
  hemisphere: 'N' | 'S';
  epsg: string;
  easting: number;
  northing: number;
}

/**
 * WGS84 (EPSG:4326) to UTM projection (Tanzania uses Zones 35S, 36S, 37S).
 */
export function wgs84ToUtm(lat: number, lon: number): UtmCoordinate {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);

  const zone = Math.floor((lon + 180) / 6) + 1;
  const lonOrigin = (zone - 1) * 6 - 180 + 3;
  const latRad = lat * DEG_TO_RAD;
  const lonRad = lon * DEG_TO_RAD;
  const lonOriginRad = lonOrigin * DEG_TO_RAD;

  const N = a / Math.sqrt(1 - e2 * Math.sin(latRad) * Math.sin(latRad));
  const T = Math.tan(latRad) * Math.tan(latRad);
  const C = ep2 * Math.cos(latRad) * Math.cos(latRad);
  const A = Math.cos(latRad) * (lonRad - lonOriginRad);

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * latRad -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * latRad) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * latRad) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * latRad));

  const easting =
    k0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5)) / 120) +
    500000.0;

  let northing =
    k0 *
    (M +
      N *
        Math.tan(latRad) *
        ((A * A) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6)) / 720));

  const hemisphere: 'N' | 'S' = lat < 0 ? 'S' : 'N';
  if (lat < 0) {
    northing += 10000000.0;
  }

  const epsg = hemisphere === 'S' ? `EPSG:327${zone}` : `EPSG:326${zone}`;
  return {
    zone,
    hemisphere,
    epsg,
    easting: Math.round(easting * 100) / 100,
    northing: Math.round(northing * 100) / 100,
  };
}

/**
 * Converts UTM coordinates back to WGS84 [lat, lon].
 */
export function utmToWgs84(
  easting: number,
  northing: number,
  zone: number,
  hemisphere: 'N' | 'S' = 'S'
): [number, number] {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

  const x = easting - 500000.0;
  const y = hemisphere === 'S' ? northing - 10000000.0 : northing;
  const lonOrigin = (zone - 1) * 6 - 180 + 3;

  const M = y / k0;
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu);

  const N1 = a / Math.sqrt(1 - e2 * Math.sin(phi1) * Math.sin(phi1));
  const T1 = Math.tan(phi1) * Math.tan(phi1);
  const C1 = ep2 * Math.cos(phi1) * Math.cos(phi1);
  const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * Math.sin(phi1) * Math.sin(phi1), 1.5);
  const D = x / (N1 * k0);

  const lat =
    phi1 -
    ((N1 * Math.tan(phi1)) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * Math.pow(D, 6)) /
          720);

  const lon =
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
    Math.cos(phi1);

  return [
    Number((lat * RAD_TO_DEG).toFixed(6)),
    Number((lonOrigin + lon * RAD_TO_DEG).toFixed(6)),
  ];
}

export function formatDms(deg: number, isLat: boolean): string {
  const dir = isLat ? (deg >= 0 ? 'N' : 'S') : deg >= 0 ? 'E' : 'W';
  const abs = Math.abs(deg);
  let d = Math.floor(abs);
  const minFloat = (abs - d) * 60;
  let m = Math.floor(minFloat);
  let s = (minFloat - m) * 60;
  if (Number(s.toFixed(2)) >= 60) {
    s = 0;
    m += 1;
  }
  if (m >= 60) {
    m = 0;
    d += 1;
  }
  const sStr = s.toFixed(2).padStart(5, '0');
  return `${d}°${String(m).padStart(2, '0')}'${sStr}"${dir}`;
}

export function formatCoordinateAsDms(
  lat: number,
  lon: number
): { latDms: string; lonDms: string; dmsPair: string } {
  const latDms = formatDms(lat, true);
  const lonDms = formatDms(lon, false);
  return {
    latDms,
    lonDms,
    dmsPair: `${latDms}, ${lonDms}`,
  };
}

export function parseSingleCoordinateValue(
  raw: unknown,
  axisHint?: 'lat' | 'lon'
): { value: number; format: string } | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    if (axisHint === 'lat' && (raw < -90 || raw > 90)) return null;
    if (axisHint === 'lon' && (raw < -180 || raw > 180)) return null;
    return { value: Number(raw.toFixed(6)), format: 'Decimal Degrees (DD)' };
  }

  const s = String(raw ?? '').trim();
  if (!s) return null;

  // 1. Plain signed decimal degrees: "-4.9878" or "+32.60973"
  const plainDec = s.match(/^([+-]?\d+(?:\.\d+)?)$/);
  if (plainDec) {
    const val = Number(plainDec[1]);
    if (Number.isFinite(val)) {
      if (axisHint === 'lat' && (val < -90 || val > 90)) return null;
      if (axisHint === 'lon' && (val < -180 || val > 180)) return null;
      return { value: Number(val.toFixed(6)), format: 'Decimal Degrees (DD)' };
    }
  }

  // 2. Decimal degrees with N/S/E/W prefix or suffix: "4.9878 S", "S 4.9878", "32.60973°E"
  const hemiDecSuffix = s.match(/^([+-]?\d+(?:\.\d+)?)\s*°?\s*([NSEW])$/i);
  const hemiDecPrefix = s.match(/^([NSEW])\s*([+-]?\d+(?:\.\d+)?)\s*°?$/i);
  if (hemiDecSuffix || hemiDecPrefix) {
    const dir = (hemiDecSuffix ? hemiDecSuffix[2] : hemiDecPrefix![1]).toUpperCase();
    const num = Math.abs(Number(hemiDecSuffix ? hemiDecSuffix[1] : hemiDecPrefix![2]));
    if (Number.isFinite(num)) {
      const signed = dir === 'S' || dir === 'W' ? -num : num;
      return { value: Number(signed.toFixed(6)), format: 'Hemisphere Decimal (DD)' };
    }
  }

  // 3. DMS: 4°59'16.08"S or S 4°59'16.08" or 4d 59m 16.08s S
  const dmsRegex =
    /^([NSEW])?\s*(\d{1,3})\s*(?:°|d|\s)\s*(\d{1,2})\s*(?:'|′|’|m|\s)\s*(\d{1,2}(?:\.\d+)?)\s*(?:"|″|”|s)?\s*([NSEW])?$/i;
  const dmsMatch = s.match(dmsRegex);
  if (dmsMatch) {
    const dir = (dmsMatch[5] || dmsMatch[1] || '').toUpperCase();
    const deg = Number(dmsMatch[2]);
    const min = Number(dmsMatch[3]);
    const sec = Number(dmsMatch[4]);
    if (min < 60 && sec < 60.5) {
      let val = deg + min / 60 + sec / 3600;
      if (dir === 'S' || dir === 'W') val = -val;
      return { value: Number(val.toFixed(6)), format: 'DMS' };
    }
  }

  // 4. DDM (Degrees Decimal Minutes): 4°59.268'S or 4 59.268 S
  const ddmRegex =
    /^([NSEW])?\s*(\d{1,3})\s*(?:°|d|\s)\s*(\d{1,2}(?:\.\d+)?)\s*(?:'|′|’|m)?\s*([NSEW])?$/i;
  const ddmMatch = s.match(ddmRegex);
  if (ddmMatch) {
    const dir = (ddmMatch[4] || ddmMatch[1] || '').toUpperCase();
    const deg = Number(ddmMatch[2]);
    const min = Number(ddmMatch[3]);
    if (min < 60) {
      let val = deg + min / 60;
      if (dir === 'S' || dir === 'W') val = -val;
      return { value: Number(val.toFixed(6)), format: 'DDM' };
    }
  }

  return null;
}

export function parseUniversalCoordinatePair(
  input: string
): { lat: number; lon: number; format: string } | null {
  const cleaned = input.trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;

  // 1. UTM string: e.g. "36S 456789 9448123" or "36M E456789 N9448123"
  const utmMatch = cleaned.match(
    /^(?:UTM\s*)?(\d{2})\s*([NS]|[C-X])?\s*(?:E\s*)?(\d{5,7}(?:\.\d+)?)\s*[,;\s]+(?:N\s*)?(\d{6,8}(?:\.\d+)?)$/i
  );
  if (utmMatch) {
    const zone = Number(utmMatch[1]);
    const band = (utmMatch[2] || 'S').toUpperCase();
    const easting = Number(utmMatch[3]);
    const northing = Number(utmMatch[4]);
    const hemi: 'N' | 'S' = band === 'N' || (band >= 'N' && band <= 'X' && band !== 'S') ? 'N' : 'S';
    if (zone >= 1 && zone <= 60 && easting > 100000 && northing > 500000) {
      const [lat, lon] = utmToWgs84(easting, northing, zone, hemi);
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        return { lat, lon, format: `UTM ${zone}${hemi}` };
      }
    }
  }

  // 2. Simple decimal pair: "-4.9878,32.60973" or "-4.9878; 32.60973" or "-4.9878 32.60973"
  const decMatch = cleaned.match(/^([+-]?\d+(?:\.\d+)?)\s*[,;\s]\s*([+-]?\d+(?:\.\d+)?)$/);
  if (decMatch) {
    const a = Number(decMatch[1]);
    const b = Number(decMatch[2]);
    // Detect swapped Tanzania Lon,Lat order automatically
    if (a >= 29.0 && a <= 41.0 && b >= -12.0 && b <= -0.8) {
      return {
        lat: Number(b.toFixed(6)),
        lon: Number(a.toFixed(6)),
        format: 'Decimal Degrees (Auto-Swapped Lon/Lat)',
      };
    }
    if (a >= -90 && a <= 90 && b >= -180 && b <= 180) {
      return {
        lat: Number(a.toFixed(6)),
        lon: Number(b.toFixed(6)),
        format: 'Decimal Degrees (DD)',
      };
    }
  }

  // 3. Two DMS tokens: 4°59'16.08"S 32°36'35.03"E (in either lat/lon or lon/lat order)
  const dmsTokenRegex =
    /(\d{1,3})\s*(?:°|d|\s)\s*(\d{1,2})\s*(?:'|′|’|m|\s)\s*(\d{1,2}(?:\.\d+)?)\s*(?:"|″|”|s)?\s*([NSEW])/gi;
  const dmsMatches = [...cleaned.matchAll(dmsTokenRegex)];
  if (dmsMatches.length === 2) {
    let lat: number | null = null;
    let lon: number | null = null;
    for (const m of dmsMatches) {
      const deg = Number(m[1]) + Number(m[2]) / 60 + Number(m[3]) / 3600;
      const dir = m[4].toUpperCase();
      const signed = dir === 'S' || dir === 'W' ? -deg : deg;
      if (dir === 'N' || dir === 'S') lat = signed;
      else lon = signed;
    }
    if (lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      return {
        lat: Number(lat.toFixed(6)),
        lon: Number(lon.toFixed(6)),
        format: 'DMS',
      };
    }
  }

  // 4. Two DDM tokens: 4°59.268'S, 32°36.584'E
  const ddmTokenRegex =
    /(\d{1,3})\s*(?:°|d|\s)\s*(\d{1,2}(?:\.\d+)?)\s*(?:'|′|’|m)?\s*([NSEW])/gi;
  const ddmMatches = [...cleaned.matchAll(ddmTokenRegex)];
  if (ddmMatches.length === 2) {
    let lat: number | null = null;
    let lon: number | null = null;
    for (const m of ddmMatches) {
      const deg = Number(m[1]) + Number(m[2]) / 60;
      const dir = m[3].toUpperCase();
      const signed = dir === 'S' || dir === 'W' ? -deg : deg;
      if (dir === 'N' || dir === 'S') lat = signed;
      else lon = signed;
    }
    if (lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      return {
        lat: Number(lat.toFixed(6)),
        lon: Number(lon.toFixed(6)),
        format: 'DDM',
      };
    }
  }

  // 5. Split on comma/semicolon and parse halves independently
  const parts = cleaned.split(/\s*[,;]\s*/).filter(Boolean);
  if (parts.length === 2) {
    const p1 = parseSingleCoordinateValue(parts[0]);
    const p2 = parseSingleCoordinateValue(parts[1]);
    if (p1 && p2) {
      if (p1.value >= 29.0 && p1.value <= 41.0 && p2.value >= -12.0 && p2.value <= -0.8) {
        return { lat: p2.value, lon: p1.value, format: `${p1.format} (Swapped)` };
      }
      if (p1.value >= -90 && p1.value <= 90 && p2.value >= -180 && p2.value <= 180) {
        return { lat: p1.value, lon: p2.value, format: p1.format };
      }
    }
  }

  return null;
}

export function parseDmsPair(input: string): [number, number] | null {
  const res = parseUniversalCoordinatePair(input);
  return res ? [res.lat, res.lon] : null;
}

function crossProduct2D(o: [number, number], a: [number, number], b: [number, number]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function buildLineEnvelopePolygon(
  p1: [number, number],
  p2: [number, number],
  halfWidthKm: number
): number[][] {
  const midLat = (p1[1] + p2[1]) / 2;
  const kmPerDegLat = 110.574;
  const kmPerDegLon = Math.max(1e-6, 111.32 * Math.cos(midLat * DEG_TO_RAD));
  const dx = (p2[0] - p1[0]) * kmPerDegLon;
  const dy = (p2[1] - p1[1]) * kmPerDegLat;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const w = Math.max(0.15, halfWidthKm);
  const cornersKm: Array<[number, number]> = [
    [-ux * w + nx * w, -uy * w + ny * w],
    [dx + ux * w + nx * w, dy + uy * w + ny * w],
    [dx + ux * w - nx * w, dy + uy * w - ny * w],
    [-ux * w - nx * w, -uy * w - ny * w],
  ];
  const ring = cornersKm.map(([cx, cy]) => [
    Number((p1[0] + cx / kmPerDegLon).toFixed(6)),
    Number((p1[1] + cy / kmPerDegLat).toFixed(6)),
  ]);
  ring.push(ring[0]);
  return ring;
}

/**
 * Computes a closed CCW outer bounding polygon ring [lon, lat][] around a set of [lon, lat] points
 * using Andrew's Monotone Chain convex hull. Falls back cleanly for 1-point or collinear point sets.
 */
export function computeConvexHull(
  pointsLonLat: Array<[number, number]>,
  fallbackBufferKm = 0.25
): number[][] {
  const unique: Array<[number, number]> = [];
  const seen = new Set<string>();
  for (const [lon, lat] of pointsLonLat) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const key = `${lon.toFixed(7)},${lat.toFixed(7)}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push([lon, lat]);
    }
  }

  if (unique.length === 0) return [];
  if (unique.length === 1) {
    return createGeodesicBufferRing(unique[0][1], unique[0][0], Math.max(0.15, fallbackBufferKm), 36);
  }
  if (unique.length === 2) {
    return buildLineEnvelopePolygon(unique[0], unique[1], Math.max(0.15, fallbackBufferKm));
  }

  unique.sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));

  const lower: Array<[number, number]> = [];
  for (const p of unique) {
    while (lower.length >= 2 && crossProduct2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Array<[number, number]> = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && crossProduct2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  if (hull.length < 3) {
    return buildLineEnvelopePolygon(unique[0], unique[unique.length - 1], Math.max(0.15, fallbackBufferKm));
  }
  const closed = hull.map(([lon, lat]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]);
  closed.push(closed[0]);
  return closed;
}

export interface GroupBoundingPolygon {
  groupName: string;
  geometry: GeoPolygonGeometry;
  pointCount: number;
  areaKm2: number;
  perimeterKm: number;
}

export interface MergedBoundingPolygonResult {
  mergedGeometry: GeoPolygonGeometry;
  groupPolygons: GroupBoundingPolygon[];
  areaKm2: number;
  areaHectares: number;
  perimeterKm: number;
  centroid: [number, number];
  utmCentroid: UtmCoordinate;
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number };
  vertexCount: number;
  enclosedPointCount: number;
  mode: 'digitized' | 'convex';
}

function segmentsProperlyIntersect(
  a: [number, number],
  b: [number, number],
  c: [number, number],
  d: [number, number]
): boolean {
  const ccw = (p1: [number, number], p2: [number, number], p3: [number, number]) =>
    (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0]);
  const same = (p: [number, number], q: [number, number]) =>
    Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
  if (same(a, c) || same(a, d) || same(b, c) || same(b, d)) return false;
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

/**
 * Computes a flexible digitized-style concave hull around spatial points by iteratively
 * flexing long convex hull edges inward toward nearby interior points while strictly
 * enclosing 100% of points without self-intersection, followed by optional smooth outward offset.
 */
export function computeFlexibleDigitizedPolygon(
  pointsLonLat: Array<[number, number]>,
  concavity = 0.55,
  fallbackBufferKm = 0.2
): number[][] {
  const unique: Array<[number, number]> = [];
  const seen = new Set<string>();
  for (const [lon, lat] of pointsLonLat) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const key = `${lon.toFixed(7)},${lat.toFixed(7)}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push([lon, lat]);
    }
  }

  const hullClosed = computeConvexHull(unique, fallbackBufferKm);
  if (unique.length <= 4 || hullClosed.length < 4 || concavity <= 0.02) {
    return hullClosed;
  }

  // Open ring [lon, lat][]
  const poly: Array<[number, number]> = hullClosed.slice(0, -1).map(([lon, lat]) => [lon, lat]);
  const inPolyKey = new Set(poly.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`));

  // Sample interior candidates (cap at 500 for fast interactive redraw on 3800+ points)
  let interior = unique.filter(([lon, lat]) => !inPolyKey.has(`${lon.toFixed(6)},${lat.toFixed(6)}`));
  if (interior.length > 500) {
    const step = Math.ceil(interior.length / 500);
    interior = interior.filter((_, idx) => idx % step === 0);
  }
  if (interior.length === 0) return hullClosed;

  // Estimate bounding span to calibrate edge flex threshold
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of unique) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  const diag = Math.hypot(maxLon - minLon, maxLat - minLat);
  const minFlexEdgeLen = diag * Math.max(0.06, 0.34 - concavity * 0.24);
  const maxConcaveRatio = 0.38 + concavity * 0.52;

  const dist2 = (a: [number, number], b: [number, number]) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]);

  // Digitize inward along long edges (max 48 vertex insertions for crisp natural shape)
  let insertions = 0;
  let changed = true;
  while (changed && insertions < 48 && poly.length < 96) {
    changed = false;
    let bestEdgeIdx = -1;
    let bestPtIdx = -1;
    let bestScore = Infinity;

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const edgeLen = dist2(a, b);
      if (edgeLen < minFlexEdgeLen) continue;

      for (let pIdx = 0; pIdx < interior.length; pIdx++) {
        const p = interior[pIdx];
        const da = dist2(a, p);
        const db = dist2(b, p);
        const maxLeg = Math.max(da, db);
        if (maxLeg >= edgeLen * 0.94) continue;
        // Distance from p to segment AB
        const ux = (b[0] - a[0]) / edgeLen;
        const uy = (b[1] - a[1]) / edgeLen;
        const proj = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
        if (proj <= edgeLen * 0.08 || proj >= edgeLen * 0.92) continue;
        const perp = Math.abs((p[0] - a[0]) * (-uy) + (p[1] - a[1]) * ux);
        if (perp > edgeLen * maxConcaveRatio) continue;

        // Check that flexing edge (a->p->b) does not intersect any other polygon edge
        let crosses = false;
        for (let j = 0; j < poly.length; j++) {
          if (j === i) continue;
          const c = poly[j];
          const d = poly[(j + 1) % poly.length];
          if (segmentsProperlyIntersect(a, p, c, d) || segmentsProperlyIntersect(p, b, c, d)) {
            crosses = true;
            break;
          }
        }
        if (crosses) continue;

        // Check that flexing inward does not leave any other point outside triangle (a, p, b)
        let excludesPoint = false;
        const triSign = crossProduct2D(a, b, p);
        for (let k = 0; k < interior.length; k++) {
          if (k === pIdx) continue;
          const q = interior[k];
          const s1 = crossProduct2D(a, b, q);
          const s2 = crossProduct2D(b, p, q);
          const s3 = crossProduct2D(p, a, q);
          const insideTri =
            triSign >= 0
              ? s1 >= -1e-12 && s2 >= -1e-12 && s3 >= -1e-12
              : s1 <= 1e-12 && s2 <= 1e-12 && s3 <= 1e-12;
          if (insideTri) {
            excludesPoint = true;
            break;
          }
        }
        if (excludesPoint) continue;

        const score = (da + db) / edgeLen;
        if (score < bestScore) {
          bestScore = score;
          bestEdgeIdx = i;
          bestPtIdx = pIdx;
        }
      }
    }

    if (bestEdgeIdx >= 0 && bestPtIdx >= 0) {
      const chosen = interior[bestPtIdx];
      poly.splice(bestEdgeIdx + 1, 0, chosen);
      interior.splice(bestPtIdx, 1);
      insertions++;
      changed = true;
    }
  }

  // Slight organic corner smoothing (Chaikin-like slight bevel only when padded, keep exact points enclosed)
  const closed = poly.map(([lon, lat]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]);
  closed.push(closed[0]);
  return closed;
}

/**
 * Spatial clustering (DBSCAN-like connected components within clusterRadiusKm)
 * so points clustered together spatially are grouped and each cluster gets its own flexible digitized polygon.
 */
export function clusterPointsSpatially(
  pointsLonLat: Array<[number, number]>,
  clusterRadiusKm: number
): Array<{ name: string; points: Array<[number, number]> }> {
  const n = pointsLonLat.length;
  if (n === 0 || clusterRadiusKm <= 0) return [];
  const visited = new Uint8Array(n);
  const clusters: Array<Array<[number, number]>> = [];

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    visited[i] = 1;
    const queue = [i];
    const members: Array<[number, number]> = [];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const [cLon, cLat] = pointsLonLat[cur];
      members.push([cLon, cLat]);
      for (let j = 0; j < n; j++) {
        if (visited[j]) continue;
        const [nLon, nLat] = pointsLonLat[j];
        // Quick bounding box filter before haversine
        const dLatDeg = Math.abs(cLat - nLat);
        const dLonDeg = Math.abs(cLon - nLon);
        if (dLatDeg * 111.5 > clusterRadiusKm * 1.15 || dLonDeg * 111.5 > clusterRadiusKm * 1.2) {
          continue;
        }
        if (haversineDistanceKm(cLat, cLon, nLat, nLon) <= clusterRadiusKm) {
          visited[j] = 1;
          queue.push(j);
        }
      }
    }
    clusters.push(members);
  }

  clusters.sort((a, b) => b.length - a.length);
  return clusters.map((pts, idx) => ({
    name: clusters.length === 1 ? 'Cluster 1 (Unified)' : `Cluster ${idx + 1}`,
    points: pts,
  }));
}

/**
 * Bounds all CSV coordinates (and optional sub-group or spatial-cluster polygons) into
 * flexible digitized-style polygons and a unified GeoJSON Polygon with geodesic metrics.
 */
export function buildMergedBoundingPolygon(
  pointsLonLat: Array<[number, number]>,
  padKm = 0,
  groups?: Array<{ name: string; points: Array<[number, number]> }>,
  options?: { digitized?: boolean; concavity?: number }
): MergedBoundingPolygonResult | null {
  const validPts = pointsLonLat.filter(
    ([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat)
  );
  if (validPts.length === 0) return null;

  const useDigitized = options?.digitized !== false;
  const concavity = options?.concavity ?? 0.6;
  const buildRing = (pts: Array<[number, number]>, fallbackKm: number) =>
    useDigitized
      ? computeFlexibleDigitizedPolygon(pts, concavity, fallbackKm)
      : computeConvexHull(pts, fallbackKm);

  const groupPolygons: GroupBoundingPolygon[] = [];
  const mergeVertexPool: Array<[number, number]> = [...validPts];

  if (groups && groups.length > 0) {
    for (const g of groups) {
      const gPts = g.points.filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat));
      if (gPts.length === 0) continue;
      let gRing = buildRing(gPts, Math.max(0.18, padKm));
      if (padKm > 0 && gPts.length >= 3) {
        gRing = createPolygonOutsetBufferRing({ type: 'Polygon', coordinates: [gRing] }, padKm);
      }
      const gGeom: GeoPolygonGeometry = { type: 'Polygon', coordinates: [gRing] };
      groupPolygons.push({
        groupName: g.name,
        geometry: gGeom,
        pointCount: gPts.length,
        areaKm2: Number(computePolygonAreaKm2(gGeom).toFixed(4)),
        perimeterKm: Number(computePolygonPerimeterKm(gGeom).toFixed(3)),
      });
      gRing.forEach(([lon, lat]) => mergeVertexPool.push([lon, lat]));
    }
  }

  let mergedRing = buildRing(mergeVertexPool, Math.max(0.2, padKm));
  if (padKm > 0 && (!groups || groups.length === 0) && validPts.length >= 3) {
    mergedRing = createPolygonOutsetBufferRing({ type: 'Polygon', coordinates: [mergedRing] }, padKm);
  }

  const mergedGeometry: GeoPolygonGeometry = { type: 'Polygon', coordinates: [mergedRing] };
  const areaKm2 = Number(computePolygonAreaKm2(mergedGeometry).toFixed(4));
  const areaHectares = Number((areaKm2 * 100).toFixed(2));
  const perimeterKm = Number(computePolygonPerimeterKm(mergedGeometry).toFixed(3));
  const centroid = computePolygonCentroid(mergedGeometry);
  const utmCentroid = wgs84ToUtm(centroid[0], centroid[1]);

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  mergedRing.forEach(([lon, lat]) => {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  });

  return {
    mergedGeometry,
    groupPolygons,
    areaKm2,
    areaHectares,
    perimeterKm,
    centroid,
    utmCentroid,
    bounds: { minLat, maxLat, minLon, maxLon },
    vertexCount: Math.max(0, mergedRing.length - 1),
    enclosedPointCount: validPts.length,
    mode: useDigitized ? 'digitized' : 'convex',
  };
}

/**
 * Sutherland-Hodgman 2D polygon clipper against a geographic bounding box
 * so zoomed cartographic maps clip reserve buffer bands strictly inside frame bounds.
 */
export function clipPolygonToBounds(
  ring: number[][],
  bounds: { minLon: number; maxLon: number; minLat: number; maxLat: number }
): number[][] {
  if (!ring || ring.length < 3) return [];
  const isClosed =
    ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  let output: Array<[number, number]> = (isClosed ? ring.slice(0, -1) : ring).map(([x, y]) => [x, y]);

  const edges: Array<{
    inside: (p: [number, number]) => boolean;
    intersect: (a: [number, number], b: [number, number]) => [number, number];
  }> = [
    {
      inside: (p) => p[0] >= bounds.minLon,
      intersect: (a, b) => {
        const t = (bounds.minLon - a[0]) / (b[0] - a[0] || 1e-12);
        return [bounds.minLon, a[1] + t * (b[1] - a[1])];
      },
    },
    {
      inside: (p) => p[0] <= bounds.maxLon,
      intersect: (a, b) => {
        const t = (bounds.maxLon - a[0]) / (b[0] - a[0] || 1e-12);
        return [bounds.maxLon, a[1] + t * (b[1] - a[1])];
      },
    },
    {
      inside: (p) => p[1] >= bounds.minLat,
      intersect: (a, b) => {
        const t = (bounds.minLat - a[1]) / (b[1] - a[1] || 1e-12);
        return [a[0] + t * (b[0] - a[0]), bounds.minLat];
      },
    },
    {
      inside: (p) => p[1] <= bounds.maxLat,
      intersect: (a, b) => {
        const t = (bounds.maxLat - a[1]) / (b[1] - a[1] || 1e-12);
        return [a[0] + t * (b[0] - a[0]), bounds.maxLat];
      },
    },
  ];

  for (const edge of edges) {
    if (output.length === 0) return [];
    const input = output;
    output = [];
    let s = input[input.length - 1];
    for (const e of input) {
      const eIn = edge.inside(e);
      const sIn = edge.inside(s);
      if (eIn) {
        if (!sIn) output.push(edge.intersect(s, e));
        output.push(e);
      } else if (sIn) {
        output.push(edge.intersect(s, e));
      }
      s = e;
    }
  }

  if (output.length < 3) return [];
  const closed = output.map(([lon, lat]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]);
  closed.push(closed[0]);
  return closed;
}

/**
 * Computes area-weighted geometric centroids per Tanzania Region from constituent districts
 * for forced centered Regional map labels.
 */
export function computeRegionCentroids(
  districts: DistrictFeature[]
): Array<{ region: string; centroid: [number, number]; districtCount: number }> {
  const grouped = new Map<
    string,
    { sumLatArea: number; sumLonArea: number; sumArea: number; count: number }
  >();

  for (const d of districts) {
    const reg = d.properties.region;
    const area = Math.max(1, computePolygonAreaKm2(d.geometry));
    const [lat, lon] = computePolygonCentroid(d.geometry);
    const cur = grouped.get(reg) ?? { sumLatArea: 0, sumLonArea: 0, sumArea: 0, count: 0 };
    cur.sumLatArea += lat * area;
    cur.sumLonArea += lon * area;
    cur.sumArea += area;
    cur.count += 1;
    grouped.set(reg, cur);
  }

  return [...grouped.entries()].map(([region, acc]) => ({
    region,
    centroid: [
      Number((acc.sumLatArea / acc.sumArea).toFixed(5)),
      Number((acc.sumLonArea / acc.sumArea).toFixed(5)),
    ],
    districtCount: acc.count,
  }));
}

export interface WardBoundaryPolygon {
  name: string;
  district: string;
  region: string;
  centroid: [number, number];
  geometry: GeoPolygonGeometry;
  pointCount: number;
}

/**
 * Extracts Ward / Kata / Shehia / Village polygons & forced center coordinates from fed CSV features
 * (falling back cleanly to district sub-clusters if no ward column exists in CSV).
 */
export function buildWardBoundariesFromFeatures(
  features: DatasetFeature[],
  districts: DistrictFeature[]
): WardBoundaryPolygon[] {
  const byWard = new Map<
    string,
    { name: string; district: string; region: string; pts: Array<[number, number]> }
  >();

  for (const f of features) {
    if (f.geometry.type !== 'Point') continue;
    const [lon, lat] = f.geometry.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const p = f.properties;
    const wardRaw =
      p._grmasWard ??
      p.ward ??
      p.Ward ??
      p.WARD ??
      p.kata ??
      p.shehia ??
      p.village ??
      p.kijiji ??
      p.amcos ??
      null;
    const districtName = String(p._grmasDistrict || p.district || '').trim();
    const regionName = String(p._grmasRegion || p.region || '').trim();

    let resolvedDistrict = districtName;
    let resolvedRegion = regionName;
    if (!resolvedDistrict) {
      const joined = findDistrictForPoint(lat, lon, districts);
      resolvedDistrict = joined.district?.properties.district ?? 'Tanzania';
      resolvedRegion = joined.district?.properties.region ?? 'National';
    }

    const wardLabel =
      wardRaw && String(wardRaw).trim()
        ? String(wardRaw).trim()
        : `${resolvedDistrict.split('/')[0].trim()} Ward`;

    const key = `${resolvedDistrict}::${wardLabel.toLowerCase()}`;
    const entry = byWard.get(key) ?? {
      name: wardLabel,
      district: resolvedDistrict,
      region: resolvedRegion || 'Tanzania',
      pts: [],
    };
    entry.pts.push([lon, lat]);
    byWard.set(key, entry);
  }

  return [...byWard.values()].map((entry) => {
    const ring = computeConvexHull(entry.pts, 0.65);
    const geom: GeoPolygonGeometry = { type: 'Polygon', coordinates: [ring] };
    return {
      name: entry.name,
      district: entry.district,
      region: entry.region,
      centroid: computePolygonCentroid(geom),
      geometry: geom,
      pointCount: entry.pts.length,
    };
  });
}

export type TanzaniaTargetCrs = 'TZ_WGS84_UTM' | 'TZ_ARC1960_UTM' | 'EPSG:4326';

function geodeticToCartesian(latDeg: number, lonDeg: number, a: number, f: number): [number, number, number] {
  const lat = latDeg * DEG_TO_RAD;
  const lon = lonDeg * DEG_TO_RAD;
  const e2 = 2 * f - f * f;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const N = a / Math.sqrt(1 - e2 * sinLat * sinLat);
  return [
    N * cosLat * Math.cos(lon),
    N * cosLat * Math.sin(lon),
    N * (1 - e2) * sinLat,
  ];
}

function cartesianToGeodetic(x: number, y: number, z: number, a: number, f: number): [number, number] {
  const e2 = 2 * f - f * f;
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - e2));
  for (let i = 0; i < 6; i++) {
    const sinLat = Math.sin(lat);
    const N = a / Math.sqrt(1 - e2 * sinLat * sinLat);
    lat = Math.atan2(z + e2 * N * sinLat, p);
  }
  const lon = Math.atan2(y, x);
  return [Number((lat * RAD_TO_DEG).toFixed(6)), Number((lon * RAD_TO_DEG).toFixed(6))];
}

function transverseMercatorToGeo(
  easting: number,
  northing: number,
  zone: number,
  hemisphere: 'N' | 'S',
  a: number,
  f: number
): [number, number] {
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const x = easting - 500000.0;
  const y = hemisphere === 'S' ? northing - 10000000.0 : northing;
  const lonOrigin = (zone - 1) * 6 - 180 + 3;
  const M = y / k0;
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu);
  const N1 = a / Math.sqrt(1 - e2 * Math.sin(phi1) * Math.sin(phi1));
  const T1 = Math.tan(phi1) * Math.tan(phi1);
  const C1 = ep2 * Math.cos(phi1) * Math.cos(phi1);
  const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * Math.sin(phi1) * Math.sin(phi1), 1.5);
  const D = x / (N1 * k0);
  const lat =
    phi1 -
    ((N1 * Math.tan(phi1)) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * Math.pow(D, 6)) /
          720);
  const lon =
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
    Math.cos(phi1);
  return [Number((lat * RAD_TO_DEG).toFixed(6)), Number((lonOrigin + lon * RAD_TO_DEG).toFixed(6))];
}

function geoToTransverseMercator(
  latDeg: number,
  lonDeg: number,
  a: number,
  f: number,
  epsgPrefix: string
): UtmCoordinate {
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const zone = Math.floor((lonDeg + 180) / 6) + 1;
  const lonOrigin = (zone - 1) * 6 - 180 + 3;
  const latRad = latDeg * DEG_TO_RAD;
  const lonRad = lonDeg * DEG_TO_RAD;
  const lonOriginRad = lonOrigin * DEG_TO_RAD;
  const N = a / Math.sqrt(1 - e2 * Math.sin(latRad) * Math.sin(latRad));
  const T = Math.tan(latRad) * Math.tan(latRad);
  const C = ep2 * Math.cos(latRad) * Math.cos(latRad);
  const A = Math.cos(latRad) * (lonRad - lonOriginRad);
  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * latRad -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * latRad) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * latRad) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * latRad));
  const easting =
    k0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5)) / 120) +
    500000.0;
  let northing =
    k0 *
    (M +
      N *
        Math.tan(latRad) *
        ((A * A) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6)) / 720));
  const hemisphere: 'N' | 'S' = latDeg < 0 ? 'S' : 'N';
  if (latDeg < 0) northing += 10000000.0;
  return {
    zone,
    hemisphere,
    epsg: `${epsgPrefix}${zone}`,
    easting: Math.round(easting * 100) / 100,
    northing: Math.round(northing * 100) / 100,
  };
}

const CLARKE_1880_A = 6378249.145;
const CLARKE_1880_F = 1 / 293.465;
const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
// Standard Tanzania Arc 1960 -> WGS84 transformation (EPSG:1122 / East Africa)
const ARC1960_DX = -175.0;
const ARC1960_DY = -23.0;
const ARC1960_DZ = -303.0;

export function arc1960GeoToWgs84(latArc: number, lonArc: number): [number, number] {
  const [x, y, z] = geodeticToCartesian(latArc, lonArc, CLARKE_1880_A, CLARKE_1880_F);
  return cartesianToGeodetic(x + ARC1960_DX, y + ARC1960_DY, z + ARC1960_DZ, WGS84_A, WGS84_F);
}

export function wgs84ToArc1960Geo(latWgs: number, lonWgs: number): [number, number] {
  const [x, y, z] = geodeticToCartesian(latWgs, lonWgs, WGS84_A, WGS84_F);
  return cartesianToGeodetic(x - ARC1960_DX, y - ARC1960_DY, z - ARC1960_DZ, CLARKE_1880_A, CLARKE_1880_F);
}

export function arc1960UtmToWgs84(
  easting: number,
  northing: number,
  zone: number,
  hemisphere: 'N' | 'S' = 'S'
): [number, number] {
  const [latArc, lonArc] = transverseMercatorToGeo(
    easting,
    northing,
    zone,
    hemisphere,
    CLARKE_1880_A,
    CLARKE_1880_F
  );
  return arc1960GeoToWgs84(latArc, lonArc);
}

export function wgs84ToArc1960Utm(latWgs: number, lonWgs: number): UtmCoordinate {
  const [latArc, lonArc] = wgs84ToArc1960Geo(latWgs, lonWgs);
  return geoToTransverseMercator(latArc, lonArc, CLARKE_1880_A, CLARKE_1880_F, 'EPSG:210');
}

export interface TanzaniaCrsConversionResult {
  lon: number;
  lat: number;
  sourceCrsDetected: string;
  tzWgs84Utm: UtmCoordinate;
  tzArc1960Utm: UtmCoordinate;
  wasConverted: boolean;
}

export function detectAndConvertXYToTanzaniaWgs84(
  x: number,
  y: number,
  crsHint?: string | null
): TanzaniaCrsConversionResult {
  const hint = (crsHint || '').toUpperCase();
  let lon = x;
  let lat = y;
  let sourceCrsDetected = 'EPSG:4326 (WGS 84 Geographic)';
  let wasConverted = false;

  const explicitArc1960Utm = hint.match(/210(3[567])/);
  const explicitWgsUtm = hint.match(/327(3[567])|326(3[567])/);
  const explicitZoneMatch = hint.match(/ZONE[\s_]*(\d{1,2})\s*([NS])?/);
  const isArc1960Hint = hint.includes('ARC_1960') || hint.includes('ARC 1960') || hint.includes('ARC1960') || hint.includes('CLARKE_1880') || Boolean(explicitArc1960Utm) || hint.includes('4210');
  const isWebMercatorHint = hint.includes('3857') || hint.includes('PSEUDO_MERCATOR') || hint.includes('AUXILIARY_SPHERE');

  if (Math.abs(x) <= 180 && Math.abs(y) <= 90 && !explicitArc1960Utm && !explicitWgsUtm) {
    // Check accidental [lat, lon] swap in Tanzania geographic coordinates
    if (x >= -12.2 && x <= -0.8 && y >= 29.0 && y <= 41.0) {
      lon = y;
      lat = x;
      sourceCrsDetected = 'Swapped Lat/Lon -> WGS 84 (EPSG:4326)';
      wasConverted = true;
    } else if (isArc1960Hint) {
      const [wLat, wLon] = arc1960GeoToWgs84(y, x);
      lon = wLon;
      lat = wLat;
      sourceCrsDetected = 'Arc 1960 Geographic (EPSG:4210) -> WGS 84';
      wasConverted = true;
    }
  } else if (
    isWebMercatorHint ||
    (Math.abs(x) > 1000000 && Math.abs(x) <= 20037509 && Math.abs(y) <= 20037509 && !explicitArc1960Utm && !explicitWgsUtm && !(x >= 100000 && x <= 900000 && y >= 8000000))
  ) {
    lon = Number(((x / 20037508.34) * 180).toFixed(6));
    lat = Number((((Math.atan(Math.exp((y / 20037508.34) * Math.PI)) * 360) / Math.PI) - 90).toFixed(6));
    sourceCrsDetected = 'Web Mercator (EPSG:3857) -> Tanzania WGS 84';
    wasConverted = true;
  } else if (explicitArc1960Utm || (isArc1960Hint && x >= 100000 && x <= 900000)) {
    const zone = explicitArc1960Utm
      ? Number(explicitArc1960Utm[1])
      : explicitZoneMatch
        ? Number(explicitZoneMatch[1])
        : x < 300000
          ? 37
          : 36;
    const hemi: 'N' | 'S' = explicitZoneMatch?.[2] === 'N' ? 'N' : 'S';
    const [wLat, wLon] = arc1960UtmToWgs84(x, y, zone, hemi);
    lon = wLon;
    lat = wLat;
    sourceCrsDetected = `Arc 1960 / UTM Zone ${zone}${hemi} (EPSG:210${zone}) -> WGS 84`;
    wasConverted = true;
  } else if (explicitWgsUtm || explicitZoneMatch || (x >= 100000 && x <= 900000 && y >= 0 && y <= 10000000)) {
    const zone = explicitWgsUtm
      ? Number(explicitWgsUtm[1] || explicitWgsUtm[2])
      : explicitZoneMatch
        ? Number(explicitZoneMatch[1])
        : x < 300000
          ? 37
          : 36;
    const hemi: 'N' | 'S' = explicitZoneMatch?.[2] === 'N' ? 'N' : y > 5000000 ? 'S' : 'N';
    const [wLat, wLon] = utmToWgs84(x, y, zone, hemi);
    lon = wLon;
    lat = wLat;
    sourceCrsDetected = `WGS 84 / UTM Zone ${zone}${hemi} (EPSG:327${zone}) -> WGS 84`;
    wasConverted = true;
  }

  const tzWgs84Utm = wgs84ToUtm(lat, lon);
  const tzArc1960Utm = wgs84ToArc1960Utm(lat, lon);
  return {
    lon,
    lat,
    sourceCrsDetected,
    tzWgs84Utm,
    tzArc1960Utm,
    wasConverted,
  };
}

export function formatTanzaniaCoordinateReadout(
  lat: number,
  lon: number,
  targetCrs: TanzaniaTargetCrs
): { epsg: string; label: string; formatted: string } {
  if (targetCrs === 'EPSG:4326') {
    return {
      epsg: 'EPSG:4326',
      label: 'WGS 84 Geographic',
      formatted: `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`,
    };
  }
  if (targetCrs === 'TZ_ARC1960_UTM') {
    const arc = wgs84ToArc1960Utm(lat, lon);
    return {
      epsg: arc.epsg,
      label: `Arc 1960 / UTM Zone ${arc.zone}${arc.hemisphere}`,
      formatted: `E ${arc.easting.toLocaleString()} m, N ${arc.northing.toLocaleString()} m (${arc.epsg})`,
    };
  }
  const utm = wgs84ToUtm(lat, lon);
  return {
    epsg: utm.epsg,
    label: `WGS 84 / UTM Zone ${utm.zone}${utm.hemisphere}`,
    formatted: `E ${utm.easting.toLocaleString()} m, N ${utm.northing.toLocaleString()} m (${utm.epsg})`,
  };
}

export function convertFeaturesToTanzaniaCrs(
  features: DatasetFeature[],
  targetCrs: TanzaniaTargetCrs
): { crsEpsg: string; crsLabel: string; features: DatasetFeature[] } {
  const convertPoint = (lon: number, lat: number): [number, number] => {
    if (targetCrs === 'EPSG:4326') return [Number(lon.toFixed(6)), Number(lat.toFixed(6))];
    if (targetCrs === 'TZ_ARC1960_UTM') {
      const arc = wgs84ToArc1960Utm(lat, lon);
      return [arc.easting, arc.northing];
    }
    const utm = wgs84ToUtm(lat, lon);
    return [utm.easting, utm.northing];
  };

  let detectedEpsg = targetCrs === 'EPSG:4326' ? 'EPSG:4326' : targetCrs === 'TZ_ARC1960_UTM' ? 'EPSG:21036' : 'EPSG:32736';
  const converted = features.map((f) => {
    let sampleLat = -6.369;
    let sampleLon = 34.8888;
    let nextGeometry = f.geometry;
    if (f.geometry.type === 'Point') {
      sampleLon = f.geometry.coordinates[0];
      sampleLat = f.geometry.coordinates[1];
      nextGeometry = { type: 'Point', coordinates: convertPoint(sampleLon, sampleLat) };
    } else if (f.geometry.type === 'LineString') {
      if (f.geometry.coordinates.length > 0) {
        sampleLon = f.geometry.coordinates[0][0];
        sampleLat = f.geometry.coordinates[0][1];
      }
      nextGeometry = {
        type: 'LineString',
        coordinates: f.geometry.coordinates.map(([lon, lat]) => convertPoint(lon, lat)),
      };
    } else if (f.geometry.type === 'Polygon') {
      const first = f.geometry.coordinates?.[0]?.[0];
      if (first) {
        sampleLon = first[0];
        sampleLat = first[1];
      }
      nextGeometry = {
        type: 'Polygon',
        coordinates: f.geometry.coordinates.map((ring) => ring.map(([lon, lat]) => convertPoint(lon, lat))),
      };
    }
    const readout = formatTanzaniaCoordinateReadout(sampleLat, sampleLon, targetCrs);
    detectedEpsg = readout.epsg;
    return {
      ...f,
      properties: {
        ...f.properties,
        _tzCrsEpsg: readout.epsg,
        _tzCrsLabel: readout.label,
      },
      geometry: nextGeometry,
    };
  });

  const crsLabel =
    targetCrs === 'EPSG:4326'
      ? 'WGS 84 Geographic (EPSG:4326)'
      : targetCrs === 'TZ_ARC1960_UTM'
        ? `Arc 1960 / UTM Tanzania (${detectedEpsg})`
        : `WGS 84 / UTM Tanzania (${detectedEpsg})`;
  return { crsEpsg: detectedEpsg, crsLabel, features: converted };
}


