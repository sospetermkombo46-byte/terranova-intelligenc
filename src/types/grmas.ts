export type WorkspaceId = 'national' | 'projects' | 'field';

export type ModuleId =
  | 'national-intelligence'
  | 'gis-maps'
  | 'spatial-lab'
  | 'areas-of-interest'
  | 'change-detection'
  | 'project-assessment'
  | 'environmental-monitoring'
  | 'risk-assessment'
  | 'data-import'
  | 'dataset-manager'
  | 'polygon-boundary'
  | 'ai-studio'
  | 'gps-validation'
  | 'field-operations'
  | 'waypoints'
  | 'calendar'
  | 'reports-exports'
  | 'system-health';

export type RiskLevel = 'Low' | 'Moderate' | 'High' | 'Critical';

export type BufferRiskTier = 'High Risk' | 'Medium Risk' | 'Low Risk';

export interface BufferZoneBand {
  tier: BufferRiskTier;
  rangeLabel: string;
  innerKm: number;
  outerKm: number;
  ringAreaKm2: number;
  color: string;
  overlappingParks: string[];
  intersectingDistricts: string[];
}

export interface RiskWeights {
  floodRisk: number;
  droughtRisk: number;
  forestDegradation: number;
  agriculturalVulnerability: number;
  waterStress: number;
  protectedAreaPressure: number;
}

export interface RiskThresholds {
  moderateMin: number;
  highMin: number;
  criticalMin: number;
}

export interface EnvironmentalIndicators {
  floodRisk: number; // 0-100
  droughtRisk: number; // 0-100
  forestDegradation: number; // 0-100
  agriculturalVulnerability: number; // 0-100
  waterStress: number; // 0-100
  protectedAreaPressure: number; // 0-100
  ndviMean: number; // 0.0 - 1.0
  forestCoverPct: number; // 0-100
  meanAnnualRainMm: number;
  meanTempC: number;
  populationEst: number;
  uncertaintyPct: number;
}

export interface DistrictFeatureProperties {
  id: string;
  region: string;
  district: string;
  zone: string;
  source: string;
  baselineYear: number;
  indicators: EnvironmentalIndicators;
}

export interface GeoPolygonGeometry {
  type: 'Polygon';
  coordinates: number[][][];
}

export interface GeoPointGeometry {
  type: 'Point';
  coordinates: [number, number];
}

export interface GeoLineGeometry {
  type: 'LineString';
  coordinates: number[][];
}

export type GeoGeometry = GeoPolygonGeometry | GeoPointGeometry | GeoLineGeometry;

export interface DistrictFeature {
  type: 'Feature';
  properties: DistrictFeatureProperties;
  geometry: GeoPolygonGeometry;
}

export type ProtectedFeatureCategory =
  | 'National Park'
  | 'Forest Reserve'
  | 'Game Reserve'
  | 'Conservation Area'
  | 'Ramsar Wetland'
  | 'Marine Park';

export interface ProtectedAreaFeature {
  type: 'Feature';
  properties: {
    id: string;
    name: string;
    featureCategory: ProtectedFeatureCategory;
    designation: string;
    iucnCategory: string;
    establishedYear: number;
    source: string;
  };
  geometry: GeoPolygonGeometry;
}

export interface RiverBasinFeature {
  type: 'Feature';
  properties: {
    id: string;
    name: string;
    basinAuthority: string;
    lengthKm: number;
    seasonalFlowRisk: number;
  };
  geometry: GeoLineGeometry;
}

export interface ComputedDistrictRisk {
  id: string;
  region: string;
  district: string;
  zone: string;
  areaKm2: number;
  perimeterKm: number;
  centroid: [number, number]; // [lat, lon]
  utmZone: string;
  compositeScore: number; // 0-100
  riskLevel: RiskLevel;
  dominantDriver: keyof RiskWeights;
  indicators: EnvironmentalIndicators;
  liveClimate?: ClimateObservation;
  dataQualityScore: number;
}

export interface ClimateObservation {
  districtId: string;
  temperatureC: number;
  precipitationMm: number;
  soilMoisture: number;
  windSpeedKmh: number;
  observedAt: string;
  fetchedAt: string;
  source: string;
  fromCache: boolean;
}

export interface Waypoint {
  id: string;
  name: string;
  category: 'Hydrology' | 'Forestry' | 'Hazard' | 'Sampling' | 'Infrastructure';
  lat: number;
  lon: number;
  elevationM: number;
  districtId: string;
  districtName: string;
  regionName: string;
  notes: string;
  verified: boolean;
  createdAt: string;
  createdBy: string;
}

export interface FieldOperation {
  id: string;
  title: string;
  districtId: string;
  districtName: string;
  regionName: string;
  leadOfficer: string;
  category: 'Flood Survey' | 'Forest Patrol' | 'Water Quality' | 'Soil Audit' | 'Boundary Verification';
  status: 'Planned' | 'In Progress' | 'Completed' | 'Flagged';
  lat: number;
  lon: number;
  observationSummary: string;
  severity: RiskLevel;
  recordedAt: string;
}

export interface ProjectAssessment {
  id: string;
  name: string;
  clientOrAgency: string;
  sector: 'Watershed' | 'Forestry' | 'Agriculture' | 'Infrastructure' | 'Conservation';
  lat: number;
  lon: number;
  bufferKm: number;
  districtId: string;
  districtName: string;
  regionName: string;
  computedRiskScore: number;
  riskLevel: RiskLevel;
  protectedAreaOverlap: boolean;
  overlappingParks: string[];
  mitigationNotes: string;
  status: 'Draft' | 'Active' | 'Reviewed';
  createdAt: string;
  deletedAt?: string;
  deletedBy?: string;
}

export interface DatasetFeature {
  type: 'Feature';
  properties: Record<string, string | number | boolean | null>;
  geometry: GeoGeometry;
}

export interface DatasetRecord {
  id: string;
  name: string;
  format: 'CSV' | 'Excel' | 'GeoJSON' | 'Shapefile' | 'KML' | 'KMZ' | 'GPX' | 'WKT' | 'Baseline';
  category: 'Hazard' | 'Boundaries' | 'Hydrology' | 'Forestry' | 'Field Survey' | 'Custom';
  featureCount: number;
  crs: string;
  source: string;
  observedDate: string;
  uncertaintyNote: string;
  visibleOnMap: boolean;
  color: string;
  duplicatesRemoved: number;
  validationWarnings: string[];
  features: DatasetFeature[];
  originalHeaders?: string[];
  allPreservedRows?: Array<Record<string, string | number | boolean | null>>;
  createdAt: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  type: 'Field Mission' | 'Data Sync' | 'Risk Audit' | 'Report Deadline';
  districtName: string;
  assignedTo: string;
  status: 'Scheduled' | 'Done';
  notes: string;
}

export interface SecurityLogEntry {
  id: string;
  timestamp: string;
  category: 'AUTH' | 'NETWORK' | 'DATA' | 'SECURITY';
  severity: 'INFO' | 'WARN' | 'ALERT';
  actor: string;
  message: string;
}

export interface UserPermissions {
  canImportData: boolean;
  canExportReports: boolean;
  canEditProjects: boolean;
  canDeleteRecords: boolean;
  canManageTemplates: boolean;
  canUseAiStudio: boolean;
  canChangeSettings: boolean;
  canDownloadAppBuilds?: boolean;
}

export interface UserAccount {
  id: string;
  username: string;
  fullName: string;
  role: 'Administrator' | 'GIS Analyst' | 'Field Officer' | 'Viewer';
  email?: string;
  isOwner?: boolean;
  active?: boolean;
  allowedModules?: ModuleId[];
  permissions?: UserPermissions;
  channelIds?: string[];
  createdBy?: string;
  createdAt: string;
}

export interface UserInviteRecord {
  id: string;
  token: string;
  fullName: string;
  email?: string;
  suggestedUsername?: string;
  role: 'GIS Analyst' | 'Field Officer' | 'Viewer';
  allowedModules: ModuleId[];
  permissions: UserPermissions;
  channelIds?: string[];
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
  usedByUsername?: string;
  revoked?: boolean;
}

export type TeamChannelRole = 'Owner' | 'Member' | 'Guest';

export interface TeamChannelMember {
  userId: string;
  role: TeamChannelRole;
  addedAt: string;
  addedBy: string;
}

export interface TeamChannelMessage {
  id: string;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

export interface TeamChannel {
  id: string;
  name: string;
  description: string;
  privacy: 'standard' | 'private';
  sectorTag: string;
  allowedModules: ModuleId[];
  permissions: UserPermissions;
  members: TeamChannelMember[];
  messages: TeamChannelMessage[];
  isDefault?: boolean;
  createdBy: string;
  createdAt: string;
}

export type OfficialLayerKey = 'tza-districts' | 'tza-forest-reserves' | 'tza-game-reserves';

export interface LockedShapefileArchiveRecord {
  archiveId: string;
  layerKey: OfficialLayerKey;
  version: number;
  label: string;
  sourceName: string;
  sourceUrl: string;
  featureCount: number;
  sha256: string;
  archivedAt: string;
  archivedBy: string;
  locked: true;
  immutable: true;
  byteSize: number;
  note: string;
}

export interface OfficialLayerStatusRecord {
  layerKey: OfficialLayerKey;
  label: string;
  sourceName: string;
  sourceUrl: string;
  portalUrl: string;
  activeVersion: number;
  featureCount: number;
  lastSyncedAt: string | null;
  sha256: string | null;
  isLiveSynced: boolean;
  upstreamDate: string | null;
}

export interface OfficialLayersStatusResponse {
  layers: OfficialLayerStatusRecord[];
  lockedVault: LockedShapefileArchiveRecord[];
  vaultDirectory: string;
}

export interface AoiContributionRecord {
  id: string;
  areaId: string;
  areaName: string;
  kind: 'photo' | 'video' | 'document';
  title: string;
  caption: string;
  category: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  uploadedAt: string;
  downloadUrl: string;
  externalUrl?: string;
  embedUrl?: string;
  thumbnailUrl?: string;
  verifiedMedia?: boolean;
}

export type AdminRankLevel = 'National' | 'Regional' | 'Regional+District' | 'District' | 'Ward';

export type MapZoomMode = 'highest' | 'national';

export type MapAnalysisCategoryMode = 'combined' | ProtectedFeatureCategory;

export interface CustomInterestLayer {
  id: string;
  name: string;
  color: string;
  enabled: boolean;
  features: DatasetFeature[];
  sourceFormat?: string;
  supportingFiles?: string[];
  isAutoPrimary?: boolean;
  sourceType?: 'local' | 'link';
}

export type RegionColorPaletteId =
  | 'cartographic-atlas'
  | 'earth-muted'
  | 'executive-pastel'
  | 'vivid-distinct';

export interface PolygonSymbologyConfig {
  fillColor: string;
  strokeColor: string;
  fillOpacity: number;
  strokeWidth: number;
  dashPattern: 'solid' | 'dashed' | 'dotted';
  showVertices: boolean;
}

export interface MapGenerationConfig {
  includedProtectedCategories: ProtectedFeatureCategory[];
  adminLevel: AdminRankLevel;
  zoomMode: MapZoomMode;
  showGrid: boolean;
  mapCategoryMode: MapAnalysisCategoryMode;
  showRivers?: boolean;
  customInterestLayers?: CustomInterestLayer[];
  /** When true, only render districts/regions listed in selectedRegions / selectedDistrictIds */
  onlySelectedAdmin?: boolean;
  selectedRegions?: string[];
  selectedDistrictIds?: string[];
  /** Distinct professional cartographic color fill per Region */
  colorByRegion?: boolean;
  regionPalette?: RegionColorPaletteId;
  /** Force display of Region / District / Layer names at polygon center */
  showCenterNames?: boolean;
  /** Toggle whether uploaded CSV points/layer are overlaid on the generated map */
  includeCsvLayer?: boolean;
  /** Custom QGIS-style symbology for digitized polygons */
  polygonSymbology?: PolygonSymbologyConfig;
}

export interface SavedQgisMapProject {
  id: string;
  name: string;
  savedAt: string;
  mapConfig: MapGenerationConfig;
  digitizedMode: boolean;
  concavity: number;
  spatialClusterKm: number;
  padKm: number;
  groupColumn: string;
  manualRingOverride: number[][] | null;
  drawnPolygons?: Array<{ id: string; name: string; color: string; ring: number[][] }>;
  csvSourceName?: string | null;
}

export type NorthArrowStyle = 'classic' | 'compass' | 'minimal';
export type ScaleBarUnits = 'km' | 'km+mi';

export interface CartographicBrandingOptions {
  title: string;
  authorName: string;
  subtitle: string;
  ownership: string;
  watermarkEnabled: boolean;
  watermarkText: string;
  watermarkOpacity: number;
  signatureName: string;
  signatureTitle: string;
  signatureDate: string;
  logoDataUrl?: string;
  northArrowStyle?: NorthArrowStyle;
  scaleUnits?: ScaleBarUnits;
  disclaimerFooter?: string;
  complianceReportId?: string;
  complianceHash?: string;
}

export interface CartographicTemplatePreset {
  id: string;
  name: string;
  description: string;
  isSystemDefault?: boolean;
  branding: CartographicBrandingOptions;
  mapConfig?: Partial<MapGenerationConfig>;
  createdAt: string;
}

export interface ComplianceCertificateRecord {
  reportId: string;
  issuedAt: string;
  issuedBy: string;
  organization: string;
  title: string;
  datasetName: string;
  crs: string;
  growersFed: number;
  growersVerified: number;
  criticalRiskCount: number;
  highRiskCount: number;
  mediumRiskCount: number;
  lowRiskCount: number;
  bufferHigh0to5Km: number;
  bufferMed5to10Km: number;
  bufferLowOver10Km: number;
  adminRank: string;
  layersIncluded: string[];
  reconciliationHash: string;
  verifiedStatus: 'RECONCILED_100_PCT' | 'PARTIAL_AUDIT';
}

export interface DatabaseBackupSnapshot {
  id: string;
  label: string;
  createdAt: string;
  createdBy: string;
  autoCreated: boolean;
  projectsCount: number;
  datasetsCount: number;
  templatesCount: number;
  certificatesCount: number;
  sizeBytes: number;
}

export interface AppUpdateRecord {
  id: string;
  version: string;
  title: string;
  category: 'App Info' | 'AOI GeoPackages' | 'Forestry Imagery' | 'Risk Model' | 'Security Shield';
  notes: string;
  sectors: string[];
  appliedAt: string;
  appliedBy: string;
}

export interface WorkspaceOrganizationConfig {
  locked: boolean;
  lockedBy?: string;
  lockedAt?: string;
  referenceSector: 'All Sectors' | 'Forestry' | 'Conservation' | 'Agriculture' | 'Watershed' | 'Government';
  workspaceOrder: WorkspaceId[];
  moduleOrder: Partial<Record<WorkspaceId, ModuleId[]>>;
  hiddenModules: ModuleId[];
}

export interface SecurityLockdownInfo {
  locked: boolean;
  incidentId?: string;
  triggeredAt?: string;
  expiresAt?: string;
  remainingSeconds?: number;
  reason?: string;
  actor?: string;
  sourceIp?: string;
}

export interface ConnectivityStatus {
  onlineMode: boolean;
  lastCheckAt: string | null;
  internetReachable: boolean | null;
  openMeteoStatus: 'connected' | 'offline-blocked' | 'unreachable' | 'untested';
  osmTilesStatus: 'connected' | 'offline-blocked' | 'unreachable' | 'untested';
  latencyMs: number | null;
  cachedObservationsCount: number;
  lastError: string | null;
}

export interface SystemHealthInfo {
  version: string;
  previousVersion: string;
  nodeVersion: string;
  uptimeSeconds: number;
  memoryRssMb: number;
  bindBehavior: string;
  port: number;
  authEnabled: boolean;
  userCount: number;
  activeSessions: number;
  storagePath: string;
  lastBackupOrSave: string;
  lockdownActive?: boolean;
  ownerOnlyLock?: boolean;
  encryptedAtRest?: boolean;
}

export interface AiFindingItem {
  title: string;
  detail: string;
  severity: 'Critical' | 'High' | 'Moderate' | 'Low';
}

export interface AiActionItem {
  timeframe: string;
  action: string;
  responsibleAgency: string;
  priority: 'Immediate' | 'High' | 'Standard';
}

export interface AiDataAnalysisResult {
  generatedAt: string;
  model: string;
  executiveSummary: string;
  keyFindings: AiFindingItem[];
  spatialPatterns: string[];
  recommendedActions: AiActionItem[];
  dataQualityNotes: string;
  customAnswer?: string;
}

export interface AiPowerPointSlide {
  slideTitle: string;
  subtitle: string;
  calloutMetric: string;
  keyTakeaway: string;
  bullets: string[];
  speakerNotes: string;
}

export interface AiPowerPointContent {
  generatedAt: string;
  model: string;
  deckTitle: string;
  deckSubtitle: string;
  executiveNarrative: string;
  slides: AiPowerPointSlide[];
}

export interface SavedRouteStop {
  id: string;
  candidateId: string;
  priorityTier: 'Critical' | 'High' | 'Standard';
  name: string;
  sourceLayer: string;
  category: string;
  districtName: string;
  regionName: string;
  lat: number;
  lon: number;
  dwellMin: number;
  alarmEnabled: boolean;
  alarmTime: string;
  alarmRadiusM: number;
  alarmNote: string;
  dayNumber: number;
  visited: boolean;
  visitedAt?: string;
  visitNotes?: string;
}

export interface SavedRoutePlan {
  id: string;
  name: string;
  mode: 'priority' | 'random';
  routeDate: string;
  multiDayCount: number;
  params: {
    routeName: string;
    mode: 'priority' | 'random';
    roadFactor: number;
    avgSpeedKmh: number;
    fuelKmPerLiter: number;
    fuelPricePerLiter: number;
    currency: string;
    defaultDwellMin: number;
    departureTime: string;
    routeDate: string;
  };
  stops: SavedRouteStop[];
  actualDistanceKm?: number | null;
  actualFuelLiters?: number | null;
  actualDurationMin?: number | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface InboundHazardEvent {
  id: string;
  type: 'Wildfire' | 'Heavy Rain / Flood' | 'Severe Storm' | 'Drought / Heat';
  severity: 'Critical' | 'High' | 'Moderate';
  title: string;
  lat: number;
  lon: number;
  radiusKm: number;
  observedAt: string;
  source: string;
  summary: string;
  metrics?: {
    tempC?: number;
    precipMm?: number;
    windKmh?: number;
    humidityPct?: number;
  };
}

export interface InboundHazardFeedState {
  fetchedAt: string | null;
  sources: string[];
  events: InboundHazardEvent[];
  fromCache?: boolean;
}

export interface FieldInspectionRecord {
  id: string;
  targetType: 'waypoint' | 'field-op' | 'route-stop' | 'dataset-feature';
  targetId: string;
  siteName: string;
  districtName: string;
  lat: number;
  lon: number;
  inspectorName: string;
  inspectedAt: string;
  canopyHealth: 'Excellent' | 'Good' | 'Degraded' | 'Cleared';
  encroachmentFlag: 'None' | 'Suspected' | 'Confirmed';
  soilErosion: 'Low' | 'Moderate' | 'Severe';
  waterStatus: 'Normal' | 'Seasonal Stress' | 'Flooded' | 'Dry';
  complianceVerdict: 'Compliant' | 'Requires Action' | 'Non-Compliant';
  checklist: {
    gpsVerified: boolean;
    boundaryMarked: boolean;
    photoCaptured: boolean;
    communityConsulted: boolean;
    bufferRespected: boolean;
  };
  notes: string;
  signatureDataUrl?: string;
}

export interface ElevationSamplePoint {
  lat: number;
  lon: number;
  elevationM: number;
  source: 'open-meteo-dem' | 'offline-dem-model';
}

export interface ElevationProfileResult {
  points: ElevationSamplePoint[];
  source: 'open-meteo-dem' | 'offline-dem-model';
  minElevationM: number;
  maxElevationM: number;
  totalAscentM: number;
  totalDescentM: number;
}



