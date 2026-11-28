import type {
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  GeoPolygonGeometry,
  ProtectedAreaFeature,
} from '../types/grmas.ts';
import {
  computePolygonAreaKm2,
  computePolygonCentroid,
  computePolygonPerimeterKm,
  haversineDistanceKm,
  isPointInPolygon as pointInPolygon,
  minDistanceToPolygonKm,
} from './spatialMath.ts';

export type GeoprocessingOpType =
  | 'clip'
  | 'intersect'
  | 'union'
  | 'convex-hull'
  | 'voronoi-catchment'
  | 'spatial-join'
  | 'distance-matrix';

export interface GeoprocessingResult {
  operation: GeoprocessingOpType;
  outputName: string;
  summary: string;
  features: DatasetFeature[];
  metrics: {
    inputCount: number;
    outputCount: number;
    totalAreaKm2?: number;
    avgDistanceKm?: number;
    maxDistanceKm?: number;
  };
  matrixRows?: Array<{
    fromName: string;
    toName: string;
    distanceKm: number;
    bearingDeg: number;
  }>;
}

export function extractFeatureRepresentativePoint(feat: DatasetFeature): [number, number] | null {
  if (feat.geometry.type === 'Point') {
    const [lon, lat] = feat.geometry.coordinates;
    return Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null;
  }
  if (feat.geometry.type === 'Polygon') {
    const [lat, lon] = computePolygonCentroid(feat.geometry);
    return Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null;
  }
  if (feat.geometry.type === 'LineString' && feat.geometry.coordinates.length > 0) {
    const mid = feat.geometry.coordinates[Math.floor(feat.geometry.coordinates.length / 2)];
    return Number.isFinite(mid[1]) && Number.isFinite(mid[0]) ? [mid[1], mid[0]] : null;
  }
  return null;
}

export function getFeatureLabel(feat: DatasetFeature, fallbackIndex: number): string {
  const p = feat.properties ?? {};
  const raw =
    p.grower_name ??
    p.Grower_Name ??
    p.farmer_name ??
    p.site_name ??
    p.name ??
    p.Name ??
    p.station_id ??
    p.district ??
    `Feature #${fallbackIndex + 1}`;
  return String(raw).trim() || `Feature #${fallbackIndex + 1}`;
}

export function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLon = rad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(rad(lat2));
  const x =
    Math.cos(rad(lat1)) * Math.sin(rad(lat2)) -
    Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(dLon);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

/**
 * Andrew's monotone chain algorithm for exact 2D Convex Hull in [lon, lat] space.
 */
export function computeConvexHullRing(pointsLonLat: Array<[number, number]>): Array<[number, number]> {
  const uniqueMap = new Map<string, [number, number]>();
  for (const [lon, lat] of pointsLonLat) {
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      uniqueMap.set(`${lon.toFixed(6)},${lat.toFixed(6)}`, [lon, lat]);
    }
  }
  const pts = Array.from(uniqueMap.values()).sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  if (pts.length < 3) return [];

  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: Array<[number, number]> = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Array<[number, number]> = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  upper.pop();
  lower.pop();
  const hull = lower.concat(upper);
  if (hull.length < 3) return [];
  hull.push(hull[0]);
  return hull;
}

/**
 * Half-plane polygon clipping (Sutherland-Hodgman) used to build exact Voronoi service polygons.
 */
function clipPolygonByHalfPlane(
  poly: Array<[number, number]>,
  ax: number,
  ay: number,
  bx: number,
  by: number
): Array<[number, number]> {
  // Keep points closer to A than B: dot(P - mid, B - A) <= 0
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const nx = bx - ax;
  const ny = by - ay;
  const inside = (p: [number, number]) => (p[0] - mx) * nx + (p[1] - my) * ny <= 1e-12;

  const intersect = (p1: [number, number], p2: [number, number]): [number, number] => {
    const d1 = (p1[0] - mx) * nx + (p1[1] - my) * ny;
    const d2 = (p2[0] - mx) * nx + (p2[1] - my) * ny;
    const denom = d1 - d2;
    const t = Math.abs(denom) < 1e-12 ? 0.5 : d1 / denom;
    return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
  };

  if (poly.length < 3) return [];
  const out: Array<[number, number]> = [];
  for (let i = 0; i < poly.length; i++) {
    const curr = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const currIn = inside(curr);
    const prevIn = inside(prev);
    if (currIn) {
      if (!prevIn) out.push(intersect(prev, curr));
      out.push(curr);
    } else if (prevIn) {
      out.push(intersect(prev, curr));
    }
  }
  return out;
}

export interface PolygonZoneMask {
  id: string;
  name: string;
  category: string;
  geometry: GeoPolygonGeometry;
}

export function buildMasksFromSources(
  sourceType: 'protected-areas' | 'districts' | 'dataset',
  protectedAreas: ProtectedAreaFeature[],
  districts: DistrictFeature[],
  maskDataset?: DatasetRecord | null
): PolygonZoneMask[] {
  if (sourceType === 'protected-areas') {
    return protectedAreas.map((pa) => ({
      id: pa.properties.id,
      name: pa.properties.name,
      category: pa.properties.featureCategory,
      geometry: pa.geometry,
    }));
  }
  if (sourceType === 'districts') {
    return districts.map((d) => ({
      id: d.properties.id,
      name: `${d.properties.district} (${d.properties.region})`,
      category: d.properties.region,
      geometry: d.geometry,
    }));
  }
  if (!maskDataset) return [];
  return maskDataset.features
    .filter((f): f is DatasetFeature & { geometry: GeoPolygonGeometry } => f.geometry.type === 'Polygon')
    .map((f, idx) => ({
      id: `mask-${idx}`,
      name: getFeatureLabel(f, idx),
      category: maskDataset.category,
      geometry: f.geometry,
    }));
}

function featureIntersectsMask(feat: DatasetFeature, mask: PolygonZoneMask): boolean {
  const rep = extractFeatureRepresentativePoint(feat);
  if (rep && pointInPolygon(rep[0], rep[1], mask.geometry)) return true;
  if (feat.geometry.type === 'Polygon') {
    const ring = feat.geometry.coordinates[0] ?? [];
    for (const [lon, lat] of ring) {
      if (pointInPolygon(lat, lon, mask.geometry)) return true;
    }
    const maskCenter = computePolygonCentroid(mask.geometry);
    if (pointInPolygon(maskCenter[0], maskCenter[1], feat.geometry)) return true;
  } else if (feat.geometry.type === 'LineString') {
    for (const [lon, lat] of feat.geometry.coordinates) {
      if (pointInPolygon(lat, lon, mask.geometry)) return true;
    }
  }
  return false;
}

export function runGeoprocessingOperation(options: {
  operation: GeoprocessingOpType;
  layerA: DatasetRecord;
  layerB?: DatasetRecord | null;
  masks?: PolygonZoneMask[];
  maskLabel?: string;
}): GeoprocessingResult {
  const { operation, layerA, layerB, masks = [], maskLabel = 'Selected Zones' } = options;

  if (operation === 'clip') {
    const out: DatasetFeature[] = [];
    layerA.features.forEach((feat) => {
      const matched = masks.find((m) => featureIntersectsMask(feat, m));
      if (matched) {
        out.push({
          ...feat,
          properties: {
            ...feat.properties,
            _gpOperation: 'Clip',
            _gpClippedZone: matched.name,
          },
        });
      }
    });
    return {
      operation,
      outputName: `${layerA.name} [Clipped to ${maskLabel}]`,
      summary: `Clipped ${layerA.features.length} input feature(s) against ${masks.length} polygon mask(s) → retained ${out.length} inside feature(s).`,
      features: out,
      metrics: { inputCount: layerA.features.length, outputCount: out.length },
    };
  }

  if (operation === 'intersect') {
    const out: DatasetFeature[] = [];
    layerA.features.forEach((feat) => {
      const overlapping = masks.filter((m) => featureIntersectsMask(feat, m));
      if (overlapping.length > 0) {
        out.push({
          ...feat,
          properties: {
            ...feat.properties,
            _gpOperation: 'Intersect',
            _gpIntersectCount: overlapping.length,
            _gpIntersectZones: overlapping.map((o) => o.name).join('; '),
          },
        });
      }
    });
    return {
      operation,
      outputName: `${layerA.name} ∩ ${maskLabel}`,
      summary: `Found ${out.length} feature(s) intersecting ${maskLabel} (out of ${layerA.features.length} analyzed).`,
      features: out,
      metrics: { inputCount: layerA.features.length, outputCount: out.length },
    };
  }

  if (operation === 'union') {
    const combined: DatasetFeature[] = [
      ...layerA.features.map((f) => ({
        ...f,
        properties: { ...f.properties, _gpSourceLayer: layerA.name, _gpOperation: 'Union' },
      })),
      ...(layerB?.features ?? []).map((f) => ({
        ...f,
        properties: { ...f.properties, _gpSourceLayer: layerB!.name, _gpOperation: 'Union' },
      })),
    ];
    return {
      operation,
      outputName: layerB ? `Union: ${layerA.name} + ${layerB.name}` : `Unified: ${layerA.name}`,
      summary: `Merged ${layerA.features.length} + ${layerB?.features.length ?? 0} = ${combined.length} total unified spatial feature(s).`,
      features: combined,
      metrics: { inputCount: combined.length, outputCount: combined.length },
    };
  }

  if (operation === 'convex-hull') {
    const pts: Array<[number, number]> = [];
    layerA.features.forEach((f) => {
      if (f.geometry.type === 'Point') {
        pts.push([f.geometry.coordinates[0], f.geometry.coordinates[1]]);
      } else if (f.geometry.type === 'Polygon') {
        (f.geometry.coordinates[0] ?? []).forEach(([lo, la]) => pts.push([lo, la]));
      } else if (f.geometry.type === 'LineString') {
        f.geometry.coordinates.forEach(([lo, la]) => pts.push([lo, la]));
      }
    });
    const ring = computeConvexHullRing(pts);
    if (ring.length < 4) {
      return {
        operation,
        outputName: `${layerA.name} [Convex Hull]`,
        summary: 'Need at least 3 distinct coordinates to construct a Convex Hull boundary.',
        features: [],
        metrics: { inputCount: layerA.features.length, outputCount: 0 },
      };
    }
    const geom: GeoPolygonGeometry = { type: 'Polygon', coordinates: [ring] };
    const areaKm2 = computePolygonAreaKm2(geom);
    const perimeterKm = computePolygonPerimeterKm(geom);
    const hullFeat: DatasetFeature = {
      type: 'Feature',
      properties: {
        name: `${layerA.name} Catchment Hull`,
        _gpOperation: 'Convex Hull',
        feature_count: layerA.features.length,
        area_km2: areaKm2,
        area_ha: Number((areaKm2 * 100).toFixed(2)),
        perimeter_km: perimeterKm,
      },
      geometry: geom,
    };
    return {
      operation,
      outputName: `${layerA.name} [Convex Hull]`,
      summary: `Constructed enclosing catchment boundary covering ${areaKm2.toFixed(2)} km² (${(areaKm2 * 100).toFixed(1)} ha, perimeter ${perimeterKm.toFixed(2)} km).`,
      features: [hullFeat],
      metrics: { inputCount: layerA.features.length, outputCount: 1, totalAreaKm2: areaKm2 },
    };
  }

  if (operation === 'voronoi-catchment') {
    // Build clipped Voronoi service polygons around up to 60 hubs/sites in Layer A
    const sites = layerA.features
      .map((f, idx) => {
        const pt = extractFeatureRepresentativePoint(f);
        return pt ? { lat: pt[0], lon: pt[1], name: getFeatureLabel(f, idx) } : null;
      })
      .filter((x): x is { lat: number; lon: number; name: string } => Boolean(x))
      .slice(0, 60);

    if (sites.length < 2) {
      return {
        operation,
        outputName: `${layerA.name} [Voronoi Catchments]`,
        summary: 'At least 2 hub/site points are required to compute Voronoi service catchments.',
        features: [],
        metrics: { inputCount: layerA.features.length, outputCount: 0 },
      };
    }

    const lons = sites.map((s) => s.lon);
    const lats = sites.map((s) => s.lat);
    const padLon = Math.max(0.25, (Math.max(...lons) - Math.min(...lons)) * 0.2);
    const padLat = Math.max(0.25, (Math.max(...lats) - Math.min(...lats)) * 0.2);
    const minLon = Math.min(...lons) - padLon;
    const maxLon = Math.max(...lons) + padLon;
    const minLat = Math.min(...lats) - padLat;
    const maxLat = Math.max(...lats) + padLat;

    const bbox: Array<[number, number]> = [
      [minLon, minLat],
      [maxLon, minLat],
      [maxLon, maxLat],
      [minLon, maxLat],
    ];

    const cells: DatasetFeature[] = [];
    let totalAreaKm2 = 0;

    sites.forEach((site, i) => {
      let poly = [...bbox];
      for (let j = 0; j < sites.length; j++) {
        if (i === j) continue;
        poly = clipPolygonByHalfPlane(poly, site.lon, site.lat, sites[j].lon, sites[j].lat);
        if (poly.length < 3) break;
      }
      if (poly.length >= 3) {
        const closed = [...poly, poly[0]];
        const geom: GeoPolygonGeometry = { type: 'Polygon', coordinates: [closed] };
        const areaKm2 = computePolygonAreaKm2(geom);
        totalAreaKm2 += areaKm2;
        cells.push({
          type: 'Feature',
          properties: {
            name: `${site.name} Catchment`,
            hub_name: site.name,
            hub_lat: Number(site.lat.toFixed(6)),
            hub_lon: Number(site.lon.toFixed(6)),
            area_km2: areaKm2,
            area_ha: Number((areaKm2 * 100).toFixed(1)),
            _gpOperation: 'Voronoi Catchment',
          },
          geometry: geom,
        });
      }
    });

    return {
      operation,
      outputName: `${layerA.name} [Voronoi Service Areas]`,
      summary: `Generated ${cells.length} nearest-hub Voronoi service catchment polygon(s) spanning ${totalAreaKm2.toFixed(1)} km².`,
      features: cells,
      metrics: {
        inputCount: sites.length,
        outputCount: cells.length,
        totalAreaKm2: Number(totalAreaKm2.toFixed(2)),
      },
    };
  }

  if (operation === 'spatial-join') {
    let totalDist = 0;
    let maxDist = 0;
    const joined: DatasetFeature[] = layerA.features.map((feat) => {
      const rep = extractFeatureRepresentativePoint(feat);
      let bestMask: PolygonZoneMask | null = null;
      let bestDist = Infinity;
      if (rep) {
        for (const m of masks) {
          if (pointInPolygon(rep[0], rep[1], m.geometry)) {
            bestMask = m;
            bestDist = 0;
            break;
          }
          const d = minDistanceToPolygonKm(rep[0], rep[1], m.geometry);
          if (d < bestDist) {
            bestDist = d;
            bestMask = m;
          }
        }
      }
      const distVal = Number.isFinite(bestDist) ? Number(bestDist.toFixed(2)) : 0;
      totalDist += distVal;
      if (distVal > maxDist) maxDist = distVal;
      return {
        ...feat,
        properties: {
          ...feat.properties,
          _gpOperation: 'Spatial Join',
          joined_zone_name: bestMask?.name ?? 'None',
          joined_zone_category: bestMask?.category ?? 'Unassigned',
          joined_distance_km: distVal,
          inside_zone: bestDist === 0 ? 'YES' : 'NO',
        },
      };
    });
    const avg = joined.length > 0 ? Number((totalDist / joined.length).toFixed(2)) : 0;
    return {
      operation,
      outputName: `${layerA.name} [Joined: ${maskLabel}]`,
      summary: `Spatially joined ${joined.length} feature(s) with ${masks.length} target zone(s) (avg distance ${avg} km, max ${maxDist} km).`,
      features: joined,
      metrics: {
        inputCount: layerA.features.length,
        outputCount: joined.length,
        avgDistanceKm: avg,
        maxDistanceKm: maxDist,
      },
    };
  }

  // Distance Matrix (Layer A -> nearest/all in Layer B)
  const targetB = layerB && layerB.features.length > 0 ? layerB : layerA;
  const ptsA = layerA.features
    .slice(0, 120)
    .map((f, idx) => ({ feat: f, pt: extractFeatureRepresentativePoint(f), name: getFeatureLabel(f, idx) }))
    .filter((x): x is { feat: DatasetFeature; pt: [number, number]; name: string } => Boolean(x.pt));
  const ptsB = targetB.features
    .slice(0, 120)
    .map((f, idx) => ({ feat: f, pt: extractFeatureRepresentativePoint(f), name: getFeatureLabel(f, idx) }))
    .filter((x): x is { feat: DatasetFeature; pt: [number, number]; name: string } => Boolean(x.pt));

  const matrixRows: Array<{ fromName: string; toName: string; distanceKm: number; bearingDeg: number }> = [];
  const lineFeatures: DatasetFeature[] = [];
  let sumNearest = 0;
  let maxNearest = 0;

  ptsA.forEach((a) => {
    let bestB: { pt: [number, number]; name: string } | null = null;
    let bestD = Infinity;
    ptsB.forEach((b) => {
      if (targetB.id === layerA.id && a.name === b.name && a.pt[0] === b.pt[0] && a.pt[1] === b.pt[1]) return;
      const d = haversineDistanceKm(a.pt[0], a.pt[1], b.pt[0], b.pt[1]);
      if (d < bestD) {
        bestD = d;
        bestB = b;
      }
    });
    if (bestB && Number.isFinite(bestD)) {
      const target = bestB as { pt: [number, number]; name: string };
      const dist = Number(bestD.toFixed(2));
      const brg = computeBearingDeg(a.pt[0], a.pt[1], target.pt[0], target.pt[1]);
      sumNearest += dist;
      if (dist > maxNearest) maxNearest = dist;
      matrixRows.push({ fromName: a.name, toName: target.name, distanceKm: dist, bearingDeg: brg });
      lineFeatures.push({
        type: 'Feature',
        properties: {
          name: `${a.name} → ${target.name}`,
          from_site: a.name,
          nearest_target: target.name,
          distance_km: dist,
          bearing_deg: brg,
          _gpOperation: 'Distance Matrix',
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [a.pt[1], a.pt[0]],
            [target.pt[1], target.pt[0]],
          ],
        },
      });
    }
  });

  const avg = matrixRows.length > 0 ? Number((sumNearest / matrixRows.length).toFixed(2)) : 0;
  return {
    operation,
    outputName: `Nearest Distance Matrix: ${layerA.name} → ${targetB.name}`,
    summary: `Computed ${matrixRows.length} nearest-neighbor geodesic link(s) (avg ${avg} km, max ${maxNearest} km).`,
    features: lineFeatures,
    metrics: {
      inputCount: ptsA.length,
      outputCount: lineFeatures.length,
      avgDistanceKm: avg,
      maxDistanceKm: maxNearest,
    },
    matrixRows,
  };
}

/**
 * Checks if a GeoJSON Polygon exterior ring has any non-adjacent segment self-intersections.
 */
export function hasPolygonSelfIntersection(ring: number[][]): boolean {
  if (ring.length < 4) return false;
  const segIntersect = (a: number[], b: number[], c: number[], d: number[]) => {
    const ccw = (p1: number[], p2: number[], p3: number[]) =>
      (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0]);
    return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
  };
  const n = ring.length - 1;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}
