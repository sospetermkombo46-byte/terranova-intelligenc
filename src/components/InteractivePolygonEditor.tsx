import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Check,
  Crosshair,
  Expand,
  Hexagon,
  Magnet,
  Maximize2,
  MousePointerClick,
  PenTool,
  Redo2,
  RotateCcw,
  Ruler,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react';
import type {
  DatasetFeature,
  DistrictFeature,
  MapGenerationConfig,
  ProtectedAreaFeature,
  RiverBasinFeature,
} from '../types/grmas.ts';
import {
  computeConvexHull,
  computePathDistanceKm,
  computePolygonCentroid,
  computeRegionCentroids,
  computeRingAreaKm2,
  createPolygonOutsetBufferRing,
  formatCoordinateAsDms,
  haversineDistanceKm,
  wgs84ToUtm,
} from '../gis/spatialMath.ts';
import { getRegionCartographicColor } from '../gis/mapGenerator.ts';

export interface DrawnQgisPolygon {
  id: string;
  name: string;
  color: string;
  ring: number[][];
}

interface InteractivePolygonEditorProps {
  /** Closed [lon, lat][] outer ring of the active CSV/digitized polygon (empty if no CSV) */
  ring: number[][];
  pointFeatures: DatasetFeature[];
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins?: RiverBasinFeature[];
  mapConfig?: MapGenerationConfig;
  onlineMode?: boolean;
  drawnPolygons?: DrawnQgisPolygon[];
  onDrawnPolygonsChange?: (next: DrawnQgisPolygon[]) => void;
  onRingChange: (nextClosedRing: number[][]) => void;
  onResetToAuto: () => void;
  hasManualEdits: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

type QgisToolMode = 'edit' | 'draw' | 'measure' | 'delete';

const DRAWN_COLORS = ['#065f46', '#0369a1', '#b45309', '#7c3aed', '#be123c', '#0f766e'];

/** Douglas-Peucker simplification on an open [lon, lat][] ring */
function simplifyRing(openPts: number[][], toleranceDeg: number): number[][] {
  if (openPts.length <= 4) return openPts;
  const sqDistToSeg = (p: number[], a: number[], b: number[]): number => {
    let x = a[0];
    let y = a[1];
    let dx = b[0] - x;
    let dy = b[1] - y;
    if (dx !== 0 || dy !== 0) {
      const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
      if (t > 1) {
        x = b[0];
        y = b[1];
      } else if (t > 0) {
        x += dx * t;
        y += dy * t;
      }
    }
    dx = p[0] - x;
    dy = p[1] - y;
    return dx * dx + dy * dy;
  };

  const dp = (pts: number[][], sqTol: number): number[][] => {
    let maxSq = 0;
    let idx = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = sqDistToSeg(pts[i], pts[0], pts[pts.length - 1]);
      if (d > maxSq) {
        maxSq = d;
        idx = i;
      }
    }
    if (maxSq > sqTol) {
      const left = dp(pts.slice(0, idx + 1), sqTol);
      const right = dp(pts.slice(idx), sqTol);
      return [...left.slice(0, -1), ...right];
    }
    return [pts[0], pts[pts.length - 1]];
  };

  const closed = [...openPts, openPts[0]];
  const simplified = dp(closed, toleranceDeg * toleranceDeg);
  const res = simplified.slice(0, -1);
  return res.length >= 3 ? res : openPts;
}

/** Chaikin corner-cutting smoothing (1 pass) */
function smoothRingChaikin(openPts: number[][]): number[][] {
  if (openPts.length < 3 || openPts.length > 180) return openPts;
  const out: number[][] = [];
  for (let i = 0; i < openPts.length; i++) {
    const a = openPts[i];
    const b = openPts[(i + 1) % openPts.length];
    out.push([
      Number((0.75 * a[0] + 0.25 * b[0]).toFixed(6)),
      Number((0.75 * a[1] + 0.25 * b[1]).toFixed(6)),
    ]);
    out.push([
      Number((0.25 * a[0] + 0.75 * b[0]).toFixed(6)),
      Number((0.25 * a[1] + 0.75 * b[1]).toFixed(6)),
    ]);
  }
  return out;
}

export const InteractivePolygonEditor: React.FC<InteractivePolygonEditorProps> = ({
  ring,
  pointFeatures,
  districts,
  protectedAreas,
  riverBasins = [],
  mapConfig,
  onlineMode = true,
  drawnPolygons = [],
  onDrawnPolygonsChange,
  onRingChange,
  onResetToAuto,
  hasManualEdits,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.LayerGroup | null>(null);
  const editLayerRef = useRef<L.LayerGroup | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const fittedOnceRef = useRef(false);
  const lastCustomLayerSigRef = useRef<string>('');

  const [toolMode, setToolMode] = useState<QgisToolMode>('edit');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapKm, setSnapKm] = useState(0.8);
  const [localHistory, setLocalHistory] = useState<number[][][]>([]);
  const [localRedo, setLocalRedo] = useState<number[][][]>([]);

  // Draw new polygon draft points [lon, lat][]
  const [draftVertices, setDraftVertices] = useState<number[][]>([]);
  const [draftName, setDraftName] = useState('Custom Boundary');

  // Measure distance / area points [lat, lon][]
  const [measurePts, setMeasurePts] = useState<Array<[number, number]>>([]);

  // Live cursor coordinate telemetry
  const [cursorCoord, setCursorCoord] = useState<{ lat: number; lon: number } | null>(null);

  const toolModeRef = useRef<QgisToolMode>(toolMode);
  toolModeRef.current = toolMode;

  const openVertices: number[][] = useMemo(() => {
    if (ring.length <= 1) return [];
    const isClosed =
      ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
    return isClosed ? ring.slice(0, -1) : ring;
  }, [ring]);

  const commitVertices = (nextOpen: number[][]) => {
    if (nextOpen.length < 3) return;
    setLocalHistory((h) => [...h.slice(-24), ring]);
    setLocalRedo([]);
    onRingChange([...nextOpen, nextOpen[0]]);
  };

  const handleLocalUndo = () => {
    if (onUndo && canUndo) {
      onUndo();
      return;
    }
    if (localHistory.length === 0) return;
    const prev = localHistory[localHistory.length - 1];
    setLocalHistory((h) => h.slice(0, -1));
    setLocalRedo((r) => [...r.slice(-24), ring]);
    onRingChange(prev);
  };

  const handleLocalRedo = () => {
    if (onRedo && canRedo) {
      onRedo();
      return;
    }
    if (localRedo.length === 0) return;
    const next = localRedo[localRedo.length - 1];
    setLocalRedo((r) => r.slice(0, -1));
    setLocalHistory((h) => [...h.slice(-24), ring]);
    onRingChange(next);
  };

  // Filter districts according to Selected-Only config (never fall back to all districts when selection is empty)
  const renderedDistricts = useMemo(() => {
    if (!mapConfig?.onlySelectedAdmin) return districts;
    const selReg = new Set(mapConfig.selectedRegions ?? []);
    const selDist = new Set(mapConfig.selectedDistrictIds ?? []);
    if (selReg.size === 0 && selDist.size === 0) return [];
    return districts.filter(
      (d) => selDist.has(d.properties.id) || selReg.has(d.properties.region)
    );
  }, [districts, mapConfig?.onlySelectedAdmin, mapConfig?.selectedRegions, mapConfig?.selectedDistrictIds]);

  const renderedProtectedAreas = useMemo(() => {
    if (mapConfig?.includedProtectedCategories === undefined) return protectedAreas;
    const cats = mapConfig.includedProtectedCategories;
    if (cats.length === 0) return [];
    const set = new Set(cats);
    return protectedAreas.filter((pa) => set.has(pa.properties.featureCategory));
  }, [protectedAreas, mapConfig?.includedProtectedCategories]);

  // Snap helper
  const applySnap = (lat: number, lon: number): [number, number] => {
    if (!snapEnabled) return [Number(lat.toFixed(6)), Number(lon.toFixed(6))];
    let bestLat = lat;
    let bestLon = lon;
    let bestDist = snapKm;

    for (const f of pointFeatures) {
      if (f.geometry.type !== 'Point') continue;
      const [pLon, pLat] = f.geometry.coordinates;
      const d = haversineDistanceKm(lat, lon, pLat, pLon);
      if (d < bestDist) {
        bestDist = d;
        bestLat = pLat;
        bestLon = pLon;
      }
    }
    for (const pa of renderedProtectedAreas) {
      const paRing = pa.geometry.coordinates[0] ?? [];
      for (const [pLon, pLat] of paRing) {
        const d = haversineDistanceKm(lat, lon, pLat, pLon);
        if (d < bestDist) {
          bestDist = d;
          bestLat = pLat;
          bestLon = pLon;
        }
      }
    }
    for (const dp of drawnPolygons) {
      for (const [pLon, pLat] of dp.ring) {
        const d = haversineDistanceKm(lat, lon, pLat, pLon);
        if (d < bestDist) {
          bestDist = d;
          bestLat = pLat;
          bestLon = pLon;
        }
      }
    }
    return [Number(bestLat.toFixed(6)), Number(bestLon.toFixed(6))];
  };

  const applySnapRef = useRef(applySnap);
  applySnapRef.current = applySnap;

  // Geoprocessing actions on active ring (or latest drawn polygon if no CSV ring)
  const runGeoprocessing = (op: 'buffer1' | 'buffer2' | 'buffer5' | 'simplify' | 'smooth' | 'convex' | 'bbox') => {
    const targetOpen =
      openVertices.length >= 3
        ? openVertices
        : drawnPolygons.length > 0
          ? drawnPolygons[drawnPolygons.length - 1].ring.slice(0, -1)
          : [];
    if (targetOpen.length < 3) return;

    let nextOpen: number[][] = targetOpen;
    if (op === 'buffer1' || op === 'buffer2' || op === 'buffer5') {
      const km = op === 'buffer1' ? 1 : op === 'buffer2' ? 2 : 5;
      const closedRing = createPolygonOutsetBufferRing(
        { type: 'Polygon', coordinates: [[...targetOpen, targetOpen[0]]] },
        km
      );
      nextOpen = closedRing.length > 3 ? closedRing.slice(0, -1) : targetOpen;
    } else if (op === 'simplify') {
      nextOpen = simplifyRing(targetOpen, 0.008);
    } else if (op === 'smooth') {
      nextOpen = smoothRingChaikin(targetOpen);
    } else if (op === 'convex') {
      const hull = computeConvexHull(targetOpen.map(([lon, lat]) => [lon, lat] as [number, number]));
      if (hull.length >= 3) nextOpen = hull;
    } else if (op === 'bbox') {
      const lons = targetOpen.map((v) => v[0]);
      const lats = targetOpen.map((v) => v[1]);
      const minLon = Math.min(...lons);
      const maxLon = Math.max(...lons);
      const minLat = Math.min(...lats);
      const maxLat = Math.max(...lats);
      nextOpen = [
        [minLon, minLat],
        [maxLon, minLat],
        [maxLon, maxLat],
        [minLon, maxLat],
      ];
    }

    if (openVertices.length >= 3) {
      commitVertices(nextOpen);
    } else if (drawnPolygons.length > 0 && onDrawnPolygonsChange) {
      const closed = [...nextOpen, nextOpen[0]];
      const updated = drawnPolygons.map((dp, i) =>
        i === drawnPolygons.length - 1 ? { ...dp, ring: closed } : dp
      );
      onDrawnPolygonsChange(updated);
    }
  };

  const finishDraftPolygon = () => {
    if (draftVertices.length < 3) return;
    const closed = [...draftVertices, draftVertices[0]];
    if (openVertices.length < 3 && !onDrawnPolygonsChange) {
      commitVertices(draftVertices);
    } else if (onDrawnPolygonsChange) {
      const color = DRAWN_COLORS[drawnPolygons.length % DRAWN_COLORS.length];
      const nextPoly: DrawnQgisPolygon = {
        id: `qgis-poly-${Date.now()}`,
        name: draftName.trim() || `QGIS Polygon ${drawnPolygons.length + 1}`,
        color,
        ring: closed,
      };
      onDrawnPolygonsChange([...drawnPolygons, nextPoly]);
      setDraftName(`Boundary ${drawnPolygons.length + 2}`);
    } else {
      commitVertices(draftVertices);
    }
    setDraftVertices([]);
    setToolMode('edit');
  };

  const handleZoomToActive = () => {
    const map = mapRef.current;
    if (!map) return;
    const coords: Array<[number, number]> = [];
    openVertices.forEach(([lon, lat]) => coords.push([lat, lon]));
    drawnPolygons.forEach((dp) => dp.ring.forEach(([lon, lat]) => coords.push([lat, lon])));
    if (coords.length === 0) {
      renderedDistricts.forEach((d) =>
        (d.geometry.coordinates[0] ?? []).forEach(([lon, lat]) => coords.push([lat, lon]))
      );
    }
    if (coords.length > 0) {
      map.fitBounds(L.latLngBounds(coords).pad(0.18));
    }
  };

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [-6.369, 34.8888],
      zoom: 6,
      minZoom: 4,
      maxZoom: 18,
      tapHold: true,
    } as L.MapOptions);
    if (onlineMode) {
      L.tileLayer('/api/tiles/voyager/{z}/{x}/{y}.png', {
        attribution: '&copy; CARTO · OpenMap Data',
        maxZoom: 19,
      }).addTo(map);
    }
    L.control.scale({ metric: true, imperial: false }).addTo(map);
    baseLayerRef.current = L.layerGroup().addTo(map);
    editLayerRef.current = L.layerGroup().addTo(map);
    overlayLayerRef.current = L.layerGroup().addTo(map);

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setCursorCoord({ lat: e.latlng.lat, lon: e.latlng.lng });
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const mode = toolModeRef.current;
      if (mode === 'draw') {
        const [sLat, sLon] = applySnapRef.current(e.latlng.lat, e.latlng.lng);
        setDraftVertices((prev) => [...prev, [sLon, sLat]]);
      } else if (mode === 'measure') {
        setMeasurePts((prev) => [...prev, [e.latlng.lat, e.latlng.lng]]);
      }
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      fittedOnceRef.current = false;
    };
  }, [onlineMode]);

  // Draw Reference Context Layers: Distinct Region Colors, Centered District & Region Names, Official Reserves, Rivers, Shared-Link Layers, CSV Points
  useEffect(() => {
    const grp = baseLayerRef.current;
    const map = mapRef.current;
    if (!grp || !map) return;
    grp.clearLayers();

    const showNames = mapConfig?.showCenterNames !== false;
    const colorByRegion = mapConfig?.colorByRegion !== false;
    const palette = mapConfig?.regionPalette ?? 'cartographic-atlas';
    const onlySelected = Boolean(mapConfig?.onlySelectedAdmin);

    // 1. Districts with Distinct Region Colors & Centered Names
    renderedDistricts.forEach((d) => {
      const latlngs = (d.geometry.coordinates[0] ?? []).map(
        ([lon, lat]) => [lat, lon] as [number, number]
      );
      if (latlngs.length < 3) return;
      const regHex = colorByRegion
        ? getRegionCartographicColor(d.properties.region, palette)
        : '#f1f5f9';

      const poly = L.polygon(latlngs, {
        color: colorByRegion ? '#334155' : '#64748b',
        weight: onlySelected ? 1.8 : 1.1,
        dashArray: onlySelected ? undefined : '3 3',
        fillColor: regHex,
        fillOpacity: colorByRegion ? (onlySelected ? 0.55 : 0.35) : 0.04,
        interactive: false,
      }).addTo(grp);

      if (showNames && (onlySelected || renderedDistricts.length <= 28)) {
        const [cLat, cLon] = computePolygonCentroid(d.geometry);
        L.tooltip({
          permanent: true,
          direction: 'center',
          className: 'tn-center-label',
        })
          .setLatLng([cLat, cLon])
          .setContent(d.properties.district)
          .addTo(grp);
      } else {
        poly.bindTooltip(`${d.properties.district} (${d.properties.region})`, { sticky: true });
      }
    });

    // 2. Centered Region Names
    if (showNames && renderedDistricts.length > 0) {
      const regCentroids = computeRegionCentroids(renderedDistricts);
      regCentroids.forEach((rc) => {
        if (!onlySelected && regCentroids.length > 14) return;
        L.tooltip({
          permanent: true,
          direction: 'center',
          className: 'tn-region-label',
          offset: [0, -14],
        })
          .setLatLng([rc.centroid[0], rc.centroid[1]])
          .setContent(`${rc.region} Region`)
          .addTo(grp);
      });
    }

    // 3. Official Protected Areas (Forest Reserves, Game Reserves, Parks) with Centered Names
    const hasExplicitProtected = (mapConfig?.includedProtectedCategories?.length ?? 0) > 0;
    renderedProtectedAreas.forEach((pa) => {
      const latlngs = (pa.geometry.coordinates[0] ?? []).map(
        ([lon, lat]) => [lat, lon] as [number, number]
      );
      if (latlngs.length < 3) return;
      const isGame = pa.properties.featureCategory === 'Game Reserve';
      const isPark = pa.properties.featureCategory === 'National Park';
      const stroke = isGame ? '#b45309' : isPark ? '#15803d' : '#047857';
      const fill = isGame ? '#f59e0b' : isPark ? '#22c55e' : '#10b981';
      L.polygon(latlngs, {
        color: stroke,
        weight: hasExplicitProtected ? 1.8 : 1.1,
        fillColor: fill,
        fillOpacity: hasExplicitProtected ? 0.2 : 0.08,
        interactive: false,
      }).addTo(grp);

      if (showNames && hasExplicitProtected && renderedProtectedAreas.length <= 30) {
        const [cLat, cLon] = computePolygonCentroid(pa.geometry);
        L.tooltip({
          permanent: true,
          direction: 'center',
          className: 'tn-center-label',
        })
          .setLatLng([cLat, cLon])
          .setContent(pa.properties.name)
          .addTo(grp);
      }
    });

    // 4. River Basins (LineString geometry)
    if (mapConfig?.showRivers) {
      riverBasins.forEach((rb) => {
        const latlngs = (rb.geometry.coordinates ?? []).map(
          ([lon, lat]) => [lat, lon] as [number, number]
        );
        if (latlngs.length < 2) return;
        L.polyline(latlngs, {
          color: '#0284c7',
          weight: 2.2,
          dashArray: '6 4',
          interactive: false,
        }).addTo(grp);
      });
    }

    // 5. Custom Local SHP / Shared-Link / Open-Source Layers of Interest (with centered names & auto-zoom)
    const enabledCustomLayers = (mapConfig?.customInterestLayers ?? []).filter((l) => l.enabled);
    const customBoundsCoords: Array<[number, number]> = [];
    const pickFeatureLabel = (props: Record<string, unknown> | undefined): string => {
      if (!props) return '';
      const keys = [
        'ADM2_EN',
        'DIST_NAME',
        'DISTRICT',
        'district',
        'ADM1_EN',
        'REGION',
        'region',
        'RESERVE',
        'FOREST',
        'NAME',
        'Name',
        'name',
        'site_name',
        'LABEL',
        'label',
        'TITLE',
        'title',
      ];
      for (const k of keys) {
        const v = props[k];
        if (v !== undefined && v !== null && String(v).trim().length > 0) {
          return String(v).trim();
        }
      }
      return '';
    };

    enabledCustomLayers.forEach((layer) => {
      let labelCount = 0;
      layer.features.forEach((feat) => {
        const featName = pickFeatureLabel(feat.properties as Record<string, unknown>);
        if (feat.geometry.type === 'Point') {
          const [lon, lat] = feat.geometry.coordinates;
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            customBoundsCoords.push([lat, lon]);
            const m = L.circleMarker([lat, lon], {
              radius: 5,
              fillColor: layer.color,
              color: '#ffffff',
              weight: 1.4,
              fillOpacity: 0.92,
            });
            if (featName) m.bindTooltip(featName, { direction: 'top' });
            m.addTo(grp);
          }
        } else if (feat.geometry.type === 'Polygon') {
          const outer = feat.geometry.coordinates[0] ?? [];
          const ll = outer
            .filter(([lon, lat]) => Number.isFinite(lat) && Number.isFinite(lon))
            .map(([lon, lat]) => [lat, lon] as [number, number]);
          if (ll.length >= 3) {
            ll.forEach((pt) => customBoundsCoords.push(pt));
            const poly = L.polygon(ll, {
              color: layer.color,
              weight: 2.2,
              fillColor: layer.color,
              fillOpacity: 0.18,
              interactive: true,
            });
            if (featName) poly.bindTooltip(`${featName} (${layer.name})`, { sticky: true });
            poly.addTo(grp);

            if (mapConfig?.showCenterNames !== false && featName && labelCount < 75) {
              const cLat = ll.reduce((acc, p) => acc + p[0], 0) / ll.length;
              const cLon = ll.reduce((acc, p) => acc + p[1], 0) / ll.length;
              L.marker([cLat, cLon], {
                interactive: false,
                icon: L.divIcon({
                  className: 'tn-custom-shp-label',
                  html: `<div style="font-size:10px;font-weight:700;color:#0f172a;background:rgba(255,255,255,0.88);padding:1px 5px;border-radius:3px;border:1px solid ${layer.color};white-space:nowrap;transform:translate(-50%,-50%);display:inline-block;box-shadow:0 1px 2px rgba(0,0,0,0.12);">${featName.replace(/</g, '&lt;')}</div>`,
                  iconSize: [0, 0],
                }),
              }).addTo(grp);
              labelCount++;
            }
          }
        } else if (feat.geometry.type === 'LineString') {
          const ll = feat.geometry.coordinates
            .filter(([lon, lat]) => Number.isFinite(lat) && Number.isFinite(lon))
            .map(([lon, lat]) => [lat, lon] as [number, number]);
          if (ll.length >= 2) {
            ll.forEach((pt) => customBoundsCoords.push(pt));
            const line = L.polyline(ll, { color: layer.color, weight: 2.5, interactive: true });
            if (featName) line.bindTooltip(`${featName} (${layer.name})`, { sticky: true });
            line.addTo(grp);
          }
        }
      });
    });

    // 6. CSV Points (only if includeCsvLayer is not false)
    if (mapConfig?.includeCsvLayer !== false) {
      pointFeatures.forEach((f, idx) => {
        if (f.geometry.type !== 'Point') return;
        const [lon, lat] = f.geometry.coordinates;
        const label = String(
          f.properties.site_name ?? f.properties.name ?? f.properties.point_id ?? `Point ${idx + 1}`
        );
        L.circleMarker([lat, lon], {
          radius: 5,
          fillColor: '#dc2626',
          color: '#ffffff',
          weight: 1.5,
          fillOpacity: 0.95,
        })
          .bindTooltip(label, { direction: 'top' })
          .addTo(grp);
      });
    }

    // Auto-zoom to newly auto-picked / enabled local SHP or custom layer immediately
    const customSig = enabledCustomLayers.map((l) => l.id).join('|');
    if (customSig && customSig !== lastCustomLayerSigRef.current && customBoundsCoords.length > 0) {
      lastCustomLayerSigRef.current = customSig;
      try {
        map.fitBounds(L.latLngBounds(customBoundsCoords).pad(0.14), { maxZoom: 14 });
        fittedOnceRef.current = true;
      } catch {
        // Ignore invalid bounds
      }
    } else if (!customSig) {
      lastCustomLayerSigRef.current = '';
    }

    if (!fittedOnceRef.current && openVertices.length < 3 && onlySelected && renderedDistricts.length > 0) {
      const coords: Array<[number, number]> = [];
      renderedDistricts.forEach((d) =>
        (d.geometry.coordinates[0] ?? []).forEach(([lon, lat]) => coords.push([lat, lon]))
      );
      if (coords.length > 0) {
        map.fitBounds(L.latLngBounds(coords).pad(0.18));
        fittedOnceRef.current = true;
      }
    }
  }, [renderedDistricts, renderedProtectedAreas, riverBasins, pointFeatures, mapConfig, openVertices.length]);

  // Draw Interactive Primary Polygon + QGIS Drawn Polygons + Vertex Handles
  useEffect(() => {
    const map = mapRef.current;
    const grp = editLayerRef.current;
    if (!map || !grp) return;
    grp.clearLayers();

    const sym = mapConfig?.polygonSymbology;
    const strokeColor = sym?.strokeColor || '#065f46';
    const fillColor = sym?.fillColor || '#10b981';
    const fillOpacity = sym?.fillOpacity ?? 0.22;
    const strokeWidth = sym?.strokeWidth ?? 3;
    const dashArray =
      sym?.dashPattern === 'dashed' ? '8 5' : sym?.dashPattern === 'dotted' ? '2 5' : undefined;
    const showVertices = sym?.showVertices !== false;

    // Render user-drawn QGIS polygons
    drawnPolygons.forEach((dp) => {
      const ll = dp.ring.map(([lon, lat]) => [lat, lon] as [number, number]);
      if (ll.length < 3) return;
      L.polygon(ll, {
        color: dp.color,
        weight: strokeWidth,
        dashArray,
        fillColor: dp.color,
        fillOpacity: Math.min(0.45, fillOpacity),
      })
        .bindTooltip(
          `${dp.name} (${computeRingAreaKm2(dp.ring).toFixed(2)} km²)`,
          { permanent: mapConfig?.showCenterNames !== false, direction: 'center', className: 'tn-center-label' }
        )
        .addTo(grp);
    });

    if (openVertices.length < 3) return;

    const latlngs = openVertices.map(([lon, lat]) => [lat, lon] as [number, number]);
    const poly = L.polygon(latlngs, {
      color: strokeColor,
      weight: strokeWidth,
      dashArray,
      fillColor,
      fillOpacity,
    }).addTo(grp);

    if (!fittedOnceRef.current) {
      map.fitBounds(poly.getBounds().pad(0.25));
      fittedOnceRef.current = true;
    }

    if (!showVertices && toolMode !== 'delete') return;

    const isDelete = toolMode === 'delete';

    openVertices.forEach(([lon, lat], idx) => {
      const vertexIcon = L.divIcon({
        className: 'terranova-vertex-handle',
        html: `<div style="width:16px;height:16px;border-radius:9999px;background:${
          isDelete ? '#dc2626' : '#ffffff'
        };border:3px solid ${strokeColor};box-shadow:0 1px 4px rgba(0,0,0,0.45);cursor:${
          isDelete ? 'pointer' : 'grab'
        };"></div>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      });

      const marker = L.marker([lat, lon], {
        icon: vertexIcon,
        draggable: toolMode === 'edit',
      }).addTo(grp);

      marker.bindTooltip(
        isDelete
          ? `Tap/click to remove Vertex ${idx + 1}`
          : `Drag Vertex ${idx + 1} (Right-click to delete)`,
        { direction: 'top', offset: [0, -8] }
      );

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        const [snappedLat, snappedLon] = applySnapRef.current(pos.lat, pos.lng);
        const nextOpen = openVertices.map((v, i) => (i === idx ? [snappedLon, snappedLat] : v));
        commitVertices(nextOpen);
      });

      marker.on('click', () => {
        if (toolModeRef.current !== 'delete' || openVertices.length <= 3) return;
        const nextOpen = openVertices.filter((_, i) => i !== idx);
        commitVertices(nextOpen);
      });

      marker.on('contextmenu', (ev) => {
        L.DomEvent.stopPropagation(ev);
        if (openVertices.length <= 3) return;
        const nextOpen = openVertices.filter((_, i) => i !== idx);
        commitVertices(nextOpen);
      });
    });

    if (toolMode === 'edit') {
      for (let i = 0; i < openVertices.length; i++) {
        const a = openVertices[i];
        const b = openVertices[(i + 1) % openVertices.length];
        const midLon = (a[0] + b[0]) / 2;
        const midLat = (a[1] + b[1]) / 2;

        const midIcon = L.divIcon({
          className: 'terranova-mid-handle',
          html: '<div style="width:12px;height:12px;border-radius:9999px;background:rgba(16,185,129,0.85);border:2px solid #ffffff;box-shadow:0 1px 3px rgba(0,0,0,0.35);cursor:crosshair;"></div>',
          iconSize: [12, 12],
          iconAnchor: [6, 6],
        });

        const midMarker = L.marker([midLat, midLon], { icon: midIcon }).addTo(grp);
        midMarker.bindTooltip('Tap/click to insert vertex', { direction: 'top' });
        midMarker.on('click', () => {
          const nextOpen = [
            ...openVertices.slice(0, i + 1),
            [Number(midLon.toFixed(6)), Number(midLat.toFixed(6))],
            ...openVertices.slice(i + 1),
          ];
          commitVertices(nextOpen);
        });
      }
    }
  });

  // Render Draw Draft & Measure Overlays
  useEffect(() => {
    const grp = overlayLayerRef.current;
    if (!grp) return;
    grp.clearLayers();

    if (draftVertices.length > 0) {
      const ll = draftVertices.map(([lon, lat]) => [lat, lon] as [number, number]);
      if (ll.length >= 3) {
        L.polygon(ll, {
          color: '#0284c7',
          weight: 2.5,
          dashArray: '5 4',
          fillColor: '#38bdf8',
          fillOpacity: 0.2,
        }).addTo(grp);
      } else if (ll.length === 2) {
        L.polyline(ll, { color: '#0284c7', weight: 2.5, dashArray: '5 4' }).addTo(grp);
      }
      ll.forEach(([lat, lon], idx) => {
        L.circleMarker([lat, lon], {
          radius: 5.5,
          fillColor: '#0284c7',
          color: '#ffffff',
          weight: 2,
          fillOpacity: 1,
        })
          .bindTooltip(`Draft Pt ${idx + 1}`, { direction: 'top' })
          .addTo(grp);
      });
    }

    if (measurePts.length > 0) {
      if (measurePts.length >= 2) {
        L.polyline(measurePts, {
          color: '#d97706',
          weight: 3,
          dashArray: '6 4',
        }).addTo(grp);
      }
      if (measurePts.length >= 3) {
        L.polygon(measurePts, {
          color: '#d97706',
          weight: 1.5,
          fillColor: '#fbbf24',
          fillOpacity: 0.14,
          interactive: false,
        }).addTo(grp);
      }
      measurePts.forEach(([lat, lon], idx) => {
        L.circleMarker([lat, lon], {
          radius: 4.5,
          fillColor: '#d97706',
          color: '#ffffff',
          weight: 1.5,
          fillOpacity: 1,
        })
          .bindTooltip(`M${idx + 1}`, { direction: 'top' })
          .addTo(grp);
      });
    }
  }, [draftVertices, measurePts]);

  const measureStats = useMemo(() => {
    if (measurePts.length < 2) return null;
    const distKm = computePathDistanceKm(measurePts);
    let areaKm2 = 0;
    if (measurePts.length >= 3) {
      const ringLonLat = [...measurePts.map(([lat, lon]) => [lon, lat]), [measurePts[0][1], measurePts[0][0]]];
      areaKm2 = computeRingAreaKm2(ringLonLat);
    }
    return { distKm, areaKm2, areaHa: areaKm2 * 100 };
  }, [measurePts]);

  const cursorTelemetry = useMemo(() => {
    if (!cursorCoord) return null;
    const dms = formatCoordinateAsDms(cursorCoord.lat, cursorCoord.lon);
    const utm = wgs84ToUtm(cursorCoord.lat, cursorCoord.lon);
    return { dms: dms.dmsPair, utm: `${utm.epsg} E${Math.round(utm.easting)} N${Math.round(utm.northing)}` };
  }, [cursorCoord]);

  const hasActivePolygon = openVertices.length >= 3 || drawnPolygons.length > 0;
  const undoEnabled = canUndo || localHistory.length > 0;
  const redoEnabled = canRedo || localRedo.length > 0;

  return (
    <div className="space-y-2.5" data-allow-gis-context="true">
      {/* Row 1: QGIS Mode Switcher + Snapping + Undo / Redo */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setToolMode('edit')}
            className={`px-2.5 py-1.5 rounded-md font-medium flex items-center gap-1.5 cursor-pointer ${
              toolMode === 'edit'
                ? 'bg-emerald-800 text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
            }`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            <span>Edit Vertices</span>
          </button>

          <button
            type="button"
            onClick={() => setToolMode('draw')}
            className={`px-2.5 py-1.5 rounded-md font-medium flex items-center gap-1.5 cursor-pointer ${
              toolMode === 'draw'
                ? 'bg-sky-700 text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>Draw Polygon</span>
          </button>

          <button
            type="button"
            onClick={() => setToolMode('measure')}
            className={`px-2.5 py-1.5 rounded-md font-medium flex items-center gap-1.5 cursor-pointer ${
              toolMode === 'measure'
                ? 'bg-amber-600 text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
            }`}
          >
            <Ruler className="w-3.5 h-3.5" />
            <span>Ruler / Area</span>
          </button>

          <button
            type="button"
            onClick={() => setToolMode(toolMode === 'delete' ? 'edit' : 'delete')}
            disabled={openVertices.length <= 3}
            className={`px-2.5 py-1.5 rounded-md font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
              toolMode === 'delete'
                ? 'bg-rose-700 text-white'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete Vertex</span>
          </button>

          <button
            type="button"
            onClick={() => setSnapEnabled((v) => !v)}
            className={`px-2.5 py-1.5 rounded-md font-medium flex items-center gap-1 cursor-pointer ${
              snapEnabled
                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700'
                : 'bg-white dark:bg-slate-900 text-slate-500 border border-slate-300 dark:border-slate-700'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            <span>Snap {snapEnabled ? `${snapKm}km` : 'OFF'}</span>
          </button>

          {snapEnabled && (
            <input
              type="range"
              min={0.1}
              max={3}
              step={0.1}
              value={snapKm}
              onChange={(e) => setSnapKm(Number(e.target.value))}
              className="w-16 accent-emerald-700"
              title="Snap radius (km)"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!undoEnabled}
            onClick={handleLocalUndo}
            className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            disabled={!redoEnabled}
            onClick={handleLocalRedo}
            className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Redo2 className="w-3.5 h-3.5" />
            <span>Redo</span>
          </button>
          <button
            type="button"
            onClick={handleZoomToActive}
            className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer"
            title="Zoom to active extent"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Fit</span>
          </button>
          <button
            type="button"
            disabled={!hasManualEdits}
            onClick={() => {
              setLocalHistory([]);
              setLocalRedo([]);
              onResetToAuto();
            }}
            className="px-2.5 py-1.5 rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reset Hull</span>
          </button>
        </div>
      </div>

      {/* Row 2: QGIS Geoprocessing Tools (Buffer, Simplify, Smooth, Convex Hull, Envelope) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-slate-600 dark:text-slate-300 mr-1">
            QGIS Geoprocessing:
          </span>
          <button
            type="button"
            disabled={!hasActivePolygon}
            onClick={() => runGeoprocessing('buffer1')}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Expand className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
            <span>+1 km Buffer</span>
          </button>
          <button
            type="button"
            disabled={!hasActivePolygon}
            onClick={() => runGeoprocessing('buffer2')}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer disabled:opacity-40"
          >
            +2 km
          </button>
          <button
            type="button"
            disabled={!hasActivePolygon}
            onClick={() => runGeoprocessing('buffer5')}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer disabled:opacity-40"
          >
            +5 km
          </button>
          <button
            type="button"
            disabled={!hasActivePolygon}
            onClick={() => runGeoprocessing('simplify')}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-sky-50 dark:hover:bg-sky-950/40 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Wand2 className="w-3 h-3 text-sky-600" />
            <span>Simplify</span>
          </button>
          <button
            type="button"
            disabled={!hasActivePolygon}
            onClick={() => runGeoprocessing('smooth')}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-sky-50 dark:hover:bg-sky-950/40 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Sparkles className="w-3 h-3 text-indigo-600" />
            <span>Smooth</span>
          </button>
          <button
            type="button"
            disabled={!hasActivePolygon}
            onClick={() => runGeoprocessing('convex')}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Hexagon className="w-3 h-3 text-emerald-700" />
            <span>Convex Hull</span>
          </button>
          <button
            type="button"
            disabled={!hasActivePolygon}
            onClick={() => runGeoprocessing('bbox')}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Square className="w-3 h-3 text-slate-600" />
            <span>Envelope</span>
          </button>
        </div>

        {drawnPolygons.length > 0 && onDrawnPolygonsChange && (
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-emerald-700 dark:text-emerald-400">
              {drawnPolygons.length} drawn polygon(s)
            </span>
            <button
              type="button"
              onClick={() => onDrawnPolygonsChange(drawnPolygons.slice(0, -1))}
              className="px-2 py-0.5 rounded border border-rose-300 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
            >
              Remove Last
            </button>
          </div>
        )}
      </div>

      {/* Draw New Polygon Bar */}
      {toolMode === 'draw' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-sky-900 dark:text-sky-200">
              Tap/Click map to place polygon vertices ({draftVertices.length} pts)
            </span>
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder="Polygon name"
              className="px-2 py-1 text-xs rounded border border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-950 w-44"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={draftVertices.length === 0}
              onClick={() => setDraftVertices((prev) => prev.slice(0, -1))}
              className="px-2.5 py-1 rounded border border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-900 cursor-pointer disabled:opacity-40"
            >
              Step Back
            </button>
            <button
              type="button"
              disabled={draftVertices.length < 3}
              onClick={finishDraftPolygon}
              className="px-3 py-1 rounded bg-sky-700 hover:bg-sky-800 text-white font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Finish Polygon</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDraftVertices([]);
                setToolMode('edit');
              }}
              className="px-2 py-1 rounded text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Measure Distance / Area Bar */}
      {toolMode === 'measure' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs">
          <div className="font-mono text-amber-950 dark:text-amber-200">
            {measureStats
              ? `Distance: ${measureStats.distKm.toFixed(2)} km${
                  measureStats.areaKm2 > 0
                    ? ` · Enclosed Area: ${measureStats.areaKm2.toFixed(2)} km² (${measureStats.areaHa.toFixed(1)} ha)`
                    : ''
                }`
              : 'Tap/click two or more points on the map to measure geodesic distance (km) and enclosed area (ha).'}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={measurePts.length === 0}
              onClick={() => setMeasurePts([])}
              className="px-2.5 py-1 rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 cursor-pointer disabled:opacity-40"
            >
              Clear Ruler
            </button>
          </div>
        </div>
      )}

      {/* Responsive Interactive Map Canvas */}
      <div
        ref={containerRef}
        className="w-full h-[340px] sm:h-[440px] lg:h-[500px] rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden z-0"
      />

      {/* Live WGS84 / DMS / UTM Telemetry Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
        <div className="flex items-center gap-1.5 min-w-0">
          <Crosshair className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <span className="truncate">
            {cursorCoord && cursorTelemetry
              ? `WGS84 ${cursorCoord.lat.toFixed(5)}, ${cursorCoord.lon.toFixed(5)} · ${cursorTelemetry.dms} · ${cursorTelemetry.utm}`
              : 'Move pointer or tap map to inspect WGS84 / DMS / UTM coordinates'}
          </span>
        </div>
        <div className="shrink-0 text-emerald-800 dark:text-emerald-400">
          {renderedDistricts.length} Districts · {renderedProtectedAreas.length} Reserves
        </div>
      </div>
    </div>
  );
};
