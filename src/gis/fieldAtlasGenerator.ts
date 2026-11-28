import { jsPDF } from 'jspdf';
import type {
  DatasetRecord,
  DistrictFeature,
  ProtectedAreaFeature,
  Waypoint,
} from '../types/grmas.ts';
import { computePolygonCentroid, haversineDistanceKm } from './spatialMath.ts';

export interface FieldAtlasOptions {
  title: string;
  authorName: string;
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number };
  gridRows: 2 | 3;
  gridCols: 2 | 3;
  paperSize: 'a4' | 'a3';
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  waypoints: Waypoint[];
  datasets: DatasetRecord[];
}

interface AtlasPlotPoint {
  name: string;
  source: string;
  lat: number;
  lon: number;
  color: [number, number, number];
}

function collectPlotPoints(waypoints: Waypoint[], datasets: DatasetRecord[]): AtlasPlotPoint[] {
  const pts: AtlasPlotPoint[] = [];
  for (const w of waypoints) {
    pts.push({
      name: w.name,
      source: `Waypoint (${w.category})`,
      lat: w.lat,
      lon: w.lon,
      color: [5, 150, 105],
    });
  }
  for (const ds of datasets.filter((d) => d.visibleOnMap !== false)) {
    for (const f of ds.features.slice(0, 600)) {
      const label = String(
        f.properties.grower_name ??
          f.properties.site_name ??
          f.properties.name ??
          ds.name
      ).slice(0, 32);
      if (f.geometry.type === 'Point') {
        pts.push({
          name: label,
          source: ds.name,
          lat: f.geometry.coordinates[1],
          lon: f.geometry.coordinates[0],
          color: [2, 132, 199],
        });
      } else if (f.geometry.type === 'Polygon') {
        const [lat, lon] = computePolygonCentroid(f.geometry);
        pts.push({
          name: label,
          source: ds.name,
          lat,
          lon,
          color: [217, 119, 6],
        });
      }
    }
  }
  return pts;
}

/**
 * Generates a printable multi-page Offline Field Atlas (Map Book PDF):
 * - Page 1: Overview Index Map with numbered tile grid (A1, A2, B1, B2...) + Coordinate Index
 * - Pages 2..N: Zoomed individual grid sheets with WGS84 border coordinate ticks, polygons, points & stop table
 */
export function generateFieldAtlasPdf(options: FieldAtlasOptions): Blob {
  const {
    title,
    authorName,
    bounds,
    gridRows,
    gridCols,
    paperSize,
    districts,
    protectedAreas,
    waypoints,
    datasets,
  } = options;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: paperSize,
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const plotPoints = collectPlotPoints(waypoints, datasets);
  const rowLetters = ['A', 'B', 'C', 'D'];

  const drawFrameAndFeatures = (
    box: { x: number; y: number; w: number; h: number },
    b: { minLat: number; maxLat: number; minLon: number; maxLon: number },
    showPointLabels: boolean
  ) => {
    const lonSpan = Math.max(0.01, b.maxLon - b.minLon);
    const latSpan = Math.max(0.01, b.maxLat - b.minLat);

    const project = (lat: number, lon: number): [number, number] => [
      box.x + ((lon - b.minLon) / lonSpan) * box.w,
      box.y + ((b.maxLat - lat) / latSpan) * box.h,
    ];

    // Map background
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(30, 41, 59);
    doc.setLineWidth(0.45);
    doc.rect(box.x, box.y, box.w, box.h, 'FD');

    // Subtle coordinate graticule lines (4x3)
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    for (let i = 1; i <= 3; i++) {
      const lon = b.minLon + (lonSpan * i) / 4;
      const gx = box.x + (box.w * i) / 4;
      doc.line(gx, box.y, gx, box.y + box.h);
      doc.text(`${lon.toFixed(2)}°E`, gx - 6, box.y - 1.5);
      doc.text(`${lon.toFixed(2)}°E`, gx - 6, box.y + box.h + 3.2);
    }
    for (let j = 1; j <= 2; j++) {
      const lat = b.maxLat - (latSpan * j) / 3;
      const gy = box.y + (box.h * j) / 3;
      doc.line(box.x, gy, box.x + box.w, gy);
      doc.text(`${Math.abs(lat).toFixed(2)}°${lat < 0 ? 'S' : 'N'}`, box.x + 1, gy - 1);
    }

    const drawPolygonRing = (
      ring: number[][],
      stroke: [number, number, number],
      lineW: number
    ) => {
      if (ring.length < 3) return;
      doc.setDrawColor(stroke[0], stroke[1], stroke[2]);
      doc.setLineWidth(lineW);
      for (let i = 1; i < ring.length; i++) {
        const [x1, y1] = project(ring[i - 1][1], ring[i - 1][0]);
        const [x2, y2] = project(ring[i][1], ring[i][0]);
        if (
          Math.max(x1, x2) < box.x ||
          Math.min(x1, x2) > box.x + box.w ||
          Math.max(y1, y2) < box.y ||
          Math.min(y1, y2) > box.y + box.h
        ) {
          continue;
        }
        const cx1 = Math.max(box.x, Math.min(box.x + box.w, x1));
        const cy1 = Math.max(box.y, Math.min(box.y + box.h, y1));
        const cx2 = Math.max(box.x, Math.min(box.x + box.w, x2));
        const cy2 = Math.max(box.y, Math.min(box.y + box.h, y2));
        doc.line(cx1, cy1, cx2, cy2);
      }
    };

    // Districts
    for (const d of districts) {
      drawPolygonRing(d.geometry.coordinates[0] ?? [], [148, 163, 184], 0.25);
    }
    // Protected Reserves
    for (const pa of protectedAreas) {
      drawPolygonRing(pa.geometry.coordinates[0] ?? [], [6, 95, 70], 0.55);
      const [cLat, cLon] = computePolygonCentroid(pa.geometry);
      if (cLat >= b.minLat && cLat <= b.maxLat && cLon >= b.minLon && cLon <= b.maxLon) {
        const [px, py] = project(cLat, cLon);
        doc.setFontSize(6.5);
        doc.setTextColor(6, 95, 70);
        doc.text(pa.properties.name.slice(0, 24), Math.min(box.x + box.w - 22, px + 1), py);
      }
    }
    // Uploaded dataset polygons
    for (const ds of datasets.filter((d) => d.visibleOnMap !== false)) {
      for (const f of ds.features.slice(0, 400)) {
        if (f.geometry.type === 'Polygon') {
          drawPolygonRing(f.geometry.coordinates[0] ?? [], [217, 119, 6], 0.45);
        }
      }
    }
    // Points
    const insidePoints: AtlasPlotPoint[] = [];
    for (const pt of plotPoints) {
      if (pt.lat < b.minLat || pt.lat > b.maxLat || pt.lon < b.minLon || pt.lon > b.maxLon) {
        continue;
      }
      insidePoints.push(pt);
      const [px, py] = project(pt.lat, pt.lon);
      doc.setFillColor(pt.color[0], pt.color[1], pt.color[2]);
      doc.setDrawColor(255, 255, 255);
      doc.setLineWidth(0.25);
      doc.circle(px, py, 1.3, 'FD');
      if (showPointLabels && insidePoints.length <= 28) {
        doc.setFontSize(6.5);
        doc.setTextColor(15, 23, 42);
        doc.text(pt.name.slice(0, 20), Math.min(box.x + box.w - 20, px + 2), py + 0.8);
      }
    }

    // Scale bar + North arrow inside bottom-left / top-right
    const midLat = (b.minLat + b.maxLat) / 2;
    const mapWidthKm = haversineDistanceKm(midLat, b.minLon, midLat, b.maxLon);
    const scaleBarKm = Math.max(1, Math.round(mapWidthKm / 5));
    const barMm = Math.min(40, (scaleBarKm / Math.max(0.1, mapWidthKm)) * box.w);
    doc.setFillColor(15, 23, 42);
    doc.rect(box.x + 4, box.y + box.h - 6, barMm, 1.6, 'F');
    doc.setFontSize(7);
    doc.setTextColor(15, 23, 42);
    doc.text(`0 — ${scaleBarKm} km`, box.x + 4, box.y + box.h - 7.5);

    // North arrow
    const nx = box.x + box.w - 8;
    const ny = box.y + 10;
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text('N', nx - 1.3, ny - 4.5);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.5);
    doc.line(nx, ny + 4, nx, ny - 3.5);
    doc.line(nx, ny - 3.5, nx - 1.8, ny - 1);
    doc.line(nx, ny - 3.5, nx + 1.8, ny - 1);

    return insidePoints;
  };

  // ---------------- PAGE 1: OVERVIEW INDEX MAP ----------------
  doc.setFillColor(7, 38, 32);
  doc.rect(0, 0, pageW, 18, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.text(`TerraNova Intelligence™ — Printable Field Atlas: ${title.slice(0, 55)}`, margin, 8);
  doc.setFontSize(8);
  doc.text(
    `Overview Index Sheet (Page 1 of ${1 + gridRows * gridCols}) · Grid ${gridRows}×${gridCols} · Author: ${authorName} · Generated ${new Date().toISOString().slice(0, 10)}`,
    margin,
    14
  );

  const indexBox = { x: margin, y: 24, w: pageW - margin * 2, h: pageH - 42 };
  drawFrameAndFeatures(indexBox, bounds, false);

  // Overlay grid sheet labels (A1, A2, B1, B2...) on Overview Map
  const cellW = indexBox.w / gridCols;
  const cellH = indexBox.h / gridRows;
  doc.setDrawColor(220, 38, 38);
  doc.setLineWidth(0.45);
  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      const cx = indexBox.x + c * cellW;
      const cy = indexBox.y + r * cellH;
      doc.rect(cx, cy, cellW, cellH, 'S');
      const code = `${rowLetters[r]}${c + 1}`;
      doc.setFillColor(220, 38, 38);
      doc.rect(cx + 2, cy + 2, 14, 6, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(8.5);
      doc.text(`${code} (p.${r * gridCols + c + 2})`, cx + 3, cy + 6.2);
    }
  }

  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Extent: Lat ${bounds.minLat.toFixed(3)} to ${bounds.maxLat.toFixed(3)}, Lon ${bounds.minLon.toFixed(3)} to ${bounds.maxLon.toFixed(3)} · WGS84 (EPSG:4326) · 100% Offline Printable Field Backup`,
    margin,
    pageH - 7
  );

  // ---------------- PAGES 2..N: INDIVIDUAL ZOOMED GRID SHEETS ----------------
  const dLat = (bounds.maxLat - bounds.minLat) / gridRows;
  const dLon = (bounds.maxLon - bounds.minLon) / gridCols;

  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      doc.addPage(paperSize, 'landscape');
      const code = `${rowLetters[r]}${c + 1}`;
      const pageNum = r * gridCols + c + 2;
      const sheetBounds = {
        maxLat: bounds.maxLat - r * dLat,
        minLat: bounds.maxLat - (r + 1) * dLat,
        minLon: bounds.minLon + c * dLon,
        maxLon: bounds.minLon + (c + 1) * dLon,
      };

      doc.setFillColor(7, 38, 32);
      doc.rect(0, 0, pageW, 16, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(11.5);
      doc.text(`Sheet ${code} — ${title.slice(0, 52)}`, margin, 7.5);
      doc.setFontSize(8);
      doc.text(
        `Page ${pageNum} of ${1 + gridRows * gridCols} · Bounds: ${sheetBounds.minLat.toFixed(3)}..${sheetBounds.maxLat.toFixed(3)}°N, ${sheetBounds.minLon.toFixed(3)}..${sheetBounds.maxLon.toFixed(3)}°E`,
        margin,
        13
      );

      const mapW = (pageW - margin * 2) * 0.72;
      const mapBox = { x: margin, y: 22, w: mapW, h: pageH - 34 };
      const sheetPoints = drawFrameAndFeatures(mapBox, sheetBounds, true);

      // Right-hand Coordinate & Feature Directory Table for this sheet
      const sideX = margin + mapW + 4;
      const sideW = pageW - sideX - margin;
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.rect(sideX, 22, sideW, pageH - 34, 'FD');

      doc.setTextColor(15, 23, 42);
      doc.setFontSize(9);
      doc.text(`Sheet ${code} Directory (${sheetPoints.length} sites)`, sideX + 3, 28);
      doc.setDrawColor(203, 213, 225);
      doc.line(sideX + 2, 30, sideX + sideW - 2, 30);

      let rowY = 35;
      doc.setFontSize(7);
      if (sheetPoints.length === 0) {
        doc.setTextColor(100, 116, 139);
        doc.text('No plotted waypoints or grower sites', sideX + 3, rowY);
        doc.text('inside this tile grid.', sideX + 3, rowY + 4);
      } else {
        for (const pt of sheetPoints.slice(0, 24)) {
          if (rowY > pageH - 18) break;
          doc.setTextColor(15, 23, 42);
          doc.text(`• ${pt.name.slice(0, 24)}`, sideX + 3, rowY);
          doc.setTextColor(71, 85, 105);
          doc.text(`${pt.lat.toFixed(4)}, ${pt.lon.toFixed(4)} (${pt.source.slice(0, 14)})`, sideX + 5, rowY + 3.4);
          rowY += 7.4;
        }
      }

      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `TerraNova Intelligence™ · Sheet ${code} · Adjacent sheets: ${r > 0 ? rowLetters[r - 1] + (c + 1) : '—'} (N), ${r < gridRows - 1 ? rowLetters[r + 1] + (c + 1) : '—'} (S), ${c > 0 ? rowLetters[r] + c : '—'} (W), ${c < gridCols - 1 ? rowLetters[r] + (c + 2) : '—'} (E)`,
        margin,
        pageH - 5
      );
    }
  }

  return doc.output('blob');
}
