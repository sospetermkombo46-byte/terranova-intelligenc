import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  Filter,
  FolderOpen,
  Globe,
  Grid3X3,
  Layers,
  Link2,
  Map as MapIcon,
  Palette,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AdminRankLevel,
  ClimateObservation,
  CustomInterestLayer,
  DistrictFeature,
  MapAnalysisCategoryMode,
  MapGenerationConfig,
  MapZoomMode,
  ProtectedAreaFeature,
  ProtectedFeatureCategory,
  RegionColorPaletteId,
  RiskThresholds,
  RiskWeights,
} from '../types/grmas.ts';
import {
  ALL_PROTECTED_CATEGORIES,
  getRegionCartographicColor,
  PROTECTED_CATEGORY_COLORS,
  REGION_COLOR_PALETTES,
} from '../gis/mapGenerator.ts';
import {
  parseCsvText,
  parseGeoJsonText,
  parseGpxText,
  parseKmlText,
  parseKmzFile,
  parseMultipleLocalLayerFiles,
  parseShapefileZip,
  type ImportPreviewResult,
} from '../gis/importers.ts';
import { LayerValidationGate } from './LayerValidationGate.tsx';

interface MapLayoutConfigPanelProps {
  config: MapGenerationConfig;
  onChange: (next: MapGenerationConfig) => void;
  showCategoryMode?: boolean;
  districts?: DistrictFeature[];
  protectedAreas?: ProtectedAreaFeature[];
  weights?: RiskWeights;
  thresholds?: RiskThresholds;
  climateCache?: Record<string, ClimateObservation>;
  title?: string;
}

const CUSTOM_LAYER_PALETTE = ['#7c3aed', '#0891b2', '#be185d', '#b45309', '#1d4ed8', '#047857'];

const OPEN_SOURCE_LINK_PRESETS: Array<{ label: string; url: string; hint: string }> = [
  {
    label: 'RCMRD Tanzania Forest Reserves (GeoJSON)',
    url: 'https://services6.arcgis.com/uWtJiVzcDFVYYCmx/arcgis/rest/services/Tanzania_Forest_Reserves/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultRecordCount=120',
    hint: 'Official RCMRD Open Data FeatureServer',
  },
  {
    label: 'RCMRD Tanzania Game Reserves (GeoJSON)',
    url: 'https://services6.arcgis.com/uWtJiVzcDFVYYCmx/arcgis/rest/services/Tanzania_Game_Reserves/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=geojson',
    hint: 'Official RCMRD GMES & Africa Geoportal',
  },
];

export const MapLayoutConfigPanel: React.FC<MapLayoutConfigPanelProps> = ({
  config,
  onChange,
  showCategoryMode = true,
  districts = [],
  protectedAreas = [],
  weights,
  thresholds,
  climateCache,
  title = 'Map Layout, Administrative Level & Dynamic Layers of Interest',
}) => {
  const [showLayerPrompt, setShowLayerPrompt] = useState(false);
  const [showAdminFilter, setShowAdminFilter] = useState(false);
  const [adminSearch, setAdminSearch] = useState('');
  const [stagedCustomLayer, setStagedCustomLayer] = useState<{
    name: string;
    preview: ImportPreviewResult;
    color: string;
  } | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [uploadInfo, setUploadInfo] = useState<string | null>(null);
  const [linkFetchFailed, setLinkFetchFailed] = useState(false);
  const [pendingShpSidecars, setPendingShpSidecars] = useState<File[]>([]);
  const [uploadingLocal, setUploadingLocal] = useState(false);
  const [isDraggingLocal, setIsDraggingLocal] = useState(false);
  const [sharedLinkUrl, setSharedLinkUrl] = useState('');
  const [sharedLinkName, setSharedLinkName] = useState('');
  const [fetchingLink, setFetchingLink] = useState(false);
  const multiFileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const update = (patch: Partial<MapGenerationConfig>) => {
    onChange({ ...config, ...patch });
  };

  const toggleProtectedCategory = (cat: ProtectedFeatureCategory) => {
    const exists = config.includedProtectedCategories.includes(cat);
    const next = exists
      ? config.includedProtectedCategories.filter((c) => c !== cat)
      : [...config.includedProtectedCategories, cat];
    update({ includedProtectedCategories: next });
  };

  const customLayers = config.customInterestLayers ?? [];
  const selectedRegions = config.selectedRegions ?? [];
  const selectedDistrictIds = config.selectedDistrictIds ?? [];
  const paletteId: RegionColorPaletteId = config.regionPalette ?? 'cartographic-atlas';
  const showCenterNames = config.showCenterNames !== false;
  const colorByRegion = Boolean(config.colorByRegion);

  // Unique sorted Regions + grouped districts
  const uniqueRegions = useMemo(() => {
    const set = new Set<string>();
    districts.forEach((d) => {
      if (d.properties.region) set.add(d.properties.region);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [districts]);

  const filteredDistrictOptions = useMemo(() => {
    const q = adminSearch.trim().toLowerCase();
    return districts
      .filter((d) => {
        if (selectedRegions.length > 0 && !selectedRegions.includes(d.properties.region)) {
          return false;
        }
        if (
          q &&
          !d.properties.district.toLowerCase().includes(q) &&
          !d.properties.region.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.properties.district.localeCompare(b.properties.district));
  }, [districts, selectedRegions, adminSearch]);

  const toggleRegionSelection = (regionName: string) => {
    const exists = selectedRegions.includes(regionName);
    const nextRegions = exists
      ? selectedRegions.filter((r) => r !== regionName)
      : [...selectedRegions, regionName];
    update({
      selectedRegions: nextRegions,
      onlySelectedAdmin: nextRegions.length > 0 || selectedDistrictIds.length > 0 ? true : config.onlySelectedAdmin,
    });
  };

  const toggleDistrictSelection = (districtId: string) => {
    const exists = selectedDistrictIds.includes(districtId);
    const nextDistricts = exists
      ? selectedDistrictIds.filter((id) => id !== districtId)
      : [...selectedDistrictIds, districtId];
    update({
      selectedDistrictIds: nextDistricts,
      onlySelectedAdmin: nextDistricts.length > 0 || selectedRegions.length > 0 ? true : config.onlySelectedAdmin,
    });
  };

  const clearAdminSelection = () => {
    update({
      onlySelectedAdmin: false,
      selectedRegions: [],
      selectedDistrictIds: [],
    });
  };

  const handleUploadLocalLayerFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setUploadErr(null);
    setUploadInfo(null);
    setUploadingLocal(true);
    try {
      const batch = await parseMultipleLocalLayerFiles(
        files,
        pendingShpSidecars,
        districts,
        protectedAreas,
        weights,
        thresholds,
        climateCache
      );

      setPendingShpSidecars(batch.pendingSidecars);

      if (batch.layers.length === 0) {
        if (batch.notices.length > 0) {
          setUploadInfo(batch.notices.join(' '));
        } else {
          setUploadInfo('No spatial features found in the selected files. Select a .shp file (with its .dbf/.prj/.shx files), .zip, .geojson, .kml, or .csv.');
        }
        return;
      }

      const now = Date.now();
      const primaryIdx = batch.recommendedPrimaryIndex >= 0 ? batch.recommendedPrimaryIndex : 0;

      const addedLayers: CustomInterestLayer[] = batch.layers.map((item, idx) => {
        const isPrimary = idx === primaryIdx;
        return {
          id: `local-layer-${now}-${idx}`,
          name: item.name,
          color: CUSTOM_LAYER_PALETTE[(customLayers.length + idx) % CUSTOM_LAYER_PALETTE.length],
          // Automatically pick & display the best layer (SHP + supporting files first) immediately
          enabled: isPrimary,
          features: item.preview.validFeatures,
          sourceFormat: item.sourceFormat,
          supportingFiles: item.supportingFiles,
          isAutoPrimary: isPrimary,
          sourceType: 'local',
        };
      });

      const primaryLayer = addedLayers[primaryIdx];
      const mergedLayers: CustomInterestLayer[] = [
        ...customLayers.map((l) => ({ ...l, isAutoPrimary: false })),
        ...addedLayers,
      ];

      update({
        customInterestLayers: mergedLayers,
        showCenterNames: true,
      });
      setLinkFetchFailed(false);

      const extraCount = addedLayers.length - 1;
      const sidecarNote =
        batch.pendingSidecars.length > 0
          ? ` (${batch.pendingSidecars.length} extra supporting file(s) staged for matching .shp)`
          : '';
      const noticeSuffix = batch.notices.length > 0 ? ` · ${batch.notices[0]}` : '';
      setUploadInfo(
        `Auto-selected & displayed "${primaryLayer.name}" (${primaryLayer.sourceFormat} · ${primaryLayer.features.length} features)` +
          (extraCount > 0
            ? ` — ${extraCount} additional local layer(s) loaded and ready to switch or overlay below.`
            : '.') +
          sidecarNote +
          noticeSuffix
      );
    } catch (err) {
      setUploadErr(
        err instanceof Error ? err.message : 'Unable to parse selected local layer files.'
      );
    } finally {
      setUploadingLocal(false);
    }
  };

  const handleFetchSharedLinkLayer = async (overrideUrl?: string, overrideLabel?: string) => {
    const rawUrl = (overrideUrl ?? sharedLinkUrl).trim();
    if (!rawUrl) return;
    setUploadErr(null);
    setUploadInfo(null);
    setLinkFetchFailed(false);
    setFetchingLink(true);
    try {
      const parsedUrl = new URL(rawUrl);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        setUploadErr('Provide a valid http:// or https:// open-source spatial layer link.');
        setLinkFetchFailed(true);
        return;
      }
      const resp = await fetch(rawUrl);
      if (!resp.ok) {
        throw new Error(`Remote source returned HTTP ${resp.status}.`);
      }
      const lower = rawUrl.toLowerCase();
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      const label =
        (overrideLabel ?? sharedLinkName).trim() ||
        decodeURIComponent(parsedUrl.pathname.split('/').filter(Boolean).pop() || 'Shared Link Layer');

      let res: ImportPreviewResult;
      if (lower.endsWith('.zip') || contentType.includes('zip')) {
        const buf = await resp.arrayBuffer();
        res = await parseShapefileZip(buf, `${label}.zip`, districts, protectedAreas, weights, thresholds, climateCache);
      } else if (lower.endsWith('.kmz')) {
        const buf = await resp.arrayBuffer();
        res = await parseKmzFile(buf, `${label}.kmz`, districts, false, protectedAreas, weights, thresholds, climateCache);
      } else {
        const text = await resp.text();
        const trimmed = text.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[') || lower.includes('geojson') || lower.includes('f=geojson')) {
          res = parseGeoJsonText(text, `${label}.geojson`, districts, false, protectedAreas, weights, thresholds, climateCache);
        } else if (trimmed.startsWith('<') && (trimmed.includes('<kml') || lower.endsWith('.kml'))) {
          res = parseKmlText(text, `${label}.kml`, districts, false, protectedAreas, weights, thresholds, climateCache);
        } else if (trimmed.startsWith('<') && (trimmed.includes('<gpx') || lower.endsWith('.gpx'))) {
          res = parseGpxText(text, `${label}.gpx`, districts, false, protectedAreas, weights, thresholds, climateCache);
        } else {
          res = parseCsvText(text, `${label}.csv`, districts, false, protectedAreas, weights, thresholds, climateCache);
        }
      }

      if (res.validFeatures.length === 0) {
        setUploadErr('The shared link loaded, but no valid WGS84 spatial geometries or coordinates were detected.');
        setLinkFetchFailed(true);
        return;
      }

      const color = CUSTOM_LAYER_PALETTE[customLayers.length % CUSTOM_LAYER_PALETTE.length];
      setStagedCustomLayer({
        name: (overrideLabel ?? sharedLinkName).trim() || res.suggestedName || label,
        preview: res,
        color,
      });
      if (!overrideUrl) {
        setSharedLinkUrl('');
        setSharedLinkName('');
      }
    } catch (err) {
      setLinkFetchFailed(true);
      setUploadErr(
        err instanceof Error
          ? `Could not fetch shared link directly (${err.message}). Use Local Storage Upload below to add multiple .shp + supporting files (.dbf, .prj, .shx, .cpg) and auto-display immediately.`
          : 'Unable to fetch shared link. Use Local Storage Upload below to add multiple .shp + supporting files.'
      );
    } finally {
      setFetchingLink(false);
    }
  };

  const handleProceedAddCustomLayer = () => {
    if (!stagedCustomLayer) return;
    const newLayer: CustomInterestLayer = {
      id: `custom-layer-${Date.now()}`,
      name: stagedCustomLayer.name,
      color: stagedCustomLayer.color,
      enabled: true,
      features: stagedCustomLayer.preview.validFeatures,
      sourceFormat: stagedCustomLayer.preview.format,
      sourceType: 'link',
    };
    update({ customInterestLayers: [...customLayers, newLayer] });
    setStagedCustomLayer(null);
  };

  const toggleCustomLayer = (id: string) => {
    update({
      customInterestLayers: customLayers.map((l) =>
        l.id === id ? { ...l, enabled: !l.enabled } : l
      ),
    });
  };

  const focusSingleCustomLayer = (id: string) => {
    update({
      customInterestLayers: customLayers.map((l) => ({
        ...l,
        enabled: l.id === id,
        isAutoPrimary: l.id === id,
      })),
    });
  };

  const autoPickBestShpLayer = () => {
    if (customLayers.length === 0) return;
    const scored = [...customLayers].sort((a, b) => {
      const aShp = (a.sourceFormat || '').toLowerCase().includes('shp') || (a.sourceFormat || '').toLowerCase().includes('shapefile') ? 1000 : 0;
      const bShp = (b.sourceFormat || '').toLowerCase().includes('shp') || (b.sourceFormat || '').toLowerCase().includes('shapefile') ? 1000 : 0;
      const aSupp = (a.supportingFiles?.length ?? 0) * 50;
      const bSupp = (b.supportingFiles?.length ?? 0) * 50;
      return bShp + bSupp + b.features.length * 0.1 - (aShp + aSupp + a.features.length * 0.1);
    });
    const best = scored[0];
    if (best) {
      focusSingleCustomLayer(best.id);
      setUploadInfo(`Auto-picked best SHP layer: "${best.name}" (${best.sourceFormat || 'Vector'} · ${best.features.length} features).`);
    }
  };

  const showAllCustomLayers = () => {
    update({
      customInterestLayers: customLayers.map((l) => ({ ...l, enabled: true })),
    });
  };

  const removeCustomLayer = (id: string) => {
    update({
      customInterestLayers: customLayers.filter((l) => l.id !== id),
    });
  };

  const activeLayerCount =
    config.includedProtectedCategories.length +
    (config.showRivers ? 1 : 0) +
    customLayers.filter((l) => l.enabled).length;

  const selectedAdminTotal = selectedRegions.length + selectedDistrictIds.length;

  return (
    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
          <MapIcon className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
          <span>{title}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {districts.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAdminFilter((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                showAdminFilter || config.onlySelectedAdmin
                  ? 'bg-sky-800 text-white border-sky-800'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>
                {config.onlySelectedAdmin && selectedAdminTotal > 0
                  ? `Selected Only (${selectedRegions.length} Reg · ${selectedDistrictIds.length} Dist)`
                  : 'Filter Regions & Districts'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowLayerPrompt((v) => !v)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              showLayerPrompt
                ? 'bg-emerald-800 text-white border-emerald-800'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              Layers &amp; Shared Links ({activeLayerCount} Active)
            </span>
          </button>
        </div>
      </div>

      {/* Primary Layout Controls */}
      <div className={`grid grid-cols-1 ${showCategoryMode ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'} gap-3 text-xs`}>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
            Administrative Level (Centered Names)
          </label>
          <select
            value={config.adminLevel}
            onChange={(e) => update({ adminLevel: e.target.value as AdminRankLevel })}
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          >
            <option value="Regional+District">Regional + District (Both Centered)</option>
            <option value="District">District Level (Centered District Names)</option>
            <option value="Regional">Regional Level (Centered Region Names)</option>
            <option value="Ward">Ward Level (Centered Ward Names)</option>
            <option value="National">National Level (United Republic of Tanzania)</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
            Map Zoom &amp; Framing (PPT Ready)
          </label>
          <select
            value={config.zoomMode}
            onChange={(e) => update({ zoomMode: e.target.value as MapZoomMode })}
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          >
            <option value="highest">Highest-Detail Zoom + Tanzania Inset</option>
            <option value="national">Full Tanzania Extent + Detail Inset</option>
          </select>
        </div>

        {showCategoryMode && (
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Risk Map Analysis Mode
            </label>
            <select
              value={config.mapCategoryMode}
              onChange={(e) => update({ mapCategoryMode: e.target.value as MapAnalysisCategoryMode })}
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            >
              <option value="combined">Combined Features (All Selected Layers)</option>
              {ALL_PROTECTED_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  Isolated Layer: {cat} Only
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
            Coordinate Grid Layout
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => update({ showGrid: true })}
              className={`py-1.5 px-2 rounded-md border text-xs font-medium flex items-center justify-center gap-1 cursor-pointer ${
                config.showGrid
                  ? 'bg-emerald-800 text-white border-emerald-800'
                  : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
              }`}
            >
              <Grid3X3 className="w-3 h-3" />
              <span>Grid ON</span>
            </button>
            <button
              type="button"
              onClick={() => update({ showGrid: false })}
              className={`py-1.5 px-2 rounded-md border text-xs font-medium cursor-pointer ${
                !config.showGrid
                  ? 'bg-emerald-800 text-white border-emerald-800'
                  : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
              }`}
            >
              No Grid
            </button>
          </div>
        </div>
      </div>

      {/* Cartographic Styling Strip: Distinct Region Colors, Palette & Centered Labels */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs items-center">
        <label className="md:col-span-4 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
          <span className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
            <Palette className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>Distinct Region Colors</span>
          </span>
          <input
            type="checkbox"
            checked={colorByRegion}
            onChange={(e) => update({ colorByRegion: e.target.checked })}
            className="rounded accent-emerald-700"
          />
        </label>

        <div className="md:col-span-4 flex items-center gap-2">
          <select
            value={paletteId}
            disabled={!colorByRegion}
            onChange={(e) => update({ regionPalette: e.target.value as RegionColorPaletteId })}
            className="flex-1 px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-50"
            title="Professional Region color palette"
          >
            {(Object.keys(REGION_COLOR_PALETTES) as RegionColorPaletteId[]).map((key) => (
              <option key={key} value={key}>
                {REGION_COLOR_PALETTES[key].label}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-0.5 shrink-0" title="Palette preview">
            {REGION_COLOR_PALETTES[paletteId].colors.slice(0, 5).map((hex, i) => (
              <span
                key={i}
                className="w-3 h-3 rounded-xs border border-slate-400/50"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        </div>

        <label className="md:col-span-4 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
          <span className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
            <Tag className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
            <span>Names Centered on Polygons</span>
          </span>
          <input
            type="checkbox"
            checked={showCenterNames}
            onChange={(e) => update({ showCenterNames: e.target.checked })}
            className="rounded accent-sky-700"
          />
        </label>
      </div>

      {/* Expandable Selected Regions & Districts Only Picker */}
      {showAdminFilter && districts.length > 0 && (
        <div className="p-3.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/40 dark:bg-slate-950/70 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <CheckSquare className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
                <span>Selected Regions &amp; Districts Only (QGIS Subset Filter)</span>
              </div>
              <div className="text-[11px] text-slate-500">
                When enabled, only the chosen Regions &amp; Districts render on the map with centered names and distinct professional Region colors.
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-700 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={Boolean(config.onlySelectedAdmin)}
                  onChange={(e) => update({ onlySelectedAdmin: e.target.checked })}
                  className="rounded accent-sky-700"
                />
                <span>Show Selected Only</span>
              </label>
              <button
                type="button"
                onClick={clearAdminSelection}
                className="px-2.5 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                Clear Filter (All Tanzania)
              </button>
            </div>
          </div>

          {/* Regions Multi-Select Grid with Professional Cartographic Swatches */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
              Regions ({selectedRegions.length} selected of {uniqueRegions.length})
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-1">
              {uniqueRegions.map((reg) => {
                const active = selectedRegions.includes(reg);
                const regColor = getRegionCartographicColor(reg, paletteId);
                return (
                  <button
                    key={reg}
                    type="button"
                    onClick={() => toggleRegionSelection(reg)}
                    className={`px-2 py-1 rounded-md border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                      active
                        ? 'bg-sky-800 text-white border-sky-800'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-sky-500'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-xs border border-slate-500/40 shrink-0"
                      style={{ backgroundColor: regColor }}
                    />
                    <span>{reg}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Specific Districts Multi-Select */}
          <div className="space-y-1.5 pt-2 border-t border-sky-200/70 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                Specific Districts ({selectedDistrictIds.length} selected · showing {filteredDistrictOptions.length})
              </span>
              <div className="relative w-52">
                <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={adminSearch}
                  onChange={(e) => setAdminSearch(e.target.value)}
                  placeholder="Search district..."
                  className="w-full pl-7 pr-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5 max-h-40 overflow-y-auto pr-1">
              {filteredDistrictOptions.map((d) => {
                const checked = selectedDistrictIds.includes(d.properties.id);
                const regColor = getRegionCartographicColor(d.properties.region, paletteId);
                return (
                  <label
                    key={d.properties.id}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                      checked
                        ? 'bg-white dark:bg-slate-900 border-sky-600 text-slate-900 dark:text-white font-medium'
                        : 'bg-white/70 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleDistrictSelection(d.properties.id)}
                      className="rounded accent-sky-700 shrink-0"
                    />
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: regColor }}
                    />
                    <span className="truncate">{d.properties.district}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Active Layer Summary Chips (Quick Remove) */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
        <span className="text-slate-500 mr-1 flex items-center gap-1">
          <SlidersHorizontal className="w-3 h-3" />
          <span>Included Layers:</span>
        </span>
        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium border border-slate-200 dark:border-slate-700">
          {config.onlySelectedAdmin && selectedAdminTotal > 0
            ? `Selected Only (${selectedRegions.length} Reg, ${selectedDistrictIds.length} Dist)`
            : config.adminLevel === 'Regional+District'
              ? 'Regional + District Boundaries'
              : `${config.adminLevel} Boundaries`}
          {showCenterNames ? ' · Centered' : ''}
        </span>

        {colorByRegion && (
          <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800 font-medium">
            Region Colors: {REGION_COLOR_PALETTES[paletteId].label.split(' ')[0]}
          </span>
        )}

        {config.showRivers && (
          <button
            type="button"
            onClick={() => update({ showRivers: false })}
            className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800 flex items-center gap-1 cursor-pointer hover:bg-sky-100"
            title="Click to remove River Basins"
          >
            <span>River Basins</span>
            <span className="text-sky-600 font-bold">×</span>
          </button>
        )}

        {config.includedProtectedCategories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => toggleProtectedCategory(cat)}
            className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 flex items-center gap-1 cursor-pointer hover:bg-emerald-100"
            title={`Click to remove ${cat}`}
          >
            <span>{cat}s</span>
            <span className="text-emerald-700 font-bold">×</span>
          </button>
        ))}

        {customLayers
          .filter((l) => l.enabled)
          .map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => toggleCustomLayer(l.id)}
              className="px-2 py-0.5 rounded bg-violet-50 dark:bg-violet-950/50 text-violet-800 dark:text-violet-300 border border-violet-200 dark:border-violet-800 flex items-center gap-1 cursor-pointer hover:bg-violet-100"
              title={`Click to hide ${l.name}`}
            >
              <span>{l.name}</span>
              <span className="font-bold">×</span>
            </button>
          ))}

        {activeLayerCount === 0 && (
          <span className="text-slate-400 italic">
            Only administrative boundaries active — click &ldquo;Layers &amp; Shared Links&rdquo; to add official reserves or external layers.
          </span>
        )}
      </div>

      {/* Expandable Natural Layers of Interest + Open-Source Shared Links Manager */}
      {showLayerPrompt && (
        <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-slate-50/90 dark:bg-slate-950/70 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-slate-900 dark:text-white">
                Official Tanzania SHP Reference Layers &amp; Open-Source Overlays
              </div>
              <div className="text-[11px] text-slate-500">
                Toggle synced HDX Districts &amp; RCMRD Forest/Game Reserves, upload local layers, or fetch from any shared GeoJSON/KML/CSV URL.
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  update({
                    includedProtectedCategories: [...ALL_PROTECTED_CATEGORIES],
                    showRivers: true,
                  })
                }
                className="px-2.5 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                Select All Reference
              </button>
              <button
                type="button"
                onClick={() =>
                  update({
                    includedProtectedCategories: [],
                    showRivers: false,
                  })
                }
                className="px-2.5 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                Admin Boundaries Only
              </button>
            </div>
          </div>

          {/* Built-in + Synced Official Reference Features */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {ALL_PROTECTED_CATEGORIES.map((cat) => {
              const checked = config.includedProtectedCategories.includes(cat);
              const swatch = PROTECTED_CATEGORY_COLORS[cat];
              const count = protectedAreas.filter((p) => p.properties.featureCategory === cat).length;
              return (
                <label
                  key={cat}
                  className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${
                    checked
                      ? 'bg-white dark:bg-slate-900 border-emerald-400 dark:border-emerald-700'
                      : 'bg-slate-100/60 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800 opacity-75'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleProtectedCategory(cat)}
                    className="rounded accent-emerald-700"
                  />
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: swatch.fill, border: `1px solid ${swatch.stroke}` }}
                  />
                  <span className="truncate text-slate-800 dark:text-slate-200 font-medium flex-1">
                    {cat}s
                  </span>
                  {count > 0 && (
                    <span className="font-mono text-[10px] text-slate-400">{count}</span>
                  )}
                </label>
              );
            })}

            <label
              className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${
                config.showRivers
                  ? 'bg-white dark:bg-slate-900 border-sky-400 dark:border-sky-700'
                  : 'bg-slate-100/60 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800 opacity-75'
              }`}
            >
              <input
                type="checkbox"
                checked={Boolean(config.showRivers)}
                onChange={(e) => update({ showRivers: e.target.checked })}
                className="rounded accent-sky-700"
              />
              <span className="w-2.5 h-2.5 rounded-sm shrink-0 bg-sky-500" />
              <span className="truncate text-slate-800 dark:text-slate-200 font-medium">
                River Basins
              </span>
            </label>
          </div>

          {/* Fetch Layer from Shared Link / Open-Source URL */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
              <span>Load Layer from Shared Link / Open-Source Portal (GeoJSON, KML, GPX, SHP ZIP, CSV)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={sharedLinkName}
                onChange={(e) => setSharedLinkName(e.target.value)}
                placeholder="Layer Name (optional)"
                className="sm:col-span-3 px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="url"
                value={sharedLinkUrl}
                onChange={(e) => setSharedLinkUrl(e.target.value)}
                placeholder="https://... (ArcGIS FeatureServer GeoJSON, GitHub raw, HDX, KML/CSV link)"
                className="sm:col-span-6 px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="button"
                disabled={fetchingLink || !sharedLinkUrl.trim()}
                onClick={() => void handleFetchSharedLinkLayer()}
                className="sm:col-span-3 px-3 py-1.5 text-xs font-semibold rounded-md bg-sky-700 hover:bg-sky-800 text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>{fetchingLink ? 'Fetching...' : 'Fetch Link Layer'}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-slate-500">Quick Open-Source Feeds:</span>
              {OPEN_SOURCE_LINK_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={fetchingLink}
                  onClick={() => void handleFetchSharedLinkLayer(preset.url, preset.label)}
                  title={preset.hint}
                  className="px-2 py-0.5 text-[10px] font-medium rounded border border-sky-300 dark:border-sky-800 bg-white dark:bg-slate-900 text-sky-800 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40 cursor-pointer disabled:opacity-50"
                >
                  + {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Multi-File Local Storage Upload (SHP + Corresponding Supporting Files) */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-emerald-700" />
                <span>Local Storage Layers (.SHP + Supporting Files) &amp; Shared Links ({customLayers.length})</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={uploadingLocal}
                  onClick={() => multiFileInputRef.current?.click()}
                  className="px-3 py-1.5 text-[11px] font-semibold rounded-md bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-3 h-3" />
                  <span>
                    {uploadingLocal
                      ? 'Loading Layers...'
                      : 'Add Multiple Local Files (.shp + .dbf/.prj/.shx)'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={uploadingLocal}
                  onClick={() => folderInputRef.current?.click()}
                  className="px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-emerald-400 dark:border-emerald-700 bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-slate-800 text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  title="Pick an entire folder containing .shp, .dbf, .prj, .shx, .cpg, .zip, or GeoJSON layers"
                >
                  <FolderOpen className="w-3 h-3" />
                  <span>Select SHP Folder</span>
                </button>
              </div>

              {/* Hidden Multi-File Input (accepts .shp + ALL supporting sidecar files + every vector format) */}
              <input
                ref={multiFileInputRef}
                type="file"
                multiple
                accept=".shp,.dbf,.shx,.prj,.cpg,.sbn,.sbx,.qpj,.xml,.fix,.zip,.geojson,.json,.kml,.kmz,.gpx,.csv,.tsv,.txt,.xlsx,.xls,.wkt"
                onChange={(e) => {
                  void handleUploadLocalLayerFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />

              {/* Hidden Folder Input for one-click Shapefile directory selection */}
              <input
                ref={folderInputRef}
                type="file"
                multiple
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                onChange={(e) => {
                  void handleUploadLocalLayerFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </div>

            {/* Drag-and-drop multi-file Shapefile + Supporting Layers dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingLocal(true);
              }}
              onDragLeave={() => setIsDraggingLocal(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingLocal(false);
                void handleUploadLocalLayerFiles(e.dataTransfer.files);
              }}
              onClick={() => multiFileInputRef.current?.click()}
              className={`p-3 rounded-lg border border-dashed text-center cursor-pointer transition-colors ${
                isDraggingLocal
                  ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                  : 'border-slate-300 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 hover:border-emerald-500'
              }`}
            >
              <div className="text-[11px] font-medium text-slate-800 dark:text-slate-200">
                Drop multiple local files here or click to select:{' '}
                <span className="font-mono text-emerald-800 dark:text-emerald-400">
                  .shp + .dbf + .shx + .prj + .cpg + .sbn + .sbx
                </span>
                , <span className="font-mono">.zip</span>, <span className="font-mono">.geojson</span>,{' '}
                <span className="font-mono">.kml/.kmz</span>, <span className="font-mono">.gpx</span>,{' '}
                <span className="font-mono">.xlsx</span>, <span className="font-mono">.csv</span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                Automatically pairs each .shp with its matching supporting files, prioritizes SHP layers, and picks &amp; displays the best layer on the map immediately.
              </div>
            </div>

            {pendingShpSidecars.length > 0 && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-[11px] flex flex-wrap items-center justify-between gap-2">
                <span>
                  Staged supporting sidecar files ({pendingShpSidecars.map((f) => f.name).slice(0, 4).join(', ')}
                  {pendingShpSidecars.length > 4 ? '…' : ''}) — select the matching <strong>.shp</strong> file to pair and display automatically.
                </span>
                <button
                  type="button"
                  onClick={() => multiFileInputRef.current?.click()}
                  className="px-2 py-1 rounded bg-amber-700 hover:bg-amber-800 text-white text-[10px] font-semibold cursor-pointer"
                >
                  Add Matching .shp
                </button>
              </div>
            )}

            {uploadInfo && (
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-[11px] flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>{uploadInfo}</span>
              </div>
            )}

            {uploadErr && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-200 text-[11px] space-y-2">
                <div>{uploadErr}</div>
                {linkFetchFailed && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => multiFileInputRef.current?.click()}
                      className="px-2.5 py-1 rounded-md bg-emerald-800 hover:bg-emerald-900 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Upload Multiple Local .shp + Supporting Files Instead</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      className="px-2.5 py-1 rounded-md border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="w-3 h-3" />
                      <span>Pick Local SHP Folder</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {stagedCustomLayer && (
              <LayerValidationGate
                layerName={stagedCustomLayer.name}
                preview={stagedCustomLayer.preview}
                proceedLabel="Proceed & Add Layer to Map"
                onProceed={handleProceedAddCustomLayer}
                onDiscard={() => setStagedCustomLayer(null)}
              />
            )}

            {customLayers.length > 0 && (
              <div className="space-y-2">
                {customLayers.length > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <span>
                      {customLayers.filter((l) => l.enabled).length} of {customLayers.length} local/link layers currently displayed on map
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={autoPickBestShpLayer}
                        className="px-2 py-0.5 rounded border border-emerald-400 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300 font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Auto-Pick Best SHP</span>
                      </button>
                      <button
                        type="button"
                        onClick={showAllCustomLayers}
                        className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 font-medium cursor-pointer"
                      >
                        Display All ({customLayers.length})
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  {customLayers.map((layer) => (
                    <div
                      key={layer.id}
                      className={`flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg border transition-colors ${
                        layer.enabled
                          ? 'bg-white dark:bg-slate-900 border-emerald-400 dark:border-emerald-700'
                          : 'bg-slate-100/70 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <label className="flex items-center gap-2 cursor-pointer min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={layer.enabled}
                          onChange={() => toggleCustomLayer(layer.id)}
                          className="rounded accent-emerald-700"
                        />
                        <span
                          className="w-3 h-3 rounded-sm shrink-0"
                          style={{ backgroundColor: layer.color }}
                        />
                        <span className="font-medium text-slate-900 dark:text-white truncate">
                          {layer.name}
                        </span>
                        {layer.isAutoPrimary && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-800 text-white text-[9px] font-semibold uppercase tracking-wider shrink-0">
                            Auto-Picked
                          </span>
                        )}
                        {layer.sourceFormat && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[10px] shrink-0">
                            {layer.sourceFormat}
                          </span>
                        )}
                        <span className="font-mono text-[11px] text-slate-500 shrink-0">
                          ({layer.features.length} features)
                        </span>
                      </label>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {(!layer.enabled || customLayers.filter((l) => l.enabled).length > 1) && (
                          <button
                            type="button"
                            onClick={() => focusSingleCustomLayer(layer.id)}
                            className="px-2 py-0.5 text-[10px] font-medium rounded border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                            title="Display only this layer and zoom map to it"
                          >
                            Display This
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeCustomLayer(layer.id)}
                          className="text-rose-600 hover:text-rose-700 p-1 cursor-pointer"
                          title="Remove layer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
