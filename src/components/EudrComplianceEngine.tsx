import React, { useMemo, useState } from 'react';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  GeoPolygonGeometry,
  ProtectedAreaFeature,
} from '../types/grmas.ts';
import {
  computePolygonAreaKm2,
  findDistrictForPoint,
  isPointInPolygon as pointInPolygon,
  minDistanceToPolygonKm,
} from '../gis/spatialMath.ts';
import {
  extractFeatureRepresentativePoint,
  getFeatureLabel,
  hasPolygonSelfIntersection,
} from '../gis/geoprocessingEngine.ts';
import { triggerDownload } from '../gis/importers.ts';

interface EudrComplianceEngineProps {
  datasets: DatasetRecord[];
  protectedAreas: ProtectedAreaFeature[];
  districts: DistrictFeature[];
  authorName: string;
}

type ComplianceStatus = 'Compliant' | 'Caution' | 'Non-Compliant';

interface AuditedPlotRow {
  index: number;
  name: string;
  geometryType: string;
  district: string;
  lat: number;
  lon: number;
  areaHa: number;
  precisionDecimals: number;
  ringClosed: boolean;
  selfIntersecting: boolean;
  nearestReserve: string;
  distanceKm: number;
  bufferBand: 'Inside Reserve' | '0–1 km Critical' | '1–5 km High Caution' | '5–10 km Moderate' | '>10 km Clear';
  status: ComplianceStatus;
  issues: string[];
  feature: DatasetFeature;
}

function countDecimals(num: number): number {
  const s = String(num);
  const idx = s.indexOf('.');
  return idx >= 0 ? s.length - idx - 1 : 0;
}

function escapeXml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function exportAuditXlsx(datasetName: string, rows: AuditedPlotRow[]): Promise<Blob> {
  const zip = new JSZip();
  const headers = [
    'Plot #',
    'Producer / Plot Name',
    'District',
    'Geometry',
    'Latitude',
    'Longitude',
    'Area (ha)',
    'Coord Precision (dec)',
    'Nearest Protected Zone',
    'Reserve Distance (km)',
    'Buffer Band',
    'EUDR Verdict',
    'Audit Findings',
  ];
  const colLetter = (idx: number) => String.fromCharCode(65 + idx);
  const xmlRows = [
    `<row r="1">${headers
      .map((h, ci) => `<c r="${colLetter(ci)}1" t="inlineStr"><is><t>${escapeXml(h)}</t></is></c>`)
      .join('')}</row>`,
    ...rows.map((r, ri) => {
      const rn = ri + 2;
      const vals: Array<string | number> = [
        r.index,
        r.name,
        r.district,
        r.geometryType,
        Number(r.lat.toFixed(6)),
        Number(r.lon.toFixed(6)),
        Number(r.areaHa.toFixed(2)),
        r.precisionDecimals,
        r.nearestReserve,
        Number(r.distanceKm.toFixed(2)),
        r.bufferBand,
        r.status,
        r.issues.length > 0 ? r.issues.join('; ') : 'Passed all geometry & reserve checks',
      ];
      return `<row r="${rn}">${vals
        .map((v, ci) =>
          typeof v === 'number' && Number.isFinite(v)
            ? `<c r="${colLetter(ci)}${rn}"><v>${v}</v></c>`
            : `<c r="${colLetter(ci)}${rn}" t="inlineStr"><is><t>${escapeXml(v)}</t></is></c>`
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
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="EUDR Audit" sheetId="1" r:id="rId1"/></sheets></workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData></worksheet>`
  );
  void datasetName;
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export const EudrComplianceEngine: React.FC<EudrComplianceEngineProps> = ({
  datasets,
  protectedAreas,
  districts,
  authorName,
}) => {
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>(datasets[0]?.id ?? '');
  const [customGeofenceId, setCustomGeofenceId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ComplianceStatus>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const polygonDatasets = useMemo(
    () => datasets.filter((d) => d.features.some((f) => f.geometry.type === 'Polygon')),
    [datasets]
  );

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId) ?? datasets[0] ?? null,
    [datasets, selectedDatasetId]
  );

  const customGeofences = useMemo(() => {
    const ds = polygonDatasets.find((d) => d.id === customGeofenceId);
    if (!ds) return [];
    return ds.features
      .filter((f): f is DatasetFeature & { geometry: GeoPolygonGeometry } => f.geometry.type === 'Polygon')
      .map((f, idx) => ({
        name: `${ds.name}: ${getFeatureLabel(f, idx)}`,
        geometry: f.geometry,
      }));
  }, [polygonDatasets, customGeofenceId]);

  const auditedRows = useMemo<AuditedPlotRow[]>(() => {
    if (!activeDataset) return [];
    const screeningZones = [
      ...protectedAreas.map((pa) => ({ name: pa.properties.name, geometry: pa.geometry })),
      ...customGeofences,
    ];

    return activeDataset.features.map((feat, idx) => {
      const name = getFeatureLabel(feat, idx);
      const rep = extractFeatureRepresentativePoint(feat) ?? [-6.369, 34.8888];
      const [lat, lon] = rep;
      const distMatch = findDistrictForPoint(lat, lon, districts);
      const district = distMatch.district
        ? `${distMatch.district.properties.district} (${distMatch.district.properties.region})`
        : String(feat.properties.GRMAS_District ?? feat.properties.district ?? 'Unassigned');

      let areaHa = 0;
      let ringClosed = true;
      let selfIntersecting = false;
      let precisionDecimals = Math.min(countDecimals(lat), countDecimals(lon));

      if (feat.geometry.type === 'Polygon') {
        areaHa = computePolygonAreaKm2(feat.geometry) * 100;
        const ring = feat.geometry.coordinates[0] ?? [];
        if (ring.length >= 2) {
          const first = ring[0];
          const last = ring[ring.length - 1];
          ringClosed = Math.abs(first[0] - last[0]) < 1e-8 && Math.abs(first[1] - last[1]) < 1e-8;
          selfIntersecting = hasPolygonSelfIntersection(ring);
          precisionDecimals = Math.min(
            ...ring.slice(0, 12).map((c) => Math.min(countDecimals(c[0]), countDecimals(c[1])))
          );
        } else {
          ringClosed = false;
        }
      } else {
        const declaredArea = Number(
          feat.properties.area_ha ??
            feat.properties.Area_Ha ??
            feat.properties.hectares ??
            feat.properties.farm_size_ha ??
            0
        );
        if (Number.isFinite(declaredArea) && declaredArea > 0) areaHa = declaredArea;
      }

      let nearestReserve = 'None';
      let bestDist = Infinity;
      let insideZone = false;

      for (const z of screeningZones) {
        if (pointInPolygon(lat, lon, z.geometry)) {
          insideZone = true;
          bestDist = 0;
          nearestReserve = z.name;
          break;
        }
        const d = minDistanceToPolygonKm(lat, lon, z.geometry);
        if (d < bestDist) {
          bestDist = d;
          nearestReserve = z.name;
        }
      }

      const distanceKm = Number.isFinite(bestDist) ? bestDist : 999;
      let bufferBand: AuditedPlotRow['bufferBand'] = '>10 km Clear';
      if (insideZone || distanceKm === 0) bufferBand = 'Inside Reserve';
      else if (distanceKm <= 1) bufferBand = '0–1 km Critical';
      else if (distanceKm <= 5) bufferBand = '1–5 km High Caution';
      else if (distanceKm <= 10) bufferBand = '5–10 km Moderate';

      const issues: string[] = [];
      let status: ComplianceStatus = 'Compliant';

      if (insideZone) {
        issues.push(`Plot falls INSIDE protected/geofenced zone (${nearestReserve})`);
        status = 'Non-Compliant';
      } else if (distanceKm <= 1) {
        issues.push(`Within 1 km critical buffer of ${nearestReserve} (${distanceKm.toFixed(2)} km)`);
        status = 'Non-Compliant';
      } else if (distanceKm <= 5) {
        issues.push(`Within 5 km high-caution reserve buffer (${distanceKm.toFixed(2)} km)`);
        if (status === 'Compliant') status = 'Caution';
      }

      if (feat.geometry.type === 'Polygon' && !ringClosed) {
        issues.push('Unclosed polygon exterior ring');
        status = 'Non-Compliant';
      }
      if (selfIntersecting) {
        issues.push('Polygon self-intersection topology error');
        status = 'Non-Compliant';
      }
      if (feat.geometry.type === 'Point' && areaHa >= 4) {
        issues.push(`EUDR Art. 9 violation: plot ≥4 ha (${areaHa.toFixed(1)} ha) requires full Polygon boundary`);
        status = 'Non-Compliant';
      }
      if (precisionDecimals < 6) {
        issues.push(`Coordinate precision <6 decimals (${precisionDecimals} dec — EUDR recommends ≥6)`);
        if (status === 'Compliant') status = 'Caution';
      }

      return {
        index: idx + 1,
        name,
        geometryType: feat.geometry.type,
        district,
        lat,
        lon,
        areaHa,
        precisionDecimals,
        ringClosed,
        selfIntersecting,
        nearestReserve,
        distanceKm,
        bufferBand,
        status,
        issues,
        feature: feat,
      };
    });
  }, [activeDataset, protectedAreas, customGeofences, districts]);

  const stats = useMemo(() => {
    const compliant = auditedRows.filter((r) => r.status === 'Compliant').length;
    const caution = auditedRows.filter((r) => r.status === 'Caution').length;
    const nonCompliant = auditedRows.filter((r) => r.status === 'Non-Compliant').length;
    const totalHa = auditedRows.reduce((acc, r) => acc + r.areaHa, 0);
    return { compliant, caution, nonCompliant, totalHa };
  }, [auditedRows]);

  const visibleRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return auditedRows.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.district.toLowerCase().includes(q) ||
        r.nearestReserve.toLowerCase().includes(q)
      );
    });
  }, [auditedRows, statusFilter, searchTerm]);

  const handleExportEudrGeoJson = () => {
    if (!activeDataset) return;
    const fc = {
      type: 'FeatureCollection',
      name: `${activeDataset.name} — EUDR Ready`,
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
      features: auditedRows.map((r) => ({
        type: 'Feature',
        properties: {
          ProducerName: r.name,
          ProductionPlace: r.district,
          CountryCode: 'TZ',
          AreaHa: Number(r.areaHa.toFixed(4)),
          NearestProtectedZone: r.nearestReserve,
          ProtectedDistanceKm: Number(r.distanceKm.toFixed(3)),
          BufferBand: r.bufferBand,
          ComplianceStatus: r.status,
          AuditFindings: r.issues.join('; ') || 'Passed',
        },
        geometry: r.feature.geometry,
      })),
    };
    const slug = activeDataset.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 42);
    triggerDownload(
      new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' }),
      `${slug}-eudr-dds.geojson`
    );
  };

  const handleExportXlsx = async () => {
    if (!activeDataset) return;
    const blob = await exportAuditXlsx(activeDataset.name, auditedRows);
    const slug = activeDataset.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 42);
    triggerDownload(blob, `${slug}-eudr-compliance-audit.xlsx`);
  };

  const handleExportPdfDossier = () => {
    if (!activeDataset) return;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 297, 26, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.text('EUDR & Deforestation-Free Plot Compliance Dossier', 12, 12);
    doc.setFontSize(9);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Dataset: ${activeDataset.name}  |  Prepared by: ${authorName}  |  Date: ${new Date().toISOString().slice(0, 10)}  |  100% Local Offline Audit`,
      12,
      19
    );

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.text(
      `Total Plots Audited: ${auditedRows.length}    Compliant: ${stats.compliant}    Caution: ${stats.caution}    Non-Compliant: ${stats.nonCompliant}    Mapped Area: ${stats.totalHa.toFixed(1)} ha`,
      12,
      34
    );

    let y = 42;
    doc.setFillColor(241, 245, 249);
    doc.rect(12, y - 5, 273, 7, 'F');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text('#', 14, y);
    doc.text('Producer / Plot', 22, y);
    doc.text('District', 76, y);
    doc.text('Geom', 120, y);
    doc.text('Area (ha)', 138, y);
    doc.text('Nearest Reserve (km)', 158, y);
    doc.text('Verdict', 208, y);
    doc.text('Findings', 234, y);
    y += 6;

    auditedRows.slice(0, 120).forEach((row) => {
      if (y > 195) {
        doc.addPage();
        y = 18;
      }
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      doc.text(String(row.index), 14, y);
      doc.text(row.name.slice(0, 28), 22, y);
      doc.text(row.district.slice(0, 22), 76, y);
      doc.text(row.geometryType, 120, y);
      doc.text(row.areaHa > 0 ? row.areaHa.toFixed(2) : '-', 138, y);
      doc.text(`${row.nearestReserve.slice(0, 20)} (${row.distanceKm.toFixed(1)})`, 158, y);
      if (row.status === 'Compliant') doc.setTextColor(5, 150, 105);
      else if (row.status === 'Caution') doc.setTextColor(217, 119, 6);
      else doc.setTextColor(220, 38, 38);
      doc.text(row.status, 208, y);
      doc.setTextColor(71, 85, 105);
      doc.text((row.issues[0] ?? 'Passed geometry & buffer checks').slice(0, 36), 234, y);
      y += 5.5;
    });

    const slug = activeDataset.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 42);
    doc.save(`${slug}-eudr-dossier.pdf`);
  };

  return (
    <div className="space-y-4">
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                EUDR &amp; Deforestation-Free Plot Compliance Engine
              </h3>
              <p className="text-[11px] text-slate-400">
                Automated geometry audit (closed rings, self-intersection, ≥6-decimal WGS84, ≥4 ha polygon rule) &amp; protected reserve screening
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportEudrGeoJson}
              disabled={!activeDataset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              EUDR GeoJSON
            </button>
            <button
              type="button"
              onClick={handleExportXlsx}
              disabled={!activeDataset}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 text-xs font-medium"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Audit Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={handleExportPdfDossier}
              disabled={!activeDataset}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 text-xs font-medium"
            >
              <FileText className="w-3.5 h-3.5" />
              Compliance PDF
            </button>
          </div>
        </div>

        {datasets.length === 0 ? (
          <div className="p-4 rounded-lg bg-amber-950/30 border border-amber-800/50 text-amber-200 text-xs">
            No grower or plot datasets uploaded yet. Import farm polygons or GPS coordinates in <strong>Datasets &amp; Imports</strong> to run EUDR &amp; reserve compliance screening.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                  Target Grower / Plot Dataset
                </label>
                <select
                  value={activeDataset?.id ?? ''}
                  onChange={(e) => setSelectedDatasetId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.featureCount} plots)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                  Optional Custom Exclusion Geofence
                </label>
                <select
                  value={customGeofenceId}
                  onChange={(e) => setCustomGeofenceId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                >
                  <option value="">Built-in Tanzania Reserves Only ({protectedAreas.length})</option>
                  {polygonDatasets
                    .filter((d) => d.id !== activeDataset?.id)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        + Custom Geofence: {d.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                  Filter Plots
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search producer, district, reserve…"
                    className="w-full pl-8 pr-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  />
                </div>
              </div>
            </div>

            {/* KPI Summary Row */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className={`p-3 rounded-lg border text-left ${
                  statusFilter === 'ALL'
                    ? 'bg-slate-800 border-sky-500/70'
                    : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="text-[11px] text-slate-400">Total Plots Audited</div>
                <div className="text-lg font-bold text-white mt-0.5">{auditedRows.length}</div>
                <div className="text-[11px] text-slate-400">{stats.totalHa.toFixed(1)} ha mapped</div>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('Compliant')}
                className={`p-3 rounded-lg border text-left ${
                  statusFilter === 'Compliant'
                    ? 'bg-emerald-950/60 border-emerald-500/70'
                    : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-1 text-[11px] text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Compliant
                </div>
                <div className="text-lg font-bold text-emerald-300 mt-0.5">{stats.compliant}</div>
                <div className="text-[11px] text-slate-400">Ready for DDS export</div>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('Caution')}
                className={`p-3 rounded-lg border text-left ${
                  statusFilter === 'Caution'
                    ? 'bg-amber-950/60 border-amber-500/70'
                    : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-1 text-[11px] text-amber-400">
                  <AlertTriangle className="w-3.5 h-3.5" /> Caution / Verify
                </div>
                <div className="text-lg font-bold text-amber-300 mt-0.5">{stats.caution}</div>
                <div className="text-[11px] text-slate-400">1–5 km buffer or &lt;6 dec</div>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('Non-Compliant')}
                className={`p-3 rounded-lg border text-left ${
                  statusFilter === 'Non-Compliant'
                    ? 'bg-rose-950/60 border-rose-500/70'
                    : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-1 text-[11px] text-rose-400">
                  <XCircle className="w-3.5 h-3.5" /> Non-Compliant
                </div>
                <div className="text-lg font-bold text-rose-300 mt-0.5">{stats.nonCompliant}</div>
                <div className="text-[11px] text-slate-400">Reserve overlap / geom error</div>
              </button>
            </div>

            {/* Audit Results Table */}
            <div className="overflow-x-auto max-h-96 overflow-y-auto border border-slate-800 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950 text-slate-400 sticky top-0">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Producer / Plot</th>
                    <th className="px-3 py-2">District</th>
                    <th className="px-3 py-2">Geom / Area</th>
                    <th className="px-3 py-2">Reserve Proximity</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Audit Findings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-slate-200">
                  {visibleRows.slice(0, 150).map((row) => (
                    <tr key={row.index} className="hover:bg-slate-800/40">
                      <td className="px-3 py-2 text-slate-500">{row.index}</td>
                      <td className="px-3 py-2 font-medium">{row.name}</td>
                      <td className="px-3 py-2 text-slate-300">{row.district}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        {row.geometryType}
                        {row.areaHa > 0 ? ` · ${row.areaHa.toFixed(2)} ha` : ''}
                      </td>
                      <td className="px-3 py-2">
                        <div className="text-slate-200">{row.nearestReserve}</div>
                        <div className="text-[11px] text-slate-400">
                          {row.distanceKm.toFixed(2)} km ({row.bufferBand})
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                            row.status === 'Compliant'
                              ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/60'
                              : row.status === 'Caution'
                                ? 'bg-amber-950 text-amber-300 border border-amber-700/60'
                                : 'bg-rose-950 text-rose-300 border border-rose-700/60'
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-300">
                        {row.issues.length === 0 ? (
                          <span className="text-emerald-400">Passed all EUDR &amp; buffer checks</span>
                        ) : (
                          row.issues.join(' · ')
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
