export interface AssetRecord {
  asset_id: string;
  name: string;
  type: string;
  category: 'MINING' | 'ENERGY' | 'WATER' | 'LOGISTICS' | 'ICT' | string;
  location: string;
  latitude: number;
  longitude: number;
  health: number;
  criticality: 'High' | 'Medium' | 'Low' | string;
  climate_exposure: number;
  failure_probability: number;
  investment_capex: number;
  esg_score: number;
  funding_readiness: number;
  status: string;
  avg_ndvi: number;
  grid_renewable_pct: number;
  water_scarcity_vulnerability: number;
}

export interface SecurityEvent {
  id: string;
  name: string;
  type: 'Traffic Corridor' | 'Crowd Monitor' | 'Facility Gate' | string;
  event: string;
  severity: 'critical' | 'warning' | 'normal';
  time: string;
  lat: number;
  lon: number;
  resolved: boolean;
  vehicleCount?: number;
  crowdDensity?: number;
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

export interface WorkflowStage {
  id: string;
  number: string;
  shortLabel: string;
  title: string;
  description: string;
  focusArea: string;
  decisionPrompt: string;
}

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
    | 'satellite'
    | 'overlay'
    | 'polygon-risk'
    | 'hydro-rivers'
    | 'asset-footprints';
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
  weatherStatus: 'loading' | 'live' | 'fallback';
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

export interface ConnectorStatusItem {
  id: string;
  name: string;
  category: string;
  status: 'live' | 'mixed' | 'synthetic' | 'unavailable' | 'planned';
  lastSync: string | null;
  url: string;
  detail: string;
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
}

export interface CatalogNode {
  id: string;
  type: 'group' | 'geojson' | 'csv';
  name: string;
  description?: string;
  members?: CatalogNode[];
}

export interface StoryStage {
  id: number;
  title: string;
  subtitle: string;
  year: number;
  description: string;
  focus: string;
  stepId: string;
  assetId?: string;
  activeLayers: string[];
  metrics: {
    label1: string;
    value1: string;
    label2: string;
    value2: string;
    label3: string;
    value3: string;
  };
  pillar: string;
  stage: string;
}

export interface DataApplet {
  id: string;
  name: string;
  category: string;
  categories: string[];
  description: string;
  capabilities: string[];
  iconName: string;
  layers: string[];
  color: string;
}

export interface CsvDataset {
  id: string;
  name: string;
  filename: string;
  category: string;
  description: string;
  refLayerId: string;
  columns: string[];
  rows: Record<string, string>[];
}

export interface GeoJsonFeaturePreview {
  id: string;
  name: string;
  type: string;
  coordinates: string;
  color: string;
  properties: Record<string, string>;
}

export interface GeoJsonDataset {
  id: string;
  name: string;
  filename: string;
  filetype: string;
  category: string;
  description: string;
  refLayerId: string;
  features: GeoJsonFeaturePreview[];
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

