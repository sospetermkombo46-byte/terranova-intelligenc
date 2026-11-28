import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Briefcase,
  CalendarRange,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  GitCompare,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  Map as MapIcon,
  Minus,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ClimateObservation,
  ComputedDistrictRisk,
  DatasetRecord,
  DistrictFeature,
  ProtectedAreaFeature,
  RiskThresholds,
  RiskWeights,
} from '../types/grmas.ts';
import { parseCsvText } from '../gis/importers.ts';
import {
  ACCEPTED_CHANGE_EXTENSIONS,
  CHANGE_SECTORS,
  COLOR_RAMPS,
  buildDemoLandCoverPolygonPair,
  buildDemoNdviRasterPair,
  buildSectorReclassRules,
  datasetRecordToChangeLayer,
  generateReclassRules,
  getSectorProfile,
  parseAnyChangeLayerFile,
  runChangeDetectionAnalysis,
  type ChangeLayer,
  type ChangeSectorId,
  type ColorRampId,
  type ReclassClassRule,
  type ReclassMethod,
} from '../gis/changeDetectionEngine.ts';
import {
  exportChangeAuditCsv,
  exportChangeMapPng,
  exportChangeStatisticalPdf,
  exportChangeStatisticalXlsx,
  exportReclassifiedGeoJson,
  type ChangeMapLayoutMode,
  type ChangeMapStyleConfig,
  type ChangeMapTheme,
} from '../gis/changeMapExporter.ts';

interface ChangeDetectionViewProps {
  datasets: DatasetRecord[];
  districts: DistrictFeature[];
  computedDistricts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  weights: RiskWeights;
  thresholds: RiskThresholds;
  climateCache: Record<string, ClimateObservation>;
  authorName?: string;
}

const DEMO_SEASON_BEFORE_CSV = `grower_id,grower_name,district,latitude,longitude,area_ha,season
GR-101,Juma K. Mwalimu,Kilombero,-8.2450,36.4890,42,2024
GR-102,Amina S. Ally,Kilombero,-8.1980,36.4410,36,2024
GR-103,Hassan M. Bakari,Urambo,-4.9878,32.6097,58,2024
GR-104,Neema P. Joseph,Urambo,-5.0520,32.6480,45,2024
GR-105,Elias D. Nyerere,Songea,-10.6833,35.6500,60,2024
GR-106,Rehema T. Omari,Lushoto,-4.7840,38.2910,28,2024
GR-107,Peter L. John,Ruaha,-7.7420,35.1980,52,2024
GR-108,Zainabu R. Issa,Rufiji,-7.8910,39.1240,64,2024
GR-109,Baraka G. Mwita,Serengeti,-2.0120,34.6820,48,2024
GR-110,Fatuma K. Said,Mwanza,-2.5164,32.9175,35,2024`;

const DEMO_SEASON_AFTER_CSV = `grower_id,grower_name,district,latitude,longitude,area_ha,season
GR-101,Juma K. Mwalimu,Kilombero,-8.2110,36.4520,42,2026
GR-102,Amina S. Ally,Kilombero,-8.1650,36.4180,36,2026
GR-103,Hassan M. Bakari,Urambo,-4.9410,32.5620,58,2026
GR-104,Neema P. Joseph,Urambo,-5.1140,32.7220,45,2026
GR-105,Elias D. Nyerere,Songea,-10.6833,35.6500,60,2026
GR-106,Rehema T. Omari,Lushoto,-4.7320,38.2610,28,2026
GR-107,Peter L. John,Ruaha,-7.6980,35.1420,52,2026
GR-108,Zainabu R. Issa,Rufiji,-7.9480,39.1850,64,2026
GR-109,Baraka G. Mwita,Serengeti,-1.8840,34.6210,48,2026
GR-110,Fatuma K. Said,Mwanza,-2.5164,32.9175,35,2026`;

function fmtArea(ha: number, unit: 'ha' | 'km2'): string {
  if (unit === 'km2') return `${(ha / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })} km²`;
  return `${ha.toLocaleString(undefined, { maximumFractionDigits: 1 })} ha`;
}

export const ChangeDetectionView: React.FC<ChangeDetectionViewProps> = ({
  datasets,
  districts,
  protectedAreas,
  weights,
  thresholds,
  climateCache,
  authorName = 'TerraNova GIS Analyst',
}) => {
  // Layer selection / upload state
  const [beforeDatasetId, setBeforeDatasetId] = useState<string>(datasets[1]?.id ?? '');
  const [afterDatasetId, setAfterDatasetId] = useState<string>(datasets[0]?.id ?? '');
  const [customBefore, setCustomBefore] = useState<ChangeLayer | null>(null);
  const [customAfter, setCustomAfter] = useState<ChangeLayer | null>(null);
  const [uploadingSide, setUploadingSide] = useState<'before' | 'after' | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [justUploadedNotice, setJustUploadedNotice] = useState<string | null>(null);

  // Sector & Reclassification Studio state
  const [selectedSectorId, setSelectedSectorId] = useState<ChangeSectorId>('forestry');
  const [sectorConfirmed, setSectorConfirmed] = useState<boolean>(true);
  const [selectedField, setSelectedField] = useState<string>('');
  const [reclassMethod, setReclassMethod] = useState<ReclassMethod>('custom');
  const [numClasses, setNumClasses] = useState<number>(5);
  const [colorRamp, setColorRamp] = useState<ColorRampId>('forest-earth');
  const [yearsSpan, setYearsSpan] = useState<number>(2);
  const [higherIsBetter, setHigherIsBetter] = useState<boolean>(true);
  const [rules, setRules] = useState<ReclassClassRule[]>(() =>
    buildSectorReclassRules({ sectorId: 'forestry', beforeLayer: null, afterLayer: null, field: 'ndvi' }).rules
  );

  // Cartographic Map Studio state
  const [layoutMode, setLayoutMode] = useState<ChangeMapLayoutMode>('triptych');
  const [mapTheme, setMapTheme] = useState<ChangeMapTheme>('print-light');
  const [mapTitle, setMapTitle] = useState<string>(getSectorProfile('forestry').defaultMapTitle);
  const [mapSubtitle, setMapSubtitle] = useState<string>(getSectorProfile('forestry').defaultSubtitle);
  const [organization, setOrganization] = useState<string>('TerraNova Intelligence™');
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showProtectedAreas, setShowProtectedAreas] = useState<boolean>(true);
  const [showDistricts, setShowDistricts] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [showScaleAndNorth, setShowScaleAndNorth] = useState<boolean>(true);
  const [swipePct, setSwipePct] = useState<number>(50);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  // Statistical Report Tabs & Filters
  const [statsTab, setStatsTab] = useState<'overview' | 'classes' | 'matrix' | 'audit'>('overview');
  const [areaUnit, setAreaUnit] = useState<'ha' | 'km2'>('ha');
  const [matrixMetric, setMatrixMetric] = useState<'ha' | 'km2' | 'count'>('ha');
  const [auditFilter, setAuditFilter] = useState<'all' | 'loss' | 'gain' | 'stable'>('all');
  const [auditSearch, setAuditSearch] = useState<string>('');

  const activeSector = useMemo(() => getSectorProfile(selectedSectorId), [selectedSectorId]);

  const beforeLayer = useMemo<ChangeLayer | null>(() => {
    if (customBefore) return customBefore;
    const ds = datasets.find((d) => d.id === beforeDatasetId);
    return ds ? datasetRecordToChangeLayer(ds) : null;
  }, [customBefore, datasets, beforeDatasetId]);

  const afterLayer = useMemo<ChangeLayer | null>(() => {
    if (customAfter) return customAfter;
    const ds = datasets.find((d) => d.id === afterDatasetId);
    return ds ? datasetRecordToChangeLayer(ds) : null;
  }, [customAfter, datasets, afterDatasetId]);

  // Available fields/bands across uploaded layers
  const availableFields = useMemo(() => {
    const nums = new Set<string>();
    const cats = new Set<string>();
    [beforeLayer, afterLayer].forEach((layer) => {
      if (!layer) return;
      layer.numericFields.forEach((f) => nums.add(f));
      layer.categoricalFields.forEach((f) => cats.add(f));
    });
    return { numeric: [...nums], categorical: [...cats] };
  }, [beforeLayer, afterLayer]);

  const effectiveField = useMemo(() => {
    if (
      selectedField &&
      (availableFields.numeric.includes(selectedField) || availableFields.categorical.includes(selectedField))
    ) {
      return selectedField;
    }
    return beforeLayer?.defaultField || afterLayer?.defaultField || availableFields.numeric[0] || availableFields.categorical[0] || '_grmasRiskScore';
  }, [selectedField, availableFields, beforeLayer, afterLayer]);

  const isCategoricalField = useMemo(
    () => !availableFields.numeric.includes(effectiveField) && availableFields.categorical.includes(effectiveField),
    [availableFields, effectiveField]
  );

  // Apply sector profile cleanly (re-calibrates class ranges to actual uploaded layer data!)
  const applySectorProfile = (
    sectorId: ChangeSectorId,
    bLayer: ChangeLayer | null = beforeLayer,
    aLayer: ChangeLayer | null = afterLayer,
    field: string = effectiveField
  ) => {
    setSelectedSectorId(sectorId);
    setSectorConfirmed(true);
    const built = buildSectorReclassRules({
      sectorId,
      beforeLayer: bLayer,
      afterLayer: aLayer,
      field,
    });
    setRules(built.rules);
    setHigherIsBetter(built.higherIsBetter);
    setColorRamp(built.sector.defaultRamp);
    setNumClasses(built.rules.length);
    setReclassMethod('custom');
    setMapTitle(built.sector.defaultMapTitle);
    setMapSubtitle(built.sector.defaultSubtitle);
  };

  // Re-generate statistical breaks (Jenks, Equal Interval, Quantile, StdDev, Categorical)
  const handleRunAutoBreaks = (
    method: ReclassMethod = reclassMethod,
    clsCount: number = numClasses,
    ramp: ColorRampId = colorRamp,
    hib: boolean = higherIsBetter,
    bLayer: ChangeLayer | null = beforeLayer,
    aLayer: ChangeLayer | null = afterLayer,
    field: string = effectiveField
  ) => {
    setReclassMethod(method);
    setNumClasses(clsCount);
    setColorRamp(ramp);
    const generated = generateReclassRules({
      beforeLayer: bLayer,
      afterLayer: aLayer,
      field,
      method,
      numClasses: clsCount,
      rampId: ramp,
      higherIsBetter: hib,
    });
    setRules(generated);
  };

  // Universal file uploader (accepts ALL GIS vector, tabular, and raster formats)
  const handleUploadFile = async (side: 'before' | 'after', file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setUploadingSide(side);
    try {
      const parsed = await parseAnyChangeLayerFile(
        file,
        districts,
        protectedAreas,
        weights,
        thresholds,
        climateCache
      );
      const nextBefore = side === 'before' ? parsed : beforeLayer;
      const nextAfter = side === 'after' ? parsed : afterLayer;
      if (side === 'before') setCustomBefore(parsed);
      else setCustomAfter(parsed);

      const nextField = parsed.defaultField || effectiveField;
      setSelectedField(nextField);
      setSectorConfirmed(false); // Prompt user clearly to select/confirm the target sector after upload!
      setJustUploadedNotice(
        `Loaded ${parsed.format} layer "${parsed.name}" (${parsed.geometrySummary}). Select your sector below to auto-calibrate reclassification rules and reports.`
      );

      // Recalibrate active sector classes to match the newly uploaded data's numeric scale immediately
      const recal = buildSectorReclassRules({
        sectorId: selectedSectorId,
        beforeLayer: nextBefore,
        afterLayer: nextAfter,
        field: nextField,
      });
      setRules(recal.rules);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to parse uploaded GIS layer.');
    } finally {
      setUploadingSide(null);
    }
  };

  // Built-in Demos (Polygon LULC, GeoTIFF NDVI Raster, CSV Grower Points)
  const handleLoadDemo = (kind: 'polygon' | 'raster' | 'csv') => {
    setUploadError(null);
    if (kind === 'polygon') {
      const pair = buildDemoLandCoverPolygonPair(districts, protectedAreas, weights, thresholds, climateCache);
      setCustomBefore(pair.before);
      setCustomAfter(pair.after);
      setSelectedField('ndvi');
      applySectorProfile('forestry', pair.before, pair.after, 'ndvi');
      setJustUploadedNotice('Loaded 2024 vs. 2026 Multi-Polygon GeoJSON Demo (16 Tanzania parcels). Switch any sector below to reclassify.');
    } else if (kind === 'raster') {
      const pair = buildDemoNdviRasterPair();
      setCustomBefore(pair.before);
      setCustomAfter(pair.after);
      setSelectedField('ndvi');
      applySectorProfile('forestry', pair.before, pair.after, 'ndvi');
      setJustUploadedNotice('Loaded 2024 vs. 2026 GeoTIFF NDVI Raster Demo (64×48 Kilombero–Udzungwa grid). Switch any sector below to reclassify.');
    } else {
      const bParsed = parseCsvText(DEMO_SEASON_BEFORE_CSV, '2024_Baseline_Growers.csv', districts, false, protectedAreas, weights, thresholds, climateCache);
      const aParsed = parseCsvText(DEMO_SEASON_AFTER_CSV, '2026_Current_Growers.csv', districts, false, protectedAreas, weights, thresholds, climateCache);
      const bLayer = datasetRecordToChangeLayer({
        id: 'demo-csv-before',
        name: '2024 Baseline Grower Survey (CSV)',
        format: 'CSV',
        category: 'Field Survey',
        featureCount: bParsed.validFeatures.length,
        crs: 'EPSG:4326 (WGS84)',
        source: 'Demo CSV',
        observedDate: '2024-06-01',
        uncertaintyNote: 'Demo points',
        visibleOnMap: true,
        color: '#065f46',
        duplicatesRemoved: 0,
        validationWarnings: [],
        features: bParsed.validFeatures,
        createdAt: new Date().toISOString(),
      });
      const aLayer = datasetRecordToChangeLayer({
        id: 'demo-csv-after',
        name: '2026 Current Grower Survey (CSV)',
        format: 'CSV',
        category: 'Field Survey',
        featureCount: aParsed.validFeatures.length,
        crs: 'EPSG:4326 (WGS84)',
        source: 'Demo CSV',
        observedDate: '2026-06-01',
        uncertaintyNote: 'Demo points',
        visibleOnMap: true,
        color: '#065f46',
        duplicatesRemoved: 0,
        validationWarnings: [],
        features: aParsed.validFeatures,
        createdAt: new Date().toISOString(),
      });
      setCustomBefore(bLayer);
      setCustomAfter(aLayer);
      setSelectedField('_grmasRiskScore');
      applySectorProfile('climate-risk', bLayer, aLayer, '_grmasRiskScore');
      setJustUploadedNotice('Loaded 2024 vs. 2026 Grower Risk Survey (CSV). Switch sector below to reclassify.');
    }
  };

  // Run live Change Detection & Reclassification Engine
  const analysis = useMemo(() => {
    if (!beforeLayer || !afterLayer) return null;
    return runChangeDetectionAnalysis({
      beforeLayer,
      afterLayer,
      field: effectiveField,
      rules,
      isCategorical: isCategoricalField || reclassMethod === 'categorical',
      yearsSpan,
      higherIsBetter,
      districts,
    });
  }, [beforeLayer, afterLayer, effectiveField, rules, isCategoricalField, reclassMethod, yearsSpan, higherIsBetter, districts]);

  const mapStyleConfig: ChangeMapStyleConfig = useMemo(
    () => ({
      layoutMode,
      theme: mapTheme,
      title: mapTitle,
      subtitle: mapSubtitle,
      organization,
      authorName,
      showGrid,
      showProtectedAreas,
      showDistricts,
      showLabels,
      showScaleAndNorth,
      swipePct,
    }),
    [layoutMode, mapTheme, mapTitle, mapSubtitle, organization, authorName, showGrid, showProtectedAreas, showDistricts, showLabels, showScaleAndNorth, swipePct]
  );

  // Rule table editor helpers
  const updateRule = (idx: number, patch: Partial<ReclassClassRule>) => {
    setReclassMethod('custom');
    setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const addRule = () => {
    setReclassMethod('custom');
    setRules((prev) => {
      const last = prev[prev.length - 1];
      const nextCode = prev.length + 1;
      const nextMin = last ? last.maxVal : 0;
      return [
        ...prev,
        {
          code: nextCode,
          label: `Class ${nextCode}`,
          minVal: nextMin,
          maxVal: Number((nextMin + 20).toFixed(2)),
          categoryMatch: '',
          color: '#0d9488',
          rankOrder: higherIsBetter ? nextCode : 1,
        },
      ];
    });
  };

  const removeRule = (idx: number) => {
    if (rules.length <= 2) return;
    setReclassMethod('custom');
    setRules((prev) => prev.filter((_, i) => i !== idx).map((r, i) => ({ ...r, code: i + 1 })));
  };

  // Exports
  const triggerExport = async (kind: 'png' | 'pdf' | 'xlsx' | 'csv' | 'geojson') => {
    if (!beforeLayer || !afterLayer || !analysis) return;
    setExportStatus(`Generating ${kind.toUpperCase()}...`);
    try {
      if (kind === 'png') {
        exportChangeMapPng({
          beforeLayer,
          afterLayer,
          analysis,
          sector: activeSector,
          style: mapStyleConfig,
          districts,
          protectedAreas,
        });
      } else if (kind === 'pdf') {
        exportChangeStatisticalPdf({
          beforeLayer,
          afterLayer,
          analysis,
          sector: activeSector,
          style: mapStyleConfig,
          districts,
          protectedAreas,
        });
      } else if (kind === 'xlsx') {
        await exportChangeStatisticalXlsx({
          beforeLayer,
          afterLayer,
          analysis,
          sector: activeSector,
          authorName,
        });
      } else if (kind === 'csv') {
        exportChangeAuditCsv(analysis, activeSector);
      } else {
        exportReclassifiedGeoJson(analysis, activeSector);
      }
      setExportStatus(`Exported ${kind.toUpperCase()} successfully.`);
      window.setTimeout(() => setExportStatus(null), 3200);
    } catch (e) {
      setExportStatus(e instanceof Error ? e.message : 'Export failed.');
    }
  };

  // Filtered audit records
  const filteredUnits = useMemo(() => {
    if (!analysis) return [];
    const q = auditSearch.trim().toLowerCase();
    return analysis.units.filter((u) => {
      if (auditFilter !== 'all' && u.direction !== auditFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q) ||
        u.district.toLowerCase().includes(q) ||
        u.transitionLabel.toLowerCase().includes(q)
      );
    });
  }, [analysis, auditFilter, auditSearch]);

  // Interactive SVG preview projector
  const svgPreview = useMemo(() => {
    if (!analysis) return null;
    const b = analysis.bounds;
    const padLat = Math.max(0.05, (b.maxLat - b.minLat) * 0.1);
    const padLon = Math.max(0.05, (b.maxLon - b.minLon) * 0.1);
    const minLat = b.minLat - padLat;
    const maxLat = b.maxLat + padLat;
    const minLon = b.minLon - padLon;
    const maxLon = b.maxLon + padLon;

    const W = 900;
    const H = 430;
    const proj = (lon: number, lat: number): [number, number] => [
      42 + ((lon - minLon) / Math.max(1e-5, maxLon - minLon)) * (W - 84),
      30 + ((maxLat - lat) / Math.max(1e-5, maxLat - minLat)) * (H - 60),
    ];

    const ringToD = (rings: number[][][]): string =>
      rings
        .map((ring) =>
          ring
            .map(([lon, lat], idx) => {
              const [x, y] = proj(lon, lat);
              return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(' ') + ' Z'
        )
        .join(' ');

    const paPaths = showProtectedAreas
      ? protectedAreas
          .map((pa) => ({ id: pa.properties.id, d: ringToD(pa.geometry.coordinates) }))
          .filter((p) => p.d.length > 4)
      : [];

    const distPaths = showDistricts
      ? districts
          .map((d) => ({ id: d.properties.id, d: ringToD(d.geometry.coordinates) }))
          .filter((p) => p.d.length > 4)
      : [];

    const codeColor = new Map<number, string>();
    analysis.rules.forEach((r) => codeColor.set(r.code, r.color));

    return { W, H, minLat, maxLat, minLon, maxLon, proj, ringToD, paPaths, distPaths, codeColor };
  }, [analysis, districts, protectedAreas, showDistricts, showProtectedAreas]);

  const themeBgClass =
    mapTheme === 'dark-slate'
      ? 'bg-slate-950 text-slate-100'
      : mapTheme === 'editorial-ivory'
        ? 'bg-[#f4f1e6] text-stone-900'
        : 'bg-slate-50 text-slate-900';

  const renderSvgContent = (kind: 'before' | 'after' | 'change') => {
    if (!analysis || !svgPreview) return null;
    const { proj, ringToD, paPaths, distPaths, codeColor } = svgPreview;
    const lossCol = mapTheme === 'dark-slate' ? '#ef4444' : '#dc2626';
    const gainCol = mapTheme === 'dark-slate' ? '#10b981' : '#15803d';
    const stableCol = mapTheme === 'dark-slate' ? '#475569' : '#cbd5e1';

    return (
      <>
        {distPaths.map((dp) => (
          <path
            key={`${kind}-d-${dp.id}`}
            d={dp.d}
            fill={mapTheme === 'dark-slate' ? 'rgba(30,41,59,0.28)' : 'rgba(226,232,240,0.38)'}
            stroke={mapTheme === 'dark-slate' ? 'rgba(148,163,184,0.3)' : 'rgba(71,85,105,0.32)'}
            strokeWidth={0.9}
          />
        ))}
        {paPaths.map((pa) => (
          <path
            key={`${kind}-pa-${pa.id}`}
            d={pa.d}
            fill="rgba(16,185,129,0.12)"
            stroke="#059669"
            strokeWidth={1}
            strokeDasharray="4 3"
          />
        ))}

        {analysis.rasterResult ? (
          (() => {
            const rr = analysis.rasterResult;
            const [rx0, ry0] = proj(rr.bounds.minLon, rr.bounds.maxLat);
            const [rx1, ry1] = proj(rr.bounds.maxLon, rr.bounds.minLat);
            const cw = (rx1 - rx0) / rr.cols;
            const ch = (ry1 - ry0) / rr.rows;
            const rects: React.ReactNode[] = [];
            for (let r = 0; r < rr.rows; r++) {
              for (let c = 0; c < rr.cols; c++) {
                const idx = r * rr.cols + c;
                const dir = rr.directionGrid[idx];
                if (dir === -99) continue;
                const fill =
                  kind === 'before'
                    ? codeColor.get(rr.beforeClassGrid[idx]) ?? '#94a3b8'
                    : kind === 'after'
                      ? codeColor.get(rr.afterClassGrid[idx]) ?? '#94a3b8'
                      : dir < 0
                        ? lossCol
                        : dir > 0
                          ? gainCol
                          : stableCol;
                rects.push(
                  <rect
                    key={`${kind}-${r}-${c}`}
                    x={rx0 + c * cw}
                    y={ry0 + r * ch}
                    width={cw + 0.5}
                    height={ch + 0.5}
                    fill={fill}
                  />
                );
              }
            }
            return <g>{rects}</g>;
          })()
        ) : (
          analysis.units.map((u) => {
            const fill =
              kind === 'before'
                ? u.beforeColor
                : kind === 'after'
                  ? u.afterColor
                  : u.direction === 'loss'
                    ? lossCol
                    : u.direction === 'gain'
                      ? gainCol
                      : stableCol;
            if (u.geometry?.type === 'Polygon') {
              const [lx, ly] = proj(u.lon, u.lat);
              return (
                <g key={`${kind}-${u.id}`}>
                  <path
                    d={ringToD(u.geometry.coordinates)}
                    fill={fill}
                    fillOpacity={kind === 'change' && u.direction === 'stable' ? 0.55 : 0.85}
                    stroke={mapTheme === 'dark-slate' ? '#f8fafc' : '#0f172a'}
                    strokeWidth={1.2}
                  >
                    <title>{`${u.name} (${u.id}) · ${u.transitionLabel} · ${u.areaHa} ha`}</title>
                  </path>
                  {showLabels && analysis.units.length <= 28 && (
                    <text
                      x={lx}
                      y={ly}
                      textAnchor="middle"
                      fontSize={9}
                      fill={mapTheme === 'dark-slate' ? '#ffffff' : '#0f172a'}
                      className="font-mono font-semibold"
                    >
                      {u.id}
                    </text>
                  )}
                </g>
              );
            }
            if (u.geometry?.type === 'LineString') {
              const d = u.geometry.coordinates
                .map(([lon, lat], i) => {
                  const [x, y] = proj(lon, lat);
                  return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <path key={`${kind}-${u.id}`} d={d} fill="none" stroke={fill} strokeWidth={3}>
                  <title>{`${u.name} · ${u.transitionLabel}`}</title>
                </path>
              );
            }
            const [px, py] = proj(u.lon, u.lat);
            return (
              <g key={`${kind}-${u.id}`}>
                <circle cx={px} cy={py} r={12} fill={fill} opacity={0.22} />
                <circle cx={px} cy={py} r={5.5} fill={fill} stroke="#ffffff" strokeWidth={1.5}>
                  <title>{`${u.name} · ${u.transitionLabel} · Delta ${u.numericDelta ?? '—'}`}</title>
                </circle>
                {showLabels && analysis.units.length <= 32 && (
                  <text
                    x={px + 8}
                    y={py + 3}
                    fontSize={9.5}
                    fill={mapTheme === 'dark-slate' ? '#e2e8f0' : '#0f172a'}
                    className="font-mono"
                  >
                    {u.id}
                  </text>
                )}
              </g>
            );
          })
        )}
      </>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Quick Demo / Export Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <GitCompare className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>Multi-Format Change Detection, Reclassification & Cartographic Studio</span>
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Upload any GIS vector or raster layer (GeoJSON, Shapefile, KML/KMZ, GPX, WKT, CSV, Excel, GeoTIFF, ASCII Grid, or Satellite Imagery), select your operational sector, reclassify classes, and export 300-DPI cartographic maps and full statistical reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleLoadDemo('raster')}
            className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>NDVI Raster Demo</span>
          </button>
          <button
            type="button"
            onClick={() => handleLoadDemo('polygon')}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>LULC Polygon Demo</span>
          </button>
          <button
            type="button"
            onClick={() => handleLoadDemo('csv')}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <CalendarRange className="w-3.5 h-3.5 text-sky-600" />
            <span>Survey CSV Demo</span>
          </button>
        </div>
      </div>

      {uploadError && (
        <div className="p-3.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{uploadError}</span>
        </div>
      )}

      {justUploadedNotice && (
        <div className="p-3.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>{justUploadedNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setJustUploadedNotice(null)}
            className="text-[11px] font-medium underline whitespace-nowrap cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* STEP 1: Universal Multi-Format Layer Upload (Before T1 & After T2) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(['before', 'after'] as const).map((side) => {
          const isBefore = side === 'before';
          const layer = isBefore ? beforeLayer : afterLayer;
          const custom = isBefore ? customBefore : customAfter;
          const selId = isBefore ? beforeDatasetId : afterDatasetId;
          const isUploading = uploadingSide === side;

          return (
            <div
              key={side}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  {isBefore ? (
                    <CalendarRange className="w-4 h-4 text-sky-600 shrink-0" />
                  ) : (
                    <Layers className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  )}
                  <span>{isBefore ? '01. Baseline Layer (T1 · Before)' : '02. Comparison Layer (T2 · After)'}</span>
                </div>
                <label className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-800 hover:bg-slate-800 dark:hover:bg-emerald-700 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isUploading ? 'Parsing...' : 'Upload Any Format'}</span>
                  <input
                    type="file"
                    accept={ACCEPTED_CHANGE_EXTENSIONS}
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadFile(side, e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Supports GeoJSON · Shapefile (.zip / .shp) · KML / KMZ · GPX · WKT · CSV / Excel (.xlsx) · GeoTIFF (.tif) · ASCII Grid (.asc) · Satellite Raster (.png / .jpg)
              </div>

              <select
                value={custom ? `__custom_${side}__` : selId}
                onChange={(e) => {
                  if (isBefore) {
                    setCustomBefore(null);
                    setBeforeDatasetId(e.target.value);
                  } else {
                    setCustomAfter(null);
                    setAfterDatasetId(e.target.value);
                  }
                  setSectorConfirmed(false);
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {custom && (
                  <option value={`__custom_${side}__`}>
                    [{custom.format}] {custom.name} — {custom.geometrySummary}
                  </option>
                )}
                <option value="">Select existing workspace dataset...</option>
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    [{d.format}] {d.name} ({d.featureCount} features)
                  </option>
                ))}
              </select>

              {layer && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span className="font-semibold text-slate-900 dark:text-slate-200">{layer.format}</span>
                  <span aria-hidden="true">·</span>
                  <span>{layer.geometrySummary}</span>
                  <span aria-hidden="true">·</span>
                  <span>{layer.crs}</span>
                  <span aria-hidden="true">·</span>
                  <span>Date {layer.observedDate}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* STEP 2: Sector Selection Panel (Prominent after uploading files & available anytime for ALL 9 Sectors) */}
      <div
        className={`p-4 rounded-xl border bg-white dark:bg-slate-900 space-y-3 transition-colors ${
          !sectorConfirmed
            ? 'border-emerald-600 dark:border-emerald-500 ring-1 ring-emerald-500/30'
            : 'border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span>03. Sector Selection & Classification Profile (All Sectors)</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              {!sectorConfirmed
                ? 'Choose the operational sector for your uploaded layers to calibrate class thresholds, color ramps, map titles, and statistical terminology.'
                : `Active Sector: ${activeSector.name} — ${activeSector.tagline}`}
            </p>
          </div>
          <div className="text-xs font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
            Loss: <span className="text-rose-700 dark:text-rose-400 font-semibold">{activeSector.lossLabel}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            Gain: <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{activeSector.gainLabel}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9 gap-2">
          {CHANGE_SECTORS.map((sec) => {
            const active = sec.id === selectedSectorId;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => applySectorProfile(sec.id)}
                className={`px-2.5 py-2 text-left rounded-lg border text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-emerald-900 text-white border-emerald-900 font-semibold'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-emerald-600 dark:hover:border-emerald-500'
                }`}
              >
                <div className="truncate">{sec.shortName}</div>
                <div className={`text-[10px] mt-0.5 truncate ${active ? 'text-emerald-200' : 'text-slate-500'}`}>
                  {sec.defaultClasses.length} classes
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* STEP 3: Interactive Reclassification Studio */}
      {beforeLayer && afterLayer && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>04. Layer Reclassification & Class Break Editor</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Reclassify any numeric band, spectral index, or categorical attribute using Jenks Natural Breaks, Equal Interval, Quantile, Standard Deviation, or custom range thresholds.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => applySectorProfile(selectedSectorId)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reset to Sector Defaults</span>
              </button>
              <button
                type="button"
                onClick={addRule}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Class</span>
              </button>
            </div>
          </div>

          {/* Parameter Controls Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-slate-600 dark:text-slate-400 font-medium">Attribute / Raster Band</span>
              <select
                value={effectiveField}
                onChange={(e) => {
                  const nextF = e.target.value;
                  setSelectedField(nextF);
                  const nextIsCat = !availableFields.numeric.includes(nextF);
                  if (nextIsCat) {
                    handleRunAutoBreaks('categorical', numClasses, colorRamp, higherIsBetter, beforeLayer, afterLayer, nextF);
                  } else {
                    const recal = buildSectorReclassRules({
                      sectorId: selectedSectorId,
                      beforeLayer,
                      afterLayer,
                      field: nextF,
                    });
                    setRules(recal.rules);
                  }
                }}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
              >
                {availableFields.numeric.length > 0 && (
                  <optgroup label="Numeric Attributes / Raster Bands">
                    {availableFields.numeric.map((f) => (
                      <option key={f} value={f}>
                        {beforeLayer.raster?.bandLabels[f] ?? afterLayer.raster?.bandLabels[f] ?? f}
                      </option>
                    ))}
                  </optgroup>
                )}
                {availableFields.categorical.length > 0 && (
                  <optgroup label="Categorical Attributes">
                    {availableFields.categorical.map((f) => (
                      <option key={f} value={f}>
                        {f} (Categorical)
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-600 dark:text-slate-400 font-medium">Reclassification Method</span>
              <select
                value={reclassMethod}
                onChange={(e) => handleRunAutoBreaks(e.target.value as ReclassMethod)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="custom">Sector / Custom Breaks</option>
                <option value="jenks">Natural Breaks (Fisher-Jenks)</option>
                <option value="equal-interval">Equal Interval</option>
                <option value="quantile">Quantile (Equal Count)</option>
                <option value="std-dev">Standard Deviation (σ)</option>
                <option value="categorical">Categorical Mapping</option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-600 dark:text-slate-400 font-medium">Class Count & Palette</span>
              <div className="flex gap-1.5">
                <select
                  value={numClasses}
                  onChange={(e) => handleRunAutoBreaks(reclassMethod === 'custom' ? 'jenks' : reclassMethod, Number(e.target.value), colorRamp)}
                  className="w-20 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                >
                  {[3, 4, 5, 6, 7].map((n) => (
                    <option key={n} value={n}>
                      {n} cls
                    </option>
                  ))}
                </select>
                <select
                  value={colorRamp}
                  onChange={(e) => {
                    const ramp = e.target.value as ColorRampId;
                    setColorRamp(ramp);
                    const pal = COLOR_RAMPS[ramp].colors;
                    setRules((prev) =>
                      prev.map((r, i) => ({
                        ...r,
                        color: pal[Math.round((i / Math.max(1, prev.length - 1)) * (pal.length - 1))],
                      }))
                    );
                  }}
                  className="flex-1 min-w-0 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  {Object.entries(COLOR_RAMPS).map(([id, cfg]) => (
                    <option key={id} value={id}>
                      {cfg.name}
                    </option>
                  ))}
                </select>
              </div>
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-600 dark:text-slate-400 font-medium">Time Span Δt (Years)</span>
              <input
                type="number"
                min={0.25}
                max={50}
                step={0.5}
                value={yearsSpan}
                onChange={(e) => setYearsSpan(Math.max(0.25, Number(e.target.value) || 1))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs tabular-nums"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-600 dark:text-slate-400 font-medium">Value Polarity</span>
              <select
                value={higherIsBetter ? 'higher-better' : 'lower-better'}
                onChange={(e) => {
                  const hib = e.target.value === 'higher-better';
                  setHigherIsBetter(hib);
                  setRules((prev) =>
                    prev.map((r, i) => ({ ...r, rankOrder: hib ? i + 1 : prev.length - i }))
                  );
                }}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="higher-better">Higher Value = Gain / Improvement</option>
                <option value="lower-better">Higher Value = Risk / Disturbance</option>
              </select>
            </label>
          </div>

          {/* Interactive Reclassification Table */}
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-2.5 py-2 text-left font-medium w-14">Code</th>
                  <th className="px-2.5 py-2 text-left font-medium w-14">Color</th>
                  <th className="px-2.5 py-2 text-left font-medium">Reclassified Class Label</th>
                  <th className="px-2.5 py-2 text-right font-medium w-28">Min Value</th>
                  <th className="px-2.5 py-2 text-right font-medium w-28">Max Value</th>
                  <th className="px-2.5 py-2 text-left font-medium">Category Aliases (Optional)</th>
                  <th className="px-2.5 py-2 text-right font-medium w-12" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rules.map((r, idx) => (
                  <tr key={r.code} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="px-2.5 py-1.5 font-mono font-semibold text-slate-700 dark:text-slate-300">
                      C{r.code}
                    </td>
                    <td className="px-2.5 py-1.5">
                      <input
                        type="color"
                        value={r.color}
                        onChange={(e) => updateRule(idx, { color: e.target.value })}
                        className="w-8 h-6 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent"
                        aria-label={`Color for ${r.label}`}
                      />
                    </td>
                    <td className="px-2.5 py-1.5">
                      <input
                        type="text"
                        value={r.label}
                        onChange={(e) => updateRule(idx, { label: e.target.value })}
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    </td>
                    <td className="px-2.5 py-1.5">
                      <input
                        type="number"
                        step="any"
                        value={r.minVal}
                        onChange={(e) => updateRule(idx, { minVal: Number(e.target.value) })}
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-right font-mono tabular-nums text-xs"
                      />
                    </td>
                    <td className="px-2.5 py-1.5">
                      <input
                        type="number"
                        step="any"
                        value={r.maxVal}
                        onChange={(e) => updateRule(idx, { maxVal: Number(e.target.value) })}
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-right font-mono tabular-nums text-xs"
                      />
                    </td>
                    <td className="px-2.5 py-1.5">
                      <input
                        type="text"
                        value={r.categoryMatch}
                        placeholder="e.g. Dense Forest,Woodland"
                        onChange={(e) => updateRule(idx, { categoryMatch: e.target.value })}
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-300"
                      />
                    </td>
                    <td className="px-2.5 py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => removeRule(idx)}
                        disabled={rules.length <= 2}
                        className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                        title="Remove class"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STEP 4: High-Quality Cartographic Map Composer & Exports */}
      {analysis && beforeLayer && afterLayer && svgPreview ? (
        <>
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <MapIcon className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>05. High-Resolution Cartographic Map Composer (300 DPI Publication Output)</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Sector: {activeSector.name} · {analysis.summary.totalAreaHa.toLocaleString()} ha analyzed · Kappa κ = {analysis.summary.kappa.toFixed(3)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void triggerExport('png')}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Export 300-DPI Map (.png)</span>
                </button>
                <button
                  type="button"
                  onClick={() => void triggerExport('pdf')}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Statistical Report (.pdf)</span>
                </button>
                <button
                  type="button"
                  onClick={() => void triggerExport('xlsx')}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => void triggerExport('geojson')}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <FileJson className="w-3.5 h-3.5 text-sky-600" />
                  <span>GeoJSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => void triggerExport('csv')}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>

            {exportStatus && (
              <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400">{exportStatus}</div>
            )}

            {/* Cartographic Controls Toolbar */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
              <div className="lg:col-span-5 flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    ['triptych', '3-Panel Triptych'],
                    ['change-map', 'Change Map'],
                    ['split-compare', 'Interactive Swipe'],
                    ['reclassified-before', 'T1 Reclassified'],
                    ['reclassified-after', 'T2 Reclassified'],
                  ] as Array<[ChangeMapLayoutMode, string]>
                ).map(([modeId, label]) => (
                  <button
                    key={modeId}
                    type="button"
                    onClick={() => setLayoutMode(modeId)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      layoutMode === modeId
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="lg:col-span-4 grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={mapTitle}
                  onChange={(e) => setMapTitle(e.target.value)}
                  placeholder="Cartographic Map Title"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
                  placeholder="Organization / Client"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              <div className="lg:col-span-3 flex items-center gap-2">
                <select
                  value={mapTheme}
                  onChange={(e) => setMapTheme(e.target.value as ChangeMapTheme)}
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="print-light">Print White (Journal)</option>
                  <option value="editorial-ivory">Editorial Ivory</option>
                  <option value="dark-slate">Dark Cartographic</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-4">
                {[
                  ['Graticule Grid', showGrid, setShowGrid],
                  ['Protected Areas', showProtectedAreas, setShowProtectedAreas],
                  ['Districts', showDistricts, setShowDistricts],
                  ['Feature Labels', showLabels, setShowLabels],
                  ['Scale Bar & North Arrow', showScaleAndNorth, setShowScaleAndNorth],
                ].map(([lbl, val, setter]) => (
                  <label key={lbl as string} className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={val as boolean}
                      onChange={(e) => (setter as React.Dispatch<React.SetStateAction<boolean>>)(e.target.checked)}
                      className="accent-emerald-700"
                    />
                    <span>{lbl as string}</span>
                  </label>
                ))}
              </div>
              {layoutMode === 'split-compare' && (
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <span>T1: {swipePct}%</span>
                  <input
                    type="range"
                    min={5}
                    max={95}
                    value={swipePct}
                    onChange={(e) => setSwipePct(Number(e.target.value))}
                    className="w-36 accent-emerald-700"
                  />
                  <span>T2: {100 - swipePct}%</span>
                </div>
              )}
            </div>

            {/* Live Cartographic Preview Canvas */}
            <div className={`rounded-xl border border-slate-300 dark:border-slate-700 overflow-hidden ${themeBgClass}`}>
              {/* Map Header Banner */}
              <div className="px-4 py-2.5 bg-[#0f2922] text-white flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-mono text-emerald-300">
                    {organization} · {activeSector.name}
                  </div>
                  <div className="text-sm font-semibold">{mapTitle}</div>
                </div>
                <div className="text-[11px] font-mono text-emerald-100">
                  {beforeLayer.observedDate} → {afterLayer.observedDate} · WGS 84 (EPSG:4326)
                </div>
              </div>

              {layoutMode === 'triptych' ? (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-2 p-3">
                  {(
                    [
                      ['before', `A. Before (T1) · ${beforeLayer.format}`],
                      ['after', `B. After (T2) · ${afterLayer.format}`],
                      ['change', `C. Change · ${activeSector.shortName}`],
                    ] as const
                  ).map(([kind, caption]) => (
                    <div key={kind} className="border border-slate-300 dark:border-slate-700 rounded-lg overflow-hidden">
                      <div className="px-2.5 py-1 text-[11px] font-mono font-semibold border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 text-slate-800 dark:text-slate-200 truncate">
                        {caption}
                      </div>
                      <svg viewBox={`0 0 ${svgPreview.W} ${svgPreview.H}`} className="w-full h-[240px] block">
                        {renderSvgContent(kind)}
                      </svg>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-3">
                  <svg viewBox={`0 0 ${svgPreview.W} ${svgPreview.H}`} className="w-full h-[380px] block rounded-lg border border-slate-300 dark:border-slate-700">
                    {layoutMode === 'split-compare' ? (
                      <>
                        <defs>
                          <clipPath id="cd-clip-before">
                            <rect x={0} y={0} width={(svgPreview.W * swipePct) / 100} height={svgPreview.H} />
                          </clipPath>
                          <clipPath id="cd-clip-after">
                            <rect
                              x={(svgPreview.W * swipePct) / 100}
                              y={0}
                              width={svgPreview.W - (svgPreview.W * swipePct) / 100}
                              height={svgPreview.H}
                            />
                          </clipPath>
                        </defs>
                        <g clipPath="url(#cd-clip-before)">{renderSvgContent('before')}</g>
                        <g clipPath="url(#cd-clip-after)">{renderSvgContent('after')}</g>
                        <line
                          x1={(svgPreview.W * swipePct) / 100}
                          y1={0}
                          x2={(svgPreview.W * swipePct) / 100}
                          y2={svgPreview.H}
                          stroke="#0ea5e9"
                          strokeWidth={2.5}
                        />
                      </>
                    ) : (
                      renderSvgContent(
                        layoutMode === 'reclassified-before'
                          ? 'before'
                          : layoutMode === 'reclassified-after'
                            ? 'after'
                            : 'change'
                      )
                    )}
                  </svg>
                </div>
              )}

              {/* Compact Cartographic Legend Strip */}
              <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-[11px]">
                <div className="flex flex-wrap items-center gap-3">
                  {rules.map((r) => (
                    <span key={r.code} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-3 h-3 rounded-xs border border-slate-400 shrink-0"
                        style={{ backgroundColor: r.color }}
                      />
                      <span>
                        C{r.code} {r.label}
                      </span>
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-3 font-mono">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 bg-rose-600 inline-block" /> {activeSector.lossLabel}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 bg-slate-400 inline-block" /> {activeSector.stableLabel}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 bg-emerald-700 inline-block" /> {activeSector.gainLabel}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* STEP 5: Comprehensive Statistical Reports Dashboard */}
          <div className="space-y-4">
            {/* 6 Calibrated KPI Cards */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[11px] text-slate-500">Total Analyzed Area</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {fmtArea(analysis.summary.totalAreaHa, areaUnit)}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {analysis.summary.unitCount.toLocaleString()} {analysis.mode} units
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[11px] text-slate-500">Total Changed Area</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  {analysis.summary.changedAreaPct.toFixed(1)}%
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {fmtArea(analysis.summary.changedAreaHa, areaUnit)} shifted
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20">
                <div className="text-[11px] text-rose-700 dark:text-rose-300 truncate">{activeSector.lossLabel}</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-rose-700 dark:text-rose-300">
                  {fmtArea(analysis.summary.lossAreaHa, areaUnit)}
                </div>
                <div className="text-[11px] font-mono text-rose-600/80 dark:text-rose-400">
                  {analysis.summary.lossAreaPct.toFixed(1)}% of total
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">{activeSector.gainLabel}</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                  {fmtArea(analysis.summary.gainAreaHa, areaUnit)}
                </div>
                <div className="text-[11px] font-mono text-emerald-600/80 dark:text-emerald-400">
                  {analysis.summary.gainAreaPct.toFixed(1)}% of total
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[11px] text-slate-500">Persistence / Agreement</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {analysis.summary.persistencePct.toFixed(1)}%
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {fmtArea(analysis.summary.persistentAreaHa, areaUnit)}
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-[11px] text-slate-500">Cohen’s Kappa (κ)</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {analysis.summary.kappa.toFixed(3)}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  r = {analysis.summary.pearsonR != null ? analysis.summary.pearsonR.toFixed(2) : 'N/A'} · d = {analysis.summary.cohensD != null ? analysis.summary.cohensD.toFixed(2) : 'N/A'}
                </div>
              </div>
            </div>

            {/* Statistical Report Sub-Navigation */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  {(
                    [
                      ['overview', 'Statistical Summary & Charts', BarChart3],
                      ['classes', 'Class Area & Annual Rates', Table2],
                      ['matrix', 'From–To Transition Matrix', Grid3X3],
                      ['audit', `Spatial Feature Audit (${analysis.units.length})`, Layers],
                    ] as const
                  ).map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setStatsTab(id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                        statsTab === id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500">Units:</span>
                  <div className="inline-flex rounded-md border border-slate-300 dark:border-slate-700 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setAreaUnit('ha')}
                      className={`px-2.5 py-1 font-mono text-[11px] cursor-pointer ${
                        areaUnit === 'ha' ? 'bg-slate-900 text-white' : 'bg-white dark:bg-slate-950 text-slate-600'
                      }`}
                    >
                      ha
                    </button>
                    <button
                      type="button"
                      onClick={() => setAreaUnit('km2')}
                      className={`px-2.5 py-1 font-mono text-[11px] cursor-pointer ${
                        areaUnit === 'km2' ? 'bg-slate-900 text-white' : 'bg-white dark:bg-slate-950 text-slate-600'
                      }`}
                    >
                      km²
                    </button>
                  </div>
                </div>
              </div>

              {/* TAB 1: Overview Charts + Descriptive Stats */}
              {statsTab === 'overview' && (
                <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Before vs After Grouped Area Chart */}
                  <div className="space-y-3">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      Before (T1) vs. After (T2) Class Area Distribution ({areaUnit})
                    </div>
                    <div className="space-y-3">
                      {analysis.classStats.map((cls) => {
                        const maxArea = Math.max(
                          1,
                          ...analysis.classStats.map((c) => Math.max(c.beforeAreaHa, c.afterAreaHa))
                        );
                        const w1 = (cls.beforeAreaHa / maxArea) * 100;
                        const w2 = (cls.afterAreaHa / maxArea) * 100;
                        return (
                          <div key={cls.code} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: cls.color }} />
                                {cls.label}
                              </span>
                              <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                                {fmtArea(cls.beforeAreaHa, areaUnit)} → {fmtArea(cls.afterAreaHa, areaUnit)}{' '}
                                <span className={cls.netChangeHa >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}>
                                  ({cls.netChangeHa >= 0 ? '+' : ''}
                                  {cls.netChangePct.toFixed(1)}%)
                                </span>
                              </span>
                            </div>
                            <div className="space-y-1">
                              <div className="h-2 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div className="h-full bg-slate-400 dark:bg-slate-500" style={{ width: `${w1}%` }} />
                              </div>
                              <div className="h-2 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div className="h-full" style={{ width: `${w2}%`, backgroundColor: cls.color }} />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Top Transition Flows & Descriptive Statistics */}
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Dominant From → To Transitions (Excluding Persistence)
                      </div>
                      {analysis.topTransitions.length === 0 ? (
                        <div className="text-xs text-slate-500">No inter-class transitions detected under current thresholds.</div>
                      ) : (
                        <div className="space-y-2">
                          {analysis.topTransitions.slice(0, 6).map((tr, idx) => (
                            <div
                              key={`${tr.fromCode}-${tr.toCode}-${idx}`}
                              className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-slate-100 dark:border-slate-800"
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-medium text-slate-800 dark:text-slate-200">{tr.fromLabel}</span>
                                <span className="mx-1.5 text-slate-400">→</span>
                                <span className="font-semibold text-slate-900 dark:text-white">{tr.toLabel}</span>
                              </div>
                              <div className="font-mono tabular-nums text-[11px] whitespace-nowrap shrink-0">
                                <span className={tr.direction === 'loss' ? 'text-rose-600 font-semibold' : 'text-emerald-700 dark:text-emerald-400 font-semibold'}>
                                  {fmtArea(tr.areaHa, areaUnit)}
                                </span>
                                <span className="text-slate-500 ml-1.5">({tr.pctOfTotal.toFixed(1)}%)</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {analysis.summary.beforeStats && analysis.summary.afterStats && analysis.summary.deltaStats && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          Descriptive & Parametric Distribution Statistics ({analysis.fieldUsed})
                        </div>
                        <table className="w-full text-[11px] font-mono tabular-nums">
                          <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                            <tr>
                              <th className="py-1 text-left">Metric</th>
                              <th className="py-1 text-right">Min</th>
                              <th className="py-1 text-right">Median</th>
                              <th className="py-1 text-right">Mean</th>
                              <th className="py-1 text-right">Std Dev</th>
                              <th className="py-1 text-right">Max</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                            <tr>
                              <td className="py-1.5 font-sans font-medium">Baseline (T1)</td>
                              <td className="py-1.5 text-right">{analysis.summary.beforeStats.min}</td>
                              <td className="py-1.5 text-right">{analysis.summary.beforeStats.median}</td>
                              <td className="py-1.5 text-right font-semibold">{analysis.summary.beforeStats.mean}</td>
                              <td className="py-1.5 text-right">{analysis.summary.beforeStats.stdDev}</td>
                              <td className="py-1.5 text-right">{analysis.summary.beforeStats.max}</td>
                            </tr>
                            <tr>
                              <td className="py-1.5 font-sans font-medium">Comparison (T2)</td>
                              <td className="py-1.5 text-right">{analysis.summary.afterStats.min}</td>
                              <td className="py-1.5 text-right">{analysis.summary.afterStats.median}</td>
                              <td className="py-1.5 text-right font-semibold">{analysis.summary.afterStats.mean}</td>
                              <td className="py-1.5 text-right">{analysis.summary.afterStats.stdDev}</td>
                              <td className="py-1.5 text-right">{analysis.summary.afterStats.max}</td>
                            </tr>
                            <tr>
                              <td className="py-1.5 font-sans font-medium">Delta (T2 − T1)</td>
                              <td className="py-1.5 text-right">{analysis.summary.deltaStats.min}</td>
                              <td className="py-1.5 text-right">{analysis.summary.deltaStats.median}</td>
                              <td className="py-1.5 text-right font-semibold">{analysis.summary.deltaStats.mean}</td>
                              <td className="py-1.5 text-right">{analysis.summary.deltaStats.stdDev}</td>
                              <td className="py-1.5 text-right">{analysis.summary.deltaStats.max}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 2: Class Area & Annualized Rate Table */}
              {statsTab === 'classes' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                      <tr>
                        <th className="px-3 py-2.5 text-left font-medium">Class</th>
                        <th className="px-3 py-2.5 text-right font-medium">T1 Area</th>
                        <th className="px-3 py-2.5 text-right font-medium">T1 %</th>
                        <th className="px-3 py-2.5 text-right font-medium">T2 Area</th>
                        <th className="px-3 py-2.5 text-right font-medium">T2 %</th>
                        <th className="px-3 py-2.5 text-right font-medium">Gross Loss</th>
                        <th className="px-3 py-2.5 text-right font-medium">Gross Gain</th>
                        <th className="px-3 py-2.5 text-right font-medium">Persistence</th>
                        <th className="px-3 py-2.5 text-right font-medium">Net Change</th>
                        <th className="px-3 py-2.5 text-right font-medium">Annual Rate (%/yr)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                      {analysis.classStats.map((cls) => (
                        <tr key={cls.code} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-3 py-2 font-sans font-medium text-slate-900 dark:text-white flex items-center gap-2">
                            <span className="w-3 h-3 rounded-xs shrink-0" style={{ backgroundColor: cls.color }} />
                            <span>
                              C{cls.code}. {cls.label}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right">{fmtArea(cls.beforeAreaHa, areaUnit)}</td>
                          <td className="px-3 py-2 text-right text-slate-500">{cls.beforePct.toFixed(1)}%</td>
                          <td className="px-3 py-2 text-right font-semibold">{fmtArea(cls.afterAreaHa, areaUnit)}</td>
                          <td className="px-3 py-2 text-right text-slate-500">{cls.afterPct.toFixed(1)}%</td>
                          <td className="px-3 py-2 text-right text-rose-600">{fmtArea(cls.grossLossHa, areaUnit)}</td>
                          <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-400">
                            {fmtArea(cls.grossGainHa, areaUnit)}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-500">{fmtArea(cls.persistenceHa, areaUnit)}</td>
                          <td
                            className={`px-3 py-2 text-right font-semibold ${
                              cls.netChangeHa > 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : cls.netChangeHa < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                            }`}
                          >
                            {cls.netChangeHa >= 0 ? '+' : ''}
                            {fmtArea(cls.netChangeHa, areaUnit)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {cls.annualRatePct != null
                              ? `${cls.annualRatePct >= 0 ? '+' : ''}${cls.annualRatePct.toFixed(2)}%/yr`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* TAB 3: Full From-To Transition Matrix */}
              {statsTab === 'matrix' && (
                <div className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600 dark:text-slate-400">
                      Rows = Baseline (T1) Class · Columns = Comparison (T2) Class · Highlighted diagonal cells show class persistence.
                    </span>
                    <div className="inline-flex rounded-md border border-slate-300 dark:border-slate-700 overflow-hidden">
                      {(['ha', 'km2', 'count'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMatrixMetric(m)}
                          className={`px-2.5 py-1 font-mono text-[11px] cursor-pointer ${
                            matrixMetric === m ? 'bg-slate-900 text-white' : 'bg-white dark:bg-slate-950 text-slate-600'
                          }`}
                        >
                          {m === 'count' ? 'Units' : m}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse font-mono tabular-nums">
                      <thead>
                        <tr className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                          <th className="p-2 text-left font-sans font-semibold border border-slate-200 dark:border-slate-700">
                            From (T1) \ To (T2)
                          </th>
                          {analysis.rules.map((r) => (
                            <th key={r.code} className="p-2 text-right border border-slate-200 dark:border-slate-700">
                              <span className="inline-flex items-center gap-1">
                                <span className="w-2 h-2 rounded-xs" style={{ backgroundColor: r.color }} />
                                C{r.code}
                              </span>
                            </th>
                          ))}
                          <th className="p-2 text-right font-sans font-semibold border border-slate-200 dark:border-slate-700">
                            T1 Total
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {analysis.rules.map((rowRule, i) => {
                          const rowSum = analysis.transitionMatrix[i].reduce(
                            (s, cell) => s + (matrixMetric === 'count' ? cell.count : cell.areaHa),
                            0
                          );
                          return (
                            <tr key={rowRule.code}>
                              <td className="p-2 font-sans font-medium border border-slate-200 dark:border-slate-700 whitespace-nowrap">
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: rowRule.color }} />
                                  C{rowRule.code}. {rowRule.label}
                                </span>
                              </td>
                              {analysis.rules.map((_, j) => {
                                const cell = analysis.transitionMatrix[i][j];
                                const raw = matrixMetric === 'count' ? cell.count : matrixMetric === 'km2' ? cell.areaHa / 100 : cell.areaHa;
                                const isDiag = i === j;
                                return (
                                  <td
                                    key={j}
                                    className={`p-2 text-right border border-slate-200 dark:border-slate-700 ${
                                      isDiag
                                        ? 'bg-slate-100 dark:bg-slate-800 font-bold text-slate-900 dark:text-white'
                                        : raw > 0
                                          ? 'bg-amber-50/50 dark:bg-amber-950/20 text-slate-800 dark:text-slate-200'
                                          : 'text-slate-400'
                                    }`}
                                  >
                                    {matrixMetric === 'count' ? raw.toLocaleString() : raw.toFixed(1)}
                                  </td>
                                );
                              })}
                              <td className="p-2 text-right font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                                {matrixMetric === 'count'
                                  ? rowSum.toLocaleString()
                                  : (matrixMetric === 'km2' ? rowSum / 100 : rowSum).toFixed(1)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* TAB 4: Spatial Feature / Zone Audit Log */}
              {statsTab === 'audit' && (
                <div className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
                      {(
                        [
                          ['all', 'All'],
                          ['loss', activeSector.lossLabel],
                          ['gain', activeSector.gainLabel],
                          ['stable', activeSector.stableLabel],
                        ] as const
                      ).map(([fId, lbl]) => (
                        <button
                          key={fId}
                          type="button"
                          onClick={() => setAuditFilter(fId)}
                          className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap cursor-pointer ${
                            auditFilter === fId
                              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Filter by name, ID, district, or class..."
                      className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 w-64"
                    />
                  </div>

                  <div className="overflow-x-auto max-h-96">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 sticky top-0">
                        <tr>
                          <th className="text-left px-3 py-2 font-medium">Unit / Feature</th>
                          <th className="text-left px-3 py-2 font-medium">District</th>
                          <th className="text-left px-3 py-2 font-medium">T1 Class</th>
                          <th className="text-left px-3 py-2 font-medium">T2 Class</th>
                          <th className="text-right px-3 py-2 font-medium">T1 → T2 Val</th>
                          <th className="text-right px-3 py-2 font-medium">Delta</th>
                          <th className="text-right px-3 py-2 font-medium">Area</th>
                          <th className="text-left px-3 py-2 font-medium">Verdict</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredUnits.slice(0, 120).map((u) => (
                          <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">
                              {u.name} <span className="font-mono text-[10px] text-slate-400">({u.id})</span>
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{u.district}</td>
                            <td className="px-3 py-2">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: u.beforeColor }} />
                                {u.beforeClassLabel}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-medium">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: u.afterColor }} />
                                {u.afterClassLabel}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {u.beforeRaw ?? '—'} → {u.afterRaw ?? '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                              {u.numericDelta != null ? `${u.numericDelta > 0 ? '+' : ''}${u.numericDelta}` : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {fmtArea(u.areaHa, areaUnit)}
                            </td>
                            <td className="px-3 py-2">
                              {u.direction === 'loss' ? (
                                <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400 font-medium">
                                  <ArrowDownRight className="w-3.5 h-3.5" /> {activeSector.lossLabel}
                                </span>
                              ) : u.direction === 'gain' ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                  <ArrowUpRight className="w-3.5 h-3.5" /> {activeSector.gainLabel}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-slate-500">
                                  <Minus className="w-3.5 h-3.5" /> {activeSector.stableLabel}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="p-10 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center space-y-3">
          <GitCompare className="w-8 h-8 mx-auto text-slate-400" />
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            Upload Any Two GIS Layers (Vector or Raster) to Begin Change Detection & Reclassification
          </div>
          <p className="text-xs text-slate-500 max-w-xl mx-auto">
            Upload GeoJSON, Shapefile (.zip / .shp), KML, KMZ, GPX, WKT, CSV, Excel (.xlsx), GeoTIFF (.tif), ESRI ASCII Grid (.asc), or Satellite Imagery (.png / .jpg) above — then pick your sector to generate high-resolution 300-DPI cartographic maps and full statistical reports.
          </p>
        </div>
      )}
    </div>
  );
};
