import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import type { DistrictFeature, ProtectedAreaFeature } from '../types/grmas.ts';
import type {
  ChangeAnalysisResult,
  ChangeLayer,
  ChangeSectorProfile,
  SpatialBounds,
} from './changeDetectionEngine.ts';
import { haversineDistanceKm } from './spatialMath.ts';
import { triggerDownload } from './importers.ts';

export type ChangeMapLayoutMode =
  | 'triptych'
  | 'change-map'
  | 'split-compare'
  | 'reclassified-after'
  | 'reclassified-before';

export type ChangeMapTheme = 'print-light' | 'editorial-ivory' | 'dark-slate';

export interface ChangeMapStyleConfig {
  layoutMode: ChangeMapLayoutMode;
  theme: ChangeMapTheme;
  title: string;
  subtitle: string;
  organization: string;
  authorName: string;
  showGrid: boolean;
  showProtectedAreas: boolean;
  showDistricts: boolean;
  showLabels: boolean;
  showScaleAndNorth: boolean;
  swipePct: number;
}

interface ThemeTokens {
  pageBg: string;
  panelBg: string;
  mapBg: string;
  ink: string;
  muted: string;
  border: string;
  gridLine: string;
  districtStroke: string;
  districtFill: string;
  paStroke: string;
  paFill: string;
  headerBg: string;
  headerInk: string;
  headerMuted: string;
  lossColor: string;
  stableColor: string;
  gainColor: string;
}

function getThemeTokens(theme: ChangeMapTheme): ThemeTokens {
  if (theme === 'dark-slate') {
    return {
      pageBg: '#090f1a',
      panelBg: '#111827',
      mapBg: '#0c1626',
      ink: '#f1f5f9',
      muted: '#94a3b8',
      border: '#334155',
      gridLine: 'rgba(148,163,184,0.22)',
      districtStroke: 'rgba(148,163,184,0.38)',
      districtFill: 'rgba(30,41,59,0.26)',
      paStroke: '#34d399',
      paFill: 'rgba(16,185,129,0.16)',
      headerBg: '#0f172a',
      headerInk: '#f8fafc',
      headerMuted: '#94a3b8',
      lossColor: '#ef4444',
      stableColor: '#475569',
      gainColor: '#10b981',
    };
  }
  if (theme === 'editorial-ivory') {
    return {
      pageBg: '#faf8f2',
      panelBg: '#f3efe3',
      mapBg: '#eef2ed',
      ink: '#1c1917',
      muted: '#57534e',
      border: '#c7bfb0',
      gridLine: 'rgba(87,83,78,0.18)',
      districtStroke: 'rgba(68,64,60,0.42)',
      districtFill: 'rgba(231,226,214,0.35)',
      paStroke: '#047857',
      paFill: 'rgba(16,185,129,0.14)',
      headerBg: '#1b3a2f',
      headerInk: '#faf8f2',
      headerMuted: '#cbd5e1',
      lossColor: '#b91c1c',
      stableColor: '#cbd5e1',
      gainColor: '#047857',
    };
  }
  return {
    pageBg: '#ffffff',
    panelBg: '#f8fafc',
    mapBg: '#f1f5f9',
    ink: '#0f172a',
    muted: '#475569',
    border: '#cbd5e1',
    gridLine: 'rgba(15,23,42,0.14)',
    districtStroke: 'rgba(51,65,85,0.40)',
    districtFill: 'rgba(226,232,240,0.28)',
    paStroke: '#059669',
    paFill: 'rgba(16,185,129,0.15)',
    headerBg: '#0f2922',
    headerInk: '#ffffff',
    headerMuted: '#a7f3d0',
    lossColor: '#dc2626',
    stableColor: '#cbd5e1',
    gainColor: '#15803d',
  };
}

function formatDeg(val: number, isLat: boolean): string {
  const dir = isLat ? (val >= 0 ? 'N' : 'S') : val >= 0 ? 'E' : 'W';
  return `${Math.abs(val).toFixed(2)}°${dir}`;
}

function formatAreaShort(ha: number): string {
  if (Math.abs(ha) >= 10000) return `${(ha / 100).toLocaleString(undefined, { maximumFractionDigits: 1 })} km²`;
  return `${ha.toLocaleString(undefined, { maximumFractionDigits: 1 })} ha`;
}

function drawPolygonRings(
  ctx: CanvasRenderingContext2D,
  rings: number[][][],
  proj: (lon: number, lat: number) => [number, number]
) {
  ctx.beginPath();
  for (const ring of rings) {
    ring.forEach(([lon, lat], i) => {
      const [x, y] = proj(lon, lat);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
}

function drawNorthArrow(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, ink: string) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 2;

  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();

  // North half filled
  ctx.beginPath();
  ctx.moveTo(0, -radius * 0.82);
  ctx.lineTo(radius * 0.34, radius * 0.45);
  ctx.lineTo(0, radius * 0.16);
  ctx.closePath();
  ctx.fill();

  // South-west half outline
  ctx.beginPath();
  ctx.moveTo(0, -radius * 0.82);
  ctx.lineTo(-radius * 0.34, radius * 0.45);
  ctx.lineTo(0, radius * 0.16);
  ctx.closePath();
  ctx.stroke();

  ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', 0, -radius - 8);
  ctx.restore();
}

function drawScaleBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  maxWidthPx: number,
  bounds: SpatialBounds,
  mapWidthPx: number,
  ink: string
) {
  const midLat = (bounds.minLat + bounds.maxLat) / 2;
  const totalKm = Math.max(0.5, haversineDistanceKm(midLat, bounds.minLon, midLat, bounds.maxLon));
  const kmPerPx = totalKm / Math.max(1, mapWidthPx);
  const targetKm = kmPerPx * maxWidthPx;

  const niceSteps = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500];
  let chosenKm = niceSteps[0];
  for (const s of niceSteps) {
    if (s <= targetKm) chosenKm = s;
  }
  const barPx = Math.max(55, Math.min(maxWidthPx, chosenKm / kmPerPx));
  const seg = barPx / 4;

  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i % 2 === 0 ? ink : '#ffffff';
    ctx.fillRect(x + i * seg, y, seg, 10);
    ctx.strokeRect(x + i * seg, y, seg, 10);
  }
  ctx.fillStyle = ink;
  ctx.font = '600 14px "IBM Plex Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('0', x, y + 26);
  ctx.textAlign = 'center';
  ctx.fillText(`${(chosenKm / 2).toFixed(chosenKm < 2 ? 1 : 0)}`, x + barPx / 2, y + 26);
  ctx.textAlign = 'right';
  ctx.fillText(`${chosenKm} km`, x + barPx, y + 26);
  ctx.restore();
}

interface ViewportBox {
  x: number;
  y: number;
  w: number;
  h: number;
  panelTitle?: string;
  renderKind: 'before' | 'after' | 'change' | 'split';
}

function drawMapPanel(
  ctx: CanvasRenderingContext2D,
  box: ViewportBox,
  analysis: ChangeAnalysisResult,
  style: ChangeMapStyleConfig,
  tokens: ThemeTokens,
  districts: DistrictFeature[],
  protectedAreas: ProtectedAreaFeature[]
) {
  const { x, y, w, h, renderKind } = box;
  const padLat = Math.max(0.05, (analysis.bounds.maxLat - analysis.bounds.minLat) * 0.08);
  const padLon = Math.max(0.05, (analysis.bounds.maxLon - analysis.bounds.minLon) * 0.08);
  const b: SpatialBounds = {
    minLat: analysis.bounds.minLat - padLat,
    maxLat: analysis.bounds.maxLat + padLat,
    minLon: analysis.bounds.minLon - padLon,
    maxLon: analysis.bounds.maxLon + padLon,
  };

  // Preserve geographic aspect ratio inside box
  const midLatRad = (((b.minLat + b.maxLat) / 2) * Math.PI) / 180;
  const lonSpanDeg = Math.max(0.01, (b.maxLon - b.minLon) * Math.cos(midLatRad));
  const latSpanDeg = Math.max(0.01, b.maxLat - b.minLat);
  const boxAspect = w / Math.max(1, h);
  const geoAspect = lonSpanDeg / latSpanDeg;

  let drawW = w;
  let drawH = h;
  let offX = x;
  let offY = y;
  if (geoAspect > boxAspect) {
    drawH = w / geoAspect;
    offY = y + (h - drawH) / 2;
  } else {
    drawW = h * geoAspect;
    offX = x + (w - drawW) / 2;
  }

  const proj = (lon: number, lat: number): [number, number] => [
    offX + ((lon - b.minLon) / Math.max(1e-6, b.maxLon - b.minLon)) * drawW,
    offY + ((b.maxLat - lat) / Math.max(1e-6, b.maxLat - b.minLat)) * drawH,
  ];

  // Panel background + clip
  ctx.save();
  ctx.fillStyle = tokens.mapBg;
  ctx.fillRect(x, y, w, h);

  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Context districts
  if (style.showDistricts) {
    ctx.fillStyle = tokens.districtFill;
    ctx.strokeStyle = tokens.districtStroke;
    ctx.lineWidth = 1.2;
    for (const d of districts) {
      drawPolygonRings(ctx, d.geometry.coordinates, proj);
      ctx.fill();
      ctx.stroke();
    }
  }

  // Context Protected Areas
  if (style.showProtectedAreas) {
    ctx.fillStyle = tokens.paFill;
    ctx.strokeStyle = tokens.paStroke;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 4]);
    for (const pa of protectedAreas) {
      drawPolygonRings(ctx, pa.geometry.coordinates, proj);
      ctx.fill();
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // Graticule grid
  if (style.showGrid) {
    ctx.strokeStyle = tokens.gridLine;
    ctx.lineWidth = 1;
    const steps = 4;
    for (let i = 1; i < steps; i++) {
      const gx = x + (w * i) / steps;
      const gy = y + (h * i) / steps;
      ctx.beginPath();
      ctx.moveTo(gx, y);
      ctx.lineTo(gx, y + h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, gy);
      ctx.lineTo(x + w, gy);
      ctx.stroke();
    }
  }

  const codeColorMap = new Map<number, string>();
  analysis.rules.forEach((r) => codeColorMap.set(r.code, r.color));

  const renderDataPass = (passKind: 'before' | 'after' | 'change') => {
    if (analysis.rasterResult) {
      const rr = analysis.rasterResult;
      const [rx0, ry0] = proj(rr.bounds.minLon, rr.bounds.maxLat);
      const [rx1, ry1] = proj(rr.bounds.maxLon, rr.bounds.minLat);
      const cellW = (rx1 - rx0) / rr.cols;
      const cellH = (ry1 - ry0) / rr.rows;

      for (let r = 0; r < rr.rows; r++) {
        for (let c = 0; c < rr.cols; c++) {
          const idx = r * rr.cols + c;
          const dir = rr.directionGrid[idx];
          if (dir === -99) continue;
          let fill = tokens.stableColor;
          if (passKind === 'before') {
            fill = codeColorMap.get(rr.beforeClassGrid[idx]) ?? '#94a3b8';
          } else if (passKind === 'after') {
            fill = codeColorMap.get(rr.afterClassGrid[idx]) ?? '#94a3b8';
          } else {
            fill = dir < 0 ? tokens.lossColor : dir > 0 ? tokens.gainColor : tokens.stableColor;
          }
          ctx.fillStyle = fill;
          ctx.fillRect(rx0 + c * cellW, ry0 + r * cellH, cellW + 0.6, cellH + 0.6);
        }
      }
      ctx.strokeStyle = tokens.border;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
    } else {
      // Vector features (Polygons, LineStrings, Points)
      for (const u of analysis.units) {
        const fill =
          passKind === 'before'
            ? u.beforeColor
            : passKind === 'after'
              ? u.afterColor
              : u.direction === 'loss'
                ? tokens.lossColor
                : u.direction === 'gain'
                  ? tokens.gainColor
                  : tokens.stableColor;

        if (u.geometry?.type === 'Polygon') {
          drawPolygonRings(ctx, u.geometry.coordinates, proj);
          ctx.fillStyle = fill;
          ctx.globalAlpha = passKind === 'change' && u.direction === 'stable' ? 0.55 : 0.84;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = style.theme === 'dark-slate' ? '#f8fafc' : '#1e293b';
          ctx.lineWidth = passKind === 'change' && u.direction !== 'stable' ? 2.2 : 1.4;
          ctx.stroke();
        } else if (u.geometry?.type === 'LineString') {
          ctx.beginPath();
          u.geometry.coordinates.forEach(([lon, lat], idx) => {
            const [px, py] = proj(lon, lat);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.strokeStyle = fill;
          ctx.lineWidth = 4.5;
          ctx.stroke();
        } else {
          const [px, py] = proj(u.lon, u.lat);
          ctx.beginPath();
          ctx.arc(px, py, 14, 0, Math.PI * 2);
          ctx.fillStyle = fill;
          ctx.globalAlpha = 0.24;
          ctx.fill();
          ctx.globalAlpha = 1;

          ctx.beginPath();
          ctx.arc(px, py, 7.5, 0, Math.PI * 2);
          ctx.fillStyle = fill;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }

        if (style.showLabels && analysis.units.length <= 36) {
          const [lx, ly] = proj(u.lon, u.lat);
          ctx.font = '600 13px "IBM Plex Mono", monospace';
          ctx.fillStyle = style.theme === 'dark-slate' ? '#f8fafc' : '#0f172a';
          ctx.textAlign = 'center';
          ctx.fillText(u.id, lx, ly - 10);
        }
      }
    }
  };

  if (renderKind === 'split') {
    const splitX = x + (w * style.swipePct) / 100;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, splitX - x, h);
    ctx.clip();
    renderDataPass('before');
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(splitX, y, x + w - splitX, h);
    ctx.clip();
    renderDataPass('after');
    ctx.restore();

    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(splitX, y);
    ctx.lineTo(splitX, y + h);
    ctx.stroke();
  } else {
    renderDataPass(renderKind);
  }

  // Panel corner title plate
  if (box.panelTitle) {
    ctx.fillStyle = style.theme === 'dark-slate' ? 'rgba(15,23,42,0.9)' : 'rgba(255,255,255,0.92)';
    ctx.strokeStyle = tokens.border;
    ctx.lineWidth = 1.2;
    const tw = Math.min(w - 28, ctx.measureText(box.panelTitle).width + 38);
    ctx.fillRect(x + 14, y + 14, Math.max(210, tw), 34);
    ctx.strokeRect(x + 14, y + 14, Math.max(210, tw), 34);
    ctx.fillStyle = tokens.ink;
    ctx.font = '700 15px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(box.panelTitle, x + 26, y + 36);
  }

  ctx.restore();

  // Neatline border
  ctx.strokeStyle = tokens.ink;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);

  // Graticule coordinate ticks outside neatline
  if (style.showGrid) {
    ctx.fillStyle = tokens.muted;
    ctx.font = '500 13px "IBM Plex Mono", monospace';
    const steps = 4;
    for (let i = 1; i < steps; i++) {
      const frac = i / steps;
      const lonVal = b.minLon + frac * (b.maxLon - b.minLon);
      const latVal = b.maxLat - frac * (b.maxLat - b.minLat);
      ctx.textAlign = 'center';
      ctx.fillText(formatDeg(lonVal, false), x + w * frac, y + h + 18);
      ctx.textAlign = 'right';
      ctx.fillText(formatDeg(latVal, true), x - 8, y + h * frac + 4);
    }
  }
}

/**
 * Renders a publication-grade 2400×1700 px (300 DPI A4 landscape) cartographic map canvas.
 */
export function renderChangeCartographicCanvas(params: {
  beforeLayer: ChangeLayer;
  afterLayer: ChangeLayer;
  analysis: ChangeAnalysisResult;
  sector: ChangeSectorProfile;
  style: ChangeMapStyleConfig;
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
}): HTMLCanvasElement {
  const { beforeLayer, afterLayer, analysis, sector, style, districts, protectedAreas } = params;
  const W = 2400;
  const H = 1700;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const tokens = getThemeTokens(style.theme);

  // Outer page background & double neatline
  ctx.fillStyle = tokens.pageBg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = tokens.ink;
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, W - 48, H - 48);
  ctx.lineWidth = 1.2;
  ctx.strokeRect(32, 32, W - 64, H - 64);

  // Top publication title banner
  const headerH = 132;
  ctx.fillStyle = tokens.headerBg;
  ctx.fillRect(36, 36, W - 72, headerH);

  ctx.fillStyle = tokens.headerMuted;
  ctx.font = '600 17px "IBM Plex Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(
    `${style.organization.toUpperCase()}  ·  SECTOR: ${sector.name.toUpperCase()}  ·  CHANGE DETECTION & RECLASSIFICATION`,
    64,
    72
  );

  ctx.fillStyle = tokens.headerInk;
  ctx.font = '700 34px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(style.title || sector.defaultMapTitle, 64, 114);

  ctx.fillStyle = tokens.headerMuted;
  ctx.font = '400 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(style.subtitle || sector.defaultSubtitle, 64, 148);

  // Right header metadata stamp
  ctx.textAlign = 'right';
  ctx.fillStyle = tokens.headerInk;
  ctx.font = '600 16px "IBM Plex Mono", monospace';
  ctx.fillText(`EPOCHS: ${beforeLayer.observedDate} → ${afterLayer.observedDate} (${analysis.summary.yearsSpan} yr)`, W - 64, 86);
  ctx.fillStyle = tokens.headerMuted;
  ctx.font = '500 15px "IBM Plex Mono", monospace';
  ctx.fillText(`CRS: WGS 84 (EPSG:4326)  ·  FIELD: ${analysis.fieldUsed}`, W - 64, 116);
  ctx.fillText(`FORMATS: ${beforeLayer.format} vs ${afterLayer.format}`, W - 64, 144);

  // Main layout geometry: Left Map Stage (1680px wide) + Right Cartographic Legend & Stats Column (570px wide)
  const stageX = 112;
  const stageY = 198;
  const stageW = 1640;
  const stageH = 1358;

  if (style.layoutMode === 'triptych') {
    const gap = 28;
    const topH = 650;
    const halfW = (stageW - gap) / 2;
    drawMapPanel(
      ctx,
      { x: stageX, y: stageY, w: halfW, h: topH, panelTitle: `A. BEFORE (T1): ${beforeLayer.name.slice(0, 34)}`, renderKind: 'before' },
      analysis,
      style,
      tokens,
      districts,
      protectedAreas
    );
    drawMapPanel(
      ctx,
      { x: stageX + halfW + gap, y: stageY, w: halfW, h: topH, panelTitle: `B. AFTER (T2): ${afterLayer.name.slice(0, 34)}`, renderKind: 'after' },
      analysis,
      style,
      tokens,
      districts,
      protectedAreas
    );
    drawMapPanel(
      ctx,
      {
        x: stageX,
        y: stageY + topH + 46,
        w: stageW,
        h: stageH - topH - 46,
        panelTitle: `C. DETECTED CHANGE MAP — ${sector.lossLabel} vs. ${sector.gainLabel}`,
        renderKind: 'change',
      },
      analysis,
      style,
      tokens,
      districts,
      protectedAreas
    );
  } else {
    const kind =
      style.layoutMode === 'reclassified-before'
        ? 'before'
        : style.layoutMode === 'reclassified-after'
          ? 'after'
          : style.layoutMode === 'split-compare'
            ? 'split'
            : 'change';
    const panelTitle =
      kind === 'before'
        ? `RECLASSIFIED BASELINE (T1) — ${beforeLayer.name}`
        : kind === 'after'
          ? `RECLASSIFIED COMPARISON (T2) — ${afterLayer.name}`
          : kind === 'split'
            ? `SPLIT COMPARISON — LEFT: ${beforeLayer.name.slice(0, 26)}  |  RIGHT: ${afterLayer.name.slice(0, 26)}`
            : `CHANGE DETECTION MAP — ${sector.shortName.toUpperCase()}`;
    drawMapPanel(
      ctx,
      { x: stageX, y: stageY, w: stageW, h: stageH, panelTitle, renderKind: kind },
      analysis,
      style,
      tokens,
      districts,
      protectedAreas
    );
  }

  // Right Cartographic Column
  const colX = stageX + stageW + 36;
  const colY = stageY;
  const colW = W - 56 - colX;
  const colH = stageH;

  ctx.fillStyle = tokens.panelBg;
  ctx.fillRect(colX, colY, colW, colH);
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(colX, colY, colW, colH);

  let cy = colY + 38;
  const padX = colX + 26;

  // Legend Section 1: Reclassified Classes
  ctx.fillStyle = tokens.ink;
  ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('RECLASSIFIED CLASSES', padX, cy);
  cy += 12;
  ctx.strokeStyle = tokens.border;
  ctx.beginPath();
  ctx.moveTo(padX, cy);
  ctx.lineTo(colX + colW - 26, cy);
  ctx.stroke();
  cy += 24;

  analysis.classStats.forEach((cls) => {
    const rule = analysis.rules.find((r) => r.code === cls.code);
    ctx.fillStyle = cls.color;
    ctx.fillRect(padX, cy - 16, 26, 20);
    ctx.strokeStyle = tokens.ink;
    ctx.lineWidth = 1;
    ctx.strokeRect(padX, cy - 16, 26, 20);

    ctx.fillStyle = tokens.ink;
    ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${cls.code}. ${cls.label.slice(0, 28)}`, padX + 38, cy);

    ctx.fillStyle = tokens.muted;
    ctx.font = '500 13px "IBM Plex Mono", monospace';
    const rangeTxt = rule ? `[${rule.minVal} – ${rule.maxVal}]` : '';
    ctx.fillText(`T1: ${formatAreaShort(cls.beforeAreaHa)}  →  T2: ${formatAreaShort(cls.afterAreaHa)}  ${rangeTxt}`, padX + 38, cy + 19);
    cy += 46;
  });

  // Legend Section 2: Change Detection Symbology
  cy += 12;
  ctx.fillStyle = tokens.ink;
  ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('CHANGE DETECTION SYMBOLOGY', padX, cy);
  cy += 12;
  ctx.strokeStyle = tokens.border;
  ctx.beginPath();
  ctx.moveTo(padX, cy);
  ctx.lineTo(colX + colW - 26, cy);
  ctx.stroke();
  cy += 26;

  const dirItems = [
    { color: tokens.lossColor, label: sector.lossLabel, area: analysis.summary.lossAreaHa, pct: analysis.summary.lossAreaPct },
    { color: tokens.stableColor, label: sector.stableLabel, area: analysis.summary.persistentAreaHa, pct: analysis.summary.persistencePct },
    { color: tokens.gainColor, label: sector.gainLabel, area: analysis.summary.gainAreaHa, pct: analysis.summary.gainAreaPct },
  ];
  dirItems.forEach((d) => {
    ctx.fillStyle = d.color;
    ctx.fillRect(padX, cy - 16, 26, 20);
    ctx.strokeStyle = tokens.ink;
    ctx.strokeRect(padX, cy - 16, 26, 20);
    ctx.fillStyle = tokens.ink;
    ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(d.label.slice(0, 30), padX + 38, cy);
    ctx.fillStyle = tokens.muted;
    ctx.font = '500 14px "IBM Plex Mono", monospace';
    ctx.fillText(`${formatAreaShort(d.area)} (${d.pct.toFixed(1)}%)`, padX + 38, cy + 19);
    cy += 44;
  });

  // Section 3: Statistical Summary Box
  cy += 14;
  ctx.fillStyle = tokens.ink;
  ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('STATISTICAL ACCURACY SUMMARY', padX, cy);
  cy += 12;
  ctx.strokeStyle = tokens.border;
  ctx.beginPath();
  ctx.moveTo(padX, cy);
  ctx.lineTo(colX + colW - 26, cy);
  ctx.stroke();
  cy += 28;

  const statRows: Array<[string, string]> = [
    ['Total Analyzed Area', `${analysis.summary.totalAreaHa.toLocaleString()} ha (${analysis.summary.totalAreaKm2} km²)`],
    ['Total Changed Area', `${formatAreaShort(analysis.summary.changedAreaHa)} (${analysis.summary.changedAreaPct}%)`],
    ['Persistence / Agreement', `${analysis.summary.persistencePct.toFixed(1)}%`],
    ['Cohen’s Kappa (κ)', `${analysis.summary.kappa.toFixed(3)}`],
    ['Pearson Correlation (r)', analysis.summary.pearsonR != null ? analysis.summary.pearsonR.toFixed(3) : 'N/A'],
    ['Paired Effect Size (d)', analysis.summary.cohensD != null ? analysis.summary.cohensD.toFixed(3) : 'N/A'],
    ['Mean Value (T1 → T2)', analysis.summary.beforeStats && analysis.summary.afterStats ? `${analysis.summary.beforeStats.mean} → ${analysis.summary.afterStats.mean}` : 'Categorical'],
    ['Units Assessed', `${analysis.summary.unitCount.toLocaleString()} (${analysis.mode.toUpperCase()})`],
  ];

  statRows.forEach(([label, val]) => {
    ctx.fillStyle = tokens.muted;
    ctx.font = '500 15px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, padX, cy);
    ctx.fillStyle = tokens.ink;
    ctx.font = '700 15px "IBM Plex Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(val, colX + colW - 26, cy);
    cy += 30;
  });

  // North Arrow & Geodesic Scale Bar
  if (style.showScaleAndNorth) {
    const navY = colY + colH - 220;
    ctx.strokeStyle = tokens.border;
    ctx.beginPath();
    ctx.moveTo(padX, navY - 26);
    ctx.lineTo(colX + colW - 26, navY - 26);
    ctx.stroke();

    drawNorthArrow(ctx, padX + 46, navY + 34, 34, tokens.ink);
    drawScaleBar(ctx, padX + 126, navY + 26, colW - 180, analysis.bounds, stageW, tokens.ink);
  }

  // Attribution & Methodology Footer inside Right Column
  const footY = colY + colH - 110;
  ctx.strokeStyle = tokens.border;
  ctx.beginPath();
  ctx.moveTo(padX, footY);
  ctx.lineTo(colX + colW - 26, footY);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = tokens.ink;
  ctx.font = '700 14px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`Prepared by: ${style.authorName}`, padX, footY + 26);
  ctx.fillStyle = tokens.muted;
  ctx.font = '500 13px "IBM Plex Mono", monospace';
  ctx.fillText(`Generated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, padX, footY + 48);
  ctx.fillText(`Method: ${sector.methodologyNote.slice(0, 62)}`, padX, footY + 70);
  ctx.fillText(`CRS: WGS 84 / EPSG:4326 · 300 DPI Publication Plate`, padX, footY + 92);

  // Bottom page caption bar
  ctx.fillStyle = tokens.muted;
  ctx.font = '500 14px "IBM Plex Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(
    `TerraNova Intelligence™ GIS Change Detection Studio  ·  Sector: ${sector.name}  ·  Extent: [${analysis.bounds.minLat.toFixed(2)}°, ${analysis.bounds.minLon.toFixed(2)}°] to [${analysis.bounds.maxLat.toFixed(2)}°, ${analysis.bounds.maxLon.toFixed(2)}°]`,
    44,
    H - 42
  );
  ctx.textAlign = 'right';
  ctx.fillText('LOCAL IN-BROWSER CARTOGRAPHIC ENGINE · ZERO DATA EGRESS', W - 44, H - 42);

  return canvas;
}

export function exportChangeMapPng(params: {
  beforeLayer: ChangeLayer;
  afterLayer: ChangeLayer;
  analysis: ChangeAnalysisResult;
  sector: ChangeSectorProfile;
  style: ChangeMapStyleConfig;
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
}): void {
  const canvas = renderChangeCartographicCanvas(params);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(blob, `terranova_${params.sector.id}_change_map_300dpi_${stamp}.png`);
  }, 'image/png');
}

/**
 * Generates a comprehensive Multi-Page Statistical & Cartographic PDF Report (jsPDF).
 */
export function exportChangeStatisticalPdf(params: {
  beforeLayer: ChangeLayer;
  afterLayer: ChangeLayer;
  analysis: ChangeAnalysisResult;
  sector: ChangeSectorProfile;
  style: ChangeMapStyleConfig;
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
}): void {
  const { beforeLayer, afterLayer, analysis, sector, style } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const stamp = new Date().toISOString().slice(0, 10);

  // PAGE 1: Executive Header + Embedded 300-DPI Cartographic Plate
  doc.setFillColor(15, 41, 34);
  doc.rect(0, 0, pageW, 24, 'F');
  doc.setTextColor(167, 243, 208);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`${style.organization.toUpperCase()}  ·  SECTOR: ${sector.name.toUpperCase()}  ·  STATISTICAL CHANGE REPORT`, 12, 9);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(style.title || sector.defaultMapTitle, 12, 18);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Prepared by ${style.authorName} · ${stamp}`, pageW - 12, 18, { align: 'right' });

  const mapCanvas = renderChangeCartographicCanvas(params);
  const mapImg = mapCanvas.toDataURL('image/jpeg', 0.92);
  doc.addImage(mapImg, 'JPEG', 10, 27, pageW - 20, 174);

  // PAGE 2: Executive KPIs + Class-by-Class Area & Puyravaud Annual Rates + Descriptive Accuracy Stats
  doc.addPage('a4', 'landscape');
  doc.setFillColor(15, 41, 34);
  doc.rect(0, 0, pageW, 18, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(`Section 1. Sector Statistical Summary & Class Area Transitions — ${sector.name}`, 12, 12);

  // KPI strip
  const kpis = [
    { label: 'Total Analyzed Area', val: `${analysis.summary.totalAreaHa.toLocaleString()} ha (${analysis.summary.totalAreaKm2} km²)` },
    { label: 'Total Changed Area', val: `${formatAreaShort(analysis.summary.changedAreaHa)} (${analysis.summary.changedAreaPct}%)` },
    { label: sector.lossLabel, val: `${formatAreaShort(analysis.summary.lossAreaHa)} (${analysis.summary.lossAreaPct}%)` },
    { label: sector.gainLabel, val: `${formatAreaShort(analysis.summary.gainAreaHa)} (${analysis.summary.gainAreaPct}%)` },
    { label: "Cohen's Kappa (κ)", val: `${analysis.summary.kappa.toFixed(3)} · ${analysis.summary.persistencePct}% Pers.` },
  ];
  const kw = (pageW - 24 - 16) / 5;
  kpis.forEach((k, i) => {
    const kx = 12 + i * (kw + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(kx, 24, kw, 18, 2, 2, 'FD');
    doc.setTextColor(71, 85, 105);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.text(k.label.slice(0, 28), kx + 3, 30);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.text(k.val, kx + 3, 38);
  });

  // Class Area Table
  let y = 52;
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('1.1 Reclassified Class Area Distribution, Gross Loss/Gain & Puyravaud (2003) Annualized Rate', 12, y);
  y += 5;

  const cols = [
    { h: 'Code & Class', x: 12, w: 68 },
    { h: 'T1 Area (ha)', x: 80, w: 26 },
    { h: 'T1 (%)', x: 106, w: 18 },
    { h: 'T2 Area (ha)', x: 124, w: 26 },
    { h: 'T2 (%)', x: 150, w: 18 },
    { h: 'Gross Loss (ha)', x: 168, w: 28 },
    { h: 'Gross Gain (ha)', x: 196, w: 28 },
    { h: 'Net Change (ha)', x: 224, w: 28 },
    { h: 'Annual Rate (%/yr)', x: 252, w: 33 },
  ];
  doc.setFillColor(15, 23, 42);
  doc.rect(12, y, pageW - 24, 7.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7.5);
  cols.forEach((c) => doc.text(c.h, c.x + 2, y + 5));
  y += 7.5;

  doc.setFont('helvetica', 'normal');
  analysis.classStats.forEach((cls, idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(12, y, pageW - 24, 7, 'F');
    }
    doc.setTextColor(15, 23, 42);
    doc.text(`${cls.code}. ${cls.label.slice(0, 32)}`, cols[0].x + 2, y + 4.8);
    doc.text(cls.beforeAreaHa.toLocaleString(), cols[1].x + 2, y + 4.8);
    doc.text(`${cls.beforePct.toFixed(1)}%`, cols[2].x + 2, y + 4.8);
    doc.text(cls.afterAreaHa.toLocaleString(), cols[3].x + 2, y + 4.8);
    doc.text(`${cls.afterPct.toFixed(1)}%`, cols[4].x + 2, y + 4.8);
    doc.text(cls.grossLossHa.toLocaleString(), cols[5].x + 2, y + 4.8);
    doc.text(cls.grossGainHa.toLocaleString(), cols[6].x + 2, y + 4.8);
    doc.text(`${cls.netChangeHa >= 0 ? '+' : ''}${cls.netChangeHa.toLocaleString()}`, cols[7].x + 2, y + 4.8);
    doc.text(cls.annualRatePct != null ? `${cls.annualRatePct >= 0 ? '+' : ''}${cls.annualRatePct}%/yr` : 'N/A', cols[8].x + 2, y + 4.8);
    y += 7;
  });

  // Descriptive Statistics & Methodology Box
  y += 10;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('1.2 Descriptive Statistics, Accuracy Indices & Layer Provenance', 12, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const provLines = [
    `Baseline Layer (T1): ${beforeLayer.name} [${beforeLayer.format} · ${beforeLayer.geometrySummary} · Observed ${beforeLayer.observedDate}]`,
    `Comparison Layer (T2): ${afterLayer.name} [${afterLayer.format} · ${afterLayer.geometrySummary} · Observed ${afterLayer.observedDate}]`,
    `Sector Profile: ${sector.name} — ${sector.methodologyNote}`,
    `Epoch Span (Δt): ${analysis.summary.yearsSpan} years  |  Classification Field/Band: ${analysis.fieldUsed}  |  Analysis Mode: ${analysis.mode.toUpperCase()}`,
    `T1 Descriptive Stats: ${analysis.summary.beforeStats ? `Min ${analysis.summary.beforeStats.min} · Median ${analysis.summary.beforeStats.median} · Mean ${analysis.summary.beforeStats.mean} · SD ${analysis.summary.beforeStats.stdDev} · Max ${analysis.summary.beforeStats.max}` : 'Categorical Attributes'}`,
    `T2 Descriptive Stats: ${analysis.summary.afterStats ? `Min ${analysis.summary.afterStats.min} · Median ${analysis.summary.afterStats.median} · Mean ${analysis.summary.afterStats.mean} · SD ${analysis.summary.afterStats.stdDev} · Max ${analysis.summary.afterStats.max}` : 'Categorical Attributes'}`,
    `Statistical Agreement: Overall Persistence = ${analysis.summary.persistencePct}%  |  Cohen's Kappa (κ) = ${analysis.summary.kappa.toFixed(3)}  |  Pearson r = ${analysis.summary.pearsonR ?? 'N/A'}  |  Paired Cohen's d = ${analysis.summary.cohensD ?? 'N/A'}`,
  ];
  provLines.forEach((line) => {
    doc.text(line, 12, y);
    y += 6;
  });

  // PAGE 3: From-To Transition Matrix & Ranked Transitions
  doc.addPage('a4', 'landscape');
  doc.setFillColor(15, 41, 34);
  doc.rect(0, 0, pageW, 18, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('Section 2. From–To Change Transition Matrix (ha) & Dominant Transitions', 12, 12);

  y = 28;
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.text('2.1 Cross-Tabulated Transition Matrix (Rows = T1 Baseline Class, Columns = T2 Comparison Class, Area in Hectares)', 12, y);
  y += 5;

  const nCls = analysis.rules.length;
  const labelW = 58;
  const cellW = Math.min(34, (pageW - 24 - labelW) / Math.max(1, nCls));
  doc.setFillColor(15, 23, 42);
  doc.rect(12, y, labelW + cellW * nCls, 7.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7);
  doc.text('From (T1) \\ To (T2)', 14, y + 5);
  analysis.rules.forEach((r, j) => {
    doc.text(`C${r.code}: ${r.label.slice(0, 12)}`, 12 + labelW + j * cellW + 2, y + 5);
  });
  y += 7.5;

  analysis.rules.forEach((r, i) => {
    doc.setFillColor(i % 2 === 0 ? 255 : 248, i % 2 === 0 ? 255 : 250, i % 2 === 0 ? 255 : 252);
    doc.rect(12, y, labelW + cellW * nCls, 7, 'F');
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.text(`C${r.code}: ${r.label.slice(0, 24)}`, 14, y + 4.8);
    doc.setFont('helvetica', 'normal');
    analysis.rules.forEach((_, j) => {
      const val = analysis.transitionMatrix[i][j]?.areaHa ?? 0;
      if (i === j) {
        doc.setFillColor(226, 232, 240);
        doc.rect(12 + labelW + j * cellW, y, cellW, 7, 'F');
        doc.setFont('helvetica', 'bold');
      } else {
        doc.setFont('helvetica', 'normal');
      }
      doc.setTextColor(15, 23, 42);
      doc.text(val.toFixed(1), 12 + labelW + j * cellW + 2, y + 4.8);
    });
    y += 7;
  });

  // Top Transitions List
  y += 10;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('2.2 Top Ranked Change Transitions (Excluding Persistent Diagonal)', 12, y);
  y += 5;
  doc.setFillColor(15, 23, 42);
  doc.rect(12, y, pageW - 24, 7, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7.5);
  doc.text('Transition Flow (T1 → T2)', 14, y + 4.8);
  doc.text('Sector Interpretation', 135, y + 4.8);
  doc.text('Area (ha)', 205, y + 4.8);
  doc.text('% of Total', 240, y + 4.8);
  doc.text('Units', 268, y + 4.8);
  y += 7;

  doc.setFont('helvetica', 'normal');
  analysis.topTransitions.slice(0, 12).forEach((tr, idx) => {
    if (y > pageH - 14) return;
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(12, y, pageW - 24, 6.5, 'F');
    }
    doc.setTextColor(15, 23, 42);
    doc.text(`${tr.fromLabel} → ${tr.toLabel}`.slice(0, 58), 14, y + 4.5);
    doc.text(tr.direction === 'loss' ? sector.lossLabel : sector.gainLabel, 135, y + 4.5);
    doc.text(tr.areaHa.toLocaleString(), 205, y + 4.5);
    doc.text(`${tr.pctOfTotal.toFixed(2)}%`, 240, y + 4.5);
    doc.text(String(tr.count), 268, y + 4.5);
    y += 6.5;
  });

  // PAGE 4: Detailed Feature / Zone Audit Log
  if (analysis.units.length > 0) {
    doc.addPage('a4', 'landscape');
    doc.setFillColor(15, 41, 34);
    doc.rect(0, 0, pageW, 18, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`Section 3. Spatial Feature / Zone Audit Log (Top ${Math.min(24, analysis.units.length)} Records)`, 12, 12);

    y = 24;
    doc.setFillColor(15, 23, 42);
    doc.rect(12, y, pageW - 24, 7, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(7.2);
    doc.text('Feature / Zone', 14, y + 4.8);
    doc.text('District', 68, y + 4.8);
    doc.text('T1 Class', 102, y + 4.8);
    doc.text('T2 Class', 144, y + 4.8);
    doc.text('T1 → T2 Val', 186, y + 4.8);
    doc.text('Delta', 216, y + 4.8);
    doc.text('Area (ha)', 236, y + 4.8);
    doc.text('Status', 260, y + 4.8);
    y += 7;

    doc.setFont('helvetica', 'normal');
    analysis.units.slice(0, 24).forEach((u, idx) => {
      if (y > pageH - 12) return;
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(12, y, pageW - 24, 6.5, 'F');
      }
      doc.setTextColor(15, 23, 42);
      doc.text(`${u.name} (${u.id})`.slice(0, 28), 14, y + 4.5);
      doc.text(u.district.slice(0, 18), 68, y + 4.5);
      doc.text(u.beforeClassLabel.slice(0, 20), 102, y + 4.5);
      doc.text(u.afterClassLabel.slice(0, 20), 144, y + 4.5);
      doc.text(`${u.beforeRaw ?? '—'} → ${u.afterRaw ?? '—'}`.slice(0, 16), 186, y + 4.5);
      doc.text(u.numericDelta != null ? `${u.numericDelta >= 0 ? '+' : ''}${u.numericDelta}` : '—', 216, y + 4.5);
      doc.text(u.areaHa.toLocaleString(), 236, y + 4.5);
      doc.text(
        u.direction === 'loss' ? sector.lossLabel.slice(0, 16) : u.direction === 'gain' ? sector.gainLabel.slice(0, 16) : 'Stable',
        260,
        y + 4.5
      );
      y += 6.5;
    });
  }

  doc.save(`terranova_${sector.id}_change_statistical_report_${stamp}.pdf`);
}

/* ============================================================================
 * MULTI-SHEET EXCEL WORKBOOK (.XLSX), CSV AUDIT & RECLASSIFIED GEOJSON EXPORTS
 * ==========================================================================*/

function xmlEsc(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colRef(c: number): string {
  let n = c + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildSheetXml(rows: Array<Array<string | number>>): string {
  const body = rows
    .map((row, rIdx) => {
      const cells = row
        .map((val, cIdx) => {
          const ref = `${colRef(cIdx)}${rIdx + 1}`;
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(String(val ?? ''))}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

export async function exportChangeStatisticalXlsx(params: {
  beforeLayer: ChangeLayer;
  afterLayer: ChangeLayer;
  analysis: ChangeAnalysisResult;
  sector: ChangeSectorProfile;
  authorName: string;
}): Promise<void> {
  const { beforeLayer, afterLayer, analysis, sector, authorName } = params;
  const stamp = new Date().toISOString().slice(0, 10);

  const summaryRows: Array<Array<string | number>> = [
    ['TerraNova Intelligence — Multi-Format Change Detection Statistical Workbook'],
    ['Sector Profile', sector.name],
    ['Prepared By', authorName],
    ['Generated Date', stamp],
    ['Baseline Layer (T1)', `${beforeLayer.name} (${beforeLayer.format})`],
    ['Comparison Layer (T2)', `${afterLayer.name} (${afterLayer.format})`],
    ['Classification Field / Band', analysis.fieldUsed],
    ['Epoch Span (Years)', analysis.summary.yearsSpan],
    ['Total Analyzed Area (ha)', analysis.summary.totalAreaHa],
    ['Total Analyzed Area (km2)', analysis.summary.totalAreaKm2],
    ['Total Changed Area (ha)', analysis.summary.changedAreaHa],
    ['Total Changed Area (%)', analysis.summary.changedAreaPct],
    [sector.lossLabel + ' (ha)', analysis.summary.lossAreaHa],
    [sector.gainLabel + ' (ha)', analysis.summary.gainAreaHa],
    [sector.stableLabel + ' (ha)', analysis.summary.persistentAreaHa],
    ['Persistence Rate (%)', analysis.summary.persistencePct],
    ["Cohen's Kappa Agreement", analysis.summary.kappa],
    ['Pearson Correlation r', analysis.summary.pearsonR ?? 'N/A'],
    ["Paired Effect Size (Cohen's d)", analysis.summary.cohensD ?? 'N/A'],
  ];

  const classRows: Array<Array<string | number>> = [
    [
      'Class Code',
      'Class Label',
      'T1 Units',
      'T2 Units',
      'T1 Area (ha)',
      'T1 (%)',
      'T2 Area (ha)',
      'T2 (%)',
      'Gross Loss (ha)',
      'Gross Gain (ha)',
      'Persistence (ha)',
      'Net Change (ha)',
      'Net Change (%)',
      'Puyravaud Annual Rate (%/yr)',
    ],
    ...analysis.classStats.map((c) => [
      c.code,
      c.label,
      c.beforeCount,
      c.afterCount,
      c.beforeAreaHa,
      c.beforePct,
      c.afterAreaHa,
      c.afterPct,
      c.grossLossHa,
      c.grossGainHa,
      c.persistenceHa,
      c.netChangeHa,
      c.netChangePct,
      c.annualRatePct ?? 'N/A',
    ]),
  ];

  const matrixRows: Array<Array<string | number>> = [
    ['From (T1) \\ To (T2) [ha]', ...analysis.rules.map((r) => `C${r.code}: ${r.label}`)],
    ...analysis.rules.map((r, i) => [
      `C${r.code}: ${r.label}`,
      ...analysis.rules.map((_, j) => Number((analysis.transitionMatrix[i][j]?.areaHa ?? 0).toFixed(2))),
    ]),
  ];

  const auditRows: Array<Array<string | number>> = [
    [
      'Unit ID',
      'Name',
      'District',
      'Latitude',
      'Longitude',
      'Area (ha)',
      'T1 Value',
      'T2 Value',
      'Numeric Delta',
      'T1 Class',
      'T2 Class',
      'Transition',
      'Sector Verdict',
    ],
    ...analysis.units.map((u) => [
      u.id,
      u.name,
      u.district,
      u.lat,
      u.lon,
      u.areaHa,
      u.beforeRaw ?? '',
      u.afterRaw ?? '',
      u.numericDelta ?? '',
      u.beforeClassLabel,
      u.afterClassLabel,
      u.transitionLabel,
      u.direction === 'loss' ? sector.lossLabel : u.direction === 'gain' ? sector.gainLabel : sector.stableLabel,
    ]),
  ];

  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Executive Summary" sheetId="1" r:id="rId1"/><sheet name="Class Area &amp; Rates" sheetId="2" r:id="rId2"/><sheet name="Transition Matrix" sheetId="3" r:id="rId3"/><sheet name="Feature Audit" sheetId="4" r:id="rId4"/></sheets></workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/></Relationships>`
  );
  zip.file('xl/worksheets/sheet1.xml', buildSheetXml(summaryRows));
  zip.file('xl/worksheets/sheet2.xml', buildSheetXml(classRows));
  zip.file('xl/worksheets/sheet3.xml', buildSheetXml(matrixRows));
  zip.file('xl/worksheets/sheet4.xml', buildSheetXml(auditRows));

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, `terranova_${sector.id}_change_statistics_${stamp}.xlsx`);
}

export function exportChangeAuditCsv(analysis: ChangeAnalysisResult, sector: ChangeSectorProfile): void {
  const header =
    'unit_id,name,district,latitude,longitude,area_ha,t1_value,t2_value,numeric_delta,t1_class_code,t1_class_label,t2_class_code,t2_class_label,transition,sector_verdict\n';
  const rows = analysis.units
    .map((u) =>
      [
        `"${u.id.replace(/"/g, '""')}"`,
        `"${u.name.replace(/"/g, '""')}"`,
        `"${u.district.replace(/"/g, '""')}"`,
        u.lat,
        u.lon,
        u.areaHa,
        u.beforeRaw ?? '',
        u.afterRaw ?? '',
        u.numericDelta ?? '',
        u.beforeClassCode,
        `"${u.beforeClassLabel.replace(/"/g, '""')}"`,
        u.afterClassCode,
        `"${u.afterClassLabel.replace(/"/g, '""')}"`,
        `"${u.transitionLabel.replace(/"/g, '""')}"`,
        `"${(u.direction === 'loss' ? sector.lossLabel : u.direction === 'gain' ? sector.gainLabel : sector.stableLabel).replace(/"/g, '""')}"`,
      ].join(',')
    )
    .join('\n');
  triggerDownload(
    new Blob([header + rows], { type: 'text/csv;charset=utf-8' }),
    `terranova_${sector.id}_change_audit_${new Date().toISOString().slice(0, 10)}.csv`
  );
}

export function exportReclassifiedGeoJson(analysis: ChangeAnalysisResult, sector: ChangeSectorProfile): void {
  const features = analysis.units.map((u) => ({
    type: 'Feature',
    properties: {
      id: u.id,
      name: u.name,
      district: u.district,
      sector: sector.name,
      area_ha: u.areaHa,
      t1_value: u.beforeRaw,
      t2_value: u.afterRaw,
      numeric_delta: u.numericDelta,
      t1_class_code: u.beforeClassCode,
      t1_class_label: u.beforeClassLabel,
      t2_class_code: u.afterClassCode,
      t2_class_label: u.afterClassLabel,
      transition: u.transitionLabel,
      direction: u.direction,
      sector_verdict:
        u.direction === 'loss' ? sector.lossLabel : u.direction === 'gain' ? sector.gainLabel : sector.stableLabel,
    },
    geometry: u.geometry ?? { type: 'Point', coordinates: [u.lon, u.lat] },
  }));

  const fc = {
    type: 'FeatureCollection',
    name: `terranova_${sector.id}_reclassified_change`,
    metadata: {
      sector: sector.name,
      fieldUsed: analysis.fieldUsed,
      kappa: analysis.summary.kappa,
      totalAreaHa: analysis.summary.totalAreaHa,
      changedAreaPct: analysis.summary.changedAreaPct,
      generatedAt: new Date().toISOString(),
    },
    features,
  };
  triggerDownload(
    new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' }),
    `terranova_${sector.id}_reclassified_change_${new Date().toISOString().slice(0, 10)}.geojson`
  );
}
