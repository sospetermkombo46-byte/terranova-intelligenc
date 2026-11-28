import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Calendar as CalendarIcon,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileUp,
  FolderPlus,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Maximize2,
  Navigation,
  Radio,
  Route,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CalendarEvent,
  ClimateObservation,
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  FieldInspectionRecord,
  FieldOperation,
  ProjectAssessment,
  ProtectedAreaFeature,
  RiskLevel,
  RiskThresholds,
  RiskWeights,
  Waypoint,
} from '../types/grmas.ts';
import {
  classifyBufferDistanceRisk,
  findDistrictForPoint,
  formatCoordinateAsDms,
  formatDms,
  haversineDistanceKm,
  isInsideTanzaniaBounds,
  minDistanceToPolygonKm,
  parseUniversalCoordinatePair,
  utmToWgs84,
  wgs84ToUtm,
} from '../gis/spatialMath.ts';
import {
  classifyRisk,
  computeDistrictRisk,
  DEFAULT_RISK_THRESHOLDS,
  DEFAULT_RISK_WEIGHTS,
  getRiskColor,
} from '../gis/riskEngine.ts';
import {
  exportAnalyzedFeaturesCsv,
  exportAnalyzedFeaturesXlsx,
  exportPointsAsShapefileZip,
  exportTrackedWaypointsGeoJson,
  exportTrackedWaypointsGpx,
  exportTrackedWaypointsKml,
  exportTrackedWaypointsKmz,
  parseAnyWaypointFile,
  triggerDownload,
  type TrackedWaypointExportItem,
  type TrackedWaypointExportTrack,
} from '../gis/importers.ts';
import {
  GeotaggedPhotoPanel,
  type GeotaggedPhotoCommitItem,
} from './GeotaggedPhotoPanel.tsx';
export { WaypointTrackingStudio as WaypointsView } from './WaypointTrackingStudio.tsx';
import { FieldInspectionModal } from './FieldInspectionModal.tsx';

const WAYPOINT_CATEGORIES: Waypoint['category'][] = [
  'Sampling',
  'Hydrology',
  'Forestry',
  'Hazard',
  'Infrastructure',
];

const FIELD_OP_CATEGORIES: FieldOperation['category'][] = [
  'Flood Survey',
  'Forest Patrol',
  'Water Quality',
  'Soil Audit',
  'Boundary Verification',
];

const SEVERITY_LEVELS: RiskLevel[] = ['Low', 'Moderate', 'High', 'Critical'];

const BATCH_COLORS = ['#059669', '#2563eb', '#d97706', '#dc2626', '#7c3aed', '#0891b2'];

type MiniBasemapKey = 'osm' | 'satellite' | 'topo' | 'esri_street' | 'dark';

const MINI_BASEMAPS: Record<MiniBasemapKey, { label: string; url: string; attr: string }> = {
  osm: {
    label: 'Street Map (Voyager · No Key)',
    url: '/api/tiles/voyager/{z}/{x}/{y}.png',
    attr: '&copy; CARTO · OpenMap Data',
  },
  satellite: {
    label: 'Satellite Imagery (Esri · No Key)',
    url: '/api/tiles/satellite/{z}/{x}/{y}.png',
    attr: 'Tiles &copy; Esri World Imagery',
  },
  topo: {
    label: 'Topo Terrain (Esri · No Key)',
    url: '/api/tiles/topo/{z}/{x}/{y}.png',
    attr: 'Tiles &copy; Esri World Topo',
  },
  esri_street: {
    label: 'World Street Atlas (Esri · No Key)',
    url: '/api/tiles/esri_street/{z}/{x}/{y}.png',
    attr: 'Tiles &copy; Esri World Street Map',
  },
  dark: {
    label: 'Dark GIS (CARTO · No Key)',
    url: '/api/tiles/dark/{z}/{x}/{y}.png',
    attr: '&copy; CARTO Dark Matter',
  },
};

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function spatialLocationLookup(
  lat: number,
  lon: number,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[]
) {
  const joined = findDistrictForPoint(lat, lon, districts);
  const districtId = joined.district?.properties.id ?? 'tz-outside';
  const districtName = joined.district?.properties.district ?? 'Outside Mapped District';
  const regionName = joined.district?.properties.region ?? 'Unassigned';

  let nearestPa: ProtectedAreaFeature | null = null;
  let minDist = Infinity;
  for (const pa of protectedAreas) {
    const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
    if (d < minDist) {
      minDist = d;
      nearestPa = pa;
    }
  }
  const protectedDistKm =
    nearestPa && Number.isFinite(minDist) ? Number(minDist.toFixed(2)) : null;
  const buf =
    protectedDistKm != null
      ? classifyBufferDistanceRisk(protectedDistKm)
      : { rangeLabel: '>10 km', tier: 'Low Risk' as const };

  const offlineName =
    nearestPa && protectedDistKm != null && protectedDistKm <= 12
      ? `${nearestPa.properties.name} (${protectedDistKm} km) · ${districtName}`
      : joined.district
        ? `${districtName}, ${regionName}`
        : `Site ${lat.toFixed(4)}, ${lon.toFixed(4)}`;

  return {
    joined,
    districtId,
    districtName,
    regionName,
    nearestProtected: nearestPa
      ? `${nearestPa.properties.name} (${nearestPa.properties.featureCategory})`
      : 'None in range',
    protectedDistKm,
    bufferBand: `${buf.rangeLabel} · ${buf.tier}`,
    offlineName,
    inTz: isInsideTanzaniaBounds(lat, lon),
  };
}

async function fetchReverseLocationName(
  lat: number,
  lon: number,
  onlineMode: boolean,
  token: string,
  fallbackName: string
): Promise<{ name: string; source: 'live' | 'spatial' }> {
  if (!onlineMode || !token) return { name: fallbackName, source: 'spatial' };
  try {
    const resp = await fetch(
      `/api/geocode/reverse?lat=${encodeURIComponent(lat.toFixed(6))}&lon=${encodeURIComponent(lon.toFixed(6))}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (resp.ok) {
      const data = (await resp.json()) as { ok?: boolean; shortName?: string };
      if (data.ok && data.shortName?.trim()) {
        return { name: data.shortName.trim(), source: 'live' };
      }
    }
  } catch {
    // graceful offline fallback
  }
  return { name: fallbackName, source: 'spatial' };
}

function extractCoordsFromImportPreview(
  preview: Awaited<ReturnType<typeof parseAnyWaypointFile>>
): Array<{
  lat: number;
  lon: number;
  rawName: string;
  elevationM: number;
  notes: string;
  timestamp: string;
  rawCategory: string;
}> {
  const out: Array<{
    lat: number;
    lon: number;
    rawName: string;
    elevationM: number;
    notes: string;
    timestamp: string;
    rawCategory: string;
  }> = [];

  const pushPt = (
    lat: number,
    lon: number,
    props: Record<string, string | number | boolean | null>,
    fallbackName: string
  ) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return;
    }
    const rawName = String(
      props.name ?? props.site_name ?? props.title ?? props.waypoint ?? props.grower_name ?? ''
    ).trim();
    const isGeneric = !rawName || /^(placemark|waypoint|wkt feature|site)\s*\d*$/i.test(rawName);
    const elev = Number(props.elevation_m ?? props.elevation ?? props.ele ?? 0);
    out.push({
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      rawName: isGeneric ? '' : rawName || fallbackName,
      elevationM: Number.isFinite(elev) ? Number(elev.toFixed(1)) : 0,
      notes: String(props.notes ?? props.description ?? props.remarks ?? '').trim(),
      timestamp: String(props.recorded_time ?? props.timestamp ?? props.time ?? '').trim(),
      rawCategory: String(props.category ?? props.type ?? props.gpx_type ?? '').trim(),
    });
  };

  preview.validFeatures.forEach((feat, idx) => {
    if (feat.geometry.type === 'Point') {
      pushPt(feat.geometry.coordinates[1], feat.geometry.coordinates[0], feat.properties, `Point ${idx + 1}`);
    } else if (feat.geometry.type === 'LineString') {
      const coords = feat.geometry.coordinates;
      const step = coords.length > 200 ? Math.ceil(coords.length / 200) : 1;
      for (let i = 0; i < coords.length; i += step) {
        const label = String(feat.properties.name ?? `Track ${idx + 1}`);
        pushPt(coords[i][1], coords[i][0], { ...feat.properties, name: `${label} · Pt ${i + 1}` }, `${label} Pt ${i + 1}`);
      }
    } else if (feat.geometry.type === 'Polygon') {
      const ring = feat.geometry.coordinates[0] ?? [];
      if (ring.length > 0) {
        const lat = ring.reduce((s, c) => s + c[1], 0) / ring.length;
        const lon = ring.reduce((s, c) => s + c[0], 0) / ring.length;
        pushPt(lat, lon, feat.properties, `Area ${idx + 1}`);
      }
    }
  });
  return out;
}

function buildDatasetFeaturesFromExportItems(items: TrackedWaypointExportItem[]): DatasetFeature[] {
  return items.map((w) => ({
    type: 'Feature',
    properties: {
      name: w.name,
      category: w.category,
      source_file: w.sourceFile ?? 'Field Entry',
      elevation_m: w.elevationM,
      notes: w.notes,
      timestamp: w.timestamp ?? '',
      _grmasDistrict: w.districtName,
      _grmasRegion: w.regionName,
      _grmasUtm: w.utm ?? '',
      _grmasDmsPair: w.dms ?? '',
      _grmasNearestProtected: w.nearestProtected ?? 'None',
      _grmasProtectedDistKm: w.protectedDistKm ?? null,
      _grmasBufferBand: w.bufferBand ?? '>10 km · Low Risk',
    },
    geometry: { type: 'Point', coordinates: [w.lon, w.lat] },
  }));
}

async function runMultiFormatExport(
  fmt: 'gpx' | 'kml' | 'kmz' | 'geojson' | 'csv' | 'xlsx' | 'shp',
  title: string,
  slug: string,
  items: TrackedWaypointExportItem[],
  tracks: TrackedWaypointExportTrack[]
) {
  if (items.length === 0) return;
  if (fmt === 'gpx') {
    triggerDownload(
      new Blob([exportTrackedWaypointsGpx(title, items, tracks)], { type: 'application/gpx+xml' }),
      `${slug}.gpx`
    );
  } else if (fmt === 'kml') {
    triggerDownload(
      new Blob([exportTrackedWaypointsKml(title, items, tracks)], {
        type: 'application/vnd.google-earth.kml+xml',
      }),
      `${slug}.kml`
    );
  } else if (fmt === 'kmz') {
    const blob = await exportTrackedWaypointsKmz(title, items, tracks);
    triggerDownload(blob, `${slug}.kmz`);
  } else if (fmt === 'geojson') {
    triggerDownload(
      new Blob([exportTrackedWaypointsGeoJson(title, items, tracks)], {
        type: 'application/geo+json',
      }),
      `${slug}.geojson`
    );
  } else if (fmt === 'csv') {
    const feats = buildDatasetFeaturesFromExportItems(items);
    const csv = exportAnalyzedFeaturesCsv(feats, {
      originalHeaders: ['name', 'category', 'source_file', 'elevation_m', 'notes', 'timestamp'],
    });
    triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${slug}.csv`);
  } else if (fmt === 'xlsx') {
    const feats = buildDatasetFeaturesFromExportItems(items);
    const blob = await exportAnalyzedFeaturesXlsx({
      datasetName: title,
      originalHeaders: ['name', 'category', 'source_file', 'elevation_m', 'notes', 'timestamp'],
      features: feats,
    });
    triggerDownload(blob, `${slug}.xlsx`);
  } else if (fmt === 'shp') {
    const blob = await exportPointsAsShapefileZip(slug, items);
    triggerDownload(blob, `${slug}_shapefile.zip`);
  }
}

/* ============================================================================
 * 1. GPS COORDINATE VALIDATION & MULTI-FILE WAYPOINT VALIDATOR
 * ========================================================================== */

interface GpsValidationViewProps {
  token: string;
  onlineMode: boolean;
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  waypoints: Waypoint[];
  weights?: RiskWeights;
  thresholds?: RiskThresholds;
  climateCache?: Record<string, ClimateObservation>;
  onSaveWaypoint: (wp: Omit<Waypoint, 'id' | 'createdAt' | 'createdBy'>) => Promise<void>;
  onSaveWaypointsBulk: (
    wps: Array<Omit<Waypoint, 'id' | 'createdAt' | 'createdBy'>>
  ) => Promise<void>;
  onCreateProject: (project: Omit<ProjectAssessment, 'id' | 'createdAt'>) => Promise<void>;
  onSaveDataset?: (dataset: Omit<DatasetRecord, 'id' | 'createdAt'>) => Promise<void>;
  onLocate: (lat: number, lon: number, label: string) => void;
}

interface ValidatedBatchItem {
  id: string;
  batchId: string;
  sourceFile: string;
  seq: number;
  name: string;
  autoName: string;
  nameIsAuto: boolean;
  category: Waypoint['category'];
  lat: number;
  lon: number;
  elevationM: number;
  inTz: boolean;
  districtId: string;
  districtName: string;
  regionName: string;
  nearestProtected: string;
  protectedDistKm: number | null;
  bufferBand: string;
  utmLabel: string;
  dmsPair: string;
  notes: string;
}

interface ValidatedFileBatch {
  id: string;
  fileName: string;
  format: DatasetRecord['format'];
  color: string;
  visible: boolean;
  connectAsTrack: boolean;
  category: Waypoint['category'];
  items: ValidatedBatchItem[];
}

export const GpsValidationView: React.FC<GpsValidationViewProps> = ({
  token,
  onlineMode,
  districts,
  protectedAreas,
  waypoints,
  weights = DEFAULT_RISK_WEIGHTS,
  thresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache,
  onSaveWaypoint,
  onSaveWaypointsBulk,
  onCreateProject,
  onSaveDataset,
  onLocate,
}) => {
  const [inputMode, setInputMode] = useState<'dd' | 'utm'>('dd');
  const [coordText, setCoordText] = useState('-6.8142, 39.2435');
  const [utmZone, setUtmZone] = useState(37);
  const [utmEasting, setUtmEasting] = useState(526925);
  const [utmNorthing, setUtmNorthing] = useState(9246760);

  // Retained Category + Auto-fetched Optional Name
  const [wpCategory, setWpCategory] = useState<Waypoint['category']>('Sampling');
  const [wpName, setWpName] = useState('');
  const [wpNameTouched, setWpNameTouched] = useState(false);
  const [autoName, setAutoName] = useState('');
  const [autoNameSource, setAutoNameSource] = useState<'live' | 'spatial' | null>(null);
  const [fetchingName, setFetchingName] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Multi-file validation batches
  const [batches, setBatches] = useState<ValidatedFileBatch[]>([]);
  const [parsing, setParsing] = useState(false);
  const [namingBusy, setNamingBusy] = useState(false);
  const [savingBusy, setSavingBusy] = useState(false);
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [projName, setProjName] = useState('');
  const [projClient, setProjClient] = useState('TerraNova GPS Validation Unit');
  const [projSector, setProjSector] = useState<ProjectAssessment['sector']>('Conservation');
  const [projAlsoDataset, setProjAlsoDataset] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Live Map refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const [basemap, setBasemap] = useState<MiniBasemapKey>('osm');
  const [clickPickMode, setClickPickMode] = useState(true);
  const [liveGpsPos, setLiveGpsPos] = useState<{ lat: number; lon: number; acc: number } | null>(null);
  const [gpsWatchActive, setGpsWatchActive] = useState(false);
  const gpsWatchIdRef = useRef<number | null>(null);

  const parsed = useMemo(() => {
    if (inputMode === 'dd') {
      const res = parseUniversalCoordinatePair(coordText);
      if (!res) return null;
      return { lat: res.lat, lon: res.lon };
    }
    if (!Number.isFinite(utmEasting) || !Number.isFinite(utmNorthing)) return null;
    const [lat, lon] = utmToWgs84(utmEasting, utmNorthing, utmZone, 'S');
    return { lat, lon };
  }, [inputMode, coordText, utmZone, utmEasting, utmNorthing]);

  const validation = useMemo(() => {
    if (!parsed) return null;
    const sp = spatialLocationLookup(parsed.lat, parsed.lon, districts, protectedAreas);
    const utm = wgs84ToUtm(parsed.lat, parsed.lon);
    let nearestWp: { name: string; distKm: number } | null = null;
    for (const w of waypoints) {
      const d = haversineDistanceKm(parsed.lat, parsed.lon, w.lat, w.lon);
      if (!nearestWp || d < nearestWp.distKm) {
        nearestWp = { name: w.name, distKm: d };
      }
    }
    return {
      ...sp,
      utm,
      dmsLat: formatDms(parsed.lat, true),
      dmsLon: formatDms(parsed.lon, false),
      nearestWp,
    };
  }, [parsed, districts, protectedAreas, waypoints]);

  // Auto-fetch coordinate location name whenever parsed coordinate changes
  useEffect(() => {
    if (!parsed || !validation) return;
    setAutoName(validation.offlineName);
    setAutoNameSource('spatial');

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setFetchingName(true);
      const res = await fetchReverseLocationName(
        parsed.lat,
        parsed.lon,
        onlineMode,
        token,
        validation.offlineName
      );
      if (!cancelled) {
        setAutoName(res.name);
        setAutoNameSource(res.source);
        if (!wpNameTouched) {
          setWpName(res.name);
        }
        setFetchingName(false);
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [parsed?.lat, parsed?.lon, validation?.offlineName, onlineMode, token, wpNameTouched]);

  const allValidatedItems = useMemo(
    () => batches.filter((b) => b.visible).flatMap((b) => b.items),
    [batches]
  );

  // Initialize Live Validation Map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, { center: [-6.369, 34.8888], zoom: 6 });
    tileRef.current = L.tileLayer(MINI_BASEMAPS.osm.url, {
      attribution: MINI_BASEMAPS.osm.attr,
      maxZoom: 19,
    }).addTo(map);
    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) map.removeLayer(tileRef.current);
    const cfg = MINI_BASEMAPS[basemap];
    tileRef.current = L.tileLayer(cfg.url, { attribution: cfg.attr, maxZoom: 19 }).addTo(map);
    tileRef.current.bringToBack();
  }, [basemap]);

  // Click on map auto-fills Lat/Lon & triggers auto-name fetch
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getContainer().style.cursor = clickPickMode ? 'crosshair' : '';
    const onClick = (e: L.LeafletMouseEvent) => {
      if (!clickPickMode) return;
      const lat = Number(e.latlng.lat.toFixed(6));
      const lon = Number(e.latlng.lng.toFixed(6));
      setInputMode('dd');
      setCoordText(`${lat}, ${lon}`);
      const utm = wgs84ToUtm(lat, lon);
      setUtmZone(utm.zone);
      setUtmEasting(Math.round(utm.easting));
      setUtmNorthing(Math.round(utm.northing));
      setWpNameTouched(false);
      setSavedNotice(
        `Picked ${lat.toFixed(5)}, ${lon.toFixed(5)} from live map. Auto-fetching location name (edit optionally or save under ${wpCategory}).`
      );
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      map.getContainer().style.cursor = '';
    };
  }, [clickPickMode, wpCategory]);

  // Render validated points, batch tracks, parks & live GPS on validation map
  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    // Protected areas subtle context
    protectedAreas.forEach((pa) => {
      const ring = (pa.geometry.coordinates[0] ?? []).map(
        ([lon, lat]) => [lat, lon] as [number, number]
      );
      if (ring.length >= 3) {
        L.polygon(ring, {
          color: '#065f46',
          weight: 1,
          fillColor: '#10b981',
          fillOpacity: 0.1,
          interactive: false,
        }).addTo(group);
      }
    });

    // Multi-file batches
    batches
      .filter((b) => b.visible)
      .forEach((b) => {
        if (b.connectAsTrack && b.items.length >= 2) {
          L.polyline(
            b.items.map((pt) => [pt.lat, pt.lon] as [number, number]),
            { color: b.color, weight: 2.5, dashArray: '5,4', opacity: 0.85 }
          ).addTo(group);
        }
        b.items.forEach((pt) => {
          L.circleMarker([pt.lat, pt.lon], {
            radius: 6,
            color: pt.inTz ? '#ffffff' : '#f59e0b',
            weight: 2,
            fillColor: pt.inTz ? b.color : '#dc2626',
            fillOpacity: 0.92,
          })
            .bindPopup(
              `<div style="font-size:12px"><strong>${escapeHtml(pt.name)}</strong><br/>${escapeHtml(pt.category)} · ${escapeHtml(pt.sourceFile)}<br/><code>${pt.lat.toFixed(5)}, ${pt.lon.toFixed(5)}</code><br/>${escapeHtml(pt.districtName)}, ${escapeHtml(pt.regionName)}<br/>${pt.inTz ? 'PASS (In Tanzania)' : 'WARNING (Outside TZ)'} · ${escapeHtml(pt.bufferBand)}</div>`
            )
            .addTo(group);
        });
      });

    // Active single validated point
    if (parsed && validation) {
      L.circleMarker([parsed.lat, parsed.lon], {
        radius: 9,
        color: '#ffffff',
        weight: 3,
        fillColor: validation.inTz ? '#059669' : '#d97706',
        fillOpacity: 1,
      })
        .bindPopup(
          `<div style="font-size:12px"><strong>${escapeHtml(wpName || autoName || 'Active Coordinate')}</strong><br/><code>${parsed.lat.toFixed(5)}, ${parsed.lon.toFixed(5)}</code><br/>${escapeHtml(validation.districtName)}, ${escapeHtml(validation.regionName)}</div>`
        )
        .addTo(group);
    }

    // Live GPS dot
    if (liveGpsPos) {
      L.circleMarker([liveGpsPos.lat, liveGpsPos.lon], {
        radius: 7,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#2563eb',
        fillOpacity: 1,
      }).addTo(group);
    }
  }, [batches, parsed, validation, wpName, autoName, protectedAreas, liveGpsPos]);

  const handleFitMap = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const pts: [number, number][] = allValidatedItems.map((p) => [p.lat, p.lon]);
    if (parsed) pts.push([parsed.lat, parsed.lon]);
    if (liveGpsPos) pts.push([liveGpsPos.lat, liveGpsPos.lon]);
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.setView(pts[0], 12);
    } else {
      map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 14 });
    }
  }, [allValidatedItems, parsed, liveGpsPos]);

  const toggleLiveGps = () => {
    if (gpsWatchActive) {
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      }
      gpsWatchIdRef.current = null;
      setGpsWatchActive(false);
      return;
    }
    if (!navigator.geolocation) {
      setSavedNotice('Device geolocation is not available in this browser.');
      return;
    }
    setGpsWatchActive(true);
    gpsWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lon = Number(pos.coords.longitude.toFixed(6));
        setLiveGpsPos({ lat, lon, acc: Math.round(pos.coords.accuracy || 0) });
      },
      (err) => {
        setSavedNotice(`Live GPS error: ${err.message}`);
        setGpsWatchActive(false);
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  };

  useEffect(() => {
    return () => {
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      }
    };
  }, []);

  // Multi-file batch upload for GPS Validation
  const handleBatchFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setParsing(true);
    const added: ValidatedFileBatch[] = [];
    for (let idx = 0; idx < files.length; idx++) {
      const f = files[idx];
      try {
        const preview = await parseAnyWaypointFile(
          f,
          districts,
          protectedAreas,
          false,
          weights,
          thresholds,
          climateCache
        );
        const rawPts = extractCoordsFromImportPreview(preview);
        if (rawPts.length === 0) continue;
        const batchId = `gpsb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const items: ValidatedBatchItem[] = rawPts.map((pt, i) => {
          const sp = spatialLocationLookup(pt.lat, pt.lon, districts, protectedAreas);
          const utm = wgs84ToUtm(pt.lat, pt.lon);
          const dms = formatCoordinateAsDms(pt.lat, pt.lon);
          const defaultAuto = `${sp.offlineName} #${i + 1}`;
          return {
            id: `${batchId}-${i}`,
            batchId,
            sourceFile: f.name,
            seq: i + 1,
            name: pt.rawName || defaultAuto,
            autoName: defaultAuto,
            nameIsAuto: !pt.rawName,
            category: wpCategory,
            lat: pt.lat,
            lon: pt.lon,
            elevationM: pt.elevationM,
            inTz: sp.inTz,
            districtId: sp.districtId,
            districtName: sp.districtName,
            regionName: sp.regionName,
            nearestProtected: sp.nearestProtected,
            protectedDistKm: sp.protectedDistKm,
            bufferBand: sp.bufferBand,
            utmLabel: `${utm.epsg} E${Math.round(utm.easting)} N${Math.round(utm.northing)}`,
            dmsPair: dms.dmsPair,
            notes: pt.notes,
          };
        });
        added.push({
          id: batchId,
          fileName: f.name,
          format: preview.format,
          color: BATCH_COLORS[(batches.length + added.length) % BATCH_COLORS.length],
          visible: true,
          connectAsTrack: items.length >= 2,
          category: wpCategory,
          items,
        });
      } catch {
        // skip unsupported/corrupt file silently with summary
      }
    }
    if (added.length > 0) {
      setBatches((prev) => [...prev, ...added]);
      const count = added.reduce((s, b) => s + b.items.length, 0);
      setSavedNotice(
        `Validated ${count} coordinate(s) across ${added.length} file(s). Names auto-fetched from coordinates — edit optionally or commit to Waypoints.`
      );
      window.setTimeout(() => handleFitMap(), 120);
    }
    setParsing(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFetchLiveNamesForValidated = async () => {
    const items = allValidatedItems;
    if (items.length === 0) return;
    setNamingBusy(true);
    const resolved = new Map<string, string>();
    const cap = Math.min(items.length, 50);
    for (let i = 0; i < cap; i++) {
      const it = items[i];
      const res = await fetchReverseLocationName(it.lat, it.lon, onlineMode, token, it.autoName);
      resolved.set(it.id, res.name);
      if (i > 0 && i % 4 === 0) await new Promise((r) => setTimeout(r, 200));
    }
    setBatches((prev) =>
      prev.map((b) => ({
        ...b,
        items: b.items.map((it) => {
          const n = resolved.get(it.id);
          return n ? { ...it, name: n, autoName: n, nameIsAuto: true } : it;
        }),
      }))
    );
    setNamingBusy(false);
    setSavedNotice(`Auto-fetched live place names for ${resolved.size} validated coordinate(s).`);
  };

  const handleSaveAsWaypoint = async () => {
    if (!parsed || !validation) return;
    const finalName =
      wpName.trim() ||
      autoName.trim() ||
      validation.offlineName ||
      `Validated Point (${parsed.lat.toFixed(4)}, ${parsed.lon.toFixed(4)})`;
    setSavingBusy(true);
    try {
      await onSaveWaypoint({
        name: finalName,
        category: wpCategory,
        lat: Number(parsed.lat.toFixed(6)),
        lon: Number(parsed.lon.toFixed(6)),
        elevationM: 250,
        districtId: validation.districtId,
        districtName: validation.districtName,
        regionName: validation.regionName,
        notes: `Validated via TerraNova GPS Engine (${validation.utm.epsg} · ${validation.bufferBand})`,
        verified: validation.inTz,
      });
      // Retain wpCategory! Clear touched flag so next coordinate auto-fetches cleanly
      setWpName('');
      setWpNameTouched(false);
      setSavedNotice(`Saved "${finalName}" under ${wpCategory} to Field Waypoints registry.`);
    } finally {
      setSavingBusy(false);
    }
  };

  const handleSaveAllBatchesToWaypoints = async () => {
    if (allValidatedItems.length === 0) return;
    setSavingBusy(true);
    try {
      await onSaveWaypointsBulk(
        allValidatedItems.map((it) => ({
          name: it.name.trim() || it.autoName,
          category: it.category,
          lat: it.lat,
          lon: it.lon,
          elevationM: it.elevationM,
          districtId: it.districtId,
          districtName: it.districtName,
          regionName: it.regionName,
          notes: [it.notes, `GPS Validated (${it.utmLabel})`, `Source: ${it.sourceFile}`]
            .filter(Boolean)
            .join(' · '),
          verified: it.inTz,
        }))
      );
      setSavedNotice(`Committed ${allValidatedItems.length} validated waypoint(s) to registry.`);
    } finally {
      setSavingBusy(false);
    }
  };

  const buildGpsExportItems = (): {
    items: TrackedWaypointExportItem[];
    tracks: TrackedWaypointExportTrack[];
  } => {
    const items: TrackedWaypointExportItem[] = allValidatedItems.map((it) => ({
      name: it.name || it.autoName,
      category: it.category,
      lat: it.lat,
      lon: it.lon,
      elevationM: it.elevationM,
      districtName: it.districtName,
      regionName: it.regionName,
      notes: it.notes,
      sourceFile: it.sourceFile,
      sequence: it.seq,
      utm: it.utmLabel,
      dms: it.dmsPair,
      nearestProtected: it.nearestProtected,
      protectedDistKm: it.protectedDistKm,
      bufferBand: it.bufferBand,
    }));
    if (items.length === 0 && parsed && validation) {
      items.push({
        name: wpName.trim() || autoName || validation.offlineName,
        category: wpCategory,
        lat: parsed.lat,
        lon: parsed.lon,
        elevationM: 0,
        districtName: validation.districtName,
        regionName: validation.regionName,
        notes: 'Validated coordinate',
        sourceFile: 'GPS Validation',
        sequence: 1,
        utm: `${validation.utm.epsg} E${validation.utm.easting} N${validation.utm.northing}`,
        dms: `${validation.dmsLat} ${validation.dmsLon}`,
        nearestProtected: validation.nearestProtected,
        protectedDistKm: validation.protectedDistKm,
        bufferBand: validation.bufferBand,
      });
    }
    const tracks: TrackedWaypointExportTrack[] = batches
      .filter((b) => b.visible && b.connectAsTrack && b.items.length >= 2)
      .map((b) => ({
        name: b.fileName,
        color: b.color,
        points: b.items.map((i) => ({ lat: i.lat, lon: i.lon, elevationM: i.elevationM })),
      }));
    return { items, tracks };
  };

  const handleSaveAsProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const { items, tracks } = buildGpsExportItems();
    if (items.length === 0 || !projName.trim()) return;
    setSavingBusy(true);
    try {
      const avgLat = items.reduce((s, p) => s + p.lat, 0) / items.length;
      const avgLon = items.reduce((s, p) => s + p.lon, 0) / items.length;
      const sp = spatialLocationLookup(avgLat, avgLon, districts, protectedAreas);
      const comp = sp.joined.district
        ? computeDistrictRisk(sp.joined.district, weights, thresholds, climateCache)
        : null;
      const parksSet = new Set<string>();
      items.forEach((it) => {
        protectedAreas.forEach((pa) => {
          if (minDistanceToPolygonKm(it.lat, it.lon, pa.geometry) <= 5) {
            parksSet.add(pa.properties.name);
          }
        });
      });
      const overlappingParks = [...parksSet];
      const score = Number(
        Math.min(100, (comp?.compositeScore ?? 50) + (overlappingParks.length > 0 ? 12 : 0)).toFixed(1)
      );
      await onCreateProject({
        name: projName.trim(),
        clientOrAgency: projClient.trim() || 'TerraNova GPS Validation',
        sector: projSector,
        lat: Number(avgLat.toFixed(5)),
        lon: Number(avgLon.toFixed(5)),
        bufferKm: 5,
        districtId: sp.districtId,
        districtName: sp.districtName,
        regionName: sp.regionName,
        computedRiskScore: score,
        riskLevel: classifyRisk(score, thresholds),
        protectedAreaOverlap: overlappingParks.length > 0,
        overlappingParks,
        mitigationNotes: `GPS Validation batch (${items.length} validated coordinates across ${Math.max(1, batches.length)} source(s)).`,
        status: 'Active',
      });
      if (projAlsoDataset && onSaveDataset) {
        const feats = buildDatasetFeaturesFromExportItems(items);
        await onSaveDataset({
          name: `${projName.trim()} (Validated GPS Layer)`,
          format: 'GeoJSON',
          category: 'Field Survey',
          featureCount: feats.length,
          crs: 'EPSG:4326',
          source: 'GPS Coordinate Validation Batch',
          observedDate: new Date().toISOString().slice(0, 10),
          uncertaintyNote: 'Validated against Tanzania national envelope & UTM 35S-37S.',
          visibleOnMap: true,
          color: '#059669',
          duplicatesRemoved: 0,
          validationWarnings: [],
          features: feats,
          originalHeaders: ['name', 'category', 'source_file', 'elevation_m', 'notes', 'timestamp'],
        });
      }
      setShowProjectModal(false);
      setSavedNotice(`Saved project "${projName.trim()}" (${items.length} validated point(s))${tracks.length > 0 ? ` + ${tracks.length} track(s)` : ''}.`);
    } finally {
      setSavingBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Compass className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            <span>GPS Coordinate Validation, Multi-File Batch Check &amp; Live Tracking</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Validate single coordinates or upload multiple files in any format, auto-fetch location names (optional/editable), track live on map, save as project, or export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setProjName(
                batches.length > 0
                  ? `GPS Validation: ${batches.map((b) => b.fileName.replace(/\.[^.]+$/, '')).slice(0, 2).join(' + ')}`
                  : `GPS Validation — ${validation?.districtName ?? 'Tanzania'}`
              );
              setShowProjectModal(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Save as Project</span>
          </button>
          {allValidatedItems.length > 0 && (
            <button
              type="button"
              disabled={savingBusy}
              onClick={() => void handleSaveAllBatchesToWaypoints()}
              className="px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save {allValidatedItems.length} Waypoints</span>
            </button>
          )}
        </div>
      </div>

      {savedNotice && (
        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{savedNotice}</span>
          </div>
          <button type="button" onClick={() => setSavedNotice(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* LEFT: Multi-file upload + single coordinate validator */}
        <div className="xl:col-span-5 space-y-4">
          {/* Multi-file upload bar */}
          <div className="p-4 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Batch Validate Multiple Files (All Formats)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    .gpx, .kml, .kmz, .geojson, .json, .csv, .xlsx, .zip (SHP), .wkt, .txt
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={parsing}
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Add Files</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".gpx,.kml,.kmz,.geojson,.json,.csv,.tsv,.txt,.xlsx,.zip,.wkt"
                onChange={(e) => {
                  if (e.target.files?.length) void handleBatchFiles(e.target.files);
                }}
                className="hidden"
              />
            </div>

            {batches.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    {batches.length} file(s) · {allValidatedItems.length} pts ({allValidatedItems.filter((i) => i.inTz).length} PASS)
                  </span>
                  <button
                    type="button"
                    disabled={namingBusy}
                    onClick={() => void handleFetchLiveNamesForValidated()}
                    className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[10px] font-medium flex items-center gap-1 cursor-pointer"
                  >
                    {namingBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                    <span>Fetch Live Names</span>
                  </button>
                </div>
                {batches.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: b.color }}
                      />
                      <span className="truncate font-medium">{b.fileName}</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        ({b.items.length})
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <select
                        value={b.category}
                        onChange={(e) => {
                          const cat = e.target.value as Waypoint['category'];
                          setBatches((prev) =>
                            prev.map((x) =>
                              x.id === b.id
                                ? { ...x, category: cat, items: x.items.map((it) => ({ ...it, category: cat })) }
                                : x
                            )
                          );
                        }}
                        className="px-1.5 py-0.5 text-[10px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        {WAYPOINT_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setBatches((prev) =>
                            prev.map((x) => (x.id === b.id ? { ...x, visible: !x.visible } : x))
                          )
                        }
                        className="p-1 cursor-pointer"
                      >
                        {b.visible ? <Eye className="w-3.5 h-3.5 text-emerald-700" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setBatches((prev) => prev.filter((x) => x.id !== b.id))}
                        className="p-1 text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Single Coordinate Validator & Auto-Named Waypoint Entry */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setInputMode('dd')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  inputMode === 'dd'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Decimal Degrees / DMS
              </button>
              <button
                type="button"
                onClick={() => setInputMode('utm')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  inputMode === 'utm'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                UTM Zone 35S–37S (Meters)
              </button>
            </div>

            {inputMode === 'dd' ? (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium">
                    Latitude, Longitude (DD, DMS, or click map)
                  </label>
                  {liveGpsPos && (
                    <button
                      type="button"
                      onClick={() => {
                        setCoordText(`${liveGpsPos.lat}, ${liveGpsPos.lon}`);
                        setWpNameTouched(false);
                      }}
                      className="text-[11px] text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <LocateFixed className="w-3 h-3" />
                      <span>Use Live GPS</span>
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={coordText}
                  onChange={(e) => {
                    setCoordText(e.target.value);
                    setWpNameTouched(false);
                  }}
                  placeholder={`e.g. -6.8142, 39.2435 or 6°48'51"S 39°14'36"E`}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-medium mb-1">UTM Zone</label>
                  <select
                    value={utmZone}
                    onChange={(e) => {
                      setUtmZone(Number(e.target.value));
                      setWpNameTouched(false);
                    }}
                    className="w-full px-2 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  >
                    <option value={35}>35S</option>
                    <option value={36}>36S</option>
                    <option value={37}>37S</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1">Easting (m)</label>
                  <input
                    type="number"
                    value={utmEasting}
                    onChange={(e) => {
                      setUtmEasting(Number(e.target.value));
                      setWpNameTouched(false);
                    }}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1">Northing (m)</label>
                  <input
                    type="number"
                    value={utmNorthing}
                    onChange={(e) => {
                      setUtmNorthing(Number(e.target.value));
                      setWpNameTouched(false);
                    }}
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="sm:col-span-7">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-medium">
                    Save Label <span className="text-slate-400 font-normal">(Optional · Auto-fetched)</span>
                  </label>
                  {fetchingName ? (
                    <span className="text-[10px] text-emerald-700 flex items-center gap-1">
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      Locating...
                    </span>
                  ) : (
                    autoNameSource && (
                      <button
                        type="button"
                        onClick={() => {
                          setWpName(autoName);
                          setWpNameTouched(false);
                        }}
                        className="text-[10px] text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        {autoNameSource === 'live' ? 'Live name' : 'Spatial'} · Reset
                      </button>
                    )
                  )}
                </div>
                <input
                  type="text"
                  value={wpName}
                  onChange={(e) => {
                    setWpName(e.target.value);
                    setWpNameTouched(true);
                  }}
                  placeholder={autoName || 'Auto-fetched from coordinates (edit optionally)'}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium mb-1">
                  Category <span className="text-emerald-700 dark:text-emerald-400">(Retained)</span>
                </label>
                <select
                  value={wpCategory}
                  onChange={(e) => setWpCategory(e.target.value as Waypoint['category'])}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium"
                >
                  {WAYPOINT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {validation && parsed && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] space-y-1 font-mono">
                <div
                  className={`font-sans font-semibold ${
                    validation.inTz ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {validation.inTz ? 'PASS: Inside Tanzania Envelope' : 'WARNING: Outside Tanzania Envelope'}
                </div>
                <div>WGS84: {parsed.lat.toFixed(6)}, {parsed.lon.toFixed(6)}</div>
                <div>DMS: {validation.dmsLat} {validation.dmsLon}</div>
                <div>UTM ({validation.utm.epsg}): E {validation.utm.easting} · N {validation.utm.northing}</div>
                <div className="font-sans">
                  District: <strong>{validation.districtName}, {validation.regionName}</strong> · {validation.bufferBand}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSaveAsWaypoint()}
                disabled={!parsed || savingBusy}
                className="flex-1 py-2 px-3 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                Save Validated Point ({wpCategory})
              </button>
              {parsed && (
                <button
                  type="button"
                  onClick={() => onLocate(parsed.lat, parsed.lon, wpName || autoName || 'Validated GPS')}
                  className="py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>GIS Map</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT: Live Tracking & Validation Map */}
        <div className="xl:col-span-7 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/50 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setClickPickMode((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 cursor-pointer ${
                  clickPickMode
                    ? 'bg-emerald-700 text-white'
                    : 'bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>{clickPickMode ? 'Click Map to Validate' : 'Pick Mode Off'}</span>
              </button>
              <button
                type="button"
                onClick={toggleLiveGps}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 cursor-pointer ${
                  gpsWatchActive
                    ? 'bg-sky-600 text-white animate-pulse'
                    : 'bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{gpsWatchActive ? 'Live GPS On' : 'Live GPS'}</span>
              </button>
              <button
                type="button"
                onClick={handleFitMap}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Fit</span>
              </button>
              <select
                value={basemap}
                onChange={(e) => setBasemap(e.target.value as MiniBasemapKey)}
                className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs"
              >
                {Object.entries(MINI_BASEMAPS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(['gpx', 'kml', 'kmz', 'geojson', 'csv', 'xlsx', 'shp'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    const { items, tracks } = buildGpsExportItems();
                    void runMultiFormatExport(
                      fmt,
                      'TerraNova Validated GPS Coordinates',
                      'terranova_validated_gps',
                      items,
                      tracks
                    );
                  }}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-emerald-500 text-[10px] font-mono uppercase cursor-pointer"
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          <div className="relative flex-1 min-h-[410px] w-full">
            <div ref={mapContainerRef} className="absolute inset-0 z-0" />
          </div>
        </div>
      </div>

      {/* Inline Editable Batch Validated Table */}
      {allValidatedItems.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900 dark:text-white">
              Batch Validated Coordinates ({allValidatedItems.length}) — Edit Name or Category Optionally
            </span>
            <span className="text-[11px] text-slate-500">
              PASS: {allValidatedItems.filter((i) => i.inTz).length} · Outside TZ:{' '}
              {allValidatedItems.filter((i) => !i.inTz).length}
            </span>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="text-left py-2 px-3 font-medium">Status</th>
                <th className="text-left py-2 px-3 font-medium">Name (Optional / Editable)</th>
                <th className="text-left py-2 px-3 font-medium">Category</th>
                <th className="text-left py-2 px-3 font-medium">District / Protected Buffer</th>
                <th className="text-right py-2 px-3 font-medium">WGS84 Lat / Lon</th>
                <th className="text-left py-2 px-3 font-medium">UTM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {allValidatedItems.slice(0, 150).map((it) => (
                <tr key={it.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2 px-3">
                    <span
                      className={`text-[10px] font-semibold ${
                        it.inTz ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                      }`}
                    >
                      {it.inTz ? 'PASS' : 'OUTSIDE'}
                    </span>
                  </td>
                  <td className="py-2 px-3 min-w-[200px]">
                    <input
                      type="text"
                      value={it.name}
                      onChange={(e) => {
                        const v = e.target.value;
                        setBatches((prev) =>
                          prev.map((b) =>
                            b.id === it.batchId
                              ? {
                                  ...b,
                                  items: b.items.map((x) =>
                                    x.id === it.id ? { ...x, name: v, nameIsAuto: false } : x
                                  ),
                                }
                              : b
                          )
                        );
                      }}
                      className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <select
                      value={it.category}
                      onChange={(e) => {
                        const cat = e.target.value as Waypoint['category'];
                        setBatches((prev) =>
                          prev.map((b) =>
                            b.id === it.batchId
                              ? {
                                  ...b,
                                  items: b.items.map((x) =>
                                    x.id === it.id ? { ...x, category: cat } : x
                                  ),
                                }
                              : b
                          )
                        );
                      }}
                      className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {WAYPOINT_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 px-3 text-[11px]">
                    <div>{it.districtName}, {it.regionName}</div>
                    <div className="text-[10px] text-slate-500">{it.bufferBand}</div>
                  </td>
                  <td className="py-2 px-3 text-right font-mono text-[11px]">
                    {it.lat.toFixed(5)}, {it.lon.toFixed(5)}
                  </td>
                  <td className="py-2 px-3 font-mono text-[10px] text-slate-500">
                    {it.utmLabel}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Save Validated GPS Batch as Project Modal */}
      {showProjectModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveAsProject}
            className="w-full max-w-md rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-sm font-semibold">Save Validated GPS Points as Project</span>
              <button type="button" onClick={() => setShowProjectModal(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium mb-1">Project Name</label>
                <input
                  type="text"
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium mb-1">Client / Agency</label>
                  <input
                    type="text"
                    value={projClient}
                    onChange={(e) => setProjClient(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1">Sector</label>
                  <select
                    value={projSector}
                    onChange={(e) => setProjSector(e.target.value as ProjectAssessment['sector'])}
                    className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="Watershed">Watershed</option>
                    <option value="Forestry">Forestry</option>
                    <option value="Agriculture">Agriculture</option>
                    <option value="Infrastructure">Infrastructure</option>
                    <option value="Conservation">Conservation</option>
                  </select>
                </div>
              </div>
              {onSaveDataset && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={projAlsoDataset}
                    onChange={(e) => setProjAlsoDataset(e.target.checked)}
                  />
                  <span>Also save validated points as a GIS Map Layer</span>
                </label>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBusy}
                className="px-4 py-1.5 rounded-lg bg-emerald-800 text-white text-xs font-medium cursor-pointer"
              >
                Save Project
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 2. FIELD OPERATIONS & MULTI-FILE GROUND-TRUTH LIVE TRACKING
 * ========================================================================== */

interface FieldOperationsViewProps {
  token: string;
  onlineMode: boolean;
  operations: FieldOperation[];
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  datasets?: DatasetRecord[];
  weights?: RiskWeights;
  thresholds?: RiskThresholds;
  climateCache?: Record<string, ClimateObservation>;
  onCreateOp: (op: Omit<FieldOperation, 'id' | 'recordedAt'>) => Promise<void>;
  onCreateOpsBulk: (ops: Array<Omit<FieldOperation, 'id' | 'recordedAt'>>) => Promise<void>;
  onUpdateStatus: (id: string, status: FieldOperation['status']) => Promise<void>;
  onCreateProject: (project: Omit<ProjectAssessment, 'id' | 'createdAt'>) => Promise<void>;
  onSaveDataset?: (dataset: Omit<DatasetRecord, 'id' | 'createdAt'>) => Promise<void>;
  onLocate: (lat: number, lon: number, label: string) => void;
  inspections?: FieldInspectionRecord[];
  inspectorName?: string;
  onCreateInspection?: (rec: Omit<FieldInspectionRecord, 'id'>) => Promise<void>;
  onDeleteInspection?: (id: string) => Promise<void>;
}

interface StagedFieldOp {
  id: string;
  batchId: string;
  sourceFile: string;
  seq: number;
  title: string;
  autoTitle: string;
  titleIsAuto: boolean;
  leadOfficer: string;
  category: FieldOperation['category'];
  severity: RiskLevel;
  status: FieldOperation['status'];
  lat: number;
  lon: number;
  districtId: string;
  districtName: string;
  regionName: string;
  nearestProtected: string;
  protectedDistKm: number | null;
  bufferBand: string;
  observationSummary: string;
}

interface StagedFieldOpBatch {
  id: string;
  fileName: string;
  format: DatasetRecord['format'];
  color: string;
  visible: boolean;
  connectAsTrack: boolean;
  category: FieldOperation['category'];
  severity: RiskLevel;
  leadOfficer: string;
  items: StagedFieldOp[];
}

export const FieldOperationsView: React.FC<FieldOperationsViewProps> = ({
  token,
  onlineMode,
  operations,
  districts,
  protectedAreas,
  datasets = [],
  weights = DEFAULT_RISK_WEIGHTS,
  thresholds = DEFAULT_RISK_THRESHOLDS,
  climateCache,
  onCreateOp,
  onCreateOpsBulk,
  onUpdateStatus,
  onCreateProject,
  onSaveDataset,
  onLocate,
  inspections = [],
  inspectorName = 'Field GIS Officer',
  onCreateInspection,
  onDeleteInspection,
}) => {
  // Single Mission Form — Category, Severity, Lead Officer RETAINED across submissions; Title optional & auto-fetched!
  const [title, setTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [autoTitle, setAutoTitle] = useState('');
  const [autoTitleSource, setAutoTitleSource] = useState<'live' | 'spatial' | null>(null);
  const [fetchingTitle, setFetchingTitle] = useState(false);
  const [leadOfficer, setLeadOfficer] = useState('Field GIS Unit');
  const [category, setCategory] = useState<FieldOperation['category']>('Flood Survey');
  const [severity, setSeverity] = useState<RiskLevel>('High');
  const [coordPaste, setCoordPaste] = useState('');
  const [lat, setLat] = useState(-6.8142);
  const [lon, setLon] = useState(39.2435);
  const [summary, setSummary] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [showPhotoPlotter, setShowPhotoPlotter] = useState(false);
  const [showInspectionModal, setShowInspectionModal] = useState(false);

  // Multi-file batches
  const [batches, setBatches] = useState<StagedFieldOpBatch[]>([]);
  const [parsing, setParsing] = useState(false);
  const [namingBusy, setNamingBusy] = useState(false);
  const [savingBusy, setSavingBusy] = useState(false);
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [projName, setProjName] = useState('');
  const [projClient, setProjClient] = useState('TerraNova Field Operations');
  const [projSector, setProjSector] = useState<ProjectAssessment['sector']>('Conservation');
  const [projAlsoDataset, setProjAlsoDataset] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Live Map state
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const [basemap, setBasemap] = useState<MiniBasemapKey>('osm');
  const [clickPickMode, setClickPickMode] = useState(false);
  const [gpsActive, setGpsActive] = useState(false);
  const [liveGps, setLiveGps] = useState<{ lat: number; lon: number; acc: number } | null>(null);
  const gpsWatchRef = useRef<number | null>(null);

  // Auto-fetch mission location title whenever Lat/Lon or Category changes
  useEffect(() => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return;
    const sp = spatialLocationLookup(lat, lon, districts, protectedAreas);
    const spatialLabel = `${category}: ${sp.offlineName}`;
    setAutoTitle(spatialLabel);
    setAutoTitleSource('spatial');

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setFetchingTitle(true);
      const res = await fetchReverseLocationName(lat, lon, onlineMode, token, sp.offlineName);
      if (!cancelled) {
        const nextLabel = `${category}: ${res.name}`;
        setAutoTitle(nextLabel);
        setAutoTitleSource(res.source);
        if (!titleTouched) {
          setTitle(nextLabel);
        }
        setFetchingTitle(false);
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [lat, lon, category, districts, protectedAreas, onlineMode, token, titleTouched]);

  const allStagedOps = useMemo(
    () => batches.filter((b) => b.visible).flatMap((b) => b.items),
    [batches]
  );

  // Init Live Map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, { center: [-6.369, 34.8888], zoom: 6 });
    tileRef.current = L.tileLayer(MINI_BASEMAPS.osm.url, {
      attribution: MINI_BASEMAPS.osm.attr,
      maxZoom: 19,
    }).addTo(map);
    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) map.removeLayer(tileRef.current);
    const cfg = MINI_BASEMAPS[basemap];
    tileRef.current = L.tileLayer(cfg.url, { attribution: cfg.attr, maxZoom: 19 }).addTo(map);
    tileRef.current.bringToBack();
  }, [basemap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getContainer().style.cursor = clickPickMode ? 'crosshair' : '';
    const onClick = (e: L.LeafletMouseEvent) => {
      if (!clickPickMode) return;
      const newLat = Number(e.latlng.lat.toFixed(6));
      const newLon = Number(e.latlng.lng.toFixed(6));
      setLat(newLat);
      setLon(newLon);
      setCoordPaste(`${newLat}, ${newLon}`);
      setTitleTouched(false);
      setNotice(
        `Picked mission site ${newLat.toFixed(5)}, ${newLon.toFixed(5)} from live map. Auto-fetching title — edit optionally or click "Record Field Operation" (${category}).`
      );
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      map.getContainer().style.cursor = '';
    };
  }, [clickPickMode, category]);

  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    protectedAreas.forEach((pa) => {
      const ring = (pa.geometry.coordinates[0] ?? []).map(
        ([lo, la]) => [la, lo] as [number, number]
      );
      if (ring.length >= 3) {
        L.polygon(ring, {
          color: '#065f46',
          weight: 1,
          fillColor: '#10b981',
          fillOpacity: 0.1,
          interactive: false,
        }).addTo(group);
      }
    });

    // Staged multi-file operation batches
    batches
      .filter((b) => b.visible)
      .forEach((b) => {
        if (b.connectAsTrack && b.items.length >= 2) {
          L.polyline(
            b.items.map((pt) => [pt.lat, pt.lon] as [number, number]),
            { color: b.color, weight: 2.5, dashArray: '5,4', opacity: 0.85 }
          ).addTo(group);
        }
        b.items.forEach((op) => {
          L.circleMarker([op.lat, op.lon], {
            radius: 6,
            color: '#ffffff',
            weight: 2,
            fillColor: b.color,
            fillOpacity: 0.92,
          })
            .bindPopup(
              `<div style="font-size:12px"><strong>${escapeHtml(op.title)}</strong><br/>${escapeHtml(op.category)} · ${escapeHtml(op.severity)}<br/>${escapeHtml(op.districtName)}, ${escapeHtml(op.regionName)}<br/><code>${op.lat.toFixed(5)}, ${op.lon.toFixed(5)}</code></div>`
            )
            .addTo(group);
        });
      });

    // Recorded operations
    operations.forEach((op) => {
      L.circleMarker([op.lat, op.lon], {
        radius: 7,
        color: '#0f172a',
        weight: 1.5,
        fillColor: getRiskColor(op.severity),
        fillOpacity: 0.9,
      })
        .bindPopup(
          `<div style="font-size:12px"><strong>${escapeHtml(op.title)}</strong><br/>${escapeHtml(op.category)} · ${escapeHtml(op.status)} · ${escapeHtml(op.severity)}<br/>Lead: ${escapeHtml(op.leadOfficer)}<br/>${escapeHtml(op.districtName)}, ${escapeHtml(op.regionName)}</div>`
        )
        .addTo(group);
    });

    if (liveGps) {
      L.circleMarker([liveGps.lat, liveGps.lon], {
        radius: 8,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#2563eb',
        fillOpacity: 1,
      }).addTo(group);
    }
  }, [batches, operations, protectedAreas, liveGps]);

  const handleFitMap = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const pts: [number, number][] = [
      ...allStagedOps.map((o) => [o.lat, o.lon] as [number, number]),
      ...operations.map((o) => [o.lat, o.lon] as [number, number]),
    ];
    if (liveGps) pts.push([liveGps.lat, liveGps.lon]);
    if (pts.length === 0) return;
    if (pts.length === 1) map.setView(pts[0], 12);
    else map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 14 });
  }, [allStagedOps, operations, liveGps]);

  const toggleLiveGps = () => {
    if (gpsActive) {
      if (gpsWatchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
      }
      gpsWatchRef.current = null;
      setGpsActive(false);
      return;
    }
    if (!navigator.geolocation) {
      setNotice('Geolocation unavailable in this browser.');
      return;
    }
    setGpsActive(true);
    gpsWatchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setLiveGps({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lon: Number(pos.coords.longitude.toFixed(6)),
          acc: Math.round(pos.coords.accuracy || 0),
        });
      },
      (err) => {
        setNotice(`GPS error: ${err.message}`);
        setGpsActive(false);
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  };

  useEffect(() => {
    return () => {
      if (gpsWatchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
      }
    };
  }, []);

  const handleMultiFileUpload = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setParsing(true);
    const added: StagedFieldOpBatch[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const preview = await parseAnyWaypointFile(
          f,
          districts,
          protectedAreas,
          false,
          weights,
          thresholds,
          climateCache
        );
        const rawPts = extractCoordsFromImportPreview(preview);
        if (rawPts.length === 0) continue;
        const batchId = `fob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const items: StagedFieldOp[] = rawPts.map((pt, idx) => {
          const sp = spatialLocationLookup(pt.lat, pt.lon, districts, protectedAreas);
          const autoT = `${category}: ${sp.offlineName} #${idx + 1}`;
          return {
            id: `${batchId}-${idx}`,
            batchId,
            sourceFile: f.name,
            seq: idx + 1,
            title: pt.rawName || autoT,
            autoTitle: autoT,
            titleIsAuto: !pt.rawName,
            leadOfficer: leadOfficer.trim() || 'Field Operations Team',
            category,
            severity,
            status: 'Planned',
            lat: pt.lat,
            lon: pt.lon,
            districtId: sp.districtId,
            districtName: sp.districtName,
            regionName: sp.regionName,
            nearestProtected: sp.nearestProtected,
            protectedDistKm: sp.protectedDistKm,
            bufferBand: sp.bufferBand,
            observationSummary:
              pt.notes || `Imported field mission from ${f.name} (${sp.bufferBand}).`,
          };
        });
        added.push({
          id: batchId,
          fileName: f.name,
          format: preview.format,
          color: BATCH_COLORS[(batches.length + added.length) % BATCH_COLORS.length],
          visible: true,
          connectAsTrack: items.length >= 2,
          category,
          severity,
          leadOfficer: leadOfficer.trim() || 'Field Operations Team',
          items,
        });
      } catch {
        // skip unreadable file
      }
    }
    if (added.length > 0) {
      setBatches((prev) => [...prev, ...added]);
      const cnt = added.reduce((s, b) => s + b.items.length, 0);
      setNotice(
        `Loaded ${cnt} field operation point(s) from ${added.length} file(s). Auto-named from coordinates — edit titles/categories inline or commit to Field Operations.`
      );
      window.setTimeout(() => handleFitMap(), 120);
    }
    setParsing(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFetchLiveNamesForOps = async () => {
    if (allStagedOps.length === 0) return;
    setNamingBusy(true);
    const resolved = new Map<string, string>();
    const cap = Math.min(allStagedOps.length, 50);
    for (let i = 0; i < cap; i++) {
      const op = allStagedOps[i];
      const res = await fetchReverseLocationName(op.lat, op.lon, onlineMode, token, op.autoTitle);
      resolved.set(op.id, `${op.category}: ${res.name}`);
      if (i > 0 && i % 4 === 0) await new Promise((r) => setTimeout(r, 200));
    }
    setBatches((prev) =>
      prev.map((b) => ({
        ...b,
        items: b.items.map((it) => {
          const t = resolved.get(it.id);
          return t ? { ...it, title: t, autoTitle: t, titleIsAuto: true } : it;
        }),
      }))
    );
    setNamingBusy(false);
    setNotice(`Auto-fetched live location titles for ${resolved.size} staged field operation(s).`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const sp = spatialLocationLookup(lat, lon, districts, protectedAreas);
    const finalTitle =
      title.trim() || autoTitle.trim() || `${category}: ${sp.offlineName}`;
    setSavingBusy(true);
    try {
      await onCreateOp({
        title: finalTitle,
        districtId: sp.districtId,
        districtName: sp.districtName,
        regionName: sp.regionName,
        leadOfficer: leadOfficer.trim() || 'Field Operations Team',
        category,
        status: 'Planned',
        lat: Number(lat.toFixed(6)),
        lon: Number(lon.toFixed(6)),
        observationSummary:
          summary.trim() || `Ground-truth survey logged (${sp.bufferBand}).`,
        severity,
      });
      // RETAIN category, severity, and leadOfficer!
      setTitle('');
      setTitleTouched(false);
      setSummary('');
      setNotice(`Logged field operation "${finalTitle}" under ${category} (${severity}).`);
    } finally {
      setSavingBusy(false);
    }
  };

  const handleCommitStagedOps = async () => {
    if (allStagedOps.length === 0) return;
    setSavingBusy(true);
    try {
      await onCreateOpsBulk(
        allStagedOps.map((op) => ({
          title: op.title.trim() || op.autoTitle,
          districtId: op.districtId,
          districtName: op.districtName,
          regionName: op.regionName,
          leadOfficer: op.leadOfficer,
          category: op.category,
          status: op.status,
          lat: op.lat,
          lon: op.lon,
          observationSummary: op.observationSummary,
          severity: op.severity,
        }))
      );
      setNotice(`Committed ${allStagedOps.length} staged field operation(s) to registry.`);
      setBatches([]);
    } finally {
      setSavingBusy(false);
    }
  };

  const buildOpsExport = (): {
    items: TrackedWaypointExportItem[];
    tracks: TrackedWaypointExportTrack[];
  } => {
    const items: TrackedWaypointExportItem[] = [
      ...allStagedOps.map((o) => {
        const utm = wgs84ToUtm(o.lat, o.lon);
        const dms = formatCoordinateAsDms(o.lat, o.lon);
        return {
          name: o.title || o.autoTitle,
          category: `${o.category} (${o.severity})`,
          lat: o.lat,
          lon: o.lon,
          elevationM: 0,
          districtName: o.districtName,
          regionName: o.regionName,
          notes: `${o.leadOfficer} · ${o.observationSummary}`,
          sourceFile: o.sourceFile,
          sequence: o.seq,
          utm: `${utm.epsg} E${Math.round(utm.easting)} N${Math.round(utm.northing)}`,
          dms: dms.dmsPair,
          nearestProtected: o.nearestProtected,
          protectedDistKm: o.protectedDistKm,
          bufferBand: o.bufferBand,
        };
      }),
      ...operations.map((o, idx) => {
        const utm = wgs84ToUtm(o.lat, o.lon);
        const dms = formatCoordinateAsDms(o.lat, o.lon);
        const sp = spatialLocationLookup(o.lat, o.lon, districts, protectedAreas);
        return {
          name: o.title,
          category: `${o.category} (${o.severity})`,
          lat: o.lat,
          lon: o.lon,
          elevationM: 0,
          districtName: o.districtName,
          regionName: o.regionName,
          notes: `${o.status} · ${o.leadOfficer} · ${o.observationSummary}`,
          sourceFile: 'Recorded Operations',
          sequence: idx + 1,
          utm: `${utm.epsg} E${Math.round(utm.easting)} N${Math.round(utm.northing)}`,
          dms: dms.dmsPair,
          nearestProtected: sp.nearestProtected,
          protectedDistKm: sp.protectedDistKm,
          bufferBand: sp.bufferBand,
        };
      }),
    ];
    const tracks: TrackedWaypointExportTrack[] = batches
      .filter((b) => b.visible && b.connectAsTrack && b.items.length >= 2)
      .map((b) => ({
        name: b.fileName,
        color: b.color,
        points: b.items.map((it) => ({ lat: it.lat, lon: it.lon })),
      }));
    return { items, tracks };
  };

  const handleSaveOpsAsProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const { items } = buildOpsExport();
    if (items.length === 0 || !projName.trim()) return;
    setSavingBusy(true);
    try {
      const avgLat = items.reduce((s, p) => s + p.lat, 0) / items.length;
      const avgLon = items.reduce((s, p) => s + p.lon, 0) / items.length;
      const sp = spatialLocationLookup(avgLat, avgLon, districts, protectedAreas);
      const comp = sp.joined.district
        ? computeDistrictRisk(sp.joined.district, weights, thresholds, climateCache)
        : null;
      const parksSet = new Set<string>();
      items.forEach((it) => {
        protectedAreas.forEach((pa) => {
          if (minDistanceToPolygonKm(it.lat, it.lon, pa.geometry) <= 5) {
            parksSet.add(pa.properties.name);
          }
        });
      });
      const overlappingParks = [...parksSet];
      const score = Number(
        Math.min(100, (comp?.compositeScore ?? 55) + (overlappingParks.length > 0 ? 12 : 0)).toFixed(1)
      );
      await onCreateProject({
        name: projName.trim(),
        clientOrAgency: projClient.trim() || 'TerraNova Field Operations',
        sector: projSector,
        lat: Number(avgLat.toFixed(5)),
        lon: Number(avgLon.toFixed(5)),
        bufferKm: 5,
        districtId: sp.districtId,
        districtName: sp.districtName,
        regionName: sp.regionName,
        computedRiskScore: score,
        riskLevel: classifyRisk(score, thresholds),
        protectedAreaOverlap: overlappingParks.length > 0,
        overlappingParks,
        mitigationNotes: `Field operations mission bundle (${items.length} survey sites).`,
        status: 'Active',
      });
      if (projAlsoDataset && onSaveDataset) {
        const feats = buildDatasetFeaturesFromExportItems(items);
        await onSaveDataset({
          name: `${projName.trim()} (Field Ops Layer)`,
          format: 'GeoJSON',
          category: 'Field Survey',
          featureCount: feats.length,
          crs: 'EPSG:4326',
          source: 'Field Operations Live Tracking',
          observedDate: new Date().toISOString().slice(0, 10),
          uncertaintyNote: 'Ground-truth field operations dataset.',
          visibleOnMap: true,
          color: '#d97706',
          duplicatesRemoved: 0,
          validationWarnings: [],
          features: feats,
          originalHeaders: ['name', 'category', 'source_file', 'elevation_m', 'notes', 'timestamp'],
        });
      }
      setShowProjectModal(false);
      setNotice(`Saved field operations as project "${projName.trim()}" (${items.length} sites).`);
    } finally {
      setSavingBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Navigation className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            <span>Field Operations, Multi-File Surveys &amp; Live Mission Map</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Log missions or upload multiple survey files in any format, auto-fetch location titles from coordinates (optional/editable), retain category selection, track live, save as project, or export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPhotoPlotter((v) => !v)}
            className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer border ${
              showPhotoPlotter
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white dark:bg-slate-800 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-700'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Geotag Photos (EXIF GPS)</span>
          </button>
          {onCreateInspection && onDeleteInspection && (
            <button
              type="button"
              onClick={() => setShowInspectionModal(true)}
              className="px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer border bg-white dark:bg-slate-800 border-sky-300 dark:border-sky-800 text-sky-800 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-slate-700"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Inspection Form ({inspections.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setProjName(
                batches.length > 0
                  ? `Field Ops: ${batches.map((b) => b.fileName.replace(/\.[^.]+$/, '')).slice(0, 2).join(' + ')}`
                  : `Field Operations Mission (${operations.length} sites)`
              );
              setShowProjectModal(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Save as Project</span>
          </button>
          {allStagedOps.length > 0 && (
            <button
              type="button"
              disabled={savingBusy}
              onClick={() => void handleCommitStagedOps()}
              className="px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Commit {allStagedOps.length} Staged Missions</span>
            </button>
          )}
        </div>
      </div>

      {showPhotoPlotter && (
        <GeotaggedPhotoPanel
          mode="field-op"
          districts={districts}
          protectedAreas={protectedAreas}
          datasets={datasets}
          retainedCategory={category}
          onLocate={onLocate}
          onCommitItems={async (items: GeotaggedPhotoCommitItem[]) => {
            const payload: Array<Omit<FieldOperation, 'id' | 'recordedAt'>> = items.map((item) => {
              const matched = findDistrictForPoint(item.lat, item.lon, districts);
              return {
                title: item.name,
                category,
                leadOfficer: leadOfficer.trim() || 'Field GIS Unit',
                severity,
                status: 'In Progress',
                lat: item.lat,
                lon: item.lon,
                districtId: matched.district?.properties.id ?? 'tz-outside',
                districtName: matched.district?.properties.district ?? item.districtName,
                regionName: matched.district?.properties.region ?? 'Unassigned',
                observationSummary: item.notes,
              };
            });
            await onCreateOpsBulk(payload);
            setNotice(
              `Logged ${payload.length} geotagged field photo(s) as "${category}" (${severity}) field operation(s).`
            );
          }}
        />
      )}

      {onCreateInspection && onDeleteInspection && (
        <FieldInspectionModal
          open={showInspectionModal}
          onClose={() => setShowInspectionModal(false)}
          defaultTarget={{
            targetType: 'field-op',
            targetId: `field-op-${Date.now()}`,
            siteName: title.trim() || autoTitle || 'Field Inspection Site',
            districtName: findDistrictForPoint(lat, lon, districts).district?.properties.district ?? 'Tanzania',
            lat,
            lon,
          }}
          defaultInspector={leadOfficer.trim() || inspectorName}
          inspections={inspections}
          onCreateInspection={onCreateInspection}
          onDeleteInspection={onDeleteInspection}
        />
      )}

      {notice && (
        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* LEFT: Multi-file upload + Log Mission Form */}
        <div className="xl:col-span-5 space-y-4">
          {/* Multi-file survey uploader */}
          <div className="p-4 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Import Multiple Field Survey Files (All Formats)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    .gpx, .kml, .kmz, .geojson, .json, .csv, .xlsx, .zip (SHP), .wkt, .txt
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={parsing}
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Add Files</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".gpx,.kml,.kmz,.geojson,.json,.csv,.tsv,.txt,.xlsx,.zip,.wkt"
                onChange={(e) => {
                  if (e.target.files?.length) void handleMultiFileUpload(e.target.files);
                }}
                className="hidden"
              />
            </div>

            {batches.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    <Layers className="w-3 h-3 inline mr-1" />
                    {batches.length} file(s) · {allStagedOps.length} staged sites
                  </span>
                  <button
                    type="button"
                    disabled={namingBusy}
                    onClick={() => void handleFetchLiveNamesForOps()}
                    className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[10px] font-medium flex items-center gap-1 cursor-pointer"
                  >
                    {namingBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                    <span>Fetch Live Titles</span>
                  </button>
                </div>
                {batches.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
                      <span className="truncate font-medium max-w-[120px]">{b.fileName}</span>
                      <span className="font-mono text-[10px] text-slate-400">({b.items.length})</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <select
                        value={b.category}
                        onChange={(e) => {
                          const c = e.target.value as FieldOperation['category'];
                          setBatches((prev) =>
                            prev.map((x) =>
                              x.id === b.id
                                ? { ...x, category: c, items: x.items.map((it) => ({ ...it, category: c })) }
                                : x
                            )
                          );
                        }}
                        className="px-1 py-0.5 text-[10px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        {FIELD_OP_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setBatches((prev) =>
                            prev.map((x) =>
                              x.id === b.id ? { ...x, connectAsTrack: !x.connectAsTrack } : x
                            )
                          )
                        }
                        title="Toggle patrol/survey route line"
                        className="p-1 cursor-pointer"
                      >
                        <Route className={`w-3.5 h-3.5 ${b.connectAsTrack ? 'text-emerald-700' : 'text-slate-400'}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setBatches((prev) => prev.filter((x) => x.id !== b.id))}
                        className="p-1 text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Single Mission Entry Form (Optional Auto-Fetched Title, Retained Category & Severity) */}
          <form
            onSubmit={handleSubmit}
            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Log Field Mission (Auto-Named from Coordinates)
              </div>
              {liveGps && (
                <button
                  type="button"
                  onClick={() => {
                    setLat(liveGps.lat);
                    setLon(liveGps.lon);
                    setCoordPaste(`${liveGps.lat}, ${liveGps.lon}`);
                    setTitleTouched(false);
                  }}
                  className="text-[11px] text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <LocateFixed className="w-3 h-3" />
                  <span>Use GPS</span>
                </button>
              )}
            </div>

            <input
              type="text"
              value={coordPaste}
              onChange={(e) => {
                const v = e.target.value;
                setCoordPaste(v);
                const parsed = parseUniversalCoordinatePair(v);
                if (parsed) {
                  setLat(Number(parsed.lat.toFixed(6)));
                  setLon(Number(parsed.lon.toFixed(6)));
                  setTitleTouched(false);
                }
              }}
              placeholder="Paste coordinates (DD, DMS, UTM) or click map..."
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">Latitude</label>
                <input
                  type="number"
                  step="0.000001"
                  value={lat}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) {
                      setLat(n);
                      setTitleTouched(false);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">Longitude</label>
                <input
                  type="number"
                  step="0.000001"
                  value={lon}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) {
                      setLon(n);
                      setTitleTouched(false);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-medium">
                  Mission Title <span className="text-slate-400 font-normal">(Optional · Auto-fetched)</span>
                </label>
                {fetchingTitle ? (
                  <span className="text-[10px] text-emerald-700 flex items-center gap-1">
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    Locating...
                  </span>
                ) : (
                  autoTitleSource && (
                    <button
                      type="button"
                      onClick={() => {
                        setTitle(autoTitle);
                        setTitleTouched(false);
                      }}
                      className="text-[10px] text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {autoTitleSource === 'live' ? 'Live name' : 'Spatial'} · Reset
                    </button>
                  )
                )}
              </div>
              <input
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleTouched(true);
                }}
                placeholder={autoTitle || 'Auto-fetched from coordinates (edit optionally)'}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  Category <span className="text-emerald-700">(Retained)</span>
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FieldOperation['category'])}
                  className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium"
                >
                  {FIELD_OP_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-0.5">
                  Severity <span className="text-emerald-700">(Retained)</span>
                </label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as RiskLevel)}
                  className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium"
                >
                  {SEVERITY_LEVELS.map((s) => (
                    <option key={s} value={s}>
                      {s} Severity
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <input
              type="text"
              value={leadOfficer}
              onChange={(e) => setLeadOfficer(e.target.value)}
              placeholder="Lead officer / unit"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />

            <textarea
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Optional field observations..."
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={savingBusy}
              className="w-full py-2 px-4 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              Record Field Operation ({category})
            </button>
          </form>
        </div>

        {/* RIGHT: Live Operations Tracking Map */}
        <div className="xl:col-span-7 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/50 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setClickPickMode((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 cursor-pointer ${
                  clickPickMode
                    ? 'bg-emerald-700 text-white'
                    : 'bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>{clickPickMode ? 'Click Map to Drop Mission' : 'Pick Site on Map'}</span>
              </button>
              <button
                type="button"
                onClick={toggleLiveGps}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1 cursor-pointer ${
                  gpsActive
                    ? 'bg-sky-600 text-white animate-pulse'
                    : 'bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{gpsActive ? 'Live GPS On' : 'Live GPS'}</span>
              </button>
              <button
                type="button"
                onClick={handleFitMap}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Fit All</span>
              </button>
              <select
                value={basemap}
                onChange={(e) => setBasemap(e.target.value as MiniBasemapKey)}
                className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs"
              >
                {Object.entries(MINI_BASEMAPS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <Download className="w-3.5 h-3.5 text-slate-400 mr-0.5" />
              {(['gpx', 'kml', 'kmz', 'geojson', 'csv', 'xlsx', 'shp'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    const { items, tracks } = buildOpsExport();
                    void runMultiFormatExport(
                      fmt,
                      'TerraNova Field Operations',
                      'terranova_field_operations',
                      items,
                      tracks
                    );
                  }}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-emerald-500 text-[10px] font-mono uppercase cursor-pointer"
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          <div className="relative flex-1 min-h-[430px] w-full">
            <div ref={mapContainerRef} className="absolute inset-0 z-0" />
          </div>
        </div>
      </div>

      {/* Inline Editable Staged Field Operations Table */}
      {allStagedOps.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-semibold">
              Staged Survey Sites ({allStagedOps.length}) — Edit Title, Category, or Severity Optionally
            </span>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="text-left py-2 px-3 font-medium">Title (Optional / Editable)</th>
                <th className="text-left py-2 px-3 font-medium">Category</th>
                <th className="text-left py-2 px-3 font-medium">Severity</th>
                <th className="text-left py-2 px-3 font-medium">District / Protected Buffer</th>
                <th className="text-right py-2 px-3 font-medium">Lat / Lon</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {allStagedOps.slice(0, 120).map((op) => (
                <tr key={op.id}>
                  <td className="py-2 px-3 min-w-[210px]">
                    <input
                      type="text"
                      value={op.title}
                      onChange={(e) => {
                        const v = e.target.value;
                        setBatches((prev) =>
                          prev.map((b) =>
                            b.id === op.batchId
                              ? {
                                  ...b,
                                  items: b.items.map((x) =>
                                    x.id === op.id ? { ...x, title: v, titleIsAuto: false } : x
                                  ),
                                }
                              : b
                          )
                        );
                      }}
                      className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <select
                      value={op.category}
                      onChange={(e) => {
                        const c = e.target.value as FieldOperation['category'];
                        setBatches((prev) =>
                          prev.map((b) =>
                            b.id === op.batchId
                              ? {
                                  ...b,
                                  items: b.items.map((x) =>
                                    x.id === op.id ? { ...x, category: c } : x
                                  ),
                                }
                              : b
                          )
                        );
                      }}
                      className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {FIELD_OP_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 px-3">
                    <select
                      value={op.severity}
                      onChange={(e) => {
                        const sev = e.target.value as RiskLevel;
                        setBatches((prev) =>
                          prev.map((b) =>
                            b.id === op.batchId
                              ? {
                                  ...b,
                                  items: b.items.map((x) =>
                                    x.id === op.id ? { ...x, severity: sev } : x
                                  ),
                                }
                              : b
                          )
                        );
                      }}
                      className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {SEVERITY_LEVELS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 px-3 text-[11px]">
                    <div>{op.districtName}, {op.regionName}</div>
                    <div className="text-[10px] text-slate-500">{op.bufferBand}</div>
                  </td>
                  <td className="py-2 px-3 text-right font-mono text-[11px]">
                    {op.lat.toFixed(5)}, {op.lon.toFixed(5)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Recorded Field Operations Registry */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
        <div className="pb-3 text-xs font-semibold text-slate-900 dark:text-white">
          Recorded Field Operations ({operations.length})
        </div>
        {operations.map((op) => (
          <div key={op.id} className="py-3.5 last:pb-0 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  {op.title}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {op.category} · {op.districtName}, {op.regionName} · Lead: {op.leadOfficer}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium" style={{ color: getRiskColor(op.severity) }}>
                  {op.severity}
                </span>
                <select
                  value={op.status}
                  onChange={(e) =>
                    onUpdateStatus(op.id, e.target.value as FieldOperation['status'])
                  }
                  className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="Planned">Planned</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Completed">Completed</option>
                  <option value="Flagged">Flagged</option>
                </select>
              </div>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">{op.observationSummary}</p>
            <div className="flex items-center justify-between text-xs pt-1">
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {op.lat.toFixed(5)}, {op.lon.toFixed(5)}
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => mapRef.current?.setView([op.lat, op.lon], 13)}
                  className="text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  Focus Live Map
                </button>
                <button
                  type="button"
                  onClick={() => onLocate(op.lat, op.lon, op.title)}
                  className="text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <MapPin className="w-3 h-3" />
                  <span>GIS Map</span>
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Save Field Operations as Project Modal */}
      {showProjectModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveOpsAsProject}
            className="w-full max-w-md rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-sm font-semibold">Save Field Operations as Project</span>
              <button type="button" onClick={() => setShowProjectModal(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium mb-1">Project Name</label>
                <input
                  type="text"
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium mb-1">Client / Agency</label>
                  <input
                    type="text"
                    value={projClient}
                    onChange={(e) => setProjClient(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1">Sector</label>
                  <select
                    value={projSector}
                    onChange={(e) => setProjSector(e.target.value as ProjectAssessment['sector'])}
                    className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="Watershed">Watershed</option>
                    <option value="Forestry">Forestry</option>
                    <option value="Agriculture">Agriculture</option>
                    <option value="Infrastructure">Infrastructure</option>
                    <option value="Conservation">Conservation</option>
                  </select>
                </div>
              </div>
              {onSaveDataset && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={projAlsoDataset}
                    onChange={(e) => setProjAlsoDataset(e.target.checked)}
                  />
                  <span>Also save missions as a GIS Map Layer</span>
                </label>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBusy}
                className="px-4 py-1.5 rounded-lg bg-emerald-800 text-white text-xs font-medium cursor-pointer"
              >
                Save Project
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 3. ENVIRONMENTAL OPERATIONS CALENDAR
 * ========================================================================== */

interface CalendarViewProps {
  events: CalendarEvent[];
  onCreateEvent: (ev: Omit<CalendarEvent, 'id'>) => Promise<void>;
  onToggleDone: (id: string, status: CalendarEvent['status']) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  events,
  onCreateEvent,
  onToggleDone,
  onDeleteEvent,
}) => {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [type, setType] = useState<CalendarEvent['type']>('Field Mission');
  const [districtName, setDistrictName] = useState('Rufiji Delta');
  const [assignedTo, setAssignedTo] = useState('Field GIS Unit');
  const [notes, setNotes] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await onCreateEvent({
      title: title.trim(),
      date,
      type,
      districtName,
      assignedTo,
      status: 'Scheduled',
      notes,
    });
    setTitle('');
    setNotes('');
  };

  const sorted = [...events].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
          Environmental Operations Calendar
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Schedule field surveys, climate dataset syncs, risk audits, and statutory reporting deadlines.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <CalendarIcon className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>Schedule Activity</span>
          </div>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Activity title"
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
            <select
              value={type}
              onChange={(e) => setType(e.target.value as CalendarEvent['type'])}
              className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="Field Mission">Field Mission</option>
              <option value="Data Sync">Data Sync</option>
              <option value="Risk Audit">Risk Audit</option>
              <option value="Report Deadline">Report Deadline</option>
            </select>
          </div>
          <input
            type="text"
            value={districtName}
            onChange={(e) => setDistrictName(e.target.value)}
            placeholder="Target district / region"
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <input
            type="text"
            value={assignedTo}
            onChange={(e) => setAssignedTo(e.target.value)}
            placeholder="Assigned team or officer"
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes..."
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <button
            type="submit"
            className="w-full py-2 px-4 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium cursor-pointer"
          >
            Add to Operations Calendar
          </button>
        </form>

        <div className="lg:col-span-8 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          {sorted.map((ev) => (
            <div key={ev.id} className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">
                    {ev.date}
                  </span>
                  <span className="text-xs text-slate-400">·</span>
                  <span className="text-xs text-slate-500">{ev.type}</span>
                </div>
                <div
                  className={`text-sm font-semibold mt-0.5 ${
                    ev.status === 'Done'
                      ? 'line-through text-slate-400'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {ev.title}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {ev.districtName} · Assigned: {ev.assignedTo}
                </div>
                {ev.notes && <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">{ev.notes}</div>}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onToggleDone(ev.id, ev.status === 'Done' ? 'Scheduled' : 'Done')
                  }
                  className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                >
                  {ev.status === 'Done' ? 'Reopen' : 'Mark Done'}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteEvent(ev.id)}
                  className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
