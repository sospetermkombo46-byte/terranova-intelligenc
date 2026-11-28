import React, { useState } from 'react';
import { Box, Mountain, Scissors, ShieldCheck } from 'lucide-react';
import type {
  ClimateObservation,
  DatasetRecord,
  DistrictFeature,
  ProtectedAreaFeature,
  RiskThresholds,
  RiskWeights,
  RiverBasinFeature,
  Waypoint,
} from '../types/grmas.ts';
import { GeoprocessingToolbox } from './GeoprocessingToolbox.tsx';
import { Terrain3DExplorer } from './Terrain3DExplorer.tsx';
import { EudrComplianceEngine } from './EudrComplianceEngine.tsx';

interface SpatialLabViewProps {
  token: string;
  onlineMode: boolean;
  authorName: string;
  datasets: DatasetRecord[];
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins?: RiverBasinFeature[];
  waypoints: Waypoint[];
  weights?: RiskWeights;
  thresholds?: RiskThresholds;
  climateCache?: Record<string, ClimateObservation>;
  onSaveDataset: (dataset: DatasetRecord) => Promise<void> | void;
}

type SpatialLabTab = 'geoprocessing' | 'terrain-3d' | 'eudr';

export const SpatialLabView: React.FC<SpatialLabViewProps> = ({
  token,
  onlineMode,
  authorName,
  datasets,
  districts,
  protectedAreas,
  riverBasins = [],
  waypoints,
  weights,
  thresholds,
  climateCache,
  onSaveDataset,
}) => {
  const [activeTab, setActiveTab] = useState<SpatialLabTab>('geoprocessing');

  const tabs: Array<{ id: SpatialLabTab; label: string; subtitle: string; icon: React.FC<{ className?: string }> }> = [
    {
      id: 'geoprocessing',
      label: 'QGIS Geoprocessing Toolbox',
      subtitle: 'Clip, Intersect, Union, Convex Hull, Voronoi, Spatial Join, Distance Matrix',
      icon: Scissors,
    },
    {
      id: 'terrain-3d',
      label: 'Pro 3D Map Layer & Watershed Studio',
      subtitle: 'Multi-file upload, auto layer-pick, Tanzania CRS conversion, 3D LoS & raycast audit',
      icon: Mountain,
    },
    {
      id: 'eudr',
      label: 'EUDR & Reserve Compliance',
      subtitle: 'Automated polygon validity, ≥4 ha rule, reserve screening & DDS exports',
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-950 border border-emerald-700/60 flex items-center justify-center">
              <Box className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Spatial Lab — Desktop GIS &amp; 3D Engine</h2>
              <p className="text-xs text-slate-400">
                Local-first vector geoprocessing, 3D elevation modeling, and EUDR deforestation-free compliance auditing
              </p>
            </div>
          </div>
          <div className="text-[11px] text-emerald-300 bg-emerald-950/50 border border-emerald-800/60 px-3 py-1.5 rounded-lg">
            Zero App Data Egress · All Computation Local
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 mt-4">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`text-left p-3 rounded-lg border transition-colors ${
                  active
                    ? 'bg-emerald-950/60 border-emerald-500/80 text-white'
                    : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Icon className={`w-4 h-4 ${active ? 'text-emerald-400' : 'text-slate-400'}`} />
                  <span>{t.label}</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">{t.subtitle}</p>
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'geoprocessing' && (
        <GeoprocessingToolbox
          datasets={datasets}
          districts={districts}
          protectedAreas={protectedAreas}
          onSaveDataset={onSaveDataset}
        />
      )}
      {activeTab === 'terrain-3d' && (
        <Terrain3DExplorer
          token={token}
          onlineMode={onlineMode}
          districts={districts}
          protectedAreas={protectedAreas}
          riverBasins={riverBasins}
          datasets={datasets}
          waypoints={waypoints}
          weights={weights}
          thresholds={thresholds}
          climateCache={climateCache}
          onSaveDataset={onSaveDataset}
        />
      )}
      {activeTab === 'eudr' && (
        <EudrComplianceEngine
          datasets={datasets}
          protectedAreas={protectedAreas}
          districts={districts}
          authorName={authorName}
        />
      )}
    </div>
  );
};
