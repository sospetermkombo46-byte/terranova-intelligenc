import React from 'react';
import type { ComputedDistrictRisk, RiskWeights } from '../types/grmas.ts';
import type { RegionalSummaryRow } from '../gis/riskEngine.ts';
import { getRiskColor, INDICATOR_META } from '../gis/riskEngine.ts';

interface RadarChartProps {
  district: ComputedDistrictRisk;
  nationalAverages: Record<keyof RiskWeights, number>;
}

export const RiskRadarChart: React.FC<RadarChartProps> = ({ district, nationalAverages }) => {
  const keys: Array<keyof RiskWeights> = [
    'floodRisk',
    'droughtRisk',
    'forestDegradation',
    'agriculturalVulnerability',
    'waterStress',
    'protectedAreaPressure',
  ];

  const cx = 160;
  const cy = 140;
  const radius = 92;
  const rings = [25, 50, 75, 100];

  const pointAt = (idx: number, val: number) => {
    const angle = (Math.PI * 2 * idx) / keys.length - Math.PI / 2;
    const r = (Math.max(0, Math.min(100, val)) / 100) * radius;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)] as const;
  };

  const districtPoints = keys
    .map((k, i) => pointAt(i, district.indicators[k]).join(','))
    .join(' ');
  const avgPoints = keys
    .map((k, i) => pointAt(i, nationalAverages[k]).join(','))
    .join(' ');

  return (
    <div className="w-full">
      <svg viewBox="0 0 320 280" className="w-full max-w-[340px] mx-auto overflow-visible">
        {rings.map((ring) => {
          const pts = keys.map((_, i) => pointAt(i, ring).join(',')).join(' ');
          return (
            <polygon
              key={ring}
              points={pts}
              fill="none"
              className="stroke-slate-200 dark:stroke-slate-700"
              strokeWidth={1}
            />
          );
        })}

        {keys.map((k, i) => {
          const [x2, y2] = pointAt(i, 100);
          const [lx, ly] = pointAt(i, 120);
          return (
            <g key={k}>
              <line
                x1={cx}
                y1={cy}
                x2={x2}
                y2={y2}
                className="stroke-slate-200 dark:stroke-slate-700"
                strokeWidth={1}
              />
              <text
                x={lx}
                y={ly}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-slate-600 dark:fill-slate-400 text-[9px] font-mono"
              >
                {INDICATOR_META[k].shortLabel}
              </text>
            </g>
          );
        })}

        <polygon
          points={avgPoints}
          fill="rgba(100, 116, 139, 0.14)"
          stroke="#64748b"
          strokeDasharray="3 3"
          strokeWidth={1.5}
        />

        <polygon
          points={districtPoints}
          fill="rgba(2, 132, 199, 0.2)"
          stroke="#0284c7"
          strokeWidth={2}
        />

        {keys.map((k, i) => {
          const [px, py] = pointAt(i, district.indicators[k]);
          return <circle key={k} cx={px} cy={py} r={3} fill="#0284c7" />;
        })}
      </svg>

      <div className="flex items-center justify-center gap-5 text-xs text-slate-600 dark:text-slate-400 mt-1">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-0.5 bg-sky-600" />
          <span>{district.district}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-0.5 border-t border-dashed border-slate-500" />
          <span>National Mean</span>
        </span>
      </div>
    </div>
  );
};

interface RegionalBarChartProps {
  regions: RegionalSummaryRow[];
  onSelectRegion?: (region: string) => void;
}

export const RegionalRiskChart: React.FC<RegionalBarChartProps> = ({
  regions,
  onSelectRegion,
}) => {
  const top = regions.slice(0, 12);
  return (
    <div className="space-y-2.5">
      {top.map((r) => {
        const color = getRiskColor(r.riskLevel);
        return (
          <button
            key={r.region}
            type="button"
            onClick={() => onSelectRegion?.(r.region)}
            className="w-full text-left group py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-medium text-slate-800 dark:text-slate-200 group-hover:text-emerald-700 dark:group-hover:text-emerald-400">
                {r.region}
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                {r.meanScore.toFixed(1)} · {r.riskLevel} · {r.areaKm2.toLocaleString()} km²
              </span>
            </div>
            <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-xs overflow-hidden">
              <div
                className="h-full transition-all duration-200"
                style={{ width: `${Math.min(100, r.meanScore)}%`, backgroundColor: color }}
              />
            </div>
          </button>
        );
      })}
    </div>
  );
};

interface IndicatorMatrixProps {
  districts: ComputedDistrictRisk[];
}

export const EnvironmentalHeatmapMatrix: React.FC<IndicatorMatrixProps> = ({ districts }) => {
  const cols: Array<keyof RiskWeights> = [
    'floodRisk',
    'droughtRisk',
    'forestDegradation',
    'agriculturalVulnerability',
    'waterStress',
    'protectedAreaPressure',
  ];

  const cellColor = (val: number) => {
    if (val >= 75) return 'bg-rose-600 text-white';
    if (val >= 60) return 'bg-orange-500 text-white';
    if (val >= 40) return 'bg-amber-400 text-slate-950';
    return 'bg-emerald-600/85 text-white';
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
            <th className="text-left py-2 pr-3 font-medium">District (Region)</th>
            {cols.map((c) => (
              <th key={c} className="text-center py-2 px-1.5 font-medium whitespace-nowrap">
                {INDICATOR_META[c].shortLabel}
              </th>
            ))}
            <th className="text-right py-2 pl-2 font-medium whitespace-nowrap">Composite</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {districts.map((d) => (
            <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <td className="py-1.5 pr-3 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                {d.district} <span className="text-slate-400 font-normal">({d.region})</span>
              </td>
              {cols.map((c) => {
                const v = d.indicators[c];
                return (
                  <td key={c} className="p-0.5 text-center">
                    <div
                      className={`py-1 px-1.5 rounded-xs font-mono tabular-nums text-[11px] font-medium ${cellColor(v)}`}
                    >
                      {v.toFixed(0)}
                    </div>
                  </td>
                );
              })}
              <td className="py-1.5 pl-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                {d.compositeScore.toFixed(1)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
