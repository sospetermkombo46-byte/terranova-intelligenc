import React, { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  Combine,
  Compass,
  Download,
  FileSpreadsheet,
  Layers,
  Play,
  PlusCircle,
  Ruler,
  Scissors,
  Sparkles,
} from 'lucide-react';
import type {
  DatasetRecord,
  DistrictFeature,
  ProtectedAreaFeature,
} from '../types/grmas.ts';
import {
  buildMasksFromSources,
  getFeatureLabel,
  runGeoprocessingOperation,
  type GeoprocessingOpType,
  type GeoprocessingResult,
} from '../gis/geoprocessingEngine.ts';
import {
  exportPointsAsShapefileZip,
  exportPolygonsAsShapefileZip,
  triggerDownload,
} from '../gis/importers.ts';
import { computePolygonAreaKm2, computePolygonPerimeterKm } from '../gis/spatialMath.ts';

interface GeoprocessingToolboxProps {
  datasets: DatasetRecord[];
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  onSaveDataset: (dataset: DatasetRecord) => Promise<void> | void;
}

const OPERATIONS: Array<{
  id: GeoprocessingOpType;
  label: string;
  shortDesc: string;
  needsMask: boolean;
  needsLayerB: boolean;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    id: 'clip',
    label: 'Clip Features',
    shortDesc: 'Keep only features from Layer A that fall inside a polygon mask (Reserves, Districts, or Layer).',
    needsMask: true,
    needsLayerB: false,
    icon: Scissors,
  },
  {
    id: 'intersect',
    label: 'Spatial Intersect',
    shortDesc: 'Extract features overlapping mask zones and tag each feature with all intersected zone names.',
    needsMask: true,
    needsLayerB: false,
    icon: Layers,
  },
  {
    id: 'union',
    label: 'Union / Merge Layers',
    shortDesc: 'Combine two uploaded GIS datasets into one unified feature collection with source provenance.',
    needsMask: false,
    needsLayerB: true,
    icon: Combine,
  },
  {
    id: 'convex-hull',
    label: 'Convex Hull Catchment',
    shortDesc: 'Compute the exact minimum enclosing boundary polygon (km² & perimeter) around all sites.',
    needsMask: false,
    needsLayerB: false,
    icon: Compass,
  },
  {
    id: 'voronoi-catchment',
    label: 'Voronoi Service Catchments',
    shortDesc: 'Partition the region into nearest-hub service territories around each point/centroid in Layer A.',
    needsMask: false,
    needsLayerB: false,
    icon: Sparkles,
  },
  {
    id: 'spatial-join',
    label: 'Spatial Join (Nearest Zone)',
    shortDesc: 'Attach nearest zone name, category, inside flag, and geodesic distance (km) to every feature.',
    needsMask: true,
    needsLayerB: false,
    icon: Layers,
  },
  {
    id: 'distance-matrix',
    label: 'Nearest-Neighbor Distance Matrix',
    shortDesc: 'Compute geodesic distance (km), compass bearing, and connector lines from Layer A to Layer B.',
    needsMask: false,
    needsLayerB: true,
    icon: Ruler,
  },
];

function escapeXml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function buildSimpleXlsxBlob(sheetName: string, headers: string[], rows: Array<Array<string | number>>): Promise<Blob> {
  const zip = new JSZip();
  const safeSheet = sheetName.replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 30) || 'Result';
  const colLetter = (idx: number) => {
    let n = idx + 1;
    let s = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  };
  const sheetRowsXml = [
    `<row r="1">${headers
      .map((h, ci) => `<c r="${colLetter(ci)}1" t="inlineStr"><is><t>${escapeXml(h)}</t></is></c>`)
      .join('')}</row>`,
    ...rows.map((r, ri) => {
      const rn = ri + 2;
      return `<row r="${rn}">${r
        .map((cell, ci) => {
          if (typeof cell === 'number' && Number.isFinite(cell)) {
            return `<c r="${colLetter(ci)}${rn}"><v>${cell}</v></c>`;
          }
          return `<c r="${colLetter(ci)}${rn}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`;
        })
        .join('')}</row>`;
    }),
  ].join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${escapeXml(safeSheet)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetRowsXml}</sheetData>
</worksheet>`
  );
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export const GeoprocessingToolbox: React.FC<GeoprocessingToolboxProps> = ({
  datasets,
  districts,
  protectedAreas,
  onSaveDataset,
}) => {
  const [operation, setOperation] = useState<GeoprocessingOpType>('clip');
  const [layerAId, setLayerAId] = useState<string>(datasets[0]?.id ?? '');
  const [layerBId, setLayerBId] = useState<string>(datasets[1]?.id ?? datasets[0]?.id ?? '');
  const [maskSource, setMaskSource] = useState<'protected-areas' | 'districts' | 'dataset'>('protected-areas');
  const [maskDatasetId, setMaskDatasetId] = useState<string>('');
  const [result, setResult] = useState<GeoprocessingResult | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const activeDatasets = useMemo(
    () => datasets.filter((d) => d.visibleOnMap !== false),
    [datasets]
  );

  const polygonDatasets = useMemo(
    () => activeDatasets.filter((d) => d.features.some((f) => f.geometry.type === 'Polygon')),
    [activeDatasets]
  );

  const activeOpMeta = useMemo(
    () => OPERATIONS.find((o) => o.id === operation) ?? OPERATIONS[0],
    [operation]
  );

  const resolvedLayerA = useMemo(
    () => activeDatasets.find((d) => d.id === layerAId) ?? activeDatasets[0] ?? null,
    [activeDatasets, layerAId]
  );

  const resolvedLayerB = useMemo(
    () => activeDatasets.find((d) => d.id === layerBId) ?? activeDatasets[1] ?? activeDatasets[0] ?? null,
    [activeDatasets, layerBId]
  );

  useEffect(() => {
    const validIds = new Set(activeDatasets.map((d) => d.id));
    if (layerAId && !validIds.has(layerAId)) {
      setLayerAId(activeDatasets[0]?.id ?? '');
      setResult(null);
    }
    if (layerBId && !validIds.has(layerBId)) {
      setLayerBId(activeDatasets[1]?.id ?? activeDatasets[0]?.id ?? '');
      setResult(null);
    }
    if (maskDatasetId && !polygonDatasets.some((d) => d.id === maskDatasetId)) {
      setMaskDatasetId(polygonDatasets[0]?.id ?? '');
      setResult(null);
    }
    if (activeDatasets.length === 0 && result) {
      setResult(null);
    }
  }, [activeDatasets, polygonDatasets, layerAId, layerBId, maskDatasetId, result]);

  const handleRun = () => {
    setStatusMsg(null);
    if (!resolvedLayerA) {
      setStatusMsg('Upload or create at least one GIS dataset first in Datasets & Imports.');
      return;
    }
    const maskDs = polygonDatasets.find((d) => d.id === maskDatasetId) ?? polygonDatasets[0] ?? null;
    const masks = activeOpMeta.needsMask
      ? buildMasksFromSources(maskSource, protectedAreas, districts, maskDs)
      : [];
    const maskLabel =
      maskSource === 'protected-areas'
        ? 'Protected Reserves'
        : maskSource === 'districts'
          ? 'Tanzania Districts'
          : maskDs?.name ?? 'Mask Layer';

    if (activeOpMeta.needsMask && masks.length === 0) {
      setStatusMsg('Selected polygon mask source contains no polygon features.');
      return;
    }

    const res = runGeoprocessingOperation({
      operation,
      layerA: resolvedLayerA,
      layerB: activeOpMeta.needsLayerB ? resolvedLayerB : undefined,
      masks,
      maskLabel,
    });
    setResult(res);
    setStatusMsg(res.summary);
  };

  const handleSaveToLayers = async () => {
    if (!result || result.features.length === 0) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const newDataset: DatasetRecord = {
        id: `ds-gp-${Date.now()}`,
        name: result.outputName,
        format: 'GeoJSON',
        category: 'Custom',
        featureCount: result.features.length,
        crs: 'EPSG:4326',
        source: `Spatial Lab Geoprocessing (${result.operation})`,
        observedDate: now.slice(0, 10),
        uncertaintyNote: `${result.summary} (100% local offline geoprocessing)`,
        visibleOnMap: true,
        color: '#0ea5e9',
        duplicatesRemoved: 0,
        validationWarnings: [],
        features: result.features,
        createdAt: now,
      };
      await onSaveDataset(newDataset);
      setStatusMsg(`Saved "${newDataset.name}" (${newDataset.featureCount} features) directly to active GIS Map layers.`);
    } finally {
      setSaving(false);
    }
  };

  const handleExportGeoJson = () => {
    if (!result) return;
    const fc = {
      type: 'FeatureCollection',
      name: result.outputName,
      generatedBy: 'TerraNova Intelligence Spatial Lab (100% Local)',
      features: result.features,
    };
    const slug = result.outputName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48);
    triggerDownload(
      new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' }),
      `${slug || 'geoprocessing-output'}.geojson`
    );
  };

  const handleExportShapefile = async () => {
    if (!result || result.features.length === 0) return;
    const slug = result.outputName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32) || 'gp_output';
    const polys = result.features.filter((f) => f.geometry.type === 'Polygon');
    if (polys.length > 0) {
      const blob = await exportPolygonsAsShapefileZip(
        slug,
        polys.map((f, idx) => ({
          name: getFeatureLabel(f, idx),
          kind: String(f.properties._gpOperation ?? result.operation),
          ring: f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : [],
          areaKm2: f.geometry.type === 'Polygon' ? computePolygonAreaKm2(f.geometry) : 0,
          perimeterKm: f.geometry.type === 'Polygon' ? computePolygonPerimeterKm(f.geometry) : 0,
          pointCount: f.geometry.type === 'Polygon' ? (f.geometry.coordinates[0]?.length ?? 0) : 0,
        }))
      );
      triggerDownload(blob, `${slug}_shapefile.zip`);
      return;
    }
    const pts = result.features
      .filter((f) => f.geometry.type === 'Point')
      .map((f, idx) => ({
        name: getFeatureLabel(f, idx),
        category: String(f.properties._gpOperation ?? result.operation),
        lat: f.geometry.type === 'Point' ? f.geometry.coordinates[1] : 0,
        lon: f.geometry.type === 'Point' ? f.geometry.coordinates[0] : 0,
        elevationM: 0,
        districtName: String(f.properties.joined_zone_name ?? f.properties.district ?? 'Tanzania'),
        regionName: String(f.properties.region ?? 'Tanzania'),
        notes: String(f.properties._gpClippedZone ?? f.properties._gpIntersectZones ?? ''),
      }));
    if (pts.length > 0) {
      const blob = await exportPointsAsShapefileZip(slug, pts);
      triggerDownload(blob, `${slug}_points_shp.zip`);
    } else {
      handleExportGeoJson();
    }
  };

  const handleExportExcel = async () => {
    if (!result) return;
    const slug = result.outputName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'gp-output';
    if (result.matrixRows && result.matrixRows.length > 0) {
      const blob = await buildSimpleXlsxBlob(
        'Distance Matrix',
        ['From Site', 'Nearest Target', 'Geodesic Distance (km)', 'Compass Bearing (°)'],
        result.matrixRows.map((r) => [r.fromName, r.toName, r.distanceKm, r.bearingDeg])
      );
      triggerDownload(blob, `${slug}.xlsx`);
      return;
    }
    const keys = Array.from(
      new Set(result.features.flatMap((f) => Object.keys(f.properties ?? {})))
    ).slice(0, 18);
    const headers = ['Feature Name', 'Geometry Type', ...keys];
    const rows = result.features.map((f, idx) => [
      getFeatureLabel(f, idx),
      f.geometry.type,
      ...keys.map((k) => {
        const val = f.properties?.[k];
        return typeof val === 'number' ? val : String(val ?? '');
      }),
    ]);
    const blob = await buildSimpleXlsxBlob('Geoprocessing Output', headers, rows);
    triggerDownload(blob, `${slug}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Operations Palette */}
        <div className="lg:col-span-4 bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-white">Vector Geoprocessing Tools</h3>
              <p className="text-[11px] text-slate-400">100% local in-browser spatial engine · zero egress</p>
            </div>
          </div>
          <div className="space-y-1.5">
            {OPERATIONS.map((op) => {
              const Icon = op.icon;
              const active = op.id === operation;
              return (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => {
                    setOperation(op.id);
                    setResult(null);
                    setStatusMsg(null);
                  }}
                  className={`w-full text-left p-2.5 rounded-lg border transition-colors ${
                    active
                      ? 'bg-emerald-950/60 border-emerald-500/70 text-emerald-100'
                      : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Icon className={`w-3.5 h-3.5 ${active ? 'text-emerald-400' : 'text-slate-400'}`} />
                    <span>{op.label}</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-snug">{op.shortDesc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Parameters & Results */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-white">{activeOpMeta.label}</h3>
                <p className="text-xs text-slate-400">{activeOpMeta.shortDesc}</p>
              </div>
              <button
                type="button"
                onClick={handleRun}
                disabled={activeDatasets.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" />
                Run Tool Locally
              </button>
            </div>

            {activeDatasets.length === 0 ? (
              <div className="p-4 rounded-lg bg-amber-950/30 border border-amber-800/50 text-amber-200 text-xs">
                No visible uploaded GIS datasets active. Import or unhide a CSV, Excel, GeoJSON, KML, GPX, or Shapefile in <strong>Datasets &amp; Imports</strong> to run vector geoprocessing operations.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                    Input Layer A
                  </label>
                  <select
                    value={resolvedLayerA?.id ?? ''}
                    onChange={(e) => setLayerAId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    {activeDatasets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.featureCount} features)
                      </option>
                    ))}
                  </select>
                </div>

                {activeOpMeta.needsLayerB && (
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                      Target / Secondary Layer B
                    </label>
                    <select
                      value={resolvedLayerB?.id ?? ''}
                      onChange={(e) => setLayerBId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                    >
                      {activeDatasets.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.featureCount} features)
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {activeOpMeta.needsMask && (
                  <>
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                        Polygon Mask / Zone Source
                      </label>
                      <select
                        value={maskSource}
                        onChange={(e) =>
                          setMaskSource(e.target.value as 'protected-areas' | 'districts' | 'dataset')
                        }
                        className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                      >
                        <option value="protected-areas">
                          Tanzania Protected Reserves ({protectedAreas.length} zones)
                        </option>
                        <option value="districts">
                          Tanzania Districts ({districts.length} boundaries)
                        </option>
                        <option value="dataset">
                          Uploaded Polygon Dataset ({polygonDatasets.length} available)
                        </option>
                      </select>
                    </div>
                    {maskSource === 'dataset' && (
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                          Select Mask Polygon Layer
                        </label>
                        <select
                          value={maskDatasetId || polygonDatasets[0]?.id || ''}
                          onChange={(e) => setMaskDatasetId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                        >
                          {polygonDatasets.length === 0 ? (
                            <option value="">No polygon datasets uploaded</option>
                          ) : (
                            polygonDatasets.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name} ({d.featureCount} features)
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {statusMsg && (
              <div className="px-3 py-2 rounded-lg bg-emerald-950/40 border border-emerald-700/50 text-xs text-emerald-200">
                {statusMsg}
              </div>
            )}
          </div>

          {result && (
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <div>
                  <h4 className="text-sm font-semibold text-white">{result.outputName}</h4>
                  <div className="flex flex-wrap gap-3 mt-1 text-[11px] text-slate-300">
                    <span>Input: <strong>{result.metrics.inputCount}</strong></span>
                    <span>Output: <strong className="text-emerald-400">{result.metrics.outputCount}</strong></span>
                    {result.metrics.totalAreaKm2 !== undefined && (
                      <span>Total Area: <strong>{result.metrics.totalAreaKm2.toLocaleString()} km²</strong></span>
                    )}
                    {result.metrics.avgDistanceKm !== undefined && (
                      <span>Avg Distance: <strong>{result.metrics.avgDistanceKm} km</strong></span>
                    )}
                    {result.metrics.maxDistanceKm !== undefined && (
                      <span>Max Distance: <strong>{result.metrics.maxDistanceKm} km</strong></span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleSaveToLayers}
                    disabled={saving || result.features.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    {saving ? 'Saving…' : 'Save as Map Layer'}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportGeoJson}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    GeoJSON
                  </button>
                  <button
                    type="button"
                    onClick={handleExportShapefile}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Shapefile ZIP
                  </button>
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Excel (.xlsx)
                  </button>
                </div>
              </div>

              {result.matrixRows && result.matrixRows.length > 0 ? (
                <div className="overflow-x-auto max-h-72 overflow-y-auto border border-slate-800 rounded-lg">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-950 text-slate-400 sticky top-0">
                      <tr>
                        <th className="px-3 py-2">From Site</th>
                        <th className="px-3 py-2">Nearest Target</th>
                        <th className="px-3 py-2 text-right">Distance (km)</th>
                        <th className="px-3 py-2 text-right">Bearing</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80 text-slate-200">
                      {result.matrixRows.slice(0, 100).map((row, i) => (
                        <tr key={i} className="hover:bg-slate-800/40">
                          <td className="px-3 py-1.5 font-medium">{row.fromName}</td>
                          <td className="px-3 py-1.5">{row.toName}</td>
                          <td className="px-3 py-1.5 text-right font-mono text-emerald-300">{row.distanceKm} km</td>
                          <td className="px-3 py-1.5 text-right font-mono text-slate-400">{row.bearingDeg}°</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto max-h-72 overflow-y-auto border border-slate-800 rounded-lg">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-950 text-slate-400 sticky top-0">
                      <tr>
                        <th className="px-3 py-2">#</th>
                        <th className="px-3 py-2">Feature</th>
                        <th className="px-3 py-2">Geometry</th>
                        <th className="px-3 py-2">Spatial Attributes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80 text-slate-200">
                      {result.features.slice(0, 100).map((feat, idx) => {
                        const summaryAttrs = Object.entries(feat.properties ?? {})
                          .filter(([k]) => !k.startsWith('_raw'))
                          .slice(0, 5)
                          .map(([k, v]) => `${k}: ${String(v)}`)
                          .join(' · ');
                        return (
                          <tr key={idx} className="hover:bg-slate-800/40">
                            <td className="px-3 py-1.5 text-slate-500">{idx + 1}</td>
                            <td className="px-3 py-1.5 font-medium">{getFeatureLabel(feat, idx)}</td>
                            <td className="px-3 py-1.5 text-sky-300">{feat.geometry.type}</td>
                            <td className="px-3 py-1.5 text-slate-400 truncate max-w-md">{summaryAttrs}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
