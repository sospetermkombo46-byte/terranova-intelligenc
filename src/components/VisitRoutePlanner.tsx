import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  BellRing,
  Calendar,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  FolderOpen,
  Fuel,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Minimize2,
  Navigation,
  Plus,
  Radio,
  Route,
  Save,
  Search,
  Shuffle,
  Sliders,
  Sparkles,
  Trash2,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  CalendarEvent,
  DatasetRecord,
  DistrictFeature,
  FieldOperation,
  ProtectedAreaFeature,
  SavedRoutePlan,
  Waypoint,
} from '../types/grmas.ts';
import {
  computePolygonCentroid,
  findDistrictForPoint,
  haversineDistanceKm,
} from '../gis/spatialMath.ts';
import { triggerDownload } from '../gis/importers.ts';
import { createCachedTileLayer } from '../gis/offlineTileCache.ts';
import {
  exportPlannedRouteExcel,
  exportPlannedRouteGpx,
  exportPlannedRouteKml,
  exportPlannedRouteMapPng,
  exportPlannedRouteShapefileZip,
  type ComputedRouteLegStop,
  type RouteFuelTimeParams,
} from '../gis/routePlannerExport.ts';
import { RouteElevationProfile } from './RouteElevationProfile.tsx';

export interface VisitRoutePlannerProps {
  token: string;
  onlineMode: boolean;
  datasets: DatasetRecord[];
  waypoints: Waypoint[];
  operations: FieldOperation[];
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  canExport?: boolean;
  savedRoutes?: SavedRoutePlan[];
  onSaveRoutePlan?: (
    plan: Omit<SavedRoutePlan, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'>
  ) => Promise<SavedRoutePlan | null>;
  onUpdateRoutePlan?: (id: string, patch: Partial<SavedRoutePlan>) => Promise<void>;
  onDeleteRoutePlan?: (id: string) => Promise<void>;
  onCreateCalendarEvent?: (ev: Omit<CalendarEvent, 'id'>) => Promise<void>;
}

interface CandidatePlace {
  id: string;
  name: string;
  sourceLayer: string;
  sourceType: 'dataset' | 'waypoint' | 'operation';
  category: string;
  lat: number;
  lon: number;
  districtName: string;
  regionName: string;
  meta: string;
}

interface PlannedStopDraft {
  id: string;
  candidateId: string;
  priorityTier: 'Critical' | 'High' | 'Standard';
  name: string;
  sourceLayer: string;
  category: string;
  districtName: string;
  regionName: string;
  lat: number;
  lon: number;
  dwellMin: number;
  alarmEnabled: boolean;
  alarmTime: string; // optional override HH:MM; empty = auto ETA
  alarmRadiusM: number;
  alarmNote: string;
  dayNumber: number;
  visited: boolean;
  visitedAt?: string;
  visitNotes?: string;
}

type OpBasemap = 'osm' | 'satellite' | 'topo' | 'esri_street' | 'natgeo' | 'positron' | 'dark';

const OP_BASEMAPS: Record<OpBasemap, { label: string; providerId: string; url: string; attr: string }> = {
  osm: {
    label: 'Street Map (Voyager · No Key)',
    providerId: 'voyager',
    url: '/api/tiles/voyager/{z}/{x}/{y}.png',
    attr: '&copy; CARTO · OpenMap Data',
  },
  satellite: {
    label: 'Satellite Imagery (Esri · No Key)',
    providerId: 'satellite',
    url: '/api/tiles/satellite/{z}/{x}/{y}.png',
    attr: 'Tiles &copy; Esri World Imagery',
  },
  topo: {
    label: 'Topographic Terrain (Esri · No Key)',
    providerId: 'topo',
    url: '/api/tiles/topo/{z}/{x}/{y}.png',
    attr: 'Tiles &copy; Esri World Topo',
  },
  esri_street: {
    label: 'World Street Atlas (Esri · No Key)',
    providerId: 'esri_street',
    url: '/api/tiles/esri_street/{z}/{x}/{y}.png',
    attr: 'Tiles &copy; Esri World Street Map',
  },
  natgeo: {
    label: 'NatGeo Relief (Esri · No Key)',
    providerId: 'natgeo',
    url: '/api/tiles/natgeo/{z}/{x}/{y}.png',
    attr: 'Tiles &copy; National Geographic / Esri',
  },
  positron: {
    label: 'Light Cartographic (CARTO · No Key)',
    providerId: 'positron',
    url: '/api/tiles/positron/{z}/{x}/{y}.png',
    attr: '&copy; CARTO Positron',
  },
  dark: {
    label: 'Dark Tactical Ops (CARTO · No Key)',
    providerId: 'dark',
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

function parseMinutesFromHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 8 * 60;
  return h * 60 + m;
}

function formatMinutesAsHHMM(totalMin: number): string {
  const wrapped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLon = rad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(rad(lat2));
  const x =
    Math.cos(rad(lat1)) * Math.sin(rad(lat2)) -
    Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(dLon);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

function playAlarmTone() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch {
    // ignore audio autoplay block
  }
}

export const VisitRoutePlanner: React.FC<VisitRoutePlannerProps> = ({
  token,
  onlineMode,
  datasets,
  waypoints,
  operations,
  districts,
  protectedAreas,
  canExport = true,
  savedRoutes = [],
  onSaveRoutePlan,
  onUpdateRoutePlan,
  onDeleteRoutePlan,
  onCreateCalendarEvent,
}) => {
  // ---- Source Layer Selection (Datasets / Growers + Waypoints + Field Ops) ----
  const [selectedDatasetIds, setSelectedDatasetIds] = useState<string[]>(() =>
    datasets.map((d) => d.id)
  );
  const [includeWaypoints, setIncludeWaypoints] = useState(true);
  const [includeOperations, setIncludeOperations] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Keep newly uploaded datasets automatically checked
  useEffect(() => {
    setSelectedDatasetIds((prev) => {
      const next = new Set(prev);
      datasets.forEach((d) => {
        if (!prev.includes(d.id) && prev.length === 0) next.add(d.id);
      });
      return [...next];
    });
  }, [datasets]);

  // ---- Route Planning Parameters (Distance, Fuel, Speed, Time, Mode, Multi-Day) ----
  const [routeName, setRouteName] = useState(
    `Field Visit Route — ${new Date().toISOString().slice(0, 10)}`
  );
  const [routeDate, setRouteDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [visitMode, setVisitMode] = useState<'priority' | 'random'>('priority');
  const [randomCount, setRandomCount] = useState(6);
  const [departureTime, setDepartureTime] = useState('08:00');
  const [speedKmh, setSpeedKmh] = useState(45);
  const [roadFactor, setRoadFactor] = useState(1.25);
  const [fuelEfficiencyKmPerL, setFuelEfficiencyKmPerL] = useState(9.5);
  const [fuelPricePerL, setFuelPricePerL] = useState(3200);
  const [currency, setCurrency] = useState('TZS');
  const [dwellMinPerStop, setDwellMinPerStop] = useState(20);
  const [showLegLabelsOnMap, setShowLegLabelsOnMap] = useState(true);

  // ---- Saved Route Plans, Multi-Day Trips & Planned vs. Actual Tracking ----
  const [activeSavedRouteId, setActiveSavedRouteId] = useState<string | null>(null);
  const [multiDayCount, setMultiDayCount] = useState<number>(1);
  const [activeDayFilter, setActiveDayFilter] = useState<'all' | number>('all');
  const [actualDistanceKm, setActualDistanceKm] = useState<string>('');
  const [actualFuelLiters, setActualFuelLiters] = useState<string>('');
  const [actualDurationMin, setActualDurationMin] = useState<string>('');
  const [savingPlan, setSavingPlan] = useState(false);

  // ---- Planned Stops & Alarms ----
  const [draftStops, setDraftStops] = useState<PlannedStopDraft[]>([]);
  const [triggeredAlarms, setTriggeredAlarms] = useState<
    Array<{ id: string; message: string; firedAt: string }>
  >([]);
  const firedKeysRef = useRef<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

  // ---- All-Device Operational Screen Controls (Zoomable, Adjustable Height, Scale, Fullscreen) ----
  const [basemap, setBasemap] = useState<OpBasemap>('osm');
  const [mapHeightPx, setMapHeightPx] = useState(500);
  const [uiScale, setUiScale] = useState<'sm' | 'md' | 'lg'>('md');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(6);

  // ---- Live GPS for Operational Proximity Alarms ----
  const [gpsActive, setGpsActive] = useState(false);
  const [liveGps, setLiveGps] = useState<{ lat: number; lon: number; acc: number } | null>(null);
  const gpsWatchRef = useRef<number | null>(null);

  // Leaflet refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const sourceGroupRef = useRef<L.LayerGroup | null>(null);
  const routeGroupRef = useRef<L.LayerGroup | null>(null);
  const gpsGroupRef = useRef<L.LayerGroup | null>(null);

  // ---- Build Candidate Places from Existing Uploaded Layers, Waypoints & Field Ops ----
  const candidatePlaces = useMemo<CandidatePlace[]>(() => {
    const out: CandidatePlace[] = [];

    datasets
      .filter((d) => selectedDatasetIds.includes(d.id))
      .forEach((ds) => {
        ds.features.forEach((feat, idx) => {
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
          const p = feat.properties;
          const label = String(
            p.grower_name ??
              p.Grower_Name ??
              p.farmer_name ??
              p.site_name ??
              p.name ??
              p.Name ??
              p.ward ??
              p.station_id ??
              `${ds.name} #${idx + 1}`
          ).trim();
          const joined =
            p._grmasDistrict && p._grmasRegion
              ? {
                  districtName: String(p._grmasDistrict),
                  regionName: String(p._grmasRegion),
                }
              : (() => {
                  const j = findDistrictForPoint(lat, lon, districts);
                  return {
                    districtName: j.district?.properties.district ?? 'Outside Mapped District',
                    regionName: j.district?.properties.region ?? 'Unassigned',
                  };
                })();
          out.push({
            id: `ds:${ds.id}:${idx}`,
            name: label || `${ds.name} #${idx + 1}`,
            sourceLayer: ds.name,
            sourceType: 'dataset',
            category: ds.category,
            lat: Number(lat.toFixed(6)),
            lon: Number(lon.toFixed(6)),
            districtName: joined.districtName,
            regionName: joined.regionName,
            meta: String(p._grmasBufferBand ?? p._grmasRiskLevel ?? ds.format),
          });
        });
      });

    if (includeWaypoints) {
      waypoints.forEach((w) => {
        out.push({
          id: `wp:${w.id}`,
          name: w.name,
          sourceLayer: 'Waypoints Registry',
          sourceType: 'waypoint',
          category: w.category,
          lat: w.lat,
          lon: w.lon,
          districtName: w.districtName,
          regionName: w.regionName,
          meta: w.category,
        });
      });
    }

    if (includeOperations) {
      operations.forEach((o) => {
        out.push({
          id: `op:${o.id}`,
          name: o.title,
          sourceLayer: 'Field Operations',
          sourceType: 'operation',
          category: o.category,
          lat: o.lat,
          lon: o.lon,
          districtName: o.districtName,
          regionName: o.regionName,
          meta: `${o.severity} · ${o.status}`,
        });
      });
    }

    return out;
  }, [datasets, selectedDatasetIds, includeWaypoints, waypoints, includeOperations, operations, districts]);

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return candidatePlaces;
    return candidatePlaces.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.sourceLayer.toLowerCase().includes(q) ||
        c.districtName.toLowerCase().includes(q) ||
        c.regionName.toLowerCase().includes(q)
    );
  }, [candidatePlaces, searchQuery]);

  // ---- Compute Leg-by-Leg Distances, Fuel, Travel Time, ETA, Bearing ----
  const routeParams: RouteFuelTimeParams = useMemo(
    () => ({
      departureTime,
      speedKmh: Math.max(5, speedKmh || 45),
      roadFactor: Math.max(1, roadFactor || 1.25),
      fuelEfficiencyKmPerL: Math.max(1, fuelEfficiencyKmPerL || 9.5),
      fuelPricePerL: Math.max(0, fuelPricePerL || 0),
      currency: currency.trim() || 'TZS',
      dwellMinPerStop: Math.max(0, dwellMinPerStop || 0),
      visitMode,
    }),
    [
      departureTime,
      speedKmh,
      roadFactor,
      fuelEfficiencyKmPerL,
      fuelPricePerL,
      currency,
      dwellMinPerStop,
      visitMode,
    ]
  );

  const computedStops = useMemo<ComputedRouteLegStop[]>(() => {
    const startMin = parseMinutesFromHHMM(routeParams.departureTime);
    let cumKm = 0;
    let cumTime = 0;
    let cumFuel = 0;
    let cumCost = 0;

    return draftStops.map((s, idx) => {
      const prev = idx > 0 ? draftStops[idx - 1] : null;
      const geoKm = prev
        ? Number(haversineDistanceKm(prev.lat, prev.lon, s.lat, s.lon).toFixed(2))
        : 0;
      const roadKm = Number((geoKm * routeParams.roadFactor).toFixed(2));
      const legTimeMin = Number(((roadKm / routeParams.speedKmh) * 60).toFixed(1));
      const arrivalMin = startMin + cumTime + legTimeMin;
      const dwell = Number.isFinite(s.dwellMin) ? s.dwellMin : routeParams.dwellMinPerStop;
      const departureMin = arrivalMin + dwell;
      const legFuelL = Number((roadKm / routeParams.fuelEfficiencyKmPerL).toFixed(2));
      const legFuelCost = Math.round(legFuelL * routeParams.fuelPricePerL);

      cumKm = Number((cumKm + roadKm).toFixed(2));
      cumTime = Number((cumTime + legTimeMin + dwell).toFixed(1));
      cumFuel = Number((cumFuel + legFuelL).toFixed(2));
      cumCost = Math.round(cumCost + legFuelCost);

      const etaLabel = formatMinutesAsHHMM(arrivalMin);
      const etdLabel = formatMinutesAsHHMM(departureMin);

      return {
        id: s.id,
        priority: idx + 1,
        priorityTier: s.priorityTier,
        name: s.name,
        sourceLayer: s.sourceLayer,
        category: s.category,
        districtName: s.districtName,
        regionName: s.regionName,
        lat: s.lat,
        lon: s.lon,
        fromStopName: prev ? `#${idx} ${prev.name}` : 'Start Point',
        geodesicKm: geoKm,
        roadKm,
        cumulativeKm: cumKm,
        legTimeMin,
        dwellMin: dwell,
        cumulativeTimeMin: cumTime,
        etaLabel,
        etdLabel,
        bearingDeg: prev ? computeBearingDeg(prev.lat, prev.lon, s.lat, s.lon) : null,
        legFuelL,
        cumulativeFuelL: cumFuel,
        legFuelCost,
        cumulativeFuelCost: cumCost,
        alarmEnabled: s.alarmEnabled,
        alarmTime: s.alarmTime || etaLabel,
        alarmRadiusM: s.alarmRadiusM,
        alarmNote: s.alarmNote,
      };
    });
  }, [draftStops, routeParams]);

  const routeTotals = useMemo(() => {
    const last = computedStops[computedStops.length - 1];
    return {
      stopCount: computedStops.length,
      totalKm: last ? last.cumulativeKm : 0,
      totalTimeMin: last ? last.cumulativeTimeMin : 0,
      totalFuelL: last ? last.cumulativeFuelL : 0,
      totalCost: last ? last.cumulativeFuelCost : 0,
      finalEta: last ? last.etdLabel : departureTime,
      alarmCount: computedStops.filter((s) => s.alarmEnabled).length,
    };
  }, [computedStops, departureTime]);

  // ---- Add / Reorder / Optimize / Randomize Stops ----
  const addCandidateToRoute = useCallback(
    (cand: CandidatePlace) => {
      setDraftStops((prev) => {
        if (prev.some((s) => s.candidateId === cand.id)) return prev;
        return [
          ...prev,
          {
            id: `stop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            candidateId: cand.id,
            priorityTier: prev.length === 0 ? 'Critical' : 'High',
            name: cand.name,
            sourceLayer: cand.sourceLayer,
            category: cand.category,
            districtName: cand.districtName,
            regionName: cand.regionName,
            lat: cand.lat,
            lon: cand.lon,
            dwellMin: dwellMinPerStop,
            alarmEnabled: true,
            alarmTime: '',
            alarmRadiusM: 1000,
            alarmNote: `Visit ${cand.name} (${cand.districtName})`,
            dayNumber: activeDayFilter === 'all' ? 1 : activeDayFilter,
            visited: false,
          },
        ];
      });
    },
    [dwellMinPerStop, activeDayFilter]
  );

  const handlePickRandomVisitPlan = () => {
    const pool = filteredCandidates;
    if (pool.length === 0) {
      setNotice('Select at least one uploaded layer or waypoint source first.');
      return;
    }
    const count = Math.min(Math.max(2, randomCount), pool.length);
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const chosen = shuffled.slice(0, count);
    setVisitMode('random');
    setDraftStops(
      chosen.map((cand, idx) => ({
        id: `rnd-${Date.now()}-${idx}`,
        candidateId: cand.id,
        priorityTier: idx === 0 ? 'Critical' : idx < 3 ? 'High' : 'Standard',
        name: cand.name,
        sourceLayer: cand.sourceLayer,
        category: cand.category,
        districtName: cand.districtName,
        regionName: cand.regionName,
        lat: cand.lat,
        lon: cand.lon,
        dwellMin: dwellMinPerStop,
        alarmEnabled: true,
        alarmTime: '',
        alarmRadiusM: 1000,
        alarmNote: `Random inspection #${idx + 1} — ${cand.name}`,
        dayNumber: Math.min(multiDayCount, Math.floor((idx * multiDayCount) / Math.max(1, chosen.length)) + 1),
        visited: false,
      }))
    );
    setNotice(
      `Generated Random Visit Plan with ${chosen.length} grower/site stop(s). Distances, travel time, and fuel are live on the map.`
    );
  };

  // ---- Save, Load, Update, Check-Off & Delete Multi-Day Route Plans ----
  const buildPlanPayload = useCallback(
    (stopsOverride?: PlannedStopDraft[]): Omit<SavedRoutePlan, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'> => {
      const stopsToSave = stopsOverride ?? draftStops;
      const parsedDist = actualDistanceKm.trim() === '' ? null : Number(actualDistanceKm);
      const parsedFuel = actualFuelLiters.trim() === '' ? null : Number(actualFuelLiters);
      const parsedDur = actualDurationMin.trim() === '' ? null : Number(actualDurationMin);
      return {
        name: routeName.trim() || `Field Visit Route — ${routeDate}`,
        mode: visitMode,
        routeDate,
        multiDayCount,
        params: {
          routeName: routeName.trim() || `Field Visit Route — ${routeDate}`,
          mode: visitMode,
          roadFactor: routeParams.roadFactor,
          avgSpeedKmh: routeParams.speedKmh,
          fuelKmPerLiter: routeParams.fuelEfficiencyKmPerL,
          fuelPricePerLiter: routeParams.fuelPricePerL,
          currency: routeParams.currency,
          defaultDwellMin: routeParams.dwellMinPerStop,
          departureTime: routeParams.departureTime,
          routeDate,
        },
        stops: stopsToSave.map((s) => ({
          ...s,
          dayNumber: Math.max(1, Math.min(multiDayCount, s.dayNumber || 1)),
          visited: Boolean(s.visited),
        })),
        actualDistanceKm: Number.isFinite(parsedDist) ? parsedDist : null,
        actualFuelLiters: Number.isFinite(parsedFuel) ? parsedFuel : null,
        actualDurationMin: Number.isFinite(parsedDur) ? parsedDur : null,
      };
    },
    [
      draftStops,
      actualDistanceKm,
      actualFuelLiters,
      actualDurationMin,
      routeName,
      routeDate,
      visitMode,
      multiDayCount,
      routeParams,
    ]
  );

  const handleSaveOrUpdatePlan = async () => {
    if (draftStops.length === 0) {
      setNotice('Add at least one stop before saving your route plan.');
      return;
    }
    setSavingPlan(true);
    try {
      const payload = buildPlanPayload();
      if (activeSavedRouteId && onUpdateRoutePlan) {
        await onUpdateRoutePlan(activeSavedRouteId, payload);
        setNotice(`Updated saved route plan "${payload.name}" (${payload.stops.length} stops).`);
      } else if (onSaveRoutePlan) {
        const created = await onSaveRoutePlan(payload);
        if (created) {
          setActiveSavedRouteId(created.id);
          setNotice(`Saved route plan "${created.name}" (${created.stops.length} stops) to local workspace.`);
        }
      }
    } finally {
      setSavingPlan(false);
    }
  };

  const handleLoadSavedPlan = (planId: string) => {
    if (!planId) {
      setActiveSavedRouteId(null);
      return;
    }
    const plan = savedRoutes.find((r) => r.id === planId);
    if (!plan) return;
    setActiveSavedRouteId(plan.id);
    setRouteName(plan.name);
    setRouteDate(plan.routeDate || new Date().toISOString().slice(0, 10));
    setVisitMode(plan.mode || 'priority');
    setMultiDayCount(Math.max(1, plan.multiDayCount || 1));
    setActiveDayFilter('all');
    if (plan.params) {
      setDepartureTime(plan.params.departureTime || '08:00');
      setSpeedKmh(plan.params.avgSpeedKmh || 45);
      setRoadFactor(plan.params.roadFactor || 1.25);
      setFuelEfficiencyKmPerL(plan.params.fuelKmPerLiter || 9.5);
      setFuelPricePerL(plan.params.fuelPricePerLiter ?? 3200);
      setCurrency(plan.params.currency || 'TZS');
      setDwellMinPerStop(plan.params.defaultDwellMin ?? 20);
    }
    setDraftStops(
      (plan.stops ?? []).map((s) => ({
        ...s,
        dayNumber: Math.max(1, s.dayNumber || 1),
        visited: Boolean(s.visited),
      }))
    );
    setActualDistanceKm(plan.actualDistanceKm != null ? String(plan.actualDistanceKm) : '');
    setActualFuelLiters(plan.actualFuelLiters != null ? String(plan.actualFuelLiters) : '');
    setActualDurationMin(plan.actualDurationMin != null ? String(plan.actualDurationMin) : '');
    setNotice(`Loaded saved route "${plan.name}" (${plan.stops.length} stops).`);
  };

  const handleNewBlankPlan = () => {
    setActiveSavedRouteId(null);
    setDraftStops([]);
    setRouteName(`Field Visit Route — ${new Date().toISOString().slice(0, 10)}`);
    setRouteDate(new Date().toISOString().slice(0, 10));
    setMultiDayCount(1);
    setActiveDayFilter('all');
    setActualDistanceKm('');
    setActualFuelLiters('');
    setActualDurationMin('');
    setNotice('Started a new blank visit route plan.');
  };

  const handleDeleteCurrentSavedPlan = async () => {
    if (!activeSavedRouteId || !onDeleteRoutePlan) return;
    const idToDelete = activeSavedRouteId;
    await onDeleteRoutePlan(idToDelete);
    setActiveSavedRouteId(null);
    setNotice('Deleted saved route plan from local workspace.');
  };

  const handleToggleStopVisited = (stopId: string) => {
    const nextStops = draftStops.map((s) =>
      s.id === stopId
        ? {
            ...s,
            visited: !s.visited,
            visitedAt: !s.visited ? new Date().toISOString() : undefined,
          }
        : s
    );
    setDraftStops(nextStops);
    if (activeSavedRouteId && onUpdateRoutePlan) {
      void onUpdateRoutePlan(activeSavedRouteId, buildPlanPayload(nextStops));
    }
  };

  const visitedCount = useMemo(
    () => draftStops.filter((s) => s.visited).length,
    [draftStops]
  );
  const visitedPct = draftStops.length > 0 ? Math.round((visitedCount / draftStops.length) * 100) : 0;

  const handleShuffleExistingStops = () => {
    if (draftStops.length < 2) return;
    setVisitMode('random');
    setDraftStops((prev) => {
      const copy = [...prev];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    });
    setNotice('Shuffled planned stops into a random visit sequence.');
  };

  const handleOptimizeShortestRoute = () => {
    if (draftStops.length < 3) return;
    setVisitMode('priority');
    setDraftStops((prev) => {
      const remaining = [...prev];
      const ordered: PlannedStopDraft[] = [remaining.shift()!];
      while (remaining.length > 0) {
        const cur = ordered[ordered.length - 1];
        let bestIdx = 0;
        let bestDist = Infinity;
        remaining.forEach((cand, idx) => {
          const d = haversineDistanceKm(cur.lat, cur.lon, cand.lat, cand.lon);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = idx;
          }
        });
        ordered.push(remaining.splice(bestIdx, 1)[0]);
      }
      return ordered;
    });
    setNotice('Optimized route by nearest-neighbor distance to minimize fuel & travel time.');
  };

  const moveStopToPriority = (fromIdx: number, targetPriority1Based: number) => {
    const toIdx = Math.max(0, Math.min(draftStops.length - 1, targetPriority1Based - 1));
    if (fromIdx === toIdx) return;
    setDraftStops((prev) => {
      const next = [...prev];
      const [item] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, item);
      return next;
    });
  };

  const autoFetchStopLocationName = async (stopId: string, lat: number, lon: number) => {
    const joined = findDistrictForPoint(lat, lon, districts);
    let resolved = joined.district
      ? `${joined.district.properties.district}, ${joined.district.properties.region}`
      : `Site ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    if (onlineMode && token) {
      try {
        const resp = await fetch(
          `/api/geocode/reverse?lat=${encodeURIComponent(lat.toFixed(6))}&lon=${encodeURIComponent(lon.toFixed(6))}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (resp.ok) {
          const d = (await resp.json()) as { ok?: boolean; shortName?: string };
          if (d.ok && d.shortName?.trim()) resolved = d.shortName.trim();
        }
      } catch {
        // fallback to spatial name
      }
    }
    setDraftStops((prev) => prev.map((s) => (s.id === stopId ? { ...s, name: resolved } : s)));
  };

  // ---- Live Alarm Monitoring (Clock Time + GPS Proximity Geofence) ----
  useEffect(() => {
    const checkAlarms = () => {
      const now = new Date();
      const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      computedStops.forEach((s) => {
        if (!s.alarmEnabled) return;
        const timeKey = `time:${s.id}:${s.alarmTime}`;
        if (s.alarmTime === nowHHMM && !firedKeysRef.current.has(timeKey)) {
          firedKeysRef.current.add(timeKey);
          playAlarmTone();
          setTriggeredAlarms((prev) => [
            {
              id: timeKey,
              message: `Scheduled Visit Alarm (#${s.priority} ${s.name}) — ${s.alarmTime}: ${s.alarmNote || 'Arrival due'}`,
              firedAt: nowHHMM,
            },
            ...prev.slice(0, 6),
          ]);
        }
        if (liveGps && s.alarmRadiusM > 0) {
          const distM = haversineDistanceKm(liveGps.lat, liveGps.lon, s.lat, s.lon) * 1000;
          const geoKey = `geo:${s.id}`;
          if (distM <= s.alarmRadiusM && !firedKeysRef.current.has(geoKey)) {
            firedKeysRef.current.add(geoKey);
            playAlarmTone();
            setTriggeredAlarms((prev) => [
              {
                id: geoKey,
                message: `Proximity Geofence Alarm (#${s.priority} ${s.name}) — Within ${Math.round(distM)} m! ${s.alarmNote}`,
                firedAt: nowHHMM,
              },
              ...prev.slice(0, 6),
            ]);
          }
        }
      });
    };
    checkAlarms();
    const interval = window.setInterval(checkAlarms, 15000);
    return () => window.clearInterval(interval);
  }, [computedStops, liveGps]);

  const handlePushAlarmsToCalendar = async () => {
    if (!onCreateCalendarEvent) return;
    const active = computedStops.filter((s) => s.alarmEnabled);
    if (active.length === 0) {
      setNotice('Enable at least one stop alarm to sync to the Operations Calendar.');
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    for (const s of active) {
      await onCreateCalendarEvent({
        title: `[P${s.priority} Alarm ${s.alarmTime}] Visit ${s.name}`,
        date: today,
        type: 'Field Mission',
        districtName: `${s.districtName}, ${s.regionName}`,
        assignedTo: 'Field Route Team',
        status: 'Scheduled',
        notes: `${s.alarmNote} | Leg: ${s.roadKm} km (${s.legTimeMin} min, ${s.legFuelL} L, ${s.legFuelCost} ${routeParams.currency}) | Proximity: ${s.alarmRadiusM}m`,
      });
    }
    setNotice(`Synced ${active.length} route visit alarm(s) to the Operations Calendar.`);
  };

  // ---- Live GPS Watch ----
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
      setNotice('Browser geolocation unavailable on this device.');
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
        setNotice(`GPS Error: ${err.message}`);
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

  // ---- Initialize & Maintain Zoomable Adjustable Operational Leaflet Map ----
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [-6.369, 34.8888],
      zoom: 6,
      zoomControl: false, // we render big all-device touch-friendly zoom controls
    });
    tileRef.current = createCachedTileLayer('voyager', OP_BASEMAPS.osm.url, {
      attribution: OP_BASEMAPS.osm.attr,
      maxZoom: 19,
      onlineMode,
      autoCacheRegion: 'Route Planner Viewport',
    }).addTo(map);
    sourceGroupRef.current = L.layerGroup().addTo(map);
    routeGroupRef.current = L.layerGroup().addTo(map);
    gpsGroupRef.current = L.layerGroup().addTo(map);

    map.on('zoomend', () => setZoomLevel(map.getZoom()));
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Invalidate Leaflet layout whenever map height or fullscreen changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const t = window.setTimeout(() => map.invalidateSize(), 120);
    return () => window.clearTimeout(t);
  }, [mapHeightPx, isFullscreen]);

  // Update basemap (uses IndexedDB offline tile cache when offline!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) map.removeLayer(tileRef.current);
    const cfg = OP_BASEMAPS[basemap];
    tileRef.current = createCachedTileLayer(cfg.providerId, cfg.url, {
      attribution: cfg.attr,
      maxZoom: 19,
      onlineMode,
      autoCacheRegion: 'Route Planner Viewport',
    }).addTo(map);
    tileRef.current.bringToBack();
  }, [basemap, onlineMode]);

  // Render Source Candidate Places (clickable on map to add directly to route!)
  useEffect(() => {
    const group = sourceGroupRef.current;
    if (!group) return;
    group.clearLayers();

    // Subtle protected areas context
    protectedAreas.forEach((pa) => {
      const ring = (pa.geometry.coordinates[0] ?? []).map(
        ([lo, la]) => [la, lo] as [number, number]
      );
      if (ring.length >= 3) {
        L.polygon(ring, {
          color: '#065f46',
          weight: 1,
          fillColor: '#10b981',
          fillOpacity: 0.08,
          interactive: false,
        }).addTo(group);
      }
    });

    const plannedIds = new Set(draftStops.map((s) => s.candidateId));
    const pinRadius = uiScale === 'lg' ? 7 : uiScale === 'sm' ? 4.5 : 5.5;

    filteredCandidates.slice(0, 600).forEach((cand) => {
      if (plannedIds.has(cand.id)) return;
      const m = L.circleMarker([cand.lat, cand.lon], {
        radius: pinRadius,
        color: '#ffffff',
        weight: 1.5,
        fillColor:
          cand.sourceType === 'dataset'
            ? '#0ea5e9'
            : cand.sourceType === 'waypoint'
              ? '#10b981'
              : '#f59e0b',
        fillOpacity: 0.85,
      });
      m.bindTooltip(`${escapeHtml(cand.name)} (${escapeHtml(cand.sourceLayer)}) — Click to add`, {
        direction: 'top',
      });
      m.on('click', () => addCandidateToRoute(cand));
      m.addTo(group);
    });
  }, [filteredCandidates, draftStops, protectedAreas, addCandidateToRoute, uiScale]);

  // Render Planned Route Polylines, Midpoint Distance/Time/Fuel Badges & Numbered Priority Pins
  useEffect(() => {
    const group = routeGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const badgePx = uiScale === 'lg' ? 30 : uiScale === 'sm' ? 22 : 26;
    const fontPx = uiScale === 'lg' ? 12 : uiScale === 'sm' ? 10 : 11;

    // 1. Draw Legs & Auto-Displayed Distance / Time / Fuel Midpoint Labels
    for (let i = 1; i < computedStops.length; i++) {
      const prev = computedStops[i - 1];
      const curr = computedStops[i];

      L.polyline(
        [
          [prev.lat, prev.lon],
          [curr.lat, curr.lon],
        ],
        {
          color: visitMode === 'random' ? '#7c3aed' : '#059669',
          weight: uiScale === 'lg' ? 4.5 : 3.5,
          opacity: 0.9,
          dashArray: visitMode === 'random' ? '8, 6' : undefined,
        }
      )
        .bindPopup(
          `<div style="font-size:12px"><strong>Leg #${i} → #${i + 1}</strong><br/>${escapeHtml(prev.name)} → ${escapeHtml(curr.name)}<br/>Road Distance: <strong>${curr.roadKm} km</strong> (Straight: ${curr.geodesicKm} km)<br/>Travel Time: <strong>${curr.legTimeMin} min</strong> (ETA ${curr.etaLabel})<br/>Fuel Needed: <strong>${curr.legFuelL} L</strong> (${curr.legFuelCost.toLocaleString()} ${escapeHtml(routeParams.currency)})</div>`
        )
        .addTo(group);

      if (showLegLabelsOnMap) {
        const midLat = (prev.lat + curr.lat) / 2;
        const midLon = (prev.lon + curr.lon) / 2;
        const legIcon = L.divIcon({
          className: 'terranova-leg-label',
          html: `<div style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap;padding:2px 6px;border-radius:9999px;background:rgba(255,255,255,0.95);border:1.5px solid ${visitMode === 'random' ? '#7c3aed' : '#059669'};box-shadow:0 2px 6px rgba(15,23,42,0.22);font-family:monospace;font-size:${fontPx}px;font-weight:700;color:#0f172a;transform:translate(-50%,-50%);">${curr.roadKm}km · ${curr.legTimeMin}m · ${curr.legFuelL}L</div>`,
          iconSize: [0, 0],
        });
        L.marker([midLat, midLon], { icon: legIcon, interactive: false }).addTo(group);
      }
    }

    // 2. Draw Numbered Priority Stop Pins (with emerald ✓ check-off for visited stops) & Proximity Alarm Rings
    computedStops.forEach((s, idx) => {
      const draft = draftStops[idx];
      const isVisited = Boolean(draft?.visited);
      const stopDay = draft?.dayNumber ?? 1;
      if (activeDayFilter !== 'all' && stopDay !== activeDayFilter) return;

      if (s.alarmEnabled && s.alarmRadiusM > 0 && !isVisited) {
        L.circle([s.lat, s.lon], {
          radius: s.alarmRadiusM,
          color: '#f59e0b',
          weight: 1.2,
          dashArray: '4,4',
          fillColor: '#fbbf24',
          fillOpacity: 0.08,
          interactive: false,
        }).addTo(group);
      }

      const bg = isVisited
        ? '#10b981'
        : s.priorityTier === 'Critical'
          ? '#dc2626'
          : s.priorityTier === 'High'
            ? '#d97706'
            : '#059669';

      const icon = L.divIcon({
        className: 'terranova-priority-pin',
        html: `<div style="position:relative;width:${badgePx}px;height:${badgePx}px;border-radius:9999px;background:${bg};border:2.5px solid #ffffff;box-shadow:0 3px 8px rgba(15,23,42,0.45);color:#ffffff;font-family:monospace;font-size:${fontPx}px;font-weight:800;display:flex;align-items:center;justify-content:center;opacity:${isVisited ? '0.92' : '1'};">${isVisited ? '✓' : s.priority}${s.alarmEnabled && !isVisited ? '<span style="position:absolute;top:-4px;right:-4px;width:10px;height:10px;border-radius:9999px;background:#facc15;border:1.5px solid #0f172a;"></span>' : ''}</div>`,
        iconSize: [badgePx, badgePx],
        iconAnchor: [badgePx / 2, badgePx / 2],
      });

      L.marker([s.lat, s.lon], { icon })
        .bindPopup(
          `<div style="font-size:12px;min-width:215px">
            <div style="font-weight:700">${isVisited ? '✓ VISITED · ' : ''}#${s.priority} ${escapeHtml(s.name)}</div>
            <div style="font-size:11px;color:#475569">Day ${stopDay} · ${escapeHtml(s.priorityTier)} Priority · ${escapeHtml(s.sourceLayer)}</div>
            <div style="margin-top:4px;font-size:11px"><strong>ETA:</strong> ${escapeHtml(s.etaLabel)} (Dwell ${s.dwellMin}m → ETD ${escapeHtml(s.etdLabel)})</div>
            <div style="font-size:11px"><strong>From Prev:</strong> ${s.roadKm} km · ${s.legTimeMin} min · ${s.legFuelL} L</div>
            <div style="font-size:11px"><strong>Cumulative:</strong> ${s.cumulativeKm} km · ${s.cumulativeFuelL} L (${s.cumulativeFuelCost.toLocaleString()} ${escapeHtml(routeParams.currency)})</div>
            ${s.alarmEnabled ? `<div style="margin-top:3px;color:#b45309;font-size:11px"><strong>Alarm:</strong> ${escapeHtml(s.alarmTime)} / ${s.alarmRadiusM}m · ${escapeHtml(s.alarmNote)}</div>` : ''}
          </div>`
        )
        .addTo(group);
    });
  }, [computedStops, draftStops, activeDayFilter, showLegLabelsOnMap, visitMode, routeParams.currency, uiScale]);

  // Render Live GPS Marker
  useEffect(() => {
    const group = gpsGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (liveGps) {
      L.circleMarker([liveGps.lat, liveGps.lon], {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#2563eb',
        fillOpacity: 1,
      }).addTo(group);
    }
  }, [liveGps]);

  const handleFitRoute = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const pts: [number, number][] =
      computedStops.length > 0
        ? computedStops.map((s) => [s.lat, s.lon])
        : filteredCandidates.slice(0, 200).map((c) => [c.lat, c.lon]);
    if (pts.length === 0) return;
    if (pts.length === 1) map.setView(pts[0], 13);
    else map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 });
  }, [computedStops, filteredCandidates]);

  // ---- Export Handlers (GPX, KML, SHP, PNG Map, Formula Excel) ----
  const handleExportRoute = async (fmt: 'gpx' | 'kml' | 'shp' | 'map' | 'xls') => {
    if (computedStops.length === 0) {
      setNotice('Add at least one stop to your visit plan before exporting.');
      return;
    }
    setExportBusy(true);
    const slug =
      routeName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || 'terranova_visit_route';
    try {
      if (fmt === 'gpx') {
        triggerDownload(
          new Blob([exportPlannedRouteGpx(routeName, computedStops, routeParams)], {
            type: 'application/gpx+xml',
          }),
          `${slug}.gpx`
        );
      } else if (fmt === 'kml') {
        triggerDownload(
          new Blob([exportPlannedRouteKml(routeName, computedStops, routeParams)], {
            type: 'application/vnd.google-earth.kml+xml',
          }),
          `${slug}.kml`
        );
      } else if (fmt === 'shp') {
        const blob = await exportPlannedRouteShapefileZip(slug, computedStops);
        triggerDownload(blob, `${slug}_shapefile.zip`);
      } else if (fmt === 'map') {
        const blob = await exportPlannedRouteMapPng(
          routeName,
          computedStops,
          routeParams,
          protectedAreas
        );
        triggerDownload(blob, `${slug}_route_map.png`);
      } else if (fmt === 'xls') {
        const blob = await exportPlannedRouteExcel(routeName, computedStops, routeParams);
        triggerDownload(blob, `${slug}_fuel_time_plan.xlsx`);
      }
      setNotice(`Exported planned route (${computedStops.length} stops) as ${fmt.toUpperCase()}.`);
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-slate-50 dark:bg-slate-950 overflow-y-auto p-3 sm:p-5 space-y-4'
          : 'space-y-4'
      }
    >
      {/* Triggered Live Alarms Banner */}
      {triggeredAlarms.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/60 border-2 border-amber-400 dark:border-amber-600 text-xs text-amber-950 dark:text-amber-100 space-y-1.5 shadow-md">
          <div className="flex items-center justify-between font-semibold">
            <span className="flex items-center gap-1.5">
              <BellRing className="w-4 h-4 text-amber-600 animate-bounce" />
              Active Operational Visit Alarm(s)
            </span>
            <button
              type="button"
              onClick={() => setTriggeredAlarms([])}
              className="text-[11px] underline cursor-pointer"
            >
              Dismiss All
            </button>
          </div>
          {triggeredAlarms.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-2">
              <span>• {a.message}</span>
              <span className="font-mono text-[10px] opacity-75">{a.firedAt}</span>
            </div>
          ))}
        </div>
      )}

      {/* Header + Mode + Export Bar */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Route className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>Interactive Grower Visit &amp; Route Planner (Priority / Random + Alarms + Fuel)</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Select uploaded layers, click pins or randomize visits, assign priority numbers &amp; alarms, view leg distances/fuel/time live on the adjustable operational map, and export.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              value={routeName}
              onChange={(e) => setRouteName(e.target.value)}
              aria-label="Route plan name"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 w-52 sm:w-64 font-medium"
            />
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium flex items-center gap-1 cursor-pointer"
              title="Toggle fullscreen operational view"
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Exit Fullscreen</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Fullscreen Ops</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Saved Route Plans, Multi-Day Trip Scheduler & Live Planned-vs-Actual Bar */}
        <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                <select
                  value={activeSavedRouteId ?? ''}
                  onChange={(e) => handleLoadSavedPlan(e.target.value)}
                  aria-label="Open saved route plan"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs max-w-[230px]"
                >
                  <option value="">
                    Saved Route Plans ({savedRoutes.length})
                  </option>
                  {savedRoutes.map((r) => {
                    const done = (r.stops ?? []).filter((st) => st.visited).length;
                    return (
                      <option key={r.id} value={r.id}>
                        {r.name} ({done}/{r.stops.length} visited · {r.multiDayCount || 1}d)
                      </option>
                    );
                  })}
                </select>
              </div>

              {(onSaveRoutePlan || onUpdateRoutePlan) && (
                <button
                  type="button"
                  disabled={savingPlan || draftStops.length === 0}
                  onClick={() => void handleSaveOrUpdatePlan()}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{activeSavedRouteId ? 'Update Saved Plan' : 'Save Plan'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleNewBlankPlan}
                className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs cursor-pointer"
              >
                New Blank
              </button>

              {activeSavedRouteId && onDeleteRoutePlan && (
                <button
                  type="button"
                  onClick={() => void handleDeleteCurrentSavedPlan()}
                  className="px-2 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs flex items-center gap-1 cursor-pointer"
                  title="Delete currently loaded saved route plan"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Multi-Day Trip Controls & Date */}
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <label className="flex items-center gap-1 text-slate-600 dark:text-slate-300">
                <Calendar className="w-3.5 h-3.5 text-sky-600" />
                <input
                  type="date"
                  value={routeDate}
                  onChange={(e) => setRouteDate(e.target.value)}
                  className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </label>
              <label className="flex items-center gap-1 text-slate-600 dark:text-slate-300">
                <span>Trip Days:</span>
                <select
                  value={multiDayCount}
                  onChange={(e) => {
                    const n = Math.max(1, Math.min(7, Number(e.target.value) || 1));
                    setMultiDayCount(n);
                    if (typeof activeDayFilter === 'number' && activeDayFilter > n) {
                      setActiveDayFilter('all');
                    }
                  }}
                  className="px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                >
                  {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                    <option key={d} value={d}>
                      {d} {d === 1 ? 'Day' : 'Days'}
                    </option>
                  ))}
                </select>
              </label>

              {multiDayCount > 1 && (
                <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setActiveDayFilter('all')}
                    className={`px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                      activeDayFilter === 'all'
                        ? 'bg-emerald-800 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    All
                  </button>
                  {Array.from({ length: multiDayCount }, (_, i) => i + 1).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setActiveDayFilter(d)}
                      className={`px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                        activeDayFilter === d
                          ? 'bg-emerald-800 text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      D{d}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Live Visit Check-Off Progress + Planned vs Actual Comparison Strip */}
          {draftStops.length > 0 && (
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-[11px]">
              <div className="flex items-center gap-3 min-w-[220px]">
                <div className="font-semibold text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                  Visited {visitedCount} / {draftStops.length} ({visitedPct}%)
                </div>
                <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden min-w-[90px]">
                  <div
                    className="h-full bg-emerald-600 transition-all duration-300"
                    style={{ width: `${visitedPct}%` }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  Actual Trip Log:
                </span>
                <label className="flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    placeholder={`${routeTotals.totalKm}`}
                    value={actualDistanceKm}
                    onChange={(e) => setActualDistanceKm(e.target.value)}
                    className="w-16 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                  />
                  <span className="text-slate-500">km</span>
                  {actualDistanceKm !== '' && Number.isFinite(Number(actualDistanceKm)) && (
                    <span
                      className={`font-mono text-[10px] font-semibold ${
                        Number(actualDistanceKm) - routeTotals.totalKm > 0
                          ? 'text-amber-600'
                          : 'text-emerald-600'
                      }`}
                    >
                      ({Number(actualDistanceKm) - routeTotals.totalKm >= 0 ? '+' : ''}
                      {(Number(actualDistanceKm) - routeTotals.totalKm).toFixed(1)})
                    </span>
                  )}
                </label>

                <label className="flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    placeholder={`${routeTotals.totalFuelL}`}
                    value={actualFuelLiters}
                    onChange={(e) => setActualFuelLiters(e.target.value)}
                    className="w-16 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                  />
                  <span className="text-slate-500">L</span>
                  {actualFuelLiters !== '' && Number.isFinite(Number(actualFuelLiters)) && (
                    <span
                      className={`font-mono text-[10px] font-semibold ${
                        Number(actualFuelLiters) - routeTotals.totalFuelL > 0
                          ? 'text-amber-600'
                          : 'text-emerald-600'
                      }`}
                    >
                      ({Number(actualFuelLiters) - routeTotals.totalFuelL >= 0 ? '+' : ''}
                      {(Number(actualFuelLiters) - routeTotals.totalFuelL).toFixed(1)})
                    </span>
                  )}
                </label>

                <label className="flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    placeholder={`${Math.round(routeTotals.totalTimeMin)}`}
                    value={actualDurationMin}
                    onChange={(e) => setActualDurationMin(e.target.value)}
                    className="w-16 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
                  />
                  <span className="text-slate-500">min</span>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Distance, Fuel & Time Parameters Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">Departure</label>
            <input
              type="time"
              value={departureTime}
              onChange={(e) => setDepartureTime(e.target.value)}
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">Avg Speed (km/h)</label>
            <input
              type="number"
              min={5}
              max={140}
              value={speedKmh}
              onChange={(e) => setSpeedKmh(Number(e.target.value) || 45)}
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">Road Factor (×)</label>
            <input
              type="number"
              min={1}
              max={2.5}
              step={0.05}
              value={roadFactor}
              onChange={(e) => setRoadFactor(Number(e.target.value) || 1.25)}
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">Fuel Rate (km/L)</label>
            <input
              type="number"
              min={1}
              max={40}
              step={0.5}
              value={fuelEfficiencyKmPerL}
              onChange={(e) => setFuelEfficiencyKmPerL(Number(e.target.value) || 9.5)}
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">Fuel Price ({currency}/L)</label>
            <input
              type="number"
              min={0}
              step={50}
              value={fuelPricePerL}
              onChange={(e) => setFuelPricePerL(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">Dwell / Stop (min)</label>
            <input
              type="number"
              min={0}
              max={240}
              value={dwellMinPerStop}
              onChange={(e) => setDwellMinPerStop(Number(e.target.value) || 0)}
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">Currency</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            >
              <option value="TZS">TZS</option>
              <option value="USD">USD</option>
              <option value="KES">KES</option>
              <option value="EUR">EUR</option>
            </select>
          </div>
        </div>

        {/* Live Totals KPI Strip + Route Export Buttons */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
              <Compass className="w-3.5 h-3.5" />
              {routeTotals.stopCount} Stops · {routeTotals.totalKm} km
            </span>
            <span className="text-slate-700 dark:text-slate-300 flex items-center gap-1 font-mono">
              <Clock className="w-3.5 h-3.5 text-sky-600" />
              {(routeTotals.totalTimeMin / 60).toFixed(1)}h (End {routeTotals.finalEta})
            </span>
            <span className="text-slate-700 dark:text-slate-300 flex items-center gap-1 font-mono">
              <Fuel className="w-3.5 h-3.5 text-amber-600" />
              {routeTotals.totalFuelL} L ({routeTotals.totalCost.toLocaleString()} {currency})
            </span>
            <span className="text-amber-700 dark:text-amber-400 flex items-center gap-1">
              <Bell className="w-3.5 h-3.5" />
              {routeTotals.alarmCount} Alarms
            </span>
          </div>

          {canExport && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={exportBusy || computedStops.length === 0}
                onClick={() => void handleExportRoute('gpx')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-emerald-500 text-[11px] font-medium cursor-pointer disabled:opacity-40"
              >
                GPX
              </button>
              <button
                type="button"
                disabled={exportBusy || computedStops.length === 0}
                onClick={() => void handleExportRoute('kml')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-emerald-500 text-[11px] font-medium cursor-pointer disabled:opacity-40"
              >
                KML
              </button>
              <button
                type="button"
                disabled={exportBusy || computedStops.length === 0}
                onClick={() => void handleExportRoute('shp')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-emerald-500 text-[11px] font-medium cursor-pointer disabled:opacity-40"
              >
                SHP (.zip)
              </button>
              <button
                type="button"
                disabled={exportBusy || computedStops.length === 0}
                onClick={() => void handleExportRoute('map')}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-emerald-500 text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <ImageIcon className="w-3 h-3" />
                <span>Map PNG</span>
              </button>
              <button
                type="button"
                disabled={exportBusy || computedStops.length === 0}
                onClick={() => void handleExportRoute('xls')}
                className="px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3 h-3" />
                <span>Excel (.xlsx)</span>
              </button>
              {onCreateCalendarEvent && routeTotals.alarmCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handlePushAlarmsToCalendar()}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                >
                  <CalendarPlus className="w-3 h-3" />
                  <span>Sync Alarms</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {notice && (
        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main All-Device Responsive Operational Split: Left = Layers & Growers, Right = Adjustable Zoomable Live Map */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LEFT PANEL (4 cols): Uploaded Layers Picker + Random Visit Generator + Searchable Growers List */}
        <div className="lg:col-span-4 space-y-3">
          {/* Source Layer Selector */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-emerald-700" />
                Source Layers ({candidatePlaces.length} places)
              </span>
            </div>

            <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1 text-xs">
              {datasets.map((ds) => {
                const checked = selectedDatasetIds.includes(ds.id);
                return (
                  <label
                    key={ds.id}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedDatasetIds((prev) =>
                            e.target.checked
                              ? [...prev, ds.id]
                              : prev.filter((id) => id !== ds.id)
                          )
                        }
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: ds.color || '#0ea5e9' }}
                      />
                      <span className="truncate font-medium">{ds.name}</span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">
                      {ds.featureCount}
                    </span>
                  </label>
                );
              })}

              <label className="flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={includeWaypoints}
                    onChange={(e) => setIncludeWaypoints(e.target.checked)}
                  />
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                  <span className="font-medium">Waypoints Registry</span>
                </span>
                <span className="font-mono text-[10px] text-slate-400">{waypoints.length}</span>
              </label>

              <label className="flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={includeOperations}
                    onChange={(e) => setIncludeOperations(e.target.checked)}
                  />
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                  <span className="font-medium">Field Operations</span>
                </span>
                <span className="font-mono text-[10px] text-slate-400">{operations.length}</span>
              </label>
            </div>

            {/* Random Visit & Route Optimizer Controls */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={2}
                  max={50}
                  value={randomCount}
                  onChange={(e) => setRandomCount(Math.max(2, Number(e.target.value) || 5))}
                  className="w-16 px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-center"
                  title="Number of random places to visit"
                />
                <button
                  type="button"
                  onClick={handlePickRandomVisitPlan}
                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  <span>Plan Random Visits</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={draftStops.length < 3}
                  onClick={handleOptimizeShortestRoute}
                  className="py-1.5 px-2 rounded-lg border border-emerald-400 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-[11px] font-medium cursor-pointer disabled:opacity-40"
                >
                  Optimize Shortest
                </button>
                <button
                  type="button"
                  disabled={draftStops.length < 2}
                  onClick={handleShuffleExistingStops}
                  className="py-1.5 px-2 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-medium cursor-pointer disabled:opacity-40"
                >
                  Shuffle Order
                </button>
              </div>
            </div>
          </div>

          {/* Searchable Grower / Site Picker */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search grower, site, or district..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {filteredCandidates.length === 0 ? (
                <div className="py-6 text-center text-slate-400">
                  No places match. Upload a layer in Data Import or enable Waypoints above.
                </div>
              ) : (
                filteredCandidates.slice(0, 80).map((c) => {
                  const isAdded = draftStops.some((s) => s.candidateId === c.id);
                  return (
                    <div
                      key={c.id}
                      className="py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {c.name}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {c.sourceLayer} · {c.districtName}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isAdded}
                        onClick={() => addCandidateToRoute(c)}
                        className={`px-2 py-1 rounded text-[11px] font-medium shrink-0 cursor-pointer ${
                          isAdded
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400'
                            : 'bg-emerald-800 hover:bg-emerald-900 text-white'
                        }`}
                      >
                        {isAdded ? 'Added' : '+ Add'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* RIGHT PANEL (8 cols): All-Device Responsive, Zoomable, Adjustable Operational Map */}
        <div className="lg:col-span-8 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {/* Operational Map Toolbar */}
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={basemap}
                onChange={(e) => setBasemap(e.target.value as OpBasemap)}
                className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              >
                {Object.entries(OP_BASEMAPS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>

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
                <span>{gpsActive ? 'Live GPS' : 'Track GPS'}</span>
              </button>

              <label className="flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={showLegLabelsOnMap}
                  onChange={(e) => setShowLegLabelsOnMap(e.target.checked)}
                />
                <span>Show km / min / L on Map</span>
              </label>
            </div>

            {/* Adjustable Height & Pin Scale Controls for All Devices */}
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <div className="flex items-center gap-1">
                <Sliders className="w-3 h-3 text-slate-400" />
                <span className="hidden sm:inline text-slate-500">Height:</span>
                <input
                  type="range"
                  min={320}
                  max={820}
                  step={20}
                  value={mapHeightPx}
                  onChange={(e) => setMapHeightPx(Number(e.target.value))}
                  aria-label="Adjust operational map height"
                  className="w-20 accent-emerald-700 cursor-pointer"
                />
              </div>
              <div className="flex items-center rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-800">
                {(['sm', 'md', 'lg'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setUiScale(sz)}
                    className={`px-2 py-1 text-[10px] font-semibold uppercase cursor-pointer ${
                      uiScale === sz ? 'bg-emerald-700 text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                    title={`Pin & label scale: ${sz.toUpperCase()}`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Zoomable Operational Map Canvas with Floating Touch-Friendly Zoom & GPS Controls */}
          <div
            className="relative w-full transition-[height] duration-150"
            style={{ height: isFullscreen ? '62vh' : `${mapHeightPx}px` }}
          >
            <div ref={mapContainerRef} className="absolute inset-0 z-0" />

            {/* Floating Touch-Friendly Zoom + Fit + Live GPS Control Stack */}
            <div className="absolute top-3 right-3 z-[400] flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                aria-label="Zoom in"
                className="w-10 h-10 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-300 dark:border-slate-700 shadow-md flex items-center justify-center hover:bg-emerald-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ZoomIn className="w-4 h-4 text-slate-900 dark:text-white" />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                aria-label="Zoom out"
                className="w-10 h-10 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-300 dark:border-slate-700 shadow-md flex items-center justify-center hover:bg-emerald-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ZoomOut className="w-4 h-4 text-slate-900 dark:text-white" />
              </button>
              <button
                type="button"
                onClick={handleFitRoute}
                aria-label="Fit planned route"
                title="Fit Route"
                className="w-10 h-10 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-300 dark:border-slate-700 shadow-md flex items-center justify-center hover:bg-emerald-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Maximize2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              </button>
              {liveGps && (
                <button
                  type="button"
                  onClick={() => mapRef.current?.setView([liveGps.lat, liveGps.lon], 14)}
                  aria-label="Center on live GPS"
                  title="Center on my GPS"
                  className="w-10 h-10 rounded-xl bg-sky-600 text-white shadow-md flex items-center justify-center cursor-pointer"
                >
                  <Navigation className="w-4 h-4" />
                </button>
              )}
              <div className="px-1.5 py-0.5 rounded-md bg-slate-900/80 text-white text-[10px] font-mono text-center">
                Z{zoomLevel}
              </div>
            </div>

            {/* On-Map Live Route Distance, Time & Fuel Overlay Card */}
            {computedStops.length > 0 && (
              <div className="absolute bottom-3 left-3 right-16 sm:right-auto z-[400] px-3 py-2 rounded-xl bg-slate-900/88 backdrop-blur-md text-white shadow-lg flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                <span className="font-semibold text-emerald-300">
                  {visitMode === 'random' ? 'RANDOM VISIT' : 'PRIORITY ROUTE'} ({routeTotals.stopCount} stops)
                </span>
                <span className="font-mono">{routeTotals.totalKm} km</span>
                <span className="font-mono">{(routeTotals.totalTimeMin / 60).toFixed(1)} hrs</span>
                <span className="font-mono text-amber-300">
                  {routeTotals.totalFuelL} L · {routeTotals.totalCost.toLocaleString()} {currency}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Elevation & Slope Profile + Steep-Slope 4x4 Fuel Adjuster */}
      {computedStops.length >= 2 && (
        <RouteElevationProfile
          token={token}
          onlineMode={onlineMode}
          stops={computedStops.map((s) => ({ name: s.name, lat: s.lat, lon: s.lon }))}
          baseSpeedKmh={routeParams.speedKmh}
          baseFuelKmPerL={routeParams.fuelEfficiencyKmPerL}
          fuelPriceTzs={routeParams.fuelPricePerL}
        />
      )}

      {/* Priority Stops, Interactive Alarms & Relative Leg-by-Leg Matrix Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-600" />
            <span>
              Planned Route Sequence, Interactive Alarms &amp; Leg-by-Leg Fuel / Time Matrix ({computedStops.length})
            </span>
          </div>
          {draftStops.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => playAlarmTone()}
                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] flex items-center gap-1 cursor-pointer"
                title="Test alarm chime sound"
              >
                <Volume2 className="w-3 h-3" />
                <span>Test Chime</span>
              </button>
              <button
                type="button"
                onClick={() => setDraftStops([])}
                className="px-2 py-1 rounded text-[11px] text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
              >
                Clear Route
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          {computedStops.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Click grower/site pins on the map, click <strong>+ Add</strong> from the source layers list, or click <strong>Plan Random Visits</strong> to build your route with automatic distances, fuel, time, and alarms.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/50 dark:bg-slate-950/40">
                  <th className="text-left py-2 px-2.5 font-medium">Visit / Day</th>
                  <th className="text-left py-2 px-2.5 font-medium">Priority #</th>
                  <th className="text-left py-2 px-2.5 font-medium">Grower / Stop Name (Editable)</th>
                  <th className="text-left py-2 px-2.5 font-medium">From Prev → Leg Dist / Time</th>
                  <th className="text-right py-2 px-2.5 font-medium">Fuel (L) / Cost</th>
                  <th className="text-left py-2 px-2.5 font-medium">ETA</th>
                  <th className="text-left py-2 px-2.5 font-medium">Interactive Alarm (Time &amp; Geofence)</th>
                  <th className="text-right py-2 px-2.5 font-medium">Order</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {computedStops.map((s, idx) => {
                  const draft = draftStops[idx];
                  if (!draft) return null;
                  if (activeDayFilter !== 'all' && (draft.dayNumber || 1) !== activeDayFilter) {
                    return null;
                  }
                  return (
                    <tr
                      key={s.id}
                      className={
                        draft.visited
                          ? 'bg-emerald-50/60 dark:bg-emerald-950/20 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                      }
                    >
                      <td className="py-2 px-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleToggleStopVisited(s.id)}
                            title={
                              draft.visited
                                ? `Visited ${draft.visitedAt ? draft.visitedAt.slice(11, 16) : ''} (click to uncheck)`
                                : 'Mark stop as visited'
                            }
                            className={`w-6 h-6 rounded-md border flex items-center justify-center cursor-pointer transition-colors ${
                              draft.visited
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-transparent hover:border-emerald-500'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          {multiDayCount > 1 && (
                            <select
                              value={draft.dayNumber || 1}
                              onChange={(e) => {
                                const dayNum = Number(e.target.value) || 1;
                                setDraftStops((prev) =>
                                  prev.map((x) => (x.id === s.id ? { ...x, dayNumber: dayNum } : x))
                                );
                              }}
                              className="px-1 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              {Array.from({ length: multiDayCount }, (_, i) => i + 1).map((d) => (
                                <option key={d} value={d}>
                                  D{d}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            max={computedStops.length}
                            value={s.priority}
                            onChange={(e) => moveStopToPriority(idx, Number(e.target.value) || 1)}
                            className="w-12 px-1.5 py-1 text-center font-mono font-bold rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                          <select
                            value={s.priorityTier}
                            onChange={(e) => {
                              const tier = e.target.value as PlannedStopDraft['priorityTier'];
                              setDraftStops((prev) =>
                                prev.map((x) => (x.id === s.id ? { ...x, priorityTier: tier } : x))
                              );
                            }}
                            className="px-1.5 py-1 text-[10px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="Critical">Critical</option>
                            <option value="High">High</option>
                            <option value="Standard">Standard</option>
                          </select>
                        </div>
                      </td>

                      <td className="py-2 px-2.5 min-w-[200px]">
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={draft.name}
                            onChange={(e) => {
                              const v = e.target.value;
                              setDraftStops((prev) =>
                                prev.map((x) => (x.id === s.id ? { ...x, name: v } : x))
                              );
                            }}
                            className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium"
                          />
                          <button
                            type="button"
                            onClick={() => void autoFetchStopLocationName(s.id, s.lat, s.lon)}
                            title="Auto-fetch place name from coordinates"
                            className="p-1 rounded border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 cursor-pointer shrink-0"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                          {s.districtName} · {s.lat.toFixed(4)}, {s.lon.toFixed(4)}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 whitespace-nowrap">
                        <div className="font-mono text-[11px] font-semibold text-slate-900 dark:text-white">
                          +{s.roadKm} km · {s.legTimeMin} min
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Cum: {s.cumulativeKm} km {s.bearingDeg != null ? `· ${s.bearingDeg}°` : '· Start'}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 text-right whitespace-nowrap font-mono">
                        <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                          {s.legFuelL} L
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {s.legFuelCost.toLocaleString()} {currency}
                        </div>
                      </td>

                      <td className="py-2 px-2.5 whitespace-nowrap font-mono">
                        <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          {s.etaLabel}
                        </div>
                        <div className="text-[10px] text-slate-400">ETD {s.etdLabel}</div>
                      </td>

                      <td className="py-2 px-2.5 min-w-[235px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setDraftStops((prev) =>
                                prev.map((x) =>
                                  x.id === s.id ? { ...x, alarmEnabled: !x.alarmEnabled } : x
                                )
                              )
                            }
                            className={`p-1 rounded border cursor-pointer ${
                              s.alarmEnabled
                                ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-400 text-amber-800 dark:text-amber-300'
                                : 'border-slate-200 dark:border-slate-700 text-slate-400'
                            }`}
                            title="Toggle alarm"
                          >
                            {s.alarmEnabled ? (
                              <BellRing className="w-3.5 h-3.5" />
                            ) : (
                              <Bell className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <input
                            type="time"
                            value={draft.alarmTime || s.etaLabel}
                            disabled={!s.alarmEnabled}
                            onChange={(e) => {
                              const v = e.target.value;
                              setDraftStops((prev) =>
                                prev.map((x) => (x.id === s.id ? { ...x, alarmTime: v } : x))
                              );
                            }}
                            className="px-1.5 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono disabled:opacity-40"
                          />
                          <select
                            value={draft.alarmRadiusM}
                            disabled={!s.alarmEnabled}
                            onChange={(e) => {
                              const r = Number(e.target.value);
                              setDraftStops((prev) =>
                                prev.map((x) => (x.id === s.id ? { ...x, alarmRadiusM: r } : x))
                              );
                            }}
                            className="px-1 py-0.5 text-[10px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono disabled:opacity-40"
                          >
                            <option value={250}>250m</option>
                            <option value={500}>500m</option>
                            <option value={1000}>1 km</option>
                            <option value={2000}>2 km</option>
                            <option value={5000}>5 km</option>
                          </select>
                        </div>
                        {s.alarmEnabled && (
                          <input
                            type="text"
                            value={draft.alarmNote}
                            onChange={(e) => {
                              const v = e.target.value;
                              setDraftStops((prev) =>
                                prev.map((x) => (x.id === s.id ? { ...x, alarmNote: v } : x))
                              );
                            }}
                            placeholder="Alarm reminder note..."
                            className="mt-1 w-full px-1.5 py-0.5 text-[10px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          />
                        )}
                      </td>

                      <td className="py-2 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveStopToPriority(idx, idx)}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                            title="Move up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === computedStops.length - 1}
                            onClick={() => moveStopToPriority(idx, idx + 2)}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                            title="Move down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => mapRef.current?.setView([s.lat, s.lon], 14)}
                            className="p-1 rounded text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                            title="Focus on map"
                          >
                            <Plus className="w-3.5 h-3.5 rotate-45 hidden" />
                            <Compass className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDraftStops((prev) => prev.filter((x) => x.id !== s.id))
                            }
                            className="p-1 rounded text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Remove stop"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
