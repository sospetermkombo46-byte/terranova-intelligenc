import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Fuel, Mountain, RefreshCw, TrendingUp } from 'lucide-react';
import type { ElevationProfileResult } from '../types/grmas.ts';
import { haversineDistanceKm } from '../gis/spatialMath.ts';

interface RouteStopInput {
  name: string;
  lat: number;
  lon: number;
}

interface RouteElevationProfileProps {
  token: string;
  onlineMode: boolean;
  stops: RouteStopInput[];
  baseSpeedKmh: number;
  baseFuelKmPerL: number;
  fuelPriceTzs: number;
}

interface SampledProfilePoint {
  cumKm: number;
  elevationM: number;
  slopeDeg: number;
  gradePct: number;
  stopName?: string;
}

export const RouteElevationProfile: React.FC<RouteElevationProfileProps> = ({
  token,
  onlineMode,
  stops,
  baseSpeedKmh,
  baseFuelKmPerL,
  fuelPriceTzs,
}) => {
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState<SampledProfilePoint[]>([]);
  const [source, setSource] = useState<'open-meteo-dem' | 'offline-dem-model'>('offline-dem-model');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // Build interpolated sample coordinates along the route (max 80 pts)
  const routeSamples = useMemo(() => {
    if (stops.length < 2) return [];
    const pts: Array<{ lat: number; lon: number; cumKm: number; stopName?: string }> = [];
    let cumKm = 0;
    const subStepsPerLeg = Math.max(1, Math.min(6, Math.floor(72 / Math.max(1, stops.length - 1))));
    for (let i = 0; i < stops.length; i++) {
      const cur = stops[i];
      if (i === 0) {
        pts.push({ lat: cur.lat, lon: cur.lon, cumKm: 0, stopName: cur.name });
        continue;
      }
      const prev = stops[i - 1];
      const legKm = haversineDistanceKm(prev.lat, prev.lon, cur.lat, cur.lon);
      for (let s = 1; s <= subStepsPerLeg; s++) {
        const t = s / subStepsPerLeg;
        pts.push({
          lat: prev.lat + (cur.lat - prev.lat) * t,
          lon: prev.lon + (cur.lon - prev.lon) * t,
          cumKm: cumKm + legKm * t,
          stopName: s === subStepsPerLeg ? cur.name : undefined,
        });
      }
      cumKm += legKm;
    }
    return pts.slice(0, 88);
  }, [stops]);

  const routeKey = useMemo(
    () => routeSamples.map((p) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`).join('|'),
    [routeSamples]
  );

  const fetchProfile = async () => {
    if (routeSamples.length < 2) {
      setProfile([]);
      return;
    }
    setLoading(true);
    try {
      const resp = await fetch('/api/elevation/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          points: routeSamples.map((p) => ({ lat: p.lat, lon: p.lon })),
          allowOnline: onlineMode,
        }),
      });
      if (!resp.ok) throw new Error('Elevation fetch failed');
      const data = (await resp.json()) as ElevationProfileResult;
      setSource(data.source);
      const enriched: SampledProfilePoint[] = routeSamples.map((s, idx) => {
        const elev = data.points[idx]?.elevationM ?? 1100;
        let slopeDeg = 0;
        let gradePct = 0;
        if (idx > 0) {
          const prevElev = data.points[idx - 1]?.elevationM ?? elev;
          const runM = Math.max(100, (s.cumKm - routeSamples[idx - 1].cumKm) * 1000);
          const riseM = elev - prevElev;
          gradePct = (riseM / runM) * 100;
          slopeDeg = (Math.atan(riseM / runM) * 180) / Math.PI;
        }
        return {
          cumKm: s.cumKm,
          elevationM: Math.round(elev),
          slopeDeg: Number(slopeDeg.toFixed(1)),
          gradePct: Number(gradePct.toFixed(1)),
          stopName: s.stopName,
        };
      });
      setProfile(enriched);
    } catch {
      setProfile([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProfile();
  }, [routeKey, onlineMode]);

  const metrics = useMemo(() => {
    if (profile.length < 2) return null;
    let totalAscentM = 0;
    let totalDescentM = 0;
    let steepClimbCount = 0;
    let maxGradePct = 0;
    let minElevM = Infinity;
    let maxElevM = -Infinity;
    let fuelPenaltyKmEq = 0;
    let timePenaltyHours = 0;

    for (let i = 0; i < profile.length; i++) {
      const p = profile[i];
      if (p.elevationM < minElevM) minElevM = p.elevationM;
      if (p.elevationM > maxElevM) maxElevM = p.elevationM;
      if (i > 0) {
        const deltaE = p.elevationM - profile[i - 1].elevationM;
        const segKm = Math.max(0.05, p.cumKm - profile[i - 1].cumKm);
        if (deltaE > 0) {
          totalAscentM += deltaE;
          // 4x4 climb penalty: ~0.045 extra fuel-equivalent km per meter of climb + extra penalty on steep slopes
          const steepFactor = p.slopeDeg > 12 ? 1.45 : p.slopeDeg > 6 ? 1.18 : 1.0;
          fuelPenaltyKmEq += (deltaE / 1000) * 8.5 * steepFactor;
          timePenaltyHours += (deltaE / 1000) * (p.slopeDeg > 12 ? 0.35 : 0.16);
        } else {
          totalDescentM += Math.abs(deltaE);
        }
        if (p.slopeDeg > 12) steepClimbCount++;
        if (Math.abs(p.gradePct) > maxGradePct) maxGradePct = Math.abs(p.gradePct);
        void segKm;
      }
    }

    const totalKm = profile[profile.length - 1].cumKm;
    const baseFuelL = totalKm / Math.max(1, baseFuelKmPerL);
    const adjustedFuelL = (totalKm + fuelPenaltyKmEq) / Math.max(1, baseFuelKmPerL);
    const extraFuelL = Math.max(0, adjustedFuelL - baseFuelL);
    const baseHours = totalKm / Math.max(5, baseSpeedKmh);
    const adjustedHours = baseHours + timePenaltyHours;

    return {
      totalKm,
      minElevM,
      maxElevM,
      totalAscentM: Math.round(totalAscentM),
      totalDescentM: Math.round(totalDescentM),
      steepClimbCount,
      maxGradePct: Number(maxGradePct.toFixed(1)),
      adjustedFuelL: Number(adjustedFuelL.toFixed(1)),
      extraFuelL: Number(extraFuelL.toFixed(1)),
      extraFuelTzs: Math.round(extraFuelL * fuelPriceTzs),
      adjustedHours: Number(adjustedHours.toFixed(1)),
    };
  }, [profile, baseFuelKmPerL, baseSpeedKmh, fuelPriceTzs]);

  if (stops.length < 2) return null;

  // Build SVG coordinates
  const svgW = 760;
  const svgH = 150;
  const padL = 44;
  const padR = 14;
  const padT = 14;
  const padB = 24;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const minE = metrics ? Math.max(0, metrics.minElevM - 60) : 0;
  const maxE = metrics ? Math.max(minE + 120, metrics.maxElevM + 80) : 1500;
  const totalKm = metrics ? Math.max(0.5, metrics.totalKm) : 1;

  const toX = (km: number) => padL + (km / totalKm) * plotW;
  const toY = (elev: number) => padT + plotH - ((elev - minE) / (maxE - minE)) * plotH;

  const linePath = profile
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.cumKm).toFixed(1)} ${toY(p.elevationM).toFixed(1)}`)
    .join(' ');
  const areaPath =
    profile.length > 1
      ? `${linePath} L ${toX(profile[profile.length - 1].cumKm).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${toX(profile[0].cumKm).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  const hovered = hoverIdx !== null ? profile[hoverIdx] : null;

  return (
    <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Mountain className="w-4 h-4 text-emerald-400" />
          <div>
            <h4 className="text-xs font-semibold text-white">
              Route Elevation Profile &amp; Steep-Slope 4x4 Fuel Adjuster
            </h4>
            <p className="text-[11px] text-slate-400">
              {source === 'open-meteo-dem'
                ? 'Copernicus DEM elevation profile (cached locally)'
                : 'Offline Tanzania topographic DEM profile'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={fetchProfile}
          disabled={loading}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Recalculate Profile
        </button>
      </div>

      {metrics && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
            <div className="text-[10px] uppercase text-slate-400">Elevation Range</div>
            <div className="text-xs font-bold text-white mt-0.5">
              {metrics.minElevM}m → {metrics.maxElevM}m
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
            <div className="flex items-center gap-1 text-[10px] uppercase text-slate-400">
              <TrendingUp className="w-3 h-3 text-emerald-400" /> Climb / Descent
            </div>
            <div className="text-xs font-bold text-emerald-300 mt-0.5">
              +{metrics.totalAscentM}m / -{metrics.totalDescentM}m
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
            <div className="flex items-center gap-1 text-[10px] uppercase text-slate-400">
              <AlertTriangle className="w-3 h-3 text-amber-400" /> Steep Climbs (&gt;12°)
            </div>
            <div
              className={`text-xs font-bold mt-0.5 ${
                metrics.steepClimbCount > 0 ? 'text-amber-300' : 'text-emerald-300'
              }`}
            >
              {metrics.steepClimbCount} seg · Max {metrics.maxGradePct}%
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
            <div className="flex items-center gap-1 text-[10px] uppercase text-slate-400">
              <Fuel className="w-3 h-3 text-sky-400" /> 4x4 Slope-Adj Fuel
            </div>
            <div className="text-xs font-bold text-sky-300 mt-0.5">
              {metrics.adjustedFuelL} L (+{metrics.extraFuelL} L)
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
            <div className="text-[10px] uppercase text-slate-400">Slope-Adj Time / Extra Cost</div>
            <div className="text-xs font-bold text-amber-200 mt-0.5">
              {metrics.adjustedHours} hrs (+{metrics.extraFuelTzs.toLocaleString()} TZS)
            </div>
          </div>
        </div>
      )}

      {profile.length > 1 && (
        <div className="relative bg-slate-950 rounded-lg border border-slate-800 p-2 overflow-x-auto">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="w-full h-36 select-none"
            onMouseLeave={() => setHoverIdx(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * svgW;
              const km = Math.max(0, Math.min(totalKm, ((relX - padL) / plotW) * totalKm));
              let best = 0;
              let bestDiff = Infinity;
              profile.forEach((p, idx) => {
                const diff = Math.abs(p.cumKm - km);
                if (diff < bestDiff) {
                  bestDiff = diff;
                  best = idx;
                }
              });
              setHoverIdx(best);
            }}
          >
            <defs>
              <linearGradient id="elevFillGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10b981" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#10b981" stopOpacity="0.03" />
              </linearGradient>
            </defs>

            {/* Horizontal elevation guide ticks */}
            {[0, 0.5, 1].map((frac, idx) => {
              const elevVal = Math.round(minE + frac * (maxE - minE));
              const y = toY(elevVal);
              return (
                <g key={idx}>
                  <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#1e293b" strokeDasharray="3 3" />
                  <text x={padL - 5} y={y + 3} textAnchor="end" fill="#64748b" fontSize="9">
                    {elevVal}m
                  </text>
                </g>
              );
            })}

            <path d={areaPath} fill="url(#elevFillGrad)" />
            <path d={linePath} fill="none" stroke="#34d399" strokeWidth="2" />

            {/* Highlight steep climb segments (>12°) in amber/red */}
            {profile.map((p, idx) => {
              if (idx === 0 || p.slopeDeg <= 12) return null;
              const prev = profile[idx - 1];
              return (
                <line
                  key={`steep-${idx}`}
                  x1={toX(prev.cumKm)}
                  y1={toY(prev.elevationM)}
                  x2={toX(p.cumKm)}
                  y2={toY(p.elevationM)}
                  stroke="#f59e0b"
                  strokeWidth="3"
                />
              );
            })}

            {/* Route stop markers */}
            {profile
              .filter((p) => p.stopName)
              .map((p, idx) => (
                <g key={`stop-${idx}`}>
                  <circle cx={toX(p.cumKm)} cy={toY(p.elevationM)} r="3.2" fill="#38bdf8" stroke="#0f172a" strokeWidth="1" />
                </g>
              ))}

            {/* Hover cursor */}
            {hovered && (
              <g>
                <line
                  x1={toX(hovered.cumKm)}
                  y1={padT}
                  x2={toX(hovered.cumKm)}
                  y2={padT + plotH}
                  stroke="#94a3b8"
                  strokeDasharray="2 2"
                />
                <circle cx={toX(hovered.cumKm)} cy={toY(hovered.elevationM)} r="4.5" fill="#fbbf24" />
              </g>
            )}

            {/* Distance X axis labels */}
            {[0, 0.25, 0.5, 0.75, 1].map((frac, i) => (
              <text
                key={i}
                x={padL + frac * plotW}
                y={svgH - 6}
                textAnchor="middle"
                fill="#64748b"
                fontSize="9"
              >
                {(totalKm * frac).toFixed(1)} km
              </text>
            ))}
          </svg>

          {hovered && (
            <div className="mt-1 px-2.5 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 flex flex-wrap gap-3">
              <span>Distance: <strong>{hovered.cumKm.toFixed(1)} km</strong></span>
              <span>Elevation: <strong className="text-emerald-300">{hovered.elevationM} m</strong></span>
              <span>
                Slope:{' '}
                <strong className={hovered.slopeDeg > 12 ? 'text-amber-300' : 'text-sky-300'}>
                  {hovered.gradePct}% ({hovered.slopeDeg}°)
                </strong>
              </span>
              {hovered.stopName && <span>Stop: <strong className="text-white">{hovered.stopName}</strong></span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
