export interface AssetRecord {
  asset: TwinAsset;
  score?: AssetRiskScore;
}

export type AlertSeverity = 'low' | 'moderate' | 'high' | 'critical';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved';

export interface UnifiedAlert {
  id: string;
  assetId: string;
  assetName: string;
  hazard: string;
  severity: AlertSeverity;
  riskIndex: number;
  message: string;
  status: AlertStatus;
  createdAt: string;
  updatedAt: string;
}

export type TopLevelTab =
  | 'command-centre'
  | 'simulation-lab'
  | 'data-integration'
  | 'platform-audit';

export type DemoModeId = 'none' | 'drought-hex' | 'catchment-flood' | 'heat-anomaly';

export interface RenderedLayerItem {
  id: string;
  kind:
    | 's2'
    | 'wofs'
    | 'chirps'
    | 'osm'
    | 'water-extent'
    | 'river-catchment'
    | 'weather'
    | 'polygon-risk'
    | 'hydro-rivers'
    | 'asset-footprints'
    | 'fires';
  name: string;
  category: string;
  statusLabel: string;
  metricMode?: 'drought' | 'flood' | 'heat' | 'inflow' | 'composite';
  sourceNote?: string;
}

export interface InspectedPolygonInfo {
  polygonId: string;
  layer: PolygonLayerId | 'asset-footprints';
  title: string;
  subtitle?: string;
  record: PolygonRiskRecord | null;
  areaKm2?: number;
  isOkavango?: boolean;
}

export interface ProviderSummarySnapshot {
  weatherStatus: 'loading' | 'synced' | 'unavailable';
  weatherUpdatedAt: string | null;
  s2Status: StacSearchStatus;
  s2Scene: Sentinel2SceneMetadata | null;
  hydroStatus: GaboroneNotwaneHydroStatus | null;
  hydroLoading: boolean;
  osmStatus: OsmContextStatus;
  osmData: OsmContextResponse | null;
}

export type RiskLevel = 'low' | 'moderate' | 'high' | 'critical';

export interface TwinAsset {
  id: string;
  name: string;
  sector: string;
  type: string;
  location: string;
  lat: number;
  lon: number;
  coordApprox: boolean;
  floodSensitivity: number;
  droughtSensitivity: number;
  heatSensitivity: number;
  soilCapacityMm: number;
  floodThresholdMm: number;
  heatThresholdC: number;
  sensitivityIsPlaceholder: boolean;
  notes: string;
  updatedAt: string;
}

export interface AssetObservation {
  id?: number;
  assetId: string;
  date: string;
  isForecast: boolean;
  precipMm: number | null;
  tempMaxC: number | null;
  tempMinC: number | null;
  et0Mm: number | null;
  windMaxKmh: number | null;
  riverDischargeM3s: number | null;
  source: string;
  fetchedAt: string;
}

export interface AssetRiskScore {
  id?: number;
  assetId: string;
  date: string;
  isForecast: boolean;
  waterStoreMm: number;
  floodIndex: number;
  droughtIndex: number;
  heatIndex: number;
  compositeRisk: number;
  riskLevel: RiskLevel;
  computedAt: string;
}

export interface SimulationParams {
  name?: string;
  scope: 'portfolio' | 'asset';
  targetAssetId?: string;
  rainMmPerDay: number;
  tempDeltaC: number;
  durationDays: number;
  horizonDays: number;
}

export interface SimulationDayAssetPoint {
  assetId: string;
  assetName: string;
  sector: string;
  day: number;
  date: string;
  waterStoreMm: number;
  floodIndex: number;
  droughtIndex: number;
  heatIndex: number;
  compositeRisk: number;
  riskLevel: RiskLevel;
}

export interface SimulationRunRecord {
  id: string;
  name: string;
  scope: 'portfolio' | 'asset';
  targetAssetId: string | null;
  params: SimulationParams;
  summary: {
    peakCompositeRisk: number;
    peakAssetId: string;
    peakAssetName: string;
    highRiskAssetCount: number;
  };
  results: SimulationDayAssetPoint[];
  createdAt: string;
}

export type DataSourceMode = 'scheduled' | 'on-demand' | 'manual' | 'planned';
export type DataSourceStatus =
  | 'live'
  | 'cached'
  | 'on-demand'
  | 'configured'
  | 'authenticated'
  | 'mixed'
  | 'synthetic'
  | 'stale'
  | 'error'
  | 'failed'
  | 'unavailable'
  | 'planned';

export interface DataSourceRecord {
  key: string;
  name: string;
  category: string;
  mode: DataSourceMode;
  status: DataSourceStatus;
  url: string;
  licence: string;
  attribution: string;
  lastSyncAt: string | null;
  lastError: string | null;
  recordCount: number;
  latencyMs: number | null;
  feedsLayers: string[];
  feedsAssets: string[];
  detail?: string;
}

export interface ConnectorStatusItem {
  id: string;
  key?: string;
  name: string;
  category: string;
  mode?: DataSourceMode;
  status: DataSourceStatus;
  lastSync: string | null;
  lastSyncAt?: string | null;
  lastError?: string | null;
  recordCount?: number;
  latencyMs?: number | null;
  licence?: string;
  attribution?: string;
  feedsLayers?: string[];
  feedsAssets?: string[];
  url: string;
  detail: string;
}

export type AoiLinkStatus = 'verified' | 'osm-unofficial' | 'pending';

export interface AssetLinkRecord {
  assetId: string;
  h3Res4: string | null;
  h3Res5: string | null;
  catchmentId: string | null;
  adm1Id: string | null;
  adm2Id: string | null;
  aoiId: string | null;
  aoiStatus: AoiLinkStatus;
  neededBoundarySource: string | null;
  openMeteoLat: number;
  openMeteoLon: number;
  glofasLat: number | null;
  glofasLon: number | null;
  era5Zone: string | null;
  latestS2SceneId: string | null;
  latestWofsSceneId: string | null;
  updatedAt: string;
}

export interface AssetFootprintRecord {
  assetId: string;
  source: string;
  osmId: string;
  geometry: GeoJsonPolygonGeometry;
  fetchedAt: string;
}

export interface EoSceneRecord {
  id: string;
  aoiId: string;
  provider: 'pc-sentinel2' | 'dea-wofs';
  datetime: string;
  cloudCover: number | null;
  bbox: [number, number, number, number];
  fetchedAt: string;
}

export type FirmsProductId =
  | 'VIIRS_SNPP_NRT'
  | 'VIIRS_NOAA20_NRT'
  | 'VIIRS_NOAA21_NRT'
  | 'MODIS_NRT';

export interface FireHotspotRecord {
  id: string;
  provider: 'nasa-firms-viirs' | 'nasa-firms-modis' | 'nasa-eonet';
  title: string;
  lat: number;
  lon: number;
  detectedAt: string;
  confidence: string | null;
  frp: number | null;
  fetchedAt: string;
  source?: string | null;
  satellite?: string | null;
  instrument?: string | null;
  brightness?: number | null;
  brightness2?: number | null;
  scan?: number | null;
  track?: number | null;
  acqDate?: string | null;
  acqTime?: string | null;
  version?: string | null;
  daynight?: 'D' | 'N' | null;
  attribution?: string | null;
  areaTag?: string | null;
}

export interface FireHotspotUpsertResult {
  inserted: number;
  updated: number;
  total: number;
}

export type FirePeriodFilter = '24h' | '48h' | '5d' | 'all';
export type FireConfidenceFilter = 'all' | 'high' | 'nominal' | 'low';

export interface FireHotspotFilterState {
  period: FirePeriodFilter;
  source: string;
  confidence: FireConfidenceFilter;
}

export interface FirmsKeyStatus {
  configured: boolean;
  status: 'connected' | 'unconfigured' | 'auth-failed' | 'unavailable';
  valid: boolean;
  transactionLimit: number | null;
  currentTransactions: number | null;
  transactionInterval: string | null;
  checkedAt: string;
  error: string | null;
}

export interface FirmsDataAvailabilityItem {
  dataId: string;
  minDate: string;
  maxDate: string;
}

export interface FirmsWmsLayerOption {
  id: string;
  label: string;
  windowLabel: string;
}

export interface FirmsStudyArea {
  id: string;
  name: string;
  source: string;
  bbox: [number, number, number, number];
  note?: string;
}

export interface FirmsProductIngestStat {
  product: FirmsProductId;
  ok: boolean;
  httpStatus: number | null;
  retrieved: number;
  accepted: number;
  rejected: number;
  latencyMs: number;
  error: string | null;
}

export interface FirmsIngestSummary {
  ok: boolean;
  status: 'live' | 'error' | 'unavailable';
  area: FirmsStudyArea;
  dayRange: number;
  productsTested: FirmsProductId[];
  retrieved: number;
  accepted: number;
  rejected: number;
  inserted: number;
  updated: number;
  totalStored: number;
  perProduct: FirmsProductIngestStat[];
  errors: string[];
  keyStatus: FirmsKeyStatus | null;
  ingestedAt: string;
}

export interface CesiumServiceCheck {
  status: 'connected' | 'unconfigured' | 'auth-failed' | 'unavailable';
  assetId?: number;
  name: string;
  type?: string;
  httpStatus: number | null;
  latencyMs: number;
  attributions?: string[];
  error: string | null;
}

export interface CesiumServiceStatus {
  hasToken: boolean;
  status: 'connected' | 'configured' | 'auth-failed' | 'unavailable';
  checkedAt: string;
  accountAssetCount: number | null;
  auth: CesiumServiceCheck;
  terrain: CesiumServiceCheck;
  imagery: CesiumServiceCheck;
  buildings3d?: CesiumServiceCheck;
  commercialNotice: string | null;
}

export interface IngestRunRecord {
  id: number;
  status: 'running' | 'ok' | 'partial' | 'failed';
  sources: Record<string, string>;
  rowsUpserted: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface OverviewPayload {
  syncMode: 'live' | 'mixed' | 'synthetic' | 'no-data';
  lastSyncAt: string | null;
  assets: TwinAsset[];
  latestScores: Record<string, AssetRiskScore>;
  observationsByAsset: Record<string, AssetObservation[]>;
  scoresByAsset: Record<string, AssetRiskScore[]>;
  alerts: UnifiedAlert[];
  lastIngest: IngestRunRecord | null;
  connectors: ConnectorStatusItem[];
  assetLinks?: AssetLinkRecord[];
  assetFootprints?: AssetFootprintRecord[];
  fireHotspots?: FireHotspotRecord[];
  meta?: {
    sourceStates: Record<string, DataSourceStatus>;
  };
}

export interface TourStep {
  title: string;
  text: string;
  targetId: string;
  position: 'top' | 'bottom' | 'left' | 'right';
}

export type GeoJsonPolygonGeometry =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] };

export interface AoiBoundaryRecord {
  id: string;
  assetId?: string;
  name: string;
  placeType: string;
  source: string;
  attribution: string;
  sourceUrl: string;
  license: string;
  verificationStatus: 'verified' | 'unconfigured';
  verificationNotes: string;
  neededBoundarySource?: string;
  bbox?: [number, number, number, number]; // [west, south, east, north]
  geometry: GeoJsonPolygonGeometry | null;
}

export type Sentinel2Mode = 'visual' | 'ndvi';

export type StacSearchStatus =
  | 'idle'
  | 'loading'
  | 'ok'
  | 'stale'
  | 'no-scene'
  | 'throttled'
  | 'network-error';

export interface Sentinel2SceneMetadata {
  id: string;
  collection: string;
  datetime: string;
  cloudCover: number;
  bbox: [number, number, number, number];
  aoiCoverageRatio?: number;
  stale: boolean;
  ageDays: number;
}

export interface HistoricalWaterbodyFeature {
  uid: string;
  wbId: number;
  name: string;
  areaM2: number;
  areaKm2: number;
  perimM: number;
  lastObsDate: string;
  lastValidObsDate: string;
  lastValidObsPct: number;
  lastAttrsUpdateDate: string;
  source: string;
  attribution: string;
  disclaimer: string;
  geometry: GeoJsonPolygonGeometry;
}

export interface HydroBasinSubBasin {
  hybasId: number;
  nextDown: number;
  mainBas: number;
  pfafId: number;
  subAreaKm2: number;
  upAreaKm2: number;
  geometry: GeoJsonPolygonGeometry;
}

export interface HydroRiverReach {
  hyrivId: number;
  nextDown: number;
  mainRiv: number;
  lengthKm: number;
  ordStra: number;
  hybasL12: number;
  coordinates: number[][];
}

export type WofsAoiId = 'dea-wb-ked7m5wwuf' | 'hydrosheds-notwane-catchment';

export interface WofsSceneMetadata {
  id: string;
  title: string;
  collection: string;
  datetime: string;
  date: string;
  platform: string;
  cloudCover: number;
  wmsIndexed: boolean;
  ageDays: number;
  aoiCoveragePct?: number;
}

export interface ChirpsCatchmentCell {
  west: number;
  south: number;
  east: number;
  north: number;
  valueMm: number;
}

export interface ChirpsCatchmentRainfallStatus {
  status: 'ok' | 'stale' | 'unavailable';
  productName: string;
  label: string;
  units: 'mm/day';
  aoiId: 'hydrosheds-notwane-catchment';
  aoiName: string;
  source: string;
  attribution: string;
  sourceUrl: string;
  filename?: string;
  observationDate?: string;
  ageDays?: number;
  retrievedAt: string;
  cached?: boolean;
  resolution: string;
  aggregationMethod: string;
  methodologyNote: string;
  reason: string;
  summary?: {
    meanMm: number;
    maxMm: number;
    minMm: number;
    validCells: number;
    polygonCellsTotal: number;
    wetCells: number;
  };
  gridBounds?: [number, number, number, number];
  cells?: ChirpsCatchmentCell[];
}

export interface GaboroneNotwaneHydroStatus {
  fetchedAt: string;
  wofs: {
    aoiId: WofsAoiId;
    aoiName: string;
    status: 'ok' | 'no-scene' | 'network-error';
    message: string;
    latestStacScene: WofsSceneMetadata | null;
    renderableWmsScene: WofsSceneMetadata | null;
    wmsGetMapTemplate: string | null;
    wmsTimeLagNote: string | null;
    coverageNote: string | null;
    legendUrl: string;
    attribution: string;
  };
  chirpsRamp: ChirpsCatchmentRainfallStatus;
  floodForecast: {
    status: 'unavailable' | 'ok';
    badge: string;
    reason: string;
    gaugeCount: number;
    provider: string;
  };
  exposure: {
    status: 'not-assessed';
    label: string;
    reason: string;
  };
}

export interface OsmRoadFeature {
  id: number;
  highway: string;
  name?: string;
  coordinates: [number, number][];
}

export interface OsmPointFeature {
  id: number;
  kind: 'building' | 'facility';
  category: string;
  name?: string;
  lon: number;
  lat: number;
}

export type OsmContextStatus =
  | 'idle'
  | 'loading'
  | 'ok'
  | 'empty'
  | 'throttled'
  | 'timeout'
  | 'error';

export interface OsmContextResponse {
  status: Exclude<OsmContextStatus, 'idle' | 'loading'>;
  message: string;
  retrievedAt: string;
  cached: boolean;
  queriedBbox: [number, number, number, number];
  queriedAreaKm2: number;
  clampedToLocalWindow: boolean;
  clampedToApprovedArea?: boolean;
  endpointHost?: string;
  failoverUsed?: boolean;
  truncated: boolean;
  attribution: string;
  licenseName: string;
  licenseUrl: string;
  counts: {
    roads: number;
    buildings: number;
    facilities: number;
  };
  roads: OsmRoadFeature[];
  buildings: OsmPointFeature[];
  facilities: OsmPointFeature[];
}

export type PolygonLayerId = 'h3-res4' | 'h3-res5' | 'catchments' | 'adm1';

export interface PolygonRiskRecord {
  polygonId: string;
  layer: PolygonLayerId;
  date: string;
  flood: number;
  drought: number;
  heat: number;
  composite: number;
  precipMm: number | null;
  tempMaxC: number | null;
  et0Mm: number | null;
  soilMoisture: number | null;
  dischargeM3s: number | null;
  anomalyC: number | null;
  spi: number | null;
  inflowM3s: number | null;
  waterStoreMm: number | null;
  source: string;
  fetchedAt: string;
}

export interface Era5BaselinePoint {
  regionKey: string;
  doy: number;
  tempMaxMeanC: number;
  tempMaxStdC: number;
  precip30dMeanMm: number;
  precip30dStdMm: number;
  source: string;
  fetchedAt: string;
}

export interface AlertLogRecord {
  id: number;
  alertId: string;
  assetId: string;
  action: 'open' | 'acknowledged' | 'resolved' | 'auto-resolved';
  actor: string;
  note: string;
  createdAt: string;
}

export interface EnsembleDayPoint {
  date: string;
  precipP10: number;
  precipP50: number;
  precipP90: number;
  tempMaxP10: number;
  tempMaxP50: number;
  tempMaxP90: number;
}

export interface EnsembleForecastPayload {
  assetId: string;
  lat: number;
  lon: number;
  source: string;
  fetchedAt: string;
  days: EnsembleDayPoint[];
}

export type Model3DFormat = 'glb' | 'gltf' | 'ply' | 'splat' | 'ksplat' | 'spz';
export type Model3DAccuracyClass = 'survey-grade' | 'approximate' | 'illustrative';

export interface Model3DRecord {
  id: string;
  name: string;
  assetId: string | null;
  format: Model3DFormat;
  filePath: string;
  fileSizeBytes: number;
  lon: number;
  lat: number;
  heightOffsetM: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  scale: number;
  accuracyClass: Model3DAccuracyClass;
  sourceNote: string;
  createdAt: string;
  updatedAt: string;
}

export type DynamicWorldClassCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type DynamicWorldClassName =
  | 'water'
  | 'trees'
  | 'grass'
  | 'flooded_vegetation'
  | 'crops'
  | 'shrub_and_scrub'
  | 'built'
  | 'bare'
  | 'snow_and_ice';

export interface DynamicWorldClassStat {
  code: DynamicWorldClassCode;
  name: DynamicWorldClassName;
  label: string;
  color: string;
  areaKm2: number;
  areaHa: number;
  percentageOfConfident: number;
  percentageOfTotalAoi: number;
}

export type DynamicWorldAnalysisStatus = 'ok' | 'no-data' | 'insufficient-confidence';

export interface DynamicWorldAnalysisRequest {
  aoiId: string;
  startDate: string;
  endDate: string;
  confidenceThreshold?: number;
}

export interface DynamicWorldProvenance {
  provider: 'Google Earth Engine';
  datasetId: 'GOOGLE/DYNAMICWORLD/V1';
  datasetName: string;
  spatialResolutionM: number;
  licence: string;
  attribution: string;
  aoiId: string;
  aoiName: string;
  aoiSource: string;
  queriedAt: string;
  caveats: string[];
}

export interface DynamicWorldAnalysisResult {
  status: DynamicWorldAnalysisStatus;
  message: string;
  aoiId: string;
  aoiName: string;
  observationPeriod: {
    startDate: string;
    endDate: string;
    days: number;
  };
  confidenceThreshold: number;
  availableImageCount: number;
  latestObservationDate: string | null;
  totalAoiAreaKm2: number;
  confidentClassifiedAreaKm2: number;
  lowConfidenceOrMaskedAreaKm2: number;
  lowConfidenceOrMaskedPct: number;
  confidenceStats: {
    mean: number | null;
    min: number | null;
    max: number | null;
  };
  classes: DynamicWorldClassStat[];
  provenance: DynamicWorldProvenance;
}

export interface GoogleEarthEngineConfigSummary {
  configured: boolean;
  authMode: 'service-account' | 'adc-metadata' | 'unconfigured';
  projectId: string | null;
  reason: string | null;
}


