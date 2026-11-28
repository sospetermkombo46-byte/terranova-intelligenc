import React, { useEffect, useState } from 'react';
import {
  BrainCircuit,
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  MapPin,
  Presentation,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  CartographicBrandingOptions,
  ClimateObservation,
  ComputedDistrictRisk,
  DatasetRecord,
  DistrictFeature,
  FieldOperation,
  MapGenerationConfig,
  ProjectAssessment,
  ProtectedAreaFeature,
  RiverBasinFeature,
  RiskThresholds,
  RiskWeights,
  Waypoint,
} from '../types/grmas.ts';
import type { NationalSummary } from '../gis/riskEngine.ts';
import { computeSiteRiskProfile, getRiskColor } from '../gis/riskEngine.ts';
import { classifyBufferDistanceRisk } from '../gis/spatialMath.ts';
import { generateRiskBufferMapPng } from '../gis/mapGenerator.ts';
import { exportGrmasPowerPointPptx } from '../gis/pptxGenerator.ts';
import { CartographicBrandingPanel } from './CartographicBrandingPanel.tsx';
import {
  LayerValidationGate,
  type LayerValidationFix,
} from './LayerValidationGate.tsx';
import { MapLayoutConfigPanel } from './MapLayoutConfigPanel.tsx';
import {
  exportAnalyzedFeaturesCsv,
  exportAnalyzedFeaturesXlsx,
  exportDatasetAsGpx,
  exportDatasetAsKml,
  ImportPreviewResult,
  parseCsvText,
  parseGeoJsonText,
  parseGpxText,
  parseKmlText,
  parseKmzFile,
  parseShapefileZip,
  parseWktText,
  parseXlsxFile,
  runAutomatedImportAnalysis,
  triggerDownload,
} from '../gis/importers.ts';

interface ProjectAssessmentViewProps {
  projects: ProjectAssessment[];
  deletedProjects?: ProjectAssessment[];
  districts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  weights: RiskWeights;
  thresholds: RiskThresholds;
  climateCache: Record<string, ClimateObservation>;
  onCreateProject: (project: Omit<ProjectAssessment, 'id' | 'createdAt'>) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onRestoreProject?: (id: string) => Promise<void>;
  onRestoreAllProjects?: () => Promise<void>;
  onPermanentDeleteProject?: (id: string) => Promise<void>;
  onLocate: (lat: number, lon: number, label: string) => void;
}

export const ProjectAssessmentView: React.FC<ProjectAssessmentViewProps> = ({
  projects,
  deletedProjects = [],
  districts,
  protectedAreas,
  weights,
  thresholds,
  climateCache,
  onCreateProject,
  onDeleteProject,
  onRestoreProject,
  onRestoreAllProjects,
  onPermanentDeleteProject,
  onLocate,
}) => {
  const [name, setName] = useState('');
  const [clientOrAgency, setClientOrAgency] = useState('');
  const [sector, setSector] = useState<ProjectAssessment['sector']>('Watershed');
  const [lat, setLat] = useState(-6.8235);
  const [lon, setLon] = useState(39.2695);
  const [bufferKm, setBufferKm] = useState(15);
  const [mitigationNotes, setMitigationNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [listTab, setListTab] = useState<'active' | 'trash'>('active');

  const liveSitePreview = computeSiteRiskProfile(
    lat,
    lon,
    bufferKm,
    districts,
    protectedAreas,
    weights,
    thresholds,
    climateCache
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    await onCreateProject({
      name: name.trim(),
      clientOrAgency: clientOrAgency.trim() || 'SMkombo Spatial Assessment',
      sector,
      lat,
      lon,
      bufferKm,
      districtId: liveSitePreview.districtId,
      districtName: liveSitePreview.districtName,
      regionName: liveSitePreview.regionName,
      computedRiskScore: liveSitePreview.computedRiskScore,
      riskLevel: liveSitePreview.riskLevel,
      protectedAreaOverlap: liveSitePreview.protectedAreaOverlap,
      overlappingParks: liveSitePreview.overlappingParks,
      mitigationNotes:
        mitigationNotes.trim() || 'Standard environmental monitoring & buffer compliance.',
      status: 'Active',
    });
    setName('');
    setClientOrAgency('');
    setMitigationNotes('');
    setSubmitting(false);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
          Project Environmental Risk Assessment
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Evaluate proposed project sites with real geodesic buffers, district spatial joins, and protected area overlap screening.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <FolderPlus className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>New Site Impact Assessment</span>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Project Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Kilombero Irrigation Intake Study"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Agency / Client
              </label>
              <input
                type="text"
                value={clientOrAgency}
                onChange={(e) => setClientOrAgency(e.target.value)}
                placeholder="e.g. Basin Water Board"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Sector
              </label>
              <select
                value={sector}
                onChange={(e) => setSector(e.target.value as ProjectAssessment['sector'])}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Watershed">Watershed</option>
                <option value="Forestry">Forestry</option>
                <option value="Agriculture">Agriculture</option>
                <option value="Infrastructure">Infrastructure</option>
                <option value="Conservation">Conservation</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Latitude (DD)
              </label>
              <input
                type="number"
                step="0.0001"
                value={lat}
                onChange={(e) => setLat(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Longitude (DD)
              </label>
              <input
                type="number"
                step="0.0001"
                value={lon}
                onChange={(e) => setLon(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Buffer (km)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={bufferKm}
                onChange={(e) => setBufferKm(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500 mr-1">Zone Presets:</span>
            {[
              { km: 5, label: '0–5 km (High)' },
              { km: 10, label: '>5–10 km (Medium)' },
              { km: 15, label: '>10–15 km (Low)' },
              { km: 25, label: '>10–25 km (Low)' },
            ].map((p) => (
              <button
                key={p.km}
                type="button"
                onClick={() => setBufferKm(p.km)}
                className={`px-2 py-1 rounded border font-mono cursor-pointer ${
                  bufferKm === p.km
                    ? 'bg-emerald-800 text-white border-emerald-800'
                    : 'bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Real-time Spatial Join Preview */}
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-500">Spatial Join District:</span>
              <span className="font-medium text-slate-900 dark:text-white">
                {liveSitePreview.districtName} ({liveSitePreview.regionName})
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Selected Buffer Zone Tier:</span>
              <span
                className="font-mono font-semibold"
                style={{ color: liveSitePreview.radiusBufferTier.color }}
              >
                {liveSitePreview.radiusBufferTier.rangeLabel} · {liveSitePreview.radiusBufferTier.tier}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Buffer Footprint:</span>
              <span className="font-mono tabular-nums">
                {liveSitePreview.bufferAreaKm2.toLocaleString()} km²
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Nearest Protected Area:</span>
              <span className="font-mono tabular-nums" style={{ color: liveSitePreview.nearestParkBufferRisk.color }}>
                {liveSitePreview.nearestParkName ?? 'N/A'} ({liveSitePreview.nearestParkDistanceKm} km · {liveSitePreview.nearestParkBufferRisk.tier})
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Computed Risk Score:</span>
              <span
                className="font-mono font-semibold"
                style={{ color: getRiskColor(liveSitePreview.riskLevel) }}
              >
                {liveSitePreview.computedRiskScore} ({liveSitePreview.riskLevel})
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Protected Area Overlap:</span>
              <span className="font-medium">
                {liveSitePreview.protectedAreaOverlap
                  ? liveSitePreview.overlappingParks.join(', ')
                  : 'None detected'}
              </span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Mitigation Notes
            </label>
            <textarea
              rows={2}
              value={mitigationNotes}
              onChange={(e) => setMitigationNotes(e.target.value)}
              placeholder="Document mitigation safeguards..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2 px-4 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            {submitting ? 'Saving Project...' : 'Create Project Assessment'}
          </button>
        </form>

        {/* Active Projects & Recycle Bin Panel */}
        <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setListTab('active')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  listTab === 'active'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Active Projects ({projects.length})
              </button>
              <button
                type="button"
                onClick={() => setListTab('trash')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer flex items-center gap-1.5 ${
                  listTab === 'trash'
                    ? 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <RotateCcw className="w-3 h-3" />
                <span>Recycle Bin ({deletedProjects.length})</span>
              </button>
            </div>

            {listTab === 'trash' && deletedProjects.length > 0 && onRestoreAllProjects && (
              <button
                type="button"
                onClick={() => void onRestoreAllProjects()}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restore All ({deletedProjects.length})</span>
              </button>
            )}
          </div>

          {listTab === 'active' ? (
            projects.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No active projects registered yet. Create an assessment on the left or restore from Recycle Bin.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {projects.map((p) => (
                  <div key={p.id} className="py-3.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">
                          {p.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {p.clientOrAgency} · {p.sector} · {p.districtName}, {p.regionName}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className="text-sm font-mono font-semibold tabular-nums"
                          style={{ color: getRiskColor(p.riskLevel) }}
                        >
                          {p.computedRiskScore} ({p.riskLevel})
                        </div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {p.bufferKm} km buffer ·{' '}
                          <span
                            className="font-semibold"
                            style={{ color: classifyBufferDistanceRisk(p.bufferKm).color }}
                          >
                            {classifyBufferDistanceRisk(p.bufferKm).tier} ({classifyBufferDistanceRisk(p.bufferKm).rangeLabel})
                          </span>
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-400">{p.mitigationNotes}</p>

                    {p.protectedAreaOverlap && (
                      <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                        Protected Corridor Overlap: {p.overlappingParks.join(', ')}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1 text-xs">
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {p.lat.toFixed(4)}, {p.lon.toFixed(4)}
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onLocate(p.lat, p.lon, p.name)}
                          className="text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <MapPin className="w-3 h-3" />
                          <span>View Buffer on Map</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteProject(p.id)}
                          className="text-rose-600 hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Move to Recycle Bin</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : deletedProjects.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Recycle Bin is empty. Deleted projects can be restored here at any time.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {deletedProjects.map((p) => (
                <div key={p.id} className="py-3.5 space-y-1.5 opacity-90">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-800 dark:text-slate-200 line-through">
                        {p.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {p.clientOrAgency} · {p.sector} · {p.districtName}, {p.regionName}
                      </div>
                      {p.deletedAt && (
                        <div className="text-[10px] font-mono text-amber-700 dark:text-amber-400 mt-0.5">
                          Deleted {new Date(p.deletedAt).toLocaleString()}
                          {p.deletedBy ? ` by ${p.deletedBy}` : ''}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {onRestoreProject && (
                        <button
                          type="button"
                          onClick={() => void onRestoreProject(p.id)}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                      )}
                      {onPermanentDeleteProject && (
                        <button
                          type="button"
                          onClick={() => void onPermanentDeleteProject(p.id)}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-rose-300 dark:border-rose-800 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Purge</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface DataImportViewProps {
  districts: DistrictFeature[];
  computedDistricts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins: RiverBasinFeature[];
  summary: NationalSummary;
  weights: RiskWeights;
  thresholds: RiskThresholds;
  climateCache: Record<string, ClimateObservation>;
  fieldOps?: FieldOperation[];
  projects?: ProjectAssessment[];
  waypoints?: Waypoint[];
  branding: CartographicBrandingOptions;
  onBrandingChange: (next: CartographicBrandingOptions) => void;
  mapConfig: MapGenerationConfig;
  onMapConfigChange: (next: MapGenerationConfig) => void;
  onSaveThresholds: (t: RiskThresholds) => Promise<void>;
  onSaveDataset: (dataset: Omit<DatasetRecord, 'id' | 'createdAt'>) => Promise<DatasetRecord | null>;
  onLocate: (lat: number, lon: number, label: string) => void;
  onOpenAiStudio?: () => void;
}

export const DataImportView: React.FC<DataImportViewProps> = ({
  districts,
  computedDistricts,
  protectedAreas,
  riverBasins,
  summary,
  weights,
  thresholds,
  climateCache,
  fieldOps = [],
  projects = [],
  waypoints = [],
  branding,
  onBrandingChange,
  mapConfig,
  onMapConfigChange,
  onSaveThresholds,
  onSaveDataset,
  onLocate,
  onOpenAiStudio,
}) => {
  const [stagedPreview, setStagedPreview] = useState<{
    preview: ImportPreviewResult;
    suggestedName: string;
  } | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [datasetName, setDatasetName] = useState('');
  const [category, setCategory] = useState<DatasetRecord['category']>('Field Survey');
  const [color, setColor] = useState('#0284c7');
  // Preserve 100% of growers fed by default (e.g. 3829 fed -> 3829 assessed)
  const [removeDuplicates, setRemoveDuplicates] = useState(false);
  const [draftThresholds, setDraftThresholds] = useState<RiskThresholds>(thresholds);
  const [thresholdNotice, setThresholdNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [renderingMap, setRenderingMap] = useState(false);
  const [renderingPerLayer, setRenderingPerLayer] = useState(false);
  const [creatingPptx, setCreatingPptx] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [layerMapPreviewUrl, setLayerMapPreviewUrl] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraftThresholds(thresholds);
  }, [thresholds]);

  const handleApplyThresholdsBeforeUpload = async () => {
    const clean: RiskThresholds = {
      moderateMin: Math.max(5, Math.min(85, draftThresholds.moderateMin)),
      highMin: Math.max(10, Math.min(92, draftThresholds.highMin)),
      criticalMin: Math.max(15, Math.min(98, draftThresholds.criticalMin)),
    };
    await onSaveThresholds(clean);
    setThresholdNotice(
      `Combined Risk Thresholds locked (Moderate ≥${clean.moderateMin}, High ≥${clean.highMin}, Critical ≥${clean.criticalMin}). Upload CSV below to evaluate against these thresholds.`
    );
  };

  const commitUploadedPreview = async (
    res: ImportPreviewResult,
    resolvedName: string
  ) => {
    if (res.validFeatures.length === 0) return;
    const payload: Omit<DatasetRecord, 'id' | 'createdAt'> = {
      name: resolvedName,
      format: res.format,
      category,
      featureCount: res.validFeatures.length,
      crs: 'EPSG:4326 (WGS84)',
      source: `User Import (${res.format})`,
      observedDate: new Date().toISOString().slice(0, 10),
      uncertaintyNote:
        res.invalidRows.length > 0
          ? `${res.invalidRows.length} unresolved row(s) flagged in preserved table (${res.rawRowCount} total input rows kept).`
          : `100% of ${res.rawRowCount} rows auto-detected and validated across Tanzania.`,
      visibleOnMap: true,
      color,
      duplicatesRemoved: res.duplicateCount,
      validationWarnings: res.warnings,
      features: res.validFeatures,
      originalHeaders: res.originalHeaders,
      allPreservedRows: res.allPreservedRows,
    };
    setSaving(true);
    const saved = await onSaveDataset(payload);
    setSaving(false);
    if (saved) {
      setSavedMsg(
        `CSV/Layer "${saved.name}" auto-detected (${saved.featureCount} Tanzania coordinates) and activated across the entire G-RMAS workstation.`
      );
    }
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setSavedMsg(null);
    try {
      const lower = file.name.toLowerCase();
      let res: ImportPreviewResult;
      if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) {
        const text = await file.text();
        res = parseCsvText(
          text,
          file.name,
          districts,
          removeDuplicates,
          protectedAreas,
          weights,
          draftThresholds,
          climateCache
        );
      } else if (lower.endsWith('.xlsx')) {
        const buf = await file.arrayBuffer();
        res = await parseXlsxFile(
          buf,
          file.name,
          districts,
          removeDuplicates,
          protectedAreas,
          weights,
          draftThresholds,
          climateCache
        );
      } else if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
        const text = await file.text();
        res = parseGeoJsonText(
          text,
          file.name,
          districts,
          removeDuplicates,
          protectedAreas,
          weights,
          draftThresholds,
          climateCache
        );
      } else if (lower.endsWith('.kml')) {
        const text = await file.text();
        res = parseKmlText(
          text,
          file.name,
          districts,
          removeDuplicates,
          protectedAreas,
          weights,
          draftThresholds,
          climateCache
        );
      } else if (lower.endsWith('.kmz')) {
        const buf = await file.arrayBuffer();
        res = await parseKmzFile(
          buf,
          file.name,
          districts,
          removeDuplicates,
          protectedAreas,
          weights,
          draftThresholds,
          climateCache
        );
      } else if (lower.endsWith('.gpx')) {
        const text = await file.text();
        res = parseGpxText(
          text,
          file.name,
          districts,
          removeDuplicates,
          protectedAreas,
          weights,
          draftThresholds,
          climateCache
        );
      } else if (lower.endsWith('.wkt')) {
        const text = await file.text();
        res = parseWktText(
          text,
          file.name,
          districts,
          protectedAreas,
          weights,
          draftThresholds,
          climateCache
        );
      } else if (lower.endsWith('.zip')) {
        const buf = await file.arrayBuffer();
        res = await parseShapefileZip(
          buf,
          file.name,
          districts,
          protectedAreas,
          weights,
          draftThresholds,
          climateCache
        );
      } else {
        setError('Unsupported file extension. Supported: .csv, .tsv, .xlsx, .geojson, .json, .kml, .kmz, .gpx, .wkt, and Shapefile .zip.');
        return;
      }
      setStagedPreview({ preview: res, suggestedName: res.suggestedName });
      setDatasetName(res.suggestedName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse spatial dataset.');
    }
  };

  const handleApplyStagedCoordinateFixes = (fixes: LayerValidationFix[]) => {
    if (!stagedPreview) return;
    const fixByRow = new Map<number, LayerValidationFix>();
    fixes.forEach((fx) => fixByRow.set(fx.rowNumber, fx));

    const prev = stagedPreview.preview;
    const nextValidFeatures = [...prev.validFeatures];
    const remainingInvalid = prev.invalidRows.filter((row) => !fixByRow.has(row.rowNumber));

    const nextPreserved = prev.allPreservedRows.map((row) => {
      const rn = Number(row.GRMAS_Row_Number);
      const fx = fixByRow.get(rn);
      if (!fx) return row;

      const updatedProps: Record<string, string | number | boolean | null> = {
        ...row,
        GRMAS_Status: 'VALID (REPAIRED)',
        GRMAS_Validation_Note: 'Repaired in Validation Gate',
        GRMAS_Lat_DD: Number(fx.lat.toFixed(6)),
        GRMAS_Lon_DD: Number(fx.lon.toFixed(6)),
        GRMAS_Lat_DMS: fx.dmsLat,
        GRMAS_Lon_DMS: fx.dmsLon,
        GRMAS_Coordinates_DMS: `${fx.dmsLat}, ${fx.dmsLon}`,
      };
      nextValidFeatures.push({
        type: 'Feature',
        properties: updatedProps,
        geometry: { type: 'Point', coordinates: [fx.lon, fx.lat] },
      });
      return updatedProps;
    });

    const summaryAnalysis = runAutomatedImportAnalysis(
      nextValidFeatures,
      districts,
      protectedAreas,
      weights,
      draftThresholds,
      climateCache,
      `${prev.format} Coordinate Repair & Reconciliation`
    );

    setStagedPreview({
      suggestedName: stagedPreview.suggestedName,
      preview: {
        ...prev,
        validFeatures: nextValidFeatures,
        invalidRows: remainingInvalid,
        allPreservedRows: nextPreserved,
        previewRows: nextPreserved.slice(0, 15),
        analysis: summaryAnalysis,
      },
    });
  };

  const handleProceedStagedImport = async () => {
    if (!stagedPreview) return;
    const res = stagedPreview.preview;
    const resolvedName = datasetName.trim() || stagedPreview.suggestedName;
    setPreview(res);
    setDatasetName(resolvedName);
    setStagedPreview(null);
    await commitUploadedPreview(res, resolvedName);
  };

  const handleLoadSampleCsv = async () => {
    const sample = `station_id,site_name,latitude,longitude,crop_or_cover,turbidity_ntu
TZ-HYD-01,Ruvu River Intake,-6.6912,38.7124,Paddy & Riparian,14.2
TZ-HYD-02,Amani Forest Edge,-5.1120,38.6340,Montane Agroforestry,8.4
TZ-HYD-03,Kilombero Ferry Point,-8.2450,36.4890,Floodplain Rice,18.5
TZ-HYD-04,Mwanza Lake Littoral,-2.5164,32.9175,Smallholder Maize,21.0
TZ-HYD-05,Ruvuma Songea Catchment,-10.6833,35.6500,Miombo Mosaic,11.6
TZ-HYD-06,Unguja Jozani Buffer,-6.2660,39.4120,Coral Rag Forest,9.1
TZ-HYD-07,Tabora Urambo Site,-4.9878,32.60973,Miombo Smallholder,10.3
TZ-BAD-01,Invalid Station,999.0,35.1200,None,0`;
    const res = parseCsvText(
      sample,
      'tanzania_national_sample.csv',
      districts,
      removeDuplicates,
      protectedAreas,
      weights,
      draftThresholds,
      climateCache
    );
    const sampleName = 'Tanzania Multi-Region Assessment Sample';
    setStagedPreview({ preview: res, suggestedName: sampleName });
    setDatasetName(sampleName);
    setError(null);
    setSavedMsg(null);
  };

  const buildDatasetPayload = (): Omit<DatasetRecord, 'id' | 'createdAt'> | null => {
    if (!preview || preview.validFeatures.length === 0) return null;
    return {
      name: datasetName.trim() || preview.suggestedName,
      format: preview.format,
      category,
      featureCount: preview.validFeatures.length,
      crs: 'EPSG:4326 (WGS84)',
      source: `User Import (${preview.format})`,
      observedDate: new Date().toISOString().slice(0, 10),
      uncertaintyNote:
        preview.invalidRows.length > 0
          ? `${preview.invalidRows.length} unresolved row(s) flagged in preserved table (${preview.rawRowCount} total input rows kept).`
          : `100% of ${preview.rawRowCount} rows auto-detected and validated across Tanzania.`,
      visibleOnMap: true,
      color,
      duplicatesRemoved: preview.duplicateCount,
      validationWarnings: preview.warnings,
      features: preview.validFeatures,
      originalHeaders: preview.originalHeaders,
      allPreservedRows: preview.allPreservedRows,
    };
  };

  useEffect(() => {
    let cancelled = false;
    if (!preview || preview.validFeatures.length === 0) {
      setLayerMapPreviewUrl(null);
      return;
    }
    const virtualDataset: DatasetRecord = {
      id: 'preview-import',
      name: datasetName.trim() || preview.suggestedName,
      format: preview.format,
      category,
      featureCount: preview.validFeatures.length,
      crs: 'EPSG:4326 (WGS84)',
      source: `User Import (${preview.format})`,
      observedDate: new Date().toISOString().slice(0, 10),
      uncertaintyNote: '',
      visibleOnMap: true,
      color,
      duplicatesRemoved: preview.duplicateCount,
      validationWarnings: preview.warnings,
      features: preview.validFeatures,
      originalHeaders: preview.originalHeaders,
      allPreservedRows: preview.allPreservedRows,
      createdAt: new Date().toISOString(),
    };
    generateRiskBufferMapPng({
      branding,
      thresholds: draftThresholds,
      mapConfig,
      rawDistricts: districts,
      computedDistricts,
      protectedAreas,
      riverBasins,
      projects: [],
      waypoints: [],
      datasets: [virtualDataset],
      focusDataset: virtualDataset,
      showProtectedAreas: mapConfig.includedProtectedCategories.length > 0,
      showProtectedBuffers: mapConfig.includedProtectedCategories.length > 0,
      showDistrictRiskBands: true,
      showRivers: mapConfig.showRivers,
    })
      .then(({ dataUrl }) => {
        if (!cancelled) setLayerMapPreviewUrl(dataUrl);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [preview, datasetName, category, color, branding, mapConfig, draftThresholds, districts, computedDistricts, protectedAreas, riverBasins]);

  const handleCommitDataset = async (locateAfterSave = false) => {
    const payload = buildDatasetPayload();
    if (!payload || !preview) return;
    setSaving(true);
    await onSaveDataset(payload);
    setSaving(false);
    setSavedMsg(
      `Dataset "${payload.name}" saved (${payload.featureCount} mapped features, ${preview.allPreservedRows.length} preserved rows) and activated across G-RMAS.`
    );
    if (locateAfterSave && preview.analysis?.centroid) {
      onLocate(
        preview.analysis.centroid[0],
        preview.analysis.centroid[1],
        `${payload.name} (${payload.featureCount} sites)`
      );
    }
  };

  const handleExportAnalyzedCsv = () => {
    if (!preview || preview.allPreservedRows.length === 0) return;
    const csv = exportAnalyzedFeaturesCsv(preview.validFeatures, {
      originalHeaders: preview.originalHeaders,
      allPreservedRows: preview.allPreservedRows,
    });
    triggerDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `${(datasetName || preview.suggestedName).toLowerCase().replace(/\s+/g, '_')}_grmas_analyzed.csv`
    );
  };

  const handleExportAnalyzedXlsx = async () => {
    if (!preview || preview.allPreservedRows.length === 0) return;
    setExportingXlsx(true);
    try {
      const name = datasetName.trim() || preview.suggestedName;
      const blob = await exportAnalyzedFeaturesXlsx({
        datasetName: name,
        originalHeaders: preview.originalHeaders,
        allPreservedRows: preview.allPreservedRows,
        features: preview.validFeatures,
      });
      triggerDownload(
        blob,
        `${name.toLowerCase().replace(/\s+/g, '_')}_grmas_excel_analysis.xlsx`
      );
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleGenerateAnalysisMapPng = async () => {
    const payload = buildDatasetPayload();
    if (!payload) return;
    setRenderingMap(true);
    try {
      const virtualDataset: DatasetRecord = {
        ...payload,
        id: 'preview-import',
        createdAt: new Date().toISOString(),
      };
      const { blob, dataUrl } = await generateRiskBufferMapPng({
        branding,
        thresholds: draftThresholds,
        mapConfig,
        rawDistricts: districts,
        computedDistricts,
        protectedAreas,
        riverBasins,
        projects: [],
        waypoints: [],
        datasets: [virtualDataset],
        focusDataset: virtualDataset,
        showProtectedAreas: mapConfig.includedProtectedCategories.length > 0,
        showProtectedBuffers: mapConfig.includedProtectedCategories.length > 0,
        showDistrictRiskBands: true,
        showRivers: mapConfig.showRivers,
      });
      setLayerMapPreviewUrl(dataUrl);
      triggerDownload(
        blob,
        `${payload.name.toLowerCase().replace(/\s+/g, '_')}_${mapConfig.adminLevel.toLowerCase()}_risk_map.png`
      );
    } finally {
      setRenderingMap(false);
    }
  };

  const handleDownloadPerLayerRiskMaps = async () => {
    const payload = buildDatasetPayload();
    if (!payload || mapConfig.includedProtectedCategories.length === 0) return;
    setRenderingPerLayer(true);
    try {
      const virtualDataset: DatasetRecord = {
        ...payload,
        id: 'preview-import',
        createdAt: new Date().toISOString(),
      };
      for (const cat of mapConfig.includedProtectedCategories) {
        const isolatedConfig: MapGenerationConfig = {
          ...mapConfig,
          includedProtectedCategories: [cat],
          mapCategoryMode: cat,
        };
        const { blob } = await generateRiskBufferMapPng({
          title: `${branding.title || payload.name} — ${cat} Risk Analysis`,
          branding,
          thresholds: draftThresholds,
          mapConfig: isolatedConfig,
          rawDistricts: districts,
          computedDistricts,
          protectedAreas,
          riverBasins,
          projects: [],
          waypoints: [],
          datasets: [virtualDataset],
          focusDataset: virtualDataset,
          showProtectedAreas: true,
          showProtectedBuffers: true,
          showDistrictRiskBands: true,
          showRivers: mapConfig.showRivers,
        });
        const catSlug = cat.toLowerCase().replace(/\s+/g, '_');
        triggerDownload(
          blob,
          `${payload.name.toLowerCase().replace(/\s+/g, '_')}_${catSlug}_risk_map.png`
        );
      }
    } finally {
      setRenderingPerLayer(false);
    }
  };

  const handleCreatePowerPoint = async () => {
    const payload = buildDatasetPayload();
    if (!payload) return;
    setCreatingPptx(true);
    try {
      const virtualDataset: DatasetRecord = {
        ...payload,
        id: 'preview-import',
        createdAt: new Date().toISOString(),
      };
      const { blob: mapPngBlob } = await generateRiskBufferMapPng({
        branding,
        thresholds: draftThresholds,
        mapConfig,
        rawDistricts: districts,
        computedDistricts,
        protectedAreas,
        riverBasins,
        projects: [],
        waypoints: [],
        datasets: [virtualDataset],
        focusDataset: virtualDataset,
        showProtectedAreas: mapConfig.includedProtectedCategories.length > 0,
        showProtectedBuffers: mapConfig.includedProtectedCategories.length > 0,
        showDistrictRiskBands: true,
        showRivers: mapConfig.showRivers,
      });
      const pptxBlob = await exportGrmasPowerPointPptx({
        branding,
        dataset: virtualDataset,
        mapPngBlob,
        summary,
        computedDistricts,
        protectedAreas,
        thresholds: draftThresholds,
        fieldOps,
        projects,
        waypoints,
      });
      triggerDownload(
        pptxBlob,
        `${payload.name.toLowerCase().replace(/\s+/g, '_')}_terranova_presentation.pptx`
      );
    } finally {
      setCreatingPptx(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            Multi-Format GIS Data Import &amp; Automated Location Analysis
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Set your combined risk thresholds once below, then feed your CSV / Excel / GeoJSON / Shapefile to run automatic Tanzania-wide spatial risk, administrative join, and buffer band analysis.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleLoadSampleCsv()}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
          <span>Run National CSV Auto-Analysis Demo</span>
        </button>
      </div>

      {/* Step 1: Enter Combined Risk Thresholds at Once Before Uploading CSV */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
            <SlidersHorizontal className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>Step 1: Combined Risk Classification Thresholds (Applied to All Risk Categories Before CSV Upload)</span>
          </div>
          <span className="text-[11px] font-mono text-slate-500">
            Buffer Standard: 0–5 km High (+15) · &gt;5–10 km Medium (+7.5) · &gt;10 km Low (+0)
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end">
          <div>
            <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
              Moderate Risk Min Score
            </label>
            <input
              type="number"
              min={5}
              max={85}
              value={draftThresholds.moderateMin}
              onChange={(e) =>
                setDraftThresholds((p) => ({ ...p, moderateMin: Number(e.target.value) }))
              }
              className="w-full px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
              High Risk Min Score
            </label>
            <input
              type="number"
              min={10}
              max={92}
              value={draftThresholds.highMin}
              onChange={(e) =>
                setDraftThresholds((p) => ({ ...p, highMin: Number(e.target.value) }))
              }
              className="w-full px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
              Critical Risk Min Score
            </label>
            <input
              type="number"
              min={15}
              max={98}
              value={draftThresholds.criticalMin}
              onChange={(e) =>
                setDraftThresholds((p) => ({ ...p, criticalMin: Number(e.target.value) }))
              }
              className="w-full px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleApplyThresholdsBeforeUpload()}
            className="px-4 py-1.5 rounded-md bg-slate-900 dark:bg-emerald-800 hover:bg-slate-800 text-white font-medium cursor-pointer"
          >
            Apply Combined Thresholds
          </button>
        </div>

        {thresholdNotice && (
          <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
            {thresholdNotice}
          </div>
        )}
      </div>

      {/* Step 2: Upload CSV / GIS Dataset */}
      <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Upload className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <div>
            <div className="text-sm font-medium text-slate-900 dark:text-white">
              Step 2: Feed CSV, KML/KMZ, GPX, GeoJSON, Excel, WKT or Shapefile (Auto-Detects &amp; Runs App)
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Supports `.csv`, `.tsv`, `.xlsx`, `.kml`, `.kmz`, `.gpx`, `.geojson`, `.json`, `.wkt`, and Shapefile `.zip`.
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={removeDuplicates}
              onChange={(e) => setRemoveDuplicates(e.target.checked)}
              className="rounded accent-emerald-700"
            />
            <span>Auto-remove duplicates</span>
          </label>
          <label className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white cursor-pointer whitespace-nowrap">
            Choose File
            <input
              type="file"
              accept=".csv,.txt,.tsv,.xlsx,.geojson,.json,.kml,.kmz,.gpx,.wkt,.zip"
              onChange={(e) => {
                void handleFileChange(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Professional Layer Feeding Gate: Click -> Pause to Fix Errors -> Proceed */}
      {stagedPreview && (
        <LayerValidationGate
          layerName={datasetName || stagedPreview.suggestedName}
          preview={stagedPreview.preview}
          proceedLabel="Proceed & Activate Layer Across Platform"
          busy={saving}
          onApplyCoordinateFixes={handleApplyStagedCoordinateFixes}
          onProceed={handleProceedStagedImport}
          onDiscard={() => setStagedPreview(null)}
        />
      )}

      {/* Map Layout, Administrative Level & Dynamic Layers of Interest */}
      <MapLayoutConfigPanel
        config={mapConfig}
        onChange={onMapConfigChange}
        showCategoryMode
        districts={districts}
        protectedAreas={protectedAreas}
        weights={weights}
        thresholds={draftThresholds}
        climateCache={climateCache}
        title="Risk Map Administrative Rank, Grid Option & Dynamic Layers of Interest"
      />

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {savedMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{savedMsg}</span>
        </div>
      )}

      {preview && (
        <div className="space-y-4 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-slate-500">Format & Raw Rows</div>
              <div className="font-mono font-semibold text-base text-slate-900 dark:text-white mt-0.5 tabular-nums">
                {preview.format} · {preview.rawRowCount}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-slate-500">Valid Cleaned Features</div>
              <div className="font-mono font-semibold text-base text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
                {preview.validFeatures.length}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-slate-500">Duplicates Detected</div>
              <div className="font-mono font-semibold text-base text-amber-600 mt-0.5 tabular-nums">
                {preview.duplicateCount}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
              <div className="text-slate-500">Invalid Rows Rejected</div>
              <div className="font-mono font-semibold text-base text-rose-600 mt-0.5 tabular-nums">
                {preview.invalidRows.length}
              </div>
            </div>
          </div>

          {preview.warnings.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 space-y-1">
              {preview.warnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          )}

          {preview.invalidRows.length > 0 && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-300 space-y-1">
              <div className="font-semibold">Validation Error Report:</div>
              {preview.invalidRows.slice(0, 5).map((errRow, i) => (
                <div key={i} className="font-mono text-[11px]">
                  Row {errRow.rowNumber}: {errRow.reason} ({errRow.raw})
                </div>
              ))}
            </div>
          )}

          {preview.analysis && preview.validFeatures.length > 0 && (
            <div className="p-4 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                    Automated Exact-Location Detection &amp; Spatial Risk Analysis
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 mt-0.5">
                    Method: {preview.analysis.detectionMethod}
                    {preview.analysis.centroid &&
                      ` · Mean Centroid: ${preview.analysis.centroid[0].toFixed(4)}, ${preview.analysis.centroid[1].toFixed(4)}`}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportAnalyzedCsv}
                    className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV (All Original Data)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportAnalyzedXlsx()}
                    disabled={exportingXlsx}
                    className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-emerald-700 text-emerald-800 dark:text-emerald-300 bg-white dark:bg-slate-900 cursor-pointer disabled:opacity-60 flex items-center gap-1"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{exportingXlsx ? 'Building Workbook...' : 'Export Excel (.xlsx + Formulas)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleGenerateAnalysisMapPng()}
                    disabled={renderingMap}
                    className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-sky-700 text-sky-800 dark:text-sky-300 bg-white dark:bg-slate-900 cursor-pointer disabled:opacity-60 flex items-center gap-1"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>{renderingMap ? 'Rendering Map...' : 'Download High-Res Map (.png)'}</span>
                  </button>
                  {mapConfig.includedProtectedCategories.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadPerLayerRiskMaps()}
                      disabled={renderingPerLayer}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-teal-700 text-teal-800 dark:text-teal-300 bg-white dark:bg-slate-900 cursor-pointer disabled:opacity-60 flex items-center gap-1"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>
                        {renderingPerLayer
                          ? 'Exporting Layer Maps...'
                          : `Per-Layer Maps (${mapConfig.includedProtectedCategories.length})`}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCreatePowerPoint()}
                    disabled={creatingPptx}
                    className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-indigo-700 text-indigo-800 dark:text-indigo-300 bg-white dark:bg-slate-900 cursor-pointer disabled:opacity-60 flex items-center gap-1"
                  >
                    <Presentation className="w-3.5 h-3.5" />
                    <span>{creatingPptx ? 'Building Slides...' : 'Create PowerPoint (.pptx)'}</span>
                  </button>
                  {onOpenAiStudio && (
                    <button
                      type="button"
                      onClick={onOpenAiStudio}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-md bg-sky-700 hover:bg-sky-800 text-white flex items-center gap-1 cursor-pointer"
                    >
                      <BrainCircuit className="w-3.5 h-3.5" />
                      <span>AI Analyst &amp; PPT Writer</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCommitDataset(true)}
                    disabled={saving}
                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Open on GIS Map</span>
                  </button>
                </div>
              </div>

              {/* Exact Grower Count Reconciliation Audit Bar */}
              <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    100% Grower Reconciliation: {preview.validFeatures.length.toLocaleString()} Fed ={' '}
                    {(
                      preview.analysis.riskCounts.critical +
                      preview.analysis.riskCounts.high +
                      preview.analysis.riskCounts.moderate +
                      preview.analysis.riskCounts.low
                    ).toLocaleString()}{' '}
                    Assessed Across Risk Levels (All Converted to WGS84 + DMS)
                  </span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  Crit {preview.analysis.riskCounts.critical} + High {preview.analysis.riskCounts.high} + Mod{' '}
                  {preview.analysis.riskCounts.moderate} + Low {preview.analysis.riskCounts.low} ={' '}
                  {preview.validFeatures.length}
                </span>
              </div>

              {/* Pre-Creation Map & PowerPoint Title, Watermark & Signature Spaces */}
              <CartographicBrandingPanel
                branding={branding}
                onChange={onBrandingChange}
                compact
              />

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">Regions / Districts Matched</div>
                  <div className="font-mono font-semibold text-sm mt-0.5 tabular-nums">
                    {preview.analysis.regionsDetected.length} reg · {preview.analysis.districtsDetected.length} dist
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    {preview.analysis.regionsDetected.join(', ') || 'Outside Tanzania'}
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">Protected Buffer Proximity</div>
                  <div className="font-mono text-[11px] mt-1 space-x-2 tabular-nums">
                    <span className="text-rose-600 font-semibold">0–5km: {preview.analysis.bufferCounts.high0to5km}</span>
                    <span className="text-amber-600 font-semibold">&gt;5–10km: {preview.analysis.bufferCounts.medium5to10km}</span>
                    <span className="text-emerald-600 font-semibold">&gt;10km: {preview.analysis.bufferCounts.lowOver10km}</span>
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">Mean Site Risk Score</div>
                  <div className="font-mono font-semibold text-sm mt-0.5 tabular-nums">
                    {preview.analysis.meanRiskScore.toFixed(1)} / 100
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                    Crit {preview.analysis.riskCounts.critical} · High {preview.analysis.riskCounts.high} · Mod {preview.analysis.riskCounts.moderate} · Low {preview.analysis.riskCounts.low}
                  </div>
                </div>

                <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">Nearest Protected Feature</div>
                  <div className="font-medium text-xs text-slate-900 dark:text-white mt-0.5 truncate">
                    {preview.analysis.nearestProtectedFeature?.name ?? 'N/A'}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                    {preview.analysis.nearestProtectedFeature
                      ? `${preview.analysis.nearestProtectedFeature.distanceKm} km · ${preview.analysis.nearestProtectedFeature.category}`
                      : 'No overlap'}
                  </div>
                </div>
              </div>

              {layerMapPreviewUrl && (
                <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-800/50 space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-emerald-900 dark:text-emerald-300 font-medium">
                    <span>Large Entire-Tanzania Combined Risk Map + Location Inset (2880×1980 px)</span>
                    <span className="font-mono">0–5 km High · &gt;5–10 km Medium · &gt;10 km Low</span>
                  </div>
                  <div className="rounded-lg overflow-hidden border border-slate-300 dark:border-slate-700 bg-white">
                    <img
                      src={layerMapPreviewUrl}
                      alt={`Generated GIS Risk & Buffer Map for ${datasetName || preview.suggestedName}`}
                      className="w-full max-h-[540px] object-contain mx-auto"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div>
              <label className="block text-xs font-medium mb-1">Dataset Layer Name</label>
              <input
                type="text"
                value={datasetName}
                onChange={(e) => setDatasetName(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DatasetRecord['category'])}
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Field Survey">Field Survey</option>
                <option value="Hazard">Hazard</option>
                <option value="Hydrology">Hydrology</option>
                <option value="Forestry">Forestry</option>
                <option value="Custom">Custom</option>
              </select>
            </div>
            <div className="flex items-end gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Layer Color</label>
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-8 w-12 rounded border border-slate-300 dark:border-slate-700"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleCommitDataset(false)}
                disabled={saving || preview.validFeatures.length === 0}
                className="flex-1 py-2 px-4 rounded-lg bg-slate-900 dark:bg-emerald-800 hover:bg-slate-800 dark:hover:bg-emerald-900 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save to Dataset Manager'}
              </button>
            </div>
          </div>

          {preview.previewRows.length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  Preserved Table Preview: 100% of original CSV columns ({preview.originalHeaders.length}) + 13 G-RMAS spatial/Excel analysis columns
                </span>
                <span className="font-mono tabular-nums">
                  Showing {Math.min(10, preview.previewRows.length)} of {preview.allPreservedRows.length} preserved rows
                </span>
              </div>
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
                      {Object.keys(preview.previewRows[0]).map((h) => (
                        <th key={h} className="text-left py-2 px-3 font-medium whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {preview.previewRows.slice(0, 10).map((row, idx) => (
                      <tr key={idx}>
                        {Object.keys(preview.previewRows[0]).map((h) => (
                          <td key={h} className="py-1.5 px-3 font-mono text-[11px] whitespace-nowrap">
                            {String(row[h] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface DatasetManagerViewProps {
  datasets: DatasetRecord[];
  activeDatasetId: string | null;
  rawDistricts: DistrictFeature[];
  computedDistricts: ComputedDistrictRisk[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins: RiverBasinFeature[];
  summary: NationalSummary;
  thresholds: RiskThresholds;
  fieldOps?: FieldOperation[];
  projects?: ProjectAssessment[];
  waypoints?: Waypoint[];
  branding: CartographicBrandingOptions;
  onBrandingChange: (next: CartographicBrandingOptions) => void;
  mapConfig?: MapGenerationConfig;
  onSelectActiveDataset: (id: string) => void;
  onToggleVisibility: (id: string, visible: boolean) => Promise<void>;
  onDeleteDataset: (id: string) => Promise<void>;
}

export const DatasetManagerView: React.FC<DatasetManagerViewProps> = ({
  datasets,
  activeDatasetId,
  rawDistricts,
  computedDistricts,
  protectedAreas,
  riverBasins,
  summary,
  thresholds,
  fieldOps = [],
  projects = [],
  waypoints = [],
  branding,
  onBrandingChange,
  mapConfig,
  onSelectActiveDataset,
  onToggleVisibility,
  onDeleteDataset,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleExportGeoJson = (ds: DatasetRecord) => {
    const fc = {
      type: 'FeatureCollection',
      name: ds.name,
      features: ds.features,
    };
    triggerDownload(
      new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' }),
      `${ds.name.toLowerCase().replace(/\s+/g, '_')}.geojson`
    );
  };

  const handleExportCsv = (ds: DatasetRecord) => {
    const csv = exportAnalyzedFeaturesCsv(ds.features, {
      originalHeaders: ds.originalHeaders,
      allPreservedRows: ds.allPreservedRows,
    });
    triggerDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `${ds.name.toLowerCase().replace(/\s+/g, '_')}_grmas_analyzed.csv`
    );
  };

  const handleExportXlsx = async (ds: DatasetRecord) => {
    setBusyId(`xlsx-${ds.id}`);
    try {
      const blob = await exportAnalyzedFeaturesXlsx({
        datasetName: ds.name,
        originalHeaders: ds.originalHeaders,
        allPreservedRows: ds.allPreservedRows,
        features: ds.features,
      });
      triggerDownload(
        blob,
        `${ds.name.toLowerCase().replace(/\s+/g, '_')}_grmas_excel_analysis.xlsx`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateLayerMap = async (ds: DatasetRecord) => {
    if (ds.visibleOnMap === false) return;
    setBusyId(`map-${ds.id}`);
    try {
      const hasProtectedCats = mapConfig ? mapConfig.includedProtectedCategories.length > 0 : true;
      const { blob } = await generateRiskBufferMapPng({
        branding,
        thresholds,
        mapConfig,
        rawDistricts,
        computedDistricts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        riverBasins,
        projects: [],
        waypoints: [],
        datasets: [ds],
        focusDataset: ds,
        showProtectedAreas: hasProtectedCats,
        showProtectedBuffers: hasProtectedCats,
        showDistrictRiskBands: true,
        showRivers: mapConfig?.showRivers,
      });
      triggerDownload(
        blob,
        `${ds.name.toLowerCase().replace(/\s+/g, '_')}_tanzania_risk_map.png`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateLayerPptx = async (ds: DatasetRecord) => {
    if (ds.visibleOnMap === false) return;
    setBusyId(`pptx-${ds.id}`);
    try {
      const hasProtectedCats = mapConfig ? mapConfig.includedProtectedCategories.length > 0 : true;
      const { blob: mapPngBlob } = await generateRiskBufferMapPng({
        branding,
        thresholds,
        mapConfig,
        rawDistricts,
        computedDistricts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        riverBasins,
        projects: [],
        waypoints: [],
        datasets: [ds],
        focusDataset: ds,
        showProtectedAreas: hasProtectedCats,
        showProtectedBuffers: hasProtectedCats,
        showDistrictRiskBands: true,
        showRivers: mapConfig?.showRivers,
      });
      const pptxBlob = await exportGrmasPowerPointPptx({
        branding,
        dataset: ds,
        mapPngBlob,
        summary,
        computedDistricts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        thresholds,
        fieldOps,
        projects,
        waypoints,
      });
      triggerDownload(
        pptxBlob,
        `${ds.name.toLowerCase().replace(/\s+/g, '_')}_grmas_tracking_presentation.pptx`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleExportKml = (ds: DatasetRecord) => {
    triggerDownload(
      new Blob([exportDatasetAsKml(ds)], { type: 'application/vnd.google-earth.kml+xml' }),
      `${ds.name.toLowerCase().replace(/\s+/g, '_')}_layer.kml`
    );
  };

  const handleExportGpx = (ds: DatasetRecord) => {
    triggerDownload(
      new Blob([exportDatasetAsGpx(ds)], { type: 'application/gpx+xml' }),
      `${ds.name.toLowerCase().replace(/\s+/g, '_')}_layer.gpx`
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
          GIS Dataset Manager & Metadata Registry
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Inspect spatial reference systems, generate layer-specific risk maps, and export preserved tables with live Excel formulas.
        </p>
      </div>

      {/* Baseline Datasets */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white mb-3">
          <Database className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          <span>Built-In Tanzania Reference Datasets (Offline-Ready)</span>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {[
            {
              name: 'Tanzania Administrative Districts & Environmental Indicators',
              features: rawDistricts.length,
              crs: 'EPSG:4326 (WGS84)',
              source: 'NBS Tanzania / TFS / CHIRPS v2.0 (2025)',
            },
            {
              name: 'Tanzania Major Protected Areas, Forest & Game Reserves',
              features: protectedAreas.length,
              crs: 'EPSG:4326 (WGS84)',
              source: 'WDPA / TANAPA / TFS / TAWA Baseline',
            },
            {
              name: 'Tanzania Major River Basins & Drainage Corridors',
              features: riverBasins.length,
              crs: 'EPSG:4326 (WGS84)',
              source: 'Ministry of Water Basin Water Boards',
            },
          ].map((b) => (
            <div key={b.name} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="font-medium text-slate-900 dark:text-white">{b.name}</div>
                <div className="text-slate-500 dark:text-slate-400">{b.source}</div>
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {b.features} features · {b.crs}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Pre-Creation Map & PPT Branding */}
      <CartographicBrandingPanel
        branding={branding}
        onChange={onBrandingChange}
        compact
      />

      {/* User Imported Datasets */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
          Imported User Datasets ({datasets.length})
        </h2>
        {datasets.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            No custom datasets imported yet. Use the Data Import module to upload CSV, Excel, GeoJSON, or Shapefile layers.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {datasets.map((ds) => {
              const isActive = ds.id === activeDatasetId;
              return (
              <div key={ds.id} className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 rounded-xs shrink-0"
                      style={{ backgroundColor: ds.color }}
                    />
                    <span className="font-semibold text-sm text-slate-900 dark:text-white">
                      {ds.name}
                    </span>
                    {isActive && (
                      <span className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        · Active App Layer
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-slate-500 dark:text-slate-400">
                    {ds.format} · {ds.category} · {ds.featureCount} mapped features
                    {ds.allPreservedRows ? ` (${ds.allPreservedRows.length} preserved rows)` : ''} · {ds.crs} · Observed {ds.observedDate}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{ds.uncertaintyNote}</div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => onSelectActiveDataset(ds.id)}
                      className="px-2.5 py-1.5 rounded-md bg-emerald-800 text-white font-medium cursor-pointer"
                    >
                      Activate Across App
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleVisibility(ds.id, !ds.visibleOnMap)}
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    {ds.visibleOnMap ? <Eye className="w-3.5 h-3.5 text-emerald-600" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                    <span>{ds.visibleOnMap ? 'Visible' : 'Hidden'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleGenerateLayerMap(ds)}
                    disabled={busyId === `map-${ds.id}` || ds.visibleOnMap === false}
                    title={ds.visibleOnMap === false ? 'Layer is hidden — make visible to generate map' : 'Generate Map (.png)'}
                    className="px-2.5 py-1.5 rounded-md border border-sky-700 text-sky-800 dark:text-sky-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>{busyId === `map-${ds.id}` ? 'Rendering...' : 'Map (.png)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateLayerPptx(ds)}
                    disabled={busyId === `pptx-${ds.id}` || ds.visibleOnMap === false}
                    title={ds.visibleOnMap === false ? 'Layer is hidden — make visible to export PPTX' : 'Export PPT (.pptx)'}
                    className="px-2.5 py-1.5 rounded-md border border-indigo-700 text-indigo-800 dark:text-indigo-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Presentation className="w-3.5 h-3.5" />
                    <span>{busyId === `pptx-${ds.id}` ? 'Building...' : 'PPT (.pptx)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportXlsx(ds)}
                    disabled={busyId === `xlsx-${ds.id}`}
                    className="px-2.5 py-1.5 rounded-md border border-emerald-700 text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{busyId === `xlsx-${ds.id}` ? 'Building...' : 'Excel (.xlsx)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportCsv(ds)}
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportGeoJson(ds)}
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>GeoJSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportKml(ds)}
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>KML</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportGpx(ds)}
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>GPX</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteDataset(ds.id)}
                    className="px-2.5 py-1.5 rounded-md border border-rose-200 dark:border-rose-800 text-rose-600 flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
