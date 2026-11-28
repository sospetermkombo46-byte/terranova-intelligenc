import React, { useMemo, useState } from 'react';
import {
  CloudDownload,
  Compass,
  MapPin,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trees,
  Droplets,
  AlertTriangle,
} from 'lucide-react';
import type {
  ComputedDistrictRisk,
  DatasetRecord,
  ModuleId,
  ProtectedAreaFeature,
  RiskThresholds,
  RiskWeights,
  RiverBasinFeature,
} from '../types/grmas.ts';
import type { NationalSummary, RegionalSummaryRow } from '../gis/riskEngine.ts';
import {
  DEFAULT_RISK_THRESHOLDS,
  DEFAULT_RISK_WEIGHTS,
  getRiskColor,
  INDICATOR_META,
  normalizeWeights,
} from '../gis/riskEngine.ts';
import {
  EnvironmentalHeatmapMatrix,
  RegionalRiskChart,
  RiskRadarChart,
} from './ScientificCharts.tsx';

interface NationalIntelligenceViewProps {
  summary: NationalSummary;
  districts: ComputedDistrictRisk[];
  regions: RegionalSummaryRow[];
  activeDataset?: DatasetRecord | null;
  onClearActiveDataset?: () => void;
  onlineMode: boolean;
  syncingClimate: boolean;
  climateMessage: string | null;
  onSyncClimate: () => void;
  onNavigateModule: (module: ModuleId) => void;
  onLocateDistrict: (lat: number, lon: number, label: string) => void;
}

export const NationalIntelligenceView: React.FC<NationalIntelligenceViewProps> = ({
  summary,
  districts,
  regions,
  activeDataset,
  onClearActiveDataset,
  onlineMode,
  syncingClimate,
  climateMessage,
  onSyncClimate,
  onNavigateModule,
  onLocateDistrict,
}) => {
  const [selectedId, setSelectedId] = useState<string>(districts[0]?.id ?? '');
  const selectedDistrict =
    districts.find((d) => d.id === selectedId) ?? districts[0];

  const nationalAverages = useMemo(() => {
    const n = districts.length || 1;
    const avg = (k: keyof RiskWeights) =>
      districts.reduce((acc, d) => acc + d.indicators[k], 0) / n;
    return {
      floodRisk: avg('floodRisk'),
      droughtRisk: avg('droughtRisk'),
      forestDegradation: avg('forestDegradation'),
      agriculturalVulnerability: avg('agriculturalVulnerability'),
      waterStress: avg('waterStress'),
      protectedAreaPressure: avg('protectedAreaPressure'),
    };
  }, [districts]);

  const sortedTopRisk = useMemo(
    () => [...districts].sort((a, b) => b.compositeScore - a.compositeScore).slice(0, 8),
    [districts]
  );

  const activeSitesSorted = useMemo(() => {
    if (!activeDataset) return [];
    return activeDataset.features
      .filter((f) => f.geometry.type === 'Point')
      .map((f, idx) => {
        const [lon, lat] = f.geometry.type === 'Point' ? f.geometry.coordinates : [0, 0];
        const p = f.properties;
        const name = String(
          p.grower_name ?? p.farmer_name ?? p.site_name ?? p.station_name ?? p.name ?? p.id ?? `Site ${idx + 1}`
        );
        return {
          name,
          lat,
          lon,
          district: String(p._grmasDistrict ?? 'Tanzania'),
          region: String(p._grmasRegion ?? ''),
          nearest: String(p._grmasNearestProtected ?? 'N/A'),
          distKm: p._grmasProtectedDistKm != null ? Number(p._grmasProtectedDistKm) : null,
          band: String(p._grmasBufferBand ?? '>10 km · Low Risk'),
          score: Number(p._grmasRiskScore ?? 0),
          level: String(p._grmasRiskLevel ?? 'Low'),
        };
      })
      .sort((a, b) => b.score - a.score);
  }, [activeDataset]);

  return (
    <div className="space-y-6">
      {/* TerraNova Intelligence™ Compact Executive Hero Banner */}
      <section className="relative overflow-hidden rounded-xl border border-emerald-800/35 dark:border-emerald-700/40 bg-gradient-to-r from-[#072620]/94 via-[#0B352D]/92 to-[#0B2545]/94 text-white px-5 py-4 lg:px-6 lg:py-5 shadow-md backdrop-blur-md">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="max-w-2xl space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-emerald-300">
              <Compass className="w-3.5 h-3.5 shrink-0 text-sky-300" />
              <span>Environmental GIS &amp; Risk Intelligence</span>
              <span className="text-white/30">·</span>
              <span className="text-sky-200">Founded by Sospeter Mkombo</span>
            </div>

            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              TerraNova Intelligence™
            </h1>

            <p className="text-xs sm:text-sm text-slate-200/95 leading-snug">
              Transforming geographic data into environmental intelligence, predictive risk insights, and strategic decisions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onSyncClimate}
              disabled={syncingClimate}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-white/25 bg-white/10 hover:bg-white/20 text-white backdrop-blur-sm flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 transition-colors"
            >
              <CloudDownload className="w-3.5 h-3.5 text-sky-300" />
              <span>
                {syncingClimate
                  ? 'Syncing Climate...'
                  : onlineMode
                    ? 'Sync Live Climate'
                    : 'Check Cached Climate'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('ai-studio')}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 text-white whitespace-nowrap cursor-pointer transition-colors"
            >
              AI Insights &amp; PPT Writer
            </button>
            <button
              type="button"
              onClick={() => onNavigateModule('gis-maps')}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white whitespace-nowrap cursor-pointer transition-colors"
            >
              Open GIS Map
            </button>
          </div>
        </div>
      </section>

      {climateMessage && (
        <div className="px-4 py-2.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-xs text-sky-900 dark:text-sky-200">
          {climateMessage}
        </div>
      )}

      {activeDataset && activeSitesSorted.length > 0 && (
        <section className="p-5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                Active Fed CSV Spatial Layer · {activeDataset.name}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                {activeSitesSorted.length} coordinates auto-detected across Tanzania · Ordered from High Risk to Low Risk using current combined thresholds.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onNavigateModule('gis-maps')}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-800 text-white cursor-pointer"
              >
                Inspect Layer on Tanzania Map
              </button>
              {onClearActiveDataset && (
                <button
                  type="button"
                  onClick={onClearActiveDataset}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer"
                >
                  National Baseline
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="text-left py-2 px-3 font-medium">Rank</th>
                  <th className="text-left py-2 px-3 font-medium">Site / Grower</th>
                  <th className="text-left py-2 px-3 font-medium">Lat / Lon</th>
                  <th className="text-left py-2 px-3 font-medium">District (Region)</th>
                  <th className="text-left py-2 px-3 font-medium">Nearest Protected Reserve</th>
                  <th className="text-left py-2 px-3 font-medium">Buffer Band</th>
                  <th className="text-right py-2 px-3 font-medium">Risk Score</th>
                  <th className="text-left py-2 px-3 font-medium">Category</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeSitesSorted.slice(0, 12).map((s, idx) => (
                  <tr key={`${s.name}-${idx}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3 font-mono text-slate-500">#{idx + 1}</td>
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">{s.name}</td>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {s.lat.toFixed(4)}, {s.lon.toFixed(4)}
                    </td>
                    <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                      {s.district}{s.region ? ` (${s.region})` : ''}
                    </td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                      {s.nearest} {s.distKm != null ? `(${s.distKm} km)` : ''}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px]">{s.band}</td>
                    <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">{s.score.toFixed(1)}</td>
                    <td
                      className="py-2 px-3 font-semibold"
                      style={{ color: getRiskColor(s.level as ComputedDistrictRisk['riskLevel']) }}
                    >
                      {s.level}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Computed National KPIs */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Monitored Spatial Extent</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
            {summary.totalAreaKm2.toLocaleString()} <span className="text-xs font-normal text-slate-400">km²</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary.totalDistricts} districts · {summary.totalWaypoints} verified waypoints
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">National Mean Risk Index</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
            {summary.meanCompositeRisk.toFixed(1)} <span className="text-xs font-normal text-slate-400">/ 100</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Mean uncertainty ±{summary.meanUncertaintyPct}% across layers
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Critical & High Risk Districts</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
            {summary.criticalCount + summary.highCount} <span className="text-xs font-normal text-slate-400">districts</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary.criticalCount} Critical · {summary.highCount} High · {summary.moderateCount} Moderate
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Mean Canopy & Vegetation</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {summary.meanForestCoverPct.toFixed(1)}% <span className="text-xs font-normal text-slate-400">forest</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Mean NDVI {summary.meanNdvi.toFixed(2)} · {summary.totalProjects} active projects
          </div>
        </div>
      </section>

      {/* Regional Chart & District Radar */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Regional Composite Risk Ranking
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Computed dynamically from active indicator weights across Tanzania regions
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateModule('risk-assessment')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              Adjust Weights
            </button>
          </div>
          <RegionalRiskChart
            regions={regions}
            onSelectRegion={(reg) => {
              const match = districts.find((d) => d.region === reg);
              if (match) setSelectedId(match.id);
            }}
          />
        </div>

        <div className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  District Multi-Hazard Profile
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Compare district profile against national baseline mean
                </p>
              </div>
              <select
                value={selectedDistrict?.id}
                onChange={(e) => setSelectedId(e.target.value)}
                className="px-2.5 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white max-w-[170px]"
              >
                {districts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.district}
                  </option>
                ))}
              </select>
            </div>
            {selectedDistrict && (
              <RiskRadarChart district={selectedDistrict} nationalAverages={nationalAverages} />
            )}
          </div>

          {selectedDistrict && (
            <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-400">
                Primary Driver: <strong className="text-slate-900 dark:text-white">{INDICATOR_META[selectedDistrict.dominantDriver].label}</strong>
              </span>
              <button
                type="button"
                onClick={() =>
                  onLocateDistrict(
                    selectedDistrict.centroid[0],
                    selectedDistrict.centroid[1],
                    selectedDistrict.district
                  )
                }
                className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Locate on Map</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Priority Districts Table */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Highest Priority Risk Districts
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Showing top 8 districts by composite index
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="text-left py-2 pr-4 font-medium">District</th>
                <th className="text-left py-2 pr-4 font-medium">Region</th>
                <th className="text-left py-2 pr-4 font-medium">Ecological Zone</th>
                <th className="text-right py-2 px-3 font-medium">Area (km²)</th>
                <th className="text-left py-2 px-3 font-medium">Dominant Driver</th>
                <th className="text-right py-2 px-3 font-medium">Score</th>
                <th className="text-left py-2 px-3 font-medium">Classification</th>
                <th className="text-right py-2 pl-3 font-medium">Map</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {sortedTopRisk.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                    {d.district}
                  </td>
                  <td className="py-2.5 pr-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {d.region}
                  </td>
                  <td className="py-2.5 pr-4 text-slate-500 dark:text-slate-400">{d.zone}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {d.areaKm2.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {INDICATOR_META[d.dominantDriver].shortLabel}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    {d.compositeScore.toFixed(1)}
                  </td>
                  <td className="py-2.5 px-3 font-medium whitespace-nowrap" style={{ color: getRiskColor(d.riskLevel) }}>
                    {d.riskLevel}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      type="button"
                      onClick={() => onLocateDistrict(d.centroid[0], d.centroid[1], d.district)}
                      className="text-emerald-700 dark:text-emerald-400 hover:underline font-medium cursor-pointer"
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

interface EnvironmentalMonitoringViewProps {
  districts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins: RiverBasinFeature[];
  activeDataset?: DatasetRecord | null;
  onlineMode: boolean;
  syncingClimate: boolean;
  onSyncClimate: () => void;
}

export const EnvironmentalMonitoringView: React.FC<EnvironmentalMonitoringViewProps> = ({
  districts,
  protectedAreas,
  riverBasins,
  activeDataset,
  onlineMode,
  syncingClimate,
  onSyncClimate,
}) => {
  const meanRain = Math.round(
    districts.reduce((a, d) => a + d.indicators.meanAnnualRainMm, 0) / (districts.length || 1)
  );
  const meanTemp = (
    districts.reduce((a, d) => a + d.indicators.meanTempC, 0) / (districts.length || 1)
  ).toFixed(1);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            Environmental Intelligence & Monitoring
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Land cover, forest canopy, hydrology, protected areas, and climate telemetry with documented sources and uncertainty.
          </p>
        </div>
        <button
          type="button"
          onClick={onSyncClimate}
          disabled={syncingClimate}
          className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
        >
          <CloudDownload className="w-3.5 h-3.5" />
          <span>
            {syncingClimate
              ? 'Fetching Open-Meteo Telemetry...'
              : onlineMode
                ? 'Sync Live Open-Meteo Telemetry'
                : 'View Cached Telemetry'}
          </span>
        </button>
      </div>

      {activeDataset && (
        <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 text-xs flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold text-emerald-900 dark:text-emerald-300">
              Monitoring Fed Dataset: {activeDataset.name}
            </span>
            <span className="text-slate-600 dark:text-slate-400 ml-2">
              {activeDataset.featureCount} sites evaluated against {protectedAreas.length} protected reserves (0–5 km High · &gt;5–10 km Medium · &gt;10 km Low).
            </span>
          </div>
          <span className="font-mono text-slate-700 dark:text-slate-300">
            0–5km High: {activeDataset.features.filter((f) => String(f.properties._grmasBufferBand || '').includes('High Risk')).length} · &gt;5–10km Med:{' '}
            {activeDataset.features.filter((f) => String(f.properties._grmasBufferBand || '').includes('Medium Risk')).length} · &gt;10km Low:{' '}
            {activeDataset.features.filter((f) => String(f.properties._grmasBufferBand || '').includes('Low Risk')).length}
          </span>
        </div>
      )}

      {/* Domain Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-400">
            <Trees className="w-4 h-4" />
            <span>Vegetation & Forest Condition</span>
          </div>
          <div className="mt-3 text-xl font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
            {(
              districts.reduce((a, d) => a + d.indicators.forestCoverPct, 0) / (districts.length || 1)
            ).toFixed(1)}
            % Mean Canopy
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Sources: Tanzania Forest Services (TFS) & Hansen GFC baseline (2025). Uncertainty: ±5.0–7.1%.
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2 text-xs font-semibold text-sky-700 dark:text-sky-400">
            <Droplets className="w-4 h-4" />
            <span>Water Resources & Climate</span>
          </div>
          <div className="mt-3 text-xl font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
            {meanRain} mm/yr · {meanTemp}°C
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {riverBasins.length} monitored major basins. Sources: CHIRPS v2.0, Ministry of Water, & Open-Meteo HTTPS API.
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
            <AlertTriangle className="w-4 h-4" />
            <span>Protected Ecosystems</span>
          </div>
          <div className="mt-3 text-xl font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
            {protectedAreas.length} Protected Features
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            National Parks, Forest Reserves, Game Reserves, Conservation Areas, Ramsar Wetlands &amp; Marine Parks (WDPA / TFS / TANAPA / TAWA).
          </p>
        </div>
      </div>

      {/* Environmental Matrix */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            District Environmental Indicator Matrix (0–100 Severity Scale)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Color-calibrated risk matrix across all {districts.length} monitored Tanzania districts &amp; regions
          </p>
        </div>
        <EnvironmentalHeatmapMatrix districts={districts} />
      </div>

      {/* River Basins & Protected Areas Attribution Table */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
            Monitored River Basins
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {riverBasins.map((rb) => (
              <div key={rb.properties.id} className="py-2.5 flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-slate-900 dark:text-white">{rb.properties.name}</div>
                  <div className="text-slate-500 dark:text-slate-400">{rb.properties.basinAuthority}</div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-slate-900 dark:text-white">{rb.properties.lengthKm} km</div>
                  <div className="text-amber-600 dark:text-amber-400">
                    Flow Risk {rb.properties.seasonalFlowRisk}/100
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
            Protected Features of Interest ({protectedAreas.length} · Parks, Forest &amp; Game Reserves)
          </h2>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {protectedAreas.map((pa) => (
              <div key={pa.properties.id} className="py-2.5 flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-slate-900 dark:text-white">{pa.properties.name}</div>
                  <div className="text-slate-500 dark:text-slate-400">
                    {pa.properties.featureCategory} · {pa.properties.designation}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                  <div>IUCN Cat {pa.properties.iucnCategory}</div>
                  <div className="text-slate-400">Est. {pa.properties.establishedYear}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

interface RiskAssessmentViewProps {
  weights: RiskWeights;
  thresholds: RiskThresholds;
  districts: ComputedDistrictRisk[];
  activeDataset?: DatasetRecord | null;
  onSaveConfig: (w: RiskWeights, t: RiskThresholds) => Promise<void>;
  onLocateDistrict: (lat: number, lon: number, label: string) => void;
}

export const RiskAssessmentView: React.FC<RiskAssessmentViewProps> = ({
  weights,
  thresholds,
  districts,
  activeDataset,
  onSaveConfig,
  onLocateDistrict,
}) => {
  const [localWeights, setLocalWeights] = useState<RiskWeights>(weights);
  const [localThresholds, setLocalThresholds] = useState<RiskThresholds>(thresholds);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const weightTotal =
    localWeights.floodRisk +
    localWeights.droughtRisk +
    localWeights.forestDegradation +
    localWeights.agriculturalVulnerability +
    localWeights.waterStress +
    localWeights.protectedAreaPressure;

  const normalized = normalizeWeights(localWeights);

  const handleSave = async () => {
    setSaving(true);
    setSavedNotice(null);
    await onSaveConfig(localWeights, localThresholds);
    setSaving(false);
    setSavedNotice('Risk weights & thresholds saved and synchronized across maps, charts, and reports.');
  };

  const handleReset = async () => {
    setLocalWeights(DEFAULT_RISK_WEIGHTS);
    setLocalThresholds(DEFAULT_RISK_THRESHOLDS);
    await onSaveConfig(DEFAULT_RISK_WEIGHTS, DEFAULT_RISK_THRESHOLDS);
    setSavedNotice('Restored G-RMAS standard baseline weights.');
  };

  const filtered = useMemo(
    () =>
      [...districts]
        .filter(
          (d) =>
            d.district.toLowerCase().includes(search.toLowerCase()) ||
            d.region.toLowerCase().includes(search.toLowerCase())
        )
        .sort((a, b) => b.compositeScore - a.compositeScore),
    [districts, search]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            Multi-Criteria Risk Assessment Engine
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Configure indicator weights and classification thresholds. All maps, tables, and exports recalculate deterministically.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleReset}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Baseline</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Applying...' : 'Apply & Persist Model'}</span>
          </button>
        </div>
      </div>

      {savedNotice && (
        <div className="px-4 py-2.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-900 dark:text-emerald-200">
          {savedNotice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Weight Sliders */}
        <div className="lg:col-span-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <SlidersHorizontal className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span>Indicator Weight Configuration</span>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              Raw Sum: {weightTotal} (auto-normalized to 100%)
            </span>
          </div>

          {(Object.keys(INDICATOR_META) as Array<keyof RiskWeights>).map((key) => (
            <div key={key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {INDICATOR_META[key].label}
                </span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                  Raw {localWeights[key]} · Effective {normalized[key].toFixed(1)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={50}
                step={1}
                value={localWeights[key]}
                onChange={(e) =>
                  setLocalWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                }
                className="w-full accent-emerald-700"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {INDICATOR_META[key].methodology} ({INDICATOR_META[key].source})
              </p>
            </div>
          ))}
        </div>

        {/* Thresholds & Reproducibility Documentation */}
        <div className="lg:col-span-6 space-y-5">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Risk Classification Thresholds
            </h2>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-slate-500 dark:text-slate-400 mb-1">
                  Moderate Min
                </label>
                <input
                  type="number"
                  min={10}
                  max={85}
                  value={localThresholds.moderateMin}
                  onChange={(e) =>
                    setLocalThresholds((p) => ({ ...p, moderateMin: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 dark:text-slate-400 mb-1">High Min</label>
                <input
                  type="number"
                  min={20}
                  max={90}
                  value={localThresholds.highMin}
                  onChange={(e) =>
                    setLocalThresholds((p) => ({ ...p, highMin: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 dark:text-slate-400 mb-1">
                  Critical Min
                </label>
                <input
                  type="number"
                  min={30}
                  max={95}
                  value={localThresholds.criticalMin}
                  onChange={(e) =>
                    setLocalThresholds((p) => ({ ...p, criticalMin: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            </div>
          </div>

          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2 text-xs text-slate-600 dark:text-slate-400">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Methodology & Reproducibility Specification
            </h2>
            <p>
              Each district composite score is computed deterministically as a normalized weighted linear combination across 6 standardized 0–100 environmental indices.
            </p>
            <p className="font-mono text-[11px] bg-slate-50 dark:bg-slate-950 p-2.5 rounded border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-300">
              R_composite = Σ (Indicator_i × (Weight_i / Σ Weights))
            </p>
            <p>
              When live Open-Meteo telemetry is synced, short-term rainfall (&gt;8 mm) or dry-soil heat anomalies apply a bounded ±6 point transparency adjustment recorded alongside baseline uncertainty.
            </p>
          </div>
        </div>
      </div>

      {activeDataset && activeDataset.features.length > 0 && (
        <div className="p-5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Fed Layer Risk Ranking (High Risk → Low Risk): {activeDataset.name}
            </h2>
            <span className="text-xs font-mono text-slate-500">
              Thresholds: Mod ≥{thresholds.moderateMin} · High ≥{thresholds.highMin} · Crit ≥{thresholds.criticalMin}
            </span>
          </div>
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="text-left py-2 pr-3 font-medium">Rank</th>
                  <th className="text-left py-2 pr-3 font-medium">Site / Grower</th>
                  <th className="text-left py-2 px-2 font-medium">District</th>
                  <th className="text-left py-2 px-2 font-medium">Buffer Band</th>
                  <th className="text-right py-2 px-2 font-medium">Score</th>
                  <th className="text-left py-2 pl-2 font-medium">Classification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {[...activeDataset.features]
                  .sort((a, b) => Number(b.properties._grmasRiskScore ?? 0) - Number(a.properties._grmasRiskScore ?? 0))
                  .slice(0, 30)
                  .map((f, idx) => {
                    const p = f.properties;
                    const name = String(p.grower_name ?? p.farmer_name ?? p.site_name ?? p.station_name ?? p.name ?? p.id ?? `Site ${idx + 1}`);
                    const lvl = String(p._grmasRiskLevel ?? 'Low') as ComputedDistrictRisk['riskLevel'];
                    return (
                      <tr key={idx}>
                        <td className="py-1.5 pr-3 font-mono text-slate-500">#{idx + 1}</td>
                        <td className="py-1.5 pr-3 font-medium text-slate-900 dark:text-white">{name}</td>
                        <td className="py-1.5 px-2 text-slate-600 dark:text-slate-300">{String(p._grmasDistrict ?? '')}</td>
                        <td className="py-1.5 px-2 font-mono text-[11px]">{String(p._grmasBufferBand ?? '')}</td>
                        <td className="py-1.5 px-2 text-right font-mono font-semibold tabular-nums">{Number(p._grmasRiskScore ?? 0).toFixed(1)}</td>
                        <td className="py-1.5 pl-2 font-semibold" style={{ color: getRiskColor(lvl) }}>{lvl}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Full District Risk Table */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            All Monitored Districts ({filtered.length})
          </h2>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by district or region..."
            className="w-full sm:w-64 px-3 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="text-left py-2 pr-3 font-medium">District</th>
                <th className="text-left py-2 pr-3 font-medium">Region</th>
                <th className="text-right py-2 px-2 font-medium">Flood</th>
                <th className="text-right py-2 px-2 font-medium">Drought</th>
                <th className="text-right py-2 px-2 font-medium">Forest</th>
                <th className="text-right py-2 px-2 font-medium">Agri</th>
                <th className="text-right py-2 px-2 font-medium">Water</th>
                <th className="text-right py-2 px-2 font-medium">Quality</th>
                <th className="text-right py-2 px-2 font-medium">Composite</th>
                <th className="text-left py-2 px-3 font-medium">Level</th>
                <th className="text-right py-2 pl-2 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2 pr-3 font-medium text-slate-900 dark:text-white whitespace-nowrap">{d.district}</td>
                  <td className="py-2 pr-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">{d.region}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">{d.indicators.floodRisk.toFixed(0)}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">{d.indicators.droughtRisk.toFixed(0)}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">{d.indicators.forestDegradation.toFixed(0)}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">{d.indicators.agriculturalVulnerability.toFixed(0)}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums">{d.indicators.waterStress.toFixed(0)}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-500">{d.dataQualityScore}%</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    {d.compositeScore.toFixed(1)}
                  </td>
                  <td className="py-2 px-3 font-medium whitespace-nowrap" style={{ color: getRiskColor(d.riskLevel) }}>
                    {d.riskLevel}
                  </td>
                  <td className="py-2 pl-2 text-right">
                    <button
                      type="button"
                      onClick={() => onLocateDistrict(d.centroid[0], d.centroid[1], d.district)}
                      className="text-emerald-700 dark:text-emerald-400 hover:underline font-medium cursor-pointer"
                    >
                      Map
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
