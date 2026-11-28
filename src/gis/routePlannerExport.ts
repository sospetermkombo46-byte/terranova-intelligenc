import JSZip from 'jszip';
import type { ProtectedAreaFeature } from '../types/grmas.ts';
import {
  exportPointsAsShapefileZip,
  type TrackedWaypointExportItem,
} from './importers.ts';

export interface RouteFuelTimeParams {
  departureTime: string; // "HH:MM"
  speedKmh: number;
  roadFactor: number;
  fuelEfficiencyKmPerL: number;
  fuelPricePerL: number;
  currency: string;
  dwellMinPerStop: number;
  visitMode: 'priority' | 'random';
}

export interface ComputedRouteLegStop {
  id: string;
  priority: number;
  priorityTier: 'Critical' | 'High' | 'Standard';
  name: string;
  sourceLayer: string;
  category: string;
  districtName: string;
  regionName: string;
  lat: number;
  lon: number;
  fromStopName: string;
  geodesicKm: number;
  roadKm: number;
  cumulativeKm: number;
  legTimeMin: number;
  dwellMin: number;
  cumulativeTimeMin: number;
  etaLabel: string;
  etdLabel: string;
  bearingDeg: number | null;
  legFuelL: number;
  cumulativeFuelL: number;
  legFuelCost: number;
  cumulativeFuelCost: number;
  alarmEnabled: boolean;
  alarmTime: string;
  alarmRadiusM: number;
  alarmNote: string;
}

function escapeXml(value: string): string {
  return String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function indexToColLetters(colIdx: number): string {
  let n = colIdx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function xlsxStr(ref: string, text: string, styleIdx = 0): string {
  return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function xlsxNum(ref: string, num: number, styleIdx = 0): string {
  const safe = Number.isFinite(num) ? num : 0;
  return `<c r="${ref}" s="${styleIdx}"><v>${safe}</v></c>`;
}

function xlsxFormula(ref: string, formula: string, cached: number | string, styleIdx = 0): string {
  const isStr = typeof cached === 'string';
  return `<c r="${ref}"${isStr ? ' t="str"' : ''} s="${styleIdx}"><f>${escapeXml(formula)}</f><v>${escapeXml(String(cached))}</v></c>`;
}

/**
 * Generates a real multi-sheet OpenXML Excel (.xlsx) workbook with live formulas calculating
 * point-to-point road distance, cumulative distance, travel time, fuel liters, and fuel cost
 * directly linked to Sheet 2 (`Route_Parameters`).
 */
export async function exportPlannedRouteExcel(
  routeName: string,
  stops: ComputedRouteLegStop[],
  params: RouteFuelTimeParams
): Promise<Blob> {
  const headers = [
    'Priority_No',
    'Priority_Tier',
    'Stop_Or_Grower_Name',
    'Source_Layer',
    'District',
    'Region',
    'Latitude',
    'Longitude',
    'From_Previous_Point',
    'Straight_Dist_km',
    'Road_Dist_km',
    'Cumulative_km',
    'Leg_Drive_Time_min',
    'Visit_Dwell_min',
    'Cumulative_Time_min',
    'ETA',
    'Leg_Fuel_Liters',
    'Cumulative_Fuel_Liters',
    `Leg_Fuel_Cost_${params.currency}`,
    `Cumulative_Cost_${params.currency}`,
    'Alarm_Active',
    'Alarm_Time',
    'Alarm_Radius_m',
    'Alarm_Note',
  ];

  // Parameter cells on Sheet 2:
  // B2 = Speed (km/h), B3 = Road Factor, B4 = Fuel Efficiency (km/L), B5 = Fuel Price, B6 = Dwell Min
  const s1Rows: string[] = [];
  const headerXml = headers
    .map((h, i) => xlsxStr(`${indexToColLetters(i)}1`, h, 1))
    .join('');
  s1Rows.push(`<row r="1" ht="24" customHeight="1">${headerXml}</row>`);

  stops.forEach((st, idx) => {
    const r = idx + 2;
    const isFirst = idx === 0;
    const roadFormula = `ROUND(J${r}*Route_Parameters!$B$3,2)`;
    const cumKmFormula = isFirst ? `K${r}` : `ROUND(L${r - 1}+K${r},2)`;
    const driveMinFormula = `ROUND((K${r}/Route_Parameters!$B$2)*60,1)`;
    const cumTimeFormula = isFirst ? `ROUND(M${r}+N${r},1)` : `ROUND(O${r - 1}+M${r}+N${r},1)`;
    const legFuelFormula = `ROUND(K${r}/Route_Parameters!$B$4,2)`;
    const cumFuelFormula = isFirst ? `Q${r}` : `ROUND(R${r - 1}+Q${r},2)`;
    const legCostFormula = `ROUND(Q${r}*Route_Parameters!$B$5,0)`;
    const cumCostFormula = isFirst ? `S${r}` : `ROUND(T${r - 1}+S${r},0)`;

    const cells = [
      xlsxNum(`A${r}`, st.priority, 4),
      xlsxStr(`B${r}`, st.priorityTier, 0),
      xlsxStr(`C${r}`, st.name, 0),
      xlsxStr(`D${r}`, st.sourceLayer, 0),
      xlsxStr(`E${r}`, st.districtName, 0),
      xlsxStr(`F${r}`, st.regionName, 0),
      xlsxNum(`G${r}`, st.lat, 0),
      xlsxNum(`H${r}`, st.lon, 0),
      xlsxStr(`I${r}`, st.fromStopName, 0),
      xlsxNum(`J${r}`, st.geodesicKm, 3),
      xlsxFormula(`K${r}`, roadFormula, st.roadKm, 3),
      xlsxFormula(`L${r}`, cumKmFormula, st.cumulativeKm, 3),
      xlsxFormula(`M${r}`, driveMinFormula, st.legTimeMin, 3),
      xlsxNum(`N${r}`, st.dwellMin, 3),
      xlsxFormula(`O${r}`, cumTimeFormula, st.cumulativeTimeMin, 3),
      xlsxStr(`P${r}`, st.etaLabel, 2),
      xlsxFormula(`Q${r}`, legFuelFormula, st.legFuelL, 3),
      xlsxFormula(`R${r}`, cumFuelFormula, st.cumulativeFuelL, 3),
      xlsxFormula(`S${r}`, legCostFormula, st.legFuelCost, 4),
      xlsxFormula(`T${r}`, cumCostFormula, st.cumulativeFuelCost, 4),
      xlsxStr(`U${r}`, st.alarmEnabled ? 'YES' : 'NO', 2),
      xlsxStr(`V${r}`, st.alarmTime || st.etaLabel, 0),
      xlsxNum(`W${r}`, st.alarmRadiusM, 4),
      xlsxStr(`X${r}`, st.alarmNote || '', 0),
    ];
    s1Rows.push(`<row r="${r}">${cells.join('')}</row>`);
  });

  const lastRow = Math.max(2, stops.length + 1);
  const totRow = lastRow + 1;
  const totalGeo = stops.reduce((s, x) => s + x.geodesicKm, 0);
  const totalRoad = stops.reduce((s, x) => s + x.roadKm, 0);
  const totalDrive = stops.reduce((s, x) => s + x.legTimeMin, 0);
  const totalDwell = stops.reduce((s, x) => s + x.dwellMin, 0);
  const totalFuel = stops.reduce((s, x) => s + x.legFuelL, 0);
  const totalCost = stops.reduce((s, x) => s + x.legFuelCost, 0);

  s1Rows.push(
    `<row r="${totRow}" ht="22" customHeight="1">${[
      xlsxStr(`A${totRow}`, 'TOTAL', 1),
      xlsxStr(`C${totRow}`, `${stops.length} Planned Stops (${params.visitMode === 'random' ? 'Random Visit' : 'Priority Route'})`, 1),
      xlsxFormula(`J${totRow}`, `ROUND(SUM(J2:J${lastRow}),2)`, Number(totalGeo.toFixed(2)), 3),
      xlsxFormula(`K${totRow}`, `ROUND(SUM(K2:K${lastRow}),2)`, Number(totalRoad.toFixed(2)), 3),
      xlsxFormula(`L${totRow}`, `MAX(L2:L${lastRow})`, Number(totalRoad.toFixed(2)), 3),
      xlsxFormula(`M${totRow}`, `ROUND(SUM(M2:M${lastRow}),1)`, Number(totalDrive.toFixed(1)), 3),
      xlsxFormula(`N${totRow}`, `ROUND(SUM(N2:N${lastRow}),1)`, Number(totalDwell.toFixed(1)), 3),
      xlsxFormula(`O${totRow}`, `ROUND(M${totRow}+N${totRow},1)`, Number((totalDrive + totalDwell).toFixed(1)), 3),
      xlsxFormula(`Q${totRow}`, `ROUND(SUM(Q2:Q${lastRow}),2)`, Number(totalFuel.toFixed(2)), 3),
      xlsxFormula(`R${totRow}`, `MAX(R2:R${lastRow})`, Number(totalFuel.toFixed(2)), 3),
      xlsxFormula(`S${totRow}`, `ROUND(SUM(S2:S${lastRow}),0)`, Math.round(totalCost), 4),
      xlsxFormula(`T${totRow}`, `MAX(T2:T${lastRow})`, Math.round(totalCost), 4),
    ].join('')}</row>`
  );

  const colWidths = headers
    .map((h, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(34, Math.max(13, h.length + 4))}" customWidth="1"/>`)
    .join('');

  const sheet1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colWidths}</cols>
  <sheetData>${s1Rows.join('')}</sheetData>
</worksheet>`;

  // Sheet 2: Route_Parameters & Live Executive Summary
  const s2Rows: string[] = [
    `<row r="1" ht="24" customHeight="1">${xlsxStr('A1', 'TerraNova Route Planning Parameter', 1)}${xlsxStr('B1', 'Value (Editable)', 1)}${xlsxStr('C1', 'Notes', 1)}</row>`,
    `<row r="2">${xlsxStr('A2', 'Average Vehicle Speed (km/h)', 0)}${xlsxNum('B2', params.speedKmh, 3)}${xlsxStr('C2', 'Used for leg travel time formulas', 0)}</row>`,
    `<row r="3">${xlsxStr('A3', 'Road Winding Factor (multiplier)', 0)}${xlsxNum('B3', params.roadFactor, 3)}${xlsxStr('C3', 'Converts straight-line km to estimated road km', 0)}</row>`,
    `<row r="4">${xlsxStr('A4', 'Vehicle Fuel Efficiency (km / Liter)', 0)}${xlsxNum('B4', params.fuelEfficiencyKmPerL, 3)}${xlsxStr('C4', 'Edit to recalculate fuel across all stops', 0)}</row>`,
    `<row r="5">${xlsxStr('A5', `Fuel Price (${params.currency} / Liter)`, 0)}${xlsxNum('B5', params.fuelPricePerL, 4)}${xlsxStr('C5', 'Edit to recalculate budget across all stops', 0)}</row>`,
    `<row r="6">${xlsxStr('A6', 'Default Visit Dwell Time (min / stop)', 0)}${xlsxNum('B6', params.dwellMinPerStop, 3)}${xlsxStr('C6', 'Field inspection duration per grower/site', 0)}</row>`,
    `<row r="7">${xlsxStr('A7', 'Departure Time', 0)}${xlsxStr('B7', params.departureTime, 2)}${xlsxStr('C7', `Planning Mode: ${params.visitMode.toUpperCase()}`, 0)}</row>`,
    `<row r="9" ht="22" customHeight="1">${xlsxStr('A9', 'Route Summary Metric', 1)}${xlsxStr('B9', 'Formula Result', 1)}${xlsxStr('C9', 'Unit', 1)}</row>`,
    `<row r="10">${xlsxStr('A10', 'Route Plan Name', 0)}${xlsxStr('B10', routeName, 2)}${xlsxStr('C10', `Exported ${new Date().toISOString().slice(0, 16)}`, 0)}</row>`,
    `<row r="11">${xlsxStr('A11', 'Total Planned Stops', 0)}${xlsxFormula('B11', `COUNTA(Planned_Route_Matrix!C2:C${lastRow})`, stops.length, 4)}${xlsxStr('C11', 'Growers / Sites', 0)}</row>`,
    `<row r="12">${xlsxStr('A12', 'Total Road Distance', 0)}${xlsxFormula('B12', `ROUND(SUM(Planned_Route_Matrix!K2:K${lastRow}),2)`, Number(totalRoad.toFixed(2)), 3)}${xlsxStr('C12', 'km', 0)}</row>`,
    `<row r="13">${xlsxStr('A13', 'Total Driving + Visit Duration', 0)}${xlsxFormula('B13', `ROUND((SUM(Planned_Route_Matrix!M2:M${lastRow})+SUM(Planned_Route_Matrix!N2:N${lastRow}))/60,2)`, Number(((totalDrive + totalDwell) / 60).toFixed(2)), 3)}${xlsxStr('C13', 'hours', 0)}</row>`,
    `<row r="14">${xlsxStr('A14', 'Total Fuel Required', 0)}${xlsxFormula('B14', `ROUND(SUM(Planned_Route_Matrix!Q2:Q${lastRow}),2)`, Number(totalFuel.toFixed(2)), 3)}${xlsxStr('C14', 'Liters', 0)}</row>`,
    `<row r="15">${xlsxStr('A15', 'Estimated Total Fuel Budget', 0)}${xlsxFormula('B15', `ROUND(SUM(Planned_Route_Matrix!S2:S${lastRow}),0)`, Math.round(totalCost), 4)}${xlsxStr('C15', params.currency, 0)}</row>`,
  ];

  const sheet2Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>
    <col min="1" max="1" width="38" customWidth="1"/>
    <col min="2" max="2" width="24" customWidth="1"/>
    <col min="3" max="3" width="44" customWidth="1"/>
  </cols>
  <sheetData>${s2Rows.join('')}</sheetData>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts>
  <fonts count="3">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF065F46"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="1" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`;

  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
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
  <sheets>
    <sheet name="Planned_Route_Matrix" sheetId="1" r:id="rId1"/>
    <sheet name="Route_Parameters" sheetId="2" r:id="rId2"/>
  </sheets>
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );
  zip.file('xl/styles.xml', stylesXml);
  zip.file('xl/worksheets/sheet1.xml', sheet1Xml);
  zip.file('xl/worksheets/sheet2.xml', sheet2Xml);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export function exportPlannedRouteGpx(
  routeName: string,
  stops: ComputedRouteLegStop[],
  params: RouteFuelTimeParams
): string {
  const wpts = stops
    .map(
      (s) => `  <wpt lat="${s.lat}" lon="${s.lon}">
    <name>${escapeXml(`P${s.priority} - ${s.name}`)}</name>
    <type>${escapeXml(s.priorityTier)}</type>
    <desc>${escapeXml(`Leg: ${s.roadKm} km (${s.legTimeMin} min, ${s.legFuelL} L) | Cum: ${s.cumulativeKm} km | ETA: ${s.etaLabel}${s.alarmEnabled ? ` | ALARM ${s.alarmTime} (${s.alarmRadiusM}m): ${s.alarmNote}` : ''}`)}</desc>
  </wpt>`
    )
    .join('\n');

  const rtepts = stops
    .map(
      (s) => `    <rtept lat="${s.lat}" lon="${s.lon}">
      <name>${escapeXml(`#${s.priority} ${s.name}`)}</name>
      <desc>${escapeXml(`ETA ${s.etaLabel} · ${s.roadKm} km · ${s.legFuelL} L`)}</desc>
    </rtept>`
    )
    .join('\n');

  const trkpts = stops
    .map((s) => `      <trkpt lat="${s.lat}" lon="${s.lon}"></trkpt>`)
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="TerraNova Intelligence Route Planner" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(routeName)}</name>
    <desc>${escapeXml(`Mode: ${params.visitMode} | Speed: ${params.speedKmh} km/h | Fuel: ${params.fuelEfficiencyKmPerL} km/L | Departure: ${params.departureTime}`)}</desc>
    <time>${new Date().toISOString()}</time>
  </metadata>
${wpts}
  <rte>
    <name>${escapeXml(`${routeName} (Planned Route)`)}</name>
${rtepts}
  </rte>
  <trk>
    <name>${escapeXml(`${routeName} Track`)}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;
}

export function exportPlannedRouteKml(
  routeName: string,
  stops: ComputedRouteLegStop[],
  params: RouteFuelTimeParams
): string {
  const stopPlacemarks = stops
    .map(
      (s) => `      <Placemark>
        <name>${escapeXml(`#${s.priority} ${s.name}`)}</name>
        <description>${escapeXml(`Priority: #${s.priority} (${s.priorityTier}) | Layer: ${s.sourceLayer} | District: ${s.districtName}, ${s.regionName} | From: ${s.fromStopName} -> ${s.roadKm} km (${s.legTimeMin} min, ${s.legFuelL} L, ${s.legFuelCost} ${params.currency}) | Cum: ${s.cumulativeKm} km, ${s.cumulativeFuelL} L | ETA: ${s.etaLabel}${s.alarmEnabled ? ` | ALARM: ${s.alarmTime} / ${s.alarmRadiusM}m ${s.alarmNote}` : ''}`)}</description>
        <Point><coordinates>${s.lon},${s.lat},0</coordinates></Point>
      </Placemark>`
    )
    .join('\n');

  const routeCoords = stops.map((s) => `${s.lon},${s.lat},0`).join(' ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(routeName)}</name>
    <Style id="plannedRouteLine">
      <LineStyle><color>ee065f46</color><width>3.5</width></LineStyle>
    </Style>
    <Folder>
      <name>Priority Visit Stops (${stops.length})</name>
${stopPlacemarks}
    </Folder>
    <Placemark>
      <name>${escapeXml(`${routeName} Path`)}</name>
      <styleUrl>#plannedRouteLine</styleUrl>
      <LineString><tessellate>1</tessellate><coordinates>${routeCoords}</coordinates></LineString>
    </Placemark>
  </Document>
</kml>`;
}

export async function exportPlannedRouteShapefileZip(
  routeName: string,
  stops: ComputedRouteLegStop[]
): Promise<Blob> {
  const items: TrackedWaypointExportItem[] = stops.map((s) => ({
    name: `P${s.priority} ${s.name}`,
    category: s.priorityTier,
    lat: s.lat,
    lon: s.lon,
    elevationM: s.roadKm, // store leg km in numeric column for quick GIS labeling
    districtName: s.districtName,
    regionName: s.regionName,
    notes: `${s.roadKm}km ${s.legTimeMin}m ${s.legFuelL}L ETA:${s.etaLabel}`,
    sourceFile: s.sourceLayer,
    sequence: s.priority,
  }));
  return exportPointsAsShapefileZip(routeName, items);
}

/**
 * Generates a high-resolution cartographic Planned Route Map (.png) showing numbered priority stops,
 * connecting legs with midpoint distance / time / fuel callouts, protected areas context,
 * North arrow, scale bar, and route fuel & time executive summary panel.
 */
export async function exportPlannedRouteMapPng(
  routeName: string,
  stops: ComputedRouteLegStop[],
  params: RouteFuelTimeParams,
  protectedAreas: ProtectedAreaFeature[] = []
): Promise<Blob> {
  const W = 1800;
  const H = 1200;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Background
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, W, H);

  // Header Banner
  ctx.fillStyle = '#064e3b';
  ctx.fillRect(0, 0, W, 94);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px Inter, system-ui, sans-serif';
  ctx.fillText(`TERRANOVA FIELD VISIT ROUTE MAP — ${routeName}`, 36, 44);
  ctx.fillStyle = '#a7f3d0';
  ctx.font = '15px Inter, system-ui, sans-serif';
  const totalKm = stops.reduce((s, x) => s + x.roadKm, 0);
  const totalFuel = stops.reduce((s, x) => s + x.legFuelL, 0);
  const totalCost = stops.reduce((s, x) => s + x.legFuelCost, 0);
  const totalMin = stops.reduce((s, x) => s + x.legTimeMin + x.dwellMin, 0);
  ctx.fillText(
    `Mode: ${params.visitMode === 'random' ? 'Random Visit Sequence' : 'Priority Route'}  |  Stops: ${stops.length}  |  Road Dist: ${totalKm.toFixed(1)} km  |  Time: ${(totalMin / 60).toFixed(1)} hrs  |  Fuel: ${totalFuel.toFixed(1)} L (${Math.round(totalCost).toLocaleString()} ${params.currency})`,
    36,
    74
  );

  // Map Frame Geometry
  const mapX = 36;
  const mapY = 114;
  const mapW = 1260;
  const mapH = 1044;

  ctx.fillStyle = '#eef6f2';
  ctx.fillRect(mapX, mapY, mapW, mapH);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  ctx.strokeRect(mapX, mapY, mapW, mapH);

  // Compute Bounds
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  stops.forEach((s) => {
    if (s.lat < minLat) minLat = s.lat;
    if (s.lat > maxLat) maxLat = s.lat;
    if (s.lon < minLon) minLon = s.lon;
    if (s.lon > maxLon) maxLon = s.lon;
  });
  if (!Number.isFinite(minLat)) {
    minLat = -11.5;
    maxLat = -1.0;
    minLon = 29.5;
    maxLon = 40.5;
  }
  const latSpan = Math.max(0.08, maxLat - minLat);
  const lonSpan = Math.max(0.08, maxLon - minLon);
  const padLat = latSpan * 0.2;
  const padLon = lonSpan * 0.2;
  minLat -= padLat;
  maxLat += padLat;
  minLon -= padLon;
  maxLon += padLon;

  const project = (lat: number, lon: number): [number, number] => {
    const px = mapX + ((lon - minLon) / (maxLon - minLon)) * mapW;
    const py = mapY + ((maxLat - lat) / (maxLat - minLat)) * mapH;
    return [px, py];
  };

  // Clip inside map frame
  ctx.save();
  ctx.beginPath();
  ctx.rect(mapX, mapY, mapW, mapH);
  ctx.clip();

  // Graticule grid
  ctx.strokeStyle = 'rgba(100,116,139,0.2)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 6; i++) {
    const gx = mapX + (mapW * i) / 6;
    const gy = mapY + (mapH * i) / 6;
    ctx.beginPath();
    ctx.moveTo(gx, mapY);
    ctx.lineTo(gx, mapY + mapH);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(mapX, gy);
    ctx.lineTo(mapX + mapW, gy);
    ctx.stroke();
  }

  // Protected Areas context polygons
  protectedAreas.forEach((pa) => {
    const ring = pa.geometry.coordinates[0] ?? [];
    if (ring.length < 3) return;
    ctx.beginPath();
    ring.forEach(([lo, la], i) => {
      const [px, py] = project(la, lo);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(6, 95, 70, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });

  // Draw route legs & midpoint distance/time/fuel badges
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const curr = stops[i];
    const [x1, y1] = project(prev.lat, prev.lon);
    const [x2, y2] = project(curr.lat, curr.lon);

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = '#047857';
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Direction arrowhead at 65%
    const ax = x1 + (x2 - x1) * 0.65;
    const ay = y1 + (y2 - y1) * 0.65;
    const angle = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax - 12 * Math.cos(angle - 0.45), ay - 12 * Math.sin(angle - 0.45));
    ctx.lineTo(ax - 12 * Math.cos(angle + 0.45), ay - 12 * Math.sin(angle + 0.45));
    ctx.closePath();
    ctx.fillStyle = '#065f46';
    ctx.fill();

    // Leg distance/time/fuel pill at midpoint
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const label = `${curr.roadKm} km · ${curr.legTimeMin}m · ${curr.legFuelL}L`;
    ctx.font = 'bold 12px monospace';
    const tw = ctx.measureText(label).width + 14;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(mx - tw / 2, my - 11, tw, 20);
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1;
    ctx.strokeRect(mx - tw / 2, my - 11, tw, 20);
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.fillText(label, mx, my + 3);
    ctx.textAlign = 'left';
  }

  // Draw numbered priority markers
  stops.forEach((s) => {
    const [px, py] = project(s.lat, s.lon);
    const fill =
      s.priorityTier === 'Critical'
        ? '#dc2626'
        : s.priorityTier === 'High'
          ? '#d97706'
          : '#059669';

    ctx.beginPath();
    ctx.arc(px, py, 16, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(s.priority), px, py + 4);
    ctx.textAlign = 'left';

    // Stop label
    const shortName = s.name.slice(0, 26);
    ctx.font = 'bold 13px Inter, system-ui, sans-serif';
    const lw = ctx.measureText(shortName).width + 12;
    ctx.fillStyle = 'rgba(15,23,42,0.82)';
    ctx.fillRect(px + 20, py - 12, lw, 22);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(shortName, px + 26, py + 3);
  });

  // North Arrow
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(mapX + mapW - 64, mapY + 16, 48, 60);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1;
  ctx.strokeRect(mapX + mapW - 64, mapY + 16, 48, 60);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 16px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', mapX + mapW - 40, mapY + 36);
  ctx.beginPath();
  ctx.moveTo(mapX + mapW - 40, mapY + 42);
  ctx.lineTo(mapX + mapW - 50, mapY + 66);
  ctx.lineTo(mapX + mapW - 40, mapY + 60);
  ctx.lineTo(mapX + mapW - 30, mapY + 66);
  ctx.closePath();
  ctx.fill();
  ctx.textAlign = 'left';

  ctx.restore();

  // Right Side Panel: Itinerary, Fuel & Alarms Summary
  const sideX = mapX + mapW + 24;
  const sideW = W - sideX - 36;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(sideX, mapY, sideW, mapH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(sideX, mapY, sideW, mapH);

  let cy = mapY + 34;
  ctx.fillStyle = '#064e3b';
  ctx.font = 'bold 18px Inter, system-ui, sans-serif';
  ctx.fillText('ROUTE FUEL & TIME SUMMARY', sideX + 20, cy);
  cy += 28;

  const summaryLines = [
    `Departure: ${params.departureTime} · Speed: ${params.speedKmh} km/h`,
    `Road Winding Factor: ${params.roadFactor}x`,
    `Fuel Rate: ${params.fuelEfficiencyKmPerL} km/L @ ${params.fuelPricePerL.toLocaleString()} ${params.currency}/L`,
    `Total Road Distance: ${totalKm.toFixed(2)} km`,
    `Total Travel + Visit: ${(totalMin / 60).toFixed(2)} hrs (${Math.round(totalMin)} min)`,
    `Estimated Fuel: ${totalFuel.toFixed(2)} Liters`,
    `Estimated Cost: ${Math.round(totalCost).toLocaleString()} ${params.currency}`,
    `Active Visit Alarms: ${stops.filter((s) => s.alarmEnabled).length}`,
  ];
  ctx.fillStyle = '#1e293b';
  ctx.font = '13px monospace';
  summaryLines.forEach((line) => {
    ctx.fillText(line, sideX + 20, cy);
    cy += 21;
  });

  cy += 16;
  ctx.fillStyle = '#064e3b';
  ctx.font = 'bold 16px Inter, system-ui, sans-serif';
  ctx.fillText('STOP-BY-STOP ITINERARY', sideX + 20, cy);
  cy += 24;

  const maxRows = Math.min(stops.length, 24);
  for (let i = 0; i < maxRows; i++) {
    const s = stops[i];
    ctx.fillStyle = i % 2 === 0 ? '#f8fafc' : '#ffffff';
    ctx.fillRect(sideX + 12, cy - 14, sideW - 24, 30);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 12px Inter, system-ui, sans-serif';
    ctx.fillText(`#${s.priority} ${s.name.slice(0, 32)}`, sideX + 18, cy);
    ctx.fillStyle = '#475569';
    ctx.font = '11px monospace';
    ctx.fillText(
      `ETA ${s.etaLabel} · +${s.roadKm}km · ${s.legFuelL}L${s.alarmEnabled ? ` · ALARM ${s.alarmTime}` : ''}`,
      sideX + 18,
      cy + 13
    );
    cy += 32;
  }

  // Footer Branding
  ctx.fillStyle = '#64748b';
  ctx.font = '12px Inter, system-ui, sans-serif';
  ctx.fillText(
    `TerraNova Intelligence™ · Founded by Sospeter Mkombo · Generated ${new Date().toISOString().slice(0, 16)} UTC`,
    sideX + 20,
    mapY + mapH - 18
  );

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob ?? new Blob()), 'image/png', 1.0);
  });
}
