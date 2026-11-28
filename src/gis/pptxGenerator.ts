import JSZip from 'jszip';
import type {
  AiPowerPointContent,
  CartographicBrandingOptions,
  ComputedDistrictRisk,
  DatasetFeature,
  DatasetRecord,
  FieldOperation,
  ProjectAssessment,
  ProtectedAreaFeature,
  RiskThresholds,
  Waypoint,
} from '../types/grmas.ts';
import type { NationalSummary } from './riskEngine.ts';

export interface ExportPowerPointParams {
  branding: CartographicBrandingOptions;
  dataset?: DatasetRecord | null;
  mapPngBlob: Blob;
  summary: NationalSummary;
  computedDistricts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  thresholds?: RiskThresholds;
  fieldOps?: FieldOperation[];
  projects?: ProjectAssessment[];
  waypoints?: Waypoint[];
  aiDeckContent?: AiPowerPointContent | null;
}

function escapeXml(value: string): string {
  return value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// 16:9 slide coordinates in EMUs (1 inch = 914400 EMUs; 13.333" x 7.5" = 12192000 x 6858000)
const SLIDE_W = 12192000;
const SLIDE_H = 6858000;

interface TextBoxSpec {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  lines: Array<{
    text: string;
    sizePt?: number;
    bold?: boolean;
    italic?: boolean;
    color?: string;
    align?: 'l' | 'ctr' | 'r';
  }>;
  fillHex?: string;
  borderHex?: string;
  rotDeg?: number;
}

function makeRectTextXml(spec: TextBoxSpec): string {
  const fillXml = spec.fillHex
    ? `<a:solidFill><a:srgbClr val="${spec.fillHex}"/></a:solidFill>`
    : '<a:noFill/>';
  const lineXml = spec.borderHex
    ? `<a:ln w="12700"><a:solidFill><a:srgbClr val="${spec.borderHex}"/></a:solidFill></a:ln>`
    : '<a:ln><a:noFill/></a:ln>';
  const rotAttr = spec.rotDeg ? ` rot="${Math.round(spec.rotDeg * 60000)}"` : '';

  const paras = spec.lines
    .map((ln) => {
      const sz = Math.round((ln.sizePt ?? 12) * 100);
      const b = ln.bold ? ' b="1"' : '';
      const i = ln.italic ? ' i="1"' : '';
      const clr = ln.color ?? '0F172A';
      const algn = ln.align ?? 'l';
      return `<a:p><a:pPr algn="${algn}"/><a:r><a:rPr lang="en-US" sz="${sz}"${b}${i} dirty="0"><a:solidFill><a:srgbClr val="${clr}"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>${escapeXml(ln.text)}</a:t></a:r></a:p>`;
    })
    .join('');

  return `<p:sp>
  <p:nvSpPr>
    <p:cNvPr id="${spec.id}" name="${escapeXml(spec.name)}"/>
    <p:cNvSpPr/>
    <p:nvPr/>
  </p:nvSpPr>
  <p:spPr>
    <a:xfrm${rotAttr}><a:off x="${spec.x}" y="${spec.y}"/><a:ext cx="${spec.w}" cy="${spec.h}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    ${fillXml}
    ${lineXml}
  </p:spPr>
  <p:txBody>
    <a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720"/>
    <a:lstStyle/>
    ${paras}
  </p:txBody>
</p:sp>`;
}

function makeWatermarkXml(id: number, branding: CartographicBrandingOptions): string {
  if (!branding.watermarkEnabled) return '';
  const text = (branding.watermarkText?.trim() || branding.ownership?.trim() || 'SMkombo GIS').toUpperCase();
  const alpha = Math.round(Math.max(0.05, Math.min(0.4, branding.watermarkOpacity ?? 0.14)) * 100000);
  return `<p:sp>
  <p:nvSpPr><p:cNvPr id="${id}" name="OwnershipWatermark"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
  <p:spPr>
    <a:xfrm rot="-1800000"><a:off x="1600000" y="2500000"/><a:ext cx="9000000" cy="1800000"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    <a:noFill/><a:ln><a:noFill/></a:ln>
  </p:spPr>
  <p:txBody>
    <a:bodyPr wrap="square"/>
    <a:lstStyle/>
    <a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="4400" b="1" dirty="0"><a:solidFill><a:srgbClr val="0F172A"><a:alpha val="${alpha}"/></a:srgbClr></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>${escapeXml(text)}</a:t></a:r></a:p>
  </p:txBody>
</p:sp>`;
}

function makeTableXml(
  id: number,
  x: number,
  y: number,
  w: number,
  h: number,
  colWidths: number[],
  headers: string[],
  rows: Array<Array<{ text: string; color?: string; bold?: boolean }>>
): string {
  const gridCols = colWidths.map((cw) => `<a:gridCol w="${cw}"/>`).join('');
  const headerCells = headers
    .map(
      (hdr) => `<a:tc>
      <a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1000" b="1" dirty="0"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>${escapeXml(hdr)}</a:t></a:r></a:p></a:txBody>
      <a:tcPr><a:solidFill><a:srgbClr val="0F2A24"/></a:solidFill></a:tcPr>
    </a:tc>`
    )
    .join('');

  const dataRowsXml = rows
    .map((row, rIdx) => {
      const bg = rIdx % 2 === 0 ? 'FFFFFF' : 'F8FAFC';
      const cellsXml = row
        .map(
          (cell) => `<a:tc>
          <a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="950"${cell.bold ? ' b="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${cell.color ?? '0F172A'}"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>${escapeXml(cell.text)}</a:t></a:r></a:p></a:txBody>
          <a:tcPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill></a:tcPr>
        </a:tc>`
        )
        .join('');
      return `<a:tr h="340000">${cellsXml}</a:tr>`;
    })
    .join('');

  return `<p:graphicFrame>
  <p:nvGraphicFramePr>
    <p:cNvPr id="${id}" name="PrioritySitesTable"/>
    <p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr>
    <p:nvPr/>
  </p:nvGraphicFramePr>
  <p:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></p:xfrm>
  <a:graphic>
    <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
      <a:tbl>
        <a:tblPr firstRow="1" bandRow="1"/>
        <a:tblGrid>${gridCols}</a:tblGrid>
        <a:tr h="360000">${headerCells}</a:tr>
        ${dataRowsXml}
      </a:tbl>
    </a:graphicData>
  </a:graphic>
</p:graphicFrame>`;
}

function wrapSlide(shapesXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${shapesXml}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
}

function getFeatureDisplayName(f: DatasetFeature, idx: number): string {
  const candidates = [
    'grower_name',
    'farmer_name',
    'site_name',
    'station_name',
    'farm_name',
    'name',
    'title',
    'site',
    'grower_id',
    'station_id',
    'id',
  ];
  for (const key of Object.keys(f.properties)) {
    if (candidates.includes(key.toLowerCase()) && f.properties[key] != null && String(f.properties[key]).trim() !== '') {
      return String(f.properties[key]);
    }
  }
  return `Site ${idx + 1}`;
}

function getFeatureScore(f: DatasetFeature): number {
  const n = Number(f.properties._grmasRiskScore);
  if (Number.isFinite(n)) return n;
  const band = String(f.properties._grmasBufferBand || '');
  if (band.includes('High Risk')) return 72;
  if (band.includes('Medium Risk')) return 52;
  return 30;
}

function riskHexColor(level: string): string {
  if (level === 'Critical') return '991B1B';
  if (level === 'High') return 'DC2626';
  if (level === 'Moderate') return 'D97706';
  return '16A34A';
}

export async function exportGrmasPowerPointPptx(params: ExportPowerPointParams): Promise<Blob> {
  const {
    branding,
    dataset,
    mapPngBlob,
    summary,
    computedDistricts,
    protectedAreas,
    thresholds,
    fieldOps = [],
    projects = [],
    waypoints = [],
    aiDeckContent = null,
  } = params;
  const zip = new JSZip();

  const title =
    aiDeckContent?.deckTitle?.trim() ||
    branding.title?.trim() ||
    (dataset ? `G-RMAS Risk & Buffer Tracking: ${dataset.name}` : 'G-RMAS Tanzania Environmental Intelligence & Tracking Report');
  const ownership = branding.ownership?.trim() || 'SMkombo Environmental GIS & Risk Intelligence';
  const authorName = branding.authorName?.trim() || branding.signatureName?.trim() || 'S. Mkombo';
  const subtitle =
    aiDeckContent?.deckSubtitle?.trim() ||
    branding.subtitle?.trim() ||
    `${ownership} · Author: ${authorName} · Tanzania Spatial Risk Bands & Protected Reserve Buffers`;
  const sigName = branding.signatureName?.trim() || authorName;
  const sigTitle = branding.signatureTitle?.trim() || 'Lead Environmental GIS Analyst';
  const sigDate = branding.signatureDate?.trim() || new Date().toISOString().slice(0, 10);

  const footerText = `${ownership}  |  Author: ${authorName}  |  Signed: ${sigName} (${sigTitle})  |  ${sigDate}`;

  // Prepare High -> Low sorted features across all geometries (Point, LineString midpoint, Polygon centroid)
  const sortedPoints = (dataset?.features ?? [])
    .map((f, idx) => {
      let lat = '';
      let lon = '';
      if (f.geometry.type === 'Point') {
        lat = f.geometry.coordinates[1].toFixed(4);
        lon = f.geometry.coordinates[0].toFixed(4);
      } else if (f.geometry.type === 'LineString' && f.geometry.coordinates.length > 0) {
        const mid = f.geometry.coordinates[Math.floor(f.geometry.coordinates.length / 2)];
        lat = mid[1].toFixed(4);
        lon = mid[0].toFixed(4);
      } else if (f.geometry.type === 'Polygon' && f.geometry.coordinates[0]?.length) {
        const ring = f.geometry.coordinates[0];
        const avgLon = ring.reduce((s, p) => s + p[0], 0) / ring.length;
        const avgLat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
        lat = avgLat.toFixed(4);
        lon = avgLon.toFixed(4);
      }
      const level = String(f.properties._grmasRiskLevel || 'Low');
      const band = String(f.properties._grmasBufferBand || '>10 km · Low Risk');
      const trackingAction =
        level === 'Critical' || band.includes('High Risk')
          ? 'Immediate Field Audit (48h)'
          : level === 'High' || band.includes('Medium Risk')
            ? 'Monthly Patrol & Buffer Check'
            : level === 'Moderate'
              ? 'Quarterly NDVI Review'
              : 'Routine Telemetry Watch';
      return {
        feature: f,
        name: getFeatureDisplayName(f, idx),
        score: getFeatureScore(f),
        level,
        district: String(f.properties._grmasDistrict || 'Tanzania'),
        region: String(f.properties._grmasRegion || ''),
        nearest: String(f.properties._grmasNearestProtected || 'N/A'),
        distKm: f.properties._grmasProtectedDistKm != null ? `${f.properties._grmasProtectedDistKm} km` : 'N/A',
        band,
        trackingAction,
        lat,
        lon,
      };
    })
    .filter((pt) => pt.lat !== '' && pt.lon !== '')
    .sort((a, b) => b.score - a.score);

  const slides: Array<{ xml: string; relsXml: string }> = [];
  const defaultSlideRel = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;

  // SLIDE 1: Cover Slide
  const s1Shapes = [
    makeRectTextXml({
      id: 2,
      name: 'TopBanner',
      x: 0,
      y: 0,
      w: SLIDE_W,
      h: 1100000,
      fillHex: '0F2A24',
      lines: [
        { text: ownership, sizePt: 14, bold: true, color: '6EE7B7' },
        { text: 'G-RMAS ENVIRONMENTAL INTELLIGENCE, GIS RISK MAPPING & TRACKING', sizePt: 11, color: 'CBD5E1' },
      ],
    }),
    makeRectTextXml({
      id: 3,
      name: 'CoverTitle',
      x: 700000,
      y: 1600000,
      w: 10800000,
      h: 2200000,
      lines: [
        { text: title, sizePt: 30, bold: true, color: '0F172A' },
        { text: subtitle, sizePt: 15, color: '475569' },
      ],
    }),
    makeRectTextXml({
      id: 4,
      name: 'ScopeCard',
      x: 700000,
      y: 4050000,
      w: 5600000,
      h: 1950000,
      fillHex: 'F8FAFC',
      borderHex: 'CBD5E1',
      lines: [
        {
          text: dataset
            ? `Active Tracking Layer: ${dataset.name} (${dataset.format} · ${dataset.featureCount} features)`
            : `National Tracking Scope: ${summary.totalDistricts} Districts (All 31 Regions)`,
          sizePt: 12,
          bold: true,
        },
        { text: `Protected Features Screened: ${protectedAreas.length} Parks, Forest & Game Reserves`, sizePt: 11, color: '334155' },
        { text: 'Buffer Standard: 0–5 km High Risk | >5–10 km Medium Risk | >10 km Low Risk', sizePt: 11, color: '334155' },
        {
          text: thresholds
            ? `Combined Risk Thresholds: Moderate ≥${thresholds.moderateMin} · High ≥${thresholds.highMin} · Critical ≥${thresholds.criticalMin}`
            : `Field Tracking Baseline: ${fieldOps.length} Operations · ${waypoints.length} GPS Waypoints`,
          sizePt: 10.5,
          color: '475569',
        },
        { text: `Spatial Reference: WGS84 (EPSG:4326) · Generated ${sigDate}`, sizePt: 10.5, color: '64748B' },
      ],
    }),
    makeRectTextXml({
      id: 5,
      name: 'SignatureBox',
      x: 6600000,
      y: 4050000,
      w: 4900000,
      h: 1950000,
      fillHex: 'F0FDF4',
      borderHex: '065F46',
      lines: [
        { text: 'OWNERSHIP & AUTHORIZED SIGNATURE', sizePt: 10, bold: true, color: '065F46' },
        { text: `Organization: ${ownership}`, sizePt: 11, color: '0F172A' },
        { text: sigName, sizePt: 18, bold: true, italic: true, color: '065F46' },
        { text: `${sigTitle} · Date: ${sigDate}`, sizePt: 10.5, color: '475569' },
      ],
    }),
    makeWatermarkXml(6, branding),
  ].join('\n');
  slides.push({ xml: wrapSlide(s1Shapes), relsXml: defaultSlideRel });

  // SLIDE 2: High-Resolution Cartographic Map Slide
  const mapBytes = await mapPngBlob.arrayBuffer();
  zip.file('ppt/media/map1.png', mapBytes);

  const s2Shapes = [
    makeRectTextXml({
      id: 2,
      name: 'MapHeader',
      x: 400000,
      y: 200000,
      w: 11392000,
      h: 500000,
      lines: [
        { text: `${title} — Entire Tanzania Combined Risk & Location Detail Map (2880×1980 px)`, sizePt: 15.5, bold: true, color: '0F172A' },
      ],
    }),
    `<p:pic>
      <p:nvPicPr><p:cNvPr id="3" name="CartographicMap"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
      <p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
      <p:spPr><a:xfrm><a:off x="800000" y="720000"/><a:ext cx="10592000" cy="5600000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
    </p:pic>`,
    makeRectTextXml({
      id: 4,
      name: 'MapFooter',
      x: 400000,
      y: 6420000,
      w: 11392000,
      h: 320000,
      lines: [{ text: footerText, sizePt: 9.5, color: '64748B', align: 'r' }],
    }),
    makeWatermarkXml(5, branding),
  ].join('\n');
  const s2Rel = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/map1.png"/>
</Relationships>`;
  slides.push({ xml: wrapSlide(s2Shapes), relsXml: s2Rel });

  // AI-AUTHORED EXECUTIVE & ANALYTICAL SLIDES (when generated via Gemini AI PPT Writer)
  if (aiDeckContent && Array.isArray(aiDeckContent.slides) && aiDeckContent.slides.length > 0) {
    aiDeckContent.slides.forEach((aiSlide, idx) => {
      const bulletLines = (aiSlide.bullets ?? []).slice(0, 6).map((b) => ({
        text: `•  ${b}`,
        sizePt: 13.5,
        color: '1E293B',
      }));
      const aiShapes = [
        makeRectTextXml({
          id: 2,
          name: `AiBanner_${idx}`,
          x: 0,
          y: 0,
          w: SLIDE_W,
          h: 980000,
          fillHex: '0F2A24',
          lines: [
            { text: aiSlide.slideTitle || `Analytical Brief ${idx + 1}`, sizePt: 20, bold: true, color: 'FFFFFF' },
            { text: aiSlide.subtitle || subtitle, sizePt: 11, color: 'A7F3D0' },
          ],
        }),
        makeRectTextXml({
          id: 3,
          name: `AiCallout_${idx}`,
          x: 450000,
          y: 1200000,
          w: 3600000,
          h: 4700000,
          fillHex: 'F0FDF4',
          borderHex: '065F46',
          lines: [
            { text: 'KEY INTELLIGENCE METRIC', sizePt: 10, bold: true, color: '065F46' },
            { text: aiSlide.calloutMetric || 'Tanzania Spatial Brief', sizePt: 18, bold: true, color: '0F172A' },
            { text: ' ', sizePt: 8 },
            { text: 'EXECUTIVE TAKEAWAY', sizePt: 10, bold: true, color: '065F46' },
            { text: aiSlide.keyTakeaway || '', sizePt: 12.5, color: '1E293B' },
            { text: ' ', sizePt: 8 },
            { text: 'PRESENTER NOTES', sizePt: 9.5, bold: true, color: '475569' },
            { text: (aiSlide.speakerNotes || '').slice(0, 260), sizePt: 10, italic: true, color: '475569' },
          ],
        }),
        makeRectTextXml({
          id: 4,
          name: `AiBullets_${idx}`,
          x: 4300000,
          y: 1200000,
          w: 7442000,
          h: 4700000,
          fillHex: 'F8FAFC',
          borderHex: 'CBD5E1',
          lines: [
            { text: 'ANALYTICAL FINDINGS & STRATEGIC POINTS', sizePt: 11, bold: true, color: '0F2A24' },
            { text: ' ', sizePt: 6 },
            ...bulletLines,
          ],
        }),
        makeRectTextXml({
          id: 5,
          name: `AiFooter_${idx}`,
          x: 450000,
          y: 6380000,
          w: 11292000,
          h: 320000,
          lines: [{ text: footerText, sizePt: 9.5, color: '64748B', align: 'r' }],
        }),
        makeWatermarkXml(6, branding),
      ].join('\n');
      slides.push({ xml: wrapSlide(aiShapes), relsXml: defaultSlideRel });
    });
  }

  // SLIDE 3: Buffer Proximity & Risk Category Summary Slide
  const high05 = sortedPoints.filter((p) => p.band.includes('High Risk')).length;
  const med510 = sortedPoints.filter((p) => p.band.includes('Medium Risk')).length;
  const low10 = sortedPoints.filter((p) => !p.band.includes('High Risk') && !p.band.includes('Medium Risk')).length;
  const critSites = sortedPoints.filter((p) => p.level === 'Critical').length;
  const highSites = sortedPoints.filter((p) => p.level === 'High').length;
  const modSites = sortedPoints.filter((p) => p.level === 'Moderate').length;
  const lowSites = sortedPoints.filter((p) => p.level === 'Low').length;
  const meanSiteScore =
    sortedPoints.length > 0
      ? (sortedPoints.reduce((a, b) => a + b.score, 0) / sortedPoints.length).toFixed(1)
      : summary.meanCompositeRisk.toFixed(1);

  const npCount = protectedAreas.filter((p) => p.properties.featureCategory === 'National Park').length;
  const frCount = protectedAreas.filter((p) => p.properties.featureCategory === 'Forest Reserve').length;
  const grCount = protectedAreas.filter((p) => p.properties.featureCategory === 'Game Reserve').length;
  const otherPaCount = protectedAreas.length - npCount - frCount - grCount;

  const s3Shapes = [
    makeRectTextXml({
      id: 2,
      name: 'SummaryHeader',
      x: 450000,
      y: 260000,
      w: 11292000,
      h: 650000,
      lines: [
        { text: 'Executive Risk & Protected Buffer Tracking Summary', sizePt: 20, bold: true, color: '0F172A' },
        { text: subtitle, sizePt: 11, color: '475569' },
      ],
    }),
    makeRectTextXml({
      id: 3,
      name: 'BufferCard',
      x: 450000,
      y: 1100000,
      w: 5500000,
      h: 2650000,
      fillHex: 'F8FAFC',
      borderHex: 'CBD5E1',
      lines: [
        { text: 'PROTECTED RESERVE BUFFER BANDS', sizePt: 12, bold: true, color: '0F172A' },
        {
          text: sortedPoints.length > 0
            ? `0–5 km High Risk Band: ${high05} tracked coordinates`
            : `Critical + High Risk Districts: ${summary.criticalCount + summary.highCount} of ${summary.totalDistricts}`,
          sizePt: 12,
          bold: true,
          color: 'DC2626',
        },
        {
          text: sortedPoints.length > 0
            ? `>5–10 km Medium Risk Band: ${med510} tracked coordinates`
            : `Moderate Risk Districts: ${summary.moderateCount} of ${summary.totalDistricts}`,
          sizePt: 12,
          bold: true,
          color: 'D97706',
        },
        {
          text: sortedPoints.length > 0
            ? `>10 km Low Risk Band: ${low10} tracked coordinates`
            : `Low Risk Districts: ${summary.lowCount} of ${summary.totalDistricts}`,
          sizePt: 12,
          bold: true,
          color: '16A34A',
        },
        {
          text: `Protected Features: ${npCount} Nat. Parks · ${frCount} Forest Reserves · ${grCount} Game Reserves · ${otherPaCount} Conservation/Ramsar/Marine`,
          sizePt: 10,
          color: '475569',
        },
      ],
    }),
    makeRectTextXml({
      id: 4,
      name: 'RiskDistCard',
      x: 6200000,
      y: 1100000,
      w: 5542000,
      h: 2650000,
      fillHex: 'F8FAFC',
      borderHex: 'CBD5E1',
      lines: [
        { text: 'RISK CLASSIFICATION BREAKDOWN (HIGH → LOW)', sizePt: 12, bold: true, color: '0F172A' },
        { text: `Mean Composite Risk Index: ${meanSiteScore} / 100`, sizePt: 13, bold: true, color: '0F172A' },
        {
          text: sortedPoints.length > 0
            ? `Critical: ${critSites}  |  High: ${highSites}  |  Moderate: ${modSites}  |  Low: ${lowSites}`
            : `Critical: ${summary.criticalCount}  |  High: ${summary.highCount}  |  Moderate: ${summary.moderateCount}  |  Low: ${summary.lowCount}`,
          sizePt: 11.5,
          bold: true,
          color: '334155',
        },
        {
          text: thresholds
            ? `Thresholds Applied: Mod ≥ ${thresholds.moderateMin} · High ≥ ${thresholds.highMin} · Critical ≥ ${thresholds.criticalMin}`
            : 'Thresholds Applied: Standard National Multi-Criteria Calibration',
          sizePt: 10.5,
          color: '334155',
        },
        { text: `Monitored Tanzania Area: ${summary.totalAreaKm2.toLocaleString()} km² · Mean Canopy: ${summary.meanForestCoverPct}%`, sizePt: 10.5, color: '475569' },
      ],
    }),
    makeRectTextXml({
      id: 5,
      name: 'SummarySignOff',
      x: 450000,
      y: 4000000,
      w: 11292000,
      h: 1950000,
      fillHex: 'F0FDF4',
      borderHex: '065F46',
      lines: [
        { text: 'AUTHORIZATION & TRACKING GOVERNANCE STATEMENT', sizePt: 11, bold: true, color: '065F46' },
        { text: `Prepared by ${ownership} using WGS84 (EPSG:4326) geodesic spatial math, UTM Zone 35S–37S transformation, and multi-criteria environmental weighting.`, sizePt: 11, color: '1E293B' },
        { text: `Authorized Signature: ${sigName} — ${sigTitle} (${sigDate})`, sizePt: 12, bold: true, color: '065F46' },
      ],
    }),
    makeRectTextXml({
      id: 6,
      name: 'SummaryFooter',
      x: 450000,
      y: 6380000,
      w: 11292000,
      h: 320000,
      lines: [{ text: footerText, sizePt: 9.5, color: '64748B', align: 'r' }],
    }),
    makeWatermarkXml(7, branding),
  ].join('\n');
  slides.push({ xml: wrapSlide(s3Shapes), relsXml: defaultSlideRel });

  // SLIDE 4: Field Operations, Waypoints & Buffer Compliance Tracking Matrix
  const opsFlagged = fieldOps.filter((o) => o.status === 'Flagged').length;
  const opsInProg = fieldOps.filter((o) => o.status === 'In Progress').length;
  const opsDone = fieldOps.filter((o) => o.status === 'Completed').length;
  const opsPlanned = fieldOps.filter((o) => o.status === 'Planned').length;
  const verifiedWpts = waypoints.filter((w) => w.verified).length;
  const overlapProjects = projects.filter((p) => p.protectedAreaOverlap).length;

  const complianceRows = [
    [
      { text: 'Critical / 0–5 km High Risk', color: '991B1B', bold: true },
      { text: String(sortedPoints.length > 0 ? critSites + high05 : summary.criticalCount), bold: true },
      { text: '48-Hour Ground Verification' },
      { text: 'Boundary beacon audit, buffer enforcement & patrol escalation' },
      { text: 'Field Officer / TAWA / TFS' },
    ],
    [
      { text: 'High Risk Band', color: 'DC2626', bold: true },
      { text: String(sortedPoints.length > 0 ? highSites : summary.highCount), bold: true },
      { text: 'Bi-Weekly Patrol Cycle' },
      { text: 'Watershed runoff sampling, encroachment & canopy tracking' },
      { text: 'Regional GIS & Basin Team' },
    ],
    [
      { text: '>5–10 km Medium Risk', color: 'D97706', bold: true },
      { text: String(sortedPoints.length > 0 ? med510 + modSites : summary.moderateCount), bold: true },
      { text: 'Monthly Remote + Field Check' },
      { text: 'NDVI trend watch, agricultural buffer compliance verification' },
      { text: 'District Environmental Officer' },
    ],
    [
      { text: '>10 km Low Risk Band', color: '16A34A', bold: true },
      { text: String(sortedPoints.length > 0 ? low10 + lowSites : summary.lowCount), bold: true },
      { text: 'Quarterly Telemetry Sync' },
      { text: 'Automated climate, rainfall & GPX waypoint reconciliation' },
      { text: 'SMkombo GIS Intelligence Desk' },
    ],
  ];

  const s4Shapes = [
    makeRectTextXml({
      id: 2,
      name: 'TrackingHeader',
      x: 400000,
      y: 220000,
      w: 11392000,
      h: 580000,
      lines: [
        { text: 'Field Operations, GPS Waypoints & Compliance Tracking Matrix', sizePt: 18, bold: true, color: '0F172A' },
        { text: 'Operational follow-up cadence, active field patrols, and protected corridor compliance SLA tracking', sizePt: 11, color: '475569' },
      ],
    }),
    makeRectTextXml({
      id: 3,
      name: 'OpsStatusStrip',
      x: 400000,
      y: 940000,
      w: 11392000,
      h: 1200000,
      fillHex: 'F8FAFC',
      borderHex: 'CBD5E1',
      lines: [
        {
          text: `FIELD TRACKING PULSE:   Operations (${fieldOps.length} total): ${opsFlagged} Flagged · ${opsInProg} In Progress · ${opsPlanned} Planned · ${opsDone} Completed`,
          sizePt: 11.5,
          bold: true,
          color: '0F172A',
        },
        {
          text: `GPS WAYPOINTS & PROJECTS:   ${waypoints.length} Waypoints (${verifiedWpts} verified)  |  ${projects.length} Project Assessments (${overlapProjects} inside protected buffers)`,
          sizePt: 11,
          color: '334155',
        },
        {
          text: `ACTIVE LAYER TRACKING:   ${dataset ? `${dataset.name} (${dataset.format}) — ${sortedPoints.length} tracked geometries sorted High Risk → Low Risk` : 'Tanzania National 33-District Baseline Monitoring'}`,
          sizePt: 10.5,
          color: '065F46',
        },
      ],
    }),
    makeTableXml(
      4,
      400000,
      2350000,
      11392000,
      3650000,
      [2200000, 1200000, 2100000, 3892000, 2000000],
      ['Tracking Risk Tier', 'Units Tracked', 'Monitoring SLA', 'Required Field & GIS Tracking Action', 'Assigned Lead'],
      complianceRows
    ),
    makeRectTextXml({
      id: 5,
      name: 'TrackingFooter',
      x: 400000,
      y: 6380000,
      w: 11392000,
      h: 320000,
      lines: [{ text: footerText, sizePt: 9.5, color: '64748B', align: 'r' }],
    }),
    makeWatermarkXml(6, branding),
  ].join('\n');
  slides.push({ xml: wrapSlide(s4Shapes), relsXml: defaultSlideRel });

  // SLIDE 5+: Detailed Priority Tracking Registry Ordered from High Risk -> Low Risk
  const tableRecords =
    sortedPoints.length > 0
      ? sortedPoints.map((pt, idx) => [
          { text: `#${idx + 1}`, bold: true },
          { text: pt.name.slice(0, 22), bold: true },
          { text: `${pt.lat}, ${pt.lon}` },
          { text: `${pt.district.slice(0, 16)}` },
          { text: `${pt.nearest.slice(0, 18)} (${pt.distKm})` },
          {
            text: pt.band.replace(' · ', ' '),
            color: pt.band.includes('High') ? 'DC2626' : pt.band.includes('Medium') ? 'D97706' : '16A34A',
          },
          { text: `${pt.level} (${pt.score.toFixed(1)})`, color: riskHexColor(pt.level), bold: true },
          { text: pt.trackingAction },
        ])
      : [...computedDistricts]
          .sort((a, b) => b.compositeScore - a.compositeScore)
          .slice(0, 30)
          .map((d, idx) => [
            { text: `#${idx + 1}`, bold: true },
            { text: d.district.slice(0, 22), bold: true },
            { text: `${d.centroid[0].toFixed(3)}, ${d.centroid[1].toFixed(3)}` },
            { text: d.region },
            { text: `${d.areaKm2.toLocaleString()} km²` },
            { text: d.utmZone },
            { text: `${d.riskLevel} (${d.compositeScore.toFixed(1)})`, color: riskHexColor(d.riskLevel), bold: true },
            { text: d.riskLevel === 'Critical' || d.riskLevel === 'High' ? 'Priority Intervention' : 'Routine Telemetry' },
          ]);

  const tableHeaders =
    sortedPoints.length > 0
      ? ['Rank', 'Grower / Site', 'Coordinates', 'District', 'Nearest Protected (km)', 'Buffer Band', 'Risk (Score)', 'Tracking Action']
      : ['Rank', 'District', 'Centroid', 'Region', 'Area', 'UTM Zone', 'Risk (Score)', 'Tracking Status'];

  const colWidths = [580000, 1750000, 1450000, 1250000, 2000000, 1450000, 1320000, 1700000];
  const rowsPerSlide = 10;
  for (let start = 0; start < tableRecords.length; start += rowsPerSlide) {
    const chunk = tableRecords.slice(start, start + rowsPerSlide);
    const pageIdx = Math.floor(start / rowsPerSlide) + 1;
    const totalPages = Math.min(10, Math.ceil(tableRecords.length / rowsPerSlide));
    const sShapes = [
      makeRectTextXml({
        id: 2,
        name: 'TableHeader',
        x: 350000,
        y: 220000,
        w: 11492000,
        h: 550000,
        lines: [
          {
            text: `Detailed Risk & Follow-Up Tracking Registry: High Risk → Low Risk (Page ${pageIdx} of ${totalPages})`,
            sizePt: 16.5,
            bold: true,
            color: '0F172A',
          },
        ],
      }),
      makeTableXml(3, 346000, 900000, 11500000, 4800000, colWidths, tableHeaders, chunk),
      makeRectTextXml({
        id: 4,
        name: 'TableFooter',
        x: 350000,
        y: 6380000,
        w: 11492000,
        h: 320000,
        lines: [{ text: footerText, sizePt: 9.5, color: '64748B', align: 'r' }],
      }),
      makeWatermarkXml(5, branding),
    ].join('\n');
    slides.push({ xml: wrapSlide(sShapes), relsXml: defaultSlideRel });
    if (pageIdx >= 10) break;
  }

  // Write slide XML files
  slides.forEach((s, idx) => {
    const n = idx + 1;
    zip.file(`ppt/slides/slide${n}.xml`, s.xml);
    zip.file(`ppt/slides/_rels/slide${n}.xml.rels`, s.relsXml);
  });

  // Content Types
  const slideOverrides = slides
    .map(
      (_, idx) =>
        `<Override PartName="/ppt/slides/slide${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    )
    .join('\n  ');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${slideOverrides}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );

  const sldIdList = slides
    .map((_, idx) => `<p:sldId id="${256 + idx}" r:id="rId${idx + 2}"/>`)
    .join('');
  const presRels = slides
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${idx + 1}.xml"/>`
    )
    .join('\n  ');

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" saveSubsetFonts="1">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>${sldIdList}</p:sldIdLst>
  <p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`
  );

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  ${presRels}
  <Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`
  );

  zip.file(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
</p:sldLayout>`
  );

  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/theme/theme1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="G-RMAS Theme">
  <a:themeElements>
    <a:clrScheme name="G-RMAS">
      <a:dk1><a:srgbClr val="0F172A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="0F2A24"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>
      <a:accent1><a:srgbClr val="065F46"/></a:accent1><a:accent2><a:srgbClr val="0284C7"/></a:accent2>
      <a:accent3><a:srgbClr val="D97706"/></a:accent3><a:accent4><a:srgbClr val="DC2626"/></a:accent4>
      <a:accent5><a:srgbClr val="10B981"/></a:accent5><a:accent6><a:srgbClr val="64748B"/></a:accent6>
      <a:hlink><a:srgbClr val="0284C7"/></a:hlink><a:folHlink><a:srgbClr val="475569"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme>
    <a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`
  );

  return await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
}
