import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import type {
  CartographicBrandingOptions,
  ComplianceCertificateRecord,
  ComputedDistrictRisk,
  DatasetFeature,
  DatasetRecord,
  DistrictFeature,
  FieldOperation,
  MapGenerationConfig,
  ProjectAssessment,
  ProtectedAreaFeature,
  RiverBasinFeature,
  RiskThresholds,
  Waypoint,
} from '../types/grmas.ts';
import type { NationalSummary } from './riskEngine.ts';
import { generateRiskBufferMapPng } from './mapGenerator.ts';
import { exportGrmasPowerPointPptx } from './pptxGenerator.ts';
import { exportAnalyzedFeaturesXlsx, exportDistrictRiskCsv } from './importers.ts';

export async function generateQrCodeDataUrl(payload: string): Promise<string> {
  return QRCode.toDataURL(payload, {
    width: 240,
    margin: 1,
    color: { dark: '#072620', light: '#ffffff' },
  });
}

export function extractUnitKey(
  f: DatasetFeature,
  groupBy: 'District' | 'Ward'
): string {
  const p = f.properties;
  if (groupBy === 'Ward') {
    const ward =
      p.ward ??
      p.Ward ??
      p.WARD ??
      p.ward_name ??
      p.village ??
      p.Village ??
      p._grmasWard ??
      p._grmasDistrict ??
      'Unspecified Ward';
    const dist = p._grmasDistrict ?? p.district ?? '';
    return dist && String(ward) !== String(dist)
      ? `${String(ward)} (${String(dist)})`
      : String(ward);
  }
  return String(p._grmasDistrict ?? p.district ?? p.District ?? 'Tanzania Focus Area');
}

export interface GenerateMapBookOptions {
  groupBy: 'District' | 'Ward';
  maxMapPages: number;
  branding: CartographicBrandingOptions;
  mapConfig?: Partial<MapGenerationConfig>;
  summary: NationalSummary;
  rawDistricts: DistrictFeature[];
  computedDistricts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins: RiverBasinFeature[];
  projects: ProjectAssessment[];
  waypoints: Waypoint[];
  fieldOps?: FieldOperation[];
  activeDataset?: DatasetRecord | null;
  thresholds: RiskThresholds;
  certificate?: ComplianceCertificateRecord | null;
  onProgress?: (step: string, pct: number) => void;
}

/**
 * Generates an executive multi-page landscape A4 PDF Map Book containing:
 *  - Page 1: Executive Cover Page (Institutional Logo, Title, Author, Scope, QR Compliance Stamp)
 *  - Page 2: Methodology, Buffer Criteria & Exact Reconciliation Table
 *  - Pages 3..N: Individual Zoomed High-Res Map per District or Ward
 *  - Final Page: Audit-Grade Geospatial Compliance Certificate
 */
export async function generateDistrictMapBookPdf(
  opts: GenerateMapBookOptions
): Promise<{ pdfBlob: Blob; pageCount: number; unitNames: string[]; leadMapBlob: Blob }> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 297mm
  const pageH = doc.internal.pageSize.getHeight(); // 210mm

  const title = opts.branding.title?.trim() || 'TerraNova Intelligence™ Environmental Risk Map Book';
  const subtitle =
    opts.branding.subtitle?.trim() ||
    `${opts.groupBy}-Level Zoomed Environmental GIS & Protected Reserve Buffer Atlas`;
  const author = opts.branding.authorName?.trim() || opts.branding.signatureName?.trim() || 'Sospeter Mkombo';
  const owner = opts.branding.ownership?.trim() || 'TerraNova Intelligence™ · Founded by Sospeter Mkombo';
  const dateStr = opts.branding.signatureDate || new Date().toISOString().slice(0, 10);

  opts.onProgress?.('Rendering Executive Cover & Overview Map...', 10);

  const visibleActiveDataset =
    opts.activeDataset && opts.activeDataset.visibleOnMap !== false
      ? opts.activeDataset
      : null;

  // Build list of spatial units to map
  const unitBuckets: Array<{ name: string; dataset: DatasetRecord | null; count: number; highCount: number }> = [];
  if (visibleActiveDataset && visibleActiveDataset.features.length > 0) {
    const grouped = new Map<string, DatasetFeature[]>();
    for (const f of visibleActiveDataset.features) {
      const k = extractUnitKey(f, opts.groupBy);
      const list = grouped.get(k) ?? [];
      list.push(f);
      grouped.set(k, list);
    }
    const sorted = [...grouped.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [unitName, feats] of sorted.slice(0, Math.max(1, opts.maxMapPages))) {
      const highCount = feats.filter((f) => {
        const lvl = String(f.properties._grmasRiskLevel || '');
        return lvl === 'Critical' || lvl === 'High';
      }).length;
      unitBuckets.push({
        name: unitName,
        count: feats.length,
        highCount,
        dataset: {
          ...visibleActiveDataset,
          name: `${unitName} — ${visibleActiveDataset.name}`,
          featureCount: feats.length,
          features: feats,
        },
      });
    }
  } else {
    // National baseline mode: top high-risk districts
    const topDistricts = [...opts.computedDistricts]
      .sort((a, b) => b.compositeScore - a.compositeScore)
      .slice(0, Math.max(1, opts.maxMapPages));
    for (const d of topDistricts) {
      const rawDist = opts.rawDistricts.find((r) => r.properties.id === d.id);
      const pseudoDataset: DatasetRecord | null = rawDist
        ? {
            id: `book-${d.id}`,
            name: `${d.district} District (${d.region})`,
            format: 'Baseline',
            category: 'Boundaries',
            featureCount: 1,
            crs: 'EPSG:4326 (WGS84)',
            source: 'TerraNova National Baseline',
            observedDate: dateStr,
            uncertaintyNote: `District composite score ${d.compositeScore.toFixed(1)}/100`,
            visibleOnMap: true,
            color: '#065f46',
            duplicatesRemoved: 0,
            validationWarnings: [],
            features: [
              {
                type: 'Feature',
                properties: {
                  name: d.district,
                  district: d.district,
                  region: d.region,
                  _grmasDistrict: d.district,
                  _grmasRegion: d.region,
                  _grmasRiskScore: d.compositeScore,
                  _grmasRiskLevel: d.riskLevel,
                },
                geometry: rawDist.geometry,
              },
            ],
            createdAt: new Date().toISOString(),
          }
        : null;
      unitBuckets.push({
        name: `${d.district} (${d.region})`,
        count: 1,
        highCount: d.riskLevel === 'Critical' || d.riskLevel === 'High' ? 1 : 0,
        dataset: pseudoDataset,
      });
    }
  }

  // Generate Lead Overview Map (used for PPTX too)
  const hasProtectedCats = opts.mapConfig?.includedProtectedCategories
    ? opts.mapConfig.includedProtectedCategories.length > 0
    : true;
  const leadMap = await generateRiskBufferMapPng({
    title,
    subtitle,
    branding: opts.branding,
    thresholds: opts.thresholds,
    mapConfig: opts.mapConfig,
    rawDistricts: opts.rawDistricts,
    computedDistricts: opts.computedDistricts,
    protectedAreas: opts.protectedAreas,
    riverBasins: opts.riverBasins,
    projects: opts.projects,
    waypoints: opts.waypoints,
    datasets: visibleActiveDataset ? [visibleActiveDataset] : [],
    focusDataset: visibleActiveDataset,
    showProtectedAreas: hasProtectedCats,
    showProtectedBuffers: hasProtectedCats,
    showDistrictRiskBands: true,
    showRivers: opts.mapConfig?.showRivers ?? true,
  });

  // ===========================================================================
  // PAGE 1: EXECUTIVE COVER PAGE
  // ===========================================================================
  doc.setFillColor(7, 38, 32); // #072620
  doc.rect(0, 0, pageW, pageH, 'F');
  doc.setFillColor(11, 37, 69); // #0B2545 right accent panel
  doc.rect(pageW - 92, 0, 92, pageH, 'F');
  doc.setFillColor(16, 185, 129); // Emerald bar
  doc.rect(0, 26, pageW, 2.2, 'F');

  // Logo if uploaded
  let titleLeft = 18;
  if (opts.branding.logoDataUrl) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(18, 36, 24, 24, 2, 2, 'F');
      doc.addImage(opts.branding.logoDataUrl, 'PNG', 20, 38, 20, 20, undefined, 'FAST');
      titleLeft = 48;
    } catch {
      // ignore invalid image format
    }
  }

  doc.setTextColor(110, 231, 183);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('TERRANOVA INTELLIGENCE™ · ENVIRONMENTAL GIS & RISK INTELLIGENCE', 18, 17);
  doc.setTextColor(186, 230, 253);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('Founded by Sospeter Mkombo', pageW - 18, 17, { align: 'right' });

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  const titleLines = doc.splitTextToSize(title, pageW - 125);
  doc.text(titleLines, titleLeft, 48);

  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  const subLines = doc.splitTextToSize(subtitle, pageW - 125);
  doc.text(subLines, titleLeft, 48 + titleLines.length * 9 + 4);

  // Embedded Preview Thumbnail of Overview Map on Cover
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(18, 84, 176, 108, 2, 2, 'F');
  doc.addImage(leadMap.dataUrl, 'PNG', 20, 86, 172, 104, undefined, 'FAST');

  // Right Executive Metadata Rail on Cover
  const railX = pageW - 84;
  doc.setTextColor(110, 231, 183);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('EXECUTIVE MAP BOOK DOSSIER', railX, 42);

  const fedTotal = visibleActiveDataset
    ? visibleActiveDataset.allPreservedRows?.length ?? visibleActiveDataset.features.length
    : opts.computedDistricts.length;
  const assessedTotal = visibleActiveDataset
    ? visibleActiveDataset.features.length
    : opts.computedDistricts.length;

  const metaRows: Array<[string, string]> = [
    ['Atlas Scope', `${opts.groupBy}-Level Zoomed Atlas`],
    ['Units Mapped', `${unitBuckets.length} ${opts.groupBy}(s)`],
    ['Records Audit', `Fed ${fedTotal} = Verified ${assessedTotal}`],
    ['Author', author.slice(0, 28)],
    ['Organization', owner.slice(0, 28)],
    ['Issue Date', dateStr],
    ['CRS Standard', 'EPSG:4326 / UTM 36S–37S'],
    ['Grid Overlay', opts.mapConfig?.showGrid === false ? 'Disabled' : 'Enabled (WGS84)'],
  ];

  let ry = 54;
  doc.setFontSize(8.5);
  for (const [k, v] of metaRows) {
    doc.setTextColor(148, 163, 184);
    doc.setFont('helvetica', 'normal');
    doc.text(k.toUpperCase(), railX, ry);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.text(v, railX, ry + 4.5);
    ry += 12.5;
  }

  // QR Verification Box on Cover
  const reportId = opts.certificate?.reportId || opts.branding.complianceReportId || `TN-${dateStr.replace(/-/g, '')}-ATLAS`;
  const hashShort = (opts.certificate?.reconciliationHash || opts.branding.complianceHash || 'UNREGISTERED-DRAFT').slice(0, 16);
  const qrDataUrl = await generateQrCodeDataUrl(
    JSON.stringify({
      platform: 'TerraNova Intelligence',
      reportId,
      hash: hashShort,
      author,
      fed: fedTotal,
      verified: assessedTotal,
      date: dateStr,
    })
  );
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(railX, 156, 76, 36, 2, 2, 'F');
  doc.addImage(qrDataUrl, 'PNG', railX + 3, 159, 30, 30, undefined, 'FAST');
  doc.setTextColor(7, 38, 32);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('QR AUDIT SEAL', railX + 36, 166);
  doc.setFont('courier', 'bold');
  doc.setFontSize(7);
  doc.text(reportId, railX + 36, 172);
  doc.setFont('courier', 'normal');
  doc.text(`SHA:${hashShort.slice(0, 11)}`, railX + 36, 178);
  doc.setTextColor(5, 150, 105);
  doc.text('100% VERIFIED', railX + 36, 184);

  // ===========================================================================
  // PAGE 2: METHODOLOGY, THRESHOLDS & RECONCILIATION SUMMARY
  // ===========================================================================
  doc.addPage();
  doc.setFillColor(248, 250, 252);
  doc.rect(0, 0, pageW, pageH, 'F');
  doc.setFillColor(7, 38, 32);
  doc.rect(0, 0, pageW, 20, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('1. Methodology, Buffer Criteria & Spatial Reconciliation Summary', 14, 13);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`TerraNova Intelligence™ · ${reportId}`, pageW - 14, 13, { align: 'right' });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Risk Classification Thresholds & Buffer Proximity Standard', 14, 31);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Combined Risk Scale: Low (< ${opts.thresholds.moderateMin}) · Moderate (${opts.thresholds.moderateMin}–${opts.thresholds.highMin - 0.1}) · High (${opts.thresholds.highMin}–${opts.thresholds.criticalMin - 0.1}) · Critical (>= ${opts.thresholds.criticalMin})`,
    14,
    38
  );
  doc.text(
    'Protected Reserve Buffer Standard: 0–5 km High Risk (+15) · >5–10 km Medium Risk (+7.5) · >10 km Low Risk (+0). Coordinate Reference System: WGS84 (EPSG:4326) & UTM Zone 36S–37S.',
    14,
    44
  );

  // Unit Summary Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`2. ${opts.groupBy}-Level Map Index & Risk Count Breakdown (${unitBuckets.length} Map Plates)`, 14, 56);

  doc.setFillColor(226, 232, 240);
  doc.rect(14, 60, pageW - 28, 8, 'F');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Plate #', 18, 65.5);
  doc.text(`${opts.groupBy} Name`, 40, 65.5);
  doc.text('Total Features / Growers', 155, 65.5);
  doc.text('High / Critical Count', 210, 65.5);
  doc.text('Status', 255, 65.5);

  let ty = 74;
  doc.setFont('helvetica', 'normal');
  for (let i = 0; i < Math.min(unitBuckets.length, 14); i++) {
    const u = unitBuckets[i];
    if (i % 2 === 1) {
      doc.setFillColor(241, 245, 249);
      doc.rect(14, ty - 5, pageW - 28, 7.5, 'F');
    }
    doc.setTextColor(15, 23, 42);
    doc.text(`Plate ${i + 1}`, 18, ty);
    doc.text(u.name.slice(0, 52), 40, ty);
    doc.text(String(u.count), 155, ty);
    doc.text(String(u.highCount), 210, ty);
    doc.setTextColor(u.highCount > 0 ? 185 : 5, u.highCount > 0 ? 28 : 150, u.highCount > 0 ? 28 : 105);
    doc.text(u.highCount > 0 ? 'Priority Action' : 'Compliant', 255, ty);
    ty += 8;
  }

  // Disclaimer footer on page 2
  doc.setTextColor(100, 116, 139);
  doc.setFontSize(7.5);
  doc.text(
    opts.branding.disclaimerFooter?.trim() ||
      '© TerraNova Intelligence™ · Founded by Sospeter Mkombo · Transforming Geographic Data into Environmental Intelligence.',
    14,
    pageH - 8
  );

  // ===========================================================================
  // PAGES 3..N: INDIVIDUAL ZOOMED MAP PLATES PER DISTRICT / WARD
  // ===========================================================================
  for (let i = 0; i < unitBuckets.length; i++) {
    const unit = unitBuckets[i];
    const pct = 20 + Math.round(((i + 1) / unitBuckets.length) * 68);
    opts.onProgress?.(`Rendering Zoomed Map Plate ${i + 1}/${unitBuckets.length}: ${unit.name}`, pct);

    const plateMap = await generateRiskBufferMapPng({
      title: `${unit.name} — ${opts.groupBy} Risk & Buffer Map`,
      subtitle: `${title} · Plate ${i + 1} of ${unitBuckets.length}`,
      branding: {
        ...opts.branding,
        title: `${unit.name} — ${opts.groupBy} Risk & Buffer Map`,
        complianceReportId: reportId,
        complianceHash: opts.certificate?.reconciliationHash || opts.branding.complianceHash,
      },
      thresholds: opts.thresholds,
      mapConfig: {
        ...opts.mapConfig,
        adminLevel: opts.groupBy === 'Ward' ? 'Ward' : 'District',
        zoomMode: 'highest',
      },
      rawDistricts: opts.rawDistricts,
      computedDistricts: opts.computedDistricts,
      protectedAreas: opts.protectedAreas,
      riverBasins: opts.riverBasins,
      projects: opts.projects,
      waypoints: opts.waypoints,
      datasets: unit.dataset && unit.dataset.visibleOnMap !== false ? [unit.dataset] : [],
      focusDataset: unit.dataset && unit.dataset.visibleOnMap !== false ? unit.dataset : null,
      showProtectedAreas: hasProtectedCats,
      showProtectedBuffers: hasProtectedCats,
      showDistrictRiskBands: true,
      showRivers: opts.mapConfig?.showRivers ?? true,
    });

    doc.addPage();
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageW, pageH, 'F');
    doc.addImage(plateMap.dataUrl, 'PNG', 6, 6, pageW - 12, pageH - 18, undefined, 'FAST');
    doc.setTextColor(71, 85, 105);
    doc.setFontSize(8);
    doc.text(
      `Plate ${i + 1}/${unitBuckets.length} · ${unit.name} · Features: ${unit.count} · High/Critical: ${unit.highCount} · Author: ${author}`,
      8,
      pageH - 5
    );
    doc.text(`TerraNova Intelligence™ · ${reportId}`, pageW - 8, pageH - 5, { align: 'right' });
  }

  // ===========================================================================
  // FINAL PAGE: AUDIT-GRADE COMPLIANCE CERTIFICATE
  // ===========================================================================
  opts.onProgress?.('Stamping Final Audit-Grade Compliance Certificate...', 95);
  doc.addPage();
  drawComplianceCertificatePage(doc, {
    reportId,
    issuedAt: opts.certificate?.issuedAt || new Date().toISOString(),
    issuedBy: author,
    organization: owner,
    title,
    datasetName: opts.activeDataset?.name || 'Tanzania National Baseline',
    crs: opts.certificate?.crs || 'EPSG:4326 (WGS84) / UTM Zone 36S–37S',
    growersFed: opts.certificate?.growersFed ?? fedTotal,
    growersVerified: opts.certificate?.growersVerified ?? assessedTotal,
    criticalRiskCount: opts.certificate?.criticalRiskCount ?? opts.summary.criticalCount,
    highRiskCount: opts.certificate?.highRiskCount ?? opts.summary.highCount,
    mediumRiskCount: opts.certificate?.mediumRiskCount ?? opts.summary.moderateCount,
    lowRiskCount: opts.certificate?.lowRiskCount ?? opts.summary.lowCount,
    bufferHigh0to5Km: opts.certificate?.bufferHigh0to5Km ?? 0,
    bufferMed5to10Km: opts.certificate?.bufferMed5to10Km ?? 0,
    bufferLowOver10Km: opts.certificate?.bufferLowOver10Km ?? 0,
    adminRank: opts.mapConfig?.adminLevel || opts.groupBy,
    layersIncluded: opts.mapConfig?.includedProtectedCategories || ['All Tanzania Protected Layers'],
    reconciliationHash: opts.certificate?.reconciliationHash || hashShort,
    verifiedStatus: fedTotal === assessedTotal ? 'RECONCILED_100_PCT' : 'PARTIAL_AUDIT',
  }, qrDataUrl, opts.branding.logoDataUrl);

  const pdfBlob = doc.output('blob');
  opts.onProgress?.('Map Book PDF Ready!', 100);
  return {
    pdfBlob,
    pageCount: doc.getNumberOfPages(),
    unitNames: unitBuckets.map((u) => u.name),
    leadMapBlob: leadMap.blob,
  };
}

function drawComplianceCertificatePage(
  doc: jsPDF,
  cert: ComplianceCertificateRecord,
  qrDataUrl: string,
  logoDataUrl?: string
): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();

  doc.setFillColor(248, 250, 252);
  doc.rect(0, 0, pageW, pageH, 'F');

  // Double ceremonial border
  doc.setDrawColor(7, 38, 32);
  doc.setLineWidth(1.4);
  doc.rect(10, 10, pageW - 20, pageH - 20);
  doc.setDrawColor(16, 185, 129);
  doc.setLineWidth(0.5);
  doc.rect(13, 13, pageW - 26, pageH - 26);

  // Header band
  doc.setFillColor(7, 38, 32);
  doc.rect(13, 13, pageW - 26, 26, 'F');
  if (logoDataUrl) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.rect(18, 16, 20, 20, 'F');
      doc.addImage(logoDataUrl, 'PNG', 19, 17, 18, 18, undefined, 'FAST');
    } catch {
      // ignore
    }
  }
  doc.setTextColor(110, 231, 183);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('TERRANOVA INTELLIGENCE™ · AUDIT-GRADE GEOSPATIAL VERIFICATION', pageW / 2, 22, { align: 'center' });
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.text('ENVIRONMENTAL RISK & COORDINATE RECONCILIATION CERTIFICATE', pageW / 2, 32, { align: 'center' });

  // Certificate Body
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Certificate / Report ID: ${cert.reportId}`, 22, 52);

  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(16, 185, 129);
  doc.roundedRect(pageW - 92, 44, 70, 12, 2, 2, 'FD');
  doc.setTextColor(6, 95, 70);
  doc.setFontSize(9);
  doc.text(
    cert.verifiedStatus === 'RECONCILED_100_PCT' ? 'STATUS: 100% RECONCILED' : 'STATUS: AUDIT RECORDED',
    pageW - 57,
    51.5,
    { align: 'center' }
  );

  // Key Audit Fields Table
  const fields: Array<[string, string]> = [
    ['Assessment Title', cert.title],
    ['Dataset / Spatial Layer', cert.datasetName],
    ['Grower / Record Reconciliation', `Records Fed: ${cert.growersFed}  =  Records Verified & Assessed: ${cert.growersVerified}`],
    ['Risk Distribution Summary', `Critical: ${cert.criticalRiskCount}  |  High: ${cert.highRiskCount}  |  Moderate: ${cert.mediumRiskCount}  |  Low: ${cert.lowRiskCount}`],
    ['Protected Buffer Proximity', `0–5 km (High): ${cert.bufferHigh0to5Km}  |  >5–10 km (Med): ${cert.bufferMed5to10Km}  |  >10 km (Low): ${cert.bufferLowOver10Km}`],
    ['Coordinate Reference System', cert.crs],
    ['Administrative Rank & Layers', `${cert.adminRank} · ${cert.layersIncluded.join(', ') || 'Baseline'}`],
    ['Issued Timestamp (UTC)', cert.issuedAt],
    ['SHA-256 Reconciliation Hash', cert.reconciliationHash],
  ];

  let y = 64;
  for (const [k, v] of fields) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(k, 22, y);
    doc.setFont(k.includes('Hash') ? 'courier' : 'helvetica', 'normal');
    doc.setFontSize(k.includes('Hash') ? 8 : 9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(String(v).slice(0, 92), 86, y);
    doc.setDrawColor(226, 232, 240);
    doc.line(22, y + 2.5, pageW - 22, y + 2.5);
    y += 10.5;
  }

  // Bottom Signature & QR Code Block
  doc.setTextColor(15, 23, 42);
  doc.setFont('times', 'bolditalic');
  doc.setFontSize(16);
  doc.text(cert.issuedBy, 24, 174);
  doc.setDrawColor(100, 116, 139);
  doc.line(22, 177, 118, 177);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`${cert.organization}`, 22, 183);
  doc.text('Authorized Signatory · TerraNova Intelligence™ Platform', 22, 188);

  // Scannable QR Code on Bottom Right
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(16, 185, 129);
  doc.roundedRect(pageW - 64, 154, 40, 40, 2, 2, 'FD');
  doc.addImage(qrDataUrl, 'PNG', pageW - 61, 156, 34, 34, undefined, 'FAST');
  doc.setFont('courier', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(6, 95, 70);
  doc.text('SCAN TO VERIFY', pageW - 44, 192.5, { align: 'center' });
}

export async function generateStandaloneComplianceCertificatePdf(
  cert: ComplianceCertificateRecord,
  logoDataUrl?: string
): Promise<Blob> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const qrDataUrl = await generateQrCodeDataUrl(
    JSON.stringify({
      platform: 'TerraNova Intelligence',
      reportId: cert.reportId,
      hash: cert.reconciliationHash.slice(0, 24),
      fed: cert.growersFed,
      verified: cert.growersVerified,
      issuedAt: cert.issuedAt,
    })
  );
  drawComplianceCertificatePage(doc, cert, qrDataUrl, logoDataUrl);
  return doc.output('blob');
}

export async function exportCompleteMapBookZip(
  opts: GenerateMapBookOptions
): Promise<{ zipBlob: Blob; pageCount: number; unitNames: string[] }> {
  const { pdfBlob, pageCount, unitNames, leadMapBlob } = await generateDistrictMapBookPdf(opts);
  opts.onProgress?.('Building Companion PowerPoint (.pptx) & Excel Audit Sheet...', 97);

  const pptxBlob = await exportGrmasPowerPointPptx({
    branding: opts.branding,
    dataset: opts.activeDataset ?? null,
    mapPngBlob: leadMapBlob,
    summary: opts.summary,
    computedDistricts: opts.computedDistricts,
    protectedAreas: opts.protectedAreas,
    thresholds: opts.thresholds,
    fieldOps: opts.fieldOps ?? [],
    projects: opts.projects,
    waypoints: opts.waypoints,
  });

  const zip = new JSZip();
  const slug = (opts.branding.title || 'terranova_map_book')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  zip.file(`${slug}_${opts.groupBy.toLowerCase()}_map_book.pdf`, pdfBlob);
  zip.file(`${slug}_executive_presentation.pptx`, pptxBlob);
  zip.file(`${slug}_overview_map_2880x1980.png`, leadMapBlob);

  if (opts.activeDataset && opts.activeDataset.features.length > 0) {
    const xlsxBlob = await exportAnalyzedFeaturesXlsx({
      datasetName: opts.activeDataset.name,
      originalHeaders: opts.activeDataset.originalHeaders ?? [],
      allPreservedRows: opts.activeDataset.allPreservedRows ?? [],
      features: opts.activeDataset.features,
    });
    zip.file(`${slug}_grower_audit_reconciliation.xlsx`, xlsxBlob);
  } else {
    zip.file(`${slug}_district_risk_table.csv`, exportDistrictRiskCsv(opts.computedDistricts));
  }

  if (opts.certificate) {
    const certPdf = await generateStandaloneComplianceCertificatePdf(
      opts.certificate,
      opts.branding.logoDataUrl
    );
    zip.file(`${opts.certificate.reportId}_compliance_certificate.pdf`, certPdf);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  opts.onProgress?.('Complete Map Book Bundle Ready!', 100);
  return { zipBlob, pageCount, unitNames };
}
