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
  | 'sector-intelligence'
  | 'simulation-lab'
  | 'data-integration'
  | 'platform-audit';

export type DemoModeId = 'none' | 'drought-hex' | 'catchment-flood' | 'heat-anomaly';

export type DestineGridMetric = 'tempAnomaly' | 'precipAnomaly' | 'tempC';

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
    | 'destine-grid'
    | 'hydro-rivers'
    | 'asset-footprints'
    | 'fires';
  name: string;
  category: string;
  statusLabel: string;
  metricMode?: 'drought' | 'flood' | 'heat' | 'inflow' | 'composite' | 'precipAnomaly' | 'tempC';
  destineMetric?: DestineGridMetric;
  sourceNote?: string;
}

export interface InspectedPolygonInfo {
  polygonId: string;
  layer: PolygonLayerId | 'asset-footprints' | 'destine-era5-grid' | 'chirps-rainfall';
  title: string;
  subtitle?: string;
  record: PolygonRiskRecord | null;
  destineCell?: DestineGridCellRecord | null;
  chirpsCell?: {
    lat: number;
    lon: number;
    valueMm: number;
    timestamp: string;
    scope: 'regional' | 'catchment';
  } | null;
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
export type GlobeScope = 'botswana' | 'sadc';
export type AssetTier = 'primary' | 'secondary';
export type RegionScope = 'botswana' | 'sadc';
export type SectorPresetId =
  | 'mining-infrastructure'
  | 'climate-water'
  | 'agriculture-food-security'
  | 'renewable-energy';

export interface AssetCoverageEligibility {
  botswanaClimateGrid: boolean;
  chirpsBotswanaMask: boolean;
  botswanaPolygonRisk: boolean;
  gaboroneWaterbodyWfs: boolean;
  globalReanalysisPoint: boolean;
  globalCmip6Point: boolean;
  globalTerrainDem: boolean;
  globalWeatherForecast: boolean;
}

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
  country?: string;
  regionScope?: RegionScope;
  assetTier?: AssetTier;
  sectorTags?: SectorId[];
  operationalStatus?: string;
  capacityLabel?: string;
  coordinateSource?: string;
  coordinateSourceAuthority?: 'authoritative' | 'secondary' | 'unverified';
  coverageEligibility?: AssetCoverageEligibility;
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

export type DestineEntitlementState =
  | 'unlocked'
  | 'locked-upgraded-access'
  | 'auth-failed'
  | 'unconfigured'
  | 'unavailable';

export interface DestineEdhCollectionEntitlement {
  collectionId: string;
  title: string;
  itemCount: number;
  sampleItemId: string;
  sampleHref: string;
  httpStatus: number | null;
  entitlement: DestineEntitlementState;
  latencyMs: number;
  note: string;
}

export interface DestineEdhStatusPayload {
  configured: boolean;
  status: 'connected' | 'unconfigured' | 'auth-failed' | 'unavailable';
  valid: boolean;
  apiDomain: string;
  stacCatalogUrl: string;
  unlockedCollections: number;
  totalCollections: number;
  climateDtUpgradeRequired: boolean;
  collections: DestineEdhCollectionEntitlement[];
  error: string | null;
  checkedAt: string;
}

export interface DestineEra5MonthPoint {
  month: string;
  tempC: number;
  precipMm: number;
  baselineTempC: number | null;
  baselinePrecipMm: number | null;
}

export interface DestineEra5ClimatePayload {
  assetId: string;
  assetName: string;
  datasetId: string;
  datasetUrl: string;
  gridLat: number;
  gridLon: number;
  latestMonth: string;
  baselinePeriod: string;
  latest12MeanTempC: number;
  baselineMeanTempC: number | null;
  tempAnomalyC: number | null;
  latest12TotalPrecipMm: number;
  baselineAnnualPrecipMm: number | null;
  precipAnomalyPct: number | null;
  months: DestineEra5MonthPoint[];
  recommendedScenario: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  };
  fetchedAt: string;
  cached: boolean;
}

export interface DestineGridCellRecord {
  cellId: string;
  lat: number;
  lon: number;
  west: number;
  south: number;
  east: number;
  north: number;
  tempC: number;
  baselineTempC: number | null;
  tempAnomalyC: number | null;
  precipMm: number;
  baselinePrecipMm: number | null;
  precipAnomalyPct: number | null;
}

export interface DestineEra5GridPayload {
  datasetId: string;
  datasetUrl: string;
  resolutionDeg: number;
  latestMonth: string;
  baselinePeriod: string;
  cellCount: number;
  summary: {
    meanTempC: number;
    meanTempAnomalyC: number | null;
    maxTempC: number;
    minTempC: number;
    meanAnnualPrecipMm: number;
    meanPrecipAnomalyPct: number | null;
  };
  cells: DestineGridCellRecord[];
  fetchedAt: string;
  cached: boolean;
}

export type DestineDatasetAccessStatus =
  | 'accessible-botswana'
  | 'accessible-no-botswana-coverage'
  | 'restricted-upgraded-access'
  | 'auth-failed'
  | 'unavailable';

export interface DestineVariableMeta {
  name: string;
  units: string;
  longName: string;
}

export interface DestineDatasetCapability {
  collectionId: string;
  datasetId: string;
  title: string;
  accessStatus: DestineDatasetAccessStatus;
  httpStatus: number | null;
  coversBotswana: boolean;
  coverageNote: string;
  bbox: [number, number, number, number] | null;
  variables: DestineVariableMeta[];
  temporalCoverage: {
    start: string | null;
    end: string | null;
  };
  spatialResolution: string;
  temporalResolution: string;
  datasetVersion: string;
  source: string;
  href: string;
  authRequirements: string;
  lastSuccessfulExtraction: string | null;
  license: string;
  externalPublicationAllowed: boolean;
  publicationNote: string;
}

export interface DestineEdenProbeResult {
  endpointUrl: string;
  reachable: boolean;
  httpStatus: number | null;
  collectionsCount: number | null;
  latencyMs: number;
  authNote: string;
  checkedAt: string;
  error: string | null;
}

export interface DestineRequestMetrics {
  totalRequests: number;
  failedRequests: number;
  rateLimited429: number;
  lastError: string | null;
  lastSuccessByDataset: Record<string, string>;
}

export interface DestineCapabilityRegistryPayload {
  configured: boolean;
  apiDomain: string;
  stacCatalogUrl: string;
  botswanaBbox: [number, number, number, number];
  summary: {
    totalDatasets: number;
    accessibleBotswana: number;
    accessibleOutsideBotswana: number;
    restrictedUpgradedAccess: number;
  };
  datasets: DestineDatasetCapability[];
  edenProbe: DestineEdenProbeResult;
  requestMetrics: DestineRequestMetrics;
  checkedAt: string;
  cached: boolean;
}

export type Cmip6SspId = 'ssp126' | 'ssp245' | 'ssp370' | 'ssp585' | 'ssp119' | 'ssp434' | 'ssp460';

export interface Cmip6ModelInfo {
  modelId: string;
  title: string;
  historicalItemId: string;
  scenarioItemId: string;
  gridLabel: string;
  nativeResolution: string;
  ssps: string[];
  variables: string[];
  coversBotswana: boolean;
}

export interface Cmip6CatalogPayload {
  models: Cmip6ModelInfo[];
  commonVariables: string[];
  commonScenarios: string[];
  disclaimer: string;
  checkedAt: string;
}

export interface Cmip6PeriodSummary {
  label: string;
  startYear: number;
  endYear: number;
  isHistorical: boolean;
  meanTasC: number | null;
  meanTasMaxC: number | null;
  annualPrMm: number | null;
  meanRsdsWm2: number | null;
  meanHursPct: number | null;
  meanWindMs: number | null;
  tempDeltaVsHistC: number | null;
  precipDeltaVsHistPct: number | null;
  rsdsDeltaVsHistPct: number | null;
}

export interface Cmip6AnnualPoint {
  year: number;
  periodType: 'historical' | 'projection';
  tasC: number | null;
  prMm: number | null;
  rsdsWm2: number | null;
  tempAnomalyVsHistC: number | null;
  precipAnomalyVsHistPct: number | null;
}

export interface Cmip6ExtractionPayload {
  modelId: string;
  ssp: string;
  availableSsps: string[];
  targetId: string;
  targetName: string;
  requestedLat: number;
  requestedLon: number;
  gridLat: number;
  gridLon: number;
  nativeGridCellBounds: [number, number, number, number]; // [west, south, east, north]
  nativeResolution: string;
  variablesExtracted: string[];
  missingVariables: string[];
  historicalPeriod: Cmip6PeriodSummary;
  futurePeriods: Cmip6PeriodSummary[];
  scenarioComparison: Array<{
    ssp: string;
    midCenturyTempDeltaC: number | null;
    midCenturyPrecipDeltaPct: number | null;
    lateCenturyTempDeltaC: number | null;
    lateCenturyPrecipDeltaPct: number | null;
  }>;
  annualSeries: Cmip6AnnualPoint[];
  provenance: {
    source: string;
    historicalDataset: string;
    scenarioDataset: string;
    license: string;
    externalPublicationAllowed: boolean;
    notClimateDtNotice: string;
    biasAdjustmentNotice: string;
    uncertaintyNotice: string;
  };
  fetchedAt: string;
  cached: boolean;
}

export interface Cmip6EnsembleModelMember {
  modelId: string;
  nativeResolution: string;
  gridCellBounds: [number, number, number, number];
  historicalMeanTasC: number;
  historicalAnnualPrMm: number;
  midCenturyTempDeltaC: number | null;
  midCenturyPrecipDeltaPct: number | null;
  lateCenturyTempDeltaC: number | null;
  lateCenturyPrecipDeltaPct: number | null;
}

export interface Cmip6EnsemblePayload {
  ssp: string;
  targetId: string;
  targetName: string;
  lat: number;
  lon: number;
  commonVariables: string[];
  modelsEvaluated: number;
  members: Cmip6EnsembleModelMember[];
  ensembleSummary: {
    midCenturyTempDeltaMeanC: number | null;
    midCenturyTempDeltaRangeC: [number, number] | null;
    midCenturyPrecipDeltaMeanPct: number | null;
    midCenturyPrecipDeltaRangePct: [number, number] | null;
    lateCenturyTempDeltaMeanC: number | null;
    lateCenturyTempDeltaRangeC: [number, number] | null;
    lateCenturyPrecipDeltaMeanPct: number | null;
    lateCenturyPrecipDeltaRangePct: [number, number] | null;
  };
  disclaimer: string;
  fetchedAt: string;
  cached: boolean;
}

export interface TerrainProfilePoint {
  distanceM: number;
  lat: number;
  lon: number;
  elevationM: number;
  slopeDeg: number;
}

export interface DestineTerrainAnalysisPayload {
  targetId: string;
  targetName: string;
  lat: number;
  lon: number;
  datasetId: string;
  datasetLabel: string;
  surfaceModelDisclaimer: string;
  processingEngine: string;
  crsValidation: {
    sourceCrs: string;
    projectedZoneCode: string;
    projectedZoneName: string;
    utmItemAvailableInEdh: boolean;
    withinBotswanaBounds: boolean;
    cellSpacingXM: number;
    cellSpacingYM: number;
  };
  gridSize: number;
  patchBounds: [number, number, number, number]; // [west, south, east, north]
  stats: {
    centerElevationM: number;
    minElevationM: number;
    maxElevationM: number;
    meanElevationM: number;
    reliefM: number;
    centerSlopeDeg: number;
    meanSlopeDeg: number;
    maxSlopeDeg: number;
    meanSlopePct: number;
    centerAspectDeg: number;
    dominantAspectCardinal: string;
    dominantSlopeClass: 'flat' | 'gentle' | 'moderate' | 'steep';
    maxFlowAccumCells: number;
    meanFlowAccumCells: number;
    drainageChannelFractionPct: number;
    pourPointDirection: string;
  };
  hillshadeGrid: number[][]; // 0..255 shaded relief
  elevationGrid: number[][]; // m above EGM2008 geoid
  flowAccumGrid: number[][]; // upstream contributing cell counts inside patch
  westEastProfile: TerrainProfilePoint[];
  southNorthProfile: TerrainProfilePoint[];
  license: string;
  externalPublicationAllowed: boolean;
  fetchedAt: string;
  cached: boolean;
}

export interface Era5MultiVarMonthPoint {
  month: string;
  tempC: number;
  precipMm: number;
  soilMoistureM3m3: number | null;
  runoffMm: number | null;
  solarKwhM2Day: number | null;
  evapMm: number | null;
  pevMm: number | null;
  windSpeed10mMs: number | null;
  baselineTempC: number | null;
  baselinePrecipMm: number | null;
  baselineSoilMoistureM3m3: number | null;
}

export interface DestineEra5MultiVarPayload {
  targetId: string;
  targetName: string;
  gridLat: number;
  gridLon: number;
  nativeGridCellBounds: [number, number, number, number];
  latestMonth: string;
  baselinePeriod: string;
  months: Era5MultiVarMonthPoint[];
  summary: {
    meanTempC: number;
    tempAnomalyC: number | null;
    annualPrecipMm: number;
    precipAnomalyPct: number | null;
    meanSoilMoistureM3m3: number | null;
    soilMoistureAnomalyPct: number | null;
    annualRunoffMm: number | null;
    meanSolarKwhM2Day: number | null;
    annualSolarKwhM2: number | null;
    meanWindSpeed10mMs: number | null;
    dryMonthsLatest12: number;
    wetSeasonPrecipMm: number;
    drySeasonPrecipMm: number;
    netWaterBalanceMm: number | null;
  };
  availableVariables: string[];
  missingVariables: string[];
  fetchedAt: string;
  cached: boolean;
}

export type SectorId = 'mining' | 'agriculture' | 'energy' | 'water';

export interface Sentinel1CoverageDiscovery {
  collectionId: string;
  itemsInspected: number;
  botswanaItemsFound: number;
  botswanaCoverage: boolean;
  statusLabel: string;
  insarNotice: string;
  historicalRadarAvailable: boolean;
  sampleAvailableRegions: Array<{
    itemId: string;
    region: string;
    bbox: [number, number, number, number];
    startDate: string | null;
    endDate: string | null;
  }>;
  checkedAt: string;
}

export interface SectorSiteComparisonRow {
  assetId: string;
  assetName: string;
  sector: string;
  lat: number;
  lon: number;
  meanTempC: number;
  annualPrecipMm: number;
  meanSolarKwhM2Day: number | null;
  meanWind10mMs: number | null;
  meanSlopeDeg: number | null;
  elevationM: number | null;
  futureTempDeltaC: number | null;
  futurePrecipDeltaPct: number | null;
}

export interface SectorAnalysisPayload {
  sector: SectorId;
  sectorTitle: string;
  targetAsset: {
    assetId: string;
    assetName: string;
    sector: string;
    lat: number;
    lon: number;
    regionalContextNote: string;
  };
  scopeNotice: string;
  methodologyNote: string;
  era5: DestineEra5MultiVarPayload;
  terrain: DestineTerrainAnalysisPayload;
  cmip6: Cmip6ExtractionPayload;
  ensemble: Cmip6EnsemblePayload | null;
  radarDiscovery?: Sentinel1CoverageDiscovery;
  siteComparison?: SectorSiteComparisonRow[];
  hydroContext?: {
    catchmentId: string | null;
    aoiId: string | null;
    aoiStatus: string | null;
    latestCompositeRisk: number | null;
    latestDroughtIndex: number | null;
    latestFloodIndex: number | null;
    runoffToRainRatioPct: number | null;
  };
  sectorKpis: Array<{
    label: string;
    value: string;
    unit?: string;
    provenance: string;
    tone?: 'neutral' | 'good' | 'warn' | 'alert';
  }>;
  dataQualityIndicators: Array<{
    label: string;
    status: 'available' | 'partial' | 'unavailable';
    detail: string;
  }>;
  recommendedStressPreset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  };
  licenceControl: {
    datasetsUsed: string[];
    licenseSummary: string;
    externalPublicationAllowed: boolean;
    restrictedItemsExcluded: string[];
    attributionText: string;
  };
  fetchedAt: string;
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

export interface ChirpsRasterMetadata {
  width: number;
  height: number;
  scaleXDeg: number;
  scaleYDeg: number;
  tieLon: number;
  tieLat: number;
  crs: string;
  nodataValue: number;
  compression: number;
  predictor: number;
  tileSize: string;
  tilesLoaded: number;
}

export interface ChirpsDailyPoint {
  date: string;
  assetMm: number | null;
  botswanaMeanMm: number | null;
  botswanaMaxMm: number | null;
  cumulativeAssetMm: number | null;
  cumulativeBotswanaMm: number | null;
  assetValid?: boolean;
}

export interface ChirpsMonthlyPoint {
  month: string;
  assetMm: number | null;
  botswanaMeanMm: number | null;
  baselineAssetMm: number | null;
  baselineBotswanaMm: number | null;
  baselineSampleCount?: number;
  anomalyMm: number | null;
  anomalyPct: number | null;
  isIncompleteMonth?: boolean;
  insufficientBaseline?: boolean;
}

export interface ChirpsAssetExposureRow {
  assetId: string;
  assetName: string;
  sector: string;
  lat: number;
  lon: number;
  latestDailyMm: number | null;
  accumulationDailyMm: number | null;
  validDailyCount?: number;
  latestMonthMm: number | null;
  annualTotalMm: number | null;
  validMonthlyCount?: number;
  baselineAnnualMm: number | null;
  baselineMatchedMonths?: number;
  insufficientBaseline?: boolean;
  anomalyPct: number | null;
}

export interface ChirpsCatchmentRainfallStatus {
  status: 'ok' | 'stale' | 'unavailable';
  productName: string;
  datasetVersion?: 'v2.0' | 'v3.0';
  productType?: string;
  publicationStatus?: 'operational-verified' | 'candidate-verified-partial' | 'unverified';
  label: string;
  units: 'mm' | 'mm/day';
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
  nativeResolution?: string;
  analysisResolution?: string;
  boundaryMaskSource?: string;
  rasterMetadata?: ChirpsRasterMetadata;
  temporalCoverage?: string;
  aggregationMethod: string;
  methodologyNote: string;
  retirementScheduleNote?: string;
  reason: string;
  summary?: {
    meanMm: number;
    maxMm: number;
    minMm: number;
    validCells: number;
    nodataCells?: number;
    polygonCellsTotal: number;
    wetCells: number;
    areaWeighted?: boolean;
  };
  gridBounds?: [number, number, number, number];
  cells?: ChirpsCatchmentCell[];
  regionalSummary?: {
    meanMm: number;
    maxMm: number;
    minMm: number;
    validCells: number;
    nodataCells?: number;
    wetCells: number;
    areaWeighted?: boolean;
    boundaryMasked?: boolean;
    resolutionLabel: string;
  };
  regionalCells?: ChirpsCatchmentCell[];
}

export interface ChirpsRainfallAnalyticsPayload {
  status: 'ok' | 'stale' | 'unavailable';
  productName: string;
  datasetVersion?: 'v2.0' | 'v3.0';
  productType?: string;
  publicationStatus?: 'operational-verified' | 'candidate-verified-partial' | 'unverified';
  migrationStatus?: {
    activeVersion: 'v2.0' | 'v3.0';
    v2RetirementNote: string;
    v3EndpointVerified: boolean;
    v3MonthlyMirrorAvailable: boolean;
    v3DailyMirrorUrl: string;
  };
  source: string;
  attribution: string;
  endpointUrl: string;
  resolution: string;
  nativeResolution?: string;
  analysisResolution?: string;
  boundaryMaskSource?: string;
  rasterMetadata?: ChirpsRasterMetadata;
  temporalCoverage: string;
  latestDailyDate: string | null;
  latestMonth: string | null;
  retrievedAt: string;
  cached: boolean;
  assetId: string;
  assetName: string;
  baselineYearsLabel: string | null;
  baselineMethodology?: string;
  insufficientBaseline?: boolean;
  incompleteMonths?: string[];
  methodologyNote: string;
  limitationNote: string;
  error?: string | null;
  dailySummary: {
    daysCount: number;
    assetValidDays?: number;
    assetTotalMm: number | null;
    assetLatestMm: number | null;
    botswanaMeanTotalMm: number | null;
    botswanaLatestMeanMm: number | null;
    botswanaPeakMm: number | null;
  };
  monthlySummary: {
    monthsCount: number;
    assetValidMonths?: number;
    asset12MoTotalMm: number | null;
    botswana12MoMeanMm: number | null;
    baselineMatchedMonths?: number;
    baseline12MoMeanMm: number | null;
    anomalyMm: number | null;
    anomalyPct: number | null;
  };
  dailySeries: ChirpsDailyPoint[];
  monthlySeries: ChirpsMonthlyPoint[];
  assetExposure: ChirpsAssetExposureRow[];
  regionalCells: ChirpsCatchmentCell[];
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

export type DataClassification =
  | 'observed'
  | 'forecast'
  | 'projected'
  | 'simulated'
  | 'derived'
  | 'unavailable';

export type CoverageOverallStatus =
  | 'available'
  | 'partial'
  | 'unavailable'
  | 'restricted';

export type SpatialIntersectionStatus =
  | 'covered'
  | 'outside-coverage'
  | 'point-only'
  | 'pending-boundary';

export type TemporalAvailabilityStatus =
  | 'current'
  | 'historical-only'
  | 'forecast-only'
  | 'stale'
  | 'none';

export type VariableAvailabilityStatus = 'complete' | 'partial' | 'none';

export type AccessEntitlementStatus =
  | 'granted'
  | 'rate-limited-tier'
  | 'restricted'
  | 'upstream-error'
  | 'unconfigured'
  | 'unavailable';

export type QualityProvenanceStatus = 'verified' | 'approximate' | 'provisional' | 'unverified';

export type SectorDomainId =
  | 'mining-infrastructure'
  | 'agriculture-food-security'
  | 'renewable-energy'
  | 'climate-intelligence'
  | 'water-resources';

export interface AssetSourceCoverageEntry {
  sourceKey: string;
  label: string;
  category: string;
  dataKind: DataClassification;
  status: CoverageOverallStatus;
  reason: string;
  spatialIntersection: {
    status: SpatialIntersectionStatus;
    scope: string;
    detail: string;
  };
  temporalAvailability: {
    status: TemporalAvailabilityStatus;
    minDate: string | null;
    maxDate: string | null;
    observedCount: number;
    forecastCount: number;
    lastSyncAt: string | null;
    detail: string;
  };
  variableAvailability: {
    status: VariableAvailabilityStatus;
    availableVariables: string[];
    missingVariables: string[];
    nonNullCounts: Record<string, number>;
    detail: string;
  };
  accessAndEntitlement: {
    status: AccessEntitlementStatus;
    role: 'viewer' | 'operator' | 'admin';
    sourceStatus: DataSourceStatus | 'not-registered';
    policyCategory: string | null;
    policyEnabled: boolean;
    bucketKey?: string | null;
    collectionId?: string | null;
    collectionEntitlement?: 'unlocked' | 'locked' | 'unknown' | null;
    detail: string;
  };
  qualityAndProvenance: {
    status: QualityProvenanceStatus;
    coordApprox: boolean;
    aoiStatus: AoiLinkStatus | 'none';
    sensitivityIsPlaceholder: boolean;
    licence: string;
    attribution: string;
    sourceUrl: string;
    lastError: string | null;
    detail: string;
  };
}

export interface AssetCoverageReport {
  assetId: string;
  assetName: string;
  country: string;
  regionScope: RegionScope;
  evaluatedAt: string;
  role: 'viewer' | 'operator' | 'admin';
  summary: {
    totalSources: number;
    available: number;
    partial: number;
    unavailable: number;
    restricted: number;
  };
  sources: AssetSourceCoverageEntry[];
  compatibleSimulationVariables: string[];
  dataGaps: string[];
}

export interface SectorDomainMeta {
  id: SectorDomainId;
  label: string;
  shortLabel: string;
  backendSectorId: SectorId | null;
  description: string;
}

export interface EvaluatedSectorIndicator {
  id: string;
  domain: SectorDomainId;
  label: string;
  variable: string;
  unit: string;
  classification: DataClassification;
  status: 'available' | 'unavailable';
  availabilityState?: 'available' | 'stale' | 'restricted' | 'outside-coverage' | 'unavailable';
  value: number | string | null;
  formattedValue: string;
  source: string;
  sourceKey: string;
  timestamp: string | null;
  windowStart?: string | null;
  windowEnd?: string | null;
  coverageLabel: string;
  unavailableReason?: string;
  caveat?: string;
}

export interface AssetObservedSnapshot {
  latestDate: string | null;
  latestObservedDate: string | null;
  latestForecastDate: string | null;
  observedWindowDays: number;
  forecastWindowDays: number;
  observedPoints: AssetObservation[];
  forecastPoints: AssetObservation[];
  latestObserved: AssetObservation | null;
  latestForecast: AssetObservation | null;
  historicalStats: {
    totalPrecipMm: number | null;
    meanTempMaxC: number | null;
    peakTempMaxC: number | null;
    meanEt0Mm: number | null;
    peakWindMaxKmh: number | null;
    peakDischargeM3s: number | null;
    observationCount: number;
  };
}

export interface AssetScenarioAssumptionPayload {
  targetAssetId: string;
  scope: 'asset';
  sector: SectorId;
  lat: number;
  lon: number;
  compatibleVariables: string[];
  recommendedPreset: {
    name: string;
    rainMmPerDay: number;
    tempDeltaC: number;
    durationDays: number;
    horizonDays: number;
  };
  baseline: {
    date: string | null;
    waterStoreMm: number | null;
    compositeRisk: number | null;
    floodIndex: number | null;
    droughtIndex: number | null;
    heatIndex: number | null;
  };
  methodology: string;
  limitations: string[];
}

export interface AssetIntelligencePayload {
  asset: TwinAsset;
  latestScore: AssetRiskScore | null;
  scoreHistory: AssetRiskScore[];
  link: AssetLinkRecord | null;
  footprint: AssetFootprintRecord | null;
  alerts: UnifiedAlert[];
  coverage: AssetCoverageReport;
  observations: AssetObservedSnapshot;
  indicatorsByDomain: Record<SectorDomainId, EvaluatedSectorIndicator[]>;
  defaultDomain: SectorDomainId;
  scenarioContext: AssetScenarioAssumptionPayload;
  simulationRuns: SimulationRunRecord[];
  dataGaps: string[];
  scientificLimitations: string[];
  generatedAt: string;
  generatedBy: {
    email: string;
    role: 'viewer' | 'operator' | 'admin';
  };
  exportEntitlement: {
    canExportReport: boolean;
    canRunScenario: boolean;
    formats: Array<'json' | 'md' | 'csv'>;
    note: string;
  };
}

export interface AssetReportPayload {
  reportVersion: string;
  generatedAt: string;
  generatedBy: {
    email: string;
    role: 'viewer' | 'operator' | 'admin';
  };
  assetSummary: {
    id: string;
    name: string;
    country: string;
    regionScope: RegionScope;
    assetTier: AssetTier;
    sector: string;
    type: string;
    location: string;
    lat: number;
    lon: number;
    coordApprox: boolean;
    coordinateSource: string | null;
    operationalStatus: string | null;
    capacityLabel: string | null;
    sensitivityIsPlaceholder: boolean;
  };
  latestRiskScore: AssetRiskScore | null;
  sourceInventory: AssetSourceCoverageEntry[];
  observedAndForecastIndicators: {
    observedCount: number;
    forecastCount: number;
    latestObserved: AssetObservation | null;
    latestForecast: AssetObservation | null;
    historicalStats: AssetObservedSnapshot['historicalStats'];
  };
  sectorIndicators: EvaluatedSectorIndicator[];
  scenarioResults: Array<{
    id: string;
    name: string;
    createdAt: string;
    params: SimulationParams;
    summary: SimulationRunRecord['summary'];
    assetPeakComposite: number | null;
    assetPeakDate: string | null;
  }>;
  dataGaps: string[];
  scientificLimitations: string[];
  exportEntitlement: AssetIntelligencePayload['exportEntitlement'];
}

