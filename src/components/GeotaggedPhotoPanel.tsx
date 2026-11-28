import React, { useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Crosshair,
  Loader2,
  LocateFixed,
  MapPin,
  Save,
  Trash2,
  Upload,
  AlertTriangle,
} from 'lucide-react';
import type {
  DatasetRecord,
  DistrictFeature,
  ProtectedAreaFeature,
} from '../types/grmas.ts';
import {
  classifyBufferDistanceRisk,
  computePolygonCentroid,
  findDistrictForPoint,
  haversineDistanceKm,
  minDistanceToPolygonKm,
} from '../gis/spatialMath.ts';
import { parseFieldPhotoExif, type ParsedPhotoExif } from '../gis/exifGpsParser.ts';

export interface GeotaggedPhotoCommitItem {
  name: string;
  lat: number;
  lon: number;
  altitudeM: number | null;
  capturedAt: string | null;
  cameraModel: string | null;
  districtName: string;
  nearestReserve: string;
  reserveDistKm: number | null;
  nearestGrower: string;
  fileName: string;
  notes: string;
}

interface GeotaggedPhotoPanelProps {
  mode: 'waypoint' | 'field-op';
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  datasets?: DatasetRecord[];
  retainedCategory: string;
  onCommitItems: (items: GeotaggedPhotoCommitItem[]) => Promise<void>;
  onLocate?: (lat: number, lon: number, label: string) => void;
}

interface StagedPhotoRow extends ParsedPhotoExif {
  id: string;
  title: string;
  manualLat: string;
  manualLon: string;
  note: string;
}

export const GeotaggedPhotoPanel: React.FC<GeotaggedPhotoPanelProps> = ({
  mode,
  districts,
  protectedAreas,
  datasets = [],
  retainedCategory,
  onCommitItems,
  onLocate,
}) => {
  const [photos, setPhotos] = useState<StagedPhotoRow[]>([]);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Flatten uploaded dataset points for nearest-grower matching
  const datasetPoints = useMemo(() => {
    const pts: Array<{ name: string; lat: number; lon: number; layer: string }> = [];
    for (const ds of datasets) {
      for (const f of ds.features.slice(0, 1200)) {
        const label = String(
          f.properties.grower_name ||
            f.properties.site_name ||
            f.properties.name ||
            f.properties.station_id ||
            ''
        ).trim();
        if (!label) continue;
        if (f.geometry.type === 'Point') {
          pts.push({
            name: label,
            lat: f.geometry.coordinates[1],
            lon: f.geometry.coordinates[0],
            layer: ds.name,
          });
        } else if (f.geometry.type === 'Polygon') {
          const [lat, lon] = computePolygonCentroid(f.geometry);
          pts.push({ name: label, lat, lon, layer: ds.name });
        }
      }
    }
    return pts;
  }, [datasets]);

  const enrichLocation = (lat: number, lon: number) => {
    const match = findDistrictForPoint(lat, lon, districts);
    const districtName = match.district
      ? `${match.district.properties.district} (${match.district.properties.region})`
      : 'Tanzania Field Point';

    let nearestReserve = 'None';
    let reserveDistKm: number | null = null;
    for (const pa of protectedAreas) {
      const d = minDistanceToPolygonKm(lat, lon, pa.geometry);
      if (reserveDistKm === null || d < reserveDistKm) {
        reserveDistKm = Number(d.toFixed(2));
        nearestReserve = pa.properties.name;
      }
    }

    let nearestGrower = '';
    let bestGrowerDist = Infinity;
    for (const pt of datasetPoints) {
      const d = haversineDistanceKm(lat, lon, pt.lat, pt.lon);
      if (d < bestGrowerDist && d <= 20) {
        bestGrowerDist = d;
        nearestGrower = `${pt.name} (${d.toFixed(2)} km)`;
      }
    }

    return { districtName, nearestReserve, reserveDistKm, nearestGrower };
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setParsing(true);
    setStatusMsg(null);
    try {
      const parsedList = await Promise.all(Array.from(files).map((f) => parseFieldPhotoExif(f)));
      const rows: StagedPhotoRow[] = parsedList.map((p, idx) => {
        const cleanTitle = p.fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        let autoTitle = cleanTitle || `Field Photo ${idx + 1}`;
        if (p.hasGps && p.lat !== null && p.lon !== null) {
          const info = enrichLocation(p.lat, p.lon);
          autoTitle = info.nearestGrower
            ? `${info.nearestGrower.split(' (')[0]} — Photo`
            : `${info.districtName.split(' (')[0]} — ${cleanTitle || 'Field Photo'}`;
        }
        return {
          ...p,
          id: `exif-${Date.now()}-${idx}`,
          title: autoTitle,
          manualLat: p.lat !== null ? p.lat.toFixed(6) : '',
          manualLon: p.lon !== null ? p.lon.toFixed(6) : '',
          note: p.capturedAt ? `Captured ${p.capturedAt}${p.cameraModel ? ` · ${p.cameraModel}` : ''}` : '',
        };
      });
      setPhotos((prev) => [...rows, ...prev]);
      const withGps = rows.filter((r) => r.hasGps).length;
      setStatusMsg(
        `Scanned ${rows.length} photo(s) locally: ${withGps} auto-geotagged from EXIF GPS${rows.length - withGps > 0 ? `, ${rows.length - withGps} ready for manual/GPS coordinates` : ''}.`
      );
    } finally {
      setParsing(false);
    }
  };

  const assignCurrentGps = (photoId: string) => {
    if (!navigator.geolocation) {
      setStatusMsg('Device GPS unavailable in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lon = Number(pos.coords.longitude.toFixed(6));
        setPhotos((prev) =>
          prev.map((p) =>
            p.id === photoId
              ? {
                  ...p,
                  hasGps: true,
                  lat,
                  lon,
                  manualLat: lat.toFixed(6),
                  manualLon: lon.toFixed(6),
                  warning: undefined,
                }
              : p
          )
        );
      },
      () => setStatusMsg('Could not acquire device GPS fix — type coordinates manually.'),
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const validPhotos = useMemo(
    () =>
      photos.filter((p) => {
        const lat = Number(p.manualLat);
        const lon = Number(p.manualLon);
        return (
          p.manualLat.trim() !== '' &&
          p.manualLon.trim() !== '' &&
          Number.isFinite(lat) &&
          Number.isFinite(lon) &&
          lat >= -90 &&
          lat <= 90 &&
          lon >= -180 &&
          lon <= 180
        );
      }),
    [photos]
  );

  const handleCommitAll = async () => {
    if (validPhotos.length === 0) return;
    setCommitting(true);
    try {
      const items: GeotaggedPhotoCommitItem[] = validPhotos.map((p) => {
        const lat = Number(p.manualLat);
        const lon = Number(p.manualLon);
        const info = enrichLocation(lat, lon);
        const bufTier =
          info.reserveDistKm !== null ? classifyBufferDistanceRisk(info.reserveDistKm).tier : 'Standard';
        const noteParts = [
          p.note,
          `Photo: ${p.fileName}`,
          p.altitudeM !== null ? `Alt ${p.altitudeM}m` : '',
          info.nearestGrower ? `Nearest Grower/Site: ${info.nearestGrower}` : '',
          info.reserveDistKm !== null
            ? `Reserve: ${info.nearestReserve} (${info.reserveDistKm} km · ${bufTier})`
            : '',
        ].filter(Boolean);

        return {
          name: p.title.trim() || p.fileName,
          lat,
          lon,
          altitudeM: p.altitudeM,
          capturedAt: p.capturedAt,
          cameraModel: p.cameraModel,
          districtName: info.districtName,
          nearestReserve: info.nearestReserve,
          reserveDistKm: info.reserveDistKm,
          nearestGrower: info.nearestGrower,
          fileName: p.fileName,
          notes: noteParts.join(' | '),
        };
      });

      await onCommitItems(items);
      setStatusMsg(
        `Saved ${items.length} geotagged photo ${mode === 'waypoint' ? 'waypoint(s)' : 'field operation(s)'} under category "${retainedCategory}".`
      );
      setPhotos([]);
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-3.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span>Geotagged Field Photo Auto-Plot (Local EXIF GPS Reader)</span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
            Drop smartphone or camera field photos to extract GPS coordinates &amp; timestamp 100% locally (no images leave your device), match nearest reserve/grower, and plot straight into{' '}
            {mode === 'waypoint' ? 'Waypoints' : 'Field Operations'} ({retainedCategory}).
          </p>
        </div>

        <label className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white flex items-center gap-1.5 cursor-pointer shrink-0">
          {parsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
          <span>{parsing ? 'Reading EXIF GPS...' : 'Drop / Select Field Photos'}</span>
          <input
            type="file"
            accept="image/jpeg,image/jpg,image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      {statusMsg && (
        <div className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-[11px] text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {photos.length > 0 && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[380px] overflow-y-auto pr-1">
            {photos.map((p) => {
              const latNum = Number(p.manualLat);
              const lonNum = Number(p.manualLon);
              const coordsReady =
                p.manualLat.trim() !== '' &&
                p.manualLon.trim() !== '' &&
                Number.isFinite(latNum) &&
                Number.isFinite(lonNum);
              const spatial = coordsReady ? enrichLocation(latNum, lonNum) : null;

              return (
                <div
                  key={p.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex gap-3"
                >
                  <img
                    src={p.previewUrl}
                    alt={p.fileName}
                    className="w-20 h-20 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                  <div className="flex-1 min-w-0 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between gap-1">
                      <input
                        type="text"
                        value={p.title}
                        onChange={(e) =>
                          setPhotos((prev) =>
                            prev.map((x) => (x.id === p.id ? { ...x, title: e.target.value } : x))
                          )
                        }
                        className="flex-1 px-2 py-0.5 text-xs font-semibold rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setPhotos((prev) => prev.filter((x) => x.id !== p.id))}
                        className="p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded cursor-pointer"
                        title="Remove photo"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={p.manualLat}
                        onChange={(e) =>
                          setPhotos((prev) =>
                            prev.map((x) => (x.id === p.id ? { ...x, manualLat: e.target.value } : x))
                          )
                        }
                        placeholder="Lat (e.g. -6.82)"
                        className="px-2 py-0.5 font-mono text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <input
                        type="text"
                        value={p.manualLon}
                        onChange={(e) =>
                          setPhotos((prev) =>
                            prev.map((x) => (x.id === p.id ? { ...x, manualLon: e.target.value } : x))
                          )
                        }
                        placeholder="Lon (e.g. 37.66)"
                        className="px-2 py-0.5 font-mono text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>

                    {spatial ? (
                      <div className="text-[10.5px] text-emerald-700 dark:text-emerald-400 space-y-0.5">
                        <div className="truncate font-medium">
                          {spatial.districtName}
                          {spatial.nearestGrower ? ` · Near ${spatial.nearestGrower}` : ''}
                        </div>
                        <div className="truncate text-slate-500">
                          Reserve: {spatial.nearestReserve} ({spatial.reserveDistKm} km)
                          {p.capturedAt ? ` · ${p.capturedAt}` : ''}
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-1 text-[10.5px] text-amber-700 dark:text-amber-300">
                        <span className="flex items-center gap-1 truncate">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>{p.warning || 'Enter coordinates or use GPS'}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => assignCurrentGps(p.id)}
                          className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <LocateFixed className="w-3 h-3" />
                          <span>GPS</span>
                        </button>
                      </div>
                    )}

                    {coordsReady && onLocate && (
                      <button
                        type="button"
                        onClick={() => onLocate(latNum, lonNum, p.title || p.fileName)}
                        className="text-[10.5px] font-semibold text-sky-700 dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Crosshair className="w-3 h-3" />
                        <span>Inspect on Map</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-indigo-200/70 dark:border-indigo-900/60">
            <span className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                {validPhotos.length} of {photos.length} photo(s) have valid GPS coordinates ready to plot.
              </span>
            </span>
            <button
              type="button"
              disabled={validPhotos.length === 0 || committing}
              onClick={() => void handleCommitAll()}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {committing
                  ? 'Saving...'
                  : `Plot & Save ${validPhotos.length} Photo ${mode === 'waypoint' ? 'Waypoint(s)' : 'Field Op(s)'}`}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
