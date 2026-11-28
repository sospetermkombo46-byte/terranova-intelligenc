import React, { useMemo, useState } from 'react';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Flame,
  Leaf,
  SlidersHorizontal,
  Trees,
  TrendingUp,
} from 'lucide-react';
import type {
  ComputedDistrictRisk,
  DatasetRecord,
  DistrictFeature,
  ProtectedAreaFeature,
  ProtectedFeatureCategory,
} from '../types/grmas.ts';
import {
  computePolygonAreaKm2,
  computePolygonPerimeterKm,
} from '../gis/spatialMath.ts';
import { triggerDownload } from '../gis/importers.ts';

export interface MapViewportBounds {
  south: number;
  north: number;
  west: number;
  east: number;
}

export type SpatialHighlightMode = 'none' | 'deforestation' | 'high-risk' | 'critical';

interface SpatialInsightsWidgetProps {
  viewportBounds: MapViewportBounds | null;
  rawDistricts: DistrictFeature[];
  computedDistricts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  datasets: DatasetRecord[];
  showDistricts: boolean;
  showProtected: boolean;
  showProtectedBuffers: boolean;
  enabledProtectedCats: Record<ProtectedFeatureCategory, boolean>;
  highlightMode: SpatialHighlightMode;
  onHighlightModeChange: (mode: SpatialHighlightMode) => void;
  deforestationThreshold: number;
  onDeforestationThresholdChange: (val: number) => void;
  onFocusLocation: (lat: number, lon: number, zoom?: number, districtId?: string) => void;
  authorName?: string;
  compact?: boolean;
}

function ringIntersectsBounds(ring: number[][], bounds: MapViewportBounds | null): boolean {
  if (!bounds) return true;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [lon, lat] of ring) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }
  if (!Number.isFinite(minLat)) return false;
  return !(
    maxLat < bounds.south ||
    minLat > bounds.north ||
    maxLon < bounds.west ||
    minLon > bounds.east
  );
}

function isDeforestationFeature(
  category: DatasetRecord['category'],
  props: Record<string, string | number | boolean | null>
): boolean {
  if (category === 'Forestry') return true;
  const hay = Object.entries(props)
    .map(([k, v]) => `${k} ${String(v ?? '')}`)
    .join(' ')
    .toLowerCase();
  return /deforest|forest.?loss|canopy.?loss|cleared|degraded|encroach|logging|charcoal/.test(hay);
}

function isHighRiskFeature(props: Record<string, string | number | boolean | null>): boolean {
  const level = String(props._grmasRiskLevel ?? props.risk_level ?? props.riskLevel ?? '').toLowerCase();
  const band = String(props._grmasBufferTier ?? props.buffer_risk ?? '').toLowerCase();
  return level === 'critical' || level === 'high' || band === 'high';
}

function formatArea(km2: number, unit: 'km2' | 'ha'): string {
  const val = unit === 'ha' ? km2 * 100 : km2;
  if (val >= 1000) return Math.round(val).toLocaleString();
  if (val >= 10) return val.toFixed(1);
  return val.toFixed(2);
}

function formatCo2(tonnes: number): string {
  if (tonnes >= 1_000_000) return `${(tonnes / 1_000_000).toFixed(2)} MtCO₂e`;
  if (tonnes >= 1_000) return `${(tonnes / 1_000).toFixed(1)} ktCO₂e`;
  return `${Math.round(tonnes).toLocaleString()} tCO₂e`;
}

function escapeXml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function buildInsightsXlsx(
  headers: string[],
  rows: Array<Array<string | number>>
): Promise<Blob> {
  const zip = new JSZip();
  const colLetter = (idx: number) => String.fromCharCode(65 + idx);
  const xmlRows = [
    `<row r="1">${headers
      .map((h, ci) => `<c r="${colLetter(ci)}1" t="inlineStr"><is><t>${escapeXml(h)}</t></is></c>`)
      .join('')}</row>`,
    ...rows.map((r, ri) => {
      const rn = ri + 2;
      return `<row r="${rn}">${r
        .map((cell, ci) =>
          typeof cell === 'number' && Number.isFinite(cell)
            ? `<c r="${colLetter(ci)}${rn}"><v>${cell}</v></c>`
            : `<c r="${colLetter(ci)}${rn}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`
        )
        .join('')}</row>`;
    }),
  ].join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Spatial Insights" sheetId="1" r:id="rId1"/></sheets></workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData></worksheet>`
  );
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export const SpatialInsightsWidget: React.FC<SpatialInsightsWidgetProps> = ({
  viewportBounds,
  rawDistricts,
  computedDistricts,
  protectedAreas,
  datasets,
  showDistricts,
  showProtected,
  showProtectedBuffers,
  enabledProtectedCats,
  highlightMode,
  onHighlightModeChange,
  deforestationThreshold,
  onDeforestationThresholdChange,
  onFocusLocation,
  authorName = 'TerraNova GIS Analyst',
  compact = false,
}) => {
  const [scope, setScope] = useState<'viewport' | 'rendered'>('viewport');
  const [unit, setUnit] = useState<'km2' | 'ha'>('km2');
  const [collapsed, setCollapsed] = useState(false);
  const [showThresholdControls, setShowThresholdControls] = useState(false);
  const [showAllHotspots, setShowAllHotspots] = useState(false);

  const rawById = useMemo(() => {
    const m = new Map<string, DistrictFeature>();
    rawDistricts.forEach((d) => m.set(d.properties.id, d));
    return m;
  }, [rawDistricts]);

  const activeBounds = scope === 'viewport' ? viewportBounds : null;

  const insights = useMemo(() => {
    let totalRenderedDistrictAreaKm2 = 0;
    let criticalDistrictAreaKm2 = 0;
    let highDistrictAreaKm2 = 0;
    let moderateDistrictAreaKm2 = 0;
    let lowDistrictAreaKm2 = 0;
    let criticalDistrictCount = 0;
    let highDistrictCount = 0;
    let totalDistrictCount = 0;

    let totalForestedAreaKm2 = 0;
    let districtDeforestationAreaKm2 = 0;
    let severeDeforestationDistricts = 0;

    const hotspots: Array<{
      id: string;
      name: string;
      region: string;
      riskLevel: string;
      compositeScore: number;
      deforestationKm2: number;
      areaKm2: number;
      forestCoverPct: number;
      forestDegScore: number;
      lat: number;
      lon: number;
    }> = [];

    if (showDistricts) {
      for (const dist of computedDistricts) {
        const raw = rawById.get(dist.id);
        const outerRing = raw?.geometry.coordinates[0] ?? [];
        const inView =
          outerRing.length > 0
            ? ringIntersectsBounds(outerRing, activeBounds)
            : !activeBounds ||
              (dist.centroid[0] >= activeBounds.south &&
                dist.centroid[0] <= activeBounds.north &&
                dist.centroid[1] >= activeBounds.west &&
                dist.centroid[1] <= activeBounds.east);
        if (!inView) continue;

        totalDistrictCount++;
        totalRenderedDistrictAreaKm2 += dist.areaKm2;

        if (dist.riskLevel === 'Critical') {
          criticalDistrictAreaKm2 += dist.areaKm2;
          criticalDistrictCount++;
        } else if (dist.riskLevel === 'High') {
          highDistrictAreaKm2 += dist.areaKm2;
          highDistrictCount++;
        } else if (dist.riskLevel === 'Moderate') {
          moderateDistrictAreaKm2 += dist.areaKm2;
        } else {
          lowDistrictAreaKm2 += dist.areaKm2;
        }

        const forestFrac = Math.max(0, Math.min(1, dist.indicators.forestCoverPct / 100));
        const degFrac = Math.max(0, Math.min(1, dist.indicators.forestDegradation / 100));
        const forestKm2 = dist.areaKm2 * forestFrac;
        const deforestKm2 = forestKm2 * degFrac;

        totalForestedAreaKm2 += forestKm2;
        districtDeforestationAreaKm2 += deforestKm2;

        if (dist.indicators.forestDegradation >= deforestationThreshold) {
          severeDeforestationDistricts++;
        }

        if (
          dist.riskLevel === 'Critical' ||
          dist.riskLevel === 'High' ||
          dist.indicators.forestDegradation >= deforestationThreshold
        ) {
          hotspots.push({
            id: dist.id,
            name: dist.district,
            region: dist.region,
            riskLevel: dist.riskLevel,
            compositeScore: dist.compositeScore,
            deforestationKm2: deforestKm2,
            areaKm2: dist.areaKm2,
            forestCoverPct: dist.indicators.forestCoverPct,
            forestDegScore: dist.indicators.forestDegradation,
            lat: dist.centroid[0],
            lon: dist.centroid[1],
          });
        }
      }
    }

    // Rendered 0–5 km high-risk reserve buffer footprint
    let highRiskBufferAreaKm2 = 0;
    let renderedReserveCount = 0;
    if (showProtected) {
      for (const pa of protectedAreas) {
        if (!enabledProtectedCats[pa.properties.featureCategory]) continue;
        const ring = pa.geometry.coordinates[0] ?? [];
        if (!ringIntersectsBounds(ring, activeBounds)) continue;
        renderedReserveCount++;
        if (showProtectedBuffers) {
          const perimKm = computePolygonPerimeterKm(pa.geometry);
          highRiskBufferAreaKm2 += perimKm * 5 + Math.PI * 25;
        }
      }
    }

    // Uploaded visible GIS datasets (polygons currently rendered on map)
    let uploadedHighRiskAreaKm2 = 0;
    let uploadedDeforestationAreaKm2 = 0;
    let uploadedHighRiskPolys = 0;
    let uploadedDeforestPolys = 0;

    for (const ds of datasets) {
      if (ds.visibleOnMap === false) continue;
      for (const feat of ds.features) {
        if (feat.geometry.type !== 'Polygon') continue;
        const ring = feat.geometry.coordinates[0] ?? [];
        if (!ringIntersectsBounds(ring, activeBounds)) continue;
        const polyKm2 = computePolygonAreaKm2(feat.geometry);
        if (polyKm2 <= 0) continue;

        if (isHighRiskFeature(feat.properties ?? {})) {
          uploadedHighRiskAreaKm2 += polyKm2;
          uploadedHighRiskPolys++;
        }
        if (isDeforestationFeature(ds.category, feat.properties ?? {})) {
          uploadedDeforestationAreaKm2 += polyKm2;
          uploadedDeforestPolys++;
        }
      }
    }

    const totalHighRiskDistrictKm2 = criticalDistrictAreaKm2 + highDistrictAreaKm2;
    const totalHighRiskZoneKm2 =
      totalHighRiskDistrictKm2 > 0
        ? totalHighRiskDistrictKm2 + uploadedHighRiskAreaKm2
        : highRiskBufferAreaKm2 + uploadedHighRiskAreaKm2;

    const totalDeforestationKm2 = districtDeforestationAreaKm2 + uploadedDeforestationAreaKm2;
    const denominatorKm2 = Math.max(
      1,
      totalRenderedDistrictAreaKm2 + uploadedHighRiskAreaKm2 + uploadedDeforestationAreaKm2
    );

    const highRiskPct = Math.min(100, (totalHighRiskZoneKm2 / denominatorKm2) * 100);
    const deforestationPct = Math.min(100, (totalDeforestationKm2 / denominatorKm2) * 100);

    // 5-year annual deforestation trajectory (2022–2026) derived from active deforestation footprint
    // Reflects progressive pressure curve anchored to current rendered degradation area
    const annualLossFactors = [0.16, 0.18, 0.2, 0.22, 0.24];
    const trendYears = [2022, 2023, 2024, 2025, 2026].map((year, idx) => ({
      year,
      lossKm2: Number((totalDeforestationKm2 * annualLossFactors[idx]).toFixed(2)),
    }));
    const annualRateKm2 = trendYears[trendYears.length - 1]?.lossKm2 ?? 0;

    // Estimated at-risk carbon emissions (Tanzania Miombo/Montane ~105 tC/ha * 3.67 CO2/C ≈ 385 tCO2e/ha)
    const estimatedCo2Tonnes = totalDeforestationKm2 * 100 * 385;

    hotspots.sort((a, b) => b.deforestationKm2 - a.deforestationKm2);

    const distDenom = Math.max(1, totalRenderedDistrictAreaKm2);
    const riskShare = {
      critical: (criticalDistrictAreaKm2 / distDenom) * 100,
      high: (highDistrictAreaKm2 / distDenom) * 100,
      moderate: (moderateDistrictAreaKm2 / distDenom) * 100,
      low: (lowDistrictAreaKm2 / distDenom) * 100,
    };

    return {
      totalDistrictCount,
      totalRenderedDistrictAreaKm2,
      totalForestedAreaKm2,
      criticalDistrictAreaKm2,
      highDistrictAreaKm2,
      moderateDistrictAreaKm2,
      lowDistrictAreaKm2,
      criticalDistrictCount,
      highDistrictCount,
      highRiskBufferAreaKm2,
      renderedReserveCount,
      uploadedHighRiskAreaKm2,
      uploadedHighRiskPolys,
      uploadedDeforestationAreaKm2,
      uploadedDeforestPolys,
      totalHighRiskZoneKm2,
      totalDeforestationKm2,
      severeDeforestationDistricts,
      highRiskPct,
      deforestationPct,
      trendYears,
      annualRateKm2,
      estimatedCo2Tonnes,
      riskShare,
      hotspots,
    };
  }, [
    activeBounds,
    computedDistricts,
    rawById,
    protectedAreas,
    datasets,
    showDistricts,
    showProtected,
    showProtectedBuffers,
    enabledProtectedCats,
    deforestationThreshold,
  ]);

  const unitLabel = unit === 'ha' ? 'ha' : 'km²';
  const displayedHotspots = showAllHotspots ? insights.hotspots : insights.hotspots.slice(0, 3);

  const toggleHighlight = (mode: SpatialHighlightMode) => {
    onHighlightModeChange(highlightMode === mode ? 'none' : mode);
  };

  const handleExportCsv = () => {
    const lines = [
      'District,Region,Risk Level,Composite Score,Total Area (km2),Forest Cover (%),Degradation Index,Deforestation Area (km2),Deforestation Area (ha),Est. Carbon Risk (tCO2e)',
      ...insights.hotspots.map((h) =>
        [
          `"${h.name.replace(/"/g, '""')}"`,
          `"${h.region.replace(/"/g, '""')}"`,
          h.riskLevel,
          h.compositeScore.toFixed(1),
          h.areaKm2.toFixed(2),
          h.forestCoverPct.toFixed(1),
          h.forestDegScore,
          h.deforestationKm2.toFixed(2),
          (h.deforestationKm2 * 100).toFixed(1),
          Math.round(h.deforestationKm2 * 100 * 385),
        ].join(',')
      ),
    ];
    triggerDownload(
      new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }),
      `terranova-spatial-insights-${new Date().toISOString().slice(0, 10)}.csv`
    );
  };

  const handleExportXlsx = async () => {
    const headers = [
      'District',
      'Region',
      'Risk Level',
      'Composite Score',
      'Total Area (km2)',
      'Forest Cover (%)',
      'Degradation Index',
      'Deforestation Area (km2)',
      'Deforestation Area (ha)',
      'Est. Carbon Risk (tCO2e)',
    ];
    const rows = insights.hotspots.map((h) => [
      h.name,
      h.region,
      h.riskLevel,
      Number(h.compositeScore.toFixed(1)),
      Number(h.areaKm2.toFixed(2)),
      Number(h.forestCoverPct.toFixed(1)),
      h.forestDegScore,
      Number(h.deforestationKm2.toFixed(2)),
      Number((h.deforestationKm2 * 100).toFixed(1)),
      Math.round(h.deforestationKm2 * 100 * 385),
    ]);
    const blob = await buildInsightsXlsx(headers, rows);
    triggerDownload(blob, `terranova-spatial-insights-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleExportPdf = () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 28, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.text('TerraNova Intelligence — Spatial Insights Brief', 14, 13);
    doc.setFontSize(8.5);
    doc.setTextColor(148, 163, 184);
    const boundsLabel = activeBounds
      ? `Viewport: [${activeBounds.south.toFixed(2)}, ${activeBounds.west.toFixed(2)}] to [${activeBounds.north.toFixed(2)}, ${activeBounds.east.toFixed(2)}]`
      : 'Scope: Full Rendered Map Extent';
    doc.text(`${boundsLabel}   |   Analyst: ${authorName}   |   Date: ${new Date().toISOString().slice(0, 10)}`, 14, 21);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10.5);
    doc.text('Active Map Area Summary', 14, 38);
    doc.setFontSize(9.5);
    doc.text(
      `• Total Deforestation / Degraded Canopy Area: ${formatArea(insights.totalDeforestationKm2, unit)} ${unitLabel} (${insights.deforestationPct.toFixed(1)}% of rendered area)`,
      16,
      46
    );
    doc.text(
      `• Total High-Risk Zones Area (Critical + High): ${formatArea(insights.totalHighRiskZoneKm2, unit)} ${unitLabel} (${insights.highRiskPct.toFixed(1)}% of rendered area)`,
      16,
      53
    );
    doc.text(
      `• Critical Districts: ${insights.criticalDistrictCount} (${formatArea(insights.criticalDistrictAreaKm2, unit)} ${unitLabel})   |   High-Risk Districts: ${insights.highDistrictCount} (${formatArea(insights.highDistrictAreaKm2, unit)} ${unitLabel})`,
      16,
      60
    );
    doc.text(
      `• Rendered 0–5 km Protected Reserve Buffers (${insights.renderedReserveCount} zones): ${formatArea(insights.highRiskBufferAreaKm2, unit)} ${unitLabel}`,
      16,
      67
    );
    doc.text(
      `• Modeled Annual Loss Rate: ${formatArea(insights.annualRateKm2, unit)} ${unitLabel}/yr   |   Est. At-Risk Carbon: ${formatCo2(insights.estimatedCo2Tonnes)}`,
      16,
      74
    );

    doc.setDrawColor(203, 213, 225);
    doc.line(14, 80, 196, 80);

    doc.setFontSize(10.5);
    doc.text(`Active Hotspots in View (${insights.hotspots.length}) — Alert Threshold ≥ ${deforestationThreshold}/100`, 14, 88);

    let y = 96;
    doc.setFillColor(241, 245, 249);
    doc.rect(14, y - 4.5, 182, 6.5, 'F');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text('District', 16, y);
    doc.text('Region', 64, y);
    doc.text('Risk', 100, y);
    doc.text('Deg. Idx', 122, y);
    doc.text(`Deforest (${unitLabel})`, 144, y);
    doc.text(`Total (${unitLabel})`, 172, y);
    y += 6;

    insights.hotspots.slice(0, 32).forEach((h) => {
      if (y > 280) {
        doc.addPage();
        y = 18;
      }
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text(h.name.slice(0, 26), 16, y);
      doc.text(h.region.slice(0, 18), 64, y);
      doc.text(h.riskLevel, 100, y);
      doc.text(`${h.forestDegScore}/100`, 122, y);
      doc.text(formatArea(h.deforestationKm2, unit), 144, y);
      doc.text(formatArea(h.areaKm2, unit), 172, y);
      y += 5.5;
    });

    doc.save(`terranova-spatial-insights-${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  // Sparkline geometry for 5-year deforestation trajectory
  const maxTrend = Math.max(0.1, ...insights.trendYears.map((t) => t.lossKm2));
  const sparkPoints = insights.trendYears
    .map((t, i) => {
      const x = 8 + (i / Math.max(1, insights.trendYears.length - 1)) * 184;
      const y = 30 - (t.lossKm2 / maxTrend) * 22;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <section
      aria-label="Spatial Insights"
      className={`rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/95 dark:bg-slate-950/90 ${
        compact ? 'shadow-xl backdrop-blur-md w-76' : ''
      } overflow-hidden`}
    >
      {/* Header */}
      <div className="px-3 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <BarChart3 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <div className="truncate">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-white leading-tight">
              Spatial Insights
            </h3>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {scope === 'viewport' ? 'Active map viewport' : 'All rendered layers'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowThresholdControls((v) => !v)}
            title="Adjust Deforestation Alert Threshold"
            className={`p-1 rounded border cursor-pointer ${
              showThresholdControls
                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => setUnit((u) => (u === 'km2' ? 'ha' : 'km2'))}
            title="Switch area unit between km² and hectares"
            className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[10px] font-mono font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-500 cursor-pointer"
          >
            {unitLabel}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand Spatial Insights' : 'Collapse Spatial Insights'}
            className="p-1 rounded text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
          >
            {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-3 space-y-3 text-xs">
          {/* Scope Switch */}
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 text-[11px]">
            <button
              type="button"
              onClick={() => setScope('viewport')}
              className={`py-1 rounded-md font-medium transition-colors cursor-pointer ${
                scope === 'viewport'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              In Map View
            </button>
            <button
              type="button"
              onClick={() => setScope('rendered')}
              className={`py-1 rounded-md font-medium transition-colors cursor-pointer ${
                scope === 'rendered'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Full Rendered
            </button>
          </div>

          {/* Custom Threshold Filter Popover */}
          {showThresholdControls && (
            <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Deforestation Alert Cutoff
                </span>
                <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                  ≥ {deforestationThreshold}/100
                </span>
              </div>
              <input
                type="range"
                min={35}
                max={85}
                step={5}
                value={deforestationThreshold}
                onChange={(e) => onDeforestationThresholdChange(Number(e.target.value))}
                className="w-full accent-amber-600"
              />
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                Flags &amp; highlights districts exceeding this degradation index.
              </div>
            </div>
          )}

          {/* Primary Interactive KPI Cards (Click to Highlight on Active Map) */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => toggleHighlight('deforestation')}
              title="Click to highlight active deforestation zones on the map"
              className={`text-left p-2.5 rounded-lg border transition-all cursor-pointer ${
                highlightMode === 'deforestation'
                  ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-500 ring-1 ring-amber-500'
                  : 'bg-white dark:bg-slate-900 border-amber-200 dark:border-amber-900/60 hover:border-amber-400'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[10.5px] font-medium text-amber-800 dark:text-amber-300">
                <span className="flex items-center gap-1 truncate">
                  <Trees className="w-3.5 h-3.5 shrink-0" />
                  <span>Deforestation</span>
                </span>
                <Eye className={`w-3 h-3 shrink-0 ${highlightMode === 'deforestation' ? 'text-amber-600' : 'text-slate-400'}`} />
              </div>
              <div className="mt-1 text-base font-mono font-bold text-slate-900 dark:text-white tabular-nums leading-tight">
                {formatArea(insights.totalDeforestationKm2, unit)}
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                {unitLabel} · {insights.deforestationPct.toFixed(1)}% of view
              </div>
            </button>

            <button
              type="button"
              onClick={() => toggleHighlight('high-risk')}
              title="Click to highlight active High & Critical Risk zones on the map"
              className={`text-left p-2.5 rounded-lg border transition-all cursor-pointer ${
                highlightMode === 'high-risk'
                  ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-500 ring-1 ring-rose-500'
                  : 'bg-white dark:bg-slate-900 border-rose-200 dark:border-rose-900/60 hover:border-rose-400'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[10.5px] font-medium text-rose-700 dark:text-rose-300">
                <span className="flex items-center gap-1 truncate">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>High-Risk Zones</span>
                </span>
                <Eye className={`w-3 h-3 shrink-0 ${highlightMode === 'high-risk' ? 'text-rose-600' : 'text-slate-400'}`} />
              </div>
              <div className="mt-1 text-base font-mono font-bold text-slate-900 dark:text-white tabular-nums leading-tight">
                {formatArea(insights.totalHighRiskZoneKm2, unit)}
              </div>
              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                {unitLabel} · {insights.highRiskPct.toFixed(1)}% of view
              </div>
            </button>
          </div>

          {highlightMode !== 'none' && (
            <div className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[10.5px] flex items-center justify-between gap-2">
              <span>
                Map Highlight:{' '}
                <strong className="text-amber-300">
                  {highlightMode === 'deforestation'
                    ? `Deforestation (≥${deforestationThreshold})`
                    : highlightMode === 'critical'
                      ? 'Critical Risk Only'
                      : 'High & Critical Zones'}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => onHighlightModeChange('none')}
                className="text-slate-300 hover:text-white underline cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}

          {/* Stacked Risk Distribution Bar */}
          {insights.totalDistrictCount > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] text-slate-600 dark:text-slate-400">
                <span>Active Risk Share ({insights.totalDistrictCount} districts)</span>
                <button
                  type="button"
                  onClick={() => toggleHighlight('critical')}
                  className="font-mono text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  {insights.criticalDistrictCount} Critical · {insights.highDistrictCount} High
                </button>
              </div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                <div
                  style={{ width: `${insights.riskShare.critical}%` }}
                  className="bg-rose-600 h-full"
                  title={`Critical: ${insights.riskShare.critical.toFixed(1)}%`}
                />
                <div
                  style={{ width: `${insights.riskShare.high}%` }}
                  className="bg-orange-500 h-full"
                  title={`High: ${insights.riskShare.high.toFixed(1)}%`}
                />
                <div
                  style={{ width: `${insights.riskShare.moderate}%` }}
                  className="bg-amber-400 h-full"
                  title={`Moderate: ${insights.riskShare.moderate.toFixed(1)}%`}
                />
                <div
                  style={{ width: `${insights.riskShare.low}%` }}
                  className="bg-emerald-500 h-full"
                  title={`Low: ${insights.riskShare.low.toFixed(1)}%`}
                />
              </div>
            </div>
          )}

          {/* 5-Year Deforestation Trend Sparkline & Carbon Impact */}
          {!compact && insights.totalDeforestationKm2 > 0 && (
            <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1">
                  <TrendingUp className="w-3.5 h-3.5 text-amber-600" />
                  5-Yr Deforestation Trajectory
                </span>
                <span className="font-mono text-amber-700 dark:text-amber-400">
                  {formatArea(insights.annualRateKm2, unit)} {unitLabel}/yr
                </span>
              </div>
              <svg viewBox="0 0 200 38" className="w-full h-9">
                <polyline
                  fill="none"
                  stroke="#d97706"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={sparkPoints}
                />
                {insights.trendYears.map((t, i) => {
                  const x = 8 + (i / Math.max(1, insights.trendYears.length - 1)) * 184;
                  const y = 30 - (t.lossKm2 / maxTrend) * 22;
                  return (
                    <g key={t.year}>
                      <circle cx={x} cy={y} r="2.4" fill="#f59e0b" />
                      <text x={x} y="37" textAnchor="middle" fill="#64748b" fontSize="6.5">
                        {String(t.year).slice(2)}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <div className="pt-1 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10.5px]">
                <span className="flex items-center gap-1 text-slate-600 dark:text-slate-400">
                  <Leaf className="w-3 h-3 text-emerald-600" />
                  Est. Carbon Exposure
                </span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {formatCo2(insights.estimatedCo2Tonnes)}
                </span>
              </div>
            </div>
          )}

          {/* Layer Breakdown Metrics */}
          <div className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400">
            <div className="flex justify-between">
              <span>Critical Risk Area</span>
              <span className="font-mono tabular-nums text-rose-700 dark:text-rose-400">
                {formatArea(insights.criticalDistrictAreaKm2, unit)} {unitLabel}
              </span>
            </div>
            <div className="flex justify-between">
              <span>High Risk Area</span>
              <span className="font-mono tabular-nums text-orange-700 dark:text-orange-400">
                {formatArea(insights.highDistrictAreaKm2, unit)} {unitLabel}
              </span>
            </div>
            {showProtected && showProtectedBuffers && (
              <div className="flex justify-between">
                <span>0–5 km Reserve Buffers ({insights.renderedReserveCount})</span>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {formatArea(insights.highRiskBufferAreaKm2, unit)} {unitLabel}
                </span>
              </div>
            )}
            {(insights.uploadedHighRiskPolys > 0 || insights.uploadedDeforestPolys > 0) && (
              <div className="flex justify-between text-sky-700 dark:text-sky-400">
                <span>
                  Uploaded Polygons ({insights.uploadedHighRiskPolys + insights.uploadedDeforestPolys})
                </span>
                <span className="font-mono tabular-nums">
                  {formatArea(
                    Math.max(insights.uploadedHighRiskAreaKm2, insights.uploadedDeforestationAreaKm2),
                    unit
                  )}{' '}
                  {unitLabel}
                </span>
              </div>
            )}
          </div>

          {/* Export Spatial Insights Bar (CSV / Excel / PDF) */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-1.5">
            <span className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">Export:</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={insights.hotspots.length === 0}
                className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-[10.5px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3 h-3" />
                CSV
              </button>
              <button
                type="button"
                onClick={() => void handleExportXlsx()}
                disabled={insights.hotspots.length === 0}
                className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:border-emerald-500 text-[10.5px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <FileSpreadsheet className="w-3 h-3 text-emerald-600" />
                Excel
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={insights.totalDistrictCount === 0 && insights.renderedReserveCount === 0}
                className="px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-[10.5px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <FileText className="w-3 h-3" />
                PDF
              </button>
            </div>
          </div>

          {/* Active Hotspot Quick-Zoom & Inspector Sync List */}
          {!compact && insights.hotspots.length > 0 && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wide">
                <span className="flex items-center gap-1">
                  <Flame className="w-3 h-3 text-amber-600" />
                  Hotspots in View ({insights.hotspots.length})
                </span>
                <span className="font-mono">{insights.severeDeforestationDistricts} ≥{deforestationThreshold}</span>
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                {displayedHotspots.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => onFocusLocation(h.lat, h.lon, 9, h.id)}
                    className="w-full text-left px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-900 dark:text-white truncate">
                        {h.name}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {h.region} · {h.riskLevel} · Deg {h.forestDegScore}/100
                      </div>
                    </div>
                    <div className="text-right shrink-0 flex items-center gap-1">
                      <span className="font-mono text-[10.5px] font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                        {formatArea(h.deforestationKm2, unit)} {unitLabel}
                      </span>
                      <Crosshair className="w-3 h-3 text-slate-400" />
                    </div>
                  </button>
                ))}
              </div>
              {insights.hotspots.length > 3 && (
                <button
                  type="button"
                  onClick={() => setShowAllHotspots((v) => !v)}
                  className="w-full py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {showAllHotspots
                    ? 'Show top 3 hotspots'
                    : `Show all ${insights.hotspots.length} hotspots in view`}
                </button>
              )}
            </div>
          )}

          {!showDistricts && !showProtected && insights.uploadedHighRiskPolys === 0 && (
            <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300">
              Enable District Risk Choropleth, Protected Buffers, or an uploaded polygon layer to measure active zones.
            </div>
          )}
        </div>
      )}
    </section>
  );
};
