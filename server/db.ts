import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import type { Pool as PgPool, PoolClient as PgClient } from 'pg';
import type {
  AlertLogRecord,
  AlertSeverity,
  AlertStatus,
  AssetObservation,
  AssetRiskScore,
  ConnectorStatusItem,
  Era5BaselinePoint,
  IngestRunRecord,
  OverviewPayload,
  PolygonLayerId,
  PolygonRiskRecord,
  RiskLevel,
  SimulationDayAssetPoint,
  SimulationParams,
  SimulationRunRecord,
  TwinAsset,
  UnifiedAlert,
} from '../src/types/gcdtp.ts';

const { Pool } = pg;

export interface SimulationPolygonPoint {
  layer: 'h3-res4' | 'catchments';
  polygonId: string;
  day: number;
  composite: number;
  drought: number;
  flood: number;
  heat: number;
}

export type AssetObservationWithSoil = AssetObservation & {
  soilMoisture?: number | null;
};

export type SimulationRunRecordWithPolygons = SimulationRunRecord & {
  polygonResults?: SimulationPolygonPoint[];
};

export type AssetSensitivityPatch = Partial<{
  floodSensitivity: number;
  droughtSensitivity: number;
  heatSensitivity: number;
  soilCapacityMm: number;
  floodThresholdMm: number;
  heatThresholdC: number;
  notes: string;
}>;

export type SaveSimulationInput = {
  id: string;
  name: string;
  scope: 'portfolio' | 'asset';
  targetAssetId: string | null;
  params: SimulationParams;
  summary: SimulationRunRecord['summary'];
  results: SimulationDayAssetPoint[];
  polygonResults?: SimulationPolygonPoint[];
};

export interface DbAdapter {
  readonly kind: 'sqlite' | 'postgres';
  init(): Promise<void>;
  close(): Promise<void>;
  getHealthCounts(): Promise<{ assetCount: number; observationCount: number }>;
  listAssets(): Promise<TwinAsset[]>;
  updateAssetSensitivity(assetId: string, patch: AssetSensitivityPatch): Promise<TwinAsset | null>;
  upsertObservationsAndScores(
    observations: AssetObservationWithSoil[],
    scores: AssetRiskScore[]
  ): Promise<number>;
  syncAlertsFromRiskScores(assets: TwinAsset[], scores: AssetRiskScore[]): Promise<UnifiedAlert[]>;
  listAlerts(): Promise<UnifiedAlert[]>;
  insertAlertLog(
    alertId: string,
    assetId: string,
    action: AlertLogRecord['action'],
    actor: string,
    note: string
  ): Promise<AlertLogRecord>;
  listAlertLogs(limit?: number): Promise<AlertLogRecord[]>;
  updateAlertStatusInDb(
    id: string,
    status: AlertStatus,
    actor?: string,
    note?: string
  ): Promise<UnifiedAlert | null>;
  upsertPolygonRisks(rows: PolygonRiskRecord[]): Promise<number>;
  listPolygonRiskDates(layer: PolygonLayerId): Promise<string[]>;
  getPolygonRiskStats(): Promise<{ count: number; latestFetchedAt: string | null }>;
  listPolygonRisks(layer: PolygonLayerId, date?: string): Promise<PolygonRiskRecord[]>;
  upsertEra5Baselines(rows: Era5BaselinePoint[]): Promise<number>;
  listEra5Baselines(): Promise<Era5BaselinePoint[]>;
  countEra5Baselines(): Promise<number>;
  insertIngestRun(
    status: IngestRunRecord['status'],
    sources: Record<string, string>,
    rowsUpserted: number,
    error: string | null,
    startedAt: string,
    finishedAt: string | null
  ): Promise<IngestRunRecord>;
  getLastIngestRun(): Promise<IngestRunRecord | null>;
  cacheScenarioPolygonResults(params: SimulationParams, polygonResults: SimulationPolygonPoint[]): void;
  saveSimulationRun(record: SaveSimulationInput): Promise<SimulationRunRecordWithPolygons>;
  listSimulationRuns(limit?: number): Promise<SimulationRunRecordWithPolygons[]>;
  listLatestNonForecastWaterStores(): Promise<Record<string, number>>;
  listObservations(assetId?: string): Promise<AssetObservationWithSoil[]>;
  listRiskScores(assetId?: string): Promise<AssetRiskScore[]>;
  getOverviewPayload(): Promise<OverviewPayload>;
}

export const SEEDED_ASSETS: Omit<TwinAsset, 'updatedAt'>[] = [
  {
    id: 'ENG-001',
    name: 'Morupule B Power Station',
    sector: 'Energy / Thermal',
    type: 'Thermal Power Complex',
    location: 'Palapye, Central District',
    lat: -22.5167,
    lon: 27.1167,
    coordApprox: true,
    floodSensitivity: 0.75,
    droughtSensitivity: 1.05,
    heatSensitivity: 1.25,
    soilCapacityMm: 110,
    floodThresholdMm: 60,
    heatThresholdC: 35,
    sensitivityIsPlaceholder: true,
    notes: 'Air-cooled coal generation complex sensitive to ambient temperature spikes.',
  },
  {
    id: 'WAT-002',
    name: 'Gaborone Dam',
    sector: 'Water / Reservoir',
    type: 'Bulk Storage Reservoir',
    location: 'Gaborone, South-East District',
    lat: -24.7167,
    lon: 25.9167,
    coordApprox: true,
    floodSensitivity: 1.15,
    droughtSensitivity: 1.25,
    heatSensitivity: 0.95,
    soilCapacityMm: 130,
    floodThresholdMm: 48,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'Primary municipal reservoir fed by Notwane catchment inflows.',
  },
  {
    id: 'URB-003',
    name: 'Gaborone CBD',
    sector: 'Urban / District',
    type: 'Metropolitan Core',
    location: 'Gaborone, South-East District',
    lat: -24.6541,
    lon: 25.9089,
    coordApprox: true,
    floodSensitivity: 1.3,
    droughtSensitivity: 0.85,
    heatSensitivity: 1.15,
    soilCapacityMm: 90,
    floodThresholdMm: 42,
    heatThresholdC: 35,
    sensitivityIsPlaceholder: true,
    notes: 'High impervious surface fraction amplifying flash-runoff and urban heat.',
  },
  {
    id: 'WAT-004',
    name: 'Notwane Catchment',
    sector: 'Water / Basin',
    type: 'HydroBASINS Upstream Sub-basin',
    location: 'South-East District, Botswana',
    lat: -24.85,
    lon: 25.78,
    coordApprox: true,
    floodSensitivity: 1.2,
    droughtSensitivity: 1.15,
    heatSensitivity: 0.9,
    soilCapacityMm: 140,
    floodThresholdMm: 46,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'Upstream drainage contributing area to Gaborone Dam.',
  },
  {
    id: 'URB-005',
    name: 'Francistown Hub',
    sector: 'Urban / Logistics',
    type: 'Northern Urban Corridor',
    location: 'Francistown, North-East District',
    lat: -21.17,
    lon: 27.51,
    coordApprox: true,
    floodSensitivity: 1.1,
    droughtSensitivity: 0.95,
    heatSensitivity: 1.1,
    soilCapacityMm: 100,
    floodThresholdMm: 50,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'Northern rail and road interchange near Tati river confluence.',
  },
  {
    id: 'MIN-006',
    name: 'Orapa Diamond Mine',
    sector: 'Mining',
    type: 'Open-Pit Mining Complex',
    location: 'Boteti District, Botswana',
    lat: -21.3,
    lon: 25.37,
    coordApprox: true,
    floodSensitivity: 0.7,
    droughtSensitivity: 1.1,
    heatSensitivity: 1.15,
    soilCapacityMm: 115,
    floodThresholdMm: 65,
    heatThresholdC: 37,
    sensitivityIsPlaceholder: true,
    notes: 'Semi-arid extraction complex reliant on groundwater and dewatering control.',
  },
  {
    id: 'MIN-007',
    name: 'Jwaneng Diamond Mine',
    sector: 'Mining',
    type: 'Open-Pit Mining Complex',
    location: 'Southern District, Botswana',
    lat: -24.6,
    lon: 24.7,
    coordApprox: true,
    floodSensitivity: 0.6,
    droughtSensitivity: 1.15,
    heatSensitivity: 1.1,
    soilCapacityMm: 115,
    floodThresholdMm: 65,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'High-value industrial mine in arid Kalahari fringe basin.',
  },
  {
    id: 'ECO-008',
    name: 'Maun / Okavango Delta',
    sector: 'Ecology / Tourism',
    type: 'Alluvial Wetland Basin',
    location: 'Ngamiland, Botswana',
    lat: -19.98,
    lon: 23.42,
    coordApprox: true,
    floodSensitivity: 1.05,
    droughtSensitivity: 1.2,
    heatSensitivity: 1.0,
    soilCapacityMm: 150,
    floodThresholdMm: 52,
    heatThresholdC: 37,
    sensitivityIsPlaceholder: true,
    notes: 'Seasonal flood-pulse wetland ecosystem and regional tourism gateway.',
  },
  {
    id: 'ECO-009',
    name: 'Chobe / Kasane Basin',
    sector: 'Ecology / River',
    type: 'Riparian Floodplain',
    location: 'Chobe District, Botswana',
    lat: -17.8,
    lon: 25.15,
    coordApprox: true,
    floodSensitivity: 1.2,
    droughtSensitivity: 1.0,
    heatSensitivity: 0.95,
    soilCapacityMm: 145,
    floodThresholdMm: 50,
    heatThresholdC: 37,
    sensitivityIsPlaceholder: true,
    notes: 'Riparian treatment and wetland corridor on the Chobe-Zambezi confluence.',
  },
  {
    id: 'TRN-010',
    name: 'Kazungula Bridge Corridor',
    sector: 'Transport / Border',
    type: 'SADC Transboundary Crossing',
    location: 'Chobe, Botswana / Zambia',
    lat: -17.7886,
    lon: 25.2586,
    coordApprox: true,
    floodSensitivity: 1.1,
    droughtSensitivity: 0.75,
    heatSensitivity: 1.05,
    soilCapacityMm: 105,
    floodThresholdMm: 52,
    heatThresholdC: 36,
    sensitivityIsPlaceholder: true,
    notes: 'Strategic north-south SADC road-rail river crossing over the Zambezi.',
  },
];

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

export function getDbPath(): string {
  return process.env.GCDTP_DB_PATH || path.resolve(process.cwd(), 'data', 'gcdtp.db');
}

export function isPostgresDb(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim() !== '');
}

function clampSensitivityUpdate(current: TwinAsset, patch: AssetSensitivityPatch) {
  const clampSens = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0.2, Math.min(2.5, v)) : fallback;

  return {
    floodSensitivity: clampSens(patch.floodSensitivity, current.floodSensitivity),
    droughtSensitivity: clampSens(patch.droughtSensitivity, current.droughtSensitivity),
    heatSensitivity: clampSens(patch.heatSensitivity, current.heatSensitivity),
    soilCapacityMm:
      typeof patch.soilCapacityMm === 'number' && Number.isFinite(patch.soilCapacityMm)
        ? Math.max(30, Math.min(400, patch.soilCapacityMm))
        : current.soilCapacityMm,
    floodThresholdMm:
      typeof patch.floodThresholdMm === 'number' && Number.isFinite(patch.floodThresholdMm)
        ? Math.max(15, Math.min(150, patch.floodThresholdMm))
        : current.floodThresholdMm,
    heatThresholdC:
      typeof patch.heatThresholdC === 'number' && Number.isFinite(patch.heatThresholdC)
        ? Math.max(25, Math.min(48, patch.heatThresholdC))
        : current.heatThresholdC,
    notes: typeof patch.notes === 'string' ? patch.notes.slice(0, 400) : current.notes,
    updatedAt: new Date().toISOString(),
  };
}

function buildOverviewFromParts(
  assets: TwinAsset[],
  allObs: AssetObservationWithSoil[],
  allScores: AssetRiskScore[],
  alerts: UnifiedAlert[],
  lastIngest: IngestRunRecord | null
): OverviewPayload {
  const observationsByAsset: Record<string, AssetObservation[]> = {};
  const scoresByAsset: Record<string, AssetRiskScore[]> = {};
  const latestScores: Record<string, AssetRiskScore> = {};

  for (const a of assets) {
    observationsByAsset[a.id] = [];
    scoresByAsset[a.id] = [];
  }

  for (const obs of allObs) {
    if (!observationsByAsset[obs.assetId]) observationsByAsset[obs.assetId] = [];
    observationsByAsset[obs.assetId].push(obs);
  }

  const today = new Date().toISOString().slice(0, 10);
  for (const sc of allScores) {
    if (!scoresByAsset[sc.assetId]) scoresByAsset[sc.assetId] = [];
    scoresByAsset[sc.assetId].push(sc);
  }

  for (const a of assets) {
    const list = scoresByAsset[a.id] || [];
    if (list.length > 0) {
      const todayOrPrior = list.filter((s) => s.date <= today);
      latestScores[a.id] = todayOrPrior.length > 0 ? todayOrPrior[todayOrPrior.length - 1] : list[0];
    }
  }

  const sourcesList = Array.from(new Set(allObs.map((o) => o.source)));
  let syncMode: OverviewPayload['syncMode'] = 'no-data';
  if (allObs.length > 0) {
    const hasOpenMeteo = sourcesList.some((s) => s.includes('open-meteo'));
    const hasSynthetic = sourcesList.some((s) => s.includes('synthetic'));
    const hasFlood = lastIngest?.sources?.['open-meteo-flood'] === 'live';
    if (hasSynthetic && !hasOpenMeteo) syncMode = 'synthetic';
    else if (hasOpenMeteo && (hasFlood || !hasSynthetic)) syncMode = 'live';
    else syncMode = 'mixed';
  }

  const connectors: ConnectorStatusItem[] = [
    {
      id: 'open-meteo-forecast',
      name: 'Open-Meteo Weather Forecast',
      category: 'Weather & ET₀',
      status:
        lastIngest?.sources?.['open-meteo-forecast'] === 'live'
          ? 'live'
          : lastIngest?.sources?.['open-meteo-forecast'] === 'unavailable'
          ? 'unavailable'
          : allObs.length > 0
          ? 'mixed'
          : 'unavailable',
      lastSync: lastIngest?.finishedAt ?? null,
      url: 'https://api.open-meteo.com/v1/forecast',
      detail: '14-day observed history + 8-day forecast (precip, tmax, tmin, ET₀, wind) across all 10 assets.',
    },
    {
      id: 'open-meteo-flood',
      name: 'Open-Meteo GloFAS Flood API',
      category: 'River Discharge',
      status:
        lastIngest?.sources?.['open-meteo-flood'] === 'live'
          ? 'live'
          : lastIngest?.sources?.['open-meteo-flood'] === 'unavailable'
          ? 'unavailable'
          : 'unavailable',
      lastSync: lastIngest?.finishedAt ?? null,
      url: 'https://flood-api.open-meteo.com/v1/flood',
      detail: 'Daily modelled river discharge (m³/s) for river and basin assets.',
    },
    {
      id: 'pc-sentinel2',
      name: 'Planetary Computer Sentinel-2 L2A',
      category: 'Earth Observation',
      status: 'planned',
      lastSync: null,
      url: 'https://planetarycomputer.microsoft.com/api/stac/v1/search',
      detail: 'On-demand AOI optical & NDVI map layer; planned for automated time-series ingestion.',
    },
    {
      id: 'dea-wofs',
      name: 'Digital Earth Africa WOfS',
      category: 'Surface Water',
      status: 'planned',
      lastSync: null,
      url: 'https://explorer.digitalearth.africa/stac/search',
      detail: 'On-demand Gaborone Dam & Notwane observed water tiles; planned for automated timeseries.',
    },
    {
      id: 'nasa-firms',
      name: 'NASA FIRMS Active Fire',
      category: 'Thermal / Wildfire',
      status: 'planned',
      lastSync: null,
      url: 'https://firms.modaps.eosdis.nasa.gov/api/',
      detail: 'Planned thermal anomaly hotspot connector (requires FIRMS_MAP_KEY).',
    },
    {
      id: 'dem-elevation',
      name: 'Copernicus / SRTM DEM',
      category: 'Terrain / Elevation',
      status: 'planned',
      lastSync: null,
      url: 'https://portal.opentopography.org/',
      detail: 'Not connected; 3D viewer honestly operates on WGS84 Ellipsoid (No DEM).',
    },
  ];

  return {
    syncMode,
    lastSyncAt: lastIngest?.finishedAt ?? null,
    assets,
    latestScores,
    observationsByAsset,
    scoresByAsset,
    alerts,
    lastIngest,
    connectors,
  };
}

function mapAssetRow(r: Record<string, unknown>): TwinAsset {
  return {
    id: String(r.id),
    name: String(r.name),
    sector: String(r.sector),
    type: String(r.type),
    location: String(r.location),
    lat: Number(r.lat),
    lon: Number(r.lon),
    coordApprox: Boolean(r.coordApprox),
    floodSensitivity: Number(r.floodSensitivity),
    droughtSensitivity: Number(r.droughtSensitivity),
    heatSensitivity: Number(r.heatSensitivity),
    soilCapacityMm: Number(r.soilCapacityMm),
    floodThresholdMm: Number(r.floodThresholdMm),
    heatThresholdC: Number(r.heatThresholdC),
    sensitivityIsPlaceholder: Boolean(r.sensitivityIsPlaceholder),
    notes: String(r.notes || ''),
    updatedAt: String(r.updatedAt),
  };
}

function mapAlertRow(r: Record<string, unknown>): UnifiedAlert {
  return {
    id: String(r.id),
    assetId: String(r.assetId),
    assetName: String(r.assetName),
    hazard: String(r.hazard),
    severity: String(r.severity) as AlertSeverity,
    riskIndex: Number(r.riskIndex),
    message: String(r.message),
    status: String(r.status) as AlertStatus,
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  };
}

function mapAlertLogRow(r: Record<string, unknown>): AlertLogRecord {
  return {
    id: Number(r.id),
    alertId: String(r.alertId),
    assetId: String(r.assetId),
    action: String(r.action) as AlertLogRecord['action'],
    actor: String(r.actor),
    note: String(r.note || ''),
    createdAt: String(r.createdAt),
  };
}

function mapPolygonRiskRow(r: Record<string, unknown>): PolygonRiskRecord {
  return {
    polygonId: String(r.polygonId),
    layer: String(r.layer) as PolygonLayerId,
    date: String(r.date),
    flood: Number(r.flood),
    drought: Number(r.drought),
    heat: Number(r.heat),
    composite: Number(r.composite),
    precipMm: r.precipMm === null || r.precipMm === undefined ? null : Number(r.precipMm),
    tempMaxC: r.tempMaxC === null || r.tempMaxC === undefined ? null : Number(r.tempMaxC),
    et0Mm: r.et0Mm === null || r.et0Mm === undefined ? null : Number(r.et0Mm),
    soilMoisture: r.soilMoisture === null || r.soilMoisture === undefined ? null : Number(r.soilMoisture),
    dischargeM3s: r.dischargeM3s === null || r.dischargeM3s === undefined ? null : Number(r.dischargeM3s),
    anomalyC: r.anomalyC === null || r.anomalyC === undefined ? null : Number(r.anomalyC),
    spi: r.spi === null || r.spi === undefined ? null : Number(r.spi),
    inflowM3s: r.inflowM3s === null || r.inflowM3s === undefined ? null : Number(r.inflowM3s),
    waterStoreMm: r.waterStoreMm === null || r.waterStoreMm === undefined ? null : Number(r.waterStoreMm),
    source: String(r.source),
    fetchedAt: String(r.fetchedAt),
  };
}

function mapEra5BaselineRow(r: Record<string, unknown>): Era5BaselinePoint {
  return {
    regionKey: String(r.regionKey),
    doy: Number(r.doy),
    tempMaxMeanC: Number(r.tempMaxMeanC),
    tempMaxStdC: Number(r.tempMaxStdC),
    precip30dMeanMm: Number(r.precip30dMeanMm),
    precip30dStdMm: Number(r.precip30dStdMm),
    source: String(r.source),
    fetchedAt: String(r.fetchedAt),
  };
}

function mapIngestRunRow(r: Record<string, unknown>): IngestRunRecord {
  let sources: Record<string, string> = {};
  try {
    sources = JSON.parse(String(r.sourcesJson || '{}'));
  } catch {
    sources = {};
  }
  return {
    id: Number(r.id),
    status: String(r.status) as IngestRunRecord['status'],
    sources,
    rowsUpserted: Number(r.rowsUpserted),
    error: r.error ? String(r.error) : null,
    startedAt: String(r.startedAt),
    finishedAt: r.finishedAt ? String(r.finishedAt) : null,
  };
}

function mapSimulationRunRow(r: Record<string, unknown>): SimulationRunRecordWithPolygons {
  let polygonResults: SimulationPolygonPoint[] = [];
  if (typeof r.polygonResultsJson === 'string' && r.polygonResultsJson.trim()) {
    try {
      polygonResults = JSON.parse(r.polygonResultsJson) as SimulationPolygonPoint[];
    } catch {
      polygonResults = [];
    }
  }
  return {
    id: String(r.id),
    name: String(r.name),
    scope: String(r.scope) as 'portfolio' | 'asset',
    targetAssetId: r.targetAssetId ? String(r.targetAssetId) : null,
    params: JSON.parse(String(r.paramsJson)),
    summary: JSON.parse(String(r.summaryJson)),
    results: JSON.parse(String(r.resultsJson)),
    polygonResults,
    createdAt: String(r.createdAt),
  };
}

function mapObservationRow(r: Record<string, unknown>): AssetObservationWithSoil {
  return {
    id: Number(r.id),
    assetId: String(r.assetId),
    date: String(r.date),
    isForecast: Boolean(r.isForecast),
    precipMm: r.precipMm === null || r.precipMm === undefined ? null : Number(r.precipMm),
    tempMaxC: r.tempMaxC === null || r.tempMaxC === undefined ? null : Number(r.tempMaxC),
    tempMinC: r.tempMinC === null || r.tempMinC === undefined ? null : Number(r.tempMinC),
    et0Mm: r.et0Mm === null || r.et0Mm === undefined ? null : Number(r.et0Mm),
    windMaxKmh: r.windMaxKmh === null || r.windMaxKmh === undefined ? null : Number(r.windMaxKmh),
    riverDischargeM3s:
      r.riverDischargeM3s === null || r.riverDischargeM3s === undefined ? null : Number(r.riverDischargeM3s),
    soilMoisture:
      r.soil_moisture === null || r.soil_moisture === undefined ? null : Number(r.soil_moisture),
    source: String(r.source),
    fetchedAt: String(r.fetchedAt),
  };
}

function mapRiskScoreRow(r: Record<string, unknown>): AssetRiskScore {
  return {
    id: Number(r.id),
    assetId: String(r.assetId),
    date: String(r.date),
    isForecast: Boolean(r.isForecast),
    waterStoreMm: Number(r.waterStoreMm),
    floodIndex: Number(r.floodIndex),
    droughtIndex: Number(r.droughtIndex),
    heatIndex: Number(r.heatIndex),
    compositeRisk: Number(r.compositeRisk),
    riskLevel: String(r.riskLevel) as RiskLevel,
    computedAt: String(r.computedAt),
  };
}

let pendingSimulationPolygonCache: {
  paramsKey: string;
  polygonResults: SimulationPolygonPoint[];
} | null = null;

function makeSimParamsKey(params: SimulationParams): string {
  return JSON.stringify({
    scope: params.scope,
    targetAssetId: params.targetAssetId ?? null,
    rainMmPerDay: params.rainMmPerDay,
    tempDeltaC: params.tempDeltaC,
    durationDays: params.durationDays,
    horizonDays: params.horizonDays,
  });
}

export function cacheScenarioPolygonResults(
  params: SimulationParams,
  polygonResults: SimulationPolygonPoint[]
): void {
  pendingSimulationPolygonCache = {
    paramsKey: makeSimParamsKey(params),
    polygonResults,
  };
}

function resolvePolygonResults(record: SaveSimulationInput): SimulationPolygonPoint[] {
  if (record.polygonResults !== undefined) return record.polygonResults;
  const key = makeSimParamsKey(record.params);
  if (pendingSimulationPolygonCache && pendingSimulationPolygonCache.paramsKey === key) {
    const cached = pendingSimulationPolygonCache.polygonResults;
    pendingSimulationPolygonCache = null;
    return cached;
  }
  return [];
}

function computeAssetAlertAction(
  asset: TwinAsset,
  scores: AssetRiskScore[],
  existing: UnifiedAlert | undefined,
  today: string,
  nowIso: string
):
  | {
      upsert: {
        id: string;
        assetId: string;
        assetName: string;
        hazard: string;
        severity: AlertSeverity;
        riskIndex: number;
        message: string;
        status: AlertStatus;
        source: string;
        createdAt: string;
        updatedAt: string;
      };
      log?: {
        alertId: string;
        assetId: string;
        action: AlertLogRecord['action'];
        actor: string;
        note: string;
      };
    }
  | null {
  const windowScores = scores.filter((s) => s.assetId === asset.id && s.date >= today);
  if (windowScores.length === 0) return null;

  let peak = windowScores[0];
  for (const s of windowScores) {
    if (s.compositeRisk > peak.compositeRisk) peak = s;
  }

  const alertId = `auto-${asset.id}`;
  const dominantHazard =
    peak.floodIndex >= peak.droughtIndex && peak.floodIndex >= peak.heatIndex
      ? 'Flood & Runoff'
      : peak.droughtIndex >= peak.heatIndex
      ? 'Drought & Moisture Deficit'
      : 'Thermal Heat Stress';

  if (peak.compositeRisk >= 55) {
    const severity: AlertSeverity = peak.compositeRisk >= 75 ? 'critical' : 'high';
    const nextStatus: AlertStatus =
      existing && existing.status === 'acknowledged' ? 'acknowledged' : 'open';
    const message = `${dominantHazard} outlook reached ${peak.compositeRisk}/100 on ${peak.date} (Water store ${peak.waterStoreMm} mm).`;
    return {
      upsert: {
        id: alertId,
        assetId: asset.id,
        assetName: asset.name,
        hazard: dominantHazard,
        severity,
        riskIndex: peak.compositeRisk,
        message,
        status: nextStatus,
        source: 'risk-engine',
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      },
    };
  }

  if (existing && existing.status !== 'resolved') {
    return {
      upsert: {
        id: alertId,
        assetId: asset.id,
        assetName: asset.name,
        hazard: dominantHazard,
        severity: peak.riskLevel as AlertSeverity,
        riskIndex: peak.compositeRisk,
        message: `Risk outlook subsided to ${peak.compositeRisk}/100 (${peak.riskLevel}); auto-resolved.`,
        status: 'resolved',
        source: 'risk-engine',
        createdAt: existing.createdAt,
        updatedAt: nowIso,
      },
      log: {
        alertId,
        assetId: asset.id,
        action: 'auto-resolved',
        actor: 'risk-engine',
        note: `Risk dropped below 55/100 threshold (peak ${peak.compositeRisk}/100).`,
      },
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// SQLite implementation (node:sqlite)
// ---------------------------------------------------------------------------

export function getDb(): DatabaseSync {
  const dbPath = getDbPath();
  if (dbInstance && dbInstancePath === dbPath) return dbInstance;
  if (dbInstance && dbInstancePath !== dbPath) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors on db switch in tests
    }
    dbInstance = null;
    dbInstancePath = null;
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sector TEXT NOT NULL,
      type TEXT NOT NULL,
      location TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      coordApprox INTEGER NOT NULL DEFAULT 1,
      floodSensitivity REAL NOT NULL,
      droughtSensitivity REAL NOT NULL,
      heatSensitivity REAL NOT NULL,
      soilCapacityMm REAL NOT NULL,
      floodThresholdMm REAL NOT NULL,
      heatThresholdC REAL NOT NULL,
      sensitivityIsPlaceholder INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assetId TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      isForecast INTEGER NOT NULL DEFAULT 0,
      precipMm REAL,
      tempMaxC REAL,
      tempMinC REAL,
      et0Mm REAL,
      windMaxKmh REAL,
      riverDischargeM3s REAL,
      soil_moisture REAL,
      source TEXT NOT NULL,
      fetchedAt TEXT NOT NULL,
      UNIQUE(assetId, date)
    );

    CREATE TABLE IF NOT EXISTS risk_scores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assetId TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      isForecast INTEGER NOT NULL DEFAULT 0,
      waterStoreMm REAL NOT NULL,
      floodIndex INTEGER NOT NULL,
      droughtIndex INTEGER NOT NULL,
      heatIndex INTEGER NOT NULL,
      compositeRisk INTEGER NOT NULL,
      riskLevel TEXT NOT NULL,
      computedAt TEXT NOT NULL,
      UNIQUE(assetId, date)
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      assetId TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      assetName TEXT NOT NULL,
      hazard TEXT NOT NULL,
      severity TEXT NOT NULL,
      riskIndex INTEGER NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      source TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS simulation_runs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      scope TEXT NOT NULL,
      targetAssetId TEXT,
      paramsJson TEXT NOT NULL,
      summaryJson TEXT NOT NULL,
      resultsJson TEXT NOT NULL,
      polygonResultsJson TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ingest_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL,
      sourcesJson TEXT NOT NULL,
      rowsUpserted INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      startedAt TEXT NOT NULL,
      finishedAt TEXT
    );

    CREATE TABLE IF NOT EXISTS polygon_risk (
      polygonId TEXT NOT NULL,
      layer TEXT NOT NULL,
      date TEXT NOT NULL,
      flood INTEGER NOT NULL,
      drought INTEGER NOT NULL,
      heat INTEGER NOT NULL,
      composite INTEGER NOT NULL DEFAULT 0,
      precipMm REAL,
      tempMaxC REAL,
      et0Mm REAL,
      soilMoisture REAL,
      dischargeM3s REAL,
      anomalyC REAL,
      spi REAL,
      inflowM3s REAL,
      waterStoreMm REAL,
      source TEXT NOT NULL,
      fetchedAt TEXT NOT NULL,
      PRIMARY KEY (polygonId, layer, date)
    );

    CREATE INDEX IF NOT EXISTS idx_polygon_risk_layer_date ON polygon_risk(layer, date);

    CREATE TABLE IF NOT EXISTS era5_baseline (
      regionKey TEXT NOT NULL,
      doy INTEGER NOT NULL,
      tempMaxMeanC REAL NOT NULL,
      tempMaxStdC REAL NOT NULL,
      precip30dMeanMm REAL NOT NULL,
      precip30dStdMm REAL NOT NULL,
      source TEXT NOT NULL,
      fetchedAt TEXT NOT NULL,
      PRIMARY KEY (regionKey, doy)
    );

    CREATE TABLE IF NOT EXISTS alert_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alertId TEXT NOT NULL,
      assetId TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL
    );
  `);

  // Safe migrations for existing SQLite databases
  const obsCols = db.prepare('PRAGMA table_info(observations)').all() as Array<{ name: string }>;
  if (!obsCols.some((c) => c.name === 'soil_moisture')) {
    db.exec('ALTER TABLE observations ADD COLUMN soil_moisture REAL;');
  }
  const simCols = db.prepare('PRAGMA table_info(simulation_runs)').all() as Array<{ name: string }>;
  if (!simCols.some((c) => c.name === 'polygonResultsJson')) {
    db.exec('ALTER TABLE simulation_runs ADD COLUMN polygonResultsJson TEXT;');
  }

  seedInitialAssets(db);
  dbInstance = db;
  dbInstancePath = dbPath;
  return db;
}

function seedInitialAssets(db: DatabaseSync): void {
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM assets').get() as { cnt: number };
  if (existing && existing.cnt >= SEEDED_ASSETS.length) return;
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO assets (
      id, name, sector, type, location, lat, lon, coordApprox,
      floodSensitivity, droughtSensitivity, heatSensitivity,
      soilCapacityMm, floodThresholdMm, heatThresholdC,
      sensitivityIsPlaceholder, notes, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `);

  for (const a of SEEDED_ASSETS) {
    stmt.run(
      a.id,
      a.name,
      a.sector,
      a.type,
      a.location,
      a.lat,
      a.lon,
      a.coordApprox ? 1 : 0,
      a.floodSensitivity,
      a.droughtSensitivity,
      a.heatSensitivity,
      a.soilCapacityMm,
      a.floodThresholdMm,
      a.heatThresholdC,
      a.sensitivityIsPlaceholder ? 1 : 0,
      a.notes,
      now
    );
  }
}

export function listAssets(): TwinAsset[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM assets ORDER BY id ASC').all() as Array<Record<string, unknown>>;
  return rows.map(mapAssetRow);
}

export function updateAssetSensitivity(
  assetId: string,
  patch: AssetSensitivityPatch
): TwinAsset | null {
  const db = getDb();
  const current = listAssets().find((a) => a.id === assetId);
  if (!current) return null;
  const updated = clampSensitivityUpdate(current, patch);

  db.prepare(`
    UPDATE assets SET
      floodSensitivity = ?,
      droughtSensitivity = ?,
      heatSensitivity = ?,
      soilCapacityMm = ?,
      floodThresholdMm = ?,
      heatThresholdC = ?,
      sensitivityIsPlaceholder = 0,
      notes = ?,
      updatedAt = ?
    WHERE id = ?
  `).run(
    updated.floodSensitivity,
    updated.droughtSensitivity,
    updated.heatSensitivity,
    updated.soilCapacityMm,
    updated.floodThresholdMm,
    updated.heatThresholdC,
    updated.notes,
    updated.updatedAt,
    assetId
  );

  return listAssets().find((a) => a.id === assetId) ?? null;
}

export function upsertObservationsAndScores(
  observations: AssetObservationWithSoil[],
  scores: AssetRiskScore[]
): number {
  const db = getDb();
  const obsStmt = db.prepare(`
    INSERT INTO observations (
      assetId, date, isForecast, precipMm, tempMaxC, tempMinC,
      et0Mm, windMaxKmh, riverDischargeM3s, soil_moisture, source, fetchedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(assetId, date) DO UPDATE SET
      isForecast = excluded.isForecast,
      precipMm = excluded.precipMm,
      tempMaxC = excluded.tempMaxC,
      tempMinC = excluded.tempMinC,
      et0Mm = excluded.et0Mm,
      windMaxKmh = excluded.windMaxKmh,
      riverDischargeM3s = excluded.riverDischargeM3s,
      soil_moisture = excluded.soil_moisture,
      source = excluded.source,
      fetchedAt = excluded.fetchedAt
  `);

  const scoreStmt = db.prepare(`
    INSERT INTO risk_scores (
      assetId, date, isForecast, waterStoreMm, floodIndex,
      droughtIndex, heatIndex, compositeRisk, riskLevel, computedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(assetId, date) DO UPDATE SET
      isForecast = excluded.isForecast,
      waterStoreMm = excluded.waterStoreMm,
      floodIndex = excluded.floodIndex,
      droughtIndex = excluded.droughtIndex,
      heatIndex = excluded.heatIndex,
      compositeRisk = excluded.compositeRisk,
      riskLevel = excluded.riskLevel,
      computedAt = excluded.computedAt
  `);

  db.exec('BEGIN;');
  try {
    for (const obs of observations) {
      obsStmt.run(
        obs.assetId,
        obs.date,
        obs.isForecast ? 1 : 0,
        obs.precipMm,
        obs.tempMaxC,
        obs.tempMinC,
        obs.et0Mm,
        obs.windMaxKmh,
        obs.riverDischargeM3s,
        obs.soilMoisture ?? null,
        obs.source,
        obs.fetchedAt
      );
    }
    for (const sc of scores) {
      scoreStmt.run(
        sc.assetId,
        sc.date,
        sc.isForecast ? 1 : 0,
        sc.waterStoreMm,
        sc.floodIndex,
        sc.droughtIndex,
        sc.heatIndex,
        sc.compositeRisk,
        sc.riskLevel,
        sc.computedAt
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return observations.length;
}

export function syncAlertsFromRiskScores(
  assets: TwinAsset[],
  scores: AssetRiskScore[]
): UnifiedAlert[] {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  const existingRows = db.prepare('SELECT * FROM alerts').all() as Array<Record<string, unknown>>;
  const existingById = new Map<string, UnifiedAlert>();
  for (const r of existingRows) {
    const mapped = mapAlertRow(r);
    existingById.set(mapped.id, mapped);
  }

  const upsertStmt = db.prepare(`
    INSERT INTO alerts (
      id, assetId, assetName, hazard, severity, riskIndex,
      message, status, source, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      hazard = excluded.hazard,
      severity = excluded.severity,
      riskIndex = excluded.riskIndex,
      message = excluded.message,
      status = excluded.status,
      updatedAt = excluded.updatedAt
  `);

  for (const asset of assets) {
    const transition = computeAssetAlertAction(
      asset,
      scores,
      existingById.get(`auto-${asset.id}`),
      today,
      nowIso
    );
    if (!transition) continue;
    const u = transition.upsert;
    upsertStmt.run(
      u.id,
      u.assetId,
      u.assetName,
      u.hazard,
      u.severity,
      u.riskIndex,
      u.message,
      u.status,
      u.source,
      u.createdAt,
      u.updatedAt
    );
    if (transition.log) {
      insertAlertLog(
        transition.log.alertId,
        transition.log.assetId,
        transition.log.action,
        transition.log.actor,
        transition.log.note
      );
    }
  }

  return listAlerts();
}

export function listAlerts(): UnifiedAlert[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM alerts ORDER BY
       CASE status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
       riskIndex DESC, updatedAt DESC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapAlertRow);
}

export function insertAlertLog(
  alertId: string,
  assetId: string,
  action: AlertLogRecord['action'],
  actor: string,
  note: string
): AlertLogRecord {
  const db = getDb();
  const createdAt = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO alert_logs (alertId, assetId, action, actor, note, createdAt)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(alertId, assetId, action, actor.slice(0, 80), note.slice(0, 300), createdAt);
  return {
    id: Number(info.lastInsertRowid),
    alertId,
    assetId,
    action,
    actor,
    note,
    createdAt,
  };
}

export function listAlertLogs(limit = 50): AlertLogRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM alert_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map(mapAlertLogRow);
}

export function updateAlertStatusInDb(
  id: string,
  status: AlertStatus,
  actor = 'Operator',
  note = ''
): UnifiedAlert | null {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const existing = listAlerts().find((a) => a.id === id);
  if (!existing) return null;
  const info = db
    .prepare('UPDATE alerts SET status = ?, updatedAt = ? WHERE id = ?')
    .run(status, nowIso, id);
  if (!info.changes) return null;
  insertAlertLog(id, existing.assetId, status, actor || 'Operator', note || `Marked ${status}`);
  return listAlerts().find((a) => a.id === id) ?? null;
}

export function upsertPolygonRisks(rows: PolygonRiskRecord[]): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO polygon_risk (
      polygonId, layer, date, flood, drought, heat, composite,
      precipMm, tempMaxC, et0Mm, soilMoisture, dischargeM3s,
      anomalyC, spi, inflowM3s, waterStoreMm, source, fetchedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(polygonId, layer, date) DO UPDATE SET
      flood = excluded.flood,
      drought = excluded.drought,
      heat = excluded.heat,
      composite = excluded.composite,
      precipMm = excluded.precipMm,
      tempMaxC = excluded.tempMaxC,
      et0Mm = excluded.et0Mm,
      soilMoisture = excluded.soilMoisture,
      dischargeM3s = excluded.dischargeM3s,
      anomalyC = excluded.anomalyC,
      spi = excluded.spi,
      inflowM3s = excluded.inflowM3s,
      waterStoreMm = excluded.waterStoreMm,
      source = excluded.source,
      fetchedAt = excluded.fetchedAt
  `);

  db.exec('BEGIN;');
  try {
    for (const r of rows) {
      stmt.run(
        r.polygonId,
        r.layer,
        r.date,
        r.flood,
        r.drought,
        r.heat,
        r.composite,
        r.precipMm,
        r.tempMaxC,
        r.et0Mm,
        r.soilMoisture,
        r.dischargeM3s,
        r.anomalyC,
        r.spi,
        r.inflowM3s,
        r.waterStoreMm,
        r.source,
        r.fetchedAt
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return rows.length;
}

export function listPolygonRiskDates(layer: PolygonLayerId): string[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT DISTINCT date FROM polygon_risk WHERE layer = ? ORDER BY date ASC')
    .all(layer) as Array<{ date: string }>;
  return rows.map((r) => String(r.date));
}

export function getPolygonRiskStats(): { count: number; latestFetchedAt: string | null } {
  const db = getDb();
  const row = db
    .prepare('SELECT COUNT(*) as cnt, MAX(fetchedAt) as latestFetchedAt FROM polygon_risk')
    .get() as { cnt: number; latestFetchedAt: string | null };
  return {
    count: Number(row?.cnt ?? 0),
    latestFetchedAt: row?.latestFetchedAt ? String(row.latestFetchedAt) : null,
  };
}

export function listPolygonRisks(layer: PolygonLayerId, date?: string): PolygonRiskRecord[] {
  const db = getDb();
  const rows = (
    date
      ? db
          .prepare('SELECT * FROM polygon_risk WHERE layer = ? AND date = ? ORDER BY polygonId ASC')
          .all(layer, date)
      : db
          .prepare('SELECT * FROM polygon_risk WHERE layer = ? ORDER BY date ASC, polygonId ASC')
          .all(layer)
  ) as Array<Record<string, unknown>>;
  return rows.map(mapPolygonRiskRow);
}

export function upsertEra5Baselines(rows: Era5BaselinePoint[]): number {
  if (rows.length === 0) return 0;
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO era5_baseline (
      regionKey, doy, tempMaxMeanC, tempMaxStdC, precip30dMeanMm, precip30dStdMm, source, fetchedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(regionKey, doy) DO UPDATE SET
      tempMaxMeanC = excluded.tempMaxMeanC,
      tempMaxStdC = excluded.tempMaxStdC,
      precip30dMeanMm = excluded.precip30dMeanMm,
      precip30dStdMm = excluded.precip30dStdMm,
      source = excluded.source,
      fetchedAt = excluded.fetchedAt
  `);
  db.exec('BEGIN;');
  try {
    for (const r of rows) {
      stmt.run(
        r.regionKey,
        r.doy,
        r.tempMaxMeanC,
        r.tempMaxStdC,
        r.precip30dMeanMm,
        r.precip30dStdMm,
        r.source,
        r.fetchedAt
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return rows.length;
}

export function listEra5Baselines(): Era5BaselinePoint[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM era5_baseline').all() as Array<Record<string, unknown>>;
  return rows.map(mapEra5BaselineRow);
}

export function countEra5Baselines(): number {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) as cnt FROM era5_baseline').get() as { cnt: number };
  return Number(row?.cnt ?? 0);
}

export function insertIngestRun(
  status: IngestRunRecord['status'],
  sources: Record<string, string>,
  rowsUpserted: number,
  error: string | null,
  startedAt: string,
  finishedAt: string | null
): IngestRunRecord {
  const db = getDb();
  const res = db
    .prepare(
      `INSERT INTO ingest_runs (status, sourcesJson, rowsUpserted, error, startedAt, finishedAt)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(status, JSON.stringify(sources), rowsUpserted, error, startedAt, finishedAt);
  return {
    id: Number(res.lastInsertRowid),
    status,
    sources,
    rowsUpserted,
    error,
    startedAt,
    finishedAt,
  };
}

export function getLastIngestRun(): IngestRunRecord | null {
  const db = getDb();
  const r = db
    .prepare('SELECT * FROM ingest_runs ORDER BY id DESC LIMIT 1')
    .get() as Record<string, unknown> | undefined;
  if (!r) return null;
  return mapIngestRunRow(r);
}

export function saveSimulationRun(record: SaveSimulationInput): SimulationRunRecordWithPolygons {
  const db = getDb();
  const createdAt = new Date().toISOString();
  const polygonResults = resolvePolygonResults(record);
  db.prepare(
    `INSERT INTO simulation_runs (id, name, scope, targetAssetId, paramsJson, summaryJson, resultsJson, polygonResultsJson, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.id,
    record.name,
    record.scope,
    record.targetAssetId,
    JSON.stringify(record.params),
    JSON.stringify(record.summary),
    JSON.stringify(record.results),
    JSON.stringify(polygonResults),
    createdAt
  );
  return { ...record, polygonResults, createdAt };
}

export function listSimulationRuns(limit = 20): SimulationRunRecordWithPolygons[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM simulation_runs ORDER BY createdAt DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map(mapSimulationRunRow);
}

export function listLatestNonForecastWaterStores(): Record<string, number> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT rs.assetId, rs.waterStoreMm
       FROM risk_scores rs
       INNER JOIN (
         SELECT assetId, MAX(date) AS maxDate
         FROM risk_scores
         WHERE isForecast = 0
         GROUP BY assetId
       ) latest ON rs.assetId = latest.assetId AND rs.date = latest.maxDate
       WHERE rs.isForecast = 0`
    )
    .all() as Array<{ assetId: string; waterStoreMm: number }>;
  const out: Record<string, number> = {};
  for (const r of rows) {
    out[String(r.assetId)] = Number(r.waterStoreMm);
  }
  return out;
}

export function listObservations(assetId?: string): AssetObservationWithSoil[] {
  const db = getDb();
  const rows = (
    assetId
      ? db.prepare('SELECT * FROM observations WHERE assetId = ? ORDER BY date ASC').all(assetId)
      : db.prepare('SELECT * FROM observations ORDER BY assetId ASC, date ASC').all()
  ) as Array<Record<string, unknown>>;
  return rows.map(mapObservationRow);
}

export function listRiskScores(assetId?: string): AssetRiskScore[] {
  const db = getDb();
  const rows = (
    assetId
      ? db.prepare('SELECT * FROM risk_scores WHERE assetId = ? ORDER BY date ASC').all(assetId)
      : db.prepare('SELECT * FROM risk_scores ORDER BY assetId ASC, date ASC').all()
  ) as Array<Record<string, unknown>>;
  return rows.map(mapRiskScoreRow);
}

export function getOverviewPayload(): OverviewPayload {
  return buildOverviewFromParts(
    listAssets(),
    listObservations(),
    listRiskScores(),
    listAlerts(),
    getLastIngestRun()
  );
}

class SqliteDbAdapter implements DbAdapter {
  readonly kind = 'sqlite' as const;

  async init(): Promise<void> {
    getDb();
  }

  async close(): Promise<void> {
    if (dbInstance) {
      try {
        dbInstance.close();
      } catch {
        // ignore close errors
      }
      dbInstance = null;
      dbInstancePath = null;
    }
  }

  async getHealthCounts(): Promise<{ assetCount: number; observationCount: number }> {
    const db = getDb();
    const assetCount = (db.prepare('SELECT COUNT(*) as cnt FROM assets').get() as { cnt: number }).cnt;
    const observationCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM observations').get() as { cnt: number }
    ).cnt;
    return { assetCount, observationCount };
  }

  async listAssets(): Promise<TwinAsset[]> {
    return listAssets();
  }

  async updateAssetSensitivity(
    assetId: string,
    patch: AssetSensitivityPatch
  ): Promise<TwinAsset | null> {
    return updateAssetSensitivity(assetId, patch);
  }

  async upsertObservationsAndScores(
    observations: AssetObservationWithSoil[],
    scores: AssetRiskScore[]
  ): Promise<number> {
    return upsertObservationsAndScores(observations, scores);
  }

  async syncAlertsFromRiskScores(
    assets: TwinAsset[],
    scores: AssetRiskScore[]
  ): Promise<UnifiedAlert[]> {
    return syncAlertsFromRiskScores(assets, scores);
  }

  async listAlerts(): Promise<UnifiedAlert[]> {
    return listAlerts();
  }

  async insertAlertLog(
    alertId: string,
    assetId: string,
    action: AlertLogRecord['action'],
    actor: string,
    note: string
  ): Promise<AlertLogRecord> {
    return insertAlertLog(alertId, assetId, action, actor, note);
  }

  async listAlertLogs(limit = 50): Promise<AlertLogRecord[]> {
    return listAlertLogs(limit);
  }

  async updateAlertStatusInDb(
    id: string,
    status: AlertStatus,
    actor = 'Operator',
    note = ''
  ): Promise<UnifiedAlert | null> {
    return updateAlertStatusInDb(id, status, actor, note);
  }

  async upsertPolygonRisks(rows: PolygonRiskRecord[]): Promise<number> {
    return upsertPolygonRisks(rows);
  }

  async listPolygonRiskDates(layer: PolygonLayerId): Promise<string[]> {
    return listPolygonRiskDates(layer);
  }

  async getPolygonRiskStats(): Promise<{ count: number; latestFetchedAt: string | null }> {
    return getPolygonRiskStats();
  }

  async listPolygonRisks(layer: PolygonLayerId, date?: string): Promise<PolygonRiskRecord[]> {
    return listPolygonRisks(layer, date);
  }

  async upsertEra5Baselines(rows: Era5BaselinePoint[]): Promise<number> {
    return upsertEra5Baselines(rows);
  }

  async listEra5Baselines(): Promise<Era5BaselinePoint[]> {
    return listEra5Baselines();
  }

  async countEra5Baselines(): Promise<number> {
    return countEra5Baselines();
  }

  async insertIngestRun(
    status: IngestRunRecord['status'],
    sources: Record<string, string>,
    rowsUpserted: number,
    error: string | null,
    startedAt: string,
    finishedAt: string | null
  ): Promise<IngestRunRecord> {
    return insertIngestRun(status, sources, rowsUpserted, error, startedAt, finishedAt);
  }

  async getLastIngestRun(): Promise<IngestRunRecord | null> {
    return getLastIngestRun();
  }

  cacheScenarioPolygonResults(
    params: SimulationParams,
    polygonResults: SimulationPolygonPoint[]
  ): void {
    cacheScenarioPolygonResults(params, polygonResults);
  }

  async saveSimulationRun(record: SaveSimulationInput): Promise<SimulationRunRecordWithPolygons> {
    return saveSimulationRun(record);
  }

  async listSimulationRuns(limit = 20): Promise<SimulationRunRecordWithPolygons[]> {
    return listSimulationRuns(limit);
  }

  async listLatestNonForecastWaterStores(): Promise<Record<string, number>> {
    return listLatestNonForecastWaterStores();
  }

  async listObservations(assetId?: string): Promise<AssetObservationWithSoil[]> {
    return listObservations(assetId);
  }

  async listRiskScores(assetId?: string): Promise<AssetRiskScore[]> {
    return listRiskScores(assetId);
  }

  async getOverviewPayload(): Promise<OverviewPayload> {
    return getOverviewPayload();
  }
}

// ---------------------------------------------------------------------------
// PostgreSQL implementation (pg, selected when DATABASE_URL is set)
// ---------------------------------------------------------------------------

class PostgresDbAdapter implements DbAdapter {
  readonly kind = 'postgres' as const;
  private pool: PgPool;
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const client = await this.pool.connect();
      try {
        await client.query(`
          CREATE TABLE IF NOT EXISTS assets (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            sector TEXT NOT NULL,
            type TEXT NOT NULL,
            location TEXT NOT NULL,
            lat DOUBLE PRECISION NOT NULL,
            lon DOUBLE PRECISION NOT NULL,
            "coordApprox" INTEGER NOT NULL DEFAULT 1,
            "floodSensitivity" DOUBLE PRECISION NOT NULL,
            "droughtSensitivity" DOUBLE PRECISION NOT NULL,
            "heatSensitivity" DOUBLE PRECISION NOT NULL,
            "soilCapacityMm" DOUBLE PRECISION NOT NULL,
            "floodThresholdMm" DOUBLE PRECISION NOT NULL,
            "heatThresholdC" DOUBLE PRECISION NOT NULL,
            "sensitivityIsPlaceholder" INTEGER NOT NULL DEFAULT 1,
            notes TEXT NOT NULL DEFAULT '',
            "updatedAt" TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS observations (
            id SERIAL PRIMARY KEY,
            "assetId" TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
            date TEXT NOT NULL,
            "isForecast" INTEGER NOT NULL DEFAULT 0,
            "precipMm" DOUBLE PRECISION,
            "tempMaxC" DOUBLE PRECISION,
            "tempMinC" DOUBLE PRECISION,
            "et0Mm" DOUBLE PRECISION,
            "windMaxKmh" DOUBLE PRECISION,
            "riverDischargeM3s" DOUBLE PRECISION,
            soil_moisture DOUBLE PRECISION,
            source TEXT NOT NULL,
            "fetchedAt" TEXT NOT NULL,
            UNIQUE("assetId", date)
          );

          CREATE TABLE IF NOT EXISTS risk_scores (
            id SERIAL PRIMARY KEY,
            "assetId" TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
            date TEXT NOT NULL,
            "isForecast" INTEGER NOT NULL DEFAULT 0,
            "waterStoreMm" DOUBLE PRECISION NOT NULL,
            "floodIndex" INTEGER NOT NULL,
            "droughtIndex" INTEGER NOT NULL,
            "heatIndex" INTEGER NOT NULL,
            "compositeRisk" INTEGER NOT NULL,
            "riskLevel" TEXT NOT NULL,
            "computedAt" TEXT NOT NULL,
            UNIQUE("assetId", date)
          );

          CREATE TABLE IF NOT EXISTS alerts (
            id TEXT PRIMARY KEY,
            "assetId" TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
            "assetName" TEXT NOT NULL,
            hazard TEXT NOT NULL,
            severity TEXT NOT NULL,
            "riskIndex" INTEGER NOT NULL,
            message TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'open',
            source TEXT NOT NULL,
            "createdAt" TEXT NOT NULL,
            "updatedAt" TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS simulation_runs (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            scope TEXT NOT NULL,
            "targetAssetId" TEXT,
            "paramsJson" TEXT NOT NULL,
            "summaryJson" TEXT NOT NULL,
            "resultsJson" TEXT NOT NULL,
            "polygonResultsJson" TEXT,
            "createdAt" TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS ingest_runs (
            id SERIAL PRIMARY KEY,
            status TEXT NOT NULL,
            "sourcesJson" TEXT NOT NULL,
            "rowsUpserted" INTEGER NOT NULL DEFAULT 0,
            error TEXT,
            "startedAt" TEXT NOT NULL,
            "finishedAt" TEXT
          );

          CREATE TABLE IF NOT EXISTS polygon_risk (
            "polygonId" TEXT NOT NULL,
            layer TEXT NOT NULL,
            date TEXT NOT NULL,
            flood INTEGER NOT NULL,
            drought INTEGER NOT NULL,
            heat INTEGER NOT NULL,
            composite INTEGER NOT NULL DEFAULT 0,
            "precipMm" DOUBLE PRECISION,
            "tempMaxC" DOUBLE PRECISION,
            "et0Mm" DOUBLE PRECISION,
            "soilMoisture" DOUBLE PRECISION,
            "dischargeM3s" DOUBLE PRECISION,
            "anomalyC" DOUBLE PRECISION,
            spi DOUBLE PRECISION,
            "inflowM3s" DOUBLE PRECISION,
            "waterStoreMm" DOUBLE PRECISION,
            source TEXT NOT NULL,
            "fetchedAt" TEXT NOT NULL,
            PRIMARY KEY ("polygonId", layer, date)
          );

          CREATE INDEX IF NOT EXISTS idx_polygon_risk_layer_date ON polygon_risk(layer, date);

          CREATE TABLE IF NOT EXISTS era5_baseline (
            "regionKey" TEXT NOT NULL,
            doy INTEGER NOT NULL,
            "tempMaxMeanC" DOUBLE PRECISION NOT NULL,
            "tempMaxStdC" DOUBLE PRECISION NOT NULL,
            "precip30dMeanMm" DOUBLE PRECISION NOT NULL,
            "precip30dStdMm" DOUBLE PRECISION NOT NULL,
            source TEXT NOT NULL,
            "fetchedAt" TEXT NOT NULL,
            PRIMARY KEY ("regionKey", doy)
          );

          CREATE TABLE IF NOT EXISTS alert_logs (
            id SERIAL PRIMARY KEY,
            "alertId" TEXT NOT NULL,
            "assetId" TEXT NOT NULL,
            action TEXT NOT NULL,
            actor TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            "createdAt" TEXT NOT NULL
          );

          ALTER TABLE observations ADD COLUMN IF NOT EXISTS soil_moisture DOUBLE PRECISION;
          ALTER TABLE simulation_runs ADD COLUMN IF NOT EXISTS "polygonResultsJson" TEXT;
        `);

        const cntRes = await client.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM assets');
        if (Number(cntRes.rows[0]?.cnt ?? 0) < SEEDED_ASSETS.length) {
          const now = new Date().toISOString();
          for (const a of SEEDED_ASSETS) {
            await client.query(
              `INSERT INTO assets (
                id, name, sector, type, location, lat, lon, "coordApprox",
                "floodSensitivity", "droughtSensitivity", "heatSensitivity",
                "soilCapacityMm", "floodThresholdMm", "heatThresholdC",
                "sensitivityIsPlaceholder", notes, "updatedAt"
              ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
              ON CONFLICT (id) DO NOTHING`,
              [
                a.id,
                a.name,
                a.sector,
                a.type,
                a.location,
                a.lat,
                a.lon,
                a.coordApprox ? 1 : 0,
                a.floodSensitivity,
                a.droughtSensitivity,
                a.heatSensitivity,
                a.soilCapacityMm,
                a.floodThresholdMm,
                a.heatThresholdC,
                a.sensitivityIsPlaceholder ? 1 : 0,
                a.notes,
                now,
              ]
            );
          }
        }
        this.initialized = true;
      } finally {
        client.release();
      }
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  async close(): Promise<void> {
    this.initialized = false;
    this.initPromise = null;
    await this.pool.end();
  }

  private async withTx<T>(fn: (client: PgClient) => Promise<T>): Promise<T> {
    await this.init();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getHealthCounts(): Promise<{ assetCount: number; observationCount: number }> {
    await this.init();
    const aRes = await this.pool.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM assets');
    const oRes = await this.pool.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM observations');
    return {
      assetCount: Number(aRes.rows[0]?.cnt ?? 0),
      observationCount: Number(oRes.rows[0]?.cnt ?? 0),
    };
  }

  async listAssets(): Promise<TwinAsset[]> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM assets ORDER BY id ASC'
    );
    return res.rows.map(mapAssetRow);
  }

  async updateAssetSensitivity(
    assetId: string,
    patch: AssetSensitivityPatch
  ): Promise<TwinAsset | null> {
    await this.init();
    const assets = await this.listAssets();
    const current = assets.find((a) => a.id === assetId);
    if (!current) return null;
    const updated = clampSensitivityUpdate(current, patch);

    await this.pool.query(
      `UPDATE assets SET
        "floodSensitivity" = $1,
        "droughtSensitivity" = $2,
        "heatSensitivity" = $3,
        "soilCapacityMm" = $4,
        "floodThresholdMm" = $5,
        "heatThresholdC" = $6,
        "sensitivityIsPlaceholder" = 0,
        notes = $7,
        "updatedAt" = $8
       WHERE id = $9`,
      [
        updated.floodSensitivity,
        updated.droughtSensitivity,
        updated.heatSensitivity,
        updated.soilCapacityMm,
        updated.floodThresholdMm,
        updated.heatThresholdC,
        updated.notes,
        updated.updatedAt,
        assetId,
      ]
    );

    const refreshed = await this.listAssets();
    return refreshed.find((a) => a.id === assetId) ?? null;
  }

  async upsertObservationsAndScores(
    observations: AssetObservationWithSoil[],
    scores: AssetRiskScore[]
  ): Promise<number> {
    await this.withTx(async (client) => {
      for (const obs of observations) {
        await client.query(
          `INSERT INTO observations (
            "assetId", date, "isForecast", "precipMm", "tempMaxC", "tempMinC",
            "et0Mm", "windMaxKmh", "riverDischargeM3s", soil_moisture, source, "fetchedAt"
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          ON CONFLICT ("assetId", date) DO UPDATE SET
            "isForecast" = EXCLUDED."isForecast",
            "precipMm" = EXCLUDED."precipMm",
            "tempMaxC" = EXCLUDED."tempMaxC",
            "tempMinC" = EXCLUDED."tempMinC",
            "et0Mm" = EXCLUDED."et0Mm",
            "windMaxKmh" = EXCLUDED."windMaxKmh",
            "riverDischargeM3s" = EXCLUDED."riverDischargeM3s",
            soil_moisture = EXCLUDED.soil_moisture,
            source = EXCLUDED.source,
            "fetchedAt" = EXCLUDED."fetchedAt"`,
          [
            obs.assetId,
            obs.date,
            obs.isForecast ? 1 : 0,
            obs.precipMm,
            obs.tempMaxC,
            obs.tempMinC,
            obs.et0Mm,
            obs.windMaxKmh,
            obs.riverDischargeM3s,
            obs.soilMoisture ?? null,
            obs.source,
            obs.fetchedAt,
          ]
        );
      }

      for (const sc of scores) {
        await client.query(
          `INSERT INTO risk_scores (
            "assetId", date, "isForecast", "waterStoreMm", "floodIndex",
            "droughtIndex", "heatIndex", "compositeRisk", "riskLevel", "computedAt"
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          ON CONFLICT ("assetId", date) DO UPDATE SET
            "isForecast" = EXCLUDED."isForecast",
            "waterStoreMm" = EXCLUDED."waterStoreMm",
            "floodIndex" = EXCLUDED."floodIndex",
            "droughtIndex" = EXCLUDED."droughtIndex",
            "heatIndex" = EXCLUDED."heatIndex",
            "compositeRisk" = EXCLUDED."compositeRisk",
            "riskLevel" = EXCLUDED."riskLevel",
            "computedAt" = EXCLUDED."computedAt"`,
          [
            sc.assetId,
            sc.date,
            sc.isForecast ? 1 : 0,
            sc.waterStoreMm,
            sc.floodIndex,
            sc.droughtIndex,
            sc.heatIndex,
            sc.compositeRisk,
            sc.riskLevel,
            sc.computedAt,
          ]
        );
      }
    });
    return observations.length;
  }

  async syncAlertsFromRiskScores(
    assets: TwinAsset[],
    scores: AssetRiskScore[]
  ): Promise<UnifiedAlert[]> {
    await this.init();
    const today = new Date().toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();
    const existingRows = await this.pool.query<Record<string, unknown>>('SELECT * FROM alerts');
    const existingById = new Map<string, UnifiedAlert>();
    for (const r of existingRows.rows) {
      const mapped = mapAlertRow(r);
      existingById.set(mapped.id, mapped);
    }

    await this.withTx(async (client) => {
      for (const asset of assets) {
        const transition = computeAssetAlertAction(
          asset,
          scores,
          existingById.get(`auto-${asset.id}`),
          today,
          nowIso
        );
        if (!transition) continue;
        const u = transition.upsert;
        await client.query(
          `INSERT INTO alerts (
            id, "assetId", "assetName", hazard, severity, "riskIndex",
            message, status, source, "createdAt", "updatedAt"
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
          ON CONFLICT (id) DO UPDATE SET
            hazard = EXCLUDED.hazard,
            severity = EXCLUDED.severity,
            "riskIndex" = EXCLUDED."riskIndex",
            message = EXCLUDED.message,
            status = EXCLUDED.status,
            "updatedAt" = EXCLUDED."updatedAt"`,
          [
            u.id,
            u.assetId,
            u.assetName,
            u.hazard,
            u.severity,
            u.riskIndex,
            u.message,
            u.status,
            u.source,
            u.createdAt,
            u.updatedAt,
          ]
        );

        if (transition.log) {
          await client.query(
            `INSERT INTO alert_logs ("alertId", "assetId", action, actor, note, "createdAt")
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [
              transition.log.alertId,
              transition.log.assetId,
              transition.log.action,
              transition.log.actor.slice(0, 80),
              transition.log.note.slice(0, 300),
              nowIso,
            ]
          );
        }
      }
    });

    return this.listAlerts();
  }

  async listAlerts(): Promise<UnifiedAlert[]> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM alerts ORDER BY
       CASE status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
       "riskIndex" DESC, "updatedAt" DESC`
    );
    return res.rows.map(mapAlertRow);
  }

  async insertAlertLog(
    alertId: string,
    assetId: string,
    action: AlertLogRecord['action'],
    actor: string,
    note: string
  ): Promise<AlertLogRecord> {
    await this.init();
    const createdAt = new Date().toISOString();
    const res = await this.pool.query<{ id: number }>(
      `INSERT INTO alert_logs ("alertId", "assetId", action, actor, note, "createdAt")
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [alertId, assetId, action, actor.slice(0, 80), note.slice(0, 300), createdAt]
    );
    return {
      id: Number(res.rows[0]?.id ?? 0),
      alertId,
      assetId,
      action,
      actor,
      note,
      createdAt,
    };
  }

  async listAlertLogs(limit = 50): Promise<AlertLogRecord[]> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM alert_logs ORDER BY id DESC LIMIT $1',
      [limit]
    );
    return res.rows.map(mapAlertLogRow);
  }

  async updateAlertStatusInDb(
    id: string,
    status: AlertStatus,
    actor = 'Operator',
    note = ''
  ): Promise<UnifiedAlert | null> {
    await this.init();
    const existing = (await this.listAlerts()).find((a) => a.id === id);
    if (!existing) return null;
    const nowIso = new Date().toISOString();
    const res = await this.pool.query(
      'UPDATE alerts SET status = $1, "updatedAt" = $2 WHERE id = $3',
      [status, nowIso, id]
    );
    if (!res.rowCount) return null;
    await this.insertAlertLog(
      id,
      existing.assetId,
      status,
      actor || 'Operator',
      note || `Marked ${status}`
    );
    return (await this.listAlerts()).find((a) => a.id === id) ?? null;
  }

  async upsertPolygonRisks(rows: PolygonRiskRecord[]): Promise<number> {
    if (rows.length === 0) return 0;
    await this.withTx(async (client) => {
      for (const r of rows) {
        await client.query(
          `INSERT INTO polygon_risk (
            "polygonId", layer, date, flood, drought, heat, composite,
            "precipMm", "tempMaxC", "et0Mm", "soilMoisture", "dischargeM3s",
            "anomalyC", spi, "inflowM3s", "waterStoreMm", source, "fetchedAt"
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
          ON CONFLICT ("polygonId", layer, date) DO UPDATE SET
            flood = EXCLUDED.flood,
            drought = EXCLUDED.drought,
            heat = EXCLUDED.heat,
            composite = EXCLUDED.composite,
            "precipMm" = EXCLUDED."precipMm",
            "tempMaxC" = EXCLUDED."tempMaxC",
            "et0Mm" = EXCLUDED."et0Mm",
            "soilMoisture" = EXCLUDED."soilMoisture",
            "dischargeM3s" = EXCLUDED."dischargeM3s",
            "anomalyC" = EXCLUDED."anomalyC",
            spi = EXCLUDED.spi,
            "inflowM3s" = EXCLUDED."inflowM3s",
            "waterStoreMm" = EXCLUDED."waterStoreMm",
            source = EXCLUDED.source,
            "fetchedAt" = EXCLUDED."fetchedAt"`,
          [
            r.polygonId,
            r.layer,
            r.date,
            r.flood,
            r.drought,
            r.heat,
            r.composite,
            r.precipMm,
            r.tempMaxC,
            r.et0Mm,
            r.soilMoisture,
            r.dischargeM3s,
            r.anomalyC,
            r.spi,
            r.inflowM3s,
            r.waterStoreMm,
            r.source,
            r.fetchedAt,
          ]
        );
      }
    });
    return rows.length;
  }

  async listPolygonRiskDates(layer: PolygonLayerId): Promise<string[]> {
    await this.init();
    const res = await this.pool.query<{ date: string }>(
      'SELECT DISTINCT date FROM polygon_risk WHERE layer = $1 ORDER BY date ASC',
      [layer]
    );
    return res.rows.map((r) => String(r.date));
  }

  async getPolygonRiskStats(): Promise<{ count: number; latestFetchedAt: string | null }> {
    await this.init();
    const res = await this.pool.query<{ cnt: string; latestFetchedAt: string | null }>(
      'SELECT COUNT(*) AS cnt, MAX("fetchedAt") AS "latestFetchedAt" FROM polygon_risk'
    );
    const row = res.rows[0];
    return {
      count: Number(row?.cnt ?? 0),
      latestFetchedAt: row?.latestFetchedAt ? String(row.latestFetchedAt) : null,
    };
  }

  async listPolygonRisks(layer: PolygonLayerId, date?: string): Promise<PolygonRiskRecord[]> {
    await this.init();
    const res = date
      ? await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM polygon_risk WHERE layer = $1 AND date = $2 ORDER BY "polygonId" ASC',
          [layer, date]
        )
      : await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM polygon_risk WHERE layer = $1 ORDER BY date ASC, "polygonId" ASC',
          [layer]
        );
    return res.rows.map(mapPolygonRiskRow);
  }

  async upsertEra5Baselines(rows: Era5BaselinePoint[]): Promise<number> {
    if (rows.length === 0) return 0;
    await this.withTx(async (client) => {
      for (const r of rows) {
        await client.query(
          `INSERT INTO era5_baseline (
            "regionKey", doy, "tempMaxMeanC", "tempMaxStdC", "precip30dMeanMm", "precip30dStdMm", source, "fetchedAt"
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
          ON CONFLICT ("regionKey", doy) DO UPDATE SET
            "tempMaxMeanC" = EXCLUDED."tempMaxMeanC",
            "tempMaxStdC" = EXCLUDED."tempMaxStdC",
            "precip30dMeanMm" = EXCLUDED."precip30dMeanMm",
            "precip30dStdMm" = EXCLUDED."precip30dStdMm",
            source = EXCLUDED.source,
            "fetchedAt" = EXCLUDED."fetchedAt"`,
          [
            r.regionKey,
            r.doy,
            r.tempMaxMeanC,
            r.tempMaxStdC,
            r.precip30dMeanMm,
            r.precip30dStdMm,
            r.source,
            r.fetchedAt,
          ]
        );
      }
    });
    return rows.length;
  }

  async listEra5Baselines(): Promise<Era5BaselinePoint[]> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>('SELECT * FROM era5_baseline');
    return res.rows.map(mapEra5BaselineRow);
  }

  async countEra5Baselines(): Promise<number> {
    await this.init();
    const res = await this.pool.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM era5_baseline');
    return Number(res.rows[0]?.cnt ?? 0);
  }

  async insertIngestRun(
    status: IngestRunRecord['status'],
    sources: Record<string, string>,
    rowsUpserted: number,
    error: string | null,
    startedAt: string,
    finishedAt: string | null
  ): Promise<IngestRunRecord> {
    await this.init();
    const res = await this.pool.query<{ id: number }>(
      `INSERT INTO ingest_runs (status, "sourcesJson", "rowsUpserted", error, "startedAt", "finishedAt")
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [status, JSON.stringify(sources), rowsUpserted, error, startedAt, finishedAt]
    );
    return {
      id: Number(res.rows[0]?.id ?? 0),
      status,
      sources,
      rowsUpserted,
      error,
      startedAt,
      finishedAt,
    };
  }

  async getLastIngestRun(): Promise<IngestRunRecord | null> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM ingest_runs ORDER BY id DESC LIMIT 1'
    );
    const row = res.rows[0];
    return row ? mapIngestRunRow(row) : null;
  }

  cacheScenarioPolygonResults(
    params: SimulationParams,
    polygonResults: SimulationPolygonPoint[]
  ): void {
    cacheScenarioPolygonResults(params, polygonResults);
  }

  async saveSimulationRun(record: SaveSimulationInput): Promise<SimulationRunRecordWithPolygons> {
    await this.init();
    const createdAt = new Date().toISOString();
    const polygonResults = resolvePolygonResults(record);
    await this.pool.query(
      `INSERT INTO simulation_runs (id, name, scope, "targetAssetId", "paramsJson", "summaryJson", "resultsJson", "polygonResultsJson", "createdAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        record.id,
        record.name,
        record.scope,
        record.targetAssetId,
        JSON.stringify(record.params),
        JSON.stringify(record.summary),
        JSON.stringify(record.results),
        JSON.stringify(polygonResults),
        createdAt,
      ]
    );
    return { ...record, polygonResults, createdAt };
  }

  async listSimulationRuns(limit = 20): Promise<SimulationRunRecordWithPolygons[]> {
    await this.init();
    const res = await this.pool.query<Record<string, unknown>>(
      'SELECT * FROM simulation_runs ORDER BY "createdAt" DESC LIMIT $1',
      [limit]
    );
    return res.rows.map(mapSimulationRunRow);
  }

  async listLatestNonForecastWaterStores(): Promise<Record<string, number>> {
    await this.init();
    const res = await this.pool.query<{ assetId: string; waterStoreMm: number }>(
      `SELECT rs."assetId", rs."waterStoreMm"
       FROM risk_scores rs
       INNER JOIN (
         SELECT "assetId", MAX(date) AS "maxDate"
         FROM risk_scores
         WHERE "isForecast" = 0
         GROUP BY "assetId"
       ) latest ON rs."assetId" = latest."assetId" AND rs.date = latest."maxDate"
       WHERE rs."isForecast" = 0`
    );
    const out: Record<string, number> = {};
    for (const r of res.rows) {
      out[String(r.assetId)] = Number(r.waterStoreMm);
    }
    return out;
  }

  async listObservations(assetId?: string): Promise<AssetObservationWithSoil[]> {
    await this.init();
    const res = assetId
      ? await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM observations WHERE "assetId" = $1 ORDER BY date ASC',
          [assetId]
        )
      : await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM observations ORDER BY "assetId" ASC, date ASC'
        );
    return res.rows.map(mapObservationRow);
  }

  async listRiskScores(assetId?: string): Promise<AssetRiskScore[]> {
    await this.init();
    const res = assetId
      ? await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM risk_scores WHERE "assetId" = $1 ORDER BY date ASC',
          [assetId]
        )
      : await this.pool.query<Record<string, unknown>>(
          'SELECT * FROM risk_scores ORDER BY "assetId" ASC, date ASC'
        );
    return res.rows.map(mapRiskScoreRow);
  }

  async getOverviewPayload(): Promise<OverviewPayload> {
    const [assets, allObs, allScores, alerts, lastIngest] = await Promise.all([
      this.listAssets(),
      this.listObservations(),
      this.listRiskScores(),
      this.listAlerts(),
      this.getLastIngestRun(),
    ]);
    return buildOverviewFromParts(assets, allObs, allScores, alerts, lastIngest);
  }
}

let adapterInstance: DbAdapter | null = null;
let adapterKey: string | null = null;

export function getDbAdapter(): DbAdapter {
  const databaseUrl = process.env.DATABASE_URL?.trim() || '';
  const nextKey = databaseUrl ? `pg:${databaseUrl}` : `sqlite:${getDbPath()}`;
  if (adapterInstance && adapterKey === nextKey) {
    return adapterInstance;
  }
  adapterInstance = databaseUrl
    ? new PostgresDbAdapter(databaseUrl)
    : new SqliteDbAdapter();
  adapterKey = nextKey;
  return adapterInstance;
}
