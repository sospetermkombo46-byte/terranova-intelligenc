import React, { useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import {
  CheckSquare,
  ClipboardCheck,
  Eraser,
  FileSpreadsheet,
  FileText,
  PenTool,
  Trash2,
  X,
} from 'lucide-react';
import type { FieldInspectionRecord } from '../types/grmas.ts';
import { triggerDownload } from '../gis/importers.ts';

interface FieldInspectionModalProps {
  open: boolean;
  onClose: () => void;
  defaultTarget?: {
    targetType: FieldInspectionRecord['targetType'];
    targetId: string;
    siteName: string;
    districtName: string;
    lat: number;
    lon: number;
  };
  defaultInspector: string;
  inspections: FieldInspectionRecord[];
  onCreateInspection: (rec: Omit<FieldInspectionRecord, 'id'>) => Promise<void>;
  onDeleteInspection: (id: string) => Promise<void>;
}

function escapeXml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function exportInspectionsXlsx(inspections: FieldInspectionRecord[]): Promise<Blob> {
  const zip = new JSZip();
  const headers = [
    'Inspected At',
    'Site Name',
    'District',
    'Lat',
    'Lon',
    'Inspector',
    'Canopy Health',
    'Encroachment',
    'Soil Erosion',
    'Water Status',
    'Verdict',
    'Checklist Score',
    'Signed',
    'Notes',
  ];
  const colLetter = (idx: number) => String.fromCharCode(65 + idx);
  const xmlRows = [
    `<row r="1">${headers
      .map((h, ci) => `<c r="${colLetter(ci)}1" t="inlineStr"><is><t>${escapeXml(h)}</t></is></c>`)
      .join('')}</row>`,
    ...inspections.map((rec, ri) => {
      const rn = ri + 2;
      const checks = Object.values(rec.checklist).filter(Boolean).length;
      const vals: Array<string | number> = [
        rec.inspectedAt.slice(0, 16).replace('T', ' '),
        rec.siteName,
        rec.districtName,
        Number(rec.lat.toFixed(6)),
        Number(rec.lon.toFixed(6)),
        rec.inspectorName,
        rec.canopyHealth,
        rec.encroachmentFlag,
        rec.soilErosion,
        rec.waterStatus,
        rec.complianceVerdict,
        `${checks}/5`,
        rec.signatureDataUrl ? 'YES' : 'NO',
        rec.notes,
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
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Field Inspections" sheetId="1" r:id="rId1"/></sheets></workbook>`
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

export const FieldInspectionModal: React.FC<FieldInspectionModalProps> = ({
  open,
  onClose,
  defaultTarget,
  defaultInspector,
  inspections,
  onCreateInspection,
  onDeleteInspection,
}) => {
  const [tab, setTab] = useState<'new' | 'log'>('new');
  const [siteName, setSiteName] = useState(defaultTarget?.siteName ?? '');
  const [districtName, setDistrictName] = useState(defaultTarget?.districtName ?? 'Tanzania');
  const [lat, setLat] = useState(String(defaultTarget?.lat ?? -6.369));
  const [lon, setLon] = useState(String(defaultTarget?.lon ?? 34.8888));
  const [inspectorName, setInspectorName] = useState(defaultInspector);
  const [canopyHealth, setCanopyHealth] = useState<FieldInspectionRecord['canopyHealth']>('Good');
  const [encroachmentFlag, setEncroachmentFlag] = useState<FieldInspectionRecord['encroachmentFlag']>('None');
  const [soilErosion, setSoilErosion] = useState<FieldInspectionRecord['soilErosion']>('Low');
  const [waterStatus, setWaterStatus] = useState<FieldInspectionRecord['waterStatus']>('Normal');
  const [complianceVerdict, setComplianceVerdict] = useState<FieldInspectionRecord['complianceVerdict']>('Compliant');
  const [checklist, setChecklist] = useState({
    gpsVerified: true,
    boundaryMarked: true,
    photoCaptured: false,
    communityConsulted: false,
    bufferRespected: true,
  });
  const [notes, setNotes] = useState('');
  const [hasSignature, setHasSignature] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    if (defaultTarget) {
      setSiteName(defaultTarget.siteName);
      setDistrictName(defaultTarget.districtName);
      setLat(String(defaultTarget.lat));
      setLon(String(defaultTarget.lon));
    }
    setInspectorName(defaultInspector);
  }, [open, defaultTarget, defaultInspector]);

  const clearSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
  };

  const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pos = getPointerPos(e);
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    setHasSignature(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pos = getPointerPos(e);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  };

  const onPointerUp = () => {
    drawingRef.current = false;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteName.trim()) return;
    setSubmitting(true);
    try {
      const signatureDataUrl =
        hasSignature && canvasRef.current ? canvasRef.current.toDataURL('image/png') : undefined;
      await onCreateInspection({
        targetType: defaultTarget?.targetType ?? 'field-op',
        targetId: defaultTarget?.targetId ?? `site-${Date.now()}`,
        siteName: siteName.trim(),
        districtName: districtName.trim() || 'Tanzania',
        lat: Number(lat) || -6.369,
        lon: Number(lon) || 34.8888,
        inspectorName: inspectorName.trim() || defaultInspector,
        inspectedAt: new Date().toISOString(),
        canopyHealth,
        encroachmentFlag,
        soilErosion,
        waterStatus,
        complianceVerdict,
        checklist,
        notes: notes.trim(),
        signatureDataUrl,
      });
      setNotes('');
      clearSignature();
      setTab('log');
    } finally {
      setSubmitting(false);
    }
  };

  const exportSinglePdf = (rec: FieldInspectionRecord) => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 28, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.text('TerraNova Intelligence — Field Inspection Report', 14, 13);
    doc.setFontSize(9);
    doc.setTextColor(148, 163, 184);
    doc.text(`Inspection ID: ${rec.id}   |   Date: ${rec.inspectedAt.slice(0, 16).replace('T', ' ')}`, 14, 21);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(11);
    doc.text(`Site: ${rec.siteName}`, 14, 38);
    doc.setFontSize(9.5);
    doc.text(`District: ${rec.districtName}    WGS84: ${rec.lat.toFixed(6)}, ${rec.lon.toFixed(6)}`, 14, 45);
    doc.text(`Inspector: ${rec.inspectorName}    Compliance Verdict: ${rec.complianceVerdict}`, 14, 52);

    doc.setDrawColor(203, 213, 225);
    doc.line(14, 57, 196, 57);

    doc.setFontSize(10);
    doc.text('Environmental Assessment Indicators', 14, 65);
    doc.setFontSize(9.5);
    doc.text(`• Canopy / Crop Health: ${rec.canopyHealth}`, 16, 73);
    doc.text(`• Encroachment Flag: ${rec.encroachmentFlag}`, 16, 80);
    doc.text(`• Soil Erosion Risk: ${rec.soilErosion}`, 16, 87);
    doc.text(`• Water Resource Status: ${rec.waterStatus}`, 16, 94);

    doc.setFontSize(10);
    doc.text('Field Verification Checklist', 14, 106);
    doc.setFontSize(9.5);
    const items: Array<[string, boolean]> = [
      ['GPS coordinates verified on-site', rec.checklist.gpsVerified],
      ['Plot / reserve boundary physically marked', rec.checklist.boundaryMarked],
      ['Geotagged field photo captured', rec.checklist.photoCaptured],
      ['Local community / farmer consulted', rec.checklist.communityConsulted],
      ['Protected area buffer zone respected', rec.checklist.bufferRespected],
    ];
    items.forEach(([label, ok], i) => {
      doc.text(`[${ok ? 'X' : ' '}] ${label}`, 16, 114 + i * 6.5);
    });

    doc.setFontSize(10);
    doc.text('Field Notes & Observations', 14, 152);
    doc.setFontSize(9);
    const noteLines = doc.splitTextToSize(rec.notes || 'No additional remarks recorded.', 180);
    doc.text(noteLines, 14, 159);

    doc.setFontSize(10);
    doc.text('Inspector Digital Sign-Off', 14, 194);
    doc.setFillColor(15, 23, 42);
    doc.rect(14, 198, 92, 34, 'F');
    if (rec.signatureDataUrl) {
      try {
        doc.addImage(rec.signatureDataUrl, 'PNG', 16, 200, 88, 30);
      } catch {
        // Fallback text if image fails
      }
    } else {
      doc.setTextColor(148, 163, 184);
      doc.setFontSize(8.5);
      doc.text('No handwritten signature captured', 20, 217);
    }
    doc.setTextColor(71, 85, 105);
    doc.setFontSize(8.5);
    doc.text(`Signed by ${rec.inspectorName} on ${rec.inspectedAt.slice(0, 10)}`, 14, 239);

    const slug = rec.siteName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36);
    doc.save(`inspection-${slug}.pdf`);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-950">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-emerald-400" />
            <div>
              <h3 className="text-sm font-bold text-white">Structured Offline Field Inspection Form</h3>
              <p className="text-[11px] text-slate-400">
                Record environmental indicators, verification checklist &amp; digital sign-off (saved locally)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between px-4 py-2 bg-slate-900 border-b border-slate-800">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTab('new')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'new' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'
              }`}
            >
              New Inspection
            </button>
            <button
              type="button"
              onClick={() => setTab('log')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'log' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'
              }`}
            >
              Saved Inspections ({inspections.length})
            </button>
          </div>
          {inspections.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                const blob = await exportInspectionsXlsx(inspections);
                triggerDownload(blob, `terranova-field-inspections-${new Date().toISOString().slice(0, 10)}.xlsx`);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              Export All (.xlsx)
            </button>
          )}
        </div>

        <div className="p-4 overflow-y-auto flex-1">
          {tab === 'new' ? (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                    Site / Plot Name
                  </label>
                  <input
                    required
                    type="text"
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    placeholder="e.g. Rufiji Mangrove Plot B4"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                    District / Corridor
                  </label>
                  <input
                    type="text"
                    value={districtName}
                    onChange={(e) => setDistrictName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">Latitude</label>
                    <input
                      type="number"
                      step="any"
                      value={lat}
                      onChange={(e) => setLat(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">Longitude</label>
                    <input
                      type="number"
                      step="any"
                      value={lon}
                      onChange={(e) => setLon(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                    Inspector Full Name
                  </label>
                  <input
                    required
                    type="text"
                    value={inspectorName}
                    onChange={(e) => setInspectorName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Canopy / Crop</label>
                  <select
                    value={canopyHealth}
                    onChange={(e) => setCanopyHealth(e.target.value as FieldInspectionRecord['canopyHealth'])}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    <option value="Excellent">Excellent</option>
                    <option value="Good">Good</option>
                    <option value="Degraded">Degraded</option>
                    <option value="Cleared">Cleared</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Encroachment</label>
                  <select
                    value={encroachmentFlag}
                    onChange={(e) => setEncroachmentFlag(e.target.value as FieldInspectionRecord['encroachmentFlag'])}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    <option value="None">None</option>
                    <option value="Suspected">Suspected</option>
                    <option value="Confirmed">Confirmed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Soil Erosion</label>
                  <select
                    value={soilErosion}
                    onChange={(e) => setSoilErosion(e.target.value as FieldInspectionRecord['soilErosion'])}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    <option value="Low">Low</option>
                    <option value="Moderate">Moderate</option>
                    <option value="Severe">Severe</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Water Status</label>
                  <select
                    value={waterStatus}
                    onChange={(e) => setWaterStatus(e.target.value as FieldInspectionRecord['waterStatus'])}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    <option value="Normal">Normal</option>
                    <option value="Seasonal Stress">Seasonal Stress</option>
                    <option value="Flooded">Flooded</option>
                    <option value="Dry">Dry</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Verdict</label>
                  <select
                    value={complianceVerdict}
                    onChange={(e) => setComplianceVerdict(e.target.value as FieldInspectionRecord['complianceVerdict'])}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    <option value="Compliant">Compliant</option>
                    <option value="Requires Action">Requires Action</option>
                    <option value="Non-Compliant">Non-Compliant</option>
                  </select>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                  Verification Checklist
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-300">
                  {[
                    ['gpsVerified', 'GPS coordinates verified on-site'],
                    ['boundaryMarked', 'Plot / reserve boundary marked'],
                    ['photoCaptured', 'Geotagged photo evidence captured'],
                    ['communityConsulted', 'Community / farmer consulted'],
                    ['bufferRespected', 'Protected area buffer respected'],
                  ].map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checklist[key as keyof typeof checklist]}
                        onChange={(e) =>
                          setChecklist((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                        className="accent-emerald-500"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-400 mb-1">
                  Field Notes &amp; Corrective Actions
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Observations, boundary evidence, recommended follow-up…"
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                />
              </div>

              {/* HTML5 Canvas Signature Pad */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase text-slate-400">
                    <PenTool className="w-3.5 h-3.5 text-emerald-400" />
                    Inspector Signature Pad (Draw with mouse or touch)
                  </label>
                  <button
                    type="button"
                    onClick={clearSignature}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white"
                  >
                    <Eraser className="w-3 h-3" /> Clear
                  </button>
                </div>
                <canvas
                  ref={canvasRef}
                  width={560}
                  height={110}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  className="w-full h-28 rounded-lg bg-slate-950 border border-slate-700 touch-none cursor-crosshair"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white"
                >
                  {submitting ? 'Saving Inspection…' : 'Save Signed Inspection'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-2.5">
              {inspections.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400 border border-slate-800 rounded-lg">
                  No field inspections recorded yet. Switch to <strong>New Inspection</strong> to record a signed field report.
                </div>
              ) : (
                inspections.map((rec) => (
                  <div
                    key={rec.id}
                    className="p-3 rounded-lg bg-slate-950/80 border border-slate-800 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white">{rec.siteName}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            rec.complianceVerdict === 'Compliant'
                              ? 'bg-emerald-950 text-emerald-300'
                              : rec.complianceVerdict === 'Requires Action'
                                ? 'bg-amber-950 text-amber-300'
                                : 'bg-rose-950 text-rose-300'
                          }`}
                        >
                          {rec.complianceVerdict}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {rec.districtName} · {rec.lat.toFixed(4)}, {rec.lon.toFixed(4)} · By {rec.inspectorName} ·{' '}
                        {rec.inspectedAt.slice(0, 10)}
                      </div>
                      <div className="text-[11px] text-slate-300">
                        Canopy: {rec.canopyHealth} · Encroachment: {rec.encroachmentFlag} · Erosion: {rec.soilErosion} · Water:{' '}
                        {rec.waterStatus}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {rec.signatureDataUrl && (
                        <img
                          src={rec.signatureDataUrl}
                          alt="Inspector signature"
                          className="h-9 w-24 object-contain bg-slate-900 rounded border border-slate-800"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => exportSinglePdf(rec)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                      >
                        <FileText className="w-3.5 h-3.5 text-emerald-400" />
                        PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteInspection(rec.id)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950 text-slate-400 hover:text-rose-300"
                        title="Delete inspection"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
