/**
 * Pure TypeScript Zero-Dependency EXIF GPS & Timestamp Parser for Field Photos (JPEG)
 * Extracts WGS84 decimal Latitude, Longitude, Altitude, Camera Make/Model, and Capture DateTime
 * 100% locally inside the browser — zero photo bytes ever leave the device.
 */

export interface ParsedPhotoExif {
  fileName: string;
  fileSizeBytes: number;
  previewUrl: string;
  hasGps: boolean;
  lat: number | null;
  lon: number | null;
  altitudeM: number | null;
  capturedAt: string | null;
  cameraModel: string | null;
  warning?: string;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  const end = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < end; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out.trim();
}

function readRational(view: DataView, offset: number, littleEndian: boolean): number {
  if (offset + 8 > view.byteLength) return 0;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  if (!den) return 0;
  return num / den;
}

function parseExifDate(raw: string): string | null {
  const m = raw.trim().match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return raw.trim() || null;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;
}

export async function parseFieldPhotoExif(file: File): Promise<ParsedPhotoExif> {
  const previewUrl = URL.createObjectURL(file);
  const base: ParsedPhotoExif = {
    fileName: file.name,
    fileSizeBytes: file.size,
    previewUrl,
    hasGps: false,
    lat: null,
    lon: null,
    altitudeM: null,
    capturedAt: file.lastModified ? new Date(file.lastModified).toISOString().slice(0, 19).replace('T', ' ') : null,
    cameraModel: null,
  };

  try {
    // Only need the first 256 KB of the JPEG to read EXIF APP1 headers
    const slice = file.slice(0, Math.min(file.size, 262144));
    const buf = await slice.arrayBuffer();
    const view = new DataView(buf);

    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return {
        ...base,
        warning: 'Non-JPEG image or no EXIF header — click the map or enter coordinates manually to geotag.',
      };
    }

    let offset = 2;
    let exifOffset = -1;

    while (offset + 4 < view.byteLength) {
      if (view.getUint8(offset) !== 0xff) break;
      const marker = view.getUint8(offset + 1);
      if (marker === 0xda || marker === 0xd9) break; // SOS or EOI
      const segLength = view.getUint16(offset + 2, false);
      if (marker === 0xe1 && offset + 10 < view.byteLength) {
        const header = readAscii(view, offset + 4, 6);
        if (header === 'Exif') {
          exifOffset = offset + 10;
          break;
        }
      }
      if (segLength < 2) break;
      offset += 2 + segLength;
    }

    if (exifOffset < 0 || exifOffset + 8 > view.byteLength) {
      return {
        ...base,
        warning: 'No EXIF GPS metadata found in photo (messaging apps often strip GPS). You can still assign coordinates manually.',
      };
    }

    const byteOrder = view.getUint16(exifOffset, false);
    const littleEndian = byteOrder === 0x4949;
    if (!littleEndian && byteOrder !== 0x4d4d) {
      return { ...base, warning: 'Unsupported EXIF byte order.' };
    }

    const firstIfdOffset = view.getUint32(exifOffset + 4, littleEndian);
    const ifd0Start = exifOffset + firstIfdOffset;

    let gpsIfdRelOffset = -1;
    let exifSubIfdRelOffset = -1;
    let cameraMake = '';
    let cameraModel = '';
    let dateTime = '';

    const readTagString = (count: number, valueOrOffsetPos: number): string => {
      if (count <= 4) {
        return readAscii(view, valueOrOffsetPos, count);
      }
      const rel = view.getUint32(valueOrOffsetPos, littleEndian);
      const abs = exifOffset + rel;
      if (abs + count > view.byteLength) return '';
      return readAscii(view, abs, count);
    };

    if (ifd0Start + 2 <= view.byteLength) {
      const entries = view.getUint16(ifd0Start, littleEndian);
      for (let i = 0; i < entries; i++) {
        const entryPos = ifd0Start + 2 + i * 12;
        if (entryPos + 12 > view.byteLength) break;
        const tag = view.getUint16(entryPos, littleEndian);
        const count = view.getUint32(entryPos + 4, littleEndian);
        const valPos = entryPos + 8;

        if (tag === 0x010f) cameraMake = readTagString(count, valPos);
        else if (tag === 0x0110) cameraModel = readTagString(count, valPos);
        else if (tag === 0x0132) dateTime = readTagString(count, valPos);
        else if (tag === 0x8769) exifSubIfdRelOffset = view.getUint32(valPos, littleEndian);
        else if (tag === 0x8825) gpsIfdRelOffset = view.getUint32(valPos, littleEndian);
      }
    }

    // Read DateTimeOriginal from Exif Sub-IFD if available
    if (exifSubIfdRelOffset > 0) {
      const subStart = exifOffset + exifSubIfdRelOffset;
      if (subStart + 2 <= view.byteLength) {
        const entries = view.getUint16(subStart, littleEndian);
        for (let i = 0; i < entries; i++) {
          const entryPos = subStart + 2 + i * 12;
          if (entryPos + 12 > view.byteLength) break;
          const tag = view.getUint16(entryPos, littleEndian);
          const count = view.getUint32(entryPos + 4, littleEndian);
          if (tag === 0x9003) {
            const orig = readTagString(count, entryPos + 8);
            if (orig) dateTime = orig;
          }
        }
      }
    }

    const fullCamera = [cameraMake, cameraModel]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (gpsIfdRelOffset <= 0) {
      return {
        ...base,
        capturedAt: parseExifDate(dateTime) || base.capturedAt,
        cameraModel: fullCamera || null,
        warning: 'Photo EXIF found, but GPS location tag was turned off on the camera. Assign coordinates manually or click map.',
      };
    }

    const gpsStart = exifOffset + gpsIfdRelOffset;
    if (gpsStart + 2 > view.byteLength) {
      return { ...base, cameraModel: fullCamera || null, warning: 'GPS metadata truncated.' };
    }

    let latRef = 'N';
    let lonRef = 'E';
    let altRef = 0;
    let latVals: [number, number, number] | null = null;
    let lonVals: [number, number, number] | null = null;
    let altVal: number | null = null;

    const gpsEntries = view.getUint16(gpsStart, littleEndian);
    for (let i = 0; i < gpsEntries; i++) {
      const entryPos = gpsStart + 2 + i * 12;
      if (entryPos + 12 > view.byteLength) break;
      const tag = view.getUint16(entryPos, littleEndian);
      const count = view.getUint32(entryPos + 4, littleEndian);
      const valPos = entryPos + 8;

      if (tag === 0x0001) {
        latRef = readTagString(count, valPos).toUpperCase() || 'N';
      } else if (tag === 0x0002 && count >= 3) {
        const rel = view.getUint32(valPos, littleEndian);
        const abs = exifOffset + rel;
        latVals = [
          readRational(view, abs, littleEndian),
          readRational(view, abs + 8, littleEndian),
          readRational(view, abs + 16, littleEndian),
        ];
      } else if (tag === 0x0003) {
        lonRef = readTagString(count, valPos).toUpperCase() || 'E';
      } else if (tag === 0x0004 && count >= 3) {
        const rel = view.getUint32(valPos, littleEndian);
        const abs = exifOffset + rel;
        lonVals = [
          readRational(view, abs, littleEndian),
          readRational(view, abs + 8, littleEndian),
          readRational(view, abs + 16, littleEndian),
        ];
      } else if (tag === 0x0005) {
        altRef = view.getUint8(valPos);
      } else if (tag === 0x0006) {
        const rel = view.getUint32(valPos, littleEndian);
        const abs = exifOffset + rel;
        altVal = readRational(view, abs, littleEndian);
      }
    }

    if (latVals && lonVals) {
      let lat = latVals[0] + latVals[1] / 60 + latVals[2] / 3600;
      let lon = lonVals[0] + lonVals[1] / 60 + lonVals[2] / 3600;
      if (latRef === 'S') lat = -Math.abs(lat);
      if (lonRef === 'W') lon = -Math.abs(lon);
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        const altitudeM =
          altVal !== null && Number.isFinite(altVal)
            ? Number((altRef === 1 ? -altVal : altVal).toFixed(1))
            : null;
        return {
          ...base,
          hasGps: true,
          lat: Number(lat.toFixed(6)),
          lon: Number(lon.toFixed(6)),
          altitudeM,
          capturedAt: parseExifDate(dateTime) || base.capturedAt,
          cameraModel: fullCamera || null,
        };
      }
    }

    return {
      ...base,
      capturedAt: parseExifDate(dateTime) || base.capturedAt,
      cameraModel: fullCamera || null,
      warning: 'GPS IFD present but latitude/longitude values were empty.',
    };
  } catch {
    return {
      ...base,
      warning: 'Could not read EXIF header from this image; assign coordinates manually if needed.',
    };
  }
}
