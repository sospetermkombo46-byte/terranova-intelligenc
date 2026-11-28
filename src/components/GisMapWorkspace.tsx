import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  BarChart3,
  BookOpen,
  Columns2,
  Crosshair,
  Download,
  Flame,
  HardDriveDownload,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Minimize2,
  MousePointer,
  PanelLeft,
  PanelRight,
  PenTool,
  Presentation,
  RefreshCw,
  Ruler,
  Search,
  CircleDot,
  Tag,
  Trash2,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  CartographicBrandingOptions,
  ComputedDistrictRisk,
  DatasetRecord,
  DistrictFeature,
  FieldOperation,
  InboundHazardFeedState,
  MapGenerationConfig,
  ProjectAssessment,
  ProtectedAreaFeature,
  ProtectedFeatureCategory,
  RiverBasinFeature,
  RiskThresholds,
  RiskWeights,
  Waypoint,
} from '../types/grmas.ts';
import type { NationalSummary } from '../gis/riskEngine.ts';
import { getRiskColor, INDICATOR_META } from '../gis/riskEngine.ts';
import {
  classifyBufferDistanceRisk,
  computeConcentricBufferZones,
  computePathDistanceKm,
  computePolygonCentroid,
  computeRingAreaKm2,
  createGeodesicBufferRing,
  createPolygonOutsetBufferRing,
  createQgisMultiRingBufferBands,
  findDistrictForPoint,
  formatDms,
  haversineDistanceKm,
  wgs84ToUtm,
} from '../gis/spatialMath.ts';
import {
  generateRiskBufferMapPng,
  PROTECTED_CATEGORY_COLORS,
} from '../gis/mapGenerator.ts';
import { exportGrmasPowerPointPptx } from '../gis/pptxGenerator.ts';
import { triggerDownload } from '../gis/importers.ts';
import {
  clearOfflineTileCache,
  createCachedTileLayer,
  downloadRegionTilePack,
  getOfflineCacheStats,
  type OfflineCacheStats,
} from '../gis/offlineTileCache.ts';
import {
  DEFAULT_ZERO_KEY_BASEMAPS,
  fetchServerBasemapProviders,
  type BasemapProviderInfo,
} from '../gis/basemapRegistry.ts';
import { generateFieldAtlasPdf } from '../gis/fieldAtlasGenerator.ts';
import { CartographicBrandingPanel } from './CartographicBrandingPanel.tsx';
import { MapLayoutConfigPanel } from './MapLayoutConfigPanel.tsx';
import {
  SpatialInsightsWidget,
  type MapViewportBounds,
  type SpatialHighlightMode,
} from './SpatialInsightsWidget.tsx';

interface GisMapWorkspaceProps {
  onlineMode: boolean;
  token: string;
  rawDistricts: DistrictFeature[];
  computedDistricts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins: RiverBasinFeature[];
  waypoints: Waypoint[];
  projects: ProjectAssessment[];
  datasets: DatasetRecord[];
  fieldOps?: FieldOperation[];
  summary: NationalSummary;
  thresholds: RiskThresholds;
  activeDataset?: DatasetRecord | null;
  branding: CartographicBrandingOptions;
  onBrandingChange: (next: CartographicBrandingOptions) => void;
  mapConfig?: MapGenerationConfig;
  onMapConfigChange?: (next: MapGenerationConfig) => void;
  focusCoord: { lat: number; lon: number; label?: string } | null;
  onClearFocus: () => void;
  canExport?: boolean;
  hazardFeed?: InboundHazardFeedState;
  syncingHazards?: boolean;
  onSyncHazards?: () => Promise<void>;
}

type ChoroplethMetric =
  | 'compositeScore'
  | keyof RiskWeights
  | 'forestCoverPct'
  | 'ndviMean';

type ToolMode = 'inspect' | 'measure' | 'buffer';
type BasemapType = string;

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const GisMapWorkspace: React.FC<GisMapWorkspaceProps> = ({
  onlineMode,
  token,
  rawDistricts,
  computedDistricts,
  protectedAreas,
  riverBasins,
  waypoints,
  projects,
  datasets,
  fieldOps = [],
  summary,
  thresholds,
  activeDataset,
  branding,
  onBrandingChange,
  mapConfig,
  onMapConfigChange,
  focusCoord,
  onClearFocus,
  canExport = true,
  hazardFeed,
  syncingHazards = false,
  onSyncHazards,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const rightTileLayerRef = useRef<L.TileLayer | null>(null);
  const hybridLabelsLayerRef = useRef<L.TileLayer | null>(null);
  const districtLayerRef = useRef<L.LayerGroup | null>(null);
  const protectedBufferLayerRef = useRef<L.LayerGroup | null>(null);
  const protectedLayerRef = useRef<L.LayerGroup | null>(null);
  const riverLayerRef = useRef<L.LayerGroup | null>(null);
  const waypointLayerRef = useRef<L.LayerGroup | null>(null);
  const projectLayerRef = useRef<L.LayerGroup | null>(null);
  const customLayerRef = useRef<L.LayerGroup | null>(null);
  const heatmapLayerRef = useRef<L.LayerGroup | null>(null);
  const hazardLayerRef = useRef<L.LayerGroup | null>(null);
  const insightsHighlightLayerRef = useRef<L.LayerGroup | null>(null);
  const toolLayerRef = useRef<L.LayerGroup | null>(null);
  const tileAbortRef = useRef<AbortController | null>(null);

  const [basemapProviders, setBasemapProviders] = useState<BasemapProviderInfo[]>(
    DEFAULT_ZERO_KEY_BASEMAPS
  );
  const [basemap, setBasemap] = useState<BasemapType>(onlineMode ? 'voyager' : 'vector');
  const [showHybridLabels, setShowHybridLabels] = useState<boolean>(false);
  const [splitSwipeEnabled, setSplitSwipeEnabled] = useState<boolean>(false);
  const [rightBasemap, setRightBasemap] = useState<BasemapType>('satellite');
  const [swipePct, setSwipePct] = useState<number>(50);
  const [draggingSwipe, setDraggingSwipe] = useState<boolean>(false);
  const [showAtlasPanel, setShowAtlasPanel] = useState<boolean>(false);
  const [atlasGrid, setAtlasGrid] = useState<2 | 3>(2);
  const [atlasPaper, setAtlasPaper] = useState<'a4' | 'a3'>('a4');
  const [atlasExtent, setAtlasExtent] = useState<string>('viewport');
  const [generatingAtlas, setGeneratingAtlas] = useState<boolean>(false);
  const [customTileUrl, setCustomTileUrl] = useState<string>('');
  const [datasetSymbologyMode, setDatasetSymbologyMode] = useState<'source' | 'risk'>('source');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mapHeightPx, setMapHeightPx] = useState<number>(640);
  const [mapZoom, setMapZoom] = useState<number>(6);
  const [viewportBounds, setViewportBounds] = useState<MapViewportBounds | null>(null);
  const [showFloatingInsights, setShowFloatingInsights] = useState<boolean>(false);
  const [insightsHighlightMode, setInsightsHighlightMode] = useState<SpatialHighlightMode>('none');
  const [deforestationThreshold, setDeforestationThreshold] = useState<number>(60);
  const [showLeftPanel, setShowLeftPanel] = useState<boolean>(true);
  const [showRightPanel, setShowRightPanel] = useState<boolean>(true);
  const [metric, setMetric] = useState<ChoroplethMetric>('compositeScore');
  const [districtOpacity, setDistrictOpacity] = useState<number>(0.58);
  const [bufferOpacity, setBufferOpacity] = useState<number>(0.42);
  const [showDistricts, setShowDistricts] = useState(true);
  const [showProtected, setShowProtected] = useState(true);
  const [showProtectedBuffers, setShowProtectedBuffers] = useState(true);
  const [enabledProtectedCats, setEnabledProtectedCats] = useState<Record<ProtectedFeatureCategory, boolean>>({
    'National Park': true,
    'Forest Reserve': true,
    'Game Reserve': true,
    'Conservation Area': true,
    'Ramsar Wetland': true,
    'Marine Park': true,
  });
  const [showRivers, setShowRivers] = useState(true);
  const [showWaypoints, setShowWaypoints] = useState(true);
  const [showProjects, setShowProjects] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [showHazards, setShowHazards] = useState(true);
  const [showOfflineCachePanel, setShowOfflineCachePanel] = useState(false);
  const [cacheTargetId, setCacheTargetId] = useState<string>('viewport');
  const [cacheProvider, setCacheProvider] = useState<string>('voyager');
  const [cacheMaxZoom, setCacheMaxZoom] = useState<number>(10);
  const [cacheProgress, setCacheProgress] = useState<{ completed: number; total: number; cachedBytes: number; failed: number } | null>(null);
  const [cacheDownloading, setCacheDownloading] = useState(false);
  const [cacheStats, setCacheStats] = useState<OfflineCacheStats>({ totalTiles: 0, totalBytes: 0, regions: [] });
  const [mapExportTarget, setMapExportTarget] = useState<string>(activeDataset?.id ?? 'national');
  const [generatingMapPng, setGeneratingMapPng] = useState(false);
  const [creatingPptx, setCreatingPptx] = useState(false);
  const [showBrandingPanel, setShowBrandingPanel] = useState(false);
  const [showLayoutPanel, setShowLayoutPanel] = useState(false);

  const [toolMode, setToolMode] = useState<ToolMode>('inspect');
  const [measurePoints, setMeasurePoints] = useState<Array<[number, number]>>([]);
  const [bufferRadiusKm, setBufferRadiusKm] = useState<number>(25);
  const [bufferCenter, setBufferCenter] = useState<[number, number] | null>(null);

  const [cursorCoord, setCursorCoord] = useState<{ lat: number; lon: number }>({
    lat: -6.369,
    lon: 34.8888,
  });
  const [selectedDistrictId, setSelectedDistrictId] = useState<string | null>(
    computedDistricts[0]?.id ?? null
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{ name: string; lat: number; lon: number }>
  >([]);
  const [searching, setSearching] = useState(false);

  const toolModeRef = useRef<ToolMode>(toolMode);
  toolModeRef.current = toolMode;

  useEffect(() => {
    let active = true;
    void fetchServerBasemapProviders().then((list) => {
      if (active && list.length > 0) setBasemapProviders(list);
    });
    return () => {
      active = false;
    };
  }, []);

  const readyBasemaps = useMemo(
    () => basemapProviders.filter((p) => p.ready && p.id !== 'hybrid_labels'),
    [basemapProviders]
  );

  useEffect(() => {
    if (!onlineMode && basemap === 'custom') {
      setBasemap('vector');
    }
  }, [onlineMode, basemap]);

  useEffect(() => {
    const t = setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 120);
    return () => clearTimeout(t);
  }, [isFullscreen, mapHeightPx, showLeftPanel, showRightPanel]);

  const computedMap = useMemo(() => {
    const m = new Map<string, ComputedDistrictRisk>();
    computedDistricts.forEach((d) => m.set(d.id, d));
    return m;
  }, [computedDistricts]);

  const selectedDistrict = selectedDistrictId ? computedMap.get(selectedDistrictId) ?? null : null;

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [-6.369, 34.8888],
      zoom: 6,
      minZoom: 4,
      maxZoom: 19,
      zoomControl: false,
    });

    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(map);

    districtLayerRef.current = L.layerGroup().addTo(map);
    heatmapLayerRef.current = L.layerGroup().addTo(map);
    protectedBufferLayerRef.current = L.layerGroup().addTo(map);
    protectedLayerRef.current = L.layerGroup().addTo(map);
    riverLayerRef.current = L.layerGroup().addTo(map);
    projectLayerRef.current = L.layerGroup().addTo(map);
    customLayerRef.current = L.layerGroup().addTo(map);
    waypointLayerRef.current = L.layerGroup().addTo(map);
    hazardLayerRef.current = L.layerGroup().addTo(map);
    insightsHighlightLayerRef.current = L.layerGroup().addTo(map);
    toolLayerRef.current = L.layerGroup().addTo(map);

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setCursorCoord({ lat: e.latlng.lat, lon: e.latlng.lng });
    });

    const syncBounds = () => {
      const b = map.getBounds();
      setViewportBounds({
        south: b.getSouth(),
        north: b.getNorth(),
        west: b.getWest(),
        east: b.getEast(),
      });
    };

    map.on('zoomend', () => {
      setMapZoom(map.getZoom());
      syncBounds();
    });

    map.on('moveend', syncBounds);
    syncBounds();

    map.on('click', (e: L.LeafletMouseEvent) => {
      const mode = toolModeRef.current;
      if (mode === 'measure') {
        setMeasurePoints((prev) => [...prev, [e.latlng.lat, e.latlng.lng]]);
      } else if (mode === 'buffer') {
        setBufferCenter([e.latlng.lat, e.latlng.lng]);
      }
    });

    mapRef.current = map;
    void getOfflineCacheStats().then(setCacheStats);

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync Basemap Tile Layer using IndexedDB offline cache first + unrestricted CDN when online
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    if (basemap === 'vector') return;

    if (basemap === 'custom') {
      if (onlineMode && customTileUrl.trim().startsWith('https://')) {
        tileLayerRef.current = createCachedTileLayer('custom', customTileUrl.trim(), {
          attribution: 'Custom Personal GIS Tile Source',
          maxZoom: 19,
          onlineMode,
        }).addTo(map);
        tileLayerRef.current.bringToBack();
      }
      return;
    }

    const providerDef =
      readyBasemaps.find((p) => p.id === basemap) ?? DEFAULT_ZERO_KEY_BASEMAPS[0];
    if (!providerDef) return;
    // Always mount CachedTileLayer backed by same-origin /api/tiles proxy + IndexedDB offline cache!
    tileLayerRef.current = createCachedTileLayer(providerDef.id, providerDef.tileUrl, {
      attribution: providerDef.attribution,
      maxZoom: providerDef.maxZoom || 19,
      onlineMode,
    }).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [onlineMode, basemap, customTileUrl, readyBasemaps]);

  // Sync Transparent Hybrid Reference Labels Overlay (Esri World Boundaries & Places via /api/tiles/hybrid_labels)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (hybridLabelsLayerRef.current) {
      map.removeLayer(hybridLabelsLayerRef.current);
      hybridLabelsLayerRef.current = null;
    }
    if (!showHybridLabels) return;
    hybridLabelsLayerRef.current = createCachedTileLayer(
      'hybrid_labels',
      '/api/tiles/hybrid_labels/{z}/{x}/{y}.png',
      {
        attribution: 'Reference Labels &copy; Esri',
        maxZoom: 18,
        onlineMode,
      }
    ).addTo(map);
    hybridLabelsLayerRef.current.setZIndex(260);
  }, [showHybridLabels, onlineMode]);

  // Sync Split-Screen Right Comparison Basemap Layer & Dynamic Pixel Clipping
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (rightTileLayerRef.current) {
      map.removeLayer(rightTileLayerRef.current);
      rightTileLayerRef.current = null;
    }
    if (!splitSwipeEnabled) return;

    const rightDef =
      readyBasemaps.find((p) => p.id === rightBasemap) ??
      readyBasemaps.find((p) => p.id === 'satellite') ??
      readyBasemaps[0];
    if (!rightDef) return;

    const layer = createCachedTileLayer(rightDef.id, rightDef.tileUrl, {
      attribution: rightDef.attribution,
      maxZoom: rightDef.maxZoom || 19,
      onlineMode,
    }).addTo(map);
    layer.setZIndex(210);
    rightTileLayerRef.current = layer;

    const updateClip = () => {
      const el = layer.getContainer();
      if (!el) return;
      const size = map.getSize();
      const nw = map.containerPointToLayerPoint([0, 0]);
      const se = map.containerPointToLayerPoint([size.x, size.y]);
      const splitX = nw.x + ((se.x - nw.x) * swipePct) / 100;
      el.style.clip = `rect(${nw.y}px, ${se.x}px, ${se.y}px, ${splitX}px)`;
    };

    updateClip();
    map.on('move zoom moveend zoomend resize', updateClip);
    return () => {
      map.off('move zoom moveend zoomend resize', updateClip);
      if (rightTileLayerRef.current === layer) {
        map.removeLayer(layer);
        rightTileLayerRef.current = null;
      }
    };
  }, [splitSwipeEnabled, rightBasemap, onlineMode, readyBasemaps, swipePct]);

  // Render Interactive Spatial Insights Highlight Overlay on the Active Map
  useEffect(() => {
    const group = insightsHighlightLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (insightsHighlightMode === 'none') return;

    const strokeColor =
      insightsHighlightMode === 'deforestation'
        ? '#f59e0b'
        : insightsHighlightMode === 'critical'
          ? '#ef4444'
          : '#f97316';

    if (showDistricts) {
      rawDistricts.forEach((raw) => {
        const comp = computedMap.get(raw.properties.id);
        if (!comp) return;
        const matched =
          insightsHighlightMode === 'deforestation'
            ? comp.indicators.forestDegradation >= deforestationThreshold
            : insightsHighlightMode === 'critical'
              ? comp.riskLevel === 'Critical'
              : comp.riskLevel === 'Critical' || comp.riskLevel === 'High';
        if (!matched) return;

        const rings = raw.geometry.coordinates.map((ring) =>
          ring.map(([lon, lat]) => [lat, lon] as [number, number])
        );
        const deforestKm2 =
          comp.areaKm2 *
          (comp.indicators.forestCoverPct / 100) *
          (comp.indicators.forestDegradation / 100);
        L.polygon(rings, {
          color: strokeColor,
          weight: 3,
          dashArray: insightsHighlightMode === 'deforestation' ? '6 4' : undefined,
          fillColor: strokeColor,
          fillOpacity: 0.24,
        })
          .bindTooltip(
            `<strong>${escapeHtml(comp.district)} (${escapeHtml(comp.region)})</strong><br/>Risk: ${escapeHtml(comp.riskLevel)} (${comp.compositeScore.toFixed(1)})<br/>Deforestation Footprint: ${deforestKm2.toFixed(1)} km² (Deg ${comp.indicators.forestDegradation}/100)`,
            { sticky: true, className: 'grmas-tooltip' }
          )
          .on('click', () => setSelectedDistrictId(comp.id))
          .addTo(group);
      });
    }
  }, [insightsHighlightMode, deforestationThreshold, rawDistricts, computedMap, showDistricts]);

  // Render Inbound Public Wildfire & Weather Hazard Feeds + Local Cross-Check
  const hazardImpacts = useMemo(() => {
    const evs = hazardFeed?.events ?? [];
    if (evs.length === 0) return [];
    return evs.map((ev) => {
      const affectedReserves: string[] = [];
      for (const pa of protectedAreas) {
        const [pLat, pLon] = computePolygonCentroid(pa.geometry);
        const d = haversineDistanceKm(ev.lat, ev.lon, pLat, pLon);
        if (d <= ev.radiusKm + 25) {
          affectedReserves.push(`${pa.properties.name} (${Math.round(d)} km)`);
        }
      }
      let affectedGrowerCount = 0;
      for (const ds of datasets) {
        for (const f of ds.features.slice(0, 1500)) {
          let fLat: number | null = null;
          let fLon: number | null = null;
          if (f.geometry.type === 'Point') {
            fLon = f.geometry.coordinates[0];
            fLat = f.geometry.coordinates[1];
          } else if (f.geometry.type === 'Polygon') {
            [fLat, fLon] = computePolygonCentroid(f.geometry);
          }
          if (fLat !== null && fLon !== null) {
            if (haversineDistanceKm(ev.lat, ev.lon, fLat, fLon) <= ev.radiusKm + 15) {
              affectedGrowerCount++;
            }
          }
        }
      }
      return { event: ev, affectedReserves: affectedReserves.slice(0, 4), affectedGrowerCount };
    });
  }, [hazardFeed, protectedAreas, datasets]);

  useEffect(() => {
    const group = hazardLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showHazards || hazardImpacts.length === 0) return;

    hazardImpacts.forEach(({ event: ev, affectedReserves, affectedGrowerCount }) => {
      const isFire = ev.type === 'Wildfire' || ev.type === 'Drought / Heat';
      const stroke = isFire ? '#dc2626' : '#0284c7';
      const fill = isFire ? '#ef4444' : '#38bdf8';

      const ring = createGeodesicBufferRing(ev.lat, ev.lon, ev.radiusKm, 36).map(
        ([lon, lat]) => [lat, lon] as [number, number]
      );
      L.polygon(ring, {
        color: stroke,
        weight: 1.5,
        dashArray: '5 4',
        fillColor: fill,
        fillOpacity: ev.severity === 'Critical' ? 0.22 : 0.14,
      })
        .bindTooltip(
          `<strong>${escapeHtml(ev.title)}</strong><br/>${escapeHtml(ev.type)} · ${escapeHtml(ev.severity)}<br/>${escapeHtml(ev.summary)}${affectedReserves.length > 0 ? `<br/><strong>Flagged Reserves:</strong> ${escapeHtml(affectedReserves.join(', '))}` : ''}${affectedGrowerCount > 0 ? `<br/><strong>Flagged Uploaded Sites:</strong> ${affectedGrowerCount}` : ''}<br/><span style="font-size:10px;opacity:0.8">Source: ${escapeHtml(ev.source)}</span>`,
          { sticky: true, className: 'grmas-tooltip' }
        )
        .addTo(group);

      L.circleMarker([ev.lat, ev.lon], {
        radius: 7,
        color: '#ffffff',
        weight: 2,
        fillColor: stroke,
        fillOpacity: 0.95,
      })
        .bindTooltip(
          `<strong>${escapeHtml(ev.type)}: ${escapeHtml(ev.title)}</strong>`,
          { className: 'grmas-tooltip' }
        )
        .addTo(group);
    });
  }, [hazardImpacts, showHazards]);

  const handleDownloadOfflineTiles = async () => {
    if (!onlineMode || cacheDownloading) return;
    const map = mapRef.current;
    if (!map) return;

    let bounds = { minLat: -11.5, maxLat: -1.0, minLon: 29.5, maxLon: 40.5 };
    let regionName = 'Current Map Viewport';
    if (cacheTargetId === 'viewport') {
      const b = map.getBounds();
      bounds = {
        minLat: b.getSouth(),
        maxLat: b.getNorth(),
        minLon: b.getWest(),
        maxLon: b.getEast(),
      };
      regionName = `Viewport (${((bounds.minLat + bounds.maxLat) / 2).toFixed(2)}, ${((bounds.minLon + bounds.maxLon) / 2).toFixed(2)})`;
    } else {
      const dist = rawDistricts.find((d) => d.properties.id === cacheTargetId);
      if (dist) {
        const ring = dist.geometry.coordinates[0] ?? [];
        let minLat = 90;
        let maxLat = -90;
        let minLon = 180;
        let maxLon = -180;
        ring.forEach(([lon, lat]) => {
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
        });
        bounds = {
          minLat: minLat - 0.12,
          maxLat: maxLat + 0.12,
          minLon: minLon - 0.12,
          maxLon: maxLon + 0.12,
        };
        regionName = `${dist.properties.district} (${dist.properties.region})`;
      }
    }

    const abort = new AbortController();
    tileAbortRef.current = abort;
    setCacheDownloading(true);
    setCacheProgress({ completed: 0, total: 1, cachedBytes: 0, failed: 0 });
    try {
      const providerDef =
        readyBasemaps.find((p) => p.id === cacheProvider) ?? DEFAULT_ZERO_KEY_BASEMAPS[0];
      await downloadRegionTilePack({
        provider: providerDef.id,
        tileUrlTemplate: providerDef.tileUrl,
        bounds,
        minZoom: Math.max(5, cacheMaxZoom - 3),
        maxZoom: cacheMaxZoom,
        regionName,
        maxTilesCap: 350,
        signal: abort.signal,
        onProgress: (p) => setCacheProgress(p),
      });
      setCacheStats(await getOfflineCacheStats());
    } finally {
      setCacheDownloading(false);
      tileAbortRef.current = null;
    }
  };

  // Sync mapExportTarget & fit bounds to active dataset when activated
  const zoomToDatasetBounds = (ds: DatasetRecord) => {
    const map = mapRef.current;
    if (!map || ds.features.length === 0) return;
    const pts: Array<[number, number]> = [];
    ds.features.forEach((f) => {
      if (f.geometry.type === 'Point') {
        pts.push([f.geometry.coordinates[1], f.geometry.coordinates[0]]);
      } else if (f.geometry.type === 'LineString') {
        f.geometry.coordinates.forEach(([lon, lat]) => pts.push([lat, lon]));
      } else if (f.geometry.type === 'Polygon' && f.geometry.coordinates[0]) {
        f.geometry.coordinates[0].forEach(([lon, lat]) => pts.push([lat, lon]));
      }
    });
    if (pts.length > 0) {
      map.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 11 });
    }
  };

  useEffect(() => {
    if (activeDataset && activeDataset.visibleOnMap !== false) {
      setMapExportTarget(activeDataset.id);
      if (!focusCoord) {
        zoomToDatasetBounds(activeDataset);
      }
    } else {
      setMapExportTarget('national');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDataset?.id, activeDataset?.visibleOnMap]);

  // Automatically clear stale export/atlas targets whenever a dataset is deleted or hidden before map making
  useEffect(() => {
    const visibleIds = new Set(datasets.filter((d) => d.visibleOnMap !== false).map((d) => d.id));
    if (mapExportTarget !== 'national' && !visibleIds.has(mapExportTarget)) {
      setMapExportTarget('national');
    }
    if (atlasExtent !== 'viewport' && atlasExtent !== 'national' && !visibleIds.has(atlasExtent)) {
      setAtlasExtent('national');
    }
  }, [datasets, mapExportTarget, atlasExtent]);

  // Focus map when navigated from another module
  useEffect(() => {
    if (focusCoord && mapRef.current) {
      mapRef.current.setView([focusCoord.lat, focusCoord.lon], 9, { animate: true });
      const marker = L.circleMarker([focusCoord.lat, focusCoord.lon], {
        radius: 9,
        color: '#0284c7',
        fillColor: '#38bdf8',
        fillOpacity: 0.4,
        weight: 2,
      })
        .bindTooltip(focusCoord.label || 'Focused Location', { permanent: true, className: 'grmas-tooltip' })
        .addTo(toolLayerRef.current!);
      const t = setTimeout(() => {
        toolLayerRef.current?.removeLayer(marker);
        onClearFocus();
      }, 4500);
      return () => clearTimeout(t);
    }
  }, [focusCoord, onClearFocus]);

  // Render District Choropleth Layer
  useEffect(() => {
    const group = districtLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showDistricts) return;

    const getMetricValue = (d: ComputedDistrictRisk): number => {
      if (metric === 'compositeScore') return d.compositeScore;
      if (metric === 'forestCoverPct') return d.indicators.forestCoverPct;
      if (metric === 'ndviMean') return d.indicators.ndviMean * 100;
      return d.indicators[metric];
    };

    const getColorForMetric = (d: ComputedDistrictRisk): string => {
      if (metric === 'compositeScore') return getRiskColor(d.riskLevel);
      const val = getMetricValue(d);
      if (metric === 'forestCoverPct' || metric === 'ndviMean') {
        if (val >= 50) return '#15803d';
        if (val >= 35) return '#22c55e';
        if (val >= 20) return '#eab308';
        return '#b45309';
      }
      if (val >= 75) return '#dc2626';
      if (val >= 60) return '#ea580c';
      if (val >= 40) return '#d97706';
      return '#16a34a';
    };

    rawDistricts.forEach((feat) => {
      const comp = computedMap.get(feat.properties.id);
      if (!comp) return;
      const latLngRing = feat.geometry.coordinates[0].map(
        ([lon, lat]) => [lat, lon] as [number, number]
      );
      const isSelected = feat.properties.id === selectedDistrictId;
      const fillColor = getColorForMetric(comp);

      const poly = L.polygon(latLngRing, {
        color: isSelected ? '#0f172a' : '#334155',
        weight: isSelected ? 2.5 : 1,
        fillColor,
        fillOpacity: districtOpacity,
      });

      const valLabel =
        metric === 'ndviMean'
          ? comp.indicators.ndviMean.toFixed(2)
          : metric === 'forestCoverPct'
            ? `${comp.indicators.forestCoverPct.toFixed(1)}%`
            : `${getMetricValue(comp).toFixed(1)} / 100`;

      poly.bindTooltip(
        `<div class="font-sans"><strong>${comp.district}</strong> (${comp.region})<br/>Metric: ${valLabel} · ${comp.riskLevel}</div>`,
        { sticky: true, className: 'grmas-tooltip' }
      );

      poly.on('click', () => {
        if (toolModeRef.current === 'inspect') {
          setSelectedDistrictId(comp.id);
        }
      });

      poly.addTo(group);
    });
  }, [rawDistricts, computedMap, showDistricts, metric, districtOpacity, selectedDistrictId]);

  // Render Heatmap Density Grid Layer
  useEffect(() => {
    const group = heatmapLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showHeatmap) return;

    computedDistricts.forEach((d) => {
      const intensity = d.compositeScore / 100;
      const color = d.compositeScore >= 75 ? '#dc2626' : d.compositeScore >= 60 ? '#ea580c' : '#f59e0b';
      L.circle(d.centroid, {
        radius: 45000 + intensity * 35000,
        stroke: false,
        fillColor: color,
        fillOpacity: 0.16 + intensity * 0.22,
        interactive: false,
      }).addTo(group);
    });
  }, [showHeatmap, computedDistricts]);

  // Render Protected Areas (Source Contours) & QGIS Multi-Ring Buffer Bands with Graduated Opacity
  useEffect(() => {
    const group = protectedLayerRef.current;
    const bufGroup = protectedBufferLayerRef.current;
    if (!group || !bufGroup) return;
    group.clearLayers();
    bufGroup.clearLayers();
    if (!showProtected && !showProtectedBuffers) return;

    const visibleAreas = protectedAreas.filter(
      (pa) => enabledProtectedCats[pa.properties.featureCategory] !== false
    );

    if (showProtectedBuffers) {
      const bandMeta = [
        {
          outerKm: 15,
          color: '#16a34a',
          label: '>10–15 km · Outer Buffer Band',
          fillOpacity: Number((bufferOpacity * 0.28).toFixed(2)),
          strokeOpacity: Math.min(0.45, Number((bufferOpacity * 0.85).toFixed(2))),
          weight: 0.75,
        },
        {
          outerKm: 10,
          color: '#d97706',
          label: '>5–10 km · Medium Buffer Band',
          fillOpacity: Number((bufferOpacity * 0.56).toFixed(2)),
          strokeOpacity: Math.min(0.68, Number((bufferOpacity + 0.12).toFixed(2))),
          weight: 0.9,
        },
        {
          outerKm: 5,
          color: '#dc2626',
          label: '0–5 km · Inner High-Risk Buffer Band',
          fillOpacity: Number(bufferOpacity.toFixed(2)),
          strokeOpacity: Math.min(0.88, Number((bufferOpacity + 0.28).toFixed(2))),
          weight: 1.05,
        },
      ];

      visibleAreas.forEach((pa) => {
        // True QGIS Multi-Ring Buffer: non-overlapping rounded annular donuts [outerRing, innerHoleRing]
        const qgisBands = createQgisMultiRingBufferBands(pa.geometry, [5, 10, 15], 8);
        // Draw from outer (10-15km) to inner (0-5km) so crisp inner contours sit on top
        bandMeta.forEach((meta) => {
          const band = qgisBands.find((b) => b.outerKm === meta.outerKm);
          if (!band || band.outerRing.length < 3) return;
          const outerLatLngs = band.outerRing.map(([lon, lat]) => [lat, lon] as [number, number]);
          const holeLatLngs = band.innerHoleRing.map(([lon, lat]) => [lat, lon] as [number, number]);
          L.polygon([outerLatLngs, holeLatLngs], {
            color: meta.color,
            weight: meta.weight,
            opacity: meta.strokeOpacity,
            fillColor: meta.color,
            fillOpacity: meta.fillOpacity,
            fillRule: 'evenodd',
            lineJoin: 'round',
          })
            .bindTooltip(
              `<strong>${pa.properties.name}</strong> (${pa.properties.featureCategory})<br/>QGIS Buffer Band: ${meta.label} (${Math.round(meta.fillOpacity * 100)}% opacity)`,
              { sticky: true, className: 'grmas-tooltip' }
            )
            .addTo(bufGroup);
        });
      });
    }

    if (showProtected) {
      visibleAreas.forEach((pa) => {
        const style =
          PROTECTED_CATEGORY_COLORS[pa.properties.featureCategory] ??
          PROTECTED_CATEGORY_COLORS['National Park'];
        const ring = pa.geometry.coordinates[0].map(([lon, lat]) => [lat, lon] as [number, number]);
        L.polygon(ring, {
          color: style.stroke,
          weight: 1.9,
          opacity: 0.92,
          fillColor: style.fill,
          fillOpacity: 0.44,
          lineJoin: 'round',
        })
          .bindTooltip(
            `<strong>${pa.properties.name}</strong><br/>${pa.properties.featureCategory} · ${pa.properties.designation} (IUCN ${pa.properties.iucnCategory})<br/><span style="font-size:10px;opacity:0.8">Source: ${pa.properties.source}</span>`,
            { sticky: true, className: 'grmas-tooltip' }
          )
          .addTo(group);
      });
    }
  }, [protectedAreas, showProtected, showProtectedBuffers, enabledProtectedCats, bufferOpacity]);

  // Render River Basins
  useEffect(() => {
    const group = riverLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showRivers) return;

    riverBasins.forEach((rb) => {
      const pts = rb.geometry.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]);
      L.polyline(pts, {
        color: '#0284c7',
        weight: 2.8,
        opacity: 0.85,
      })
        .bindTooltip(
          `<strong>${rb.properties.name}</strong><br/>${rb.properties.basinAuthority} · ${rb.properties.lengthKm} km`,
          { sticky: true, className: 'grmas-tooltip' }
        )
        .addTo(group);
    });
  }, [riverBasins, showRivers]);

  // Render Waypoints
  useEffect(() => {
    const group = waypointLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showWaypoints) return;

    waypoints.forEach((wp) => {
      const color =
        wp.category === 'Hazard'
          ? '#dc2626'
          : wp.category === 'Hydrology'
            ? '#0284c7'
            : wp.category === 'Forestry'
              ? '#15803d'
              : '#d97706';
      L.circleMarker([wp.lat, wp.lon], {
        radius: 6,
        color: '#ffffff',
        weight: 1.5,
        fillColor: color,
        fillOpacity: 0.95,
      })
        .bindTooltip(
          `<strong>${wp.name}</strong><br/>${wp.category} · ${wp.districtName}<br/>${wp.lat.toFixed(4)}, ${wp.lon.toFixed(4)} (${wp.elevationM}m)`,
          { className: 'grmas-tooltip' }
        )
        .addTo(group);
    });
  }, [waypoints, showWaypoints]);

  // Render Project Sites & Buffers
  useEffect(() => {
    const group = projectLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showProjects) return;

    projects.forEach((p) => {
      const outerKm = Math.max(12, p.bufferKm);
      const bands = [
        { km: outerKm, color: '#16a34a', label: `>10–${outerKm} km (Low Risk)` },
        { km: 10, color: '#d97706', label: '>5–10 km (Medium Risk)' },
        { km: 5, color: '#dc2626', label: '0–5 km (High Risk)' },
      ];
      bands.forEach((b) => {
        const ring = createGeodesicBufferRing(p.lat, p.lon, b.km, 36).map(
          ([lon, lat]) => [lat, lon] as [number, number]
        );
        L.polygon(ring, {
          color: b.color,
          weight: 1.4,
          dashArray: b.km === 5 ? undefined : '3 3',
          fillColor: b.color,
          fillOpacity: 0.1,
        })
          .bindTooltip(
            `<strong>Project: ${p.name}</strong><br/>Zone: ${b.label}<br/>Site Risk: ${p.computedRiskScore} (${p.riskLevel})`,
            { className: 'grmas-tooltip' }
          )
          .addTo(group);
      });

      L.circleMarker([p.lat, p.lon], {
        radius: 5,
        color: '#ffffff',
        weight: 1.5,
        fillColor: '#dc2626',
        fillOpacity: 1,
      }).addTo(group);
    });
  }, [projects, showProjects]);

  // Render Custom Imported Datasets faithfully AS FROM THE SOURCE (or Risk-Colored on toggle)
  useEffect(() => {
    const group = customLayerRef.current;
    if (!group) return;
    group.clearLayers();

    const riskColorFor = (level: unknown): string => {
      if (level === 'Critical') return '#991b1b';
      if (level === 'High') return '#dc2626';
      if (level === 'Moderate') return '#d97706';
      return '#16a34a';
    };

    datasets
      .filter((d) => d.visibleOnMap)
      .forEach((ds) => {
        const featuresToRender =
          datasetSymbologyMode === 'risk'
            ? [...ds.features.slice(0, 2500)].sort(
                (a, b) =>
                  Number(a.properties._grmasRiskScore ?? 0) -
                  Number(b.properties._grmasRiskScore ?? 0)
              )
            : ds.features.slice(0, 2500);

        featuresToRender.forEach((f) => {
          const sourceStroke =
            typeof f.properties.stroke === 'string'
              ? f.properties.stroke
              : typeof f.properties.color === 'string'
                ? f.properties.color
                : ds.color || '#0ea5e9';
          const sourceFill =
            typeof f.properties.fill === 'string' ? f.properties.fill : sourceStroke;

          const siteColor =
            datasetSymbologyMode === 'risk' && f.properties._grmasRiskLevel
              ? riskColorFor(f.properties._grmasRiskLevel)
              : sourceFill;

          const siteTitle =
            f.properties.grower_name ||
            f.properties.site_name ||
            f.properties.name ||
            f.properties.station_id ||
            ds.name;

          const rawSourceAttrs = Object.entries(f.properties)
            .filter(([k, v]) => !k.startsWith('_grmas') && v !== null && v !== undefined && String(v).trim() !== '')
            .slice(0, 6)
            .map(([k, v]) => `<br/><span style="color:#94a3b8">${escapeHtml(k)}:</span> ${escapeHtml(String(v).slice(0, 64))}`)
            .join('');

          const distLabel = f.properties._grmasDistrict ? escapeHtml(String(f.properties._grmasDistrict)) : '';
          const bufLabel = f.properties._grmasBufferBand ? escapeHtml(String(f.properties._grmasBufferBand)) : '';
          const riskLabel = f.properties._grmasRiskScore
            ? `Risk ${escapeHtml(String(f.properties._grmasRiskScore))} (${escapeHtml(String(f.properties._grmasRiskLevel ?? ''))})`
            : '';
          const nearPa = f.properties._grmasNearestProtected
            ? `${escapeHtml(String(f.properties._grmasNearestProtected))} (${escapeHtml(String(f.properties._grmasProtectedDistKm ?? ''))} km)`
            : '';
          const srcMeta = `${escapeHtml(ds.format)} · ${escapeHtml(ds.crs || 'EPSG:4326')}${ds.source ? ` · ${escapeHtml(ds.source)}` : ''}`;

          if (f.geometry.type === 'Point') {
            const [lon, lat] = f.geometry.coordinates;
            // Only draw concentric buffer rings around points when Risk Symbology + Buffers are explicitly enabled
            if (datasetSymbologyMode === 'risk' && showProtectedBuffers && ds.features.length <= 80) {
              [
                { km: 15, color: '#16a34a', dash: '3 3', op: 0.06 },
                { km: 10, color: '#d97706', dash: '3 3', op: 0.1 },
                { km: 5, color: '#dc2626', dash: undefined, op: 0.14 },
              ].forEach((b) => {
                const ring = createGeodesicBufferRing(lat, lon, b.km, 28).map(
                  ([rLon, rLat]) => [rLat, rLon] as [number, number]
                );
                L.polygon(ring, {
                  color: b.color,
                  weight: 1,
                  dashArray: b.dash,
                  fillColor: b.color,
                  fillOpacity: b.op,
                  interactive: false,
                }).addTo(group);
              });
            }

            L.circleMarker([lat, lon], {
              radius:
                datasetSymbologyMode === 'risk' &&
                (f.properties._grmasRiskLevel === 'Critical' || f.properties._grmasRiskLevel === 'High')
                  ? 6.5
                  : 5.5,
              color: datasetSymbologyMode === 'source' ? sourceStroke : '#0f172a',
              weight: 1.5,
              fillColor: siteColor,
              fillOpacity: 0.92,
            })
              .bindTooltip(
                `<strong>${escapeHtml(String(siteTitle))}</strong><br/><span style="font-size:10px;opacity:0.8">${srcMeta}</span><br/>${lat.toFixed(5)}, ${lon.toFixed(5)}${rawSourceAttrs}${distLabel ? `<br/>District: ${distLabel}` : ''}${riskLabel ? `<br/>${riskLabel}` : ''}${bufLabel ? `<br/>Buffer: ${bufLabel}` : ''}${nearPa ? `<br/>Nearest Reserve: ${nearPa}` : ''}`,
                { className: 'grmas-tooltip' }
              )
              .addTo(group);
          } else if (f.geometry.type === 'LineString') {
            const pts = f.geometry.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]);
            L.polyline(pts, {
              color: datasetSymbologyMode === 'source' ? sourceStroke : siteColor,
              weight: 2.8,
              opacity: 0.95,
            })
              .bindTooltip(
                `<strong>${escapeHtml(String(siteTitle))}</strong><br/><span style="font-size:10px;opacity:0.8">${srcMeta} · Line (${pts.length} vertices)</span>${rawSourceAttrs}${riskLabel ? `<br/>${riskLabel}` : ''}${bufLabel ? `<br/>Buffer: ${bufLabel}` : ''}`,
                { sticky: true, className: 'grmas-tooltip' }
              )
              .addTo(group);
          } else if (f.geometry.type === 'Polygon') {
            if (datasetSymbologyMode === 'risk' && showProtectedBuffers && ds.features.length <= 40) {
              const qBands = createQgisMultiRingBufferBands(f.geometry, [5, 10, 15], 8);
              [
                { outerKm: 15, color: '#16a34a', op: Number((bufferOpacity * 0.28).toFixed(2)) },
                { outerKm: 10, color: '#d97706', op: Number((bufferOpacity * 0.56).toFixed(2)) },
                { outerKm: 5, color: '#dc2626', op: Number(bufferOpacity.toFixed(2)) },
              ].forEach((m) => {
                const band = qBands.find((b) => b.outerKm === m.outerKm);
                if (!band || band.outerRing.length < 3) return;
                L.polygon(
                  [
                    band.outerRing.map(([lon, lat]) => [lat, lon] as [number, number]),
                    band.innerHoleRing.map(([lon, lat]) => [lat, lon] as [number, number]),
                  ],
                  {
                    color: m.color,
                    weight: 0.85,
                    opacity: Math.min(0.75, m.op + 0.2),
                    fillColor: m.color,
                    fillOpacity: m.op,
                    fillRule: 'evenodd',
                    lineJoin: 'round',
                    interactive: false,
                  }
                ).addTo(group);
              });
            }
            // Preserve ALL exact polygon rings (outer shell + inner holes) as provided by the source
            const allRings = f.geometry.coordinates.map((ring) =>
              ring.map(([lon, lat]) => [lat, lon] as [number, number])
            );
            L.polygon(allRings, {
              color: datasetSymbologyMode === 'source' ? sourceStroke : siteColor,
              weight: 2,
              fillColor: siteColor,
              fillOpacity: datasetSymbologyMode === 'source' ? 0.3 : 0.38,
              lineJoin: 'round',
            })
              .bindTooltip(
                `<strong>${escapeHtml(String(siteTitle))}</strong><br/><span style="font-size:10px;opacity:0.8">${srcMeta} · Source Polygon (${allRings.length} ring${allRings.length > 1 ? 's' : ''})</span>${rawSourceAttrs}${riskLabel ? `<br/>${riskLabel}` : ''}${bufLabel ? `<br/>Buffer: ${bufLabel}` : ''}`,
                { sticky: true, className: 'grmas-tooltip' }
              )
              .addTo(group);
          }
        });
      });
  }, [datasets, showProtectedBuffers, bufferOpacity, datasetSymbologyMode]);

  // Render Active Measure / Buffer Tool Overlay
  useEffect(() => {
    const group = toolLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (measurePoints.length > 0) {
      measurePoints.forEach(([lat, lon]) => {
        L.circleMarker([lat, lon], {
          radius: 4.5,
          color: '#0f172a',
          fillColor: '#f59e0b',
          fillOpacity: 1,
          weight: 1.5,
        }).addTo(group);
      });
      if (measurePoints.length >= 2) {
        L.polyline(measurePoints, { color: '#f59e0b', weight: 2.5, dashArray: '5 4' }).addTo(group);
      }
      if (measurePoints.length >= 3) {
        L.polygon(measurePoints, {
          color: '#f59e0b',
          weight: 1.5,
          fillColor: '#fbbf24',
          fillOpacity: 0.16,
        }).addTo(group);
      }
    }

    if (bufferCenter) {
      const outerKm = Math.max(12, bufferRadiusKm);
      const zoneRings = [
        { km: outerKm, color: '#16a34a', label: `Low Risk (>10–${outerKm} km)`, fillOpacity: 0.1 },
        { km: 10, color: '#d97706', label: 'Medium Risk (>5–10 km)', fillOpacity: 0.16 },
        { km: 5, color: '#dc2626', label: 'High Risk (0–5 km)', fillOpacity: 0.24 },
      ];
      zoneRings.forEach((z) => {
        const ring = createGeodesicBufferRing(
          bufferCenter[0],
          bufferCenter[1],
          z.km,
          44
        ).map(([lon, lat]) => [lat, lon] as [number, number]);
        L.polygon(ring, {
          color: z.color,
          weight: 2,
          fillColor: z.color,
          fillOpacity: z.fillOpacity,
        })
          .bindTooltip(z.label, { sticky: true, className: 'grmas-tooltip' })
          .addTo(group);
      });
      L.circleMarker(bufferCenter, {
        radius: 5,
        color: '#ffffff',
        fillColor: '#dc2626',
        fillOpacity: 1,
        weight: 1.5,
      }).addTo(group);
    }
  }, [measurePoints, bufferCenter, bufferRadiusKm]);

  const measureDistanceKm = useMemo(
    () => computePathDistanceKm(measurePoints),
    [measurePoints]
  );

  const measureAreaKm2 = useMemo(() => {
    if (measurePoints.length < 3) return 0;
    const lonLatRing = measurePoints.map(([lat, lon]) => [lon, lat]);
    return computeRingAreaKm2(lonLatRing);
  }, [measurePoints]);

  const bufferStats = useMemo(() => {
    if (!bufferCenter) return null;
    const [lat, lon] = bufferCenter;
    const matched = findDistrictForPoint(lat, lon, rawDistricts);
    const concentric = computeConcentricBufferZones(
      lat,
      lon,
      Math.max(12, bufferRadiusKm),
      rawDistricts,
      protectedAreas
    );
    return {
      district: matched.district?.properties.district ?? 'Outside Mapped District',
      region: matched.district?.properties.region ?? 'Unassigned',
      tier: classifyBufferDistanceRisk(bufferRadiusKm),
      concentric,
    };
  }, [bufferCenter, bufferRadiusKm, rawDistricts, protectedAreas]);

  const cursorUtm = wgs84ToUtm(cursorCoord.lat, cursorCoord.lon);

  const handleGeocodeSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (q.length < 2) return;

    // Always search local districts & waypoints first
    const localMatches: Array<{ name: string; lat: number; lon: number }> = [];
    computedDistricts.forEach((d) => {
      if (
        d.district.toLowerCase().includes(q.toLowerCase()) ||
        d.region.toLowerCase().includes(q.toLowerCase())
      ) {
        localMatches.push({
          name: `${d.district}, ${d.region} (District)`,
          lat: d.centroid[0],
          lon: d.centroid[1],
        });
      }
    });
    waypoints.forEach((w) => {
      if (w.name.toLowerCase().includes(q.toLowerCase())) {
        localMatches.push({
          name: `${w.name} (${w.category} Waypoint)`,
          lat: w.lat,
          lon: w.lon,
        });
      }
    });

    if (!onlineMode) {
      setSearchResults(localMatches.slice(0, 6));
      return;
    }

    setSearching(true);
    try {
      const res = await fetch(`/api/geocode/search?q=${encodeURIComponent(q)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      const remote = Array.isArray(data.results) ? data.results : [];
      setSearchResults([...localMatches, ...remote].slice(0, 8));
    } catch {
      setSearchResults(localMatches.slice(0, 6));
    } finally {
      setSearching(false);
    }
  };

  const handleExportMapGeoJson = () => {
    const visibleDatasets = datasets.filter((d) => d.visibleOnMap !== false);
    const districtFeatures = showDistricts
      ? rawDistricts.map((f) => {
          const comp = computedMap.get(f.properties.id);
          return {
            ...f,
            properties: {
              ...f.properties,
              computedCompositeScore: comp?.compositeScore ?? null,
              riskLevel: comp?.riskLevel ?? null,
              areaKm2: comp?.areaKm2 ?? null,
            },
          };
        })
      : [];
    const datasetFeatures = visibleDatasets.flatMap((ds) =>
      ds.features.map((f) => ({
        ...f,
        properties: {
          ...f.properties,
          _datasetName: ds.name,
          _datasetCategory: ds.category,
        },
      }))
    );
    const fc = {
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: 'EPSG:4326' } },
      features: [...districtFeatures, ...datasetFeatures],
    };
    triggerDownload(
      new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' }),
      'grmas_tanzania_gis_export.geojson'
    );
  };

  const getFilteredMapPayload = () => {
    const visibleDatasets = datasets.filter((d) => d.visibleOnMap !== false);
    const includedCats = mapConfig?.includedProtectedCategories;
    const visibleAreas = protectedAreas.filter(
      (pa) =>
        enabledProtectedCats[pa.properties.featureCategory] !== false &&
        (!includedCats || includedCats.includes(pa.properties.featureCategory))
    );
    const includeProtectedLayer = showProtected || showProtectedBuffers;
    const effectiveShowRivers = mapConfig ? mapConfig.showRivers && showRivers : showRivers;
    const focusDs =
      mapExportTarget !== 'national'
        ? visibleDatasets.find((d) => d.id === mapExportTarget) ?? null
        : activeDataset && activeDataset.visibleOnMap !== false
          ? activeDataset
          : null;
    return {
      visibleDatasets,
      visibleAreas: includeProtectedLayer ? visibleAreas : [],
      effectiveShowRivers,
      focusDs,
    };
  };

  const handleGenerateMapPng = async () => {
    setGeneratingMapPng(true);
    try {
      const { visibleDatasets, visibleAreas, effectiveShowRivers, focusDs } = getFilteredMapPayload();
      const targetFocus =
        mapExportTarget !== 'national'
          ? visibleDatasets.find((d) => d.id === mapExportTarget) ?? null
          : null;
      const { blob } = await generateRiskBufferMapPng({
        branding,
        thresholds,
        mapConfig,
        rawDistricts: showDistricts ? rawDistricts : [],
        computedDistricts: showDistricts ? computedDistricts : [],
        protectedAreas: visibleAreas,
        riverBasins: effectiveShowRivers ? riverBasins : [],
        projects: showProjects ? projects : [],
        waypoints: showWaypoints ? waypoints : [],
        datasets: visibleDatasets,
        focusDataset: targetFocus,
        activeBufferCenter: bufferCenter,
        activeBufferRadiusKm: bufferRadiusKm,
        showProtectedAreas: showProtected,
        showProtectedBuffers,
        bufferOpacity,
        showDistrictBoundaries: showDistricts,
        showDistrictRiskBands: showDistricts,
        showRivers: effectiveShowRivers,
        showWaypoints,
        showProjects,
      });
      triggerDownload(
        blob,
        targetFocus
          ? `${targetFocus.name.toLowerCase().replace(/\s+/g, '_')}_tanzania_risk_map.png`
          : `terranova_risk_buffer_map_${new Date().toISOString().slice(0, 10)}.png`
      );
    } finally {
      setGeneratingMapPng(false);
    }
  };

  const handleCreateTrackingPptx = async () => {
    setCreatingPptx(true);
    try {
      const { visibleDatasets, visibleAreas, effectiveShowRivers, focusDs } = getFilteredMapPayload();
      const { blob: mapPngBlob } = await generateRiskBufferMapPng({
        branding,
        thresholds,
        mapConfig,
        rawDistricts: showDistricts ? rawDistricts : [],
        computedDistricts: showDistricts ? computedDistricts : [],
        protectedAreas: visibleAreas,
        riverBasins: effectiveShowRivers ? riverBasins : [],
        projects: showProjects ? projects : [],
        waypoints: showWaypoints ? waypoints : [],
        datasets: visibleDatasets,
        focusDataset: focusDs,
        activeBufferCenter: bufferCenter,
        activeBufferRadiusKm: bufferRadiusKm,
        showProtectedAreas: showProtected,
        showProtectedBuffers,
        bufferOpacity,
        showDistrictBoundaries: showDistricts,
        showDistrictRiskBands: showDistricts,
        showRivers: effectiveShowRivers,
        showWaypoints,
        showProjects,
      });
      const pptxBlob = await exportGrmasPowerPointPptx({
        branding,
        dataset: focusDs,
        mapPngBlob,
        summary,
        computedDistricts: showDistricts ? computedDistricts : [],
        protectedAreas: visibleAreas,
        thresholds,
        fieldOps,
        projects: showProjects ? projects : [],
        waypoints: showWaypoints ? waypoints : [],
      });
      triggerDownload(
        pptxBlob,
        focusDs
          ? `${focusDs.name.toLowerCase().replace(/\s+/g, '_')}_tracking_presentation.pptx`
          : `grmas_tanzania_tracking_${new Date().toISOString().slice(0, 10)}.pptx`
      );
    } finally {
      setCreatingPptx(false);
    }
  };

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-white dark:bg-slate-900 overflow-hidden'
          : 'flex flex-col border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-hidden'
      }
      style={isFullscreen ? undefined : { minHeight: `${Math.max(480, mapHeightPx)}px` }}
    >
      {/* GIS Workstation Toolbar */}
      <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setToolMode('inspect')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              toolMode === 'inspect'
                ? 'bg-emerald-800 text-white'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            <MousePointer className="w-3.5 h-3.5" />
            <span>Inspect</span>
          </button>
          <button
            type="button"
            onClick={() => setToolMode('measure')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              toolMode === 'measure'
                ? 'bg-amber-600 text-white'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            <Ruler className="w-3.5 h-3.5" />
            <span>Measure Distance / Area</span>
          </button>
          <button
            type="button"
            onClick={() => setToolMode('buffer')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              toolMode === 'buffer'
                ? 'bg-sky-700 text-white'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
            }`}
          >
            <CircleDot className="w-3.5 h-3.5" />
            <span>Geodesic Buffer</span>
          </button>

          <button
            type="button"
            onClick={() => mapRef.current?.setView([-6.369, 34.8888], 6)}
            className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Tanzania Extent</span>
          </button>

          {activeDataset && (
            <button
              type="button"
              onClick={() => zoomToDatasetBounds(activeDataset)}
              className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>Zoom to Layer</span>
            </button>
          )}
        </div>

        {/* Search & Basemap */}
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleGeocodeSearch} className="relative flex items-center">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={onlineMode ? 'Search Tanzania places...' : 'Search local districts...'}
              className="w-48 lg:w-56 pl-8 pr-3 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5" />
            {searchResults.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-lg z-[1000] max-h-56 overflow-y-auto">
                <div className="flex items-center justify-between px-2.5 py-1 border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                  <span>{searching ? 'Searching...' : `${searchResults.length} match(es)`}</span>
                  <button
                    type="button"
                    onClick={() => setSearchResults([])}
                    className="text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                {searchResults.map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      mapRef.current?.setView([r.lat, r.lon], 10);
                      setSearchResults([]);
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 truncate cursor-pointer"
                  >
                    {r.name}
                  </button>
                ))}
              </div>
            )}
          </form>

          <select
            value={basemap}
            onChange={(e) => setBasemap(e.target.value as BasemapType)}
            title={
              onlineMode
                ? 'Choose any ready zero-key or server-configured basemap (served via /api/tiles proxy with zero CORS blocks)'
                : 'Offline Mode: Cached tile packs render locally from IndexedDB or switch to Local Vector Canvas'
            }
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 max-w-[235px]"
          >
            {readyBasemaps.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
                {!onlineMode ? ' [Offline Cache]' : ''}
              </option>
            ))}
            {onlineMode && <option value="custom">Custom Personal Tile URL (XYZ)</option>}
            <option value="vector">Local Vector Canvas (100% Offline)</option>
          </select>

          {basemap === 'custom' && onlineMode && (
            <input
              type="url"
              value={customTileUrl}
              onChange={(e) => setCustomTileUrl(e.target.value)}
              placeholder="https://your-tiles/{z}/{x}/{y}.png"
              className="w-52 px-2.5 py-1.5 text-xs font-mono rounded-md border border-sky-400 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
            />
          )}

          <button
            type="button"
            onClick={() => setShowHybridLabels((v) => !v)}
            title="Overlay transparent roads, towns & administrative boundaries on top of Satellite or Terrain basemaps"
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1 whitespace-nowrap cursor-pointer ${
              showHybridLabels
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Tag className="w-3.5 h-3.5" />
            <span>Hybrid Labels</span>
          </button>

          <button
            type="button"
            onClick={() => setSplitSwipeEnabled((v) => !v)}
            title="Compare two basemaps side-by-side with a draggable live split-screen curtain"
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1 whitespace-nowrap cursor-pointer ${
              splitSwipeEnabled
                ? 'bg-sky-700 text-white border-sky-700'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>Split Swipe</span>
          </button>

          {splitSwipeEnabled && (
            <select
              value={rightBasemap}
              onChange={(e) => setRightBasemap(e.target.value)}
              title="Right-side comparison basemap"
              className="px-2 py-1.5 text-xs rounded-md border border-sky-400 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 max-w-[180px]"
            >
              {readyBasemaps.map((p) => (
                <option key={p.id} value={p.id}>
                  Right: {p.label}
                </option>
              ))}
            </select>
          )}

          {datasets.some((d) => d.visibleOnMap !== false) && (
            <select
              value={mapExportTarget}
              onChange={(e) => setMapExportTarget(e.target.value)}
              title="Choose map extent for PNG export"
              className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 max-w-[170px]"
            >
              <option value="national">Export Extent: Full Tanzania</option>
              {datasets
                .filter((ds) => ds.visibleOnMap !== false)
                .map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    Layer: {ds.name}
                  </option>
                ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setShowLeftPanel((v) => !v)}
            title="Toggle Layers Panel"
            className={`px-2 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1 cursor-pointer ${
              showLeftPanel
                ? 'bg-slate-200 dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Layers</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!showRightPanel) {
                setShowFloatingInsights((v) => !v);
              } else {
                setShowFloatingInsights((v) => !v);
              }
            }}
            title="Toggle floating Spatial Insights HUD on the active map"
            className={`px-2 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1 whitespace-nowrap cursor-pointer ${
              showFloatingInsights
                ? 'bg-emerald-700 border-emerald-700 text-white'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Spatial Insights</span>
          </button>

          <button
            type="button"
            onClick={() => setShowRightPanel((v) => !v)}
            title="Toggle Feature Inspector"
            className={`px-2 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1 cursor-pointer ${
              showRightPanel
                ? 'bg-slate-200 dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Inspector</span>
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Operational Screen'}
            className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-1 cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit Full' : 'Fullscreen'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowOfflineCachePanel((v) => !v)}
            title="Download Offline Map Tile Packs for Field Regions"
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              showOfflineCachePanel
                ? 'bg-emerald-800 text-white border-emerald-800'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            <span>Offline Tiles ({cacheStats.totalTiles})</span>
          </button>

          {onSyncHazards && (
            <button
              type="button"
              onClick={() => void onSyncHazards()}
              disabled={syncingHazards}
              title="Pull inbound public Wildfire & Heavy Rain alerts locally (zero app data sent out)"
              className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-rose-700 hover:bg-rose-800 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {syncingHazards ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Flame className="w-3.5 h-3.5" />
              )}
              <span>
                {syncingHazards
                  ? 'Syncing Hazards...'
                  : `Fire & Rain Alerts (${hazardFeed?.events?.length ?? 0})`}
              </span>
            </button>
          )}

          {mapConfig && onMapConfigChange && (
            <button
              type="button"
              onClick={() => setShowLayoutPanel((v) => !v)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                showLayoutPanel
                  ? 'bg-sky-700 text-white border-sky-700'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Map Rank &amp; Layers</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowBrandingPanel((v) => !v)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded-md border flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              showBrandingPanel
                ? 'bg-emerald-800 text-white border-emerald-800'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>Author &amp; Watermark</span>
          </button>

          {canExport && (
            <>
              <button
                type="button"
                onClick={handleGenerateMapPng}
                disabled={generatingMapPng}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{generatingMapPng ? 'Rendering Map...' : 'Generate Map (.png)'}</span>
              </button>

              <button
                type="button"
                onClick={handleCreateTrackingPptx}
                disabled={creatingPptx}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-700 hover:bg-indigo-800 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <Presentation className="w-3.5 h-3.5" />
                <span>{creatingPptx ? 'Building PPT...' : 'Create PPT (.pptx)'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAtlasPanel((v) => !v)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer border ${
                  showAtlasPanel
                    ? 'bg-amber-700 text-white border-amber-700'
                    : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Field Atlas PDF</span>
              </button>

              <button
                type="button"
                onClick={handleExportMapGeoJson}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>GeoJSON</span>
              </button>
            </>
          )}
        </div>
      </div>

      {showAtlasPanel && (
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 bg-amber-50/70 dark:bg-slate-950/90 flex flex-wrap items-end justify-between gap-3 text-xs">
          <div>
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Printable Multi-Page Field Atlas (Map Book PDF)</span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              Generates an Overview Index sheet plus zoomed WGS84 grid sheets ({atlasGrid}×{atlasGrid} = {atlasGrid * atlasGrid + 1} pages) with site directory for offline clipboard use.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 block">Atlas Extent</span>
              <select
                value={atlasExtent}
                onChange={(e) => setAtlasExtent(e.target.value)}
                className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                <option value="viewport">Current Map Viewport</option>
                <option value="national">Full Tanzania National Extent</option>
                {datasets
                  .filter((ds) => ds.visibleOnMap !== false)
                  .map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      Dataset: {ds.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 block">Sheet Grid</span>
              <select
                value={atlasGrid}
                onChange={(e) => setAtlasGrid(Number(e.target.value) as 2 | 3)}
                className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                <option value={2}>2×2 Grid (5 Pages)</option>
                <option value={3}>3×3 Grid (10 Pages)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 block">Paper</span>
              <select
                value={atlasPaper}
                onChange={(e) => setAtlasPaper(e.target.value as 'a4' | 'a3')}
                className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                <option value="a4">A4 Landscape</option>
                <option value="a3">A3 Landscape</option>
              </select>
            </label>
            <button
              type="button"
              disabled={generatingAtlas}
              onClick={() => {
                setGeneratingAtlas(true);
                try {
                  let bounds = { minLat: -11.75, maxLat: -0.95, minLon: 29.35, maxLon: 40.45 };
                  let title = 'Tanzania Field Atlas Map Book';
                  if (atlasExtent === 'viewport' && mapRef.current) {
                    const b = mapRef.current.getBounds();
                    bounds = {
                      minLat: b.getSouth(),
                      maxLat: b.getNorth(),
                      minLon: b.getWest(),
                      maxLon: b.getEast(),
                    };
                    title = 'Current Map Extent — Field Atlas';
                  } else if (atlasExtent !== 'national') {
                    const targetDs = datasets.find(
                      (d) => d.id === atlasExtent && d.visibleOnMap !== false
                    );
                    if (targetDs) {
                      title = `${targetDs.name} — Field Atlas`;
                      let minLat = Infinity;
                      let maxLat = -Infinity;
                      let minLon = Infinity;
                      let maxLon = -Infinity;
                      targetDs.features.forEach((f) => {
                        if (f.geometry.type === 'Point') {
                          const [lon, lat] = f.geometry.coordinates;
                          minLat = Math.min(minLat, lat);
                          maxLat = Math.max(maxLat, lat);
                          minLon = Math.min(minLon, lon);
                          maxLon = Math.max(maxLon, lon);
                        } else if (f.geometry.type === 'Polygon') {
                          const [lat, lon] = computePolygonCentroid(f.geometry);
                          minLat = Math.min(minLat, lat);
                          maxLat = Math.max(maxLat, lat);
                          minLon = Math.min(minLon, lon);
                          maxLon = Math.max(maxLon, lon);
                        }
                      });
                      if (Number.isFinite(minLat)) {
                        const padLat = Math.max(0.08, (maxLat - minLat) * 0.2);
                        const padLon = Math.max(0.08, (maxLon - minLon) * 0.2);
                        bounds = {
                          minLat: minLat - padLat,
                          maxLat: maxLat + padLat,
                          minLon: minLon - padLon,
                          maxLon: maxLon + padLon,
                        };
                      }
                    }
                  }
                  const visibleAtlasAreas =
                    showProtected || showProtectedBuffers
                      ? protectedAreas.filter(
                          (pa) =>
                            enabledProtectedCats[pa.properties.featureCategory] !== false &&
                            (!mapConfig?.includedProtectedCategories ||
                              mapConfig.includedProtectedCategories.includes(
                                pa.properties.featureCategory
                              ))
                        )
                      : [];
                  const blob = generateFieldAtlasPdf({
                    title,
                    authorName: branding.authorName || 'TerraNova GIS',
                    bounds,
                    gridRows: atlasGrid,
                    gridCols: atlasGrid,
                    paperSize: atlasPaper,
                    districts: showDistricts ? rawDistricts : [],
                    protectedAreas: visibleAtlasAreas,
                    waypoints: showWaypoints ? waypoints : [],
                    datasets: datasets.filter((d) => d.visibleOnMap !== false),
                  });
                  triggerDownload(blob, `terranova-field-atlas-${atlasGrid}x${atlasGrid}-${atlasPaper}.pdf`);
                } finally {
                  setGeneratingAtlas(false);
                }
              }}
              className="px-3.5 py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {generatingAtlas ? 'Building Map Book…' : 'Generate Map Book PDF'}
            </button>
          </div>
        </div>
      )}

      {showLayoutPanel && mapConfig && onMapConfigChange && (
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
          <MapLayoutConfigPanel
            config={mapConfig}
            onChange={onMapConfigChange}
            districts={rawDistricts}
            protectedAreas={protectedAreas}
            thresholds={thresholds}
          />
        </div>
      )}

      {showOfflineCachePanel && (
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 bg-emerald-50/70 dark:bg-slate-950/90 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <HardDriveDownload className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>Offline Map Tile Pack Downloader (Browser IndexedDB)</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Pre-cache Street, Satellite, Topo, or Dark tiles for any Tanzania district or your current map view before going to the field with zero signal.
              </p>
            </div>
            <div className="font-mono text-[11px] text-emerald-800 dark:text-emerald-300">
              Cached: {cacheStats.totalTiles.toLocaleString()} tiles ({(cacheStats.totalBytes / (1024 * 1024)).toFixed(2)} MB)
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            <label className="space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 block">Target Field Region</span>
              <select
                value={cacheTargetId}
                onChange={(e) => setCacheTargetId(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="viewport">Current Map View</option>
                {rawDistricts.map((d) => (
                  <option key={d.properties.id} value={d.properties.id}>
                    {d.properties.district} ({d.properties.region})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 block">Basemap Layer</span>
              <select
                value={cacheProvider}
                onChange={(e) => setCacheProvider(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {readyBasemaps.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 block">Detail Zoom</span>
              <select
                value={cacheMaxZoom}
                onChange={(e) => setCacheMaxZoom(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value={9}>Regional (Z6–Z9 · Fast)</option>
                <option value={10}>District Field (Z7–Z10 · Balanced)</option>
                <option value={11}>Detailed Field (Z8–Z11 · Sharp)</option>
              </select>
            </label>

            {!cacheDownloading ? (
              <button
                type="button"
                disabled={!onlineMode}
                onClick={() => void handleDownloadOfflineTiles()}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{onlineMode ? 'Download Tile Pack' : 'Enable Online Mode to Cache'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => tileAbortRef.current?.abort()}
                className="px-3 py-1.5 text-xs font-semibold rounded-md bg-rose-700 text-white cursor-pointer"
              >
                Stop ({cacheProgress?.completed ?? 0}/{cacheProgress?.total ?? 0})
              </button>
            )}

            {cacheStats.totalTiles > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await clearOfflineTileCache();
                  setCacheStats(await getOfflineCacheStats());
                }}
                className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Cache</span>
              </button>
            )}
          </div>

          {cacheProgress && (
            <div className="space-y-1">
              <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((cacheProgress.completed / Math.max(1, cacheProgress.total)) * 100))}%`,
                  }}
                />
              </div>
              <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                {cacheProgress.completed}/{cacheProgress.total} tiles stored ({(cacheProgress.cachedBytes / (1024 * 1024)).toFixed(2)} MB)
                {cacheProgress.failed > 0 ? ` · ${cacheProgress.failed} skipped` : ''}
              </div>
            </div>
          )}

          {cacheStats.regions.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {cacheStats.regions.slice(0, 8).map((r) => (
                <span
                  key={`${r.regionName}-${r.provider}`}
                  className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-[10.5px] font-mono text-slate-700 dark:text-slate-300"
                >
                  {r.regionName} [{r.provider}] · {r.tileCount} tiles ({(r.sizeBytes / (1024 * 1024)).toFixed(1)} MB)
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {showBrandingPanel && (
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
          <CartographicBrandingPanel
            branding={branding}
            onChange={onBrandingChange}
            compact
          />
        </div>
      )}

      {/* Main Responsive Operational GIS Workstation Body */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* Left Layer & Symbology Panel */}
        {showLeftPanel && (
        <aside className="lg:col-span-3 border-r border-slate-200 dark:border-slate-800 p-4 overflow-y-auto bg-slate-50/70 dark:bg-slate-900/50 space-y-5">
          {/* Adjustable Map Height & Source Symbology Mode */}
          <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
              Uploaded Layer Display Style
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setDatasetSymbologyMode('source')}
                className={`px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                  datasetSymbologyMode === 'source'
                    ? 'bg-emerald-800 text-white border-emerald-800'
                    : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                As From Source
              </button>
              <button
                type="button"
                onClick={() => setDatasetSymbologyMode('risk')}
                className={`px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                  datasetSymbologyMode === 'risk'
                    ? 'bg-rose-700 text-white border-rose-700'
                    : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                By Risk Score
              </button>
            </div>
            {!isFullscreen && (
              <div>
                <div className="flex items-center justify-between text-[10px] text-slate-500 mb-0.5">
                  <span>Screen Height</span>
                  <span className="font-mono">{mapHeightPx}px</span>
                </div>
                <input
                  type="range"
                  min={420}
                  max={880}
                  step={20}
                  value={mapHeightPx}
                  onChange={(e) => setMapHeightPx(Number(e.target.value))}
                  className="w-full accent-emerald-700"
                />
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white mb-2.5">
              <Layers className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>Choropleth Metric</span>
            </div>
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value as ChoroplethMetric)}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            >
              <option value="compositeScore">Composite Environmental Risk</option>
              <option value="floodRisk">Flood Susceptibility Index</option>
              <option value="droughtRisk">Drought & Aridity Index</option>
              <option value="forestDegradation">Forest & Miombo Loss Pressure</option>
              <option value="agriculturalVulnerability">Agricultural Exposure</option>
              <option value="waterStress">Watershed Water Stress</option>
              <option value="protectedAreaPressure">Protected Corridor Pressure</option>
              <option value="forestCoverPct">Forest Cover (%)</option>
              <option value="ndviMean">Vegetation NDVI (Mean)</option>
            </select>

            <div className="mt-3">
              <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                <span>Polygon Opacity</span>
                <span className="font-mono tabular-nums">{Math.round(districtOpacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.15}
                max={0.9}
                step={0.05}
                value={districtOpacity}
                onChange={(e) => setDistrictOpacity(Number(e.target.value))}
                className="w-full accent-emerald-700"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
              Spatial Layers
            </div>
            {[
              { label: `Tanzania Districts (${rawDistricts.length})`, checked: showDistricts, set: setShowDistricts, color: '#ea580c' },
              { label: `Protected Features (${protectedAreas.length})`, checked: showProtected, set: setShowProtected, color: '#065f46' },
              { label: 'Protected Buffer Bands (0–5/10/+)', checked: showProtectedBuffers, set: setShowProtectedBuffers, color: '#dc2626' },
              { label: `Major River Basins (${riverBasins.length})`, checked: showRivers, set: setShowRivers, color: '#0284c7' },
              { label: `Field Waypoints (${waypoints.length})`, checked: showWaypoints, set: setShowWaypoints, color: '#15803d' },
              { label: `Project Buffers (${projects.length})`, checked: showProjects, set: setShowProjects, color: '#7c3aed' },
              { label: `Inbound Fire & Rain Hazards (${hazardImpacts.length})`, checked: showHazards, set: setShowHazards, color: '#ef4444' },
              { label: 'Risk Density Heatmap', checked: showHeatmap, set: setShowHeatmap, color: '#dc2626' },
            ].map((layer) => (
              <label
                key={layer.label}
                className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 py-1 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={layer.checked}
                    onChange={(e) => layer.set(e.target.checked)}
                    className="rounded accent-emerald-700"
                  />
                  <span>{layer.label}</span>
                </span>
                <span
                  className="w-3 h-3 rounded-xs shrink-0"
                  style={{ backgroundColor: layer.color }}
                />
              </label>
            ))}

            {hazardImpacts.length > 0 && showHazards && (
              <div className="mt-2 p-2.5 rounded-lg bg-rose-50/90 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 space-y-1.5">
                <div className="text-[11px] font-bold text-rose-900 dark:text-rose-300 flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5" />
                  <span>Local Hazard Proximity Screening ({hazardImpacts.length})</span>
                </div>
                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-0.5">
                  {hazardImpacts.slice(0, 8).map(({ event: ev, affectedReserves, affectedGrowerCount }) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => mapRef.current?.setView([ev.lat, ev.lon], 9)}
                      className="w-full text-left p-1.5 rounded bg-white/90 dark:bg-slate-900/90 border border-rose-200/70 dark:border-rose-900/60 hover:border-rose-500 text-[10.5px] cursor-pointer"
                    >
                      <div className="font-semibold text-slate-900 dark:text-white truncate">{ev.title}</div>
                      <div className="text-slate-600 dark:text-slate-400 truncate">
                        {affectedGrowerCount > 0 ? `${affectedGrowerCount} site(s) near · ` : ''}
                        {affectedReserves.length > 0 ? `Reserves: ${affectedReserves[0]}` : ev.source}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* QGIS Multi-Ring Buffer Band Graduated Opacity Control */}
            {showProtectedBuffers && (
              <div className="mt-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/70 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  <span>QGIS Buffer Band Opacity</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400">
                    {Math.round(bufferOpacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.12}
                  max={0.8}
                  step={0.02}
                  value={bufferOpacity}
                  onChange={(e) => setBufferOpacity(Number(e.target.value))}
                  className="w-full accent-rose-600"
                />
                <div className="grid grid-cols-3 gap-1 pt-0.5 text-[10px] font-mono text-center">
                  <div className="rounded px-1 py-0.5 border border-rose-300/60" style={{ backgroundColor: `rgba(220,38,38,${bufferOpacity})` }}>
                    0–5km ({Math.round(bufferOpacity * 100)}%)
                  </div>
                  <div className="rounded px-1 py-0.5 border border-amber-300/60" style={{ backgroundColor: `rgba(217,119,6,${(bufferOpacity * 0.56).toFixed(2)})` }}>
                    5–10km ({Math.round(bufferOpacity * 56)}%)
                  </div>
                  <div className="rounded px-1 py-0.5 border border-emerald-300/60" style={{ backgroundColor: `rgba(22,163,74,${(bufferOpacity * 0.28).toFixed(2)})` }}>
                    10–15km ({Math.round(bufferOpacity * 28)}%)
                  </div>
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 mb-1">
                Protected Features Filter
              </div>
              {(Object.keys(PROTECTED_CATEGORY_COLORS) as ProtectedFeatureCategory[]).map((cat) => {
                const style = PROTECTED_CATEGORY_COLORS[cat];
                const count = protectedAreas.filter((p) => p.properties.featureCategory === cat).length;
                return (
                  <label
                    key={cat}
                    className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 py-0.5 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={enabledProtectedCats[cat]}
                        onChange={(e) =>
                          setEnabledProtectedCats((prev) => ({ ...prev, [cat]: e.target.checked }))
                        }
                        className="rounded accent-emerald-700"
                      />
                      <span>{style.shortLabel} ({count})</span>
                    </span>
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: style.fill }}
                    />
                  </label>
                );
              })}
            </div>

            {datasets.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500 mb-1.5">
                  Imported Datasets
                </div>
                {datasets.map((ds) => (
                  <div key={ds.id} className="text-xs text-slate-700 dark:text-slate-300 py-0.5 flex items-center justify-between">
                    <span className="truncate pr-2">{ds.name}</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {ds.visibleOnMap ? 'Active' : 'Hidden'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Risk Classification Legend */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                Buffer Proximity Risk Zones
              </div>
              <div className="space-y-1.5 text-xs">
                {[
                  { label: '0–5 km · High Risk Buffer', color: '#dc2626' },
                  { label: '>5–10 km · Medium Risk Buffer', color: '#d97706' },
                  { label: '>10 km · Low Risk Buffer', color: '#16a34a' },
                ].map((item) => (
                  <div key={item.label} className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                    <span className="w-3.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: item.color }} />
                    <span>{item.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                District & Layer Legend
              </div>
              <div className="space-y-1.5 text-xs">
                {[
                  { label: 'Critical Risk (>= 75)', color: '#dc2626' },
                  { label: 'High Risk (60 – 74.9)', color: '#ea580c' },
                  { label: 'Moderate Risk (40 – 59.9)', color: '#d97706' },
                  { label: 'Low Risk (< 40)', color: '#16a34a' },
                  { label: 'Protected Park / Reserve', color: '#10b981' },
                  { label: 'Basin River Corridor', color: '#0284c7' },
                ].map((item) => (
                  <div key={item.label} className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                    <span className="w-3.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: item.color }} />
                    <span>{item.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </aside>
        )}

        {/* Center Interactive Map Stage */}
        <div
          className={`${
            showLeftPanel && showRightPanel
              ? 'lg:col-span-6'
              : showLeftPanel || showRightPanel
                ? 'lg:col-span-9'
                : 'lg:col-span-12'
          } relative flex flex-col min-h-[380px]`}
        >
          {!onlineMode && (
            <div className="px-3 py-1.5 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>Offline Vector Mode: External map tiles suspended; rendering local Tanzania GeoJSON layers.</span>
            </div>
          )}

          {/* Active Tool HUD */}
          {toolMode === 'measure' && (
            <div className="px-3 py-2 bg-amber-50 dark:bg-slate-800 border-b border-amber-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-3 font-mono tabular-nums">
                <span className="font-sans font-medium text-amber-900 dark:text-amber-300">
                  Click vertices on map:
                </span>
                <span>Points: {measurePoints.length}</span>
                <span>Distance: {measureDistanceKm.toFixed(2)} km</span>
                {measurePoints.length >= 3 && (
                  <span>Area: {measureAreaKm2.toFixed(2)} km² ({Math.round(measureAreaKm2 * 100)} ha)</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setMeasurePoints([])}
                className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}

          {toolMode === 'buffer' && (
            <div className="px-3 py-2 bg-sky-50 dark:bg-slate-800 border-b border-sky-200 dark:border-slate-700 space-y-1.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sky-900 dark:text-sky-300">
                    Click map to place concentric risk buffers:
                  </span>
                  {[15, 20, 25, 50].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setBufferRadiusKm(r)}
                      className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                        bufferRadiusKm === r
                          ? 'bg-sky-700 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      Outer {r} km
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  0–5 km High · &gt;5–10 km Medium · &gt;10 km Low
                </span>
              </div>
              {bufferStats && (
                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  <span className="font-sans font-medium">{bufferStats.district} ({bufferStats.region})</span>
                  {bufferStats.concentric.bands.map((b) => (
                    <span key={b.rangeLabel} style={{ color: b.color }}>
                      {b.rangeLabel} {b.tier}: {b.ringAreaKm2} km²
                    </span>
                  ))}
                  <span>
                    Nearest Park: {bufferStats.concentric.nearestParkName} ({bufferStats.concentric.nearestParkDistanceKm} km · {bufferStats.concentric.nearestParkBufferRisk.tier})
                  </span>
                </div>
              )}
            </div>
          )}

          <div
            className="relative flex-1 w-full min-h-[360px]"
            onPointerMove={(e) => {
              if (!draggingSwipe) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const pct = Math.max(5, Math.min(95, ((e.clientX - rect.left) / rect.width) * 100));
              setSwipePct(pct);
            }}
            onPointerUp={() => setDraggingSwipe(false)}
            onPointerLeave={() => setDraggingSwipe(false)}
          >
            <div ref={mapContainerRef} className="w-full h-full min-h-[360px] z-0" />
            {splitSwipeEnabled && (
              <>
                <div
                  style={{ left: `${swipePct}%` }}
                  className="absolute top-0 bottom-0 z-[450] w-0.5 bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)] pointer-events-none"
                />
                <div
                  role="slider"
                  aria-label="Basemap comparison split slider"
                  aria-valuenow={Math.round(swipePct)}
                  aria-valuemin={5}
                  aria-valuemax={95}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDraggingSwipe(true);
                  }}
                  style={{ left: `${swipePct}%` }}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-[460] w-8 h-8 rounded-full bg-sky-600 border-2 border-white text-white shadow-lg flex items-center justify-center cursor-ew-resize select-none"
                  title="Drag left/right to compare basemaps"
                >
                  <Columns2 className="w-4 h-4" />
                </div>
                <div className="absolute top-2 left-1/2 -translate-x-1/2 z-[440] px-2.5 py-1 rounded-md bg-slate-950/85 text-white text-[10.5px] font-medium pointer-events-none">
                  Left: {readyBasemaps.find((p) => p.id === basemap)?.label ?? basemap} &nbsp;|&nbsp; Right:{' '}
                  {readyBasemaps.find((p) => p.id === rightBasemap)?.label ?? rightBasemap}
                </div>
              </>
            )}
            {showFloatingInsights && (
              <div className="absolute top-3 left-3 z-[420]">
                <SpatialInsightsWidget
                  viewportBounds={viewportBounds}
                  rawDistricts={rawDistricts}
                  computedDistricts={computedDistricts}
                  protectedAreas={protectedAreas}
                  datasets={datasets}
                  showDistricts={showDistricts}
                  showProtected={showProtected}
                  showProtectedBuffers={showProtectedBuffers}
                  enabledProtectedCats={enabledProtectedCats}
                  highlightMode={insightsHighlightMode}
                  onHighlightModeChange={setInsightsHighlightMode}
                  deforestationThreshold={deforestationThreshold}
                  onDeforestationThresholdChange={setDeforestationThreshold}
                  authorName={branding.authorName || 'TerraNova GIS Analyst'}
                  onFocusLocation={(lat, lon, zoom = 9, districtId) => {
                    mapRef.current?.setView([lat, lon], zoom);
                    if (districtId) setSelectedDistrictId(districtId);
                  }}
                  compact
                />
              </div>
            )}
            {/* Touch-Friendly Floating Zoom & Screen Controls (All Devices) */}
            <div className="absolute top-3 right-3 z-[400] flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                title="Zoom In"
                className="w-9 h-9 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-slate-300 dark:border-slate-700 shadow-md flex items-center justify-center text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <div className="px-1.5 py-0.5 rounded bg-slate-900/85 text-white text-[10px] font-mono text-center shadow-sm">
                Z{mapZoom}
              </div>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                title="Zoom Out"
                className="w-9 h-9 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-slate-300 dark:border-slate-700 shadow-md flex items-center justify-center text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsFullscreen((v) => !v)}
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Map'}
                className="w-9 h-9 rounded-lg bg-emerald-800/95 text-white border border-emerald-700 shadow-md flex items-center justify-center hover:bg-emerald-700 cursor-pointer"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Live Coordinate & UTM Status Strip */}
          <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Crosshair className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>
                WGS84: {cursorCoord.lat.toFixed(5)}, {cursorCoord.lon.toFixed(5)}
              </span>
              <span className="text-slate-400">|</span>
              <span className="hidden sm:inline">
                {formatDms(cursorCoord.lat, true)} {formatDms(cursorCoord.lon, false)}
              </span>
            </div>
            <div>
              {cursorUtm.epsg} (Zone {cursorUtm.zone}
              {cursorUtm.hemisphere}): E {cursorUtm.easting.toLocaleString()} m · N{' '}
              {cursorUtm.northing.toLocaleString()} m
            </div>
          </div>
        </div>

        {/* Right Feature Inspector Drawer */}
        {showRightPanel && (
        <aside className="lg:col-span-3 border-l border-slate-200 dark:border-slate-800 p-4 overflow-y-auto bg-white dark:bg-slate-900 space-y-4">
          <SpatialInsightsWidget
            viewportBounds={viewportBounds}
            rawDistricts={rawDistricts}
            computedDistricts={computedDistricts}
            protectedAreas={protectedAreas}
            datasets={datasets}
            showDistricts={showDistricts}
            showProtected={showProtected}
            showProtectedBuffers={showProtectedBuffers}
            enabledProtectedCats={enabledProtectedCats}
            highlightMode={insightsHighlightMode}
            onHighlightModeChange={setInsightsHighlightMode}
            deforestationThreshold={deforestationThreshold}
            onDeforestationThresholdChange={setDeforestationThreshold}
            authorName={branding.authorName || 'TerraNova GIS Analyst'}
            onFocusLocation={(lat, lon, zoom = 9, districtId) => {
              mapRef.current?.setView([lat, lon], zoom);
              if (districtId) setSelectedDistrictId(districtId);
            }}
          />

          <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-500 dark:text-slate-400">Spatial Feature Inspector</div>
            {selectedDistrict ? (
              <>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                  {selectedDistrict.district}
                </h3>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedDistrict.region} Region · {selectedDistrict.zone}
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500 mt-1">Click a district polygon to inspect.</div>
            )}
          </div>

          {selectedDistrict && (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Composite Risk</div>
                  <div className="text-lg font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                    {selectedDistrict.compositeScore.toFixed(1)}
                  </div>
                  <div
                    className="text-[11px] font-medium mt-0.5"
                    style={{ color: getRiskColor(selectedDistrict.riskLevel) }}
                  >
                    {selectedDistrict.riskLevel} Priority
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Computed Area</div>
                  <div className="text-lg font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                    {selectedDistrict.areaKm2.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    km² · Perim {selectedDistrict.perimeterKm} km
                  </div>
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Environmental Indicators
                </div>
                {(Object.keys(INDICATOR_META) as Array<keyof RiskWeights>).map((k) => {
                  const val = selectedDistrict.indicators[k];
                  return (
                    <div key={k}>
                      <div className="flex justify-between text-slate-600 dark:text-slate-400 mb-0.5">
                        <span>{INDICATOR_META[k].shortLabel}</span>
                        <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                          {val.toFixed(1)}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-xs overflow-hidden">
                        <div
                          className="h-full bg-emerald-700 dark:bg-emerald-500"
                          style={{ width: `${Math.min(100, val)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                <div className="flex justify-between">
                  <span>NDVI / Forest Cover:</span>
                  <span>
                    {selectedDistrict.indicators.ndviMean.toFixed(2)} /{' '}
                    {selectedDistrict.indicators.forestCoverPct.toFixed(1)}%
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Rainfall / Temp:</span>
                  <span>
                    {selectedDistrict.indicators.meanAnnualRainMm} mm /{' '}
                    {selectedDistrict.indicators.meanTempC}°C
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>UTM Projection:</span>
                  <span>{selectedDistrict.utmZone}</span>
                </div>
                <div className="flex justify-between">
                  <span>Uncertainty Margin:</span>
                  <span>±{selectedDistrict.indicators.uncertaintyPct}%</span>
                </div>
              </div>

              {selectedDistrict.liveClimate && (
                <div className="p-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs space-y-1">
                  <div className="font-semibold text-sky-900 dark:text-sky-300">
                    Live Telemetry ({selectedDistrict.liveClimate.source})
                  </div>
                  <div className="font-mono text-[11px] text-sky-800 dark:text-sky-200 tabular-nums">
                    Temp: {selectedDistrict.liveClimate.temperatureC}°C · Precip:{' '}
                    {selectedDistrict.liveClimate.precipitationMm} mm · Soil:{' '}
                    {selectedDistrict.liveClimate.soilMoisture} m³/m³
                  </div>
                  <div className="text-[10px] text-sky-700 dark:text-sky-400">
                    Synced: {new Date(selectedDistrict.liveClimate.fetchedAt).toLocaleString()}
                  </div>
                </div>
              )}
            </>
          )}
        </aside>
        )}
      </div>
    </div>
  );
};
