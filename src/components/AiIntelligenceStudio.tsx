import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  BrainCircuit,
  CheckCircle2,
  Database,
  Download,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  MessageSquare,
  Presentation,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import type {
  AiDataAnalysisResult,
  AiPowerPointContent,
  AiPowerPointSlide,
  CartographicBrandingOptions,
  ClimateObservation,
  ComputedDistrictRisk,
  CustomInterestLayer,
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
import type { NationalSummary, RegionalSummaryRow } from '../gis/riskEngine.ts';
import { generateRiskBufferMapPng } from '../gis/mapGenerator.ts';
import { exportGrmasPowerPointPptx } from '../gis/pptxGenerator.ts';
import { parseMultipleLocalLayerFiles, triggerDownload } from '../gis/importers.ts';
import { CartographicBrandingPanel } from './CartographicBrandingPanel.tsx';
import { MapLayoutConfigPanel } from './MapLayoutConfigPanel.tsx';

interface AiIntelligenceStudioProps {
  token: string;
  activeDataset: DatasetRecord | null;
  datasets: DatasetRecord[];
  onSelectActiveDataset: (id: string | null) => void;
  onSaveDataset?: (ds: DatasetRecord) => Promise<void>;
  summary: NationalSummary;
  computedDistricts: ComputedDistrictRisk[];
  rawDistricts: DistrictFeature[];
  protectedAreas: ProtectedAreaFeature[];
  riverBasins: RiverBasinFeature[];
  regions: RegionalSummaryRow[];
  weights: RiskWeights;
  thresholds: RiskThresholds;
  climateCache: Record<string, ClimateObservation>;
  projects: ProjectAssessment[];
  fieldOps: FieldOperation[];
  waypoints: Waypoint[];
  branding: CartographicBrandingOptions;
  onBrandingChange: (next: CartographicBrandingOptions) => void;
  mapConfig: MapGenerationConfig;
  onMapConfigChange: (next: MapGenerationConfig) => void;
}

type AiDataSourceMode = 'upload' | 'database' | 'combined';

interface UploadedAnalyticalDoc {
  id: string;
  name: string;
  format: string;
  sizeBytes: number;
  recordCount: number;
  excerpt: string;
  uploadedAt: string;
}

interface DatabaseSourceRecord {
  collection: string;
  id: string;
  title: string;
  subtitle: string;
  summary: string;
  updatedAt?: string;
  metrics?: Record<string, unknown>;
}

interface DatabaseSourcesResponse {
  fetchedAt: string;
  summaryCounts: Record<string, number>;
  records: DatabaseSourceRecord[];
}

interface AiChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  model?: string;
}

const AUDIENCE_PRESETS = [
  'Executive Leadership & Board',
  'Technical GIS & Environmental Audit',
  'Field Operations & Compliance Team',
  'Regulatory Authorities (NEMC / TFS / TANAPA / TAWA)',
];

const QUICK_ANALYST_QUESTIONS = [
  'Identify highest-risk grower corridors within 0–5 km of Forest & Game Reserves and recommend immediate compliance actions.',
  'Summarize regional environmental vulnerability differences and prioritize districts for field inspection.',
  'Audit grower count reconciliation across risk categories and highlight spatial buffer exposure.',
];

const QUICK_CHAT_PROMPTS = [
  'Summarize key risk hotspots and buffer violations across my attached files and database records.',
  'Which districts and protected reserves need immediate field inspection within the next 14 days?',
  'Compare uploaded file findings against the fetched workspace database records.',
  'Recommend EUDR compliance and Tanzania CRS (UTM 36S/37S) verification steps for high-risk sites.',
];

const DB_COLLECTION_FILTERS = [
  { id: 'all', label: 'All Collections' },
  { id: 'datasets', label: 'GIS Datasets' },
  { id: 'projects', label: 'Projects' },
  { id: 'fieldOperations', label: 'Field Ops' },
  { id: 'waypoints', label: 'Waypoints' },
  { id: 'complianceCertificates', label: 'Compliance' },
  { id: 'hazards', label: 'Hazards' },
  { id: 'savedRoutes', label: 'Routes' },
  { id: 'climateCache', label: 'Climate' },
];

export const AiIntelligenceStudio: React.FC<AiIntelligenceStudioProps> = ({
  token,
  activeDataset,
  datasets,
  onSelectActiveDataset,
  onSaveDataset,
  summary,
  computedDistricts,
  rawDistricts,
  protectedAreas,
  riverBasins,
  regions,
  weights,
  thresholds,
  climateCache,
  projects,
  fieldOps,
  waypoints,
  branding,
  onBrandingChange,
  mapConfig,
  onMapConfigChange,
}) => {
  const [activeTab, setActiveTab] = useState<'analysis' | 'pptx'>('analysis');
  const [sourceMode, setSourceMode] = useState<AiDataSourceMode>('combined');

  // Upload Files state (GIS Layers + Analytical Text/CSV/JSON Reports)
  const [uploadedStudioDatasets, setUploadedStudioDatasets] = useState<DatasetRecord[]>([]);
  const [uploadedDocs, setUploadedDocs] = useState<UploadedAnalyticalDoc[]>([]);
  const [activeLocalDatasetId, setActiveLocalDatasetId] = useState<string | null>(null);
  const [pendingSidecars, setPendingSidecars] = useState<File[]>([]);
  const [uploadingLayers, setUploadingLayers] = useState(false);
  const [uploadStatusMsg, setUploadStatusMsg] = useState<string | null>(null);
  const [uploadErrorMsg, setUploadErrorMsg] = useState<string | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const aiFileInputRef = useRef<HTMLInputElement | null>(null);
  const aiFolderInputRef = useRef<HTMLInputElement | null>(null);

  // Fetch from Database state
  const [fetchingDb, setFetchingDb] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [dbData, setDbData] = useState<DatabaseSourcesResponse | null>(null);
  const [dbFilterCollection, setDbFilterCollection] = useState<string>('all');
  const [dbSearch, setDbSearch] = useState('');
  const [selectedDbKeys, setSelectedDbKeys] = useState<string[]>([]);

  // Multi-Turn AI Analysis Chat state
  const [chatMessages, setChatMessages] = useState<AiChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  // Structured Data Analysis state
  const [analystPrompt, setAnalystPrompt] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<AiDataAnalysisResult | null>(null);

  // PowerPoint Writer state
  const [audience, setAudience] = useState(AUDIENCE_PRESETS[0]);
  const [slideCount, setSlideCount] = useState(5);
  const [customInstructions, setCustomInstructions] = useState('');
  const [writingDeck, setWritingDeck] = useState(false);
  const [deckError, setDeckError] = useState<string | null>(null);
  const [deckContent, setDeckContent] = useState<AiPowerPointContent | null>(null);
  const [exportingPptx, setExportingPptx] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatMessages, chatSending]);

  useEffect(() => {
    if (token && !dbData && !fetchingDb) {
      void handleFetchFromDatabase();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const combinedDatasets = useMemo(() => {
    const existingIds = new Set(datasets.map((d) => d.id));
    return [...uploadedStudioDatasets.filter((d) => !existingIds.has(d.id)), ...datasets];
  }, [uploadedStudioDatasets, datasets]);

  const effectiveDataset = useMemo(() => {
    if (activeLocalDatasetId) {
      const found = combinedDatasets.find((d) => d.id === activeLocalDatasetId);
      if (found) return found.visibleOnMap === false ? null : found;
    }
    return activeDataset && activeDataset.visibleOnMap !== false ? activeDataset : null;
  }, [activeLocalDatasetId, combinedDatasets, activeDataset]);

  const dbRecordKey = (rec: DatabaseSourceRecord) => `${rec.collection}::${rec.id}`;

  const handleFetchFromDatabase = async () => {
    setFetchingDb(true);
    setDbError(null);
    try {
      const res = await fetch('/api/ai/database-sources', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        setDbError(data.error || 'Failed to fetch database records.');
        return;
      }
      const typed = data as DatabaseSourcesResponse;
      setDbData(typed);
      // Pre-select up to 15 records cleanly if nothing was previously selected
      setSelectedDbKeys((prev) =>
        prev.length > 0 ? prev : typed.records.slice(0, 15).map((r) => `${r.collection}::${r.id}`)
      );
    } catch {
      setDbError('Unable to reach workspace database endpoint.');
    } finally {
      setFetchingDb(false);
    }
  };

  const filteredDbRecords = useMemo(() => {
    if (!dbData) return [];
    const q = dbSearch.trim().toLowerCase();
    return dbData.records.filter((r) => {
      if (dbFilterCollection !== 'all' && r.collection !== dbFilterCollection) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.subtitle.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q) ||
        r.collection.toLowerCase().includes(q)
      );
    });
  }, [dbData, dbFilterCollection, dbSearch]);

  const selectedDbRecords = useMemo(() => {
    if (!dbData) return [];
    const keySet = new Set(selectedDbKeys);
    return dbData.records.filter((r) => keySet.has(`${r.collection}::${r.id}`));
  }, [dbData, selectedDbKeys]);

  const handleUploadAiFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadingLayers(true);
    setUploadErrorMsg(null);
    setUploadStatusMsg(null);
    try {
      const files = Array.from(fileList);

      // Extract bounded analytical previews for readable text/table/json files alongside GIS vector parsing
      const textExtRegex = /\.(txt|md|csv|tsv|json|geojson|log)$/i;
      const newDocs: UploadedAnalyticalDoc[] = [];
      for (const file of files) {
        if (textExtRegex.test(file.name)) {
          try {
            const text = await file.text();
            const lines = text.split(/\r?\n/);
            newDocs.push({
              id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              name: file.name,
              format: file.name.split('.').pop()?.toUpperCase() || 'TEXT',
              sizeBytes: file.size,
              recordCount: lines.filter((l) => l.trim().length > 0).length,
              excerpt: text.slice(0, 3200),
              uploadedAt: new Date().toISOString(),
            });
          } catch {
            // Skip unreadable text excerpt
          }
        }
      }

      const batch = await parseMultipleLocalLayerFiles(
        files,
        pendingSidecars,
        rawDistricts,
        protectedAreas,
        weights,
        thresholds,
        climateCache
      );
      setPendingSidecars(batch.pendingSidecars);

      if (newDocs.length > 0) {
        setUploadedDocs((prev) => {
          const existingNames = new Set(newDocs.map((d) => d.name));
          return [...newDocs, ...prev.filter((d) => !existingNames.has(d.name))];
        });
      }

      if (batch.layers.length === 0 && newDocs.length === 0) {
        setUploadStatusMsg(
          batch.notices.length > 0
            ? batch.notices.join(' ')
            : 'No spatial or readable data detected. Upload .shp (+ .dbf/.shx/.prj), .zip, .geojson, .kml/.kmz, .gpx, .xlsx/.csv, .wkt, .txt, or .md files.'
        );
        return;
      }

      if (batch.layers.length > 0) {
        const now = Date.now();
        const isoNow = new Date().toISOString();
        const palette = ['#7c3aed', '#0891b2', '#be185d', '#b45309', '#1d4ed8', '#047857'];
        const primaryIdx = batch.recommendedPrimaryIndex >= 0 ? batch.recommendedPrimaryIndex : 0;

        const createdDatasets: DatasetRecord[] = batch.layers.map((item, idx) => ({
          id: `ai-layer-${now}-${idx}`,
          name: item.name,
          format: item.preview.format,
          category: item.isShapefile ? 'Boundaries' : 'Custom',
          featureCount: item.preview.validFeatures.length,
          crs: 'EPSG:4326 (WGS84)',
          source: `AI Studio Upload (${item.sourceFormat})`,
          observedDate: isoNow.slice(0, 10),
          uncertaintyNote: item.preview.warnings[0] || 'Validated local spatial layer upload.',
          visibleOnMap: true,
          color: palette[idx % palette.length],
          duplicatesRemoved: item.preview.duplicateCount,
          validationWarnings: item.preview.warnings,
          features: item.preview.validFeatures,
          originalHeaders: item.preview.originalHeaders,
          allPreservedRows: item.preview.allPreservedRows,
          createdAt: isoNow,
        }));

        // Also generate rich attribute & spatial summary docs for binary GIS uploads (.xlsx, .shp, .zip, .kmz, .kml, .gpx, .wkt)
        const layerSummaryDocs: UploadedAnalyticalDoc[] = batch.layers.map((item, idx) => {
          const feats = item.preview.validFeatures;
          const headers = (item.preview.originalHeaders || item.preview.headers || []).slice(0, 20);
          let b05 = 0;
          let b510 = 0;
          let crit = 0;
          let high = 0;
          const regs = new Set<string>();
          const dists = new Set<string>();
          for (const f of feats) {
            const dk = Number(f.properties._grmasProtectedDistKm ?? 999);
            if (dk <= 5) b05++;
            else if (dk <= 10) b510++;
            const rl = String(f.properties._grmasRiskLevel ?? '');
            if (rl === 'Critical') crit++;
            else if (rl === 'High') high++;
            if (f.properties._grmasRegion) regs.add(String(f.properties._grmasRegion));
            if (f.properties._grmasDistrict) dists.add(String(f.properties._grmasDistrict));
          }
          const samples = feats.slice(0, 8).map((f, sIdx) => {
            const nameVal =
              f.properties.grower_name ||
              f.properties.farmer_name ||
              f.properties.site_name ||
              f.properties.name ||
              f.properties.NAME ||
              `Feature ${sIdx + 1}`;
            return `${String(nameVal)} | Dist=${String(f.properties._grmasDistrict || 'TZ')} | Risk=${String(f.properties._grmasRiskScore ?? '?')} (${String(f.properties._grmasRiskLevel ?? '')}) | Nearest=${String(f.properties._grmasNearestProtected || 'N/A')} (${String(f.properties._grmasProtectedDistKm ?? '?')} km)`;
          });
          const excerpt = [
            `Layer: ${item.name} (${item.sourceFormat})`,
            `Detected CRS: ${item.preview.detectedCrs || 'WGS 84'} | Features: ${feats.length}`,
            `Columns (${headers.length}): ${headers.join(', ')}`,
            `Buffers: 0-5km=${b05}, 5-10km=${b510} | Critical=${crit}, High=${high}`,
            `Regions (${regs.size}): ${Array.from(regs).slice(0, 12).join(', ')}`,
            `Districts (${dists.size}): ${Array.from(dists).slice(0, 15).join(', ')}`,
            `Sample Records:\n${samples.join('\n')}`,
          ].join('\n');
          return {
            id: `layer-doc-${now}-${idx}`,
            name: `${item.name} [${item.sourceFormat}]`,
            format: item.preview.format,
            sizeBytes: excerpt.length,
            recordCount: feats.length,
            excerpt: excerpt.slice(0, 3200),
            uploadedAt: isoNow,
          };
        });

        setUploadedDocs((prev) => {
          const existingNames = new Set(layerSummaryDocs.map((d) => d.name));
          return [...layerSummaryDocs, ...prev.filter((d) => !existingNames.has(d.name))];
        });

        const primaryDs = createdDatasets[primaryIdx];
        setUploadedStudioDatasets((prev) => [...createdDatasets, ...prev]);
        setActiveLocalDatasetId(primaryDs.id);
        onSelectActiveDataset(primaryDs.id);

        const existingOverlays = mapConfig.customInterestLayers ?? [];
        const newOverlays: CustomInterestLayer[] = batch.layers.map((item, idx) => ({
          id: `ai-overlay-${now}-${idx}`,
          name: item.name,
          color: palette[(existingOverlays.length + idx) % palette.length],
          enabled: idx === primaryIdx,
          features: item.preview.validFeatures,
          sourceFormat: item.sourceFormat,
          supportingFiles: item.supportingFiles,
          isAutoPrimary: idx === primaryIdx,
          sourceType: 'local',
        }));
        onMapConfigChange({
          ...mapConfig,
          customInterestLayers: [
            ...existingOverlays.map((l) => ({ ...l, isAutoPrimary: false })),
            ...newOverlays,
          ],
          showCenterNames: true,
        });

        if (onSaveDataset) {
          try {
            await onSaveDataset(primaryDs);
          } catch {
            // Keep working seamlessly in-memory if user lacks persistent import permission
          }
        }

        setUploadStatusMsg(
          `Loaded "${primaryDs.name}" (${batch.layers[primaryIdx].sourceFormat} · ${primaryDs.featureCount} features)` +
            (createdDatasets.length > 1 ? ` + ${createdDatasets.length - 1} layer(s)` : '') +
            (newDocs.length > 0 ? ` and ${newDocs.length} reference document(s)` : '') +
            ' for AI Chat, Risk Audit & PowerPoint.'
        );
      } else if (newDocs.length > 0) {
        setUploadStatusMsg(
          `Attached ${newDocs.length} analytical document(s) (${newDocs.map((d) => d.name).join(', ')}) to AI Insights Chat & Analysis.`
        );
      }
    } catch (err) {
      setUploadErrorMsg(err instanceof Error ? err.message : 'Unable to parse uploaded files.');
    } finally {
      setUploadingLayers(false);
    }
  };

  // Assemble grounded payload reflecting active source mode (Upload Files / Fetch from DB / Combined)
  const spatialContextPayload = useMemo(() => {
    let datasetSummary: Record<string, unknown> | null = null;
    let topSites: Array<Record<string, unknown>> = [];

    if (effectiveDataset) {
      const riskCounts = { critical: 0, high: 0, moderate: 0, low: 0 };
      const bufferCounts = { high0to5km: 0, medium5to10km: 0, lowOver10km: 0 };
      const byCategory: Record<string, number> = {};
      const regionSet = new Set<string>();
      const districtSet = new Set<string>();
      let scoreSum = 0;

      for (const f of effectiveDataset.features) {
        const lvl = String(f.properties._grmasRiskLevel ?? 'Low');
        if (lvl === 'Critical') riskCounts.critical++;
        else if (lvl === 'High') riskCounts.high++;
        else if (lvl === 'Moderate') riskCounts.moderate++;
        else riskCounts.low++;

        const distKm = Number(f.properties._grmasProtectedDistKm ?? 999);
        if (distKm <= 5) bufferCounts.high0to5km++;
        else if (distKm <= 10) bufferCounts.medium5to10km++;
        else bufferCounts.lowOver10km++;

        const cat = String(f.properties._grmasProtectedCategory ?? 'Unclassified');
        byCategory[cat] = (byCategory[cat] ?? 0) + 1;

        if (f.properties._grmasRegion) regionSet.add(String(f.properties._grmasRegion));
        if (f.properties._grmasDistrict) districtSet.add(String(f.properties._grmasDistrict));
        scoreSum += Number(f.properties._grmasRiskScore ?? 0);
      }

      const assessedTotal =
        riskCounts.critical + riskCounts.high + riskCounts.moderate + riskCounts.low;

      datasetSummary = {
        name: effectiveDataset.name,
        format: effectiveDataset.format,
        totalFeaturesFed: effectiveDataset.allPreservedRows?.length ?? effectiveDataset.featureCount,
        totalFeaturesAssessed: assessedTotal,
        reconciliationMatch: effectiveDataset.featureCount === assessedTotal,
        meanRiskScore:
          effectiveDataset.features.length > 0
            ? Number((scoreSum / effectiveDataset.features.length).toFixed(1))
            : 0,
        riskCounts,
        bufferCounts,
        nearestProtectedCategoryBreakdown: byCategory,
        regionsDetected: [...regionSet],
        districtsDetected: [...districtSet].slice(0, 30),
        selectedMapAdminLevel: mapConfig.adminLevel,
        selectedLayersOfInterest: mapConfig.includedProtectedCategories,
        uploadedCustomLayers: (mapConfig.customInterestLayers ?? [])
          .filter((l) => l.enabled)
          .map((l) => ({ name: l.name, format: l.sourceFormat || 'Vector', featureCount: l.features.length })),
      };

      topSites = [...effectiveDataset.features]
        .sort(
          (a, b) =>
            Number(b.properties._grmasRiskScore ?? 0) - Number(a.properties._grmasRiskScore ?? 0)
        )
        .slice(0, 20)
        .map((f, idx) => ({
          label: String(
            f.properties.grower_name ||
              f.properties.farmer_name ||
              f.properties.site_name ||
              f.properties.name ||
              f.properties.NAME ||
              f.properties.ADM2_EN ||
              f.properties.station_id ||
              `Site ${idx + 1}`
          ),
          district: String(f.properties._grmasDistrict ?? 'Unknown'),
          region: String(f.properties._grmasRegion ?? 'Unknown'),
          riskScore: Number(f.properties._grmasRiskScore ?? 0),
          riskLevel: String(f.properties._grmasRiskLevel ?? 'Low'),
          nearestProtected: String(f.properties._grmasNearestProtected ?? 'N/A'),
          protectedCategory: String(f.properties._grmasProtectedCategory ?? 'N/A'),
          protectedDistKm: Number(f.properties._grmasProtectedDistKm ?? 0),
          bufferBand: String(f.properties._grmasBufferBand ?? ''),
          dms: String(f.properties.GRMAS_Coordinates_DMS ?? ''),
        }));
    }

    const includeUploads = sourceMode === 'upload' || sourceMode === 'combined';
    const includeDb = sourceMode === 'database' || sourceMode === 'combined';

    return {
      sourceMode,
      datasetSummary,
      nationalSummary: summary,
      regionalSummary: regions.slice(0, 15).map((r) => ({
        region: r.region,
        districtCount: r.districtCount,
        areaKm2: r.areaKm2,
        meanScore: r.meanScore,
        riskLevel: r.riskLevel,
        meanForestPct: r.meanForestPct,
        meanRainfallMm: r.meanRainfallMm,
      })),
      topSites,
      projectsSummary: projects.slice(0, 12).map((p) => ({
        name: p.name,
        sector: p.sector,
        district: p.districtName,
        region: p.regionName,
        bufferKm: p.bufferKm,
        score: p.computedRiskScore,
        riskLevel: p.riskLevel,
        protectedOverlap: p.overlappingParks,
      })),
      thresholds,
      branding: {
        title: branding.title,
        subtitle: branding.subtitle,
        authorName: branding.authorName,
        ownership: branding.ownership,
      },
      uploadedDocuments: includeUploads
        ? uploadedDocs.map((d) => ({
            name: d.name,
            format: d.format,
            sizeBytes: d.sizeBytes,
            recordCount: d.recordCount,
            excerpt: d.excerpt,
          }))
        : [],
      fetchedDatabaseData: includeDb
        ? selectedDbRecords.map((r) => ({
            collection: r.collection,
            id: r.id,
            title: r.title,
            summary: r.summary,
            metrics: r.metrics,
          }))
        : [],
    };
  }, [
    sourceMode,
    effectiveDataset,
    summary,
    regions,
    projects,
    thresholds,
    branding,
    mapConfig,
    uploadedDocs,
    selectedDbRecords,
  ]);

  const handleSendChat = async (overrideMessage?: string) => {
    const msgText = (overrideMessage ?? chatInput).trim();
    if (!msgText || chatSending) return;
    setChatError(null);

    const userMsg: AiChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: msgText,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    if (!overrideMessage) setChatInput('');
    setChatSending(true);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          message: msgText,
          history: chatMessages.map((m) => ({ role: m.role, text: m.text })),
          contextPayload: spatialContextPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setChatError(data.error || 'AI Chat request failed.');
        return;
      }
      const assistantMsg: AiChatMessage = {
        id: `m-${Date.now()}`,
        role: 'model',
        text: String(data.reply || ''),
        timestamp: String(data.generatedAt || new Date().toISOString()),
        model: String(data.model || 'gemini-4-hydrogen'),
      };
      setChatMessages((prev) => [...prev, assistantMsg]);
    } catch {
      setChatError('Unable to reach the TerraNova AI chat server endpoint.');
    } finally {
      setChatSending(false);
    }
  };

  const handleExportChatTranscript = () => {
    if (chatMessages.length === 0) return;
    const lines = [
      `# TerraNova Intelligence™ AI Spatial Analysis Chat Transcript`,
      `Exported: ${new Date().toISOString()}`,
      `Active Scope: ${effectiveDataset ? effectiveDataset.name : 'Tanzania National Baseline'}`,
      `Source Mode: ${sourceMode} | Uploaded Docs: ${uploadedDocs.length} | DB Records: ${selectedDbRecords.length}`,
      '',
      ...chatMessages.map(
        (m) => `### ${m.role === 'user' ? 'Analyst' : `AI Analyst (${m.model || 'Gemini'})`} — ${new Date(m.timestamp).toLocaleString()}\n\n${m.text}\n`
      ),
    ];
    triggerDownload(
      new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }),
      `terranova_ai_chat_${new Date().toISOString().slice(0, 10)}.md`
    );
  };

  const handleRunAiAnalysis = async () => {
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      const res = await fetch('/api/ai/analyze-data', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...spatialContextPayload,
          analystPrompt: analystPrompt.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAnalysisError(data.error || 'AI data analysis service returned an error.');
        return;
      }
      setAnalysisResult(data as AiDataAnalysisResult);
    } catch {
      setAnalysisError('Unable to reach the TerraNova AI analysis server endpoint.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleGenerateAiPptxScript = async () => {
    setWritingDeck(true);
    setDeckError(null);
    setExportStatus(null);
    try {
      const res = await fetch('/api/ai/write-pptx', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...spatialContextPayload,
          audience,
          slideCount,
          customInstructions: customInstructions.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDeckError(data.error || 'AI PowerPoint writing service returned an error.');
        return;
      }
      setDeckContent(data as AiPowerPointContent);
    } catch {
      setDeckError('Unable to reach the TerraNova AI PowerPoint writer endpoint.');
    } finally {
      setWritingDeck(false);
    }
  };

  const updateSlideField = (idx: number, patch: Partial<AiPowerPointSlide>) => {
    setDeckContent((prev) => {
      if (!prev) return prev;
      const nextSlides = prev.slides.map((s, i) => (i === idx ? { ...s, ...patch } : s));
      return { ...prev, slides: nextSlides };
    });
  };

  const handleDownloadAiPptx = async () => {
    if (!deckContent) return;
    setExportingPptx(true);
    setExportStatus(null);
    try {
      const effectiveBranding: CartographicBrandingOptions = {
        ...branding,
        title: deckContent.deckTitle || branding.title,
        subtitle: deckContent.deckSubtitle || branding.subtitle,
      };
      const hasProtectedCats = mapConfig.includedProtectedCategories.length > 0;
      const visibleEffectiveDataset =
        effectiveDataset && effectiveDataset.visibleOnMap !== false ? effectiveDataset : null;
      const { blob: mapPngBlob } = await generateRiskBufferMapPng({
        title: effectiveBranding.title,
        subtitle: effectiveBranding.subtitle,
        branding: effectiveBranding,
        thresholds,
        mapConfig,
        rawDistricts,
        computedDistricts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        riverBasins,
        projects,
        waypoints,
        datasets: visibleEffectiveDataset ? [visibleEffectiveDataset] : [],
        focusDataset: visibleEffectiveDataset,
        showProtectedAreas: hasProtectedCats,
        showProtectedBuffers: hasProtectedCats,
        showDistrictRiskBands: true,
        showRivers: mapConfig.showRivers,
      });

      const pptxBlob = await exportGrmasPowerPointPptx({
        branding: effectiveBranding,
        dataset: visibleEffectiveDataset,
        mapPngBlob,
        summary,
        computedDistricts,
        protectedAreas: hasProtectedCats ? protectedAreas : [],
        thresholds,
        fieldOps,
        projects,
        waypoints,
        aiDeckContent: deckContent,
      });

      const slug = (deckContent.deckTitle || effectiveDataset?.name || 'terranova_ai_presentation')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      triggerDownload(pptxBlob, `${slug}_ai_deck.pptx`);
      setExportStatus(
        `Exported PowerPoint "${slug}_ai_deck.pptx" with ${deckContent.slides.length} AI-authored slides + high-resolution 2880×1980 cartographic map.`
      );
    } catch (err) {
      setDeckError(err instanceof Error ? err.message : 'Failed to package PowerPoint file.');
    } finally {
      setExportingPptx(false);
    }
  };

  const handleDownloadAnalysisBrief = () => {
    if (!analysisResult) return;
    const lines = [
      `TERRANOVA INTELLIGENCE AI SPATIAL INTELLIGENCE BRIEF`,
      `Author: ${branding.authorName || branding.signatureName} | Organization: ${branding.ownership}`,
      `Scope: ${effectiveDataset ? `${effectiveDataset.name} (${effectiveDataset.featureCount} features)` : 'Tanzania National Baseline (All 31 Regions)'}`,
      `Uploaded Reference Docs: ${uploadedDocs.length} | Fetched DB Records Attached: ${selectedDbRecords.length}`,
      `Generated: ${analysisResult.generatedAt}`,
      ``,
      `EXECUTIVE SUMMARY`,
      analysisResult.executiveSummary,
      ``,
      ...(analysisResult.customAnswer
        ? [`DIRECT ANSWER TO ANALYST QUESTION`, analysisResult.customAnswer, ``]
        : []),
      `KEY FINDINGS`,
      ...analysisResult.keyFindings.map(
        (f, i) => `${i + 1}. [${f.severity.toUpperCase()}] ${f.title}\n   ${f.detail}`
      ),
      ``,
      `SPATIAL PATTERNS & CORRIDORS`,
      ...analysisResult.spatialPatterns.map((p) => `- ${p}`),
      ``,
      `PRIORITIZED MITIGATION ACTIONS`,
      ...analysisResult.recommendedActions.map(
        (a, i) => `${i + 1}. [${a.priority}] (${a.timeframe} | ${a.responsibleAgency}) ${a.action}`
      ),
      ``,
      `DATA QUALITY & GROWER RECONCILIATION`,
      analysisResult.dataQualityNotes,
    ];
    triggerDownload(
      new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
      `terranova_ai_spatial_brief_${new Date().toISOString().slice(0, 10)}.txt`
    );
  };

  const severityBadgeClass = (sev: string) => {
    const s = sev.toLowerCase();
    if (s.includes('crit')) return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800';
    if (s.includes('high') || s.includes('immed')) return 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300 border-orange-300 dark:border-orange-800';
    if (s.includes('mod')) return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800';
    return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 text-xs font-mono">
            <BrainCircuit className="w-4 h-4" />
            <span>TerraNova AI Insights · File Upload, Database Fetch &amp; Interactive Chat</span>
          </div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white mt-0.5">
            AI Spatial Insights, Analysis Chat &amp; Executive PowerPoint Writer
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Choose to upload spatial/analytical files or fetch live records directly from the workspace database, then chat interactively or run structured risk audits and export PowerPoint decks.
          </p>
        </div>

        {/* Scope Selector & Mode Switch */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={effectiveDataset?.id ?? 'national'}
            onChange={(e) => {
              const val = e.target.value === 'national' ? null : e.target.value;
              setActiveLocalDatasetId(val);
              onSelectActiveDataset(val);
            }}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 max-w-[260px]"
          >
            <option value="national">Scope: Tanzania National Baseline (All 31 Regions)</option>
            {combinedDatasets.map((ds) => (
              <option key={ds.id} value={ds.id}>
                Scope: {ds.name} ({ds.format} · {ds.featureCount} features)
              </option>
            ))}
          </select>

          <div className="flex items-center p-1 rounded-lg bg-slate-200/80 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('analysis')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === 'analysis'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>AI Insights &amp; Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pptx')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                activeTab === 'pptx'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Presentation className="w-3.5 h-3.5" />
              <span>AI PowerPoint Writer</span>
            </button>
          </div>
        </div>
      </div>

      {/* Data Input Source Chooser: Upload Files OR Fetch from Database OR Combined */}
      <div className="p-4 rounded-xl border border-emerald-200/90 dark:border-emerald-900/60 bg-white/95 dark:bg-slate-900/95 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span>AI Analysis Data Sources (Upload Files or Fetch from Database)</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Select uploaded GIS/tabular/text files, live fetched workspace database collections, or combine both for deeper AI reasoning.
            </p>
          </div>

          <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0">
            {(
              [
                { id: 'upload', label: 'Upload Files', icon: Upload },
                { id: 'database', label: 'Fetch from Database', icon: Database },
                { id: 'combined', label: 'Combined (Files + DB)', icon: Sparkles },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = sourceMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSourceMode(m.id);
                    if ((m.id === 'database' || m.id === 'combined') && !dbData && !fetchingDb) {
                      void handleFetchFromDatabase();
                    }
                  }}
                  className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md flex items-center gap-1.5 cursor-pointer ${
                    active
                      ? 'bg-emerald-800 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* UPLOAD FILES SECTION */}
        {(sourceMode === 'upload' || sourceMode === 'combined') && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDraggingFiles(true);
            }}
            onDragLeave={() => setDraggingFiles(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDraggingFiles(false);
              void handleUploadAiFiles(e.dataTransfer.files);
            }}
            className={`p-3.5 rounded-lg border transition-colors space-y-3 ${
              draggingFiles
                ? 'border-emerald-600 bg-emerald-50/90 dark:bg-emerald-950/50'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60'
            }`}
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Upload Spatial Layers &amp; Analytical Reports
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Accepts GIS (<span className="font-mono">.shp/.dbf/.shx/.prj, .zip, .geojson, .kml/.kmz, .gpx, .xlsx, .csv, .wkt</span>) and reference docs (<span className="font-mono">.txt, .md, .json, .log</span>) with automatic Tanzania CRS detection.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={uploadingLayers}
                  onClick={() => aiFileInputRef.current?.click()}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {uploadingLayers ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{uploadingLayers ? 'Parsing Files...' : 'Upload Files (All Formats)'}</span>
                </button>

                <button
                  type="button"
                  disabled={uploadingLayers}
                  onClick={() => aiFolderInputRef.current?.click()}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-slate-700 text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Select SHP Folder</span>
                </button>

                <input
                  ref={aiFileInputRef}
                  type="file"
                  multiple
                  accept=".shp,.dbf,.shx,.prj,.cpg,.sbn,.sbx,.qpj,.xml,.fix,.zip,.geojson,.json,.kml,.kmz,.gpx,.csv,.tsv,.txt,.md,.log,.xlsx,.xls,.wkt"
                  onChange={(e) => {
                    void handleUploadAiFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <input
                  ref={aiFolderInputRef}
                  type="file"
                  multiple
                  {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                  onChange={(e) => {
                    void handleUploadAiFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </div>
            </div>

            {pendingSidecars.length > 0 && (
              <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
                <span>
                  Staged Shapefile sidecars ({pendingSidecars.map((f) => f.name).slice(0, 4).join(', ')}) — add matching <strong>.shp</strong> file.
                </span>
                <button
                  type="button"
                  onClick={() => aiFileInputRef.current?.click()}
                  className="px-2 py-0.5 rounded bg-amber-700 text-white text-[10px] font-semibold cursor-pointer"
                >
                  Add .shp
                </button>
              </div>
            )}

            {uploadStatusMsg && (
              <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                <span>{uploadStatusMsg}</span>
              </div>
            )}

            {uploadErrorMsg && (
              <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-[11px] text-rose-800 dark:text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{uploadErrorMsg}</span>
              </div>
            )}

            {(uploadedStudioDatasets.length > 0 || uploadedDocs.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {uploadedStudioDatasets.map((ds) => {
                  const isSelected = effectiveDataset?.id === ds.id;
                  return (
                    <div
                      key={ds.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] ${
                        isSelected
                          ? 'bg-emerald-800 text-white border-emerald-800 font-semibold'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveLocalDatasetId(ds.id);
                          onSelectActiveDataset(ds.id);
                        }}
                        className="cursor-pointer truncate max-w-[200px]"
                      >
                        Layer: {ds.name} ({ds.format} · {ds.featureCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUploadedStudioDatasets((prev) => prev.filter((x) => x.id !== ds.id));
                          if (activeLocalDatasetId === ds.id) setActiveLocalDatasetId(null);
                        }}
                        title="Remove uploaded layer"
                        className="opacity-75 hover:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
                {uploadedDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-[11px] text-indigo-900 dark:text-indigo-200"
                  >
                    <FileText className="w-3 h-3 shrink-0" />
                    <span className="truncate max-w-[180px]">
                      Doc: {doc.name} ({doc.recordCount} lines)
                    </span>
                    <button
                      type="button"
                      onClick={() => setUploadedDocs((prev) => prev.filter((d) => d.id !== doc.id))}
                      title="Remove uploaded document"
                      className="opacity-75 hover:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* FETCH FROM DATABASE SECTION */}
        {(sourceMode === 'database' || sourceMode === 'combined') && (
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Database className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>Fetch Live Data &amp; Spatial Collections from Workspace Database</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Pull datasets, project assessments, field ops, GPS waypoints, compliance certificates, hazards, and climate logs directly into AI Chat &amp; Analysis.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={fetchingDb}
                  onClick={() => void handleFetchFromDatabase()}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-sky-700 hover:bg-sky-800 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {fetchingDb ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  <span>{fetchingDb ? 'Fetching Database...' : dbData ? 'Refresh from Database' : 'Fetch from Database'}</span>
                </button>
              </div>
            </div>

            {dbError && (
              <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-[11px] text-rose-800 dark:text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{dbError}</span>
              </div>
            )}

            {dbData && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {DB_COLLECTION_FILTERS.map((f) => {
                      const count =
                        f.id === 'all'
                          ? dbData.records.length
                          : dbData.records.filter((r) => r.collection === f.id).length;
                      const active = dbFilterCollection === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setDbFilterCollection(f.id)}
                          className={`px-2 py-1 text-[10px] font-medium rounded border cursor-pointer ${
                            active
                              ? 'bg-sky-700 text-white border-sky-700'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {f.label} ({count})
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={dbSearch}
                        onChange={(e) => setDbSearch(e.target.value)}
                        placeholder="Filter DB records..."
                        className="pl-7 pr-2.5 py-1 text-[11px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white w-44"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const visibleKeys = filteredDbRecords.map(dbRecordKey);
                        setSelectedDbKeys((prev) => Array.from(new Set([...prev, ...visibleKeys])));
                      }}
                      className="px-2 py-1 text-[10px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Select Visible
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedDbKeys([])}
                      className="px-2 py-1 text-[10px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Clear ({selectedDbKeys.length})
                    </button>
                  </div>
                </div>

                {filteredDbRecords.length === 0 ? (
                  <div className="p-3 text-center text-[11px] text-slate-500 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                    No database records match the active filter.
                  </div>
                ) : (
                  <div className="max-h-52 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2 pr-1">
                    {filteredDbRecords.map((rec) => {
                      const key = dbRecordKey(rec);
                      const checked = selectedDbKeys.includes(key);
                      const isDatasetRecord = rec.collection === 'datasets' && datasets.some((d) => d.id === rec.id);
                      const isActiveScope = effectiveDataset?.id === rec.id;
                      return (
                        <div
                          key={key}
                          className={`p-2 rounded-lg border text-[11px] flex items-start justify-between gap-2 ${
                            checked
                              ? 'border-sky-500/80 bg-sky-50/70 dark:bg-sky-950/30'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                          }`}
                        >
                          <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedDbKeys((prev) =>
                                  e.target.checked ? [...prev, key] : prev.filter((k) => k !== key)
                                );
                              }}
                              className="mt-0.5 accent-sky-700"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-white truncate">
                                <span className="font-mono text-[10px] uppercase text-sky-700 dark:text-sky-400 mr-1.5">
                                  [{rec.collection}]
                                </span>
                                {rec.title}
                              </div>
                              <div className="text-[10px] text-slate-500 truncate">{rec.subtitle}</div>
                              <div className="text-[10px] text-slate-600 dark:text-slate-300 line-clamp-2 mt-0.5">
                                {rec.summary}
                              </div>
                            </div>
                          </label>
                          {isDatasetRecord && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveLocalDatasetId(null);
                                onSelectActiveDataset(rec.id);
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold shrink-0 cursor-pointer ${
                                isActiveScope
                                  ? 'bg-emerald-800 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-emerald-700 hover:text-white'
                              }`}
                            >
                              {isActiveScope ? 'Active Scope' : 'Activate'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="text-[10px] text-slate-500 flex items-center justify-between">
                  <span>Last synced from workspace database: {new Date(dbData.fetchedAt).toLocaleString()}</span>
                  <span className="font-mono font-semibold text-sky-700 dark:text-sky-400">
                    {selectedDbRecords.length} database record(s) attached to AI Context
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Grounded Data Snapshot Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
          <div className="text-slate-500">Active Spatial Scope</div>
          <div className="font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
            {effectiveDataset ? effectiveDataset.name : 'National Baseline (Tanzania)'}
          </div>
          <div className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
            {effectiveDataset
              ? `${effectiveDataset.featureCount.toLocaleString()} features (${effectiveDataset.format})`
              : `${summary.totalDistricts} districts · 31 regions`}
          </div>
        </div>
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
          <div className="text-slate-500">Uploaded Files Attached</div>
          <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
            {uploadedStudioDatasets.length} GIS Layer(s) · {uploadedDocs.length} Doc(s)
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {sourceMode === 'database' ? 'Paused (DB-only mode)' : 'Included in AI reasoning'}
          </div>
        </div>
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
          <div className="text-slate-500">Database Records Attached</div>
          <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
            {selectedDbRecords.length} Selected · {projects.length} Projects
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {sourceMode === 'upload' ? 'Paused (Upload-only mode)' : 'Live workspace database'}
          </div>
        </div>
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
          <div className="text-slate-500">Thresholds &amp; Rank</div>
          <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums truncate">
            Mod≥{thresholds.moderateMin} High≥{thresholds.highMin} Crit≥{thresholds.criticalMin}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {mapConfig.adminLevel} · {waypoints.length} Waypoints
          </div>
        </div>
      </div>

      {/* TAB 1: AI INSIGHTS CHAT + STRUCTURED RISK AUDIT */}
      {activeTab === 'analysis' && (
        <div className="space-y-5">
          {/* Interactive Multi-Turn AI Analysis Chat */}
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-white/95 dark:bg-slate-900/95 overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-950/60">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Interactive AI Spatial &amp; Database Analysis Chat
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Ask follow-up questions over your uploaded files ({uploadedStudioDatasets.length + uploadedDocs.length}) and fetched database records ({selectedDbRecords.length}).
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {chatMessages.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleExportChatTranscript}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Export Chat (.md)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setChatMessages([]);
                        setChatError(null);
                      }}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Clear Chat
                    </button>
                  </>
                )}
              </div>
            </div>

            <div
              ref={chatScrollRef}
              className="p-4 space-y-3 max-h-[420px] min-h-[220px] overflow-y-auto bg-slate-50/40 dark:bg-slate-950/40"
            >
              {chatMessages.length === 0 ? (
                <div className="space-y-3 py-4">
                  <div className="text-center text-xs text-slate-500">
                    Start an analytical conversation grounded in your active Tanzania GIS layers, uploaded files, and workspace database.
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-w-3xl mx-auto">
                    {QUICK_CHAT_PROMPTS.map((q, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => void handleSendChat(q)}
                        className="text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-500 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer transition-colors"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                chatMessages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-start gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      {!isUser && (
                        <div className="w-7 h-7 rounded-lg bg-emerald-800 text-white flex items-center justify-center shrink-0 mt-0.5">
                          <Bot className="w-4 h-4" />
                        </div>
                      )}
                      <div
                        className={`max-w-[82%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                          isUser
                            ? 'bg-emerald-800 text-white'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <div>{msg.text}</div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5">
                          <span
                            className={`text-[10px] ${
                              isUser ? 'text-emerald-200' : 'text-slate-400'
                            }`}
                          >
                            {new Date(msg.timestamp).toLocaleTimeString()}
                            {msg.model ? ` · ${msg.model}` : ''}
                          </span>
                          {!isUser && (
                            <button
                              type="button"
                              onClick={() => {
                                setCustomInstructions(msg.text.slice(0, 1100));
                                setActiveTab('pptx');
                              }}
                              className="text-[10px] font-medium text-indigo-700 dark:text-indigo-400 hover:underline cursor-pointer"
                            >
                              Use in PowerPoint Writer →
                            </button>
                          )}
                        </div>
                      </div>
                      {isUser && (
                        <div className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                          <UserIcon className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {chatSending && (
                <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analyzing attached GIS layers, files &amp; database records...</span>
                </div>
              )}
            </div>

            {chatError && (
              <div className="mx-4 my-2 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{chatError}</span>
              </div>
            )}

            <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-end gap-2">
              <textarea
                rows={2}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendChat();
                  }
                }}
                placeholder="Ask AI about uploaded files, fetched database records, protected-reserve buffers, Tanzania CRS coordinates, or field mitigation plans... (Enter to send)"
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600 resize-none"
              />
              <button
                type="button"
                onClick={() => void handleSendChat()}
                disabled={chatSending || !chatInput.trim()}
                className="px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              >
                {chatSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>Send</span>
              </button>
            </div>
          </div>

          {/* Structured Risk Audit Generator */}
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-900 dark:text-white mb-1.5">
                Structured Risk Audit Prompt (Optional — Leave blank for comprehensive multi-source audit report)
              </label>
              <textarea
                rows={2}
                value={analystPrompt}
                onChange={(e) => setAnalystPrompt(e.target.value)}
                placeholder="e.g. Which districts and forest reserve corridors hold the highest concentration of 0–5 km High Risk growers, and what phased mitigation plan should TFS and field officers prioritize?"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 mr-1">Quick Audit Prompts:</span>
              {QUICK_ANALYST_QUESTIONS.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setAnalystPrompt(q)}
                  className="px-2.5 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-emerald-500 text-slate-700 dark:text-slate-300 cursor-pointer text-left"
                >
                  {q.slice(0, 62)}…
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-[11px] text-slate-500">
                Synthesizes structured Executive Summary, Key Findings, Spatial Patterns, and Prioritized Action Plan across all active sources.
              </div>
              <div className="flex items-center gap-2">
                {analysisResult && (
                  <button
                    type="button"
                    onClick={handleDownloadAnalysisBrief}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Brief (.txt)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleRunAiAnalysis()}
                  disabled={analyzing}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  <span>{analyzing ? 'Generating Structured Risk Audit...' : 'Run Structured Risk Audit'}</span>
                </button>
              </div>
            </div>

            {analysisError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{analysisError}</span>
              </div>
            )}
          </div>

          {analysisResult && (
            <div className="space-y-4">
              {/* Executive Summary */}
              <div className="p-5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-white/95 dark:bg-slate-900/95 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <FileText className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <span>Executive Spatial Intelligence Summary</span>
                  </h2>
                  <span className="text-[11px] font-mono text-slate-400">
                    {analysisResult.model} · {new Date(analysisResult.generatedAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                  {analysisResult.executiveSummary}
                </p>

                {analysisResult.customAnswer && (
                  <div className="p-3.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-1">
                    <div className="text-[11px] font-semibold text-emerald-900 dark:text-emerald-300">
                      Direct Synthesis &amp; Answer
                    </div>
                    <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                      {analysisResult.customAnswer}
                    </p>
                  </div>
                )}

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">
                  <strong className="text-slate-900 dark:text-white">Data Quality &amp; Reconciliation: </strong>
                  {analysisResult.dataQualityNotes}
                </div>
              </div>

              {/* Key Findings & Spatial Patterns */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Key Risk Findings ({analysisResult.keyFindings.length})
                  </h3>
                  <div className="space-y-2.5">
                    {analysisResult.keyFindings.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white">
                            {item.title}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded border ${severityBadgeClass(item.severity)}`}
                          >
                            {item.severity}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {item.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Detected Spatial &amp; Corridor Patterns
                  </h3>
                  <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                    {analysisResult.spatialPatterns.map((pattern, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="w-5 h-5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-mono text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <span className="leading-relaxed">{pattern}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Prioritized Actions */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Recommended Mitigation &amp; Field Action Plan
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="text-left py-2 pr-3 font-medium">Priority</th>
                        <th className="text-left py-2 px-3 font-medium">Timeframe</th>
                        <th className="text-left py-2 px-3 font-medium">Responsible Agency</th>
                        <th className="text-left py-2 pl-3 font-medium">Action Directive</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {analysisResult.recommendedActions.map((act, idx) => (
                        <tr key={idx}>
                          <td className="py-2 pr-3">
                            <span
                              className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded border ${severityBadgeClass(act.priority)}`}
                            >
                              {act.priority}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-mono whitespace-nowrap">{act.timeframe}</td>
                          <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                            {act.responsibleAgency}
                          </td>
                          <td className="py-2 pl-3 text-slate-600 dark:text-slate-300">{act.action}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: AI POWERPOINT WRITER & EXPORT */}
      {activeTab === 'pptx' && (
        <div className="space-y-5">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Target Presentation Audience
                </label>
                <select
                  value={audience}
                  onChange={(e) => setAudience(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  {AUDIENCE_PRESETS.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  AI Narrative Slides (Plus Cover, Map &amp; Data Tables)
                </label>
                <select
                  value={slideCount}
                  onChange={(e) => setSlideCount(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                >
                  <option value={4}>4 AI Narrative Slides</option>
                  <option value={5}>5 AI Narrative Slides</option>
                  <option value={6}>6 AI Narrative Slides</option>
                  <option value={7}>7 AI Narrative Slides</option>
                  <option value={8}>8 AI Narrative Slides</option>
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => void handleGenerateAiPptxScript()}
                  disabled={writingDeck}
                  className="w-full py-2 px-4 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {writingDeck ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>
                    {writingDeck ? 'AI Writing Presentation Slides...' : 'Write AI PowerPoint Slides'}
                  </span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Custom Author Guidance / Key Messaging (Optional)
              </label>
              <textarea
                rows={2}
                value={customInstructions}
                onChange={(e) => setCustomInstructions(e.target.value)}
                placeholder="e.g. Emphasize grower count reconciliation, highlight 0–5 km Forest Reserve buffer compliance, and include an actionable Q3 budget recommendation."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>

            {deckError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{deckError}</span>
              </div>
            )}

            {exportStatus && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                <span>{exportStatus}</span>
              </div>
            )}
          </div>

          {/* Branding & Map Layout Controls for the Embedded High-Res Map Slide */}
          <CartographicBrandingPanel
            branding={branding}
            onChange={onBrandingChange}
            compact
          />
          <MapLayoutConfigPanel
            config={mapConfig}
            onChange={onMapConfigChange}
            districts={rawDistricts}
            protectedAreas={protectedAreas}
            weights={weights}
            thresholds={thresholds}
            climateCache={climateCache}
            title="Embedded PowerPoint Map Layout, Admin Level & Layers of Interest"
          />

          {/* Editable AI Slide Deck Preview & Download */}
          {deckContent && (
            <div className="p-5 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white/95 dark:bg-slate-900/95 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex-1 space-y-1">
                  <input
                    type="text"
                    value={deckContent.deckTitle}
                    onChange={(e) =>
                      setDeckContent((prev) => (prev ? { ...prev, deckTitle: e.target.value } : prev))
                    }
                    className="w-full text-sm font-semibold bg-transparent border-b border-transparent focus:border-indigo-500 text-slate-900 dark:text-white focus:outline-none"
                  />
                  <input
                    type="text"
                    value={deckContent.deckSubtitle}
                    onChange={(e) =>
                      setDeckContent((prev) =>
                        prev ? { ...prev, deckSubtitle: e.target.value } : prev
                      )
                    }
                    className="w-full text-xs bg-transparent border-b border-transparent focus:border-indigo-500 text-slate-500 dark:text-slate-400 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleGenerateAiPptxScript()}
                    disabled={writingDeck}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${writingDeck ? 'animate-spin' : ''}`} />
                    <span>Regenerate</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadAiPptx()}
                    disabled={exportingPptx}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {exportingPptx ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Presentation className="w-4 h-4" />
                    )}
                    <span>
                      {exportingPptx
                        ? 'Building PowerPoint (.pptx)...'
                        : 'Download Complete AI PowerPoint (.pptx)'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/70 text-xs text-slate-700 dark:text-slate-300">
                <strong className="text-indigo-900 dark:text-indigo-300">Executive Narrative Arc: </strong>
                {deckContent.executiveNarrative}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {deckContent.slides.map((slide, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 font-mono text-[10px] font-semibold">
                        AI SLIDE {idx + 1}
                      </span>
                      <input
                        type="text"
                        value={slide.calloutMetric}
                        onChange={(e) => updateSlideField(idx, { calloutMetric: e.target.value })}
                        className="px-2 py-0.5 text-[11px] font-mono font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded text-right max-w-[210px]"
                      />
                    </div>

                    <input
                      type="text"
                      value={slide.slideTitle}
                      onChange={(e) => updateSlideField(idx, { slideTitle: e.target.value })}
                      className="w-full font-semibold text-sm text-slate-900 dark:text-white bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700"
                    />

                    <input
                      type="text"
                      value={slide.keyTakeaway}
                      onChange={(e) => updateSlideField(idx, { keyTakeaway: e.target.value })}
                      className="w-full text-[11px] font-medium text-emerald-800 dark:text-emerald-300 bg-white dark:bg-slate-900 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700"
                    />

                    <div className="space-y-1">
                      {slide.bullets.map((b, bIdx) => (
                        <input
                          key={bIdx}
                          type="text"
                          value={b}
                          onChange={(e) => {
                            const nextBullets = [...slide.bullets];
                            nextBullets[bIdx] = e.target.value;
                            updateSlideField(idx, { bullets: nextBullets });
                          }}
                          className="w-full text-[11px] text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-800"
                        />
                      ))}
                    </div>

                    <div>
                      <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
                        Presenter Speaker Notes
                      </div>
                      <textarea
                        rows={2}
                        value={slide.speakerNotes}
                        onChange={(e) => updateSlideField(idx, { speakerNotes: e.target.value })}
                        className="w-full text-[11px] text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
