import React, { useEffect, useState } from 'react';
import {
  Activity,
  Archive,
  BookOpen,
  CheckCircle2,
  Database,
  Download,
  FileText,
  Image as ImageIcon,
  KeyRound,
  Laptop,
  Lock,
  MonitorDown,
  Package,
  Presentation,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import type {
  AppUpdateRecord,
  CartographicBrandingOptions,
  CartographicTemplatePreset,
  ComplianceCertificateRecord,
  ComputedDistrictRisk,
  ConnectivityStatus,
  DatabaseBackupSnapshot,
  DatasetRecord,
  DistrictFeature,
  FieldOperation,
  MapGenerationConfig,
  ProjectAssessment,
  ProtectedAreaFeature,
  RiverBasinFeature,
  RiskThresholds,
  RiskWeights,
  SecurityLockdownInfo,
  SecurityLogEntry,
  SystemHealthInfo,
  TeamChannel,
  UserAccount,
  UserInviteRecord,
  Waypoint,
} from '../types/grmas.ts';
import type { NationalSummary, RegionalSummaryRow } from '../gis/riskEngine.ts';
import { getRiskColor, INDICATOR_META, normalizeWeights } from '../gis/riskEngine.ts';
import { generateRiskBufferMapPng } from '../gis/mapGenerator.ts';
import { exportGrmasPowerPointPptx } from '../gis/pptxGenerator.ts';
import {
  exportCompleteMapBookZip,
  generateDistrictMapBookPdf,
  generateQrCodeDataUrl,
  generateStandaloneComplianceCertificatePdf,
} from '../gis/mapBookGenerator.ts';
import { CartographicBrandingPanel } from './CartographicBrandingPanel.tsx';
import { MapLayoutConfigPanel } from './MapLayoutConfigPanel.tsx';
import { UserManagementPanel } from './UserManagementPanel.tsx';
import {
  exportCompleteGrmasZip,
  exportDatasetAsGpx,
  exportDatasetAsKml,
  exportDistrictRiskCsv,
  exportNationalKml,
  exportWaypointsGpx,
  triggerDownload,
} from '../gis/importers.ts';

interface ReportsExportsViewProps {
  token?: string;
  summary: NationalSummary;
  districts: ComputedDistrictRisk[];
  rawDistricts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins: RiverBasinFeature[];
  regions: RegionalSummaryRow[];
  weights: RiskWeights;
  thresholds: RiskThresholds;
  waypoints: Waypoint[];
  projects: ProjectAssessment[];
  fieldOps?: FieldOperation[];
  activeDataset?: DatasetRecord | null;
  branding: CartographicBrandingOptions;
  onBrandingChange: (next: CartographicBrandingOptions) => void;
  mapConfig?: MapGenerationConfig;
  onMapConfigChange?: (next: MapGenerationConfig) => void;
  templates?: CartographicTemplatePreset[];
  onSaveTemplate?: (tpl: {
    name: string;
    description: string;
    branding: CartographicBrandingOptions;
    mapConfig?: Partial<MapGenerationConfig>;
  }) => Promise<void>;
  onDeleteTemplate?: (id: string) => Promise<void>;
  certificates?: ComplianceCertificateRecord[];
  onCertificateIssued?: (cert: ComplianceCertificateRecord) => void;
}

export const ReportsExportsView: React.FC<ReportsExportsViewProps> = ({
  token,
  summary,
  districts,
  rawDistricts,
  protectedAreas,
  riverBasins,
  regions,
  weights,
  thresholds,
  waypoints,
  projects,
  fieldOps = [],
  activeDataset,
  branding,
  onBrandingChange,
  mapConfig,
  onMapConfigChange,
  templates = [],
  onSaveTemplate,
  onDeleteTemplate,
  certificates = [],
  onCertificateIssued,
}) => {
  const [exportingZip, setExportingZip] = useState(false);
  const [generatingMap, setGeneratingMap] = useState(false);
  const [creatingPptx, setCreatingPptx] = useState(false);
  const [generatedMapUrl, setGeneratedMapUrl] = useState<string | null>(null);

  // Batch District / Ward PDF Map Book & Complete Executive ZIP state
  const [mapBookGroupBy, setMapBookGroupBy] = useState<'District' | 'Ward'>('District');
  const [mapBookMaxPages, setMapBookMaxPages] = useState(8);
  const [mapBookBusy, setMapBookBusy] = useState(false);
  const [mapBookProgress, setMapBookProgress] = useState<{ step: string; pct: number } | null>(null);
  const [mapBookError, setMapBookError] = useState<string | null>(null);

  // Audit-Grade Compliance Certificate & QR Verification state
  const [issuingCert, setIssuingCert] = useState(false);
  const [activeCert, setActiveCert] = useState<ComplianceCertificateRecord | null>(
    certificates[0] ?? null
  );
  const [activeCertQr, setActiveCertQr] = useState<string | null>(null);
  const [verifyInput, setVerifyInput] = useState('');
  const [verifyResult, setVerifyResult] = useState<{
    verified: boolean;
    certificate?: ComplianceCertificateRecord;
    error?: string;
  } | null>(null);
  const [verifying, setVerifying] = useState(false);

  const norm = normalizeWeights(weights);

  const visibleActiveDataset =
    activeDataset && activeDataset.visibleOnMap !== false ? activeDataset : null;

  useEffect(() => {
    setGeneratedMapUrl(null);
  }, [
    visibleActiveDataset?.id,
    visibleActiveDataset?.visibleOnMap,
    mapConfig,
    branding,
    thresholds,
  ]);

  const activeSortedFeatures = visibleActiveDataset
    ? [...visibleActiveDataset.features]
        .sort((a, b) => Number(b.properties._grmasRiskScore ?? 0) - Number(a.properties._grmasRiskScore ?? 0))
    : [];

  const buildReportHtml = (): string => {
    const generatedAt = new Date().toISOString();
    const rows = [...districts]
      .sort((a, b) => b.compositeScore - a.compositeScore)
      .map(
        (d) => `<tr>
          <td>${d.district}</td>
          <td>${d.region}</td>
          <td>${d.areaKm2.toLocaleString()}</td>
          <td>${d.compositeScore.toFixed(1)}</td>
          <td>${d.riskLevel}</td>
          <td>${INDICATOR_META[d.dominantDriver].shortLabel}</td>
        </tr>`
      )
      .join('');

    const activeSection = visibleActiveDataset
      ? `<h2>Active Spatial Layer Tracking (${visibleActiveDataset.name} · ${visibleActiveDataset.format})</h2>
         <table><thead><tr><th>Site / Feature</th><th>District</th><th>Nearest Protected (km)</th><th>Buffer Band</th><th>Composite Risk</th></tr></thead><tbody>${activeSortedFeatures
           .slice(0, 60)
           .map((f, i) => {
             const label =
               f.properties.grower_name ||
               f.properties.site_name ||
               f.properties.name ||
               f.properties.station_id ||
               `Site ${i + 1}`;
             return `<tr><td>${String(label)}</td><td>${String(f.properties._grmasDistrict ?? 'Tanzania')}</td><td>${String(f.properties._grmasNearestProtected ?? 'N/A')} (${String(f.properties._grmasProtectedDistKm ?? '-')} km)</td><td>${String(f.properties._grmasBufferBand ?? '')}</td><td>${String(f.properties._grmasRiskScore ?? '-')} (${String(f.properties._grmasRiskLevel ?? '')})</td></tr>`;
           })
           .join('')}</tbody></table>`
      : '';

    return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>${branding.title || 'G-RMAS Environmental Risk Report'}</title>
<style>body{font-family:system-ui,sans-serif;padding:32px;color:#0f172a;max-width:960px;margin:auto}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:12px}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}th{background:#f1f5f9}</style>
</head>
<body>
<h1>${branding.title || 'G-RMAS Environmental Intelligence &amp; Risk Assessment Report'}</h1>
<p><strong>${branding.ownership || 'SMkombo | Environmental GIS &amp; Risk Intelligence'}</strong> · Authorized: ${branding.signatureName} (${branding.signatureTitle}) · Date: ${branding.signatureDate} · Generated: ${generatedAt}</p>
<p>Monitored Districts: ${summary.totalDistricts} · Total Area: ${summary.totalAreaKm2.toLocaleString()} km² · Mean Composite Risk: ${summary.meanCompositeRisk}/100 · Critical: ${summary.criticalCount} · High: ${summary.highCount}</p>
<h2>Active Combined Risk Thresholds</h2>
<p>Moderate &ge; ${thresholds.moderateMin} · High &ge; ${thresholds.highMin} · Critical &ge; ${thresholds.criticalMin}</p>
${activeSection}
<h2>District Risk Summary</h2>
<table><thead><tr><th>District</th><th>Region</th><th>Area (km²)</th><th>Score</th><th>Classification</th><th>Primary Driver</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
  };

  const handleGenerateMapPng = async (downloadImmediately: boolean) => {
    setGeneratingMap(true);
    try {
      const hasProtectedCats = mapConfig ? mapConfig.includedProtectedCategories.length > 0 : true;
      const { blob, dataUrl } = await generateRiskBufferMapPng({
        branding,
        thresholds,
        mapConfig,
        rawDistricts,
        computedDistricts: districts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        riverBasins,
        projects,
        waypoints,
        datasets: visibleActiveDataset ? [visibleActiveDataset] : [],
        focusDataset: visibleActiveDataset,
        showProtectedAreas: hasProtectedCats,
        showProtectedBuffers: hasProtectedCats,
        showDistrictRiskBands: true,
        showRivers: mapConfig?.showRivers,
      });
      setGeneratedMapUrl(dataUrl);
      if (downloadImmediately) {
        triggerDownload(
          blob,
          visibleActiveDataset
            ? `${visibleActiveDataset.name.toLowerCase().replace(/\s+/g, '_')}_tanzania_risk_map.png`
            : `terranova_risk_buffer_map_${new Date().toISOString().slice(0, 10)}.png`
        );
      }
      return blob;
    } finally {
      setGeneratingMap(false);
    }
  };

  const handleCreateDetailedPptx = async () => {
    setCreatingPptx(true);
    try {
      const hasProtectedCats = mapConfig ? mapConfig.includedProtectedCategories.length > 0 : true;
      const { blob: mapPngBlob } = await generateRiskBufferMapPng({
        branding,
        thresholds,
        mapConfig,
        rawDistricts,
        computedDistricts: districts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        riverBasins,
        projects,
        waypoints,
        datasets: visibleActiveDataset ? [visibleActiveDataset] : [],
        focusDataset: visibleActiveDataset,
        showProtectedAreas: hasProtectedCats,
        showProtectedBuffers: hasProtectedCats,
        showDistrictRiskBands: true,
        showRivers: mapConfig?.showRivers,
      });
      const pptxBlob = await exportGrmasPowerPointPptx({
        branding,
        dataset: visibleActiveDataset,
        mapPngBlob,
        summary,
        computedDistricts: districts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        thresholds,
        fieldOps,
        projects,
        waypoints,
      });
      triggerDownload(
        pptxBlob,
        visibleActiveDataset
          ? `${visibleActiveDataset.name.toLowerCase().replace(/\s+/g, '_')}_tracking_presentation.pptx`
          : `terranova_tracking_${new Date().toISOString().slice(0, 10)}.pptx`
      );
    } finally {
      setCreatingPptx(false);
    }
  };

  const handleExportZip = async () => {
    setExportingZip(true);
    try {
      const hasProtectedCats = mapConfig ? mapConfig.includedProtectedCategories.length > 0 : true;
      const { blob: mapPngBlob } = await generateRiskBufferMapPng({
        branding,
        thresholds,
        mapConfig,
        rawDistricts,
        computedDistricts: districts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        riverBasins,
        projects,
        waypoints,
        datasets: visibleActiveDataset ? [visibleActiveDataset] : [],
        focusDataset: visibleActiveDataset,
        showProtectedAreas: hasProtectedCats,
        showProtectedBuffers: hasProtectedCats,
        showDistrictRiskBands: true,
        showRivers: mapConfig?.showRivers,
      });
      const pptxBlob = await exportGrmasPowerPointPptx({
        branding,
        dataset: visibleActiveDataset,
        mapPngBlob,
        summary,
        computedDistricts: districts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        thresholds,
        fieldOps,
        projects,
        waypoints,
      });
      const blob = await exportCompleteGrmasZip({
        districts,
        rawDistrictGeoJson: rawDistricts,
        waypoints,
        reportHtml: buildReportHtml(),
        mapPngBlob,
        pptxBlob,
      });
      triggerDownload(blob, `terranova_package_${new Date().toISOString().slice(0, 10)}.zip`);
    } finally {
      setExportingZip(false);
    }
  };

  const handleIssueCertificate = async (): Promise<ComplianceCertificateRecord | null> => {
    if (!token) return null;
    setIssuingCert(true);
    try {
      const features = visibleActiveDataset?.features ?? [];
      const growersFed = visibleActiveDataset ? visibleActiveDataset.allPreservedRows?.length || features.length : districts.length;
      const growersVerified = visibleActiveDataset ? features.length : districts.length;

      let criticalRiskCount = 0;
      let highRiskCount = 0;
      let mediumRiskCount = 0;
      let lowRiskCount = 0;
      let bufferHigh0to5Km = 0;
      let bufferMed5to10Km = 0;
      let bufferLowOver10Km = 0;

      if (visibleActiveDataset) {
        for (const f of features) {
          const lvl = String(f.properties._grmasRiskLevel || 'Low');
          if (lvl === 'Critical') criticalRiskCount++;
          else if (lvl === 'High') highRiskCount++;
          else if (lvl === 'Moderate') mediumRiskCount++;
          else lowRiskCount++;

          const dist = Number(f.properties._grmasProtectedDistKm ?? 999);
          if (dist <= 5) bufferHigh0to5Km++;
          else if (dist <= 10) bufferMed5to10Km++;
          else bufferLowOver10Km++;
        }
      } else {
        criticalRiskCount = summary.criticalCount;
        highRiskCount = summary.highCount;
        mediumRiskCount = summary.moderateCount;
        lowRiskCount = summary.lowCount;
      }

      const res = await fetch('/api/certificates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: branding.title || 'TerraNova Intelligence™ Environmental Risk Audit',
          datasetName: visibleActiveDataset?.name || 'Tanzania National Baseline (31 Regions)',
          issuedBy: branding.authorName || branding.signatureName || 'Sospeter Mkombo',
          organization: branding.ownership || 'TerraNova Intelligence™ · Founded by Sospeter Mkombo',
          crs: 'EPSG:4326 (WGS84) / UTM Zone 36S–37S',
          adminRank: mapConfig?.adminLevel || 'Regional+District',
          layersIncluded: mapConfig?.includedProtectedCategories ?? [],
          growersFed,
          growersVerified,
          criticalRiskCount,
          highRiskCount,
          mediumRiskCount,
          lowRiskCount,
          bufferHigh0to5Km,
          bufferMed5to10Km,
          bufferLowOver10Km,
        }),
      });
      if (!res.ok) return null;
      const cert = (await res.json()) as ComplianceCertificateRecord;
      setActiveCert(cert);
      const qrUrl = await generateQrCodeDataUrl(
        `TERRANOVA|${cert.reportId}|SHA256:${cert.reconciliationHash.slice(0, 20)}|FED:${cert.growersFed}|VERIFIED:${cert.growersVerified}`
      );
      setActiveCertQr(qrUrl);
      onBrandingChange({
        ...branding,
        complianceReportId: cert.reportId,
        complianceHash: cert.reconciliationHash,
      });
      if (onCertificateIssued) onCertificateIssued(cert);
      return cert;
    } finally {
      setIssuingCert(false);
    }
  };

  const handleVerifyReportId = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !verifyInput.trim()) return;
    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await fetch(
        `/api/certificates/verify/${encodeURIComponent(verifyInput.trim())}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.verified) {
        setVerifyResult({ verified: false, error: data.error || 'Report ID not found.' });
        return;
      }
      setVerifyResult({ verified: true, certificate: data.certificate });
    } finally {
      setVerifying(false);
    }
  };

  const handleDownloadMapBook = async (asCompleteZip: boolean) => {
    setMapBookBusy(true);
    setMapBookError(null);
    setMapBookProgress({ step: 'Preparing compliance seal...', pct: 5 });
    try {
      let certToUse = activeCert;
      if (!certToUse && token) {
        certToUse = await handleIssueCertificate();
      }
      const stampedBranding: CartographicBrandingOptions = certToUse
        ? {
            ...branding,
            complianceReportId: certToUse.reportId,
            complianceHash: certToUse.reconciliationHash,
          }
        : branding;

      const commonOpts = {
        groupBy: mapBookGroupBy,
        maxMapPages: mapBookMaxPages,
        branding: stampedBranding,
        mapConfig,
        summary,
        rawDistricts,
        computedDistricts: districts,
        protectedAreas,
        riverBasins,
        projects,
        waypoints,
        fieldOps,
        activeDataset: visibleActiveDataset,
        thresholds,
        certificate: certToUse,
        onProgress: (step: string, pct: number) => setMapBookProgress({ step, pct }),
      };

      const slug = (activeDataset?.name || 'terranova_tanzania')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');

      if (asCompleteZip) {
        const { zipBlob } = await exportCompleteMapBookZip(commonOpts);
        triggerDownload(
          zipBlob,
          `${slug}_executive_mapbook_bundle_${new Date().toISOString().slice(0, 10)}.zip`
        );
      } else {
        const { pdfBlob } = await generateDistrictMapBookPdf(commonOpts);
        triggerDownload(
          pdfBlob,
          `${slug}_${mapBookGroupBy.toLowerCase()}_map_book_${new Date().toISOString().slice(0, 10)}.pdf`
        );
      }
    } catch (err) {
      setMapBookError(err instanceof Error ? err.message : 'Failed to generate PDF Map Book.');
    } finally {
      setMapBookBusy(false);
      setTimeout(() => setMapBookProgress(null), 1800);
    }
  };

  const handleDownloadCertificatePdf = async (cert: ComplianceCertificateRecord) => {
    const blob = await generateStandaloneComplianceCertificatePdf(cert, branding.logoDataUrl);
    triggerDownload(blob, `TerraNova_Compliance_Certificate_${cert.reportId}.pdf`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 no-print">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            Environmental Reports, Tracking Decks &amp; Spatial Exports
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            All exported tables, KML/GPX/GeoJSON layers, high-res maps, and detailed tracking PowerPoints reflect your active dataset and combined thresholds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / PDF</span>
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDownload(
                new Blob([exportDistrictRiskCsv(districts)], { type: 'text/csv;charset=utf-8' }),
                'grmas_tanzania_risk_summary.csv'
              )
            }
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const kml = visibleActiveDataset
                ? exportDatasetAsKml(visibleActiveDataset)
                : exportNationalKml(districts, rawDistricts, waypoints);
              triggerDownload(
                new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }),
                visibleActiveDataset ? `${visibleActiveDataset.name.toLowerCase().replace(/\s+/g, '_')}.kml` : 'grmas_tanzania.kml'
              );
            }}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>KML</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const gpx = visibleActiveDataset
                ? exportDatasetAsGpx(visibleActiveDataset)
                : exportWaypointsGpx(waypoints);
              triggerDownload(
                new Blob([gpx], { type: 'application/gpx+xml' }),
                visibleActiveDataset ? `${visibleActiveDataset.name.toLowerCase().replace(/\s+/g, '_')}.gpx` : 'grmas_waypoints.gpx'
              );
            }}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>GPX</span>
          </button>
          <button
            type="button"
            onClick={() => handleGenerateMapPng(true)}
            disabled={generatingMap}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-emerald-700 text-emerald-800 dark:text-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>{generatingMap ? 'Rendering Map...' : 'Generate Map (.png)'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCreateDetailedPptx()}
            disabled={creatingPptx}
            className="px-3 py-2 text-xs font-medium rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Presentation className="w-3.5 h-3.5" />
            <span>{creatingPptx ? 'Building PPT...' : 'Detailed Tracking PPT (.pptx)'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportZip}
            disabled={exportingZip}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>{exportingZip ? 'Packaging ZIP...' : 'Complete Package (.zip)'}</span>
          </button>
        </div>
      </div>

      {/* Pre-Creation Map & PPT Author, Title, Logo, Saved Templates, Watermark & Signature Settings */}
      <div className="no-print space-y-4">
        <CartographicBrandingPanel
          branding={branding}
          onChange={onBrandingChange}
          templates={templates}
          mapConfig={mapConfig}
          onMapConfigChange={onMapConfigChange}
          onSaveTemplate={onSaveTemplate}
          onDeleteTemplate={onDeleteTemplate}
        />
        {mapConfig && onMapConfigChange && (
          <MapLayoutConfigPanel
            config={mapConfig}
            onChange={onMapConfigChange}
            districts={rawDistricts}
            protectedAreas={protectedAreas}
            weights={weights}
            thresholds={thresholds}
          />
        )}

        {/* Batch District / Ward PDF Map Book & Audit-Grade Compliance Certificate Row */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Batch District / Ward PDF Map Book Generator */}
          <div className="lg:col-span-6 p-5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white/95 dark:bg-slate-900/95 space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <BookOpen className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Batch District / Ward PDF Map Book &amp; Executive ZIP</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Generates a multi-page landscape A4 PDF atlas (Cover Page with Logo &amp; QR Seal, Methodology &amp; Reconciliation Table, individual zoomed maps per unit, and signed Compliance Certificate).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Split Map Plates By
                </label>
                <select
                  value={mapBookGroupBy}
                  onChange={(e) => setMapBookGroupBy(e.target.value as 'District' | 'Ward')}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="District">District Map Plates</option>
                  <option value="Ward">Ward / Village Map Plates</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Max Unit Plates ({mapBookMaxPages})
                </label>
                <input
                  type="range"
                  min={2}
                  max={16}
                  step={1}
                  value={mapBookMaxPages}
                  onChange={(e) => setMapBookMaxPages(Number(e.target.value))}
                  className="w-full accent-emerald-700 mt-1.5"
                />
              </div>
            </div>

            {mapBookProgress && (
              <div className="space-y-1 text-xs">
                <div className="flex justify-between font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                  <span>{mapBookProgress.step}</span>
                  <span>{Math.round(mapBookProgress.pct)}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-700 transition-all"
                    style={{ width: `${Math.min(100, Math.max(4, mapBookProgress.pct))}%` }}
                  />
                </div>
              </div>
            )}

            {mapBookError && <div className="text-xs text-rose-600">{mapBookError}</div>}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={mapBookBusy}
                onClick={() => void handleDownloadMapBook(false)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{mapBookBusy ? 'Compiling Atlas...' : 'Download PDF Map Book (.pdf)'}</span>
              </button>
              <button
                type="button"
                disabled={mapBookBusy}
                onClick={() => void handleDownloadMapBook(true)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-sky-800 hover:bg-sky-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>All-in-One Bundle (PDF + PPTX + PNG + Excel)</span>
              </button>
            </div>
          </div>

          {/* Audit-Grade Compliance Certificate & QR Verification Studio */}
          <div className="lg:col-span-6 p-5 rounded-xl border border-sky-200 dark:border-sky-900/60 bg-white/95 dark:bg-slate-900/95 space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <QrCode className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                  <span>Audit-Grade Compliance Certificate &amp; QR Verification</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Issues a server-signed Report ID &amp; SHA-256 reconciliation seal stamped automatically onto generated PNG maps &amp; PDFs.
                </p>
              </div>
              <button
                type="button"
                disabled={issuingCert || !token}
                onClick={() => void handleIssueCertificate()}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-sky-700 hover:opacity-90 text-white shrink-0 cursor-pointer disabled:opacity-60"
              >
                {issuingCert ? 'Signing...' : 'Issue QR Seal'}
              </button>
            </div>

            {activeCert && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                    {activeCert.reportId} · {activeCert.verifiedStatus === 'RECONCILED_100_PCT' ? '100% RECONCILED' : 'PARTIAL AUDIT'}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                    Fed: {activeCert.growersFed} = Verified: {activeCert.growersVerified} · SHA-256:{' '}
                    <span className="font-mono">{activeCert.reconciliationHash.slice(0, 16)}...</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDownloadCertificatePdf(activeCert)}
                    className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download Standalone Certificate (.pdf)</span>
                  </button>
                </div>
                {activeCertQr && (
                  <img
                    src={activeCertQr}
                    alt="Compliance Verification QR Code"
                    className="w-16 h-16 rounded border border-slate-200 bg-white p-0.5 shrink-0"
                  />
                )}
              </div>
            )}

            <form onSubmit={handleVerifyReportId} className="flex items-center gap-2 text-xs">
              <input
                type="text"
                value={verifyInput}
                onChange={(e) => setVerifyInput(e.target.value)}
                placeholder="Verify Report ID (e.g. TN-20261126-A1B2C3)"
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px]"
              />
              <button
                type="submit"
                disabled={verifying || !verifyInput.trim()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{verifying ? 'Checking...' : 'Verify'}</span>
              </button>
            </form>

            {verifyResult && (
              <div
                className={`p-2.5 rounded-lg text-xs border ${
                  verifyResult.verified
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                }`}
              >
                {verifyResult.verified && verifyResult.certificate ? (
                  <span>
                    Verified Authentic: <strong>{verifyResult.certificate.reportId}</strong> · Issued by{' '}
                    {verifyResult.certificate.issuedBy} ({verifyResult.certificate.growersFed} Fed ={' '}
                    {verifyResult.certificate.growersVerified} Verified).
                  </span>
                ) : (
                  <span>{verifyResult.error}</span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Printable Report Preview */}
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-6">
        <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
              {branding.ownership || 'TerraNova Intelligence™ · Founded by Sospeter Mkombo'}
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white mt-1">
              {branding.title || 'TerraNova Intelligence™ Environmental Risk & Spatial Assessment Report'}
            </h2>
          </div>
          <div className="text-xs font-mono text-slate-500 tabular-nums">
            Author: {branding.authorName || branding.signatureName} · Generated: {new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="text-slate-500">Monitored Area</div>
            <div className="font-mono font-semibold text-base tabular-nums">
              {summary.totalAreaKm2.toLocaleString()} km²
            </div>
          </div>
          <div>
            <div className="text-slate-500">Mean Composite Score</div>
            <div className="font-mono font-semibold text-base tabular-nums">
              {summary.meanCompositeRisk.toFixed(1)} / 100
            </div>
          </div>
          <div>
            <div className="text-slate-500">High / Critical Districts</div>
            <div className="font-mono font-semibold text-base tabular-nums text-rose-600">
              {summary.criticalCount + summary.highCount} of {summary.totalDistricts}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Active Projects & Waypoints</div>
            <div className="font-mono font-semibold text-base tabular-nums">
              {projects.length} proj · {waypoints.length} wpts
            </div>
          </div>
        </div>

        <div className="text-xs">
          <div className="font-semibold text-slate-900 dark:text-white mb-2">
            Active Model Weights (Normalized)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono tabular-nums">
            {(Object.keys(INDICATOR_META) as Array<keyof RiskWeights>).map((k) => (
              <div key={k} className="p-2 rounded bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] font-sans text-slate-500">{INDICATOR_META[k].shortLabel}</div>
                <div className="font-semibold">{norm[k].toFixed(1)}%</div>
              </div>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="text-left py-2 pr-3 font-medium">Region</th>
                <th className="text-right py-2 px-3 font-medium">Districts</th>
                <th className="text-right py-2 px-3 font-medium">Area (km²)</th>
                <th className="text-right py-2 px-3 font-medium">Mean Forest (%)</th>
                <th className="text-right py-2 px-3 font-medium">Rainfall (mm)</th>
                <th className="text-right py-2 px-3 font-medium">Mean Risk</th>
                <th className="text-left py-2 pl-3 font-medium">Level</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {regions.map((r) => (
                <tr key={r.region}>
                  <td className="py-2 pr-3 font-medium text-slate-900 dark:text-white">{r.region}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{r.districtCount}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{r.areaKm2.toLocaleString()}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{r.meanForestPct.toFixed(1)}%</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{r.meanRainfallMm}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">{r.meanScore.toFixed(1)}</td>
                  <td className="py-2 pl-3 font-medium" style={{ color: getRiskColor(r.riskLevel) }}>
                    {r.riskLevel}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {activeDataset && activeSortedFeatures.length > 0 && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Active Layer Tracking Registry ({activeDataset.name} · High Risk → Low Risk)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="text-left py-2 pr-3 font-medium">Grower / Site</th>
                    <th className="text-left py-2 px-3 font-medium">District</th>
                    <th className="text-left py-2 px-3 font-medium">Nearest Protected</th>
                    <th className="text-left py-2 px-3 font-medium">Buffer Band</th>
                    <th className="text-right py-2 pl-3 font-medium">Risk Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeSortedFeatures.slice(0, 25).map((f, i) => {
                    const label =
                      f.properties.grower_name ||
                      f.properties.site_name ||
                      f.properties.name ||
                      f.properties.station_id ||
                      `Site ${i + 1}`;
                    const lvl = (f.properties._grmasRiskLevel as 'Low' | 'Moderate' | 'High' | 'Critical') || 'Low';
                    return (
                      <tr key={i}>
                        <td className="py-1.5 pr-3 font-medium">{String(label)}</td>
                        <td className="py-1.5 px-3">{String(f.properties._grmasDistrict ?? 'Tanzania')}</td>
                        <td className="py-1.5 px-3 font-mono text-[11px]">
                          {String(f.properties._grmasNearestProtected ?? 'N/A')} ({String(f.properties._grmasProtectedDistKm ?? '-')} km)
                        </td>
                        <td className="py-1.5 px-3 font-mono text-[11px]">{String(f.properties._grmasBufferBand ?? '')}</td>
                        <td className="py-1.5 pl-3 text-right font-mono font-semibold" style={{ color: getRiskColor(lvl) }}>
                          {String(f.properties._grmasRiskScore ?? '-')} ({lvl})
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Cartographic Risk Bands &amp; Protected Buffer Map Figure
              </div>
              <div className="text-[11px] text-slate-500">
                Includes {protectedAreas.length} protected features (National Parks, Forest Reserves, Game Reserves, Ramsar &amp; Marine) with 0–5 / &gt;5–10 / &gt;10 km buffer bands.
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleGenerateMapPng(false)}
              disabled={generatingMap}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 cursor-pointer no-print"
            >
              {generatingMap ? 'Generating...' : generatedMapUrl ? 'Refresh Map Preview' : 'Render Map Preview'}
            </button>
          </div>
          {generatedMapUrl && (
            <div className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700">
              <img
                src={generatedMapUrl}
                alt="G-RMAS Tanzania Risk Bands and Protected Buffer Zones Cartographic Map"
                className="w-full h-auto block"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface SystemHealthViewProps {
  token: string;
  currentUser: UserAccount;
  users: UserAccount[];
  userInvites?: UserInviteRecord[];
  teamChannels?: TeamChannel[];
  backupSnapshots?: DatabaseBackupSnapshot[];
  appUpdates?: AppUpdateRecord[];
  onlineMode: boolean;
  connectivity: ConnectivityStatus;
  health: SystemHealthInfo | null;
  securityLogs: SecurityLogEntry[];
  onToggleOnlineMode: (online: boolean) => Promise<void>;
  onCheckConnectivity: () => Promise<void>;
  onRefreshHealth: () => Promise<void>;
  onRefreshState?: () => Promise<void>;
  onSecurityLockdownTriggered?: (ld: SecurityLockdownInfo) => void;
  onOpenAppDownloads?: () => void;
}

export const SystemHealthView: React.FC<SystemHealthViewProps> = ({
  token,
  currentUser,
  users,
  userInvites = [],
  teamChannels = [],
  backupSnapshots = [],
  appUpdates = [],
  onlineMode,
  connectivity,
  health,
  securityLogs,
  onToggleOnlineMode,
  onCheckConnectivity,
  onRefreshHealth,
  onRefreshState,
  onSecurityLockdownTriggered,
  onOpenAppDownloads,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);
  const [checkingConn, setCheckingConn] = useState(false);
  const [downloadingKit, setDownloadingKit] = useState(false);
  const [kitError, setKitError] = useState<string | null>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [triggeringShutdown, setTriggeringShutdown] = useState(false);

  // Automated Backups & Versioned Snapshots state
  const [backupLabel, setBackupLabel] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);

  // App Info & Recent Updates Database Registry state
  const [syncingUpdate, setSyncingUpdate] = useState(false);
  const [updateTitle, setUpdateTitle] = useState('');
  const [updateVersion, setUpdateVersion] = useState(health?.version || '4.2.1');
  const [updateCategory, setUpdateCategory] = useState<AppUpdateRecord['category']>('App Info');
  const [updateNotes, setUpdateNotes] = useState('');
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);

  const isAdmin = Boolean(currentUser.isOwner || currentUser.role === 'Administrator');
  const canDownloadApps = Boolean(isAdmin || currentUser.permissions?.canDownloadAppBuilds);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const handleCreateBackup = async () => {
    setBackupBusy(true);
    setBackupMsg(null);
    try {
      const res = await fetch('/api/backups', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          label: backupLabel.trim() || `Manual Snapshot (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`,
        }),
      });
      if (res.ok) {
        setBackupLabel('');
        setBackupMsg('Created encrypted-store version snapshot on server.');
        if (onRefreshState) await onRefreshState();
      }
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreBackup = async (id: string) => {
    setBackupBusy(true);
    setBackupMsg(null);
    try {
      const res = await fetch(`/api/backups/${id}/restore`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setBackupMsg(`Restored snapshot ${id} (automatic pre-restore safety snapshot saved).`);
        if (onRefreshState) await onRefreshState();
      }
    } finally {
      setBackupBusy(false);
    }
  };

  const handleDownloadBackup = async (id: string) => {
    const res = await fetch(`/api/backups/${id}/download`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const blob = await res.blob();
      triggerDownload(blob, `TerraNova_Backup_${id}.json`);
    }
  };

  const handleDeleteBackup = async (id: string) => {
    const res = await fetch(`/api/backups/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok && onRefreshState) {
      await onRefreshState();
    }
  };

  const handleImportBackupFile = async (file: File | undefined) => {
    if (!file) return;
    setBackupBusy(true);
    setBackupMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await fetch('/api/backups/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(parsed),
      });
      if (res.ok) {
        setBackupMsg(`Imported backup archive "${file.name}" into TerraNova database.`);
        if (onRefreshState) await onRefreshState();
      } else {
        const d = await res.json().catch(() => ({}));
        setBackupMsg(d.error || 'Invalid backup file.');
      }
    } catch {
      setBackupMsg('Unable to read backup JSON file.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSyncAppInfo = async () => {
    setSyncingUpdate(true);
    setUpdateMsg(null);
    try {
      const res = await fetch('/api/app-updates/sync', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setUpdateMsg('App Info verified, synced, and stored in the app database with automatic backup.');
        if (onRefreshState) await onRefreshState();
        await onRefreshHealth();
      }
    } finally {
      setSyncingUpdate(false);
    }
  };

  const handlePublishUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!updateTitle.trim() || !updateNotes.trim()) return;
    setSyncingUpdate(true);
    setUpdateMsg(null);
    try {
      const res = await fetch('/api/app-updates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          version: updateVersion.trim() || '4.2.1',
          title: updateTitle.trim(),
          category: updateCategory,
          notes: updateNotes.trim(),
          sectors: ['All Sectors', 'Forestry', 'Conservation', 'Agriculture', 'Watershed', 'Government'],
        }),
      });
      if (res.ok) {
        setUpdateTitle('');
        setUpdateNotes('');
        setUpdateMsg('Stored new App Info update permanently in the app database.');
        if (onRefreshState) await onRefreshState();
        await onRefreshHealth();
      }
    } finally {
      setSyncingUpdate(false);
    }
  };

  const handleEmergencyShutdown = async () => {
    setTriggeringShutdown(true);
    try {
      const res = await fetch('/api/security/emergency-shutdown', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: 'Administrator triggered manual emergency security shutdown' }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.lockdown && onSecurityLockdownTriggered) {
        onSecurityLockdownTriggered(data.lockdown);
      }
    } finally {
      setTriggeringShutdown(false);
    }
  };

  const [togglingOwnerLock, setTogglingOwnerLock] = useState(false);
  const handleToggleOwnerLock = async (nextLocked: boolean) => {
    setTogglingOwnerLock(true);
    try {
      const res = await fetch('/api/security/owner-lock', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ enabled: nextLocked }),
      });
      if (res.ok) {
        await onRefreshHealth();
        if (onRefreshState) await onRefreshState();
      }
    } finally {
      setTogglingOwnerLock(false);
    }
  };

  const handleDownloadPlatformKit = async (
    platform: 'windows' | 'macos' | 'android' | 'ios' | 'universal',
    filename: string
  ) => {
    setDownloadingKit(true);
    setKitError(null);
    try {
      const res = await fetch(`/api/app-downloads/${platform}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (err.code === 'NOT_ON_DOWNLOAD_ALLOWLIST' && onOpenAppDownloads) {
          onOpenAppDownloads();
        }
        setKitError(err.error || `Failed to package ${platform} application kit.`);
        return;
      }
      const blob = await res.blob();
      triggerDownload(blob, filename);
    } catch {
      setKitError(`Network error while generating ${platform} application kit.`);
    } finally {
      setDownloadingKit(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    setPwErr(null);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPwErr(data.error || 'Failed to update password.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setPwMsg('Password updated and re-hashed with scrypt.');
    } catch {
      setPwErr('Unable to reach authentication service.');
    }
  };

  const handleRunProbe = async () => {
    setCheckingConn(true);
    await onCheckConnectivity();
    await onRefreshHealth();
    setCheckingConn(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            System Health, Connectivity & Security Posture
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Control Online/Offline outbound access, inspect verified server security status, manage local credentials, and review audit logs.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onToggleOnlineMode(!onlineMode)}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer ${
              onlineMode
                ? 'bg-emerald-800 text-white'
                : 'bg-amber-600 text-white'
            }`}
          >
            {onlineMode ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{onlineMode ? 'Mode: ONLINE (HTTPS Allowlist)' : 'Mode: OFFLINE (Local Only)'}</span>
          </button>
          <button
            type="button"
            onClick={handleRunProbe}
            disabled={checkingConn}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingConn ? 'animate-spin' : ''}`} />
            <span>Test Connectivity</span>
          </button>
        </div>
      </div>

      {/* Connectivity & Runtime Health Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
            <Activity className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>Outbound Connectivity</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
            <div className="py-1.5 flex justify-between">
              <span className="font-sans text-slate-500">Policy Mode:</span>
              <span>{onlineMode ? 'ONLINE' : 'OFFLINE'}</span>
            </div>
            <div className="py-1.5 flex justify-between">
              <span className="font-sans text-slate-500">Open-Meteo HTTPS:</span>
              <span>{connectivity.openMeteoStatus}</span>
            </div>
            <div className="py-1.5 flex justify-between">
              <span className="font-sans text-slate-500">OSM Tile Server:</span>
              <span>{connectivity.osmTilesStatus}</span>
            </div>
            <div className="py-1.5 flex justify-between">
              <span className="font-sans text-slate-500">Cached Climate Nodes:</span>
              <span>{connectivity.cachedObservationsCount}</span>
            </div>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
            <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>Server & Security Posture</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
            <div className="py-1.5 flex justify-between">
              <span className="font-sans text-slate-500">Version:</span>
              <span>v{health?.version ?? '4.0.0'}</span>
            </div>
            <div className="py-1.5 flex justify-between">
              <span className="font-sans text-slate-500">Node / RSS Memory:</span>
              <span>
                {health?.nodeVersion ?? 'v22'} · {health?.memoryRssMb ?? 0} MB
              </span>
            </div>
            <div className="py-1.5 flex justify-between">
              <span className="font-sans text-slate-500">Auth / Active Sessions:</span>
              <span>
                scrypt · {health?.activeSessions ?? 1} active
              </span>
            </div>
            <div className="py-1.5 flex justify-between">
              <span className="font-sans text-slate-500">At-Rest Encryption:</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                {health?.encryptedAtRest !== false ? 'AES-256-GCM + HMAC-512' : 'Standard'}
              </span>
            </div>
            <div className="py-1.5 flex justify-between">
              <span className="font-sans text-slate-500">Owner Fortress Lock:</span>
              <span className={health?.ownerOnlyLock ? 'text-rose-600 font-semibold' : 'text-emerald-700 dark:text-emerald-400'}>
                {health?.ownerOnlyLock ? 'OWNER ONLY' : 'INVITED TEAM'}
              </span>
            </div>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
            <Lock className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>Actual Network &amp; Attack Defense</span>
          </div>
          <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
            {health?.bindBehavior ??
              'Express serves the workstation on port 3000. All remote climate & geocoding requests use a strict HTTPS allowlist with 7s timeouts.'}
          </p>
        </div>
      </div>

      {/* Founder User Invites, Teams Channels & Limited Access Control Manager */}
      {isAdmin && (
        <UserManagementPanel
          token={token}
          currentUser={currentUser}
          users={users}
          invites={userInvites}
          teamChannels={teamChannels}
          onUsersChanged={async () => {
            if (onRefreshState) await onRefreshState();
          }}
        />
      )}

      {/* Attack Sensitivity, 5-Second Anti-Inspection Vanish Shield & Emergency Security Shutdown */}
      <div className="p-5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 text-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-rose-900 dark:text-rose-200">
            <ShieldAlert className="w-4 h-4 text-rose-600" />
            <span>5-Second Anti-Inspection Vanish Shield &amp; Automatic Emergency Shutdown</span>
          </div>
          <p className="text-slate-700 dark:text-slate-300">
            Active Status: <strong className="font-mono">{health?.lockdownActive ? 'LOCKDOWN TRIGGERED' : 'ARMED (NORMAL)'}</strong> · Immediately blanks &amp; unmounts the entire app for 5 seconds on F12, DevTools/View-Source shortcuts, right-click inspection, invalid access links, or failed logins. Zero login entry point is visible on the public homepage; Founder signs in exclusively via Private Access Link and invited users via generated Invitation Links.
          </p>
        </div>
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={togglingOwnerLock}
              onClick={() => void handleToggleOwnerLock(!health?.ownerOnlyLock)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                health?.ownerOnlyLock
                  ? 'bg-emerald-800 hover:bg-emerald-900 text-white'
                  : 'bg-slate-900 dark:bg-amber-700 hover:opacity-90 text-white'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>
                {togglingOwnerLock
                  ? 'Updating Lock...'
                  : health?.ownerOnlyLock
                    ? 'Unlock Team Access'
                    : 'Enable Owner-Only Fortress Lock'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleEmergencyShutdown()}
              disabled={triggeringShutdown}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-700 hover:bg-rose-800 text-white cursor-pointer disabled:opacity-60"
            >
              {triggeringShutdown ? 'Shutting Down...' : 'Emergency Security Shutdown'}
            </button>
          </div>
        )}
      </div>

      {/* Automated Persistent Server Backups & App Info Update Database Registry */}
      {isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Automated Versioned Backups (100% Free Self-Contained Engine) */}
          <div className="lg:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Database className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>Automated Persistent Backups &amp; Snapshots (Free)</span>
              </div>
              <label className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium inline-flex items-center gap-1 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Import .json</span>
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    void handleImportBackupFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={backupLabel}
                onChange={(e) => setBackupLabel(e.target.value)}
                placeholder="Snapshot label (optional, e.g. Pre-Audit Baseline)"
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => void handleCreateBackup()}
                className="px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white font-semibold shrink-0 cursor-pointer disabled:opacity-60"
              >
                Create Snapshot
              </button>
            </div>

            {backupMsg && (
              <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200">
                {backupMsg}
              </div>
            )}

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {backupSnapshots.length === 0 ? (
                <div className="p-4 text-center text-slate-500">No snapshots recorded yet.</div>
              ) : (
                backupSnapshots.map((snap) => (
                  <div key={snap.id} className="p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-white truncate">{snap.label}</div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {snap.createdAt.slice(0, 16).replace('T', ' ')} · {snap.datasetsCount} datasets ·{' '}
                        {snap.projectsCount} projects · {(snap.sizeBytes / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleRestoreBackup(snap.id)}
                        title="Restore this snapshot"
                        className="p-1.5 rounded border border-emerald-300 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadBackup(snap.id)}
                        title="Download portable .json archive"
                        className="p-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteBackup(snap.id)}
                        title="Delete snapshot"
                        className="p-1.5 rounded border border-rose-300 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* App Info Update Button & Database Update Registry */}
          <div className="lg:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Sparkles className="w-4 h-4 text-sky-600" />
                <span>App Info Updates &amp; Database Registry</span>
              </div>
              <button
                type="button"
                disabled={syncingUpdate}
                onClick={() => void handleSyncAppInfo()}
                className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingUpdate ? 'animate-spin' : ''}`} />
                <span>Sync &amp; Update App Info</span>
              </button>
            </div>

            <form onSubmit={handlePublishUpdate} className="space-y-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  value={updateVersion}
                  onChange={(e) => setUpdateVersion(e.target.value)}
                  placeholder="v4.2.1"
                  className="px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <select
                  value={updateCategory}
                  onChange={(e) => setUpdateCategory(e.target.value as AppUpdateRecord['category'])}
                  className="col-span-2 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="App Info">App Info</option>
                  <option value="AOI GeoPackages">AOI GeoPackages</option>
                  <option value="Forestry Imagery">Forestry Imagery</option>
                  <option value="Risk Model">Risk Model</option>
                  <option value="Security Shield">Security Shield</option>
                </select>
              </div>
              <input
                type="text"
                required
                value={updateTitle}
                onChange={(e) => setUpdateTitle(e.target.value)}
                placeholder="Update title (e.g. Updated Tanzania Forest Reserve Boundaries 2026)"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <textarea
                rows={2}
                required
                value={updateNotes}
                onChange={(e) => setUpdateNotes(e.target.value)}
                placeholder="Describe update notes to store permanently in app database..."
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="submit"
                disabled={syncingUpdate}
                className="w-full py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-800 text-white font-semibold cursor-pointer"
              >
                Record &amp; Store Update in Database
              </button>
            </form>

            {updateMsg && (
              <div className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200">
                {updateMsg}
              </div>
            )}

            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {appUpdates.map((upd) => (
                <div key={upd.id} className="p-2.5 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white truncate">
                      v{upd.version} · {upd.title}
                    </span>
                    <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400 shrink-0">
                      {upd.category}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">{upd.notes}</div>
                  <div className="font-mono text-[10px] text-slate-400">
                    Stored {upd.appliedAt.slice(0, 16).replace('T', ' ')} by {upd.appliedBy}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Owner-Controlled Multi-Platform App Distribution (Windows, macOS, Android & iOS) */}
      {canDownloadApps && (
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Laptop className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>Independent Desktop (Windows &amp; macOS) &amp; Mobile (Android &amp; iOS) App Distribution</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-3xl">
                Visible strictly to the Founder Administrator unless explicitly granted per user or Teams channel via <strong>Download Desktop &amp; Mobile Apps</strong> in User Management. Package standalone Windows <code className="font-mono">.exe</code>, macOS Universal <code className="font-mono">.app/.dmg</code>, Android <code className="font-mono">.apk</code>, and iOS Xcode <code className="font-mono">.ipa</code> builds or install directly on your current device.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onOpenAppDownloads && (
                <button
                  type="button"
                  onClick={onOpenAppDownloads}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <MonitorDown className="w-3.5 h-3.5" />
                  <span>Open Multi-Platform App Hub</span>
                </button>
              )}

              {!isInstalled && (
                <button
                  type="button"
                  onClick={async () => {
                    if (isInstallable) {
                      await install();
                    } else {
                      setShowInstallHelp((v) => !v);
                    }
                  }}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <MonitorDown className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>{isInstallable ? 'Install On This Device' : 'Device Install Steps'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <button
              type="button"
              disabled={downloadingKit}
              onClick={() =>
                void handleDownloadPlatformKit(
                  'windows',
                  'TerraNova_Intelligence_Windows_Desktop_App_v4.3.0.zip'
                )
              }
              className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-emerald-500 text-left transition-colors cursor-pointer disabled:opacity-60"
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                <span>Windows PC (.exe)</span>
                <Package className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Electron + PyWebView + Inno Setup</div>
            </button>

            <button
              type="button"
              disabled={downloadingKit}
              onClick={() =>
                void handleDownloadPlatformKit(
                  'macos',
                  'TerraNova_Intelligence_macOS_Desktop_App_v4.3.0.zip'
                )
              }
              className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-emerald-500 text-left transition-colors cursor-pointer disabled:opacity-60"
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                <span>macOS (.app / .dmg)</span>
                <Package className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Apple Silicon M1–M4 + Intel Universal</div>
            </button>

            <button
              type="button"
              disabled={downloadingKit}
              onClick={() =>
                void handleDownloadPlatformKit(
                  'android',
                  'TerraNova_Intelligence_Android_APK_Kit_v4.3.0.zip'
                )
              }
              className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-emerald-500 text-left transition-colors cursor-pointer disabled:opacity-60"
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                <span>Android (.apk)</span>
                <Package className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Capacitor Android Studio Wrapper</div>
            </button>

            <button
              type="button"
              disabled={downloadingKit}
              onClick={() =>
                void handleDownloadPlatformKit(
                  'ios',
                  'TerraNova_Intelligence_iOS_Xcode_Kit_v4.3.0.zip'
                )
              }
              className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-emerald-500 text-left transition-colors cursor-pointer disabled:opacity-60"
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                <span>iOS (Xcode / .ipa)</span>
                <Package className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              </div>
              <div className="text-[11px] text-slate-500 mt-1">iPhone &amp; iPad Capacitor Wrapper</div>
            </button>
          </div>

          {isInstalled && (
            <div className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Running in standalone native Application window mode.</span>
            </div>
          )}

          {showInstallHelp && !isInstallable && !isInstalled && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              {isIOS ? (
                <p>
                  On Safari (iOS/iPadOS): tap the <strong>Share</strong> icon in the toolbar and choose <strong>Add to Home Screen</strong>.
                </p>
              ) : (
                <p>
                  On Windows, macOS, or Android: open the app URL directly in Chrome, Edge, or Safari (macOS Sonoma: <strong>File &rarr; Add to Dock</strong>) to install immediately as a standalone application, or download any native build kit above.
                </p>
              )}
            </div>
          )}

          {kitError && <div className="text-xs text-rose-600">{kitError}</div>}
        </div>
      )}

      {/* Password Change & Version Changelog */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form
          onSubmit={handlePasswordChange}
          className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <KeyRound className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>Account Security ({currentUser.username} · {currentUser.role})</span>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Current Password</label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">New Password (min 8 chars)</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          {pwErr && <div className="text-xs text-rose-600">{pwErr}</div>}
          {pwMsg && (
            <div className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{pwMsg}</span>
            </div>
          )}
          <button
            type="submit"
            className="w-full py-2 px-4 rounded-lg bg-slate-900 dark:bg-emerald-800 text-white text-xs font-medium cursor-pointer"
          >
            Update Password
          </button>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div className="font-medium text-slate-800 dark:text-slate-200 mb-1.5">
              Registered Local Users ({users.length})
            </div>
            <div className="space-y-1">
              {users.map((u) => (
                <div key={u.id} className="flex justify-between text-slate-500">
                  <span>{u.fullName} ({u.username})</span>
                  <span>{u.role}</span>
                </div>
              ))}
            </div>
          </div>
        </form>

        {/* Changelog & Security Logs */}
        <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white mb-2">
              <FileText className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span>G-RMAS Release Changelog (v4.0.0 Web Workstation)</span>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
              <div><strong>Version 4.0.0</strong> (Current) — Full-stack TypeScript/React/Express GIS workstation replacing standalone mock prototypes.</div>
              <div>· Added interactive Leaflet GIS workspace with Offline local vector canvas &amp; Online OpenStreetMap/OpenTopoMap tiles.</div>
              <div>· Added real WGS84 geodesic area/distance/buffer math, UTM Zone 35S–37S projection, and point-in-polygon spatial joins.</div>
              <div>· Added CSV, Excel (.xlsx), GeoJSON, and binary Shapefile (.zip) importer with validation &amp; deduplication.</div>
              <div>· Added scrypt credential hashing, first-run administrator claim, HMAC Bearer sessions, and HTTPS allowlist proxy.</div>
            </div>
          </div>

          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white mb-2">
              Security & Network Audit Log ({securityLogs.length})
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {securityLogs.slice(0, 30).map((log) => (
                <div key={log.id} className="py-2 flex items-start justify-between gap-3">
                  <div>
                    <span className="font-mono text-[11px] text-slate-400 mr-2">
                      {log.timestamp.slice(11, 19)}
                    </span>
                    <span className="font-mono font-medium text-emerald-700 dark:text-emerald-400 mr-2">
                      [{log.category}/{log.severity}]
                    </span>
                    <span className="text-slate-800 dark:text-slate-200">{log.message}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">{log.actor}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
